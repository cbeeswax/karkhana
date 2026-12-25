import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { summarizeTestOutput } from '../factory/lib/core.mts';
import type { TestSummary } from '../factory/lib/core/test-output.mts';
import { dig } from '../factory/lib/core/values.mts';

// The runner is a process boundary, so these tests copy it into throwaway roots and run it as npm would.
const REPO = fileURLToPath(new URL('..', import.meta.url));
const RUNNER = join(REPO, 'scripts', 'test.mts');
const REGRESSION_RUNNER = join(REPO, 'scripts', 'regression-test.mts');

const passing = (name: string): string => `import test from 'node:test';\ntest('${name}', () => {});\n`;
const HELPER = "throw new Error('helper-marker');\n";
const INVALID = 'a test file must be a file whose name';

/** What a run of the runner gave: its exit code (null when a signal stopped it) and both streams. */
interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** The runner's arguments, env names to set or (undefined) remove for the run, and a setup that may add to the root, or return false to skip the run. */
interface RunOptions {
  args?: string[];
  env?: Record<string, string | undefined>;
  setup?: (root: string) => boolean | void;
}

// Builds a root whose path holds a space, runs the runner from another folder, and removes the root afterwards.
// `files` maps a path under test/ to its content; `setup(root)` adds anything a map cannot (folders, links).
// Returns null, with nothing run, when `setup` returns false.
function runInUnlessSkipped(files: Record<string, string> | null, { args = [], env: own = {}, setup }: RunOptions = {}): RunResult | null {
  const root = mkdtempSync(join(tmpdir(), 'factory runner-'));
  try {
    mkdirSync(join(root, 'scripts'));
    copyFileSync(RUNNER, join(root, 'scripts', 'test.mts'));
    if (files) {
      mkdirSync(join(root, 'test'));
      for (const [name, content] of Object.entries(files)) writeFileSync(join(root, 'test', name), content);
    }
    if (setup && setup(root) === false) return null;
    const env = { ...process.env, ...own };
    delete env.NODE_TEST_CONTEXT;
    for (const [name, value] of Object.entries(own)) if (value === undefined) delete env[name];
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'test.mts'), ...args], { cwd: tmpdir(), encoding: 'utf8', env });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    // A test here kills its node --test; Windows frees the folder some time after a kill, so the removal retries (#686).
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
}

/** runInUnlessSkipped for a run no setup skips: the run's result. */
function runIn(files: Record<string, string> | null, options: RunOptions = {}): RunResult {
  const r = runInUnlessSkipped(files, options);
  if (r === null) assert.fail('the setup skipped the run');
  return r;
}

/** The summary of a node --test output; fails the test when there is none. */
function summaryOf(stdout: string): TestSummary {
  const summary = summarizeTestOutput(stdout);
  assert.ok(summary, stdout);
  return summary;
}

const AC2_FILES = {
  'alpha.test.mjs': passing('alpha-marker'),
  'beta.test.mjs': passing('beta-marker'),
  'hostile-inputs.mjs': HELPER,
  'notes.mjs': HELPER,
  'readme.md': '# not a test\n',
};

function assertNothingRan(r: RunResult): void {
  assert.equal(summarizeTestOutput(r.stdout), null);
  assert.ok(!r.stdout.includes('alpha-marker'), r.stdout);
}

test('npm test and the gate both run the runner script, with no directory or glob argument', () => {
  const pkg: unknown = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  const config: unknown = JSON.parse(readFileSync(join(REPO, 'factory', 'factory.config.json'), 'utf8'));
  assert.equal(dig(pkg, 'scripts', 'test'), 'node scripts/test.mts');
  assert.deepEqual(dig(config, 'checks'), [{ name: 'test', cmd: 'npm test', baselineMs: 370000 }]);
  assert.deepEqual(dig(config, 'regression'), { cmd: 'node scripts/regression-test.mts {files}', paths: ['test/*.test.mjs', 'test/*.test.mts'] });
});

test('runs every top-level *.test.mjs file and no helper, from any working directory', () => {
  const r = runIn(AC2_FILES);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('alpha-marker') && r.stdout.includes('beta-marker'), r.stdout);
  for (const marker of ['helper-marker', 'hostile-inputs', 'notes.mjs']) assert.ok(!(r.stdout + r.stderr).includes(marker), marker);
  const summary = summarizeTestOutput(r.stdout);
  assert.notEqual(summary, null, r.stdout);
  assert.equal(summary?.fail, 0);
});

test('a typed test file, *.test.mts, runs beside the *.test.mjs files, and a typed helper does not (#566)', () => {
  const r = runIn({ 'alpha.test.mjs': passing('alpha-marker'), 'typed.test.mts': passing('typed-marker'), 'helper.mts': HELPER });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('alpha-marker') && r.stdout.includes('typed-marker'), r.stdout);
  assert.ok(!(r.stdout + r.stderr).includes('helper-marker'), r.stdout);
});

test('a new test file is picked up without editing any list', () => {
  const r = runIn({ ...AC2_FILES, 'gamma.test.mjs': passing('gamma-marker') });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('gamma-marker'), r.stdout);
});

test('a failing test makes the runner exit 1 with the failure in the summary', () => {
  const bad = "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('bad-marker', () => assert.equal(1, 2));\n";
  const r = runIn({ 'alpha.test.mjs': passing('alpha-marker'), 'bad.test.mjs': bad });
  assert.equal(r.code, 1);
  assert.ok(r.stdout.includes('bad-marker'), r.stdout);
  assert.ok(summaryOf(r.stdout).fail >= 1);
});

test('a test folder with no test file exits 1 without starting node --test', () => {
  const r = runIn({ 'hostile-inputs.mjs': HELPER });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes('No test files: test/ holds no *.test.mjs or *.test.mts file.'), r.stderr);
  assert.equal(summarizeTestOutput(r.stdout), null);
});

test('a missing test folder exits 1 and names the error code', () => {
  const r = runIn(null);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^Cannot read test\/: ENOENT\.$/m);
});

test('an invalid candidate stops the run and is named, even beside a valid file', () => {
  const alpha = { 'alpha.test.mjs': passing('alpha-marker') };
  const rows: [string, Record<string, string>, ((root: string) => void)?][] = [
    ['a[1].test.mjs', { ...alpha, 'a[1].test.mjs': passing('glob-marker') }],
    ['Upper.Test.mjs', { ...alpha, 'Upper.Test.mjs': passing('upper-marker') }],
    ['d.test.mjs', alpha, (root) => { mkdirSync(join(root, 'test', 'd.test.mjs')); }],
  ];
  for (const [name, files, setup] of rows) {
    const r = runIn(files, { setup });
    assert.equal(r.code, 1, name);
    assert.ok(r.stderr.includes(`Cannot run test/${name}: ${INVALID}`), r.stderr);
    assertNothingRan(r);
  }
});

test('a dangling link named as a test file is an invalid candidate', () => {
  const r = runInUnlessSkipped({ 'alpha.test.mjs': passing('alpha-marker') }, {
    setup: (root) => {
      try {
        symlinkSync(join(root, 'missing.mjs'), join(root, 'test', 'broken.test.mjs'), 'file');
      } catch (err) {
        // Windows without symlink rights refuses with EPERM; the Linux and macOS CI jobs prove this case.
        if (err instanceof Error && 'code' in err && err.code === 'EPERM') return false;
        throw err;
      }
    },
  });
  if (r === null) return;
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(`Cannot run test/broken.test.mjs: ${INVALID}`), r.stderr);
  assertNothingRan(r);
});

test('only an invalid candidate prints its Cannot run line and not No test files', () => {
  const r = runIn({ 'a[1].test.mjs': passing('glob-marker') });
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(`Cannot run test/a[1].test.mjs: ${INVALID}`), r.stderr);
  assert.ok(!r.stderr.includes('No test files'), r.stderr);
  assert.equal(summarizeTestOutput(r.stdout), null);
});

test("the runner's arguments reach node --test", () => {
  const r = runIn(AC2_FILES, { args: ['--test-reporter=tap'] });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(summaryOf(r.stdout).format, 'node-tap');
});

test('a node --test killed by a signal makes the runner exit 1', () => {
  const kill = "import test from 'node:test';\ntest('kill', () => { process.kill(process.ppid, 'SIGKILL'); });\n";
  const r = runIn({ 'kill.test.mjs': kill });
  assert.equal(r.code, 1);
  if (process.platform !== 'win32') assert.ok(r.stderr.includes('node --test was stopped by SIGKILL.'), r.stderr);
});

// The regression check's runner (#109 AC21), copied into a throwaway root as the runner above is.
function runRegression(args: string[]): RunResult {
  const root = mkdtempSync(join(tmpdir(), 'factory regression-'));
  try {
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, 'test'));
    copyFileSync(REGRESSION_RUNNER, join(root, 'scripts', 'regression-test.mts'));
    const files = {
      'alpha.test.mjs': passing('alpha-marker'),
      'beta.test.mjs': passing('beta-marker'),
      'bad.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('bad-marker', () => assert.equal(1, 2));\n",
    };
    for (const [name, content] of Object.entries(files)) writeFileSync(join(root, 'test', name), content);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'regression-test.mts'), ...args], { cwd: tmpdir(), encoding: 'utf8', env });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the regression runner runs only the files it is given (#109 AC21)', () => {
  const r = runRegression(['test/alpha.test.mjs']);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('alpha-marker'), r.stdout);
  assert.ok(!r.stdout.includes('beta-marker'), r.stdout);
});

test('the regression runner exits 1 on a failing file and when given no file (#109 AC21)', () => {
  const failing = runRegression(['test/bad.test.mjs']);
  assert.equal(failing.code, 1);
  assert.ok(failing.stdout.includes('bad-marker'), failing.stdout);
  const empty = runRegression([]);
  assert.equal(empty.code, 1);
  assert.ok(empty.stderr.includes('No test files given.'), empty.stderr);
});

// #529: node --test runs a file on all but one logical CPU by default, and then the tests that time a small and a large
// input fail on a busy machine. The runner is one file that runs when loaded, so its rule is read from its source.
test('the runner runs test files on half the logical CPUs, at least one, and a caller can still set its own number (#529)', () => {
  const source = readFileSync(RUNNER, 'utf8');
  // The runner is TypeScript: the rule is read as Node runs it, with its types blanked.
  const rule = /^const testConcurrency = (\(cpus\s*\)\s*=> .+);$/m.exec(stripTypeScriptTypes(source));
  assert.ok(rule, 'the runner defines testConcurrency on one line');
  const testConcurrency: (cpus: unknown) => unknown = new Function(`return ${rule[1]}`)();
  assert.deepEqual([1, 2, 3, 8, 16, 0, -4, 2.5, undefined, '8'].map(testConcurrency), [1, 1, 1, 4, 8, 1, 1, 1, 1, 1]);
  assert.match(source, /\['--test', `--test-concurrency=\$\{testConcurrency\(availableParallelism\(\)\)\}`, \.\.\.args, \.\.\.files\]/, 'the default comes before the caller\'s arguments, so theirs wins');
  const own = runIn({ 'a.test.mjs': passing('a'), 'b.test.mjs': passing('b') }, { args: ['--test-concurrency=1'] });
  assert.equal(own.code, 0, own.stderr);
  assert.equal(summaryOf(own.stdout).pass, 2);
});

test('the runner turns on the compile cache for the test files on Node 26 and later, in the temp folder, unless the caller set one (#613)', () => {
  const printing = "import test from 'node:test';\ntest('cache', () => { console.log('cache=[' + String(process.env.NODE_COMPILE_CACHE).split(String.fromCharCode(92)).join('/') + ']'); });\n";
  // Forward slashes: the TAP reporter of Node 22 doubles a backslash in what a test prints.
  const slashed = (path: string): string => path.split(String.fromCharCode(92)).join('/');
  const unset = runIn({ 'a.test.mjs': printing }, { env: { NODE_COMPILE_CACHE: undefined } });
  assert.equal(unset.code, 0, unset.stderr);
  const said = /cache=\[([^\]]*)\]/.exec(unset.stdout);
  assert.ok(said, unset.stdout);
  const newEnough = Number(process.versions.node.split('.')[0]) >= 26;
  assert.equal(said[1], newEnough ? slashed(join(tmpdir(), 'karkhana-test-compile-cache')) : 'undefined');
  const own = runIn({ 'a.test.mjs': printing }, { env: { NODE_COMPILE_CACHE: join(tmpdir(), 'my own cache') } });
  assert.ok(own.stdout.includes(`cache=[${slashed(join(tmpdir(), 'my own cache'))}]`), own.stdout);
  rmSync(join(tmpdir(), 'my own cache'), { recursive: true, force: true });
});
