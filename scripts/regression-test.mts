// The regression check's command for this repository (`regression.cmd` in factory/factory.config.json): runs only the
// test files given, through one `node --test` call from the repository root. test/job.test.mts alone runs only shard 0
// of the job tests, so when it is given, every test/job-shard-<k>.test.mts file not given is run too.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SHARD = /^job-shard-\d+\.test\.m[jt]s$/;

// Returns the exit code. Errors are printed here and the code is set, never process.exit(), so stderr is flushed.
function run(files: readonly string[]): number {
  if (!files.length) {
    console.error('No test files given.');
    return 1;
  }
  const shards = files.some((file) => file === 'test/job.test.mjs' || file === 'test/job.test.mts')
    ? readdirSync(join(root, 'test')).filter((name) => SHARD.test(name)).sort().map((name) => `test/${name}`).filter((file) => !files.includes(file))
    : [];
  const child = spawnSync(process.execPath, ['--test', ...files, ...shards], { cwd: root, stdio: 'inherit' });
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
