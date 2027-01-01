import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// #704: the spec's Test plan is a table naming the layer that proves each criterion and why. spec-done flags, or under
// testPlan.mode block refuses, a spec with no Test plan section, a layer it does not know, a criterion proven only by
// hand, and a criterion about two parts working together (here AC2 writes a file) proven only by a unit test. The spec
// is untested-criterion's clean one, which passes every other spec-done check. Planted cases run under block; the clean
// twins are a good table, the old free-text form, manual beside a test, an integration layer for AC2, and off and flag.
const LF = String.fromCharCode(10);
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `save` in `src/export.js` | none |', ''];
const spec = (plan: string[] | null): string => ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Writes the export to a file on disk.', '',
  ...SELF_CHECK, ...(plan ? ['## Test plan', '', ...plan, ''] : []), ...DECISION_TABLES].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const table = (...rows: string[]): string[] => ['| Criterion | Layer | Why |', '|---|---|---|', ...rows];
const planned = (plan: string[] | null, mode: NonNullable<Fixture['testPlan']>['mode'] = 'block'): Fixture => f(code, test, { spec: spec(plan), build, files: ['src/export.js', 'test/export.test.js'], testPlan: { mode } });
const AC1 = '| AC1 | unit | a pure function of the rows |';
const AC2 = '| AC2 | integration | it writes a real file and reads it back |';

export default [
  c('test-plan-layer/no-section', 'block:test-plan-missing', 'The spec has no Test plan section at all', planned(null)),
  c('test-plan-layer/unknown-layer', 'block:test-plan-layer-unknown', 'A row names "smoke", which is no layer', planned(table('| AC1 | smoke | quick |', AC2))),
  c('test-plan-layer/manual-only', 'block:test-plan-manual-only', 'AC1 is proven only by a manual check', planned(table('| AC1 | manual | look at the output |', AC2))),
  c('test-plan-layer/two-parts-unit', 'block:test-plan-unit-only', 'AC2 writes a file to disk, and only a unit test proves it', planned(table(AC1, '| AC2 | unit | fast |'))),
  c('test-plan-layer/clean-table', 'clean', 'Each criterion has a row with a layer that fits and a reason', planned(table(AC1, AC2))),
  c('test-plan-layer/clean-free-text', 'clean', 'A Test plan in the free-text form from before the table is read as before', planned(['- AC1 and AC2: `test/export.test.js`.'])),
  c('test-plan-layer/clean-manual-beside', 'clean', 'A manual check beside a unit test', planned(table('| AC1 | unit and manual | the sum, then a look at the file |', AC2))),
  c('test-plan-layer/clean-range', 'clean', 'A range names both criteria with an integration layer', planned(table('| AC1 to AC2 | integration | the export runs against a real file |'))),
  c('test-plan-layer/clean-off', 'clean', 'testPlan.mode off reads no layers, so a missing section is not raised', planned(null, 'off')),
  c('test-plan-layer/clean-flag', 'clean', 'A good table under flag raises nothing', planned(table(AC1, AC2), 'flag')),
] satisfies BenchCase[];
