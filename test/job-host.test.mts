// End-to-end tests of the job program: the code host: comments and the pull request body with local roots blanked, pinned merges and check waits, in factory/cli/job/host-merge.mts and host-text.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dig } from '../factory/lib/core/values.mts';
import { PR_DESCRIPTION } from './job-fixtures.mts';
import {
  PIECED_HOME,
  assertNoRoots,
  editJob,
  jobText,
  list,
  loggedBody,
  makeHost,
  makeRepo,
  onMain,
  passAllReviews,
  present,
  refuses,
  specDone,
  toApprove,
  toBuild,
  worktreeHead,
  worktreeOf,
} from './job-harness.mts';
import type { Host, JobState, Repo } from './job-harness.mts';

test('host: every issue comment has the local roots blanked, and local state keeps the raw text (#92)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  const forms = (p: string) => [p, p.replaceAll('\\', '/'), p.replaceAll('/', '\\')].map((f) => f.toLowerCase());
  const postedComment = (before: number) => {
    const lines = h.log().slice(before).split('\n').filter((l) => l.startsWith('issue comment 7 --body '));
    // The stage's trace entry (#726) is blanked too; the comment checked here is the one the command itself posts.
    for (const l of lines.filter((x) => x.includes('): **Trace: '))) assert.ok(!l.toLowerCase().includes(r.root.toLowerCase()), l);
    const own = lines.filter((l) => !l.includes('): **Trace: '));
    assert.equal(own.length, 1);
    return present(own[0]);
  };
  try {
    const id = toBuild(r, 7);
    const worktree = worktreeOf(r.state(id));
    const win = ['C:', 'Users', 'Ann'].join('\\');
    Object.assign(r.env, { HOME: win, USERPROFILE: win });
    const reason = [r.root, r.root.replaceAll('\\', '/'), r.root.replaceAll('/', '\\'), r.root.toUpperCase(), `${worktree}/a.txt`,
      `${win}\\b.txt`, `${win.replaceAll('\\', '/').toUpperCase()}/b.txt`, `${tmpdir()}/c.txt`].join(' ');
    let before = h.log().length;
    assert.equal(r.job('block', id, '--reason', reason).code, 0);
    const blocked = present(postedComment(before));
    assert.ok(blocked.includes(`**Factory** (job \`${id}\`): needs a human.`));
    assert.ok(blocked.includes('<root>'));
    for (const needle of [r.root, worktree, win, tmpdir()].flatMap(forms)) assert.ok(!blocked.toLowerCase().includes(needle), needle);
    assert.equal(r.state(id).blockedReason, reason, 'local state keeps the raw reason');
    assert.equal(present(r.state(id).history.at(-1)).note, reason);

    Object.assign(r.env, { HOME: '/home/ann', USERPROFILE: '/home/ann' });
    before = h.log().length;
    assert.equal(r.job('reject', id, '--reason', `${r.root}/z /home/ann/z`).code, 0);
    const rejected = present(postedComment(before));
    assert.ok(rejected.includes('rejected. <root>/z <root>/z'), rejected);
    for (const needle of [r.root, '/home/ann'].flatMap(forms)) assert.ok(!rejected.toLowerCase().includes(needle), needle);
  } finally { r.cleanup(); }
});

test('host: the pull request body is posted, edited and previewed with the local roots blanked, and pr.md keeps them (#218)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  Object.assign(r.env, { HOME: PIECED_HOME, USERPROFILE: PIECED_HOME });
  try {
    const id = toBuild(r, 7);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const worktree = worktreeOf(r.state(id));
    const roots = [r.root, worktree, PIECED_HOME];
    const notes = `Notes live in ${r.root}/notes/a.md, ${worktree}/b.md and ${PIECED_HOME}/c.md.`;
    const blanked = 'Notes live in <root>/notes/a.md, <root>/b.md and <root>/c.md.';
    const pr = PR_DESCRIPTION.replace('### Why\n', `### Why\n${notes}\n`);
    r.jobFile(id, 'pr.md', pr);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    passAllReviews(r, id);
    const created = loggedBody(h.log(), 'pr create ');
    assert.ok(created.includes(blanked), created);
    assertNoRoots(created, roots);
    assert.equal(jobText(r, id, 'pr.md'), pr, 'pr.md keeps the raw paths');

    const preview = r.job('pr-preview', id);
    assert.equal(preview.code, 0, preview.out);
    assert.ok(preview.out.includes(blanked), preview.out);
    assertNoRoots(preview.out, roots);

    onMain(r, 'b.txt', 'b\n');
    r.g('push', '-q', 'origin', 'main');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    const log = h.log();
    assert.equal(log.split('\n').filter((l) => l === 'pr edit 7 --body-file -').length, 1, log);
    const edited = loggedBody(log, 'pr edit 7 --body-file -');
    assert.ok(edited.includes(blanked), edited);
    assertNoRoots(edited, roots);
  } finally { r.cleanup(); }
});

test('host: the merge is pinned to the reviewed commit, a refusal waits, and a stale view still merges with the pin (#30, #37)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'factory/factory.config.json', JSON.stringify({ checks: [{ name: 'own', cmd: 'node check.js own' }] }));
    const pinned = present(r.state(id).lastGate).head;
    assert.deepEqual([present(r.state(id).hostCheck).when, present(r.state(id).hostCheck).next], ['approve', 'merge']);
    assert.match(h.log(), /\| `node check\.js own` \(this job's config\) \| passed \|/);
    assert.equal(r.state(id).blockedReason, 'Approval needed: Touches protected paths: factory/factory.config.json. The approver did not run: the rules already need a human. Review ' + present(r.state(id).pr).url);
    h.host({ merge: { code: 1, stderr: 'refused by a rule the view does not show' } });
    r.job('approve-human', id);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.hostCheck).rule], ['needs-human', 'host', 'approve', 'host-refused']);
    assert.match(present(s.blockedReason), /refused by a rule the view does not show Next: Check the pull request on the host/);
    assert.equal(existsSync(worktreeOf(s)), true, 'nothing recorded as merged');
    h.host({ view: { headRefOid: 'f'.repeat(40) } });
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    s = r.state(id);
    assert.ok(h.log().includes(`pr merge 7 --squash --match-head-commit ${pinned} --body-file -\n`));
    assert.deepEqual([s.stage, existsSync(worktreeOf(s)), h.tip(id)], ['merged', false, ''], 'the worktree and the remote branch go only after MERGED');
  } finally { r.cleanup(); }
});

test('host: a commit pushed after review re-gates before the base check, and a force-push before the last verdict waits (#30)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    const { worktree: wt, branch, lastGate } = r.state(id);
    assert.ok(wt !== null && lastGate);
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'pushed after review'], { cwd: wt });
    const pushed = worktreeHead(r, id);
    for (const args of [['push', '-q', 'origin', `HEAD:${branch}`], ['reset', '-q', '--hard', lastGate.head]]) execFileSync('git', args, { cwd: wt });
    onMain(r, 'm.txt', 'm\n');
    r.g('push', '-q', 'origin', 'main');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    let s = r.state(id);
    assert.deepEqual([s.stage, s.round, present(s.reopened).rule, worktreeHead(r, id), present(s.lastGate).head], ['gate', 2, 'head-moved', pushed, lastGate.head]);
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'base-1.md')), false, 'recheckBase did not run');
    assert.doesNotMatch(h.log(), /pr merge/);
    assert.deepEqual(s.attribution, { exemptHead: pushed }, 'the adopted head is exempt (#105 AC15)');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).attribution.failed, 0);
    assert.ok(jobText(r, id, 'gate-2.md').includes(`\n- \`${pushed.slice(0, 7)}\` pushed after review`), 'the person commit is listed as exempt');
    const main = r.g('rev-parse', 'main').trim();
    r.g('push', '-q', '-f', 'origin', `${r.g('commit-tree', `${main}^{tree}`, '-p', main, '-m', 'force').trim()}:refs/heads/${branch}`);
    passAllReviews(r, id);
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'review']);
    assert.match(present(s.blockedReason), /^Push refused: [\s\S]*reset or force-pushed/);
    assert.doesNotMatch(present(s.blockedReason), /could not be opened/);
    assert.match(r.job('approve-human', id).out, /nothing to approve/);
  } finally { r.cleanup(); }
});

test('host: a blocked pull request waits in host, approve-human retries, and a queued merge is recorded once it lands (#37)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ view: { mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: [{ name: 'ci/test', status: 'COMPLETED', conclusion: 'FAILURE' }] } });
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    assert.deepEqual([present(r.state(id).hostCheck).when, present(r.state(id).hostCheck).rule], ['approve', 'host-blocked']);
    assert.match(h.log(), /reviews all passed[^\n]*The host will refuse the merge: The host blocks the merge: a required review, ci\/test\./);
    assert.match(present(r.state(id).blockedReason), /^Approval needed: The host will refuse the merge/);
    r.job('approve-human', id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'host', 'approve']);
    assert.match(present(s.blockedReason), /a required review, ci\/test\. Next: Clear what blocks it, then approve-human to retry\.$/);
    assert.match(r.job('next', id).out, /WAITING ON HUMAN \(host\): /);
    assert.doesNotMatch(h.log(), /pr merge/);
    h.host({ merge: { queue: true } });
    r.job('approve-human', id);
    assert.deepEqual([present(r.state(id).hostCheck).rule, existsSync(worktreeOf(s)), h.tip(id) !== ''], ['host-queued', true, true]);
    assert.match(present(r.state(id).blockedReason), /The host queued the merge \(state OPEN\)[\s\S]*Next: Wait for the host's merge queue, then approve-human to record it\.$/);
    h.host({ view: { state: 'MERGED' } });
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(present(h.log().match(/pr merge/g)).length, 1, 'a landed merge is recorded, not merged again');
    assert.deepEqual(r.state(id).history.filter((e) => e.stage === 'gate' || e.stage === 'review').length, 2, 'no stage re-ran');
  } finally { r.cleanup(); }
});
// #211: an approved merge waits in approve for the host's checks that are still running, and `merge <id>` merges it.
const RUN = { __typename: 'CheckRun', name: 'ci/test', status: 'IN_PROGRESS' };
const RUNNING = { mergeStateStatus: 'BLOCKED', statusCheckRollup: [RUN] };
const iso = (ms: number) => new Date(ms).toISOString();
const lockFile = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'merge.lock');

const NOT_WAITING = (id: string) => `Job ${id} is not waiting for the host's checks, so there is nothing to merge.`;

// The job for issue 7 approved by the factory, and waiting for one running check.
function toWait(r: Repo, h: Host) {
  h.host({ view: RUNNING });
  const id = toApprove(r, 7, 'a.txt', 'a\n');
  assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Waiting for the host's checks \(ci\/test\)\./);
  return id;
}

test('host: running checks wait in approve and merge once they pass (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [] } });
    const id = toBuild(r, 7);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.match(refuses(r, id, 'merge', id), new RegExp(`Job ${id} is in "review", but this command needs: approve\\.`));
    passAllReviews(r, id);
    let s = r.state(id);
    assert.equal(present(present(s.pr).pushed).head, present(s.lastGate).head, 'the pushed head is recorded');
    assert.ok(Number.isFinite(Date.parse(present(present(s.pr).pushed).at)));
    assert.deepEqual([s.stage, s.checksWait, present(s.hostCheck).when, present(s.hostCheck).next, present(s.hostCheck).rule], ['approve', undefined, 'approve', 'pending', 'host-pending']);
    assert.match(h.log(), /reviews all passed[^\n]* The host's checks are still running; the merge will wait for them\.\n/);
    assert.doesNotMatch(h.log(), /will refuse/);
    assert.ok(refuses(r, id, 'merge', id).includes(NOT_WAITING(id)));
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.blockedReason, present(s.checksWait).by], ['approve', 'checks', 'review', null, 'factory']);
    assert.deepEqual([present(s.hostCheck).when, present(s.hostCheck).next, present(s.hostCheck).nextStep], ['merge', 'pending', `Wait: \`merge ${id}\` merges once the checks pass.`]);
    assert.match(h.log(), /the merge is approved \(by the factory\); waiting for the host's checks \(checks the host has not reported yet\), up to 30 minutes\./);
    const hint = `NEXT: node factory/bin/job.mjs merge ${id}   (the host's checks are still running: checks the host has not reported yet; each run waits up to 8 minutes, until ${iso(Date.parse(present(present(s.checksWait).since)) + 30 * 60000)} at the latest)`;
    assert.ok(out.includes(`Waiting for the host's checks (checks the host has not reported yet).\n[${id}] stage=approve round=1\n${hint}`), out);
    assert.ok(r.job('next', id).out.includes(hint));
    const approved = `Job ${id} is waiting for the host's checks, and its merge is already approved (by factory). Run: node factory/bin/job.mjs merge ${id}`;
    assert.ok(refuses(r, id, 'approve', id, '--decision', 'merge').includes(approved));
    assert.ok(refuses(r, id, 'approve', id).includes(approved));
    r.env.FACTORY_NO_GH = '1';
    assert.ok(refuses(r, id, 'merge', id).includes(`Job ${id} is waiting for the host's checks, but the host cannot be read here (GitHub is off or there is no pull request). Run merge where gh works, or reject the job.`));
    delete r.env.FACTORY_NO_GH;
    assert.equal(r.job('feedback', id, 'looks fine').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor, r.state(id).checksWait], ['approve', 'checks', s.checksWait]);
    refuses(r, id, 'gate', id);
    h.host({ view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [] }, checks: { view: {} } });
    assert.match(r.job('merge', id).out, /Merged \(factory\)/);
    const [watched, merged] = ['pr checks 7 --required --watch --fail-fast --interval 15\n', `pr merge 7 --squash --match-head-commit ${present(s.lastGate).head} --body-file -\n`].map((line) => h.log().indexOf(line));
    assert.ok(watched !== undefined && merged !== undefined && watched >= 0 && merged > watched, h.log());
    assert.deepEqual([r.state(id).stage, r.state(id).mergedBy, r.state(id).checksWait, existsSync(lockFile(r, id))], ['merged', 'factory', undefined, false]);
  } finally { r.cleanup(); }
});

test('host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  const entries = () => h.log().match(/the merge is approved \(by a human\)/g)?.length ?? 0;
  try {
    h.host({ view: RUNNING });
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    r.job('approve', id, '--decision', 'escalate', '--reason', 'look');
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'approval']);
    r.job('approve-human', id);
    const { since } = present(r.state(id).checksWait);
    assert.deepEqual([r.state(id).stage, r.state(id).prevStage, present(r.state(id).checksWait).by, entries()], ['approve', 'needs-human', 'human', 1]);
    h.host({ view: RUNNING, views: [{}] });
    assert.match(r.job('merge', id).out, /NEXT: node factory\/bin\/job\.mjs merge /);
    assert.deepEqual([r.state(id).waitingFor, present(r.state(id).checksWait).since, entries()], ['checks', since, 1], 'still pending: the same wait, no second comment');
    h.host({ view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci/lint', status: 'COMPLETED', conclusion: 'FAILURE' }, RUN] } });
    r.job('merge', id);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.hostCheck).rule, s.checksWait], ['needs-human', 'host', 'approve', 'host-blocked', undefined]);
    h.host({ view: RUNNING });
    r.job('approve-human', id);
    assert.deepEqual([r.state(id).stage, present(r.state(id).checksWait).by], ['approve', 'human']);
    editJob(r, id, (j) => { present(j.checksWait).since = iso(Date.now() - 31 * 60000); });
    let before = h.log().length;
    r.job('merge', id);
    s = r.state(id);
    assert.doesNotMatch(h.log().slice(before), /pr checks/, 'a slice of 0 watches nothing');
    assert.deepEqual([s.stage, s.waitingFor, present(s.hostCheck).rule], ['needs-human', 'host', 'host-slow-checks']);
    assert.match(present(s.blockedReason), /^The host's checks are still running after \d+ minutes: ci\/test\. Next: Find out why the checks have not finished; once they pass, approve-human to retry\.$/);
    r.job('approve-human', id);
    assert.notEqual(present(r.state(id).checksWait).since, since, 'a new wait');
    editJob(r, id, (j) => { present(j.checksWait).since = iso(Date.now() - 30 * 60000 + 5000); });
    h.host({ view: RUNNING, checks: { hangMs: 180000 } });
    before = h.log().length;
    const started = Date.now();
    r.job('merge', id);
    // The wait has 5 seconds left and the checks hang for 180: the merge must stop at its own limit, not wait out the hang.
    // 150 seconds leaves room for a busy machine, where starting the processes alone took over 60 (#677, #707), and is still under the hang.
    assert.ok(Date.now() - started < 150000, `merge took ${Date.now() - started} ms`);
    assert.match(h.log().slice(before), /pr checks 7 --required --watch --fail-fast --interval 15\n/);
    assert.equal(present(r.state(id).hostCheck).rule, 'host-slow-checks');
    h.host({ view: {} });
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(r.state(id).mergedBy, 'human');
  } finally { r.cleanup(); }
});

test('host: a merge run whose job changed, or that finds another run, merges nothing (#211)', () => {
  const inRepo = (drive: (r: Repo, h: Host, id: string) => void) => { const r = makeRepo(); const h = makeHost(r); try { drive(r, h, toWait(r, h)); } finally { r.cleanup(); } };
  inRepo((r, h, id) => {
    for (const change of [(j: JobState) => { present(j.checksWait).since = iso(Date.now() - 60000); }, (j: JobState) => { j.stage = 'rejected'; }]) {
      const s = r.state(id);
      change(s);
      const text = `${JSON.stringify(s, null, 2)}\n`;
      h.host({ view: RUNNING, checks: { write: { file: join(r.root, 'factory', 'jobs', id, 'job.json'), text }, view: {} } });
      const before = h.log().length;
      const out = r.job('merge', id);
      assert.equal(out.code, 0, out.out);
      assert.match(out.out, /The job changed while merge was waiting; nothing was merged\./);
      assert.equal(jobText(r, id, 'job.json'), text);
      assert.doesNotMatch(h.log().slice(before), /pr merge/);
      assert.equal(existsSync(lockFile(r, id)), false);
    }
  });
  inRepo((r, h, id) => {
    const at = iso(Date.now());
    writeFileSync(lockFile(r, id), JSON.stringify({ pid: process.pid, at }));
    const [job, lock, before] = [jobText(r, id, 'job.json'), readFileSync(lockFile(r, id), 'utf8'), h.log().length];
    const out = r.jobProcess('merge', id);
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /^Another merge run is already waiting for this job's checks; nothing was done\./);
    assert.equal(out.out.trim().split('\n').at(-1), `NEXT: another merge run is already waiting for this job's checks (started ${at}). Advance other jobs; run node factory/bin/job.mjs merge ${id} again once that run has ended.`);
    assert.ok(!out.out.includes('NEXT: node factory/bin/job.mjs merge'));
    assert.deepEqual([jobText(r, id, 'job.json'), readFileSync(lockFile(r, id), 'utf8')], [job, lock]);
    assert.doesNotMatch(h.log().slice(before), /pr checks/);
    writeFileSync(lockFile(r, id), JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid, at }));
    h.host({ view: RUNNING, checks: { view: {} } });
    assert.match(r.jobProcess('merge', id).out, /Merged \(factory\)/, 'a dead run leaves a stale lock');
    assert.match(h.log().slice(before), /pr checks/);
    assert.equal(existsSync(lockFile(r, id)), false);
  });
  inRepo((r, h, id) => {
    writeFileSync(lockFile(r, id), 'not json');
    h.host({ view: RUNNING, checks: { view: {} } });
    assert.match(r.job('merge', id).out, /Merged \(factory\)/);
    assert.equal(existsSync(lockFile(r, id)), false);
  });
  inRepo((r, h, id) => {
    assert.equal(r.job('block', id, '--reason', 'stop').code, 0);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.checksWait], ['needs-human', null, 'approve', undefined]);
  });
});

test('host: a refused merge whose checks are still running waits, and reject ends the wait (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    // tryMerge's one read is clean, so the merge is tried; the host refuses it, and doMerge's read shows a running check.
    h.host({ view: RUNNING, views: [{}], merge: { code: 1, stderr: 'Required status check "ci/test" is in progress' } });
    const before = h.log().length;
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    assert.match(out, /Waiting for the host's checks \(ci\/test\)\./);
    const calls = h.log().slice(before).split('\n').filter((l) => l.startsWith('pr '));
    assert.deepEqual(calls.map((l) => l.split(' ').slice(0, 2).join(' ')), ['pr view', 'pr merge', 'pr view'], 'the merge was tried, refused, and read again');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.blockedReason, present(s.checksWait).by], ['approve', 'checks', 'review', null, 'factory']);
    assert.deepEqual([present(s.hostCheck).when, present(s.hostCheck).next, present(s.hostCheck).rule], ['merge', 'pending', 'host-pending']);
    assert.equal(h.log().match(/the merge is approved \(by the factory\); waiting for the host's checks/g)?.length, 1, 'one entry comment');
    assert.equal(r.job('reject', id, '--reason', 'not wanted').code, 0);
    const rejected = r.state(id);
    assert.deepEqual([rejected.stage, rejected.waitingFor, 'checksWait' in rejected], ['rejected', null, false]);
    assert.match(refuses(r, id, 'merge', id), new RegExp(`Job ${id} is in "rejected", but this command needs: approve\\.`));
  } finally { r.cleanup(); }
});

test('host: reject marks the job rejected first, says what the host refused, and deletes a pushed branch with no pull request (#592)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    assert.ok(h.tip(id), 'the branch is on origin');
    h.host({ close: { code: 1, stderr: 'HTTP 503: service unavailable' } });
    const out = r.job('reject', id, '--reason', 'not wanted');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /^Rejected\.$/m);
    assert.match(out.out, /^Could not close pull request #7: HTTP 503: service unavailable\. Close it on the host\.$/m);
    assert.equal(r.state(id).stage, 'rejected');
    assert.equal(h.tip(id), '', 'the branch is gone from origin');
    // A branch that was pushed but never got a pull request is deleted too.
    const other = toBuild(r, 'Pushed only');
    const branch = String(r.state(other).branch);
    r.commit(other, 'b.txt', 'b\n');
    execFileSync('git', ['push', '-q', 'origin', branch], { cwd: String(r.state(other).worktree) });
    assert.match(r.g('ls-remote', h.origin, branch), /\S/);
    const rejected = r.job('reject', other, '--reason', 'no');
    assert.equal(rejected.code, 0, rejected.out);
    assert.equal(r.state(other).pr ?? null, null);
    assert.equal(r.g('ls-remote', h.origin, branch).trim(), '', 'the pushed branch is gone from origin');
  } finally { r.cleanup(); }
});

test('host: a partly present waiting state is an ordinary approve job (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    const approver = /NEXT: delegate to agent "factory-approver"/;
    for (const checksWait of [undefined, null, [], { by: 'robot', since: iso(Date.now()) }]) {
      editJob(r, id, (j) => Object.assign(j, { waitingFor: 'checks', checksWait }));
      assert.match(r.job('next', id).out, approver, JSON.stringify(checksWait));
      const queue = r.job('queue');
      assert.equal(queue.code, 0, queue.out);
      assert.match(String(dig(list(dig(JSON.parse(queue.out), 'running')).find((j) => dig(j, 'id') === id), 'next')), approver);
      assert.ok(refuses(r, id, 'merge', id).includes(NOT_WAITING(id)));
    }
    editJob(r, id, (j) => Object.assign(j, { checksWait: { by: 'factory', since: iso(Date.now()) }, hostCheck: { blockers: null } }));
    assert.match(r.job('next', id).out, /NEXT: node factory\/bin\/job\.mjs merge \S+ {3}\(the host's checks are still running: checks the host has not reported yet; each run waits up to 8 minutes, until \S+ at the latest\)/);
    editJob(r, id, (j) => Object.assign(j, { checksWait: null }));
    r.job('approve', id, '--decision', 'escalate', '--reason', 'look');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, 'checksWait' in s], ['needs-human', 'approval', false]);
  } finally { r.cleanup(); }
});

test('host: a merge blocked by unresolved conversations names them by place in the wait and in status, never by their text, from every page (#684, #693)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  const words = ['UNTRUSTED', 'THREAD', 'WORDS'].join('-');
  const node = (path: string, line: number, isResolved = false) => ({ id: `T-${path}`, isResolved, isOutdated: false, path, line, viewerCanResolve: true, comments: { nodes: [{ body: words, createdAt: '2026-12-25T10:00:00Z', author: { login: 'ann', __typename: 'User' } }] } });
  const page = (nodes: unknown[], hasNextPage: boolean, endCursor: string | null) => ({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage, endCursor }, nodes } } } } });
  const threads = [page([node('src/a.ts', 3)], true, 'Y3Vyc29yOjE='), page([node('src/b.ts', 9), node('src/c.ts', 1, true)], false, null)];
  try {
    h.host({ view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci/test', status: 'COMPLETED', conclusion: 'SUCCESS' }] }, threads });
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    // A push older than hostWaitMinutes: no wait for checks the host has not reported yet.
    editJob(r, id, (j) => { present(present(j.pr).pushed).at = iso(Date.now() - 31 * 60000); });
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    const s = r.state(id);
    const named = 'The host blocks the merge: 2 unresolved conversations (src/a.ts:3, src/b.ts:9), or a ruleset or another branch rule.';
    assert.deepEqual([s.stage, s.waitingFor, present(s.hostCheck).rule, present(s.hostCheck).blockers], ['needs-human', 'host', 'host-blocked', ['2 unresolved conversations (src/a.ts:3, src/b.ts:9), or a ruleset or another branch rule']]);
    assert.ok(present(s.blockedReason).startsWith(named), String(s.blockedReason));
    const status = r.job('status', id).out;
    assert.ok(status.includes(named), status);
    assert.match(h.log(), /^api graphql -F owner=\{owner\} -F name=\{repo\} -F number=7 -f query=query\(/m);
    assert.match(h.log(), / -f after=Y3Vyc29yOjE=$/m, 'the second page is read after the first page\'s cursor');
    for (const seen of [jobText(r, id, 'job.json'), status, h.log()]) assert.ok(!seen.includes(words), 'a thread\'s text is never stored, shown or posted');
    assert.doesNotMatch(h.log(), /pr merge/);
  } finally { r.cleanup(); }
});
