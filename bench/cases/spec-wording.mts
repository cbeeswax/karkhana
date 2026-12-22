import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Spec wording that misleads the build: a diff budget counted with slop.ignorePaths (lesson L3), and a criterion whose
// code span a decoded line break split across two lines (lesson L37), and a fixture two criteria cite but nobody wrote out
// (lesson L104). The spec is otherwise one that passes spec-done.
const LF = String.fromCharCode(10);
// Every spec has AC1 and AC2; a case that gives only AC1 gets the plain AC2.
const AC2 = '- [ ] AC2: Quotes fields that contain commas.';
const spec = (criteria: string[], ...extra: string[]): string => ['# Spec: CSV export', '', '## Acceptance criteria', '', ...criteria, ...(criteria.some((l) => l.includes('AC2')) ? [] : [AC2]), '',
  '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | \`toCsv\` in \`src/export.js\` | none |', '| AC2 | \`toCsv\` in \`src/export.js\` | none |', '',
  ...DECISION_TABLES, ...extra].join(LF);
const AC1 = '- [ ] AC1: Exports rows as CSV, joined by \`\\n\`.';
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
const written = (text: string): Fixture => f(code, test, { spec: text, build, files: ['src/export.js', 'test/export.test.js'] });

export default [
  c('spec-wording/budget-ignore-paths', 'block:budget-basis', 'The size estimate leaves slop.ignorePaths out of the diff budget', written(spec([AC1], '## Size estimate', '', 'About 300 lines against the diff budget, not counting slop.ignorePaths.', ''))),
  c('spec-wording/max-diff-ignore-paths', 'block:budget-basis', 'A Plan step says maxDiffLines excludes ignorePaths', written(spec([AC1], '## Plan', '', '1. Keep under maxDiffLines; files in ignorePaths do not count.', ''))),
  c('spec-wording/split-span', 'block:criterion-span-unclosed', 'A criterion code span was split by a decoded line break', written(spec(['- [ ] AC1: Exports rows as CSV, joined by \`', '\` between rows.']))),
  c('spec-wording/fixture-unwritten', 'block:fixture-not-written', 'Two criteria cite ROWS_3 and no fenced block writes it out', written(spec([AC1.replace('Exports rows', 'Exports `ROWS_3`'), '- [ ] AC2: `ROWS_3` with a comma in a field is quoted.']))),
  c('spec-wording/clean-fixture-written', 'clean', 'The fixture the criteria cite is written out under its name', written(spec([AC1.replace('Exports rows', 'Exports `ROWS_3`'), '- [ ] AC2: `ROWS_3` with a comma in a field is quoted.'], 'ROWS_3:', '', '```', 'a,b', 'c,d', '```', ''))),
  c('spec-wording/overlap-unstated', 'block:overlap-unstated', 'The Plan writes through a .tmp file and renameSync, and no criterion covers a second run', written(spec([AC1], '## Plan', '', '1. Write the export to `out.csv.tmp`, then `renameSync` it into place.', ''))),
  c('spec-wording/clean-overlap-stated', 'clean', 'The same Plan, with a criterion for a second run at the same moment', written(spec([AC1, '- [ ] AC2: A second run at the same moment writes its own temp name, which differs by pid.'], '## Plan', '', '1. Write the export to `out.csv.tmp`, then `renameSync` it into place.', ''))),
  c('spec-wording/restated-uncited', 'block:restated-uncited', 'A Plan step restates the message AC2 pins and cites no criterion', written(spec([AC1, '- [ ] AC2: A row with no fields prints "skipped an empty row in the export".'], '## Plan', '', '1. Print "skipped an empty row in the export" for an empty row.', ''))),
  c('spec-wording/clean-restated-cited', 'clean', 'The same Plan step cites AC2', written(spec([AC1, '- [ ] AC2: A row with no fields prints "skipped an empty row in the export".'], '## Plan', '', '1. Print the AC2 message for an empty row.', ''))),
  c('spec-wording/clean-generated', 'clean', 'The budget names slop.generated, which it really leaves out', written(spec([AC1], '## Size estimate', '', 'About 300 lines against the diff budget; slop.generated paths do not count.', ''))),
  c('spec-wording/clean-fenced', 'clean', 'The wrong sentence is quoted inside a code block', written(spec([AC1], '## Notes', '', '\`\`\`', 'diff budget minus slop.ignorePaths', '\`\`\`', ''))),
  c('spec-wording/over-ceiling', 'block:spec-over-ceiling', 'A 70 KB spec, over the 64000-byte ceiling every later stage pays to read (#471)', written(spec([AC1], '## Notes', '', 'n'.repeat(70000), ''))),
  c('spec-wording/clean-over-budget', 'clean', 'A 40 KB spec, over the budget but under the ceiling: recorded, not refused', written(spec([AC1], '## Notes', '', 'n'.repeat(40000), ''))),
  c('spec-wording/clean-double-span', 'clean', 'A double-backtick span holding a backtick is closed', written(spec(['- [ ] AC1: Quotes a field holding \`\` \` \`\` as is.']))),
] satisfies BenchCase[];
