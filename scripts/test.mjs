// `npm test`: runs every top-level test/*.test.mjs file through one `node --test` call. Naming each file works on
// every supported Node: Node 22 to 24 load a directory argument as a module, and naming files needs no glob support.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// Plain ASCII only: Node 21+ reads glob characters such as [ ] * ? in a file argument as a pattern.
const VALID_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.test\.mjs$/;

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Returns the exit code. Errors are printed here and the code is set, never process.exit(), so stderr is flushed.
function run(args) {
  let entries;
  try {
    entries = readdirSync(join(root, 'test'));
  } catch (err) {
    console.error(`Cannot read test/: ${err.code}.`);
    return 1;
  }
  const candidates = entries.filter((name) => name.toLowerCase().endsWith('.test.mjs')).sort();
  const invalid = candidates.filter((name) => !VALID_NAME.test(name) || !isFile(join(root, 'test', name)));
  for (const name of invalid) {
    console.error(`Cannot run test/${name}: a test file must be a file whose name holds only ASCII letters, digits, '.', '_' and '-', starts with a letter or digit, and ends in .test.mjs.`);
  }
  if (invalid.length) return 1;
  if (!candidates.length) {
    console.error('No test files: test/ holds no *.test.mjs file.');
    return 1;
  }
  // One call, so the output holds one summary for the gate to read; forward slashes, which Node never reads as escapes.
  const files = candidates.map((name) => `test/${name}`);
  const child = spawnSync(process.execPath, ['--test', ...args, ...files], { cwd: root, stdio: 'inherit' });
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
