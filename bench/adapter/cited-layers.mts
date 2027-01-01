// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the gate's check that the tests a
// build cites are of the layer the spec's Test plan named (#709), kept out of evaluate.mts, which is at its size limit.
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  decideCitedLayers,
  mergeConfig,
} from '../../factory/lib/core.mts';

/**
 * The signal the gate gives for a fixture's `citedLayers`, as decideCitedLayers decides it under the fixture's
 * testPlan.gate, testPlan.paths and journeyTests laid over `cfg`: one `cited-layer-below-plan` signal, a flag or under
 * block a block, when a criterion is below its plan.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture without `citedLayers`, and when no criterion is below its plan; never changes the fixture.
 */
export function citedLayerSignals(fixture: Fixture, cfg: Config): Signal[] {
  const c = fixture.citedLayers;
  if (!c) return [];
  const layersCfg = mergeConfig(cfg, { journeyTests: c.journeyTests ?? [], testPlan: { gate: c.gate ?? 'flag', paths: c.paths ?? {} } });
  const decision = decideCitedLayers({ record: c.record, note: c.note }, layersCfg);
  return decision.rows.some((r) => r.verdict === 'below-plan') ? [{ probe: 'gate', outcome: decision.pass ? 'flag' : 'block', rule: 'cited-layer-below-plan' }] : [];
}
