// Tests of the commands area (factory/lib/core/commands/status.mts, #588): what the read-only next, status, list,
// stats, pr-preview, note-check and brief commands decide, and where a brief's charter comes from, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  checkBuildNote,
  decideAttribution,
  decideBaseCharter,
  decideBaseCharterStart,
  decideBrief,
  decideBriefLessons,
  decideBriefStart,
  decideList,
  decideNext,
  decideNoteCheckOutcome,
  decideNoteCheckReport,
  decideNoteCheckStart,
  decidePrPreview,
  decideStats,
  decideStatsStart,
  decideStatus,
  decideStatusJson,
  decideStatusStart,
  explainSpend,
  formatDuration,
  nextStep,
  renderAttribution,
  renderBrief,
  renderEvidence,
  renderNextStep,
  splitTime,
} from '../factory/lib/core.mts';
import { PR_DESCRIPTION } from './job-fixtures.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { FlagInput, NoteCheckFacts, StatsInput, StatusInput, StatusJob } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const cfg = DEFAULT_CONFIG;
const CTX = { self: 'node factory/bin/job.mjs', jobsDir: '/repo/factory/jobs' };
const at = (ms: number): string => new Date(ms).toISOString();

/** A job in `stage`, with any field changed. */
function job(stage: string, more: Record<string, unknown> = {}): StatusJob {
  return {
    id: 'j-1', title: 'Demo job', stage, branch: 'factory/j-1', base: 'main', baseRef: 'abc1234', worktree: '/w/j-1', round: 2, specRound: 1, gateFailures: 0,
    history: [{ stage: 'intake', at: at(NOW - 3_600_000), note: '' }, { stage, at: at(NOW - 600_000), note: '' }], usage: [], verdicts: {}, reviewers: [], surfaces: [],
    ...more,
  };
}

/** `decide` run on a copy-checked job: the job passed in is not changed. */
function unchanged<T>(j: StatusJob, decide: (j: StatusJob) => T): T {
  const before = structuredClone(j);
  const out = decide(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
}

const stepOf = (j: StatusJob) => nextStep(j, { config: cfg, jobDir: `/repo/factory/jobs/${j.id}`, now: NOW, batch: null, localSplit: null });

// ---------------------------------------------------------------- next

test('decideNext: --json, bare or with a value, gives one line of JSON with the step; without it the stage line and the NEXT: prose (#588, #596)', () => {
  const j = job('build');
  const step = stepOf(j);
  const json = unchanged(j, (x) => decideNext(x, { json: true, step, ctx: CTX }));
  assert.deepEqual(json, { kind: 'say', lines: [JSON.stringify({ id: 'j-1', stage: 'build', round: 2, step })] });
  const text = `[j-1] stage=build round=2\n${renderNextStep(step, CTX)}`;
  assert.deepEqual(decideNext(j, { json: 'yes', step, ctx: CTX }), json, 'a value after --json is JSON too, as status and list read it');
  assert.deepEqual(decideNext(j, { json: undefined, step, ctx: CTX }), { kind: 'say', lines: [text] });
});

// ---------------------------------------------------------------- status and list

test('decideStatusStart: no job lists every job; a job shows as JSON under any --json, else as lines (#588)', () => {
  assert.deepEqual(decideStatusStart({ id: undefined, json: undefined }), { kind: 'list' });
  // An empty id names a job, badly: the job lookup refuses it (#596).
  assert.deepEqual(decideStatusStart({ id: '', json: undefined }), { kind: 'lines', id: '' });
  assert.deepEqual(decideStatusStart({ id: 'j-1', json: true }), { kind: 'json', id: 'j-1' });
  assert.deepEqual(decideStatusStart({ id: 'j-1', json: 'x' }), { kind: 'json', id: 'j-1' });
  assert.deepEqual(decideStatusStart({ id: '7', json: undefined }), { kind: 'lines', id: '7' });
});

test('decideStatusJson: the job.json, indented (#588)', () => {
  const j = job('build', { extra: { a: 1 } });
  assert.deepEqual(unchanged(j, decideStatusJson), { kind: 'say', lines: [JSON.stringify(j, null, 2)] });
});

const report = explainSpend([], cfg.pricing, { briefBytes: {} });
const statusInput = (j: StatusJob, more: Partial<StatusInput> = {}): StatusInput =>
  ({ now: NOW, report, files: ['brief.md', 'spec.md'], step: stepOf(j), ctx: CTX, cfg, ...more });

test('decideStatus: one message; a line with nothing to show is left out, in this order (#588)', () => {
  const j = job('build');
  const d = unchanged(j, (x) => decideStatus(x, statusInput(x)));
  assert.equal(d.lines.length, 1);
  assert.deepEqual(d.lines[0]?.split('\n').slice(0, 3), [
    'j-1: Demo job',
    'stage=build round=2 risk=? surfaces=- gateFailures=0',
    `time:  intake ${formatDuration(3_000_000)}, build ${formatDuration(600_000)}`,
  ]);
  const text = d.lines[0] ?? '';
  assert.ok(text.endsWith(`\nfiles: brief.md, spec.md\n${renderNextStep(stepOf(j), CTX)}`), text);
  assert.doesNotMatch(text, /^(issue|pr|budget):/m);
});

test('decideStatus: the issue, pull request, risk and surfaces lines, the time running to `now` (#588)', () => {
  const j = job('review', { url: 'https://example.invalid/i/7', pr: { number: 9, url: 'https://example.invalid/p/9' }, risk: 'high', surfaces: ['api', 'ui'] });
  const lines = (decideStatus(j, statusInput(j, { now: NOW + 60_000 })).lines[0] ?? '').split('\n');
  assert.deepEqual(lines.slice(0, 5), [
    'j-1: Demo job',
    'stage=review round=2 risk=high surfaces=api,ui gateFailures=0',
    'issue: https://example.invalid/i/7',
    'pr:    https://example.invalid/p/9',
    `time:  intake ${formatDuration(3_000_000)}, review ${formatDuration(660_000)}`,
  ]);
});

test('decideStatus: the budget line, with its spend cap, run cap and grants, only when a budget is on (#588)', () => {
  const budgeted = (budget: Record<string, unknown>): Config => ({ ...cfg, budget: { ...cfg.budget, ...budget } });
  const budgetOf = (c: Config, more: Record<string, unknown> = {}): string | undefined => {
    const j = job('build', more);
    return (decideStatus(j, statusInput(j, { cfg: c })).lines[0] ?? '').split('\n').find((l) => l.startsWith('budget:'));
  };
  assert.equal(budgetOf(cfg), undefined, 'no cap: no line');
  assert.match(budgetOf(budgeted({ runs: { job: 3, day: null } })) ?? '', /^budget: \d+ of 3 agent runs \(ok\)$/);
  assert.match(budgetOf(budgeted({ job: { default: { low: 1000, medium: 1000, high: 1000 } } }), { risk: 'low' }) ?? '', /^budget: \S+ of \S+ weighted tokens \(ok\)$/);
  const grants = [{ at: at(NOW - 1000), spent: 0, unit: 'tokens' }];
  assert.match(budgetOf(budgeted({ runs: { job: 3, day: null } }), { budgetGrants: grants }) ?? '', /^budget: \d+ of 3 agent runs \(ok, 1 grant\)$/);
  assert.match(budgetOf(budgeted({ runs: { job: 3, day: null } }), { budgetGrants: [...grants, ...grants] }) ?? '', /, 2 grants\)$/);
});

test('decideStatus: a new tests line when the last gate found new tests passing without the change (#695)', () => {
  const lineOf = (lastGate: unknown): string | undefined => {
    const j = job('review', { lastGate });
    return (decideStatus(j, statusInput(j)).lines[0] ?? '').split('\n').find((l) => l.startsWith('new tests:'));
  };
  assert.equal(lineOf(undefined), undefined);
  assert.equal(lineOf({ newTests: { rule: 'none-pass', mode: 'flag', listed: 0 } }), undefined, 'none listed: no line');
  assert.equal(lineOf({ newTests: { rule: 'not-configured' } }), undefined);
  assert.equal(lineOf({ newTests: { rule: 'passes-on-base', mode: 'flag', listed: 1 } }), 'new tests: 1 passes on the base code without the change');
  assert.equal(lineOf({ newTests: { rule: 'passes-on-base', mode: 'block', listed: 3 } }), 'new tests: 3 pass on the base code without the change, blocking');
});

test('decideStatus: a test plan line naming the layer that proves each criterion, as the accepted spec\'s Test plan says (#704)', () => {
  const lineOf = (testPlan: unknown): string | undefined => {
    const j = job('build', { testPlan });
    return (decideStatus(j, statusInput(j)).lines[0] ?? '').split('\n').find((l) => l.startsWith('test plan:'));
  };
  assert.equal(lineOf(undefined), undefined);
  assert.equal(lineOf('unit'), undefined, 'a record that is not an object: no line');
  assert.equal(lineOf({ mode: 'flag', form: 'table', layers: { AC1: ['unit'], AC2: ['unit', 'integration'] }, problems: [], specRound: 1 }), 'test plan: AC1 unit, AC2 unit+integration');
  assert.equal(lineOf({ mode: 'flag', form: 'table', layers: { AC1: ['manual'] }, problems: ['test-plan-manual-only'], specRound: 1 }), 'test plan: AC1 manual (1 problem, flagged)');
  assert.equal(lineOf({ mode: 'flag', form: 'none', layers: {}, problems: ['test-plan-missing'], specRound: 1 }), 'test plan: no ## Test plan section (1 problem, flagged)');
  assert.equal(lineOf({ mode: 'block', form: 'free-text', layers: {}, problems: [], specRound: 2 }), 'test plan: free text, no layers named');
  assert.equal(lineOf({ mode: 'flag', form: 'table', layers: { 'AC1\nx': ['unit', 7], AC2: 'unit' }, problems: [] }), 'test plan: AC1 x unit+?', 'line breaks cleaned, a non-list left out');
});

test('decideStatus: a test layers line after the data services line, from what the last gate recorded (#725)', () => {
  const linesOf = (extra: Record<string, unknown>): string[] => {
    const j = job('build', extra);
    return (decideStatus(j, statusInput(j)).lines[0] ?? '').split('\n');
  };
  assert.equal(linesOf({}).find((l) => l.startsWith('test layers:')), undefined, 'no record: no line');
  const lines = linesOf({
    testPlan: { mode: 'flag', form: 'table', layers: { AC1: ['integration'], AC2: ['unit'] }, problems: [] },
    lastGate: { testLayers: { verdicts: { AC1: 'below-plan' } }, dataChange: { verdict: 'unit-only', services: { verdict: 'no-services', mocked: 0, files: 0 } } },
  });
  const at = lines.findIndex((l) => l.startsWith('test layers:'));
  assert.equal(lines[at], 'test layers: proven none; below plan AC1; no cited test AC2; data change unit-only');
  assert.equal(lines[at - 1], 'data services: no-services, 0 cited integration test files');
});

test('decideStats: testLayers totals what the gate records say of each gated job\'s tests by layer (#725)', () => {
  const jobs = [job('merged', { lastGate: { dataChange: { verdict: 'unit-only' } } }), job('build', { id: 'j-2' })];
  const input: StatsInput = { lessons: [], jobs, report: explainSpend(jobs, cfg.pricing, { briefBytes: {} }), lessonSets: [], split: null, cfg };
  const out: unknown = JSON.parse(decideStats(input).lines[0] ?? '');
  const t: unknown = Reflect.get(Object(out), 'testLayers');
  assert.equal(Reflect.get(Object(t), 'jobs'), 1);
  assert.equal(Reflect.get(Object(t), 'noRecord'), 1);
  assert.deepEqual(Reflect.get(Object(t), 'unitOnlyJobs'), { ids: ['j-1'], more: 0 });
});

test('decideStatus: the flaky line, after time, naming each check the last gate found flaky and its failing tests (#649)', () => {
  const flakyOf = (lastGate: unknown): string | undefined => {
    const j = job('review', { lastGate });
    return (decideStatus(j, statusInput(j)).lines[0] ?? '').split('\n').find((l) => l.startsWith('flaky:'));
  };
  const head = 'c'.repeat(40);
  assert.equal(flakyOf(undefined), undefined, 'no gate: no line');
  assert.equal(flakyOf({ head, checks: [] }), undefined, 'no flaky check: no line');
  assert.equal(flakyOf({ head, flaky: [] }), undefined);
  assert.equal(flakyOf({ head, flaky: [{ cmd: 'npm test', set: 'main', failing: ['adds', 'subtracts'] }, { cmd: 'npm run e2e', set: 'main', failing: null }] }),
    'flaky: `npm test` (failing: adds, subtracts); `npm run e2e`: failed and passed on commit ccccccc');
  assert.equal(flakyOf({ head, flaky: 'x' }), 'flaky: the gate record of flaky checks cannot be read');
  const j = job('review', { lastGate: { head, flaky: [{ cmd: 'npm test', failing: [] }] } });
  const lines = (decideStatus(j, statusInput(j)).lines[0] ?? '').split('\n');
  assert.equal(lines.findIndex((l) => l.startsWith('flaky:')), lines.findIndex((l) => l.startsWith('time:')) + 1);
});

test('decideStatus: the checks line, after flaky, naming each check whose rating is a problem; a record without ratings shows none (#658)', () => {
  const linesOf = (lastGate: unknown): string[] => {
    const j = job('review', { lastGate });
    return (decideStatus(j, statusInput(j)).lines[0] ?? '').split('\n');
  };
  const checksOf = (lastGate: unknown): string | undefined => linesOf(lastGate).find((l) => l.startsWith('checks:'));
  assert.equal(checksOf(undefined), undefined);
  assert.equal(checksOf({ checks: [{ cmd: 'npm test', pass: false, ms: 10 }] }), undefined, 'a record from before #658');
  assert.equal(checksOf({ checks: [{ cmd: 'npm test', pass: true, ms: 10, rating: { speed: 'fast', failure: null } }] }), undefined);
  const gate = { head: 'c'.repeat(40), checks: [{ cmd: 'npm test', pass: false, ms: 10, rating: { speed: 'fast', failure: 'unreadable' } }], flaky: [{ cmd: 'npm test', failing: null }] };
  assert.equal(checksOf(gate), 'checks: `npm test` failed without naming a failing test, an expected and an actual value, or a file and line: its failure is unreadable');
  const lines = linesOf(gate);
  assert.equal(lines.findIndex((l) => l.startsWith('checks:')), lines.findIndex((l) => l.startsWith('flaky:')) + 1);
});

test('decideStatus: the test strength line, after growth, with the level and its reasons; none without a rating (#674)', () => {
  const linesOf = (strength: StatusInput['strength']): string[] => {
    const j = job('review', { lastGate: { head: 'c'.repeat(40), checks: [{ cmd: 'npm test', pass: false, ms: 10, rating: { speed: 'fast', failure: 'unreadable' } }] } });
    return (decideStatus(j, statusInput(j, { strength })).lines[0] ?? '').split('\n');
  };
  const strengthOf = (strength: StatusInput['strength']): string | undefined => linesOf(strength).find((l) => l.startsWith('test strength:'));
  assert.equal(strengthOf(undefined), undefined);
  assert.equal(strengthOf(null), undefined);
  assert.equal(strengthOf({ level: 'strong', reasons: [] }), 'test strength: strong');
  assert.equal(strengthOf({ level: 'weak', reasons: ['A.', 'B.'] }), 'test strength: weak: A. B.');
  const lines = linesOf({ level: 'fair', reasons: ['A.'] });
  assert.equal(lines.findIndex((l) => l.startsWith('test strength:')), lines.findIndex((l) => l.startsWith('growth:')) + 1);
});

test('decideStats: checks gives per check command its runs, median time, failures, unreadable failures and flaky count (#658)', () => {
  const jobs = [job('merged', { lastGate: { checks: [{ cmd: 'npm test', pass: false, ms: 40, rating: { speed: 'fast', failure: 'unreadable' } }], flaky: [{ cmd: 'npm test', set: 'main', failing: null }] } }), job('build', { id: 'j-2' })];
  const input: StatsInput = { lessons: [], jobs, report: explainSpend(jobs, cfg.pricing, { briefBytes: {} }), lessonSets: [], split: null, cfg };
  const out: unknown = JSON.parse(decideStats(input).lines[0] ?? '');
  assert.deepEqual(Reflect.get(Object(out), 'checks'), [{ cmd: 'npm test', runs: 1, medianMs: 40, failures: 1, unreadable: 1, flaky: 1, unrated: 0 }]);
});

test('decideStats: a test draft from a person\'s correction is listed under lessonsToPromote like any lesson waiting for a check (#696)', () => {
  const correction = { job: 'j-1', commits: [{ sha: 'abc1234', files: ['src/a.js'] }] };
  const lessons = [{ id: 'L1', text: 'Keep the time zone.', agents: ['builder'], jobs: ['j-1'], seen: 1, promotion: { state: 'waiting', kind: 'test', draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: '2026-01-01T00:00:00.000Z', correction } }];
  const input: StatsInput = { lessons, jobs: [], report: explainSpend([], cfg.pricing, { briefBytes: {} }), lessonSets: [], split: null, cfg };
  const out: unknown = JSON.parse(decideStats(input).lines[0] ?? '');
  assert.deepEqual(Reflect.get(Object(out), 'lessonsToPromote'), [{ id: 'L1', seen: 1, text: 'Keep the time zone.', state: 'waiting', kind: 'test', issue: null }]);
});

test('decideList: JSON under --json, a note for no job, else a line per job, with why it waits and whether it stalled (#588)', () => {
  assert.deepEqual(decideList([], { json: undefined, now: NOW }), { kind: 'say', lines: ['No jobs yet.'] });
  assert.deepEqual(decideList([], { json: true, now: NOW }), { kind: 'say', lines: ['[]'] }, '--json comes first');
  const waiting = job('needs-human', { id: 'j-2', blockedReason: 'answers needed', risk: 'low' });
  const done = (id: string) => job('merged', { id, history: [{ stage: 'build', at: at(NOW - 7_200_000) }, { stage: 'gate', at: at(NOW - 7_140_000) }, { stage: 'merged', at: at(NOW - 7_000_000) }] });
  const slow = job('build', { id: 'j-3', history: [{ stage: 'build', at: at(NOW - 3_600_000) }] });
  const jobs = [done('d-1'), done('d-2'), done('d-3'), waiting, slow];
  assert.deepEqual(decideList(jobs, { json: 'x', now: NOW }), { kind: 'say', lines: [JSON.stringify(jobs, null, 2)] });
  const before = structuredClone(jobs);
  const lines = decideList(jobs, { json: undefined, now: NOW }).lines;
  assert.deepEqual(jobs, before, 'the jobs are not changed');
  assert.equal(lines[0], `${'merged'.padEnd(12)} ${'d-1'.padEnd(44)} risk=${'?'.padEnd(6)} round=2`);
  assert.equal(lines[3], `${'needs-human'.padEnd(12)} ${'j-2'.padEnd(44)} risk=${'low'.padEnd(6)} round=2  <- answers needed`);
  assert.equal(lines[4], `${'build'.padEnd(12)} ${'j-3'.padEnd(44)} risk=${'?'.padEnd(6)} round=2  stalled? ${formatDuration(3_600_000)} in build, typical ${formatDuration(60_000)}`);
  assert.equal(lines.length, 5);
});

// ---------------------------------------------------------------- stats

test('decideStatsStart: no --split, a date or a UTC time go on; anything else is refused before a read (#588)', () => {
  assert.deepEqual(decideStatsStart({ split: undefined }), { kind: 'gather', split: null });
  assert.deepEqual(decideStatsStart({ split: '2026-12-01' }), { kind: 'gather', split: splitTime('2026-12-01') });
  assert.deepEqual(decideStatsStart({ split: '2026-12-01T09:30:00Z' }), { kind: 'gather', split: Date.parse('2026-12-01T09:30:00Z') });
  for (const split of ['soon', true, ''] satisfies FlagInput[]) {
    assert.deepEqual(decideStatsStart({ split }), { kind: 'refuse', message: 'stats --split takes a date: YYYY-MM-DD, or a UTC time such as 2026-12-01T09:30:00Z.' }, String(split));
  }
});

test('decideStats: one JSON object, its keys in order, the overspend report without byJob, the lessons counted (#588)', () => {
  const jobs = [job('merged'), job('build', { id: 'j-2' })];
  const lessons = [{ id: 'L1', text: 'one', seen: 1 }, { id: 'L2', text: 'two', seen: 5 }];
  const input: StatsInput = { lessons, jobs, report: explainSpend(jobs, cfg.pricing, { briefBytes: {} }), lessonSets: [{ job: 'j-1', set: null }, { job: 'j-2', set: false }], split: null, cfg };
  const before = structuredClone(input);
  const d = decideStats(input);
  assert.deepEqual(input, before, 'nothing passed in is changed');
  assert.equal(d.lines.length, 1);
  const out: unknown = JSON.parse(d.lines[0] ?? '');
  assert.ok(out !== null && typeof out === 'object');
  const keys = Object.keys(out);
  assert.deepEqual(keys.slice(-12), ['lessons', 'lessonsToPromote', 'lessonsLanded', 'overspend', 'inputTokens', 'context', 'corrections', 'reviewerYield', 'lessonCarry', 'reviewComments', 'checks', 'testLayers']);
  assert.equal(Reflect.get(out, 'lessons'), 2);
  assert.equal(Reflect.get(out, 'lessonsLanded'), 0);
  assert.equal(Object.hasOwn(Reflect.get(out, 'overspend'), 'byJob'), false);
  assert.ok(Object.hasOwn(Reflect.get(out, 'overspend'), 'rules'));
  assert.equal(d.lines[0], JSON.stringify(JSON.parse(d.lines[0] ?? ''), null, 2), 'indented by two');
});

// ---------------------------------------------------------------- pr-preview

test('decidePrPreview: refuses a missing pr.md and one not in the required format, else prints (#588)', () => {
  assert.deepEqual(decidePrPreview({ dir: '/repo/factory/jobs/j-1', text: null }), { kind: 'refuse', message: 'pr.md is missing from /repo/factory/jobs/j-1.' });
  const bad = decidePrPreview({ dir: '/d', text: 'nothing here' });
  assert.equal(bad.kind, 'refuse');
  assert.match(bad.kind === 'refuse' ? bad.message : '', /^pr\.md is not in the required format:\n {2}- /);
  assert.deepEqual(decidePrPreview({ dir: '/d', text: PR_DESCRIPTION }), { kind: 'print' });
});

// ---------------------------------------------------------------- note-check

test('decideNoteCheckStart: a job needs a worktree that exists (#588)', () => {
  const refused = { kind: 'refuse', message: 'Job j-1 has no worktree, so there is no build to check.' };
  assert.deepEqual(unchanged(job('build', { worktree: null }), (j) => decideNoteCheckStart(j, { worktreeExists: false })), refused);
  assert.deepEqual(decideNoteCheckStart(job('build', { worktree: '' }), { worktreeExists: true }), refused);
  assert.deepEqual(decideNoteCheckStart(job('build'), { worktreeExists: false }), refused);
  assert.deepEqual(decideNoteCheckStart(job('build'), { worktreeExists: true }), { kind: 'check', worktree: '/w/j-1' });
});

const SPEC = '# Spec\n\n## Acceptance criteria\n\n- AC1: it works.\n';
const evidenceOf = (note: string | null) => checkBuildNote({ spec: SPEC, note, files: ['src/a.js'], round: 2, diff: '' }, cfg);
const facts = (more: Partial<NoteCheckFacts> = {}): NoteCheckFacts =>
  ({ dirty: false, head: '0123456789abcdef', note: 'build-2.md', evidence: evidenceOf(null), attributionRecorded: false, ...more });

test('decideNoteCheckReport: the header, a dirty warning only when dirty, the evidence; attribution read only when recorded (#588)', () => {
  const j = job('build');
  const clean = unchanged(j, (x) => decideNoteCheckReport(x, facts()));
  assert.deepEqual(clean, { kind: 'report', lines: ['note-check j-1: build-2.md against abc1234...HEAD (0123456)', renderEvidence(facts().evidence, 2)], attribution: 'skip' });
  const dirty = decideNoteCheckReport(j, facts({ dirty: true, attributionRecorded: true }));
  assert.equal(dirty.lines[1], 'Uncommitted changes in the worktree. Commit everything, then run note-check again: the gate reads HEAD and fails a dirty worktree.');
  assert.equal(dirty.lines.length, 3);
  assert.equal(dirty.attribution, 'read');
});

test('decideNoteCheckOutcome: counts evidence problems, a dirty worktree and failed attribution; passes with none (#588)', () => {
  const skipped = 'Commit attribution: not checked, because this job has not been through the gate since the check was added. The next gate exempts the commits already on the branch.';
  const missingNote = facts();
  const problems = missingNote.evidence.problems.length;
  assert.ok(problems > 0, 'the fixture has a problem');
  assert.deepEqual(decideNoteCheckOutcome(missingNote, null), { kind: 'fail', lines: [skipped], message: `build-2.md has ${problems} problem(s), listed above. Fix them, commit, and run note-check again.` });
  const good = facts({ evidence: { ...evidenceOf(null), problems: [] } });
  assert.deepEqual(decideNoteCheckOutcome(good, null), { kind: 'pass', lines: [skipped, "No problems: build-2.md passes the gate's build-note check."] });
  const passing = decideAttribution({ jobId: 'j-1', commits: [{ sha: 'a'.repeat(40), subject: 's', jobs: ['j-1'], stages: ['build'] }], exempt: [] });
  assert.deepEqual(decideNoteCheckOutcome(good, passing), { kind: 'pass', lines: [renderAttribution(passing), "No problems: build-2.md passes the gate's build-note check."] });
  const failing = decideAttribution({ jobId: 'j-1', commits: [{ sha: 'b'.repeat(40), subject: 's', jobs: [], stages: [] }], exempt: [] });
  assert.equal(failing.pass, false);
  assert.deepEqual(decideNoteCheckOutcome(good, failing), { kind: 'fail', lines: [renderAttribution(failing)], message: 'build-2.md has 1 problem(s), listed above. Fix them, commit, and run note-check again.' });
  const all = decideNoteCheckOutcome({ ...missingNote, dirty: true }, failing);
  assert.equal(all.kind === 'fail' ? all.message : '', `build-2.md has ${problems + 2} problem(s), listed above. Fix them, commit, and run note-check again.`);
});

// ---------------------------------------------------------------- brief

test('decideBriefStart: no --role is the full brief; a role must be a brief role, a bare --role is refused (#588)', () => {
  assert.deepEqual(decideBriefStart({ role: undefined }), { kind: 'load', role: null });
  assert.deepEqual(decideBriefStart({ role: 'builder' }), { kind: 'load', role: 'builder' });
  const refused = { kind: 'refuse', message: '--role must be one of: intake, design, spec, grill, builder, reviewers. Omit --role for the full brief.' };
  assert.deepEqual(decideBriefStart({ role: true }), refused);
  assert.deepEqual(decideBriefStart({ role: 'chef' }), refused);
  assert.deepEqual(decideBriefStart({ role: '' }), refused);
});

test('decideBriefLessons: an unreadable lesson set stops the brief with its problem (#588)', () => {
  assert.deepEqual(decideBriefLessons({ ok: false, problem: 'set broken' }), { kind: 'refuse', message: 'set broken' });
  const lessons = [{ id: 'L1' }];
  assert.deepEqual(decideBriefLessons({ ok: true, lessons }), { kind: 'render', lessons });
});

test('decideBrief: renderBrief over the facts, for a role or the full brief (#588)', () => {
  const j = job('build');
  for (const role of [null, 'builder']) {
    const input = { lessons: [], role, charter: ['PRODUCT.md'], earlier: null, scope: null, atlas: true, notes: false, profile: true, guidelines: [], cfg };
    assert.deepEqual(unchanged(j, (x) => decideBrief(x, input)), { kind: 'say', lines: [renderBrief(j, [], cfg, ['PRODUCT.md'], role, null, null, true, false, true, [])] });
  }
  const strength = { level: 'weak' as const, reasons: ['A check is flaky.'] };
  const input = { lessons: [], role: 'builder', charter: [], earlier: null, scope: null, atlas: false, notes: false, profile: false, guidelines: [], cfg, strength };
  assert.deepEqual(decideBrief(j, input), { kind: 'say', lines: [renderBrief(j, [], cfg, [], 'builder', null, null, false, false, false, [], strength)] });
  assert.match(decideBrief(j, input).lines[0] ?? '', /## Test strength/);
});

test('decideBaseCharterStart and decideBaseCharter: no charter, no base, or the base listing (#588)', () => {
  const off: Config = { ...cfg, charter: [] };
  assert.deepEqual(decideBaseCharterStart(job('build'), off), { kind: 'known', files: [] });
  assert.deepEqual(decideBaseCharterStart(job('build', { baseRef: undefined }), cfg), { kind: 'known', files: null });
  assert.deepEqual(decideBaseCharterStart(job('build', { baseRef: '' }), cfg), { kind: 'known', files: null });
  assert.deepEqual(unchanged(job('build'), (j) => decideBaseCharterStart(j, cfg)), { kind: 'list-tree', ref: 'abc1234' });
  assert.equal(decideBaseCharter({ ok: false, out: 'PRODUCT.md\0' }, cfg), null);
  assert.deepEqual(decideBaseCharter({ ok: true, out: 'src/a.js\0PRODUCT.md\0docs/adr/1.md\0\0' }, cfg), ['PRODUCT.md', 'docs/adr/1.md']);
  assert.deepEqual(decideBaseCharter({ ok: true, out: '' }, cfg), []);
});
