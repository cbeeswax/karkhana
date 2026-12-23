// `npm test`: runs every top-level test/*.test.mjs and test/*.test.mts file through one `node --test` call. Naming each file works on
// every supported Node: Node 22 to 24 load a directory argument as a module, and naming files needs no glob support.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// Plain ASCII only: Node 21+ reads glob characters such as [ ] * ? in a file argument as a pattern.
const VALID_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.test\.m[jt]s$/;

/**
 * How many test files run at once: half the logical CPUs, at least one. `node --test` uses all but one by default, and
 * then the tests that time a small and a large input (linearGrowth) fail on a busy machine although the code is linear:
 * two logical CPUs share one core, so every long measurement runs slow on every retry, and the short one it is
 * compared with does not (#529).
 */
const testConcurrency = (cpus: unknown): number => Math.max(1, Math.floor((typeof cpus === 'number' && Number.isInteger(cpus) && cpus > 0 ? cpus : 1) / 2));

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Returns the exit code. Errors are printed here and the code is set, never process.exit(), so stderr is flushed.
function run(args: readonly string[]): number {
  let entries: string[];
  try {
    entries = readdirSync(join(root, 'test'));
  } catch (err) {
    // The runner is copied on its own into the tests' throwaway roots, so it imports nothing of the factory's.
    console.error(`Cannot read test/: ${typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined}.`);
    return 1;
  }
  const candidates = entries.filter((name) => /\.test\.m[jt]s$/.test(name.toLowerCase())).sort();
  const invalid = candidates.filter((name) => !VALID_NAME.test(name) || !isFile(join(root, 'test', name)));
  for (const name of invalid) {
    console.error(`Cannot run test/${name}: a test file must be a file whose name holds only ASCII letters, digits, '.', '_' and '-', starts with a letter or digit, and ends in .test.mjs or .test.mts.`);
  }
  if (invalid.length) return 1;
  if (!candidates.length) {
    console.error('No test files: test/ holds no *.test.mjs or *.test.mts file.');
    return 1;
  }
  // One call, so the output holds one summary for the gate to read; forward slashes, which Node never reads as escapes.
  const files = candidates.map((name) => `test/${name}`);
  // Node's compile cache: a job test loads the job program again for every command it runs, and compiling the same
  // modules each time was about 15% of the suite on Node 26 (#613). Node 22 gains nothing from it and its full runs
  // were a little slower with it; Node 24 and 25 are not measured, so only Node 26 and later get it. A caller's own
  // folder wins on any version.
  const cache = process.env.NODE_COMPILE_CACHE || (Number(process.versions.node.split('.')[0]) >= 26 ? join(tmpdir(), 'karkhana-test-compile-cache') : undefined);
  const env = cache === undefined ? process.env : { ...process.env, NODE_COMPILE_CACHE: cache };
  // A caller's own --test-concurrency wins: it comes later on the command line.
  const child = spawnSync(process.execPath, ['--test', `--test-concurrency=${testConcurrency(availableParallelism())}`, ...args, ...files], { cwd: root, stdio: 'inherit', env });
  if (child.error) {
    console.error(`Could not start node --test: ${child.error.message}.`);
    return 1;
  }
  if (child.status === null) {
    console.error(`node --test was stopped by ${child.signal}.`);
    return 1;
  }
  return child.status;
}

process.exitCode = run(process.argv.slice(2));
