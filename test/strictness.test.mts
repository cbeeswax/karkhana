// Technical safety: strict compiler settings (factory/lib/core/strictness.mts), and the contract rules that ask for a
// Requires line on a function that takes parameters and a test that names a new contracted function.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  contractFindings,
  contractTestPaths,
  renderStrictness,
  strictCompilerConfigProblems,
  strictCompilerMode,
  strictSettingsPaths,
  strictnessFindings,
} from '../factory/lib/core.mts';

const newFile = (path: string, lines: readonly string[]): string => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`), ''].join('\n');
const rules = (r: { findings: { rule: string; file: string }[] }): string[] => r.findings.map((f) => `${f.rule} ${f.file}`);
const TS = newFile('web/src/app.ts', ['export const a = 1;']);
const CS = newFile('api/Billing/Split.cs', ['class Split {}']);
const PY = newFile('tools/split.py', ['x = 1']);
const STRICT_TS = '{\n  // comments and trailing commas are allowed\n  "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true, "noImplicitReturns": true, "noFallthroughCasesInSwitch": true, },\n}';
const CSPROJ_ON = '<Project><PropertyGroup><Nullable>enable</Nullable><CheckForOverflowUnderflow>true</CheckForOverflowUnderflow><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>';
const CHECKS = [{ name: 'types', cmd: 'npx tsc --noEmit' }, { name: 'dotnet', cmd: 'dotnet test' }, { name: 'mypy', cmd: 'mypy tools' }];
const run = (diff: string, files: unknown, checks: unknown = CHECKS, cfg: unknown = DEFAULT_CONFIG) => strictnessFindings({ diff, files, checks, cfg });

test('strictness: the mode reads only off, flag and block, and anything else as block', () => {
  assert.equal(DEFAULT_CONFIG.strictCompiler, 'block');
  assert.equal(strictCompilerMode({ strictCompiler: 'off' }), 'off');
  assert.equal(strictCompilerMode({ strictCompiler: 'flag' }), 'flag');
  for (const cfg of [{}, { strictCompiler: 'Off' }, { strictCompiler: false }, null, []]) assert.equal(strictCompilerMode(cfg), 'block', JSON.stringify(cfg));
  assert.deepEqual(strictCompilerConfigProblems({}), []);
  assert.deepEqual(strictCompilerConfigProblems({ strictCompiler: 'flag' }), []);
  assert.deepEqual(strictCompilerConfigProblems({ strictCompiler: 'strict' }), ['strictCompiler must be one of: off, flag, block (it is "strict").']);
});

test('strictness: only the settings files that govern the changed languages are read', () => {
  const tracked = ['tsconfig.json', 'web/tsconfig.json', 'web/tsconfig.base.json', 'api/Billing/Billing.csproj', 'Directory.Build.props', 'other/Other.csproj', 'tools/pyproject.toml', 'pyproject.toml', 'docs/setup.cfg'];
  assert.deepEqual(strictSettingsPaths(TS, tracked, DEFAULT_CONFIG), ['tsconfig.json', 'web/tsconfig.base.json', 'web/tsconfig.json']);
  assert.deepEqual(strictSettingsPaths(CS, tracked, DEFAULT_CONFIG), ['Directory.Build.props', 'api/Billing/Billing.csproj']);
  assert.deepEqual(strictSettingsPaths(PY, tracked, DEFAULT_CONFIG), ['pyproject.toml', 'tools/pyproject.toml']);
  // JavaScript reads the tsconfig files too, since one may turn checkJs on.
  assert.deepEqual(strictSettingsPaths(newFile('src/a.js', ['x']), tracked, DEFAULT_CONFIG), ['tsconfig.json', 'web/tsconfig.base.json', 'web/tsconfig.json']);
  assert.deepEqual(strictSettingsPaths(newFile('README.md', ['x']), tracked, DEFAULT_CONFIG), []);
  assert.deepEqual(strictSettingsPaths(newFile('src/a.d.ts', ['x']), tracked, DEFAULT_CONFIG), []);
  assert.deepEqual(strictSettingsPaths(TS, tracked, { strictCompiler: 'off' }), []);
});

test('strictness: strict TypeScript, C# and Python with their checkers pass (Java, Go, Ruby and JavaScript: languages.test.mjs)', () => {
  const files = { 'web/tsconfig.json': STRICT_TS, 'api/Billing/Billing.csproj': CSPROJ_ON, 'tools/pyproject.toml': '[tool.mypy]\nstrict = true\n' };
  const r = run(TS + CS + PY, files);
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.languages, ['typescript', 'csharp', 'python']);
});

test('strictness: TypeScript options come through relative extends, and an unreadable base is only a warning', () => {
  const files = { 'web/tsconfig.json': '{ "extends": "./tsconfig.base", "compilerOptions": { "strict": true } }', 'web/tsconfig.base.json': '{ "compilerOptions": { "noUncheckedIndexedAccess": true, "noImplicitReturns": true, "noFallthroughCasesInSwitch": true } }' };
  assert.deepEqual(rules(run(TS, files)), []);
  const lax = run(TS, { 'web/tsconfig.json': '{ "compilerOptions": { "strict": false } }' });
  assert.deepEqual(rules(lax), ['strict-settings-off web/tsconfig.json']);
  assert.match(lax.findings[0]?.detail ?? '', /"strict": true, "noUncheckedIndexedAccess": true/);
  assert.equal(lax.findings[0]?.blocking, true);
  const pkg = run(TS, { 'web/tsconfig.json': '{ "extends": "@tsconfig/strictest/tsconfig.json" }' });
  assert.deepEqual(rules(pkg), ['strict-settings-unverified web/tsconfig.json']);
  assert.equal(pkg.findings[0]?.blocking, false);
  assert.deepEqual(rules(run(TS, {})), ['strict-settings-missing web/src/app.ts']);
  // strict turns a family of checks on; one of them set back to false after it is a miss, named in the finding.
  const family = run(TS, { 'web/tsconfig.json': STRICT_TS.replace('"strict": true,', '"strict": true, "strictNullChecks": false,') });
  assert.deepEqual(rules(family), ['strict-settings-off web/tsconfig.json']);
  assert.match(family.findings[0]?.detail ?? '', /"strictNullChecks": true/);
  // The two checks outside the family are required by name too.
  assert.match(run(TS, { 'web/tsconfig.json': '{ "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true } }' }).findings[0]?.detail ?? '', /"noImplicitReturns": true, "noFallthroughCasesInSwitch": true/);
  // A file that does not parse is unverified, never strict.
  assert.deepEqual(rules(run(TS, { 'web/tsconfig.json': '{ "compilerOptions": ' })), ['strict-settings-unverified web/tsconfig.json']);
});

test('strictness: C# properties are read through Directory.Build.props, the project file winning', () => {
  const props = CSPROJ_ON.replace('<Project>', '<Project>');
  assert.deepEqual(rules(run(CS, { 'Directory.Build.props': props, 'api/Billing/Billing.csproj': '<Project></Project>' })), []);
  const overridden = run(CS, { 'Directory.Build.props': props, 'api/Billing/Billing.csproj': '<Project><PropertyGroup><Nullable>disable</Nullable></PropertyGroup></Project>' });
  assert.deepEqual(rules(overridden), ['strict-settings-off api/Billing/Billing.csproj']);
  assert.match(overridden.findings[0]?.detail ?? '', /<Nullable>enable<\/Nullable>/);
  const none = run(CS, { 'api/Billing/Billing.csproj': '<Project></Project>' });
  assert.match(none.findings[0]?.detail ?? '', /<Nullable>enable<\/Nullable>, <CheckForOverflowUnderflow>true<\/CheckForOverflowUnderflow>, <TreatWarningsAsErrors>true<\/TreatWarningsAsErrors>/);
  assert.deepEqual(rules(run(CS, {})), ['strict-settings-missing api/Billing/Split.cs']);
});

test('strictness: Python needs mypy strict or pyright strict in a config at or above the file', () => {
  assert.deepEqual(rules(run(PY, { 'tools/pyproject.toml': '[tool.pyright]\ntypeCheckingMode = "strict"\n' })), []);
  assert.deepEqual(rules(run(PY, { 'mypy.ini': '[mypy]\nstrict = True\n' })), []);
  assert.deepEqual(rules(run(PY, { 'pyrightconfig.json': '{ "typeCheckingMode": "strict" }' })), []);
  assert.deepEqual(rules(run(PY, { 'tools/pyproject.toml': '[tool.mypy]\nstrict = false\n' })), ['strict-settings-off tools/pyproject.toml']);
  assert.deepEqual(rules(run(PY, { 'tools/pyproject.toml': '[project]\nname = "x"\n' })), ['strict-settings-missing tools/split.py']);
});

test('strictness: each language needs a check that runs its checker; a build script is not a TypeScript checker', () => {
  const files = { 'web/tsconfig.json': STRICT_TS, 'api/Billing/Billing.csproj': CSPROJ_ON, 'tools/pyproject.toml': '[tool.mypy]\nstrict = true\n' };
  assert.deepEqual(rules(run(TS + CS + PY, files, [{ name: 'test', cmd: 'npm run build' }])), ['strict-checker-not-run checks (TypeScript)', 'strict-checker-not-run checks (C#)', 'strict-checker-not-run checks (Python)']);
  assert.deepEqual(rules(run(TS, files, [{ name: 'types', cmd: 'npm run typecheck' }])), []);
  assert.deepEqual(rules(run(TS, files, [{ name: 'types', cmd: 'npm run typecheck-later' }])), ['strict-checker-not-run checks (TypeScript)']);
});

test('strictness: flag turns findings into warnings, off reads nothing, and the section says what it checked', () => {
  const flagged = run(TS, {}, CHECKS, { ...DEFAULT_CONFIG, strictCompiler: 'flag' });
  assert.equal(flagged.findings.every((f) => f.blocking === false), true);
  assert.deepEqual(run(TS, {}, CHECKS, { strictCompiler: 'off' }), { mode: 'off', findings: [], languages: [], unchecked: {} });
  assert.equal(renderStrictness(run(newFile('README.md', ['x']), {})), '');
  assert.equal(renderStrictness(flagged), ['## Compiler strictness', '', 'Mode `flag`, for the TypeScript files this diff changes.', '', '- warning `strict-settings-missing` in web/src/app.ts: no tsconfig.json at or above this TypeScript file, so it compiles with strict checks off'].join('\n'));
  assert.match(renderStrictness(run(TS, { 'web/tsconfig.json': STRICT_TS })), /Strict settings are on, and a check runs the checker\.$/);
});

test('strictness: the functions never throw for any JSON value', () => {
  for (const v of [undefined, null, 0, 'x', [], {}, [null], { diff: 5, files: [], checks: 'x', cfg: [] }]) {
    assert.doesNotThrow(() => strictnessFindings(v));
    assert.doesNotThrow(() => strictSettingsPaths(v, v, v));
    assert.doesNotThrow(() => renderStrictness(v));
    assert.doesNotThrow(() => contractTestPaths(v, v));
  }
});

// Contracts: technical preconditions and tests.
const SPLIT = ['/**', ' * Ensures: the shares add up to cents.', ' */', 'export function split(cents, people) {', '  return [cents];', '}'] as const;
const contracts = (lines: readonly string[], tests?: unknown) => contractFindings({ diff: newFile('src/split.js', lines), sources: { 'src/split.js': lines.join('\n') }, tests, cfg: DEFAULT_CONFIG });

test('contracts: a function that takes parameters needs a Requires line; one with none does not', () => {
  assert.deepEqual(rules(contracts(SPLIT)), ['contract-no-requires src/split.js']);
  assert.deepEqual(rules(contracts([SPLIT[0], ' * Requires: people is a whole number of at least 1.', ...SPLIT.slice(1)])), []);
  assert.deepEqual(rules(contracts([...SPLIT.slice(0, 3), 'export function now() {', '  return 1;', '}'])), []);
  // Arrow functions, with and without parentheses, and a parameter list that runs onto the next line.
  assert.deepEqual(rules(contracts([...SPLIT.slice(0, 3), 'export const f = (a) =>', '  a;'])), ['contract-no-requires src/split.js']);
  assert.deepEqual(rules(contracts([...SPLIT.slice(0, 3), 'export const f = async a =>', '  a;'])), ['contract-no-requires src/split.js']);
  assert.deepEqual(rules(contracts([...SPLIT.slice(0, 3), 'export const f = () =>', '  1;'])), []);
  assert.deepEqual(rules(contracts([...SPLIT.slice(0, 3), 'export function f(', '  a,', ') {', '  return a;', '}'])), ['contract-no-requires src/split.js']);
  // A class's block needs only one of the two; its methods' parameters are covered by it.
  assert.deepEqual(rules(contracts(['/**', ' * Ensures: never negative.', ' */', 'export class Total {', '  add(k) {}', '}'])), []);
});

test('contracts: a new contracted function needs a changed test file that names it', () => {
  const ok = [SPLIT[0], ' * Requires: people is at least 1.', ...SPLIT.slice(1)];
  assert.deepEqual(rules(contracts(ok, {})), ['contract-untested src/split.js']);
  assert.deepEqual(rules(contracts(ok, { 'test/split.test.js': 'assert.deepEqual(split(5, 2), [3, 2]);' })), []);
  // A name that only appears inside a longer word does not count.
  assert.deepEqual(rules(contracts(ok, { 'test/split.test.js': 'splitter(5)' })), ['contract-untested src/split.js']);
  // Without tests, the rule is not judged.
  assert.deepEqual(rules(contracts(ok)), []);
  assert.deepEqual(contractTestPaths(newFile('test/split.test.js', ['x']) + newFile('src/split.js', ['x']), DEFAULT_CONFIG), ['test/split.test.js']);
  assert.deepEqual(contractTestPaths(newFile('test/split.test.js', ['x']), { contracts: 'off' }), []);
});

test('strictness: a section header that names an inherited property is read as a section and reaches no prototype (#538)', () => {
  const before = Object.getOwnPropertyNames(Object.prototype).sort();
  const beforeObject = Object.getOwnPropertyNames(Object).sort();
  const hostile = '[__proto__]\npolluted = yes\n[constructor]\nstolen = yes\n[toString]\nx = 1\n';
  assert.deepEqual(rules(run(PY, { 'mypy.ini': hostile })), ['strict-settings-missing tools/split.py']);
  assert.equal(Reflect.get({}, 'polluted'), undefined);
  assert.equal(Reflect.get(Object, 'stolen'), undefined);
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), before);
  assert.deepEqual(Object.getOwnPropertyNames(Object).sort(), beforeObject);
  // A real section in the same file is still read.
  assert.deepEqual(rules(run(PY, { 'mypy.ini': `${hostile}[mypy]\nstrict = True\n` })), []);
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), before);
});
