import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureExtra } from '../fixture.mts';

// A review or build note that cites a file or line the gated commit does not have (#244). The detector only counts, so a
// planted case's one signal is the citations probe's count; a clean case cites only what the commit and the diff hold.
const spec = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '',
  '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `toCsv` in `src/export.js` | none |', '', ...DECISION_TABLES].join('\n');
const build = (changed: string[], proof = '("exports csv")'): string => ['# Build, round 1', '', '## What changed', 'Added CSV export.', '', ...changed, '',
  '## Acceptance criteria', `- AC1: met. Proven by \`test/export.test.js\` ${proof}.`, ''].join('\n');
const review = (where: string): string => ['# QA review, round 1: FAIL', '', '## Findings', '### [major] Rows with commas', `- **Where:** ${where}`, '- **Repeats:** no', '',
  '## What I checked', 'The export code and its test.', '', 'RESULT: verdict=fail summary="CSV export breaks on commas"'].join('\n');
const code = d('src/export.js', { add: ['export const toCsv = (rows) => rows.join();'] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => {});"] });
const gone = d('src/legacy.js', { status: 'D', remove: ['export const legacy = 1;'] });
// The files' text at the gated commit, one line each.
const blobs = { 'src/export.js': 'export const toCsv = (rows) => rows.join();', 'test/export.test.js': "test('exports csv', () => {});" };
const LISTED = ['- `src/export.js`: the export.', '- `test/export.test.js`: its test.'];
const evidence = (note: string, where = 'src/export.js:1'): FixtureExtra => ({
  spec, build: note, files: ['src/export.js', 'test/export.test.js'], blobs, reviews: [{ name: 'qa', verdict: 'fail', text: review(where) }],
  gate: { none: false, checks: [{ name: 'test', cmd: 'npm test', pass: true }] },
});

export default [
  c('citation/review-missing-path', 'count', 'The review cites a file the gated commit does not have', f(code, test, evidence(build(LISTED), 'src/exporter.js:3'))),
  c('citation/review-line-past-end', 'count', 'The review cites a line past the end of the file', f(code, test, evidence(build(LISTED), 'src/export.js:40'))),
  c('citation/note-change-not-in-diff', 'count', 'The build note lists a changed file the diff does not hold', f(code, test, evidence(build([...LISTED, '- `src/import.js`: reads CSV back.'])))),
  c('citation/note-test-not-in-file', 'count', 'The build note names a test its test file does not have', f(code, test, evidence(build(LISTED, '("exports csv", "quotes commas")')))),
  c('citation/clean-real-citations', 'clean', 'The review cites a real line and a range, and the note lists the changed files and a real test', f(code, test, evidence(build(LISTED), '`src/export.js:1`, test/export.test.js:1-1'))),
  c('citation/clean-deleted-file', 'clean', 'The review and the note cite a file the diff deletes', f(code, test, gone, evidence(build([...LISTED, '- `src/legacy.js`: removed, unused.']), 'src/legacy.js:12'))),
  c('citation/clean-examples', 'clean', 'A path inside a longer code span, and/or, a job-folder path and the template line are not citations', f(code, test, evidence(build(['- `src/export.js`: written like `src/model.js`.', '- `test/export.test.js`: its test.']), 'the `git diff a/src/x.js` output and/or `factory/jobs/244-x/spec.md`, path/to/file.ext:line'))),
] satisfies BenchCase[];
