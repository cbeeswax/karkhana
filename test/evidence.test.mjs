// Criterion tests (factory/lib/core/evidence.mjs): a criterion the build note proves with tests counts as proven only
// when each test it quotes ran in the gate's checks and passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_CONFIG,
  criterionEvidence,
  criterionTests,
  decideRegressionTest,
  evidenceConfigProblems,
  evidenceMode,
  namedTests,
  quotedTestStatus,
  readTestResults,
  regressionByTest,
  regressionPlan,
  renderCriterionEvidence,
} from '../factory/lib/core.mjs';

const t = (name, status = 'pass', extra = {}) => ({ name, path: [], status, ...extra });
const run = (tests) => ({ perTest: { source: 'node-spec', tests, counts: null, reason: null } });
const NOTE = [
  '# Build, round 1',
  '',
  '## What changed',
  '- `src/split.js` ("not a criterion citation")',
  '',
  '## Acceptance criteria',
  '- AC1: met. Proven by `test/split.test.js` ("splits evenly (#12 AC1)") and `test/split.test.js` ("keeps the remainder").',
  '- AC2: met. Proven by `test/split.test.js`',
  '  ("is a name on a continuation line") and `test/round.test.js` ("rounds half up").',
  '- AC3: met. Proven by `docs/split.md`.',
  '- AC4: met. Proven by `test/split.test.js`.',
  '- AC5: not met. `test/split.test.js` ("will come later")',
  '- AC1: met again. Proven by `test/split.test.js` ("splits evenly (#12 AC1)").',
].join('\n');

test('evidenceMode is flag unless the config says off, flag or block; evidenceConfigProblems names any other value', () => {
  assert.equal(evidenceMode(DEFAULT_CONFIG), 'flag');
  assert.equal(evidenceMode({}), 'flag');
  assert.equal(evidenceMode({ evidence: 'block' }), 'block');
  assert.equal(evidenceMode({ evidence: 'off' }), 'off');
  assert.equal(evidenceMode({ evidence: 'strict' }), 'flag');
  assert.equal(evidenceMode(null), 'flag');
  assert.deepEqual(evidenceConfigProblems({}), []);
  assert.deepEqual(evidenceConfigProblems({ evidence: 'block' }), []);
  assert.deepEqual(evidenceConfigProblems({ evidence: true }), ['evidence must be one of: off, flag, block (it is true).']);
});

test('criterionTests gives each criterion the names it quotes after a cited file, continuation lines included, What changed left out', () => {
  const quoted = criterionTests(NOTE);
  assert.deepEqual([...quoted.keys()], ['AC1', 'AC2', 'AC5']);
  assert.deepEqual(quoted.get('AC1'), [
    { path: 'test/split.test.js', test: 'splits evenly (#12 AC1)' },
    { path: 'test/split.test.js', test: 'keeps the remainder' },
  ]);
  assert.deepEqual(quoted.get('AC2').map((q) => q.test), ['rounds half up']);
  assert.deepEqual(criterionTests(null), new Map());
});

test('quotedTestStatus matches a name, a suite path, a JUnit classname form, a parametrised name and a whole suite', () => {
  const tests = [
    t('splits evenly'),
    t('inner', 'pass', { path: ['group'] }),
    t('test_even[2-3]', 'pass', { classname: 'tests.test_split' }),
    t('half', 'skip', { classname: 'RoundTest' }),
    t('a', 'pass', { path: ['suite'] }),
    t('b', 'fail', { path: ['suite'] }),
    t('fails \\ here', 'fail'),
  ];
  assert.equal(quotedTestStatus('splits evenly', tests), 'passed');
  assert.equal(quotedTestStatus('splits  evenly ', tests), 'passed');
  assert.equal(quotedTestStatus('group > inner', tests), 'passed');
  assert.equal(quotedTestStatus('group inner', tests), 'passed');
  assert.equal(quotedTestStatus('group', tests), 'passed');
  assert.equal(quotedTestStatus('tests.test_split::test_even[2-3]', tests), 'passed');
  assert.equal(quotedTestStatus('test_even', tests), 'passed');
  assert.equal(quotedTestStatus('RoundTest.half', tests), 'skipped');
  assert.equal(quotedTestStatus('suite', tests), 'failed');
  assert.equal(quotedTestStatus('fails  here', tests), 'failed');
  assert.equal(quotedTestStatus('splits', tests), 'not-run');
  assert.equal(quotedTestStatus('splits evenly', []), 'not-run');
});

test('criterionEvidence gives each test-backed criterion a status, and a finding for every status but ran-passed and unverified', () => {
  const runs = [run([t('splits evenly (#12 AC1)'), t('keeps the remainder')]), run([t('rounds half up', 'fail')])];
  const r = criterionEvidence({ note: NOTE, runs, cfg: DEFAULT_CONFIG });
  assert.equal(r.mode, 'flag');
  assert.equal(r.readable, true);
  assert.deepEqual(r.rows.map((row) => `${row.id} ${row.status}`), ['AC1 ran-passed', 'AC2 cited-failed', 'AC4 no-test-named']);
  assert.deepEqual(r.findings.map((f) => `${f.criterion} ${f.rule}`), ['AC2 cited-failed', 'AC4 no-test-named']);
  assert.match(r.findings[0].message, /^AC2 quotes "rounds half up", which failed in this gate's checks\./);
  const missing = criterionEvidence({ note: NOTE, runs: [run([t('splits evenly (#12 AC1)')])], cfg: DEFAULT_CONFIG });
  assert.equal(missing.rows[0].status, 'cited-not-run');
  assert.match(missing.findings[0].message, /"keeps the remainder", which is not among the tests this gate's checks ran/);
  const skipped = criterionEvidence({ note: NOTE, runs: [run([t('splits evenly (#12 AC1)'), t('keeps the remainder', 'skip')])] });
  assert.equal(skipped.rows[0].status, 'cited-skipped');
});

test('criterionEvidence leaves quoted tests unverified when no check printed readable results, and is silent when off', () => {
  const r = criterionEvidence({ note: NOTE, runs: [{ perTest: readTestResults({ out: 'Ran 3 tests. OK' }) }] });
  assert.equal(r.readable, false);
  assert.deepEqual(r.rows.map((row) => `${row.id} ${row.status}`), ['AC1 unverified', 'AC2 unverified', 'AC4 no-test-named']);
  assert.deepEqual(r.findings.map((f) => f.rule), ['no-test-named']);
  assert.deepEqual(criterionEvidence({ note: NOTE, runs: [], cfg: { ...DEFAULT_CONFIG, evidence: 'off' } }), { mode: 'off', rows: [], findings: [], readable: false });
  assert.deepEqual(criterionEvidence({ note: null, runs: [] }).rows, []);
  assert.deepEqual(criterionEvidence(null).rows, []);
});

test('renderCriterionEvidence shows the table, says whether findings block, and nothing when off or empty', () => {
  const runs = [run([t('splits evenly (#12 AC1)'), t('keeps the remainder')])];
  const flag = renderCriterionEvidence(criterionEvidence({ note: NOTE, runs }));
  assert.ok(flag.startsWith('## Acceptance criteria tests\n\nEach quoted test is looked up among the tests this gate\'s checks ran.\n\n| Criterion | Status | Quoted tests |\n|---|---|---|\n| AC1 | ran-passed | "splits evenly (#12 AC1)" passed; "keeps the remainder" passed |'), flag);
  assert.ok(flag.includes('\n\nWarnings, not blocking (evidence: flag):\n\n- AC2 quotes "rounds half up", which is not among'), flag);
  assert.ok(flag.includes('\n- AC4 cites a test file but quotes no test name'), flag);
  const block = renderCriterionEvidence(criterionEvidence({ note: NOTE, runs, cfg: { ...DEFAULT_CONFIG, evidence: 'block' } }));
  assert.match(block, /These block the gate \(evidence: block\):/);
  const unread = renderCriterionEvidence(criterionEvidence({ note: NOTE, runs: [] }));
  assert.match(unread, /No check printed results the gate can read per test/);
  assert.equal(renderCriterionEvidence(criterionEvidence({ note: NOTE, runs, cfg: { evidence: 'off' } })), null);
  assert.equal(renderCriterionEvidence(criterionEvidence({ note: '## Acceptance criteria\n- AC1: met. Proven by `docs/a.md`.', runs })), null);
  assert.equal(renderCriterionEvidence(null), null);
});

test('criterionEvidence on a real node --test run: a renamed test is not run, the one that ran passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-evidence-'));
  try {
    writeFileSync(join(dir, 'split.test.mjs'), "import test from 'node:test';\ntest('splits evenly (#12 AC1)', () => {});\ntest('keeps what is left over', () => {});\n");
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const out = spawnSync(process.execPath, ['--test', 'split.test.mjs'], { cwd: dir, encoding: 'utf8', env }).stdout;
    const r = criterionEvidence({ note: NOTE.split('\n').slice(0, 7).join('\n'), runs: [{ perTest: readTestResults({ out }) }] });
    assert.deepEqual(r.rows[0].tests.map((q) => `${q.test}: ${q.status}`), ['splits evenly (#12 AC1): passed', 'keeps the remainder: not-run']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The regression check, test by test: a test reproduces the bug when it passes on the branch and fails on the base.
const tapRun = (...tests) => ['TAP version 13', ...tests.flatMap(([name, ok], i) => [`# Subtest: ${name}`, `${ok} ${i + 1} - ${name}`]), `1..${tests.length}`].join('\n');

test('regressionByTest names the tests that pass on the branch and fail on the base, and those the base never ran', () => {
  const branch = readTestResults({ out: tapRun(['adds', 'ok'], ['keeps zero', 'ok'], ['loads sum', 'ok'], ['already broken', 'not ok']) });
  const base = readTestResults({ out: tapRun(['adds', 'not ok'], ['keeps zero', 'ok'], ['already broken', 'not ok']) });
  assert.deepEqual(regressionByTest({ branch, base }), { judged: true, reproduced: ['adds'], missing: ['loads sum'] });
  assert.deepEqual(regressionByTest({ branch, base: readTestResults({ out: 'boom' }) }), { judged: false });
  assert.deepEqual(regressionByTest(null), { judged: false });
  // Older node --test names each file's tests after its absolute path, which differs between the two checkouts.
  const inFile = (root, ok) => ({ source: 'node-tap', tests: [{ name: 'adds', path: [`${root}\\test\\add.test.js`], status: ok }], counts: null, reason: null });
  assert.deepEqual(regressionByTest({ branch: inFile('C:\\wt\\job', 'pass'), base: inFile('C:\\wt\\job.base', 'fail'), roots: ['C:\\wt\\job', 'C:\\wt\\job.base'] }).reproduced, ['test/add.test.js > adds']);
  assert.equal(namedTests(Array.from({ length: 12 }, (_, i) => `t${i}`)), '"t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9" and 2 more');
});

test('decideRegressionTest: a base run that fails only because the test never ran there is a warning, not a reproduction', () => {
  const plan = { rule: 'run', files: ['test/add.test.js'], cmd: 'node --test test/add.test.js' };
  const decide = (base) => decideRegressionTest({ plan, branch: { code: 0, out: tapRun(['adds', 'ok']) }, base: { code: 1, out: base }, baseRef: 'main', baseSha: 'abcdef1234' });
  const load = decide(tapRun(['test/add.test.js', 'not ok']));
  assert.deepEqual([load.pass, load.rule, load.reason], [true, 'not-reproduced-by-test', null]);
  assert.ok(load.section.includes('WARNING: the regression test files fail on the base code, but no test in them fails there by its own assertion: "adds" did not run on the base code at all'), load.section);
  const real = decide(tapRun(['adds', 'not ok']));
  assert.deepEqual([real.pass, real.rule], [true, 'reproduced']);
  assert.ok(real.section.endsWith('- On main at abcdef1: exit code 1\n- Reproduced by: "adds"'), real.section);
  const unread = decide('Segmentation fault');
  assert.equal(unread.rule, 'reproduced');
  assert.ok(unread.section.endsWith('- Judged by exit code: the per-test results of the two runs could not both be read.'), unread.section);
  const perTest = decideRegressionTest({ plan, branch: { code: 0, out: '', perTest: readTestResults({ out: tapRun(['adds', 'ok']) }) }, base: { code: 1, out: '', perTest: readTestResults({ out: tapRun(['adds', 'not ok']) }) } });
  assert.equal(perTest.byTest.reproduced[0], 'adds');
});

test('regressionPlan refuses a regression.results setting outside the checkout', () => {
  const nameStatus = 'A\ttest/add.test.js';
  assert.equal(regressionPlan({ type: 'bug', nameStatus }, { regression: { cmd: 'pytest {files}', results: '../out.xml' }, slop: {} }).rule, 'config-invalid');
  assert.equal(regressionPlan({ type: 'bug', nameStatus }, { regression: { cmd: 'node --test {files}', results: '.factory/r.xml' }, slop: { testPaths: ['test/**'] } }).rule, 'run');
});
