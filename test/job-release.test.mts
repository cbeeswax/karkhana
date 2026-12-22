// End-to-end tests of the job program: releases, the base branch, deploys and watch, in factory/cli/release.mts and factory/cli/job/create.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRITERIA } from './job-fixtures.mts';
import {
  commandEnv,
  createJob,
  fakeState,
  makeHost,
  makeRepo,
  mergeJob,
  passAllReviews,
  present,
  reviseSpec,
  specDone,
  worktreeOf,
} from './job-harness.mts';
import type { Host, Rec, Repo } from './job-harness.mts';

const RELEASE = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/release.mjs');
/** Runs release.mjs in the test repository. */
const release = (r: Repo, ...args: string[]) => {
  const out = spawnSync(process.execPath, [RELEASE, ...args], { cwd: r.root, encoding: 'utf8', env: commandEnv(r.root, r.env) });
  return { code: out.status, out: `${out.stdout}${out.stderr}` };
};
/** Drives a job from intake to merged as `type`, committing one file. */
function mergeAs(r: Repo, id: string, file: string, type: string) {
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', type, '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
  if (r.state(id).stage === 'design') { r.jobFile(id, 'design.md', '# Design\n'); assert.equal(r.job('design-done', id).code, 0); }
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
  reviseSpec(r, id);
  const done = r.job('spec-done', id);
  assert.equal(done.code, 0, done.out);
  specDone(r, id);
  r.commit(id, file, `${file}\n`);
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  passAllReviews(r, id);
  if (r.state(id).stage === 'approve') assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged/);
  if (r.state(id).stage === 'needs-human') assert.match(r.job('approve-human', id).out, /Merged/);
  assert.equal(r.state(id).stage, 'merged');
}

test('release: cut takes the merged jobs no release took, versions them by type, and tags the base with notes that name each job (#142)', () => {
  const r = makeRepo();
  try {
    assert.match(release(r, 'cut').out, /Nothing to release/);
    const feature = createJob(r, '--title', 'Add a', '--no-setup').id;
    mergeAs(r, feature, 'a.txt', 'feature');
    const chore = createJob(r, '--title', 'Tidy b', '--no-setup').id;
    mergeAs(r, chore, 'b.txt', 'chore');
    const dry = release(r, 'cut', '--dry-run');
    assert.match(dry.out, /^Would release v0\.1\.0 with 2 job\(s\)/);
    assert.equal(r.g('tag', '--list').trim(), '', 'a dry run tags nothing');
    const first = release(r, 'cut');
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, new RegExp(`^Released v0\\.1\\.0 at \\w+ \\(main\\) with 2 job\\(s\\): ${feature}, ${chore}\\.`));
    const message = r.g('tag', '-l', '--format=%(contents)', 'v0.1.0');
    assert.match(message, /^# v0\.1\.0 \(\d{4}-\d{2}-\d{2}\)\n\n## Features\n\n- Add a: job `/);
    assert.ok(message.includes(`## Chores\n\n- Tidy b: job \`${chore}\``), message);
    assert.ok(message.trimEnd().endsWith(`Factory-Job: ${feature}\nFactory-Job: ${chore}`), message);
    assert.equal(r.g('rev-parse', 'v0.1.0^{commit}').trim(), r.g('rev-parse', 'main').trim(), 'the tag is on the base branch tip');
    assert.equal(readFileSync(join(r.root, '.factory', 'releases', 'v0.1.0.md'), 'utf8'), message.replace(/\n+$/, '\n'));
    assert.match(release(r, 'cut').out, /Nothing to release: every merged job is in a release\./);
    const fix = createJob(r, '--title', 'Rework c', '--no-setup').id;
    mergeAs(r, fix, 'c.txt', 'refactor');
    assert.match(release(r, 'cut').out, new RegExp(`^Released v0\\.1\\.1 .* with 1 job\\(s\\): ${fix}\\.`), 'a change that is not a feature makes a patch release');
    assert.match(release(r, 'cut', '--bump', 'huge').out, /--bump must be one of: major, minor, patch\./);
    assert.deepEqual(release(r, 'list').out.trim().split('\n'), ['v0.1.0: 2 job(s)', 'v0.1.1: 1 job(s)']);
  } finally { r.cleanup(); }
});

test('release: with a host the tag is pushed and the release published on it, linking the pull request (#142)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const { id } = createJob(r, '7', '--no-setup');
    mergeJob(r, id, 'a.txt');
    // The host merged the pull request; main on origin is where a host merge lands.
    r.g('push', '-q', 'origin', 'main');
    const before = h.log().length;
    const out = release(r, 'cut', '--bump', 'major');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Released v1\.0\.0 at \w+ \(main\) with 1 job\(s\)/);
    assert.match(out.out, /The tag is pushed\./);
    assert.equal(r.g('ls-remote', '--tags', h.origin, 'v1.0.0').split('\t')[1]?.trim(), 'refs/tags/v1.0.0');
    const sent = h.log().slice(before);
    assert.ok(sent.startsWith('repo view --json defaultBranchRef\nrelease create v1.0.0 --verify-tag --title v1.0.0 --notes-file -\n'), sent);
    assert.ok(sent.includes(`- Add a (#7): [pull request](https://example.invalid/o/r/pull/7), job \`${id}\``), sent);
  } finally { r.cleanup(); }
});

// The base branch after the remote's default moved (#445): origin holds `trunk` and `old` beside `main`, and the
// checkout's origin/HEAD still points at `old`, as a clone made before the move would.
function staleOriginHead(r: Repo, h: Host, state: Rec) {
  r.g('push', '-q', 'origin', 'main:trunk');
  r.g('push', '-q', 'origin', 'main:old');
  r.g('fetch', '-q', 'origin');
  r.g('remote', 'set-head', 'origin', 'old');
  h.host(state);
}
const MISMATCH_NOTE = (host: string, head: string) => `The base branch is ${host}, the code host's default branch, but origin/HEAD in this checkout points at ${head}. To bring it in step, run: git remote set-head origin ${host}`;

test('base branch: a job from a ticket is cut from the host\'s default branch when origin/HEAD is stale, and says how to fix it (#445 AC6)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    staleOriginHead(r, h, { defaultBranch: 'trunk' });
    const { id, out } = createJob(r, '7', '--no-setup');
    assert.deepEqual([r.state(id).base, r.state(id).baseRef], ['trunk', 'origin/trunk']);
    const lines = out.split(/\r?\n/);
    assert.match(present(lines[0]), /^Created job \S+ on branch factory\/\S+\.$/);
    assert.equal(lines[1], MISMATCH_NOTE('trunk', 'old'));
    assert.ok(h.log().split('\n').includes('repo view --json defaultBranchRef'), h.log());
  } finally { r.cleanup(); }
});

test('base branch: a host with no answer, a refused name or a branch origin lacks falls back to origin/HEAD without a word (#445 AC7)', () => {
  for (const state of [{}, { defaultBranch: '-x' }, { defaultBranch: 'gone' }, { defaultBranch: 'old' }]) {
    const r = makeRepo();
    const h = makeHost(r);
    try {
      staleOriginHead(r, h, state);
      const { id, out } = createJob(r, '7', '--no-setup');
      assert.deepEqual([r.state(id).base, r.state(id).baseRef], ['old', 'origin/old'], JSON.stringify(state));
      assert.ok(!out.split(/\r?\n/).some((l) => l.startsWith('The base branch is')), out);
    } finally { r.cleanup(); }
  }
});

test('base branch: the setting and a local job never ask the host (#445 AC8)', () => {
  const configured = makeRepo({ baseBranch: 'main' });
  const h1 = makeHost(configured);
  try {
    staleOriginHead(configured, h1, { defaultBranch: 'trunk' });
    const { id } = createJob(configured, '7', '--no-setup');
    assert.equal(configured.state(id).base, 'main');
    assert.ok(!h1.log().includes('repo view'), h1.log());
  } finally { configured.cleanup(); }
  const local = makeRepo();
  const h2 = makeHost(local);
  try {
    h2.host({ defaultBranch: 'trunk' });
    const { id } = createJob(local, '--title', 'Local', '--no-setup');
    assert.equal(local.state(id).base, 'main');
    assert.ok(!h2.log().includes('repo view'), h2.log());
  } finally { local.cleanup(); }
});

test('base branch: a release cut tags the host\'s default branch and says so when origin/HEAD is stale (#445 AC9)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const { id } = createJob(r, '7', '--no-setup');
    mergeJob(r, id, 'a.txt');
    r.g('push', '-q', 'origin', 'main');
    r.g('push', '-q', 'origin', 'main:old');
    r.g('fetch', '-q', 'origin');
    r.g('remote', 'set-head', 'origin', 'old');
    h.host({ defaultBranch: 'main' });
    const out = release(r, 'cut', '--bump', 'major');
    assert.equal(out.code, 0, out.out);
    const lines = out.out.split(/\r?\n/);
    const at = lines.findIndex((l) => /^Released v1\.0\.0 at \w+ \(main\) with 1 job\(s\)/.test(l));
    assert.ok(at > 0, out.out);
    assert.equal(lines[at - 1], MISMATCH_NOTE('main', 'old'));
    assert.equal(r.g('rev-parse', 'v1.0.0^{commit}').trim(), r.g('rev-parse', 'origin/main').trim());
  } finally { r.cleanup(); }
});

// A station's scripts, written into the test repository: each appends what it was asked to do to deploys.log, and a
// smoke check fails while a BAD_<station> file exists.
const STATION_SCRIPTS = {
  'deploy.js': "require('fs').appendFileSync('deploys.log', `deploy ${process.argv[2]} ${process.env.FACTORY_RELEASE_TAG}\\n`);\n",
  'smoke.js': "const s = process.argv[2]; if (require('fs').existsSync('BAD_' + s)) { console.log('health check on ' + s + ': 500 from ' + process.cwd()); process.exit(1); }\n",
  'rollback.js': "require('fs').appendFileSync('deploys.log', `rollback to ${process.env.FACTORY_RELEASE_TAG} from ${process.env.FACTORY_FAILED_TAG}\\n`);\n",
};
const STATIONS_CFG = {
  tracker: { type: 'fake' },
  deploy: {
    staging: { deploy: 'node deploy.js staging', smoke: [{ name: 'health', cmd: 'node smoke.js staging', attempts: 1 }] },
    production: { deploy: 'node deploy.js production', smoke: [{ name: 'health', cmd: 'node smoke.js production', attempts: 2, waitSeconds: 0 }], rollback: 'node rollback.js' },
  },
};

test('deploy: a cut goes to staging and is checked there without a human; promote takes a release that passed it to production, and rolls back when production fails (#143, #144)', () => {
  const r = makeRepo(STATIONS_CFG);
  try {
    for (const [name, text] of Object.entries(STATION_SCRIPTS)) writeFileSync(join(r.root, name), text);
    fakeState(r, { next: 100, tickets: [], calls: [] });
    const log = () => readFileSync(join(r.root, 'deploys.log'), 'utf8');
    const first = createJob(r, '--title', 'Add a', '--no-setup').id;
    mergeAs(r, first, 'a.txt', 'chore');
    let out = release(r, 'cut');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Deploying v0\.1\.0 to staging\.\nsmoke check health: passed\.\nv0\.1\.0 is on staging and passed its checks\./);
    out = release(r, 'promote', 'v0.1.0');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /v0\.1\.0 is on production and passed its checks\./);
    assert.match(release(r, 'promote', 'v0.1.0').out, /v0\.1\.0 is already in production\./);
    assert.match(release(r, 'promote', 'v9.9.9').out, /v9\.9\.9 is not a release tag here/);

    // A failing staging check stops the line: a ticket with the evidence, and the release cannot be promoted.
    writeFileSync(join(r.root, 'BAD_staging'), '');
    const second = createJob(r, '--title', 'Add b', '--no-setup').id;
    mergeAs(r, second, 'b.txt', 'chore');
    out = release(r, 'cut');
    assert.equal(out.code, 1, out.out);
    assert.match(out.out, /Deploy of v0\.1\.1 to staging failed at smoke check health\. Filed ticket 101\./);
    let ticket = present(fakeState(r).tickets.find((x) => x.id === 101), 'ticket 101');
    assert.deepEqual(ticket.labels, ['factory:triage']);
    assert.match(ticket.body, /health check on staging: 500 from <root>/, 'the evidence, with the checkout blanked');
    assert.ok(ticket.body.includes(`- \`${second}\``), 'the ticket names the job the release took');
    assert.ok(ticket.body.endsWith('Factory-Source: deploy-staging-v0.1.1'));
    assert.match(release(r, 'promote', 'v0.1.1').out, /v0\.1\.1 has not passed staging\. Deploy it there first: node factory\/bin\/release\.mjs deploy v0\.1\.1/);

    // Fixed on staging, it passes; production fails its check (twice, its attempts), and the factory rolls back.
    rmSync(join(r.root, 'BAD_staging'));
    assert.match(release(r, 'deploy', 'v0.1.1').out, /v0\.1\.1 is on staging and passed its checks\./);
    writeFileSync(join(r.root, 'BAD_production'), '');
    out = release(r, 'promote', 'v0.1.1');
    assert.equal(out.code, 1, out.out);
    assert.match(out.out, /Rolled production back to v0\.1\.0\.\nDeploy of v0\.1\.1 to production failed at smoke check health\. Filed ticket 102\./);
    ticket = present(fakeState(r).tickets.find((x) => x.id === 102), 'ticket 102');
    assert.match(ticket.body, /## Rollback\n\nRolled back to v0\.1\.0\./);
    assert.match(ticket.body, /\(after 2 attempt\(s\)\)/);
    assert.deepEqual(log().trim().split('\n'), [
      'deploy staging v0.1.0', 'deploy production v0.1.0', 'deploy staging v0.1.1', 'deploy staging v0.1.1', 'deploy production v0.1.1', 'rollback to v0.1.0 from v0.1.1',
    ]);
    assert.deepEqual(release(r, 'status').out.trim().split('\n'), ['staging: v0.1.1', 'production: v0.1.0'], 'production still runs the release it rolled back to');
  } finally { r.cleanup(); }
});

test('deploy: a url smoke check retries until it answers 2xx, and a bad deploy block stops every command (#143)', async () => {
  const { createServer } = await import('node:http');
  let calls = 0;
  const server = createServer((req, res) => { calls += 1; res.writeHead(calls === 1 ? 503 : 200); res.end(); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object', 'the server listens on a port');
  const url = `http://127.0.0.1:${address.port}/health`;
  const r = makeRepo({ deploy: { staging: { deploy: 'node -e 0', smoke: [{ name: 'health', url, attempts: 2, waitSeconds: 0 }] } } });
  try {
    const id = createJob(r, '--title', 'Add a', '--no-setup').id;
    mergeAs(r, id, 'a.txt', 'chore');
    assert.match(release(r, 'cut', '--no-deploy').out, /^Released v0\.1\.0/);
    const out = await new Promise<{ code: number | null; text: string }>((done) => {
      const child = spawn(process.execPath, [RELEASE, 'deploy', 'v0.1.0'], { cwd: r.root, env: commandEnv(r.root, r.env) });
      let text = '';
      child.stdout.on('data', (c) => { text += c; });
      child.stderr.on('data', (c) => { text += c; });
      child.on('close', (code) => done({ code, text }));
    });
    assert.equal(out.code, 0, out.text);
    assert.match(out.text, /smoke check health: passed\.\nv0\.1\.0 is on staging and passed its checks\./);
    assert.equal(calls, 2, 'the first answer (503) was retried');
    writeFileSync(join(r.root, 'factory', 'factory.config.json'), JSON.stringify({ deploy: { production: { deploy: 'x' } } }));
    assert.match(release(r, 'status').out, /ERROR: deploy\.production\.rollback must be the command that puts the previous release back/);
  } finally { server.close(); r.cleanup(); }
});

test('watch: a production error after a release becomes a ticket naming the job whose change it ran through, once (#145)', () => {
  const errors = "console.log(JSON.stringify([" +
    "{ key: 'e1', title: 'TypeError: total is undefined', body: 'at charge (' + process.cwd() + '/src/pay.js:3)', firstSeen: new Date(Date.now() + 1000).toISOString(), files: ['webpack:///./src/pay.js', 'node_modules/x.js'] }," +
    "{ key: 'e0', title: 'Old error', firstSeen: '2000-01-01T00:00:00Z', files: ['src/pay.js'] }]));\n";
  const cfg = { ...STATIONS_CFG, deploy: { production: { ...STATIONS_CFG.deploy.production, watch: { minutes: 1, health: [{ name: 'up', cmd: 'node smoke.js watch' }], errors: { type: 'command', cmd: 'node errors.js' } } } } };
  const r = makeRepo(cfg);
  try {
    for (const [name, text] of Object.entries({ ...STATION_SCRIPTS, 'errors.js': errors })) writeFileSync(join(r.root, name), text);
    fakeState(r, { next: 100, tickets: [], calls: [] });
    const pay = createJob(r, '--title', 'Charge the card', '--no-setup').id;
    mkdirSync(join(worktreeOf(r.state(pay)), 'src'), { recursive: true });
    mergeAs(r, pay, 'src/pay.js', 'chore');
    const docs = createJob(r, '--title', 'Tidy pay notes', '--no-setup').id;
    mergeAs(r, docs, 'pay.js', 'chore');
    assert.match(release(r, 'cut').out, /^Released v0\.1\.0/);
    assert.match(release(r, 'watch', 'v0.1.0', '--once').out, /v0\.1\.0 is not what production runs \(nothing yet\)\./);
    assert.match(release(r, 'promote', 'v0.1.0').out, /v0\.1\.0 is on production and passed its checks\./);
    writeFileSync(join(r.root, 'BAD_watch'), '');
    let out = release(r, 'watch', 'v0.1.0', '--once');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Deploy of v0\.1\.0 to production failed at watch health check up\. Filed ticket 101\./);
    assert.match(out.out, /Fix: TypeError: total is undefined\. Filed ticket 102\./);
    assert.match(out.out, /Watched v0\.1\.0 in production: 1 round\(s\), 1 new error\(s\), 1 failed health check\(s\)\./, 'the error first seen before the deploy is not new');
    const ticket = present(fakeState(r).tickets.find((x) => x.id === 102), 'ticket 102');
    assert.ok(ticket.body.includes(`## Cause\n\nCaused by job \`${pay}\`: the stack trace names \`src/pay.js\`, which it changed.`), ticket.body);
    assert.ok(ticket.body.includes(`## Jobs in v0.1.0\n\n- \`${pay}\`\n- \`${docs}\``), 'every job the release took is listed');
    assert.ok(ticket.body.includes('at charge (<root>/src/pay.js:3)'), 'the error text has the checkout blanked');
    assert.ok(ticket.body.endsWith('Factory-Source: watch-command:e1'));
    out = release(r, 'watch', 'v0.1.0', '--once');
    assert.match(out.out, /Fix: TypeError: total is undefined\. Already filed as ticket 102\./);
    assert.match(out.out, /watch health check up\. Already filed as ticket 101\./);
    assert.equal(fakeState(r).tickets.length, 2, 'a second watch files nothing new');
  } finally { r.cleanup(); }
});
