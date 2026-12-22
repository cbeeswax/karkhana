// Tests of the repo atlas build, refresh and staleness, in factory/lib/core/context/atlas.mts (split from core-context.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  DEFAULT_CONFIG,
  atlasHash,
  atlasModulePaths,
  atlasStaleness,
  buildAtlas,
  refreshAtlas,
} from '../factory/lib/core.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import type { Atlas, AtlasBuild, AtlasEntry, AtlasName } from '../factory/lib/core/context/index.mts';
import { untyped } from './untyped.mts';
import { lf } from './context-pack-fixtures.mts';
import {
  ATLAS_LF,
  crlf,
  hashOf,
  name,
  utf8,
} from './core-shared.mts';
import type { Fields } from './core-context-fixtures.mts';
import { textOf, ATLAS_GHP, holdsNoPiece, FIX_ATLAS } from './core-context-fixtures.mts';

const ATLAS_CR = String.fromCharCode(13);
/** A tracked file as the atlas builders read it. */
interface AtlasSource {
  path: string;
  bytes: Uint8Array;
}
/** A tree the atlas builders read: the tracked paths and their sources. */
interface AtlasTree {
  files: string[];
  sources: AtlasSource[];
}
const atlasSource = (path: string, text: string): AtlasSource => ({ path, bytes: utf8(text) });
const atlasOf = (sources: AtlasSource[]) => buildAtlas({ files: sources.map((s) => s.path), sources }, DEFAULT_CONFIG);
/** The atlas of a build or refresh result, checked to be there. */
const atlasIn = (result: AtlasBuild): Atlas => {
  assert.ok(result.atlas, 'the result has an atlas');
  return result.atlas;
};
const entryOf = (result: AtlasBuild, path: string): AtlasEntry => {
  const e = atlasIn(result).entries.find((x) => x.path === path);
  assert.ok(e, `the atlas holds ${path}`);
  return e;
};
/** The name at `i` of a stored entry a test edits, checked to be an object. */
const nameAt = (e: Fields, i: number): Fields => {
  const names = e.names;
  assert.ok(Array.isArray(names));
  const listed: readonly unknown[] = names;
  const n = listed[i];
  assert.ok(isPlain(n));
  return n;
};
const ATLAS_AKIA = 'AK' + 'IA' + 'Q7R2'.repeat(4);

const FIX_SRC = {
  'README.md': lf('# Demo', 'Text.'),
  'src/lib.js': lf('#!/usr/bin/env node', '', '/**', ' * Old helpers! Not used.', ' */', 'function legacy() {}', 'module.exports = { legacy };'),
  'src/m.mjs': lf('// Math helpers for the demo. More text here.', 'export function add(a, b) { return a + b; }', 'function hidden() { return 1; }', 'const shared = 2;', 'export const run = () => add(1, 2) + hidden() + shared;', 'export { shared };'),
  'src/other.mjs': lf('export const total = add(1, 2);'),
  'src/use.mjs': lf("import { add, run } from './m.mjs';", "import { legacy } from './lib';", 'export function main() { return add(1, 2) + run() + legacy(); }'),
  'src/m.test.mjs': lf("import { add } from './m.mjs';", 'add(1, 2);'),
  'package-lock.json': lf('{}'),
  '.factory/atlas.json': lf('{}'),
  'factory/jobs/1-x/job.json': lf('{}'),
};
const FIX_FILES = ['src/use.mjs', 'README.md', 'src/m.mjs', 'src/lib.js', 'src/other.mjs', 'src/m.test.mjs', '.factory/atlas.json', 'factory/jobs/1-x/job.json', 'package-lock.json', 'src/m.mjs'];
const FIX: AtlasTree = { files: FIX_FILES, sources: Object.entries(FIX_SRC).map(([path, text]) => atlasSource(path, text)) };
/** FIX with `sources` appended, under the fixture rule: each path to the end of files, each source to the end of sources. */
const fixWith = (...sources: AtlasSource[]): AtlasTree => ({ files: [...FIX_FILES, ...sources.map((s) => s.path)], sources: [...FIX.sources, ...sources] });
const FIX_TEXT = `${JSON.stringify(FIX_ATLAS, null, 2)}${ATLAS_LF}`;
const EMPTY_TEXT = lf('{', '  "version": 1,', '  "entries": []', '}');
const EMPTY_BUILD = { atlas: { version: 1, entries: [] }, text: EMPTY_TEXT, withheld: [], reason: null };
const K_SOURCE = () => atlasSource('src/k.mjs', lf('// Token ' + ATLAS_GHP + ' here.', 'const ' + ATLAS_AKIA + ' = 1;', "import { add } from './m.mjs';", 'add();'));
const FIX_PATHS = ['README.md', 'src/lib.js', 'src/m.mjs', 'src/other.mjs', 'src/use.mjs'];
/** `tree` with each of `sources` in place of the source at its path; a path the tree lacks is appended to files and sources. */
const atlasSwap = (tree: AtlasTree, ...sources: AtlasSource[]): AtlasTree => {
  const by = new Map(sources.map((s) => [s.path, s]));
  const fresh = sources.filter((s) => !tree.sources.some((t) => t.path === s.path));
  return { files: [...tree.files, ...fresh.map((s) => s.path)], sources: [...tree.sources.map((s) => by.get(s.path) ?? s), ...fresh] };
};
/** `tree` without `path` in files or sources. */
const atlasDrop = (tree: AtlasTree, path: string): AtlasTree => ({ files: tree.files.filter((p) => p !== path), sources: tree.sources.filter((s) => s.path !== path) });
const ATLAS_LATER = atlasSource('src/later.mjs', lf("import { sub } from './m.mjs';", 'export const diff = sub(3, 1);'));
const ATLAS_NEAR = atlasSource('src/near.mjs', lf("import { add } from './m.mjs';", 'export const subtract = add;'));
const ATLAS_M_SUB = atlasSource('src/m.mjs', FIX_SRC['src/m.mjs'] + lf('export function sub(a, b) { return a - b; }'));
const ATLAS_LIB_SECRET = atlasSource('src/lib.js', lf('// Token ' + ATLAS_GHP + ' here.', 'function legacy() {}', 'module.exports = { legacy };'));
/** A deep copy of FIX_ATLAS with `edit` applied to the copy of the entry at `path`. */
const atlasEdited = (path: string, edit: (e: Fields) => void) => { const a = structuredClone(FIX_ATLAS); const e = a.entries.find((x) => x.path === path); assert.ok(e); edit(e); return a; };
/** refreshAtlas over the atlas buildAtlas gives for `before`, refreshed to `after`. */
const atlasRefreshed = (before: unknown, after: unknown) => refreshAtlas(buildAtlas(before, DEFAULT_CONFIG).atlas, after, DEFAULT_CONFIG);
const atlasCounts = (r: { mode: string; reused: number; rebuilt: number; dropped: number; relinked: number }) => [r.mode, r.reused, r.rebuilt, r.dropped, r.relinked];
/** `src/later.mjs` importing `src/m.mjs` for its side effects only, then `line` (AC6). */
const atlasLater = (line: string) => atlasSource('src/later.mjs', lf("import './m.mjs';", line));

test('repo atlas: atlasModulePaths keeps tracked modules, sorted, minus .factory/, factory/jobs/, generated and test paths (#319 AC1)', () => {
  assert.deepEqual(atlasModulePaths(FIX_FILES, DEFAULT_CONFIG), FIX_PATHS);
  assert.deepEqual(untyped(atlasModulePaths, ['a.mjs', 'B.mjs']), ['B.mjs', 'a.mjs']);
  assert.deepEqual(atlasModulePaths(['src/m.mjs'], { slop: { ignorePaths: ['src/m.mjs'] } }), ['src/m.mjs']);
  const everything = ['README.md', 'package-lock.json', 'src/lib.js', 'src/m.mjs', 'src/m.test.mjs', 'src/other.mjs', 'src/use.mjs'];
  assert.deepEqual(atlasModulePaths(FIX_FILES, { slop: { testPaths: [], generated: [] } }), everything);
  assert.deepEqual(atlasModulePaths(FIX_FILES, { slop: { generated: [] } }), everything);
  assert.deepEqual(atlasModulePaths(FIX_FILES, { slop: { testPaths: 'x', generated: ['package-lock.json', 7] } }),
    ['README.md', 'src/lib.js', 'src/m.mjs', 'src/m.test.mjs', 'src/other.mjs', 'src/use.mjs']);
  assert.deepEqual(untyped(atlasModulePaths, ['factory/jobsX/a.mjs', '.factoryrc', 'Factory/jobs/a.mjs']), ['.factoryrc', 'Factory/jobs/a.mjs', 'factory/jobsX/a.mjs']);
});

test('repo atlas: atlasModulePaths never throws (#319 AC2)', () => {
  assert.deepEqual(untyped(atlasModulePaths, null), []);
  assert.deepEqual(untyped(atlasModulePaths, [null]), []);
  assert.deepEqual(untyped(atlasModulePaths, ['a.mjs', 7, '', null]), ['a.mjs']);
  assert.deepEqual(atlasModulePaths(FIX_FILES, null), FIX_PATHS);
  assert.deepEqual(atlasModulePaths(FIX_FILES, [null]), FIX_PATHS);
});

test('repo atlas: atlasHash is the sha256 of the bytes with each CR LF read as LF (#319 AC3)', () => {
  const hash = (...b: number[]) => atlasHash(new Uint8Array(b));
  const ab = '7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78';
  assert.equal(hash(97, 13, 10, 98), ab);
  assert.equal(hash(97, 10, 98), ab);
  assert.equal(hash(97, 13, 98), 'af9081672dd5ef3247a30c2db5b0dafcc9bcf981a26aefb3c55d210d43fcc14e');
  assert.equal(hash(13, 13, 10), '7eb70257593da06f682a3ddda54a9d260d4fc514f645237f5ca74b08f8da61a6');
  assert.equal(hash(13, 13, 10), createHash('sha256').update(new Uint8Array([13, 10])).digest('hex'));
  assert.equal(hash(13, 10), '01ba4719c80b6fe911b091a7c05124b64eeece964e09c058ef8f9805daca546b');
  assert.notEqual(hash(13, 13, 10), hash(13, 10));
  assert.equal(hash(239, 187, 191, 120), '84144a41283d6dc344addf4e83189d83fdd656439675abf54e6f44ccb73b4eb6');
  assert.equal(hash(120), '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881');
  assert.equal(hash(), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('repo atlas: atlasHash never throws (#319 AC4)', () => {
  for (const x of [null, [null], 'ab', [97, 98]]) assert.equal(atlasHash(x), null, JSON.stringify(x));
  assert.equal(atlasHash(Buffer.from([97, 10, 98])), '7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78');
});

test('repo atlas: buildAtlas gives the sorted, versioned atlas and its JSON text, the same every time (#319 AC5)', () => {
  const result = buildAtlas(FIX, DEFAULT_CONFIG);
  assert.deepEqual(result, { atlas: FIX_ATLAS, text: FIX_TEXT, withheld: [], reason: null });
  for (const e of result.atlas.entries) {
    assert.deepEqual(Object.keys(e), ['path', 'sha256', 'bytes', 'purpose', 'names', 'withheld']);
    for (const n of e.names || []) assert.deepEqual(Object.keys(n), ['name', 'line', 'exported', 'callers']);
  }
  assert.ok(!result.text.includes(ATLAS_CR));
  assert.equal(buildAtlas(FIX, DEFAULT_CONFIG).text, result.text);
  assert.equal(buildAtlas({ files: FIX_FILES, sources: [...FIX.sources].reverse() }, DEFAULT_CONFIG).text, result.text);
});

test('repo atlas: CR LF sources give the same atlas, and only JS and TS paths are read (#319 AC6)', () => {
  const sources = Object.entries(FIX_SRC).map(([path, text]) => atlasSource(path, crlf(text)));
  assert.equal(buildAtlas({ files: FIX_FILES, sources }, DEFAULT_CONFIG).text, FIX_TEXT);
  const upper = atlasOf([atlasSource('A.MJS', lf('// Upper case.', 'export const a = 1;'))]);
  assert.deepEqual([entryOf(upper, 'A.MJS').purpose, entryOf(upper, 'A.MJS').names], [null, null]);
  const bom = atlasOf([{ path: 'src/b.mjs', bytes: new Uint8Array([239, 187, 191, ...utf8(lf('// Marked.', 'export const b = 1;'))]) }]);
  assert.deepEqual([entryOf(bom, 'src/b.mjs').purpose, entryOf(bom, 'src/b.mjs').names], ['Marked.', [name('b', 2, true)]]);
});

test('repo atlas: a caller uses the name and holds a relative specifier that resolves to its module (#319 AC7)', () => {
  // src/other.mjs uses `add` but imports nothing: whole-token use alone would list it.
  assert.deepEqual(atlasName(buildAtlas(FIX, DEFAULT_CONFIG), 'src/m.mjs', 'add').callers, ['src/use.mjs']);
  assert.deepEqual(atlasName(buildAtlas(FIX, DEFAULT_CONFIG), 'src/m.mjs', 'hidden').callers, []);
});

test('repo atlas: the use and specifier rules (#319 AC8)', () => {
  const result = atlasOf([
    atlasSource('lib/m.mjs', lf('export function add() {}')),
    atlasSource('lib/dir/index.mjs', lf('export const deep = 1;')),
    atlasSource('index.mjs', lf('export const top = 1;')),
    atlasSource('lib/a.mjs', lf("import './m';", 'x.add();')),
    atlasSource('lib/b.mjs', lf("import './m';", 'xadd(); add_1;')),
    atlasSource('lib/c.mjs', lf("import './m';", 'f(...add);')),
    atlasSource('lib/d.mjs', lf("import './m';", 'function add() {}')),
    atlasSource('app/e.mjs', lf("import { add } from '../lib/m.mjs';")),
    atlasSource('lib/f.mjs', lf("import { deep } from './dir';")),
    atlasSource('lib/g.mjs', lf("import { add } from '../../m.mjs';")),
    atlasSource('lib/h.mjs', lf("import { add } from 'lib/m.mjs';")),
    atlasSource('lib/i.mjs', lf("import { deep } from './dir/';")),
    atlasSource('lib/j.mjs', lf('const s = "a\'./m\'";', 'add;')),
    atlasSource('lib/k.mjs', lf("import { top } from '../';")),
  ]);
  const callers = (path: string, n: string) => atlasName(result, path, n).callers;
  assert.deepEqual(callers('lib/m.mjs', 'add'), ['app/e.mjs', 'lib/c.mjs', 'lib/j.mjs']);
  assert.deepEqual(callers('lib/dir/index.mjs', 'deep'), ['lib/f.mjs', 'lib/i.mjs']);
  assert.deepEqual(callers('index.mjs', 'top'), []);
  assert.deepEqual(callers('lib/d.mjs', 'add'), []);
});

test('repo atlas: names are the column-0 heads, each once, exported by its head or an export list (#319 AC9)', () => {
  const names = (text: string) => entryOf(atlasOf([atlasSource('src/n.mjs', text)]), 'src/n.mjs').names;
  assert.deepEqual(names(lf('let x = 1;', 'export class K {}', 'let x = 2;', 'obj.y = 3;', 'export {', '  x as z,', '};')), [name('x', 1, true), name('K', 2, true)]);
  assert.deepEqual(names(lf('const a = 1;', 'const b = 2;', 'export {', 'export {', 'a };', 'export { b };')), [name('a', 1, false), name('b', 2, true)]);
  assert.deepEqual(names(lf('const a = 1;', 'export {', 'a,')), [name('a', 1, true)]);
  assert.deepEqual(names(lf('const a = 1;', 'export const b = 2;')), [name('a', 1, false), name('b', 2, true)]);
  assert.deepEqual(names(lf('call();')), []);
});

test('repo atlas: the purpose is the first sentence of the opening comment (#319 AC10)', () => {
  const purpose = (text: string) => entryOf(atlasOf([atlasSource('src/p.mjs', text)]), 'src/p.mjs').purpose;
  const rows: [string, string | null][] = [
    [lf('// Use e.g. this.'), 'Use e.g.'],
    [lf('//// Spans', '// two lines? Yes.'), 'Spans two lines?'],
    [lf('/* No end'), null],
    [lf('const a = 1; // Late.'), null],
    [lf('//'), null],
    [lf('// v1.2 is here'), 'v1.2 is here'],
    [lf('  /* Indented. */'), 'Indented.'],
    [lf(String.fromCharCode(160) + '// Hi.'), 'Hi.'],
    [lf('// One' + ATLAS_CR + 'two. Three.'), 'One two.'],
    [lf('// ' + 'a'.repeat(250)), `${'a'.repeat(200)} ...`],
  ];
  for (const [text, want] of rows) assert.equal(purpose(text), want, JSON.stringify(text));
});

test('repo atlas: a file whose atlas text holds a likely secret keeps only the rule names and calls nothing (#319 AC11)', () => {
  const result = buildAtlas(fixWith(K_SOURCE()), DEFAULT_CONFIG);
  const rules = ['aws-access-key', 'github-token'];
  assert.deepEqual(entryOf(result, 'src/k.mjs'), { path: 'src/k.mjs', sha256: entryOf(result, 'src/k.mjs').sha256, bytes: entryOf(result, 'src/k.mjs').bytes, purpose: null, names: null, withheld: rules });
  assert.deepEqual(result.withheld, [{ path: 'src/k.mjs', rules }]);
  assert.deepEqual(atlasName(result, 'src/m.mjs', 'add').callers, ['src/use.mjs']);
  for (const secret of [ATLAS_GHP, ATLAS_AKIA]) assert.ok(holdsNoPiece(textOf(result), secret));
});

test('repo atlas: files that are not JS or TS get a path, hash and size, and are never scanned (#319 AC12)', () => {
  const blob = { path: 'data/blob.bin', bytes: new Uint8Array([255, 0, 13, 10]) };
  const result = buildAtlas(fixWith(blob, atlasSource('cfg/k.json', ATLAS_GHP)), DEFAULT_CONFIG);
  assert.deepEqual(entryOf(result, 'data/blob.bin'), { path: 'data/blob.bin', sha256: atlasHash(blob.bytes), bytes: 3, purpose: null, names: null, withheld: null });
  assert.equal(entryOf(result, 'cfg/k.json').withheld, null);
  assert.deepEqual(result.withheld, []);
  assert.ok(!textOf(result).includes(ATLAS_GHP));
});

test('repo atlas: buildAtlas never throws and skips sources it cannot read (#319 AC13)', () => {
  assert.deepEqual(untyped(buildAtlas, null), EMPTY_BUILD);
  assert.deepEqual(untyped(buildAtlas, [null]), EMPTY_BUILD);
  assert.deepEqual(untyped(buildAtlas, { files: 'x', sources: [] }), EMPTY_BUILD);
  assert.deepEqual(buildAtlas(FIX, null).atlas, FIX_ATLAS);
  assert.deepEqual(buildAtlas(FIX, [null]).atlas, FIX_ATLAS);
  const bad = { files: FIX_FILES, sources: [null, { path: 'src/m.mjs', bytes: 'text' }, ...FIX.sources, atlasSource('src/m.mjs', lf('export const later = 1;'))] };
  assert.equal(buildAtlas(bad, DEFAULT_CONFIG).text, FIX_TEXT);
  assert.deepEqual(atlasIn(buildAtlas({ files: FIX_FILES, sources: FIX.sources.filter((s) => s.path !== 'README.md') }, DEFAULT_CONFIG)).entries.map((e) => e.path), FIX_PATHS.slice(1));
  const throwing = { files: ['a.mjs'], get sources() { throw new Error('boom'); } };
  assert.deepEqual(buildAtlas(throwing, DEFAULT_CONFIG), { atlas: null, text: null, withheld: [], reason: 'error' });
});

test('repo atlas: atlasStaleness lists stale, missing and gone paths (#319 AC15)', () => {
  const unchanged = FIX_ATLAS.entries.map(({ path, sha256 }) => ({ path, sha256 }));
  const current = [
    ...unchanged.filter((e) => e.path !== 'src/other.mjs').map((e) => (['src/use.mjs', 'src/lib.js'].includes(e.path) ? { path: e.path, sha256: hashOf('changed') } : e)),
    { path: 'src/n.mjs', sha256: hashOf('n') }, { path: 'src/b.mjs', sha256: hashOf('n') }, { path: 'src/m.mjs', sha256: hashOf('later') },
  ];
  assert.deepEqual(atlasStaleness(FIX_ATLAS, current), { readable: true, stale: ['src/lib.js', 'src/use.mjs'], missing: ['src/b.mjs', 'src/n.mjs'], gone: ['src/other.mjs'] });
  assert.deepEqual(atlasStaleness(FIX_ATLAS, unchanged), { readable: true, stale: [], missing: [], gone: [] });
});

test('repo atlas: atlasStaleness never throws and reads an unreadable atlas as empty (#319 AC16)', () => {
  const none = { readable: false, stale: [], missing: [], gone: [] };
  assert.deepEqual(atlasStaleness(null, null), none);
  assert.deepEqual(atlasStaleness([null], [null]), none);
  const unchanged = FIX_ATLAS.entries.map(({ path, sha256 }) => ({ path, sha256 }));
  for (const stored of [{ version: 2, entries: FIX_ATLAS.entries }, { version: '1', entries: [] }, { version: 1, entries: {} }, 'x', null]) {
    assert.deepEqual(atlasStaleness(stored, unchanged), { readable: false, stale: [], missing: FIX_PATHS, gone: [] }, JSON.stringify(stored));
  }
  const upper = { version: 1, entries: [{ path: 'README.md', sha256: 'ABC' }, ...FIX_ATLAS.entries.slice(1)] };
  assert.deepEqual(atlasStaleness(upper, unchanged), { readable: true, stale: [], missing: ['README.md'], gone: [] });
});

// ---------------------------------------------------------------- incremental repo atlas (#321)

// The edit cases: each one's before and after tree.
const ATLAS_CASES: Record<string, [AtlasTree, AtlasTree]> = {
  'A unchanged': [FIX, FIX],
  'B deleted': [FIX, atlasDrop(FIX, 'src/use.mjs')],
  'C changed caller': [FIX, atlasSwap(FIX, atlasSource('src/other.mjs', lf("import { add } from './m.mjs';", 'export const total = add(1, 2);')))],
  'D gained export': [fixWith(ATLAS_LATER, ATLAS_NEAR), atlasSwap(fixWith(ATLAS_LATER, ATLAS_NEAR), ATLAS_M_SUB)],
  'E lost export': [FIX, atlasSwap(FIX, atlasSource('src/m.mjs', FIX_SRC['src/m.mjs'].replace('export const run', 'const run')))],
  'F new file': [FIX, fixWith(atlasSource('src/new.mjs', lf("import { add } from './m.mjs';", 'add();')))],
  'G became withheld': [FIX, atlasSwap(FIX, atlasSource('src/use.mjs', lf('// Token ' + ATLAS_GHP + ' here.') + FIX_SRC['src/use.mjs']))],
  'H no longer withheld': [atlasSwap(FIX, ATLAS_LIB_SECRET), FIX],
  'I re-saved with CR LF': [FIX, atlasSwap(FIX, atlasSource('src/use.mjs', crlf(FIX_SRC['src/use.mjs'])))],
};
const atlasCase = (label: string) => { const c = ATLAS_CASES[label]; assert.ok(c); return atlasRefreshed(...c); };
/** The name `n` of the entry at `path` in a refresh result. */
function atlasName(r: AtlasBuild, path: string, n: string): AtlasName {
  const names = entryOf(r, path).names;
  assert.ok(names);
  const x = names.find((y) => y.name === n);
  assert.ok(x, `${path} names ${n}`);
  return x;
}

test('repo atlas: refreshAtlas gives byte for byte what buildAtlas gives, both ways (#321 AC1)', () => {
  for (const [label, [before, after]] of Object.entries(ATLAS_CASES)) {
    for (const [from, to] of [[before, after], [after, before]]) {
      const r = atlasRefreshed(from, to);
      const full = buildAtlas(to, DEFAULT_CONFIG);
      assert.equal(r.text, full.text, label);
      assert.deepEqual(r.withheld, full.withheld, label);
      assert.equal(r.reason, null, label);
      assert.deepEqual(r.atlas, JSON.parse(textOf(r)), label);
    }
  }
  assert.deepEqual(atlasCase('G became withheld').withheld, [{ path: 'src/use.mjs', rules: ['github-token'] }]);
});

test('repo atlas: refreshAtlas counts reused, rebuilt, dropped and relinked entries (#321 AC2)', () => {
  const expected = {
    'A unchanged': [5, 0, 0, 0],
    'B deleted': [4, 0, 1, 0],
    'C changed caller': [4, 1, 0, 0],
    'D gained export': [6, 1, 0, 1],
    'E lost export': [4, 1, 0, 0],
    'F new file': [5, 1, 0, 0],
    'G became withheld': [4, 1, 0, 0],
    'H no longer withheld': [4, 1, 0, 1],
    'I re-saved with CR LF': [5, 0, 0, 0],
  };
  for (const [label, counts] of Object.entries(expected)) assert.deepEqual(atlasCounts(atlasCase(label)), ['incremental', ...counts], label);
});

test('repo atlas: refreshAtlas copies an unchanged entry without reading it, and changes neither argument (#321 AC3)', () => {
  const kept = refreshAtlas(atlasEdited('src/lib.js', (e) => { e.purpose = 'Kept from the stored atlas.'; }), FIX, DEFAULT_CONFIG);
  assert.deepEqual(atlasCounts(kept), ['incremental', 5, 0, 0, 0]);
  assert.equal(entryOf(kept, 'src/lib.js').purpose, 'Kept from the stored atlas.');
  for (const [label, [before, after]] of Object.entries(ATLAS_CASES)) {
    for (const [from, to] of [[before, after], [after, before]]) {
      const previous = buildAtlas(from, DEFAULT_CONFIG).atlas;
      const [previousCopy, inputCopy] = [structuredClone(previous), structuredClone(to)];
      refreshAtlas(previous, to, DEFAULT_CONFIG);
      assert.deepEqual(previous, previousCopy, label);
      assert.deepEqual(to, inputCopy, label);
    }
  }
});

test('repo atlas: refreshAtlas carries, scrubs and relinks callers (#321 AC4)', () => {
  const deleted = atlasCase('B deleted');
  for (const [path, n] of [['src/lib.js', 'legacy'], ['src/m.mjs', 'add'], ['src/m.mjs', 'run']] as const) assert.deepEqual(atlasName(deleted, path, n).callers, [], n);
  const gained = atlasCase('D gained export');
  assert.deepEqual(atlasName(gained, 'src/m.mjs', 'sub').callers, ['src/later.mjs']);
  assert.deepEqual(atlasName(gained, 'src/m.mjs', 'add').callers, ['src/near.mjs', 'src/use.mjs']);
  assert.deepEqual(atlasName(atlasCase('E lost export'), 'src/m.mjs', 'run'), name('run', 5, false));
  const withheld = atlasCase('G became withheld');
  for (const [path, n] of [['src/lib.js', 'legacy'], ['src/m.mjs', 'add'], ['src/m.mjs', 'run']] as const) assert.deepEqual(atlasName(withheld, path, n).callers, [], n);
  const tampered = atlasEdited('src/lib.js', (e) => { nameAt(e, 0).callers = ['src/use.mjs', 'src/gone.mjs', 'src/lib.js', 'src/use.mjs']; });
  const r = refreshAtlas(tampered, FIX, DEFAULT_CONFIG);
  assert.equal(r.text, FIX_TEXT);
  assert.deepEqual(atlasCounts(r), ['incremental', 5, 0, 0, 0]);
});

test('repo atlas: a stored entry that fails the shape check is rebuilt alone (#321 AC5)', () => {
  const m = (edit: (e: Fields) => void) => atlasEdited('src/m.mjs', edit);
  const rows: [unknown, number[]][] = [
    [m((e) => { assert.ok(typeof e.sha256 === 'string'); e.sha256 = e.sha256.toUpperCase(); }), [4, 1, 0, 2]],
    [m((e) => { e.bytes = -1; }), [4, 1, 0, 2]],
    [m((e) => { e.bytes = 1.5; }), [4, 1, 0, 2]],
    [m((e) => { e.purpose = 5; }), [4, 1, 0, 2]],
    [m((e) => { e.names = 'x'; }), [4, 1, 0, 2]],
    [m((e) => { e.names = [null]; }), [4, 1, 0, 2]],
    [m((e) => { e.names = null; }), [4, 1, 0, 2]],
    [m((e) => { e.withheld = []; }), [4, 1, 0, 2]],
    [m((e) => { nameAt(e, 0).name = 'a-b'; }), [4, 1, 0, 2]],
    [m((e) => { nameAt(e, 0).line = '2'; }), [4, 1, 0, 2]],
    [m((e) => { nameAt(e, 0).line = 0; }), [4, 1, 0, 2]],
    [m((e) => { nameAt(e, 0).exported = 'yes'; }), [4, 1, 0, 2]],
    [m((e) => { nameAt(e, 0).callers = 'src/use.mjs'; }), [4, 1, 0, 2]],
    [m((e) => { nameAt(e, 0).callers = [7]; }), [4, 1, 0, 2]],
    [m((e) => { nameAt(e, 1).callers = ['src/use.mjs']; }), [4, 1, 0, 2]],
    [atlasEdited('README.md', (e) => { e.names = []; }), [4, 1, 0, 0]],
    [atlasEdited('README.md', (e) => { e.purpose = 'x'; }), [4, 1, 0, 0]],
    [{ version: 1, entries: [null, ...FIX_ATLAS.entries] }, [5, 0, 0, 0]],
    [{ version: 1, entries: [...FIX_ATLAS.entries, { ...FIX_ATLAS.entries[2], purpose: 'Second copy.' }] }, [5, 0, 0, 0]],
    [{ version: 1, entries: [{ ...FIX_ATLAS.entries[2], bytes: -1 }, ...FIX_ATLAS.entries] }, [4, 1, 0, 2]],
    [{ version: 1, entries: [...FIX_ATLAS.entries, { path: 'src/old.mjs', sha256: 'bad' }] }, [5, 0, 1, 0]],
    [{ version: 1, entries: [null] }, [0, 5, 0, 0]],
  ];
  for (const [previous, counts] of rows) {
    const r = refreshAtlas(previous, FIX, DEFAULT_CONFIG);
    assert.equal(r.text, FIX_TEXT, JSON.stringify(previous));
    assert.deepEqual(atlasCounts(r), ['incremental', ...counts], JSON.stringify(previous));
  }
});

test('repo atlas: an unchanged file is re-read only when a run of its bytes is a gained name (#321 AC6)', () => {
  const rows: [string, number, string[]][] = [
    ['sub' + String.fromCharCode(0xa0) + ';', 1, ['src/later.mjs']],
    ['x' + ATLAS_CR + 'sub;', 1, ['src/later.mjs']],
    ['é' + 'sub;', 1, ['src/later.mjs']],
    ['xsub;', 0, []],
    ['$sub;', 0, []],
    ['subtract;', 0, []],
    ['subtract(sub);', 1, ['src/later.mjs']],
    ['m.sub;', 1, []],
  ];
  for (const [line, relinked, callers] of rows) {
    const before = fixWith(atlasLater(line));
    const after = atlasSwap(before, ATLAS_M_SUB);
    const r = atlasRefreshed(before, after);
    assert.equal(r.text, buildAtlas(after, DEFAULT_CONFIG).text, line);
    assert.equal(r.relinked, relinked, line);
    assert.deepEqual(atlasName(r, 'src/m.mjs', 'sub').callers, callers, line);
  }
  // The rejected substring test would also re-read src/near.mjs, which holds sub inside subtract.
  assert.equal(atlasCase('D gained export').relinked, 1);
});

test('repo atlas: refreshAtlas builds in full when there is no atlas or it cannot be read (#321 AC7)', () => {
  const full = (why: string) => ({ ...buildAtlas(FIX, DEFAULT_CONFIG), mode: 'full', why, reused: 0, rebuilt: 5, dropped: 0, relinked: 0 });
  assert.deepEqual(refreshAtlas(undefined, FIX, DEFAULT_CONFIG), full('no-atlas'));
  const unreadable = [null, [null], 'x', { version: 2, entries: FIX_ATLAS.entries }, { version: '1', entries: [] }, { version: 1, entries: {} }];
  for (const previous of unreadable) assert.deepEqual(refreshAtlas(previous, FIX, DEFAULT_CONFIG), full('unreadable'), JSON.stringify(previous));
});

test('repo atlas: refreshAtlas never throws (#321 AC8)', () => {
  const zero = { reused: 0, rebuilt: 0, dropped: 0, relinked: 0 };
  const argSets: [unknown, unknown, unknown][] = [[null, null, null], [[null], [null], [null]]];
  for (const args of argSets) {
    assert.deepEqual(refreshAtlas(...args), { ...EMPTY_BUILD, mode: 'full', why: 'unreadable', ...zero });
  }
  for (const input of [null, [null]]) {
    assert.deepEqual(refreshAtlas(FIX_ATLAS, input, DEFAULT_CONFIG), { ...EMPTY_BUILD, mode: 'incremental', why: null, ...zero, dropped: 5 });
  }
  for (const cfg of [null, [null]]) {
    const r = refreshAtlas(FIX_ATLAS, FIX, cfg);
    assert.equal(r.text, FIX_TEXT);
    assert.deepEqual(atlasCounts(r), ['incremental', 5, 0, 0, 0]);
  }
  const boom = () => { throw new Error('boom'); };
  const failing = { files: ['a.mjs'], get sources() { return boom(); } };
  const error = (why: string) => ({ atlas: null, text: null, withheld: [], reason: 'error', mode: 'full', why, ...zero });
  assert.deepEqual(refreshAtlas({ version: 1, get entries() { return boom(); } }, FIX, DEFAULT_CONFIG), error('error'));
  assert.deepEqual(refreshAtlas({ version: 1, entries: [{ get path() { return boom(); } }] }, FIX, DEFAULT_CONFIG), error('error'));
  assert.deepEqual(refreshAtlas(FIX_ATLAS, failing, DEFAULT_CONFIG), error('error'));
  assert.deepEqual(refreshAtlas(undefined, failing, DEFAULT_CONFIG), error('no-atlas'));
  assert.deepEqual(refreshAtlas(null, failing, DEFAULT_CONFIG), error('unreadable'));
});
