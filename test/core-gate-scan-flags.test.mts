// Tests of the scan's flag rules and diff size, in factory/lib/core/gate/scan.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  diffCeiling,
  isFlag,
  renderFindings,
  scanDiff,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  cfg,
  changeOf,
  diffOf,
  fakeAws,
  flagDetail,
  sizeFindings,
  sizeLines,
  sized,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Finding } from '../factory/lib/core/gate/index.mts';
import { FLAG_FIXTURES, merged, suppressionLines, withCatch } from './core-gate-fixtures.mts';

const flagsOf = (diff: string, nameStatus: string = '', c: Config = cfg): [string, string | undefined][] => scanDiff(diff, nameStatus, c).findings.filter(isFlag).map((f) => [f.rule, f.detail]);
const WEAKENING = ['test-cases-removed', 'assertions-removed'];
const weakening = (diff: string, nameStatus: string = '', c: Config = cfg): [string, string | undefined][] => flagsOf(diff, nameStatus, c).filter(([rule]) => WEAKENING.includes(rule));

const ignoring = merged(cfg, { slop: { ignorePaths: [...cfg.slop.ignorePaths, 'test/vendored/**', 'src/vendored/**'] } });

test('test weakening: a test file that loses a case or assertions gets one flag with the counts', () => {
  const T = 'test/parse.test.js';
  assert.deepEqual(flagsOf(changeOf(T, ["test('a', () => {", '  assert.equal(f(1), 1);', '});'])), [['test-cases-removed', '1 test cases removed, 0 added; 1 assertions removed, 0 added']]);
  assert.deepEqual(flagsOf(changeOf(T, ['assert.equal(a, 1);', 'assert.equal(b, 2);', 'assert.equal(c, 3);'])), [['assertions-removed', '3 assertions removed, 0 added']]);
  assert.deepEqual(flagsOf(changeOf(T, ['  assert.equal(a, 1);'], ['  // assert.equal(a, 1);'])), [['assertions-removed', '1 assertions removed, 0 added']]);
  assert.deepEqual(flagsOf(changeOf(T, ['  assert.equal(a, 1); // why', 'assert x  # note'])), [['assertions-removed', '2 assertions removed, 0 added']]);
  assert.equal(scanDiff(changeOf(T, ['assert.equal(a, 1);']), '', cfg).findings[0]?.line, undefined);
});

test('test weakening: every opener and assertion family counts', () => {
  for (const line of ["it('x', () => {", 'def test_parse():', 'async def test_load(client):', 'func TestParse(t *testing.T) {', '#[test]', '#[tokio::test]']) {
    assert.deepEqual(weakening(changeOf('tests/a_test.py', [line])).map(([r]) => r), ['test-cases-removed'], line);
  }
  for (const line of ['assert.ok(x);', 'assert(x);', 'assert x == 1', 'assert_eq!(a, b);', 'assert!(ok);', 'expect(x).toBe(1);', 'self.assertEqual(a, b)', 'assertEquals(a, b);']) {
    assert.deepEqual(weakening(changeOf('tests/a_test.py', [line])).map(([r]) => r), ['assertions-removed'], line);
  }
});

test('test weakening: near misses give no flag', () => {
  const T = 'test/parse.test.js';
  assert.deepEqual(weakening(changeOf(T, ["test('a', () => {"], ["test('b', () => {"])), []);
  assert.deepEqual(weakening(changeOf(T, ['assert.equal(a, 1)'], ['assert.deepEqual(a, 1)'])), []);
  assert.deepEqual(weakening(diffOf(T, ['assert.equal(a, 1);'], { isNew: true })), []);
  const deleted = [`diff --git a/${T} b/${T}`, 'deleted file mode 100644', `--- a/${T}`, '+++ /dev/null', '@@ -1,1 +0,0 @@', '-assert.equal(a, 1);'].join('\n');
  assert.deepEqual(scanDiff(deleted, `D\t${T}`, cfg).findings.map((f) => f.rule), ['deleted-test-file']);
  assert.deepEqual(weakening(changeOf('src/a.js', ['assert.equal(a, 1);'])), []);
  assert.deepEqual(weakening(changeOf('test/notes.md', ["test('a', () => {", 'assert.equal(a, 1);'])), []);
  assert.deepEqual(weakening(changeOf('test/vendored/a.test.js', ['assert.equal(a, 1);']), '', ignoring), []);
  const others = [['it', '.skip('].join(''), 'describe(', '  await t.test(', "// test('x')", "const x = test('y');",
    'r.expect("msg")', '// we assert that', 'customAssert(x)', 'assertion(x)', '  // assert.equal(a, 1);', '# assert(x)', ' * expect(x).toBe(1)', '/* assert(x) */'];
  for (const line of others) {
    assert.deepEqual(weakening(changeOf(T, [line])), [], `removed: ${line}`);
    assert.deepEqual(weakening(changeOf(T, [], [line])), [], `added: ${line}`);
  }
});

test('test weakening: a file that loses a case and its assertions gets test-cases-removed only', () => {
  assert.deepEqual(weakening(changeOf('test/a.test.js', ["it('a', () => {", 'expect(a).toBe(1);', 'expect(b).toBe(2);'])).map(([r]) => r), ['test-cases-removed']);
});

test('swallowed error: an empty catch or a pass-only except is flagged at its line', () => {
  const at = (path: string, lines: string[]): unknown[] => scanDiff(diffOf(path, lines), '', cfg).findings.filter((f) => f.rule === 'swallowed-error').map((f) => [f.line, f.detail]);
  for (const line of ['} @C (e) {}', '@C {}', '  } @C (err) { }', '@C (IOException e) {}', '} @C (e) {} finally {']) {
    assert.deepEqual(at('src/a.js', ['try {', withCatch(line)]), [[2, 'empty catch block']], line);
  }
  assert.deepEqual(at('src/a.js', ['try {', withCatch('} @C (e) {'), '}']), [[2, 'empty catch block']]);
  for (const lines of [['except:', '    pass'], ['except Exception as e:', 'pass'], ['except: pass'], ['except BaseException: pass']]) {
    assert.deepEqual(at('src/a.py', ['try:', '    run()', ...lines]), [[3, 'except clause whose body is only pass']], lines.join(' / '));
  }
});

test('swallowed error: near misses give no flag', () => {
  const swallowed = (diff: string, c: Config = cfg): Finding[] => scanDiff(diff, '', c).findings.filter((f) => f.rule === 'swallowed-error');
  const cases = [
    ['p.@C(() => {})'], ['.@C((e) => {})'], ['} @C { /* why */ }'], ['} @C (e) { log(e); }'], ['} @C (e) { // ignore', '}'], ['} @C (e) {', '  log(e);'],
    ['except ValueError:', 'pass'], ['except (A, B): pass'], ['except Exception: pass  # why'], ['except:  # why', 'pass  # why'],
  ];
  for (const lines of cases) assert.deepEqual(swallowed(diffOf('src/a.js', lines.map(withCatch))), [], lines.join(' / '));
  const split = ['diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js', '@@ -1,1 +1,2 @@', ' try {', withCatch('+} @C (e) {'), '@@ -9,1 +10,2 @@', ' x();', '+}'].join('\n');
  assert.deepEqual(swallowed(split), []);
  assert.deepEqual(swallowed(diffOf('docs/x.md', [withCatch('} @C (e) {}')])), []);
  assert.deepEqual(swallowed(diffOf('src/vendored/a.js', [withCatch('} @C (e) {}')]), ignoring), []);
});

test('swallowed error: a catch followed by a long run of spaces scans in linear time', () => {
  assertLinear('catch then spaces', (size) => {
    const diff = diffOf('src/a.js', [withCatch(`@C${' '.repeat(size)}x`)]);
    return () => scanDiff(diff, '', cfg);
  });
});

const SNAP = 'src/__tests__/__snapshots__/a.test.js.snap';
const snapshotFlags = (diff: string, nameStatus: string = '', c: Config = cfg): [string, string | undefined][] => flagsOf(diff, nameStatus, c).filter(([rule]) => rule === 'snapshot-without-test');

test('snapshot without test: a snapshot change with no test change gets one flag naming the snapshots', () => {
  const flag = (...paths: string[]): [string, string][] => [['snapshot-without-test', `snapshot files changed with no test file changed: ${paths.join(', ')}`]];
  assert.deepEqual(snapshotFlags(changeOf(SNAP, ['a'], ['b'])), flag(SNAP));
  assert.deepEqual(snapshotFlags(changeOf('a.snap', ['a'], ['b'])), flag('a.snap'));
  assert.deepEqual(snapshotFlags('', 'D\tsrc/__snapshots__/x.snap'), flag('src/__snapshots__/x.snap'));
  assert.deepEqual(snapshotFlags('', 'R100\told/a.snap\tnew/a.snap'), flag('new/a.snap', 'old/a.snap'));
  const seven = Array.from({ length: 7 }, (_, i) => `s/${i}.snap`);
  const [first] = snapshotFlags(seven.map((p) => changeOf(p, ['a'], ['b'])).join('\n'));
  assert.ok(first);
  const [, detail] = first;
  assert.equal(detail, `snapshot files changed with no test file changed: ${seven.slice(0, 5).join(', ')}, and 2 more`);
  const [finding] = scanDiff(changeOf('a.snap', ['a'], ['b']), '', cfg).findings;
  assert.ok(finding);
  assert.deepEqual([finding.file, finding.line], [undefined, undefined]);
});

test('snapshot without test: near misses give no flag', () => {
  assert.deepEqual(snapshotFlags([changeOf(SNAP, ['a'], ['b']), changeOf('src/__tests__/a.test.js', ['x'], ['y'])].join('\n')), []);
  assert.deepEqual(snapshotFlags(changeOf(SNAP, ['a'], ['b']), 'M\tsrc/__tests__/a.test.js'), []);
  assert.deepEqual(snapshotFlags(changeOf('src/vendored/a.snap', ['a'], ['b']), '', ignoring), []);
  assert.deepEqual(snapshotFlags(changeOf('src/a.js', ['a'], ['b'])), []);
});


test('every flag rule flags without blocking, in any mode, and keeps its flag beside a block', () => {
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  const block = diffOf('src/b.js', [suppressionLines['lint-suppression']]);
  for (const [rule, diff] of Object.entries(FLAG_FIXTURES)) {
    for (const c of [cfg, warn]) {
      const r = scanDiff(diff, '', c);
      assert.deepEqual(r.findings.map((f) => [f.rule, f.severity, f.blocking]), [[rule, 'flag', false]], `${c.slop.mode}: ${rule}`);
      assert.equal(r.blocking, false);
      assert.ok(renderFindings({ main: r.findings })[0]?.startsWith('## Flags for reviewers\n'), rule);
    }
    const mixed = scanDiff([diff, block].join('\n'), '', cfg);
    assert.equal(mixed.blocking, true, rule);
    assert.ok(mixed.findings.some((f) => f.rule === rule && isFlag(f)), rule);
  }
});

test('scanDiff orders findings: per file the blocks, then test weakening, then swallowed errors; then the whole-diff rules', () => {
  const huge = diffOf('src/huge.js', Array.from({ length: cfg.slop.maxDiffLines }, (_, i) => `line ${i}`));
  const added = [withCatch('@C {}'), suppressionLines['skipped-test'], withCatch('} @C (e) {}'), `const k = "${fakeAws}";`];
  const rulesOf = (diff: string, nameStatus: string): unknown[] => scanDiff(diff, nameStatus, cfg).findings.map((f) => [f.rule, f.line]);
  assert.deepEqual(rulesOf([changeOf('test/a.test.js', ["it('a', () => {"], added), huge].join('\n'), 'D\tsrc/b.test.js'), [
    ['aws-access-key', 4], ['skipped-test', 2], ['test-cases-removed', undefined], ['swallowed-error', 1], ['swallowed-error', 3],
    ['deleted-test-file', undefined], ['diff-too-large', undefined],
  ]);
  // A deleted test file is a test change, so it never comes with snapshot-without-test. A .snap is generated: it adds no lines.
  assert.deepEqual(rulesOf([changeOf('a.snap', ['a'], ['b']), huge, diffOf('src/one.js', ['x'])].join('\n'), ''),[['snapshot-without-test', undefined], ['diff-too-large', undefined]]);
});

test('diffCeiling is slop.diffCeiling when it is a safe integer from 0, else twice slop.maxDiffLines, else Infinity (#232)', () => {
  assert.equal(DEFAULT_CONFIG.slop.diffCeiling, null);
  assert.deepEqual(Object.keys(DEFAULT_CONFIG.slop).slice(1, 3), ['maxDiffLines', 'diffCeiling']);
  const rows = [
    [{ maxDiffLines: 800, diffCeiling: null }, 1600], [{ maxDiffLines: 800 }, 1600], [{ maxDiffLines: 800, diffCeiling: 900 }, 900],
    [{ maxDiffLines: 800, diffCeiling: 0 }, 0], [{ maxDiffLines: 800, diffCeiling: Number.MAX_SAFE_INTEGER }, Number.MAX_SAFE_INTEGER],
    ...[2 ** 53, 1600.5, -1, '900', true, {}, []].map((diffCeiling) => [{ maxDiffLines: 800, diffCeiling }, 1600]),
    [{ maxDiffLines: '800' }, 1600], [{ maxDiffLines: Number.MAX_SAFE_INTEGER }, 2 * Number.MAX_SAFE_INTEGER],
    [{}, Infinity], [{ maxDiffLines: 'abc' }, Infinity],
    ...[null, undefined, [null], 'x', 42].map((slop) => [slop, Infinity]),
  ];
  for (const [slop, expected] of rows) assert.equal(diffCeiling(slop), expected, JSON.stringify(slop) ?? String(slop));
});

test('diff-too-large flags between the target and the ceiling, and blocks over it (#232)', () => {
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  for (const n of [801, 1600]) {
    for (const c of [cfg, warn]) {
      const { r, size } = sizeFindings(sized(n), c);
      assert.deepEqual(size, [{ kind: 'slop', rule: 'diff-too-large', detail: flagDetail(n), severity: 'flag', blocking: false }], `${n} ${c.slop.mode}`);
      assert.equal(r.blocking, false);
    }
  }
  for (const [c, blocks] of [[cfg, true], [warn, false]] as const) {
    const { r, size } = sizeFindings(sized(1601), c);
    assert.deepEqual(size, [{ kind: 'slop', rule: 'diff-too-large', detail: '1601 changed lines, over the ceiling of 1600 (target 800). Split the work or cut scope.', severity: 'block', blocking: blocks }]);
    assert.equal(r.blocking, blocks);
  }
  for (const n of [800, 0]) assert.deepEqual(sizeFindings(n ? sized(n) : '').size, [], `${n} lines`);
  // The gate file: the flag goes under the flags section only.
  const intro = 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless. Name the rule when you do.';
  assert.deepEqual(renderFindings({ main: scanDiff(sized(801), '', cfg).findings }), [`## Flags for reviewers\n\n${intro}\n\n- \`diff-too-large\`: ${flagDetail(801)}`]);
  // A ceiling below the target is checked first; one equal to the target is today's hard limit.
  const sev = (diff: string, slop: unknown): string[] => sizeFindings(diff, merged(cfg, { slop })).size.map((f) => f.severity);
  assert.deepEqual(sev(sized(600), { diffCeiling: 500 }), ['block']);
  assert.deepEqual(sev(sized(400), { diffCeiling: 500 }), []);
  assert.deepEqual(sev(sized(801), { diffCeiling: 800 }), ['block']);
  // A malformed ceiling in main's config falls back to the derived 1600.
  for (const diffCeiling of ['5000', {}, -1, 1600.5, 2 ** 53]) assert.deepEqual(sev(sized(1601), { diffCeiling }), ['block'], JSON.stringify(diffCeiling));
  // The count: generated paths are left out, ignored paths and removed lines count, files add up.
  assert.deepEqual(sev([sized(2000, 'package-lock.json'), sized(10, 'src/a.js')].join('\n'), {}), []);
  assert.deepEqual(sev(sized(1601), { ignorePaths: ['src/**'] }), ['block']);
  assert.deepEqual(sev(changeOf('src/huge.js', sizeLines(1601)), {}), ['block']);
  assert.deepEqual(sev([sized(450, 'src/a.js'), sized(450, 'src/b.js')].join('\n'), {}), ['flag']);
  // A line break in a hand-written target never reaches the gate file.
  const [broken] = sizeFindings(sized(801), merged(cfg, { slop: { maxDiffLines: '800\n' } })).size;
  assert.ok(broken && broken.detail !== undefined);
  assert.equal(broken.severity, 'flag');
  assert.ok(broken.detail.includes('over the target of 800 (blocks over 1600)') && !/[\r\n]/.test(broken.detail), broken.detail);
});

const tiDiff = (path: string, removed: string[], added: string[]): string => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, '@@ -1,2 +1,2 @@', ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`), ''].join('\n');
const tiRules = (diff: string, listed: unknown, ns: string = ''): unknown[] => scanDiff(diff, ns, DEFAULT_CONFIG, { testsThatChange: listed }).findings.map((f) => [f.rule, f.file, f.severity, f.blocking]);

test('unlisted-test-edit: an assertion line lost from an existing test file the spec does not list is one flag for the reviewers', () => {
  const edit = tiDiff('test/b.test.js', ["  assert.equal(parse('1'), 2);", "  expect(f()).toBe(1);"], ["  assert.equal(parse('1'), 3);", "  expect(f()).toBe(2);"]);
  assert.deepEqual(tiRules(edit, ['test/a.test.js']), [['unlisted-test-edit', 'test/b.test.js', 'flag', false]]);
  const [finding] = scanDiff(edit, '', DEFAULT_CONFIG, { testsThatChange: [] }).findings;
  assert.ok(finding);
  assert.equal(finding.detail, "2 assertion lines edited or removed in a test file the spec's ## Tests that change section does not list");
  assert.equal(finding.line, 1);
  // Listed, by its own path: nothing.
  assert.deepEqual(tiRules(edit, ['test/b.test.js']), []);
  // No spec to read: the rule is silent.
  assert.deepEqual(tiRules(edit, null), []);
  assert.deepEqual(scanDiff(edit, '', DEFAULT_CONFIG, {}).findings, []);
});

test('unlisted-test-edit: added tests, new files, comment lines, non-test files and files already flagged as losing assertions are left alone', () => {
  assert.deepEqual(tiRules(tiDiff('test/b.test.js', [], ["test('two', () => assert.equal(f(2), 4));"]), []), []);
  const created = tiDiff('test/new.test.js', [], ["  assert.equal(f(), 1);"]).replace('--- a/test/new.test.js', 'new file mode 100644\n--- /dev/null');
  assert.deepEqual(tiRules(created, []), []);
  assert.deepEqual(tiRules(tiDiff('test/b.test.js', ['  // assert.equal(old(), 1);'], ['  // assert.equal(old(), 2);']), []), []);
  assert.deepEqual(tiRules(tiDiff('src/b.js', ["  assert.equal(x, 1);"], ["  assert.equal(x, 2);"]), []), []);
  // Two assertions removed and none added: assertions-removed already flags it, so no second flag.
  assert.deepEqual(tiRules(tiDiff('test/b.test.js', ['  assert.ok(a);', '  assert.ok(b);'], []), []), [['assertions-removed', 'test/b.test.js', 'flag', false]]);
});
