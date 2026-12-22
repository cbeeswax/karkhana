// Criterion tests (factory/lib/core/evidence.mts): a criterion the build note proves with tests counts as proven only
// when each test it quotes ran in the gate's checks and passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_CONFIG,
  EVIDENCE_RECORD_VERSION,
  criterionEvidence,
  criterionTests,
  decideRegressionTest,
  evidenceConfigProblems,
  evidenceMode,
  evidenceRecord,
  namedTests,
  quotedTestStatus,
  readTestResults,
  regressionByTest,
  regressionPlan,
  renderCriterionEvidence,
  renderEvidenceSummary,
} from '../factory/lib/core.mts';
import type { TestStatus } from '../factory/lib/core/results.mts';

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

const t = (name: string, status: TestStatus = 'pass', extra: { path?: string[]; classname?: string; file?: string } = {}) => ({ name, path: [], status, ...extra });
const run = (tests: unknown[]) => ({ perTest: { source: 'node-spec', tests, counts: null, reason: null } });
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

test('evidenceMode is block unless the config says off, flag or block; evidenceConfigProblems names any other value (#466)', () => {
  assert.equal(evidenceMode(DEFAULT_CONFIG), 'block');
  assert.equal(evidenceMode({}), 'block');
  assert.equal(evidenceMode({ evidence: 'flag' }), 'flag');
  assert.equal(evidenceMode({ evidence: 'block' }), 'block');
  assert.equal(evidenceMode({ evidence: 'off' }), 'off');
  assert.equal(evidenceMode({ evidence: 'strict' }), 'block');
  assert.equal(evidenceMode(null), 'block');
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
  assert.deepEqual(quoted.get('AC2')?.map((q) => q.test), ['rounds half up']);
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
  assert.equal(r.mode, 'block');
  assert.equal(r.readable, true);
  assert.deepEqual(r.rows.map((row) => `${row.id} ${row.status}`), ['AC1 ran-passed', 'AC2 cited-failed', 'AC4 no-test-named']);
  assert.deepEqual(r.findings.map((f) => `${f.criterion} ${f.rule}`), ['AC2 cited-failed', 'AC4 no-test-named']);
  assert.match(str(r.findings[0]?.message), /^AC2 quotes "rounds half up", which failed in this gate's checks\./);
  const missing = criterionEvidence({ note: NOTE, runs: [run([t('splits evenly (#12 AC1)')])], cfg: DEFAULT_CONFIG });
  assert.equal(missing.rows[0]?.status, 'cited-not-run');
  assert.match(str(missing.findings[0]?.message), /"keeps the remainder", which is not among the tests this gate's checks ran/);
  const skipped = criterionEvidence({ note: NOTE, runs: [run([t('splits evenly (#12 AC1)'), t('keeps the remainder', 'skip')])] });
  assert.equal(skipped.rows[0]?.status, 'cited-skipped');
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
  const flag = present(renderCriterionEvidence(criterionEvidence({ note: NOTE, runs, cfg: { ...DEFAULT_CONFIG, evidence: 'flag' } })));
  assert.ok(flag.startsWith('## Acceptance criteria tests\n\nEach quoted test is looked up among the tests this gate\'s checks ran.\n\n| Criterion | Status | Quoted tests |\n|---|---|---|\n| AC1 | ran-passed | "splits evenly (#12 AC1)" passed; "keeps the remainder" passed |'), flag);
  assert.ok(flag.includes('\n\nWarnings, not blocking (evidence: flag):\n\n- AC2 quotes "rounds half up", which is not among'), flag);
  assert.ok(flag.includes('\n- AC4 cites a test file but quotes no test name'), flag);
  const block = renderCriterionEvidence(criterionEvidence({ note: NOTE, runs, cfg: { ...DEFAULT_CONFIG, evidence: 'block' } }));
  assert.match(str(block), /These block the gate \(evidence: block\):/);
  const unread = renderCriterionEvidence(criterionEvidence({ note: NOTE, runs: [] }));
  assert.match(str(unread), /No check printed results the gate can read per test/);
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
    assert.deepEqual(r.rows[0]?.tests.map((q) => `${q.test}: ${q.status}`), ['splits evenly (#12 AC1): passed', 'keeps the remainder: not-run']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The regression check, test by test: a test reproduces the bug when it passes on the branch and fails on the base.
const tapRun = (...tests: [string, string][]) => ['TAP version 13', ...tests.flatMap(([name, ok], i) => [`# Subtest: ${name}`, `${ok} ${i + 1} - ${name}`]), `1..${tests.length}`].join('\n');

test('regressionByTest names the tests that pass on the branch and fail on the base, and those the base never ran', () => {
  const branch = readTestResults({ out: tapRun(['adds', 'ok'], ['keeps zero', 'ok'], ['loads sum', 'ok'], ['already broken', 'not ok']) });
  const base = readTestResults({ out: tapRun(['adds', 'not ok'], ['keeps zero', 'ok'], ['already broken', 'not ok']) });
  assert.deepEqual(regressionByTest({ branch, base }), { judged: true, reproduced: ['adds'], missing: ['loads sum'] });
  assert.deepEqual(regressionByTest({ branch, base: readTestResults({ out: 'boom' }) }), { judged: false });
  assert.deepEqual(regressionByTest(null), { judged: false });
  // Older node --test names each file's tests after its absolute path, which differs between the two checkouts.
  const inFile = (root: string, ok: TestStatus) => ({ source: 'node-tap', tests: [{ name: 'adds', path: [`${root}\\test\\add.test.js`], status: ok }], counts: null, reason: null });
  const byRoots = regressionByTest({ branch: inFile('C:\\wt\\job', 'pass'), base: inFile('C:\\wt\\job.base', 'fail'), roots: ['C:\\wt\\job', 'C:\\wt\\job.base'] });
  assert.ok(byRoots.judged);
  assert.deepEqual(byRoots.reproduced, ['test/add.test.js > adds']);
  assert.equal(namedTests(Array.from({ length: 12 }, (_, i) => `t${i}`)), '"t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9" and 2 more');
});

test('decideRegressionTest: a base run that fails only because the test never ran there is a warning, not a reproduction', () => {
  const plan = { rule: 'run', files: ['test/add.test.js'], cmd: 'node --test test/add.test.js' };
  const decide = (base: string) => decideRegressionTest({ plan, branch: { code: 0, out: tapRun(['adds', 'ok']) }, base: { code: 1, out: base }, baseRef: 'main', baseSha: 'abcdef1234' });
  const load = decide(tapRun(['test/add.test.js', 'not ok']));
  assert.deepEqual([load.pass, load.rule, load.reason], [true, 'not-reproduced-by-test', null]);
  assert.ok(load.section?.includes('WARNING: the regression test files fail on the base code, but no test in them fails there by its own assertion: "adds" did not run on the base code at all'), String(load.section));
  const real = decide(tapRun(['adds', 'not ok']));
  assert.deepEqual([real.pass, real.rule], [true, 'reproduced']);
  assert.ok(real.section?.endsWith('- On main at abcdef1: exit code 1\n- Reproduced by: "adds"'), String(real.section));
  const unread = decide('Segmentation fault');
  assert.equal(unread.rule, 'reproduced');
  assert.ok(unread.section?.endsWith('- Judged by exit code: the per-test results of the two runs could not both be read.'), String(unread.section));
  const perTest = decideRegressionTest({ plan, branch: { code: 0, out: '', perTest: readTestResults({ out: tapRun(['adds', 'ok']) }) }, base: { code: 1, out: '', perTest: readTestResults({ out: tapRun(['adds', 'not ok']) }) } });
  const byTest = present(perTest.byTest);
  assert.ok(byTest.judged);
  assert.equal(byTest.reproduced[0], 'adds');
});

test('regressionPlan refuses a regression.results setting outside the checkout', () => {
  const nameStatus = 'A\ttest/add.test.js';
  assert.equal(regressionPlan({ type: 'bug', nameStatus }, { regression: { cmd: 'pytest {files}', results: '../out.xml' }, slop: {} }).rule, 'config-invalid');
  assert.equal(regressionPlan({ type: 'bug', nameStatus }, { regression: { cmd: 'node --test {files}', results: '.factory/r.xml' }, slop: { testPaths: ['test/**'] } }).rule, 'run');
});

// The evidence record of a gate round, and the pull request's Evidence section built from it.
const ROWS = [
  { id: 'AC1', status: 'proven', files: ['test/split.test.js'], byHand: null },
  { id: 'AC2', status: 'by-hand', files: [], byHand: 'opened the page and saw the split' },
  { id: 'AC3', status: 'proven', files: ['docs/split.md'], byHand: null },
  { id: 'AC4', status: 'proven', files: ['test/split.test.js'], byHand: null },
];
const CRITERIA = { mode: 'flag', readable: true, findings: [], rows: [
  { id: 'AC1', status: 'ran-passed', tests: [{ path: 'test/split.test.js', test: 'splits evenly', status: 'passed' }] },
  { id: 'AC4', status: 'cited-not-run', tests: [{ path: 'test/split.test.js', test: 'splits fairly', status: 'not-run' }] },
] };
const CHECKS = [{ name: 'test', cmd: 'npm test', set: 'main', code: 0, pass: true, out: 'x', perTest: { source: 'node-spec', tests: [], counts: { pass: 9, fail: 0, skip: 1 } } }, { name: 'lint', cmd: 'eslint .', set: 'main', code: 0, pass: true, perTest: { tests: null } }];

test('evidenceRecord keeps what proves each criterion, the per-test counts of each check and the regression verdict', () => {
  const record = evidenceRecord({ round: 2, head: 'a'.repeat(40), base: 'b'.repeat(40), rows: ROWS, criteria: CRITERIA, checks: CHECKS, regression: { rule: 'reproduced', reproduced: ['adds'], missing: [] } });
  assert.deepEqual(JSON.parse(JSON.stringify(record)), record);
  assert.equal(record.version, EVIDENCE_RECORD_VERSION);
  assert.deepEqual(record.criteria.map((c) => [c.id, c.note, c.run]), [['AC1', 'proven', 'ran-passed'], ['AC2', 'by-hand', null], ['AC3', 'proven', null], ['AC4', 'proven', 'cited-not-run']]);
  assert.deepEqual(record.checks.map((c) => c.tests), [{ source: 'node-spec', pass: 9, fail: 0, skip: 1 }, null]);
  assert.equal(Object.hasOwn(present(record.checks[0]), 'out'), false, 'check output stays out of the record');
  assert.deepEqual(record.regression, { rule: 'reproduced', reproduced: ['adds'], missing: [] });
  assert.deepEqual(evidenceRecord(null), { version: EVIDENCE_RECORD_VERSION, round: null, head: null, base: null, criteria: [], checks: [], regression: null });
});

test('renderEvidenceSummary shows each criterion and names every one not proven by a test that ran and passed', () => {
  const record = evidenceRecord({ round: 2, head: 'a'.repeat(40), base: 'b'.repeat(40), rows: ROWS, criteria: CRITERIA, checks: CHECKS, regression: { rule: 'not-reproduced-by-test', reproduced: [], missing: ['sums'] } });
  const { text, unproven } = present(renderEvidenceSummary(record));
  assert.deepEqual(text.split('\n').slice(0, 10), [
    '### Evidence',
    '',
    'Built from `evidence-2.json`, which the gate wrote on aaaaaaa; the builder does not write it.',
    '',
    '| Criterion | Proven by | Quoted tests |',
    '|---|---|---|',
    '| AC1 | tests | "splits evenly" passed |',
    '| AC2 | by hand | - |',
    '| AC3 | `docs/split.md` | - |',
    '| AC4 | tests | "splits fairly" not-run |',
  ]);
  assert.ok(text.includes('\n- `npm test`: 10 tests read, 9 passed, 0 failed, 1 skipped.\n'), text);
  assert.ok(text.includes('\nRegression test: not reproduced by a test; "sums" did not run on the base code.\n'), text);
  assert.ok(text.endsWith('**Not proven by a test that ran and passed:** AC2 (verified by hand), AC4 (cited-not-run), regression (the regression test fails on the base only because it never ran there).'), text);
  assert.deepEqual(unproven.map((u) => u.id), ['AC2', 'AC4', 'regression']);
  const clean = present(renderEvidenceSummary(evidenceRecord({ round: 1, rows: [ROWS[0], ROWS[2]], criteria: CRITERIA, regression: { rule: 'reproduced', reproduced: ['adds'], missing: [] } })));
  assert.ok(clean.text.endsWith('Regression test: reproduced by "adds".\n\nEvery criterion with a test is proven by a test that ran and passed.'), clean.text);
  assert.deepEqual(clean.unproven, []);
  for (const bad of [null, {}, { version: 99, criteria: [] }, 'x']) assert.equal(renderEvidenceSummary(bad), null);
});

test('criterionEvidence judges a quoted test only by runs that speak for its file, so a check without results never makes it not-run (#466)', () => {
  const note = [
    '## Acceptance criteria',
    '',
    '- AC1: met. Proven by `test/split.test.js` ("splits evenly").',
    '- AC2: met. Proven by `tests/test_split.py` ("test_even").',
    '- AC3: met. Proven by `tests/test_round.py` ("test_half").',
  ].join('\n');
  const node = run([t('splits evenly')]);
  const junit = { perTest: { source: 'junit', tests: [t('test_half', 'fail', { classname: 'tests.test_round' })], counts: {} } };
  const r = criterionEvidence({ note, runs: [node, junit] });
  assert.deepEqual(r.rows.map((row) => `${row.id} ${row.status}`), ['AC1 ran-passed', 'AC2 unverified', 'AC3 cited-failed']);
  assert.deepEqual(r.findings.map((f) => f.criterion), ['AC3']);
  const byFile = { perTest: { source: 'junit', tests: [t('other', 'pass', { file: 'tests/test_split.py' })], counts: {} } };
  assert.equal(criterionEvidence({ note, runs: [byFile] }).rows[1]?.status, 'cited-not-run', 'a JUnit run that names the file speaks for it');
  assert.equal(criterionEvidence({ note, runs: [node, { perTest: { source: 'junit', tests: [t('test_even', 'pass', { classname: 'tests.test_split' }), t('splits evenly', 'skip', { classname: 'x' })], counts: {} } }] }).rows[0]?.status, 'ran-passed', 'a JUnit run that does not name a JS file does not judge it');
});

test('regression check, whole-suite mode: judged test by test, and a base run with no per-test results is a build that broke (#467)', () => {
  const cfg = { ...DEFAULT_CONFIG, regression: { cmd: 'go test -json ./...', paths: ['**/*_test.go'] } };
  const plan = regressionPlan({ type: 'bug', nameStatus: 'A\tsplit/split_test.go\nM\tsplit/split.go' }, cfg);
  assert.deepEqual(plan, { rule: 'run', files: ['split/split_test.go'], cmd: 'go test -json ./...', mode: 'suite' });
  const go = (...tests: [string, string][]) => tests.map(([Test, Action]) => JSON.stringify({ Action, Package: 'example.com/shop/split', Test })).join('\n');
  const branch = { code: 0, out: go(['TestRoundsUp', 'pass'], ['TestEven', 'pass']) };
  const decide = (base: { code: number; out: string }) => decideRegressionTest({ plan, branch, base, baseRef: 'main', baseSha: 'abcdef1234' });
  const reproduced = decide({ code: 1, out: go(['TestRoundsUp', 'fail'], ['TestEven', 'pass']) });
  assert.equal(reproduced.rule, 'reproduced');
  assert.ok(reproduced.section?.includes('\n- Runs the whole suite: on the base code, with the files above laid over it, the tests are compared one by one.\n'), String(reproduced.section));
  assert.ok(reproduced.section?.includes('- Reproduced by: "TestRoundsUp"'), String(reproduced.section));
  const broke = decide({ code: 2, out: 'split/split_test.go:6:12: undefined: Parts\nFAIL\texample.com/shop/split [build failed]' });
  assert.deepEqual([broke.rule, broke.pass], ['not-reproduced-by-test', true]);
  assert.match(str(broke.section), /the base run gave no per-test results while the branch run did, so the build most likely broke there/);
  assert.equal(decide({ code: 0, out: go(['TestRoundsUp', 'pass']) }).rule, 'passes-on-base');
  // With neither run readable the suite falls back to the exit code, and says so, as the files mode does.
  const blind = decideRegressionTest({ plan, branch: { code: 0, out: 'ok' }, base: { code: 1, out: 'FAIL' }, baseRef: 'main', baseSha: 'abcdef1234' });
  assert.equal(blind.rule, 'reproduced');
  assert.match(str(blind.section), /Judged by exit code/);
  // The files mode keeps its exit-code fallback when only the base is unreadable.
  const files = regressionPlan({ type: 'bug', nameStatus: 'A\ttest/a.test.js' }, { ...DEFAULT_CONFIG, regression: { cmd: 'node --test {files}' } });
  assert.equal(decideRegressionTest({ plan: files, branch: { code: 0, out: 'TAP version 13\n# Subtest: a\nok 1 - a\n1..1' }, base: { code: 1, out: 'SyntaxError' } }).rule, 'reproduced');
});

test('criterion tests: go test -json speaks for Go test files, and a parametrised .NET case answers to its bare name (#467)', () => {
  const note = ['## Acceptance criteria', '', '- AC1: met. Proven by `split/split_test.go` ("TestRoundsUp").', '- AC2: met. Proven by `Shop.Tests/SplitTests.cs` ("Rounds").'].join('\n');
  const goRun = { perTest: { source: 'go-json', tests: [t('TestRoundsUp', 'pass', { classname: 'example.com/shop/split' })], counts: {} } };
  const trxRun = { perTest: { source: 'trx', tests: [t('Rounds(x: 2.5)', 'fail', { classname: 'Shop.Tests.SplitTests' })], counts: {} } };
  const r = criterionEvidence({ note, runs: [goRun, trxRun] });
  assert.deepEqual(r.rows.map((row) => `${row.id} ${row.status}`), ['AC1 ran-passed', 'AC2 cited-failed']);
  assert.equal(quotedTestStatus('Shop.Tests.SplitTests.Rounds', trxRun.perTest.tests), 'failed');
});
