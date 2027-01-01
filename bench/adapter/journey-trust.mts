// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the flags for a journey test a job
// adds that sleeps for a fixed time, finds elements by structure or asserts once (#719), which the gate writes under
// "Journey tests".
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  addedJourneyFiles,
  decideJourneyTrust,
  mergeConfig,
} from '../../factory/lib/core.mts';

/**
 * The signals the gate gives for a fixture's `journeyTrust`, as decideJourneyTrust decides them for the journey files its
 * diff adds (addedJourneyFiles over its name-status and journeyTests), each read from the fixture's texts (an added path
 * with no text is unreadable): one flag per finding kind, its rule the sloppy kind without `gate-`. It never blocks.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture without `journeyTrust`, and when no added journey file has a finding; never changes the fixture.
 */
export function journeyTrustSignals(fixture: Fixture, cfg: Config): Signal[] {
  const j = fixture.journeyTrust;
  if (!j) return [];
  const jcfg = mergeConfig(cfg, { journeyTests: fixture.journeyTests ?? [], journeyTrust: { mode: j.mode ?? 'flag' } });
  const texts = Object.fromEntries(addedJourneyFiles(fixture.nameStatus, jcfg).map((path) => [path, Object.hasOwn(j.texts, path) ? j.texts[path] : null]));
  return decideJourneyTrust({ texts }, jcfg).sloppy.map((s): Signal => ({ probe: 'gate', outcome: 'flag', rule: s.kind.replace(/^gate-/, '') }));
}
