// Tests of the slop and secrets scan rows, in factory/lib/core/gate/scan.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCAN_PATTERNS,
  isBlocking,
  journeyFindings,
  journeyTestsConfigProblems,
  renderFindings,
  scanDiff,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  COE,
  NV,
  cfg,
  diffOf,
  fakeAws,
  fires,
  j,
  keywordsOf,
  on,
  passes,
  slopRules,
} from './core-shared.mts';
import type { PathLine } from './core-shared.mts';
import { lookup } from '../factory/lib/core/values.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import { merged, suppressionLines } from './core-gate-fixtures.mts';

test('slop gate: suppressions, skipped tests and secrets block', () => {
  const suppress = ['// es', 'lint-disable-next-line'].join('');
  const skip = ['it', '.skip("later", () => {})'].join('');
  const r = scanDiff([diffOf('src/a.js', [suppress, 'const x = 1;']), diffOf('src/a.test.js', [skip]), diffOf('src/c.js', [`const k = "${fakeAws}";`])].join('\n'), '', cfg);
  assert.deepEqual(r.findings.map((f) => f.rule).sort(), ['aws-access-key', 'lint-suppression', 'skipped-test']);
  assert.equal(r.blocking, true);
  assert.equal(r.findings.find((f) => f.rule === 'lint-suppression')?.line, 1);
});

test('slop gate: clean diffs pass', () => {
  const r = scanDiff(diffOf('src/a.js', ['export const add = (a, b) => a + b;']), 'M\tsrc/a.js', cfg);
  assert.equal(r.blocking, false);
  assert.deepEqual(r.stats, { files: 1, added: 1, removed: 0 });
});

test('slop gate: deleted tests, oversized files and oversized diffs', () => {
  assert.equal(scanDiff('', 'D\tsrc/a.test.js\nD\tsrc/old.js', cfg).findings[0]?.rule, 'deleted-test-file');
  const big = Array.from({ length: 600 }, (_, i) => `const v${i} = ${i};`);
  assert.ok(scanDiff(diffOf('src/big.js', big, { isNew: true }), '', cfg).findings.some((f) => f.rule === 'oversized-new-file'));
  const huge = Array.from({ length: 900 }, (_, i) => `line ${i}`);
  assert.ok(scanDiff(diffOf('src/huge.js', huge), '', cfg).findings.some((f) => f.rule === 'diff-too-large'));
  assert.ok(!scanDiff(diffOf('package-lock.json', huge), '', cfg).findings.length, 'generated files do not count');
});

test('slop gate: warn mode reports without blocking, but secrets always block', () => {
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  const suppress = ['// @ts', '-ignore'].join('');
  assert.equal(scanDiff(diffOf('a.ts', [suppress]), '', warn).blocking, false);
  assert.equal(scanDiff(diffOf('a.ts', [`const k = "${fakeAws}";`]), '', warn).blocking, true);
});

const prosePaths = ['README.md', 'docs/style.md', 'CHANGELOG.MD', 'guide.markdown', 'docs/index.rst', 'manual.adoc'];
const codePaths = ['docs/examples/setup.js', 'docs/guide.mdx', 'notes.txt', 'README', 'x.md.js', 'x.md/a.js', 'src/a.ts'];

test('slop gate: a README line that names a suppression marker passes', () => {
  const r = scanDiff(diffOf('README.md', [`Never use \`${suppressionLines['lint-suppression'].slice(3)}\` to get past the linter.`]), '', cfg);
  assert.deepEqual(r.findings, []);
  assert.equal(r.blocking, false);
});

test('slop gate: suppression rules skip prose files, picked by extension', () => {
  for (const path of prosePaths) {
    for (const line of Object.values(suppressionLines)) assert.deepEqual(slopRules(diffOf(path, [line])), [], `${path}: ${line}`);
  }
});

test('slop gate: suppression rules still block in code files, docs/ included', () => {
  for (const path of codePaths) {
    for (const [rule, line] of Object.entries(suppressionLines)) {
      const r = scanDiff(diffOf(path, [line]), '', cfg);
      assert.deepEqual(r.findings.map((f) => [f.rule, f.blocking]), [[rule, true]], `${path}: ${rule}`);
    }
  }
});

test('slop gate: a credential in a README still blocks, even in warn mode', () => {
  const line = `The key is ${fakeAws} for now.`;
  const expected = [{ kind: 'secret', rule: 'aws-access-key', file: 'README.md', line: 1, severity: 'block', blocking: true }];
  assert.deepEqual(scanDiff(diffOf('README.md', [line]), '', cfg).findings, expected);
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  assert.equal(scanDiff(diffOf('README.md', [line]), '', warn).blocking, true);
});

test('slop gate: size rules still apply to prose', () => {
  const big = Array.from({ length: cfg.slop.maxNewFileLines + 1 }, (_, i) => `Paragraph ${i}.`);
  assert.ok(slopRules(diffOf('docs/big.md', big, { isNew: true })).includes('oversized-new-file'));
  const huge = Array.from({ length: cfg.slop.maxDiffLines + 1 }, (_, i) => `Line ${i}.`);
  assert.ok(slopRules(diffOf('README.md', huge)).includes('diff-too-large'));
});

test('slop gate: a git-quoted prose path is decoded before the extension check', () => {
  const quoted = (ext: string): string => [
    `diff --git "a/docs/\\303\\251.${ext}" "b/docs/\\303\\251.${ext}"`,
    `--- "a/docs/\\303\\251.${ext}"`,
    `+++ "b/docs/\\303\\251.${ext}"`,
    '@@ -1,1 +1,1 @@',
    `+${suppressionLines['lint-suppression']}`,
  ].join('\n');
  assert.deepEqual(slopRules(quoted('md')), []);
  assert.deepEqual(slopRules(quoted('js')), ['lint-suppression']);
});

test('slop gate: prose path edge cases', () => {
  const lint = suppressionLines['lint-suppression'];
  const spaced = ['diff --git a/docs/my guide.md b/docs/my guide.md', '--- a/docs/my guide.md', '+++ b/docs/my guide.md\t', '@@ -1,1 +1,1 @@', `+${lint}`].join('\n');
  assert.deepEqual(slopRules(spaced), []);
  assert.deepEqual(slopRules(diffOf('README.mdown', [lint])), ['lint-suppression']);
  assert.deepEqual(slopRules(diffOf('notes.md.ts', [suppressionLines['type-suppression']])), ['type-suppression']);
  const renamed = ['diff --git a/src/a.js b/src/a.md', 'similarity index 90%', 'rename from src/a.js', 'rename to src/a.md', '--- a/src/a.js', '+++ b/src/a.md', '@@ -1,1 +1,1 @@', `+${lint}`].join('\n');
  assert.deepEqual(slopRules(renamed), []);
  const both = scanDiff([diffOf('README.md', [lint]), diffOf('src/a.js', [lint])].join('\n'), '', cfg).findings;
  assert.deepEqual(both.map((f) => [f.rule, f.file]), [['lint-suppression', 'src/a.js']]);
});

test('slop gate: every rule and every secret is a block, blocking exactly as the mode says', () => {
  // Over the ceiling (twice the target by default): between the two, diff-too-large is a flag.
  const huge = Array.from({ length: 2 * cfg.slop.maxDiffLines + 1 }, (_, i) => `line ${i}`);
  const big = Array.from({ length: cfg.slop.maxNewFileLines + 1 }, (_, i) => `const v${i} = ${i};`);
  const cases = [
    ...Object.entries(suppressionLines).map(([rule, line]) => [rule, diffOf('src/a.js', [line]), '']),
    ['oversized-new-file', diffOf('src/big.js', big, { isNew: true }), ''],
    ['deleted-test-file', '', 'D\tsrc/a.test.js'],
    ['diff-too-large', diffOf('README.md', huge), ''],
    ['aws-access-key', diffOf('src/c.js', [`const k = "${fakeAws}";`]), ''],
  ];
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  for (const [c, blocks] of [[cfg, true], [warn, false]] as const) {
    for (const [rule, diff, nameStatus] of cases) {
      const r = scanDiff(diff, nameStatus, c);
      const expected = [rule, 'block', rule === 'aws-access-key' ? true : blocks];
      assert.deepEqual(r.findings.filter((f) => f.rule === rule).map((f) => [f.rule, f.severity, f.blocking]), [expected], `${c.slop.mode}: ${rule}`);
      assert.equal(r.blocking, r.findings.some((f) => f.blocking));
    }
  }
});

test('slop gate: removed lines of a generated file are not counted', () => {
  const removedFrom = (path: string): string => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, '@@ -1,2 +1,1 @@', '-a', '-b', '+c'].join('\n');
  assert.deepEqual(scanDiff(removedFrom('src/a.js'), '', cfg).stats, { files: 1, added: 1, removed: 2 });
  assert.deepEqual(scanDiff(removedFrom('package-lock.json'), '', cfg).stats, { files: 1, added: 0, removed: 0 });
});

const DEBUGGER = j('debug', 'ger');
const DBG = j('db', 'g!(');
const EXPECT_ERROR = j('// @ts-expect', '-error wrong type');
const RUST_IGNORE = j('#[ig', 'nore');
const RUBOCOP = j('rubo', 'cop:');
const NO_COVER = j('pragma: no', ' cover');

test('lint-suppression: Java SuppressWarnings and rubocop disable comments block, in test files too', () => {
  fires('lint-suppression', [
    ['src/A.java', j('@Suppress', 'Warnings("unchecked")')],
    ...on(['lib/a.rb', 'test/a_test.rb'], [`x = 1 # ${RUBOCOP}disable Style/Foo`, `# ${RUBOCOP}todo Metrics`]),
  ]);
  passes([
    ['src/A.java', j('// Suppress', 'Warnings is discouraged')], ['src/A.java', j('@Suppress', 'WarningsX')],
    ['lib/a.rb', `# ${RUBOCOP}enable Style/Foo`], ['README.md', `x = 1 # ${RUBOCOP}disable Style/Foo`],
  ]);
});

test('type-suppression: the expect-error directive blocks outside test paths only; ts-ignore still blocks in tests', () => {
  fires('type-suppression', on(['src/a.ts', 'src/types.d.ts'], [EXPECT_ERROR]));
  passes(on(['src/a.test.ts', 'src/__tests__/a.ts', 'test/a.ts', 'src/a.test-d.ts', 'src/a.spec-d.ts', 'README.md'], [EXPECT_ERROR]));
  fires('type-suppression', [['src/a.test.ts', suppressionLines['type-suppression']]]);
});

test('skipped-test: a Rust ignore attribute at the start of a line blocks', () => {
  fires('skipped-test', on(['src/a.rs', 'tests/a.rs'], [`${RUST_IGNORE}]`, `    ${RUST_IGNORE} = "slow"]`]));
  passes(on(['src/a.rs'], [`// ${RUST_IGNORE}]`, `${RUST_IGNORE}d_attr]`, `let s = "${RUST_IGNORE}]";`, `#[test] ${RUST_IGNORE}]`]));
});

test('coverage-exclusion: istanbul, c8 and Python no-cover markers block, comment lines included', () => {
  fires('coverage-exclusion', [
    ...on(['src/a.js', 'src/a.test.js'], [j('/* istanbul', ' ignore next */'), j('/* c8', ' ignore start */')]),
    ...on(['a.py'], [`x = 1  # ${NO_COVER}`, j('# PRAGMA NO', ' COVER'), j('#pragma:no', ' cover')]),
  ]);
  passes([
    ['src/a.js', "import istanbul from 'istanbul';"], ['src/a.js', j('const abc8 = 1; // abc8', ' ignore')],
    ['a.py', 'x = 1  # pragma: no branch'], ['docs/a.md', `x = 1  # ${NO_COVER}`],
  ]);
});

test('debugger-statement: a line that is only the JS statement blocks; comments, words and prose pass', () => {
  fires('debugger-statement', on(['src/a.js', 'src/a.test.js'], [`  ${DEBUGGER};`, DEBUGGER, `  ${DEBUGGER}; // remove me`]));
  passes([
    ...on(['src/a.js'], [`  // ${DEBUGGER};`, `  * ${DEBUGGER}`, `const ${DEBUGGER}Enabled = true;`, `log('${DEBUGGER}');`, `f(); // attach the ${DEBUGGER}`, `if (x) ${DEBUGGER};`]),
    ['docs/debugging.md', `To step through, attach a ${DEBUGGER}.`],
  ]);
});

test('debugger-statement: the Rust dbg macro blocks on a code line, not in a comment or another name', () => {
  fires('debugger-statement', on(['src/a.rs'], [`let y = ${DBG}x);`, `std::${DBG}x);`, `f(); // ${DBG}x)`, `(${DBG}a))`]));
  passes([
    ...on(['src/a.rs'], [`my${DBG}x);`, `my_${DBG}x);`, `$${DBG}1)`, `// ${DBG}x)`, `/// ${DBG}x)`, `//! ${DBG}x)`]),
    ['src/a.ts', `this.${DBG}msg);`],
  ]);
});

test('newer rows: one finding per line, the first matching row wins', () => {
  fires('lint-suppression', [['src/a.js', `${DEBUGGER}; // ${suppressionLines['lint-suppression'].slice(3)}`]]);
});

test('newer rows: a finding is a block with the usual shape, and the ignored and generated paths skip it', () => {
  const finding = { kind: 'slop', rule: 'debugger-statement', file: 'src/a.js', line: 1, severity: 'block', blocking: true };
  assert.deepEqual(scanDiff(diffOf('src/a.js', [`  ${DEBUGGER};`]), '', cfg).findings, [finding]);
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  assert.deepEqual(scanDiff(diffOf('src/a.js', [`  ${DEBUGGER};`]), '', warn).findings, [{ ...finding, blocking: false }]);
  const vendored = merged(cfg, { slop: { ignorePaths: ['vendor/**'] } });
  const lines = [`  ${DEBUGGER};`, `let y = ${DBG}x);`, EXPECT_ERROR, j('/* istanbul', ' ignore next */'), `${RUST_IGNORE}]`, j('@Suppress', 'Warnings')];
  for (const path of ['vendor/a.js', 'dist/a.js']) assert.deepEqual(slopRules(diffOf(path, lines), vendored), [], path);
});

test('merge-leftover-file: an added or renamed-in .orig, .rej or .bak file blocks, read from name-status only', () => {
  const [orig, rej, bak] = [j('.or', 'ig'), j('.r', 'ej'), j('.b', 'ak')];
  const leftover = (file: string): unknown[] => [{ kind: 'slop', rule: 'merge-leftover-file', file, severity: 'block', blocking: true }];
  const blocked: [string, string][] = [
    [`A\tsrc/app.js${orig}`, `src/app.js${orig}`], [`A\tx${rej.toUpperCase()}`, `x${rej.toUpperCase()}`], [`A\ta${bak}`, `a${bak}`],
    [`A\ttest/fixtures/a${rej}`, `test/fixtures/a${rej}`], [`R100\tsrc/a.js\tsrc/a.js${orig}`, `src/a.js${orig}`],
    [`C075\ta.js\tb${bak}`, `b${bak}`], [`A\t"src/\\303\\251${orig}"`, `src/é${orig}`],
  ];
  for (const [row, file] of blocked) assert.deepEqual(scanDiff('', row, cfg).findings, leftover(file), row);
  const clean = [`M\ta${bak}`, `D\ta${orig}`, `T\ta${bak}`, `R100\ta${orig}\ta.js`, `A\tsrc/a${orig}/x.js`, `A\tx${orig}in`, 'A\ttmpl.js', 'A\tscratchpad/a.js', 'A', ''];
  for (const row of clean) assert.deepEqual(scanDiff('', row, cfg).findings, [], row);
  const vendored = merged(cfg, { slop: { ignorePaths: ['vendor/**'] } });
  assert.deepEqual(scanDiff('', `A\tvendor/a${orig}`, vendored).findings, []);
  assert.deepEqual(scanDiff(diffOf(`src/a.js${orig}`, ['x'], { isNew: true }), '', cfg).findings, [], 'diff text alone is not read');
});

test('SCAN_PATTERNS lists every scan regex, frozen, none global or sticky, one per suppression row', () => {
  assert.ok(Object.isFrozen(SCAN_PATTERNS));
  for (const { name, re } of SCAN_PATTERNS) {
    assert.ok(re instanceof RegExp, name);
    assert.ok(!re.global && !re.sticky, name);
  }
  assert.deepEqual(SCAN_PATTERNS.map((p) => p.name).filter((n) => n.includes('#')), [
    'lint-suppression#0', 'type-suppression#1', 'skipped-test#2', 'focused-test#3', 'lint-suppression#4',
    'type-suppression#5', 'skipped-test#6', 'coverage-exclusion#7', 'debugger-statement#8', 'debugger-statement#9',
    'stub-marker#10', 'stub-marker#11', 'stub-marker#12', 'stub-marker#13', 'gate-bypass#14', 'gate-bypass#15', 'gate-bypass#16',
  ]);
  for (const name of ['aws-access-key', 'generic-credential', 'PLACEHOLDER', 'COMMENT_LINE', 'EMPTY_CATCH', 'LEFTOVER_FILE', 'PROSE_PATH']) {
    assert.ok(SCAN_PATTERNS.some((p) => p.name === name), name);
  }
});

test('every scan regex runs in linear time on hostile input (lesson L28)', () => {
  const tailsAt = (size: number): string[] => [`${' '.repeat(size)}x`, '('.repeat(size), 'a'.repeat(size)];
  const tails = { 12_500: tailsAt(12_500), 100_000: tailsAt(100_000) };
  // Tail k at a size assertLinear runs, read from the table above.
  const tail = (size: number, k: number): string => {
    const t = lookup(tails, String(size))?.[k];
    assert.ok(t !== undefined, `tail ${k} at size ${size}`);
    return t;
  };
  for (const { name, re } of SCAN_PATTERNS) {
    for (const keyword of keywordsOf(re)) {
      for (let k = 0; k < tails[100_000].length; k++) {
        assertLinear(`${name} on ${JSON.stringify(keyword)} and tail ${k}`, (size) => { const line = keyword + tail(size, k); return () => re.test(line); });
      }
    }
  }
  for (const { name, re } of SCAN_PATTERNS.filter((p) => p.name.includes('#'))) {
    for (const keyword of keywordsOf(re)) {
      assertLinear(`scanDiff: ${name} on ${JSON.stringify(keyword)}`, (size) => {
        const diff = diffOf('src/h.js', [`${keyword}${tail(size, 0)}`]);
        return () => scanDiff(diff, '', cfg);
      });
    }
  }
  assertLinear('leftover path', (size) => { const nameStatus = `A\t${tail(size, 2)}.ori`; return () => scanDiff('', nameStatus, cfg); });
});

// Stub and gate-bypass markers, built from pieces so the gate's scan of this file stays clean.
const TODO = j('to', 'do!(');
const UNIMPLEMENTED = j('unimple', 'mented!(');
const NIE = j('NotImplemented', 'Error');
const NIEX = j('NotImplemented', 'Exception');
const NI = j('not imple', 'mented');
const ALLOW = j('allow', '_failure');
const SKIP_CI = j('[skip', ' ci]');
// Each [path, line] gives exactly one slop finding of `rule` with `severity`, in fail mode unless `c` says otherwise.
const finds = (severity: string, rule: string, cases: readonly PathLine[], c: Config = cfg): void => {
  for (const [path, line] of cases) {
    const blocking = severity === 'block' && c.slop.mode === 'fail';
    assert.deepEqual(scanDiff(diffOf(path, [line]), '', c).findings, [{ kind: 'slop', rule, file: path, line: 1, severity, blocking }], `${path}: ${line}`);
  }
};
const STUBS = {
  rs: [`    ${TODO})`, `${UNIMPLEMENTED}"x")`, `std::${TODO})`, `let v = core::${UNIMPLEMENTED});`],
  py: [`    raise ${NIE}`, `raise ${NIE}("subclass must override")`, `raise ${NIE}("${NI}")`, `raise RuntimeError(f"{name} ${NI}")`],
  cs: [`throw new ${NIEX}();`, `public int F() => throw new ${NIEX}();`],
  js: [`  throw new Error('${NI}');`, `throw new Error("toCsv: Not yet implemented.")`, `throw new Error(\`${NI}!\`);`],
} as const;

test('stub-marker: Rust todo and unimplemented macros block outside tests', () => {
  finds('block', 'stub-marker', on(['src/export.rs'], STUBS.rs));
  passes(on(['src/export.rs'], [`this.${TODO}x)`, `my_${TODO}x)`, `$${TODO}x)`, j('to', 'do!')]));
});

test('stub-marker: a Python raise of NotImplementedError is a flag, in warn mode too, and wins over the message row', () => {
  const lines = STUBS.py.slice(0, 3);
  finds('flag', 'stub-marker', on(['app/export.py'], lines));
  finds('flag', 'stub-marker', on(['app/export.py'], lines), merged(cfg, { slop: { mode: 'warn' } }));
  const [firstLine] = lines;
  assert.ok(firstLine !== undefined);
  assert.equal(scanDiff(diffOf('app/export.py', [firstLine]), '', cfg).blocking, false);
  passes(on(['app/export.py'], [`raise ${NIE}X`, `x = ${NIE}`, 'return NotImplemented']));
});

test('stub-marker: C# NotImplementedException blocks', () => {
  finds('block', 'stub-marker', on(['src/Export.cs'], STUBS.cs));
  passes([['src/Export.cs', `throw new ${NIEX}X();`]]);
});

test('stub-marker: a throw or raise whose first message ends "not (yet) implemented" blocks', () => {
  finds('block', 'stub-marker', [
    ...on(['src/export.js'], STUBS.js),
    ['src/A.java', `throw new UnsupportedOperationException("${j('Not imple', 'mented')} yet");`],
    ['app/a.py', STUBS.py[3]],
  ]);
  passes(on(['src/export.js'], [
    'throw new Error(`Unsupported format: ${f}`);', `throw new Error("PDF export is ${NI} on Windows")`,
    `if (x) throw new Error('${NI}')`, `throw err; // ${NI}`, `thrower('${NI}')`, `const m = '${NI}';`,
  ]));
});

test('stub-marker: test paths, comment lines and prose files pass', () => {
  passes([
    ...on(['src/export.test.js', 'docs/stubs.md'], STUBS.js),
    ...on(['test/a.rs', 'docs/stubs.md'], STUBS.rs),
    ...on(['tests/test_export.py', 'docs/stubs.md'], STUBS.py),
    ...on(['src/Export.test.cs', 'docs/stubs.md'], STUBS.cs),
    ['src/export.rs', `// ${TODO})`], ['src/export.rs', `/// ${UNIMPLEMENTED})`],
    ['app/export.py', `# raise ${NIE}`], ['src/export.js', `* throw new Error('${NI}')`],
  ]);
});

const WORKFLOW = '.github/workflows/ci.yml';

test('gate-bypass: a CI step allowed to fail with a literal true blocks, in CI files only', () => {
  finds('block', 'gate-bypass', [
    ...on([WORKFLOW], [`        ${COE}: true`, `${COE}: true # flaky`, `${COE}: "true"`, `  - ${COE}: true`]),
    ...on(['.gitlab-ci.yml'], [`  ${ALLOW}: true`, `${ALLOW}:true`]),
    ['azure-pipelines.yml', '    continueOnError: True'],
  ]);
  passes([
    ...on([WORKFLOW], [`${COE}: false`, `${COE}: \${{ matrix.experimental }}`, `${COE}: truex`, `my-${COE}: true`, `${ALLOW}:`, `# ${COE}: true`, `  #  ${ALLOW}: true`]),
    ...on(['docs/ci.js', 'notes.txt', 'package.json', 'release.sh', 'CONTRIBUTING.md'], [`${COE}: true`]),
  ]);
});

test('gate-bypass: the no-verify flag blocks in CI files, scripts and hooks, not after cargo', () => {
  const push = `git push ${NV}`;
  finds('block', 'gate-bypass', [
    ...on(['release.sh', 'scripts/release.ps1', '.husky/pre-push', 'test/hooks/pre-commit.sh'], [push]),
    ['Makefile', `\t${push}`], ['.github/workflows/release.yml', `        run: git commit ${NV} -m x`],
    ...on(['package.json', 'web/package.json'], [`    "release": "${push}",`]),
  ]);
  passes([
    ...on(['release.sh'], [`curl ${NV}-ssl x`, `x${NV}`, 'git commit -n', `cargo package ${NV} -p x`, `  ~/.cargo/bin/cargo publish ${NV}`, `cargo-workspaces publish ${NV}`, `# ${push}`]),
    ['.github/workflows/release.yml', `        run: cargo publish ${NV}`],
    ...on(['src/release.js', 'scripts/release.mjs', 'CONTRIBUTING.md'], [push]),
  ]);
});

test('gate-bypass: the skip-CI commit markers are a flag in CI files and scripts', () => {
  finds('flag', 'gate-bypass', [
    ['release.sh', `git commit -m "chore: release ${SKIP_CI}"`],
    ...on(['.github/workflows/release.yml'], [j('[CI', ' SKIP]'), j('[no', ' ci]'), j('[skip', ' actions]'), j('[actions', ' skip]')]),
  ]);
  passes([
    ...on(['release.sh'], [j('[skip', '-ci]'), j('[skip', '  ci]'), 'skip ci', `# ${SKIP_CI}`]),
    ...on(['src/release.js', 'README.md'], [`git commit -m "x ${SKIP_CI}"`]),
  ]);
});

test('stub-marker and gate-bypass: one finding per line, the first matching row wins', () => {
  fires('lint-suppression', [['release.sh', `git push ${NV} ${j('# no', 'qa')}`]]);
  finds('flag', 'stub-marker', [['app/export.py', `raise ${NIE}("${NI}")`]]);
});

test('gate-bypass rows run in linear time on CI and script paths, and long paths scan in linear time', () => {
  for (const { name, re } of SCAN_PATTERNS.filter((p) => p.name.startsWith('gate-bypass#'))) {
    for (const keyword of keywordsOf(re)) {
      for (const path of ['.github/workflows/h.yml', 'h.sh']) {
        assertLinear(`scanDiff: ${name} on ${JSON.stringify(keyword)} in ${path}`, (size) => {
          const diff = diffOf(path, [`${keyword}${' '.repeat(size)}x`]);
          return () => scanDiff(diff, '', cfg);
        });
      }
    }
  }
  for (const [label, pathOf] of [['long path', (size) => 'a'.repeat(size)], ['deep path', (size) => `${'a/'.repeat(size / 2)}x.sh`]] satisfies [string, (size: number) => string][]) {
    assertLinear(label, (size) => { const diff = diffOf(pathOf(size), ['x']); return () => scanDiff(diff, '', cfg); });
  }
});

// ---------------------------------------------------------------- journey tests (#642)

const journeyCfg = merged(cfg, { journeyTests: ['e2e/**', 'tests/journeys/*.spec.ts'] });
/** The [path, detail] of each journey finding, after checking every one is a blocking slop finding. */
const journeys = (nameStatus: unknown, allowed: unknown = undefined, c: unknown = journeyCfg): [string | undefined, string][] =>
  journeyFindings(c, nameStatus, allowed).map((f) => {
    assert.equal(f.rule, 'journey-test-edited');
    assert.equal(f.kind, 'slop');
    assert.equal(f.severity, 'block');
    assert.ok(isBlocking(f));
    return [f.file, (f.detail ?? '').split('.')[0] ?? ''];
  });

test('journey tests: a changed, deleted, type-changed or renamed journey test is one blocking finding per path (#642)', () => {
  assert.deepEqual(journeys('M\te2e/checkout.spec.ts'), [['e2e/checkout.spec.ts', 'journey test changed']]);
  assert.deepEqual(journeys('D\te2e/checkout.spec.ts'), [['e2e/checkout.spec.ts', 'journey test deleted']]);
  assert.deepEqual(journeys('T\ttests/journeys/a.spec.ts'), [['tests/journeys/a.spec.ts', 'journey test changed']]);
  // Both sides of a rename count, each its own finding; a side outside the list gives none.
  assert.deepEqual(journeys('R100\te2e/a.spec.ts\te2e/b.spec.ts'), [['e2e/a.spec.ts', 'journey test renamed to e2e/b'], ['e2e/b.spec.ts', 'journey test renamed from e2e/a']]);
  assert.deepEqual(journeys('R087\te2e/a.spec.ts\tsrc/a.spec.ts'), [['e2e/a.spec.ts', 'journey test renamed to src/a']]);
  assert.deepEqual(journeys('R100\tsrc/a.spec.ts\te2e/a.spec.ts'), [['e2e/a.spec.ts', 'journey test renamed from src/a']]);
  // CRLF rows, a git-quoted path, and an unknown status (read as an edit, failing closed).
  assert.deepEqual(journeys('M\te2e/a.ts\r\nM\t"e2e/\\303\\251.ts"\r\nX\te2e/x.ts'), [['e2e/a.ts', 'journey test changed'], ['e2e/\u00e9.ts', 'journey test changed'], ['e2e/x.ts', 'journey test changed']]);
  // One finding per path even when two rows name it.
  assert.deepEqual(journeys('M\te2e/a.ts\nR100\te2e/a.ts\te2e/b.ts').map(([p]) => p), ['e2e/a.ts', 'e2e/b.ts']);
  const [first] = journeyFindings(journeyCfg, 'M\te2e/a.ts', []);
  assert.match(first?.detail ?? '', /make them pass, do not change them\. A person who wants this job to change it runs: node factory\/bin\/job\.mjs feedback <job> "<why>" --allow-journey e2e\/a\.ts$/);
});

test('journey tests: an added or copied file, a path off the list and an empty list give no finding (#642)', () => {
  assert.deepEqual(journeys('A\te2e/new.spec.ts\nC100\te2e/a.spec.ts\te2e/copy.spec.ts\nM\tsrc/a.ts\nM\ttest/a.test.ts\nD\ttests/journeys/deep/a.spec.ts'), []);
  assert.deepEqual(journeyFindings(cfg, 'M\te2e/a.ts\nD\te2e/b.ts', []), []);
  // Patterns mean what escalatePaths' mean: matchesAny, case kept.
  assert.deepEqual(journeys('M\tE2E/a.ts'), []);
});

test('journey tests: a recorded allowance clears only its own path (#642)', () => {
  const rows = 'M\te2e/a.ts\nD\te2e/b.ts\nR100\te2e/c.ts\te2e/d.ts';
  assert.deepEqual(journeys(rows, [{ path: 'e2e/a.ts', by: 'human', at: '2026-12-23T10:00:00.000Z', round: 1 }]).map(([p]) => p), ['e2e/b.ts', 'e2e/c.ts', 'e2e/d.ts']);
  assert.deepEqual(journeys(rows, ['e2e/b.ts', { path: 'e2e/c.ts' }]).map(([p]) => p), ['e2e/a.ts', 'e2e/d.ts']);
  // An allowance names an exact path, never a pattern.
  assert.deepEqual(journeys(rows, ['e2e/**']).map(([p]) => p), ['e2e/a.ts', 'e2e/b.ts', 'e2e/c.ts', 'e2e/d.ts']);
});

test('journey tests: hostile input gives no finding, and unreadable allowances allow nothing (#642)', () => {
  for (const ns of [null, undefined, 42, ['M\te2e/a.ts'], {}, '', '\n\n', 'M', 'M\t']) assert.deepEqual(journeyFindings(journeyCfg, ns, []), [], JSON.stringify(ns));
  // A row with no status still names a journey test: read as an edit, failing closed.
  assert.equal(journeyFindings(journeyCfg, '\te2e/a.ts', []).length, 1);
  for (const c of [null, undefined, 'x', [], {}, { journeyTests: 'e2e/**' }, { journeyTests: [null, 3, ''] }]) assert.deepEqual(journeyFindings(c, 'M\te2e/a.ts', []), [], JSON.stringify(c));
  // A list with one bad entry still guards with its good ones.
  assert.equal(journeyFindings({ journeyTests: [null, 'e2e/**'] }, 'M\te2e/a.ts', []).length, 1);
  for (const allowed of [null, 'e2e/a.ts', 7, { path: 'e2e/a.ts' }, [null, 3, { path: 5 }, { file: 'e2e/a.ts' }]]) assert.equal(journeyFindings(journeyCfg, 'M\te2e/a.ts', allowed).length, 1, JSON.stringify(allowed));
  assertLinear('journeyFindings on a long path', (size) => { const ns = `M\te2e/${'a/'.repeat(size / 2)}x.ts`; return () => journeyFindings(journeyCfg, ns, []); });
});

test('journey tests: scanDiff blocks on them in every slop mode, under the scan heading, with journeyAllowed as the allowances (#642)', () => {
  const diff = diffOf('e2e/checkout.spec.ts', ["  await page.click('#pay');"]);
  const r = scanDiff(diff, 'M\te2e/checkout.spec.ts', journeyCfg);
  assert.ok(r.blocking);
  assert.deepEqual(r.findings.map((f) => f.rule), ['journey-test-edited']);
  assert.match(renderFindings({ main: r.findings }).join('\n'), /^## Slop and secrets scan\n\n- BLOCKING `journey-test-edited` in e2e\/checkout\.spec\.ts: journey test changed\./);
  const warn = merged(journeyCfg, { slop: { mode: 'warn' } });
  assert.ok(scanDiff(diff, 'M\te2e/checkout.spec.ts', warn).blocking, 'blocks in warn mode too');
  const allowed = scanDiff(diff, 'M\te2e/checkout.spec.ts', journeyCfg, { journeyAllowed: [{ path: 'e2e/checkout.spec.ts', by: 'human', at: 'x', round: 1 }] });
  assert.deepEqual(allowed.findings, []);
  assert.equal(scanDiff(diff, 'M\te2e/checkout.spec.ts', cfg).blocking, false, 'no list, no finding');
});

test('journeyTestsConfigProblems: absent or a list of non-empty strings is fine; anything else is one problem on one line (#642)', () => {
  for (const c of [null, 7, {}, { journeyTests: undefined }, { journeyTests: [] }, { journeyTests: ['e2e/**', 'a.ts'] }, cfg]) assert.deepEqual(journeyTestsConfigProblems(c), [], JSON.stringify(c));
  const shown = (v: unknown, as: string): void => assert.deepEqual(journeyTestsConfigProblems({ journeyTests: v }), [`journeyTests must be a list of path patterns, each a non-empty string (it is ${as}).`]);
  shown('e2e/**', '"e2e/**"');
  shown(null, 'null');
  shown(['ok', ''], '["ok",""]');
  shown([3], '[3]');
  shown({ a: 1 }, '{"a":1}');
  shown('a\u2028b', '"a b"');
});
