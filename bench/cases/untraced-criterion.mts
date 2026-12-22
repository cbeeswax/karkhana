import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L39: a spec traces each acceptance criterion's setup and expected values through the code before handing off,
// one "## Self-check" row per criterion. Code checks the shape only, so each planted case breaks the table's shape;
// the clean twins are a full table and one whose rows name a rule anchor and a merge-flow step, which fire nothing there.
const LF = String.fromCharCode(10);
const ROW1 = '| AC1 | `toCsv` in `src/export.js` | none |';
const ROW2 = '| AC2 | `quote` in `src/export.js` | fields without a comma |';
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|'];
const spec = (rows: string[] | null): string => ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', '',
  ...(rows ? [...SELF_CHECK, ...rows, ''] : []), ...DECISION_TABLES].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
// The two diffs of unproven-claim.mjs: no scan rule, build-note check, run claim or citation fires on them.
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const traced = (rows: string[] | null): Fixture => f(code, test, { spec: spec(rows), build, files: ['src/export.js', 'test/export.test.js'] });

export default [
  c('untraced-criterion/no-section', 'block:self-check-missing', 'The spec has acceptance criteria and no Self-check section', traced(null)),
  c('untraced-criterion/missing-row', 'block:self-check-row-missing', 'The Self-check table has no row for AC2', traced([ROW1])),
  c('untraced-criterion/placeholder-row', 'block:self-check-row-unreadable', 'The AC2 row names only TBD in its Traced through span', traced([ROW1, '| AC2 | `TBD` | fields without a comma |'])),
  c('untraced-criterion/clean-traced', 'clean', 'Every criterion has one readable Self-check row', traced([ROW1, ROW2])),
  c('untraced-criterion/clean-anchors-in-self-check', 'clean', 'Rows that name a rule anchor and a merge-flow step owe no Boundary probes and no I/O trace',
    traced(['| AC1 | `toCsv` in `src/export.js`, `afterGrill` | none |', '| AC2 | `quote` in `src/export.js`, `tryMerge` | fields without a comma |'])),
] satisfies BenchCase[];
