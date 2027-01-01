// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the gate's check of a data change
// proven only by unit tests (#712), kept out of evaluate.mts, which is at its size limit; cited-layers.mts reaches it.
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  decideRealServices,
  mergeConfig,
} from '../../factory/lib/core.mts';

/**
 * The signal the gate gives for a fixture's `realServices`, as decideRealServices decides it under the fixture's
 * services.mode, services.paths, testPlan.paths and journeyTests laid over `cfg`: one `data-change-unit-only` signal, a
 * flag or under block a block, when the verdict is unit-only.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture without `realServices`, and for any other verdict; never changes the fixture.
 */
export function realServicesSignals(fixture: Fixture, cfg: Config): Signal[] {
  const r = fixture.realServices;
  if (!r) return [];
  const servicesCfg = mergeConfig(cfg, { journeyTests: r.journeyTests ?? [], testPlan: { paths: r.testPaths ?? {} }, services: { mode: r.mode ?? 'flag', paths: r.paths ?? [] } });
  const decision = decideRealServices({ changed: r.changed, note: r.note }, servicesCfg);
  return decision.verdict === 'unit-only' ? [{ probe: 'gate', outcome: decision.pass ? 'flag' : 'block', rule: 'data-change-unit-only' }] : [];
}
