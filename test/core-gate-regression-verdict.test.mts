// Tests of the regression check, in factory/lib/core/gate/regression-verdict.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideRegressionTest,
  failureSignature,
  regressionPlan,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { RegressionVerdict } from '../factory/lib/core/gate/index.mts';
import { merged } from './core-gate-fixtures.mts';

// The regression check (#109): regressionPlan, decideRegressionTest and the stall brake's regression part. One block, so
// its fixtures add no top-level name (LF, CR and TAB are already top-level names in this file).
{
  const TAB = String.fromCharCode(9);
  const LF = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  const BS = String.fromCharCode(92);
  const row = (...fields: string[]): string => fields.join(TAB);
  // RG_BUG and RG_CFG: a bug job, and main's config with the command set.
  const RG_BUG = { type: 'bug' };
  const RG_CFG = merged(DEFAULT_CONFIG, { regression: { cmd: 'node --test {files}' } });
  // RG_NS: every status git prints, in an order that is not sorted.
  const RG_NS = [
    row('M', 'src/add.js'),
    row('A', 'test/zeta.test.js'),
    row('M', 'test/alpha.test.js'),
    row('R087', 'test/old.test.js', 'test/renamed.test.js'),
    row('C100', 'test/source.test.js', 'test/copy.test.js'),
    row('D', 'test/gone.test.js'),
    row('T', 'test/link.test.js'),
    row('A', 'test/__snapshots__/a.test.js.snap'),
    row('A', 'test/data.lock'),
    row('A', 'test/zeta.test.js'),
  ].join(LF);
  const withRegression = (regression: unknown): Config => merged(DEFAULT_CONFIG, { regression });
  const ruleOf = (input: unknown, cfg: unknown): string => regressionPlan(input, cfg).rule;
  const none = (rule: string): { rule: string; files: string[]; cmd: null } => ({ rule, files: [], cmd: null });

  test('regression check: DEFAULT_CONFIG.regression is off, right after checks (#109 AC1)', () => {
    assert.deepEqual(DEFAULT_CONFIG.regression, { cmd: null, paths: null });
    const keys = Object.keys(DEFAULT_CONFIG);
    assert.equal(keys[keys.indexOf('checks') + 1], 'regression');
  });

  test('regression check: regressionPlan reads its rules in order (#109 AC2)', () => {
    const input = { ...RG_BUG, nameStatus: RG_NS };
    assert.deepEqual(regressionPlan({ type: 'feature' }, withRegression({ cmd: 7 })), none('not-bug'));
    assert.equal(ruleOf({ type: 'chore', nameStatus: RG_NS }, RG_CFG), 'not-bug');
    assert.deepEqual(regressionPlan(input, withRegression({ cmd: null, paths: 'x' })), none('not-configured'));
    assert.deepEqual(regressionPlan(input, DEFAULT_CONFIG), none('not-configured'));
    assert.equal(ruleOf(input, { ...DEFAULT_CONFIG, regression: undefined }), 'not-configured');
    assert.equal(ruleOf(input, { ...DEFAULT_CONFIG, regression: null }), 'not-configured');
    assert.equal(ruleOf(input, withRegression({ cmd: undefined })), 'not-configured');
    const invalid = ['node --test {files}', { cmd: '  ' }, { cmd: 'a {files} {files}' }, { cmd: 'node --test {files}', paths: [] },
      { cmd: 'node --test {files}', paths: ['', 'x'] }, { cmd: 7 }, [{ cmd: 'node --test {files}' }], { cmd: 'node --test {files}', paths: 'test/*.js' },
      { cmd: 'node --test {files}', paths: [3] }];
    for (const regression of invalid) assert.deepEqual(regressionPlan(input, withRegression(regression)), none('config-invalid'), JSON.stringify(regression));
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('M', 'src/add.js') }, RG_CFG), 'no-test');
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', 'test/a b.test.js') }, RG_CFG), 'unsafe-path');
    assert.equal(ruleOf(input, RG_CFG), 'run');
    // A command with no {files} runs the whole suite as it is (#467).
    assert.deepEqual(regressionPlan(input, withRegression({ cmd: 'node --test' })), { rule: 'run', files: ['test/alpha.test.js', 'test/copy.test.js', 'test/renamed.test.js', 'test/zeta.test.js'], cmd: 'node --test', mode: 'suite' });
    // The slop globs come from cfg.slop: a value that is not a list counts as [], and entries that are not strings are skipped.
    const slopCfg = (slop: unknown): unknown => ({ regression: { cmd: 'x {files}' }, slop });
    const one = { ...RG_BUG, nameStatus: row('A', 'test/a.test.js') };
    assert.equal(ruleOf(one, slopCfg({ testPaths: 'test/**' })), 'no-test');
    assert.deepEqual(regressionPlan(one, slopCfg({ testPaths: [7, 'test/**'], generated: 'x' })).files, ['test/a.test.js']);
    assert.equal(ruleOf(one, slopCfg(null)), 'no-test');
  });

  test('regression check: the picked paths are the new sides of the test files, sorted once each (#109 AC3)', () => {
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: RG_NS }, RG_CFG), {
      rule: 'run',
      files: ['test/alpha.test.js', 'test/copy.test.js', 'test/renamed.test.js', 'test/zeta.test.js'],
      cmd: 'node --test test/alpha.test.js test/copy.test.js test/renamed.test.js test/zeta.test.js',
      mode: 'files',
    });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: RG_NS }, withRegression({ cmd: 'node --test {files}', paths: ['test/z*.js'] })).files, ['test/zeta.test.js']);
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: row('M', 'test/a.test.js') + CR + LF + row('A', 'test/b.test.js') }, RG_CFG).files, ['test/a.test.js', 'test/b.test.js']);
    for (const nameStatus of [row('M', 'src/add.js'), '', null, [null]]) assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus }, RG_CFG), none('no-test'), String(nameStatus));
    // 0, 1 and 2 rows: the empty case, the separator and the order.
    const template = withRegression({ cmd: 'run {files} --x' });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: '' }, template), none('no-test'));
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: row('A', 'test/b.test.js') }, template), { rule: 'run', files: ['test/b.test.js'], cmd: 'run test/b.test.js --x', mode: 'files' });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: [row('A', 'test/b.test.js'), row('A', 'test/a.test.js')].join(LF) }, template),
      { rule: 'run', files: ['test/a.test.js', 'test/b.test.js'], cmd: 'run test/a.test.js test/b.test.js --x', mode: 'files' });
    // A row without its path field, an empty status and an empty quoted path are skipped; a carriage return inside a row stays.
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: ['A', row('', 'test/a.test.js'), row('R100', 'test/a.test.js'), row('A', '""')].join(LF) }, RG_CFG), 'no-test');
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: row('A', 'test/a.test.js' + CR + CR) }, RG_CFG), { rule: 'unsafe-path', files: ['test/a.test.js' + CR], cmd: null });
  });

  test('regression check: a picked path outside the safe set gives unsafe-path, naming only those paths (#109 AC4)', () => {
    const nameStatus = [
      row('A', 'test/my file.test.js'),
      row('A', '"test/' + BS + '303' + BS + '251.test.js"'),
      row('A', 'test/-x.test.js'),
      row('A', 'test/a' + String.fromCharCode(160) + '.test.js'),
      row('A', 'test/a.test.js' + CR + 'x'),
      row('A', 'test/ok.test.js'),
    ].join(LF);
    const unsafe = ['test/my file.test.js', 'test/' + String.fromCharCode(233) + '.test.js', 'test/-x.test.js', 'test/a' + String.fromCharCode(160) + '.test.js', 'test/a.test.js' + CR + 'x'];
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus }, RG_CFG), { rule: 'unsafe-path', files: unsafe.sort(), cmd: null });
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', 'test/ok.test.js') }, RG_CFG), 'run');
    const any = withRegression({ cmd: 'x {files}', paths: ['**'] });
    for (const path of ['test//a.test.js', 'test/./a.test.js', 'test/../a.test.js', '/test/a.test.js', 'test/a.test.js/', 'test/a$b.test.js']) {
      assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', path) }, any), 'unsafe-path', path);
    }
    for (const path of ['test/.hidden/a_b-c.test.js', 'Test/A9.test.js', 'test/a-.test.js', 'test/...']) assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', path) }, any), 'run', path);
  });

  test('regression check: regressionPlan never throws, and grows linearly on branch text (#109 AC5)', () => {
    assert.deepEqual(regressionPlan(null, RG_CFG), none('not-bug'));
    assert.deepEqual(regressionPlan([null], RG_CFG), none('not-bug'));
    assert.deepEqual(regressionPlan(RG_BUG, null), none('not-configured'));
    assert.deepEqual(regressionPlan(RG_BUG, [null]), none('not-configured'));
    assert.deepEqual(regressionPlan(Symbol('x'), RG_CFG), none('not-bug'));
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: Symbol('x') }, RG_CFG), none('no-test'));
    const throwingType = Object.defineProperty({}, 'type', { get() { throw new Error('x'); } });
    assert.deepEqual(regressionPlan(throwingType, RG_CFG), none('config-invalid'));
    const throwingCfg = Object.defineProperty({}, 'regression', { get() { throw new Error('x'); } });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: RG_NS }, throwingCfg), none('config-invalid'));
    const linear = (label: string, make: (n: number) => string): void => assertLinear(`regressionPlan: ${label}`, (n) => { const input = { ...RG_BUG, nameStatus: make(n) }; return () => regressionPlan(input, RG_CFG); });
    linear('n rows', (n) => Array.from({ length: n }, (_, i) => row('A', 'test/t' + i + '.test.js')).join(LF));
    linear("one row of 'a/' n times", (n) => row('A', 'a/'.repeat(n)));
    linear('one quoted row of n octal escapes', (n) => row('A', '"' + (BS + '303').repeat(n) + '"'));
  });

  const RUN_PLAN = { rule: 'run', files: ['test/add.test.js', 'test/other.test.js'], cmd: 'node --test test/add.test.js test/other.test.js' };
  const decide = (over: Record<string, unknown>): RegressionVerdict => decideRegressionTest({ plan: RUN_PLAN, branch: { code: 0, out: '' }, base: { code: 0, out: '' }, baseRef: 'main', baseSha: 'abcdef1234567890', ...over });
  const planOnly = (rule: string, files: string[] = []): RegressionVerdict => decideRegressionTest({ plan: { rule, files, cmd: null }, branch: null, base: null });
  const NO_TEST = 'Regression check (no-test): this is a bug job, but the branch adds or changes no test file. Add a test that fails without the fix and passes with it.';

  test('regression check: decideRegressionTest reads the plan, then the branch run, the setup and the base run (#109 AC6)', () => {
    const rule = (over: Record<string, unknown>): string => decide(over).rule;
    assert.equal(rule({ branch: { code: 1 }, base: { code: 1 } }), 'fails-on-branch');
    assert.equal(rule({ branch: { code: 0 }, base: { setupFailed: { cmd: 'npm ci', code: 2 }, code: 0 } }), 'base-setup-failed');
    assert.equal(rule({ branch: { code: 0 }, base: { code: 0 } }), 'passes-on-base');
    assert.equal(rule({ branch: { code: 0 }, base: { code: 1 } }), 'reproduced');
    assert.equal(rule({ branch: { code: 0 }, base: null }), 'passes-on-base');
    for (const branch of [null, {}, { code: '0' }]) assert.equal(rule({ branch, base: { code: 1 } }), 'fails-on-branch', JSON.stringify(branch));
    assert.equal(rule({ branch: { code: 1 }, base: { setupFailed: { cmd: 'npm ci', code: 2 } } }), 'fails-on-branch');
    for (const code of [1.5, '1', null]) assert.equal(rule({ base: { code } }), 'passes-on-base', String(code));
    assert.equal(rule({ base: { setupFailed: [null], code: 1 } }), 'reproduced');
    assert.deepEqual(['not-configured', 'config-invalid', 'no-test', 'unsafe-path'].map((r) => planOnly(r).pass), [true, true, false, false]);
    assert.deepEqual(planOnly('not-bug'), { pass: true, rule: 'not-bug', reason: null, section: null });
    // A plan that is not run decides alone, whatever the runs say.
    assert.equal(decideRegressionTest({ plan: { rule: 'no-test', files: [], cmd: null }, branch: { code: 0 }, base: { code: 1 } }).rule, 'no-test');
    const failing: [Record<string, unknown>, boolean][] = [[{ branch: { code: 1 } }, true], [{ base: { setupFailed: { cmd: 'x', code: 1 } } }, false], [{ base: { code: 0 } }, true], [{ base: { code: 1 } }, false]];
    for (const [over, fails] of failing) assert.equal(decide(over).pass, !fails, JSON.stringify(over));
  });

  test('regression check: the four reasons, and none when the check passes (#109 AC7)', () => {
    assert.equal(planOnly('no-test').reason, NO_TEST);
    assert.equal(planOnly('unsafe-path', ['test/a b.js', 'test/-x.js']).reason,
      'Regression check (unsafe-path): the gate cannot pass `test/a b.js`, `test/-x.js` to a shell command on every system. Rename each so that every part of its path is non-empty, holds only ASCII letters, digits, ".", "_" and "-", does not start with "-", and is not "." or "..".');
    assert.equal(decide({ branch: { code: 2 } }).reason,
      'Regression check (fails-on-branch): the regression test files (`test/add.test.js`, `test/other.test.js`) fail on the branch: `node --test test/add.test.js test/other.test.js` exited with code 2. Make them pass with the fix. If the command cannot run these files, a human must fix `regression` in factory/factory.config.json on the base branch.');
    assert.ok(decide({ branch: null, plan: { ...RUN_PLAN, cmd: 7 } }).reason?.includes('fail on the branch: `?` exited with code ?.'));
    assert.equal(decide({}).reason,
      'Regression check (passes-on-base): the regression test files (`test/add.test.js`, `test/other.test.js`) pass on main at abcdef1 with the fix left out, so they do not reproduce the bug. Change them so that at least one test fails without the fix and passes with it.');
    assert.ok(decide({ baseRef: '', baseSha: null }).reason?.includes('pass on the base at an unknown commit with the fix left out'));
    for (const over of [{ base: { code: 1 } }, { base: { setupFailed: { cmd: 'x', code: 1 } } }]) assert.equal(decide(over).reason, null);
    for (const r of ['not-configured', 'config-invalid']) assert.equal(planOnly(r).reason, null);
  });

  test('regression check: the gate file section (#109 AC8)', () => {
    assert.equal(decide({}).section, [
      '## Regression test',
      '',
      'FAIL: Regression check (passes-on-base): the regression test files (`test/add.test.js`, `test/other.test.js`) pass on main at abcdef1 with the fix left out, so they do not reproduce the bug. Change them so that at least one test fails without the fix and passes with it.',
      '',
      '- Files: `test/add.test.js`, `test/other.test.js`',
      '- Command: `node --test test/add.test.js test/other.test.js`',
      '- On the branch: exit code 0',
      '- On main at abcdef1: exit code 0',
    ].join(LF));
    assert.equal(planOnly('no-test').section, '## Regression test' + LF + LF + 'FAIL: ' + NO_TEST);
    const head = ['- Files: `test/add.test.js`, `test/other.test.js`', '- Command: `node --test test/add.test.js test/other.test.js`', '- On the branch: exit code 0'];
    const lines = (over: Record<string, unknown>): string[] | undefined => decide(over).section?.split(LF).slice(2);
    assert.deepEqual(lines({ base: { code: 1 } }), ['PASS: the regression test files fail on the base code and pass on the branch.', '', ...head, '- On main at abcdef1: exit code 1', '- Judged by exit code: the per-test results of the two runs could not both be read.']);
    assert.deepEqual(lines({ branch: { code: 1 }, base: null })?.slice(-1), ['- On the branch: exit code 1']);
    assert.deepEqual(lines({ base: { setupFailed: { cmd: 'npm ci', code: 2 } } }),
      ['WARNING: this is a bug job, but the regression check did not finish: a setup command failed on the base code, so the test files were not run there.', '', ...head, '- On main at abcdef1: setup `npm ci` exit code 2']);
    assert.ok(decide({ base: { setupFailed: { cmd: 7 } } }).section?.endsWith('- On main at abcdef1: setup `?` exit code ?'));
    assert.equal(planOnly('not-configured').section, '## Regression test' + LF + LF + 'WARNING: this is a bug job, but the regression check did not run: `regression.cmd` is not set in factory/factory.config.json on the base branch. Set it to a command that runs only the test files put in place of `{files}`, such as `node --test {files}`, or to the project\'s whole test command (`dotnet test`, `mvn test`, `go test -json ./...`), which then runs on the base code with the branch\'s test files laid over it.');
    assert.equal(planOnly('config-invalid').section, '## Regression test' + LF + LF + 'WARNING: this is a bug job, but the regression check did not run: `regression` in factory/factory.config.json on the base branch is not valid. `regression.cmd` must be null or a non-blank string holding `{files}` at most once, `regression.paths` null or a non-empty list of non-empty strings, and `regression.results` null or a relative path inside the checkout, or a list of 1 to 20 of them.');
    assert.deepEqual(planOnly('unsafe-path', ['test/a b.js']).section?.split(LF).slice(-1), ['- Files: `test/a b.js`']);
  });

  test('regression check: no line break from a file, the command, the base or the setup reaches a reason or a section (#109 AC9)', () => {
    const plan = { rule: 'run', files: ['a.test.js' + LF + 'b'], cmd: 'node --test a.test.js' + LF + 'rm -rf x' };
    const failed = decideRegressionTest({ plan, branch: { code: 1 }, base: null, baseRef: 'ma' + LF + 'in', baseSha: 'abc' });
    assert.ok(failed.reason !== null && failed.section !== null);
    assert.ok(failed.reason.includes('node --test a.test.js rm -rf x'));
    assert.ok(failed.section.includes('node --test a.test.js rm -rf x'));
    assert.ok(failed.reason.includes('`a.test.js b`'));
    assert.ok(!failed.reason.includes(LF));
    const onBase = decideRegressionTest({ plan, branch: { code: 0 }, base: { code: 0 }, baseRef: 'ma' + LF + 'in', baseSha: 'abc' + CR + 'def123' });
    assert.ok(onBase.reason !== null);
    assert.ok(onBase.reason.includes('pass on ma in at abc def with'));
    assert.ok(!onBase.reason.includes(LF));
    const setup = decideRegressionTest({ plan, branch: { code: 0 }, base: { setupFailed: { cmd: 'npm' + LF + 'ci', code: 1 } }, baseRef: 'main', baseSha: 'abc' });
    assert.ok(setup.section !== null);
    assert.ok(setup.section.endsWith('setup `npm ci` exit code 1'));
  });

  test('regression check: decideRegressionTest never throws, and treats what the gate never builds as not-bug (#109 AC10)', () => {
    const notBug = { pass: true, rule: 'not-bug', reason: null, section: null };
    const throwingPlan = Object.defineProperty({}, 'plan', { get() { throw new Error('x'); } });
    const inputs = [null, [null], { plan: null }, { plan: [null] }, { plan: { rule: 'other' } }, Symbol('x'), throwingPlan, undefined, { plan: { rule: 'toString' } }];
    inputs.forEach((input, i) => assert.deepEqual(decideRegressionTest(input), notBug, `input ${i}`));
  });

  test('regression check: a failing rule and its files join the stall signature (#109 AC11)', () => {
    assert.deepEqual(failureSignature({ regression: { rule: 'passes-on-base', files: ['test/a.test.js', 'test/b.test.js'] } }).parts, ['regression passes-on-base: test/a.test.js test/b.test.js']);
    assert.deepEqual(failureSignature({ regression: { rule: 'no-test', files: [] } }).parts, ['regression no-test']);
    assert.deepEqual(failureSignature({ regression: { rule: 'unsafe-path', files: [7, 'test/a b.js'] } }).parts, ['regression unsafe-path: test/a b.js']);
    assert.deepEqual(failureSignature({ regression: { rule: 'fails-on-branch' } }).parts, ['regression fails-on-branch']);
    for (const regression of [{ rule: 'reproduced', files: ['x'] }, null, [null], { rule: 'base-setup-failed' }, 'passes-on-base']) {
      assert.deepEqual(failureSignature({ regression }).parts, [], JSON.stringify(regression));
    }
    assert.deepEqual(failureSignature(null), { signature: '', parts: [] });
    assert.deepEqual(failureSignature([null]), { signature: '', parts: [] });
    const sig = (files: unknown): string => failureSignature({ regression: { rule: 'passes-on-base', files } }).signature;
    assert.equal(sig(['test/a.test.js']), sig(['test/a.test.js']));
    assert.notEqual(sig(['test/a.test.js']), sig(['test/b.test.js']));
  });

  test('regression check: the bug playbook tells the builder what the gate runs (#109 AC24)', () => {
    assert.ok(DEFAULT_CONFIG.playbooks.bug.approach.includes('The failing test stays as the regression test. The gate runs the test files you add or change on the base code, where they must fail, and on the branch, where they must pass.'));
  });
}
