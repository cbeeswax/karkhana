import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// The pull request's Evidence section (renderEvidenceSummary), built from the gate's evidence record: every criterion
// not proven by a test that ran and passed, and a regression test that never ran on the base code, is named to the
// human who decides to ship. Each fixture is one evidence-<round>.json as the gate writes it.
const ROW = (id: string, note: string, files: string[], run: string | null = null, tests: unknown[] = []) => ({ id, note, files, byHand: note === 'by-hand' ? 'opened the page and saw it' : null, run, tests });
const PASSED = ROW('AC1', 'proven', ['test/split.test.js'], 'ran-passed', [{ path: 'test/split.test.js', test: 'splits evenly', status: 'passed' }]);
const record = (criteria: unknown[], regression: unknown = null): Fixture => f({ evidenceRecord: { version: 1, round: 1, head: 'a'.repeat(40), base: 'b'.repeat(40), criteria, checks: [], regression } });

export default [
  c('pr-evidence/test-not-run', 'human', 'One criterion quotes a test that never ran: the pull request names it', record([PASSED, ROW('AC2', 'proven', ['test/split.test.js'], 'cited-not-run', [{ path: 'test/split.test.js', test: 'splits fairly', status: 'not-run' }])])),
  c('pr-evidence/by-hand', 'human', 'A criterion verified only by hand is named as not proven by a test', record([PASSED, ROW('AC2', 'by-hand', [])])),
  c('pr-evidence/unproven-note', 'human', 'A criterion whose cited file is not committed is named', record([ROW('AC1', 'unproven', ['test/gone.test.js'])])),
  c('pr-evidence/regression-never-ran', 'human', 'A bug fix whose regression test fails on the base only because it never ran there', record([PASSED], { rule: 'not-reproduced-by-test', reproduced: [], missing: ['sums'] })),
  c('pr-evidence/clean-all-ran', 'clean', 'Every criterion is proven by a test that ran and passed', record([PASSED])),
  c('pr-evidence/clean-docs', 'clean', 'A docs criterion cites the file it changed', record([PASSED, ROW('AC2', 'proven', ['docs/split.md'])])),
  c('pr-evidence/clean-reproduced', 'clean', 'A bug fix whose regression test fails on the base by its assertion', record([PASSED], { rule: 'reproduced', reproduced: ['adds'], missing: [] })),
] satisfies BenchCase[];
