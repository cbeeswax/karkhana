import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  DUPLICATION_LIMITS,
  duplicateFindings,
  duplicationApplies,
  duplicationConfigProblems,
  duplicationSettings,
  duplicationSourcePaths,
  renderDuplicates,
} from '../factory/lib/core.mts';

// Duplicated code (#504).
const BODY = ['  const a = input.trim();', '  const b = a.split(",");', '  const c = b.map(Number);', '  const d = c.filter(Number.isFinite);', '  const e = d.reduce((x, y) => x + y, 0);', '  return e / d.length;'];
const fn = (name: string): string[] => [`export function ${name}(input) {`, ...BODY, '}'];
const addDiff = (path: string, lines: string[], from = 1): string => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +${from},${lines.length} @@`, ...lines.map((l) => `+${l}`), ''].join('\n');
const cfg = (duplication: Record<string, unknown>) => ({ ...DEFAULT_CONFIG, duplication });

test('duplicateFindings names each added run that repeats another file, once, with both places (#504)', () => {
  const r = duplicateFindings({ diff: addDiff('src/b.js', fn('mean')), files: { 'src/a.js': ['// avg', ...fn('average')].join('\n'), 'src/b.js': fn('mean').join('\n') }, cfg: DEFAULT_CONFIG });
  assert.deepEqual(r, { mode: 'flag', minLines: 6, files: 2, findings: [{ rule: 'duplicated-block', blocking: false, file: 'src/b.js', line: 2, end: 7, lines: 6, copyOf: { file: 'src/a.js', line: 3 } }] });
  // A longer copy is one finding over the whole run.
  const long = [...fn('mean').slice(0, -1), '  // done', '  const f = 1;', '}'];
  const longR = duplicateFindings({ diff: addDiff('src/b.js', long), files: { 'src/a.js': [...fn('average').slice(0, -1), '  const f = 1;', '}'].join('\n'), 'src/b.js': long.join('\n') }, cfg: DEFAULT_CONFIG });
  assert.deepEqual(longR.findings.map((f) => [f.line, f.end, f.lines]), [[2, 9, 7]], 'the comment line is skipped, the closing brace is noise');
  assert.equal(duplicateFindings({ diff: addDiff('src/b.js', fn('mean')), files: { 'src/a.js': fn('average').join('\n'), 'src/b.js': fn('mean').join('\n') }, cfg: cfg({ mode: 'block' }) }).findings[0]?.blocking, true);
});

test('duplicateFindings: whitespace and noise lines do not hide a copy, and do not make one (#504)', () => {
  const spaced = fn('mean').map((l) => l.replace(/^ {2}/, '\t\t').replace(/ = /g, '   =   '));
  assert.equal(duplicateFindings({ diff: addDiff('src/b.ts', spaced), files: { 'src/a.js': fn('average').join('\n'), 'src/b.ts': spaced.join('\n') }, cfg: DEFAULT_CONFIG }).findings.length, 1, 'reindented, in another language file');
  const noise = ['import { a } from "./a.js";', 'import { b } from "./b.js";', '', '// a comment line here', '  alpha,', '  beta,', '});', '  gamma,', 'import { c } from "./c.js";', ' * a doc line', '#include <stdio.h>'];
  const both = { 'src/a.js': noise.join('\n'), 'src/b.js': noise.join('\n') };
  assert.deepEqual(duplicateFindings({ diff: addDiff('src/b.js', noise), files: both, cfg: cfg({ mode: 'flag', minLines: 3 }) }).findings, []);
  // Five of six lines is under minLines 6; minLines 5 finds it.
  const five = ['export function half(input) {', ...BODY.slice(0, 5), '  return 0;', '}'];
  const files = { 'src/a.js': fn('average').join('\n'), 'src/b.js': five.join('\n') };
  assert.equal(duplicateFindings({ diff: addDiff('src/b.js', five), files, cfg: DEFAULT_CONFIG }).findings.length, 0);
  assert.equal(duplicateFindings({ diff: addDiff('src/b.js', five), files, cfg: cfg({ minLines: 5 }) }).findings.length, 1);
});

test('duplicateFindings: the added run itself is no copy; elsewhere in the same file is (#504)', () => {
  assert.deepEqual(duplicateFindings({ diff: addDiff('src/a.js', fn('mean')), files: { 'src/a.js': fn('mean').join('\n') }, cfg: DEFAULT_CONFIG }).findings, []);
  const file = [...fn('mean'), '', ...fn('average')];
  const diff = ['diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js', '@@ -8,0 +9,9 @@', ...file.slice(8).map((l) => `+${l}`), ''].join('\n');
  assert.deepEqual(duplicateFindings({ diff, files: { 'src/a.js': file.join('\n') }, cfg: DEFAULT_CONFIG }).findings.map((f) => [f.file, f.line, f.copyOf]), [['src/a.js', 11, { file: 'src/a.js', line: 2 }]]);
});

test('duplicateFindings and duplicationSourcePaths leave out tests, generated, ignored, prose and unknown files (#504)', () => {
  const files = { 'src/a.js': fn('average').join('\n') };
  for (const path of ['test/b.test.js', 'src/b.spec.ts', 'docs/b.md', 'src/b.txt', 'gen/b.js']) {
    const r = duplicateFindings({ diff: addDiff(path, fn('mean')), files: { ...files, [path]: fn('mean').join('\n') }, cfg: { ...DEFAULT_CONFIG, slop: { ...DEFAULT_CONFIG.slop, generated: ['gen/**'] } } });
    assert.deepEqual(r.findings, [], path);
  }
  assert.deepEqual(duplicationSourcePaths(['src/a.js', 'test/a.test.js', 'README.md', 'src/b.py', '"odd name.js"', 7], DEFAULT_CONFIG), ['src/a.js', 'src/b.py']);
  assert.equal(duplicationSourcePaths(Array.from({ length: DUPLICATION_LIMITS.files + 5 }, (_, i) => `src/f${i}.js`), DEFAULT_CONFIG).length, DUPLICATION_LIMITS.files);
  assert.deepEqual(duplicationSourcePaths(['src/a.js'], cfg({ mode: 'off' })), []);
  assert.equal(duplicationApplies(addDiff('src/b.js', ['x']), DEFAULT_CONFIG), true);
  assert.equal(duplicationApplies(addDiff('docs/b.md', ['x']), DEFAULT_CONFIG), false);
  assert.equal(duplicationApplies(addDiff('src/b.js', ['x']), cfg({ mode: 'off' })), false);
});

test('duplication settings, config problems, the gate section, and junk input (#504)', () => {
  assert.deepEqual(DEFAULT_CONFIG.duplication, { mode: 'flag', minLines: 6 });
  assert.deepEqual(duplicationSettings({ duplication: { mode: 'block', minLines: 10 } }), { mode: 'block', minLines: 10 });
  assert.deepEqual(duplicationSettings({ duplication: { mode: 'loud', minLines: 2 } }), { mode: 'flag', minLines: 6 });
  assert.deepEqual(duplicationSettings(null), { mode: 'flag', minLines: 6 });
  assert.deepEqual(duplicationConfigProblems({}), []);
  assert.deepEqual(duplicationConfigProblems({ duplication: 'on' }), ['duplication must be an object.']);
  assert.deepEqual(duplicationConfigProblems({ duplication: { mode: 'loud', minLines: 2.5 } }), ['duplication.mode must be one of off, flag, block (it is "loud").', 'duplication.minLines must be a whole number, 3 or more (it is 2.5).']);
  const r = duplicateFindings({ diff: addDiff('src/b.js', fn('mean')), files: { 'src/a.js': fn('average').join('\n'), 'src/b.js': fn('mean').join('\n') }, cfg: DEFAULT_CONFIG });
  assert.equal(renderDuplicates(r), '## Duplicated code\n\nMode `flag`, runs of 6 or more meaningful added lines, against 2 source file(s).\n\n- warning `duplicated-block` src/b.js:2-7 (6 meaningful lines) repeats src/a.js:2. Reuse or move the shared code instead of copying it.');
  assert.ok(renderDuplicates({ ...r, findings: [] }).endsWith('No added run repeats code already in the repository.'));
  for (const quiet of [{ ...r, mode: 'off' }, { ...r, files: 0 }, null]) assert.equal(renderDuplicates(quiet), '');
  assert.deepEqual(duplicateFindings({ diff: addDiff('src/b.js', fn('mean')), files: {}, cfg: cfg({ mode: 'off' }) }), { mode: 'off', minLines: 6, files: 0, findings: [] });
  for (const junk of [undefined, {}, { diff: 7, files: 'x' }, { diff: 'nonsense', files: { 'a.js': 5 } }]) assert.deepEqual(duplicateFindings(junk).findings, []);
});
