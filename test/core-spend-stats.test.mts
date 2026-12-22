// Tests of computeStats, the retro statistics, in factory/lib/core/spend/stats.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_ANSWER_NOTE,
  computeStats,
} from '../factory/lib/core.mts';
import {
  RATES,
  split,
} from './core-shared.mts';
import { emptyBucket } from './core-spend-fixtures.mts';


test('computeStats summarises jobs for a retro', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const s = computeStats([
    { stage: 'merged', mergedBy: 'factory', round: 2, gateFailures: 1, verdicts: { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } } }, history: [{ stage: 'intake', at }, { stage: 'merged', at }] },
    { stage: 'needs-human', round: 1, gateFailures: 0, verdicts: {}, history: [{ stage: 'intake', at }, { stage: 'needs-human', at, note: 'Risk is high' }] },
    { stage: 'spec', history: [{ stage: 'spec', at, note: AUTO_ANSWER_NOTE }, { stage: 'spec', at, note: AUTO_ANSWER_NOTE }] },
  ]);
  assert.equal(s.specEscalationsAvoided, 2);
  assert.equal(computeStats([]).specEscalationsAvoided, 0);
  assert.equal(s.merged, 1);
  assert.equal(s.autoMerged, 1);
  assert.equal(s.reworkRounds, 1);
  assert.deepEqual(s.reviewerFails, { code: 1 });
  assert.deepEqual(s.blockedReasons, { 'Risk is high': 1 });
});

test('computeStats reports usage by job with cost per changed line, the pricing used and its errors', () => {
  const pricing = { source: 'https://example.invalid/pricing', asOf: '2026-12-06', models: { 'claude-opus-5-5': RATES, broken: { input: 1 }, 'a-bad': [] } };
  const s = computeStats([
    { id: 'j1', stage: 'merged', usage: [split({ input: 1e6 })], lastGate: { stats: { files: 1, added: 300, removed: 100 } } },
    { id: 'j2', stage: 'build', usage: [split({ output: 1e6 })] },
    { id: 'j3', stage: 'build', usage: [{ stage: 'spec', model: 'opus', tokens: 5 }], lastGate: { stats: { files: 0, added: 0, removed: 0 } } },
    { id: 'j4', stage: 'build' },
  ], pricing);
  assert.equal(s.merged, 1, 'the non-usage fields are kept');
  assert.equal(s.usage.total.cost, 24);
  assert.deepEqual(Object.keys(s.usage.byJob), ['j1', 'j2', 'j3', 'j4']);
  assert.deepEqual([s.usage.byJob.j1?.changedLines, s.usage.byJob.j1?.costPerChangedLine], [400, 4 / 400]);
  assert.deepEqual([s.usage.byJob.j2?.changedLines, s.usage.byJob.j2?.costPerChangedLine], [null, null]);
  assert.deepEqual([s.usage.byJob.j3?.changedLines, s.usage.byJob.j3?.costPerChangedLine, s.usage.byJob.j3?.legacyTokens], [0, null, 5]);
  assert.deepEqual(s.usage.byJob.j4, { ...emptyBucket(), changedLines: null, costPerChangedLine: null });
  assert.equal(s.costPerChangedLine, 4 / 400, 'only jobs with both a cost and changed lines');
  assert.deepEqual(s.pricing, { source: 'https://example.invalid/pricing', asOf: '2026-12-06' });
  assert.deepEqual(s.pricingErrors, ['a-bad', 'broken']);
  for (const gone of ['tokens', 'cost', 'tokensByStage', 'tokensByModel']) assert.equal(Object.hasOwn(s, gone), false, gone);
});

test('computeStats with no usage, no pricing, or a pricing.models that is not an object', () => {
  const empty = computeStats([{ stage: 'build' }, { stage: 'build', usage: [] }]);
  assert.deepEqual(empty.usage.total, emptyBucket());
  assert.equal(empty.costPerChangedLine, null);
  assert.deepEqual(empty.pricing, { source: null, asOf: null });
  assert.deepEqual(empty.pricingErrors, []);
  for (const models of [[], 'x']) {
    const s = computeStats([{ id: 'j', stage: 'build', usage: [split({ input: 5 })] }], { models });
    assert.equal(s.usage.total.cost, null);
    assert.deepEqual(s.usage.total.unpriced, { 'claude-opus-5-5': 5 });
    assert.deepEqual(s.pricingErrors, ['models']);
  }
});
 // T(0) = '2026-12-01T10:00:00.000Z'
test('computeStats ends with growth and keeps every earlier key in order (E9.12 AC11, #110 AC13)', () => {
  assert.deepEqual(Object.keys(computeStats([])), ['jobs', 'byStage', 'merged', 'rejected', 'autoMerged', 'humanMerged', 'reworkRounds', 'gateFailures', 'reviewerFails',
    'blockedReasons', 'specEscalationsAvoided', 'avgStageMs', 'usage', 'costPerChangedLine', 'pricing', 'pricingErrors', 'passCost', 'sloppyWork', 'sloppyWorkByMonth', 'gapsPerSpecRound', 'growth']);
  assert.deepEqual(computeStats([]).gapsPerSpecRound, { jobs: 0, rounds: 0, byRound: [] });
});
