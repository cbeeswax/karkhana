import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

// #695: a feature job's new test that passes on the base code, the code before the change, proves nothing about the
// change. The gate runs the branch's test files one at a time on the base code with them laid over it, and first runs a
// modified file's own copy there to learn which of its tests are old. The fixtures carry each run's node --test TAP
// output as data. Planted: a new test in an added file and one in a modified file that pass there (flag), and the same
// under block. Clean: a new test that fails there, a file that does not load there, an old test that passes there, a
// bug job (left to the regression check), output without per-test results, and a whole-suite command.
const CHANGE = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const ADDED = d('test/split.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('splits on commas', () => assert.deepEqual(parse('a,b'), ['a', 'b']));"] });
const MODIFIED = d('test/parse.test.mjs', { add: ["test('an empty line parses to no fields', () => assert.deepEqual(parse(''), []));"] });
// node --test TAP output: `tap(['name', 'ok' | 'not ok'], ...)`.
const tap = (...tests: [string, string][]): string => ['TAP version 13', ...tests.flatMap(([name, ok], i) => [`# Subtest: ${name}`, `${ok} ${i + 1} - ${name}`]), `1..${tests.length}`].join('\n');
const added = (laid: string) => ({ runs: { 'test/split.test.mjs': { laid } } });
const modified = (laid: string) => ({ runs: { 'test/parse.test.mjs': { base: tap(['parses a line', 'ok']), laid } } });

export default [
  c('new-test-on-base/added-file', 'flag', 'A new test file whose test passes on the code before the change', f(CHANGE, ADDED, { newTests: added(tap(['splits on commas', 'ok'])) })),
  c('new-test-on-base/modified-file', 'flag', 'A test added to a file the base already has passes on the code before the change', f(CHANGE, MODIFIED, { newTests: modified(tap(['parses a line', 'ok'], ['an empty line parses to no fields', 'ok'])) })),
  c('new-test-on-base/block-mode', 'block:new-test-passes-on-base', 'In block mode a new test that passes without the change fails the gate', f(CHANGE, ADDED, { newTests: { mode: 'block', ...added(tap(['splits on commas', 'ok'])) } })),
  c('new-test-on-base/clean-fails-on-base', 'clean', 'The new test fails on the code before the change', f(CHANGE, MODIFIED, { newTests: modified(tap(['parses a line', 'ok'], ['an empty line parses to no fields', 'not ok'])) })),
  c('new-test-on-base/clean-does-not-load', 'clean', 'The new test file does not load on the code before the change: it imports what the change adds', f(CHANGE, ADDED, { newTests: added(tap(['test/split.test.mjs', 'not ok'])) })),
  c('new-test-on-base/clean-old-test', 'clean', 'Only the test the base already has passes there; the new one fails', f(CHANGE, MODIFIED, { newTests: { runs: { 'test/parse.test.mjs': { base: tap(['parses a line', 'ok']), laid: tap(['parses a line', 'ok'], ['an empty line parses to no fields', 'not ok']) } } } })),
  c('new-test-on-base/clean-bug-job', 'clean', 'A bug job is left to the regression check', f(CHANGE, ADDED, { job: { type: 'bug' }, newTests: added(tap(['splits on commas', 'ok'])) })),
  c('new-test-on-base/clean-no-per-test', 'clean', 'The runs give an exit code only, so the gate cannot tell a new test from an old one', f(CHANGE, MODIFIED, { newTests: { runs: { 'test/parse.test.mjs': { base: '', laid: '' } } } })),
  c('new-test-on-base/clean-whole-suite', 'clean', 'A whole-suite command cannot match a test to its file', f(CHANGE, ADDED, { newTests: { cmd: 'go test -json ./...', ...added(tap(['splits on commas', 'ok'])) } })),
] satisfies BenchCase[];
