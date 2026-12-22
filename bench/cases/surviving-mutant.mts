import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureJob } from '../fixture.mts';

// #487: a test that passes proves little unless it fails on wrong code. The gate flips a comparison, an && or ||, or a
// boolean in the added code and runs the branch's test files on each mutant; one no test catches is a weak test. The
// fixture carries each mutant's run as data (in the order mutantsOf makes them). The clean twins: every mutant caught,
// test files that fail without any mutant (proving nothing), a change with nothing to flip, and a job below minRisk.
const code = d('src/limits.js', { add: ['export const inRange = (x, lo, hi) => x >= lo && x <= hi;'] });
const twoFiles = [code, d('src/flags.js', { add: ['export const enabled = (f) => f.on === true;'] })];
const tests = d('test/limits.test.js', { add: ["test('in range', () => assert.ok(inRange(5, 1, 9)));"] });
const plain = d('src/names.js', { add: ['export const fullName = (p) => `${p.first} ${p.last}`;'] });
const medium: Partial<FixtureJob> = { type: 'feature', risk: 'medium' };

export default [
  c('surviving-mutant/boundary-untested', 'flag', 'x >= lo becomes x > lo and the only test, inRange(5, 1, 9), still passes', f(code, tests, { mutation: { outcomes: ['survived'] } })),
  c('surviving-mutant/one-of-two', 'flag', 'Of two changed files, the mutant of the second survives', f(...twoFiles, tests, { mutation: { outcomes: ['killed', 'survived'] } })),
  c('surviving-mutant/block-mode', 'block:mutant-survived', 'In block mode a surviving mutant fails the gate', f(code, tests, { job: medium, mutation: { mode: 'block', minRisk: 'medium', outcomes: ['survived'] } })),
  c('surviving-mutant/clean-caught', 'clean', 'A boundary test catches the mutant', f(code, tests, { mutation: { outcomes: ['killed'] } })),
  c('surviving-mutant/clean-baseline-fails', 'clean', 'The test files fail before any mutant, so the check proves nothing and stays silent', f(code, tests, { mutation: { baseline: 1, outcomes: ['survived'] } })),
  c('surviving-mutant/clean-nothing-to-flip', 'clean', 'An added line with no comparison, && or ||, or boolean has no mutant', f(plain, tests, { mutation: { outcomes: ['survived'] } })),
  c('surviving-mutant/clean-below-risk', 'clean', 'A low-risk job when the check starts at medium', f(code, tests, { mutation: { minRisk: 'medium', outcomes: ['survived'] } })),
] satisfies BenchCase[];
