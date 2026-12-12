// The gardener's pure decisions (#113): which tracked paths it reads, and which dead files and names it proposes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  DEFAULT_CONFIG,
  gardenerPaths,
  gardenerProposals,
} from '../factory/lib/core.mjs';
import { assertLinear, hostileTails } from './hostile-inputs.mjs';

const LF = String.fromCharCode(10);
const lines = (...l) => l.map((x) => x + LF).join('');

// Fixture GF: the spec's tracked tree, in the order listed.
const GF = [
  ['src/main.mjs', lines('#!/usr/bin/env node', "import { helper } from './lib.mjs';", "import './twin.mjs';", 'console.log(helper());')],
  ['src/lib.mjs', lines('export function helper() {', '  return inner();', '}', 'function inner() {', '  return 1;', '}', 'export function unusedBig() {', '  const x = 1;', '  return x;', '}', 'export const unusedSmall = 2;', 'export function testedOnly() {', '  return 3;', '}')],
  ['src/orphan.mjs', lines('export const nothing = 1;', 'export const alsoNothing = 2;')],
  ['src/named.mjs', lines('export const lonely = 1;')],
  ['src/twin.mjs', lines('export const unusedSmall = 5;')],
  ['test/lib.test.mjs', lines("import { testedOnly } from '../src/lib.mjs';", 'testedOnly();')],
  ['bench/cases/k.mjs', lines('export const kept = 1;')],
  ['README.md', lines('Run src/named.mjs by hand. See unusedBig.')],
  ['docs/logo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff])],
];
const KEEP = { type: 'gardener', keep: ['bench/cases/**'] };
const encode = (text) => (text instanceof Uint8Array ? text : new TextEncoder().encode(text));

/** GF after `edit`, which gets a Map of path to text (or bytes) in the listed order and may change it, as `{ files, sources }`. */
function tree(edit = () => {}) {
  const t = new Map(GF);
  edit(t);
  const files = [...t.keys()];
  return { files, sources: files.map((path) => ({ path, bytes: encode(t.get(path)) })) };
}
const addToMain = (t, line) => t.set('src/main.mjs', t.get('src/main.mjs') + line + LF);
const run = (edit, src = KEEP, cfg = DEFAULT_CONFIG) => gardenerProposals(tree(edit), cfg, src);
const shape = (r) => r.proposals.map((p) => [p.path, p.kind]);
const brief = (p) => ({ key: p.key, kind: p.kind, path: p.path, names: p.names, lines: p.lines });
const key = (kind, path, names = []) => `gardener:${kind}:${createHash('sha256').update(kind === 'file' ? path : [path, ...[...names].sort()].join(LF)).digest('hex').slice(0, 12)}`;
const at = (...pairs) => pairs.map(([name, line]) => ({ name, line }));
const counted = (body, n) => body.replace(/tests included: \d+\./, `tests included: ${n}.`);

const CANNOT_SEE = [
  '## What the scan cannot see',
  '',
  '- Access by a computed name, such as `obj[name]` or `import(variable)`.',
  "- Files loaded by listing a folder, or by a framework's or tool's naming convention.",
  "- Imports through a path alias or a package name, when no other file uses any of the file's names.",
  '- Use by another project, a deployed config, or a command typed outside the repository.',
  '',
  '## What to do',
  '',
  "Delete what is listed above, and anything only it uses. Change nothing else: behaviour must stay the same and the existing tests must pass unchanged. If it is used in a way the scan cannot see, close this ticket without merging: it will not be filed again while the same names, or the same file, are unused. To stop a path being proposed, add it to the gardener's `keep` list.",
];
const BODY_1 = [
  '## What to delete', '', '- `src/orphan.mjs` (2 lines)', '',
  '## Evidence', '', 'Nothing imports it, it does not start with a `#!` line, no other tracked file names it, and no other file uses any of its names. Code and markup files searched, tests included: 7.', '',
  ...CANNOT_SEE,
].join(LF);
const namesBody = (path, names, count, mentions = []) => [
  '## What to delete', '', `In \`${path}\`:`, '', ...names.map((n) => `- \`${n.name}\` (line ${n.line})`), '',
  '## Evidence', '', `No tracked code or markup file uses these names outside a line that declares them. Code and markup files searched, tests included: ${count}.`, '',
  ...(mentions.length ? ['## Also named in', '', 'Update these in the same change:', '', ...mentions, ''] : []),
  ...CANNOT_SEE,
].join(LF);
const BODY_2 = namesBody('src/lib.mjs', at(['unusedBig', 7], ['unusedSmall', 11]), 7, ['- `README.md`']);

const P1 = { key: 'gardener:file:0fd2c63958ed', recurring: false, title: 'Delete unused file: src/orphan.mjs', body: BODY_1, kind: 'file', path: 'src/orphan.mjs', names: [], lines: 2 };
const P2 = { key: 'gardener:names:568af3984848', recurring: false, title: 'Delete unused names in src/lib.mjs: unusedBig, unusedSmall', body: BODY_2, kind: 'names', path: 'src/lib.mjs', names: at(['unusedBig', 7], ['unusedSmall', 11]), lines: 5 };
const P3 = { key: 'gardener:names:ae4b47c7da0c', recurring: false, title: 'Delete unused names in src/named.mjs: lonely', body: namesBody('src/named.mjs', at(['lonely', 1]), 7), kind: 'names', path: 'src/named.mjs', names: at(['lonely', 1]), lines: 1 };
const P4 = { key: 'gardener:names:166c84c7b511', recurring: false, title: 'Delete unused names in src/twin.mjs: unusedSmall', body: namesBody('src/twin.mjs', at(['unusedSmall', 1]), 7), kind: 'names', path: 'src/twin.mjs', names: at(['unusedSmall', 1]), lines: 1 };
const AC3 = { proposals: [P1, P2, P3, P4], withheld: 0, withheldPaths: [], reason: null };
const AC3_SHAPE = shape(AC3);
const EMPTY = { proposals: [], withheld: 0, withheldPaths: [], reason: null };
const ERROR = { proposals: [], withheld: 0, withheldPaths: [], reason: 'error' };

// ---------------------------------------------------------------- gardenerPaths

test('gardenerPaths keeps each string path once, sorted, minus empty, line-breaking, .factory/ and factory/jobs/ paths (AC1)', () => {
  assert.deepEqual(gardenerPaths(['b.mjs', 'a.mjs', 'b.mjs', '', '.factory/atlas.json', 'factory/jobs/x/job.json', 7, 'test/a.test.mjs', 'package-lock.json']),
    ['a.mjs', 'b.mjs', 'package-lock.json', 'test/a.test.mjs']);
  const breaking = ['c' + LF + 'd.mjs', 'e' + String.fromCharCode(127) + '.mjs', 'f' + String.fromCharCode(0x2028) + '.mjs'];
  assert.deepEqual(gardenerPaths([...breaking, 'a.mjs']), ['a.mjs']);
  assert.deepEqual(gardenerPaths([breaking[0], breaking[0].replace('c', 'g'), 'a.mjs']), ['a.mjs'], 'two in a row are both left out');
});

test('gardenerPaths never throws (AC2)', () => {
  for (const bad of [null, [null], undefined, {}, Symbol()]) assert.deepEqual(gardenerPaths(bad), []);
  assert.deepEqual(gardenerPaths([Symbol(), 'a.mjs']), ['a.mjs']);
  const trap = new Proxy(['a.mjs'], { get() { throw new Error('trap'); } });
  assert.deepEqual(gardenerPaths(trap), []);
});

// ---------------------------------------------------------------- gardenerProposals

test('GF gives a dead file and three names proposals, in order, with their bodies (AC3, AC4)', () => {
  const r = run();
  assert.deepEqual(r, AC3);
  assert.deepEqual(Object.keys(r), ['proposals', 'withheld', 'withheldPaths', 'reason']);
  for (const p of r.proposals) assert.deepEqual(Object.keys(p).sort(), ['body', 'key', 'kind', 'lines', 'names', 'path', 'recurring', 'title']);
});

test('keep is read only from an array on a plain source, its string items being the globs (AC5)', () => {
  const k = { key: 'gardener:file:e74aeacc8e82', kind: 'file', path: 'bench/cases/k.mjs', names: [], lines: 1 };
  assert.equal(k.key, key('file', 'bench/cases/k.mjs'));
  for (const src of [{ type: 'gardener' }, null, { type: 'gardener', keep: 'bench/cases/**' }, { type: 'gardener', keep: [7] }]) {
    const r = run(undefined, src);
    assert.deepEqual(r.proposals.map(brief), [brief(P1), k, brief(P2), brief(P3), brief(P4)], JSON.stringify(src));
    assert.equal(r.proposals[1].title, 'Delete unused file: bench/cases/k.mjs');
  }
  assert.deepEqual(run(undefined, { type: 'gardener', keep: [7, 'bench/cases/**'] }), AC3);
  assert.deepEqual(run(undefined, { type: 'gardener', keep: ['**'] }), EMPTY);
});

test("a test's use counts; a source whose path is not in files is not read (AC6)", () => {
  const names = at(['unusedBig', 7], ['unusedSmall', 11], ['testedOnly', 12]);
  const expected = { ...P2, key: 'gardener:names:7954a7a94d20', names, lines: 8, title: 'Delete unused names in src/lib.mjs: unusedBig, unusedSmall, testedOnly', body: namesBody('src/lib.mjs', names, 6, ['- `README.md`']) };
  assert.equal(expected.key, key('names', 'src/lib.mjs', ['unusedBig', 'unusedSmall', 'testedOnly']));
  const removed = run((t) => t.delete('test/lib.test.mjs'));
  assert.deepEqual(removed.proposals[1], expected);
  assert.equal(removed.proposals[0].key, P1.key);
  const input = tree();
  input.files = input.files.filter((p) => p !== 'test/lib.test.mjs');
  assert.deepEqual(gardenerProposals(input, DEFAULT_CONFIG, KEEP), removed);
});

test('a token on a line whose head declares it is not a use; every other token is (AC7)', () => {
  const big = run((t) => t.set('src/named.mjs', lines('export const lonely = unusedBig;')));
  assert.deepEqual(shape(big), AC3_SHAPE);
  assert.deepEqual([big.proposals[1].names, big.proposals[1].lines, big.proposals[1].key], [at(['unusedSmall', 11]), 1, key('names', 'src/lib.mjs', ['unusedSmall'])]);
  assert.deepEqual(big.proposals[2].names, at(['lonely', 1]));
  const rec = run((t) => t.set('src/twin.mjs', lines('export function unusedSmall() {', '  return unusedSmall();', '}')));
  assert.deepEqual(shape(rec), AC3_SHAPE.slice(0, 3));
  assert.deepEqual([rec.proposals[1].names, rec.proposals[1].lines, rec.proposals[1].key], [at(['unusedBig', 7]), 4, key('names', 'src/lib.mjs', ['unusedBig'])]);
});

test('a token is a maximal run of A-Za-z0-9_$ in a use file read as UTF-8 (AC8)', () => {
  const nbsp = String.fromCharCode(0xa0);
  const cr = String.fromCharCode(13);
  const rows = [[' // unusedBig', false], [" 'unusedBig';", false], [' x.unusedBig;', false], [' unusedBig2;', true], [' $unusedBig;', true],
    [nbsp + 'unusedBig;', false], [cr + 'unusedBig;', false], ['é' + 'unusedBig;', false]];
  for (const [tail, proposed] of rows) {
    const r = run((t) => t.set('src/main.mjs', t.get('src/main.mjs').replace('console.log(helper());', 'console.log(helper());' + tail)));
    assert.equal(r.proposals[1].names.some((n) => n.name === 'unusedBig'), proposed, JSON.stringify(tail));
  }
});

test('a dead file: no specifier reaches it, no #! line, no other file names it (AC9)', () => {
  const [orphan, lib, named, twin] = AC3_SHAPE;
  const orphanNames = ['src/orphan.mjs', 'names'];
  const rows = [
    [() => {}, AC3_SHAPE],
    [(t) => t.set('src/main.mjs', t.get('src/main.mjs').replace("import './twin.mjs';", "import './twin';")), AC3_SHAPE],
    [(t) => t.set('test/lib.test.mjs', t.get('test/lib.test.mjs') + lines("import '../src/orphan.mjs';")), [lib, orphanNames, named, twin]],
    [(t) => t.set('src/main.mjs', t.get('src/main.mjs').replace('#!/usr/bin/env node' + LF, '')), [['src/main.mjs', 'file'], orphan, lib, named, twin]],
    [(t) => t.set('README.md', lines('Run src/named.mjs. Done.')), AC3_SHAPE],
    [(t) => t.set('README.md', lines('Run src/named.mjs.. by hand.')), AC3_SHAPE],
    [(t) => t.set('README.md', lines('Run src/xnamed.mjs by hand. See unusedBig.')), [orphan, ['src/named.mjs', 'file'], lib, twin]],
    [(t) => t.set('README.md', lines('Run src/named.mjsx by hand. See unusedBig.')), [orphan, ['src/named.mjs', 'file'], lib, twin]],
    [(t) => t.set('docs/logo.png', new Uint8Array([...t.get('docs/logo.png'), ...encode('orphan.mjs')])), [lib, orphanNames, named, twin]],
    [(t) => t.set('src/orphan.mjs', '// orphan.mjs' + LF + t.get('src/orphan.mjs')), AC3_SHAPE],
    [(t) => { const text = t.get('src/orphan.mjs'); t.delete('src/orphan.mjs'); t.set('src/orphan+1.mjs', text); }, [lib, ['src/orphan+1.mjs', 'names'], named, twin]],
    [(t) => { t.set('src/a/index.mjs', lines('// index.mjs')); t.set('src/b/index.mjs', lines('export const b = 1;')); }, [orphan, ['src/a/index.mjs', 'file'], lib, ['src/b/index.mjs', 'names'], named, twin]],
  ];
  rows.forEach(([edit, expected], i) => assert.deepEqual(shape(run(edit)), expected, `row ${i + 1}`));
  assert.equal(run(rows[3][0]).proposals[0].lines, 3);
  assert.equal(run(rows[6][0]).proposals[1].lines, 1);
  assert.equal(run(rows[9][0]).proposals[0].lines, 3);
  assert.deepEqual(run(rows[2][0]).proposals[1].names, at(['nothing', 1], ['alsoNothing', 2]));
  assert.deepEqual(run(rows[11][0]).proposals[3].names, at(['b', 1]));
});

test('the same input gives the same result, in any order, and its bytes are not changed (AC10)', () => {
  const input = tree();
  const copies = input.sources.map((s) => [...s.bytes]);
  assert.deepEqual(gardenerProposals(input, DEFAULT_CONFIG, KEEP), gardenerProposals(input, DEFAULT_CONFIG, KEEP));
  assert.deepEqual(input.sources.map((s) => [...s.bytes]), copies);
  assert.deepEqual(gardenerProposals({ files: [...input.files].reverse(), sources: [...input.sources].reverse() }, DEFAULT_CONFIG, KEEP), AC3);
});

test('at most ten names per proposal, and a long names title gives the count form (AC11)', () => {
  const many = Array.from({ length: 12 }, (_, i) => `n${String(i + 1).padStart(2, '0')}`);
  const r = run((t) => { t.set('src/many.mjs', lines(...many.map((n) => `export const ${n} = 1;`))); addToMain(t, "import './many.mjs';"); });
  const p = r.proposals.find((x) => x.path === 'src/many.mjs');
  assert.deepEqual([p.names, p.lines, p.key, p.title], [many.slice(0, 10).map((name, i) => ({ name, line: i + 1 })), 10, 'gardener:names:2d83a51a9b73', `Delete unused names in src/many.mjs: ${many.slice(0, 10).join(', ')}`]);
  assert.equal(p.key, key('names', 'src/many.mjs', many.slice(0, 10)));
  assert.ok(!r.proposals.some((x) => x.names.some((n) => n.name === 'n11' || n.name === 'n12')));
  const long = Array.from({ length: 10 }, (_, i) => String.fromCharCode(97 + i).repeat(25));
  const l = run((t) => { t.set('src/long.mjs', lines(...long.map((n) => `export const ${n} = 1;`))); addToMain(t, "import './long.mjs';"); });
  assert.equal(l.proposals.find((x) => x.path === 'src/long.mjs').title, 'Delete 10 unused names in src/long.mjs');
});

test('a name declared twice is proposed once at its first head; a second source for a path is ignored (AC12)', () => {
  const r = run((t) => t.set('src/named.mjs', lines('var lonely = 1;', 'var lonely = 2;')));
  assert.deepEqual([r.proposals[2].names, r.proposals[2].lines], [at(['lonely', 1]), 1]);
  const input = tree();
  input.sources.push({ path: 'src/lib.mjs', bytes: encode(lines('export const other = 1;')) });
  assert.deepEqual(gardenerProposals(input, DEFAULT_CONFIG, KEEP), AC3);
});

test('CR LF line endings give the same result (AC13)', () => {
  assert.deepEqual(run((t) => t.set('src/lib.mjs', t.get('src/lib.mjs').replaceAll(LF, String.fromCharCode(13) + LF))), AC3);
});

test('a proposal whose text holds a likely secret is withheld, its path listed unless the path holds it (AC14)', () => {
  const id = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  const inLib = (t) => t.set('src/lib.mjs', t.get('src/lib.mjs') + lines(`export const ${id} = 1;`));
  const idFile = (t) => t.set(`src/${id}.mjs`, lines('export const z = 1;'));
  const at8 = (p) => ({ ...p, body: counted(p.body, 8) });
  assert.deepEqual(run(inLib), { proposals: [P1, P3, P4], withheld: 1, withheldPaths: ['src/lib.mjs'], reason: null });
  assert.deepEqual(run(idFile), { proposals: [P1, P2, P3, P4].map(at8), withheld: 1, withheldPaths: [], reason: null });
  assert.deepEqual(run((t) => { inLib(t); idFile(t); }), { proposals: [P1, P3, P4].map(at8), withheld: 2, withheldPaths: ['src/lib.mjs'], reason: null });
});

test('gardenerProposals never throws, and reads fields only from plain objects (AC15)', () => {
  const input = tree();
  assert.deepEqual(gardenerProposals(null, null, null), EMPTY);
  assert.deepEqual(gardenerProposals([null], [null], [null]), EMPTY);
  assert.deepEqual(gardenerProposals({ files: [null], sources: [null] }, DEFAULT_CONFIG, KEEP), EMPTY);
  assert.deepEqual(gardenerProposals(Symbol(), Symbol(), Symbol()), EMPTY);
  assert.deepEqual(gardenerProposals({ files: ['a.mjs'], sources: [{ path: 'a.mjs', bytes: 'export const a = 1;' }] }, DEFAULT_CONFIG, KEEP), EMPTY);
  assert.deepEqual(gardenerProposals(input, null, KEEP), AC3);
  const cfgThrows = { get slop() { throw new Error('no'); } };
  assert.deepEqual(gardenerProposals(input, cfgThrows, KEEP), ERROR);
});

test('names such as constructor and toString are handled like any other name (lesson L7)', () => {
  const r = run((t) => { t.set('src/proto.mjs', lines('export const constructor = 1;', 'export function toString() {}')); addToMain(t, "import './proto.mjs';"); });
  assert.deepEqual(r.proposals.find((p) => p.path === 'src/proto.mjs').names, at(['constructor', 1], ['toString', 2]));
});

test('gardenerProposals runs in linear time on hostile input (AC17)', () => {
  const g = (files) => {
    const input = { files: files.map(([p]) => p), sources: files.map(([path, text]) => ({ path, bytes: encode(text) })) };
    return () => gardenerProposals(input, DEFAULT_CONFIG, KEEP);
  };
  const names = (size) => [['src/h.mjs', Array.from({ length: size }, (_, i) => `export const a${i} = 1;`).join(LF)], ['src/main.mjs', "import './h.mjs';"]];
  const fileSet = (size) => Array.from({ length: size }, (_, i) => [`src/f${i}.mjs`, `export const v${i} = 1;`]);
  const few = { small: 1_000, big: 8_000 };
  for (let i = 0; i < 8; i++) {
    assertLinear(`(a) tail ${i}`, (size) => g([['src/h.mjs', hostileTails(size)[i]]]));
    assertLinear(`(a) declare tail ${i}`, (size) => g([['src/h.mjs', 'export declare abstract ' + hostileTails(size)[i]]]));
    assertLinear(`(e) markup tail ${i}`, (size) => g([['src/p.vue', hostileTails(size)[i]], ...names(size)]));
  }
  assertLinear('(b) many names', (size) => g(names(size)));
  assertLinear('(c) many dead files', (size) => g(fileSet(size)), few);
  assertLinear('(d) a README naming many files', (size) => g([['README.md', Array.from({ length: size }, (_, i) => `f${i}.mjs`).join(' ')], ...fileSet(size)]), few);
});

test('the mentions list shows ten paths, then how many more (AC18)', () => {
  const r = run((t) => { for (let i = 1; i <= 12; i++) t.set(`docs/m${String(i).padStart(2, '0')}.md`, lines('unusedBig')); });
  const shown = ['- `README.md`', ...Array.from({ length: 9 }, (_, i) => `- \`docs/m0${i + 1}.md\``), '- and 3 more'];
  assert.equal(r.proposals[1].body, namesBody('src/lib.mjs', P2.names, 7, shown));
});

test('the ways a JavaScript or TypeScript project reaches a file or a name (AC32)', () => {
  const brief3 = (r) => r.proposals.map(brief);
  const AC3_BRIEF = AC3.proposals.map(brief);
  const same = (edit, label) => assert.deepEqual(brief3(run(edit)), AC3_BRIEF, label);

  const ts = run((t) => { t.set('src/util.ts', lines('export const tsOnly = 1;')); addToMain(t, "import './util.js';"); });
  assert.deepEqual(shape(ts), [...AC3_SHAPE, ['src/util.ts', 'names']]);
  assert.deepEqual(brief(ts.proposals[4]), { key: key('names', 'src/util.ts', ['tsOnly']), kind: 'names', path: 'src/util.ts', names: at(['tsOnly', 1]), lines: 1 });

  same((t) => t.set('src/env.d.ts', lines('declare const appVersion: string;')), 'ambient declaration files');
  same((t) => t.set('vite.config.mjs', lines('export default {};')), 'tool config files');
  same((t) => t.set('.eslintrc.cjs', lines('module.exports = {};')), 'dot files');
  same((t) => t.set('.storybook/main.ts', lines('const config: StorybookConfig = {};', 'export default config;')), 'tool folders');
  same((t) => { t.set('src/types.ts', lines('export interface Shape { size: number }')); addToMain(t, "import type { Shape } from '@/types';"); }, 'an interface');
  same((t) => { t.set('src/h.ts', lines('export const handled: number = 1;')); addToMain(t, "import { handled } from '@/h';"); }, 'an annotated name');
  same((t) => { t.set('src/base.ts', lines('export abstract class Base {}')); addToMain(t, "import { Base } from '@/base';"); }, 'an abstract class');
  same((t) => t.set('src/named.mjs', lines('export class lonely {}')), 'heads win');
  same((t) => { t.set('src/aliased.mjs', lines('export const viaAlias = 1;')); addToMain(t, "import { viaAlias } from '@/aliased';"); }, 'path aliases');

  const vue = run((t) => t.set('src/App.vue', lines('<script setup>', "import { unusedBig } from './lib.mjs';", '</script>')));
  assert.deepEqual(shape(vue), AC3_SHAPE);
  assert.deepEqual([vue.proposals[1].names, vue.proposals[1].lines], [at(['unusedSmall', 11]), 1]);
  assert.equal(vue.proposals[1].body, namesBody('src/lib.mjs', at(['unusedSmall', 11]), 8));

  const page = run((t) => t.set('src/Page.vue', lines("<script>import './orphan';</script>")));
  assert.deepEqual(shape(page), [AC3_SHAPE[1], ['src/orphan.mjs', 'names'], AC3_SHAPE[2], AC3_SHAPE[3]]);
  assert.deepEqual([page.proposals[1].names, page.proposals[1].lines, page.proposals[1].title], [at(['nothing', 1], ['alsoNothing', 2]), 2, 'Delete unused names in src/orphan.mjs: nothing, alsoNothing']);

  const byDefault = run((t) => t.set('src/named.mjs', lines('export default function lonely() {}')));
  assert.deepEqual(brief3(byDefault), [AC3_BRIEF[0], AC3_BRIEF[1], AC3_BRIEF[3]]);

  const unreached = run((t) => t.set('src/types.ts', lines('export interface Shape { size: number }')));
  assert.deepEqual(shape(unreached), [AC3_SHAPE[0], ['src/types.ts', 'file'], ...AC3_SHAPE.slice(1)]);
  assert.equal(unreached.proposals[1].lines, 1);
});

test('titles stay within 200 code units, cutting a long path from the left (AC33)', () => {
  const titleOf = (r, path) => r.proposals.find((p) => p.path === path).title;
  const P1Path = 'src/' + 'a'.repeat(232) + '.mjs';
  const longOne = (t) => t.set(P1Path, lines('export const longOne = 1;'));
  const file = run(longOne);
  assert.deepEqual(shape(file).slice(0, 2), [AC3_SHAPE[0], [P1Path, 'file']]);
  assert.equal(titleOf(file, P1Path), 'Delete unused file: ...' + 'a'.repeat(146) + '.mjs');
  const names = run((t) => { longOne(t); addToMain(t, "import './" + 'a'.repeat(232) + ".mjs';"); });
  assert.equal(titleOf(names, P1Path), 'Delete 1 unused name in ...' + 'a'.repeat(146) + '.mjs');
  assert.equal(names.proposals.find((p) => p.path === P1Path).key, key('names', P1Path, ['longOne']));
  const P2Path = 'src/' + 'a'.repeat(100) + String.fromCodePoint(0x1f600) + '/' + 'b'.repeat(144) + '.mjs';
  assert.equal(P2Path.length, 255);
  assert.equal(titleOf(run((t) => t.set(P2Path, lines('export const longTwo = 1;'))), P2Path), 'Delete unused file: .../' + 'b'.repeat(144) + '.mjs');
  const long = Array.from({ length: 10 }, (_, i) => String.fromCharCode(97 + i).repeat(25));
  assert.equal(titleOf(run((t) => { t.set('src/long.mjs', lines(...long.map((n) => `export const ${n} = 1;`))); addToMain(t, "import './long.mjs';"); }), 'src/long.mjs'), 'Delete 10 unused names in src/long.mjs');
  const x = (n) => run((t) => { t.set('src/x.mjs', lines('export const ' + 'n'.repeat(n) + ' = 1;')); addToMain(t, "import './x.mjs';"); });
  assert.equal(titleOf(x(166), 'src/x.mjs'), 'Delete unused names in src/x.mjs: ' + 'n'.repeat(166));
  assert.equal(titleOf(x(166), 'src/x.mjs').length, 200);
  assert.equal(titleOf(x(167), 'src/x.mjs'), 'Delete 1 unused name in src/x.mjs');
  for (const r of [file, names]) for (const p of r.proposals) assert.ok(p.title.length <= 200 && p.body.includes(`\`${p.path}\``));
});
