import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L41: a spec that classifies inputs says, for each classifier, what happens when the classifying call throws
// and which row wins when two apply, one "## Decision tables" row each, or one none row. Code checks the shape only,
// so each planted case breaks the table's shape or leaves a cell unanswered; the clean twins are a cited row, an
// opted-out row, a none row, and a spec whose only well-formed section is the second, after a fenced example.
const LF = String.fromCharCode(10);
const TICKS = '`'.repeat(3);
const CITED = '| `quote`: a field is quoted or left bare | AC2: a field that is not a string is quoted after String() | AC2: a field with a comma and a quote is quoted once |';
const UNTHROWN = '| `toCsv`: one line per row | does not apply: it joins strings already in memory | does not apply: every row takes the one path |';
const NONE = '| none | the export maps every row the same way | does not apply |';
const HEAD = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', ''];
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |'];
const HEADER = '| Table | Throws | Overlap |';
const section = (rows: string[], header = HEADER): string[] => ['', '## Decision tables', '', header, '|---|---|---|', ...rows];
// Fixture B2 of job 216: the spec with its Decision tables rows (null leaves the section out), ending with one line break.
const spec = (rows: string[] | null, header?: string): string => [...HEAD, ...SELF_CHECK, ...(rows ? section(rows, header) : []), ''].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
// The two diffs of untraced-criterion.mjs, copied from unproven-claim.mjs: no scan rule, build-note check, run claim or citation fires on them.
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const decided = (text: string): Fixture => f(code, test, { spec: text, build, files: ['src/export.js', 'test/export.test.js'] });
const FENCED = [...HEAD, TICKS + 'markdown', '## Decision tables', '', '| Table | Throws |', TICKS, '', ...SELF_CHECK, ...section([CITED]), ''].join(LF);

export default [
  c('undecided-table/no-section', 'block:decision-tables-missing', 'The spec has acceptance criteria and no Decision tables section', decided(spec(null))),
  c('undecided-table/wrong-header', 'block:decision-tables-table-unreadable', 'The Decision tables header names Precedence instead of Overlap', decided(spec([CITED], '| Table | Throws | Precedence |'))),
  c('undecided-table/throws-unanswered', 'block:decision-tables-throws-unanswered', 'The Throws cell neither cites a criterion nor says does not apply',
    decided(spec([CITED.replace('AC2: a field that is not a string is quoted after String()', 'it is fine')]))),
  c('undecided-table/overlap-unknown-id', 'block:decision-tables-overlap-unanswered', 'The Overlap cell cites AC9, which the spec does not have', decided(spec([CITED.replace('| AC2: a field with a comma', '| AC9: a field with a comma')]))),
  c('undecided-table/bare-does-not-apply', 'block:decision-tables-throws-unanswered', 'The Throws cell says does not apply and gives no reason',
    decided(spec([UNTHROWN.replace('does not apply: it joins strings already in memory', 'does not apply')]))),
  c('undecided-table/none-beside-row', 'block:decision-tables-row-unreadable', 'A none row stands beside a classifier row', decided(spec([CITED, NONE]))),
  c('undecided-table/clean-cited', 'clean', 'The row cites a criterion in both cells', decided(spec([CITED]))),
  c('undecided-table/clean-does-not-apply', 'clean', 'The row opts out of both cells with a reason', decided(spec([UNTHROWN]))),
  c('undecided-table/clean-none', 'clean', 'The spec classifies nothing and says so in one none row', decided(spec([NONE]))),
  c('undecided-table/clean-fenced-example', 'clean', 'A fenced example with a two-cell header comes before the real section, which is read', decided(FENCED)),
] satisfies BenchCase[];
