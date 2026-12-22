// The size limit of #514: a source file stays under SOURCE_LIMIT lines and a test file under TEST_LIMIT. The files
// that were already over when the rule arrived are listed with the size each may not pass, so none of them grows
// while it waits to be split, and the list only gets shorter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_LIMIT = 600;
const TEST_LIMIT = 1500;
const SOURCE_DIRS = ['factory/lib', 'factory/cli', 'factory/dashboard', 'factory/bin', 'bench', 'scripts', 'evals'];
const SKIP_DIRS = new Set(['node_modules', 'fixtures', 'jobs', 'cases', 'runs']);

// Each file over its limit, and the most lines it may hold. Splitting one takes it off this list (#514).
const OVERSIZED: Record<string, number> = {};

// Files the limit does not apply to, each with the reason. Such a file holds nothing but re-exports, which the test
// below checks, so it has no code to split and grows by one line with each public name (#586).
const REEXPORT_ONLY: Record<string, string> = {
  'factory/lib/core.mts': 'the one way into factory/lib/core: it re-exports each public name on its own line',
};

/** Is `source` only comment lines and `export { names } from '<relative .mts file>';` lists? */
function onlyReexports(source: string): boolean {
  const code = source.split(/\r?\n/).filter((line) => !line.startsWith('//')).join('\n').trim();
  return /^(?:export \{[\s\w,$]+\} from '\.{1,2}\/[\w./-]+\.mts';\s*)+$/.test(code);
}

/** Every `.mts` and `.mjs` file under `dir`, as paths from the repository root with forward slashes. */
function files(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) out.push(...files(path)); } else if (/\.m[jt]s$/.test(entry.name)) out.push(path);
  }
  return out;
}

/** The lines of a file as `wc -l` counts them: its line ends. */
const lineCount = (path: string): number => readFileSync(join(root, path), 'utf8').split('\n').length - 1;

/** What the size rule says about files of the given sizes: the ones that fail it, and the list entries to tidy. */
function sizeProblems(sizes: Record<string, number>, listed: Record<string, number>): { failures: string[]; lower: string[] } {
  const failures: string[] = [];
  const lower: string[] = [];
  for (const [path, lines] of Object.entries(sizes)) {
    const limit = path.startsWith('test/') ? TEST_LIMIT : SOURCE_LIMIT;
    const allowed = Object.hasOwn(listed, path) ? listed[path] : undefined;
    if (allowed === undefined) {
      if (lines > limit) failures.push(`${path} has ${lines} lines, over the limit of ${limit}: split it`);
    } else if (lines > allowed) failures.push(`${path} grew to ${lines} lines, past the ${allowed} it is listed with: move the new code to its own module`);
    else if (lines <= limit) failures.push(`${path} is within the limit now (${lines} lines): take it off the OVERSIZED list`);
    else if (lines < allowed) lower.push(`${path}: ${allowed} -> ${lines}`);
  }
  for (const path of Object.keys(listed)) if (!Object.hasOwn(sizes, path)) failures.push(`${path} is listed as oversized but is gone: take it off the OVERSIZED list`);
  return { failures, lower };
}

test('no source file is over 600 lines and no test file over 1,500, except the listed ones, which may not grow (#572)', (t) => {
  const sizes: Record<string, number> = {};
  for (const path of [...SOURCE_DIRS.flatMap(files), ...files('test')]) if (!Object.hasOwn(REEXPORT_ONLY, path)) sizes[path] = lineCount(path);
  const { failures, lower } = sizeProblems(sizes, OVERSIZED);
  assert.deepEqual(failures, []);
  // Nothing waits to be split: the list stays empty unless a file is put on it with a number it may not pass (#586).
  assert.deepEqual(Object.keys(OVERSIZED), []);
  if (lower.length) t.diagnostic(`listed files that shrank; lower their numbers in OVERSIZED: ${lower.join('; ')}`);
});

test('the size rule: a new oversized file fails, a listed one may shrink but not grow, and the list is kept exact (#572)', () => {
  const listed = { 'factory/lib/big.mts': 900, 'test/big.test.mts': 2000 };
  const fine = { 'factory/lib/big.mts': 900, 'test/big.test.mts': 2000, 'factory/lib/small.mts': 600, 'test/small.test.mts': 1500 };
  assert.deepEqual(sizeProblems(fine, listed), { failures: [], lower: [] });
  assert.deepEqual(sizeProblems({ ...fine, 'factory/lib/new.mts': 601 }, listed).failures, ['factory/lib/new.mts has 601 lines, over the limit of 600: split it']);
  assert.deepEqual(sizeProblems({ ...fine, 'test/new.test.mts': 1501 }, listed).failures, ['test/new.test.mts has 1501 lines, over the limit of 1500: split it']);
  assert.deepEqual(sizeProblems({ ...fine, 'factory/lib/big.mts': 901 }, listed).failures, ['factory/lib/big.mts grew to 901 lines, past the 900 it is listed with: move the new code to its own module']);
  assert.deepEqual(sizeProblems({ ...fine, 'factory/lib/big.mts': 700 }, listed), { failures: [], lower: ['factory/lib/big.mts: 900 -> 700'] });
  assert.deepEqual(sizeProblems({ ...fine, 'factory/lib/big.mts': 600 }, listed).failures, ['factory/lib/big.mts is within the limit now (600 lines): take it off the OVERSIZED list']);
  assert.deepEqual(sizeProblems({ 'test/big.test.mts': 2000 }, listed).failures, ['factory/lib/big.mts is listed as oversized but is gone: take it off the OVERSIZED list']);
  // A file named like an inherited member is read as its own entry, not as Object.prototype's.
  assert.deepEqual(sizeProblems({ constructor: 601 }, {}).failures, ['constructor has 601 lines, over the limit of 600: split it']);
});

test('a file exempt from the size limit holds only re-exports, so no code hides behind the exemption (#586)', () => {
  for (const [path, reason] of Object.entries(REEXPORT_ONLY)) {
    assert.ok(reason.trim().length > 20, `${path} has a reason`);
    assert.ok(onlyReexports(readFileSync(join(root, path), 'utf8')), `${path} holds something other than re-exports: move it to a module, or take the file off REEXPORT_ONLY`);
    assert.ok(lineCount(path) > SOURCE_LIMIT, `${path} is within the limit: take it off REEXPORT_ONLY`);
  }
  const list = "// The way in.\nexport {\n  a,\n  b as c,\n} from './core/x.mts';\nexport { d } from './core/y/index.mts';\n";
  assert.equal(onlyReexports(list), true);
  assert.equal(onlyReexports(list.replace(/\n/g, '\r\n')), true);
  for (const code of ['export function f(): number { return 1; }', 'export const X = 1;', "import { a } from './core/x.mts';", 'export { a };', "export * from './core/x.mts';", "export { a } from 'node:fs';", 'f();']) {
    assert.equal(onlyReexports(`${list}${code}\n`), false, code);
  }
  assert.equal(onlyReexports('// only a comment\n'), false);
});
