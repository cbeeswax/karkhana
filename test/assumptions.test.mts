// What the gate takes for granted about this repository's own checks, each with the tests that fail when it stops
// being true (#530 part 3). Two of these were once false with nothing failing: tests that read the core's source
// skipped every typed file, and "the suite passes on Node 22.18" had never been run (#529).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CORE_FILES } from './core-shared.mts';

const root = fileURLToPath(new URL('..', import.meta.url));

/** One thing the gate assumes, the tests that check it, and what is still taken on trust. */
interface Assumption {
  assumes: string;
  checks: { file: string; title: string }[];
  trusted: string | null;
}

const HERE = 'test/assumptions.test.mts';
const ASSUMPTIONS: Assumption[] = [
  {
    assumes: 'npm test runs every file that holds tests',
    checks: [
      { file: HERE, title: 'every tracked file that holds tests is one the runner runs' },
      { file: 'test/test-runner.test.mts', title: 'a new test file is picked up without editing any list' },
      { file: 'test/test-runner.test.mts', title: 'npm test and the gate both run the runner script, with no directory or glob argument' },
    ],
    trusted: null,
  },
  {
    assumes: 'a test that reads the source reads every source file, whatever its extension',
    checks: [
      { file: HERE, title: 'every tracked code file has an extension the source-reading tests look for' },
      { file: HERE, title: 'the core files the tests read are exactly the tracked core files' },
      { file: 'test/typescript.test.mts', title: 'the .mjs files that stay JavaScript are listed with their reason, and any other .mjs file fails (#562)' },
      { file: 'test/typescript.test.mts', title: 'typed modules: the converted list is exact, and none has an untyped twin (#517)' },
    ],
    trusted: null,
  },
  {
    assumes: 'the suite passes on the oldest supported Node',
    checks: [
      { file: 'test/launchers.test.mts', title: 'nodeProblem: Node 22.18 and newer pass; anything older, or unreadable, gets one clear line' },
      { file: HERE, title: "Node's types are pinned to the oldest supported Node, so a newer API fails the type check" },
    ],
    trusted: 'Nothing forces a run on Node 22.18: the test workflow is off, and its matrix asks for the newest Node 22, not 22.18. The run is made by hand before a merge.',
  },
];

/** A tracked file: its repo path with forward slashes, and its text. */
interface Tracked {
  path: string;
  text: string;
}

const RUN_BY_RUNNER = /^test\/[A-Za-z0-9][A-Za-z0-9._-]*\.test\.m[jt]s$/;
const CODE = /\.(?:m[jt]s|[cm]?[jt]sx?)$/;
// Text a test writes into a throwaway project, never run here.
const FIXTURE = /^(?:test\/fixtures|bench\/cases|evals\/cases)\//;
const TEST_IMPORT = /^import\s+(?:test\b|\{[^}]*\b(?:test|describe|it|suite)\b[^}]*\})[^;\n]*from\s+'node:test'/m;

/**
 * The files whose tests would never run, each with the reason: a file that defines tests, or is named like a test
 * file, where the runner does not look; and a file the runner runs that defines no test.
 */
function unrunTests(files: readonly Tracked[]): string[] {
  return files.filter((f) => CODE.test(f.path) && !FIXTURE.test(f.path)).flatMap((f) => {
    const [runs, defines, named] = [RUN_BY_RUNNER.test(f.path), TEST_IMPORT.test(f.text), /\.(?:test|spec)\.[a-z]+$/.test(f.path)];
    if (runs) return defines ? [] : [`${f.path}: the runner runs it, and it defines no test`];
    if (defines) return [`${f.path}: defines tests, and the runner runs only test/*.test.mts and test/*.test.mjs`];
    return named ? [`${f.path}: named like a test file, and the runner runs only test/*.test.mts and test/*.test.mjs`] : [];
  });
}

/** The tracked code files a source-reading test would skip: code that is neither .mts nor .mjs, outside the fixtures. */
const unseenCode = (paths: readonly string[]): string[] =>
  paths.filter((p) => CODE.test(p) && !/\.m[jt]s$/.test(p) && !FIXTURE.test(p));

function trackedPaths(): string[] {
  const run = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, `git ls-files: ${run.stderr}`);
  return run.stdout.split('\0').filter(Boolean);
}

test('every tracked file that holds tests is one the runner runs', () => {
  const files = trackedPaths().filter((p) => CODE.test(p)).map((path) => ({ path, text: readFileSync(`${root}/${path}`, 'utf8') }));
  assert.ok(files.length > 500, `${files.length} code files`);
  assert.deepEqual(unrunTests(files), []);
  // The rule itself, on files planted where the runner does not look.
  const body = "import test from 'node:test';\ntest('x', () => {});\n";
  const named = "import { describe, it } from 'node:test';\n";
  const why = (path: string, text: string): string[] => unrunTests([{ path, text }]).map((line) => /: (defines|named|the runner)/.exec(line)?.[1] ?? line);
  assert.deepEqual(why('test/core-shared/extra.test.mts', body), ['defines']);
  assert.deepEqual(why('test/helper.mts', body), ['defines']);
  assert.deepEqual(why('factory/lib/core/plan.test.mts', named), ['defines']);
  assert.deepEqual(why('bench/adapter/check.mts', named), ['defines']);
  assert.deepEqual(why('test/tools/x.spec.mts', ''), ['named']);
  assert.deepEqual(why('test/empty.test.mts', "import assert from 'node:assert/strict';\n"), ['the runner']);
  assert.deepEqual(why('test/ok.test.mts', body), []);
  assert.deepEqual(why('test/job-harness.mts', "import { after } from 'node:test';\n"), [], 'a helper may import a hook');
  assert.deepEqual(why('bench/cases/x.mts', `const t = ["${body}"];`), [], 'a case holds test text for a throwaway project');
  assert.deepEqual(why('test/fixtures/p/a.test.mjs', body), []);
});

test('every tracked code file has an extension the source-reading tests look for', () => {
  assert.deepEqual(unseenCode(trackedPaths()), [], 'the tests that read source look for .mts and .mjs only');
  assert.deepEqual(unseenCode(['factory/lib/core/x.ts', 'factory/cli/y.js', 'scripts/z.cjs', 'factory/dashboard/a.tsx', 'tools/b.cts', 'factory/lib/c.mts', 'install.mjs', 'docs/a.md', 'test/fixtures/p/i.js', 'bench/cases/k.ts']),
    ['factory/lib/core/x.ts', 'factory/cli/y.js', 'scripts/z.cjs', 'factory/dashboard/a.tsx', 'tools/b.cts']);
});

test('the core files the tests read are exactly the tracked core files', () => {
  const tracked = trackedPaths().filter((p) => p === 'factory/lib/core.mts' || p.startsWith('factory/lib/core/'));
  assert.ok(tracked.length > 200, `${tracked.length} core files`);
  assert.deepEqual([...CORE_FILES].sort(), [...tracked].sort());
});

test("Node's types are pinned to the oldest supported Node, so a newer API fails the type check", () => {
  const pkg: unknown = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  const text = JSON.stringify(pkg);
  const engine = /"engines":\{"node":">=(\d+)\.(\d+)\.0"\}/.exec(text);
  const types = /"@types\/node":"\^(\d+)\./.exec(text);
  assert.ok(engine && types, 'package.json names engines.node and @types/node');
  assert.equal(types[1], engine[1], 'the major version of @types/node is the oldest supported Node');
  assert.ok(Number(process.versions.node.split('.')[0]) >= Number(engine[1]));
});

test('each assumption names tests that exist, and what is trusted is said', () => {
  assert.equal(ASSUMPTIONS.length, 3);
  for (const a of ASSUMPTIONS) {
    assert.ok(a.checks.length >= 2, a.assumes);
    for (const { file, title } of a.checks) {
      const source = readFileSync(`${root}/${file}`, 'utf8');
      const quoted = [`test('${title.replaceAll("'", "\\'")}'`, `test("${title}"`];
      assert.ok(quoted.some((q) => source.includes(q)), `${file} has no test named: ${title}`);
    }
  }
  assert.deepEqual(ASSUMPTIONS.filter((a) => a.trusted !== null).map((a) => a.assumes), ['the suite passes on the oldest supported Node']);
  const design = readFileSync(`${root}/factory/DESIGN.md`, 'utf8');
  for (const a of ASSUMPTIONS) assert.ok(design.includes(a.assumes), `factory/DESIGN.md names: ${a.assumes}`);
});
