// Tests of factory/lib/core/new-tests.mts: a feature job's new tests that pass without the change (#695).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  NEW_TESTS_HEAD,
  NEW_TESTS_MAX_FILES,
  decideNewTests,
  newTestsConfigProblems,
  newTestsPlan,
} from '../factory/lib/core.mts';

const NT_CFG = { ...DEFAULT_CONFIG, regression: { cmd: 'node --test {files}', paths: null }, newTests: { mode: 'flag' } };
const block = { ...NT_CFG, newTests: { mode: 'block' } };
const t = (name: string, status: string, path: string[] = []) => ({ name, path, status });
const plan = (nameStatus: string, cfg: unknown = NT_CFG, type = 'feature') => newTestsPlan({ type, nameStatus }, cfg);

test('newTestsConfigProblems: missing or well formed is fine; anything else is named', () => {
  assert.deepEqual(newTestsConfigProblems({}), []);
  assert.deepEqual(newTestsConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(newTestsConfigProblems({ newTests: { mode: 'block' } }), []);
  assert.deepEqual(newTestsConfigProblems({ newTests: 'flag' }), ['newTests must be an object with mode.']);
  assert.deepEqual(newTestsConfigProblems({ newTests: { mode: 'loud', max: 3 } }), ['newTests.max is not a setting: use mode.', 'newTests.mode must be one of: off, flag, block.']);
  assert.equal(DEFAULT_CONFIG.newTests.mode, 'off', 'off by default');
});

test('newTestsPlan: off by default, a bug job is left to the regression check, and the regression plan\'s own rules pass through', () => {
  assert.equal(plan('A\ttest/a.test.js', DEFAULT_CONFIG).rule, 'off');
  assert.equal(plan('A\ttest/a.test.js', { ...NT_CFG, newTests: { mode: 'loud' } }).rule, 'off', 'an invalid setting runs nothing');
  assert.equal(plan('A\ttest/a.test.js', NT_CFG, 'bug').rule, 'bug');
  assert.equal(plan('A\ttest/a.test.js', { ...NT_CFG, regression: { cmd: null, paths: null } }).rule, 'not-configured');
  assert.equal(plan('A\ttest/a.test.js', { ...NT_CFG, regression: { cmd: 'x {files} {files}', paths: null } }).rule, 'config-invalid');
  assert.equal(plan('M\tsrc/a.js').rule, 'no-test');
  assert.equal(plan('A\ttest/a b.test.js').rule, 'unsafe-path');
  assert.equal(plan('A\ttest/a.test.js', { ...NT_CFG, regression: { cmd: 'go test -json ./...', paths: null } }).rule, 'suite-only');
  const many = Array.from({ length: NEW_TESTS_MAX_FILES + 1 }, (_, i) => `A\ttest/t${i}.test.js`).join('\n');
  assert.equal(plan(many).rule, 'too-many');
  // At merge time flags reach no reviewer, so only block mode runs there.
  assert.equal(newTestsPlan({ type: 'feature', nameStatus: 'A\ttest/a.test.js', merging: true }, NT_CFG).rule, 'off');
  assert.equal(newTestsPlan({ type: 'feature', nameStatus: 'A\ttest/a.test.js', merging: true }, block).rule, 'run');
});

test('newTestsPlan: one run per file, and a modified or renamed file also runs its own copy on the base', () => {
  const p = plan('A\ttest/new.test.js\nM\ttest/old.test.js\nR090\ttest/was.test.js\ttest/now.test.js\nM\tsrc/lib.js');
  assert.equal(p.rule, 'run');
  assert.equal(p.mode, 'flag');
  assert.deepEqual(p.files, [
    { file: 'test/new.test.js', status: 'added', from: null, cmd: 'node --test test/new.test.js', baseCmd: null },
    { file: 'test/now.test.js', status: 'modified', from: 'test/was.test.js', cmd: 'node --test test/now.test.js', baseCmd: 'node --test test/was.test.js' },
    { file: 'test/old.test.js', status: 'modified', from: 'test/old.test.js', cmd: 'node --test test/old.test.js', baseCmd: 'node --test test/old.test.js' },
  ]);
});

test('decideNewTests: a new test in an added file that passes on the base is listed under flag, and the gate passes', () => {
  const p = plan('A\ttest/new.test.js');
  const v = decideNewTests({ plan: p, runs: [{ file: 'test/new.test.js', laid: { tests: [t('adds', 'pass'), t('subtracts', 'fail')] } }], baseRef: 'main', baseSha: 'abcdef1234' });
  assert.equal(v.pass, true);
  assert.equal(v.rule, 'passes-on-base');
  assert.deepEqual(v.listed, [{ file: 'test/new.test.js', test: 'adds' }]);
  assert.equal(v.reason, null);
  assert.ok(v.section?.startsWith(`${NEW_TESTS_HEAD}\n\nThese new tests pass on main at abcdef1, the code before the change,`), v.section ?? '');
  assert.ok(v.section?.includes('A test that pins behaviour which must stay the same passes there for a fair reason'));
  assert.ok(v.section?.includes('\n- `test/new.test.js`: "adds"'));
  assert.deepEqual(v.record, { rule: 'passes-on-base', mode: 'flag', base: 'abcdef1234', files: 1, listed: 1, undecided: 0 });
});

test('decideNewTests: in a modified file only a test the base\'s own copy does not run is new; block mode fails the gate', () => {
  const p = plan('M\ttest/old.test.js', block);
  const base = { tests: [t('old one', 'pass', ['S']), t('old two', 'fail')] };
  const laid = { tests: [t('old one', 'pass', ['S']), t('old two', 'pass'), t('new one', 'pass', ['S']), t('new two', 'fail')] };
  const v = decideNewTests({ plan: p, runs: [{ file: 'test/old.test.js', base, laid }], baseRef: 'main', baseSha: 'abcdef1234' });
  assert.deepEqual(v.listed, [{ file: 'test/old.test.js', test: 'S > new one' }]);
  assert.equal(v.pass, false);
  assert.equal(v.reason, 'New tests (passes-on-base): 1 new test in `test/old.test.js` passes on main at abcdef1 without the change (listed under "New tests that pass without the change"). Make each one fail without the change.');
  assert.ok(v.section?.includes('FAIL: These new tests pass'));
  assert.deepEqual(v.files, ['test/old.test.js']);
});

test('decideNewTests: a failing new test, a file that did not load on the base, and an old test that passes are not listed', () => {
  const p = plan('A\ttest/new.test.js\nA\ttest/load.test.js\nM\ttest/old.test.js');
  const v = decideNewTests({ plan: p, runs: [
    { file: 'test/load.test.js', laid: { tests: [t('test/load.test.js', 'fail')] } },
    { file: 'test/new.test.js', laid: { tests: [t('adds', 'fail')] } },
    { file: 'test/old.test.js', base: { tests: [t('old', 'pass')] }, laid: { tests: [t('old', 'pass')] } },
  ], baseRef: 'main', baseSha: 'abcdef1234' });
  assert.deepEqual([v.pass, v.rule, v.listed], [true, 'none-pass', []]);
  assert.equal(v.section, `${NEW_TESTS_HEAD}\n\nPASS: no new test passes on main at abcdef1 without the change.`);
});

test('decideNewTests: without per-test results it could not tell and passes; a modified file without its base names is never listed', () => {
  const p = plan('A\ttest/new.test.js\nM\ttest/old.test.js', block);
  const none = decideNewTests({ plan: p, runs: [{ file: 'test/new.test.js', laid: { tests: null } }, { file: 'test/old.test.js', base: { tests: null }, laid: { tests: [t('new', 'pass')] } }] });
  assert.deepEqual([none.pass, none.rule, none.listed, none.undecided], [true, 'could-not-tell', [], ['test/new.test.js', 'test/old.test.js']]);
  assert.ok(none.section?.includes('Could not tell'));
  const some = decideNewTests({ plan: p, runs: [{ file: 'test/new.test.js', laid: { tests: [t('a', 'pass')] } }, { file: 'test/old.test.js', base: null, laid: { tests: [t('b', 'pass')] } }] });
  assert.deepEqual(some.listed, [{ file: 'test/new.test.js', test: 'a' }]);
  assert.ok(some.section?.includes('Could not tell for `test/old.test.js`'));
});

test('decideNewTests: notes where it did not run, nothing when off, for a bug job or with no test file, and never throws', () => {
  for (const [cfg, nameStatus, rule] of [
    [{ ...NT_CFG, regression: { cmd: null, paths: null } }, 'A\ttest/a.test.js', 'not-configured'],
    [{ ...NT_CFG, regression: { cmd: 'go test ./...', paths: null } }, 'A\ttest/a.test.js', 'suite-only'],
  ] as const) {
    const v = decideNewTests({ plan: plan(nameStatus, cfg) });
    assert.deepEqual([v.pass, v.rule, v.record], [true, rule, { rule }]);
    assert.ok(v.section?.startsWith(`${NEW_TESTS_HEAD}\n\n`));
  }
  assert.deepEqual(decideNewTests({ plan: plan('A\ttest/a.test.js'), setupFailed: true }).rule, 'setup-failed');
  for (const p of [plan('A\ttest/a.test.js', DEFAULT_CONFIG), plan('A\ttest/a.test.js', NT_CFG, 'bug'), plan('M\tsrc/a.js')]) {
    const v = decideNewTests({ plan: p });
    assert.deepEqual([v.pass, v.section, v.record], [true, null, null]);
  }
  for (const bad of [null, 1, { plan: 'x' }, { plan: { rule: 'run', mode: 'flag', files: 3 } }]) assert.equal(decideNewTests(bad).pass, true);
});
