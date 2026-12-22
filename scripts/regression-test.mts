// The regression check's command for this repository (`regression.cmd` in factory/factory.config.json): runs only the
// test files given, through one `node --test` call from the repository root.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// Returns the exit code. Errors are printed here and the code is set, never process.exit(), so stderr is flushed.
function run(files: readonly string[]): number {
  if (!files.length) {
    console.error('No test files given.');
    return 1;
  }
  const child = spawnSync(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' });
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
