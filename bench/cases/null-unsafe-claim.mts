import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L78: a function the spec says never throws (a phrase of probes.throwClaims on a line that names it in a code
// span) is called with null and with [null] in the acceptance criteria, and no signature the spec writes for it
// destructures a parameter. Code checks the shape only, so each planted case breaks one half; the clean twins make
// no claim, make one about something that is not a function, call with an object literal, or claim where it is exempt.
const LF = String.fromCharCode(10);
const AC1 = '- [ ] AC1: `toCsv(rows)` exports rows as CSV and never throws.';
const AC2 = '- [ ] AC2: `toCsv(null)` and `toCsv([null])` give an empty string.';
const PLAIN1 = '- [ ] AC1: Exports rows as CSV.';
const PLAIN2 = '- [ ] AC2: Quotes fields that contain commas.';
const PLAN = ['## Plan', '', '1. Add `toCsv(rows)` in `src/export.js`.', ''];
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |', ''];
const spec = (ac1: string, ac2: string, rest: string[]): string => ['# Spec: CSV export', '', '## Acceptance criteria', '', ac1, ac2, '', ...rest, ...SELF_CHECK, ...DECISION_TABLES].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
// The two diffs of unproven-claim.mjs: no scan rule, build-note check, run claim or citation fires on them.
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const files = ['src/export.js', 'test/export.test.js'];
const claimed = (ac1: string, ac2: string, rest = PLAN): Fixture => f(code, test, { spec: spec(ac1, ac2, rest), build, files });

export default [
  c('null-unsafe-claim/destructured-default', 'block:destructured-signature', 'The Plan writes toCsv, which never throws, with a destructured parameter and a default',
    claimed(AC1, AC2, ['## Plan', '', '1. Add `toCsv(rows, { sep } = {})` in `src/export.js`.', ''])),
  c('null-unsafe-claim/fenced-declaration', 'block:destructured-signature', 'A code block whose comment says never throws declares toCsv with a destructured parameter',
    claimed(PLAIN1, AC2, [...PLAN, '```js', '/** Never throws. */', 'export function toCsv({ rows }) {}', '```', ''])),
  c('null-unsafe-claim/no-null-call', 'block:null-call-missing', 'The criteria call toCsv with [null] but never with null', claimed(AC1, '- [ ] AC2: `toCsv([null])` gives an empty string.')),
  c('null-unsafe-claim/no-null-array-call', 'block:null-array-call-missing', 'The criteria call toCsv with null but never with [null]', claimed(AC1, '- [ ] AC2: `toCsv(null)` gives an empty string.')),
  c('null-unsafe-claim/bare-name', 'block:null-array-call-missing+null-call-missing', 'The Plan says toCsv never throws, names it bare, calls it elsewhere, and no criterion calls it',
    claimed(PLAIN1, PLAIN2, ['## Plan', '', '1. Add `toCsv(rows)` in `src/export.js`.', '2. `toCsv` never throws.', ''])),
  c('null-unsafe-claim/clean-no-claim', 'clean', 'No line says a function never throws', claimed(PLAIN1, PLAIN2)),
  c('null-unsafe-claim/clean-not-a-function', 'clean', 'The claim names git, which the spec never calls, so nothing is tied',
    claimed('- [ ] AC1: Exports rows as CSV; the `git` call never throws.', PLAIN2)),
  c('null-unsafe-claim/clean-both-calls', 'clean', 'toCsv has both calls, and a call with an object literal is not a signature',
    claimed(AC1, AC2, ['## Plan', '', '1. Add `toCsv(rows)` and call it as `exportRows({ rows, sep })` in `src/export.js`.', ''])),
  c('null-unsafe-claim/clean-out-of-scope', 'clean', 'A destructured signature under Out of scope is exempt',
    claimed(AC1, AC2, [...PLAN, '## Out of scope', '', '- `toCsv(rows, { sep } = {})` never throws either.', ''])),
  c('null-unsafe-claim/clean-quoted-phrase', 'clean', 'The phrase is quoted in a code span, so the line makes no claim',
    claimed('- [ ] AC1: `toCsv(rows)` exports rows; its doc says `never throws`.', PLAIN2)),
  c('null-unsafe-claim/clean-io-trace', 'clean', 'A claim in the I/O trace is exempt',
    claimed(PLAIN1, PLAIN2, [...PLAN, '## I/O trace', '', '1. `toCsv(rows)` never throws; it reads the rows and writes a string.', ''])),
  // Lesson L120: "never throws for any value" needs a Symbol() input and a throwing getter, or a claim narrowed to JSON values.
  c('null-unsafe-claim/any-value-unprobed', 'block:any-value-unprobed', 'AC1 says toCsv never throws for any value, with no Symbol() or throwing getter anywhere',
    claimed('- [ ] AC1: `toCsv(rows)` exports rows as CSV and never throws for any value.', AC2)),
  c('null-unsafe-claim/clean-any-json-value', 'clean', 'The same claim narrowed to any JSON value',
    claimed('- [ ] AC1: `toCsv(rows)` exports rows as CSV and never throws for any JSON value.', AC2)),
] satisfies BenchCase[];
