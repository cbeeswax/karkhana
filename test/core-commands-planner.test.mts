// Tests of the commands area (factory/lib/core/commands/planner.mts, #588): what the backlog planner's queue key and
// the plan and plan apply commands decide, phase by phase, without a repository or a tracker (#385).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideOpenRun,
  decidePlanApplyClose,
  decidePlanApplyPick,
  decidePlanApplyStart,
  decidePlanCommand,
  decidePlanLocked,
  decidePlanRun,
  decidePlanRuns,
  decidePlanStart,
  decidePlannerQueueOffer,
  decidePlannerQueueRuns,
  decidePlannerQueueStart,
  decideRankingStat,
  decideRankingText,
  planLockFailure,
  planRunIds,
  plannerChoice,
  renderPlannerHandoff,
} from '../factory/lib/core.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { PlanRun } from '../factory/lib/core/planner.mts';
import type { PlanRuns, PlannerChoice, PlannerTicket } from '../factory/lib/core/commands/index.mts';
import type { Job } from '../factory/lib/core/types.mts';

const cfg: Config = DEFAULT_CONFIG;
const CTX = { self: 'node factory/bin/job.mjs' };
const H = { ctx: CTX, cfg };
const ON: PlannerChoice = plannerChoice({ planner: { enabled: true, autoPick: true } });
const OFF: PlannerChoice = plannerChoice({});
const AT = '2026-12-22T10:00:00.000Z';
const handoff = (id: string) => renderPlannerHandoff({ run: id, dir: `.factory/plans/${id}`, model: cfg.models.planner }, CTX);

const SHELVED: PlannerTicket = { id: 22, title: 'Shelved', body: '', url: null, labels: ['priority:P1', 'factory:shelved'] };
const TICKETS: PlannerTicket[] = [
  { id: 20, title: 'Epic A', body: 'Big thing A', url: null, labels: ['priority:P2'] },
  { id: 21, title: 'Epic B', body: 'Big thing B', url: 'https://example.invalid/21', labels: ['priority:P1'] },
  SHELVED,
];

/** A plan.json record for run `id` in `state`. */
function run(id: string, state: PlanRun['state'], more: Partial<PlanRun> = {}): PlanRun {
  return { version: 1, id, createdAt: AT, state, key: '20:1,21:0', candidates: [{ issue: 20, tier: 1 }, { issue: 21, tier: 0 }], appliedAt: null, pick: null, job: null, why: null, ...more };
}
const text = (r: PlanRun) => JSON.stringify(r);
const NO_RUNS: PlanRuns = { open: null, last: null, unreadable: [], applying: [], next: 'P1' };

/** `decide` run on deep copies checked afterwards: nothing passed in is changed. */
function unchanged<A, T>(arg: A, decide: (a: A) => T): T {
  const before = structuredClone(arg);
  const out = decide(arg);
  assert.deepEqual(arg, before, 'nothing passed in is changed');
  return out;
}

// ---------------------------------------------------------------- the runs

test('planRunIds and decidePlanRuns: folders named P<n> in number order; the first open run, the last closed, the unreadable and the applying', () => {
  const entries = [{ name: 'P10', directory: true }, { name: 'P2', directory: true }, { name: 'P3', directory: false }, { name: 'x', directory: true }, { name: 'P0', directory: true }, { name: 'P1', directory: true }];
  assert.deepEqual(unchanged(entries, planRunIds), ['P1', 'P2', 'P10']);
  const runs = unchanged([
    { id: 'P1', applyLock: false, planText: text(run('P1', 'none')) },
    { id: 'P2', applyLock: true, planText: text(run('P2', 'open')) },
    { id: 'P3', applyLock: false, planText: null },
    { id: 'P4', applyLock: false, planText: text(run('P4', 'open')) },
    { id: 'P5', applyLock: false, planText: text(run('P5', 'picked')) },
  ], decidePlanRuns);
  assert.deepEqual([runs.open?.id, runs.last?.id, runs.unreadable, runs.applying, runs.next], ['P2', 'P5', ['P3'], ['P2'], 'P6']);
  assert.deepEqual(decidePlanRuns([]), NO_RUNS);
  assert.equal(decidePlanRuns([{ id: 'P7', applyLock: false, planText: 'x' }]).next, 'P8', 'an unreadable last run still counts for the next id');
});

// ---------------------------------------------------------------- queue's key

test('decidePlannerQueue*: off reads nothing; an unreadable plans folder or run is a problem; each action has its key', () => {
  assert.deepEqual(decidePlannerQueueStart(OFF), { kind: 'done', result: { key: null, problems: [] } });
  assert.deepEqual(decidePlannerQueueStart(ON), { kind: 'read-runs' });
  const facts = { ...H, trackerOn: true, idle: true };
  assert.deepEqual(decidePlannerQueueRuns(ON, { ...facts, runs: { ok: false, code: 'EACCES' } }), { kind: 'done', result: { key: null, problems: ['.factory/plans cannot be read (EACCES).'] } });
  const runs = (r: PlanRuns) => ({ ...facts, runs: { ok: true as const, value: r } });
  const bad = plannerChoice({ planner: { enabled: true, autoPick: 'x' } });
  const open = { ...run('P2', 'open'), id: 'P2' };
  assert.deepEqual(decidePlannerQueueRuns(bad, runs({ ...NO_RUNS, open, unreadable: ['P1'] })), {
    kind: 'done', result: { key: { run: 'P2', next: handoff('P2') }, problems: ['Planning run P1 has no readable plan.json; it is skipped.', ...bad.problems] },
  });
  assert.deepEqual(decidePlannerQueueRuns(ON, { ...runs(NO_RUNS), idle: false }), { kind: 'done', result: { key: null, problems: [] } }, 'a busy queue gets no key');
  assert.deepEqual(decidePlannerQueueRuns(ON, { ...runs(NO_RUNS), trackerOn: false }), { kind: 'done', result: { key: null, problems: [] } });
  assert.deepEqual(decidePlannerQueueRuns(ON, runs(NO_RUNS)), { kind: 'read-tickets', runs: NO_RUNS, problems: [] });
  const offer = (tickets: PlannerTicket[], jobs: Job[] = [], r: PlanRuns = NO_RUNS) => unchanged({ tickets, jobs }, (x) => decidePlannerQueueOffer(ON, r, { ...facts, problems: ['p'], tickets: { ok: true, value: x.tickets }, jobs: x.jobs }));
  assert.deepEqual(offer(TICKETS), { key: { offer: 'node factory/bin/job.mjs plan' }, problems: ['p'] });
  assert.deepEqual(offer([SHELVED]), { key: { eligible: 0 }, problems: ['p'] });
  const lastNone = { ...run('P1', 'none'), id: 'P1' };
  assert.deepEqual(offer(TICKETS, [], { ...NO_RUNS, last: lastNone, next: 'P2' }), { key: { unchanged: 'P1' }, problems: ['p'] });
  const pickJob: Job = { id: '21-epic-b', stage: 'build', issue: 21, createdAt: AT, pick: { plan: 'P1', at: AT, autoPick: true } };
  const picked = offer(TICKETS, [pickJob]);
  assert.deepEqual(picked.key, { pick: { job: '21-epic-b', issue: 21, summary: 'job 21-epic-b is in build' } });
  assert.deepEqual(decidePlannerQueueOffer(ON, NO_RUNS, { ...facts, problems: [], tickets: { ok: false, err: 'down' }, jobs: [] }), { key: { warning: 'Could not read open issues: down' }, problems: [] });
});

// ---------------------------------------------------------------- plan

test('decidePlanCommand: plan, plan apply <run>, or the usage', () => {
  const usage = { kind: 'refuse', message: 'Usage: plan  |  plan apply <run, such as P1> [--no-setup]' };
  assert.deepEqual(decidePlanCommand([]), { kind: 'start' });
  assert.deepEqual(decidePlanCommand(['apply', 'P12']), { kind: 'apply', run: 'P12' });
  for (const words of [['now'], ['apply'], ['apply', 'X1'], ['apply', 'P0'], ['apply', 'P1', 'P2'], ['apply', 'P1234567']]) assert.deepEqual(decidePlanCommand(words), usage, words.join(' '));
  assert.equal(planLockFailure('.factory/plans/plan.lock', 'EEXIST'), 'Could not create .factory/plans/plan.lock (EEXIST).');
});

test('decidePlanStart: refused on unreadable runs; problems first; stops when off; else the lock', () => {
  const lockShown = '.factory/plans/plan.lock';
  assert.deepEqual(decidePlanStart(ON, { runs: { ok: false, code: 'EACCES' }, trackerOn: true, lockShown }), { kind: 'refuse', message: 'Could not read .factory/plans (EACCES).' });
  const bad = plannerChoice({ planner: { enabled: 'yes' } });
  assert.deepEqual(decidePlanStart(bad, { runs: null, trackerOn: true, lockShown }), {
    kind: 'stop', lines: ['Planner problem: planner.enabled must be true or false (it is "yes").', 'Nothing to plan: the planner is off (planner.enabled is false).'],
  });
  assert.deepEqual(decidePlanStart(ON, { runs: { ok: true, value: NO_RUNS }, trackerOn: false, lockShown }), { kind: 'stop', lines: ['Nothing to plan: the tracker is off.'] });
  assert.deepEqual(decidePlanStart(ON, { runs: { ok: true, value: { ...NO_RUNS, unreadable: ['P1'], next: 'P2' } }, trackerOn: true, lockShown }), {
    kind: 'lock', lines: ['Planner problem: Planning run P1 has no readable plan.json; it is skipped.'],
    busy: 'Planning run P2 is being created by another command (.factory/plans/plan.lock). If none is running, delete that file and run plan again.',
  });
});

test('decidePlanLocked: a run being applied stops it, an open run is shown, else read the issues', () => {
  assert.deepEqual(decidePlanLocked({ ...NO_RUNS, applying: ['P1'] }, H), { kind: 'throw', message: 'Planning run P1 is being applied by another command (.factory/plans/P1/apply.lock). If none is running, delete that file and run plan again.' });
  assert.deepEqual(decidePlanLocked({ ...NO_RUNS, open: { ...run('P1', 'open'), id: 'P1' } }, H), { kind: 'say', message: `Planning run P1 is open.\n${handoff('P1')}` });
  assert.deepEqual(decidePlanLocked(NO_RUNS, H), { kind: 'read-tickets' });
});

test('decidePlanRun: an error on unreadable issues, nothing to plan, or the new run with its backlog', () => {
  const input = { ...H, tickets: { ok: true as const, value: TICKETS }, jobs: [], createdAt: AT };
  assert.deepEqual(decidePlanRun(ON, NO_RUNS, { ...input, tickets: { ok: false, err: 'down' } }), { kind: 'throw', message: 'Could not read open issues: down' });
  assert.deepEqual(decidePlanRun(ON, NO_RUNS, { ...input, tickets: { ok: true, value: [] } }), { kind: 'say', message: 'Nothing to plan: no issue is eligible.' });
  const made = unchanged(input, (x) => decidePlanRun(ON, { ...NO_RUNS, next: 'P3' }, x));
  assert.ok(made.kind === 'create');
  assert.deepEqual(made.record, { version: 1, id: 'P3', createdAt: AT, state: 'open', key: '20:1,21:0', candidates: [{ issue: 20, tier: 1 }, { issue: 21, tier: 0 }], appliedAt: null, pick: null, job: null, why: null });
  assert.deepEqual(Object.keys(made.record), ['version', 'id', 'createdAt', 'state', 'key', 'candidates', 'appliedAt', 'pick', 'job', 'why']);
  assert.equal(made.exists, 'Planning run P3 already exists. Run plan again.');
  assert.equal(made.message, `Planning run P3 started with 2 candidates.\n${handoff('P3')}`);
  assert.ok(made.backlog.includes('Epic B'));
  // The roadmap issue: its text when it is open, a note when it is not.
  const road = (n: number) => { const d = decidePlanRun(plannerChoice({ planner: { enabled: true, roadmap: n } }), NO_RUNS, input); return d.kind === 'create' ? d.backlog : ''; };
  assert.notEqual(road(21), road(77));
});

// ---------------------------------------------------------------- plan apply

test('decideOpenRun and decidePlanApplyStart: an open run, the planner and the tracker on, then the lock', () => {
  assert.deepEqual(decideOpenRun('P1', null), { kind: 'throw', message: 'Planning run P1 has no readable plan.json.' });
  assert.deepEqual(decideOpenRun('P1', text(run('P1', 'picked'))), { kind: 'throw', message: 'Planning run P1 is already closed (picked).' });
  assert.deepEqual(decideOpenRun('P1', text(run('P1', 'open'))), { kind: 'open', run: run('P1', 'open') });
  const start = (planText: string | null, choice: PlannerChoice, trackerOn: boolean) => decidePlanApplyStart('P1', { planText, choice, trackerOn, lockShown: '.factory/plans/P1/apply.lock' });
  assert.deepEqual(start(null, OFF, false), { kind: 'throw', message: 'Planning run P1 has no readable plan.json.' }, 'the run is checked first');
  assert.deepEqual(start(text(run('P1', 'open')), OFF, true), { kind: 'refuse', message: 'The planner is off (planner.enabled is false); planning run P1 stays open.' });
  assert.deepEqual(start(text(run('P1', 'open')), ON, false), { kind: 'refuse', message: 'The tracker is off; planning run P1 stays open.' });
  assert.deepEqual(start(text(run('P1', 'open')), ON, true), { kind: 'lock', busy: 'Planning run P1 is being applied by another command (.factory/plans/P1/apply.lock). If none is running, delete that file and run plan apply again.' });
});

test('decideRankingStat and decideRankingText: a missing ranking ranks nothing; an odd or unreadable one is a problem', () => {
  assert.deepEqual(decideRankingStat({ kind: 'missing' }), { kind: 'text', text: null });
  assert.deepEqual(decideRankingStat({ kind: 'unreadable' }), { kind: 'problem', problem: 'ranking.json cannot be read.' });
  const big = { kind: 'problem', problem: 'ranking.json is larger than 262144 bytes or not a regular file.' };
  assert.deepEqual(decideRankingStat({ kind: 'found', file: false, size: 1 }), big);
  assert.deepEqual(decideRankingStat({ kind: 'found', file: true, size: 262145 }), big);
  assert.deepEqual(decideRankingStat({ kind: 'found', file: true, size: 262144 }), { kind: 'read' });
  assert.deepEqual(decideRankingText({ ok: true, text: '{}' }), { kind: 'text', text: '{}' });
  assert.deepEqual(decideRankingText({ ok: false }), { kind: 'problem', problem: 'ranking.json cannot be read.' });
});

const RANKING = '{"ranking":[{"issue":20,"reason":"A first"},{"issue":21,"reason":"B second"}]}';

test('decidePlanApplyClose: code picks among the run\'s still-eligible candidates; unreadable issues close it with no pick and no key', () => {
  const open = run('P1', 'open');
  const input = { id: 'P1', tickets: { ok: true as const, value: TICKETS }, ranking: { kind: 'text' as const, text: RANKING }, roots: [], jobs: [], choice: ON, label: 'factory', appliedAt: AT };
  const c = unchanged({ open, input }, (x) => decidePlanApplyClose(x.open, x.input));
  assert.deepEqual([c.record.state, c.record.pick, c.record.appliedAt, c.record.key, c.message, c.pick?.order.issue], ['picked', 21, AT, '20:1,21:0', null, 21]);
  assert.deepEqual(Object.keys(c.record), Object.keys(open), 'the key order of plan.json is kept');
  assert.ok(c.plan.startsWith('# Planning run P1'));
  const down = decidePlanApplyClose(open, { ...input, tickets: { ok: false, err: 'down' } });
  assert.deepEqual([down.record.state, down.record.key, down.record.why, down.message, down.pick], ['none', null, 'could not read open issues: down', 'Planning run P1 closed with no pick: could not read open issues: down.', null]);
  const problem = decidePlanApplyClose(open, { ...input, ranking: { kind: 'problem', problem: 'ranking.json cannot be read.' } });
  assert.deepEqual([problem.record.state, problem.message], ['none', 'Planning run P1 closed with no pick: the ranking names no eligible issue.']);
  assert.ok(problem.plan.includes('ranking.json cannot be read.'));
  // A candidate no longer in the run's list is not picked.
  const narrowed = decidePlanApplyClose({ ...open, candidates: [{ issue: 20, tier: 1 }] }, input);
  assert.equal(narrowed.pick?.order.issue, 20);
});

test('decidePlanApplyPick: the picked line, then the job (waiting unless autoPick), its comment and label; a pick not among the issues is impossible', () => {
  const close = decidePlanApplyClose(run('P1', 'open'), { id: 'P1', tickets: { ok: true, value: TICKETS }, ranking: { kind: 'text', text: RANKING }, roots: [], jobs: [], choice: ON, label: 'factory', appliedAt: AT });
  assert.ok(close.pick);
  const input = { decision: close.decision, tickets: close.pick.tickets, autoPick: true, noSetup: true as const, at: AT, cfg };
  const p = unchanged(input, (x) => decidePlanApplyPick('P1', close.pick?.order ?? assert.fail('no pick'), x));
  assert.equal(p.message, `Planning run P1 picked #21. Code's rule: ${close.decision.why}.`);
  assert.ok(p.then.kind === 'start');
  assert.deepEqual(p.then.start, {
    issue: 21, url: 'https://example.invalid/21', title: 'Epic B', issueText: '# Epic B\n\nhttps://example.invalid/21\n\nBig thing B',
    setup: false, planned: null, extra: { pick: { plan: 'P1', at: AT, autoPick: true } }, wait: null,
  });
  assert.deepEqual(p.then.label, { issue: 21, label: 'factory' });
  assert.ok(p.then.comment.startsWith('picked by the backlog planner (planning run P1)'), p.then.comment);
  const waiting = decidePlanApplyPick('P1', close.pick.order, { ...input, autoPick: false, noSetup: undefined });
  assert.ok(waiting.then.kind === 'start');
  assert.deepEqual([waiting.then.start.setup, waiting.then.start.wait], [true, { waitingFor: 'pick', reason: 'Picked by planning run P1. Approve to start it, or reject to drop it.' }]);
  const bare = decidePlanApplyPick('P1', close.pick.order, { ...input, decision: { ...close.decision, why: '' }, tickets: [{ id: 21, title: 7, body: '', url: undefined, labels: [] }] });
  assert.equal(bare.message, 'Planning run P1 picked #21.');
  assert.ok(bare.then.kind === 'start');
  assert.deepEqual([bare.then.start.title, bare.then.start.url, bare.then.start.issueText], [undefined, null, '# 7\n\n(no description)']);
  assert.deepEqual(decidePlanApplyPick('P1', close.pick.order, { ...input, tickets: [] }).then, { kind: 'missing', message: 'The pick #21 is not among the open issues.' });
});
