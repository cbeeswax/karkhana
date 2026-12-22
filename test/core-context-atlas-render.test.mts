// Tests of the atlas renderer and its job delivery, in factory/lib/core/context/atlas-render.mts (split from core-context.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  atlasLimit,
  jobAtlas,
  jobAtlasNote,
  renderAtlas,
} from '../factory/lib/core.mts';
import { lf } from './context-pack-fixtures.mts';
import {
  ATLAS_LF,
  MALFORMED,
  hashOf,
} from './core-shared.mts';
import { textOf, ATLAS_GHP, holdsNoPiece, FIX_ATLAS, PROSE_TOKEN } from './core-context-fixtures.mts';

const ATLAS_HEADER = (cap = 'Size cap: 40000 bytes (`atlas.maxBytes`).') => ['# Repo atlas', '',
  "Built by `job.mjs atlas` from the main checkout's tracked files. Each module lists its top-level names that are exported and the files that import and use them; open the file for anything else.",
  '', cap];
const RENDER_SRC_M = ['## src/m.mjs', '', 'Math helpers for the demo.', '- `add` (line 2): src/use.mjs', '- `shared` (line 4): no callers found', '- `run` (line 5): src/use.mjs'];
const RENDER_SRC_USE = ['## src/use.mjs', '', '- `main` (line 3): no callers found'];
const RENDER = lf(...ATLAS_HEADER(), '', '## src/lib.js', '', 'Old helpers!', '- `legacy` (line 6): src/use.mjs', '', ...RENDER_SRC_M, '',
  '## src/other.mjs', '', '- `total` (line 1): no callers found', '', ...RENDER_SRC_USE, '', '## Other files', '', '- README.md (13 bytes)');
const RENDER_MALFORMED = lf(...ATLAS_HEADER(), '', '## src/p.mjs', '', 'Two lines.', '- `a`: no callers found', '- `e` (line 4): src/q.mjs, src/r.mjs',
  '- `f`: no callers found', '', '## src/w.mjs', '', "The secrets scan withheld this file's text (github-token).", '', '## src/v.mjs', '', 'No exported names.',
  '', '## Other files', '', '- data.bin');
const WITHHELD_ATLAS = { version: 1, entries: [{ path: 'src/k.mjs', sha256: hashOf('k'), bytes: 10, purpose: null, names: null, withheld: ['aws-access-key', 'github-token'] }] };
const SEVEN_ATLAS = { version: 1, entries: [{ path: 'src/x.mjs', sha256: hashOf('x'), bytes: 20, purpose: null,
  names: [{ name: 'x', line: 1, exported: true, callers: ['c1.mjs', 'c2.mjs', 'c3.mjs', 'c4.mjs', 'c5.mjs', 'c6.mjs', 'c7.mjs'] }], withheld: null }] };

test('repo atlas: atlas.maxBytes defaults to 40000 after contextPack, and atlasLimit reads it (#319 AC17)', () => {
  assert.deepEqual(DEFAULT_CONFIG.atlas, { maxBytes: 40000 });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('contextPack') + 1], 'atlas');
  assert.equal(atlasLimit(DEFAULT_CONFIG), 40000);
  assert.equal(atlasLimit({ atlas: { maxBytes: 12 } }), 12);
});

test('repo atlas: atlasLimit never throws (#319 AC17a)', () => {
  assert.equal(atlasLimit({ atlas: { maxBytes: 0 } }), 0);
  assert.equal(atlasLimit({ atlas: { maxBytes: 500 } }), 500);
  for (const maxBytes of ['500', -1, 1.5, null]) assert.equal(atlasLimit({ atlas: { maxBytes } }), 40000, String(maxBytes));
  for (const c of [null, [null], { atlas: [null] }]) assert.equal(atlasLimit(c), 40000, JSON.stringify(c));
});

test('repo atlas: renderAtlas renders each kind of entry and reads every field it cannot use as absent (#319 AC18)', () => {
  assert.deepEqual(renderAtlas(FIX_ATLAS, DEFAULT_CONFIG), { text: RENDER, reason: null, secrets: [], dropped: [], limit: 40000 });
  assert.deepEqual(renderAtlas(MALFORMED, DEFAULT_CONFIG), { text: RENDER_MALFORMED, reason: null, secrets: [], dropped: [], limit: 40000 });
});

test('repo atlas: the cap counts the header and kept entries, greedily and inclusively (#319 AC19)', () => {
  const at = (maxBytes: number) => renderAtlas(FIX_ATLAS, { atlas: { maxBytes } });
  const kept = at(435);
  assert.deepEqual(kept.dropped, ['src/m.mjs']);
  assert.ok(textOf(kept).endsWith(lf('## Left out', '', 'The size cap left these out; open them in the checkout:', '', '- src/m.mjs')));
  assert.equal(Buffer.byteLength(textOf(kept), 'utf8'), 543);
  assert.equal(Buffer.byteLength(ATLAS_HEADER('Size cap: 435 bytes (`atlas.maxBytes`).').join(ATLAS_LF), 'utf8'), 248);
  assert.deepEqual(at(434).dropped, ['src/m.mjs', 'src/use.mjs']);
});

test('repo atlas: options.paths sets the render order and lists paths the atlas does not hold (#319 AC20)', () => {
  const LF_PATH = 'x' + ATLAS_LF;
  const picked = renderAtlas(FIX_ATLAS, DEFAULT_CONFIG, { paths: ['src/use.mjs', 'nope.mjs', 'src/m.mjs', 'src/use.mjs', 7, LF_PATH] });
  assert.equal(picked.text, lf(...ATLAS_HEADER(), '', ...RENDER_SRC_USE, '', ...RENDER_SRC_M, '', '## Not in the atlas', '', '- nope.mjs'));
  const empty = lf(...ATLAS_HEADER(), '', 'No entries.');
  assert.equal(renderAtlas({ version: 1, entries: [] }, DEFAULT_CONFIG).text, empty);
  assert.equal(renderAtlas(FIX_ATLAS, DEFAULT_CONFIG, { paths: [] }).text, empty);
  assert.equal(renderAtlas(FIX_ATLAS, DEFAULT_CONFIG, { paths: ['nope.mjs'] }).text, lf(...ATLAS_HEADER(), '', 'No entries.', '', '## Not in the atlas', '', '- nope.mjs'));
  for (const options of [null, [null], { paths: 'src/m.mjs' }]) assert.equal(renderAtlas(FIX_ATLAS, DEFAULT_CONFIG, options).text, RENDER, JSON.stringify(options));
});

test('repo atlas: renderAtlas never throws (#319 AC21)', () => {
  const unreadable = { text: null, reason: 'unreadable', secrets: [], dropped: [], limit: 40000 };
  assert.deepEqual(renderAtlas(null, null), unreadable);
  assert.deepEqual(renderAtlas([null], [null]), unreadable);
  assert.deepEqual(renderAtlas(null, { atlas: { maxBytes: 500 } }), { ...unreadable, limit: 500 });
  const throwing = { version: 1, entries: [{ get path() { throw new Error('boom'); } }] };
  assert.deepEqual(renderAtlas(throwing, DEFAULT_CONFIG), { text: null, reason: 'error', secrets: [], dropped: [], limit: null });
  const defaulted = textOf(renderAtlas(FIX_ATLAS, { atlas: { maxBytes: 'x' } }));
  assert.ok(defaulted.includes(`${ATLAS_LF}Size cap: 40000 bytes (the default: \`atlas.maxBytes\` is not a whole number of 0 or more).${ATLAS_LF}`));
  assert.equal(renderAtlas(WITHHELD_ATLAS, DEFAULT_CONFIG).text, lf(...ATLAS_HEADER(), '', '## src/k.mjs', '', "The secrets scan withheld this file's text (aws-access-key, github-token)."));
  assert.equal(renderAtlas(SEVEN_ATLAS, DEFAULT_CONFIG).text, lf(...ATLAS_HEADER(), '', '## src/x.mjs', '', '- `x` (line 1): c1.mjs, c2.mjs, c3.mjs, c4.mjs, c5.mjs, and 2 more'));
});

test('repo atlas: a cap of 0 turns the renderer off before the atlas is read (#319 AC22)', () => {
  const off = { text: null, reason: 'off', secrets: [], dropped: [], limit: 0 };
  for (const atlas of [FIX_ATLAS, null, 'x']) assert.deepEqual(renderAtlas(atlas, { atlas: { maxBytes: 0 } }), off);
});

test('repo atlas: the renderer withholds a text the secrets scan flags, naming rule and entry only (#319 AC23)', () => {
  const leaky = { ...FIX_ATLAS, entries: FIX_ATLAS.entries.map((e) => (e.path === 'src/m.mjs' ? { ...e, purpose: 'Key ' + ATLAS_GHP + '.' } : e)) };
  const result = renderAtlas(leaky, DEFAULT_CONFIG);
  assert.deepEqual(result, { text: null, reason: 'secret', secrets: [{ rule: 'github-token', path: 'src/m.mjs' }], dropped: [], limit: 40000 });
  assert.ok(holdsNoPiece(JSON.stringify(result), ATLAS_GHP));
});

// ---------------------------------------------------------------- repo atlas delivery (#322)

const JA_HASH = (c: string) => c.repeat(64);
const JA_ENTRY = (path: string, sha256: string) => ({ path, sha256, bytes: 10, purpose: null, names: [{ name: 'x', line: 1, exported: true, callers: [] }] });
const JA_STORED = { version: 1, entries: [JA_ENTRY('src/a.mjs', JA_HASH('a')), JA_ENTRY('src/b.mjs', JA_HASH('b')), JA_ENTRY('src/c.mjs', JA_HASH('c')), JA_ENTRY('src/d.mjs', JA_HASH('d'))] };
// src/a.mjs and src/b.mjs unchanged, src/c.mjs changed, src/d.mjs gone, src/n.mjs new.
const JA_CURRENT = [
  { path: 'src/a.mjs', sha256: JA_HASH('a') },
  { path: 'src/b.mjs', sha256: JA_HASH('b') },
  { path: 'src/c.mjs', sha256: JA_HASH('e') },
  { path: 'src/n.mjs', sha256: JA_HASH('f') },
];
const JA_INTRO = "These files are different in this job's worktree, or gone from it, so their atlas entries are left out. Open them in the worktree:";
const JA_ENTRY_LINES = (p: string) => [`## ${p}`, '', '- `x` (line 1): no callers found'];
const JA_CHANGED = ['## Changed since the atlas was built', '', JA_INTRO, ''];
const JA_T2 = lf(...ATLAS_HEADER('Size cap: 300 bytes (`atlas.maxBytes`).'), '', ...JA_ENTRY_LINES('src/a.mjs'), '', '## Not in the atlas', '', '- src/n.mjs', '',
  ...JA_CHANGED, '- src/c.mjs', '- src/d.mjs', '', '## Left out', '', 'The size cap left these out; open them in the checkout:', '', '- src/b.mjs');
const JA_T4 = lf(...ATLAS_HEADER(), '', ...JA_ENTRY_LINES('src/a.mjs'), '', ...JA_ENTRY_LINES('src/b.mjs'), '', '## Not in the atlas', '', '- src/n.mjs', '',
  ...JA_CHANGED, '- src/c.mjs', '- src/d.mjs');
const JA_LISTS = { stale: ['src/c.mjs'], gone: ['src/d.mjs'], missing: ['src/n.mjs'] };
const JA_RESULT = { text: JA_T4, reason: null, ...JA_LISTS, dropped: [], secrets: [], limit: 40000 };
const jaNothing = (reason: string, limit: number | null) => ({ text: null, reason, stale: [], gone: [], missing: [], dropped: [], secrets: [], limit });
/** JA_STORED with the entry at `path` given `purpose`. */
const jaWithPurpose = (path: string, purpose: string) => ({ ...JA_STORED, entries: JA_STORED.entries.map((e) => (e.path === path ? { ...e, purpose } : e)) });

test('repo atlas delivery: renderAtlas without a changed array gives today\'s bytes (#322 AC1)', () => {
  const plain = renderAtlas(JA_STORED, DEFAULT_CONFIG);
  for (const options of [{ changed: [] }, { changed: 'src/a.mjs' }, { changed: null }]) {
    assert.deepEqual(renderAtlas(JA_STORED, DEFAULT_CONFIG, options), plain, JSON.stringify(options));
  }
});

test('repo atlas delivery: renderAtlas lists changed paths in their own section, outside the cap (#322 AC2)', () => {
  const options = { paths: ['src/a.mjs', 'src/b.mjs', 'src/c.mjs', 'src/n.mjs'], changed: ['src/c.mjs', 'src/d.mjs', 'src/c.mjs', 7, ''] };
  assert.deepEqual(renderAtlas(JA_STORED, { atlas: { maxBytes: 300 } }, options), { text: JA_T2, reason: null, secrets: [], dropped: ['src/b.mjs'], limit: 300 });
  // The same cap without the option keeps src/a.mjs and drops src/b.mjs too: a changed entry uses none of it.
  assert.deepEqual(renderAtlas(JA_STORED, { atlas: { maxBytes: 300 } }, { paths: ['src/a.mjs', 'src/b.mjs'] }).dropped, ['src/b.mjs']);
  // Every entry changed: No entries. under the header, then the section.
  const all = JA_STORED.entries.map((e) => e.path);
  assert.equal(renderAtlas(JA_STORED, DEFAULT_CONFIG, { changed: all }).text, lf(...ATLAS_HEADER(), '', 'No entries.', '', ...JA_CHANGED, ...all.map((p) => `- ${p}`)));
});

test('repo atlas delivery: the secrets scan covers the Changed lines, and the option never throws (#322 AC3)', () => {
  const path = 'src/' + ATLAS_GHP + '.mjs';
  assert.deepEqual(renderAtlas(JA_STORED, DEFAULT_CONFIG, { changed: [path] }), { text: null, reason: 'secret', secrets: [{ rule: 'github-token', path }], dropped: [], limit: 40000 });
  const plain = renderAtlas(JA_STORED, DEFAULT_CONFIG);
  assert.deepEqual(renderAtlas(JA_STORED, DEFAULT_CONFIG, null), plain);
  assert.deepEqual(renderAtlas(JA_STORED, DEFAULT_CONFIG, { changed: [null] }), plain);
});

test('repo atlas delivery: jobAtlas shows only the entries whose hash matches the worktree (#322 AC4)', () => {
  assert.deepEqual(jobAtlas(JA_STORED, JA_CURRENT, DEFAULT_CONFIG), JA_RESULT);
  assert.deepEqual(jobAtlas(JA_STORED, JA_CURRENT), JA_RESULT);
});

test('repo atlas delivery: jobAtlas reasons, first that applies wins (#322 AC5)', () => {
  const off = { atlas: { maxBytes: 0 } };
  assert.deepEqual(jobAtlas(undefined, JA_CURRENT, off), jaNothing('off', 0));
  assert.deepEqual(jobAtlas(null, null, off), jaNothing('off', 0));
  assert.deepEqual(jobAtlas(undefined, JA_CURRENT, DEFAULT_CONFIG), jaNothing('absent', 40000));
  const error = jaNothing('error', null);
  assert.deepEqual(jobAtlas(() => 1, JA_CURRENT), error);
  assert.deepEqual(jobAtlas(null, [() => 1]), error);
  for (const [stored, current] of [[null, null], [[null], [null]], ['x', JA_CURRENT], [{ version: 2, entries: [] }, JA_CURRENT]]) {
    assert.deepEqual(jobAtlas(stored, current), jaNothing('unreadable', 40000), JSON.stringify(stored));
  }
  assert.deepEqual(jobAtlas(JA_STORED, null), error);
  const paths = JA_STORED.entries.map((e) => e.path);
  assert.deepEqual(jobAtlas(JA_STORED, [null]), {
    text: lf(...ATLAS_HEADER(), '', 'No entries.', '', ...JA_CHANGED, ...paths.map((p) => `- ${p}`)),
    reason: null, stale: [], gone: paths, missing: [], dropped: [], secrets: [], limit: 40000,
  });
  const defaulted = jobAtlas(JA_STORED, JA_CURRENT, null);
  const line = 'Size cap: 40000 bytes (the default: `atlas.maxBytes` is not a whole number of 0 or more).';
  assert.deepEqual(defaulted, { ...JA_RESULT, text: JA_T4.replace('Size cap: 40000 bytes (`atlas.maxBytes`).', line) });
  assert.equal(jobAtlas({ version: 1, entries: [] }, []).text, lf(...ATLAS_HEADER(), '', 'No entries.'));
});

test('repo atlas delivery: a secret in a shown entry withholds atlas.md, one in a left-out entry does not (#322 AC6)', () => {
  const shown = jobAtlas(jaWithPurpose('src/a.mjs', 'Key ' + ATLAS_GHP + '.'), JA_CURRENT, DEFAULT_CONFIG);
  assert.deepEqual(shown, { text: null, reason: 'secret', ...JA_LISTS, dropped: [], secrets: [{ rule: 'github-token', path: 'src/a.mjs' }], limit: 40000 });
  assert.ok(holdsNoPiece(JSON.stringify(shown), ATLAS_GHP));
  assert.deepEqual(jobAtlas(jaWithPurpose('src/c.mjs', 'Key ' + ATLAS_GHP + '.'), JA_CURRENT, DEFAULT_CONFIG), JA_RESULT);
});

test('repo atlas delivery: jobAtlas reads each argument once, through a structured clone (#322 AC7)', () => {
  let calls = 0;
  const once = { version: 1, get entries() { calls++; if (calls > 1) throw new Error('read twice'); return JA_STORED.entries; } };
  assert.deepEqual(jobAtlas(once, JA_CURRENT), JA_RESULT);
  const error = jaNothing('error', null);
  assert.deepEqual(jobAtlas({ version: 1, get entries() { throw new Error('x'); } }, JA_CURRENT), error);
  assert.deepEqual(jobAtlas(JA_STORED, [{ path: 'src/a.mjs', get sha256() { throw new Error('x'); } }]), error);
  assert.deepEqual(jobAtlas({ version: 1, entries: [{ ...JA_ENTRY('src/a.mjs', JA_HASH('a')), purpose: () => 1 }] }, JA_CURRENT), error);
});

test('repo atlas delivery: jobAtlas under a cap gives renderAtlas\'s Left out (#322 AC8)', () => {
  assert.deepEqual(jobAtlas(JA_STORED, JA_CURRENT, { atlas: { maxBytes: 300 } }), { text: JA_T2, reason: null, ...JA_LISTS, dropped: ['src/b.mjs'], secrets: [], limit: 300 });
});

test('repo atlas delivery: boundary probes of which stored entries are shown as current (#322 AC9)', () => {
  const entry = (sha256: string, path = 'src/a.mjs') => JA_ENTRY(path, sha256);
  const item = (sha256: string | null, path = 'src/a.mjs') => ({ path, sha256 });
  const CTRL = 'src/a' + String.fromCharCode(1) + '.mjs';
  const none = { stale: [], gone: [], missing: [] };
  // [probe, stored entries, current items, heading path or null for hold, lists]
  const rows: [string, unknown[], unknown[], string | null, { stale: string[]; gone: string[]; missing: string[] }][] = [
    ['S1 missing', [], [item(JA_HASH('a'))], null, { ...none, missing: ['src/a.mjs'] }],
    ['S1 twice a then b', [entry(JA_HASH('a')), entry(JA_HASH('b'))], [item(JA_HASH('a'))], 'src/a.mjs', none],
    ['S1 twice b then a', [entry(JA_HASH('b')), entry(JA_HASH('a'))], [item(JA_HASH('a'))], null, { ...none, stale: ['src/a.mjs'] }],
    ['S1 stray', [entry('a'.repeat(65))], [item(JA_HASH('a'))], null, { ...none, missing: ['src/a.mjs'] }],
    ['path any', [entry(JA_HASH('a'), 'lib/x.ts')], [item(JA_HASH('a'), 'lib/x.ts')], 'lib/x.ts', none],
    ['path control', [entry(JA_HASH('a'), CTRL)], [item(JA_HASH('a'), CTRL)], null, none],
    ['old any, now any', [entry(JA_HASH('c'))], [item(JA_HASH('c'))], 'src/a.mjs', none],
    ['S2 missing', [entry(JA_HASH('a'))], [], null, { ...none, gone: ['src/a.mjs'] }],
    ['S2 twice a then b', [entry(JA_HASH('a'))], [item(JA_HASH('a')), item(JA_HASH('b'))], 'src/a.mjs', none],
    ['S2 twice b then a', [entry(JA_HASH('a'))], [item(JA_HASH('b')), item(JA_HASH('a'))], null, { ...none, stale: ['src/a.mjs'] }],
    ['S2 stray', [entry(JA_HASH('a'))], [item(null)], null, { ...none, gone: ['src/a.mjs'] }],
    ['where same', [entry(JA_HASH('a'))], [item(JA_HASH('a'))], 'src/a.mjs', none],
    ['where trailing space', [entry(JA_HASH('a'))], [item(JA_HASH('a'), 'src/a.mjs ')], null, { ...none, gone: ['src/a.mjs'], missing: ['src/a.mjs '] }],
    ['where upper case', [entry(JA_HASH('a'))], [item(JA_HASH('a'), 'SRC/a.mjs')], null, { ...none, gone: ['src/a.mjs'], missing: ['SRC/a.mjs'] }],
    ['now same', [entry(JA_HASH('a'))], [item(JA_HASH('a'))], 'src/a.mjs', none],
    ['now one digit off', [entry(JA_HASH('a'))], [item('a'.repeat(63) + 'b')], null, { ...none, stale: ['src/a.mjs'] }],
    ['old upper case, now upper case', [entry('A'.repeat(64))], [item('A'.repeat(64))], null, none],
    ['path control stale', [entry(JA_HASH('a'), CTRL)], [item(JA_HASH('b'), CTRL)], null, { ...none, stale: [CTRL] }],
  ];
  for (const [probe, entries, current, shown, lists] of rows) {
    const result = jobAtlas({ version: 1, entries }, current, DEFAULT_CONFIG);
    const lines = textOf(result).split(ATLAS_LF);
    assert.deepEqual({ stale: result.stale, gone: result.gone, missing: result.missing }, lists, probe);
    if (shown) assert.ok(lines.includes(`## ${shown}`), probe);
    else assert.ok(!lines.includes('## src/a.mjs') && !lines.some((l) => l.startsWith('## ') && l.includes(CTRL)), probe);
  }
  const only = (entries: unknown[], current: unknown[]) => textOf(jobAtlas({ version: 1, entries }, current, DEFAULT_CONFIG));
  const bare = lf(...ATLAS_HEADER(), '', 'No entries.');
  assert.equal(only([entry('A'.repeat(64))], [item('A'.repeat(64))]), bare, 'old upper case: no other section');
  assert.equal(only([entry(JA_HASH('a'), CTRL)], [item(JA_HASH('b'), CTRL)]), bare, 'path control stale: no Changed section');
  assert.equal(only([entry(JA_HASH('a'), CTRL)], [item(JA_HASH('a'), CTRL)]), bare, 'path control: No entries.');
  assert.ok(only([entry('a'.repeat(65))], [item(JA_HASH('a'))]).endsWith(lf('## Not in the atlas', '', '- src/a.mjs')), 'S1 stray: listed under Not in the atlas');
  assert.ok(only([entry(JA_HASH('a'))], []).endsWith(lf(...JA_CHANGED, '- src/a.mjs')), 'S2 missing: listed under Changed');
});

test('repo atlas delivery: jobAtlasNote says why atlas.md is not there (#322 AC11)', () => {
  const why = (s: string) => `atlas.md not written: ${s}`;
  const failed = why('the atlas could not be checked against the worktree.');
  const found = (s: string) => why(`the secrets scan found ${s}.`);
  const secret = (secrets: unknown[]) => jobAtlasNote({ text: null, reason: 'secret', secrets });
  assert.equal(jobAtlasNote(JA_RESULT), '');
  assert.equal(jobAtlasNote({ text: 'x', reason: 'secret', secrets: [] }), '');
  assert.equal(jobAtlasNote(jaNothing('off', 0)), '');
  assert.equal(jobAtlasNote(jaNothing('absent', 40000)), '');
  assert.equal(jobAtlasNote(jaNothing('unreadable', 40000)), why('.factory/atlas.json could not be read. Run job.mjs atlas --full to rebuild it.'));
  for (const result of [jaNothing('error', null), { text: null, reason: 'odd' }, null, [null], {}, 'x', { get text() { throw new Error('x'); } }]) {
    assert.equal(jobAtlasNote(result), failed, String(result));
  }
  assert.equal(secret([]), why('the secrets scan found a likely secret.'));
  assert.equal(secret([null, { rule: 7, path: 'a' }]), why('the secrets scan found a likely secret.'));
  assert.equal(secret([{ rule: 'github-token', path: 'src/a.mjs' }, { rule: 'aws-access-key', path: null }]), found('github-token in src/a.mjs, aws-access-key in a path the atlas lists'));
  const hits = (n: number) => Array.from({ length: n }, (_, i) => ({ rule: 'github-token', path: `src/${i}.mjs` }));
  const five = hits(5).map((h) => `github-token in ${h.path}`).join(', ');
  assert.equal(secret(hits(7)), found(`${five}, and 2 more`));
  assert.equal(secret([...hits(6), hits(1)[0]]), found(`${five}, and 1 more`));
  assert.equal(secret([hits(1)[0], hits(1)[0]]), found('github-token in src/0.mjs'));
  assert.equal(secret([{ rule: 'aws-access-key', path: null }, { rule: 'aws-access-key', path: 3 }]), found('aws-access-key in a path the atlas lists'));
  const leaky = secret([{ rule: 'github-token', path: 'src/' + ATLAS_GHP + '.mjs' }, { rule: 'github-token', path: 'lib/' + ATLAS_GHP + '.mjs' }]);
  assert.equal(leaky, found('github-token in a path that looks like a secret'));
  assert.ok(holdsNoPiece(leaky, ATLAS_GHP));
  const one = secret([{ rule: 'github-token', path: 'src/' + ATLAS_GHP + '.mjs' }]);
  assert.equal(one, found('github-token in a path that looks like a secret'));
  assert.ok(holdsNoPiece(one, ATLAS_GHP));
});

const PROSE_README = { path: 'README.md', sha256: '1'.repeat(64), bytes: 12, purpose: null, names: null, withheld: null };
const proseEntry = (x: string, purpose: string | null = null) => ({ path: `src/${x}.mjs`, sha256: x.repeat(64), bytes: 10, purpose, names: [{ name: 'x', line: 1, exported: true, callers: [] }], withheld: null });
const PROSE_ATLAS = { version: 1, entries: [PROSE_README, proseEntry('a', 'Adds.'), proseEntry('b'), proseEntry('c')] };
const R_A = { path: 'src/a.mjs', sha256: 'a'.repeat(64), purpose: 'Adds two numbers.', conventions: ['Pure: no I/O.', 'Exports one name.'], job: null, recordedAt: '2000-01-01T00:00:00.000Z' };
const R_B = { path: 'src/b.mjs', sha256: 'e'.repeat(64), purpose: 'Old purpose.', conventions: [], job: 'j1', recordedAt: '2099-01-01T00:00:00.000Z' };
const R_README = { path: 'README.md', sha256: '1'.repeat(64), purpose: 'The front page.', conventions: [], job: null, recordedAt: '2000-01-01T00:00:00.000Z' };
const OTHER_VERSION = 'The recorded purpose and conventions are for another version of this file, so they are not shown.';
const X_LINE = '- `x` (line 1): no callers found';
const proseText = (options: unknown) => textOf(renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG, options));
const R_A_LINES = ['Purpose (recorded by an agent): Adds two numbers.', '- Convention: Pure: no I/O.', '- Convention: Exports one name.'];

test('module prose: renderAtlas shows current prose, the other-version line for stale prose, and a block for a non-source (#323 AC8)', () => {
  assert.deepEqual(renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG, { prose: [R_A, R_B, R_README] }), {
    text: lf(...ATLAS_HEADER(), '', '## README.md', '', 'Size: 12 bytes.', 'Purpose (recorded by an agent): The front page.', '',
      '## src/a.mjs', '', 'Adds.', ...R_A_LINES, X_LINE, '', '## src/b.mjs', '', OTHER_VERSION, X_LINE, '', '## src/c.mjs', '', X_LINE),
    reason: null, secrets: [], dropped: [], limit: 40000,
  });
  // A non-source with no whole-number size has no size line; render order follows options.paths when given.
  const unsized = { version: 1, entries: [{ ...PROSE_README, bytes: -1 }, proseEntry('c')] };
  assert.equal(renderAtlas(unsized, DEFAULT_CONFIG, { prose: [R_README], paths: ['src/c.mjs', 'README.md'] }).text,
    lf(...ATLAS_HEADER(), '', '## src/c.mjs', '', X_LINE, '', '## README.md', '', 'Purpose (recorded by an agent): The front page.'));
});

test('module prose: a withheld entry keeps its line and gets the prose after it (#323 AC8a)', () => {
  const W = { path: 'src/w.mjs', sha256: 'f'.repeat(64), bytes: 10, purpose: null, names: null, withheld: ['github-token'] };
  const R_W = { path: 'src/w.mjs', sha256: 'f'.repeat(64), purpose: 'Holds a fixture key.', conventions: ['Test only.'], job: null, recordedAt: '2000-01-01T00:00:00.000Z' };
  const R_README_OLD = { ...R_README, sha256: '2'.repeat(64) };
  const withheld = ['## src/w.mjs', '', "The secrets scan withheld this file's text (github-token)."];
  const shown = renderAtlas({ version: 1, entries: [W, PROSE_README] }, DEFAULT_CONFIG, { prose: [R_W, R_README_OLD] });
  assert.equal(shown.reason, null);
  assert.equal(shown.text, lf(...ATLAS_HEADER(), '', ...withheld, 'Purpose (recorded by an agent): Holds a fixture key.', '- Convention: Test only.', '',
    '## README.md', '', 'Size: 12 bytes.', OTHER_VERSION));
  const stale = renderAtlas({ version: 1, entries: [W] }, DEFAULT_CONFIG, { prose: [{ ...R_W, sha256: '0'.repeat(64) }] });
  assert.equal(stale.text, lf(...ATLAS_HEADER(), '', ...withheld, OTHER_VERSION));
});

test('module prose: with no usable prose renderAtlas gives today\'s output (#323 AC9)', () => {
  const plain = renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG);
  assert.ok(textOf(plain).endsWith(lf('', '## Other files', '', '- README.md (12 bytes)')));
  for (const options of [undefined, {}, { prose: null }, { prose: [null] }, { prose: 'x' }, { prose: [] }]) {
    assert.deepEqual(renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG, options), plain, JSON.stringify(options));
  }
  assert.deepEqual(renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG, [null]), plain);
  assert.equal(renderAtlas(null, null, { prose: [R_A] }).reason, 'unreadable');
});

test('module prose: the renderer uses the first record per path that passes the record check, each read in its own try (#323 AC10)', () => {
  const aBlock = (options: unknown) => { const text = proseText(options); return text.slice(text.indexOf('## src/a.mjs'), text.indexOf('## src/b.mjs')); };
  assert.ok(aBlock({ prose: [R_A, { ...R_A, purpose: 'Second.' }] }).includes('Adds two numbers.'));
  assert.ok(!aBlock({ prose: [R_A, { ...R_A, purpose: 'Second.' }] }).includes('Second.'));
  assert.ok(aBlock({ prose: [{ ...R_A, purpose: 'p'.repeat(201) }, R_A] }).includes('Purpose (recorded by an agent): Adds two numbers.'));
  const keyed = renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG, { prose: [{ ...R_A, purpose: 'Key ' + PROSE_TOKEN }] });
  assert.equal(keyed.reason, null);
  assert.deepEqual(keyed, renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG));
  assert.deepEqual(renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG, { prose: [{ ...R_A, path: 'src/zz.mjs' }] }), renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG));
  const throwing = Object.defineProperty({ ...R_A }, 'sha256', { get() { throw new Error('x'); }, enumerable: true });
  const read = renderAtlas(PROSE_ATLAS, DEFAULT_CONFIG, { prose: [throwing, R_A] });
  assert.equal(read.reason, null);
  assert.ok(textOf(read).includes('Purpose (recorded by an agent): Adds two numbers.'));
});

test('module prose: prose counts against the cap as part of its entry\'s block (#323 AC11)', () => {
  const A = proseEntry('a', 'Adds.');
  assert.deepEqual(renderAtlas({ version: 1, entries: [A] }, { atlas: { maxBytes: 300 } }).dropped, []);
  assert.deepEqual(renderAtlas({ version: 1, entries: [A] }, { atlas: { maxBytes: 300 } }, { prose: [R_A] }).dropped, ['src/a.mjs']);
});

test('module prose: jobAtlas copies the records once and passes them to renderAtlas (#323 AC12)', () => {
  for (const prose of [null, [null], [() => 1]]) assert.deepEqual(jobAtlas(JA_STORED, JA_CURRENT, DEFAULT_CONFIG, prose), JA_RESULT, String(prose));
  const record = (path: string, sha256: string) => ({ path, sha256, purpose: 'A.', conventions: [], job: null, recordedAt: '2000-01-01T00:00:00.000Z' });
  const shown = jobAtlas(JA_STORED, JA_CURRENT, DEFAULT_CONFIG, [record('src/a.mjs', 'a'.repeat(64)), record('src/c.mjs', 'c'.repeat(64))]);
  assert.equal(shown.text, JA_RESULT.text.replace(`## src/a.mjs${ATLAS_LF}${ATLAS_LF}`, `## src/a.mjs${ATLAS_LF}${ATLAS_LF}Purpose (recorded by an agent): A.${ATLAS_LF}`));
  assert.equal(shown.text.includes('src/c.mjs' + ATLAS_LF + ATLAS_LF + 'Purpose'), false);
  assert.equal(jobAtlas(null, null, { atlas: { maxBytes: 0 } }, null).reason, 'off');
});
