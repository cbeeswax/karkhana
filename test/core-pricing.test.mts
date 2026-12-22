// Tests of factory/lib/core/pricing.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  mergeConfig,
  priceRecord,
} from '../factory/lib/core.mts';
import {
  RATES,
  split,
} from './core-shared.mts';
import { dig } from '../factory/lib/core/values.mts';


test('priceRecord prices each token kind, and a missing or invalid rate is unpriced, never 0', () => {
  const pricing = { models: { 'claude-opus-5-5': RATES } };
  const r = split({ input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 3e6, cacheWrite1h: 1e6 });
  assert.deepEqual(priceRecord(r, pricing), { cost: 4 + 20 + 0.2 + 2 * 5 + 8 });
  assert.deepEqual(priceRecord(split({ model: 'other' }), pricing), { cost: null, reason: 'unpriced-model' });
  assert.deepEqual(priceRecord(split({ model: 'constructor' }), pricing), { cost: null, reason: 'unpriced-model' });
  for (const bad of [null, [], 'x', { ...RATES, output: undefined }, { ...RATES, input: -1 }, { ...RATES, cacheRead: NaN }, { ...RATES, cacheWrite1h: '8' }]) {
    assert.deepEqual(priceRecord(split({ input: 1 }), { models: { 'claude-opus-5-5': bad } }), { cost: null, reason: 'unpriced-model' }, JSON.stringify(bad));
  }
  assert.deepEqual(priceRecord(split({ input: 1 }), { models: [] }), { cost: null, reason: 'unpriced-model' });
  assert.deepEqual(priceRecord(split({ input: 1 }), {}), { cost: null, reason: 'unpriced-model' });
  assert.deepEqual(priceRecord({ stage: 'spec', model: 'claude-opus-5-5', tokens: 5 }, pricing), { cost: null, reason: 'legacy' });
  assert.deepEqual(priceRecord({ source: 'legacy', model: 'claude-opus-5-5', tokens: 5 }, pricing), { cost: null, reason: 'legacy' });
});

test('the default pricing prices the published models and leaves haiku unpriced', () => {
  const { pricing } = DEFAULT_CONFIG;
  assert.equal(pricing.asOf, '2026-12-06');
  assert.deepEqual(priceRecord(split({ model: 'claude-sonnet-5-5', output: 1e6 }), pricing), { cost: 10 });
  assert.deepEqual(priceRecord(split({ model: 'claude-fable-5-2', input: 1e6 }), pricing), { cost: 8 });
  assert.equal(priceRecord(split({ model: 'claude-haiku-5-5', input: 1 }), pricing).cost, null);
  assert.deepEqual(dig(mergeConfig(DEFAULT_CONFIG, { pricing: {} }), 'pricing'), pricing, 'an empty project pricing keeps the defaults');
});
