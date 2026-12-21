// The TypeScript migration (#515): typed modules are `.mts` files that Node runs directly by stripping the types, so
// the factory still needs no build step and no install. These tests hold the rules of that migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_DIRS = ['factory/bin', 'factory/cli', 'factory/lib', 'factory/dashboard', 'bench', 'scripts', 'test'];
const SKIP_DIRS = new Set(['node_modules', 'fixtures', 'jobs']);

/** Every `.mjs` and `.mts` file under `dir`, as paths relative to the repository root with forward slashes. */
function sources(dir) {
  const out = [];
  const walk = (abs) => {
    for (const name of readdirSync(abs).sort()) {
      const path = join(abs, name);
      if (statSync(path).isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(path);
      } else if (/\.m[jt]s$/.test(name)) out.push(relative(root, path).replace(/\\/g, '/'));
    }
  };
  if (existsSync(join(root, dir))) walk(join(root, dir));
  return out;
}

const ALL = [...SOURCE_DIRS.flatMap(sources), 'install.mjs'];
const TYPED = ALL.filter((p) => p.endsWith('.mts'));

// The modules converted so far, in the order they were converted. A module leaves this list only by being deleted
// or moved: going back to `.mjs` fails the test.
const CONVERTED = ['factory/lib/core/base.mts', 'factory/lib/core/paths.mts'];

test('typed modules: the converted list is exact, and none has an untyped twin (#517)', () => {
  assert.deepEqual(TYPED, [...CONVERTED].sort(), 'add a newly converted module to CONVERTED');
  for (const p of CONVERTED) assert.equal(existsSync(join(root, p.replace(/\.mts$/, '.mjs'))), false, `${p} also exists as .mjs`);
});

test('typed modules: files are .mts, never .ts, so they are ES modules whatever package.json a project has (#515)', () => {
  // Node reads a .ts file's module system from the nearest package.json; the factory is copied into projects that
  // have none, or a CommonJS one. https://nodejs.org/docs/latest-v22.x/api/typescript.html#determining-module-system
  const wrong = SOURCE_DIRS.flatMap((dir) => {
    const found = [];
    const walk = (abs) => {
      for (const name of readdirSync(abs)) {
        const path = join(abs, name);
        if (statSync(path).isDirectory()) { if (!SKIP_DIRS.has(name)) walk(path); } else if (/\.(?:ts|cts|tsx)$/.test(name) && !name.endsWith('.d.ts')) found.push(relative(root, path));
      }
    };
    if (existsSync(join(root, dir))) walk(join(root, dir));
    return found;
  });
  assert.deepEqual(wrong, []);
});

test('typed modules: every relative import names a file that exists, with its real extension', () => {
  // Node does not rewrite or guess extensions: a specifier left as ./x.mjs after x became x.mts fails only when loaded.
  // Statements that start a line: `import ... from '...'`, `} from '...'`, `export ... from '...'` and a bare `import '...'`.
  // Import lines quoted inside a test's fixture text do not start a line, so they are not read.
  const SPEC = /^(?:import\s[^'"\n]*?from\s+|import\s+|export\s[^'"\n]*?from\s+|\}\s*from\s+)(['"])(\.{1,2}\/[^'"\n]+)\1/gm;
  const missing = [];
  for (const file of ALL) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const m of text.matchAll(SPEC)) {
      const target = join(root, dirname(file), m[2]);
      if (/\.m[jt]s$/.test(m[2]) && !existsSync(target)) missing.push(`${file}: ${m[2]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('typed modules: only syntax Node can strip, and type imports say so', () => {
  // Enums, runtime namespaces, parameter properties and import aliases need code generation, which type stripping
  // does not do. tsc checks this too (erasableSyntaxOnly); this holds when the type checker is not installed.
  // https://nodejs.org/docs/latest-v22.x/api/typescript.html#typescript-features
  const UNSTRIPPABLE = /^\s*(?:export\s+)?(?:(?:const\s+)?enum|namespace|module)\s+[A-Za-z_$]|^\s*import\s+[A-Za-z_$][\w$]*\s*=|\bconstructor\s*\([^)]*\b(?:public|private|protected|readonly)\s/m;
  for (const p of TYPED) assert.doesNotMatch(readFileSync(join(root, p), 'utf8'), UNSTRIPPABLE, p);
});

test('the type check is strict and emits nothing, and package.json asks for a Node that strips types', () => {
  const { compilerOptions: o } = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
  for (const key of ['noEmit', 'strict', 'noUncheckedIndexedAccess', 'erasableSyntaxOnly', 'verbatimModuleSyntax', 'allowImportingTsExtensions', 'allowJs']) {
    assert.equal(o[key], true, `tsconfig.json compilerOptions.${key}`);
  }
  assert.equal(o.module, 'nodenext');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  // Type stripping is on by default from Node 22.18.0. https://nodejs.org/docs/latest-v22.x/api/typescript.html
  assert.equal(pkg.engines.node, '>=22.18.0');
  assert.equal(pkg.dependencies, undefined, 'the factory has no runtime dependencies');
  assert.deepEqual(Object.keys(pkg.devDependencies), ['typescript'], 'typescript is the only dev dependency');
  assert.equal(pkg.scripts.typecheck, 'tsc -p .');
});

const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

test('the type check passes', { skip: existsSync(tsc) ? false : 'typescript is not installed (run npm install); an installed project never needs it' }, () => {
  const run = spawnSync(process.execPath, [tsc, '-p', root], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test('an installed project runs typed modules with no install and no build, and an upgrade removes the untyped copies (#517)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-typed-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    // An earlier install: base.mjs is now base.mts in the source; mine.mjs is the project's own file and has no typed twin.
    mkdirSync(join(dir, 'factory', 'lib', 'core'), { recursive: true });
    writeFileSync(join(dir, 'factory', 'lib', 'core', 'base.mjs'), 'export const OLD = true;\n');
    writeFileSync(join(dir, 'factory', 'lib', 'core', 'mine.mjs'), 'export const MINE = true;\n');
    const out = execFileSync(process.execPath, [join(root, 'install.mjs'), dir, '--no-labels', '--no-hook', '--no-skills'], { encoding: 'utf8' });
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'base.mjs')), false, 'the untyped copy is removed');
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'base.mts')), true);
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'mine.mjs')), true, 'a file with no typed twin is left alone');
    assert.match(out, /factory\/lib\/core\/base\.mjs \(removed: it is now factory\/lib\/core\/base\.mts\)/);
    // No package.json, no node_modules, no build: the CLI still runs, so .mts is an ES module there.
    assert.equal(existsSync(join(dir, 'package.json')), false);
    assert.equal(existsSync(join(dir, 'node_modules')), false);
    const run = spawnSync(process.execPath, [join(dir, 'factory', 'bin', 'job.mjs'), 'queue'], { cwd: dir, encoding: 'utf8', env: { ...process.env, FACTORY_NO_GH: '1' } });
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    assert.doesNotMatch(run.stderr, /ExperimentalWarning|ERR_UNKNOWN_FILE_EXTENSION/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
