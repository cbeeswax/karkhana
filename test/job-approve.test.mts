// End-to-end tests of the job program: approve: protected paths, the approver skip and the charter, in factory/cli/job/approve.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CODE_DECISION_TITLE,
  isCodeDecision,
  renderCodeDecision,
} from '../factory/lib/core.mts';
import {
  BUILD_NOTE,
  PR_DESCRIPTION,
  review,
} from './job-fixtures.mts';
import {
  jobText,
  makeHost,
  makeRepo,
  onMain,
  passAllReviews,
  passReviews,
  present,
  refuses,
  specDone,
  toApprove,
  toBuild,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

test('protected paths escalate to a human, who can then approve the merge', () => {
  const r = makeRepo({ approval: { auditRate: 0, autoMerge: true, escalatePaths: ['**/billing/**'] } });
  try {
    const id = toBuild(r, 'Touch billing');
    specDone(r, id);
    mkdirSync(join(worktreeOf(r.state(id)), 'billing'));
    r.commit(id, 'billing/price.txt', '10\n');
    r.job('gate', id);
    assert.match(present(passReviews(r, id)).out, /Escalated to a human by the rules; the approver did not run\./);
    assert.match(present(r.state(id).blockedReason), /Touches protected paths: billing\/price\.txt/);
    assert.equal(existsSync(join(r.root, 'billing', 'price.txt')), false, 'nothing merged yet');

    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(r.state(id).mergedBy, 'human');
    assert.equal(existsSync(join(r.root, 'billing', 'price.txt')), true);
  } finally { r.cleanup(); }
});

// #275: when a rule already needs a human, the last verdict escalates without the approver.
const NOTES_REASON = 'Touches protected paths: factory/notes.txt';
const RULES_ESCALATED = 'All reviewers passed. Escalated to a human by the rules; the approver did not run.';
const decisionPath = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'decision.md');

// A job whose commit adds factory/notes.txt, built and gated; `issue` gives it a pull request under makeHost.
function toNotesReview(r: Repo, issue: string | number = 'Write notes') {
  const id = toBuild(r, issue);
  specDone(r, id);
  r.commit(id, 'factory/notes.txt', 'notes\n');
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  return id;
}

// The job after feedback, round 2: factory/notes.txt is gone and a.txt is committed, gated.
function reworkWithoutNotes(r: Repo, id: string) {
  assert.equal(r.job('feedback', id, 'drop', 'the', 'notes').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 2]);
  rmSync(join(worktreeOf(r.state(id)), 'factory', 'notes.txt'));
  r.commit(id, 'a.txt', 'a\n');
  assert.match(r.job('gate', id).out, /Gate PASSED/);
}

test('approver skip: a protected path escalates at the last verdict, with the factory\'s decision.md, and approve-human merges (#275 AC10, AC11)', () => {
  const r = makeRepo();
  try {
    const id = toNotesReview(r);
    const out = present(passReviews(r, id));
    assert.ok(out.out.includes(RULES_ESCALATED), out.out);
    assert.ok(!out.out.includes('factory-approver'), out.out);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.equal(s.blockedReason, `Approval needed: ${NOTES_REASON}. The approver did not run: the rules already need a human.`);
    assert.deepEqual(s.history.slice(-3).map((h) => h.stage), ['review', 'approve', 'needs-human']);
    assert.equal(jobText(r, id, 'decision.md'), renderCodeDecision(s, [NOTES_REASON]));
    const { at, ...approval } = present(s.approval);
    assert.deepEqual(approval, { decidedBy: 'code', recommendation: null, reason: '', escalations: [NOTES_REASON], round: 1 });
    assert.equal(new Date(present(at)).toISOString(), at);
    refuses(r, id, 'approve', id, '--decision', 'merge');

    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(r.state(id).mergedBy, 'human');
    assert.equal(existsSync(join(r.root, 'factory', 'notes.txt')), true);
  } finally { r.cleanup(); }
});

test('approver skip: a round no rule holds runs the approver, with the factory\'s decision.md and record gone (#275 AC12, AC13)', () => {
  const r = makeRepo();
  try {
    const id = toNotesReview(r);
    passReviews(r, id);
    assert.ok(isCodeDecision(jobText(r, id, 'decision.md')));
    reworkWithoutNotes(r, id);
    const out = present(passReviews(r, id));
    assert.ok(out.out.includes('All reviewers passed.') && !out.out.includes(RULES_ESCALATED), out.out);
    const s = r.state(id);
    assert.equal(s.stage, 'approve');
    assert.match(r.job('next', id).out, /NEXT: delegate to agent "factory-approver"/);
    assert.equal(existsSync(decisionPath(r, id)), false, 'the code-written decision.md was removed');
    assert.equal(Object.hasOwn(s, 'approval'), false);

    r.jobFile(id, 'decision.md', '# Decision\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const { at, ...approval } = present(r.state(id).approval);
    assert.deepEqual(approval, { decidedBy: 'approver', round: 2, recommendation: 'merge', reason: 'ok', escalations: [] });
  } finally { r.cleanup(); }
});

test('approver skip: a failed push before the decision leaves no stale code-written decision.md (#275 AC12a)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toNotesReview(r, 7);
    passReviews(r, id);
    assert.ok(isCodeDecision(jobText(r, id, 'decision.md')));
    assert.equal(present(r.state(id).approval).decidedBy, 'code');
    reworkWithoutNotes(r, id);
    r.g('remote', 'set-url', 'origin', join(h.origin, 'missing'));
    passReviews(r, id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'review']);
    assert.match(present(s.blockedReason), /^Push refused: /);
    assert.equal(existsSync(decisionPath(r, id)), false);
    assert.equal(Object.hasOwn(s, 'approval'), false);
  } finally { r.cleanup(); }
});

test('approver skip: approve refuses a decision.md the factory wrote (#275 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write a', 'a.txt', 'a\n');
    assert.equal(r.state(id).stage, 'approve');
    r.jobFile(id, 'decision.md', `${CODE_DECISION_TITLE}\n`);
    const out = refuses(r, id, 'approve', id, '--decision', 'merge', '--reason', 'ok');
    assert.ok(out.includes('decision.md was written by the factory, not the approver. The approver must write its own decision.md before its recommendation is recorded.'), out);
  } finally { r.cleanup(); }
});

test('approver skip: a decision.md the factory cannot write still escalates (#275 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toNotesReview(r);
    mkdirSync(decisionPath(r, id));
    passReviews(r, id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.approval).decidedBy], ['needs-human', 'approval', 'approve', 'code']);
    assert.match(present(s.blockedReason), /^Approval needed: Touches protected paths: factory\/notes\.txt\. The approver did not run: the rules already need a human\. decision\.md could not be written \([A-Z]+\)\.$/);
  } finally { r.cleanup(); }
});

// #640: a flag in the round's gate file that no review names sends the job to a human.
const FLAG_REASON = "No review answers the gate's flag: `swallowed-error`";
// An added line with an empty catch, which the gate flags as `swallowed-error`; assembled so this file holds none.
const SWALLOWING = ['function load(read) {', '  try {', '    return read();', `  } catch${' {}'}`, '}', ''].join('\n');

// A job whose commit swallows an error, built and gated with the flag in gate-1.md.
function toFlaggedReview(r: Repo) {
  const id = toBuild(r, 'Load quietly');
  specDone(r, id);
  r.commit(id, 'load.js', SWALLOWING);
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  assert.match(jobText(r, id, 'gate-1.md'), /## Flags for reviewers[\s\S]*- `swallowed-error` in load\.js/);
  return id;
}

// Every reviewer of the round passes with a review whose detail is `detail`.
function passWith(r: Repo, id: string, detail: string) {
  const { round, reviewers } = r.state(id);
  for (const { name } of reviewers) {
    r.jobFile(id, `review-${round}-${name}.md`, review('pass', detail));
    assert.equal(r.job('verdict', id, name, 'pass', '--summary', 'ok').code, 0);
  }
}

test('unanswered flag: a gate flag no review names escalates at the last verdict without the approver (#640)', () => {
  const r = makeRepo();
  try {
    const id = toFlaggedReview(r);
    passWith(r, id, 'ok');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.equal(s.blockedReason, `Approval needed: ${FLAG_REASON}. The approver did not run: the rules already need a human.`);
    assert.equal(jobText(r, id, 'decision.md'), renderCodeDecision(s, [FLAG_REASON]));
  } finally { r.cleanup(); }
});

test('unanswered flag: one review naming the rule lets the approver run; approve reads the reviews again (#640)', () => {
  const r = makeRepo();
  try {
    const id = toFlaggedReview(r);
    passWith(r, id, 'The `swallowed-error` in load.js is harmless: a failed read means no config.');
    const s = r.state(id);
    assert.equal(s.stage, 'approve');
    assert.ok(!String(s.blockedReason ?? '').includes(FLAG_REASON), String(s.blockedReason));
    // A review rewritten after its verdict no longer names the rule: approve sees it and escalates.
    for (const { name } of s.reviewers) r.jobFile(id, `review-1-${name}.md`, review('pass', 'ok'));
    r.jobFile(id, 'decision.md', '# Decision\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Escalated to a human\./);
    const after = r.state(id);
    assert.deepEqual([after.stage, after.waitingFor], ['needs-human', 'approval']);
    assert.equal(after.blockedReason, `Approval needed: ${FLAG_REASON}. ok.`);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- product charter

const CHARTER_REASON = 'Changes the product charter: PRODUCT.md';
const assertCharterHeld = (r: Repo, id: string, what: string) => {
  const s = r.state(id);
  assert.deepEqual([s.stage, s.waitingFor], ['needs-human', 'approval'], what);
  assert.ok(present(s.blockedReason).includes(CHARTER_REASON), `${what}: ${s.blockedReason}`);
};

test('charter: the brief lists the charter files on the base branch, re-read on every render', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add a thing');
    assert.doesNotMatch(jobText(r, id, 'brief.md'), /## Product charter/);
    onMain(r, 'PRODUCT.md', '# Product\n');
    assert.match(r.job('brief', id).out, /## Product charter[\s\S]*- `PRODUCT.md`/);
    r.commit(id, 'DESIGN.md', '# Design written by the job\n');
    specDone(r, id);
    const brief = jobText(r, id, 'brief.md');
    assert.match(brief, /- `PRODUCT.md`/);
    assert.doesNotMatch(brief, /`DESIGN.md`/, 'a file only on the job branch is not charter');
  } finally { r.cleanup(); }
});

test('charter: approve escalates a job that edits or renames a charter file', () => {
  const r = makeRepo();
  try {
    onMain(r, 'PRODUCT.md', '# Product\n');
    const edit = toApprove(r, 'Edit the product', 'PRODUCT.md', '# Product, rewritten\n');
    assertCharterHeld(r, edit, 'edit');

    const rename = toBuild(r, 'Move the product file');
    specDone(r, rename);
    const wt = worktreeOf(r.state(rename));
    mkdirSync(join(wt, 'docs'), { recursive: true });
    execFileSync('git', ['mv', 'PRODUCT.md', 'docs/product.md'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', 'move', '--trailer', 'Factory-Job: ' + rename, '--trailer', 'Factory-Stage: build'], { cwd: wt });
    r.jobFile(rename, 'pr.md', PR_DESCRIPTION);
    r.jobFile(rename, 'build-1.md', BUILD_NOTE);
    assert.match(r.job('gate', rename).out, /Gate PASSED/);
    passAllReviews(r, rename);
    assertCharterHeld(r, rename, 'rename');
  } finally { r.cleanup(); }
});

test('charter: approve reads the changed files from the pinned head, whatever state the worktree is in', () => {
  const r = makeRepo();
  try {
    onMain(r, 'PRODUCT.md', '# Product\n');
    const breakWorktree = {
      'worktree removed': (wt: string) => rmSync(wt, { recursive: true, force: true, maxRetries: 5 }),
      'worktree without git link': (wt: string) => rmSync(join(wt, '.git'), { force: true }),
      'worktree on another commit': (wt: string) => execFileSync('git', ['checkout', '-q', '--detach', 'main'], { cwd: wt }),
    };
    for (const [what, damage] of Object.entries(breakWorktree)) {
      // The worktree is damaged after the gate and before the verdicts, which decide the approval from the pinned head.
      const id = toBuild(r, `Edit the product (${what})`);
      specDone(r, id);
      r.commit(id, 'PRODUCT.md', `# Product, ${what}\n`);
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      damage(worktreeOf(r.state(id)));
      passAllReviews(r, id);
      assertCharterHeld(r, id, what);
    }
  } finally { r.cleanup(); }
});

test('stage moves: approve-human refuses to resume a job into a stage the table does not allow, and changes nothing (#620)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Stop for budget');
    assert.equal(r.job('block', id, '--reason', 'over the cap').code, 0);
    // A job.json edited by hand: it waits for a budget and names merged as the stage it left.
    const path = join(r.root, 'factory', 'jobs', id, 'job.json');
    writeFileSync(path, JSON.stringify({ ...r.state(id), waitingFor: 'budget', prevStage: 'merged' }));
    const out = refuses(r, id, 'approve-human', id);
    assert.match(out, /cannot move from "needs-human" to "merged"\. Stopped in "merged", it can move to: needs-human, rejected, intake, design, spec, acceptance, build\. Nothing was changed by this move\./);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.ok(existsSync(worktreeOf(r.state(id))), 'the worktree is kept');
    // The same wait with the stage the job did leave resumes as before.
    writeFileSync(path, JSON.stringify({ ...r.state(id), prevStage: 'build' }));
    assert.equal(r.job('approve-human', id).code, 0);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});
