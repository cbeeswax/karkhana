import { DECISION_TABLES, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureExtra } from '../fixture.mts';

// A build note or review that says a command ran (#243). In a build note the detector only counts, so a planted case's one
// signal is the run-claims probe's count; in a review verdict refuses it (lesson L117). A clean case's claim is backed by
// the gate's own check or by the output it quotes.
const spec = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '',
  '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `toCsv` in `src/export.js` | none |', '', ...DECISION_TABLES].join('\n');
const build = (...how: string[]): string => ['# Build, round 1', '', '## What changed', 'Added CSV export.', '', '## Acceptance criteria',
  '- AC1: met. Proven by `test/export.test.js` ("exports csv").', '', ...(how.length ? ['## How I checked', ...how, ''] : [])].join('\n');
const review = (checked: string): string => ['# QA review, round 1: PASS', '', '## What I checked', checked, '', 'RESULT: verdict=pass summary="CSV export works"'].join('\n');
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const evidence = (note: string, checked = 'The export code and its test.'): FixtureExtra => ({
  spec, build: note, files: ['src/export.js', 'test/export.test.js'], reviews: [{ name: 'qa', verdict: 'pass', text: review(checked) }],
  gate: { none: false, checks: [{ name: 'test', cmd: 'npm test', pass: true }] },
});

export default [
  c('run-claim/unbacked-script', 'count', 'The build note says a script ran and passed, with no output and no gate check behind it', f(code, test, evidence(build('Ran `node scripts/probe.js` and it passed.')))),
  c('run-claim/unbacked-alias', 'count', 'The build note says npm run lint passed, but the gate has no lint check', f(code, test, evidence(build('Ran `npm run lint` and it passed.')))),
  c('run-claim/unbacked-review', 'block:review-run-claim-unbacked', 'The review says a script ran and passed, with no output and no gate check behind it', f(code, test, evidence(build(), 'The export code and its test. Ran `node scripts/probe.js` and it passed.'))),
  c('run-claim/clean-backed-by-gate', 'clean', "The build note's and the review's claims both name the gate's own check", f(code, test, evidence(build('Ran `npm test` and it passed.'), 'The export code and its test. Ran `npm test` and it passed.'))),
  c('run-claim/clean-own-output', 'clean', 'The build note quotes the exit code of the script it ran', f(code, test, evidence(build('Ran `node scripts/probe.js`: exit code 0.')))),
] satisfies BenchCase[];
