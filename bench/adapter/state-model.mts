// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the state model of a job intake
// marked shared-state (#724), as design-done and the gate decide it. design-done's flag is scored as a count (the
// bench's flag outcome is the gate's) and its block refusal as a block; the gate's check flags, or blocks under block.
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  decideDesignStateModel,
  decideStateModelGate,
  mergeConfig,
  stateModelGateFiles,
} from '../../factory/lib/core.mts';

/**
 * The signals for a fixture's `stateModel`, under its mode laid over `cfg`: design-done's decision on the design
 * (decideDesignStateModel): a `state-model-missing` block when it refuses, a count when it records sloppy work; then,
 * for a fixture with `gate`, the gate's decision (decideStateModelGate) over the record design-done left, the model test
 * read as present or missing: a `state-model-test-missing` flag, or a block under block, when it is missing or untouched.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture without `stateModel`, a job intake did not mark, mode off, a complete design and a present
 * test; never changes the fixture.
 */
export function stateModelSignals(fixture: Fixture, cfg: Config): Signal[] {
  const m = fixture.stateModel;
  if (!m) return [];
  const scfg = mergeConfig(cfg, { stateModel: { mode: m.mode ?? 'flag' } });
  const design = decideDesignStateModel({ surfaces: m.surfaces, design: m.design }, scfg);
  if (design.kind === 'refuse') return [{ probe: 'design', outcome: 'block', rule: 'state-model-missing' }];
  if (design.kind === 'skip') return [];
  const signals: Signal[] = design.sloppy.length ? [{ probe: 'design', outcome: 'count', rule: 'state-model-missing' }] : [];
  const g = m.gate;
  if (!g) return signals;
  const texts = Object.fromEntries(stateModelGateFiles(design.record, scfg, g.merging).map((path) => [path, g.exists ? 'test()' : null]));
  const gate = decideStateModelGate({ record: design.record, texts, changed: g.changed, note: g.note ?? null, merging: g.merging ?? false }, scfg);
  if (gate.record && gate.record.verdict !== 'present') signals.push({ probe: 'gate', outcome: gate.pass ? 'flag' : 'block', rule: 'state-model-test-missing' });
  return signals;
}
