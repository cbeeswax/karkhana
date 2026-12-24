// Tests of the commands area (factory/lib/core/commands/review.mts, #588): what the verdict command decides, the
// review loop brake included, phase by phase, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_DECISION_TITLE,
  DEFAULT_CONFIG,
  decideApproveHost,
  decideApproveHostPinned,
  decideApproveHostStart,
  decideApprover,
  decideCodeDecisionClear,
  decidePushRefusedPin,
  decidePushRefusedRemote,
  decidePushRefusedStart,
  decideVerdictApprover,
  decideVerdictEscalation,
  decideVerdictRecord,
  decideVerdictReview,
  decideVerdictStart,
  detectedSloppy,
  renderCodeDecision,
  verdictCitedPaths,
} from '../factory/lib/core.mts';
import type { HeadPinDecision } from '../factory/lib/core/host.mts';
import type { PushFailure, ReviewCommandJob, VerdictFollowUp, VerdictRecord, VerdictRecordInput, VerdictReviewInput } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const AT = '2026-12-22T10:00:00.000Z';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const cfg = DEFAULT_CONFIG;

/** A job in review, round 1, with the code and qa reviewers and a gated head; any field changed. */
function job(more: Record<string, unknown> = {}): ReviewCommandJob {
  return { id: 'j-1', stage: 'review', branch: 'factory/j-1', round: 1, specRound: 1, gateFailures: 0, reviewers: [{ name: 'code' }, { name: 'qa' }], verdicts: {}, lastGate: { head: HEAD, checks: [] }, ...more };
}

/** A review file with this verdict; a fail has one finding, marked as repeated when `repeats`. */
const review = (verdict: 'pass' | 'fail', repeats = 'no'): string =>
  `# Review, round 1: ${verdict.toUpperCase()}\n\nok\n\n${verdict === 'fail' ? `## Findings\n### [major] ok\n- **Repeats:** ${repeats}\n` : ''}## What I checked\nThe diff.\n`;

/** `fn(j)`, checked not to change the job it was given. */
function unchanged<T>(j: ReviewCommandJob, fn: (j: ReviewCommandJob) => T): T {
  const before = structuredClone(j);
  const out = fn(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
}

const start = (j: ReviewCommandJob, name: string | undefined, verdict: string | undefined, stageRefusal: string | null = null) =>
  unchanged(j, (x) => decideVerdictStart(x, { stageRefusal, name, verdict }));

test('decideVerdictStart refuses a job out of review, a stranger, one off the panel and a bad verdict, in that order (#588)', () => {
  assert.deepEqual(start(job(), 'nobody', 'maybe', 'Job j-1 is in "build"'), { kind: 'refuse', message: 'Job j-1 is in "build"' });
  assert.deepEqual(start(job(), 'nobody', 'maybe'), { kind: 'refuse', message: '"nobody" is not a reviewer on this job. Reviewers: code, qa' });
  // No reviewer named: the usage line, not a reviewer called "undefined" (#596).
  for (const verdict of [undefined, 'pass']) assert.deepEqual(start(job(), undefined, verdict), { kind: 'refuse', message: 'Usage: verdict <job> <reviewer> <pass|fail>' });
  const paneled = job({ round: 2, panels: { 2: { reviewers: ['qa'] } } });
  assert.deepEqual(start(paneled, 'code', 'pass'), { kind: 'refuse', message: '"code" is not on the round 2 review panel. Reviewers this round: qa' });
  for (const verdict of [undefined, 'maybe', 'PASS']) assert.deepEqual(start(job(), 'code', verdict), { kind: 'refuse', message: 'Verdict must be pass or fail' });
  assert.deepEqual(start(job(), 'code', 'fail'), { kind: 'read', name: 'code', verdict: 'fail', file: 'review-1-code.md' });
  assert.deepEqual(start(paneled, 'qa', 'pass'), { kind: 'read', name: 'qa', verdict: 'pass', file: 'review-2-qa.md' });
  // A panel naming nobody on the job falls back to the full panel.
  assert.deepEqual(start(job({ panels: { 1: { reviewers: ['ghost'] } } }), 'code', 'pass').kind, 'read');
});

const reviewInput = (more: Partial<VerdictReviewInput> = {}): VerdictReviewInput =>
  ({ name: 'code', verdict: 'pass', file: 'review-1-code.md', text: review('pass'), dir: '/jobs/j-1', ...more });

test('decideVerdictReview refuses a missing file and one that contradicts the verdict, as sloppy work (#588)', () => {
  assert.deepEqual(unchanged(job(), (j) => decideVerdictReview(j, reviewInput({ text: null }))), {
    kind: 'refuse-sloppy', found: detectedSloppy('verdict', { missing: true, reviewer: 'code' }),
    message: 'review-1-code.md is missing from /jobs/j-1. The reviewer must write its findings there first.',
  });
  assert.deepEqual(detectedSloppy('verdict', { missing: true, reviewer: 'code' }).map((s) => s.kind), ['review-missing']);
  const contradicted = unchanged(job(), (j) => decideVerdictReview(j, reviewInput({ verdict: 'fail' })));
  assert.equal(contradicted.kind, 'refuse-sloppy');
  if (contradicted.kind !== 'refuse-sloppy') return;
  assert.match(contradicted.message, /^review-1-code\.md cannot be recorded as fail:\n- .*heading says PASS/);
  assert.match(contradicted.message, /\nRe-run the code reviewer, or record the verdict its file states\.$/);
  assert.deepEqual(contradicted.found.map((s) => s.kind), ['review-refused']);
});

test('decideVerdictReview: a first file is checked for run claims and citations; a repeated verdict is not (#588)', () => {
  const claiming = `${review('pass')}Ran \`node x.js\`.\n`;
  const refused = decideVerdictReview(job(), reviewInput({ text: claiming }));
  assert.equal(refused.kind, 'refuse-sloppy');
  if (refused.kind === 'refuse-sloppy') {
    assert.equal(refused.message, 'review-1-code.md cannot be recorded: its "What I checked" says something ran with nothing to show it did:\n- line 7 claims a command ran: give the count, the exit code or a printed line of your own run in the same item, or a fenced block of its output right after it\nRe-run the code reviewer.');
    assert.deepEqual(refused.found.map((s) => s.kind), ['review-run-claim-unbacked']);
  }
  const tests = decideVerdictReview(job(), reviewInput({ text: `${review('pass')}The tests passed.\n` }));
  assert.match(tests.kind === 'refuse-sloppy' ? tests.message : '', /line 7 claims tests ran/);
  // A gate check backs the claim.
  assert.equal(decideVerdictReview(job({ lastGate: { head: HEAD, checks: [{ name: 'x', cmd: 'node x.js' }] } }), reviewInput({ text: claiming })).kind, 'accept');
  // The reviewer already has a verdict this round: nothing more is judged.
  const again = job({ verdicts: { 1: { code: { verdict: 'pass' } } } });
  assert.deepEqual(unchanged(again, (j) => decideVerdictReview(j, reviewInput({ text: claiming }))), { kind: 'accept', text: claiming, citationsAt: null });
  // Citations are read at the gated head, unless the gate stopped on a conflict or recorded none.
  assert.deepEqual(decideVerdictReview(job(), reviewInput()), { kind: 'accept', text: review('pass'), citationsAt: HEAD });
  for (const lastGate of [{ head: HEAD, conflict: true }, { checks: [] }, undefined]) {
    assert.deepEqual(decideVerdictReview(job({ lastGate }), reviewInput()), { kind: 'accept', text: review('pass'), citationsAt: null }, JSON.stringify(lastGate));
  }
});

test('verdictCitedPaths: the paths a review cites in the tree (#588)', () => {
  const text = `# Review, round 1: FAIL\n\n## Findings\n### [major] x\n- **Where:** src/a.js:3\n- **Repeats:** no\n`;
  assert.deepEqual(verdictCitedPaths(text, ['src/a.js', 'README.md']), ['src/a.js']);
  assert.deepEqual(verdictCitedPaths(text, null), []);
});

const recordInput = (more: Partial<VerdictRecordInput> = {}): VerdictRecordInput =>
  ({ name: 'code', verdict: 'pass', file: 'review-1-code.md', text: review('pass'), summary: undefined, citations: null, cfg, now: NOW, ...more });
const record = (j: ReviewCommandJob, i: VerdictRecordInput = recordInput()): VerdictRecord => unchanged(j, (x) => decideVerdictRecord(x, i));

test('decideVerdictRecord: the first verdict of a round waits for the others; the entry and its fields (#588)', () => {
  assert.deepEqual(record(job()), {
    sloppy: null,
    verdicts: { round: 1, entries: { code: { verdict: 'pass', at: AT, summary: '', commit: HEAD } } },
    mistake: null,
    reviewSignatures: null,
    then: { kind: 'wait', message: 'Recorded code: pass. Waiting on: qa.' },
  });
  // --summary: its text, '' when bare or absent; the commit is null without a gated head.
  for (const [summary, want] of [['fine', 'fine'], [true, ''], [undefined, ''], ['', '']] as const) {
    assert.equal(record(job(), recordInput({ summary })).verdicts.entries.code?.summary, want, String(summary));
  }
  assert.equal(record(job({ lastGate: undefined })).verdicts.entries.code?.commit, null);
  // The round's earlier entries come first; a repeated verdict keeps its place.
  const earlier = job({ verdicts: { 1: { qa: { verdict: 'pass' }, code: { verdict: 'fail' } }, 0: { code: { verdict: 'pass' } } } });
  const entries = record(earlier).verdicts.entries;
  assert.deepEqual(Object.keys(entries), ['qa', 'code']);
  assert.deepEqual(entries.code, { verdict: 'pass', at: AT, summary: '', commit: HEAD });
});

test('decideVerdictRecord: a fail lists its repeated findings and is charged to the build (#588)', () => {
  const failed = record(job(), recordInput({ verdict: 'fail', text: review('fail', 'yes'), summary: 'naming' }));
  assert.deepEqual(failed.verdicts.entries.code, { verdict: 'fail', at: AT, summary: 'naming', commit: HEAD, repeated: [1] });
  assert.deepEqual(failed.mistake, { stage: 'build', kind: 'review-fail:code', detail: 'naming' });
  for (const summary of [true, undefined, ''] as const) {
    const r = record(job(), recordInput({ verdict: 'fail', text: review('fail'), summary }));
    assert.deepEqual([r.mistake?.detail, r.verdicts.entries.code?.repeated], ['review-1-code.md', []], String(summary));
  }
});

test('decideVerdictRecord: checked citations record their sloppy work, even none (#588)', () => {
  const text = `# Review, round 1: PASS\n\n## Findings\n### [minor] x\n- **Where:** src/missing.js\n- **Repeats:** no\n## What I checked\nThe diff.\n`;
  const citations = { files: ['src/a.js'], changed: ['src/a.js'], blobs: {} };
  const found = record(job(), recordInput({ text, citations })).sloppy;
  assert.deepEqual(found?.map((s) => s.kind), ['review-citation-contradicted']);
  assert.deepEqual(record(job(), recordInput({ citations: { files: ['src/a.js'], changed: null, blobs: {} } })).sloppy, []);
  assert.equal(record(job(), recordInput({ text })).sloppy, null, 'not checked: nothing recorded');
});

/** The follow-up of the last verdict of round `round`, the others' verdicts already in. */
function last(verdict: 'pass' | 'fail', others: Record<string, unknown>, more: Record<string, unknown> = {}, round = 1): VerdictRecord {
  const j = job({ round, verdicts: { [round]: others }, ...more });
  return record(j, recordInput({ verdict, text: review(verdict), file: `review-${round}-code.md` }));
}
const then = (r: VerdictRecord): VerdictFollowUp => r.then;

test('decideVerdictRecord: a round that all passed approves and clears the review signatures (#588)', () => {
  const r = last('pass', { qa: { verdict: 'pass', commit: HEAD } }, { reviewSignatures: [{ round: 0 }] });
  assert.deepEqual([r.then, r.reviewSignatures, r.mistake], [{ kind: 'approve', reviewSignatures: [] }, null, null]);
});

test('decideVerdictRecord: a failed round goes back to build with its record, under the cap (#588)', () => {
  const r = last('fail', { qa: { verdict: 'pass', commit: HEAD } });
  assert.deepEqual(then(r), {
    kind: 'rework', comment: 'round 1 review: qa pass, code fail. Sending back to the builder.', round: 2,
    note: 'rework after review: code', message: 'Review failed (code). The builder must address review-1-*.md.',
  });
  assert.deepEqual(r.reviewSignatures, [{ round: 1, checked: HEAD, failure: '', repeated: [], failed: ['code'] }]);
  // A record that is not a list counts as none; earlier records are kept in front.
  assert.equal(last('fail', { qa: { verdict: 'pass' } }, { reviewSignatures: 'x' }).reviewSignatures?.length, 1);
  const earlier = { round: 0, checked: OTHER, failure: '', repeated: [], failed: ['qa'] };
  assert.deepEqual(last('fail', { qa: { verdict: 'pass', commit: HEAD } }, { reviewSignatures: [earlier] }).reviewSignatures?.[0], earlier);
});

test('decideVerdictRecord: the loop brake stops a round that fails the same way, before the cap (#588)', () => {
  const prev = { round: 1, checked: HEAD, failure: '', repeated: [], failed: ['code'] };
  const r = last('fail', { qa: { verdict: 'pass', commit: HEAD } }, { reviewSignatures: [prev] }, 2);
  const t = then(r);
  assert.equal(t.kind, 'stall');
  if (t.kind !== 'stall') return;
  assert.equal(t.message, 'Review FAILED the same way twice: not converging.');
  assert.match(t.reason, /^Review round 2 failed the same way as round 1, so the rework is not converging: the reviewers saw the same commit \(aaaaaaa\)/);
  assert.deepEqual(t.sloppy.map((s) => [s.kind, s.detail]), [['rework-unchanged', 'code']]);
  assert.equal(r.reviewSignatures?.length, 2, 'the stalled round is recorded too');
});

test('decideVerdictRecord: a failed round at the cap goes to a human (#588)', () => {
  const r = last('fail', { qa: { verdict: 'pass', commit: OTHER } }, {}, cfg.maxRounds);
  assert.deepEqual(then(r), { kind: 'exhausted', reason: `Still failing review after ${cfg.maxRounds} review rounds (round ${cfg.maxRounds}): code`, message: 'Review rounds exhausted.' });
  assert.equal(r.reviewSignatures?.length, 1);
});

test('decideCodeDecisionClear: only the factory\'s own decision.md and approval are cleared (#588)', () => {
  const code = `${CODE_DECISION_TITLE}\n\nx\n`;
  assert.deepEqual(unchanged(job({ approval: { decidedBy: 'code' } }), (j) => decideCodeDecisionClear(j, code)), { removeFile: true, dropApproval: true });
  assert.deepEqual(decideCodeDecisionClear(job({ approval: { decidedBy: 'approver' } }), '# Decision\n'), { removeFile: false, dropApproval: false });
  assert.deepEqual(decideCodeDecisionClear(job(), ''), { removeFile: false, dropApproval: false });
});

const failure: PushFailure = { push: true, message: 'git push failed: no', detailTail: 'rejected' };
const BLOCK = { kind: 'block', reason: 'All reviews passed but the pull request could not be opened: git push failed: no', waitingFor: 'approval', message: 'Could not open the pull request.' };

test('decidePushRefused: a refused push on a job with a pull request reads, pins and acts on the remote head (#588)', () => {
  const pr = { number: 5, url: 'u' };
  assert.deepEqual(unchanged(job({ pr }), (j) => decidePushRefusedStart(j, failure)), { kind: 'read-remote' });
  assert.deepEqual(decidePushRefusedStart(job(), failure), BLOCK, 'no pull request');
  assert.deepEqual(decidePushRefusedStart(job({ pr }), { ...failure, push: false }), BLOCK, 'not a push');
  assert.deepEqual(decidePushRefusedRemote(failure, { head: OTHER, ancestor: true }), BLOCK, 'the remote keeps the gated head');
  for (const ancestor of [false, null]) assert.deepEqual(decidePushRefusedRemote(failure, { head: OTHER, ancestor }), { kind: 'pin-remote', remote: OTHER });
  assert.deepEqual(decidePushRefusedRemote(failure, { head: '', ancestor: null }), { kind: 'pin-remote', remote: '' }, 'an unreadable head is pinned');
  assert.deepEqual(decidePushRefusedPin(failure, { next: 'merge' }), BLOCK);
  const moves: HeadPinDecision[] = [
    { next: 'gate', rule: 'head-moved', round: 2, sha: OTHER, reason: 'moved' },
    { next: 'human', rule: 'head-diverged', reason: 'reset' },
  ];
  for (const pin of moves) assert.deepEqual(decidePushRefusedPin(failure, pin), { kind: 'move-head', decision: pin, prefix: 'Push refused: rejected ' });
});

const PR = { number: 5, url: 'https://host/pr/5' };
const passed = { 1: { code: { verdict: 'pass' }, qa: { verdict: 'pass' } } };
const view = (more: Record<string, unknown> = {}) => ({ state: 'OPEN', headRefOid: HEAD, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [], ...more });
const wait = { now: NOW, pushed: null, since: null };
const hostCheck = (more: Record<string, unknown>) => ({ at: AT, when: 'approve', next: 'merge', rule: null, reason: null, nextStep: null, blockers: [], note: null, ...more });

test('decideApproveHostStart: the host is asked only for a pull request on an enabled code host (#588)', () => {
  assert.deepEqual(unchanged(job({ pr: PR, verdicts: passed }), (j) => decideApproveHostStart(j, { codeHostEnabled: true })), { kind: 'read-host' });
  assert.deepEqual(decideApproveHostStart(job({ pr: PR, verdicts: passed }), { codeHostEnabled: false }),
    { kind: 'approve', hostCheck: null, comment: 'round 1 reviews all passed (code pass, qa pass). Pull request: https://host/pr/5' });
  assert.deepEqual(decideApproveHostStart(job({ verdicts: passed }), { codeHostEnabled: true }),
    { kind: 'approve', hostCheck: null, comment: 'round 1 reviews all passed (code pass, qa pass).' });
});

test('decideApproveHost: the host\'s answer is recorded and named in the comment (#588)', () => {
  const j = job({ pr: PR, verdicts: passed });
  const host = (v: unknown) => unchanged(j, (x) => decideApproveHost(x, { view: v, wait, cfg, now: NOW }));
  const comment = (tail: string) => `round 1 reviews all passed (code pass, qa pass). Pull request: https://host/pr/5${tail}`;
  assert.deepEqual(host(view()), { kind: 'approve', hostCheck: hostCheck({}), comment: comment('') });
  assert.deepEqual(host(null), { kind: 'approve', hostCheck: hostCheck({ note: 'the host could not be read' }), comment: comment(' The host could not be read.') });
  assert.deepEqual(host(view({ mergeStateStatus: 'BEHIND' })), { kind: 'approve', hostCheck: hostCheck({ note: 'the base check will bring the branch up to date' }), comment: comment('') });
  const closed = host(view({ state: 'CLOSED' }));
  assert.deepEqual(closed, {
    kind: 'approve',
    hostCheck: hostCheck({ next: 'wait', rule: 'host-closed', reason: 'The pull request is closed on the host.', nextStep: 'Reopen the pull request, then approve-human to retry; or reject.' }),
    comment: comment(' The host will refuse the merge: The pull request is closed on the host.'),
  });
  const pending = host(view({ mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci', status: 'IN_PROGRESS' }] }));
  assert.equal(pending.kind === 'approve' ? pending.hostCheck?.next : '', 'pending');
  assert.equal(pending.kind === 'approve' ? pending.comment : '', comment(" The host's checks are still running; the merge will wait for them."));
  assert.deepEqual(host(view({ headRefOid: OTHER })), { kind: 'pin-remote' });
});

test('decideApproveHostPinned: a moved head is acted on; a merge means the host\'s view was stale (#588)', () => {
  const j = job({ pr: PR, verdicts: passed });
  const move: HeadPinDecision = { next: 'human', rule: 'head-diverged', reason: 'reset' };
  assert.deepEqual(unchanged(j, (x) => decideApproveHostPinned(x, { view: view(), pin: move, now: NOW })), { kind: 'move-head', decision: move });
  assert.deepEqual(decideApproveHostPinned(j, { view: view(), pin: { next: 'merge' }, now: NOW }), {
    kind: 'approve', hostCheck: hostCheck({ note: "the host's view was stale" }), comment: 'round 1 reviews all passed (code pass, qa pass). Pull request: https://host/pr/5',
  });
});

test('decideVerdictApprover: the approver runs unless a rule already needs a human, who gets the factory\'s decision.md (#588)', () => {
  const j = job({ verdicts: passed, baseRef: 'main', type: 'chore', risk: 'low' });
  const auto = { ...cfg, approval: { ...cfg.approval, autoMerge: true, auditRate: 0 } };
  assert.deepEqual(unchanged(j, (x) => decideVerdictApprover(x, { files: ['src/a.js'], size: null, unansweredFlags: [], cfg: auto })), { kind: 'report', message: 'All reviewers passed.' });
  const reasons = decideApprover({ job: j, files: null, size: null }, cfg).reasons;
  assert.ok(reasons.includes('Auto-merge is turned off'), JSON.stringify(reasons));
  assert.deepEqual(decideVerdictApprover(j, { files: null, size: null, unansweredFlags: [], cfg }), { kind: 'escalate', file: { name: 'decision.md', content: renderCodeDecision(j, reasons) }, reasons });
  // An unanswered gate flag alone skips the approver (#640).
  const flagged = ["No review answers the gate's flag: `diff-too-large`"];
  assert.deepEqual(decideVerdictApprover(j, { files: ['src/a.js'], size: null, unansweredFlags: ['diff-too-large'], cfg: auto }), { kind: 'escalate', file: { name: 'decision.md', content: renderCodeDecision(j, flagged) }, reasons: flagged });
});

test('decideVerdictEscalation: the approval is recorded as decided by code; a decision.md not written is noted (#588)', () => {
  const j = job({ pr: PR, round: 2 });
  assert.deepEqual(unchanged(j, (x) => decideVerdictEscalation(x, { reasons: ['A', 'B'], writeError: null, now: NOW })), {
    approval: { decidedBy: 'code', recommendation: null, reason: '', escalations: ['A', 'B'], round: 2, at: AT },
    reason: 'Approval needed: A. B. The approver did not run: the rules already need a human. Review https://host/pr/5',
    waitingFor: 'approval',
    message: 'All reviewers passed. Escalated to a human by the rules; the approver did not run.',
  });
  for (const [code, said] of [['EACCES', 'EACCES'], [undefined, 'error'], ['', 'error']] as const) {
    assert.equal(decideVerdictEscalation(job(), { reasons: ['A'], writeError: { code }, now: NOW }).reason,
      `Approval needed: A. The approver did not run: the rules already need a human. decision.md could not be written (${said}).`);
  }
});
