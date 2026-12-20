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
  evidenceConfigProblems,
  evidenceMode,
  quotedTestStatus,
  readTestResults,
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
