// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the sloppy work spec-done records
// for a spec that cites a source by a bare phrase ("the article") with nothing in its paragraph naming it (#728). It is
// scored as a count, as the trace entry is: the bench's flag outcome is the gate's, and spec-done never blocks on this.
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  mergeConfig,
  unnamedSourcesVerdict,
} from '../../factory/lib/core.mts';

/**
 * The signals spec-done gives for a fixture's `unnamedSource`, as unnamedSourcesVerdict decides them under its mode laid
 * over `cfg`: one `unnamed-source` count (the spec-unnamed-source sloppy work) when any citation names no source. It never blocks.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture without `unnamedSource`, under off, and when every citation is named; never changes the fixture.
 */
export function unnamedSourceSignals(fixture: Fixture, cfg: Config): Signal[] {
  const u = fixture.unnamedSource;
  if (!u) return [];
  const verdict = unnamedSourcesVerdict(u.spec, mergeConfig(cfg, { specSources: { mode: u.mode ?? 'flag' } }));
  return verdict.total ? [{ probe: 'spec', outcome: 'count', rule: 'unnamed-source' }] : [];
}
