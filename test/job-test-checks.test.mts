// End-to-end tests of the job program: the gate's regression, criterion-test, mutation and acceptance checks, in factory/cli/job/test-checks.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  alive,
  shWithin,
} from '../factory/lib/env.mts';
import { dig } from '../factory/lib/core/values.mts';
import {
  CRITERIA,
  ROOT_CAUSE,
} from './job-fixtures.mts';
import {
  createJob,
  jobText,
  makeRepo,
  onMain,
  passAllReviews,
  present,
  specDone,
  str,
  toBuild,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

// The regression check (#109). Main's lib.js subtracts; a bug job fixes it to add, with a test file that fails on main
// (ADD_FAILS), passes on both sides (ADD_PASSES) or fails on both (ADD_BROKEN).
const RG_HEAD = "const test = require('node:test');\nconst assert = require('node:assert');\n";
const addTest = (assertion: string) => `${RG_HEAD}const add = require('../lib.js');\ntest('adds', () => ${assertion});\n`;
const ADD_FAILS = addTest('assert.equal(add(1, 2), 3)');
const ADD_PASSES = addTest('assert.equal(add(2, 0), 2)');
const ADD_BROKEN = addTest('assert.equal(add(1, 2), 4)');
const RG_SUB = 'module.exports = (a, b) => a - b;\n';
const RG_FIX: [string, string] = ['lib.js', 'module.exports = (a, b) => a + b;\n'];
const RG_CONFIG = { regression: { cmd: 'node --test {files}' } };
const RG_MAIN: [string, string][] = [['lib.js', RG_SUB], ['test/other.test.js', `${RG_HEAD}test('other', () => assert.ok(true));\n`]];
// The AC12 commits: the fix, the test that reproduces the bug, and a change to a test file that passes on main.
const RG_REPRODUCED: [string, string][] = [RG_FIX, ['test/add.test.js', ADD_FAILS], ['test/other.test.js', `${RG_HEAD}test('other', () => assert.ok(true));\ntest('other again', () => assert.ok(true));\n`]];

const writeAt = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

// A job of `type` after `main` ([path, text] pairs) was committed on main, with `files` committed on its branch.
function regressionJob(r: Repo, files: [string, string][], { type = 'bug', main = RG_MAIN }: { type?: string; main?: [string, string][] } = {}) {
  for (const [path, text] of main) {
    mkdirSync(dirname(join(r.root, path)), { recursive: true });
    onMain(r, path, text);
  }
  const id = toBuild(r, 'Fix add', undefined, type);
  if (type === 'bug') r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${ROOT_CAUSE}`);
  specDone(r, id);
  const wt = worktreeOf(r.state(id));
  for (const [path, text] of files) writeAt(wt, path, text);
  const [last, text] = present(files.at(-1), 'the last file the job commits');
  r.commit(id, last, text);
  return id;
}

const rgBase = (r: Repo, id: string) => join(r.root, '.factory', 'worktrees', `${id}.base`);
const rgWorktrees = (r: Repo, id: string) => r.g('worktree', 'list', '--porcelain').split(/\r?\n/).filter((l) => l.startsWith('worktree ') && l.replace(/\\/g, '/').endsWith(`${id}.base`));
const rgLogs = (r: Repo, id: string) => readdirSync(join(r.root, 'factory', 'jobs', id)).filter((name) => name.startsWith('gate-1-regression-'));
const mustFix = (text: string) => text.split(/\r?\n/).filter((l) => l.startsWith('- Regression check'));
// The branch's config with `"regression": { "cmd": null }` added: the job's own config cannot turn the check off.
const branchConfigOff = (r: Repo, id: string) => {
  const config = JSON.parse(readFileSync(join(worktreeOf(r.state(id)), 'factory', 'factory.config.json'), 'utf8'));
  return ['factory/factory.config.json', JSON.stringify({ ...config, regression: { cmd: null } }, null, 2)] as const;
};

test('regression check: a test that fails on the base and passes on the branch passes the gate, and the base worktree is gone (#109 AC12)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    mkdirSync(rgBase(r, id), { recursive: true });
    writeFileSync(join(rgBase(r, id), 'stale.txt'), 'left over\n');
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const main = r.g('rev-parse', 'main').trim();
    assert.ok(jobText(r, id, 'gate-1.md').includes([
      '## Regression test',
      '',
      'PASS: the regression test files fail on the base code and pass on the branch.',
      '',
      '- Files: `test/add.test.js`, `test/other.test.js`',
      '- Command: `node --test test/add.test.js test/other.test.js`',
      '- On the branch: exit code 0',
      `- On main at ${main.slice(0, 7)}: exit code 1`,
    ].join('\n')), jobText(r, id, 'gate-1.md'));
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual([regression.rule, regression.files, regression.base, regression.branch.code, regression.baseRun.code],
      ['reproduced', ['test/add.test.js', 'test/other.test.js'], main, 0, 1]);
    assert.equal(typeof regression.branch.ms, 'number');
    assert.equal(typeof regression.baseRun.ms, 'number');
    assert.equal(existsSync(rgBase(r, id)), false);
    assert.deepEqual(rgWorktrees(r, id), []);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: worktreeOf(r.state(id)), encoding: 'utf8' }), '');
  } finally { r.cleanup(); }
});

test('regression check: a test that also passes on the base fails the gate, writes its log, and stalls the second time; the branch cannot turn it off (#109 AC13)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES]]);
    r.commit(id, ...branchConfigOff(r, id));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.gateFailures], ['build', 1]);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.split(/\r?\n/).some((l) => l.startsWith('- Regression check (passes-on-base): the regression test files (`test/add.test.js`) pass on main at')), gate);
    assert.ok(gate.includes('gate-1-regression-base.log'));
    assert.match(jobText(r, id, 'gate-1-regression-base.log'), /adds/);
    const section = gate.indexOf('## Regression test');
    assert.ok(section >= 0 && gate.indexOf('### Output of', section) > section, gate);
    assert.equal(present(present(s.lastGate).regression).rule, 'passes-on-base');
    r.job('gate', id);
    const again = r.state(id);
    assert.equal(again.stage, 'needs-human');
    assert.ok(present(again.blockedReason).includes('regression passes-on-base: test/add.test.js'), present(again.blockedReason));
  } finally { r.cleanup(); }
});

test('regression check: a test that fails on the branch fails the gate before any base worktree is made (#109 AC14)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_BROKEN]]);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(mustFix(jobText(r, id, 'gate-1.md')).some((l) => l.startsWith('- Regression check (fails-on-branch):')));
    assert.match(jobText(r, id, 'gate-1-regression-branch.log'), /adds/);
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual([regression.rule, regression.files, regression.base, regression.branch.code, regression.baseRun], ['fails-on-branch', ['test/add.test.js'], null, 1, null]);
  } finally { r.cleanup(); }
});

test('regression check: a bug job with no test file fails the gate (#109 AC15)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX]);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').split(/\r?\n/).includes('- Regression check (no-test): this is a bug job, but the branch adds or changes no test file. Add a test that fails without the fix and passes with it.'));
    assert.deepEqual(present(r.state(id).lastGate).regression, { rule: 'no-test', files: [], base: null, branch: null, baseRun: null });
    assert.deepEqual(rgLogs(r, id), []);
  } finally { r.cleanup(); }
});

test('regression check: a job that is not a bug is not checked, and a bug job without the command gets a warning (#109 AC16, AC17)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES]], { type: 'chore' });
    r.commit(id, ...branchConfigOff(r, id));
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const lines = jobText(r, id, 'gate-1.md').split(/\r?\n/);
    assert.equal(lines.includes('## Regression test'), false);
    assert.deepEqual(mustFix(lines.join('\n')), []);
    assert.equal(Object.hasOwn(present(r.state(id).lastGate), 'regression'), false);
    assert.equal(existsSync(rgBase(r, id)), false);
  } finally { r.cleanup(); }
  const plain = makeRepo();
  try {
    const id = regressionJob(plain, RG_REPRODUCED);
    const out = plain.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    assert.ok(jobText(plain, id, 'gate-1.md').includes('## Regression test\n\nWARNING: this is a bug job, but the regression check did not run: `regression.cmd` is not set in factory/factory.config.json on the base branch. Set it to a command that runs only the test files put in place of `{files}`, such as `node --test {files}`, or to the project\'s whole test command'));
    assert.deepEqual(present(plain.state(id).lastGate).regression, { rule: 'not-configured', files: [], base: null, branch: null, baseRun: null });
  } finally { plain.cleanup(); }
});

test('regression check: a setup that fails on the base code leaves a warning and passes (#109 AC18)', () => {
  const setup = 'node -e "process.exit(3)"';
  const r = makeRepo({ ...RG_CONFIG, setup: [setup] });
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const main = r.g('rev-parse', 'main').trim();
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('WARNING: this is a bug job, but the regression check did not finish: a setup command failed on the base code, so the test files were not run there.'), gate);
    assert.ok(gate.split(/\r?\n/).includes(`- On main at ${main.slice(0, 7)}: setup \`${setup}\` exit code 3`), gate);
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual(regression.baseRun, { setupFailed: { cmd: setup, code: 3 } });
    assert.deepEqual([regression.rule, regression.base], ['base-setup-failed', main]);
  } finally { r.cleanup(); }
});

test('regression check: a test file the base worktree cannot take stops the gate with an error and removes the worktree (#109 AC19)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    onMain(r, 'lib.js', RG_SUB);
    const main = onMain(r, 'test', 'x\n');
    const id = toBuild(r, 'Fix add', undefined, 'bug');
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${ROOT_CAUSE}`);
    specDone(r, id);
    const wt = worktreeOf(r.state(id));
    rmSync(join(wt, 'test'));
    writeAt(wt, ...RG_FIX);
    writeAt(wt, 'test/add.test.js', ADD_FAILS);
    r.commit(id, 'test/add.test.js', ADD_FAILS);
    const res = r.job('gate', id);
    assert.equal(res.code, 1, res.out);
    assert.match(res.out, new RegExp(`ERROR: Could not lay the branch's test files over main at ${main.slice(0, 7)} for the regression check \\([A-Za-z]+\\)\\.`));
    assert.equal(r.state(id).stage, 'gate');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md')), false);
    assert.equal(existsSync(rgBase(r, id)), false);
    assert.deepEqual(rgWorktrees(r, id), []);
  } finally { r.cleanup(); }
});

test('regression check: the base check at merge time runs it again (#109 AC20)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [['lib.js', 'module.exports = (a, b) => a + b;\n'], ['test/add.test.js', ADD_FAILS]], {
      main: [['lib.js', "module.exports = require('./impl.js');\n"], ['impl.js', RG_SUB]],
    });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(present(r.state(id).lastGate).regression).rule, 'reproduced');
    passAllReviews(r, id);
    onMain(r, 'impl.js', 'module.exports = (a, b) => a + b;\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round], ['build', 2]);
    assert.ok(jobText(r, id, 'base-1.md').split(/\r?\n/).some((l) => l.startsWith('- Regression check (passes-on-base):')), jobText(r, id, 'base-1.md'));
  } finally { r.cleanup(); }
});

test('regression check: a gate that stops before its checks runs no regression check (#109 AC33)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.split(/\r?\n/).some((l) => l.startsWith('- The pull request description (pr.md in the job folder) is missing')), gate);
    assert.equal(gate.split(/\r?\n/).includes('## Regression test'), false);
    assert.deepEqual(mustFix(gate), []);
    assert.equal(Object.hasOwn(present(r.state(id).lastGate), 'regression'), false);
    assert.deepEqual(rgLogs(r, id), []);
    assert.equal(existsSync(rgBase(r, id)), false);
  } finally { r.cleanup(); }
});

test('regression check: a regression log that cannot be written stops the gate with an error (#109 AC34)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES]]);
    mkdirSync(join(r.root, 'factory', 'jobs', id, 'gate-1-regression-base.log'));
    const res = r.job('gate', id);
    assert.equal(res.code, 1, res.out);
    assert.ok(res.out.includes('ERROR: Could not write gate-1-regression-base.log in the job folder (EISDIR).'), res.out);
    assert.equal(r.state(id).stage, 'gate');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md')), false);
    assert.equal(existsSync(rgBase(r, id)), false);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- new tests that pass without the change (#695)

// A feature job with the same fix: test/add.test.js is added (ADD_PASSES passes on main, ADD_FAILS does not), and
// test/other.test.js, which main already has, gains a test that passes on main too.
const NT_OTHER: [string, string] = ['test/other.test.js', `${RG_HEAD}test('other', () => assert.ok(true));\ntest('other again', () => assert.ok(true));\n`];
const ntConfig = (mode: string) => ({ ...RG_CONFIG, newTests: { mode } });

test('new tests: under flag a new test that passes on the base is listed by file and name, the gate passes, and status counts it (#695)', () => {
  const r = makeRepo(ntConfig('flag'));
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES], NT_OTHER], { type: 'feature' });
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const main = r.g('rev-parse', 'main').trim();
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes(`## New tests that pass without the change\n\nThese new tests pass on main at ${main.slice(0, 7)}, the code before the change,`), gate);
    assert.ok(gate.includes('\n- `test/add.test.js`: "adds"\n- `test/other.test.js`: "other again"'), gate);
    assert.equal(gate.includes('"other"'), false, 'the test main already has is not listed');
    assert.equal(gate.includes('## Regression test'), false, 'a feature job gets no regression check');
    assert.deepEqual(present(r.state(id).lastGate).newTests, { rule: 'passes-on-base', mode: 'flag', base: main, files: 2, listed: 2, undecided: 0 });
    assert.equal(Object.hasOwn(present(r.state(id).lastGate), 'regression'), false);
    assert.equal(existsSync(rgBase(r, id)), false);
    assert.deepEqual(rgWorktrees(r, id), []);
    assert.ok(r.job('status', id).out.includes('new tests: 2 pass on the base code without the change\n'));
  } finally { r.cleanup(); }
});

test('new tests: under block a new test that passes on the base fails the gate and stalls the second time; one that fails there passes (#695)', () => {
  const r = makeRepo(ntConfig('block'));
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES]], { type: 'feature' });
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.split(/\r?\n/).some((l) => l.startsWith('- New tests (passes-on-base): 1 new test in `test/add.test.js` passes on main at')), gate);
    assert.equal(dig(r.state(id).lastGate, 'newTests', 'rule'), 'passes-on-base');
    r.job('gate', id);
    const again = r.state(id);
    assert.equal(again.stage, 'needs-human');
    assert.ok(present(again.blockedReason).includes('new-tests passes-on-base: test/add.test.js'), present(again.blockedReason));
  } finally { r.cleanup(); }
  const clean = makeRepo(ntConfig('block'));
  try {
    const id = regressionJob(clean, [RG_FIX, ['test/add.test.js', ADD_FAILS]], { type: 'feature' });
    assert.match(clean.job('gate', id).out, /Gate PASSED/);
    assert.equal(dig(clean.state(id).lastGate, 'newTests', 'rule'), 'none-pass');
  } finally { clean.cleanup(); }
});

test('new tests: a bug job is left to the regression check, and without regression.cmd a feature job gets a note and passes (#695)', () => {
  const r = makeRepo(ntConfig('block'));
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.equal(gate.includes('## New tests that pass without the change'), false, gate);
    assert.equal(Object.hasOwn(present(r.state(id).lastGate), 'newTests'), false);
    assert.equal(present(present(r.state(id).lastGate).regression).rule, 'reproduced');
  } finally { r.cleanup(); }
  const plain = makeRepo({ newTests: { mode: 'block' } });
  try {
    const id = regressionJob(plain, [RG_FIX, ['test/add.test.js', ADD_PASSES]], { type: 'feature' });
    assert.match(plain.job('gate', id).out, /Gate PASSED/);
    assert.ok(jobText(plain, id, 'gate-1.md').includes('## New tests that pass without the change\n\nNot checked: `regression.cmd` is not set'));
    assert.deepEqual(present(plain.state(id).lastGate).newTests, { rule: 'not-configured' });
  } finally { plain.cleanup(); }
});

// ---------------------------------------------------------------- code growth (#110)

// The regression check, test by test: with node --test TAP output, the gate names the tests that reproduce the bug, and
// warns when the base run failed only because a test never ran there.
const RG_TAP = { regression: { cmd: 'node --test --test-reporter=tap {files}' } };
const SUM_TEST = `${RG_HEAD}const sum = require('../sum.js');\ntest('sums', () => assert.equal(sum([1, 2]), 3));\n`;

test('regression check by test: the gate names the test that fails on the base and passes on the branch', () => {
  const r = makeRepo(RG_TAP);
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- Reproduced by: "adds"\n'), gate);
    assert.deepEqual(present(present(r.state(id).lastGate).regression).byTest, { reproduced: 1, missing: 0 });
  } finally { r.cleanup(); }
});

test('regression check by test: a test file that does not load on the base code is a warning, not a reproduction', () => {
  const r = makeRepo(RG_TAP);
  try {
    const id = regressionJob(r, [['sum.js', 'module.exports = (xs) => xs.reduce((a, b) => a + b, 0);\n'], ['test/sum.test.js', SUM_TEST]]);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('WARNING: the regression test files fail on the base code, but no test in them fails there by its own assertion: "sums" did not run on the base code at all'), gate);
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual([regression.rule, regression.byTest], ['not-reproduced-by-test', { reproduced: 0, missing: 1 }]);
  } finally { r.cleanup(); }
});

test('regression check, whole suite: a command with no {files} runs every test on the base with the branch tests laid over it (#467)', () => {
  const r = makeRepo({ regression: { cmd: 'node --test --test-reporter=tap' } });
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- Runs the whole suite: on the base code, with the files above laid over it, the tests are compared one by one.\n'), gate);
    assert.ok(gate.includes('- Reproduced by: "adds"\n'), gate);
    assert.deepEqual(present(present(r.state(id).lastGate).regression).byTest, { reproduced: 1, missing: 0 });
  } finally { r.cleanup(); }
});

// Criterion tests: the build note's quoted test names are looked up among the tests the gate's checks ran.
const EV_TEST = `const test = require('node:test');\ntest('splits evenly (#1 AC1)', () => {});\n`;
const EV_CHECKS = { checks: [{ name: 'test', cmd: 'node --test --test-reporter=tap test/split.test.js' }] };
function evidenceJob(r: Repo, note: string) {
  const id = toBuild(r, 'Split evenly');
  specDone(r, id);
  writeAt(worktreeOf(r.state(id)), 'test/split.test.js', EV_TEST);
  r.commit(id, 'test/split.test.js', EV_TEST);
  r.jobFile(id, 'build-1.md', `# Build, round 1\n\n## Acceptance criteria\n- AC1: met. ${note}\n`);
  return id;
}

test('criterion tests: a quoted test that ran and passed proves its criterion, and the gate record keeps the status', () => {
  const r = makeRepo({ ...EV_CHECKS, evidence: 'block' });
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js` ("splits evenly (#1 AC1)").');
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('| AC1 | ran-passed | "splits evenly (#1 AC1)" passed |'), gate);
    assert.ok(gate.includes('  Per-test results: 1 test read from the node --test TAP output: 1 passed, 0 failed, 0 skipped.'), gate);
    assert.deepEqual(present(r.state(id).lastGate).criterionTests, { mode: 'block', readable: true, statuses: { AC1: 'ran-passed' } });
    const proof = JSON.parse(jobText(r, id, 'evidence-1.json'));
    assert.deepEqual([proof.version, proof.round, proof.criteria[0].run, proof.checks[0].tests], [1, 1, 'ran-passed', { source: 'node-tap', pass: 1, fail: 0, skip: 0 }]);
    const body = r.job('pr-preview', id).out;
    assert.ok(body.includes('### Evidence\n\nBuilt from `evidence-1.json`'), body);
    assert.ok(body.includes('| AC1 | tests | "splits evenly (#1 AC1)" passed |'), body);
  } finally { r.cleanup(); }
});

test('criterion tests: with evidence block, a quoted test that never ran fails the gate and the job goes back to build', () => {
  const r = makeRepo({ ...EV_CHECKS, evidence: 'block' });
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js` ("splits fairly").');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- An acceptance criterion is proved by a test that did not run and pass'), gate);
    assert.ok(gate.includes('| AC1 | cited-not-run | "splits fairly" not-run |'), gate);
    assert.ok(gate.includes('These block the gate (evidence: block):'), gate);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('criterion tests: by default (block, #466) a test file cited with no name fails the gate', () => {
  const r = makeRepo(EV_CHECKS);
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js`.');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('These block the gate (evidence: block):'));
  } finally { r.cleanup(); }
});

test('criterion tests: under evidence: flag a test file cited with no name is a warning and the gate passes', () => {
  const r = makeRepo({ ...EV_CHECKS, evidence: 'flag' });
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js`.');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('| AC1 | no-test-named | - |'), gate);
    assert.ok(gate.includes('Warnings, not blocking (evidence: flag):'), gate);
  } finally { r.cleanup(); }
});

// The cited tests' layers (#709): the spec plans AC1 as an integration test, and main's config declares every file under
// test/ a unit test, so the note's quoted test is below the plan.
const LAYER_PLAN = '\n## Test plan\n\n| Criterion | Layer | Why |\n|---|---|---|\n| AC1 | integration | it reads the committed file back from disk |\n';
const layerConfig = (gate: string) => ({ ...EV_CHECKS, evidence: 'block', testPlan: { mode: 'flag', gate, paths: { unit: ['test/**'] } } });
function layerJob(r: Repo) {
  const id = toBuild(r, 'Split evenly');
  r.jobFile(id, 'spec.md', `${jobText(r, id, 'spec.md')}${LAYER_PLAN}`);
  specDone(r, id);
  assert.deepEqual(dig(r.state(id), 'testPlan', 'layers'), { AC1: ['integration'] }, 'spec-done kept the plan');
  writeAt(worktreeOf(r.state(id)), 'test/split.test.js', EV_TEST);
  r.commit(id, 'test/split.test.js', EV_TEST);
  r.jobFile(id, 'build-1.md', '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `test/split.test.js` ("splits evenly (#1 AC1)").\n');
  return id;
}

test('test layers: a cited unit test for an integration criterion is a warning under flag, recorded once, and fails the gate under block (#709)', () => {
  const r = makeRepo(layerConfig('flag'));
  try {
    const id = layerJob(r);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('\n## Test layers\n\n'), gate);
    assert.ok(gate.includes('| AC1 | integration | "splits evenly (#1 AC1)" in test/split.test.js (unit) | below-plan |'), gate);
    assert.ok(gate.includes('Warnings, not blocking (testPlan.gate: flag).'), gate);
    assert.deepEqual(present(r.state(id).lastGate).testLayers, { mode: 'flag', rule: 'judged', matches: 0, below: 1, cannotTell: 0, verdicts: { AC1: 'below-plan' } });
    const layered = (r.state(id).sloppyWork ?? []).filter((e) => e.kind === 'gate-test-layer-below-plan');
    assert.deepEqual(layered.map((e) => [e.stage, e.round, e.detail]), [['build', 1, 'AC1']]);
  } finally { r.cleanup(); }
  const b = makeRepo(layerConfig('block'));
  try {
    const id = layerJob(b);
    assert.match(b.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(b, id, 'gate-1.md');
    assert.ok(gate.includes('- Test layers (below-plan): AC1 is proven only by tests of a layer the spec\'s Test plan does not name for it'), gate);
    assert.ok(gate.includes('These block the gate (testPlan.gate: block):'), gate);
    assert.equal(b.state(id).stage, 'build');
    assert.equal((b.state(id).sloppyWork ?? []).some((e) => e.kind === 'gate-test-layer-below-plan'), false, 'a blocked gate records no sloppy work for it');
  } finally { b.cleanup(); }
});

// A planned property test (#714): the spec plans AC1 as a property test, and the gate reads the cited file's text for a
// property-testing library. The plain test imports none; the other tries to load fast-check, so its text names it.
const PROPERTY_PLAN = '\n## Test plan\n\n| Criterion | Layer | Why |\n|---|---|---|\n| AC1 | property | the split must hold for every list length |\n';
const PROPERTY_LINE = 'AC1 is planned as a property test; none of its cited test files imports a property-testing library the factory knows for its language.';
function propertyJob(r: Repo, text: string) {
  const id = toBuild(r, 'Split evenly');
  r.jobFile(id, 'spec.md', `${jobText(r, id, 'spec.md')}${PROPERTY_PLAN}`);
  specDone(r, id);
  writeAt(worktreeOf(r.state(id)), 'test/split.test.js', text);
  r.commit(id, 'test/split.test.js', text);
  r.jobFile(id, 'build-1.md', '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `test/split.test.js` ("splits evenly (#1 AC1)").\n');
  return id;
}

test('property tests: a planned property test whose cited file imports no library is flagged even under block, never failing the gate (#714)', () => {
  const r = makeRepo(layerConfig('block'));
  try {
    const id = propertyJob(r, EV_TEST);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('\n## Test layers\n\n'), gate);
    assert.ok(gate.includes(PROPERTY_LINE), gate);
    assert.deepEqual(dig(r.state(id).lastGate, 'testLayers', 'property'), { seen: [], notSeen: ['AC1'], cannotTell: [] });
    const flagged = (r.state(id).sloppyWork ?? []).filter((e) => e.kind === 'gate-property-not-seen');
    assert.deepEqual(flagged.map((e) => [e.stage, e.round, e.detail]), [['build', 1, 'AC1']]);
  } finally { r.cleanup(); }
  const s = makeRepo(layerConfig('flag'));
  try {
    const id = propertyJob(s, `${EV_TEST}try { require('fast-check'); } catch {}\n`);
    assert.match(s.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(s, id, 'gate-1.md');
    assert.equal(gate.includes(PROPERTY_LINE), false, gate);
    assert.deepEqual(dig(s.state(id).lastGate, 'testLayers', 'property'), { seen: ['AC1'], notSeen: [], cannotTell: [] });
    assert.equal((s.state(id).sloppyWork ?? []).some((e) => e.kind === 'gate-property-not-seen'), false);
  } finally { s.cleanup(); }
});

// A data change proven only by unit tests (#712): main's config declares src/db/ as code that talks to a service and
// every file under test/ a unit test, and the job changes src/db/users.js citing only its unit test.
const servicesConfig = (mode: string) => ({ ...EV_CHECKS, evidence: 'block', testPlan: { mode: 'flag', gate: 'flag', paths: { unit: ['test/**'] } }, services: { mode, paths: ['src/db/**'] } });
const DB_USERS = 'module.exports = (rows) => rows.map((row) => row.username);\n';
function dataJob(r: Repo) {
  const id = toBuild(r, 'Split evenly');
  specDone(r, id);
  const wt = worktreeOf(r.state(id));
  writeAt(wt, 'src/db/users.js', DB_USERS);
  writeAt(wt, 'test/split.test.js', EV_TEST);
  r.commit(id, 'test/split.test.js', EV_TEST);
  r.jobFile(id, 'build-1.md', '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `test/split.test.js` ("splits evenly (#1 AC1)").\n');
  return id;
}

test('data changes: a changed services path with only a unit test cited is a warning under flag, recorded once, and fails the gate under block (#712)', () => {
  const r = makeRepo(servicesConfig('flag'));
  try {
    const id = dataJob(r);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('\n## Data changes\n\nThe diff changes data paths (src/db/users.js), and every test the build note cites is in a path declared as another layer: test/split.test.js (unit).'), gate);
    assert.ok(gate.includes('Warning, not blocking (services.mode: flag).'), gate);
    // No services.run is declared, so the services check (#721) records no-services beside it.
    assert.deepEqual(present(r.state(id).lastGate).dataChange, { mode: 'flag', verdict: 'unit-only', paths: ['src/db/users.js'], services: { verdict: 'no-services', mocked: 0, files: 0 } });
    const flagged = (r.state(id).sloppyWork ?? []).filter((e) => e.kind === 'gate-data-change-unit-only');
    assert.deepEqual(flagged.map((e) => [e.stage, e.round, e.detail]), [['build', 1, '1 data path']]);
  } finally { r.cleanup(); }
  const b = makeRepo(servicesConfig('block'));
  try {
    const id = dataJob(b);
    assert.match(b.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(b, id, 'gate-1.md');
    assert.ok(gate.includes('- Data changes (unit-only): src/db/users.js changed, and no cited test is in a path declared as integration, journey or model'), gate);
    assert.ok(gate.includes('This blocks the gate (services.mode: block).'), gate);
    assert.equal(b.state(id).stage, 'build');
    assert.equal((b.state(id).sloppyWork ?? []).some((e) => e.kind === 'gate-data-change-unit-only'), false, 'a blocked gate records no sloppy work for it');
  } finally { b.cleanup(); }
});

// Test strength by layer (#725): a job whose spec plans AC1 as integration changes a services path and cites only its
// unit test, with main's one check marked fast and a 1 ms limit. Status shows what its gate recorded, by layer, and
// stats totals it with the job's id among the data-path jobs proven only by unit tests.
test('test layers summary: status shows what the gate recorded of a job\'s tests by layer, and stats totals it (#725)', () => {
  const r = makeRepo({ checks: [{ ...EV_CHECKS.checks[0], fast: true }], fastCheckMs: 1, evidence: 'block', testPlan: { mode: 'flag', gate: 'flag', paths: { unit: ['test/**'] } }, services: { mode: 'flag', paths: ['src/db/**'] } });
  try {
    const id = toBuild(r, 'Split evenly');
    r.jobFile(id, 'spec.md', `${jobText(r, id, 'spec.md')}${LAYER_PLAN}`);
    specDone(r, id);
    const wt = worktreeOf(r.state(id));
    writeAt(wt, 'src/db/users.js', DB_USERS);
    writeAt(wt, 'test/split.test.js', EV_TEST);
    r.commit(id, 'test/split.test.js', EV_TEST);
    r.jobFile(id, 'build-1.md', '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `test/split.test.js` ("splits evenly (#1 AC1)").\n');
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const status = r.job('status', id).out;
    assert.ok(status.includes('\ndata services: no-services, 0 cited integration test files\ntest layers: proven none; below plan AC1; data change unit-only; 1 slow fast check\n'), status);
    assert.deepEqual(JSON.parse(r.job('stats').out).testLayers, {
      jobs: 1,
      noRecord: 0,
      proven: { unit: 0, property: 0, integration: 0, model: 0, journey: 0 },
      belowPlan: 1,
      cannotTell: 0,
      uncited: 0,
      property: { seen: 0, notSeen: 0, cannotTell: 0 },
      dataChange: { proven: 0, unitOnly: 1, cannotTell: 0, mockOnly: 0, services: { 'with-services': 0, 'no-services': 1, 'services-not-up': 0, 'cannot-tell': 0 } },
      unitOnlyJobs: { ids: [id], more: 0 },
      mockOnlyJobs: { ids: [], more: 0 },
      journeyFlags: 0,
      slowFastChecks: 1,
    });
  } finally { r.cleanup(); }
});

// Services around the checks (#713): main's config declares a fake node service that writes a ready file after a
// delay. A check asserts the file exists, so it passes only while the service is up.
const SV_SERVICE = "const fs = require('node:fs');\nconst path = require('node:path');\nconst [dir, mode] = process.argv.slice(2);\nfs.writeFileSync(path.join(dir, 'service.pid'), String(process.pid));\nif (mode === 'never') setInterval(() => console.log('still starting'), 200);\nelse setTimeout(() => fs.writeFileSync(path.join(dir, 'ready'), 'yes'), 300);\nsetInterval(() => {}, 1000);\n";
const SV_EXISTS = "process.exit(require('node:fs').existsSync(process.argv[2]) ? 0 : 1);\n";
const SV_MARK = "require('node:fs').writeFileSync(process.argv[2], 'ran');\n";
function serviceFixture(mode: string, readyTimeoutMs: number) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-gate-service-'));
  for (const [name, text] of [['service.js', SV_SERVICE], ['exists.js', SV_EXISTS], ['mark.js', SV_MARK]] as const) writeFileSync(join(dir, name), text);
  const q = (s: string) => `"${s}"`;
  const node = (script: string, ...args: string[]) => [q(process.execPath), q(join(dir, script)), ...args.map(q)].join(' ');
  const config = {
    checks: [...EV_CHECKS.checks, { name: 'service', cmd: node('exists.js', join(dir, 'ready')) }, { name: 'mark', cmd: node('mark.js', join(dir, 'check-ran')) }],
    evidence: 'block',
    services: { run: [{ name: 'db', start: node('service.js', dir, mode), ready: node('exists.js', join(dir, 'ready')), readyTimeoutMs }] },
  };
  const pid = (): number => Number(readFileSync(join(dir, 'service.pid'), 'utf8'));
  const gone = (p: number): boolean => { const until = Date.now() + 20000; while (alive(p) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); return !alive(p); };
  const cleanup = () => {
    if (existsSync(join(dir, 'service.pid'))) { try { process.kill(pid()); } catch { /* already gone */ } }
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  };
  return { dir, config, pid, gone, cleanup };
}

test('services: a declared service is up while the checks run, the gate file lists it, and it is gone after; one never ready fails the gate before any check (#713)', () => {
  const up = serviceFixture('ok', 60000);
  const r = makeRepo(up.config);
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js` ("splits evenly (#1 AC1)").');
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes("\n## Services\n\nStarted from main's config (`services.run`) before the checks, in list order, and stopped after them in reverse order.\n\n- db: ready after "), gate);
    assert.ok(gate.includes(' ms; no stop command, its process tree was ended.'), gate);
    assert.ok(up.gone(up.pid()), 'the service is gone after the gate');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'services.json')), false, 'the pid file is removed');
  } finally { r.cleanup(); up.cleanup(); }
  const never = serviceFixture('never', 2000);
  const b = makeRepo(never.config);
  try {
    const id = evidenceJob(b, 'Proven by `test/split.test.js` ("splits evenly (#1 AC1)").');
    assert.match(b.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(b, id, 'gate-1.md');
    assert.ok(gate.includes('- Services (not ready): db did not become ready within 2000 ms, so no check ran. The last '), gate);
    assert.ok(gate.includes('    still starting'), gate);
    assert.ok(gate.includes('- db: not ready: it did not become ready within 2000 ms; no stop command, its process tree was ended.'), gate);
    assert.equal(existsSync(join(never.dir, 'check-ran')), false, 'no check ran');
    assert.equal(b.state(id).stage, 'build');
    assert.ok(never.gone(never.pid()), 'the service is gone after the gate');
  } finally { b.cleanup(); never.cleanup(); }
});

// A data change proven through a declared mock (#721): main's config declares src/db/ as code that talks to a service,
// test/integration/ as integration tests and `jest.mock(` as a mock pattern; the job changes src/db/users.js and cites
// an integration test. With the pattern in the test and main's service up it is flagged; without it, it is clean.
const INT_TEST = 'test/integration/users.test.js';
const mockConfig = (extra: object = {}) => ({ checks: [{ name: 'test', cmd: `node --test --test-reporter=tap ${INT_TEST}` }], evidence: 'block', testPlan: { mode: 'flag', gate: 'flag', paths: { integration: ['test/integration/**'] } }, services: { mode: 'flag', paths: ['src/db/**'], mocks: ['jest.mock('] }, ...extra });
function mockJob(r: Repo, text: string) {
  const id = toBuild(r, 'Split evenly');
  specDone(r, id);
  const wt = worktreeOf(r.state(id));
  writeAt(wt, 'src/db/users.js', DB_USERS);
  writeAt(wt, INT_TEST, text);
  r.commit(id, INT_TEST, text);
  r.jobFile(id, 'build-1.md', `# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by \`${INT_TEST}\` ("splits evenly (#1 AC1)").\n`);
  return id;
}

test('data changes: a cited integration test holding a declared mock pattern is flagged, recorded once, and never fails the gate; the services up are recorded (#721)', () => {
  const up = serviceFixture('ok', 60000);
  const r = makeRepo(mockConfig({ checks: [...mockConfig().checks, ...up.config.checks.slice(1)], services: { ...mockConfig().services, run: up.config.services.run } }));
  try {
    const id = mockJob(r, `${EV_TEST}// jest.mock('../../src/db/users.js') stands in for the database\n`);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('\n## Data changes\n\nPASS: the diff changes data paths (src/db/users.js), and the build note cites a test in a path declared as integration, journey or model'), gate);
    assert.ok(gate.includes(`Services: the checks ran and passed with every service in \`services.run\` up (db), so the cited integration tests (${INT_TEST}) ran with them up as far as the gate can tell.`), gate);
    assert.ok(gate.includes(`Mock only: every cited integration test file (${INT_TEST}) holds a mock pattern from \`services.mocks\`. Warning, not blocking under any services.mode.`), gate);
    assert.deepEqual(present(r.state(id).lastGate).dataChange, { mode: 'flag', verdict: 'proven', paths: ['src/db/users.js'], services: { verdict: 'with-services', mocked: 1, files: 1 } });
    const flagged = (r.state(id).sloppyWork ?? []).filter((e) => e.kind === 'gate-data-mock-only');
    assert.deepEqual(flagged.map((e) => [e.stage, e.round, e.detail]), [['build', 1, '1 mocked test file']]);
    assert.ok(r.job('status', id).out.includes('\ndata services: with-services, 1 cited integration test file, 1 mocked (mock only)\n'));
  } finally { r.cleanup(); up.cleanup(); }
  const c = makeRepo(mockConfig());
  try {
    const id = mockJob(c, EV_TEST);
    assert.match(c.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(c, id, 'gate-1.md');
    assert.ok(gate.includes("Services: main's config declares no `services.run`, so the gate started none"), gate);
    assert.equal(gate.includes('Mock only:'), false, gate);
    assert.deepEqual(present(c.state(id).lastGate).dataChange, { mode: 'flag', verdict: 'proven', paths: ['src/db/users.js'], services: { verdict: 'no-services', mocked: 0, files: 1 } });
    assert.equal((c.state(id).sloppyWork ?? []).some((e) => e.kind === 'gate-data-mock-only'), false);
    assert.ok(c.job('status', id).out.includes('\ndata services: no-services, 1 cited integration test file\n'));
  } finally { c.cleanup(); }
});

// A shared-state job's model test at the gate (#724): intake names shared-state, design-done records the model test
// the design's State model names, and the gate looks for it in the worktree and in the job. Present: a PASS section;
// missing under flag: a warning recorded once; missing under block: the gate fails.
const smDesign = (path: string) => ['# Design', '', '## State model', '', 'Actors: two workers.', 'Shared state: the split count.', 'Rules:', '- R1: Each item is split once.',
  `Model test: \`${path}\``, 'Broken on purpose:', '- R1: let both workers take an item; the search finds it split twice.', 'In the code:', '- R1: an assertion in split.', ''].join('\n');
function stateModelJob(r: Repo, modelPath: string) {
  const { id } = createJob(r, '--title', 'Split once', '--no-setup');
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--surfaces', 'logic,shared-state', '--reason', 'fine').code, 0);
  r.jobFile(id, 'design.md', smDesign(modelPath));
  const designed = r.job('design-done', id);
  assert.equal(designed.code, 0, designed.out);
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
  specDone(r, id);
  writeAt(worktreeOf(r.state(id)), 'test/split.test.js', EV_TEST);
  r.commit(id, 'test/split.test.js', EV_TEST);
  r.jobFile(id, 'build-1.md', '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `test/split.test.js` ("splits evenly (#1 AC1)").\n');
  return id;
}

test('state model: the model test the design names is looked for at the gate; present passes, missing flags once, and block fails (#724)', () => {
  const cfg = { ...EV_CHECKS, evidence: 'block', planReview: 'never' };
  const r = makeRepo(cfg);
  try {
    const id = stateModelJob(r, 'test/split.test.js');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes("\n## State model\n\nPASS: the model test `test/split.test.js` the design's State model names is in the worktree, and the diff changes it."), gate);
    assert.deepEqual(present(r.state(id).lastGate).stateModel, { mode: 'flag', test: 'test/split.test.js', verdict: 'present' });
    assert.ok(r.job('status', id).out.includes('\nstate model: test/split.test.js, 1 rule, gate: present\n'));

    const gone = stateModelJob(r, 'test/split.model.test.js');
    assert.match(r.job('gate', gone).out, /Gate PASSED/);
    const text = jobText(r, gone, 'gate-1.md');
    assert.ok(text.includes("The model test `test/split.model.test.js` the design's State model names is not in the job's worktree at the gated commit.") && text.includes('Warning, not blocking (stateModel.mode: flag).'), text);
    const flagged = (r.state(gone).sloppyWork ?? []).filter((e) => e.kind === 'gate-state-model-missing');
    assert.deepEqual(flagged.map((e) => [e.stage, e.round, e.detail]), [['build', 1, 'model test missing']]);
    assert.ok(r.job('status', gone).out.includes('\nstate model: test/split.model.test.js, 1 rule, gate: missing\n'));
  } finally { r.cleanup(); }
  const b = makeRepo({ ...cfg, stateModel: { mode: 'block' } });
  try {
    const id = stateModelJob(b, 'test/split.model.test.js');
    assert.match(b.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(b, id, 'gate-1.md').includes('Blocking (stateModel.mode: block).'));
    assert.equal(b.state(id).stage, 'build');
    assert.equal((b.state(id).sloppyWork ?? []).some((e) => e.kind === 'gate-state-model-missing'), false);
  } finally { b.cleanup(); }
});

// ---------------------------------------------------------------- the mutation check (#487)

const MU_HEAD = "const assert = require('node:assert');\nconst test = require('node:test');\nconst ok = require('../lib/ok.js');\n";
const MU_CODE: [string, string] = ['lib/ok.js', 'module.exports = (a, b) => a > 0 && b > 0;\n'];
// Passes on the mutant `a >= 0 && b > 0` too: nothing tries a = 0.
const MU_WEAK: [string, string] = ['test/ok.test.js', `${MU_HEAD}test('both positive', () => assert.equal(ok(1, 1), true));\n`];
const MU_STRONG: [string, string] = ['test/ok.test.js', `${MU_HEAD}test('both positive', () => assert.equal(ok(1, 1), true));\ntest('zero is not positive', () => assert.equal(ok(0, 1), false));\n`];
const muConfig = (mode: string, minRisk = 'low') => ({ regression: { cmd: 'node --test {files}' }, mutation: { mode, minRisk, max: 5 } });

test('mutation check: a mutant the tests miss is listed for the reviewers, the code is put back, and the record counts it (#487)', () => {
  const r = makeRepo(muConfig('flag'));
  try {
    const id = regressionJob(r, [MU_CODE, MU_WEAK], { type: 'chore', main: [] });
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes([
      '## Mutants',
      '',
      '1 of 1 mutant survived: the test files (`test/ok.test.js`) still pass with this change to the code. Add or tighten a test that fails on each, or say in the build note why the change cannot alter behaviour. Reviewers: judge each survivor as a missing test.',
      '',
      '| Where | Change | Result |',
      '|---|---|---|',
      '| `lib/ok.js:1` | `>` to `>=` | survived: no test failed |',
    ].join('\n')), gate);
    assert.deepEqual(present(r.state(id).lastGate).mutation, { rule: 'run', mode: 'flag', killed: 0, survived: 1, stale: 0 });
    const wt = worktreeOf(r.state(id));
    assert.equal(readFileSync(join(wt, 'lib', 'ok.js'), 'utf8'), MU_CODE[1]);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), '');
  } finally { r.cleanup(); }
});

test('mutation check: in block mode a surviving mutant fails the gate; a test that catches it passes; below minRisk nothing runs (#487)', () => {
  const r = makeRepo(muConfig('block'));
  try {
    const weak = regressionJob(r, [MU_CODE, MU_WEAK], { type: 'chore', main: [] });
    assert.match(r.job('gate', weak).out, /Gate FAILED/);
    assert.ok(jobText(r, weak, 'gate-1.md').includes('- Mutation check: 1 mutant of the added code survived the test files (listed under "Mutants").'));
    assert.equal(r.state(weak).stage, 'build');
    const strong = regressionJob(r, [MU_CODE, MU_STRONG], { type: 'chore', main: [] });
    assert.match(r.job('gate', strong).out, /Gate PASSED/);
    assert.ok(jobText(r, strong, 'gate-1.md').includes('## Mutants\n\nThe mutant was caught by the test files.'));
    assert.deepEqual(present(r.state(strong).lastGate).mutation, { rule: 'run', mode: 'block', killed: 1, survived: 0, stale: 0 });
  } finally { r.cleanup(); }
  const high = makeRepo(muConfig('block', 'high'));
  try {
    const id = regressionJob(high, [MU_CODE, MU_WEAK], { type: 'chore', main: [] });
    assert.match(high.job('gate', id).out, /Gate PASSED/);
    assert.ok(jobText(high, id, 'gate-1.md').includes('## Mutants\n\nMutation check not run: the job is below `mutation.minRisk`.'));
    assert.deepEqual(present(high.state(id).lastGate).mutation, { rule: 'below-risk' });
  } finally { high.cleanup(); }
});

test('shWithin: passes the exit code on, and past its time limit ends the command and every process it started (#487)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'within-'));
  try {
    const node = (code: string) => `"${process.execPath}" -e "${code}"`;
    assert.deepEqual([shWithin(node('process.exit(0)'), dir, 10000).code, shWithin(node('process.exit(3)'), dir, 10000).code], [0, 3]);
    // A loop that writes its own pid: after the limit the call returns 124 and that process is gone.
    const r = shWithin(node("require('fs').writeFileSync('pid.txt', String(process.pid)); setInterval(() => {}, 1000)"), dir, 1500);
    assert.deepEqual([r.code, r.timedOut], [124, true]);
    const pid = Number(readFileSync(join(dir, 'pid.txt'), 'utf8'));
    assert.ok(pid > 0);
    assert.equal(alive(pid), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- acceptance tests (#488)

const AT_TEST: [string, string] = ['test/ok.acceptance.test.js', `${MU_HEAD}test('AC1: zero is not positive', () => assert.equal(ok(0, 1), false));\n`];
const AT_WRONG: [string, string] = ['lib/ok.js', 'module.exports = (a, b) => a >= 0 && b > 0;\n'];
const atConfig = (mode: string) => ({ regression: { cmd: 'node --test {files}' }, acceptance: { mode, minRisk: 'low' } });
const atWrite = (r: Repo, id: string, [path, text]: [string, string]) => {
  const file = join(r.root, 'factory', 'jobs', id, 'acceptance', ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
// A refactor job planned with the acceptance stage, taken through it with AT_TEST, then built with `code` and MU_WEAK.
function acceptanceJob(r: Repo, code: [string, string]) {
  const id = toBuild(r, 'Tighten ok', undefined, 'refactor');
  specDone(r, id);
  assert.equal(r.state(id).stage, 'acceptance');
  atWrite(r, id, AT_TEST);
  assert.equal(r.job('acceptance-done', id).code, 0);
  const wt = worktreeOf(r.state(id));
  writeAt(wt, code[0], code[1]);
  writeAt(wt, present(MU_WEAK[0]), present(MU_WEAK[1]));
  r.commit(id, present(MU_WEAK[0]), present(MU_WEAK[1]));
  return id;
}

test('acceptance tests: the stage runs after the accepted spec, acceptance-done checks and hashes the files, then the build starts (#488)', () => {
  const r = makeRepo(atConfig('flag'));
  try {
    const id = toBuild(r, 'Tighten ok', undefined, 'refactor');
    assert.equal(present(r.state(id).plan).acceptance, true);
    assert.ok(present(r.state(id).plan).stages.includes('acceptance tests'));
    assert.ok(jobText(r, id, 'brief-builder.md').includes('- **Acceptance tests:** on.'));
    const out = specDone(r, id).out;
    assert.equal(r.state(id).stage, 'acceptance');
    assert.match(out, /NEXT: delegate to agent "factory-acceptance"/, out);
    assert.match(out, /then: .* acceptance-done /, out);
    // Nothing written, a file that is not a test, and a path the worktree already has are refused.
    const empty = r.job('acceptance-done', id);
    assert.equal(empty.code, 1);
    assert.match(empty.out, /holds no test file/);
    atWrite(r, id, ['src/notes.txt', 'x\n']);
    assert.match(r.job('acceptance-done', id).out, /`src\/notes.txt` is not a test file/);
    rmSync(join(r.root, 'factory', 'jobs', id, 'acceptance', 'src'), { recursive: true });
    writeAt(worktreeOf(r.state(id)), present(AT_TEST[0]), 'already here\n');
    atWrite(r, id, AT_TEST);
    assert.match(r.job('acceptance-done', id).out, /already exists in the worktree/);
    rmSync(join(worktreeOf(r.state(id)), ...AT_TEST[0].split('/')));
    const done = r.job('acceptance-done', id);
    assert.equal(done.code, 0, done.out);
    assert.match(done.out, /Acceptance tests written: test\/ok\.acceptance\.test\.js\./);
    const { stage, acceptance } = r.state(id);
    assert.equal(stage, 'build');
    assert.deepEqual(dig(acceptance, 'files'), [AT_TEST[0]]);
    assert.match(str(dig(acceptance, 'hashes', AT_TEST[0])), /^[0-9a-f]{64}$/);
  } finally { r.cleanup(); }
});

test('acceptance tests: the gate runs them over the build and takes them away; flag lists a failure, block fails the gate, a dispute or a change is named (#488)', () => {
  const r = makeRepo(atConfig('flag'));
  try {
    const id = acceptanceJob(r, AT_WRONG);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('## Acceptance tests\n\n`test/ok.acceptance.test.js` fails: the build does not do what the spec\'s criteria say'), gate);
    assert.ok(gate.includes('| `test/ok.acceptance.test.js` | fail |'), gate);
    assert.deepEqual(present(r.state(id).lastGate).acceptance, { rule: 'run', mode: 'flag', runs: 1, failed: 1, disputed: 0, changed: 0 });
    const wt = worktreeOf(r.state(id));
    assert.equal(existsSync(join(wt, 'test', 'ok.acceptance.test.js')), false);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), '');
  } finally { r.cleanup(); }
  const b = makeRepo(atConfig('block'));
  try {
    const wrong = acceptanceJob(b, AT_WRONG);
    assert.match(b.job('gate', wrong).out, /Gate FAILED/);
    assert.ok(jobText(b, wrong, 'gate-1.md').includes('- Acceptance tests: 1 file written from the spec fails on this build (listed under "Acceptance tests").'));
    assert.equal(b.state(wrong).stage, 'build');
    // The builder disputes the test: the gate passes and the reviewers judge it.
    const note = join(b.root, 'factory', 'jobs', wrong, 'build-1.md');
    writeFileSync(note, `${readFileSync(note, 'utf8')}\n## Acceptance disputes\n- \`${AT_TEST[0]}\`: AC1 allows zero.\n`);
    assert.match(b.job('gate', wrong).out, /Gate PASSED/);
    assert.ok(jobText(b, wrong, 'gate-1.md').includes('| `test/ok.acceptance.test.js` | fail, disputed in the build note |'));
    const right = acceptanceJob(b, MU_CODE);
    assert.match(b.job('gate', right).out, /Gate PASSED/);
    assert.ok(jobText(b, right, 'gate-1.md').includes('## Acceptance tests\n\nThe acceptance tests pass.'));
    // Weakening the job folder's copy after it was accepted fails the gate, even though the weakened test passes.
    const weakened = acceptanceJob(b, AT_WRONG);
    atWrite(b, weakened, [AT_TEST[0], `${MU_HEAD}test('AC1: zero is not positive', () => assert.ok(true));\n`]);
    assert.match(b.job('gate', weakened).out, /Gate FAILED/);
    assert.ok(jobText(b, weakened, 'gate-1.md').includes('- Acceptance tests: 1 changed after it was accepted (listed under "Acceptance tests").'));
  } finally { b.cleanup(); }
});
