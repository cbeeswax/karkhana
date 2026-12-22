import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L91: a spec whose Plan changes a name tests pin whole (probes.testAnchors) lists, under "## Tests that change",
// each test or bench line that asserts on it with its new value, or none and the search it ran. Code checks the shape
// only, so each planted case breaks the section's shape; the clean twins are a file row, a none row, and a spec that
// names the list only outside its Plan, which owes no section.
const LF = String.fromCharCode(10);
const HEAD = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', ''];
const PLAN = ['## Plan', '', '1. Add `toCsv` to `probes.anchors` in `factory/lib/core.mts`.', ''];
const TESTS = ['## Tests that change', '', '| Name | Where | Change |', '|---|---|---|'];
const FILE_ROW = '| `probes.anchors` | `test/core.test.mjs` | READERS ends with `toCsv` |';
const NONE_ROW = '| `probes.anchors` | none | `grep -rn "probes.anchors" test bench/cases` |';
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |', ''];
const spec = (plan: string[], tests: string[] | null): string => [...HEAD, ...plan, ...(tests ? [...tests, ''] : []), ...SELF_CHECK, ...DECISION_TABLES].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
// The two diffs of unproven-claim.mjs: no scan rule, build-note check, run claim or citation fires on them.
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const files = ['src/export.js', 'test/export.test.js'];
const changed = (plan: string[], tests: string[] | null): Fixture => f(code, test, { spec: spec(plan, tests), build, files });

export default [
  c('untested-change/no-section', 'block:tests-change-missing+tests-change-row-missing', 'The Plan changes probes.anchors and the spec has no Tests that change section', changed(PLAN, null)),
  c('untested-change/wrong-header', 'block:tests-change-row-missing+tests-change-table-unreadable', 'The Tests that change table has a File column where Where belongs',
    changed(PLAN, ['## Tests that change', '', '| Name | File | Change |', '|---|---|---|', FILE_ROW])),
  c('untested-change/empty-change', 'block:tests-change-row-missing+tests-change-row-unreadable', 'The only row for probes.anchors gives no new value', changed(PLAN, [...TESTS, '| `probes.anchors` | `test/core.test.mjs` |  |'])),
  c('untested-change/none-without-search', 'block:tests-change-row-missing+tests-change-row-unreadable', 'The none row says it searched but names no search in a code span',
    changed(PLAN, [...TESTS, '| `probes.anchors` | none | searched the tests |'])),
  c('untested-change/other-name-only', 'block:tests-change-row-missing', 'The table lists another name and nothing for probes.anchors',
    changed(PLAN, [...TESTS, '| `SLOPPY_WORK_KINDS` | none | `grep -rn SLOPPY_WORK_KINDS bench/cases` |'])),
  c('untested-change/clean-file-row', 'clean', 'One readable row gives the pinned test line its new value', changed(PLAN, [...TESTS, FILE_ROW])),
  c('untested-change/clean-none-row', 'clean', 'One readable none row names the search that found no assertion', changed(PLAN, [...TESTS, NONE_ROW])),
  c('untested-change/clean-outside-plan', 'clean', 'probes.anchors is named only in a criterion and Out of scope, so no section is owed',
    f(code, test, { spec: [...HEAD.slice(0, 5), '- [ ] AC2: Quotes fields that contain commas, as `probes.anchors` is left alone.', '', '## Plan', '', '1. Add `quote` in `src/export.js`.', '', '## Out of scope', '', '- `probes.anchors`', '', ...SELF_CHECK, ...DECISION_TABLES].join(LF), build, files })),
] satisfies BenchCase[];
