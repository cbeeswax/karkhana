// End-to-end tests of the job program: shared jobs, the service, the coordinator, lesson tickets on a tracker and job records, in factory/cli/job/team.mts and shared-jobs.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash, createHmac } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { dig } from '../factory/lib/core/values.mts';
import {
  FT1,
  PARSE_LESSON,
} from './job-fixtures.mts';
import {
  JOB,
  commandEnv,
  createFrom7,
  createJob,
  fakeRepo,
  fakeState,
  fakeTicket,
  makeRepo,
  present,
  storedLesson,
  str,
  worktreeOf,
} from './job-harness.mts';
import type { Rec, Repo } from './job-harness.mts';

test('team: a job one instance shares is listed by another, which can adopt it with its work, files and claim (#136)', () => {
  const team = { tracker: { type: 'fake' }, team: { claim: true, share: true } };
  const a = makeRepo(team);
  const b = makeRepo(team);
  try {
    const origin = bareOrigin(a);
    b.g('remote', 'add', 'origin', origin);
    a.env.FACTORY_INSTANCE = 'alice-laptop';
    b.env.FACTORY_INSTANCE = 'bob-desk';
    fakeState(a, { ...FT1, tickets: FT1.tickets.map((x) => ({ ...x, comments: [], ...(x.id === 7 ? { body: `See ${a.root}/notes.md` } : {}) })) });
    const id = createFrom7(a);
    a.commit(id, 'a.txt', 'alice was here\n');
    a.jobFile(id, 'gate-1-unit-tests.log', 'raw output\n');
    a.jobFile(id, 'secret-note.md', `token ${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}\n`);
    assert.equal(a.job('block', id, '--reason', 'Alice is away').code, 0);
    fakeState(b, fakeState(a));

    const rows = JSON.parse(b.job('team', '--json').out);
    assert.deepEqual(rows.map((r: Rec) => [r.id, r.stage, r.instance, r.here]), [[id, 'needs-human', 'alice-laptop', false]]);
    const shown = b.job('team').out;
    assert.ok(shown.startsWith(`needs-human  ${id}`), shown);

    const refused = b.job('adopt', id);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /Ticket #7 is claimed by the factory instance alice-laptop\. If it has stopped, run adopt \S+ --force/);
    const adopted = b.job('adopt', id, '--force');
    assert.equal(adopted.code, 0, adopted.out);
    assert.match(adopted.out, /Adopted job \S+ from alice-laptop, on branch factory\//);
    const s = b.state(id);
    assert.deepEqual([s.stage, present(s.claim).instance, dig(s.adoptedFrom, 'instance')], ['needs-human', 'bob-desk', 'alice-laptop']);
    assert.equal(readFileSync(join(worktreeOf(s), 'a.txt'), 'utf8'), 'alice was here\n', "the adopted worktree holds the other instance's work");
    assert.ok(present(s.worktree).startsWith(b.root));
    const files = readdirSync(join(b.root, 'factory', 'jobs', id));
    assert.ok(files.includes('issue.md') && !files.includes('gate-1-unit-tests.log') && !files.includes('secret-note.md') && !files.includes('shared.json'), files.join(', '));
    assert.ok(readFileSync(join(b.root, 'factory', 'jobs', id, 'issue.md'), 'utf8').includes('See <root>/notes.md'), 'local paths never leave the machine');
    const comments = fakeTicket(b, 7).comments.map((c) => c.body).join('\n');
    assert.match(comments, /Factory-Release: alice-laptop [0-9a-f]{12}[\s\S]*Factory-Claim: bob-desk [0-9a-f]{12}/);
    // Adopting saved the job here, so it is shared again, now by this instance.
    assert.deepEqual(JSON.parse(b.job('team', '--json').out).map((r: Rec) => [r.instance, r.here]), [['bob-desk', true]]);
    assert.match(b.job('adopt', id).out, /is already here/);
  } finally { a.cleanup(); b.cleanup(); }
});

test('serve: the service runs a pass, answers health, and wakes only for a webhook carrying the secret (#137)', async () => {
  const r = makeRepo();
  const secret = ['webhook', 'secret', 'for', 'tests'].join('-');
  const serve = resolve(dirname(JOB), 'serve.mjs');
  const p = spawn(process.execPath, [serve, '--port', '0'], { cwd: r.root, env: commandEnv(r.root, { ...r.env, FACTORY_WEBHOOK_SECRET: secret }) });
  let out = '';
  p.stdout.on('data', (c) => { out += c; });
  p.stderr.on('data', (c) => { out += c; });
  const until = async (re: RegExp) => { for (let i = 0; i < 600 && !re.test(out); i++) await new Promise((d) => setTimeout(d, 100)); assert.match(out, re); };
  try {
    await until(/Pass 1 ended\./);
    const base = present(/Factory service: (http:\/\/\S+) /.exec(out), out)[1];
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.passes, 1);
    assert.deepEqual(health.lastSteps.map((st: Rec) => st.name), ['pull', 'collect', 'run']);
    assert.equal(health.lastSteps.at(-1).code, 0, out);
    const hook = (headers: Record<string, string>, body = '{"action":"labeled"}') => fetch(`${base}/webhook`, { method: 'POST', headers, body });
    let res = await hook({});
    assert.deepEqual([res.status, (await res.json()).error], [401, 'no signature, GitLab token or bearer token']);
    res = await hook({ authorization: 'Bearer wrong-secret-value-here' });
    assert.equal(res.status, 401);
    const body = '{"action":"labeled"}';
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    res = await hook({ 'x-hub-signature-256': signature }, body);
    assert.deepEqual([res.status, (await res.json()).from], [202, 'github']);
    res = await hook({ 'x-gitlab-token': secret });
    assert.equal(res.status, 202);
    assert.equal((await fetch(`${base}/jobs`)).status, 404);
  } finally {
    p.kill();
    await new Promise<void>((d) => { if (p.exitCode !== null) d(); else p.on('exit', () => d()); });
    r.cleanup();
  }
});

test('team: a fresh clone with the same instance restores the jobs it shared, with their work, as a CI run does (#138)', () => {
  const team = { team: { share: true } };
  const a = makeRepo(team);
  const b = makeRepo(team);
  const other = makeRepo(team);
  try {
    const origin = bareOrigin(a);
    b.g('remote', 'add', 'origin', origin);
    other.g('remote', 'add', 'origin', origin);
    for (const r of [a, b]) r.env.FACTORY_INSTANCE = 'ci-github';
    other.env.FACTORY_INSTANCE = 'someone-else';
    const id = createJob(a, '--title', 'Carry me over', '--no-setup').id;
    a.commit(id, 'carried.txt', 'from the last run\n');
    const blocked = a.job('block', id, '--reason', 'run ended');
    assert.equal(blocked.code, 0, blocked.out);
    assert.doesNotMatch(blocked.out, /Could not share/);
    const shared = JSON.parse(execFileSync('git', ['--git-dir', origin, 'show', `refs/factory/jobs/${id}:job.json`], { encoding: 'utf8' }));
    assert.equal(shared.stage, 'needs-human');
    assert.ok(shared.worktree.startsWith('<root>'), `the shared job.json carries no local path: ${shared.worktree}`);
    createJob(other, '--title', 'Not mine', '--no-setup');
    assert.match(makeRepo().job('restore').out, /restore needs team\.share on/);
    const restored = b.job('restore');
    assert.equal(restored.code, 0, restored.out);
    assert.equal(restored.out.trim(), `Restored 1 job(s) of ci-github: ${id}.`, "another instance's job is not restored");
    const s = b.state(id);
    assert.deepEqual([s.stage, s.blockedReason], ['needs-human', 'run ended']);
    assert.equal(readFileSync(join(worktreeOf(s), 'carried.txt'), 'utf8'), 'from the last run\n');
    assert.equal(s.adoptedFrom, undefined, 'a restored job is still its own');
    assert.equal(b.job('restore').out.trim(), 'Nothing to restore: every job ci-github shared is here.');
  } finally { a.cleanup(); b.cleanup(); other.cleanup(); }
});

test('team: restore carries on past a job it cannot place, undoes that job, lists it and exits 1; adopt undoes the same (#597)', () => {
  const team = { team: { share: true } };
  const a = makeRepo(team);
  const b = makeRepo(team);
  const c = makeRepo(team);
  try {
    const origin = bareOrigin(a);
    for (const r of [b, c]) r.g('remote', 'add', 'origin', origin);
    for (const r of [a, b]) r.env.FACTORY_INSTANCE = 'ci-github';
    c.env.FACTORY_INSTANCE = 'someone-else';
    const ids = ['First job', 'Second job', 'Third job'].map((title) => createJob(a, '--title', title, '--no-setup').id);
    for (const id of ids) assert.equal(a.job('block', id, '--reason', 'run ended').code, 0);
    const [first = '', second = '', third = ''] = ids;
    // The second job's worktree path is taken, so git cannot cut its worktree.
    const taken = (r: Repo) => join(r.root, '.factory', 'worktrees', second);
    const hasBranch = (r: Repo) => r.g('branch', '--list', `factory/${second}`).trim() !== '';
    mkdirSync(taken(b), { recursive: true });
    writeFileSync(join(taken(b), 'in-the-way.txt'), 'x\n');
    const out = b.job('restore');
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes(`Restored 2 job(s) of ci-github: ${first}, ${third}.`), out.out);
    assert.match(out.out, new RegExp(`ERROR: Could not restore 1 job\\(s\\) of ci-github:\\r?\\n  Could not create the worktree for ${second}: fatal: .*already exists\\r?\\nFix the cause and run restore again: it brings back only the jobs that are missing\\.`), out.out);
    assert.doesNotMatch(out.out, /Preparing worktree/);
    assert.equal(existsSync(join(b.root, 'factory', 'jobs', second)), false, 'the job that failed has no folder');
    assert.equal(hasBranch(b), false, 'the branch the fetch made is gone');
    assert.deepEqual([b.state(first).stage, b.state(third).stage], ['needs-human', 'needs-human']);
    rmSync(taken(b), { recursive: true, force: true });
    assert.equal(b.job('restore').out.trim(), `Restored 1 job(s) of ci-github: ${second}.`);
    assert.equal(hasBranch(b), true);

    mkdirSync(taken(c), { recursive: true });
    writeFileSync(join(taken(c), 'in-the-way.txt'), 'x\n');
    const adopted = c.job('adopt', second);
    assert.equal(adopted.code, 1, adopted.out);
    assert.match(adopted.out, new RegExp(`^ERROR: Could not create the worktree for ${second}: fatal: .*already exists\\r?\\n$`), adopted.out);
    assert.equal(hasBranch(c), false, 'adopt leaves no fetched branch behind');
    assert.equal(existsSync(join(c.root, 'factory', 'jobs', second)), false);
  } finally { a.cleanup(); b.cleanup(); c.cleanup(); }
});

/** A process the coordinator tests started, with everything it printed so far. */
interface Proc extends ChildProcessWithoutNullStreams { out: string }

test('coordinator: a worker that dies loses its lease, and the next worker resumes its job from the shared refs (#139)', async () => {
  // The worker sets its job up (a job.mjs command) before its first heartbeat, and beats every max(5 s, a third of the lease).
  // With the other job tests running beside it the setup alone took more than 8 s, so the lease lapsed before the first
  // heartbeat could name the job (#664). 30 s holds the setup; the default is 300 s.
  const LEASE_SECONDS = 30;
  const cfg = { tracker: { type: 'fake' }, team: { share: true }, coordinator: { leaseSeconds: LEASE_SECONDS, refreshSeconds: 10 } };
  const hub = makeRepo(cfg);
  const a = makeRepo(cfg);
  const b = makeRepo(cfg);
  const token = ['coordinator', 'token', 'for', 'tests'].join('-');
  const bin = (name: string) => resolve(dirname(JOB), name);
  const procs: Proc[] = [];
  const start = (r: Repo, file: string, argv: string[], env: NodeJS.ProcessEnv): Proc => {
    const p = Object.assign(spawn(process.execPath, [file, ...argv], { cwd: r.root, env: commandEnv(r.root, { ...r.env, FACTORY_COORDINATOR_TOKEN: token, ...env }) }), { out: '' });
    p.stdout.on('data', (c) => { p.out += c; });
    p.stderr.on('data', (c) => { p.out += c; });
    procs.push(p);
    return p;
  };
  const until = async (p: Proc, re: RegExp) => { for (let i = 0; i < 250 && !re.test(p.out); i++) await new Promise((d) => setTimeout(d, 100)); assert.match(p.out, re, procs.map((x) => x.out).join('\n----\n')); };
  // A process killed by a signal has a null exitCode and a signalCode instead.
  const exited = (p: Proc) => new Promise<void>((d) => { if (p.exitCode !== null || p.signalCode !== null) d(); else p.on('exit', () => d()); });
  try {
    const origin = bareOrigin(a);
    b.g('remote', 'add', 'origin', origin);
    const tickets = { next: 100, tickets: [{ id: 7, title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] };
    for (const r of [hub, a, b]) fakeState(r, tickets);
    // A run that never ends, writing its pid so the test can kill it with its worker; and a run that finishes the job.
    writeFileSync(join(a.root, 'hang.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync('hang.pid', String(process.pid));\nsetInterval(() => {}, 1000);\n");
    writeFileSync(join(b.root, 'finish.mjs'), `import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, [${JSON.stringify(JOB)}, 'reject', process.argv[2], '--reason', 'finished'], { stdio: 'inherit' });\n`);

    const hubProc = start(hub, bin('coordinator.mjs'), ['--port', '0'], {});
    await until(hubProc, /Factory coordinator: (http:\/\/\S+),/);
    const url = present(/Factory coordinator: (http:\/\/\S+),/.exec(hubProc.out), hubProc.out)[1];
    assert.equal((await fetch(`${url}/status`, { headers: { 'x-factory-worker': 'test' } })).status, 401, 'every request needs the token');
    const status = async () => (await (await fetch(`${url}/status`, { headers: { authorization: `Bearer ${token}`, 'x-factory-worker': 'test' } })).json()).queue;
    assert.deepEqual((await status()).map((t: Rec) => [t.ticket, t.state]), [[7, 'queued']]);

    const wa = start(a, bin('worker.mjs'), [], { FACTORY_COORDINATOR_URL: url, FACTORY_INSTANCE: 'worker-a', FACTORY_WORKER_RUN: join(a.root, 'hang.mjs') });
    await until(wa, /Leased ticket 7 \(L1\)\./);
    for (let i = 0; i < 300 && !existsSync(join(a.root, 'hang.pid')); i++) await new Promise((d) => setTimeout(d, 100));
    // The worker starts the run before its first heartbeat, so the run can write its pid before the coordinator hears the job.
    let leased = (await status())[0];
    for (let i = 0; i < 600 && !leased.jobId; i++) { await new Promise((d) => setTimeout(d, 100)); leased = (await status())[0]; }
    assert.deepEqual([leased.state, leased.worker], ['leased', 'worker-a']);
    assert.ok(leased.jobId, 'the first heartbeat names the job');
    // That heartbeat goes out right after the run starts, so on a loaded machine the run may not have written its pid yet (#690).
    for (let i = 0; i < 600 && !existsSync(join(a.root, 'hang.pid')); i++) await new Promise((d) => setTimeout(d, 100));
    // worker-a dies with its run: no release, no more heartbeats.
    wa.kill('SIGKILL');
    process.kill(Number(readFileSync(join(a.root, 'hang.pid'), 'utf8')), 'SIGKILL');
    await exited(wa);
    // Past the lease, so the coordinator lets worker-a's lease lapse when worker-b asks for work.
    await new Promise((d) => setTimeout(d, (LEASE_SECONDS + 1) * 1000));

    const wb = start(b, bin('worker.mjs'), ['--once'], { FACTORY_COORDINATOR_URL: url, FACTORY_INSTANCE: 'worker-b', FACTORY_WORKER_RUN: join(b.root, 'finish.mjs') });
    await exited(wb);
    assert.match(wb.out, new RegExp(`Leased ticket 7 \\(L2\\), resuming ${leased.jobId}\\.`), wb.out);
    assert.match(wb.out, /with \S+ at rejected: the coordinator marks the ticket done\./, wb.out);
    assert.equal(b.state(leased.jobId).stage, 'rejected', "worker-b finished worker-a's job");
    assert.deepEqual((await status()).map((t: Rec) => [t.ticket, t.state, t.lastWorker]), [[7, 'done', 'worker-b']]);
    assert.match(hubProc.out, /The lease on 7 lapsed: worker-a stopped sending heartbeats\./);
  } finally {
    for (const p of procs) if (p.exitCode === null) p.kill('SIGKILL');
    await Promise.all(procs.map(exited));
    for (const r of [hub, a, b]) r.cleanup();
  }
});

test('coordinator: a worker whose job setup outlasts the lease keeps the lease with heartbeats (#682)', async () => {
  // The lease is 15 s and the setup takes 40 s. The worker beats every 5 s (its minimum), so the lease holds only when
  // heartbeats go out while the setup runs; the coordinator looks for lapsed leases every 10 s (its minimum).
  const SETUP_MS = 40_000;
  const slowDir = mkdtempSync(join(tmpdir(), 'factory-slow-setup-'));
  const script = join(slowDir, 'slow-setup.mjs').replaceAll('\\', '/');
  writeFileSync(script, `setTimeout(() => {}, ${SETUP_MS});\n`);
  const cfg = { tracker: { type: 'fake' }, setup: [`node "${script}"`], coordinator: { leaseSeconds: 15, refreshSeconds: 10 } };
  const hub = makeRepo(cfg);
  const a = makeRepo(cfg);
  const token = ['coordinator', 'token', 'for', 'tests'].join('-');
  const bin = (name: string) => resolve(dirname(JOB), name);
  const procs: Proc[] = [];
  const start = (r: Repo, file: string, argv: string[], env: NodeJS.ProcessEnv): Proc => {
    const p = Object.assign(spawn(process.execPath, [file, ...argv], { cwd: r.root, env: commandEnv(r.root, { ...r.env, FACTORY_COORDINATOR_TOKEN: token, ...env }) }), { out: '' });
    p.stdout.on('data', (c) => { p.out += c; });
    p.stderr.on('data', (c) => { p.out += c; });
    procs.push(p);
    return p;
  };
  const exited = (p: Proc) => new Promise<void>((d) => { if (p.exitCode !== null || p.signalCode !== null) d(); else p.on('exit', () => d()); });
  try {
    const tickets = { next: 100, tickets: [{ id: 7, title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] };
    for (const r of [hub, a]) fakeState(r, tickets);
    writeFileSync(join(a.root, 'finish.mjs'), `import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, [${JSON.stringify(JOB)}, 'reject', process.argv[2], '--reason', 'finished'], { stdio: 'inherit' });\n`);
    const hubProc = start(hub, bin('coordinator.mjs'), ['--port', '0'], {});
    for (let i = 0; i < 250 && !/Factory coordinator: (http:\/\/\S+),/.test(hubProc.out); i++) await new Promise((d) => setTimeout(d, 100));
    const url = present(/Factory coordinator: (http:\/\/\S+),/.exec(hubProc.out), hubProc.out)[1];
    const began = Date.now();
    const wa = start(a, bin('worker.mjs'), ['--once'], { FACTORY_COORDINATOR_URL: url, FACTORY_INSTANCE: 'worker-a', FACTORY_WORKER_RUN: join(a.root, 'finish.mjs') });
    await exited(wa);
    const all = procs.map((x) => x.out).join('\n----\n');
    assert.ok(Date.now() - began >= SETUP_MS, `the setup ran for its ${SETUP_MS} ms\n${all}`);
    assert.doesNotMatch(wa.out, /took the lease back/, all);
    assert.match(wa.out, /with \S+ at rejected: the coordinator marks the ticket done\./, all);
    assert.doesNotMatch(hubProc.out, /lapsed/, all);
  } finally {
    for (const p of procs) if (p.exitCode === null) p.kill('SIGKILL');
    await Promise.all(procs.map(exited));
    for (const r of [hub, a]) r.cleanup();
    rmSync(slowDir, { recursive: true, force: true });
  }
});

test('coordinator: each worker proves who it is with its own token, takes only what it may, and every action is audited (#140)', async () => {
  const tok = (name: string) => [name, 'token', 'value', 'long'].join('-');
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const cfg = { tracker: { type: 'fake' }, coordinator: { leaseSeconds: 60, workers: { 'docs-bot': { tokenSha256: sha(tok('docs-bot')), labels: ['docs'] }, builder: { tokenSha256: sha(tok('builder')), stages: ['intake', 'build'], models: ['sonnet'] } } } };
  const hub = makeRepo(cfg);
  const w = makeRepo(cfg);
  const procs: Proc[] = [];
  const start = (r: Repo, file: string, argv: string[], env: NodeJS.ProcessEnv): Proc => {
    const p = Object.assign(spawn(process.execPath, [file, ...argv], { cwd: r.root, env: commandEnv(r.root, { ...r.env, ...env }) }), { out: '' });
    p.stdout.on('data', (c) => { p.out += c; });
    p.stderr.on('data', (c) => { p.out += c; });
    procs.push(p);
    return p;
  };
  const exited = (p: Proc) => new Promise<void>((d) => { if (p.exitCode !== null || p.signalCode !== null) d(); else p.on('exit', () => d()); });
  try {
    const tickets = { next: 100, tickets: [{ id: 7, title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] };
    for (const r of [hub, w]) fakeState(r, tickets);
    writeFileSync(join(w.root, 'finish.mjs'), `import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, [${JSON.stringify(JOB)}, 'reject', process.argv[2], '--reason', 'finished'], { stdio: 'inherit' });\nconsole.log('allowed', process.env.FACTORY_ALLOWED_STAGES, process.env.FACTORY_ALLOWED_MODELS);\n`);
    const h = start(hub, resolve(dirname(JOB), 'coordinator.mjs'), ['--port', '0'], {});
    for (let i = 0; i < 300 && !/Factory coordinator: (http:\/\/\S+),/.test(h.out); i++) await new Promise((d) => setTimeout(d, 100));
    const url = present(/Factory coordinator: (http:\/\/\S+),/.exec(h.out), h.out)[1];
    const as = (name: string, token: string) => ({ FACTORY_COORDINATOR_URL: url, FACTORY_INSTANCE: name, FACTORY_COORDINATOR_TOKEN: token, FACTORY_WORKER_RUN: join(w.root, 'finish.mjs') });
    const once = async (env: NodeJS.ProcessEnv) => { const p = start(w, resolve(dirname(JOB), 'worker.mjs'), ['--once'], env); await exited(p); return p.out; };
    assert.match(await once(as('builder', tok('docs-bot'))), /did not answer the lease: the token is not builder's/);
    assert.match(await once(as('stranger', tok('builder'))), /no worker "stranger" is configured/);
    assert.match(await once(as('docs-bot', tok('docs-bot'))), /Nothing is queued\./, 'a ticket without the docs label is not offered to docs-bot');
    const out = await once(as('builder', tok('builder')));
    assert.match(out, /Leased ticket 7 \(L1\)\./);
    assert.match(out, /allowed intake,build sonnet/, 'the run gets the worker\'s permissions');
    const id = present(/with (\S+) at rejected/.exec(out), out)[1];
    const job = w.state(present(id));
    assert.ok(job.history.every((e) => e.by === 'builder'), 'every history entry names the worker');
    const audit = readFileSync(join(hub.root, '.factory', 'coordinator-audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(audit.map((e) => [e.worker, e.action]), [['builder', 'refused'], ['stranger', 'refused'], ['builder', 'lease'], ['builder', 'release']]);
    assert.equal(audit.at(-1).jobId, id);
  } finally {
    for (const p of procs) if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
    await Promise.all(procs.map(exited));
    hub.cleanup();
    w.cleanup();
  }
});

/** Adds a bare origin remote, so hasOrigin() holds while the code host stays as it is. Returns its folder. */
function bareOrigin(r: Repo) {
  const origin = mkdtempSync(join(tmpdir(), 'factory-origin-'));
  execFileSync('git', ['init', '-q', '--bare', origin]);
  r.g('remote', 'add', 'origin', origin);
  const cleanup = r.cleanup;
  r.cleanup = () => { cleanup(); rmSync(origin, { recursive: true, force: true, maxRetries: 5 }); };
  return origin;
}

test('fake tracker: a lesson that starts waiting for a check gets one ticket, and its draft edits it (#129 AC24)', () => {
  const r = fakeRepo();
  try {
    bareOrigin(r);
    r.job('lesson', 'add', '--agents', 'builder', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L1');
    const before = fakeState(r).calls.length;
    const third = r.job('lesson', 'seen', 'L1');
    assert.ok(third.out.includes('Filed ticket #101 for lesson L1.'), third.out);
    const added = fakeState(r).calls.slice(before);
    assert.deepEqual(added.map((c) => c.method), ['findBySource', 'ensureLabel', 'create']);
    const [key, scope] = present(added[0]).args;
    assert.ok(str(key).startsWith('lesson:L1:'), str(key));
    assert.equal(scope, 'all');
    assert.deepEqual(present(added[1]).args, ['factory:triage']);
    assert.deepEqual(dig(present(added[2]).args[0], 'labels'), ['factory:triage']);
    assert.ok(fakeTicket(r, 101).body.split('\n').includes(`Factory-Source: ${key}`));

    const drafted = fakeState(r).calls.length;
    assert.equal(r.job('lesson', 'draft', 'L1', '--kind', 'spec-done').code, 0);
    assert.deepEqual(fakeState(r).calls.slice(drafted).map((c) => [c.method, c.args[0]]), [['edit', 101]]);
    assert.ok(fakeTicket(r, 101).title.startsWith('Turn lesson L1 into a check (spec-done): '), fakeTicket(r, 101).title);
  } finally { r.cleanup(); }
});

test('a lesson ticket whose created URL ends in no number keeps its message (#129 AC30)', () => {
  const r = makeRepo();
  try {
    const origin = bareOrigin(r);
    const stub = join(origin, 'gh.cjs');
    writeFileSync(stub, [
      "const args = process.argv.slice(2);",
      "const call = args.slice(0, 2).join(' ');",
      "if (args.includes('--body-file')) require('fs').readFileSync(0);",
      "if (call === 'issue list') console.log('[]');",
      "if (call === 'issue create') console.log('https://example.invalid/o/r/issues/abc');",
    ].join('\n'));
    delete r.env.FACTORY_NO_GH;
    r.env.FACTORY_GH = stub;
    r.job('lesson', 'add', '--agents', 'builder', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L1');
    const third = r.job('lesson', 'seen', 'L1');
    assert.equal(third.code, 0);
    assert.ok(third.out.includes('Could not file a ticket for lesson L1: issue create printed no issue number (abc). It is tried again on the next lesson command or learned.'), third.out);
    assert.equal(storedLesson(r, 'L1').promotion, undefined);
  } finally { r.cleanup(); }
});

test('records: a decision publishes the job\'s stage files, redacted and scanned, on the local records branch; republishing an unchanged record writes nothing (#103)', () => {
  const r = makeRepo({ records: { enabled: true } });
  try {
    const { id } = createJob(r, '--title', 'Records', '--body', 'b');
    const key = ['gh', 'p_', 'abcdefghij'.repeat(4)].join('');
    r.jobFile(id, 'spec.md', `# Spec\nWorks in ${r.root}.\n`);
    r.jobFile(id, 'build-1.md', `token ${key}\n`);
    r.jobFile(id, 'brief-spec.md', 'not published\n');
    const out = r.job('reject', id, '--reason', 'not wanted');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Record published: the branch factory-records of this repository, at jobs\/\S+\/ \(git show/);
    assert.match(out.out, /1 file\(s\) withheld by the secrets scan: build-1\.md\./);
    const files = r.g('ls-tree', '--name-only', `factory-records:jobs/${id}`).trim().split('\n');
    assert.deepEqual(files.sort(), ['index.md', 'issue.md', 'job.json', 'spec.md']);
    const spec = r.g('show', `factory-records:jobs/${id}/spec.md`);
    assert.ok(!spec.includes(r.root) && spec.includes('<root>'), spec);
    const projected = JSON.parse(r.g('show', `factory-records:jobs/${id}/job.json`));
    assert.equal(projected.recordVersion, 1);
    assert.ok(!('worktree' in projected) && !('usage' in projected));
    assert.match(r.g('show', `factory-records:jobs/${id}/index.md`), /### Withheld[^]*build-1\.md: github-token, line 1/);
    const record = present(r.state(id).record);
    assert.deepEqual([record.pending, record.pushed, record.link, present(record.withheld).map((w) => dig(w, 'name'))], [false, false, null, ['build-1.md']]);
    const tip = r.g('rev-parse', 'factory-records').trim();
    assert.equal(r.job('record', id).code, 0);
    assert.equal(r.g('rev-parse', 'factory-records').trim(), tip, 'an unchanged record writes no commit');
    assert.match(r.job('record', '--pending').out, /No record is pending\./);
    // No job named: the usage line, before any job is looked up (#596).
    const bare = r.job('record');
    assert.equal(bare.code, 1);
    assert.match(bare.out, /^ERROR: Usage: \S.* record <job> \| record --pending$/m);
    assert.ok(!bare.out.includes('undefined'), bare.out);
    assert.equal(r.g('branch', '--show-current').trim(), 'main', 'the checkout never moved');
  } finally { r.cleanup(); }
});

test('records: off by default, and the record command says so (#103)', () => {
  const r = makeRepo();
  try {
    const { id } = createJob(r, '--title', 'Records off', '--body', 'b');
    const out = r.job('reject', id, '--reason', 'no');
    assert.ok(!out.out.includes('Record'), out.out);
    assert.equal(r.state(id).record, undefined);
    assert.match(r.job('record', id).out, /Job records are off/);
    assert.equal(r.job('record', id).code, 0);
  } finally { r.cleanup(); }
});

test('records: a ticket job with an origin pushes its record to the records branch there, without force (#103)', () => {
  const r = makeRepo({ tracker: { type: 'fake' }, records: { enabled: true } });
  try {
    fakeState(r, FT1);
    const origin = bareOrigin(r);
    const stub = join(origin, 'gh.cjs');
    writeFileSync(stub, "if (process.argv.includes('--body-file')) require('fs').readFileSync(0);\n");
    delete r.env.FACTORY_NO_GH;
    r.env.FACTORY_GH = stub;
    const { id } = createJob(r, '7');
    const out = r.job('reject', id, '--reason', 'not wanted');
    assert.equal(out.code, 0, out.out);
    const record = present(r.state(id).record);
    assert.deepEqual([record.pushed, record.pending], [true, false], out.out);
    const remote = execFileSync('git', ['--git-dir', origin, 'ls-tree', '--name-only', `factory-records:jobs/${id}`], { encoding: 'utf8' });
    assert.ok(remote.split('\n').includes('index.md'), remote);
    assert.equal(execFileSync('git', ['--git-dir', origin, 'rev-parse', 'factory-records'], { encoding: 'utf8' }).trim(), record.commit);
  } finally { r.cleanup(); }
});
