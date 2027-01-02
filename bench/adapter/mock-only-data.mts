// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the flag for a data change whose
// every cited integration test file holds a mock pattern main's config declares in services.mocks (#721), which the
// gate writes under "Data changes".
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  decideRealServices,
  decideServicesProof,
  mergeConfig,
  servicesProofFiles,
} from '../../factory/lib/core.mts';

/**
 * The signal the gate gives for a fixture's `mockOnlyData`, as decideServicesProof decides it over decideRealServices'
 * verdict under the fixture's services.mode, services.mocks and testPlan.paths laid over `cfg`, with no service
 * declared and the checks passed, each cited file read from the fixture's texts (a path with no text is unreadable):
 * one `data-mock-only` flag when every cited integration test file holds a pattern. It never blocks.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture without `mockOnlyData`, and when the proof is not mock only; never changes the fixture.
 */
export function mockOnlyDataSignals(fixture: Fixture, cfg: Config): Signal[] {
  const m = fixture.mockOnlyData;
  if (!m) return [];
  const mcfg = mergeConfig(cfg, { testPlan: { paths: m.testPaths ?? {} }, services: { mode: m.mode ?? 'flag', mocks: m.mocks ?? [], run: [] } });
  const input = { dataChange: decideRealServices({ changed: m.changed, note: m.note }, mcfg), note: m.note, run: null, checksPassed: true };
  const texts = Object.fromEntries(servicesProofFiles(input, mcfg).map((path) => [path, Object.hasOwn(m.texts, path) ? m.texts[path] : null]));
  return decideServicesProof({ ...input, texts }, mcfg).sloppy.map((s): Signal => ({ probe: 'gate', outcome: 'flag', rule: s.kind.replace(/^gate-/, '') }));
}
