// Tests of sloppy work: its entries, rates, monthly trend and retro reason, in factory/lib/core/spend/sloppy-work.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { untyped } from './untyped.mts';
import { dig } from '../factory/lib/core/values.mts';
import type { DetectedSloppy, SloppyEntry, SloppyRate, SloppyRates } from '../factory/lib/core/spend/index.mts';
import {
  REVIEW_SLOPPY_RULES,
  SLOPPY_MONTHS_MAX,
  SLOPPY_WORK_KINDS,
  checkReview,
  computeStats,
  detectedSloppy,
  learnOnFinish,
  retroReason,
  sampled,
  sloppyEntry,
  sloppyRates,
  sloppyRatesByMonth,
  sloppyTally,
  unbackedRunClaims,
} from '../factory/lib/core.mts';
import { assertLinear, hostileTails } from './hostile-inputs.mts';
import {
  NOTE_KINDS,
  P,
  RUN_CHECKS,
  claimsIn,
  coreSource,
  counts,
  rated,
  stall,
  visits,
} from './core-shared.mts';


const REVIEW_RULES = ['heading-without-verdict', 'verdict-contradicts-heading', 'nothing-checked', 'pass-with-findings', 'fail-without-findings', 'finding-without-repeats'];

test('REVIEW_SLOPPY_RULES: the six frozen rules checkReview can raise, each raised by some review (#241 AC1 a)', () => {
  assert.deepEqual(REVIEW_SLOPPY_RULES, REVIEW_RULES);
  assert.ok(Object.isFrozen(REVIEW_SLOPPY_RULES));
  const checked = '\n\n## What I checked\n- read the diff\n';
  const raised = (text: string, verdict: string): string[] => checkReview(text, verdict).map((p) => p.rule);
  const cases: Record<string, string[]> = {
    'heading-without-verdict': raised(`# Review${checked}`, 'pass'),
    'verdict-contradicts-heading': raised(`# Review: FAIL${checked}`, 'pass'),
    'nothing-checked': raised('# Review: PASS\n', 'pass'),
    'pass-with-findings': raised(`# Review: PASS${checked}\n## Findings\n\n### One\nBroken.\n`, 'pass'),
    'fail-without-findings': raised(`# Review: FAIL${checked}`, 'fail'),
    'finding-without-repeats': raised(`# Review: FAIL${checked}\n## Findings\n\n### One\nBroken.\n`, 'fail'),
  };
  for (const rule of REVIEW_SLOPPY_RULES) assert.ok(cases[rule]?.includes(rule), `${rule}: ${cases[rule]}`);
});

test('REVIEW_SLOPPY_RULES: holds every rule literal in checkReview, so a verdict refusal always records (#241 AC1 b)', () => {
  const lines = coreSource().split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('export function checkReview('));
  assert.ok(start >= 0, 'checkReview not found');
  const end = start + lines.slice(start).findIndex((l) => l === '}');
  const rules = [...lines.slice(start, end + 1).join('\n').matchAll(/rule: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(rules)].sort(), [...REVIEW_SLOPPY_RULES].sort());
});

const BARE_STALL = { kind: 'gate-stall', stage: 'build', round: null, at: null };

test('sloppyEntry: copies the stage, keeps a safe round, a non-empty at and a pattern-safe detail, and refuses unknown kinds (AC2)', () => {
  for (const opts of [null, [null], undefined, 'x', 7, []]) assert.deepEqual(sloppyEntry('gate-stall', opts), BARE_STALL, JSON.stringify(opts));
  assert.deepEqual(untyped(sloppyEntry, 'gate-stall'), BARE_STALL);
  assert.deepEqual(sloppyEntry('spec-unchanged', { round: 2, at: 'T', detail: 'spec round 2' }), { kind: 'spec-unchanged', stage: 'spec', round: 2, at: 'T', detail: 'spec round 2' });
  for (const round of [1.5, '2', NaN, 2 ** 53, null]) assert.equal(sloppyEntry('gate-stall', { round }).round, null, String(round));
  assert.equal(sloppyEntry('gate-stall', { round: 0 }).round, 0);
  for (const at of ['', 7, null, ['T']]) assert.equal(sloppyEntry('gate-stall', { at }).at, null, JSON.stringify(at));
  for (const kind of ['constructor', '__proto__', 'toString', '', 'criterion-not-met', undefined, null, 7]) {
    assert.throws(() => sloppyEntry(kind, { round: 1 }), (e: unknown) => e instanceof Error && e.message === `Unknown sloppy-work kind: ${String(kind)}`, String(kind));
  }
});

test('detectedSloppy: maps each loop rule, gate stall and build-note problem to a kind, in order, duplicates kept (AC3)', () => {
  const spec = detectedSloppy('spec-loop', { rules: ['repeated', 'unchanged', 'same-failure'], specRound: 2 });
  assert.deepEqual(spec, ['spec-repeated', 'spec-unchanged', 'spec-same-failure'].map((kind) => ({ kind, detail: 'spec round 2' })));
  for (const specRound of [undefined, null, 0, -1, 1.5, '2']) assert.deepEqual(detectedSloppy('spec-loop', { rules: ['repeated'], specRound }), [{ kind: 'spec-repeated' }], String(specRound));
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['other', 7, null, 'repeated'], specRound: 1 }), [{ kind: 'spec-repeated', detail: 'spec round 1' }]);
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['repeated'], failed: ['code', 'qa'] }), [{ kind: 'rework-repeated', detail: 'code, qa' }]);
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['unchanged'], failed: 'code' }), [{ kind: 'rework-unchanged' }]);
  for (const failed of [undefined, [], [7]]) assert.deepEqual(detectedSloppy('review-loop', { rules: ['unchanged'], failed }), [{ kind: 'rework-unchanged' }], JSON.stringify(failed));
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['repeated'], failed: ['code', 7] }), [{ kind: 'rework-repeated', detail: 'code' }]);
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['same-failure'], failed: ['code'] }), []);
  assert.deepEqual(detectedSloppy('gate', { rule: 'stall' }), [{ kind: 'gate-stall' }]);
  for (const rule of ['cap', 'retry', undefined, 'constructor']) assert.deepEqual(detectedSloppy('gate', { rule }), [], String(rule));
  assert.deepEqual(detectedSloppy('build-note', { problems: [
    { rule: 'cited-file-missing', message: 'x', criterion: 'AC1' }, { rule: 'criterion-not-met', message: 'y', criterion: 'AC2' }, null,
    { rule: 'cited-file-missing', message: 'z', criterion: 'AC1' }, { rule: 'no-evidence', message: 'w', criterion: 7 },
  ] }), [{ kind: 'cited-file-missing', detail: 'AC1' }, { kind: 'cited-file-missing', detail: 'AC1' }, { kind: 'no-evidence' }]);
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'gate-stall', message: 'x' }, { rule: 'spec-repeated', message: 'y' }] }), []);
  assert.deepEqual(detectedSloppy('build-note', { problems: [
    { rule: 'spec-missing' }, { rule: 'no-criteria' }, { rule: 'rework-unchanged' }, { rule: 'constructor' }, { rule: 7 }, ['no-evidence'], 'no-evidence',
  ] }), []);
  assert.deepEqual(detectedSloppy('build-note', { problems: NOTE_KINDS.map((rule) => ({ rule, message: 'm' })) }), NOTE_KINDS.map((kind) => ({ kind })));
  for (const [source, facts] of [
    ['grill', { rules: ['repeated'] }], ['', { rules: ['repeated'] }], [null, { rules: ['repeated'] }], ['constructor', { rules: ['repeated'] }],
    ['spec-loop', null], ['spec-loop', undefined], ['spec-loop', [null]], ['spec-loop', 'x'], ['spec-loop', { rules: 'repeated', specRound: 2 }],
    ['review-loop', { failed: ['code'] }], ['build-note', { problems: {} }], ['gate', null],
  ]) assert.deepEqual(detectedSloppy(source, facts), [], `${source} ${JSON.stringify(facts)}`);
  const hostile = { get rules() { throw new Error('boom'); } };
  assert.deepEqual(detectedSloppy('spec-loop', hostile), []);
});
const ALL_FIVE = REVIEW_RULES.map((rule) => ({ rule }));
const THREE = ['verdict-contradicts-heading', 'nothing-checked', 'fail-without-findings'].map((rule) => ({ rule }));
// Each case: its label, the source, the facts, and the items detectedSloppy should give.
type RefusalCase = [string, string, unknown, { kind: string; detail?: string }[]];
const REFUSAL_CASES: RefusalCase[] = [
  ['AC2 spec-missing', 'spec-done', { rule: 'spec-missing' }, [{ kind: 'spec-missing' }]],
  ['AC2 no-criteria', 'spec-done', { rule: 'no-criteria' }, [{ kind: 'spec-no-criteria' }]],
  ...['spec-no-criteria', 'gate-stall', 'spec-repeated', 'NO-CRITERIA', 'constructor', undefined, 7, ['no-criteria']]
    .map((rule): RefusalCase => [`AC2 rule ${JSON.stringify(rule)}`, 'spec-done', { rule }, []]),
  ['S1 missing', 'spec-done', {}, []],
  ['S1 twice', 'spec-done', { rule: ['spec-missing', 'no-criteria'] }, []],
  ['S1 stray', 'spec-done', { rule: 'no-criteria', note: 'x' }, [{ kind: 'spec-no-criteria' }]],
  ['AC3 missing with round', 'grill', { missing: true, specRound: 3 }, [{ kind: 'grill-missing', detail: 'spec round 3' }]],
  ...[0, -1, 1.5, '2', null, undefined, 2 ** 53, 'two']
    .map((specRound): RefusalCase => [`AC3 specRound ${String(specRound)}`, 'grill', { missing: true, specRound }, [{ kind: 'grill-missing' }]]),
  ...['true', 1, [true]].map((missing): RefusalCase => [`AC3 missing ${JSON.stringify(missing)}`, 'grill', { missing, specRound: 2 }, []]),
  ['S2 missing', 'grill', { specRound: 2 }, []],
  ['S2 twice', 'grill', { missing: [true, true], specRound: 2 }, []],
  ['S2 stray: missing wins', 'grill', { missing: true, specRound: 2, beyond: [P], format: ['x'] }, [{ kind: 'grill-missing', detail: 'spec round 2' }]],
  ['round=max', 'grill', { missing: true, specRound: 9007199254740991 }, [{ kind: 'grill-missing', detail: 'spec round 9007199254740991' }]],
  ['round=max+1', 'grill', { missing: true, specRound: 9007199254740992 }, [{ kind: 'grill-missing' }]],
  ['S3 missing', 'grill', { beyond: [], lessonRows: [], format: [] }, []],
  ['S3 twice', 'grill', { beyond: [P, P], lessonRows: [P, P], format: ['a', 'b'] }, [{ kind: 'grill-refused', detail: 'probes beyond, lesson rows, format' }]],
  ['S3 stray: not arrays', 'grill', { beyond: 'x', lessonRows: {}, format: null }, []],
  ['S3 stray: key order', 'grill', { format: ['x'], beyond: [P] }, [{ kind: 'grill-refused', detail: 'probes beyond, format' }]],
  ['AC3 specRound not read when refused', 'grill', { lessonRows: [P], specRound: 2 }, [{ kind: 'grill-refused', detail: 'lesson rows' }]],
  ['beyond any', 'grill', { beyond: [P] }, [{ kind: 'grill-refused', detail: 'probes beyond' }]],
  ['lesson any', 'grill', { lessonRows: [P] }, [{ kind: 'grill-refused', detail: 'lesson rows' }]],
  ['format any', 'grill', { format: ['x'] }, [{ kind: 'grill-refused', detail: 'format' }]],
  ['AC11 earlier gaps', 'grill', { earlierGaps: [P] }, [{ kind: 'grill-refused', detail: 'earlier gaps' }]],
  ['AC11 all four', 'grill', { beyond: [P], lessonRows: [P], earlierGaps: [P], format: ['x'] }, [{ kind: 'grill-refused', detail: 'probes beyond, lesson rows, earlier gaps, format' }]],
  ['E9.12 AC5 sections checked', 'grill', { sectionsChecked: [P] }, [{ kind: 'grill-refused', detail: 'sections checked' }]],
  ['E9.12 AC5 all five', 'grill', { beyond: [P], lessonRows: [P], earlierGaps: [P], format: ['x'], sectionsChecked: [P] },
    [{ kind: 'grill-refused', detail: 'probes beyond, lesson rows, earlier gaps, format, sections checked' }]],
  ['E9.12 AC5 sections checked empty', 'grill', { sectionsChecked: [] }, []],
  ['#508 tool probes', 'grill', { toolProbes: [P] }, [{ kind: 'grill-refused', detail: 'tool probes' }]],
  ['#508 sections checked and tool probes', 'grill', { sectionsChecked: [P], toolProbes: [P] }, [{ kind: 'grill-refused', detail: 'sections checked, tool probes' }]],
  ['AC11 earlier gaps a string', 'grill', { earlierGaps: 'x' }, []],
  ['AC11 earlier gaps an object', 'grill', { earlierGaps: {} }, []],
  ['AC11 missing wins over earlier gaps', 'grill', { missing: true, specRound: 2, earlierGaps: [P] }, [{ kind: 'grill-missing', detail: 'spec round 2' }]],
  ['S4 missing', 'verdict', {}, []],
  ['S4 twice: missing wins', 'verdict', { missing: true, reviewer: 'code', problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-missing', detail: 'code' }]],
  ['S4 stray', 'verdict', { missing: 1, reviewer: 'code' }, []],
  ['name any: code', 'verdict', { missing: true, reviewer: 'code' }, [{ kind: 'review-missing', detail: 'code' }]],
  ...['', 7, 'a/b', undefined].map((reviewer): RefusalCase => [`name any: ${JSON.stringify(reviewer)}`, 'verdict', { missing: true, reviewer }, [{ kind: 'review-missing' }]]),
  ['S5 missing: empty', 'verdict', { reviewer: 'code', problems: [] }, []],
  ['S5 missing: none', 'verdict', { reviewer: 'code' }, []],
  ['S5 twice', 'verdict', { reviewer: 'code', problems: [{ rule: 'finding-without-repeats' }, { rule: 'finding-without-repeats' }] }, [{ kind: 'review-refused', detail: 'code: finding-without-repeats' }]],
  ['S5 stray: not items', 'verdict', { reviewer: 'code', problems: [null, 'nothing-checked', { rule: 7 }, { rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'code: nothing-checked' }]],
  ['S5 stray: an object', 'verdict', { reviewer: 'code', problems: {} }, []],
  ['S5 stray: first-seen order', 'verdict', { reviewer: 'code', problems: [{ rule: 'nothing-checked' }, { rule: 'heading-without-verdict' }] }, [{ kind: 'review-refused', detail: 'code: nothing-checked, heading-without-verdict' }]],
  ['who any: line feed', 'verdict', { reviewer: 'code' + String.fromCharCode(10), problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ['who any: none', 'verdict', { problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ['who any: slash', 'verdict', { reviewer: 'a/b', problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ['who any: empty', 'verdict', { reviewer: '', problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ...REVIEW_RULES.map((rule): RefusalCase => [`check any: ${rule}`, 'verdict', { reviewer: 'code', problems: [{ rule }] }, [{ kind: 'review-refused', detail: `code: ${rule}` }]]),
  ...['gate-stall', 'spec-repeated', 'criterion-not-met', 'constructor']
    .map((rule): RefusalCase => [`check any: ${rule}`, 'verdict', { reviewer: 'code', problems: [{ rule }] }, []]),
  ['check any: all five', 'verdict', { reviewer: 'code', problems: ALL_FIVE }, [{ kind: 'review-refused' }]],
  ['who any: exactly 80', 'verdict', { reviewer: 'abcdefghijk', problems: THREE }, [{ kind: 'review-refused', detail: 'abcdefghijk: verdict-contradicts-heading, nothing-checked, fail-without-findings' }]],
  ['who any: 81', 'verdict', { reviewer: 'abcdefghijkl', problems: THREE }, [{ kind: 'review-refused', detail: 'verdict-contradicts-heading, nothing-checked, fail-without-findings' }]],
  ['AC4 one entry where an entry per problem gives four', 'verdict', { reviewer: 'code', problems: [
    { rule: 'verdict-contradicts-heading' }, { rule: 'nothing-checked' }, { rule: 'finding-without-repeats' }, { rule: 'finding-without-repeats' },
  ] }, [{ kind: 'review-refused', detail: 'code: verdict-contradicts-heading, nothing-checked, finding-without-repeats' }]],
];

test('detectedSloppy: spec-done, grill and verdict refusals give at most one item each (#241 AC2 to AC4, Boundary probes)', () => {
  for (const [label, source, facts, want] of REFUSAL_CASES) assert.deepEqual(detectedSloppy(source, facts), want, label);
  const longest = 'code: verdict-contradicts-heading, nothing-checked, finding-without-repeats';
  assert.equal(longest.length, 75);
  assert.equal('probes beyond, lesson rows, format'.length, 34);
  assert.equal('probes beyond, lesson rows, earlier gaps, format'.length, 48);
  assert.equal('abcdefghijk: verdict-contradicts-heading, nothing-checked, fail-without-findings'.length, 80);
});

test('detectedSloppy: the new sources never throw, and the old ones never emit their kinds (#241 AC5)', () => {
  const throwing = (key: string): object => ({ get [key]() { throw new Error('boom'); } });
  for (const source of ['spec-done', 'grill', 'verdict']) {
    for (const facts of [null, undefined, [null], 'x', 7, throwing('rule'), throwing('missing'), throwing('problems')]) {
      assert.deepEqual(detectedSloppy(source, facts), [], `${source} ${String(facts)}`);
    }
  }
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'spec-missing' }, { rule: 'review-refused' }, { rule: 'grill-refused' }] }), []);
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['spec-missing', 'grill-missing'] }), []);
});

test('detectedSloppy: every refusal item round-trips through sloppyEntry and counts once in sloppyRates (#241 AC6)', () => {
  for (const [label, , , want] of REFUSAL_CASES) {
    for (const item of want) {
      assert.ok(isSloppyKind(item.kind), item.kind);
      const { stage } = SLOPPY_WORK_KINDS[item.kind];
      const entry = sloppyEntry(item.kind, { round: 1, at: 'T', detail: item.detail });
      assert.deepEqual(entry, { kind: item.kind, stage, round: 1, at: 'T', ...(item.detail === undefined ? {} : { detail: item.detail }) }, label);
      const r = sloppyRates([{ history: [{ stage }], sloppyWork: [entry] }]);
      assert.deepEqual([r.byStage[stage]?.occurrences, r.byStage[stage]?.visits, r.byKind], [1, 1, { [item.kind]: 1 }], label);
    }
  }
});
// A SloppyRates whose kind keys may be any string, as the core's own result type has them.
const isSloppyKind = (kind: string): kind is keyof typeof SLOPPY_WORK_KINDS => Object.hasOwn(SLOPPY_WORK_KINDS, kind);
const rates = (spec: SloppyRate, build: SloppyRate, byKind: Record<string, number> = {}, grill: SloppyRate = counts(), review: SloppyRate = counts(), design: SloppyRate = counts()): SloppyRates => ({ byStage: { spec, build, grill, review, design }, byKind });

test('sloppyRates: occurrences over visits per stage, pooled across jobs, never throwing (AC5, AC20)', () => {
  const none = rates(counts(), counts());
  for (const jobs of [null, undefined, [null], 'x', [], [7, 'x', []], {}]) assert.deepEqual(rated(jobs), none, JSON.stringify(jobs));
  assert.deepEqual(Object.keys(rated([]).byStage), ['spec', 'build', 'grill', 'review', 'design']);
  for (const jobs of [null, [null]]) assert.deepEqual(Object.keys(rated(jobs).byStage), ['spec', 'build', 'grill', 'review', 'design'], JSON.stringify(jobs));
  const twice = [{ history: [{ stage: 'review' }], sloppyWork: [untyped(sloppyEntry, 'review-refused'), untyped(sloppyEntry, 'review-refused')] }];
  assert.deepEqual(rated(twice).byStage.review, { occurrences: 2, visits: 1, rate: 2 }, 'a review rate may pass 1 (#241 AC7)');
  for (const sloppyWork of [undefined, null, {}, 'x']) {
    assert.deepEqual(rated([{ history: visits('build'), sloppyWork }]), rates(counts(), counts(0, 1, 0)), JSON.stringify(sloppyWork));
  }
  assert.deepEqual(rated([{ sloppyWork: undefined }]), none);
  assert.deepEqual(rated([{ sloppyWork: [stall()] }]), rates(counts(), counts(1, 0, 0), { 'gate-stall': 1 }));
  const a = { history: [{ stage: 'build' }], sloppyWork: [sloppyEntry('gate-stall', { round: 1, at: 'T' })] };
  const b = { history: [{ stage: 'build' }, { stage: 'build' }, { stage: 'build' }], sloppyWork: [] };
  assert.deepEqual(rated([a, b]).byStage.build, { occurrences: 1, visits: 4, rate: 0.25 });
  const hostile = [{ get history() { throw new Error('boom'); } }];
  assert.deepEqual(rated(hostile), none);
});

test('sloppyRates: every kind round-trips through sloppyEntry to one occurrence of its stage (AC6)', () => {
  for (const kind of Object.keys(SLOPPY_WORK_KINDS)) {
    assert.ok(isSloppyKind(kind), kind);
    const { stage } = SLOPPY_WORK_KINDS[kind];
    for (const entry of [sloppyEntry(kind, { round: 1, at: 'T', detail: 'AC1' }), untyped(sloppyEntry, kind)]) {
      const r = rated([{ history: [{ stage, at: 'T' }], sloppyWork: [entry] }]);
      assert.deepEqual(r.byStage[stage], { occurrences: 1, visits: 1, rate: 1 }, kind);
      assert.deepEqual(r.byKind, { [kind]: 1 }, kind);
    }
  }
});

test('sloppyRates: one missing citation at two gates and a stall counts three times (AC19)', () => {
  const p = { rule: 'cited-file-missing', message: 'm', criterion: 'AC1' };
  const found = [...detectedSloppy('build-note', { problems: [p] }), ...detectedSloppy('build-note', { problems: [p] }), ...detectedSloppy('gate', { rule: 'stall' })];
  const entries = found.map((f) => sloppyEntry(f.kind, { round: 1, at: 'T', detail: f.detail }));
  assert.deepEqual(entries.map((e) => e.kind), ['cited-file-missing', 'cited-file-missing', 'gate-stall']);
  const r = rated([{ history: visits('build', 'build'), sloppyWork: entries }]);
  assert.deepEqual(r.byStage.build, { occurrences: 3, visits: 2, rate: 1.5 });
  assert.deepEqual(r.byKind, { 'cited-file-missing': 2, 'gate-stall': 1 });
});

// The Boundary probes table of job 240: what sloppyRates counts (S1, S3) and what sloppyEntry keeps as detail (S2).
const RATE_PROBES: [string, unknown, SloppyRates][] = [
  ['S1 missing: no sloppyWork key', [{ history: visits('build') }], rates(counts(), counts(0, 1, 0))],
  ['S1 missing: sloppyWork undefined', [{ history: visits('build'), sloppyWork: undefined }], rates(counts(), counts(0, 1, 0))],
  ['S1 twice', [{ history: visits('build', 'build'), sloppyWork: [stall(), stall()] }], rates(counts(), counts(2, 2, 1), { 'gate-stall': 2 })],
  ['S1 stray: an object', [{ history: visits('build'), sloppyWork: {} }], rates(counts(), counts(0, 1, 0))],
  ['S1 stray: null', [{ history: visits('build'), sloppyWork: null }], rates(counts(), counts(0, 1, 0))],
  ['S1 stray: not entries', [{ history: visits('build'), sloppyWork: [null, 7, 'gate-stall', ['gate-stall']] }], rates(counts(), counts(0, 1, 0))],
  ['S1 stray: extra key, no round or at', [{ history: visits('build'), sloppyWork: [{ kind: 'gate-stall', stage: 'build', note: 'x' }] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['kind any: criterion-not-met', [{ history: visits('build'), sloppyWork: [stall({ kind: 'criterion-not-met' })] }], rates(counts(), counts(0, 1, 0))],
  ['kind any: constructor', [{ history: visits('build'), sloppyWork: [stall({ kind: 'constructor' })] }], rates(counts(), counts(0, 1, 0))],
  ['kind any: toString (beyond the spec)', [{ history: visits('build'), sloppyWork: [stall({ kind: 'toString' })] }], rates(counts(), counts(0, 1, 0))],
  ['kind any: __proto__',[{ history: visits('build'), sloppyWork: [stall({ kind: '__proto__' })] }], rates(counts(), counts(0, 1, 0))],
  ['stage any: recharged to spec', [{ history: visits('build'), sloppyWork: [stall({ stage: 'spec' })] }], rates(counts(1, 0, 0), counts(0, 1, 0), { 'gate-stall': 1 })],
  ['stage any: gate', [{ history: visits('build'), sloppyWork: [stall({ stage: 'gate' })] }], rates(counts(), counts(0, 1, 0))],
  ['stage any: constructor', [{ history: visits('build'), sloppyWork: [stall({ stage: 'constructor' })] }], rates(counts(), counts(0, 1, 0))],
  ['round=0', [{ history: visits('build'), sloppyWork: [stall({ round: 0 })] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['round=max', [{ history: visits('build'), sloppyWork: [stall({ round: Number.MAX_SAFE_INTEGER })] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['at any', [{ history: visits('build'), sloppyWork: [stall({ at: 'not a date' })] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['S3 missing: no history', [{ sloppyWork: [stall()] }], rates(counts(), counts(1, 0, 0), { 'gate-stall': 1 })],
  ['S3 twice', [{ history: visits('spec', 'spec'), sloppyWork: [] }], rates(counts(0, 2, 0), counts())],
  ['S3 stray: not visits', [{ history: [null, 'spec', { stage: 7 }] }], rates(counts(), counts())],
  ['S3 stray: an object', [{ history: {} }], rates(counts(), counts())],
  ['visited any: grill', [{ history: visits('grill') }], rates(counts(), counts(), {}, counts(0, 1, 0))],
  ['visited any: build', [{ history: visits('build') }], rates(counts(), counts(0, 1, 0))],
  ['when any', [{ history: [{ stage: 'build', at: 'garbage' }] }], rates(counts(), counts(0, 1, 0))],
  ['rate edge: 1 in 1', [{ history: visits('build'), sloppyWork: [stall()] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['rate edge: 0 in 0', [{}], rates(counts(), counts())],
  ['rate past: 2 in 1', [{ history: visits('build'), sloppyWork: [stall(), stall()] }], rates(counts(), counts(2, 1, 2), { 'gate-stall': 2 })],
  ['rate past: 3 in 0', [{ sloppyWork: [stall(), stall(), stall()] }], rates(counts(), counts(3, 0, 0), { 'gate-stall': 3 })],
  ['stage any: pooled across jobs', [
    { history: visits('build'), sloppyWork: [stall()] }, { history: visits('build', 'build', 'build'), sloppyWork: [] },
  ], rates(counts(), counts(1, 4, 0.25), { 'gate-stall': 1 })],
];

test('sloppyRates: every S1 and S3 row of the Boundary probes', () => {
  for (const [probe, jobs, want] of RATE_PROBES) assert.deepEqual(rated(jobs), want, probe);
  for (const [kind, { stage }] of Object.entries(SLOPPY_WORK_KINDS)) {
    const r = rated([{ sloppyWork: [{ kind, stage, round: 1, at: 'T' }] }]);
    assert.deepEqual([r.byStage[stage]?.occurrences, r.byKind], [1, { [kind]: 1 }], `kind any: ${kind}`);
  }
});

test('sloppyEntry: every S2 row of the Boundary probes', () => {
  const backslash = String.fromCharCode(92);
  const entry = (detail: unknown): SloppyEntry => sloppyEntry('gate-stall', { round: 1, at: 'T', detail });
  const kept = (detail: string): Record<string, unknown> => ({ kind: 'gate-stall', stage: 'build', round: 1, at: 'T', detail });
  const dropped = { kind: 'gate-stall', stage: 'build', round: 1, at: 'T' };
  assert.deepEqual(sloppyEntry('gate-stall', { round: 1, at: 'T' }), dropped, 'S2 missing');
  for (const detail of [`AC1 at C:${backslash}x.js`, 'see /home/u/x.js', 'AC1\nAC2', 'AC1\rAC2', '', 7, 'a'.repeat(81), 'AC1 `x`', null]) {
    assert.deepEqual(entry(detail), dropped, JSON.stringify(detail));
  }
  for (const detail of ['a'.repeat(80), 'spec round 2', 'code, security', 'L10, L14', 'AC1']) assert.deepEqual(entry(detail), kept(detail), detail);
  const p = { rule: 'cited-file-missing', message: 'm', criterion: 'AC1' };
  const twice = detectedSloppy('build-note', { problems: [p, { ...p, message: 'n' }] }).map((f) => sloppyEntry(f.kind, { round: 1, at: 'T', detail: f.detail }));
  assert.deepEqual(twice, [{ ...kept('AC1'), kind: 'cited-file-missing' }, { ...kept('AC1'), kind: 'cited-file-missing' }], 'S2 twice');
});

test('computeStats adds sloppyWork, the per-stage sloppy-work rate, beside its other keys (AC7)', () => {
  const jobs = [{ stage: 'build', history: visits('spec', 'build'), sloppyWork: [stall(), sloppyEntry('spec-unchanged', { round: 1, at: 'T' })] }];
  assert.deepEqual(computeStats(jobs).sloppyWork, sloppyRates(jobs));
  assert.deepEqual(computeStats([]).sloppyWork, rates(counts(), counts()));
});

// ---------------------------------------------------------------- sloppy work by month and for the retro (#242)

const E = (kind: string): SloppyEntry => sloppyEntry(kind, { round: 1, at: 'T' });
const noMonths = { months: [], undated: 0, dropped: 0 };
const MONTH_J1 = { createdAt: '2026-10-05T10:00:00.000Z', history: visits('spec', 'build'), sloppyWork: [E('spec-unchanged')] };
const MONTH_J2 = { createdAt: '2026-12-31T23:30:00.000Z', history: visits('build', 'build'), sloppyWork: [E('gate-stall'), E('no-evidence')] };
const MONTH_J3 = { createdAt: 'garbage', history: visits('build'), sloppyWork: [E('gate-stall')] };
const monthNames = (r: { months: { month: string }[] }): string[] => r.months.map((m) => m.month);
// Adds the stage counts and byKind of several sloppyRates-shaped results, as one pooled result would hold them.
const summed = (parts: readonly SloppyRates[]): SloppyRates => {
  const total = rates(counts(), counts());
  for (const p of parts) {
    for (const [stage, s] of Object.entries(p.byStage)) {
      const row = total.byStage[stage];
      assert.ok(row, stage);
      row.occurrences += s.occurrences;
      row.visits += s.visits;
    }
    for (const [kind, n] of Object.entries(p.byKind)) total.byKind[kind] = (total.byKind[kind] ?? 0) + n;
  }
  for (const s of Object.values(total.byStage)) s.rate = s.visits > 0 ? s.occurrences / s.visits : 0;
  return total;
};

test('sloppyRatesByMonth: each UTC month of job creation, without gaps, with undated jobs left out (#242 AC1)', () => {
  assert.equal(SLOPPY_MONTHS_MAX, 24);
  const r = sloppyRatesByMonth([MONTH_J1, MONTH_J2, MONTH_J3]);
  assert.deepEqual(r, {
    months: [
      { month: '2026-10', jobs: 1, ...rates(counts(1, 1, 1), counts(0, 1, 0), { 'spec-unchanged': 1 }) },
      { month: '2026-11', jobs: 0, ...rates(counts(), counts()) },
      { month: '2026-12', jobs: 1, ...rates(counts(), counts(2, 2, 1), { 'gate-stall': 1, 'no-evidence': 1 }) },
    ],
    undated: 1,
    dropped: 0,
  });
  for (const m of r.months) assert.deepEqual(Object.keys(m), ['month', 'jobs', 'byStage', 'byKind'], m.month);
  assert.deepEqual(sloppyRatesByMonth([MONTH_J1, MONTH_J1]), {
    months: [{ month: '2026-10', jobs: 2, ...rates(counts(2, 2, 1), counts(0, 2, 0), { 'spec-unchanged': 2 }) }],
    undated: 0,
    dropped: 0,
  });
});

test('sloppyRatesByMonth: the months plus the undated or dropped jobs add up to the pooled rate (#242 AC2)', () => {
  const r = sloppyRatesByMonth([MONTH_J1, MONTH_J2, MONTH_J3]);
  const pooled = sloppyRates([MONTH_J1, MONTH_J2, MONTH_J3]);
  assert.deepEqual(summed([...r.months, sloppyRates([MONTH_J3])]), pooled);
  assert.deepEqual([pooled.byStage.spec?.occurrences, pooled.byStage.spec?.visits, pooled.byStage.build?.occurrences, pooled.byStage.build?.visits], [1, 1, 3, 4]);
  assert.deepEqual(pooled.byKind, { 'spec-unchanged': 1, 'gate-stall': 2, 'no-evidence': 1 });
  const old = { createdAt: '2024-12-15T00:00:00.000Z', history: visits('spec', 'build'), sloppyWork: [E('no-evidence')] };
  const recent = { createdAt: '2026-12-01T00:00:00.000Z', history: visits('build'), sloppyWork: [E('gate-stall')] };
  const w = sloppyRatesByMonth([old, recent]);
  assert.equal(w.dropped, 1);
  assert.deepEqual(summed([...w.months, sloppyRates([old])]), sloppyRates([old, recent]));
});

test('sloppyRatesByMonth: the month is cut in UTC whatever the machine time zone (#242 AC3)', () => {
  const late = { createdAt: '2026-11-30T23:30:00.000Z' };
  const run = () => [monthNames(sloppyRatesByMonth([MONTH_J2])), monthNames(sloppyRatesByMonth([late])), sloppyRatesByMonth([MONTH_J1, MONTH_J2, late])];
  const want = run();
  assert.deepEqual(want[0], ['2026-12']);
  assert.deepEqual(want[1], ['2026-11']);
  const saved = process.env.TZ;
  try {
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      process.env.TZ = tz;
      assert.deepEqual(run(), want, tz);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test('sloppyRatesByMonth: at most 24 months, ending at the latest job, spelled like a job month (#242 AC4)', () => {
  const at = (createdAt: string): { createdAt: string } => ({ createdAt });
  const far = sloppyRatesByMonth([at('2024-12-15T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')]);
  assert.equal(far.months.length, 24);
  assert.deepEqual([far.months[0]?.month, far.months[23]?.month, far.dropped], ['2025-01', '2026-12', 1]);
  const edge = sloppyRatesByMonth([at('2025-01-15T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')]);
  assert.deepEqual(monthNames(edge), monthNames(far));
  assert.equal(edge.dropped, 0);
  assert.deepEqual(monthNames(sloppyRatesByMonth([at('2026-12-01T00:00:00.000Z')])), ['2026-12']);
  const two = sloppyRatesByMonth([at('2026-12-01T00:00:00.000Z'), at('2026-12-20T00:00:00.000Z')]);
  assert.deepEqual(two.months.map((m) => [m.month, m.jobs]), [['2026-12', 2]]);
  for (const m of far.months) assert.match(m.month, /^\d{4}-\d{2}$/);
  const low = sloppyRatesByMonth([at('0000-01-01T00:00:00.000Z'), at('0000-03-01T00:00:00.000Z')]);
  assert.deepEqual(low.months.map((m) => [m.month, m.jobs]), [['0000-01', 1], ['0000-02', 0], ['0000-03', 1]]);
  const high = sloppyRatesByMonth([at('9999-12-01T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')]);
  assert.equal(high.months.length, 24);
  assert.deepEqual([high.months[0]?.month, high.months[23]?.month, high.dropped], ['9998-01', '9999-12', 1]);
  for (const m of high.months) assert.equal(m.jobs, m.month === '9999-12' ? 1 : 0, m.month);
});

test('sloppyRatesByMonth: the whole job counts in its creation month, not when its visits happened (#242 AC5)', () => {
  const job = {
    createdAt: '2026-11-30T23:00:00.000Z',
    history: [{ stage: 'build', at: '2026-12-01T09:00:00.000Z' }],
    sloppyWork: [sloppyEntry('gate-stall', { round: 1, at: '2026-12-01T10:00:00.000Z' })],
  };
  const r = sloppyRatesByMonth([job]);
  assert.deepEqual(monthNames(r), ['2026-11']);
  assert.deepEqual(r.months[0]?.byStage.build, counts(1, 1, 1));
});

test('sloppyRatesByMonth: createdAt gives a month only when it is its own toISOString (#242 AC6)', () => {
  const T = '2026-10-01T00:00:00.000Z';
  const boom = () => { throw new Error('x'); };
  for (const job of [
    { createdAt: T, get history() { return boom(); } },
    { createdAt: T, get sloppyWork() { return boom(); } },
    { get createdAt() { return boom(); } },
    { createdAt: 'garbage', get sloppyWork() { return boom(); } },
  ]) {
    assert.deepEqual(sloppyRatesByMonth([MONTH_J1, job]), noMonths, Object.keys(Object.getOwnPropertyDescriptors(job)).join());
  }
  const undated = [
    {}, { createdAt: undefined }, { createdAt: null }, { createdAt: 7 }, { createdAt: new String('2026-12-01T00:00:00.000Z') },
    ...['', 'garbage', '2026-13-01T00:00:00.000Z', ' 2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z\n',
      '2026-12-01T00:00:00Z', '2026-12-01T01:00:00.000+01:00', '2026-02-30T00:00:00.000Z', '2026-12-31T24:00:00.000Z',
      '2026-12-01T00:00:00.000z', '+010000-01-01T00:00:00.000Z', '-000001-01-01T00:00:00.000Z'].map((createdAt) => ({ createdAt })),
  ];
  for (const job of undated) {
    const withHistory = { ...job, history: visits('build'), sloppyWork: [stall()] };
    assert.deepEqual(sloppyRatesByMonth([withHistory]), { months: [], undated: 1, dropped: 0 }, JSON.stringify(job.createdAt));
    // A createdAt of the wrong type is refused by Job, so computeStats is called unchecked.
    assert.equal(dig(untyped(computeStats, [withHistory]), 'sloppyWork', 'byStage', 'build', 'occurrences'), 1, 'an undated job still counts in the pooled rate');
  }
  assert.deepEqual(monthNames(sloppyRatesByMonth([{ createdAt: '2026-12-01T00:00:00.000Z' }])), ['2026-12']);
  assert.deepEqual(monthNames(sloppyRatesByMonth([{ createdAt: '0000-01-01T00:00:00.000Z' }])), ['0000-01']);
});

test('sloppyRatesByMonth: never throws and counts only plain jobs (#242 AC7)', () => {
  for (const jobs of [null, undefined, 'x', {}, [], [null], [7, 'x', []]]) assert.deepEqual(sloppyRatesByMonth(jobs), noMonths, JSON.stringify(jobs));
  for (const sloppyWork of [undefined, null, {}, [null, 'gate-stall']]) {
    const r = sloppyRatesByMonth([{ createdAt: '2026-12-01T00:00:00.000Z', history: visits('build'), sloppyWork }]);
    assert.deepEqual(r.months, [{ month: '2026-12', jobs: 1, ...rates(counts(), counts(0, 1, 0)) }], JSON.stringify(sloppyWork));
  }
  // Node strips the parameter's type to spaces, so whitespace may follow the name.
  assert.match(sloppyRatesByMonth.toString(), /^function sloppyRatesByMonth\(jobs\s*\)\s*\{/);
});

test('computeStats adds sloppyWorkByMonth beside an unchanged sloppyWork (#242 AC8)', () => {
  const jobs = [MONTH_J1, MONTH_J2, MONTH_J3];
  assert.deepEqual(computeStats(jobs).sloppyWorkByMonth, sloppyRatesByMonth(jobs));
  assert.deepEqual(computeStats(jobs).sloppyWork, sloppyRates(jobs));
  assert.deepEqual(computeStats([]).sloppyWorkByMonth, noMonths);
});

test('sloppyTally: one row per table kind, in table order, counting what sloppyRates counts (#242 AC9)', () => {
  const job = {
    sloppyWork: [E('no-evidence'), E('spec-unchanged'), E('no-evidence'), { kind: 'constructor', stage: 'build' }, { kind: '__proto__', stage: 'build' },
      { kind: 'gate-stall' }, null, 'gate-stall', { kind: 'gate-stall', stage: 'spec' }],
  };
  const tally = sloppyTally(job);
  assert.deepEqual(tally, [
    { kind: 'spec-unchanged', stage: 'spec', count: 1 },
    { kind: 'gate-stall', stage: 'build', count: 1 },
    { kind: 'no-evidence', stage: 'build', count: 2 },
  ]);
  const pooled = Object.values(sloppyRates([job]).byKind).reduce((a, b) => a + b, 0);
  assert.equal(tally.reduce((n, row) => n + row.count, 0), pooled);
  assert.equal(pooled, 4);
});

test('sloppyTally: never throws and takes the job whole (#242 AC10)', () => {
  for (const job of [null, undefined, [null], {}, 7, ...[undefined, null, {}, 'x'].map((sloppyWork) => ({ sloppyWork }))]) {
    assert.deepEqual(sloppyTally(job), [], JSON.stringify(job));
  }
  assert.deepEqual(sloppyTally({ get sloppyWork() { throw new Error('x'); } }), []);
  // Node strips the parameter's type to spaces, so whitespace may follow the name.
  assert.match(sloppyTally.toString(), /^function sloppyTally\(job\s*\)\s*\{/);
});

test('learnOnFinish: mistakes or sloppy work owe a retro; a clean merged job is sampled (#242 AC11)', () => {
  const cases: [Record<string, unknown>, string, unknown, string][] = [
    [{ mistakes: [{}] }, 'rejected', 0, 'pending'],
    [{ mistakes: [], sloppyWork: [stall()] }, 'rejected', 0, 'pending'],
    [{ mistakes: [], sloppyWork: [stall()] }, 'split', 0, 'pending'],
    [{ mistakes: [], sloppyWork: [{ kind: 'constructor', stage: 'build' }] }, 'rejected', 0, 'none'],
    [{ mistakes: [], sloppyWork: [] }, 'merged', 1, 'pending'],
    [{ mistakes: [], sloppyWork: [] }, 'merged', 0, 'none'],
    [{ mistakes: [] }, 'rejected', 1, 'none'],
    [{}, 'merged', 'x', 'none'],
    [{}, 'merged', NaN, 'none'],
    [{}, 'merged', undefined, 'none'],
  ];
  // A rate that is not a number is refused by the types, so the rows are run unchecked.
  for (const [job, stage, rate, want] of cases) assert.equal(untyped(learnOnFinish, { id: 'j', ...job }, stage, rate), want, `${JSON.stringify(job)} ${stage} ${rate}`);
  assert.equal(learnOnFinish(null, 'merged', 1), 'none');
  assert.equal(learnOnFinish([null], 'merged', 1), 'none');
  // Today's rule in transition(), for jobs with no sloppy work.
  const before = (job: { id: string; mistakes?: unknown[] }, stage: string, rate: number): string => ((job.mistakes || []).length || (stage === 'merged' && sampled(job.id, rate)) ? 'pending' : 'none');
  for (const id of ['j', 'a-job', '242-x']) {
    for (const mistakes of [undefined, [], [{}], [{}, {}]]) {
      for (const sloppyWork of [undefined, []]) {
        for (const stage of ['merged', 'rejected', 'split']) {
          for (const rate of [0, 1]) {
            const job = { id, ...(mistakes ? { mistakes } : {}), ...(sloppyWork ? { sloppyWork } : {}) };
            assert.equal(learnOnFinish(job, stage, rate), before(job, stage, rate), `${JSON.stringify(job)} ${stage} ${rate}`);
          }
        }
      }
    }
  }
});

test('retroReason: names the mistakes and the sloppy work by kind, stage and count only (#242 AC12)', () => {
  const sloppy = [E('no-evidence'), E('no-evidence'), E('spec-unchanged')];
  assert.equal(retroReason({ mistakes: [{}, {}], sloppyWork: sloppy }),
    'it made 2 mistake(s) along the way, and handed on 3 piece(s) of sloppy work: spec-unchanged (spec) x1, no-evidence (build) x2');
  assert.equal(retroReason({ mistakes: [], sloppyWork: sloppy }),
    'it handed on 3 piece(s) of sloppy work along the way: spec-unchanged (spec) x1, no-evidence (build) x2');
  assert.equal(retroReason({ mistakes: [{}, {}] }), 'it made 2 mistake(s) along the way');
  assert.equal(retroReason({ mistakes: [{}], sloppyWork: [{ kind: 'nope', stage: 'build' }] }), 'it made 1 mistake(s) along the way');
  for (const job of [{ mistakes: [] }, {}, null, [null]]) assert.equal(retroReason(job), 'it was picked for a routine retro', JSON.stringify(job));
  const detailed = { mistakes: [], sloppyWork: [{ kind: 'no-evidence', stage: 'build', round: 7, at: '2026-12-01T10:00:00.000Z', detail: 'AC9' }] };
  const text = retroReason(detailed);
  assert.equal(text, 'it handed on 1 piece(s) of sloppy work along the way: no-evidence (build) x1');
  for (const leak of ['AC9', '2026', 'round']) assert.ok(!text.includes(leak), leak);
});

test('unbackedRunClaims and its run-claims source run in linear time (#243 AC13)', () => {
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const call = (text: string, checks: unknown = RUN_CHECKS, document: string = 'build-note') => (): unknown => unbackedRunClaims({ document, text, checks });
  const growing = (size: number): string => {
    let s = 'ran ';
    for (let n = 1; s.length < size; n++) s += `${'`'.repeat(n)}x`;
    return s;
  };
  const shapes: Record<string, (size: number) => () => unknown> = {
    g1: (size) => call(growing(size)),
    g2: (size) => call(fill('ran `npm x` ', size)),
    g3: (size) => call(`${fill('not ', size)}ran \`node x.js\``),
    g4: (size) => call(fill('1 ', size)),
    g5: (size) => call(fill('exit ', size)),
    g6: (size) => call(fill('printed ', size)),
    g7: (size) => call(fill('12 of ', size)),
    g8: (size) => call(fill('<!--', size)),
    g9: (size) => call(fill('<!-- --> ', size)),
    g10: (size) => call(fill('- ran `node x.js`\n', size)),
    g11: (size) => call(fill('```\nran `node x.js`\n', size)),
    g12: (size) => call(`## What I checked\n${fill('The tests passed.\n', size)}`, RUN_CHECKS, 'review'),
    g14: (size) => call(fill('Ran `node x.js`\n', size), []),
    g15: (size) => call(`${fill('Ran `node x.js`\n', size)}exit code 0`, []),
    g16: (size) => call(`${fill('if ', size)}\`node x.js\` fails`),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(label, make);
  assert.equal(claimsIn(fill('Ran `node x.js`\n', 1000), []).length, 63);
  assert.deepEqual(claimsIn(`${fill('Ran `node x.js`\n', 1000)}exit code 0`, []), []);
  for (let t = 0; t < 8; t++) assertLinear(`g13 tail ${t}`, (size) => call(`Ran \`node x.js\` ${hostileTails(size)[t]}`));
  assertLinear('run-claims source', (size) => {
    const claims = Array.from({ length: size }, (_, i) => ({ line: i + 1, kind: 'command' }));
    return () => detectedSloppy('run-claims', { document: 'build-note', claims });
  });
});

test('detectedSloppy run-claims: one entry per file, counting the claims and listing their lines (#243 AC15)', () => {
  const at = (...lines: number[]): { line: number; kind: string }[] => lines.map((line) => ({ line, kind: 'command' }));
  const note = (claims: unknown): DetectedSloppy[] => detectedSloppy('run-claims', { document: 'build-note', claims });
  const review = (reviewer: unknown, claims: unknown): DetectedSloppy[] => detectedSloppy('run-claims', { document: 'review', reviewer, claims });
  assert.deepEqual(note(at(6)), [{ kind: 'run-claim-unbacked', detail: '1 claim, line 6' }]);
  assert.deepEqual(note(at(4, 9, 4)), [{ kind: 'run-claim-unbacked', detail: '3 claims, lines 4, 9, 4' }]);
  assert.deepEqual(review('code', at(4)), [{ kind: 'review-run-claim-unbacked', detail: 'code: 1 claim, line 4' }]);
  const twenty = at(...Array.from({ length: 20 }, (_, i) => 1000 + i));
  assert.deepEqual(review('code', twenty), [{ kind: 'review-run-claim-unbacked', detail: 'code: 20 claims' }]);
  assert.deepEqual(note(twenty), [{ kind: 'run-claim-unbacked', detail: '20 claims' }]);
  for (const reviewer of ['x'.repeat(75), 'a/b', 7, '', undefined]) {
    assert.deepEqual(review(reviewer, at(4)), [{ kind: 'review-run-claim-unbacked', detail: '1 claim, line 4' }], String(reviewer));
  }
  assert.deepEqual(detectedSloppy('run-claims', { document: 'build-note', reviewer: 'code', claims: at(4) }), [{ kind: 'run-claim-unbacked', detail: '1 claim, line 4' }]);
  for (const claims of [[], [null], [{ line: 0, kind: 'command' }], [{ line: 1.5, kind: 'tests' }], [{ line: 1, kind: 'other' }], 'x', undefined, [{ rule: 'gate-stall' }]]) {
    assert.deepEqual(note(claims), [], JSON.stringify(claims));
  }
  assert.deepEqual(note([7, { line: 2, kind: 'tests' }]), [{ kind: 'run-claim-unbacked', detail: '1 claim, line 2' }]);
  const throwing = { document: 'build-note', get claims() { throw new Error('boom'); } };
  for (const facts of [null, [null], 'x', { document: 'spec', claims: at(1) }, { claims: at(1) }, { document: 'constructor', claims: at(1) }, throwing]) {
    assert.deepEqual(detectedSloppy('run-claims', facts), [], String(dig(facts, 'document') ?? facts));
  }
  for (const [found] of [note(at(6)), review('code', at(4)), note(twenty)]) {
    assert.ok(found);
    const entry = sloppyEntry(found.kind, { round: 1, at: 'T', detail: found.detail });
    assert.deepEqual([entry.kind, entry.detail], [found.kind, found.detail]);
  }
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'run-claim-unbacked' }, { rule: 'review-run-claim-unbacked' }] }), []);
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['run-claim-unbacked'] }), []);
});

test('a reworded stall is recorded as spec-reworded sloppy work, in the spec loop only (#246 AC9)', () => {
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['reworded'], specRound: 2 }), [{ kind: 'spec-reworded', detail: 'spec round 2' }]);
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['repeated', 'reworded', 'same-failure'], specRound: 3 }),
    ['spec-repeated', 'spec-reworded', 'spec-same-failure'].map((kind) => ({ kind, detail: 'spec round 3' })));
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['reworded'], failed: ['code'] }), []);
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'spec-reworded' }] }), []);
});
