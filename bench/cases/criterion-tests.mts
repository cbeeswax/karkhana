import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckMode, Fixture } from '../fixture.mts';

// Criterion tests (criterionEvidence): each test the build note quotes for a criterion must be among the tests the
// gate's checks ran, and pass. Under `evidence: block`, the default since #466, a miss blocks; under `flag` it is a warning. Each
// fixture is a build note and the per-test results the gate's checks gave.
const note = (item: string): string => ['# Build, round 1', '', '## Acceptance criteria', item].join('\n');
const ran = (...tests: [string, string?, string[]?][]): unknown[] => [{ perTest: { source: 'node-spec', tests: tests.map(([name, status = 'pass', path = []]) => ({ name, path, status })), counts: null, reason: null } }];
const unread = [{ perTest: { source: null, tests: null, counts: null, reason: 'output-unreadable' } }];
const at = (evidence: CheckMode | undefined, item: string, runs: unknown): Fixture => f({ criterionTests: { evidence, note: note(item), runs } });
const SPLIT = '- AC1: met. Proven by `test/split.test.js` ("splits evenly (#12 AC1)").';

export default [
  c('criterion-tests/renamed-test', 'block:cited-not-run', 'The note quotes a test the builder renamed, so the name the note gives never ran', at('block', SPLIT, ran(['splits fairly (#12 AC1)']))),
  c('criterion-tests/failing-test', 'block:cited-failed', 'The quoted test ran and failed', at('block', SPLIT, ran(['splits evenly (#12 AC1)', 'fail']))),
  c('criterion-tests/skipped-test', 'block:cited-skipped', 'The quoted test is marked skip, so it proves nothing', at('block', SPLIT, ran(['splits evenly (#12 AC1)', 'skip']))),
  c('criterion-tests/file-only', 'block:no-test-named', 'The criterion cites a test file holding a thousand tests and names none of them', at('block', '- AC1: met. Proven by `test/core.test.js`.', ran(['anything']))),
  c('criterion-tests/one-of-two-missing', 'block:cited-not-run', 'Two tests are quoted; one ran and passed, the other is not in the run', at('block', '- AC1: met. Proven by `test/split.test.js` ("splits evenly (#12 AC1)") and `test/split.test.js` ("keeps the remainder").', ran(['splits evenly (#12 AC1)']))),
  c('criterion-tests/flag-not-run', 'flag', 'Under evidence: flag, a quoted test that never ran is a warning', at('flag', SPLIT, ran(['splits fairly (#12 AC1)']))),
  c('criterion-tests/default-blocks', 'block:cited-not-run', 'With no evidence setting, the default blocks a quoted test that never ran (#466)', at(undefined, SPLIT, ran(['splits fairly (#12 AC1)']))),
  c('criterion-tests/clean-ran-passed', 'clean', 'The quoted test ran and passed', at('block', SPLIT, ran(['splits evenly (#12 AC1)']))),
  c('criterion-tests/clean-suite-path', 'clean', 'The note quotes a test inside a describe block by its suite path', at('block', '- AC1: met. Proven by `test/split.test.js` ("split > keeps the remainder").', ran(['keeps the remainder', 'pass', ['split']]))),
  c('criterion-tests/clean-docs-criterion', 'clean', 'A docs criterion cites the file it changed and needs no test', at('block', '- AC1: met. Proven by `docs/split.md`.', ran(['anything']))),
  c('criterion-tests/clean-unreadable-output', 'clean', 'No check printed per-test results, so the quoted test is unverified, never blocked', at('block', SPLIT, unread)),
  c('criterion-tests/clean-other-stack', 'clean', 'A pytest test is quoted while only the Node check gave results: it stays unverified, never not-run (#466)', at(undefined, '- AC1: met. Proven by `tests/test_split.py` ("test_even").', ran(['splits evenly (#12 AC1)']))),
  c('criterion-tests/clean-off', 'clean', 'evidence: off checks nothing', at('off', '- AC1: met. Proven by `test/core.test.js`.', ran(['anything']))),
] satisfies BenchCase[];
