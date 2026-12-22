import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L88: every acceptance criterion is named in the spec's "## Test plan", so each one has a test that proves it.
// The spec is untraced-criterion's clean one (it passes every other spec-done check) with a Test plan added.
const LF = String.fromCharCode(10);
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |', ''];
const spec = (plan: string[] | null): string => ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', '',
  ...SELF_CHECK, ...(plan ? ['## Test plan', '', ...plan, ''] : []), ...DECISION_TABLES].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const planned = (plan: string[] | null): Fixture => f(code, test, { spec: spec(plan), build, files: ['src/export.js', 'test/export.test.js'] });

export default [
  c('untested-criterion/missing-id', 'block:test-plan-criterion-missing', 'The Test plan names AC1 only; AC2 has no test', planned(['- AC1: `test/export.test.js` exports two rows.'])),
  c('untested-criterion/other-id', 'block:test-plan-criterion-missing', 'The Test plan names AC12, which is not AC1 or AC2', planned(['- AC12: `test/export.test.js`.'])),
  c('untested-criterion/short-range', 'block:test-plan-criterion-missing', 'The range AC1 to AC1 stops before AC2', planned(['- AC1 to AC1: `test/export.test.js`.'])),
  c('untested-criterion/clean-each', 'clean', 'The Test plan names each criterion', planned(['- AC1: `test/export.test.js` exports two rows.', '- AC2: a field `a,b` comes back quoted.'])),
  c('untested-criterion/clean-range', 'clean', 'A range names every criterion in it', planned(['- AC1 to AC2: `test/export.test.js`.'])),
  c('untested-criterion/clean-no-plan', 'clean', 'A spec without a Test plan section is not checked here', planned(null)),
] satisfies BenchCase[];
