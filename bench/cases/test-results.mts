import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Per-test results (readTestResults, renderTestResults): a check with a `results` setting whose JUnit XML reports
// cannot be read gets a warning under its line in the gate file. It never fails the gate, so each is a flag. Clean
// cases are runs whose tests are read, and a check with no `results` setting that is not a test run, which shows
// nothing. Each fixture is what one check run gave the reader.
const run = (testResults: FixtureExtra['testResults']): Fixture => f({ testResults });
const XML = (cases: string): string => `<?xml version="1.0"?><testsuite name="split">${cases}</testsuite>`;
const TAP = ['TAP version 13', '# Subtest: splits evenly', 'ok 1 - splits evenly', '  ---', '  duration_ms: 1', '  ...', '1..1'].join('\n');
const SPEC = ['▶ split', '  ✔ splits evenly (1.2ms)', '  ✖ keeps the remainder (0.4ms)', '✖ split (2ms)', 'ℹ tests 2'].join('\n');

export default [
  c('test-results/no-report', 'flag', 'pytest runs, but its command does not write the JUnit file the results setting names', run({ configured: true, reports: [], out: '3 passed in 0.12s' })),
  c('test-results/stale-report', 'flag', 'The only JUnit file in target/surefire-reports is left from an earlier run', run({ configured: true, reports: [], stale: 1 })),
  c('test-results/truncated-report', 'flag', 'The JUnit file was cut off mid-write, so its tags never close', run({ configured: true, reports: [{ path: 'reports/junit.xml', text: '<testsuite name="split"><testcase name="evenly">' }] })),
  c('test-results/outside-checkout', 'flag', 'The results setting points outside the checkout', run({ configured: true, problem: 'config-invalid' })),
  c('test-results/too-large', 'flag', 'The report files hold more than the gate reads for one check', run({ configured: true, problem: 'too-large' })),
  c('test-results/clean-node-tap', 'clean', 'node --test TAP output is read with no setting', run({ out: TAP })),
  c('test-results/clean-node-spec', 'clean', 'node --test spec output with a failing test is read: a failure is a result, not an unreadable run', run({ out: SPEC })),
  c('test-results/clean-pytest-junit', 'clean', 'pytest --junitxml writes the file the results setting names', run({ configured: true, reports: [{ path: 'reports/py.xml', text: XML('<testcase classname="tests.test_split" name="test_even[2-3]"/>') }] })),
  c('test-results/clean-surefire-folder', 'clean', 'Maven Surefire writes one file per test class into the folder the results setting names', run({ configured: true, reports: [{ path: 'target/surefire-reports/TEST-SplitTest.xml', text: XML('<testcase classname="SplitTest" name="even"/>') }, { path: 'target/surefire-reports/TEST-RoundTest.xml', text: XML('<testcase classname="RoundTest" name="half"><skipped/></testcase>') }] })),
  c('test-results/clean-not-a-test-run', 'clean', 'A type check with no results setting prints no tests, and the gate says nothing about them', run({ out: 'Found 0 errors.' })),
] satisfies BenchCase[];
