// Function contracts (#446): the pure gate check in factory/lib/core/contracts/, its config key and its brief section.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_CONFIG,
  contractFindings,
  contractSourcePaths,
  contractsConfigProblems,
  contractsMode,
  failureSignature,
  mergeConfig,
  renderBrief,
  renderContracts,
} from '../factory/lib/core.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { ContractResult } from '../factory/lib/core/contracts/index.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import { assertLinear } from './hostile-inputs.mts';

const TAB = String.fromCharCode(9);
const CR = String.fromCharCode(13);
const NBSP = String.fromCharCode(0xa0);
// A linter directive line between a doc block and its declaration, assembled from pieces so the
// factory's own slop scan does not read this test as a suppression.
const LINT_DIRECTIVE = ['// eslint', 'disable-next-line complexity'].join('-');
const LS = String.fromCharCode(0x2028);

// The spec's fixtures, one line per array entry.
const EXTENT_SRC = [
  "import { x } from './x.mjs';", '', '/**', ' * Requires: n is a whole number.', ' */', 'export function a(n) {', '  if (n > 0) {', '    return x(n);', '  }',
  '  return 0;', '}', '', 'export function b(n) {', '  return `', '<p>${n}</p>', '`;', '}', '', 'export function c(n) {', '  return n * 2;', '}',
];
const SUM_BARE = ['export function sum(a, b) {', '  return a + b;', '}'];
const SUM_DOC_HEAD = ['/**', ' * Adds two numbers.', ' * Requires: a and b are finite numbers.'];
const OVERLOAD_TS = ['export function f(a: string): string;', 'export function f(a: number): number;', 'export function f(a: unknown): unknown {', '  return a;', '}'];
const CLASS_SRC = ['/**', ' * A running total.', ' * Ensures: total never goes below zero.', ' */', 'export class Total {', '  #n = 0;', '', '  add(k) {', '    this.#n = Math.max(0, this.#n + k);', '  }', '}'];
const DECORATED_TS = ['/** Requires: a configured store. */', '@Injectable()', 'export class Store {', '  load() {}', '}'];
const ADD_SRC = ['/**', ' * Adds two numbers.', 'LINE', ' */', 'export function add(a, b) {', '  return a + b;', '}'];
const RENDER_INPUT = {
  mode: 'public',
  checked: 2,
  findings: [
    { kind: 'contract', rule: 'contract-missing', file: 'src/a.mjs', line: 3, detail: 'function a has no /** */ doc block', severity: 'block', blocking: true },
    { kind: 'contract', rule: 'contract-unknown-criterion', file: 'src/a.mjs', line: 9, detail: 'AC7 is not a criterion of spec.md', severity: 'block', blocking: true },
  ],
  skipped: ['src/big.mjs', 'src/gone.ts'],
};
const CONTRACTS_SECTION = [
  '## Function contracts', '', 'Mode `public`: 2 public declarations checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.', '',
  '- BLOCKING `contract-missing` in src/a.mjs:3: function a has no /** */ doc block',
  '- BLOCKING `contract-unknown-criterion` in src/a.mjs:9: AC7 is not a criterion of spec.md', '',
  'Not read, so not checked: src/big.mjs, src/gone.ts',
].join('\n');
const CONTRACTS_EMPTY = ['## Function contracts', '', 'Mode `public`: 0 public declarations checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.', '', 'No findings.'].join('\n');

/** A diff that adds `lines` as the new file `path`. */
const newFile = (path: string, lines: readonly string[]): string => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n');
/** A diff of an existing file `path` that adds the lines of `text` (1-based new-file numbers) named in `numbers`, one hunk each. */
const addedAt = (path: string, lines: readonly string[], numbers: readonly number[]): string => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`,
  ...numbers.flatMap((n) => [`@@ -${n - 1},0 +${n},1 @@`, `+${lines[n - 1]}`])].join('\n');
/** The check on one new file whose text is `lines`, with its text as the only source. */
const onNewFile = (path: string, lines: readonly string[], criteria: Set<string> | null = null, cfg: unknown = DEFAULT_CONFIG): ContractResult => contractFindings({ diff: newFile(path, lines), sources: { [path]: lines.join('\n') }, criteria, cfg });
const rules = (result: ContractResult): string[] => result.findings.map((f) => f.rule);
const missing = (kindName: string): string => `${kindName} has no /** */ doc block`;

test('contracts: contractsMode reads only the three modes, and anything else as public (AC1)', () => {
  assert.equal(DEFAULT_CONFIG.contracts, 'public');
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys.indexOf('contracts'), keys.indexOf('designTriggers') + 1);
  assert.equal(keys.indexOf('strictCompiler'), keys.indexOf('contracts') + 1);
  assert.equal(keys.indexOf('evidence'), keys.indexOf('strictCompiler') + 1);
  assert.equal(keys.indexOf('slop'), keys.indexOf('evidence') + 1);
  const repo: unknown = JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
  assert.ok(isPlain(repo));
  assert.equal(Object.hasOwn(repo, 'contracts'), false);
  assert.equal(contractsMode({ contracts: 'off' }), 'off');
  assert.equal(contractsMode({ contracts: 'all' }), 'all');
  for (const cfg of [{}, { contracts: 'Off' }, { contracts: null }, { contracts: 5 }, null, [null]]) assert.equal(contractsMode(cfg), 'public', JSON.stringify(cfg));
});

test('contracts: contractsConfigProblems names a bad value on one line (AC2)', () => {
  for (const cfg of [null, [null], 'x', {}, { contracts: 'off' }, { contracts: 'public' }, { contracts: 'all' }]) assert.deepEqual(contractsConfigProblems(cfg), [], JSON.stringify(cfg));
  assert.deepEqual(contractsConfigProblems({ contracts: 'strict' }), ['contracts must be one of: off, public, all (it is "strict").']);
  assert.deepEqual(contractsConfigProblems({ contracts: null }), ['contracts must be one of: off, public, all (it is null).']);
  assert.deepEqual(contractsConfigProblems({ contracts: `a${LS}b` }), ['contracts must be one of: off, public, all (it is "a b").']);
});

test('contracts: contractSourcePaths keeps changed sources of the languages with a contract reader only (AC3)', () => {
  const one = (path: string): string[] => contractSourcePaths(newFile(path, ['x']), DEFAULT_CONFIG);
  assert.deepEqual(one('src/a.mjs'), ['src/a.mjs']);
  assert.deepEqual(one('src/types.d.ts'), []);
  assert.deepEqual(one('src/types.d.mts'), []);
  assert.deepEqual(one('test/a.test.mjs'), []);
  assert.deepEqual(one('pkg/dist/a.js'), []);
  assert.deepEqual(contractSourcePaths(['diff --git a/src/b.ts b/src/b.ts', '--- a/src/b.ts', '+++ b/src/b.ts', '@@ -1,1 +0,0 @@', '-x'].join('\n'), DEFAULT_CONFIG), []);
  for (const path of ['app/a.py', 'src/Refund.cs', 'pkg/split.go', 'src/main/java/A.java', 'lib/a.rb', 'src/a.rs', 'app/src/main/kotlin/A.kt', 'src/A.php', 'src/a.c', 'src/a.cpp', 'Sources/A/A.swift', 'src/main/scala/A.scala']) assert.deepEqual(one(path), [path], path);
  for (const path of ['README.md', 'lib/a.ex', 'build.gradle.kts', 'src/a_test.c', 'tests/RefundTests.cs', 'app/split_test.py', 'tests/test_split.py', 'pkg/split_test.go', 'src/test/java/ATest.java', 'spec/a_spec.rb']) assert.deepEqual(one(path), [], path);
  assert.deepEqual(contractSourcePaths(newFile('src/a.mjs', ['x']), mergeConfig(DEFAULT_CONFIG, { slop: { ignorePaths: ['src/**'] } })), []);
  assert.deepEqual(one('test/types.d.ts'), []);
  assert.deepEqual(contractSourcePaths(`${newFile('src/b.ts', ['x'])}\n${newFile('src/a.mjs', ['y'])}`, DEFAULT_CONFIG), ['src/b.ts', 'src/a.mjs']);
  assert.deepEqual(contractSourcePaths('', DEFAULT_CONFIG), []);
  assert.deepEqual(contractSourcePaths(newFile('src/a.mjs', ['x']), { contracts: 'off' }), []);
  assert.deepEqual(contractSourcePaths(newFile('"src/a b.mjs"', ['x']), DEFAULT_CONFIG), []);
  // A cfg that is not a plain object reads as DEFAULT_CONFIG, so its test globs still apply.
  assert.deepEqual(contractSourcePaths(newFile('test/a.test.mjs', ['x']), null), []);
});

// Each DECLARATIONS row as a new file: the declaration's detail when it is one, or null when it is not.
const DECLARATION_ROWS: [string[], string | null][] = [
  [['export function f(a) {', '  return a;', '}'], 'function f'],
  [['export async function f(a) {', '  return a;', '}'], 'function f'],
  [['export function* g() {', '  yield 1;', '}'], 'function g'],
  [['export async function* g() {', '  yield 1;', '}'], 'function g'],
  [['export default function (a) {', '  return a;', '}'], 'function default'],
  [['export default async function h(a) {', '  return a;', '}'], 'function h'],
  [['export class C {', '  x() {}', '}'], 'class C'],
  [['export abstract class A {', '  x() {}', '}'], 'class A'],
  [['export default class {', '  x() {}', '}'], 'class default'],
  [['export default class D extends Base {', '  x() {}', '}'], 'class D'],
  [['export const f = (a, b) => {', '  return a;', '};'], 'function f'],
  [['export const f = async (a) => {', '  return a;', '};'], 'function f'],
  [['export const f = function (a) {', '  return a;', '};'], 'function f'],
  [['export let f = a => {', '  return a;', '};'], 'function f'],
  [['export const f: Handler = (a) => {', '  return a;', '};'], 'function f'],
  [['export const f: (a: number) => number = (a) => {', '  return a;', '};'], 'function f'],
  [['export const f = (', '  a,', ') => {', '  return a;', '};'], 'function f'],
  [['function f(a) {', '  return a;', '}', 'export { f };'], 'function f'],
  [['async function f(a) {', '  return a;', '}', 'export { f as run, g };'], 'function f'],
  [['class C {', '  x() {}', '}', 'export default C;'], 'class C'],
  [['const f = (a) => {', '  return a;', '};', 'export {', '  f,', '};'], 'function f'],
  [['function f(a) {', '  return a;', '}', 'export { f };', 'export default f;'], 'function f'],
  [['export const X = 5;'], null],
  [['export const o = {', '  a: 1,', '};'], null],
  [['export const m = memoize((a) => {', '  return a;', '});'], null],
  [['export const v = (a + b) * 2 +', '  1;'], null],
  [['export const f = <T>(a: T) => {', '  return a;', '};'], null],
  [['export default (a) => {', '  return a;', '};'], null],
  [['export type T = {', '  a: string;', '};'], null],
  [['export interface I {', '  a: string;', '}'], null],
  [['export enum E {', '  A,', '}'], null],
  [['export namespace N {', '  const a = 1;', '}'], null],
  [['export declare function f(): void;'], null],
  [["export { f } from './f.js';"], null],
  [["export * from './x.js';"], null],
  [['module.exports = { f };'], null],
  [['const a = 1;', '  export function f() {', '    return 1;', '  }'], null],
  [['function f(a) {', '  return a;', '}', "export { f } from './f.js';"], null],
];

test('contracts: the exported declarations are exactly the DECLARATIONS rows (AC4)', () => {
  for (const [lines, expected] of DECLARATION_ROWS) {
    const result = onNewFile('src/d.ts', lines);
    const label = lines.join(' / ');
    if (expected === null) assert.deepEqual([result.findings, result.checked], [[], 0], label);
    else {
      assert.deepEqual(result.findings.map((f) => [f.rule, f.line, f.detail]), [['contract-missing', 1, missing(expected)]], label);
      assert.equal(result.checked, 1, label);
    }
  }
});

test('contracts: a declaration is checked only when an added line reaches its block or its extent (AC5)', () => {
  const at = (...numbers: number[]): ContractResult => contractFindings({ diff: addedAt('src/e.mjs', EXTENT_SRC, numbers), sources: { 'src/e.mjs': EXTENT_SRC.join('\n') }, criteria: null, cfg: DEFAULT_CONFIG });
  assert.deepEqual([at(8).findings, at(8).checked], [[], 1]);
  const c = at(20);
  assert.deepEqual([c.findings.map((f) => [f.rule, f.line, f.detail]), c.checked], [[['contract-missing', 19, missing('function c')]], 1]);
  assert.deepEqual([at(15).findings, at(15).checked], [[], 0]);
  assert.deepEqual([at(4).findings, at(4).checked], [[], 1]);
  const removed = ['diff --git a/src/e.mjs b/src/e.mjs', '--- a/src/e.mjs', '+++ b/src/e.mjs', '@@ -20,1 +19,0 @@', '-  return n * 2;'].join('\n');
  const gone = contractFindings({ diff: removed, sources: { 'src/e.mjs': EXTENT_SRC.join('\n') }, criteria: null, cfg: DEFAULT_CONFIG });
  assert.deepEqual([gone.findings, gone.checked], [[], 0]);
  const fresh = onNewFile('src/e.mjs', EXTENT_SRC);
  assert.deepEqual(fresh.findings.map((f) => [f.rule, f.line, f.detail]), [['contract-missing', 13, missing('function b')], ['contract-missing', 19, missing('function c')]]);
  assert.equal(fresh.checked, 3);
  // CRLF text reads as the same lines.
  assert.deepEqual(onNewFile('src/e.mjs', EXTENT_SRC.map((l) => `${l}${CR}`)).findings.map((f) => f.line), [13, 19]);
});

test('contracts: one-line helpers, overloads, classes and decorators (AC6)', () => {
  for (const line of ['export const id = (o) => o.id;', 'export function one() { return 1; }']) assert.deepEqual([onNewFile('src/h.mjs', [line]).findings, onNewFile('src/h.mjs', [line]).checked], [[], 0], line);
  assert.deepEqual(onNewFile('src/err.mjs', ['export class E extends Error {}']).findings.map((f) => f.detail), [missing('class E')]);
  const overload = onNewFile('src/f.ts', OVERLOAD_TS);
  assert.deepEqual([overload.findings.map((f) => [f.rule, f.line, f.detail]), overload.checked], [[['contract-missing', 1, missing('function f')]], 1]);
  const contracted = onNewFile('src/f.ts', ['/** Requires: a is a string or a number. */', ...OVERLOAD_TS]);
  assert.deepEqual([contracted.findings, contracted.checked], [[], 1]);
  const getter = ['  get value() {', '    return this.#n;', '  }'];
  const withGetter = [...CLASS_SRC.slice(0, 10), ...getter, ...CLASS_SRC.slice(10)];
  const run = (lines: readonly string[], numbers: readonly number[]): ContractResult => contractFindings({ diff: addedAt('src/total.mjs', lines, numbers), sources: { 'src/total.mjs': lines.join('\n') }, criteria: null, cfg: DEFAULT_CONFIG });
  assert.deepEqual(run(withGetter, [11, 12, 13]).findings, []);
  const bare = withGetter.slice(4);
  assert.deepEqual(run(bare, [7, 8, 9]).findings.map((f) => [f.rule, f.line, f.detail]), [['contract-missing', 1, missing('class Total')]]);
  assert.deepEqual(onNewFile('src/store.ts', DECORATED_TS).findings, []);
  assert.deepEqual(onNewFile('src/store.ts', DECORATED_TS.slice(1)).findings.map((f) => f.detail), [missing('class Store')]);
});

test('contracts: the doc block above a declaration, and when it is complete (AC7)', () => {
  const sum = (...above: string[]): string[] => rules(onNewFile('src/sum.mjs', [...above, ...SUM_BARE]));
  const block = '/** Requires: a and b are numbers. */';
  assert.deepEqual(sum('// Requires: a and b are numbers.'), ['contract-missing']);
  assert.deepEqual(sum(block, LINT_DIRECTIVE), []);
  assert.deepEqual(sum('/* Requires: a and b are numbers. */'), ['contract-missing']);
  assert.deepEqual(sum(block), []);
  const throwsOnly = onNewFile('src/sum.mjs', ['/**', ' * Throws: TypeError when a is not a number.', ' */', ...SUM_BARE]);
  assert.deepEqual(throwsOnly.findings.map((f) => [f.rule, f.detail]), [['contract-incomplete', 'function sum has a doc block with no Requires: or Ensures: line']]);
  assert.deepEqual(sum('/**', ' * Requires:   ', ' * Throws: never.', ' */'), ['contract-incomplete']);
  assert.deepEqual(sum('/** Ensures: */'), ['contract-incomplete']);
  assert.deepEqual(sum(block, 'export const LIMIT = 5;'), ['contract-missing']);
  assert.deepEqual(sum(block, '', ''), []);
  assert.deepEqual(sum('/**', ' * Requires: a is finite.', ' * Reads src/**/*.js.', ' */'), []);
  assert.deepEqual(sum('/**', ' * Requires: a is finite.', ' * Skips src/*.js.', ' */'), []);
  assert.deepEqual(sum(`/** Requires:${NBSP} */`), ['contract-incomplete']);
});

test('contracts: label lines and criterion tags, in any language (AC8)', () => {
  const tags = (path: string, line: string, criteria: Set<string> | null = new Set(['AC1'])) => contractFindings({ diff: newFile(path, [line]), sources: {}, criteria, cfg: DEFAULT_CONFIG }).findings
    .filter((f) => f.rule === 'contract-unknown-criterion').map((f) => [f.line, f.detail]);
  const cs = '    /// Ensures (AC9): total refunded never exceeds the charge.';
  assert.deepEqual(tags('src/Refund.cs', cs), [[1, 'AC9 is not a criterion of spec.md']]);
  assert.deepEqual(tags('app/refund.py', '    Requires (AC-1): amount > 0.'), []);
  assert.deepEqual(tags('docs/contracts.md', 'Ensures (AC9): x.'), []);
  assert.deepEqual(tags('test/sum.test.mjs', '// Ensures (AC9): x.'), []);
  assert.deepEqual(tags('src/a.mjs', '// Ensures (AC9, AC9, ac10): x.'), [[1, 'AC9 is not a criterion of spec.md'], [1, 'AC10 is not a criterion of spec.md']]);
  assert.deepEqual(tags('src/a.mjs', '// Requires(AC9): x.'), [[1, 'AC9 is not a criterion of spec.md']]);
  assert.deepEqual(tags('src/a.mjs', '// Requiresx (AC9): x.'), []);
  assert.deepEqual(tags('src/a.mjs', '// Ensures (AC9, see below): x.'), []);
  assert.deepEqual(tags('src/Refund.cs', cs, null), []);
  assert.deepEqual(tags('src/a.mjs', '# Ensures (AC16a): x.', new Set(['AC16A'])), []);
  assert.deepEqual(tags('"src/a b.mjs"', '// Ensures (AC9): x.'), []);
});

test('contracts: contractFindings returns mode, findings, checked and skipped (AC9)', () => {
  const diff = `${newFile('src/sum.mjs', SUM_BARE)}\n${newFile('src/big.mjs', SUM_BARE)}`;
  const input = { diff, sources: { 'src/sum.mjs': SUM_BARE.join('\n') }, criteria: null, cfg: DEFAULT_CONFIG };
  const expected = {
    mode: 'public',
    findings: [{ kind: 'contract', rule: 'contract-missing', file: 'src/sum.mjs', line: 1, detail: 'function sum has no /** */ doc block', severity: 'block', blocking: true }],
    checked: 1,
    skipped: ['src/big.mjs'],
    unchecked: {},
  };
  assert.deepEqual(contractFindings(input), expected);
  assert.deepEqual(contractFindings({ ...input, cfg: mergeConfig(DEFAULT_CONFIG, { contracts: 'all' }) }), { ...expected, mode: 'all' });
  assert.deepEqual(contractFindings({ ...input, cfg: mergeConfig(DEFAULT_CONFIG, { contracts: 'off' }) }), { mode: 'off', findings: [], checked: 0, skipped: [], unchecked: {} });
  assert.deepEqual(contractFindings({ ...input, diff: '' }), { mode: 'public', findings: [], checked: 0, skipped: [], unchecked: {} });
  // An inherited entry is not a source.
  const inherited = Object.create({ 'src/sum.mjs': SUM_BARE.join('\n') });
  assert.deepEqual(contractFindings({ ...input, diff: newFile('src/sum.mjs', SUM_BARE), sources: inherited }).skipped, ['src/sum.mjs']);
  // Within a file, findings come by line, whichever check found them.
  const tagged = ['// Ensures (AC9): x.', ...SUM_BARE];
  assert.deepEqual(onNewFile('src/t.mjs', tagged, new Set(['AC1'])).findings.map((f) => [f.rule, f.line]), [['contract-unknown-criterion', 1], ['contract-missing', 2]]);
});

test('contracts: the five functions never throw for any JSON value (AC10)', () => {
  const empty = { mode: 'public', findings: [], checked: 0, skipped: [], unchecked: {} };
  assert.deepEqual(contractFindings(null), empty);
  assert.deepEqual(contractFindings([null]), empty);
  assert.deepEqual(contractSourcePaths(null, null), []);
  assert.deepEqual(contractSourcePaths([null], [null]), []);
  assert.deepEqual(contractSourcePaths(newFile('src/a.mjs', ['x']), { slop: { testPaths: [null] } }), ['src/a.mjs']);
  assert.equal(renderContracts(null), '');
  assert.equal(renderContracts([null]), '');
  assert.equal(contractsMode(null), 'public');
  assert.equal(contractsMode([null]), 'public');
  assert.deepEqual(contractsConfigProblems(null), []);
  assert.deepEqual(contractsConfigProblems([null]), []);
  for (const v of [undefined, 0, 'x', true, [], {}, { diff: 5, sources: [1], criteria: [], cfg: 'x' }, { slop: { testPaths: 'x', generated: [1], ignorePaths: null } }]) {
    contractFindings(v);
    contractSourcePaths(v, v);
    renderContracts(v);
    contractsMode(v);
    contractsConfigProblems(v);
  }
});

test('contracts: renderContracts writes the gate section (AC11)', () => {
  assert.equal(renderContracts(RENDER_INPUT), CONTRACTS_SECTION);
  assert.equal(renderContracts({ ...RENDER_INPUT, findings: [], checked: 0, skipped: [] }), CONTRACTS_EMPTY);
  assert.ok(renderContracts({ ...RENDER_INPUT, skipped: ['src/big.mjs'] }).endsWith('\n\nNot read, so not checked: src/big.mjs'));
  assert.equal(renderContracts({ mode: 'off', findings: [], checked: 0, skipped: [] }), '');
  const one = renderContracts({ mode: 'all', checked: 1, findings: [null, { ...RENDER_INPUT.findings[0], detail: `a\nb`, blocking: false }], skipped: [5, 'x\ny'] });
  assert.equal(one, ['## Function contracts', '', 'Mode `all`: 1 public declaration checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.', '',
    '- warning `contract-missing` in src/a.mjs:3: a b', '', 'Not read, so not checked: x y'].join('\n'));
  assert.ok(renderContracts({ mode: 'public', checked: -2 }).includes(': 0 public declarations'));
});

test('contracts: the check stays linear on hostile source lines (AC12)', () => {
  const shapes: Record<string, (n: number) => string> = {
    'unclosed parameters': (n) => `export const f = (${'('.repeat(n)}`,
    'opening stars': (n) => `/**${'*'.repeat(n)}`,
    'unclosed group': (n) => `// Requires (${'A'.repeat(n)}`,
    'blanks without a label': (n) => `${' \t'.repeat(n / 2)}x`,
    'right-hand side of spaces': (n) => `export const f =${' '.repeat(n)}`,
  };
  for (const [label, make] of Object.entries(shapes)) {
    assertLinear(label, (n) => {
      const line = make(n);
      const input = { diff: newFile('src/h.mjs', [line]), sources: { 'src/h.mjs': line }, criteria: new Set(['AC1']), cfg: DEFAULT_CONFIG };
      return () => contractFindings(input);
    });
  }
});

test('contracts: a contract finding counts in the stall brake like a blocking scan finding (AC15)', () => {
  const f = { kind: 'contract', rule: 'contract-missing', file: 'src/a.mjs', line: 1, detail: 'x', severity: 'block', blocking: true, set: 'main' };
  assert.deepEqual(failureSignature({ findings: [f] }).parts, ['scan main contract-missing src/a.mjs']);
});

// The Boundary probes table: ADD_SRC as new file src/add.mjs with LINE replaced (or the change the row names).
const probe = (line: string | string[], edit = (lines: string[]): string[] => lines): string[] => {
  const lines = edit(ADD_SRC.flatMap((l) => (l === 'LINE' ? [line].flat() : [l])));
  return rules(onNewFile('src/add.mjs', lines, new Set(['AC1', 'AC3'])));
};
const bodyLine = (text: string) => (lines: string[]): string[] => [...lines.slice(0, -2), text, ...lines.slice(-2)];

test('contracts: the boundary probes of the pass condition hold', () => {
  const rows: [string, string[], string[]][] = [
    ['S1 missing', probe(' * Ensures (AC3): returns a + b.'), ['contract-no-requires']],
    ['S2 missing', probe(' * Requires: a and b are finite numbers.'), []],
    ['both missing', probe(' * Throws: nothing.'), ['contract-incomplete']],
    ['whole comment removed', rules(onNewFile('src/add.mjs', ADD_SRC.slice(4), new Set(['AC1', 'AC3']))), ['contract-missing']],
    ['S1 twice', probe([' * Requires: a is finite.', ' * Requires: b is finite.']), []],
    ['S2 twice', probe([' * Ensures (AC1): returns a number.', ' * Ensures (AC3): returns a + b.']), ['contract-no-requires']],
    ['S1 stray', probe(' * Sums.', bodyLine('  // Requires: a is finite.')), ['contract-incomplete']],
    ['S2 stray', probe(' * Requires: a is finite.', bodyLine('  // Ensures (AC9): returns a + b.')), ['contract-unknown-criterion']],
    ['req any', probe(' * Requires: any text at all.'), []],
    ['req empty', probe(' * Requires:  '), ['contract-incomplete']],
    ['req tab', probe(` * Requires${TAB}: a is finite.`), []],
    ['req cr', probe(` * Requires: a is${CR}finite.`), []],
    ['req nbsp', probe(` * Requires${NBSP}: a is finite.`), ['contract-incomplete']],
    ['id alias', probe(' * Ensures (AC-3): returns a + b.'), ['contract-no-requires']],
    ['id lower', probe(' * Ensures (ac3): returns a + b.'), ['contract-no-requires']],
    ['id unknown', probe(' * Ensures (AC7): returns a + b.'), ['contract-unknown-criterion', 'contract-no-requires']],
    ['id list', probe(' * Ensures (AC1, AC9): returns a + b.'), ['contract-unknown-criterion', 'contract-no-requires']],
    ['id unpaired', probe(' * Ensures (AC3: returns a + b.'), ['contract-incomplete']],
    ['id prose', probe(' * Ensures (AC9, see below): returns a + b.'), ['contract-no-requires']],
    ['ens any', probe(' * Ensures (AC1): any text.'), ['contract-no-requires']],
    ['ens nbsp', probe(` * Ensures (AC1):${NBSP}`), ['contract-incomplete']],
    ['req glob', probe([' * Requires: a is finite.', ' * Reads src/**/*.js.']), []],
    ['req slash', probe([' * Requires: a is finite.', ' * Skips src/*.js.']), []],
    ['req directive', probe(' * Requires: a is finite.', (lines) => [...lines.slice(0, 4), LINT_DIRECTIVE, ...lines.slice(4)]), []],
  ];
  for (const [label, actual, expected] of rows) assert.deepEqual(actual, expected, label);
});

test('contracts: beyond the spec, hostile shapes stay unread rather than invented', () => {
  // A doc block that closes but never opens with /** is no doc block.
  assert.deepEqual(rules(onNewFile('src/x.mjs', [' * Requires: a.', ' */', ...SUM_BARE])), ['contract-missing']);
  // A label inside a string on an export line is still a label line only at the line's start.
  assert.deepEqual(rules(onNewFile('src/x.mjs', ["export const s = 'Ensures (AC9): x';"], new Set(['AC1']))), []);
  // An export list that never closes exports nothing.
  assert.deepEqual(rules(onNewFile('src/x.mjs', ['function f(a) {', '  return a;', '}', 'export {', '  f,'])), []);
  // A name such as constructor in an export list is an ordinary name.
  assert.deepEqual(onNewFile('src/x.mjs', ['function constructor(a) {', '  return a;', '}', 'export { constructor };']).findings.map((f) => f.detail), [missing('function constructor')]);
  // A path that holds __proto__ is read from sources as an own key only.
  assert.deepEqual(contractFindings({ diff: newFile('src/__proto__.mjs', SUM_BARE), sources: {}, criteria: null, cfg: DEFAULT_CONFIG }).skipped, ['src/__proto__.mjs']);
  // A detail cannot carry a line break into the gate file: names are identifiers.
  assert.deepEqual(rules(onNewFile('src/x.mjs', [`export function f${LS}g(a) {`, '  return a;', '}'])), ['contract-missing']);
});

// AC16: the brief section.
const job = { title: 'Add export', type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'], plan: { stages: ['build', 'gate'], approach: 'Build it small.', skills: { builder: ['tdd'] } } };
const BRIEF_PUBLIC = ['## Function contracts', '',
  "This project's `contracts` setting is `public`. Read the `function-contracts` skill at the path the project skills and agents section gives, when it lists it. The gate fails a diff that adds or changes a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class without a doc comment holding a `Requires:` or `Ensures:` line, a function with parameters and no `Requires:` line, a contracted function it adds that no changed test file names, and a contract tag that names no criterion of this job's spec, written as `(AC3)` after the label.", ''].join('\n');
/** Is `x` a whole config, as mergeConfig over DEFAULT_CONFIG gives one: an object with every key DEFAULT_CONFIG has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** DEFAULT_CONFIG with `over` laid on it by mergeConfig, checked to be a whole config. */
const merged = (over: unknown): Config => {
  const cfg = mergeConfig(DEFAULT_CONFIG, over);
  assert.ok(isConfig(cfg), 'mergeConfig gives a whole config');
  return cfg;
};
const BRIEF_ALL = 'Under `all`, also write and check contract blocks on functions that are not exported but have real logic (money, dates, limits, state changes, parsing); the gate checks exported ones only.';

test('contracts: the full, spec, builder and reviewers briefs carry the section while contracts is on (AC16)', () => {
  for (const role of [null, 'spec', 'builder', 'reviewers']) {
    const brief = renderBrief(job, [], DEFAULT_CONFIG, [], role);
    assert.ok(brief.includes(`${BRIEF_PUBLIC}\n## Lessons from earlier jobs`), String(role));
    const all = renderBrief(job, [], merged({ contracts: 'all' }), [], role);
    assert.ok(all.includes(`${BRIEF_PUBLIC.replace('is `public`', 'is `all`').replace('after the label.', `after the label. ${BRIEF_ALL}`)}\n## Lessons`), String(role));
    assert.doesNotMatch(renderBrief(job, [], merged({ contracts: 'off' }), [], role), /Function contracts/);
    assert.doesNotMatch(renderBrief({ title: 'x', type: 'feature', surfaces: [] }, [], DEFAULT_CONFIG, [], role), /Function contracts/);
  }
  for (const role of ['intake', 'design', 'grill']) assert.doesNotMatch(renderBrief(job, [], DEFAULT_CONFIG, [], role), /Function contracts/, role);
  // After the charter, before the atlas pointer.
  const placed = renderBrief(job, [], DEFAULT_CONFIG, ['PRODUCT.md'], 'builder', null, null, true);
  assert.ok(placed.indexOf('## Product charter') < placed.indexOf('## Function contracts'));
  assert.ok(placed.indexOf('## Function contracts') < placed.indexOf('## Repo atlas'));
});

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('contracts: the function-contracts skill has its front matter, headings and lines (AC17)', () => {
  const skill = read('.claude/skills/function-contracts/SKILL.md');
  const lines = skill.split('\n');
  assert.equal(lines[0], '---');
  assert.equal(lines[1], 'name: function-contracts');
  assert.match(lines[2] ?? '', /^description: .+Use when /);
  assert.equal(lines[3], '---');
  const headings = lines.filter((l) => /^#{2,3} /.test(l));
  assert.deepEqual(headings, ['## Where a contract is required', '## The lines', '### Technical facts, not only business rules', '## Formats', '### C#', '### Go', '### Java', '### JavaScript and TypeScript', '### Python', '### Ruby', '### Kotlin, Scala, Swift, Rust, PHP, C and C++', '## Good and bad lines', '## From Requires to a guard', '## Testing a contract at its edges', '## Strict compiler settings', '## What checks it']);
  for (const s of ['Requires:', 'Ensures:', 'Throws:', 'Ensures (AC3):', 'Ensures: returns the result']) assert.ok(skill.includes(s), s);
});

const BUILDER_CONTRACTS = "When your brief has a `## Function contracts` section, read `function-contracts` at the path your brief gives and follow it; these rules hold even if you cannot read it. Every exported function, method and class you add or change carries a contract in its own doc comment (`/** */` JSDoc in JavaScript and TypeScript, `///` XML doc in C#, a docstring in Python): at least one `Requires:` line (what the caller must guarantee) or `Ensures:` line (what it guarantees when it returns), plus a `Throws:` line for each exception it raises on purpose. When the section says the setting is all, so does every other function with real logic: money, dates, limits, state changes, parsing. Getters, one-line helpers and private glue are exempt. Tag a line with the acceptance criterion it enforces, as `Ensures (AC3): ...`, only when this function itself enforces that rule, and use the spec's own ids. Turn each `Requires` that is cheap to check into a guard clause or an assert. A function that takes parameters needs a `Requires:` line, and `Requires` lines state technical limits too: each number's range, each collection's size, what may be null, the units. Test every contract at its edges (each boundary, just inside and just outside, and 0, -1, the maximum, NaN, null and empty) and with at least 1000 seeded random inputs, as the skill shows. The gate fails a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class you add or change without a doc comment holding a `Requires:` or `Ensures:` line, a function with parameters and no `Requires:` line, a contracted function you add that no test file you change names, and a tag that names no criterion of the spec. Without that section, contracts are off: do not write them.";
const BUILDER_STRICT = "Whatever that section says, keep the compiler's safety checks on: the gate fails TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift (or JavaScript under `checkJs`) you add or change when its strict settings are off (`\"strict\": true` with none of its checks turned back off, `noUncheckedIndexedAccess`, `noImplicitReturns` and `noFallthroughCasesInSwitch` in TypeScript; `Nullable`, `CheckForOverflowUnderflow` and `TreatWarningsAsErrors` in C#; mypy or pyright strict in Python; `-Xlint:all` and `-Werror` in Java; `# typed: strict` under Sorbet or strict Steep diagnostics in Ruby; `go vet`, staticcheck or golangci-lint in Go; warnings as errors in Kotlin, Scala, C, C++ and Swift; release overflow checks and `cargo clippy -D warnings` in Rust; `strict_types` and PHPStan max in PHP) or no check runs the checker. Fix what the checker reports; never weaken a setting to get to green.";
const SPEC_CONTRACTS = 'When your brief has a `## Function contracts` section, also read `function-contracts` at the path your brief gives (the rules here hold even if you cannot), and keep each acceptance criterion\'s id from one spec round to the next: contract tags in the code cite them, and the gate fails a tag that names no criterion.';
const QA_ANGLE = '5. **Contracts.** When your brief has a `## Function contracts` section, each `Ensures` line on a function, method or class this diff adds or changes needs a test that exercises it. An `Ensures` line with no such test is a major finding, and so is a `Requires` range with no test at its boundaries.';
const DOUBT_ANGLE = 'When your brief has a `## Function contracts` section, every `Requires`, `Ensures` and `Throws` line on a function, method or class this diff adds or changes is a claim too: check it against the code. A contract line the code does not keep is refuted, and so a blocker.';
const CODE_ANGLE = '- **Contracts.** When your brief has a `## Function contracts` section, a contract line the code plainly contradicts is a major finding; on a high-risk job the doubt reviewer checks every line.';
const CODE_SKILL = '- `function-contracts`, when your brief has a `## Function contracts` section: what each contract line promises.';
const SKILL_SENTENCE = 'When your brief has a `## Function contracts` section, also read `function-contracts` at the path your brief gives, for what each contract line promises.';

/** The paragraphs (blank-line separated blocks) of the `## <heading>` section of an agent file. */
const paragraphsOf = (text: string, heading: string): string[] => {
  const section = text.split(`\n## ${heading}\n`)[1];
  assert.ok(section !== undefined, `no ## ${heading} section`);
  // split always gives a first part, so the fallback never applies.
  return (section.split('\n## ')[0] ?? '').split('\n\n').map((p) => p.trim()).filter(Boolean);
};
const agent = (name: string): string => read(`.claude/agents/factory-${name}.md`);

test('contracts: the agent files carry their rules where the spec puts them (AC19)', () => {
  const builder = paragraphsOf(agent('builder'), 'Skills');
  assert.equal(builder[builder.findIndex((p) => p.startsWith('If the project has none of them:')) - 2], BUILDER_CONTRACTS);
  assert.equal(builder[builder.findIndex((p) => p.startsWith('If the project has none of them:')) - 1], BUILDER_STRICT);
  const spec = paragraphsOf(agent('spec'), 'Skills');
  assert.equal(spec[spec.findIndex((p) => p.startsWith("Your brief's `## Project skills and agents` section")) + 1], SPEC_CONTRACTS);
  const qa = agent('reviewer-qa');
  assert.ok(paragraphsOf(qa, 'Your angle').join('\n').split('\n').includes(QA_ANGLE));
  assert.equal(paragraphsOf(qa, 'Skills').at(-1), SKILL_SENTENCE);
  const doubt = agent('reviewer-doubt');
  const all = doubt.split('\n\n').map((p) => p.trim());
  assert.equal(all[all.findIndex((p) => p.startsWith('Also look for the claim that is missing')) + 1], DOUBT_ANGLE);
  assert.equal(paragraphsOf(doubt, 'Skills').at(-1), SKILL_SENTENCE);
  const code = agent('reviewer-code');
  assert.equal(paragraphsOf(code, 'Your angle').join('\n').split('\n').filter((l) => l.startsWith('- ')).at(-1), CODE_ANGLE);
  assert.equal(paragraphsOf(code, 'Skills').join('\n').split('\n').filter((l) => l.startsWith('- ')).at(-1), CODE_SKILL);
  for (const text of [BUILDER_CONTRACTS, SPEC_CONTRACTS, SKILL_SENTENCE, CODE_SKILL]) {
    const words = [...text.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]).filter((w) => w !== 'function-contracts');
    assert.deepEqual(words, [], text);
  }
});

const DOC_CONFIG_ROW = "| `contracts` | `public` | Function contracts. `public`: the gate fails a diff that adds or changes a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class without a doc comment (`/** */`, `///`, `//`, `#` or a docstring) holding a `Requires:` or `Ensures:` line, with parameters and no `Requires:` line, added with a contract but named in no test file the diff changes, or with a contract tag such as `(AC3)` that names no criterion of the job's spec, and the spec, builder and reviewer briefs tell those agents to write and check contracts (the `function-contracts` skill). `all`: the same gate check, and the agents also cover functions that are not exported but have real logic. `off`: no gate check, no brief section, and the agents neither write nor ask for contracts. A finding blocks whatever `slop.mode` says. An upgrade turns it on in a project that never set it. Any other value stops every `job.mjs` command with `contracts must be one of: off, public, all`. Main's value decides; a job's branch config cannot change it. |";
const DOC_HOW_BULLET = "- With `contracts` on (the default), a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class the diff adds or changes needs a doc comment with a `Requires:` or `Ensures:` line, one that takes parameters needs a `Requires:` line, one it adds must be named in a test file it changes, and a contract tag such as `(AC3)` must name a criterion of the job's spec. The gate file lists each miss under `## Function contracts` ([configuration](configuration.md)).";
const DOC_DESIGN_BULLET = "- **Function contracts (#446, `contracts`):** the gate fails a diff that adds or changes a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class without a doc comment holding a `Requires:` or `Ensures:` line, a public function with parameters and no `Requires:` line, a contracted function the diff adds that no test file the diff changes names, or a contract tag that names no criterion of the job's spec (`contractFindings` in `core.mts`, read from column-0 export lines with no parser). The gate runs it after the build note check and outside `scanDiff`, so the bench replay of accepted commits does not see it, and lists each finding under `## Function contracts` in the gate file; a finding counts in the stall brake like a blocking scan finding. The `function-contracts` skill, which `install.mjs` copies with the factory skill, holds the rules; the spec, builder and reviewer briefs carry a `## Function contracts` section while `contracts` is not `off`, and the agents write and check contracts only then.";
const DOC_LAYOUT_BULLET = '- `.claude/skills/function-contracts/SKILL.md`: the rules for function contracts (`Requires:`, `Ensures:` and `Throws:` lines in a function\'s doc comment), which `install.mjs` copies into projects; the gate checks them for JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift (`contractFindings`, `contracts` in the config), and `factory/lib/core/languages.mts` lists the languages it knows.';
const KNOWN_GAPS = [
  '- **Function contracts are checked for four languages, by line shape.** The gate reads column-0 export lines of changed JS and TS files, `public` and `protected` C# declarations and top-level Python definitions, with no parser. Kotlin, Scala, Swift, Rust, PHP, C and C++ are read the same way; C and C++ contracts sit on column-0 definitions, so a contract on a header prototype alone does not count. Other languages (Dart, Elixir and the rest of `LANGUAGES`) are listed as not checked in the gate file, and CommonJS exports, default-exported arrows, generic arrows, re-exports, methods one by one and changes made only of removed lines are not checked.',
  '- **Function contracts prove presence, not truth.** The gate checks that a changed exported function or class carries a Requires or Ensures line and that its criterion tags exist; a one-line exported function needs no block, under contracts all the gate still checks exported code only, and whether a contract is true is left to the QA and code reviewers and to the doubt reviewer, which runs only on high-risk jobs.',
  '- **Function contracts skip files the gate cannot read.** A changed file git cannot show or over 1 MiB, a path git quotes, and every path under slop.ignorePaths, slop.testPaths or slop.generated is not checked; the gate file lists the unread ones. In this repository slop.ignorePaths holds factory/lib/core/** and bench/**, so their exported functions are not checked.',
];

/** True when `after` is the line directly after the line that `before` matches (the whole line, or its start). */
const followsLine = (text: string, before: string, after: string): boolean => {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l === before || l.startsWith(before));
  return i >= 0 && lines[i + 1] === after;
};

test('contracts: the documentation names the check (AC21, AC22)', () => {
  const config = read('docs/configuration.md');
  const frontPage = config.split('\n').find((l) => l.startsWith('| `frontPage` |'));
  assert.ok(frontPage !== undefined, 'docs/configuration.md has the frontPage row');
  assert.ok(followsLine(config, frontPage, DOC_CONFIG_ROW));
  const how = read('docs/how-it-works.md');
  assert.ok(followsLine(how, '- Credentials always block.', DOC_HOW_BULLET));
  assert.ok(how.includes('runaway diffs, and flags a diff over its target size for the reviewers. With contracts on (the default), it also fails a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class the diff adds or changes without a contract.'));
  const design = read('factory/DESIGN.md');
  assert.ok(followsLine(design, '- **Regression check (bug jobs):**', DOC_DESIGN_BULLET));
  assert.ok(design.includes('copies the factory and function-contracts skills, the agents and the program into the project'));
  const known = design.split('\n## Known gaps\n')[1];
  assert.ok(known !== undefined, 'factory/DESIGN.md has a Known gaps section');
  const gaps = (known.split('\n## ')[0] ?? '').trimEnd().split('\n').filter((l) => l.startsWith('- '));
  // The base branch gap (#445), the strict compiler gap and the GitLab bots gap (#506) follow these three.
  assert.deepEqual(gaps.slice(-6, -3), KNOWN_GAPS);
  const copilot = read('docs/copilot.md');
  assert.ok(copilot.includes('| The function-contracts skill | `.claude/skills/function-contracts` | reads the same folder |'));
  assert.ok(copilot.includes("It copies the factory's two skills (factory and function-contracts), the agents"));
  assert.ok(copilot.includes('A test fails if an agent or a playbook names a skill that is in neither list nor a folder of the factory\'s own .claude/skills, so the agents cannot drift from what the factory installs.'));
  for (const file of ['CLAUDE.md', 'AGENTS.md']) assert.ok(followsLine(read(file), '- `.claude/skills/factory/SKILL.md`', DOC_LAYOUT_BULLET), file);
  assert.ok(read('README.md').includes('runs your checks, scans the diff for lowered bars and credentials, and checks function contracts and strict compiler settings.'));
});
