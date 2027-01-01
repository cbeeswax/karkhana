// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the gate's check that the tests a
// build cites are of the layer the spec's Test plan named (#709), kept out of evaluate.mts, which is at its size limit.
// layerSignals is evaluate.mts's one entry to it and to the data change check beside it (#712).
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  decideCitedLayers,
  decidePropertySeen,
  mergeConfig,
} from '../../factory/lib/core.mts';
import { realServicesSignals } from './real-services.mts';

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

/**
 * The signal the gate gives for a fixture's `propertySeen`, as decidePropertySeen decides it under the fixture's
 * testPlan.gate laid over `cfg`: one `property-not-seen` flag when a criterion planned as property is not seen. It never
 * blocks, under any mode.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture without `propertySeen`, and when no criterion is not seen; never changes the fixture.
 */
export function propertySignals(fixture: Fixture, cfg: Config): Signal[] {
  const p = fixture.propertySeen;
  if (!p) return [];
  const decision = decidePropertySeen({ record: p.record, note: p.note, texts: p.texts }, mergeConfig(cfg, { testPlan: { gate: p.gate ?? 'flag' } }));
  return decision.rows.some((r) => r.verdict === 'not-seen') ? [{ probe: 'gate', outcome: 'flag', rule: 'property-not-seen' }] : [];
}

/**
 * The signals of the checks that read the tests a build cites: the cited layers against the plan (citedLayerSignals), a
 * data change proven only by unit tests (realServicesSignals, #712), and a planned property test that imports no
 * property-testing library (propertySignals, #714).
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: their signals in that order; [] for a fixture with none of their keys; never changes the fixture.
 */
export function layerSignals(fixture: Fixture, cfg: Config): Signal[] {
  return [...citedLayerSignals(fixture, cfg), ...realServicesSignals(fixture, cfg), ...propertySignals(fixture, cfg)];
}
