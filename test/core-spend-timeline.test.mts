// Tests of the job timeline, in factory/lib/core/spend/timeline.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { untyped } from './untyped.mts';
import { dig } from '../factory/lib/core/values.mts';
import type { UsageBucket } from '../factory/lib/core/spend/index.mts';
import type { HistoryEntry } from '../factory/lib/core/types.mts';
import {
  jobTimeline,
  stageDurations,
  summarizeUsage,
} from '../factory/lib/core.mts';
import { PRICING, TL1, TL1_FILES } from './timeline-fixtures.mts';
import {
  loadPageFunction,
} from './core-shared.mts';


// ---------------------------------------------------------------- job timeline (#106)

const tlAt = (hm: string): string => `2026-12-01T${hm}:00.000Z`;
// AC1's bucket notation U(...): every field it does not name is 0, and legacyCost is null.
const bucketU = (input: number, output: number, messages: number, cost: number | null, unpriced: Record<string, number>, legacyTokens: number): UsageBucket => ({ input, output, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages, cost, unpriced, premiumMessages: 0, legacyTokens, legacyCost: null });
const tlVisit = (stage: string, hm: string, ms: number, note: string | null, agents: string[], models: string[], usage: UsageBucket | null, files: string[], verdicts: unknown[] = [], sloppyWork: unknown[] = [], approval: unknown = null): Record<string, unknown> & { files: unknown[]; sloppyWork: unknown[] } =>
  ({ stage, at: tlAt(hm), ms, note, agents, models, usage, files, verdicts, sloppyWork, approval });
const emptyOutside = () => ({ usage: [], verdicts: [], sloppyWork: [], approval: null, files: [] });
const EMPTY_TIMELINE = { id: null, title: null, stage: null, mergedBy: null, round: null, gateFailures: null, filesChanged: null, unreadable: true, visits: [], outside: emptyOutside() };
const VISIT_KEYS = ['stage', 'at', 'ms', 'note', 'agents', 'models', 'usage', 'files', 'verdicts', 'sloppyWork', 'approval'];
const TL1_TIMELINE = {
  id: '7-demo', title: 'Demo job', stage: 'merged', mergedBy: 'human', round: 2, gateFailures: 0, filesChanged: 3, unreadable: false,
  visits: [
    tlVisit('intake', '10:00', 300000, null, ['factory-intake'], [], null, ['intake.md', 'issue.md']),
    tlVisit('spec', '10:05', 600000, null, ['factory-spec'], ['model-a'], bucketU(1000, 2000, 2, 0.003, {}, 0), []),
    tlVisit('grill', '10:15', 300000, null, ['factory-grill'], [], null, ['grill-1.md']),
    tlVisit('spec', '10:20', 600000, 'spec has gaps: see grill-1.md', ['factory-spec'], ['model-a'], bucketU(500, 500, 1, 0.001, {}, 0), ['spec-1.md', 'spec.md']),
    tlVisit('build', '10:30', 1200000, null, ['factory-builder'], ['opus'], bucketU(0, 0, 0, null, {}, 5000), [], [], [{ kind: 'run-claim-unbacked', round: 1, detail: '1 claim, line 4' }]),
    tlVisit('gate', '10:50', 120000, null, [], [], null, ['gate-1.md']),
    tlVisit('review', '10:52', 480000, null, ['factory-reviewer-code', 'factory-reviewer-qa'], ['model-b'], bucketU(100, 100, 1, null, { 'model-b': 200 }, 0), [],
      [{ round: 1, reviewer: 'code', verdict: 'pass', summary: 'fine' }, { round: 1, reviewer: 'qa', verdict: 'fail', summary: 'AC3 has no test' }]),
    tlVisit('build', '11:00', 1200000, 'rework after review: qa', ['factory-builder'], [], null, []),
    tlVisit('needs-human', '11:20', 600000, 'Blocked by an agent. See the job files.', [], [], null, []),
    tlVisit('build', '11:30', 300000, 'human feedback 1', ['factory-builder'], [], null, ['build-1.md', 'build-2.md', 'feedback-1.md', 'pr.md']),
    tlVisit('review', '11:35', 300000, null, ['factory-reviewer-qa'], [], null, ['review-1-qa.md'], [{ round: 2, reviewer: 'qa', verdict: 'pass', summary: '' }]),
    tlVisit('approve', '11:40', 300000, null, ['factory-approver'], [], null, ['decision.md'], [], [],
      { decidedBy: 'code', recommendation: null, reason: '', escalations: ['Touches protected paths: factory/lib/core.mts'] }),
    tlVisit('merged', '11:45', 0, 'merged by human', [], [], null, []),
  ],
  outside: {
    usage: [{ stage: 'orchestrator', models: ['model-a'], usage: bucketU(10, 10, 1, 0.00002, {}, 0) }, { stage: 'build', models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0) }],
    verdicts: [{ round: 3, reviewer: 'code', verdict: 'pass', summary: '' }],
    sloppyWork: [{ kind: 'gate-stall', round: 1, detail: null }],
    approval: null,
    files: ['brief.md', 'design.md', 'feedback-2.md'],
  },
};
const M1 = { id: 5, round: '2', history: [null, { stage: 'spec', at: 'yesterday', note: 7 }, { stage: '', at: '2026-12-01T10:00:00.000Z' }, { stage: 'build', at: '2026-12-01T10:00:00.000Z' }], usage: 'x', verdicts: [], sloppyWork: {}, approval: [] };
const M1_ARGS: [unknown, unknown, unknown, unknown] = [M1, [null, 'spec.md', 42], null, Date.parse('2026-12-01T10:30:00.000Z')];

test('jobTimeline: TL1 gives one visit per history item with its agent, usage, files and verdicts, and the rest apart (#106 AC1)', () => {
  const t = jobTimeline(TL1, TL1_FILES, PRICING, 0);
  assert.deepEqual(t, TL1_TIMELINE);
  assert.deepEqual(Object.keys(t), ['id', 'title', 'stage', 'mergedBy', 'round', 'gateFailures', 'filesChanged', 'unreadable', 'visits', 'outside']);
  assert.deepEqual(Object.keys(t.outside), ['usage', 'verdicts', 'sloppyWork', 'approval', 'files']);
  for (const v of t.visits) assert.deepEqual(Object.keys(v), VISIT_KEYS, v.stage);
  const specVisit = t.visits[1];
  assert.ok(specVisit?.usage);
  assert.deepEqual(Object.keys(specVisit.usage), Object.keys(summarizeUsage([], {}).total), 'a bucket is summarizeUsage\'s total shape');
  const text = JSON.stringify(t);
  for (const secret of ['sess-1', 'agent-1', 'msg-9', 'someone']) assert.ok(!text.includes(secret), secret);
  assert.notEqual(jobTimeline(TL1, TL1_FILES, PRICING, 0).visits, t.visits, 'each call returns a new object');
});

test('jobTimeline: malformed history items are dropped first, and missing facts read null (#106 AC2)', () => {
  const t = jobTimeline(...M1_ARGS);
  const none = { models: [], usage: null, verdicts: [], sloppyWork: [], approval: null };
  assert.deepEqual(t, {
    id: null, title: null, stage: null, mergedBy: null, round: null, gateFailures: null, filesChanged: null, unreadable: false,
    visits: [
      { stage: 'spec', at: 'yesterday', ms: null, note: null, agents: ['factory-spec'], files: ['spec.md'], ...none },
      { stage: 'build', at: '2026-12-01T10:00:00.000Z', ms: 1800000, note: null, agents: ['factory-builder'], files: [], ...none },
    ],
    outside: emptyOutside(),
  });
  for (const v of t.visits) assert.deepEqual(Object.keys(v), VISIT_KEYS);
});

test('jobTimeline: a visit lasts until the next visit, a terminal last visit lasts 0, an open one until now (#106 AC3)', () => {
  const t = jobTimeline(TL1, TL1_FILES, PRICING, 0);
  assert.equal(t.visits[4]?.ms, 1200000);
  assert.equal(stageDurations(TL1, 0).build, 2700000, 'per-stage totals are not per-visit times');
  assert.deepEqual([t.visits[1]?.ms, t.visits[3]?.ms], [600000, 600000]);
  assert.equal(stageDurations(TL1, 0).spec, 1200000);
  assert.equal(t.visits[12]?.ms, 0);
  const open = { history: [{ stage: 'build', at: '2026-12-01T10:00:00.000Z' }] };
  assert.equal(jobTimeline(open, [], null, Date.parse('2026-12-01T10:30:00.000Z')).visits[0]?.ms, 1800000);
  assert.equal(jobTimeline(open, [], null, Date.parse('2026-12-01T09:30:00.000Z')).visits[0]?.ms, 0, 'never negative');
  const before = Date.now();
  const ms = jobTimeline(open, [], null, NaN).visits[0]?.ms;
  assert.ok(typeof ms === 'number');
  assert.ok(ms >= before - Date.parse('2026-12-01T10:00:00.000Z'), 'a now that is not finite reads as Date.now()');
});

test('jobTimeline: an item goes on the last visit of its stage started at or before its time (#106 AC4 to AC7)', () => {
  const t = jobTimeline(TL1, TL1_FILES, PRICING, 0);
  assert.deepEqual(t.visits[3]?.usage, bucketU(500, 500, 1, 0.001, {}, 0), 'the 10:31 spec record goes to the visit that ended at 10:30');
  assert.equal(t.visits[4]?.sloppyWork.length, 1, 'build sloppy work at 10:52 stays on build');
  assert.equal(t.outside.usage[1]?.stage, 'build', 'a record older than every visit of its stage goes outside');
  assert.deepEqual(t.visits[6]?.models, ['model-b'], 'review-qa usage goes on the review visit');
  const job = (extra: Record<string, unknown>): Record<string, unknown> => ({ history: [{ stage: 'approve', at: '2026-12-01T10:00:00.000Z' }], ...extra });
  const late = { decidedBy: 'human', recommendation: 'merge', reason: 'ok', escalations: ['a', 7, 'b'], at: '2026-12-01T10:05:00.000Z' };
  assert.deepEqual(jobTimeline(job({ approval: late }), [], null, 0).visits[0]?.approval, { decidedBy: 'human', recommendation: 'merge', reason: 'ok', escalations: ['a', 'b'] });
  const early = { ...late, at: '2026-12-01T09:00:00.000Z', decidedBy: 7, reason: null, escalations: 'x' };
  assert.deepEqual(jobTimeline(job({ approval: early }), [], null, 0).outside.approval, { decidedBy: null, recommendation: 'merge', reason: '', escalations: [] });
  const usage = [{ stage: 7, model: 'm', source: 'transcript', input: 1, messages: 1, recordedAt: 'never' }, { model: 'm', source: 'transcript', input: 1, messages: 1, at: '2026-12-01T10:01:00.000Z' }];
  assert.deepEqual(jobTimeline(job({ usage }), [], null, 0).outside.usage.map((g) => [g.stage, g.usage.input]), [['unknown', 2]]);
  const verdicts = { x: { qa: { verdict: 'pass', at: '2026-12-01T10:01:00.000Z', summary: 3 }, code: { verdict: 1 } }, 2: 'x' };
  assert.deepEqual(jobTimeline(job({ verdicts }), [], null, 0).outside.verdicts, [{ round: null, reviewer: 'qa', verdict: 'pass', summary: '' }]);
  const sloppyWork = [{ kind: 'k', stage: 'approve', round: 1.5, detail: 4, at: '2026-12-01T10:01:00.000Z' }, { stage: 'approve', at: '2026-12-01T10:01:00.000Z' }];
  assert.deepEqual(jobTimeline(job({ sloppyWork, mistakes: [{ detail: 'never read' }] }), [], null, 0).visits[0]?.sloppyWork, [{ kind: 'k', round: null, detail: null }]);
});

test('jobTimeline: agents come from the stage, and review names each reviewer placed on it once (#106 AC8)', () => {
  const R1 = { history: [{ stage: 'review', at: '2026-12-01T10:00:00.000Z' }], verdicts: { 1: { qa: { verdict: 'fail', at: '2026-12-01T10:01:00.000Z' } }, 2: { qa: { verdict: 'pass', at: '2026-12-01T10:02:00.000Z' } } } };
  const [review] = jobTimeline(R1, [], null, 0).visits;
  assert.ok(review);
  assert.deepEqual(review.agents, ['factory-reviewer-qa']);
  assert.deepEqual(review.verdicts.map((v) => v.round), [1, 2]);
  const fixed: Record<string, string> = { intake: 'factory-intake', decompose: 'factory-decompose', design: 'factory-design', spec: 'factory-spec', grill: 'factory-grill', build: 'factory-builder', approve: 'factory-approver' };
  const stages = [...Object.keys(fixed), 'review', 'gate', 'needs-human', 'merged', 'rejected', 'split', 'other', 'constructor', 'toString', '__proto__', 'hasOwnProperty'];
  const history = stages.map((stage) => ({ stage, at: '2026-12-01T10:00:00.000Z' }));
  assert.deepEqual(jobTimeline({ history }, [], null, 0).visits.map((v) => v.agents), stages.map((s) => (Object.hasOwn(fixed, s) ? [fixed[s]] : [])));
});

test('jobTimeline: stage, model and reviewer names that are Object.prototype members are ordinary names (#106 AC8a)', () => {
  const P1 = JSON.parse(`{"history":[{"stage":"constructor","at":"2026-12-01T10:00:00.000Z"},{"stage":"review","at":"2026-12-01T10:01:00.000Z"}],
   "usage":[{"stage":"constructor","model":"model-a","source":"transcript","input":1,"output":1,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":0,"messages":1,"ms":null,"recordedAt":"2026-12-01T10:00:30.000Z"},
            {"stage":"__proto__","model":"model-a","source":"transcript","input":1,"output":1,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":0,"messages":1,"ms":null,"recordedAt":"2026-12-01T10:00:30.000Z"},
            {"stage":"toString","model":"model-a","source":"transcript","input":1,"output":1,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":0,"messages":1,"ms":null,"recordedAt":"2026-12-01T10:00:30.000Z"}],
   "verdicts":{"1":{"__proto__":{"verdict":"pass","at":"2026-12-01T10:02:00.000Z"}}}}`);
  const t = jobTimeline(P1, [], PRICING, Date.parse('2026-12-01T10:05:00.000Z'));
  assert.equal(t.unreadable, false);
  assert.deepEqual(t.visits, [
    { stage: 'constructor', at: '2026-12-01T10:00:00.000Z', ms: 60000, note: null, agents: [], models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0), files: [], verdicts: [], sloppyWork: [], approval: null },
    { stage: 'review', at: '2026-12-01T10:01:00.000Z', ms: 240000, note: null, agents: ['factory-reviewer-__proto__'], models: [], usage: null, files: [], verdicts: [{ round: 1, reviewer: '__proto__', verdict: 'pass', summary: '' }], sloppyWork: [], approval: null },
  ]);
  assert.deepEqual(t.outside, {
    ...emptyOutside(),
    usage: [{ stage: '__proto__', models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0) }, { stage: 'toString', models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0) }],
  });
});

test('jobTimeline: job files go on the last visit of the stage their whole name belongs to (#106 AC9)', () => {
  const history: HistoryEntry[] = ['intake', 'decompose', 'design', 'spec', 'grill', 'build', 'gate', 'review', 'approve'].map((stage) => ({ stage, at: '2026-12-01T10:00:00.000Z' }));
  history.push({ stage: 'build', at: '2026-12-01T10:00:00.000Z', note: 'human feedback 12' });
  const files = ['issue.md', 'intake.md', 'decompose.md', 'design.md', 'design-2.md', 'spec.md', 'spec-3.md', 'probes-3.md', 'grill-1.md', 'build-1.md', 'pr.md',
    'gate-1.md', 'review-2-qa.md', 'review-2-my-name9.md', 'decision.md', 'base-1.md', 'feedback-12.md', 7,
    'feedback-1.md', 'feedback-x.md', 'brief.md', 'brief-spec.md', 'context.md', 'atlas.md', 'merge-1.md', 'Spec.md', 'spec-.md', 'review-qa-1.md', 'review-1-QA.md', 'spec.md.bak', 'xspec.md'];
  const t = jobTimeline({ history }, files, null, 0);
  assert.deepEqual(t.visits.map((v) => [v.stage, v.files]), [
    ['intake', ['issue.md', 'intake.md']], ['decompose', ['decompose.md']], ['design', ['design.md', 'design-2.md']],
    ['spec', ['spec.md', 'spec-3.md', 'probes-3.md']], ['grill', ['grill-1.md']], ['build', []], ['gate', ['gate-1.md']],
    ['review', ['review-2-qa.md', 'review-2-my-name9.md']], ['approve', ['decision.md', 'base-1.md']], ['build', ['build-1.md', 'pr.md', 'feedback-12.md']],
  ]);
  assert.deepEqual(t.outside.files, ['feedback-1.md', 'feedback-x.md', 'brief.md', 'brief-spec.md', 'context.md', 'atlas.md', 'merge-1.md', 'Spec.md', 'spec-.md', 'review-qa-1.md', 'review-1-QA.md', 'spec.md.bak', 'xspec.md']);
  assert.deepEqual(jobTimeline({ history }, 'spec.md', null, 0).visits[3]?.files, [], 'files that are not an array give none');
});

test('jobTimeline: lists keep their input order, and a repeated input is kept each time (#106 AC9a)', () => {
  const TL2 = { ...TL1, sloppyWork: [...TL1.sloppyWork, { kind: 'scope-creep', stage: 'build', round: 1, at: '2026-12-01T10:51:00.000Z' }], verdicts: { ...TL1.verdicts, 3: { code: { verdict: 'pass' }, qa: { verdict: 'fail', summary: 'late' } } } };
  const t = jobTimeline(TL2, ['spec.md', 'spec.md', 'zz.md', 'zz.md'], PRICING, 0);
  assert.deepEqual(t.visits[4]?.sloppyWork, [{ kind: 'run-claim-unbacked', round: 1, detail: '1 claim, line 4' }, { kind: 'scope-creep', round: 1, detail: null }]);
  assert.deepEqual(t.outside.verdicts, [{ round: 3, reviewer: 'code', verdict: 'pass', summary: '' }, { round: 3, reviewer: 'qa', verdict: 'fail', summary: 'late' }]);
  assert.deepEqual(t.visits[3]?.files, ['spec.md', 'spec.md']);
  assert.deepEqual(t.outside.files, ['zz.md', 'zz.md']);
  const expected = structuredClone(TL1_TIMELINE);
  for (const v of expected.visits) v.files = [];
  const [expected3, expected4, got4] = [expected.visits[3], expected.visits[4], t.visits[4]];
  assert.ok(expected3 && expected4 && got4);
  expected3.files = ['spec.md', 'spec.md'];
  expected4.sloppyWork = got4.sloppyWork;
  expected.outside.verdicts = t.outside.verdicts;
  expected.outside.files = ['zz.md', 'zz.md'];
  assert.deepEqual(t, expected);
});

test('jobTimeline: never throws, and a job it cannot read gives the empty timeline (#106 AC10)', () => {
  assert.deepEqual(jobTimeline(null, null, null, null), EMPTY_TIMELINE);
  assert.deepEqual(jobTimeline([null], [null], [null], NaN), EMPTY_TIMELINE);
  for (const job of [undefined, 7, 'x', [], [TL1], true]) assert.deepEqual(jobTimeline(job, TL1_FILES, PRICING, 0), EMPTY_TIMELINE, String(job));
  const throwing = { history: [{ stage: 'spec', at: '2026-12-01T10:00:00.000Z' }], get usage() { throw new Error('x'); } };
  assert.deepEqual(jobTimeline(throwing, [], null, 0), EMPTY_TIMELINE);
  assert.notEqual(dig(untyped(jobTimeline, null), 'outside'), dig(untyped(jobTimeline, null), 'outside'), 'a fresh empty timeline each time');
  const noHistory = jobTimeline({ usage: TL1.usage }, TL1_FILES, PRICING, 0);
  assert.equal(noHistory.unreadable, false);
  assert.deepEqual(noHistory.visits, []);
  assert.deepEqual(noHistory.outside.files, TL1_FILES);
  assert.deepEqual(noHistory.outside.usage.map((g) => g.stage), ['spec', 'review-qa', 'build', 'orchestrator']);
  const odd = [{ history: 'x', usage: {}, verdicts: 'x', sloppyWork: 'x', approval: 'x' }, { history: [{ stage: 'spec', at: {} }], usage: [{ stage: 'spec', model: {}, tokens: 'x', at: [] }]},
    { history: [{ stage: 'approve', at: '2026-12-01T10:00:00.000Z' }], verdicts: { 1: null, 2: [], 3: { qa: null } }, sloppyWork: [null, [], { kind: 'k', at: 7 }] }];
  for (const job of odd) for (const pricing of [null, [null], 7, { models: null }, { models: { m: null } }]) assert.equal(jobTimeline(job, [{}, null], pricing, 'x').unreadable, false);
});

const NO_OUTSIDE = () => ({ usage: [], verdicts: [], sloppyWork: [], approval: null, files: [] });
// The first of the groups timelineRows gave, or undefined.
const firstGroup = (rows: unknown): unknown => {
  const groups = dig(rows, 'groups');
  return Array.isArray(groups) ? groups[0] : undefined;
};
const UNREADABLE_ROWS = { summary: '', groups: [{ head: 'The job record could not be read.', lines: [], files: [] }] };
const noVisitsRows = (summary: string): unknown => ({ summary, groups: [{ head: 'No stage visits recorded.', lines: [], files: [] }] });

test('timelineRows: TL1 as one group per visit and one for what fits no visit (#106 AC14)', () => {
  const timelineRows = loadPageFunction('function timelineRows(t) {', 'timelineRows', true);
  const g = (head: string, lines: string[], files: string[]): unknown => ({ head, lines, files });
  assert.deepEqual(timelineRows(jobTimeline(TL1, TL1_FILES, PRICING, 0)), {
    summary: 'round 2 · gate failures 0 · merged by human · files changed 3',
    groups: [
      g('intake · factory-intake · 2026-12-01 10:00 UTC · 5m', ['usage not recorded'], ['intake.md', 'issue.md']),
      g('spec · factory-spec · 2026-12-01 10:05 UTC · 10m', ['model-a · 3k tokens · ~$0.00'], []),
      g('spec check · factory-grill · 2026-12-01 10:15 UTC · 5m', ['usage not recorded'], ['grill-1.md']),
      g('spec · factory-spec · 2026-12-01 10:20 UTC · 10m', ['model-a · 1k tokens · ~$0.00', 'spec has gaps: see grill-1.md'], ['spec-1.md', 'spec.md']),
      g('build · factory-builder · 2026-12-01 10:30 UTC · 20m', ['opus · legacy 5k tokens', 'sloppy work: run-claim-unbacked (1 claim, line 4)'], []),
      g('gate · no agent · 2026-12-01 10:50 UTC · 2m', [], ['gate-1.md']),
      g('review · factory-reviewer-code, factory-reviewer-qa · 2026-12-01 10:52 UTC · 8m', ['model-b · 200 tokens · unpriced 200 tokens', 'round 1 code pass: fine', 'round 1 qa fail: AC3 has no test'], []),
      g('build · factory-builder · 2026-12-01 11:00 UTC · 20m', ['usage not recorded', 'rework after review: qa'], []),
      g('needs-human · no agent · 2026-12-01 11:20 UTC · 10m', ['Blocked by an agent. See the job files.'], []),
      g('build · factory-builder · 2026-12-01 11:30 UTC · 5m', ['usage not recorded', 'human feedback 1'], ['build-1.md', 'build-2.md', 'feedback-1.md', 'pr.md']),
      g('review · factory-reviewer-qa · 2026-12-01 11:35 UTC · 5m', ['usage not recorded', 'round 2 qa pass'], ['review-1-qa.md']),
      g('approve · factory-approver · 2026-12-01 11:40 UTC · 5m', ['usage not recorded', 'approval decided by code: Touches protected paths: factory/lib/core.mts'], ['decision.md']),
      g('merged · no agent · 2026-12-01 11:45 UTC · 0s', ['merged by human'], []),
      g('Not tied to a stage visit', ['orchestrator · model-a · 20 tokens · ~$0.00', 'build · model-a · 2 tokens · ~$0.00', 'round 3 code pass', 'sloppy work: gate-stall'], ['brief.md', 'design.md', 'feedback-2.md']),
    ],
  });
  assert.deepEqual(timelineRows(jobTimeline(...M1_ARGS)), { summary: '', groups: [
    g('spec · factory-spec · time not recorded · duration not recorded', ['usage not recorded'], ['spec.md']),
    g('build · factory-builder · 2026-12-01 10:00 UTC · 30m', ['usage not recorded'], []),
  ] });
});

test('timelineRows: an unreadable timeline and an empty one, and lines for every kind of fact (#106 AC14)', () => {
  const timelineRows = loadPageFunction('function timelineRows(t) {', 'timelineRows', true);
  assert.deepEqual(timelineRows(jobTimeline({}, [], {}, 0)), noVisitsRows(''));
  assert.deepEqual(timelineRows({ visits: [], outside: NO_OUTSIDE() }), noVisitsRows(''));
  assert.deepEqual(timelineRows({ round: 4, mergedBy: null, visits: [], outside: NO_OUTSIDE() }), noVisitsRows('round 4'));
  for (const [i, t] of [null, [null], 7, undefined, 'x', jobTimeline(null, null, null, null), { unreadable: false, visits: null },
    { visits: [], outside: { ...NO_OUTSIDE(), usage: null } }, { visits: [], outside: { ...NO_OUTSIDE(), files: 'x' } }, { visits: [], outside: [] },
    { visits: [null], outside: NO_OUTSIDE() }, { visits: [], get outside() { throw new Error('x'); } }].entries()) {
    assert.deepEqual(timelineRows(t), UNREADABLE_ROWS, 'case ' + i);
  }
  const gate = { stage: 'gate', at: 7, ms: null, note: null, agents: [], models: [], usage: null, files: [], verdicts: [], sloppyWork: [], approval: null };
  assert.deepEqual(timelineRows({ visits: [gate], outside: NO_OUTSIDE() }), { summary: '', groups: [{ head: 'gate · no agent · time not recorded · duration not recorded', lines: [], files: [] }] });
  for (const at of [[], null, 'yesterday']) {
    const head = dig(firstGroup(timelineRows({ visits: [{ ...gate, at }], outside: NO_OUTSIDE() })), 'head');
    assert.ok(typeof head === 'string');
    assert.match(head, /time not recorded/);
  }
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 0, cost: null, unpriced: {}, premiumMessages: 0, legacyTokens: 0, legacyCost: null };
  const approval = { decidedBy: 'approver', recommendation: 'merge', reason: 'all green', escalations: ['a', 'b'] };
  const outside = { ...NO_OUTSIDE(), usage: [{ stage: 'retro', models: [], usage }], approval };
  assert.deepEqual(dig(timelineRows({ visits: [], outside }), 'groups'), [{ head: 'Not tied to a stage visit', lines: ['retro · no tokens', 'approval decided by approver, recommends merge: a; b. all green'], files: [] }]);
  assert.deepEqual(dig(firstGroup(timelineRows({ visits: [], outside: { ...NO_OUTSIDE(), approval: { decidedBy: null, recommendation: null, reason: '', escalations: [] } } })), 'lines'), ['approval']);
});
