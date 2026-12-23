// Tests of the commands area (factory/lib/core/commands/queue.mts, #588): what the queue command decides, phase by
// phase, without a repository or a tracker.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideQueueAnswers,
  decideQueueBriefs,
  decideQueueHolds,
  decideQueueLocal,
  decideQueuePlan,
  decideQueueRechecks,
  decideQueueReport,
  decideQueueTickets,
  decideQueueVeto,
  decideTrackerComment,
  nextStep,
  queueBriefNames,
  renderBriefs,
  renderNextStep,
  trackerActionRow,
} from '../factory/lib/core.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { QueueComment, QueueLocal, QueuePlan, QueuePlanInput, QueueTicket, QueueTickets, QueueTicketsRead, StatusJob } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const cfg: Config = DEFAULT_CONFIG;
const CTX = { self: 'node factory/bin/job.mjs', jobsDir: '/repo/factory/jobs' };
const RUNNING_LABEL = 'factory:running';
const at = (ms: number): string => new Date(ms).toISOString();

/** A job `id` in `stage`, with any field changed. */
function job(id: string, stage: string, more: Record<string, unknown> = {}): StatusJob {
  return {
    id, title: `Job ${id}`, stage, branch: `factory/${id}`, base: 'main', baseRef: 'abc1234', worktree: `/w/${id}`, round: 1, specRound: 1, gateFailures: 0,
    history: [{ stage: 'intake', at: at(NOW - 3_600_000), note: '' }, { stage, at: at(NOW - 600_000), note: '' }], usage: [], verdicts: {}, reviewers: [], surfaces: [],
    ...more,
  };
}

/** `decide` run on deep copies checked afterwards: nothing passed in is changed. */
function unchanged<A, T>(arg: A, decide: (a: A) => T): T {
  const before = structuredClone(arg);
  const out = decide(arg);
  assert.deepEqual(arg, before, 'nothing passed in is changed');
  return out;
}

const said = (body: string, more: Partial<QueueComment> = {}): QueueComment => ({ id: `c-${body}`, body, createdAt: at(NOW), author: 'ann', role: 'OWNER', ...more });

// ---------------------------------------------------------------- ticket comments

test('decideTrackerComment: acts on the first trusted command after the factory last spoke (#129)', () => {
  const j = job('7-a', 'needs-human', { issue: 7 });
  const decide = (comments: QueueComment[], veto = false, on: StatusJob = j) => unchanged({ on, comments }, (x) => decideTrackerComment(x.on, { comments: x.comments, veto, cfg }));
  assert.deepEqual(decide([]), { kind: 'none' });
  assert.deepEqual(decide([said('/factory reject no', { role: 'NONE' })]), { kind: 'none' }, 'an untrusted role is ignored');
  assert.deepEqual(decide([said('just a remark')]), { kind: 'none' }, 'not addressed to the factory');
  assert.deepEqual(decide([said('/factory reject not wanted')]), {
    kind: 'act', seen: 'c-/factory reject not wanted', reload: false, command: 'reject', words: ['7-a'], flags: { reason: 'not wanted' }, action: 'reject', by: 'ann',
  });
  assert.deepEqual(decide([said('/factory reject')]).kind === 'act' && decide([said('/factory reject')]), {
    kind: 'act', seen: 'c-/factory reject', reload: false, command: 'reject', words: ['7-a'], flags: { reason: 'Rejected on the ticket' }, action: 'reject', by: 'ann',
  }, 'a bare reject has the default reason');
  assert.deepEqual(decide([said('/factory approve')]), { kind: 'act', seen: 'c-/factory approve', reload: false, command: 'approve-human', words: ['7-a'], flags: {}, action: 'approve', by: 'ann' });
  assert.deepEqual(decide([said('/factory do it this way')]), { kind: 'act', seen: 'c-/factory do it this way', reload: false, command: 'feedback', words: ['7-a', 'do it this way'], flags: {}, action: 'feedback', by: 'ann' });
  // Only what follows the factory's last comment counts, and the comment already seen is skipped.
  assert.deepEqual(decide([said('/factory approve'), said('**Factory** (job `7-a`): needs a human.')]), { kind: 'none' });
  const seen = decide([said('/factory approve'), said('/factory reject x')], false, job('7-a', 'needs-human', { issue: 7, trackerSeen: 'c-/factory approve' }));
  assert.equal(seen.kind === 'act' && seen.action, 'reject');
  // With no factory comment, only what was said after the job's last history entry counts (by the clock).
  assert.deepEqual(decide([said('/factory approve', { createdAt: at(NOW - 700_000) })]), { kind: 'none' });
  assert.equal(decide([said('/factory approve', { createdAt: at(NOW - 500_000) })]).kind, 'act');
});

test('decideTrackerComment: a veto acts only on a reject, read after the job\'s first own comment, and reloads the job (#385)', () => {
  const j = job('21-b', 'build', { issue: 21 });
  const decide = (comments: QueueComment[]) => decideTrackerComment(j, { comments, veto: true, cfg });
  const own = said('**Factory** (job `21-b`): picked up.');
  assert.deepEqual(decide([own, said('/factory approve')]), { kind: 'none' }, 'an approve is no veto');
  assert.deepEqual(decide([own, said('/factory reject not now'), said('**Factory** (job `21-b`): spec written.')]), {
    kind: 'act', seen: 'c-/factory reject not now', reload: true, command: 'reject', words: ['21-b'], flags: { reason: 'not now' }, action: 'reject', by: 'ann',
  }, 'a later factory comment does not hide the reject');
  assert.deepEqual(decide([said('/factory reject old', { createdAt: at(NOW - 4_000_000) }), own]), { kind: 'none' }, 'said before the job spoke');
  assert.equal(decide([said('/factory reject old', { createdAt: at(NOW - 3_000_000) })]).kind, 'act', 'no own comment: after the first history entry');
});

test('trackerActionRow: the job, who said it, the action and the first line the command said', () => {
  assert.deepEqual(trackerActionRow(job('7-a', 'needs-human'), { action: 'reject', by: 'ann' }, { ok: true, out: 'Rejected.\nmore' }),
    { job: '7-a', by: 'ann', action: 'reject', ok: true, result: 'Rejected.' });
  assert.deepEqual(trackerActionRow(job('7-a', 'needs-human'), { action: 'approve', by: 'bo' }, { ok: false, out: '' }),
    { job: '7-a', by: 'bo', action: 'approve', ok: false, result: '' });
});

// ---------------------------------------------------------------- answers, veto, holds

test('decideQueueAnswers: the waiting jobs with an issue, with the tracker on', () => {
  const jobs = [job('a', 'needs-human', { issue: 7 }), job('b', 'needs-human'), job('c', 'build', { issue: 8 }), job('d', 'needs-human', { issue: 'PROJ-1' })];
  assert.deepEqual(unchanged(jobs, (x) => decideQueueAnswers(x, { trackerOn: true })).map((j) => j.id), ['a', 'd']);
  assert.deepEqual(decideQueueAnswers(jobs, { trackerOn: false }), []);
});

test('decideQueueVeto: the current pick, with an issue, not finished and not in approve, with the planner and tracker on (#385)', () => {
  const pick = { plan: 'P1', at: at(NOW), autoPick: true };
  const picked = (stage: string, more: Record<string, unknown> = {}) => [job('old', 'build', { issue: 3 }), job('21-b', stage, { issue: 21, pick, createdAt: at(NOW), ...more })];
  const on = { plannerOn: true, trackerOn: true };
  assert.equal(unchanged(picked('build'), (x) => decideQueueVeto(x, on))?.id, '21-b');
  assert.equal(decideQueueVeto(picked('needs-human'), on)?.id, '21-b');
  for (const [jobs, input, why] of [
    [picked('build'), { plannerOn: false, trackerOn: true }, 'planner off'],
    [picked('build'), { plannerOn: true, trackerOn: false }, 'tracker off'],
    [picked('approve'), on, 'in approve'],
    [picked('merged'), on, 'finished'],
    [picked('build', { issue: null }), on, 'no issue'],
    [[job('a', 'build', { issue: 7 })], on, 'no pick'],
  ] as const) assert.equal(decideQueueVeto(jobs, input), null, why);
});

test('decideQueueHolds: each job at its cap in an agent stage, with the reason report gives', () => {
  const capped: Config = { ...cfg, budget: { ...cfg.budget, runs: { job: 1, day: null } } };
  const jobs = [job('a', 'build'), job('b', 'merged'), job('c', 'gate')];
  const holds = unchanged(jobs, (x) => decideQueueHolds(x, capped));
  assert.deepEqual(holds.map((h) => h.job.id), ['a']);
  assert.match(holds[0]?.reason ?? '', /^Agent run limit reached: 2 runs since the job started against the limit of 1 for one job\./);
  assert.deepEqual(decideQueueHolds(jobs, cfg), [], 'no cap, no hold');
});

// ---------------------------------------------------------------- local facts and tickets

const SPLIT = job('p', 'split', {
  tickets: [
    { key: 'a', title: 'Part a', body: 'Change lib/a.mjs and test it.', dependsOn: [] },
    { key: 'b', title: 'Part b', body: 'Then b.', dependsOn: ['a'] },
  ],
});

test('decideQueueLocal: spend, active and running jobs, the local split\'s tickets, and what to read from the tracker', () => {
  const jobs = [job('a', 'build'), job('b', 'needs-human'), job('c', 'merged', { issue: 9 }), SPLIT];
  const local = unchanged(jobs, (x) => decideQueueLocal(x, { cfg, now: NOW, trackerOn: true }));
  // A split parent is finished: its tickets are tracked, the parent is no longer at work.
  assert.deepEqual([local.active.map((j) => j.id), local.running.map((j) => j.id)], [['a', 'b'], ['a']]);
  assert.deepEqual([local.spend.state, local.spent], ['off', null]);
  assert.deepEqual(local.pendingTickets, [{ parent: 'p', key: 'a', title: 'Part a' }]);
  assert.deepEqual(local.ticketCandidates, [{ parent: 'p', key: 'a', title: 'Part a', files: ['lib/a.mjs'] }]);
  assert.deepEqual(local.localBlocked, [{ parent: 'p', key: 'b', title: 'Part b', waitingOn: ['a'] }]);
  assert.deepEqual(local.tracking.map((t) => t.id), ['p']);
  assert.deepEqual(local.read, { assigned: false });
  assert.deepEqual(decideQueueLocal(jobs, { cfg: Object.assign({ team: { assignedOnly: true } }, cfg), now: NOW, trackerOn: true }).read, { assigned: true });
  assert.equal(decideQueueLocal(jobs, { cfg, now: NOW, trackerOn: false }).read, null);
});

const ticket = (id: unknown, more: Partial<QueueTicket> = {}): QueueTicket => ({ id, title: `T${String(id)}`, body: '', labels: ['factory'], ...more });

test('decideQueueRechecks: the considered tickets this factory finished a job for, in id order', () => {
  const jobs = [job('7-a', 'merged', { issue: 7 }), job('8-b', 'build', { issue: 8 }), job('5-c', 'rejected', { issue: 5 })];
  const ready = [ticket(7), ticket(5), ticket(8), ticket(6), ticket(null)];
  assert.deepEqual(unchanged({ jobs, ready }, (x) => decideQueueRechecks(x.jobs, { ready: x.ready, assigned: null })), [5, 7]);
  assert.deepEqual(decideQueueRechecks(jobs, { ready, assigned: { ok: true, value: [7] } }), [7], 'only the assigned ones');
  assert.deepEqual(decideQueueRechecks(jobs, { ready, assigned: { ok: false, err: 'x' } }), [], 'an unreadable assignment list offers none');
});

test('decideQueueTickets: pending, blocked by an open dependency, claimed elsewhere; a finished one only when labelled again', () => {
  const jobs = [job('7-a', 'merged', { issue: 7 }), job('10-x', 'build', { issue: 10 })];
  const read: QueueTicketsRead = {
    kind: 'read',
    ready: [ticket(9, { labels: ['factory', RUNNING_LABEL] }), ticket(8, { body: 'Depends on #7 and #3', title: 'Add b' }), ticket(7), ticket(10), ticket(11, { title: 'Touch lib/x.mjs' }), ticket(12)],
    open: { ok: true, value: [7, 8, 9] },
    assigned: null,
    statuses: [{ ok: true, value: { open: true, labels: ['factory'] } }],
  };
  const t = unchanged(read, (x) => decideQueueTickets(jobs, { read: x, cfg, runningLabel: RUNNING_LABEL }));
  assert.deepEqual(t.pending, [{ number: 7, title: 'T7' }, { number: 11, title: 'Touch lib/x.mjs' }, { number: 12, title: 'T12' }]);
  assert.deepEqual(t.issueCandidates[1], { number: 11, title: 'Touch lib/x.mjs', files: ['lib/x.mjs'] });
  assert.deepEqual(t.blocked, [{ number: 8, title: 'Add b', waitingOn: [7] }]);
  assert.deepEqual(t.claimedElsewhere, [{ number: 9, title: 'T9' }]);
  assert.equal(t.warning, null);
  // The ticket itself says otherwise: a closed one, one without the label, or an unreadable status is skipped.
  for (const status of [{ ok: true, value: { open: false, labels: ['factory'] } }, { ok: true, value: { open: true, labels: [] } }, { ok: false, err: 'x' }] as const) {
    assert.ok(!decideQueueTickets(jobs, { read: { ...read, statuses: [status] }, cfg, runningLabel: RUNNING_LABEL }).pending.some((p) => p.number === 7));
  }
  // The fresh labels count: the ticket is now claimed elsewhere.
  const claimed = decideQueueTickets(jobs, { read: { ...read, statuses: [{ ok: true, value: { open: true, labels: ['factory', RUNNING_LABEL] } }] }, cfg, runningLabel: RUNNING_LABEL });
  assert.deepEqual(claimed.claimedElsewhere.map((c) => c.number), [7, 9]);
  // An unreadable open list blocks nothing.
  assert.deepEqual(decideQueueTickets(jobs, { read: { ...read, open: { ok: false, err: 'x' } }, cfg, runningLabel: RUNNING_LABEL }).blocked, []);
  assert.equal(decideQueueTickets(jobs, { read: { ...read, assigned: { ok: false, err: 'denied' } }, cfg, runningLabel: RUNNING_LABEL }).warning,
    'Could not read the tickets assigned to you, so none is offered: denied');
  assert.deepEqual(decideQueueTickets(jobs, { read: { kind: 'unread', err: 'down' }, cfg, runningLabel: RUNNING_LABEL }),
    { pending: [], issueCandidates: [], blocked: [], claimedElsewhere: [], warning: 'Could not read GitHub issues: down' });
  // Another tracker is named as what it is (#596).
  assert.equal(decideQueueTickets(jobs, { read: { kind: 'unread', err: 'down' }, cfg: { ...cfg, tracker: { ...cfg.tracker, type: 'jira' } }, runningLabel: RUNNING_LABEL }).warning, 'Could not read the jira tracker\'s tickets: down');
  assert.deepEqual(decideQueueTickets(jobs, { read: null, cfg, runningLabel: RUNNING_LABEL }), { pending: [], issueCandidates: [], blocked: [], claimedElsewhere: [], warning: null });
});

// ---------------------------------------------------------------- briefs

test('queueBriefNames and decideQueueBriefs: a running job lacking one of the brief files gets them written', () => {
  const running = [job('a', 'build'), job('b', 'spec')];
  const names = unchanged(running, (x) => queueBriefNames(x, cfg));
  assert.deepEqual(names, Object.keys(renderBriefs(job('a', 'build'), [], cfg, [])));
  assert.ok(names.includes('brief.md') && names.length > 1);
  assert.deepEqual(queueBriefNames([], cfg), []);
  assert.deepEqual(decideQueueBriefs(running, { names, present: [names, ['brief.md']] }).map((j) => j.id), ['b']);
  assert.deepEqual(decideQueueBriefs(running, { names, present: [names, names] }), []);
  assert.deepEqual(decideQueueBriefs(running, { names, present: [] }).map((j) => j.id), ['a', 'b']);
});

// ---------------------------------------------------------------- plan and report

const NO_TICKETS: QueueTickets = { pending: [], issueCandidates: [], blocked: [], claimedElsewhere: [], warning: null };

function planInput(jobs: readonly StatusJob[], more: Partial<QueuePlanInput<StatusJob>> = {}): QueuePlanInput<StatusJob> {
  const local = decideQueueLocal(jobs, { cfg, now: NOW, trackerOn: false });
  return { cfg, now: NOW, local, tickets: NO_TICKETS, runningTexts: local.running.map(() => ({ intake: null, issue: null })), lessons: { ok: true, value: [] }, runner: { state: 'free' }, runnerState: null, ...more };
}

test('decideQueuePlan: slots and starts, the retro batch and its hand-off, the runner, and whether the queue is idle', () => {
  const empty = decideQueuePlan([], planInput([]));
  assert.deepEqual([empty.slots, empty.starts, empty.handoff, empty.runner, empty.lastHeadless, empty.idle], [cfg.concurrency, [], null, null, null, true]);
  const learn = [job('m', 'merged', { learn: 'pending' })];
  const waiting = decideQueuePlan(learn, planInput(learn));
  assert.deepEqual([waiting.batch.due, waiting.handoff, waiting.idle], [false, null, true], 'one of ten: no retro yet');
  const one: Config = { ...cfg, memory: { ...cfg.memory, retroBatch: 1 } };
  const due = decideQueuePlan(learn, planInput(learn, { cfg: one }));
  assert.deepEqual([due.batch.due, due.handoff, due.idle, due.toLearn.map((j) => j.id)], [true, ['m'], false, ['m']]);
  const single = [job('a', 'build')];
  const issues: QueueTickets = { ...NO_TICKETS, pending: [{ number: 7, title: 'x' }], issueCandidates: [{ number: 7, title: 'x', files: ['a.txt'] }] };
  const busy = unchanged(single, (x) => decideQueuePlan(x, planInput(x, { tickets: issues, runningTexts: [{ intake: '## Files\n- a.txt\n', issue: null }] })));
  assert.equal(busy.slots, cfg.concurrency - 1);
  assert.equal(busy.idle, false);
  const held = decideQueuePlan([], planInput([], { runner: { state: 'held', pid: 42, since: 'then', children: [] }, runnerState: '{"lastRun":{"at":"x","stopped":{"reason":"r"}}}' }));
  assert.deepEqual([held.runner, held.lastHeadless], [{ pid: 42, since: 'then' }, null], 'a live runner: its durable state is not read');
  const stopped = decideQueuePlan([], planInput([], { runnerState: JSON.stringify({ lastRun: { at: at(NOW), stopped: { reason: 'budget', detail: 'cap' } } }) }));
  assert.equal(stopped.lastHeadless?.at, at(NOW));
  assert.deepEqual(decideQueuePlan([], planInput([], { lessons: { ok: false } })).unfiled, [], 'unreadable lessons list none');
});

test('decideQueueReport: the keys in their order, each optional one only when it has something', () => {
  const jobs = [job('a', 'build'), job('h', 'needs-human', { blockedReason: 'why' })];
  const input = planInput(jobs);
  const plan: QueuePlan<StatusJob> = decideQueuePlan(jobs, input);
  const step = nextStep(job('a', 'build'), { config: cfg, jobDir: '/repo/factory/jobs/a', now: NOW, batch: null, localSplit: null });
  const base = { cfg, local: input.local, tickets: NO_TICKETS, running: [{ job: job('a', 'build'), step }], ctx: CTX, self: CTX.self, handoff: null, learn: [], fromTracker: [], runningLabel: RUNNING_LABEL, planner: { key: null, problems: [] } };
  const out = JSON.parse(unchanged(plan, (p) => decideQueueReport(p, base)).lines[0] ?? '');
  assert.deepEqual(Object.keys(out), ['concurrency', 'freeSlots', 'running', 'toLearn', 'needsHuman', 'pendingIssues', 'startNow']);
  assert.deepEqual(out.running, [{ id: 'a', stage: 'build', round: 1, next: renderNextStep(step, CTX), step: JSON.parse(JSON.stringify(step)), stalled: false }]);
  assert.deepEqual(out.needsHuman, [{ id: 'h', title: 'Job h', reason: 'why' }]);
  const local: QueueLocal<StatusJob> = { ...input.local, spent: 'Over the day cap.', spend: { ...input.local.spend, state: 'stop', problems: ['p'] }, pendingTickets: [{ parent: 'p', key: 'a', title: 'x' }], localBlocked: [{ parent: 'p', key: 'b', title: 'y', waitingOn: ['a'] }], tracking: [{ id: 'p', title: 't', summary: 's' }] };
  const full = JSON.parse(decideQueueReport({ ...plan, starts: [{ number: 7 }], heldBack: [{ number: 8, waitsOn: [] }], unfiled: [{ id: 'L1', title: 't' }], batch: { ...plan.batch, pending: 1 }, runner: { pid: 1, since: null }, lastHeadless: { at: 'x', stopped: { reason: 'r' } } }, {
    ...base, local, handoff: 'H', learn: [{ job: job('m', 'merged', { mistakes: [1, 2] }), next: 'NEXT' }],
    tickets: { ...NO_TICKETS, blocked: [{ number: 8, title: 'b', waitingOn: [7] }], claimedElsewhere: [{ number: 9, title: 'c' }], warning: 'w' },
    fromTracker: [{ job: 'h', by: 'ann', action: 'reject', ok: true, result: 'Rejected.' }], planner: { key: { offer: 'x plan' }, problems: ['bad'] },
  }).lines[0] ?? '');
  assert.deepEqual(Object.keys(full), ['concurrency', 'freeSlots', 'running', 'learnBatch', 'toLearn', 'lessonsWithoutTicket', 'needsHuman', 'pendingIssues', 'pendingTickets', 'blockedByDependencies', 'tracking', 'claimedElsewhere', 'claimedElsewhereNote', 'fromTracker', 'heldBack', 'budget', 'budgetProblems', 'startNow', 'warning', 'runner', 'lastHeadlessRun', 'planner', 'plannerProblems']);
  assert.deepEqual(full.learnBatch.next, 'H');
  assert.deepEqual(full.toLearn, [{ id: 'm', mistakes: 2, sloppy: 0, next: 'NEXT' }]);
  assert.deepEqual(full.blockedByDependencies, [{ number: 8, title: 'b', waitingOn: [7] }, { parent: 'p', key: 'b', title: 'y', waitingOn: ['a'] }]);
  assert.equal(full.claimedElsewhereNote, 'These carry the "factory:running" label but have no job here. Another factory is working on them; if none is, remove the label to release them.');
  assert.deepEqual([full.budget.note, full.startNow], ['Over the day cap.', []], 'a stopped instance starts nothing');
  const warn = JSON.parse(decideQueueReport({ ...plan, starts: [{ number: 7 }, { parent: 'p', key: 'a' }] }, { ...base, local: { ...input.local, spend: { ...input.local.spend, state: 'warn' } } }).lines[0] ?? '');
  assert.deepEqual(warn.startNow, ['node factory/bin/job.mjs create 7', 'node factory/bin/job.mjs create --parent p --ticket a']);
  assert.equal(warn.budget.note, 'Over the warning share of this checkout\'s budget.');
  const quiet = JSON.parse(decideQueueReport({ ...plan, lastHeadless: { at: 'x', stopped: null } }, base).lines[0] ?? '');
  assert.ok(!Object.hasOwn(quiet, 'lastHeadlessRun'), 'a last run that did not stop is not shown');
});
