// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the flags for slow checks and
// ignored baselines (#390), which the gate writes under "## Check timing" (moved out of evaluate.mts, #726).
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import { renderCheckPace } from '../../factory/lib/core.mts';

/**
 * The signals the gate gives for a fixture's `checkPace`: one flag per line renderCheckPace writes under "## Check
 * timing", `baseline-ignored` for a line that says so and `slow-check` for any other. It never blocks.
 * Requires: fixture is a bench fixture.
 * Ensures: [] for a fixture without `checkPace`, and when no line is written; never changes the fixture.
 */
export function checkPaceSignals(fixture: Fixture): Signal[] {
  return renderCheckPace(fixture.checkPace).split('\n').filter((l) => l.startsWith('- '))
    .map((line): Signal => ({ probe: 'gate', outcome: 'flag', rule: line.includes(': baseline ignored,') ? 'baseline-ignored' : 'slow-check' }));
}
