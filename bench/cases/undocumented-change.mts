import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L51: a spec whose Plan names something whose behaviour the documentation describes line by line
// (probes.docAnchors) records, under "## Docs that change", the search it ran over the documentation and each line
// that changes with its new text. Code checks the shape only, so each planted case breaks the section's shape; the
// clean twins are a search row alone, a search row with a line row, and a spec that names job.mjs outside its Plan.
const LF = String.fromCharCode(10);
const HEAD = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', ''];
const PLAN = ['## Plan', '', '1. Add an `export` command for `toCsv` to `factory/bin/job.mjs`.', ''];
const DOCS = ['## Docs that change', '', '| Name | Where | New text |', '|---|---|---|'];
const SEARCH_ROW = '| `export` | search | `grep -rn "export" README.md docs` |';
const LINE_ROW = '| `export` | `README.md` | the command list gains `export`, which writes CSV |';
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |', ''];
const spec = (plan: string[], docs: string[] | null): string => [...HEAD, ...plan, ...(docs ? [...docs, ''] : []), ...SELF_CHECK, ...DECISION_TABLES].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
// The two diffs of unproven-claim.mjs: no scan rule, build-note check, run claim or citation fires on them.
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const files = ['src/export.js', 'test/export.test.js'];
const changed = (plan: string[], docs: string[] | null): Fixture => f(code, test, { spec: spec(plan, docs), build, files });

export default [
  c('undocumented-change/no-section', 'block:docs-change-missing', 'The Plan changes job.mjs and the spec has no Docs that change section', changed(PLAN, null)),
  c('undocumented-change/wrong-header', 'block:docs-change-table-unreadable', 'The Docs that change table has a Change column where New text belongs',
    changed(PLAN, ['## Docs that change', '', '| Name | Where | Change |', '|---|---|---|', SEARCH_ROW])),
  c('undocumented-change/no-search-row', 'block:docs-change-search-missing', 'The table lists a changed line but records no search', changed(PLAN, [...DOCS, LINE_ROW])),
  c('undocumented-change/search-without-span', 'block:docs-change-row-unreadable+docs-change-search-missing', 'The search row says it searched but names no search in a code span',
    changed(PLAN, [...DOCS, '| `export` | search | searched the docs |'])),
  c('undocumented-change/empty-new-text', 'block:docs-change-row-unreadable', 'A line row gives no new text', changed(PLAN, [...DOCS, SEARCH_ROW, '| `export` | `README.md` |  |'])),
  c('undocumented-change/clean-search-row', 'clean', 'One readable search row that found no line to change', changed(PLAN, [...DOCS, SEARCH_ROW])),
  c('undocumented-change/clean-search-and-line', 'clean', 'A search row and the line it found, with its new text', changed(PLAN, [...DOCS, SEARCH_ROW, LINE_ROW])),
  c('undocumented-change/clean-outside-plan', 'clean', 'job.mjs is named only in the Goal and a criterion, so no section is owed',
    f(code, test, { spec: ['# Spec: CSV export', '', '## Goal', '', 'Run `node factory/bin/job.mjs spec-done` as before.', '', ...HEAD.slice(2, 5), '- [ ] AC2: Quotes fields that contain commas; `job.mjs` is left alone.', '', '## Plan', '', '1. Add `quote` in `src/export.js`.', '', ...SELF_CHECK, ...DECISION_TABLES].join(LF), build, files })),
] satisfies BenchCase[];
