// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the flag for a check marked fast
// that took more than fastCheckMs (#718), which checks.mjs prints and the gate writes under "Fast checks".
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import { decideSlowFastChecks } from '../../factory/lib/core.mts';

/**
 * The signals the gate gives for a fixture's `slowFastCheck`, as decideSlowFastChecks decides them under the fixture's
 * `checks` and `fastCheckMs`: one `slow-fast-check` flag per run of a check marked fast over the limit. It never blocks.
 * Requires: fixture is a bench fixture.
 * Ensures: [] for a fixture without `slowFastCheck`, and when no check marked fast went over; never changes the fixture.
 */
export function fastCheckSignals(fixture: Fixture): Signal[] {
  const s = fixture.slowFastCheck;
  if (!s) return [];
  const cfg = { checks: s.checks, ...(s.fastCheckMs !== undefined && { fastCheckMs: s.fastCheckMs }) };
  return decideSlowFastChecks(s.results, cfg).slow.map((): Signal => ({ probe: 'gate', outcome: 'flag', rule: 'slow-fast-check' }));
}
