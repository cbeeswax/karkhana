// Tests of the commands area (factory/lib/core/commands/approve.mts, #588): what the approve, merge and approve-human
// commands decide, phase by phase, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_DECISION_TITLE,
  DEFAULT_CONFIG,
  HOST_POLL_MS,
  HOST_WATCH_SLICE_MS,
  budgetGrant,
  decideApproveFile,
  decideApproveHuman,
  decideApproveRecord,
  decideApproveStart,
  decideMergeLock,
  decideMergeResume,
  decideMergeStart,
  decideMergeWatch,
} from '../factory/lib/core.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { ApproveRecordInput, CommandJob } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const AT = '2026-12-22T10:00:00.000Z';
const HEAD = 'a'.repeat(40);
const SELF = 'node factory/bin/job.mjs';
const cfg = DEFAULT_CONFIG;
/** A config whose rules merge a clean job: auto-merge on, no audit. */
const merging: Config = { ...DEFAULT_CONFIG, approval: { ...DEFAULT_CONFIG.approval, autoMerge: true, auditRate: 0 } };

/** A job in approve, round 1, with a gated head that ran a check; any field changed. */
function job(more: Record<string, unknown> = {}): CommandJob {
  return { id: 'j-1', stage: 'approve', branch: 'factory/j-1', round: 1, specRound: 1, lastGate: { head: HEAD, checks: [{ cmd: 'npm test', pass: true }] }, ...more };
}

/** A job whose approved merge waits for the host's checks, with a pull request. */
const waiting = (more: Record<string, unknown> = {}): CommandJob =>
  job({ waitingFor: 'checks', checksWait: { by: 'factory', since: AT }, pr: { number: 7, url: 'https://host/pr/7' }, ...more });

/** `fn(j)`, checked not to change the job it was given. */
function unchanged<T>(j: CommandJob, fn: (j: CommandJob) => T): T {
  const before = structuredClone(j);
  const out = fn(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
}

test('decideApproveStart refuses out of approve, a merge already waiting for checks, and a bad --decision, in that order (#588)', () => {
  const start = (j: CommandJob, decision: string | true | undefined, stageRefusal: string | null = null) => unchanged(j, (x) => decideApproveStart(x, { stageRefusal, decision, self: SELF }));
  assert.deepEqual(start(waiting(), 'nope', 'Job j-1 is in "build"'), { kind: 'refuse', message: 'Job j-1 is in "build"' });
  assert.deepEqual(start(waiting(), 'nope'), { kind: 'refuse', message: `Job j-1 is waiting for the host's checks, and its merge is already approved (by factory). Run: ${SELF} merge j-1` });
  for (const decision of [undefined, true, 'MERGE', 'later'] as const) assert.deepEqual(start(job(), decision), { kind: 'refuse', message: '--decision must be merge or escalate' });
  assert.deepEqual(start(job(), 'merge'), { kind: 'read-decision', recommendation: 'merge', file: 'decision.md' });
  assert.deepEqual(start(job(), 'escalate'), { kind: 'read-decision', recommendation: 'escalate', file: 'decision.md' });
  // checksWait by someone other than the factory or a human is no wait: the approver decides again.
  assert.equal(start(waiting({ checksWait: { by: 'bot', since: AT } }), 'merge').kind, 'read-decision');
});

test('decideApproveFile refuses a missing decision.md and the factory\'s own, and accepts any other text (#588)', () => {
  assert.deepEqual(decideApproveFile({ text: null, dir: '/jobs/j-1' }), { kind: 'refuse', message: 'decision.md is missing from /jobs/j-1. The approver must write it before its recommendation is recorded.' });
  const own = { kind: 'refuse', message: 'decision.md was written by the factory, not the approver. The approver must write its own decision.md before its recommendation is recorded.' };
  assert.deepEqual(decideApproveFile({ text: `${CODE_DECISION_TITLE}\n\nwhy`, dir: '/d' }), own);
  assert.deepEqual(decideApproveFile({ text: `${CODE_DECISION_TITLE}\r\n`, dir: '/d' }), own);
  // An unreadable file reads as '' and stands: decideApproval decides from the flag.
  for (const text of ['', '# Decision: merge\n']) assert.deepEqual(decideApproveFile({ text, dir: '/d' }), { kind: 'gather' });
});

const record = (j: CommandJob, more: Partial<ApproveRecordInput> = {}) =>
  unchanged(j, (x) => decideApproveRecord(x, { recommendation: 'merge', reason: undefined, files: ['src/a.js'], size: null, unansweredFlags: [], cfg: merging, now: NOW, ...more }));

test('decideApproveRecord records the approval and merges by the factory when every rule allows it (#588)', () => {
  const r = record(job({ round: 2 }), { reason: 'looks right' });
  assert.deepEqual(r, { approval: { decidedBy: 'approver', round: 2, recommendation: 'merge', reason: 'looks right', escalations: [], at: AT }, then: { kind: 'merge', by: 'factory' } });
  assert.deepEqual(Object.keys(r.approval), ['decidedBy', 'round', 'recommendation', 'reason', 'escalations', 'at'], 'the key order job.json keeps');
  // A bare --reason, or none, records an empty reason.
  assert.equal(record(job(), { reason: true }).approval.reason, '');
  assert.equal(record(job(), { reason: '' }).approval.reason, '');
});

test('decideApproveRecord escalates with the rules\' reasons and the approver\'s, naming the pull request (#588)', () => {
  const r = record(job(), { recommendation: 'escalate', reason: 'unsure' });
  assert.deepEqual(r.approval.escalations, ['Approver agent escalated']);
  assert.deepEqual(r.then, { kind: 'escalate', reason: 'Approval needed: Approver agent escalated. unsure.', waitingFor: 'approval', message: 'Escalated to a human.' });
  const ruled = record(job({ pr: { number: 7, url: 'https://host/pr/7' } }), { files: null, cfg });
  assert.deepEqual(ruled.approval.escalations, ['Auto-merge is turned off', 'Could not list the files this job changed, so protected paths and the product charter were not checked']);
  assert.deepEqual(ruled.then, { kind: 'escalate', reason: 'Approval needed: Auto-merge is turned off. Could not list the files this job changed, so protected paths and the product charter were not checked. Review https://host/pr/7', waitingFor: 'approval', message: 'Escalated to a human.' });
});

test('decideApproveRecord passes the unanswered gate flags on: a merge every other rule allows escalates (#640)', () => {
  const r = record(job(), { unansweredFlags: ['diff-too-large'] });
  assert.deepEqual(r.approval.escalations, ["No review answers the gate's flag: `diff-too-large`"]);
  assert.deepEqual(r.then, { kind: 'escalate', reason: "Approval needed: No review answers the gate's flag: `diff-too-large`.", waitingFor: 'approval', message: 'Escalated to a human.' });
});

test('decideMergeStart refuses out of approve, a job not waiting (with its NEXT hint), and an unreadable host, in that order (#588)', () => {
  const start = (j: CommandJob, codeHostEnabled = true, stageRefusal: string | null = null) => unchanged(j, (x) => decideMergeStart(x, { stageRefusal, codeHostEnabled }));
  assert.deepEqual(start(job(), false, 'Job j-1 is in "build"'), { kind: 'refuse', message: 'Job j-1 is in "build"' });
  assert.deepEqual(start(job(), false), { kind: 'refuse-hinted', lead: "Job j-1 is not waiting for the host's checks, so there is nothing to merge.\n" });
  const host = { kind: 'refuse', message: "Job j-1 is waiting for the host's checks, but the host cannot be read here (GitHub is off or there is no pull request). Run merge where gh works, or reject the job." };
  assert.deepEqual(start(waiting(), false), host);
  assert.deepEqual(start(waiting({ pr: null })), host);
  assert.deepEqual(start(waiting()), { kind: 'lock' });
});

test('decideMergeLock: a live run\'s lock says so and does nothing; a lock this run holds watches one slice (#588)', () => {
  const lock = (heldText: string | null, j: CommandJob = waiting(), now = NOW) => unchanged(j, (x) => decideMergeLock(x, { heldText, self: SELF, cfg, now }));
  const held = (at: string) => ({
    kind: 'say',
    message: `Another merge run is already waiting for this job's checks; nothing was done.\n[j-1] stage=approve round=1\nNEXT: another merge run is already waiting for this job's checks (started ${at}). Advance other jobs; run ${SELF} merge j-1 again once that run has ended.`,
  });
  assert.deepEqual(lock(JSON.stringify({ pid: 5, at: AT })), held(AT));
  // A start time is shown on one line and cut short; one that cannot be read is unknown.
  assert.deepEqual(lock(JSON.stringify({ pid: 5, at: `x\ny${'z'.repeat(60)}` })), held(`x y${'z'.repeat(37)}`));
  for (const text of ['', 'not json', JSON.stringify({ pid: 5 }), JSON.stringify({ at: 5 }), 'null']) assert.deepEqual(lock(text), held('at an unknown time'));
  // The slice: at most HOST_WATCH_SLICE_MS, never past the wait's deadline (hostWaitMinutes after since).
  assert.deepEqual(lock(null), { kind: 'watch', since: AT, by: 'factory', sliceMs: HOST_WATCH_SLICE_MS });
  assert.deepEqual(lock(null, waiting(), NOW + 25 * 60_000), { kind: 'watch', since: AT, by: 'factory', sliceMs: 5 * 60_000 });
  assert.deepEqual(lock(null, waiting(), NOW + 31 * 60_000), { kind: 'watch', since: AT, by: 'factory', sliceMs: 0 });
  assert.deepEqual(lock(null, job()), { kind: 'watch', since: undefined, by: undefined, sliceMs: 0 });
});

const running = { headRefOid: HEAD, state: 'OPEN', mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci', status: 'IN_PROGRESS' }] };

test('decideMergeWatch stops once the host no longer shows the checks running, and else pauses so reads are HOST_POLL_MS apart (#588)', () => {
  const watch = (view: unknown, spentMs: number, leftMs = HOST_WATCH_SLICE_MS) => unchanged(waiting(), (x) => decideMergeWatch(x, { view, wait: { now: NOW, pushed: null, since: AT }, cfg, spentMs, leftMs }));
  for (const view of [null, { ...running, statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], mergeStateStatus: 'CLEAN' }, { ...running, headRefOid: 'b'.repeat(40) }, { ...running, state: 'CLOSED' }]) {
    assert.deepEqual(watch(view, 0), { kind: 'stop' });
  }
  assert.deepEqual(watch(running, 1000), { kind: 'watch', sleepMs: HOST_POLL_MS - 1000 });
  assert.deepEqual(watch(running, 1000, 500), { kind: 'watch', sleepMs: 500 }, 'never past the slice');
  assert.deepEqual(watch(running, HOST_POLL_MS), { kind: 'watch', sleepMs: 0 });
  assert.deepEqual(watch(running, HOST_POLL_MS + 1), { kind: 'watch', sleepMs: 0 });
});

test('decideMergeResume merges by whoever approved only a job still waiting on the same approval, and else says it changed (#588)', () => {
  const resume = (fresh: CommandJob, codeHostEnabled = true, since: string | undefined = AT, by: string | undefined = 'factory') => unchanged(fresh, (x) => decideMergeResume(x, { since, by, codeHostEnabled }));
  assert.deepEqual(resume(waiting()), { kind: 'merge', by: 'factory' });
  assert.deepEqual(resume(waiting({ checksWait: { by: 'human', since: AT } }), true, AT, 'human'), { kind: 'merge', by: 'human' });
  const changed = (j: CommandJob) => ({ kind: 'say-hinted', lead: `The job changed while merge was waiting; nothing was merged.\n[j-1] stage=${j.stage} round=${j.round}\n` });
  const moved = [
    waiting({ stage: 'needs-human' }), waiting({ waitingFor: null }), waiting({ pr: null }), waiting({ round: 2, checksWait: { by: 'human', since: AT } }),
    waiting({ checksWait: { by: 'factory', since: '2026-12-22T11:00:00.000Z' } }),
  ];
  for (const fresh of moved) assert.deepEqual(resume(fresh), changed(fresh));
  assert.deepEqual(resume(waiting(), false), changed(waiting()), 'a host turned off meanwhile');
});

test('decideApproveHuman: a budget resumes the stage it left with a fresh cap, in key order (#588)', () => {
  const human = (j: CommandJob, stageRefusal: string | null = null) => unchanged(j, (x) => decideApproveHuman(x, { stageRefusal, self: SELF, cfg, now: NOW }));
  assert.deepEqual(human(job(), 'Job j-1 is in "approve"'), { kind: 'refuse', message: 'Job j-1 is in "approve"' });
  const budget = job({ stage: 'needs-human', waitingFor: 'budget', prevStage: 'build', budgetGrants: [{ at: 'earlier' }], usage: [] });
  const d = human(budget);
  assert.deepEqual(d, {
    kind: 'resume', changes: { budgetGrants: [{ at: 'earlier' }, budgetGrant(budget, cfg, NOW)], blockedReason: null, waitingFor: null },
    to: 'build', note: 'budget raised by a human', comment: 'spending cap raised by a human. Continuing.', message: 'Budget raised: the job continues with a fresh cap.',
  });
  if (d.kind === 'resume') assert.deepEqual(Object.keys(d.changes), ['budgetGrants', 'blockedReason', 'waitingFor']);
  // No list of grants yet: the first.
  const first = human(job({ stage: 'needs-human', waitingFor: 'budget', budgetGrants: 'x', prevStage: 'build' }));
  assert.ok(first.kind === 'resume' && Array.isArray(first.changes.budgetGrants) && first.changes.budgetGrants.length === 1 && first.to === 'build');
  // No stage to resume into: refused, not moved to a stage called "undefined" (#596).
  for (const prevStage of [undefined, null, '']) {
    const bare = human(job({ stage: 'needs-human', waitingFor: 'budget', prevStage }));
    assert.ok(bare.kind === 'refuse' && bare.message.startsWith('Job j-1 records no stage to resume into. Use: ') && bare.message.includes(' feedback j-1 "<guidance>" --to <stage>'), JSON.stringify(bare));
  }
});

test('decideApproveHuman: a plan, answers, a merge and a pick, and anything else refused (#588)', () => {
  const human = (more: Record<string, unknown>) => unchanged(job({ stage: 'needs-human', ...more }), (x) => decideApproveHuman(x, { stageRefusal: null, self: SELF, cfg, now: NOW }));
  assert.deepEqual(human({ waitingFor: 'plan', prevStage: 'intake' }), { kind: 'plan', changes: { planApproved: true, blockedReason: null, waitingFor: null }, note: 'plan approved by human', comment: 'plan approved by a human. Building.', message: 'Plan approved.' });
  assert.deepEqual(human({ waitingFor: 'answers', prevStage: 'grill' }), { kind: 'answers', by: 'human', message: 'Recommended answers accepted. The spec writer will fold them in.' });
  for (const waitingFor of ['approval', 'host']) assert.deepEqual(human({ waitingFor, prevStage: 'approve' }), { kind: 'merge', by: 'human' });
  assert.deepEqual(human({ waitingFor: 'pick', prevStage: 'collect' }), { kind: 'resume', changes: { blockedReason: null, waitingFor: null }, to: 'intake', note: 'pick approved by human', comment: 'pick approved by a human. Starting intake.', message: 'Pick approved.' });
  const nothing = (prev: string | null) => ({ kind: 'refuse', message: `This job was blocked during "${prev}", so there is nothing to approve. Reply with: ${SELF} feedback j-1 "<guidance>"` });
  assert.deepEqual(human({ waitingFor: 'answers', prevStage: 'spec' }), nothing('spec'));
  assert.deepEqual(human({ waitingFor: 'approval', prevStage: 'review' }), nothing('review'));
  assert.deepEqual(human({ waitingFor: 'host', prevStage: 'gate' }), nothing('gate'));
  assert.deepEqual(human({ waitingFor: null, prevStage: null }), nothing(null));
});
