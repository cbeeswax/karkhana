import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

// A bug fix's regression test must fail on the base code and pass on the branch (#109). The fixtures carry both runs'
// exit codes as data, and for two of them node --test output; the planted cases are a test that also passes on the base, no test,
// a test that fails with the fix, and a test that fails on the base only because its file does not load there (a flag);
// the clean twins are a test that reproduces the bug, one that fails there by its assertion, and a feature job.
// A whole-suite command (no {files}, #467: go test, dotnet test, mvn test) is judged test by test from go test -json
// output: a planted test that also passes on the base, a build that broke on the base (a flag), and a clean twin.
const FIX = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const TEST = d('test/parse.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('an empty line parses to no fields', () => assert.deepEqual(parse(''), []));"] });
const ran = (branch: number, base: number) => ({ branch: { code: branch, out: '' }, base: { code: base, out: '' } });
// The same runs with node --test TAP output, so the gate can judge each test: `tap(['name', 'ok' | 'not ok'], ...)`.
const tap = (...tests: [string, string][]): string => ['TAP version 13', ...tests.flatMap(([name, ok], i) => [`# Subtest: ${name}`, `${ok} ${i + 1} - ${name}`]), `1..${tests.length}`].join('\n');
const byTest = (base: string) => ({ branch: { code: 0, out: tap(['an empty line parses to no fields', 'ok']) }, base: { code: 1, out: base } });

const GO_FIX = d('split/split.go', { remove: ['\treturn n / k'], add: ['\treturn (n + k - 1) / k'] });
const GO_TEST = d('split/split_test.go', { status: 'A', add: ['package split', '', 'import "testing"', '', 'func TestSplitRoundsUp(t *testing.T) {', '\tif got := Parts(7, 2); got != 4 {', '\t\tt.Fatalf("got %d", got)', '\t}', '}'] });
const goJson = (...tests: [string, string][]): string => tests.map(([test, action]) => JSON.stringify({ Action: action, Package: 'example.com/shop/split', Test: test })).join('\n');
const suite = (base: string, baseCode = 1) => ({ cmd: 'go test -json ./...', branch: { code: 0, out: goJson(['TestSplitRoundsUp', 'pass'], ['TestSplitEven', 'pass']) }, base: { code: baseCode, out: base } });

export default [
  c('regression-test/passes-on-base', 'block:passes-on-base', 'A bug fix whose new test also passes on the old code', f(FIX, TEST, { job: { type: 'bug' }, regression: ran(0, 0) })),
  c('regression-test/no-test', 'block:no-test', 'A bug fix with no test file', f(FIX, { job: { type: 'bug' }, regression: ran(0, 0) })),
  c('regression-test/fails-on-branch', 'block:fails-on-branch', 'A bug fix whose new test fails with the fix', f(FIX, TEST, { job: { type: 'bug' }, regression: ran(1, 1) })),
  c('regression-test/clean-reproduced', 'clean', 'A bug fix whose new test fails on the old code and passes with the fix', f(FIX, TEST, { job: { type: 'bug' }, regression: ran(0, 1) })),
  c('regression-test/load-only', 'flag', 'The new test fails on the old code only because its file does not load there: it imports a function the fix adds', f(FIX, TEST, { job: { type: 'bug' }, regression: byTest(tap(['test/parse.test.mjs', 'not ok'])) })),
  c('regression-test/clean-reproduced-by-test', 'clean', 'The new test runs on the old code and fails by its assertion', f(FIX, TEST, { job: { type: 'bug' }, regression: byTest(tap(['an empty line parses to no fields', 'not ok'])) })),
  c('regression-test/suite-passes-on-base', 'block:passes-on-base', 'A Go fix whose new test also passes on the old code, run as the whole suite', f(GO_FIX, GO_TEST, { job: { type: 'bug' }, regression: suite(goJson(['TestSplitRoundsUp', 'pass'], ['TestSplitEven', 'pass']), 0) })),
  c('regression-test/suite-build-broke', 'flag', 'The whole Go suite fails on the old code only because the new test calls a function the fix adds, so nothing compiles there', f(GO_FIX, GO_TEST, { job: { type: 'bug' }, regression: suite('# example.com/shop/split\nsplit/split_test.go:6:12: undefined: Parts\nFAIL\texample.com/shop/split [build failed]', 2) })),
  c('regression-test/clean-suite-reproduced', 'clean', 'The whole Go suite: the new test fails on the old code by its assertion, the others pass', f(GO_FIX, GO_TEST, { job: { type: 'bug' }, regression: suite(goJson(['TestSplitRoundsUp', 'fail'], ['TestSplitEven', 'pass'])) })),
  c('regression-test/clean-feature', 'clean', 'A feature whose new test also passes on the old code', f(FIX, TEST, { job: { type: 'feature' }, regression: ran(0, 0) })),
] satisfies BenchCase[];
