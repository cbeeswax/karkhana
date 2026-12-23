// Tests of the commands area (factory/lib/core/commands/merge.mts, #588): what the merge of an approved job decides,
// phase by phase (the host's read, the base check and its re-check, the merge, a moved head, the waits), without a
// repository. The host and base policy they follow is tested in core-host.test.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  HOST_NEXT_STEP,
  decideBaseContained,
  decideChecksWait,
  decideDoMerge,
  decideHostHold,
  decideHostMerged,
  decideLocalMerge,
  decideLocalMerged,
  decideMergeBase,
  decideMergeFailed,
  decideMergeHost,
  decideMergeHostFirst,
  decideMergeRechecked,
  decideMoveHead,
  decideMovedHead,
  decideNewSkipHold,
  decideReGate,
  decideReGateFailed,
  decideReGateForward,
  decideReGateStart,
  decideRecheckMerge,
  decideRecordMerged,
  withTrailers,
} from '../factory/lib/core.mts';
import type { HeadPinDecision, HostPending } from '../factory/lib/core/host.mts';
import type { CommandJob, MergeBaseInput, MergeCommandJob, MergeHostInput, MergeRecheckedInput } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const AT = '2026-12-22T10:00:00.000Z';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const TARGET = 'c'.repeat(40);
const cfg = DEFAULT_CONFIG;

/** A job in approve, round 1, with a gated head and a base; any field changed. */
function job(more: Record<string, unknown> = {}): MergeCommandJob {
  return { id: 'j-1', stage: 'approve', branch: 'factory/j-1', round: 1, specRound: 1, base: 'main', baseRef: 'main', title: 'Demo', lastGate: { head: HEAD }, ...more };
}
const PR = { pr: { number: 7, url: 'https://host/pr/7' } };

/** `fn(j)`, checked not to change the job it was given. */
function unchanged<J extends CommandJob, T>(j: J, fn: (j: J) => T): T {
  const before = structuredClone(j);
  const out = fn(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
}

const OPEN = { headRefOid: HEAD, state: 'OPEN', mergeStateStatus: 'CLEAN' };
const host = (view: unknown, codeHostEnabled = true): MergeHostInput => ({ view, wait: { now: NOW, pushed: null, since: null }, codeHostEnabled, cfg });

test('decideMergeHostFirst records a merge the host made, pins a moved head, and else goes to the base check (#588)', () => {
  const first = (j: MergeCommandJob, input: MergeHostInput) => unchanged(j, (x) => decideMergeHostFirst(x, input));
  assert.deepEqual(first(job(PR), host({ ...OPEN, state: 'MERGED' })), { kind: 'record-merged' });
  assert.deepEqual(first(job(PR), host({ ...OPEN, headRefOid: OTHER })), { kind: 'pin-remote' });
  // A wait, a merge the host has not made, or an unread host: the base check comes first.
  for (const view of [OPEN, { ...OPEN, state: 'CLOSED' }, { ...OPEN, mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci', status: 'IN_PROGRESS' }] }, null]) {
    assert.deepEqual(first(job(PR), host(view)), { kind: 'base-check' });
  }
  // No pull request, or the host off: the host is not asked.
  assert.deepEqual(first(job(), host({ ...OPEN, state: 'MERGED' })), { kind: 'base-check' });
  assert.deepEqual(first(job(PR), host({ ...OPEN, state: 'MERGED' }, false)), { kind: 'base-check' });
});

test('decideMovedHead acts on a move and goes on after a merge; decideBaseContained reads git\'s exit code (#588)', () => {
  const gate: HeadPinDecision = { next: 'gate', rule: 'head-moved', round: 2, sha: OTHER, reason: 'moved' };
  const human: HeadPinDecision = { next: 'human', rule: 'head-diverged', reason: 'reset' };
  assert.deepEqual(decideMovedHead(gate), { kind: 'move-head', decision: gate });
  assert.deepEqual(decideMovedHead(human), { kind: 'move-head', decision: human });
  assert.deepEqual(decideMovedHead({ next: 'merge' }), { kind: 'go-on' });
  assert.deepEqual(decideBaseContained({ code: 0, err: '' }), { kind: 'read', baseInHead: true });
  assert.deepEqual(decideBaseContained({ code: 1, err: '' }), { kind: 'read', baseInHead: false });
  for (const code of [128, null]) assert.deepEqual(decideBaseContained({ code, err: 'fatal: bad' }), { kind: 'throw', message: 'git merge-base failed: fatal: bad' });
});

const baseFacts = { gatedHead: HEAD, head: HEAD, keepsPinned: null, baseInHead: false, worktree: true, merge: null, checks: null };
const base = (j: MergeCommandJob, facts: Record<string, unknown>) => unchanged(j, (x) => decideMergeBase(x, { facts: { ...baseFacts, ...facts }, target: TARGET, cfg } satisfies MergeBaseInput));

test('decideMergeBase: an unchanged base merges, a moved one is re-checked with the merge commit\'s message (#588)', () => {
  assert.deepEqual(base(job(), { baseInHead: true }), { kind: 'merge' });
  assert.deepEqual(base(job({ baseRef: 'origin/main' }), {}), { kind: 'recheck', mergeMessage: withTrailers('Merge origin/main into factory/j-1', 'j-1', 'approve') });
});

test('decideMergeBase: a moved head or a lost worktree moves the job like a moved head (#588)', () => {
  const moved = base(job(), { head: OTHER, keepsPinned: true });
  assert.equal(moved.kind, 'move-head');
  if (moved.kind === 'move-head') assert.deepEqual([moved.decision.next, 'round' in moved.decision ? moved.decision.round : null], ['gate', 2]);
  const diverged = base(job(), { head: OTHER, keepsPinned: false });
  assert.ok(diverged.kind === 'move-head' && diverged.decision.next === 'human' && diverged.decision.rule === 'head-diverged');
  const gone = base(job(), { worktree: false });
  assert.ok(gone.kind === 'move-head' && gone.decision.next === 'human' && gone.decision.rule === 'base-unchecked');
});

test('decideMergeBase: a conflict or failed checks without a re-check go back to the builder; a new skip without one throws (#588)', () => {
  // decideBaseCheck answers from merge and checks whenever they are filled in, even on the first call.
  const built = base(job({ round: 2, baseRounds: 1 }), { merge: 'conflict' });
  assert.deepEqual(built, {
    kind: 'build',
    changes: { reopened: { round: 3, rule: 'base-conflict', reviewedHead: HEAD, base: TARGET }, round: 3, baseRounds: 2, blockedReason: null, waitingFor: null },
    note: 'base moved: see base-2.md', comment: 'the base branch moved and the combination did not pass. Back to the builder: see base-2.md.',
    message: 'Base check FAILED. The builder must read base-2.md and fix it.',
  });
  if (built.kind === 'build') assert.deepEqual(Object.keys(built.changes), ['reopened', 'round', 'baseRounds', 'blockedReason', 'waitingFor'], 'the key order job.json keeps');
  const checks = base(job(), { checks: 'fail' });
  assert.ok(checks.kind === 'build' && !('baseRounds' in checks.changes) && checks.changes.round === 2 && checks.changes.reopened.rule === 'base-checks');
  const newSkip = base(job({ lastGate: { head: HEAD, skipped: [] } }), { merge: 'clean', checks: 'pass', skipped: [{ cmd: 'npm run e2e' }] });
  assert.deepEqual(newSkip, { kind: 'throw', message: 'The base check skipped a new check without running the gate.' });
});

test('decideRecheckMerge: a clean merge runs the gate, a conflict writes the failed base check (#588)', () => {
  const j = job({ baseRef: 'origin/main', round: 2 });
  assert.deepEqual(unchanged(j, (x) => decideRecheckMerge(x, { merged: true, outputTail: 'ok', target: TARGET })), {
    kind: 'gate', file: 'base-2.md', title: 'Base check', base: TARGET,
    intro: 'The base branch moved: origin/main is at ccccccc, which the gated branch did not contain. The factory merged it into the branch and ran the whole gate again.\n\n',
  });
  assert.deepEqual(unchanged(j, (x) => decideRecheckMerge(x, { merged: false, outputTail: 'CONFLICT (content): a.txt', target: TARGET })), {
    kind: 'conflict',
    file: { name: 'base-2.md', content: '# Base check, round 2: FAIL\n\nThe base branch moved: origin/main is at ccccccc, which the gated branch did not contain. Merging it into the branch failed.\n\nChecked against origin/main at ccccccc.\n\n## Must fix\n\n- Merge origin/main into the branch and resolve the conflicts, then make the gate pass on the result.\n\n### Output of `git merge`\n\n```\nCONFLICT (content): a.txt\n```' },
  });
});

const rechecked = (j: MergeCommandJob, more: Partial<MergeRecheckedInput>) =>
  unchanged(j, (x) => decideMergeRechecked(x, { facts: baseFacts, target: TARGET, head: OTHER, merged: true, run: { pass: true, skipped: [] }, cfg, ...more }));
const NOTE = 'base moved: merged ccccccc and re-checked';

test('decideMergeRechecked: a clean pass merges with the re-run record, a new skip waits for a person (#588)', () => {
  assert.deepEqual(rechecked(job(), {}), { kind: 'merge-rechecked', note: NOTE });
  const skip = rechecked(job({ lastGate: { head: HEAD, skipped: [] } }), { run: { pass: true, skipped: [{ cmd: 'npm run e2e' }] } });
  assert.equal(skip.kind, 'hold-new-skip');
  if (skip.kind === 'hold-new-skip') { assert.equal(skip.note, NOTE); assert.match(skip.reason, /npm run e2e/); }
});

test('decideMergeRechecked: a conflict or a failed gate rebuilds, or goes to a person once the rounds are used (#588)', () => {
  const conflict = rechecked(job(), { merged: false, run: null });
  assert.ok(conflict.kind === 'build' && conflict.changes.reopened.rule === 'base-conflict' && conflict.changes.baseRounds === 1);
  const failed = rechecked(job(), { run: { pass: false, skipped: [] } });
  assert.ok(failed.kind === 'build' && failed.changes.reopened.rule === 'base-checks' && failed.changes.round === 2);
  const capped = rechecked(job({ round: 3 }), { run: { pass: false, skipped: [] } });
  assert.ok(capped.kind === 'move-head' && capped.decision.next === 'human' && capped.decision.rule === 'base-checks');
  const conflicts = rechecked(job({ round: 4, baseRounds: 3 }), { merged: false, run: null });
  assert.ok(conflicts.kind === 'move-head' && conflicts.decision.next === 'human' && conflicts.decision.rule === 'base-conflict');
});

test('decideNewSkipHold names the base check file and adds a failed push to the reason (#588)', () => {
  const hold = (pushed: string) => unchanged(job({ round: 2 }), (x) => decideNewSkipHold(x, { reason: 'A new skip.', pushed }));
  const message = 'The base check skipped a new check: a human must approve the merge.';
  assert.deepEqual(hold(''), { reason: 'A new skip. See base-2.md.', waitingFor: 'approval', prevStage: 'approve', message });
  assert.deepEqual(hold('rejected'), { reason: 'A new skip. See base-2.md. The pull request could not be updated: rejected.', waitingFor: 'approval', prevStage: 'approve', message });
});

const running = { ...OPEN, mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci', status: 'IN_PROGRESS' }] };

test('decideMergeHost: after the base check a moved head is pinned, a refusal waits, running checks wait, else merge (#588)', () => {
  const step = (j: MergeCommandJob, input: MergeHostInput) => unchanged(j, (x) => decideMergeHost(x, input));
  assert.deepEqual(step(job(PR), host({ ...OPEN, headRefOid: OTHER })), { kind: 'pin-remote' });
  const closed = step(job(PR), host({ ...OPEN, state: 'CLOSED' }));
  assert.ok(closed.kind === 'wait' && closed.hold.rule === 'host-closed');
  const pending = step(job(PR), host(running));
  assert.ok(pending.kind === 'pending' && pending.pending.rule === 'host-pending');
  for (const view of [OPEN, null, { ...OPEN, state: 'MERGED' }]) assert.deepEqual(step(job(PR), host(view)), { kind: 'merge' });
  assert.deepEqual(step(job(), host({ ...OPEN, state: 'CLOSED' })), { kind: 'merge' }, 'no pull request: a local merge');
  assert.deepEqual(step(job(PR), host({ ...OPEN, state: 'CLOSED' }, false)), { kind: 'merge' }, 'the host off: a local merge');
});

test('decideDoMerge: no reviewed commit throws; a pull request on an enabled host merges there, else git does (#588)', () => {
  const start = (j: MergeCommandJob, codeHostEnabled = true) => unchanged(j, (x) => decideDoMerge(x, { codeHostEnabled }));
  for (const lastGate of [undefined, {}, { head: '' }]) assert.deepEqual(start(job({ lastGate, ...PR })), { kind: 'throw', message: 'No reviewed commit is recorded, so nothing can be merged.' });
  assert.deepEqual(start(job(PR)), { kind: 'host', pinned: HEAD, number: 7 });
  assert.deepEqual(start(job(PR), false), { kind: 'local', pinned: HEAD });
  assert.deepEqual(start(job()), { kind: 'local', pinned: HEAD });
});

const merged = (ok: boolean, view: unknown, errTail = '') => unchanged(job(PR), (x) => decideHostMerged(x, { ...host(view), ok, errTail, pinned: HEAD }));

test('decideHostMerged: an accepted merge is recorded once the host shows it merged, else it is queued (#588)', () => {
  assert.deepEqual(merged(true, { ...OPEN, state: 'MERGED' }), { kind: 'record-merged' });
  const queued = (state: string) => ({ kind: 'wait', hold: { rule: 'host-queued', reason: `The host queued the merge (state ${state}); it has not merged yet.`, nextStep: HOST_NEXT_STEP['host-queued'] } });
  assert.deepEqual(merged(true, OPEN), queued('OPEN'));
  assert.deepEqual(merged(true, null), queued('unknown'));
  assert.deepEqual(merged(true, { ...OPEN, state: null }), queued('unknown'));
});

test('decideHostMerged: a refused merge waits for checks, pins a moved head, waits on a host rule, or on the host\'s words (#588)', () => {
  const refused = { rule: 'host-refused', reason: 'merge refused', nextStep: HOST_NEXT_STEP['host-refused'] };
  const pending = merged(false, running, 'merge refused');
  assert.ok(pending.kind === 'pending' && pending.pending.blockers[0] === 'ci');
  assert.deepEqual(merged(false, { ...OPEN, headRefOid: OTHER }, 'merge refused'), { kind: 'pin-remote', otherwise: refused });
  const draft = merged(false, { ...OPEN, mergeStateStatus: 'DRAFT' }, 'merge refused');
  assert.ok(draft.kind === 'wait' && draft.hold.rule === 'host-draft');
  for (const view of [OPEN, null]) assert.deepEqual(merged(false, view, 'merge refused'), { kind: 'wait', hold: refused });
});

test('decideLocalMerge merges only on the base branch; decideLocalMerged records or aborts with git\'s words (#588)', () => {
  assert.deepEqual(unchanged(job(), (x) => decideLocalMerge(x, { current: 'topic', body: 'b' })), { kind: 'throw', message: 'The main checkout is on "topic", not "main". Switch to main and retry.' });
  assert.deepEqual(unchanged(job(), (x) => decideLocalMerge(x, { current: 'main', body: 'Body.' })), { kind: 'merge', message: 'Merge factory/j-1: Demo\n\nBody.' });
  assert.deepEqual(decideLocalMerged({ ok: true, out: '', err: '' }), { kind: 'record-merged' });
  assert.deepEqual(decideLocalMerged({ ok: false, out: 'out', err: 'err' }), { kind: 'abort', message: 'git merge failed: err' });
  assert.deepEqual(decideLocalMerged({ ok: false, out: 'out', err: '' }), { kind: 'abort', message: 'git merge failed: out' });
});

test('decideRecordMerged: the tree size when read, the remote branch for a hosted pull request, the first 300 paths (#588)', () => {
  const files = Array.from({ length: 302 }, (_, i) => `f${i}`);
  const size = { files: 3, lines: 40, binary: 1 };
  const r = unchanged(job(PR), (x) => decideRecordMerged(x, { by: 'human', files, size, codeHostEnabled: true, now: NOW }));
  assert.deepEqual(r.repoSize, { commit: HEAD, files: 3, lines: 40, binary: 1, at: AT });
  assert.deepEqual(Object.keys(r.repoSize ?? {}), ['commit', 'files', 'lines', 'binary', 'at']);
  assert.equal(r.deleteBranch, 'factory/j-1');
  assert.deepEqual([r.mergedBy, r.files.filesChanged, r.files.changedPaths.length, r.note, r.comment, r.message], ['human', 302, 300, 'merged by human', 'merged (approved by a human).', 'Merged (human).']);
  const local = unchanged(job(), (x) => decideRecordMerged(x, { by: 'factory', files: [], size: null, codeHostEnabled: true, now: NOW }));
  assert.deepEqual(local, { repoSize: null, deleteBranch: null, mergedBy: 'factory', files: { filesChanged: 0, changedPaths: [] }, note: 'merged by factory', comment: 'merged (auto-merged by the factory).', message: 'Merged (factory).' });
  assert.equal(decideRecordMerged(job(PR), { by: 'factory', files: [], size, codeHostEnabled: false, now: NOW }).deleteBranch, null);
  assert.equal(decideRecordMerged(job({ lastGate: {} }), { by: 'factory', files: [], size, codeHostEnabled: false, now: NOW }).repoSize, null, 'no head: no size');
});

test('decideHostHold waits in host with the host check recorded and the job id in its next step (#588)', () => {
  const d = unchanged(job(), (x) => decideHostHold(x, { hold: { rule: 'host-conflict', reason: 'Conflicts.', nextStep: 'feedback <id> "merge"', blockers: ['ci'] }, now: NOW }));
  assert.deepEqual(d, {
    hostCheck: { at: AT, when: 'merge', next: 'wait', rule: 'host-conflict', reason: 'Conflicts.', nextStep: 'feedback j-1 "merge"', blockers: ['ci'], note: null },
    reason: 'Conflicts. Next: feedback j-1 "merge"', waitingFor: 'host', prevStage: 'approve', message: 'The host will not merge it yet (host-conflict).',
  });
  assert.deepEqual(Object.keys(d.hostCheck), ['at', 'when', 'next', 'rule', 'reason', 'nextStep', 'blockers', 'note']);
  assert.deepEqual(decideHostHold(job(), { hold: { rule: 'host-refused', reason: 'No.', nextStep: 'x' }, now: NOW }).hostCheck.blockers, []);
});

test('decideChecksWait: a first entry moves to approve and records who and when; a re-entry keeps both (#588)', () => {
  const pending: HostPending = { next: 'pending', rule: 'host-pending', reason: 'Running.', nextStep: 'Wait: `merge <id>`', blockers: ['ci', 'lint'] };
  const hostCheck = { at: AT, when: 'merge', next: 'pending', rule: 'host-pending', reason: 'Running.', nextStep: 'Wait: `merge j-1`', blockers: ['ci', 'lint'], note: null };
  const first = unchanged(job({ stage: 'needs-human', waitingFor: 'approval' }), (x) => decideChecksWait(x, { by: 'human', pending, cfg, now: NOW }));
  assert.deepEqual(first, {
    cleared: { waitingFor: 'checks', blockedReason: null }, hostCheck, message: "Waiting for the host's checks (ci, lint).", first: true,
    note: "approved; waiting for the host's checks", checksWait: { by: 'human', since: AT },
    comment: "the merge is approved (by a human); waiting for the host's checks (ci, lint), up to 30 minutes.",
  });
  assert.deepEqual(Object.keys(first.cleared), ['waitingFor', 'blockedReason']);
  const again = unchanged(job({ waitingFor: 'checks', checksWait: { by: 'factory', since: 'earlier' } }), (x) => decideChecksWait(x, { by: 'factory', pending, cfg, now: NOW }));
  assert.deepEqual(again, { cleared: { waitingFor: 'checks', blockedReason: null }, hostCheck, message: "Waiting for the host's checks (ci, lint).", first: false });
  const factory = decideChecksWait(job(), { by: 'factory', pending, cfg, now: NOW });
  assert.ok(factory.first && factory.comment.startsWith('the merge is approved (by the factory)'));
});

test('decideMoveHead re-gates a gate outcome, blocks any other with the prefix, and keeps prevStage only in a merge (#588)', () => {
  const gate = { next: 'gate', rule: 'head-moved', round: 2, sha: OTHER, reason: 'moved' } as const;
  const message = 'The branch moved after review, and a person must decide.';
  assert.deepEqual(decideMoveHead(gate, { inMerge: true, prefix: 'P ' }), { step: { kind: 'regate', decision: gate }, prevStage: 'approve', message });
  assert.deepEqual(decideMoveHead({ next: 'human', rule: 'head-diverged', reason: 'reset.' }, { inMerge: false, prefix: 'Push refused: x ' }), { step: { kind: 'block', reason: 'Push refused: x reset.', waitingFor: 'approval' }, prevStage: null, message });
  assert.deepEqual(decideReGateFailed('Could not.'), { reason: 'Re-gate failed: Could not. Send it back with feedback, or reject it.', waitingFor: 'approval' });
  // An error with no message is said as that, not as "undefined" (#596).
  for (const none of [undefined, null, '']) assert.equal(decideReGateFailed(none).reason, 'Re-gate failed: the gate gave no reason. Send it back with feedback, or reject it.');
});

test('decideReGateStart, decideReGateForward and decideReGate: a dirty or failed fast-forward throws, else the round is re-gated (#588)', () => {
  const d = { next: 'gate', rule: 'head-moved', round: 3, sha: OTHER, reason: 'The branch moved.' } as const;
  assert.deepEqual(decideReGateStart({ dirty: ' M a.txt' }), { kind: 'fail', detail: 'uncommitted changes:\n M a.txt' });
  assert.deepEqual(decideReGateStart({ dirty: '' }), { kind: 'fast-forward' });
  const j = job({ round: 2 });
  assert.deepEqual(unchanged(j, (x) => decideReGateForward(x, d, { failureTail: 'not possible' })), { kind: 'throw', message: 'Could not fast-forward the worktree to bbbbbbb: not possible' });
  assert.deepEqual(unchanged(j, (x) => decideReGateForward(x, d, { failureTail: null })), { kind: 'read-note', file: 'build-2.md' });
  const shas = `Reviewed head: ${HEAD}.\nNew head: ${OTHER}.`;
  const plan = unchanged(j, (x) => decideReGate(x, d, { note: '# Build, round 2\n\nnotes\n\n' }));
  assert.deepEqual(plan, {
    files: [
      { name: 'build-3.md', content: `# Build, round 2\n\nnotes\n\n## Carried forward\n\nCopied by the factory from round 2: nobody rebuilt, the branch moved after review. Every citation is checked again against the new head.\n\n${shas}` },
      { name: 'merge-2.md', content: `# Merge, round 2: re-gate\n\nThe branch moved.\n\n${shas}` },
    ],
    changes: { reopened: { round: 3, rule: 'head-moved', reviewedHead: HEAD }, round: 3, blockedReason: null, waitingFor: null, attribution: { exemptHead: OTHER } },
    note: 'head moved: aaaaaaa → bbbbbbb, re-gating',
    comment: 'the branch moved after review (aaaaaaa → bbbbbbb). Round 3 goes through the gate and the full review again.',
    message: 'The branch moved after review. Round 3 goes through the gate again.',
  });
  assert.deepEqual(Object.keys(plan.changes), ['reopened', 'round', 'blockedReason', 'waitingFor', 'attribution']);
  assert.match(decideReGate(j, d, { note: null }).files[0].content, /^# Build, round 3\n\n## Carried forward/);
});

test('decideMergeFailed blocks the job for approval with the error, so approve-human retries (#588)', () => {
  assert.deepEqual(decideMergeFailed({ detail: 'git failed' }), { reason: 'Merge failed: git failed', waitingFor: 'approval', prevStage: 'approve', message: 'Merge failed.' });
});
