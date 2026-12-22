import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L119: when probes.knownGaps names a document with a "## Known gaps" heading, each item of a spec's
// Out of scope and Assumptions sections cites an acceptance criterion that names the document, says Known gaps and
// quotes the bullet's text, or says no gap: and why in at least 20 letters. Code checks the shape only, so each planted
// case leaves one item uncovered, a reason too short or a cited criterion without its quote; the clean twins are a
// covered spec, a spec with no design document, a heading inside a code block, an empty Out of scope and a commented item.
const LF = String.fromCharCode(10);
const FIRST = '- Streaming large exports (AC3).';
const SECOND = '- Excel output. no gap: nobody asked for it and nothing here promises it.';
const THIRD = '- Rows are arrays of strings. no gap: the caller already validates every row it passes in.';
const QUOTED = '- [ ] AC3: `factory/DESIGN.md` gains, under `## Known gaps`, the bullet `- **Exports are not streamed.** A large export is built in memory.`';
// Fixture K of job 337's spec; each argument replaces one line, and an array replaces a run of lines.
const spec = ({ quoted = QUOTED, out = [FIRST, SECOND], assumptions = ['', '## Assumptions', '', THIRD] } = {}) => [
  '# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', quoted,
  '', '## Out of scope', '', ...out, '', '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |', '| AC3 | `factory/DESIGN.md` | none |',
  '', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |', ...assumptions, '',
].join(LF);
const DG = ['# Design', '', '## Known gaps', '', '- **Exports are not streamed.** A large export is built in memory.', ''].join(LF);
const FENCED_DG = ['# Design', '', '```markdown', '## Known gaps', '', '- **Exports are not streamed.** A large export is built in memory.', '```', ''].join(LF);
const UNCOVERED = spec({ out: ['- Streaming large exports.', SECOND] });
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', '- AC3: met. Proven by `test/export.test.js`.'].join(LF);
// The two diffs of undocumented-change.mjs: no scan rule, build-note check, run claim or citation fires on them.
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const files = ['src/export.js', 'test/export.test.js'];
const specced = (text: string, blobs: Record<string, string> | null = { 'factory/DESIGN.md': DG }): Fixture => f(code, test, { spec: text, build, files, ...(blobs && { blobs }) });

export default [
  c('unrecorded-gap/uncovered-out-of-scope', 'block:known-gaps-uncovered', 'An Out of scope item cites no criterion and says no gap: nowhere', specced(UNCOVERED)),
  c('unrecorded-gap/uncovered-prose-assumption', 'block:known-gaps-uncovered', 'An Assumptions limit written as prose, with no cover', specced(spec({ assumptions: ['', '## Assumptions', '', 'Rows are arrays of strings.'] }))),
  c('unrecorded-gap/short-reason', 'block:known-gaps-no-reason', 'An item says no gap: but gives the reason in fewer than 20 letters', specced(spec({ out: [FIRST, '- Excel output. no gap: not asked.'] }))),
  c('unrecorded-gap/unqualified-criterion', 'block:known-gaps-criterion-unqualified', 'The cited criterion names the document and Known gaps but quotes no bullet',
    specced(spec({ quoted: '- [ ] AC3: `factory/DESIGN.md` gains a bullet under Known gaps.' }))),
  c('unrecorded-gap/clean-covered', 'clean', 'Every item cites the criterion that quotes its bullet or says no gap: and why', specced(spec())),
  c('unrecorded-gap/clean-no-design', 'clean', 'No design document, so the check is off', specced(UNCOVERED, null)),
  c('unrecorded-gap/clean-fenced-heading', 'clean', 'The Known gaps heading is inside a code block, so the check is off', specced(UNCOVERED, { 'factory/DESIGN.md': FENCED_DG })),
  c('unrecorded-gap/clean-none', 'clean', 'Out of scope says None. and there is no Assumptions section', specced(spec({ out: ['None.'], assumptions: [] }))),
  c('unrecorded-gap/clean-commented', 'clean', 'The only uncovered item is inside an HTML comment', specced(spec({ out: ['<!-- - Streaming large exports. -->', SECOND] }))),
] satisfies BenchCase[];
