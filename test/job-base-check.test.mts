// End-to-end tests of the job program: the base check at merge time and the pin to the reviewed head, in factory/cli/job/host-merge.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILD_NOTE,
  review,
} from './job-fixtures.mts';
import {
  branchHead,
  gatedLines,
  jobText,
  makeRepo,
  onMain,
  passAllReviews,
  present,
  toApprove,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

// Round 1 was reviewed, then main changed the same file: the base check sends the job back to build for
// round 2, and the builder starts by merging main, which leaves the conflict markers in the worktree.
function reopenOnConflict(r: Repo, file: string, jobText1: string, mainText: string) {
  const id = toApprove(r, `Write ${file}`, file, jobText1);
  const reviewedHead = present(r.state(id).lastGate).head;
  const tip = onMain(r, file, mainText);
  assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
  spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(r.state(id)) });
  return { id, reviewedHead, tip };
}

test('base check: the base moved and merges cleanly, so the job is re-gated and merges with no new review', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    const gated = present(r.state(id).lastGate);
    assert.match(r.job('pr-preview', id).out, new RegExp(`These ran on this exact commit \\(${gated.head.slice(0, 7)}, checked against main at ${gated.base.slice(0, 7)}\\) before any reviewer saw it\\.`));
    const tip = onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.mergedBy, s.round, s.gateFailures, s.mistakes, Object.keys(s.verdicts)], ['merged', 'factory', 1, 0, [], ['1']]);
    assert.equal(readFileSync(join(r.root, 'a.txt'), 'utf8'), 'a\n');
    assert.equal(readFileSync(join(r.root, 'b.txt'), 'utf8'), 'b\n');
    const file = jobText(r, id, 'base-1.md');
    assert.match(file, /^# Base check, round 1: PASS\n\nThe base branch moved/);
    assert.match(file, new RegExp(`Checked against main at ${tip.slice(0, 7)}\\.`));
    assert.deepEqual(gatedLines(file), [`Gated commit: ${present(s.lastGate).head}.`], 'the base check names the merged head');
    assert.deepEqual([present(s.lastGate).rechecked, present(s.lastGate).base], [true, tip]);
    assert.deepEqual([s.reroutes, s.surfaces], [undefined, ['logic']], 'the base check never re-routes');
    assert.ok(r.g('rev-list', '--parents', '-n', '1', present(s.lastGate).head).trim().split(' ').slice(1).includes(tip), 'the merged head has the main tip as a parent');
    assert.ok(s.history.some((h) => h.note === `base moved: merged ${tip.slice(0, 7)} and re-checked`));
    const preview = r.job('pr-preview', id).out;
    assert.match(preview, new RegExp(`These ran on this exact commit \\(${present(s.lastGate).head.slice(0, 7)}\\) after the factory merged main at ${tip.slice(0, 7)} into the branch`));
    assert.doesNotMatch(preview, /before any reviewer saw it/);
  } finally { r.cleanup(); }
});

test('base check: a human who approved is not asked again when the base merges cleanly', () => {
  const r = makeRepo({ approval: { auditRate: 0, autoMerge: true, escalatePaths: ['billing.txt'] } });
  try {
    const id = toApprove(r, 'Touch billing', 'billing.txt', '10\n');
    assert.equal(r.state(id).waitingFor, 'approval');
    const tip = onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.mergedBy], ['merged', 'human']);
    const notes = s.history.filter((h) => h.stage === 'needs-human').map((h) => h.note);
    assert.match(present(notes[0]), /Touches protected paths/);
    assert.deepEqual(notes.slice(1), [`base moved: merged ${tip.slice(0, 7)} and re-checked`], 'never blocked again, only the base check noted');
    assert.match(jobText(r, id, 'base-1.md'), /^# Base check, round 1: PASS/);
  } finally { r.cleanup(); }
});

test('base check: a conflict with the moved base goes back to the builder, then through gate and every review again', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write a', 'a.txt', 'job\n');
    const gateFile = jobText(r, id, 'gate-1.md');
    const gatedHead = present(r.state(id).lastGate).head;
    const tip = onMain(r, 'a.txt', 'main\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.gateFailures, s.mistakes, s.blockedReason, s.waitingFor], ['build', 2, 0, [], null, null]);
    assert.equal(present(s.history.at(-1)).note, 'base moved: see base-1.md');
    assert.equal(branchHead(r, id), gatedHead, 'the merge was aborted');
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: worktreeOf(s), encoding: 'utf8' }), '');
    const file = jobText(r, id, 'base-1.md');
    assert.match(file, /^# Base check, round 1: FAIL/);
    assert.match(file, new RegExp(`main at ${tip.slice(0, 7)}`));
    assert.match(file, /Merge main into the branch and resolve the conflicts/);
    assert.equal(jobText(r, id, 'gate-1.md'), gateFile, 'the gate file of the reviewed round is untouched');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-2.md')), false);

    assert.deepEqual(s.reopened, { round: 2, rule: 'base-conflict', reviewedHead: gatedHead, base: tip });

    spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(s) });
    r.commit(id, 'a.txt', 'job and main\n', 'merge main and resolve');
    const gate = r.job('gate', id).out;
    assert.match(gate, /Gate PASSED/);
    assert.deepEqual([r.state(id).stage, r.state(id).verdicts['2']], ['review', {}]);
    const gated2 = present(r.state(id).lastGate).head;
    assert.deepEqual(present(r.state(id).panels)['2'], { reviewers: ['code'], rule: 'conflict-only', reason: 'only the base conflict was resolved', beyond: [], ranges: { code: { from: null, to: gated2, rule: 'merge-in-range' } } });
    assert.match(gate, /"factory-reviewer-code" \(model [^)]+, whole diff\)/, 'a merge in the range gives the whole diff');
    const gate2 = jobText(r, id, 'gate-2.md');
    assert.match(gate2, /^# Gate, round 2: PASS/);
    assert.match(gate2, /## Review panel\n\nRule: conflict-only\. Reviewers: code\. Reason: only the base conflict was resolved\.\nBeyond the conflict: none\./);
    assert.match(gate, /NEXT: delegate to these reviewer agents, in parallel if your harness can: "factory-reviewer-code" \(model [^)]+\)\. /);
    assert.doesNotMatch(gate, /factory-reviewer-qa/);

    r.jobFile(id, 'review-2-qa.md', review('pass', 'ok'));
    const qa = r.job('verdict', id, 'qa', 'pass');
    assert.equal(qa.code, 1);
    assert.match(qa.out, /"qa" is not on the round 2 review panel\. Reviewers this round: code/);
    const nobody = r.job('verdict', id, 'nobody', 'pass');
    assert.equal(nobody.code, 1);
    assert.match(nobody.out, /"nobody" is not a reviewer on this job\. Reviewers: code, qa/);
    passAllReviews(r, id);
    assert.equal(r.state(id).stage, 'approve', 'the code reviewer alone completes a conflict-only round');
    assert.match(r.job('pr-preview', id).out, /- Round 2: code pass \(conflict-only: one reviewer\)/);
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
  } finally { r.cleanup(); }
});

test('base check: base conflicts at merge count against maxBaseRounds, so three in a row go back to the builder and the fourth to a human (#190)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write a', 'a.txt', 'job\n');
    assert.deepEqual([r.state(id).round, r.state(id).baseRounds], [1, 0], 'a new job starts with no base-conflict rounds');
    for (const n of [1, 2, 3]) {
      onMain(r, 'a.txt', `main ${n}\n`);
      assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
      const s = r.state(id);
      assert.deepEqual([s.stage, s.round, s.baseRounds, present(s.reopened).rule], ['build', n + 1, n, 'base-conflict']);
      spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(s) });
      r.commit(id, 'a.txt', `job and main ${n}\n`, `merge main and resolve, round ${n + 1}`);
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      passAllReviews(r, id);
      assert.equal(r.state(id).stage, 'approve');
    }
    onMain(r, 'a.txt', 'main 4\n');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.round, s.baseRounds], ['needs-human', 'approval', 'approve', 4, 3]);
    assert.equal(s.blockedReason, 'The base branch moved and merging it into the branch conflicts, and all 3 base-conflict rounds (maxBaseRounds) are used.');
  } finally { r.cleanup(); }
});

test('base check: a resolution that also changes another file brings back the full review panel', () => {
  const r = makeRepo();
  try {
    const { id } = reopenOnConflict(r, 'a.txt', 'job\n', 'main\n');
    writeFileSync(join(worktreeOf(r.state(id)), 'c.txt'), 'unrelated\n');
    r.commit(id, 'a.txt', 'job and main\n', 'merge main and resolve');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const panels = present(r.state(id).panels);
    assert.deepEqual([present(panels['2']).rule, present(panels['2']).reviewers], ['full', ['code', 'qa']]);
    assert.ok(present(panels['2']).beyond.includes('c.txt'));
    assert.match(jobText(r, id, 'gate-2.md'), /Rule: full\. Reviewers: code, qa\. Reason: the resolution changes lines outside the conflict\.\nBeyond the conflict: .*c\.txt/);
    r.jobFile(id, 'review-2-code.md', review('pass', 'ok'));
    assert.match(r.job('verdict', id, 'code', 'pass').out, /Waiting on: qa/);
    r.jobFile(id, 'review-2-qa.md', review('pass', 'ok'));
    r.job('verdict', id, 'qa', 'pass');
    assert.equal(r.state(id).stage, 'approve');
  } finally { r.cleanup(); }
});

test('base check: when the reviewed head is no longer in the branch, the round gets the full panel', () => {
  const r = makeRepo();
  try {
    const { id } = reopenOnConflict(r, 'a.txt', 'job\n', 'main\n');
    const wt = worktreeOf(r.state(id));
    spawnSync('git', ['merge', '--abort'], { cwd: wt });
    execFileSync('git', ['reset', '-q', '--hard', 'main'], { cwd: wt });
    r.commit(id, 'a.txt', 'job and main\n', 'redo the work on main');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const rewritten = { from: null, to: present(r.state(id).lastGate).head, rule: 'not-ancestor' };
    assert.deepEqual(present(r.state(id).panels)['2'], { reviewers: ['code', 'qa'], rule: 'full', reason: 'the resolution could not be read', beyond: [], ranges: { code: rewritten, qa: rewritten } });
  } finally { r.cleanup(); }
});

test('base check: leading blank lines do not shift the conflict, so only edits beyond it bring back the full panel', () => {
  for (const [after, rule] of [['tail\n', 'conflict-only'], ['TAIL\n', 'full']]) {
    const r = makeRepo();
    try {
      const { id } = reopenOnConflict(r, 'p.txt', '\n\njob\ntail\n', '\n\nmain\ntail\n');
      r.commit(id, 'p.txt', `\n\njob and main\n${after}`, 'merge main and resolve');
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      const panel = present(present(r.state(id).panels)['2']);
      assert.equal(panel.rule, rule, after);
      if (rule === 'full') assert.ok(panel.beyond.some((b) => b.startsWith('p.txt')), panel.beyond.join());
    } finally { r.cleanup(); }
  }
});

test('base check: a conflicted file with a non-ASCII name is matched across every git command', () => {
  const r = makeRepo();
  try {
    const { id } = reopenOnConflict(r, 'ä.txt', 'job\n', 'main\n');
    r.commit(id, 'ä.txt', 'job and main\n', 'merge main and resolve');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(present(r.state(id).panels)['2']).rule, 'conflict-only', present(present(r.state(id).panels)['2']).reason);
  } finally { r.cleanup(); }
});

test('base check: a file the base deleted and the job changed is all conflict, because git reports it as modify/delete', () => {
  const r = makeRepo();
  try {
    onMain(r, 'm.txt', 'one\n');
    const id = toApprove(r, 'Change m', 'm.txt', 'job\n');
    r.g('rm', '-q', 'm.txt');
    r.g('commit', '-q', '-m', 'main: drop m.txt');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(r.state(id)) });
    r.commit(id, 'm.txt', 'job, kept\n', 'merge main and keep m.txt');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(present(r.state(id).panels)['2']).rule, 'conflict-only', present(present(r.state(id).panels)['2']).reason);
  } finally { r.cleanup(); }
});

test('base check: a clean merge that fails the gate goes back to the builder with the merge commit kept', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    writeFileSync(join(r.root, 'check.js'), 'const fs = require("fs");\nif (fs.existsSync("a.txt") && fs.existsSync("b.txt")) { console.error("a and b clash"); process.exit(1); }\n');
    const tip = onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.gateFailures, s.mistakes], ['build', 2, 0, []]);
    const file = jobText(r, id, 'base-1.md');
    assert.match(file, /^# Base check, round 1: FAIL/);
    assert.match(file, /Check `node check\.js` failed/);
    assert.match(file, /a and b clash/);
    assert.ok(r.g('rev-list', '--parents', '-n', '1', branchHead(r, id)).trim().split(' ').slice(1).includes(tip));
    assert.equal(existsSync(join(r.root, 'a.txt')), false, 'nothing merged into main');

    assert.equal(present(s.reopened).rule, 'base-checks');
    r.commit(id, 'check.js', 'process.exit(0);\n', 'fix the clash');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const panel = present(present(r.state(id).panels)['2']);
    assert.deepEqual([panel.rule, panel.beyond], ['full', ['check.js']], 'a fix is beyond the conflict');
  } finally { r.cleanup(); }
});

test('base check: a log that cannot be written blocks the merge with a message that names no local path', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    writeFileSync(join(r.root, 'check.js'), 'const fs = require("fs");\nif (fs.existsSync("a.txt") && fs.existsSync("b.txt")) { console.error("a and b clash"); process.exit(1); }\n');
    onMain(r, 'b.txt', 'b\n');
    mkdirSync(join(r.root, 'factory', 'jobs', id, 'base-1-main-check.log'));
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merge failed\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.match(present(s.blockedReason), /^Merge failed: Could not write base-1-main-check\.log in the job folder \([A-Z]+\)\.$/);
    assert.ok(!present(s.blockedReason).includes(r.root));
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'base-1.md')), false);
    assert.equal(existsSync(join(r.root, 'a.txt')), false, 'nothing merged into main');
  } finally { r.cleanup(); }
});

test('pin: a branch reset to a commit without the reviewed head is not merged, and waits for a person (#30)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    const wt = worktreeOf(r.state(id));
    execFileSync('git', ['reset', '-q', '--hard', 'HEAD~1'], { cwd: wt });
    r.commit(id, 'other.txt', 'unreviewed\n');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.match(present(s.blockedReason), /reset or force-pushed.*Send it back with feedback, or reject it\.$/);
    assert.equal(existsSync(join(r.root, 'other.txt')), false, 'nothing merged into main');
  } finally { r.cleanup(); }
});

test('pin: a commit added after review re-gates as a new round with the full panel, once the worktree is clean (#30)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    const pinned = present(r.state(id).lastGate).head;
    r.commit(id, 'late.txt', 'unreviewed\n');
    const late = branchHead(r, id);
    writeFileSync(join(worktreeOf(r.state(id)), 'scratch.txt'), 'dirty\n');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.round, s.reopened], ['needs-human', 'approval', 'approve', 1, undefined]);
    assert.ok(present(s.blockedReason).startsWith(`Re-gate failed: Could not fast-forward the worktree to ${late.slice(0, 7)}`), present(s.blockedReason));
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'build-2.md')), false);
    rmSync(join(worktreeOf(s), 'scratch.txt'));
    assert.match(r.job('approve-human', id).out, /goes through the gate again/);
    s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.reopened], ['gate', 2, { round: 2, rule: 'head-moved', reviewedHead: pinned }]);
    assert.match(r.job('next', id).out, /the branch moved after review/);
    assert.equal(jobText(r, id, 'build-2.md').startsWith(BUILD_NOTE.trimEnd()), true);
    assert.match(jobText(r, id, 'build-2.md'), new RegExp(`\\n## Carried forward\\n[\\s\\S]*${pinned}[\\s\\S]*${late}`));
    assert.match(jobText(r, id, 'merge-1.md'), new RegExp(`${pinned}[\\s\\S]*${late}`));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(present(present(r.state(id).panels)[2]).reviewers, ['code', 'qa']);
    assert.equal(present(r.state(id).lastGate).head, late);
    assert.deepEqual(present(present(r.state(id).panels)[2]).ranges.code, { from: pinned, to: late, rule: 'delta' }, 'the moved head descends from the reviewed one');
    assert.equal(r.g('rev-parse', 'main').trim(), present(r.state(id).lastGate).base, 'nothing reached main');
  } finally { r.cleanup(); }
});
