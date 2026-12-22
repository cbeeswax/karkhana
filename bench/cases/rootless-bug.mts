import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, JobType } from '../fixture.mts';

// #108: a bug spec names the cause of the bug and why the planned change removes it, in a "## Root cause" section of
// three items, each once and not empty. Code checks the shape only, so each planted case leaves an item out, empties
// it or repeats it; the clean twins are bold or starred labels, a fenced reproduction, a fenced example section before
// the real one, and a feature spec, which needs no section at all.
const LF = String.fromCharCode(10);
const TICKS = '`'.repeat(3);
const HEAD = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', ''];
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |'];
const REPRODUCTION = "- Reproduction: `toCsv([[1, 'a,b']])` returns `1,a,b`, three fields where the row has two.";
const CAUSE = '- Cause: `toCsv` in `src/export.js` joins the fields of a row with a comma and never quotes a field.';
const WHY = '- Why the fix removes it: the new `quote` wraps a field that holds a comma in double quotes before the join, so the comma no longer splits it.';
// Fixture B of job 108: the spec with its Root cause items (null leaves the section out), ending with one line break.
const spec = (items: string[] | null, before: string[] = []): string => [...HEAD, ...before, ...(items ? ['## Root cause', '', ...items, ''] : []), ...SELF_CHECK, '', ...DECISION_TABLES].join(LF);
// The build note and the two diffs of undecided-table.mjs: no scan rule, build-note check, run claim or citation fires on them.
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const rooted = (text: string, type: JobType = 'bug'): Fixture => f(code, test, { spec: text, build, files: ['src/export.js', 'test/export.test.js'], job: { type } });
const FENCED_REPRO = ["- Reproduction: run this, which prints `1,a,b`:", `${TICKS}sh`, `node -e "import('./src/export.js').then((m) => console.log(m.toCsv([[1, 'a,b']])))"`, TICKS];
const FENCED_EXAMPLE = [`${TICKS}markdown`, '## Root cause', '', '- Cause: TBD', TICKS, ''];

export default [
  c('rootless-bug/no-section', 'block:root-cause-missing', 'A bug spec has no Root cause section', rooted(spec(null))),
  c('rootless-bug/cause-missing', 'block:root-cause-part-missing', 'The Root cause section has no Cause item', rooted(spec([REPRODUCTION, WHY]))),
  c('rootless-bug/cause-placeholder', 'block:root-cause-part-empty', 'The Cause item says only TBD', rooted(spec([REPRODUCTION, '- Cause: TBD', WHY]))),
  c('rootless-bug/fix-part-empty', 'block:root-cause-part-empty', 'The Why the fix removes it item is empty', rooted(spec([REPRODUCTION, CAUSE, '- Why the fix removes it:']))),
  c('rootless-bug/cause-twice', 'block:root-cause-part-twice', 'The Cause item appears twice', rooted(spec([REPRODUCTION, CAUSE, CAUSE, WHY]))),
  c('rootless-bug/clean-full', 'clean', 'The section has its three items, each once and each saying something', rooted(spec([REPRODUCTION, CAUSE, WHY]))),
  c('rootless-bug/clean-bold-labels', 'clean', 'Bold and starred labels are read', rooted(spec([
    REPRODUCTION.replace('- Reproduction:', '- **Reproduction:**'), CAUSE.replace('- Cause:', '- **Cause**:'), WHY.replace('- Why the fix removes it:', '* why the fix removes it:'),
  ]))),
  c('rootless-bug/clean-fenced-repro', 'clean', 'The reproduction is a command in a code block under its item', rooted(spec([...FENCED_REPRO, CAUSE, WHY]))),
  c('rootless-bug/clean-fenced-example', 'clean', 'A fenced example with a TBD Cause comes before the real section, which is read', rooted(spec([REPRODUCTION, CAUSE, WHY], FENCED_EXAMPLE))),
  c('rootless-bug/clean-feature-no-section', 'clean', 'A feature spec needs no Root cause section', rooted(spec(null), 'feature')),
] satisfies BenchCase[];
