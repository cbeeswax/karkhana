// Tests of the commands area (factory/lib/core/commands/intake.mts, #588): what the intake and split commands decide,
// without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  SURFACES,
  decideIntake,
  decideIntakePlan,
  decideSplit,
  decideSplitFiled,
  decideSplitStart,
  decideSplitTicket,
} from '../factory/lib/core.mts';
import type { CommandJob, FlagInput, IntakeDecision, IntakeInput, IntakePlanInput, SplitDecision, SplitInput, SplitTicket } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const cfg = DEFAULT_CONFIG;

/** A job in `stage`, with any field changed. */
function job(stage: string, more: Record<string, unknown> = {}): CommandJob {
  return { id: 'j-1', stage, branch: 'factory/j-1', round: 1, specRound: 1, gateFailures: 0, usage: [], ...more };
}

const intakeInput = (more: Partial<IntakeInput> = {}): IntakeInput => ({
  stageRefusal: null, decision: 'accept', risk: 'low', type: 'feature', pain: undefined, surfaces: 'logic,api', reason: undefined,
  intakeExists: true, dir: '/jobs/j-1', trackerEnabled: true, cfg, ...more,
});

/** decideIntake, checked not to change the job or the input. */
function intake(j: CommandJob, i: IntakeInput = intakeInput()): IntakeDecision {
  const [jb, ib] = [structuredClone(j), structuredClone(i)];
  const d = decideIntake(j, i);
  assert.deepEqual(j, jb, 'the job is not changed');
  assert.deepEqual(i, ib, 'the input is not changed');
  return d;
}

test('decideIntake: the stage refusal comes first, then --decision (#588)', () => {
  assert.deepEqual(intake(job('build'), intakeInput({ stageRefusal: 'Job j-1 is in "build".', decision: 'nope' })), { kind: 'refuse', message: 'Job j-1 is in "build".' });
  const decisions: FlagInput[] = [undefined, true, 'maybe'];
  for (const decision of decisions) {
    assert.deepEqual(intake(job('intake'), intakeInput({ decision })), { kind: 'refuse', message: '--decision must be accept, reject, needs-info or split' });
  }
});

test('decideIntake: split, reject and needs-info, with and without a reason (#588)', () => {
  assert.deepEqual(intake(job('intake'), intakeInput({ decision: 'split' })), { kind: 'split', note: 'Too big for one job', message: 'Too big for one job. It will be split into tickets.' });
  assert.deepEqual(intake(job('intake'), intakeInput({ decision: 'split', reason: 'huge' })), { kind: 'split', note: 'huge', message: 'Too big for one job. It will be split into tickets.' });
  assert.deepEqual(intake(job('intake', { issue: 7 }), intakeInput({ decision: 'reject', reason: 'dup' })), { kind: 'reject', note: 'dup', comment: 'rejected at intake. dup', removeLabel: { issue: 7, label: 'factory' }, message: 'Rejected.' });
  assert.deepEqual(intake(job('intake'), intakeInput({ decision: 'reject' })), { kind: 'reject', note: 'Rejected at intake', comment: 'rejected at intake. ', removeLabel: null, message: 'Rejected.' });
  const off = intake(job('intake', { issue: 7 }), intakeInput({ decision: 'reject', trackerEnabled: false }));
  assert.equal(off.kind === 'reject' && off.removeLabel, null);
  assert.deepEqual(intake(job('intake'), intakeInput({ decision: 'needs-info' })), { kind: 'needs-info', reason: 'Intake needs more information: see intake.md', waitingFor: 'answers', message: 'Blocked for more information.' });
  assert.deepEqual(intake(job('intake'), intakeInput({ decision: 'needs-info', reason: 'which db?' })), { kind: 'needs-info', reason: 'Intake needs more information: which db?', waitingFor: 'answers', message: 'Blocked for more information.' });
  // The flags of an accept are not read for another decision, nor is intake.md.
  assert.equal(intake(job('intake'), intakeInput({ decision: 'split', risk: 'nope', intakeExists: false })).kind, 'split');
});

test('decideIntake: an accept checks risk, type, pain, surfaces and intake.md in that order (#588)', () => {
  const refuse = (more: Partial<IntakeInput>) => intake(job('intake'), intakeInput(more));
  assert.deepEqual(refuse({ risk: 'huge', type: 'nope' }), { kind: 'refuse', message: '--risk must be one of low, medium, high' });
  assert.deepEqual(refuse({ type: 'nope', pain: 'x' }), { kind: 'refuse', message: '--type must be one of feature, bug, refactor, docs, chore, spike' });
  assert.deepEqual(refuse({ pain: 'medium', surfaces: 'zzz' }), { kind: 'refuse', message: '--pain must be low or high' });
  assert.deepEqual(refuse({ surfaces: 'ui, zzz,, yyy', intakeExists: false }), { kind: 'refuse', message: `Unknown surfaces: zzz, yyy. Allowed: ${SURFACES.join(', ')}` });
  assert.deepEqual(refuse({ intakeExists: false }), { kind: 'refuse', message: 'intake.md is missing from /jobs/j-1. The intake agent must write it before the job is accepted.' });
  assert.deepEqual(refuse({}), { kind: 'accept', classification: { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic', 'api'] } });
  assert.deepEqual(refuse({ pain: 'high', surfaces: undefined }), { kind: 'accept', classification: { type: 'feature', risk: 'low', pain: 'high', surfaces: [] } });
  assert.deepEqual(refuse({ surfaces: true }), { kind: 'refuse', message: `Unknown surfaces: true. Allowed: ${SURFACES.join(', ')}` });
  // The shared-state surface (#724) is accepted like any other.
  assert.deepEqual(refuse({ surfaces: 'logic,shared-state' }), { kind: 'accept', classification: { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic', 'shared-state'] } });
});

const planInput = (more: Partial<IntakePlanInput> = {}): IntakePlanInput => ({
  classification: { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'] }, issue: '# Add a\n\nhttps://x/schema-change\n\nA small thing.\n', intake: '# Intake\n',
  jobs: [], reason: 'fits', cfg, now: NOW, ...more,
});

test('decideIntakePlan: the plan, the stale fields removed in order, the comment and the report (#588)', () => {
  const j = job('intake', { url: 'https://x/schema-change', issue: 7 });
  const before = structuredClone(j);
  const p = decideIntakePlan(j, planInput());
  assert.deepEqual(j, before, 'the job is not changed');
  assert.equal(p.stage, 'spec', 'the URL line fires no design trigger');
  assert.equal(p.note, 'fits');
  assert.deepEqual(p.remove, ['recurrence', 'reviewerYield', 'classifiedBy']);
  assert.equal(p.fields.type, 'feature');
  assert.deepEqual(Object.keys(p.fields).slice(0, 4), ['type', 'risk', 'pain', 'surfaces']);
  assert.equal(p.comment, `accepted as a **feature**. Risk **low**, touches: logic. Pipeline: ${p.fields.plan.stages.join(' → ')}.`);
  assert.equal(p.message, 'Accepted.');
  const none = decideIntakePlan(job('intake'), planInput({ classification: { type: 'chore', risk: 'low', pain: 'low', surfaces: [] }, issue: null, intake: false, reason: undefined }));
  assert.match(none.comment, /touches: nothing flagged\./);
  assert.equal(none.note, undefined);
});

test('decideIntakePlan: a design trigger in the body forces design, named in the comment (#588)', () => {
  const p = decideIntakePlan(job('intake'), planInput({ issue: '# Add a column\n\nThis needs a schema change and a migration.\n' }));
  assert.equal(p.stage, 'design');
  assert.match(p.comment, /\. Design forced by rule: keyword "schema change"\.$/);
});

test('decideIntakePlan: a recurring bug keeps its recurrence, named in the comment (#588)', () => {
  const earlier = (n: number) => ({ id: `e${n}`, issue: 100 + n, stage: 'merged', type: 'bug', sourceKey: 'k1', title: `fix ${n}`, filesChanged: 1, changedPaths: ['a.js'], history: [{ stage: 'merged', at: '2026-12-01T00:00:00.000Z' }], pr: { number: n } });
  const p = decideIntakePlan(job('intake', { sourceKey: 'k1', issue: 7 }), planInput({ classification: { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] }, jobs: [earlier(1), earlier(2)] }));
  assert.equal(p.fields.recurrence?.count, 2);
  assert.deepEqual(p.remove, ['reviewerYield', 'classifiedBy']);
  assert.match(p.comment, / This bug was fixed before in #101 \(PR #1\), #102 \(PR #2\)\./);
});

test('decideIntakePlan: reviewers left out for low yield are reported, and their record kept (#588)', () => {
  const runs = Array.from({ length: 50 }, (_, n) => ({ id: `r${n}`, stage: 'merged', risk: 'low', reviewers: [{ name: 'code' }, { name: 'qa' }], verdicts: { 1: { code: { verdict: 'pass' }, qa: { verdict: 'pass' } } } }));
  const y = decideIntakePlan(job('intake'), planInput({ jobs: runs }));
  assert.deepEqual(y.fields.reviewerYield, { skipped: [{ name: 'qa', runs: 50, fails: 0 }], audited: [] });
  assert.equal(y.message, 'Accepted. Left out for low yield on this project (routing.yield): qa (0 fails in 50 runs).');
  assert.deepEqual(y.remove, ['recurrence', 'classifiedBy']);
  // An audited reviewer runs, and is still recorded.
  const audited = decideIntakePlan(job('intake', { id: 'j-4' }), planInput({ jobs: runs }));
  assert.equal(audited.message, 'Accepted.');
  assert.deepEqual(audited.remove, ['recurrence', 'classifiedBy']);
});

test('decideSplitStart: the stage refusal, then a missing tickets.json (#588)', () => {
  assert.deepEqual(decideSplitStart({ stageRefusal: 'not decompose', ticketsExists: false, dir: '/d' }), { kind: 'refuse', message: 'not decompose' });
  assert.deepEqual(decideSplitStart({ stageRefusal: null, ticketsExists: false, dir: '/d' }), { kind: 'refuse', message: 'tickets.json is missing from /d. The decompose agent must write it.' });
  assert.deepEqual(decideSplitStart({ stageRefusal: null, ticketsExists: true, dir: '/d' }), { kind: 'read', file: 'tickets.json' });
});

const BODY = 'Build this part, and it is done when the tests for it pass.';
const TICKETS = [
  { key: 'api', title: 'Build the api', body: `  ${BODY}  `, dependsOn: [], classification: { type: 'feature', risk: 'low', pain: 'low', surfaces: ['api'] } },
  { key: 'ui', title: 'Build the ui', body: BODY, dependsOn: ['api'] },
];
const text = (v: unknown) => ({ ok: true as const, text: JSON.stringify(v) });

/** decideSplit, checked not to change the job or the input. */
function split(j: CommandJob, i: SplitInput): SplitDecision {
  const [jb, ib] = [structuredClone(j), structuredClone(i)];
  const d = decideSplit(j, i);
  assert.deepEqual(j, jb, 'the job is not changed');
  assert.deepEqual(i, ib, 'the input is not changed');
  return d;
}

test('decideSplit refuses an unreadable or invalid tickets.json (#588)', () => {
  const j = job('decompose');
  assert.deepEqual(split(j, { tickets: { ok: false, message: 'EISDIR: illegal operation' }, trackerEnabled: false }), { kind: 'refuse', message: 'tickets.json is not valid JSON: EISDIR: illegal operation' });
  const bad = split(j, { tickets: { ok: true, text: '{' }, trackerEnabled: false });
  assert.match(bad.kind === 'refuse' ? bad.message : '', /^tickets\.json is not valid JSON: /);
  assert.deepEqual(split(j, { tickets: text([TICKETS[0]]), trackerEnabled: false }), { kind: 'refuse', message: 'tickets.json needs fixing:\n  - A split needs at least two tickets. If the work fits in one, do not split it.' });
});

test('decideSplit: no ticket or the tracker off keeps local tickets, unless a tracker split already filed some (#588)', () => {
  const local = split(job('decompose'), { tickets: text(TICKETS), trackerEnabled: true });
  assert.deepEqual(local, {
    kind: 'local',
    tickets: [
      { key: 'api', title: 'Build the api', body: `  ${BODY}  `, dependsOn: [], classification: { type: 'feature', risk: 'low', pain: 'low', surfaces: ['api'] } },
      { key: 'ui', title: 'Build the ui', body: BODY, dependsOn: ['api'] },
    ],
    note: 'split into 2 local tickets',
    message: 'Split into 2 local tickets. They start through queue.',
  });
  assert.equal(split(job('decompose', { issue: 7 }), { tickets: text(TICKETS), trackerEnabled: false }).kind, 'local');
  assert.deepEqual(split(job('decompose', { issue: 7, children: { api: 8, ui: 'PROJ-9' } }), { tickets: text(TICKETS), trackerEnabled: false }), { kind: 'refuse', message: 'Job j-1 already filed tickets on the tracker (#8, PROJ-9); finish the split with GitHub on.' });
  // A hand-edited children that is text reads as its characters, as Object.values reads it.
  assert.equal(split(job('decompose', { children: 'ab' }), { tickets: text(TICKETS), trackerEnabled: true }).kind, 'refuse');
});

test('decideSplit: a tracker split copies children and childClassifications, replacing any that is not an object (#588)', () => {
  const j = job('decompose', { issue: 7, children: { api: 8 }, childClassifications: [1] });
  const d = split(j, { tickets: text(TICKETS), trackerEnabled: true });
  assert.equal(d.kind, 'tracker');
  if (d.kind !== 'tracker') return;
  assert.equal(d.issue, 7);
  assert.deepEqual(d.changes, { children: { api: 8 }, childClassifications: {} });
  assert.notEqual(d.changes.children, j.children, 'a copy, so the decision changes nothing');
  assert.deepEqual(d.tickets.map((t) => [t.key, t.name, t.title, t.dependsOn, t.rated]), [
    ['api', 'api', 'Build the api', [], { type: 'feature', risk: 'low', pain: 'low', surfaces: ['api'] }],
    ['ui', 'ui', 'Build the ui', ['api'], undefined],
  ]);
  const fresh = split(job('decompose', { issue: 7 }), { tickets: text(TICKETS), trackerEnabled: true });
  assert.deepEqual(fresh.kind === 'tracker' && fresh.changes, { children: {}, childClassifications: {} });
});

const ticket = (more: Partial<SplitTicket> = {}): SplitTicket => ({ key: 'ui', name: 'ui', title: 'Build the ui', body: ` ${BODY}\n`, dependsOn: ['api'], rated: undefined, ...more });

test('decideSplitTicket: a filed ticket is skipped; another names its parent and dependencies as filed so far (#588)', () => {
  const children = { api: 8 };
  assert.deepEqual(decideSplitTicket({ issue: 7, ticket: ticket({ key: 'api', name: 'api', dependsOn: [] }), children, cfg }), { kind: 'filed' });
  assert.deepEqual(decideSplitTicket({ issue: 7, ticket: ticket(), children, cfg }), { kind: 'file', create: { title: 'Build the ui', labels: ['factory'], body: `${BODY}\n\n---\nPart of #7.\nDepends on #8`, parent: 7 }, key: 'ui', rated: undefined });
  const rated = { type: 'bug', risk: 'low', pain: 'low', surfaces: [] };
  assert.deepEqual(decideSplitTicket({ issue: 'PROJ-1', ticket: ticket({ dependsOn: [], rated }), children: {}, cfg }), { kind: 'file', create: { title: 'Build the ui', labels: ['factory'], body: `${BODY}\n\n---\nPart of PROJ-1.`, parent: 'PROJ-1' }, key: 'ui', rated });
  // An inherited member is no filed ticket, and a key that is not text is never read as filed.
  assert.equal(decideSplitTicket({ issue: 7, ticket: ticket({ key: 'constructor', name: 'constructor', dependsOn: ['constructor'] }), children: {}, cfg }).kind, 'file');
  assert.equal(decideSplitTicket({ issue: 7, ticket: ticket({ key: 5, name: '5', dependsOn: [] }), children: { 5: 9 }, cfg }).kind, 'file');
});

test('decideSplitFiled: the comment names every filed ticket in order, then the label and the move (#588)', () => {
  const input = { issue: 7, order: ['api', 'ui'], children: { api: 8, ui: 9 }, cfg };
  const before = structuredClone(input);
  assert.deepEqual(decideSplitFiled(input), {
    comment: 'too big for one job, so it was split into #8, #9. They are built in dependency order; this ticket stays open to track them.',
    removeLabel: { issue: 7, label: 'factory' },
    note: 'split into 2 tickets',
    message: 'Split into 2 tickets.',
  });
  assert.deepEqual(input, before);
});
