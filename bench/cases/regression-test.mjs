import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mjs';

// A bug fix's regression test must fail on the base code and pass on the branch (#109). The fixtures carry both runs'
// exit codes as data; the planted cases are a test that also passes on the base, no test, and a test that fails with
// the fix; the clean twins are a test that reproduces the bug, and the same passing test in a feature job.
const FIX = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const TEST = d('test/parse.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('an empty line parses to no fields', () => assert.deepEqual(parse(''), []));"] });
const ran = (branch, base) => ({ branch: { code: branch, out: '' }, base: { code: base, out: '' } });

export default [
  c('regression-test/passes-on-base', 'block:passes-on-base', 'A bug fix whose new test also passes on the old code', f(FIX, TEST, { job: { type: 'bug' }, regression: ran(0, 0) })),
  c('regression-test/no-test', 'block:no-test', 'A bug fix with no test file', f(FIX, { job: { type: 'bug' }, regression: ran(0, 0) })),
  c('regression-test/fails-on-branch', 'block:fails-on-branch', 'A bug fix whose new test fails with the fix', f(FIX, TEST, { job: { type: 'bug' }, regression: ran(1, 1) })),
  c('regression-test/clean-reproduced', 'clean', 'A bug fix whose new test fails on the old code and passes with the fix', f(FIX, TEST, { job: { type: 'bug' }, regression: ran(0, 1) })),
  c('regression-test/clean-feature', 'clean', 'A feature whose new test also passes on the old code', f(FIX, TEST, { job: { type: 'feature' }, regression: ran(0, 0) })),
];
