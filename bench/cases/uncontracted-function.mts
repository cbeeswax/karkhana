import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Function contracts (#446): an exported JavaScript or TypeScript function or class the diff adds or changes needs a
// /** */ block with a Requires: or Ensures: line, and a contract tag must name a criterion of the spec. Each case's
// blobs are the changed file's text at the gated commit; `criteria` stands in for the spec's ids.
const SPLIT = ['export function split(cents, people) {', '  const share = Math.floor(cents / people);', '  return Array(people).fill(share);', '}'];
const block = (...lines: string[]): string[] => ['/**', ' * Splits a bill evenly.', ...lines.map((l) => ` * ${l}`), ' */'];
/** A new file at `path` holding `lines`, with its text as the gated blob. */
const added = (path: string, lines: string[], extra: FixtureExtra = {}): Fixture => f(d(path, { status: 'A', add: lines }), { blobs: { [path]: lines.join('\n') }, ...extra });

// A contracted function, then an uncontracted one; the diff adds one line inside the first only.
const NEIGHBOURS = [...block('Requires: people is at least 1.'), ...SPLIT, '', 'export function total(shares) {', '  return shares.reduce((a, b) => a + b, 0);', '}'];
const neighbourDiff = {
  diff: ['diff --git a/src/split.js b/src/split.js', '--- a/src/split.js', '+++ b/src/split.js', '@@ -6,0 +7,1 @@', `+${NEIGHBOURS[6]}`, ''].join('\n'),
  nameStatus: 'M\tsrc/split.js',
};

const TOTAL_CLASS = ['/**', ' * A running total.', ' * Ensures: total never goes below zero.', ' */', 'export class Total {', '  #n = 0;', '', '  get value() {', '    return this.#n;', '  }', '}'];
const accessorDiff = {
  diff: ['diff --git a/src/total.ts b/src/total.ts', '--- a/src/total.ts', '+++ b/src/total.ts', '@@ -7,0 +8,3 @@', ...TOTAL_CLASS.slice(7, 10).map((l) => `+${l}`), ''].join('\n'),
  nameStatus: 'M\tsrc/total.ts',
};
const CRITERIA = ['AC1', 'AC3'];

export default [
  c('uncontracted-function/missing-block', 'block:contract-missing', 'An exported function added without a doc block', added('src/split.js', SPLIT)),
  c('uncontracted-function/throws-only', 'block:contract-incomplete', 'An exported function whose doc block has only a Throws: line', added('src/split.js', [...block('Throws: RangeError when people is 0.'), ...SPLIT])),
  c('uncontracted-function/unknown-criterion', 'block:contract-unknown-criterion', 'A contract tag that names no criterion of the spec', added('src/split.js', [...block('Requires: people is a whole number of at least 1.', 'Ensures (AC9): the shares add up to cents.'), ...SPLIT], { criteria: CRITERIA })),
  c('uncontracted-function/clean-contracted', 'clean', 'A complete block whose tag AC-3 reads as the criterion AC3', added('src/split.js', [...block('Requires: people is a whole number of at least 1.', 'Ensures (AC-3): the shares add up to cents.'), ...SPLIT], { criteria: CRITERIA })),
  c('uncontracted-function/no-requires', 'block:contract-no-requires', 'A function that takes parameters whose block has only an Ensures line', added('src/split.js', [...block('Ensures (AC3): the shares add up to cents.'), ...SPLIT], { criteria: CRITERIA })),
  c('uncontracted-function/untested', 'block:contract-untested', 'A new contracted function no changed test file names', added('src/split.js', [...block('Requires: people is at least 1.'), ...SPLIT], { tests: { 'test/split.test.js': 'assert.ok(splitter);' } })),
  c('uncontracted-function/clean-tested', 'clean', 'A new contracted function a changed test file calls', added('src/split.js', [...block('Requires: people is at least 1.'), ...SPLIT], { tests: { 'test/split.test.js': 'assert.deepEqual(split(5, 2), [3, 2]);' } })),
  c('uncontracted-function/clean-one-line-helper', 'clean', 'A one-line exported helper needs no block', added('src/id.ts', ['export const id = (o) => o.id;'])),
  c('uncontracted-function/clean-accessor-in-contracted-class', 'clean', 'A getter added to a contracted class is covered by the class block', f(accessorDiff, { blobs: { 'src/total.ts': TOTAL_CLASS.join('\n') } })),
  c('uncontracted-function/clean-untouched-neighbour', 'clean', 'A change inside a contracted function beside an uncontracted one the diff does not reach', f(neighbourDiff, { blobs: { 'src/split.js': NEIGHBOURS.join('\n') } })),
] satisfies BenchCase[];
