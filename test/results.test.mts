// Per-test results (factory/lib/core/results.mts): which tests a check ran and how each ended, read from node --test
// output or from the JUnit XML files a check's `results` setting names, and the line the gate file shows for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  jobRules,
  readTestResults,
  renderCheck,
  renderTestResults,
  resultsSetting,
  reusableCheckRun,
} from '../factory/lib/core.mts';
import { runChecks } from '../factory/lib/checks.mts';
import type { TestResults } from '../factory/lib/core/results.mts';
import { dig } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

/** `x`, after asserting it is there. */
function present<T>(x: T | null | undefined): T {
  assert.ok(x !== null && x !== undefined, 'expected a value');
  return x;
}
/** `x`, after asserting it is a string. */
function str(x: unknown): string {
  assert.ok(typeof x === 'string', `expected a string, got ${String(x)}`);
  return x;
}

const names = (r: TestResults): string[] => present(r.tests).map((t) => `${t.status} ${[...t.path, t.name].join(' > ')}`);

// What node --test printed for one file with nested suites, a skip, a todo, a name with an escaped `#`, and a second
// file that fails to load, cut to the lines the reader uses plus the YAML blocks it must step over.
const TAP = [
  'TAP version 13',
  '# Subtest: plain passes',
  'ok 1 - plain passes',
  '  ---',
  '  duration_ms: 1.4',
  "  type: 'test'",
  '  ...',
  '# Subtest: fails \\# hash \\\\ back',
  'not ok 2 - fails \\# hash \\\\ back',
  '  ---',
  "  failureType: 'testCodeFailure'",
  '  error: |-',
  '    ok 9 - a line inside the error text is not a result',
  '  ...',
  '# Subtest: skipped',
  'ok 3 - skipped # SKIP',
  '# Subtest: todo one',
  'not ok 4 - todo one # TODO',
  '# Subtest: group',
  '    # Subtest: inner ok',
  '    ok 1 - inner ok',
  '    # Subtest: deep',
  '        # Subtest: deepest',
  '        ok 1 - deepest',
  '        1..1',
  '    ok 2 - deep',
  '      ---',
  "      type: 'suite'",
  '      ...',
  '    1..2',
  'ok 5 - group',
  '# file:///work/b.test.mjs:1',
  "# SyntaxError: The requested module 'node:fs' does not provide an export named 'nothere'",
  '# Subtest: b.test.mjs',
  'not ok 6 - b.test.mjs',
  '1..6',
  '# tests 7',
  '# pass 4',
  '# fail 2',
].join('\n');

test('readTestResults reads node --test TAP output: leaf tests with their suite path, skips and todos as skips, YAML blocks stepped over', () => {
  const r = readTestResults({ out: TAP });
  assert.equal(r.source, 'node-tap');
  assert.equal(r.reason, null);
  assert.deepEqual(names(r), [
    'pass plain passes',
    'fail fails # hash \\ back',
    'skip skipped',
    'skip todo one',
    'pass group > inner ok',
    'pass group > deep > deepest',
    'fail b.test.mjs',
  ]);
  assert.deepEqual(r.counts, { pass: 3, fail: 2, skip: 2 });
});

test('readTestResults reads node --test spec output, stops at the failing-tests recap, and takes either way of closing a suite', () => {
  const spec = [
    '✔ plain passes (1.6ms)',
    '✖ fails (0.8ms)',
    '﹣ skipped (0.1ms) # SKIP',
    '✔ todo one (0.09ms) # TODO',
    '▶ group',
    '  ✔ inner ok (0.15ms)',
    '  ▶ deep',
    '    ✔ deepest (0.1ms)',
    '  ✔ deep (0.27ms)',
    '✔ group (1.0ms)',
    '▶ old style',
    '  ✔ kept (2ms)',
    '▶ old style (3ms)',
    '✔ a name (with brackets) (4ms)',
    'ℹ tests 8',
    '',
    '✖ failing tests:',
    '',
    '✖ fails (0.8ms)',
  ].join('\n');
  const r = readTestResults({ out: spec });
  assert.equal(r.source, 'node-spec');
  assert.deepEqual(names(r), [
    'pass plain passes',
    'fail fails',
    'skip skipped',
    'skip todo one',
    'pass group > inner ok',
    'pass group > deep > deepest',
    'pass old style > kept',
    'pass a name (with brackets)',
  ]);
});

test('readTestResults reads JUnit XML: nested suites, classname and file, failure and error fail, skipped skips, entities, CDATA and comments', () => {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- written by a runner -->',
    '<testsuites>',
    '  <testsuite name="pytest" tests="4">',
    '    <testcase classname="tests.test_split" name="test_even[2-3]" file="tests/test_split.py" time="0.01"/>',
    '    <testcase classname="tests.test_split" name="test_odd &amp; &lt;rest&gt; &#233;"><failure message="assert 1 == 2"><![CDATA[<testcase name="not a test"/>]]></failure></testcase>',
    "    <testcase classname='tests.test_io' name='test_open'><error message=\"boom > here\"/></testcase>",
    '    <testcase classname="tests.test_io" name="test_later"><skipped/></testcase>',
    '    <testsuite name="Inner"><testcase name="deep" classname="Inner"><system-out>ok</system-out></testcase></testsuite>',
    '  </testsuite>',
    '</testsuites>',
  ].join('\n');
  const r = readTestResults({ configured: true, reports: [{ path: 'reports/junit.xml', text: xml }] });
  assert.equal(r.source, 'junit');
  assert.deepEqual(names(r), [
    'pass pytest > test_even[2-3]',
    'fail pytest > test_odd & <rest> é',
    'fail pytest > test_open',
    'skip pytest > test_later',
    'pass pytest > Inner > deep',
  ]);
  assert.equal(r.tests?.[0]?.classname, 'tests.test_split');
  assert.equal(r.tests?.[0]?.file, 'tests/test_split.py');
  assert.deepEqual(r.counts, { pass: 2, fail: 2, skip: 1 });
});

test('readTestResults joins several report files, and gives a reason instead of tests when the reports cannot be read', () => {
  const one = (name: string) => ({ path: `r/${name}.xml`, text: `<testsuite name="${name}"><testcase name="t"/></testsuite>` });
  assert.equal(readTestResults({ configured: true, reports: [one('A'), one('B')] }).tests?.length, 2);
  for (const text of ['<testsuite><testcase name="t">', '<testsuite></testcase>', 'not xml at all', '<testsuite name=unquoted></testsuite>', '<!-- never closed']) {
    assert.equal(readTestResults({ configured: true, reports: [{ path: 'r.xml', text }] }).reason, 'report-unreadable', text);
  }
  assert.equal(readTestResults({ configured: true, reports: [] }).reason, 'no-report');
  assert.equal(readTestResults({ configured: true, reports: [], stale: 2 }).reason, 'stale-report');
  assert.equal(readTestResults({ configured: true, problem: 'too-large' }).reason, 'too-large');
  // With a `results` setting the output is never read, even when it is node TAP.
  assert.equal(readTestResults({ configured: true, out: TAP, reports: [] }).reason, 'no-report');
  assert.equal(readTestResults({ out: 'Ran 12 tests in 0.3s\nOK' }).reason, 'output-unreadable');
  for (const bad of [null, undefined, 'x', 5]) assert.equal(readTestResults(bad).reason, 'output-unreadable');
});

test('resultsSetting takes a relative path or a list of them inside the checkout, and refuses anything else', () => {
  assert.deepEqual(resultsSetting(undefined), { paths: [] });
  assert.deepEqual(resultsSetting(null), { paths: [] });
  assert.deepEqual(resultsSetting(' target\\surefire-reports '), { paths: ['target/surefire-reports'] });
  assert.deepEqual(resultsSetting(['a.xml', 'b/']), { paths: ['a.xml', 'b/'] });
  for (const bad of ['', '  ', '/abs/x.xml', 'C:/x.xml', 'c:x.xml', '../out.xml', 'a/../../b', [], ['ok.xml', 3], 7, {}, Array(21).fill('a.xml')]) {
    const setting = resultsSetting(bad);
    assert.ok('error' in setting && setting.error, JSON.stringify(bad));
  }
});

test('renderTestResults shows what was read, warns only when a results setting failed, and says nothing for a check that is not a test run', () => {
  assert.equal(renderTestResults(readTestResults({ out: TAP }), false), '  Per-test results: 7 tests read from the node --test TAP output: 3 passed, 2 failed, 2 skipped.');
  const one = readTestResults({ configured: true, reports: [{ path: 'r.xml', text: '<testsuite><testcase name="t"/></testsuite>' }] });
  assert.equal(renderTestResults(one, true), '  Per-test results: 1 test read from JUnit XML: 1 passed, 0 failed, 0 skipped.');
  assert.match(str(renderTestResults(readTestResults({ configured: true, reports: [] }), true)), /^ {2}WARNING: per-test results unavailable: the check wrote no JUnit XML file under its `results` setting\..*Not blocking\.$/);
  assert.match(str(renderTestResults(readTestResults({ configured: true, reports: [], stale: 1 }), true)), /left from an earlier run/);
  assert.equal(renderTestResults(readTestResults({ out: 'tsc: no errors' }), false), null);
  assert.equal(renderTestResults(null, true), null);
});

test('renderCheck adds the per-test results line under a check that has one', () => {
  const lines = renderCheck({ cmd: 'node --test', pass: true, code: 0, ms: 10, out: TAP, perTest: readTestResults({ out: TAP }) }).split('\n');
  assert.equal(lines.at(-1), '  Per-test results: 7 tests read from the node --test TAP output: 3 passed, 2 failed, 2 skipped.');
  assert.ok(!renderCheck({ cmd: 'tsc', pass: true, code: 0, ms: 10, out: '', perTest: readTestResults({ out: '' }) }).includes('Per-test'));
});

test('readTestResults gives the same tests from a real node --test run in TAP, spec and JUnit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-results-'));
  try {
    writeFileSync(join(dir, 'a.test.mjs'), [
      "import test, { describe, it } from 'node:test';",
      "test('passes', () => {});",
      "test('fails', () => { throw new Error('no'); });",
      "test('skipped', { skip: true }, () => {});",
      "describe('group', () => { it('inner', () => {}); describe('deep', () => { it('deepest', () => {}); }); });",
      "test('parent', async (t) => { await t.test('child', () => {}); });",
    ].join('\n'));
    // NODE_TEST_CONTEXT left set would make the child report to this test run instead of printing its reporter's output.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const run = (reporter: string) => spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, 'a.test.mjs'], { cwd: dir, encoding: 'utf8', env }).stdout;
    const tap = readTestResults({ out: run('tap') });
    const spec = readTestResults({ out: run('spec') });
    const junit = readTestResults({ configured: true, reports: [{ path: 'j.xml', text: run('junit') }] });
    const expected = ['pass passes', 'fail fails', 'skip skipped', 'pass group > inner', 'pass group > deep > deepest', 'pass parent > child'];
    for (const r of [tap, spec, junit]) assert.deepEqual(names(r).map((n) => n.replace(/^(\w+) .*a\.test\.mjs > /, '$1 ')), expected, String(r.source));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runChecks reads the JUnit files a check wrote under its results setting, and not the ones an earlier run left', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-results-'));
  try {
    mkdirSync(join(dir, 'reports'));
    const write = `node -e "require('fs').writeFileSync('reports/new.xml','<testsuite name=\\'S\\'><testcase name=\\'t\\'/></testsuite>')"`;
    writeFileSync(join(dir, 'reports', 'old.xml'), '<testsuite name="Old"><testcase name="gone"/></testsuite>');
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(join(dir, 'reports', 'old.xml'), old, old);
    const fresh = present(runChecks(dir, {}, { checks: [{ name: 'test', cmd: write, results: 'reports' }] }).results[0]);
    assert.deepEqual(names(fresh.perTest), ['pass S > t']);
    assert.equal(fresh.resultsConfigured, true);
    rmSync(join(dir, 'reports', 'new.xml'));
    const stale = present(runChecks(dir, {}, { checks: [{ name: 'test', cmd: 'node -e ""', results: 'reports' }] }).results[0]);
    assert.equal(stale.perTest.reason, 'stale-report');
    const outside = present(runChecks(dir, {}, { checks: [{ name: 'test', cmd: 'node -e ""', results: '../elsewhere' }] }).results[0]);
    assert.equal(outside.perTest.reason, 'config-invalid');
    const plain = present(runChecks(dir, {}, { checks: [{ name: 'test', cmd: 'node -e ""' }] }).results[0]);
    assert.equal(plain.resultsConfigured, false);
    assert.equal(plain.perTest.reason, 'output-unreadable');
    assert.equal(readFileSync(join(dir, 'reports', 'old.xml'), 'utf8').includes('gone'), true, 'the stale file is left alone');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a check with a results setting is never reused from the builder\'s run, and a job\'s own check may carry one', () => {
  const head = 'a'.repeat(40);
  const record = { head, clean: true, results: [{ cmd: 'npm test', pass: true, code: 0, ms: 5, out: '' }] };
  assert.ok(reusableCheckRun({ record, head, check: { name: 'test', cmd: 'npm test' } }));
  assert.equal(reusableCheckRun({ record, head, check: { name: 'test', cmd: 'npm test', results: 'reports' } }), null);
  const own = untyped(jobRules, { slop: {} }, { checks: [{ name: 'py', cmd: 'pytest --junitxml=reports/py.xml', results: 'reports/py.xml' }] }, []);
  assert.equal(dig(own, 'error'), null);
  assert.deepEqual(dig(own, 'checks'), [{ name: 'py', cmd: 'pytest --junitxml=reports/py.xml', results: 'reports/py.xml' }]);
  assert.match(str(dig(untyped(jobRules, { slop: {} }, { checks: [{ name: 'py', cmd: 'pytest', results: '../x.xml' }] }, []), 'error')), /checks\[0\]\.results/);
});

test('readTestResults reads go test -json output: last status per test, subtests under their parent, the package as classname (#467)', () => {
  const ev = (Action: string, Test?: string, Package = 'example.com/shop/split') => JSON.stringify({ Time: '2026-12-20T00:00:00Z', Action, Package, ...(Test && { Test }) });
  const out = [
    ev('start'), ev('run', 'TestSplit'), ev('run', 'TestSplit/even'), ev('output', 'TestSplit/even'), ev('pass', 'TestSplit/even'),
    ev('run', 'TestSplit/odd'), ev('fail', 'TestSplit/odd'), ev('fail', 'TestSplit'), ev('skip', 'TestRound', 'example.com/shop/round'),
    ev('fail'), 'FAIL\texample.com/shop/split\t0.01s',
  ].join('\n');
  const r = readTestResults({ out });
  assert.equal(r.source, 'go-json');
  assert.deepEqual(r.tests, [
    { name: 'even', path: ['TestSplit'], status: 'pass', classname: 'example.com/shop/split' },
    { name: 'odd', path: ['TestSplit'], status: 'fail', classname: 'example.com/shop/split' },
    { name: 'TestRound', path: [], status: 'skip', classname: 'example.com/shop/round' },
  ]);
  assert.deepEqual(r.counts, { pass: 1, fail: 1, skip: 1 });
  assert.match(str(renderTestResults(r, false)), /^ {2}Per-test results: 3 tests read from the go test -json output: 1 passed, 1 failed, 1 skipped\.$/);
  for (const other of [ev('start') + '\n' + ev('fail'), '{"a":1}', 'ok  \texample.com/shop/split\t0.01s']) assert.equal(readTestResults({ out: other }).source, null, other);
});

test('readTestResults reads a TRX report: method name, class before the last dot, outcome as status (#467)', () => {
  const trx = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<TestRun id="1" xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">',
    '  <Results>',
    '    <UnitTestResult testName="Shop.Tests.SplitTests.SplitsEvenly" outcome="Passed" />',
    '    <UnitTestResult testName="Shop.Tests.SplitTests.Rounds(x: 2.5)" outcome="Failed"><Output><ErrorInfo><Message>a.b</Message></ErrorInfo></Output></UnitTestResult>',
    '    <UnitTestResult testName="Later" outcome="NotExecuted" />',
    '  </Results>',
    '</TestRun>',
  ].join('\n');
  const r = readTestResults({ configured: true, reports: [{ path: '.factory/regression-trx/a.trx', text: trx }] });
  assert.equal(r.source, 'trx');
  assert.deepEqual(r.tests, [
    { name: 'SplitsEvenly', path: [], status: 'pass', classname: 'Shop.Tests.SplitTests' },
    { name: 'Rounds(x: 2.5)', path: [], status: 'fail', classname: 'Shop.Tests.SplitTests' },
    { name: 'Later', path: [], status: 'skip' },
  ]);
  const junit = '<testsuite name="s"><testcase name="t" classname="C"/></testsuite>';
  assert.equal(readTestResults({ configured: true, reports: [{ path: 'a.trx', text: trx }, { path: 'b.xml', text: junit }] }).source, 'junit', 'a mix of TRX and JUnit is named JUnit');
});

test('runChecks reads the .trx files a check writes under its results folder, as it reads .xml (#467)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-trx-'));
  try {
    const write = 'const fs=require("fs");fs.mkdirSync("out",{recursive:true});fs.writeFileSync("out/run.trx",\'<TestRun><Results><UnitTestResult testName="A.B.C" outcome="Passed"/></Results></TestRun>\')';
    const r = present(runChecks(dir, { checks: [] }, { checks: [{ name: 'test', cmd: `node -e ${JSON.stringify(write)}`, results: 'out' }] }).results[0]);
    assert.equal(r.perTest.source, 'trx');
    assert.deepEqual(r.perTest.tests.map((t) => `${t.classname} ${t.name} ${t.status}`), ['A.B C pass']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('readTestResults: a problem that is not one of the three named ones reads as an unreadable report (#532)', () => {
  for (const problem of ['too-many', 'too-large', 'config-invalid']) assert.equal(readTestResults({ configured: true, problem }).reason, problem);
  for (const problem of [42, 'nonsense', 'toString', ['too-many'], { a: 1 }, true]) {
    assert.deepEqual(readTestResults({ configured: true, problem }), { source: null, tests: null, counts: null, reason: 'report-unreadable' }, JSON.stringify(problem));
  }
  for (const problem of [null, undefined, '', 0, false]) assert.equal(readTestResults({ configured: true, problem }).reason, 'no-report', JSON.stringify(problem));
});

test('renderTestResults: stored results that are not what readTestResults gives render nothing, and never throw (#532)', () => {
  const good = { source: 'junit', tests: [{ name: 'a', path: ['a'], status: 'pass' }], counts: { pass: 1, fail: 0, skip: 0 }, reason: null };
  assert.equal(renderTestResults(good, true), '  Per-test results: 1 test read from JUnit XML: 1 passed, 0 failed, 0 skipped.');
  for (const bad of [{ ...good, counts: null }, { ...good, counts: undefined }, { ...good, counts: 'x' }, { ...good, tests: 'abc' }, { ...good, tests: { length: 3 } }, { ...good, source: 'toString' }, { ...good, source: 7 }]) {
    assert.equal(renderTestResults(bad, true), null, JSON.stringify(bad));
  }
  assert.equal(renderTestResults({ source: null, tests: null, counts: null, reason: 'toString' }, true), null);
});
