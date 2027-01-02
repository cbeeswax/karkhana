// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the mutation check (#487) and the
// new-tests check (#695), as the gate decides them from runs a fixture carries as data (moved out of evaluate.mts, #724).
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  decideMutants,
  decideNewTests,
  mergeConfig,
  mutationPlan,
  newTestsPlan,
  readTestResults,
} from '../../factory/lib/core.mts';

/**
 * The signals the gate gives for a fixture's `mutation` and `newTests`, in that order. The mutation check: the fixture
 * carries each mutant's test run as data ('killed' or 'survived', in mutantsOf's order) and the unmutated run's exit
 * code; a survivor flags, or blocks in block mode. New tests that pass without the change: the fixture carries, per test
 * file, the output of the base's own copy run on the base code (`base`, for a modified file) and of the branch's copy
 * laid over it (`laid`), read for per-test results as the gate reads them; a listed test flags, or blocks in block mode.
 * Requires: cfg is the bench's config for the fixture.
 * Ensures: [] for a fixture with neither; at most one `mutant-survived` and one `new-test-passes-on-base`; never changes the fixture.
 */
export function testRunSignals(fixture: Fixture, cfg: Config): Signal[] {
  const signals: Signal[] = [];
  if (fixture.mutation) {
    const { mode = 'flag', minRisk = 'low', outcomes = [], baseline = 0 } = fixture.mutation;
    const mcfg = mergeConfig(cfg, { regression: { cmd: 'node --test {files}' }, mutation: { mode, minRisk, max: 5 } });
    const plan = mutationPlan({ risk: fixture.job.risk, diff: fixture.diff, nameStatus: fixture.nameStatus }, mcfg);
    const decision = decideMutants({ plan, baseline, results: outcomes.map((outcome) => ({ outcome })) });
    if (decision.survived.length) signals.push({ probe: 'gate', outcome: decision.pass ? 'flag' : 'block', rule: 'mutant-survived' });
  }
  if (fixture.newTests) {
    const { mode = 'flag', cmd = 'node --test {files}', runs = {} } = fixture.newTests;
    const plan = newTestsPlan({ type: fixture.job.type, nameStatus: fixture.nameStatus }, mergeConfig(cfg, { regression: { cmd }, newTests: { mode } }));
    const read = (out: string | undefined) => (out === undefined ? null : readTestResults({ out }));
    const results = plan.files.map((f) => ({ file: f.file, base: read(runs[f.file]?.base), laid: read(runs[f.file]?.laid) }));
    const decision = decideNewTests({ plan, runs: results, baseRef: 'main', baseSha: null });
    if (decision.listed.length) signals.push({ probe: 'gate', outcome: decision.pass ? 'flag' : 'block', rule: 'new-test-passes-on-base' });
  }
  return signals;
}
