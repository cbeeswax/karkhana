// Tests of the context area (factory/lib/core/context/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  DEFAULT_CONFIG,
  NOTES_LOCK_MAX_MS,
  NOTES_VERSION,
  addNote,
  atlasHash,
  atlasLimit,
  atlasModulePaths,
  atlasProseState,
  atlasProseText,
  atlasStaleness,
  buildAtlas,
  contextPack,
  contextPackNote,
  findNotes,
  jobAtlas,
  jobAtlasNote,
  jobNotes,
  jobNotesNote,
  mergeConfig,
  missingBoundaryProbes,
  missingProbesBeyond,
  noteFreshness,
  notesFreshDays,
  notesLimit,
  notesLockHeld,
  notesText,
  personalData,
  readAtlasProse,
  readNotes,
  refreshAtlas,
  removeAtlasProse,
  removeNote,
  renderAtlas,
  renderNote,
  renderNoteList,
  setAtlasProse,
  specCodeNames,
  updateNote,
} from '../factory/lib/core.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { Atlas, AtlasBuild, AtlasEntry, AtlasName, NoteChange, NotesRead, ProseRead, ProseRecord, ResearchNote } from '../factory/lib/core/context/index.mts';
import { assertLinear } from './hostile-inputs.mts';
import { untyped } from './untyped.mts';
import type { CoreSourceFile } from './core-shared.mts';
import { DEFAULT_CAP_LINE, EMPTY_PACK, FX_PACK, FX_SPEC, FX_SRC, PACK_NOT_FOUND, emptyPack, lf } from './context-pack-fixtures.mts';
import {
  A,
  ATLAS_LF,
  B,
  BEYOND,
  BOM,
  BT,
  C,
  CORE,
  CR,
  F,
  LF,
  MALFORMED,
  NEW_ROW,
  NF_AWS,
  NF_DEC,
  NF_HEAD,
  NF_N1,
  NF_N2,
  NF_NOV,
  NF_STALE,
  NF_TEXT,
  NF_WITHHELD,
  NF_WITHHELD_LIST,
  NOTES_FIXTURE,
  NOTES_JOB,
  TRACE_SPEC,
  ZWSP,
  at,
  callers,
  cfg,
  counts,
  crlf,
  entry,
  fact,
  fallback,
  gd,
  hashOf,
  joined,
  kind,
  name,
  names,
  nfNote,
  nfWith,
  note,
  notes,
  on,
  pack,
  packSection,
  probe,
  probesSpec,
  rules,
  spanned,
  src,
  throwing,
  utf8,
} from './core-shared.mts';

/** A record read from outside, any field of which may hold anything. */
type Fields = Record<string, unknown>;
/** The text of a result, checked to be there. */
const textOf = (r: { text: string | null }): string => {
  assert.ok(typeof r.text === 'string', 'the result has text');
  return r.text;
};
/** The item at `i`, checked to be there. */
const itemAt = <T,>(list: readonly T[], i: number): T => {
  const x = list[i];
  assert.ok(x !== undefined, `item ${i} is there`);
  return x;
};
/** The problem a reader names, checked to be one. */
const problemOf = (r: NotesRead | ProseRead): string => {
  if (r.ok) assert.fail('the reader names a problem');
  return r.problem;
};

test('missingProbesBeyond: one new, readable row passes; copies, fences, blanks and repeats do not', () => {
  const spec = probesSpec();
  const beyond = (text: string, s: string = spec, diff = '') => missingProbesBeyond({ spec: s, text, file: 'build-1.md', diff }).map((p) => p.rule);
  const MISSING = ['probes-beyond-missing'];
  assert.deepEqual(beyond(`# Build\n\n${BEYOND(NEW_ROW)}`), []);
  for (const [label, text] of [
    ['S6 missing', '# Build\n'], ['S6 twice', BEYOND('| a | input 0 | hold |') + BEYOND(NEW_ROW)], ['S6 stray', BEYOND(NEW_ROW).replace('spec', 'spec:')],
    ['input copied', BEYOND('| run=0 | `INPUT`   3 | hold |')], ['input fenced', `- AC1: met.\n  \`\`\`\n${BEYOND(NEW_ROW)}  \`\`\`\n`],
    ['input beyond blank', BEYOND('| a |  | hold |')], ['input beyond backticks', BEYOND('| a | `` | hold |')], ['expected ok', BEYOND('| a | new | ok |')],
    ['zero-width input', BEYOND('| a | ​ | hold |')], ['copy with a zero-width space', BEYOND('| a | input​ 3 | hold |')],
  ] as const) assert.deepEqual(beyond(text), MISSING, label);
  assert.match(itemAt(missingProbesBeyond({ spec, text: '', file: 'grill-2.md' }), 0).message, /grill-2\.md needs a "## Probes beyond the spec"/);
  assert.deepEqual(beyond('', '# Spec\n'), [], 'quiet spec, no diff');
  assert.deepEqual(beyond('', '# Spec\n', gd(CORE, ['+decideApproval();'])), MISSING, 'the diff fires');
  assert.deepEqual(beyond('', '## Boundary probes\n'), MISSING, 'a section with no anchor');
});

test('missingProbesBeyond: a new row has a letter or digit and differs from every spec Input under probeKey (#51)', () => {
  const beyond = (text: string, spec: string = probesSpec()) => missingProbesBeyond({ spec, text, file: 'build-1.md' }).map((p) => p.rule);
  const row = (input: string, expected = 'hold') => `| p | ${input} | ${expected} |`;
  const MISSING = ['probes-beyond-missing'];
  const notNew = ['TBD', 'tbd.', '**tbd**', '-', '<input>', '`<input>`', '<input>.', '**input 3**', 'input _3_', '~~input 3~~', '\uff49\uff4e\uff50\uff55\uff54 \uff13', 'in\u200bput 3', 'in\u034fput 3'];
  for (const input of notNew) assert.deepEqual(beyond(BEYOND(row(input))), MISSING, input);
  // Accepted residuals (Known limits): code cannot judge meaning, nor undo escapes and entities.
  for (const input of ['7', 'Input A.', 'N/A', 'none', 'TBD!', 'input 3.', 'a new input', '\\*\\*tbd\\*\\*', '&#116;bd', 'inp\\-ut 3']) assert.deepEqual(beyond(BEYOND(row(input))), [], input);
  const table = BEYOND(NEW_ROW);
  for (const [label, text, want] of [
    ['S6 twice', BEYOND(NEW_ROW, NEW_ROW), []],
    ['S6 stray', BEYOND('| a | new |'), MISSING],
    ['tags any', BEYOND('| anything | a new input | hold |'), []],
    ['verdict any', BEYOND(row('a new input', 'Hold (note)')), []],
    ['verdict stray', BEYOND(row('a new input', 'ok')), MISSING],
    ['input script hidden', `<script>\n${table}</script>\n`, []],
    ['input fence hides comment', `    \`\`\`\n<!--\n    \`\`\`\n${table}-->\n`, []],
    ['input commented', `<!--\n${table}-->\n`, MISSING],
    ['input comment unclosed', `<!--\n${table}`, MISSING],
    ['input outer comment', `## Claims checked\nc.\n<!--\n\n${table}-->\n`, MISSING],
    ['input comment one line', table.replace('| Probe |', '<!-- note -->\n| Probe |'), []],
    ['input comment fenced', `\`\`\`\n<!--\n\`\`\`\n${table}`, []],
    ['input comment in code', BEYOND('| a | `<!--` | hold |', NEW_ROW), []],
  ] as const) assert.deepEqual(beyond(text), want, label);
  const hidden = probesSpec().replace('| Probe |', '<!--\n| Probe |');
  assert.ok(rules(missingBoundaryProbes(`${hidden}\n-->\n`)).includes('probe-table-empty'), 'input spec commented');
  assert.ok(rules(missingBoundaryProbes(hidden)).includes('probe-table-empty'), 'input spec comment unclosed');
  assert.deepEqual(rules(missingBoundaryProbes(probesSpec().replace('| Probe |', '<!-- note -->\n| Probe |'))), [], 'a one-line comment above the spec table');
});

// ---------------------------------------------------------------- context pack (#282)

const AWS = () => 'AKIA' + 'ABCDEFGHIJKLMNOP';
const GHP = () => 'ghp' + '_' + 'a'.repeat(36);

test('context pack: specCodeNames classifies each span body by the first row that applies (AC1)', () => {
  const one = (body: string) => specCodeNames(`${BT}${body}${BT}\n`).map(({ kind, name }) => [kind, name]);
  const ROWS: [string, string[][]][] = [
    [' ', []], ['a'.repeat(201), []], ['a'.repeat(200), [['name', 'a'.repeat(200)]]],
    ['factory/lib/core.mts:12', [['path', 'factory/lib/core.mts']]], ['./src/a.mjs', [['path', 'src/a.mjs']]],
    ['factory/jobs/*/job.json', []], ['https://x.io/a', []], ['HTTPS://x.io/a', []], ['/home/u/x.mjs', []], ['//server/a', []], ['C:/Users/u/x.mjs', []],
    ["commands['spec-done']", [['member', 'commands.spec-done']]], ['commands["grill"]', [['member', 'commands.grill']]], ['commands.grill', [['member', 'commands.grill']]],
    ['DEFAULT_CONFIG.probes.anchors', [['member', 'DEFAULT_CONFIG.probes']]], ['core.mts', [['member', 'core.mts']]],
    ['missingIoTrace(spec, cfg)', [['name', 'missingIoTrace']]], ['$x', [['name', '$x']]], ['a b', [['name', 'a']]], ['aña', [['name', 'a']]], ['  greet  ', [['name', 'greet']]],
    ['null', []], ['this.x', []], ['function f()', []], ['--result', []], ['<n>', []], ['0', []], ['ñame', []], ['Infinity', []], ['yield', []],
  ];
  for (const [body, expected] of ROWS) assert.deepEqual(one(body), expected, JSON.stringify(body));
  assert.deepEqual(specCodeNames(FX_SPEC), [{ name: 'greet', kind: 'name', line: 5 }, { name: 'src/flow.mjs', kind: 'path', line: 5 }, { name: 'nowhere', kind: 'name', line: 5 }, { name: 'a.txt', kind: 'member', line: 14 }]);
  const repeated = lf('# S', '', '`greet`', '', '`src/a.mjs:4`', '', '`greet`', '', '`./src/a.mjs`');
  assert.deepEqual(specCodeNames(repeated), [{ name: 'greet', kind: 'name', line: 3 }, { name: 'src/a.mjs', kind: 'path', line: 5 }]);
  assert.deepEqual(specCodeNames('`core.mts` `core.mts` and `core`'), [{ name: 'core.mts', kind: 'member', line: 1 }, { name: 'core', kind: 'name', line: 1 }]);
});

test('context pack: specCodeNames reads CRLF, a byte-order mark and invisible characters away, and skips fences and comments (AC2)', () => {
  const BOM = String.fromCharCode(0xfeff);
  const ZWSP = String.fromCharCode(0x200b);
  assert.deepEqual(specCodeNames(BOM + FX_SPEC.replace(/\n/g, '\r\n')), specCodeNames(FX_SPEC));
  assert.deepEqual(specCodeNames(`Use ${BT}gr${ZWSP}eet${BT}.`), [{ name: 'greet', kind: 'name', line: 1 }]);
  const hidden = lf('    ```', '`inFence`', '    ```', '~~~', '`inTilde`', '~~~', '<!-- `inComment` -->', '`onComment` <!--', '`stillOpen`', '-->', '`after`');
  assert.deepEqual(specCodeNames(hidden).map((c) => c.name), ['after']);
  for (const bad of [null, [null], undefined, 7, { spec: '`x`' }]) assert.deepEqual(specCodeNames(bad), [], JSON.stringify(bad));
});

const D_SRC = src('src/d.mjs', '/**', ' * Doc line.', ' */', 'export const one = (x) =>', '  x + 1;', '', 'class Two {}', 'two.three = 4;', "obj['k-1'] = 5;");

test('context pack: Definitions show the doc comment, the head and its body, cut and fenced (AC3)', () => {
  const text = textOf(pack(spanned('one', 'Two', 'two.three', "obj['k-1']"), [D_SRC]));
  assert.equal(packSection(text, 'Definitions'), [
    '### `one` (src/d.mjs:4)', '', '```', '/**', ' * Doc line.', ' */', 'export const one = (x) =>', '  x + 1;', '```', '',
    '### `Two` (src/d.mjs:7)', '', '```', 'class Two {}', '```', '',
    '### `two.three` (src/d.mjs:8)', '', '```', 'two.three = 4;', '```', '',
    '### `obj.k-1` (src/d.mjs:9)', '', '```', "obj['k-1'] = 5;", '```'].join('\n'));
  const long = textOf(pack(spanned('long'), [src('src/l.mjs', 'export function long() {', ...Array(33).fill('  x;'), '}', '')]));
  const shown = packSection(long, 'Definitions').split('\n');
  assert.deepEqual([shown.length, shown.at(-3), shown.at(-2)], [35, '  x;', '... 5 more lines']);
  const ticks = textOf(pack(spanned('tick'), [src('src/t.mjs', `export const tick = '${BT.repeat(5)}';`)]));
  assert.equal(packSection(ticks, 'Definitions'), ['### `tick` (src/t.mjs:1)', '', BT.repeat(6), `export const tick = '${BT.repeat(5)}';`, BT.repeat(6)].join('\n'));
  const wide = textOf(pack(spanned('wide'), [src('src/w.mjs', 'export function wide() {', `  ${'x'.repeat(250)}`, '}')]));
  assert.ok(packSection(wide, 'Definitions').includes(`\n  ${'x'.repeat(198)} ...\n`), wide);
  const dup = (...paths: string[]) => paths.map((p) => src(p, 'export const dup = 1;'));
  const four = packSection(textOf(pack(spanned('dup'), dup('src/c.mjs', 'src/a.mjs', 'src/d.mjs', 'src/B.mjs'))), 'Definitions');
  assert.deepEqual([...four.matchAll(/^### `dup` \((.*):1\)$/gm)].map((m) => m[1]), ['src/B.mjs', 'src/a.mjs', 'src/c.mjs']);
  assert.ok(four.endsWith('```\n\n`dup` has 1 more definition, not shown.'), four);
  assert.ok(packSection(textOf(pack(spanned('dup'), dup('src/a.mjs', 'src/b.mjs', 'src/c.mjs', 'src/d.mjs', 'src/e.mjs'))), 'Definitions').endsWith('`dup` has 2 more definitions, not shown.'));
  const CR = String.fromCharCode(13);
  const lone = textOf(pack(spanned('a', 'b'), [{ path: 'src/r.mjs', text: `export function a() {}${CR}export function b() {}` }]));
  assert.equal(packSection(lone, 'Definitions'), ['### `a` (src/r.mjs:1)', '', '```', `export function a() {}${CR}export function b() {}`, '```'].join('\n'));
  assert.ok(packSection(lone, 'Not found').endsWith('\n- `b`'), lone);
});

test('context pack: Callers are the lines using a name as a whole token, with the body they sit in (AC4)', () => {
  const C_SRC = src('src/c.mjs', 'export function f() {}', 'const g = () => f();', '// f is called here', 'x.f();', '...f;', 'function h() {', '  return f() + f();', '}');
  assert.equal(packSection(textOf(pack(spanned('f'), [C_SRC])), 'Callers'), ['### Callers of `f`', '',
    '- src/c.mjs:2 in `g`: const g = () => f();', '- src/c.mjs:3 at top level: // f is called here', '- src/c.mjs:5 at top level: ...f;', '- src/c.mjs:7 in `h`: return f() + f();'].join('\n'));
  const seven = src('src/c.mjs', 'export function f() {}', 'function h() {', ...Array(7).fill('  f();'), '}');
  const callers = packSection(textOf(pack(spanned('f'), [seven])), 'Callers').split('\n');
  assert.deepEqual([callers.length, callers.at(-2), callers.at(-1)], [8, '- src/c.mjs:7 in `h`: f();', '- and 2 more']);
  assert.equal(packSection(textOf(pack(spanned('f'), [src('src/c.mjs', 'export function f() {}', 'ff(); f_x; fé(); x.f;')])), 'Callers'), '### Callers of `f`\n\n- src/c.mjs:2 at top level: ff(); f_x; fé(); x.f;');
  assert.equal(packSection(textOf(pack(spanned('lone'), [src('src/c.mjs', 'export function lone() {}')])), 'Callers'), '### Callers of `lone`\n\nNone found.');
  assert.equal(packSection(textOf(pack(spanned('two.three'), [D_SRC])), 'Callers'), 'None.');
});

test('context pack: Files and Not found keep the spec order (AC5)', () => {
  const spec = lf('# Spec', '', 'Use `src/a.mjs`, `src/zz.mjs`, `src/a.mjs:12`, `ghost` and `cfg.x`.');
  const text = textOf(pack(spec, [], ['src/a.mjs']));
  assert.equal(packSection(text, 'Files'), '- `src/a.mjs`');
  assert.equal(packSection(text, 'Not found'), [PACK_NOT_FOUND, '', '- `src/zz.mjs`', '- `ghost`', '- `cfg.x`'].join('\n'));
  assert.equal(packSection(textOf(pack(spanned('src/a.mjs', 'src/b.mjs'), [], ['src/b.mjs', 'src/a.mjs'])), 'Files'), '- `src/a.mjs`\n- `src/b.mjs`');
});

test('context pack: contextPack returns the fixed layout, and reads wrong-typed input as empty (AC8)', () => {
  const fx = contextPack({ spec: FX_SPEC, files: ['src/flow.mjs'], sources: [{ path: 'src/flow.mjs', text: FX_SRC }] });
  assert.deepEqual(Object.keys(fx), ['text', 'reason', 'secrets', 'dropped', 'limit']);
  assert.deepEqual(fx, { text: FX_PACK, reason: null, secrets: [], dropped: [], limit: 40000 });
  const empty = { text: EMPTY_PACK, reason: null, secrets: [], dropped: [], limit: 40000 };
  assert.deepEqual(contextPack(null), empty);
  assert.deepEqual(contextPack([null]), empty);
  assert.deepEqual(contextPack({ spec: null, files: [null, 7], sources: [null, { path: 'a.mjs' }, { path: 7, text: 'x' }] }), empty);
  const twice = textOf(contextPack({ spec: spanned('one'), sources: [src('src/a.mjs', 'export const one = 1;'), src('src/a.mjs', 'export const one = 2;')] }));
  assert.ok(twice.includes('export const one = 1;') && !twice.includes('export const one = 2;'), twice);
});

test('context pack: the cap comes from contextPack.maxBytes, 0 turns it off and anything else is the default (AC9)', () => {
  const at = (maxBytes: unknown) => contextPack(null, { contextPack: { maxBytes } });
  for (const n of [40000, 1, 2 ** 53 - 1]) {
    assert.deepEqual(at(n), { text: emptyPack(`Size cap: ${n} bytes (\`contextPack.maxBytes\`).`), reason: null, secrets: [], dropped: [], limit: n }, String(n));
  }
  assert.deepEqual(at(0), { text: null, reason: 'off', secrets: [], dropped: [], limit: 0 });
  for (const bad of [undefined, null, -1, 1.5, '40000', NaN, Infinity, 2 ** 53, true]) {
    assert.deepEqual(at(bad), { text: emptyPack(DEFAULT_CAP_LINE), reason: null, secrets: [], dropped: [], limit: 40000 }, String(bad));
  }
  for (const c of [null, [], 'x', {}, { contextPack: null }, { contextPack: [40000] }]) assert.equal(contextPack(null, c).text, emptyPack(DEFAULT_CAP_LINE), JSON.stringify(c));
  assert.equal(contextPack(null).text, EMPTY_PACK);
  assert.deepEqual(DEFAULT_CONFIG.contextPack, { maxBytes: 40000 });
  assert.deepEqual(dig(mergeConfig(DEFAULT_CONFIG, { specReview: false }), 'contextPack'), { maxBytes: 40000 });
});

test('context pack: the cap counts UTF-8 bytes of the header and each kept entry, and lists what it left out (AC10)', () => {
  const CAP_SPEC = lf('# Spec', '', 'Use `alpha` and `beta`.');
  const CAP_SOURCES = [src('src/a.mjs', 'export function alpha() {', `  return '${'a'.repeat(150)}';`, '}'), src('src/b.mjs', 'export const beta = () => alpha();')];
  const capped = (limit: number) => contextPack({ spec: CAP_SPEC, files: ['src/a.mjs', 'src/b.mjs'], sources: CAP_SOURCES }, { contextPack: { maxBytes: limit } });
  const header = (limit: number) => Buffer.byteLength(textOf(capped(limit)).slice(0, textOf(capped(limit)).indexOf('\n\n## I/O trace')));
  assert.deepEqual([header(528), header(1000)], [343, 344]);
  const BETA_DEF = '### `beta` (src/b.mjs:1)\n\n```\nexport const beta = () => alpha();\n```';
  const ALPHA_CALLERS = '### Callers of `alpha`\n\n- src/b.mjs:1 in `beta`: export const beta = () => alpha();';
  const BETA_CALLERS = '### Callers of `beta`\n\nNone found.';
  assert.deepEqual([BETA_DEF, ALPHA_CALLERS, BETA_CALLERS].map((e) => Buffer.byteLength(e)), [68, 83, 34]);
  const full = textOf(capped(40000));
  assert.equal(packSection(full, 'Callers'), `${ALPHA_CALLERS}\n\n${BETA_CALLERS}`);
  assert.deepEqual(packSection(full, 'Definitions').split('\n\n### ').map((e, i) => Buffer.byteLength(i ? `### ${e}` : e)), [225, 68]);
  const r528 = capped(528);
  assert.deepEqual(r528.dropped, ['Definition of `alpha` (src/a.mjs:1)']);
  assert.equal(packSection(textOf(r528), 'Definitions'), BETA_DEF);
  assert.equal(packSection(textOf(r528), 'Callers'), `${ALPHA_CALLERS}\n\n${BETA_CALLERS}`);
  assert.ok(textOf(r528).endsWith('\n\n## Left out\n\nThe size cap left these out. Read them in the worktree:\n\n- Definition of `alpha` (src/a.mjs:1)\n'), textOf(r528));
  assert.deepEqual(capped(527).dropped, ['Definition of `alpha` (src/a.mjs:1)', 'Callers of `beta`']);
  const r1 = capped(1);
  assert.deepEqual(r1.dropped, ['Definition of `alpha` (src/a.mjs:1)', 'Definition of `beta` (src/b.mjs:1)', 'Callers of `alpha`', 'Callers of `beta`']);
  assert.deepEqual(['Definitions', 'Callers', 'Files', 'Not found'].map((t) => packSection(textOf(r1), t)), ['Left out by the size cap: see Left out.', 'Left out by the size cap: see Left out.', 'None.', 'None.']);
  const files = contextPack({ spec: spanned('src/a.mjs', 'ghost'), files: ['src/a.mjs'] }, { contextPack: { maxBytes: 1 } });
  assert.deepEqual(files.dropped, ['File `src/a.mjs`', 'Not found list']);
  const gamma = (limit: number) => contextPack({ spec: lf('# Spec', '', 'Use `gamma`.'), sources: [src('src/g.mjs', "export const gamma = 'é';")] }, { contextPack: { maxBytes: limit } });
  assert.deepEqual(gamma(403).dropped, ['Definition of `gamma` (src/g.mjs:1)']);
  assert.equal(packSection(textOf(gamma(403)), 'Callers'), '### Callers of `gamma`\n\nNone found.');
  assert.deepEqual([gamma(438).dropped, gamma(439).dropped], [['Callers of `gamma`'], []]);
  const steps = contextPack({ spec: TRACE_SPEC('7. Reads `pushStep` first.') }, { contextPack: { maxBytes: 1 } });
  assert.deepEqual(steps.dropped, ['Trace step 7 (spec.md:9)', 'Not found list']);
  assert.equal(packSection(textOf(steps), 'I/O trace'), 'Left out by the size cap: see Left out.');
});

test('context pack: a likely secret in the pack stops it and names the rule and origin, never the text (AC11)', () => {
  const leak = (line2: string, ...more: string[]) => src('src/s.mjs', 'export function leak() {', line2, '  return id;', '}', ...more);
  const secretLine = `  const id = '${AWS()}';`;
  const LEAK = leak(secretLine);
  const hit = pack(spanned('leak'), [LEAK]);
  assert.deepEqual(hit, { text: null, reason: 'secret', secrets: [{ rule: 'aws-access-key', path: 'src/s.mjs', line: 2 }], dropped: [], limit: 40000 });
  assert.ok(!JSON.stringify(hit).includes(AWS()));
  assert.deepEqual(pack(lf('# Spec', '', `Use ${BT}${GHP()}${BT}.`)).secrets, [{ rule: 'github-token', path: 'spec.md', line: 3 }]);
  const dropped = pack(spanned('leak'), [LEAK], [], { contextPack: { maxBytes: 1 } });
  assert.deepEqual([dropped.reason, dropped.secrets, typeof dropped.text], [null, [], 'string']);
  assert.ok(textOf(dropped).includes('\n- Definition of `leak` (src/s.mjs:1)\n'), textOf(dropped));
  const cut = pack(spanned('leak'), [leak(`  // ${'x'.repeat(190)} ${AWS()}`)]);
  assert.deepEqual([cut.reason, cut.secrets], ['secret', [{ rule: 'aws-access-key', path: 'src/s.mjs', line: 2 }]]);
  const repeated = pack(spanned('leak', 'helper'), [leak(`${secretLine} helper();`, 'export function helper() {}')]);
  assert.deepEqual(repeated.secrets, [{ rule: 'aws-access-key', path: 'src/s.mjs', line: 2 }]);
  const two = pack(lf('# Spec', '', `Use ${BT}leak${BT} and ${BT}${GHP()}${BT}.`), [LEAK]);
  assert.deepEqual(two.secrets, [{ rule: 'aws-access-key', path: 'src/s.mjs', line: 2 }, { rule: 'github-token', path: 'spec.md', line: 3 }]);
  const step = pack(TRACE_SPEC(`7. Reads ${'y'.repeat(200)} ${AWS()}.`));
  assert.deepEqual(step.secrets, [{ rule: 'aws-access-key', path: 'spec.md', line: 9 }]);
  const caller = pack(spanned('f'), [src('src/c.mjs', 'export function f() {}', `f(); // ${'z'.repeat(200)} ${AWS()}`)]);
  assert.deepEqual(caller.secrets, [{ rule: 'aws-access-key', path: 'src/c.mjs', line: 2 }]);
});

test('context pack: contextPack and specCodeNames never throw (AC12)', () => {
  const error = { text: null, reason: 'error', secrets: [], dropped: [], limit: null };
  assert.deepEqual(contextPack({ get spec() { throw new Error('x'); } }), error);
  assert.deepEqual(contextPack(null, { get contextPack() { throw new Error('x'); } }), error);
  assert.deepEqual(contextPack({ sources: [{ get path() { throw new Error('x'); } }] }), error);
  const fallback = { text: emptyPack(DEFAULT_CAP_LINE), reason: null, secrets: [], dropped: [], limit: 40000 };
  assert.deepEqual(contextPack(null, null), fallback);
  assert.deepEqual(contextPack([null], [null]), fallback);
  for (const bad of [undefined, 0, '', 'x', [], {}, () => 1, Symbol('s')]) {
    assert.doesNotThrow(() => contextPack(bad, bad));
    assert.doesNotThrow(() => specCodeNames(bad));
  }
});

test('context pack: the same input gives the same bytes, whatever the line ends, order and duplicates (AC13)', () => {
  const BOM = String.fromCharCode(0xfeff);
  const input = { spec: FX_SPEC, files: ['src/flow.mjs', 'src/flow.mjs'], sources: [{ path: 'src/z.mjs', text: '' }, { path: 'src/flow.mjs', text: BOM + FX_SRC.replace(/\n/g, '\r\n') }] };
  assert.equal(contextPack(input).text, FX_PACK);
  assert.equal(contextPack(input).text, contextPack(input).text);
});

test('context pack: contextPack and specCodeNames run in linear time (AC14)', () => {
  const run = (spec: string, sources: CoreSourceFile[] = [], files: string[] = []) => () => contextPack({ spec, files, sources });
  const backticks = (size: number) => { let s = '1. '; for (let k = 1; s.length < size; k++) s += `${BT.repeat(k)}a`; return s; };
  const names = (n: number) => Array.from({ length: n }, (_, i) => `h${i}`);
  const F = 'Use `f`.';
  const one = (...lines: string[]) => [src('src/g.mjs', ...lines)];
  const deep = (size: number) => `${'a/'.repeat(size)}x.mjs`;
  const growingTicks = (size: number) => { let s = '  //'; for (let k = 1; s.length < size; k++) s += ` ${BT.repeat(k)}`; return s; };
  const shapes = {
    '(a) backtick runs with no closer': (size: number) => run(backticks(size)),
    '(b) many names, each declared': (size: number) => { const hs = names(size / 12); return run(`Use ${hs.map((h) => `${BT}${h}${BT}`).join(' ')}.`, one(...hs.map((h) => `const ${h} = 1;`))); },
    '(c) calls on one line': (size: number) => run(F, one('export function f() {}', `  ${'f(); '.repeat(size / 17)}`)),
    '(d) many caller lines': (size: number) => run(F, one('export function f() {}', ...Array.from({ length: size / 20 }, () => '  f();'))),
    '(e) function and spaces': (size: number) => run(F, one(`function${' '.repeat(size)}`)),
    '(f) const a = and spaces': (size: number) => run(F, one(`const a =${' '.repeat(size)}`)),
    '(g) export repeated': (size: number) => run(F, one('export '.repeat(size / 7))),
    '(h) a member head with no close': (size: number) => run(F, one(`a['${'x'.repeat(size)}`)),
    '(i) many trace steps': (size: number) => run(lf('# S', '', '## I/O trace', '', ...Array.from({ length: size / 30 }, (_, i) => `${i + 1}. Reads \`s${i}\`.`))),
    '(j) one step, many continuation lines': (size: number) => run(lf('# S', '', '## I/O trace', '', '1. Step.', ...Array.from({ length: size / 30 }, (_, i) => `   Reads \`c${i}\`.`))),
    '(k) one long span': (size: number) => run(`${BT}${'a'.repeat(size)}${BT}`),
    '(l) a path suffix run': (size: number) => run(`${BT}a${':1'.repeat(size / 2)}${BT}`),
    '(m) lone CRs': (size: number) => run(F, one(String.fromCharCode(13).repeat(size))),
    '(n) many sources': (size: number) => run('Use `f0`.', Array.from({ length: size / 20 }, (_, i) => src(`src/f${i}.mjs`, `export const f${i} = 1;`))),
    '(o) a deep path': (size: number) => run(`Use ${BT}${deep(size)}${BT} and ${F}`, [src(deep(size), 'export const f = 1;')], [deep(size)]),
    '(p) growing backtick runs in an excerpt': (size: number) => run(F, one('export function f() {', growingTicks(size), '}')),
    '(q) one long body line': (size: number) => run(F, one('export function f() {', `  ${'a'.repeat(size)}`, '}')),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`contextPack: ${label}`, make);
  assertLinear('specCodeNames: (a)', (size: number) => { const spec = backticks(size); return () => specCodeNames(spec); });
  assertLinear('specCodeNames: (k)', (size: number) => { const spec = `${BT}${'a'.repeat(size)}${BT}`; return () => specCodeNames(spec); });
  assertLinear('specCodeNames: (l)', (size: number) => { const spec = `${BT}a${':1'.repeat(size / 2)}${BT}`; return () => specCodeNames(spec); });
});

test('context pack: contextPackNote says why no context.md was written (AC15)', () => {
  assert.equal(contextPackNote({ text: 'x', reason: null }), '');
  assert.equal(contextPackNote({ text: null, reason: 'off' }), ' context.md not written: contextPack.maxBytes is 0.');
  const hits = (n: number) => Array.from({ length: n }, (_, i) => ({ rule: 'aws-access-key', path: 'src/s.mjs', line: i + 1 }));
  assert.equal(contextPackNote({ text: null, reason: 'secret', secrets: [{ rule: 'aws-access-key', path: 'src/s.mjs', line: 2 }, { rule: 'github-token', path: 'spec.md', line: 3 }] }),
    ' context.md not written: the secrets scan found aws-access-key at src/s.mjs:2, github-token at spec.md:3.');
  assert.equal(contextPackNote({ text: null, reason: 'secret', secrets: hits(7) }),
    ` context.md not written: the secrets scan found ${hits(5).map((h) => `aws-access-key at src/s.mjs:${h.line}`).join(', ')}, and 2 more.`);
  assert.equal(contextPackNote({ text: null, reason: 'secret', secrets: [] }), ' context.md not written: the secrets scan found a likely secret.');
  for (const r of [{ text: null, reason: 'error' }, null, [null], {}, 'x', { text: 7 }]) assert.equal(contextPackNote(r), ' context.md not written: the pack could not be built.', JSON.stringify(r));
});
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
// Secret-shaped strings, built from pieces so no scanner flags this file.
const ATLAS_GHP = 'ghp' + '_' + 'x1Y2'.repeat(9);
const ATLAS_AKIA = 'AK' + 'IA' + 'Q7R2'.repeat(4);
/** No 8-character piece of `secret` in `text`. */
const holdsNoPiece = (text: string, secret: string) => !Array.from({ length: secret.length - 7 }, (_, i) => secret.slice(i, i + 8)).some((p) => text.includes(p));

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
const FIX_ATLAS = { version: 1, entries: [
  { path: 'README.md', sha256: '75ed2e06c168ed29466cde39f3dd5561e8fb96bef5b20f65fbfc51ccefe9c118', bytes: 13, purpose: null, names: null, withheld: null },
  { path: 'src/lib.js', sha256: '0fa7408be983d577a38142a7525e8e30f821f4f2ee966df46b6b1cfe5058ba1b', bytes: 105, purpose: 'Old helpers!', names: [name('legacy', 6, true, ['src/use.mjs'])], withheld: null },
  { path: 'src/m.mjs', sha256: '6831f49f1d5b23461781d554cc0cb8e0a58d260e72c7446f0e88484a7ebdea64', bytes: 215, purpose: 'Math helpers for the demo.',
    names: [name('add', 2, true, ['src/use.mjs']), name('hidden', 3, false), name('shared', 4, true), name('run', 5, true, ['src/use.mjs'])], withheld: null },
  { path: 'src/other.mjs', sha256: 'b3309a9ff2a37909ce85383192dfeb0f2304e60c247d3c898e52b2be4105d1fd', bytes: 32, purpose: null, names: [name('total', 1, true)], withheld: null },
  { path: 'src/use.mjs', sha256: '02fbb26be11e9288cebbf6452c55195e19ccc426da5537f253d90999743a3542', bytes: 132, purpose: null, names: [name('main', 3, true)], withheld: null },
] };
const FIX_TEXT = `${JSON.stringify(FIX_ATLAS, null, 2)}${ATLAS_LF}`;
const EMPTY_TEXT = lf('{', '  "version": 1,', '  "entries": []', '}');
const EMPTY_BUILD = { atlas: { version: 1, entries: [] }, text: EMPTY_TEXT, withheld: [], reason: null };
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

// ---------------------------------------------------------------- research notes (#320)

const NOTE_STORE = lf(
  '{',
  '  "version": 1,',
  '  "notes": [',
  '    {',
  '      "id": "N1",',
  '      "topic": "node/test-runner/only-flag",',
  '      "fact": "Node 20 runs only the tests marked only when --test-only is given.",',
  '      "source": "https://nodejs.org/docs/latest-v20.x/api/test.html",',
  '      "recordedAt": "2025-01-01T00:00:00.000Z",',
  '      "verifiedAt": "2026-01-01T00:00:00.000Z",',
  '      "freshDays": null,',
  '      "job": null',
  '    },',
  '    {',
  '      "id": "N2",',
  '      "topic": "claude/plugin-format",',
  '      "fact": "A Claude Code plugin manifest lives at .claude-plugin/plugin.json.",',
  '      "source": "docs/copilot.md",',
  '      "recordedAt": "2026-01-01T00:00:00.000Z",',
  '      "verifiedAt": "2026-01-01T00:00:00.000Z",',
  '      "freshDays": 30,',
  '      "job": "12-demo",',
  '      "tags": [',
  '        "kept"',
  '      ]',
  '    }',
  '  ]',
  '}',
);
const NOTE_NOW = '2026-02-15T00:00:00.000Z';
const NOTE_VALID = { topic: 'node/fetch/keepalive', fact: 'fetch keeps connections alive by default since Node 19.', source: 'https://nodejs.org/api/globals.html#fetch' };
// Built at runtime, so no line of this file holds a token.
const NOTE_TOKEN = 'gh' + 'p_' + 'A'.repeat(36);
const storeNotes = (): ResearchNote[] => { const read = readNotes(NOTE_STORE); assert.ok(read.ok); return read.notes; };
const storeNote = (i: number, extra: Partial<ResearchNote> = {}): ResearchNote => ({ ...itemAt(storeNotes(), i), ...extra });
/** Is `x` the two stored notes, each an object? */
const isTwoNotes = (x: unknown): x is [Fields, Fields] => Array.isArray(x) && x.length === 2 && x.every(isPlain);
const storeWith = (edit: (notes: [Fields, Fields]) => void) => { const store: unknown = JSON.parse(NOTE_STORE); const notes = dig(store, 'notes'); assert.ok(isTwoNotes(notes)); edit(notes); return JSON.stringify(store); };
const freshLine = (days: number) => `Notes stay fresh for ${days} days after they were last verified (notes.freshDays); a note's own freshDays overrides it.`;
const STALE_UNREAD = { fresh: false, staleAt: null, days: 90 };
/** AC35: whatever a writer returns from a readable store, the reader reads. */
const roundTrips = (result: NoteChange): NoteChange => { assert.equal(readNotes(notesText(result.notes)).ok, true, JSON.stringify(result.notes)); return result; };
const refusesNote = (input: unknown, problems: string, notes: ResearchNote[] = []) => assert.throws(() => addNote(notes, input, NOTE_NOW, DEFAULT_CONFIG), { message: `The note was not saved: ${problems}.` });

test('research notes: readNotes reads the store and notesText writes it back byte for byte (#320 AC1)', () => {
  const read = readNotes(NOTE_STORE);
  assert.deepEqual(read, { ok: true, notes: dig(JSON.parse(NOTE_STORE), 'notes') });
  assert.deepEqual(read.notes[1]?.tags, ['kept']);
  assert.equal(notesText(read.notes), NOTE_STORE);
  assert.equal(notesText([]), lf('{', '  "version": 1,', '  "notes": []', '}'));
  assert.equal(NOTES_VERSION, 1);
});

test('research notes: no file is an empty store, and anything but text is refused (#320 AC2)', () => {
  assert.deepEqual(readNotes(null), { ok: true, notes: [] });
  for (const text of [[null], undefined, 7]) assert.deepEqual(readNotes(text), { ok: false, problem: 'the store is not text' }, String(text));
});

test('research notes: readNotes names the first problem, in a fixed order (#320 AC3)', () => {
  const top = 'the top level is not an object';
  const notOne = 'version is not 1';
  const badId = 'note 2: id is not N followed by a number';
  for (const [text, problem] of [
    ['{', 'not valid JSON'], ['[]', top], ['null', top], ['"x"', top],
    ['{"version":2,"notes":7}', 'version 2 was written by a newer factory; this one reads version 1'],
    ['{"version":3,"notes":[]}', 'version 3 was written by a newer factory; this one reads version 1'],
    ...['"1"', null, 0, 2.5, -1, '1e21'].map((v) => [v === null ? '{"notes":[]}' : `{"version":${v},"notes":[]}`, notOne]),
    ['{"version":1}', 'notes is not a list'],
    ['{"version":1,"notes":[null]}', 'note 1: not an object'],
    ...['n2', 'N0', 'N', 7, 'N9007199254740993'].map((id) => [storeWith((n) => { n[1].id = id; }), badId]),
    [storeWith((n) => { n[1].id = 'N1'; }), 'note 2 (N1): the id is already note 1'],
    [storeWith((n) => { n[0].topic = 7; n[0].verifiedAt = 'soon'; }), 'note 1 (N1): topic is not text'],
    [storeWith((n) => { n[0].verifiedAt = 'soon'; }), 'note 1 (N1): verifiedAt is not a date'],
    ...[1.5, '30'].map((v) => [storeWith((n) => { n[0].freshDays = v; }), 'note 1 (N1): freshDays is neither null nor a whole number']),
    [storeWith((n) => { n[0].job = 7; }), 'note 1 (N1): job is neither null nor text'],
  ]) assert.deepEqual(readNotes(text), { ok: false, problem }, text);
  assert.equal(readNotes(storeWith((n) => { n[1].id = 'N9007199254740991'; })).ok, true);
  assert.equal(readNotes(storeWith((n) => { n[0].freshDays = 0; })).ok, true);
  const trimmed = readNotes(storeWith((n) => { delete n[0].freshDays; delete n[0].job; }));
  assert.equal(trimmed.ok, true);
  assert.deepEqual(Object.keys(itemAt(trimmed.notes, 0)), ['id', 'topic', 'fact', 'source', 'recordedAt', 'verifiedAt']);
  assert.ok(!problemOf(readNotes('{"version":1,"notes":[')).includes('['), 'the parse error is not quoted');
});

test('research notes: notesFreshDays reads notes.freshDays from 1 to 3650 and says when it fell back (#320 AC4)', () => {
  const fallback = 'notes.freshDays is not a whole number from 1 to 3650, so notes stay fresh for 90 days after they were last verified; a note\'s own freshDays overrides it.';
  assert.deepEqual(notesFreshDays(DEFAULT_CONFIG), { days: 90, line: freshLine(90) });
  for (const days of [1, 3650]) assert.deepEqual(notesFreshDays({ notes: { freshDays: days } }), { days, line: freshLine(days) });
  for (const v of [0, 3651, 1.5, '30', null]) assert.deepEqual(notesFreshDays({ notes: { freshDays: v } }), { days: 90, line: fallback }, String(v));
  for (const cfg of [null, [null], undefined, {}, { notes: [null] }, { notes: {} }, { notes: 'x' }]) {
    assert.deepEqual(notesFreshDays(cfg), { days: 90, line: freshLine(90) }, JSON.stringify(cfg));
  }
});

test('research notes: freshness is half-open and reads now as a string, a number or a Date (#320 AC5)', () => {
  const n1 = storeNote(0);
  const before = '2026-03-31T23:59:59.999Z';
  const at = '2026-04-01T00:00:00.000Z';
  for (const now of [before, Date.parse(before), new Date(before)]) assert.deepEqual(noteFreshness(n1, now, DEFAULT_CONFIG), { fresh: true, staleAt: at, days: 90 });
  for (const now of [at, Date.parse(at), new Date(at)]) assert.deepEqual(noteFreshness(n1, now, DEFAULT_CONFIG), { fresh: false, staleAt: at, days: 90 });
});

test('research notes: freshness counts from verifiedAt, and a note\'s own freshDays beats config (#320 AC6)', () => {
  assert.deepEqual(noteFreshness(storeNote(0), NOTE_NOW, DEFAULT_CONFIG), { fresh: true, staleAt: '2026-04-01T00:00:00.000Z', days: 90 });
  assert.deepEqual(noteFreshness(storeNote(1), NOTE_NOW, DEFAULT_CONFIG), { fresh: false, staleAt: '2026-01-31T00:00:00.000Z', days: 30 });
  assert.deepEqual(noteFreshness(storeNote(0), '2026-01-11T00:00:00.000Z', { notes: { freshDays: 10 } }), { fresh: false, staleAt: '2026-01-11T00:00:00.000Z', days: 10 });
});

test('research notes: an unreadable note or time is stale with no staleAt (#320 AC7)', () => {
  const n1 = storeNote(0);
  for (const [note, now] of [
    [null, NOTE_NOW], [[null], NOTE_NOW], [storeNote(0, { verifiedAt: 'soon' }), NOTE_NOW], [n1, 'soon'], [n1, null],
    [storeNote(0, { verifiedAt: '+275760-09-13T00:00:00.000Z' }), NOTE_NOW],
  ]) assert.deepEqual(noteFreshness(note, now, DEFAULT_CONFIG), STALE_UNREAD, JSON.stringify([note, now]));
  for (const freshDays of [0, 3651]) assert.equal(noteFreshness(storeNote(0, { freshDays }), NOTE_NOW, DEFAULT_CONFIG).days, 90);
  assert.deepEqual(noteFreshness(storeNote(0, { verifiedAt: '2026-06-01T00:00:00.000Z' }), NOTE_NOW, DEFAULT_CONFIG), { fresh: true, staleAt: '2026-08-30T00:00:00.000Z', days: 90 });
});

test('research notes: the never-throw functions hold for values that throw when read (#320 AC36)', () => {
  const n1 = storeNote(0);
  const boom = () => { throw new Error('x'); };
  for (const now of [Symbol(), 10n, { valueOf: boom }]) assert.deepEqual(noteFreshness(n1, now, DEFAULT_CONFIG), STALE_UNREAD, typeof now);
  assert.deepEqual(noteFreshness({ get verifiedAt() { return boom(); } }, NOTE_NOW, DEFAULT_CONFIG), STALE_UNREAD);
  assert.deepEqual(notesFreshDays({ get notes() { return boom(); } }), { days: 90, line: freshLine(90) });
  assert.deepEqual(noteFreshness(n1, NOTE_NOW, { get notes() { return boom(); } }), { fresh: true, staleAt: '2026-04-01T00:00:00.000Z', days: 90 });
  assert.equal(notesLockHeld('{"pid":1,"at":"x"}', Symbol(), () => true), false);
  const throwingText = { toString: boom };
  assert.deepEqual(readNotes(throwingText), { ok: false, problem: 'the store is not text' });
  assert.deepEqual(personalData(throwingText), []);
});

test('research notes: personalData names emails, home-folder paths and URL credentials (#320 AC8)', () => {
  const bs = String.fromCharCode(92);
  for (const [text, rules] of [
    ['user@example.com', ['email-address']],
    ...['pkg@1.2.3', 'node@22.x', 'https://host/@user', 'https://x.com/home/page', 'x/home/alice', '/home/'].map((t) => [t, []]),
    ['git@github.com:org/repo', ['email-address']],
    ...[`C:${bs}Users${bs}alice`, 'C:/Users/alice', '/home/bob', '"/Users/bob"', '/HOME/Bob'].map((t) => [t, ['home-path']]),
    ['file at /home/runner/work', ['home-path']],
    ['https://user:pw@host/x', ['url-credentials']],
    ['https://user:pw@example.com/x', ['email-address', 'url-credentials']],
    ['mail a@b.io from /home/me via https://u@h', ['email-address', 'home-path', 'url-credentials']],
    [null, []], [[null], []],
  ]) assert.deepEqual(personalData(text), rules, JSON.stringify(text));
});

test('research notes: personalData runs in linear time (#320 AC9)', () => {
  for (const [label, make] of [
    ['a', (n: number) => 'a'.repeat(n)], ['@ a.', (n: number) => '@' + 'a.'.repeat(n)], ['a@', (n: number) => 'a@'.repeat(n)], ['a@ a.1', (n: number) => 'a@' + 'a.1'.repeat(n)],
    ['/home', (n: number) => '/home'.repeat(n)], [' /home', (n: number) => ' /home'.repeat(n)], ['://', (n: number) => '://'.repeat(n)],
  ] as const) assertLinear(`personalData on ${label}`, (n) => { const text = make(n); return () => personalData(text); });
});

test('research notes: addNote adds the next id with recordedAt and verifiedAt now, keeping the records it was given (#320 AC10)', () => {
  const notes = storeNotes();
  const result = roundTrips(addNote(notes, { ...NOTE_VALID, job: '12-demo' }, NOTE_NOW, DEFAULT_CONFIG));
  const want = { id: 'N3', topic: 'node/fetch/keepalive', fact: NOTE_VALID.fact, source: NOTE_VALID.source, recordedAt: NOTE_NOW, verifiedAt: NOTE_NOW, freshDays: null, job: '12-demo' };
  assert.deepEqual(result.note, want);
  assert.deepEqual(Object.keys(result.note), Object.keys(want));
  assert.equal(result.notes.length, 3);
  assert.equal(result.notes[0], notes[0]);
  assert.equal(result.notes[1], notes[1]);
  assert.equal(result.notes[2], result.note);
  assert.equal(notes.length, 2);
  for (const job of [undefined, null, '']) assert.equal(roundTrips(addNote([], { ...NOTE_VALID, job }, NOTE_NOW, DEFAULT_CONFIG)).note.job, null);
  assert.throws(() => untyped(addNote, 'x', NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG), { message: 'The store is not a list of notes.' });
  for (const now of ['soon', 7]) assert.throws(() => addNote(notes, NOTE_VALID, now, DEFAULT_CONFIG), { message: 'The note was not saved: the time is not a date.' });
  const rec = (id: string, topic: string) => storeNote(0, { id, topic });
  assert.equal(addNote([], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG).note.id, 'N1');
  assert.equal(roundTrips(addNote([rec('N1', 'a/one'), rec('N5', 'a/five')], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG)).note.id, 'N6');
  assert.equal(roundTrips(addNote([itemAt(notes, 0)], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG)).note.id, 'N2');
  assert.throws(() => addNote([rec('N9007199254740991', 'a/last')], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG), { message: 'The note was not saved: no id is left after N9007199254740991.' });
});

test('research notes: addNote folds white space in the fact and trims the source and job (#320 AC11)', () => {
  const c = String.fromCharCode;
  const fact = `  fetch${c(9)}keeps${c(13)}connections${c(0xa0)}alive by default.  `;
  const { note } = roundTrips(addNote([], { ...NOTE_VALID, fact, source: '  docs/x.md  ', job: ' 12-demo ' }, NOTE_NOW, DEFAULT_CONFIG));
  assert.equal(note.fact, 'fetch keeps connections alive by default.');
  assert.equal(note.source, 'docs/x.md');
  assert.equal(note.job, '12-demo');
  for (const sep of [c(10), c(0x2028), c(0x2029)]) assert.equal(addNote([], { ...NOTE_VALID, fact: `fetch keeps${sep}connections alive.` }, NOTE_NOW, DEFAULT_CONFIG).note.fact, 'fetch keeps connections alive.');
  refusesNote({ ...NOTE_VALID, topic: ' node/x' }, 'topic must be lower-case letters and digits in words joined by - . _ or /');
});

test('research notes: addNote checks the length of each field in code points (#320 AC12)', () => {
  const emoji = String.fromCodePoint(0x1f600);
  assert.equal(addNote([], { ...NOTE_VALID, topic: 'a'.repeat(80) }, NOTE_NOW, DEFAULT_CONFIG).note.topic.length, 80);
  refusesNote({ ...NOTE_VALID, topic: 'a'.repeat(81) }, 'topic is 81 characters; the cap is 80');
  refusesNote({ ...NOTE_VALID, topic: 'ab' }, 'topic is 2 characters; it needs at least 3');
  assert.equal(addNote([], { ...NOTE_VALID, fact: emoji.repeat(1000) }, NOTE_NOW, DEFAULT_CONFIG).note.fact.length, 2000);
  refusesNote({ ...NOTE_VALID, fact: emoji.repeat(1001) }, 'fact is 1001 characters; the cap is 1000');
  refusesNote({ ...NOTE_VALID, fact: 'a'.repeat(19) }, 'fact is 19 characters; it needs at least 20');
  assert.equal(addNote([], { ...NOTE_VALID, source: 'a'.repeat(500) }, NOTE_NOW, DEFAULT_CONFIG).note.source.length, 500);
  refusesNote({ ...NOTE_VALID, source: 'a'.repeat(501) }, 'source is 501 characters; the cap is 500');
  refusesNote({ ...NOTE_VALID, job: 'a'.repeat(201) }, 'job is 201 characters; the cap is 200');
  for (const input of [null, [null], {}]) refusesNote(input, 'topic is missing; fact is missing; source is missing');
});

test('research notes: addNote checks the shape of each field (#320 AC13)', () => {
  const topicShape = 'topic must be lower-case letters and digits in words joined by - . _ or /';
  for (const topic of ['Node/x', 'a--b', 'a/b/']) refusesNote({ ...NOTE_VALID, topic }, topicShape);
  const both = roundTrips(addNote(roundTrips(addNote([], { ...NOTE_VALID, topic: 'node/x' }, NOTE_NOW, DEFAULT_CONFIG)).notes, { ...NOTE_VALID, topic: 'node-x' }, NOTE_NOW, DEFAULT_CONFIG));
  assert.deepEqual(both.notes.map((n) => n.topic), ['node/x', 'node-x']);
  // n4 has the topic shape; at 2 characters only its length is refused (AC12's minimum of 3), never its shape.
  refusesNote({ ...NOTE_VALID, topic: 'n4' }, 'topic is 2 characters; it needs at least 3');
  assert.equal(addNote([], { ...NOTE_VALID, topic: 'n42' }, NOTE_NOW, DEFAULT_CONFIG).note.topic, 'n42');
  refusesNote({ ...NOTE_VALID, fact: `fetch keeps${String.fromCharCode(0x85)}connections alive.` }, 'fact holds a control character');
  refusesNote({ ...NOTE_VALID, source: `docs/x.md${String.fromCharCode(10)}more` }, 'source holds a control character');
  refusesNote({ ...NOTE_VALID, job: `a${String.fromCharCode(0)}b` }, 'job holds a control character');
  refusesNote({ ...NOTE_VALID, source: 'ftp://example.com/x' }, 'source is a ftp URL; only http and https are allowed');
  refusesNote({ ...NOTE_VALID, source: 'https://[' }, 'source is not a valid URL');
  for (const source of ['HTTPS://Example.com/x', 'npm view node versions', 'docs/copilot.md']) {
    assert.equal(roundTrips(addNote([], { ...NOTE_VALID, source }, NOTE_NOW, DEFAULT_CONFIG)).note.source, source);
  }
  for (const freshDays of [0, 3651, 1.5, '30']) refusesNote({ ...NOTE_VALID, freshDays }, 'freshDays must be a whole number from 1 to 3650');
  for (const freshDays of [1, 3650]) assert.equal(roundTrips(addNote([], { ...NOTE_VALID, freshDays }, NOTE_NOW, DEFAULT_CONFIG)).note.freshDays, freshDays);
  assert.throws(() => addNote(storeNotes(), { ...NOTE_VALID, job: 7 }, NOTE_NOW, DEFAULT_CONFIG), { message: 'The note was not saved: job must be a job id.' });
});

test('research notes: secrets and personal data are refused by field and rule, never quoted (#320 AC14)', () => {
  const quietly = (input: unknown, problems: string) => {
    assert.throws(() => addNote([], input, NOTE_NOW, DEFAULT_CONFIG), (e) => e instanceof Error && e.message === `The note was not saved: ${problems}.` && holdsNoPiece(e.message, NOTE_TOKEN));
  };
  quietly({ ...NOTE_VALID, fact: `The deploy key is ${NOTE_TOKEN} in the old config.` }, 'fact: github-token');
  quietly({ ...NOTE_VALID, source: 'https://user:pw@example.com/x' }, 'source: email-address; source: url-credentials');
  quietly({ ...NOTE_VALID, topic: 'sk-' + 'ant-' + 'a'.repeat(20) }, 'topic: anthropic-key');
  const long = `The key ${NOTE_TOKEN} ${'x'.repeat(952)}`;
  assert.equal([...long].length, 1001);
  quietly({ ...NOTE_VALID, fact: long, source: NOTE_TOKEN }, 'fact is 1001 characters; the cap is 1000; source: github-token');
});

test('research notes: a source holding an absolute local path is refused, a repository path is kept (#320 privacy review)', () => {
  const bs = String.fromCharCode(92);
  const absolute = 'source is an absolute path; give a path inside the repository';
  const refused = ['/opt/build/x.txt', '/var/lib/x', `D:${bs}proj${bs}a.md`, 'C:/Projects/x', `${bs}${bs}host${bs}share${bs}x`, '//host/share/x', '~/notes/a', `~${bs}notes`, 'cat /opt/ci/agent/work/x.md', 'see "/mnt/c/clients"'];
  for (const source of refused) refusesNote({ ...NOTE_VALID, source }, absolute);
  // A home folder is both: the shape problem first, then the personal-data rule (AC12's order).
  refusesNote({ ...NOTE_VALID, source: '/home/bob/x' }, `${absolute}; source: home-path`);
  const kept = ['https://x.com/home/page', 'HTTPS://Example.com/opt/x', 'docs/copilot.md', './docs/x.md', 'npm view node versions', 'node --test test/a.test.mjs', 'git log -- factory/lib', 'RFC 9110 section 5 / 6', 'a~/b'];
  for (const source of kept) assert.equal(roundTrips(addNote([], { ...NOTE_VALID, source }, NOTE_NOW, DEFAULT_CONFIG)).note.source, source);
  // A fact may name a system path, which is often the fact itself; a home folder in a fact is still refused.
  assert.equal(addNote([], { ...NOTE_VALID, fact: 'Linux reads host names from /etc/hosts first.' }, NOTE_NOW, DEFAULT_CONFIG).note.fact, 'Linux reads host names from /etc/hosts first.');
  refusesNote({ ...NOTE_VALID, fact: 'The cache lives under /home/bob/.npm by default.' }, 'fact: home-path');
});

test('research notes: at most one fresh note per topic, checked after every other problem (#320 AC15)', () => {
  const notes = storeNotes();
  const onN1 = { ...NOTE_VALID, topic: 'node/test-runner/only-flag' };
  assert.throws(() => addNote(notes, onN1, NOTE_NOW, DEFAULT_CONFIG), { message: 'Note N1 on topic node/test-runner/only-flag is fresh until 2026-04-01: change it with note update N1, or confirm it with note verify N1.' });
  const later = roundTrips(addNote(notes, onN1, '2026-04-01T00:00:00.000Z', DEFAULT_CONFIG));
  assert.deepEqual(later.notes.map((n) => n.id), ['N1', 'N2', 'N3']);
  assert.equal(roundTrips(addNote(notes, { ...NOTE_VALID, topic: 'claude/plugin-format' }, NOTE_NOW, DEFAULT_CONFIG)).note.id, 'N3');
  refusesNote({ ...onN1, fact: 'a'.repeat(19) }, 'fact is 19 characters; it needs at least 20', notes);
  // Two fresh notes on one topic (a hand edit): the first in findNotes order is named, the one verified latest.
  const twins = [storeNote(0), storeNote(0, { id: 'N2', verifiedAt: '2026-02-01T00:00:00.000Z' })];
  assert.throws(() => addNote(twins, onN1, NOTE_NOW, DEFAULT_CONFIG), { message: 'Note N2 on topic node/test-runner/only-flag is fresh until 2026-05-02: change it with note update N2, or confirm it with note verify N2.' });
});

test('research notes: updateNote changes fact, source or freshDays and re-verifies the note in place (#320 AC16)', () => {
  const notes = storeNotes();
  const fact = 'The plugin manifest is .claude-plugin/plugin.json in the repository.';
  const result = roundTrips(updateNote(notes, 'N2', { fact }, NOTE_NOW, DEFAULT_CONFIG));
  assert.deepEqual(result.note, { ...notes[1], fact, verifiedAt: NOTE_NOW });
  assert.deepEqual(Object.keys(result.note), Object.keys(itemAt(notes, 1)));
  assert.equal(result.notes[1], result.note);
  assert.equal(result.notes[0], notes[0]);
  assert.deepEqual(noteFreshness(result.note, NOTE_NOW, DEFAULT_CONFIG), { fresh: true, staleAt: '2026-03-17T00:00:00.000Z', days: 30 });
  for (const changes of [{}, null, [null], { topic: 'x/y', job: 'other', fact: undefined }]) {
    assert.deepEqual(roundTrips(updateNote(notes, 'N2', changes, NOTE_NOW, DEFAULT_CONFIG)).note, { ...notes[1], verifiedAt: NOTE_NOW }, JSON.stringify(changes));
  }
  assert.equal(roundTrips(updateNote(notes, 'N2', { freshDays: null }, NOTE_NOW, DEFAULT_CONFIG)).note.freshDays, null);
  assert.equal(roundTrips(updateNote(notes, 'N1', { source: ' docs/y.md ', freshDays: 7 }, NOTE_NOW, DEFAULT_CONFIG)).note.source, 'docs/y.md');
  assert.throws(() => updateNote(notes, 'N9', { fact: 'short' }, NOTE_NOW, DEFAULT_CONFIG), { message: 'No research note N9.' });
  assert.throws(() => updateNote(notes, 'N1', {}, 'soon', DEFAULT_CONFIG), { message: 'The note was not saved: the time is not a date.' });
  assert.throws(() => updateNote(notes, 'N1', { fact: 'short' }, NOTE_NOW, DEFAULT_CONFIG), { message: 'The note was not saved: fact is 5 characters; it needs at least 20.' });
  assert.throws(() => untyped(updateNote, null, 'N1', {}, NOTE_NOW, DEFAULT_CONFIG), { message: 'The store is not a list of notes.' });
  const twins = [storeNote(0), storeNote(0, { id: 'N2' })];
  assert.throws(() => updateNote(twins, 'N2', {}, NOTE_NOW, DEFAULT_CONFIG), { message: 'Note N1 on topic node/test-runner/only-flag is fresh until 2026-04-01: change it with note update N1, or confirm it with note verify N1.' });
});

test('research notes: removeNote drops one note (#320 AC17)', () => {
  const notes = storeNotes();
  const result = roundTrips(removeNote(notes, 'N1'));
  assert.deepEqual(result, { notes: [notes[1]], note: notes[0] });
  assert.throws(() => removeNote(notes, 'N9'), { message: 'No research note N9.' });
  assert.throws(() => untyped(removeNote, {}, 'N1'), { message: 'The store is not a list of notes.' });
});

test('research notes: findNotes takes an id or a topic, freshest first (#320 AC18)', () => {
  const notes = storeNotes();
  assert.deepEqual(findNotes(notes, 'N2', NOTE_NOW, DEFAULT_CONFIG), [notes[1]]);
  for (const ref of ['n2', 'N9']) assert.deepEqual(findNotes(notes, ref, NOTE_NOW, DEFAULT_CONFIG), []);
  const on = (id: string, day: string) => storeNote(0, { id, topic: 't', verifiedAt: `${day}T00:00:00.000Z` });
  const four = [on('N1', '2025-06-01'), on('N2', '2026-02-01'), on('N3', '2025-12-01'), on('N4', '2025-12-01')];
  assert.deepEqual(findNotes(four, 't', '2026-03-01T00:00:00.000Z', DEFAULT_CONFIG).map((n) => n.id), ['N2', 'N3', 'N4', 'N1']);
  const unread = [storeNote(0, { id: 'N1', topic: 't', verifiedAt: 'soon' }), ...four];
  assert.deepEqual(findNotes(unread, 't', '2026-03-01T00:00:00.000Z', DEFAULT_CONFIG).map((n) => n.id), ['N2', 'N3', 'N4', 'N1', 'N1']);
  assert.notEqual(findNotes(notes, 'N2', NOTE_NOW, DEFAULT_CONFIG), notes);
  assert.deepEqual(findNotes([], 't', NOTE_NOW, DEFAULT_CONFIG), []);
  assert.deepEqual(untyped(findNotes, null, 't', NOTE_NOW, DEFAULT_CONFIG), []);
});

test('research notes: renderNoteList prints the rule and one line per note (#320 AC19)', () => {
  assert.equal(renderNoteList([], NOTE_NOW, DEFAULT_CONFIG), 'No research notes yet.');
  assert.equal(renderNoteList(storeNotes(), NOTE_NOW, DEFAULT_CONFIG), joined(
    freshLine(90),
    'N1  fresh until 2026-04-01  node/test-runner/only-flag  Node 20 runs only the tests marked only when --test-only is given.',
    'N2  stale since 2026-01-31  claude/plugin-format  A Claude Code plugin manifest lives at .claude-plugin/plugin.json.',
  ));
  const line = (fact: string) => itemAt(renderNoteList([storeNote(0, { fact })], NOTE_NOW, DEFAULT_CONFIG).split(String.fromCharCode(10)), 1);
  const emoji = String.fromCodePoint(0x1f600);
  assert.ok(line('a'.repeat(100)).endsWith(`  ${'a'.repeat(100)}`));
  assert.ok(line(emoji.repeat(101)).endsWith(`  ${emoji.repeat(97)}...`));
  assert.ok(line(`a${String.fromCharCode(0x2028)}b${String.fromCharCode(0x85)}c`).endsWith('  a b c'));
  assert.equal(itemAt(renderNoteList([storeNote(0, { verifiedAt: 'soon' })], NOTE_NOW, DEFAULT_CONFIG).split(String.fromCharCode(10)), 1).slice(0, 42), 'N1  stale (its verifiedAt cannot be read) ');
});

test('research notes: renderNote prints eight lines, nothing cut (#320 AC20)', () => {
  assert.equal(renderNote(storeNote(1), NOTE_NOW, DEFAULT_CONFIG), joined(
    'N2  stale since 2026-01-31',
    'topic: claude/plugin-format',
    'fact: A Claude Code plugin manifest lives at .claude-plugin/plugin.json.',
    'source: docs/copilot.md',
    'recorded: 2026-01-01T00:00:00.000Z',
    'verified: 2026-01-01T00:00:00.000Z',
    'fresh for: 30 days after verified (this note\'s own freshDays)',
    'job: 12-demo',
  ));
  const lines = (note: ResearchNote, cfg: unknown = DEFAULT_CONFIG) => renderNote(note, NOTE_NOW, cfg).split(String.fromCharCode(10));
  const n1 = lines(storeNote(0));
  assert.equal(n1.length, 8);
  assert.equal(n1[0], 'N1  fresh until 2026-04-01');
  assert.equal(n1[6], 'fresh for: 90 days after verified (notes.freshDays)');
  assert.equal(n1[7], 'job: none');
  const soon = lines(storeNote(0, { verifiedAt: 'soon' }));
  assert.equal(soon[0], 'N1  stale (its verifiedAt cannot be read)');
  assert.equal(soon[5], 'verified: soon');
  assert.equal(lines(storeNote(0, { freshDays: 0 }))[6], 'fresh for: 90 days after verified (notes.freshDays)');
  assert.equal(lines(storeNote(0), { notes: { freshDays: 10 } })[6], 'fresh for: 10 days after verified (notes.freshDays)');
  const { job, ...noJob } = storeNote(0);
  assert.equal(job, null);
  assert.equal(lines(noJob)[7], 'job: none');
  const long = 'b'.repeat(300);
  assert.equal(lines(storeNote(0, { fact: `${long}${String.fromCharCode(13)}end` }))[2], `fact: ${long} end`);
});

test('research notes: notesLockHeld holds a live lock for under a minute (#320 AC21)', () => {
  const now = Date.parse(NOTE_NOW);
  const L = (at: number) => JSON.stringify({ pid: 123, at: new Date(at).toISOString() });
  const yes = () => true;
  assert.equal(NOTES_LOCK_MAX_MS, 60_000);
  for (const [text, alive, want] of [
    [L(now - 59_999), yes, true], [L(now - 60_000), yes, false], [L(now - 59_999), () => false, false], [L(now + 1), yes, false],
    ['x', yes, false], [null, yes, false], [[null], yes, false],
    [L(now), () => { throw new Error('x'); }, false], [L(now), 'yes', false],
  ]) assert.equal(notesLockHeld(text, now, alive), want, JSON.stringify([text, String(alive)]));
});
const NF_LEFT_OUT = 'The size cap (`notes.maxBytes`) left these fresh notes out. Read one with `node factory/bin/job.mjs note show <id>`.';
const NF_RESULT = { text: NF_TEXT, reason: null, shown: ['N2', 'N1'], stale: ['N3'], withheld: NF_WITHHELD_LIST, dropped: [], secrets: [], limit: 8000 };
const nfEmpty = (reason: string, limit: number | null) => ({ text: null, reason, shown: [], stale: [], withheld: [], dropped: [], secrets: [], limit });
const NF_ERROR = nfEmpty('error', null);
const nfShown = (notes: unknown, text: string, now = NOTES_JOB.now) => jobNotes(notes, { text, now }).shown;
const nfThrowing = (key: string) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error('x'); } });

test('research notes delivery: notes.maxBytes is the cap, 8000 by default, and notesLimit never throws (#324 AC1)', () => {
  assert.deepEqual(DEFAULT_CONFIG.notes, { freshDays: 90, maxBytes: 8000 });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('atlas') + 1], 'notes');
  assert.equal(notesLimit(DEFAULT_CONFIG), 8000);
  assert.equal(notesLimit({ notes: { maxBytes: 0 } }), 0);
  assert.equal(notesLimit({ notes: { maxBytes: 500 } }), 500);
  const fallbacks = [{ notes: { maxBytes: -1 } }, { notes: { maxBytes: 1.5 } }, { notes: { maxBytes: '8000' } }, null, [null], { notes: [null] }, nfThrowing('notes')];
  fallbacks.forEach((c, i) => assert.equal(notesLimit(c), 8000, `fallback ${i}`));
});

test('research notes delivery: jobNotes renders the fresh notes, the stale ones by topic and the withheld ones by rule (#324 AC2)', () => {
  assert.equal(Buffer.byteLength(NF_TEXT, 'utf8'), 1194);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB, DEFAULT_CONFIG), NF_RESULT);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB), NF_RESULT);
});

test('research notes delivery: fresh notes are ranked by topic words in the job text, then latest verified, then store order (#324 AC3)', () => {
  const A = nfNote('N1', 'mermaid/edge-text', NF_NOV);
  const B = nfNote('N2', 'git/log', NF_DEC);
  for (const [text, want] of [
    ['Fix the MERMAID diagram', ['N1', 'N2']],
    [`mermaid${String.fromCharCode(0xa0)}x`, ['N1', 'N2']],
    [`a${String.fromCharCode(13)}mermaid`, ['N1', 'N2']],
    ['edge_text', ['N1', 'N2']],
    ['mermaidedge', ['N2', 'N1']],
    [`merm${String.fromCharCode(0xe4)}id`, ['N2', 'N1']],
    ['', ['N2', 'N1']],
  ] as const) assert.deepEqual(nfShown([A, B], text), want, JSON.stringify(text));
  assert.deepEqual(nfShown([{ ...A, topic: 'Mermaid/Edge-Text' }, B], 'Fix the MERMAID diagram'), ['N1', 'N2']);
  const C = nfNote('N3', 'edge/edge', NF_DEC);
  const D = nfNote('N4', 'mermaid/edge', NF_DEC);
  assert.deepEqual(nfShown([C, D], 'mermaid edge'), ['N4', 'N3']);
  assert.deepEqual(nfShown([nfNote('N5', 'node/x', NF_DEC), nfNote('N6', 'node/x', NF_DEC)], 'node'), ['N5', 'N6']);
  assert.deepEqual(nfShown([nfNote('N7', 'a/x/mermaid', NF_DEC), nfNote('N8', 'b/c', NF_DEC)], 'a x'), ['N7', 'N8']);
});

test('research notes delivery: only fresh notes are shown, and a time that cannot be read makes every note stale (#324 AC4)', () => {
  assert.ok(!NF_TEXT.includes('fetch keeps connections'));
  assert.ok(!NF_TEXT.includes('nodejs.org/api/globals'));
  for (const now of [undefined, 'soon']) {
    assert.deepEqual(jobNotes(NOTES_FIXTURE, { text: NOTES_JOB.text, now }), { ...nfEmpty('none', 8000), stale: ['N1', 'N2', 'N3', 'N4', 'N5'] }, String(now));
  }
});

test('research notes delivery: a fresh note a scan matches is withheld by id and rules; a stale one is only listed (#324 AC5)', () => {
  const both = jobNotes(nfWith('N4', { fact: `The key ${NF_AWS} belongs to owner@example.org in the file.` }), NOTES_JOB);
  assert.deepEqual(both.withheld, [{ id: 'N4', rules: ['aws-access-key', 'email-address'] }, NF_WITHHELD_LIST[1]]);
  assert.ok(!textOf(both).includes(NF_AWS) && !textOf(both).includes('owner@example.org') && !textOf(both).includes('aws/cli/profile') && !textOf(both).includes('docs.aws'));
  const topicFirst = jobNotes(nfWith('N5', { topic: 'gh/api/owner@example.org', fact: `Holds ${NF_AWS} as a key, long enough.` }), NOTES_JOB);
  assert.deepEqual(topicFirst.withheld[1], { id: 'N5', rules: ['aws-access-key', 'email-address'] });
  const staleKey = jobNotes(nfWith('N3', { fact: `fetch keeps connections alive ${NF_AWS}.` }), NOTES_JOB);
  assert.deepEqual(staleKey, NF_RESULT);
  const token = 'gh' + 'p_' + 'A'.repeat(36);
  const staleTopic = jobNotes(nfWith('N3', { topic: token }), NOTES_JOB);
  assert.equal(staleTopic.text, lf(...NF_HEAD(), '', ...NF_N2, '', ...NF_N1, ...NF_STALE('- N3 (its topic is withheld)'), ...NF_WITHHELD));
  assert.deepEqual(staleTopic.stale, ['N3']);
});

test('research notes delivery: ranked notes are kept while they fit under the cap, and the rest are listed under Left out (#324 AC7)', () => {
  assert.equal(Buffer.byteLength(NF_HEAD('Size cap: 570 bytes (`notes.maxBytes`).').join('\n')), 362);
  assert.equal(Buffer.byteLength(NF_N2.join('\n')), 208);
  assert.equal(Buffer.byteLength(NF_N1.join('\n')), 196);
  for (const [maxBytes, reason, shown, dropped] of [
    [570, null, ['N2'], ['N1']],
    [569, null, ['N1'], ['N2']],
    [558, null, ['N1'], ['N2']],
    [557, 'none', [], ['N2', 'N1']],
  ]) {
    const got = jobNotes(NOTES_FIXTURE, NOTES_JOB, { notes: { maxBytes } });
    assert.deepEqual([got.reason, got.shown, got.dropped, got.limit], [reason, shown, dropped, maxBytes], String(maxBytes));
  }
  const capped = jobNotes(NOTES_FIXTURE, NOTES_JOB, { notes: { maxBytes: 570 } }).text;
  assert.equal(capped, lf(...NF_HEAD('Size cap: 570 bytes (`notes.maxBytes`).'), '', ...NF_N2, ...NF_STALE('- N3 `node/fetch/keepalive`'), ...NF_WITHHELD,
    '', '## Left out', '', NF_LEFT_OUT, '', '- N1 `git/log/first-parent`'));
});

test('research notes delivery: no note to show gives reason none and the lists (#324 AC8)', () => {
  assert.deepEqual(jobNotes([], NOTES_JOB), nfEmpty('none', 8000));
  assert.deepEqual(jobNotes(NOTES_FIXTURE.slice(2), NOTES_JOB), { ...nfEmpty('none', 8000), stale: ['N3'], withheld: NF_WITHHELD_LIST });
});

test('research notes delivery: a cap of 0 is off, and nothing is read (#324 AC9)', () => {
  const off = { notes: { maxBytes: 0 } };
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB, off), nfEmpty('off', 0));
  assert.deepEqual(jobNotes([nfThrowing('topic')], nfThrowing('text'), off), nfEmpty('off', 0));
});

test('research notes delivery: records the store check refuses, and repeated ids, are skipped (#324 AC10)', () => {
  const [, N2] = NOTES_FIXTURE;
  assert.deepEqual(jobNotes([null, N2], NOTES_JOB).shown, ['N2']);
  for (const bad of [null, [null], 'N1', { ...N2, fact: 7 }, { ...N2, id: 'N0' }, { ...N2, verifiedAt: 'soon' }, { ...N2, freshDays: 'x' }, { ...N2, job: 7 }]) {
    const got = jobNotes([bad], NOTES_JOB);
    assert.deepEqual(got, nfEmpty('none', 8000), JSON.stringify(bad));
  }
  const twice = jobNotes([N2, { ...N2, fact: 'A second fact with the same id as N2.' }], NOTES_JOB);
  assert.deepEqual(twice.shown, ['N2']);
  assert.ok(!textOf(twice).includes('A second fact'));
});

test('research notes delivery: null arguments and values that throw give the error result or the defaults (#324 AC11)', () => {
  assert.deepEqual(jobNotes(null, NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes(undefined, NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes('N1', NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes([null], NOTES_JOB), nfEmpty('none', 8000));
  for (const job of [null, [null]]) assert.deepEqual(jobNotes(NOTES_FIXTURE, job), { ...nfEmpty('none', 8000), stale: ['N1', 'N2', 'N3', 'N4', 'N5'] });
  const defaultLine = 'Size cap: 8000 bytes (the default: `notes.maxBytes` is not a whole number of 0 or more).';
  const text = lf(...NF_HEAD(defaultLine), '', ...NF_N2, '', ...NF_N1, ...NF_STALE('- N3 `node/fetch/keepalive`'), ...NF_WITHHELD);
  assert.equal(Buffer.byteLength(NF_HEAD(defaultLine).join('\n')), 411);
  assert.equal(Buffer.byteLength(text), 1242);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB, null), { ...NF_RESULT, text });
  assert.deepEqual(jobNotes([...NOTES_FIXTURE, nfThrowing('topic')], NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, nfThrowing('text')), NF_ERROR);
});

test('research notes delivery: jobNotes, jobNotesNote and notesLimit never throw (#324 AC11a)', () => {
  const hostile = new Proxy({}, { get() { throw new Error('x'); }, ownKeys() { throw new Error('x'); }, getPrototypeOf() { throw new Error('x'); } });
  const values = [undefined, null, [null], 'x', 7, {}, [], hostile, nfThrowing('notes'), nfThrowing('reason'), [hostile], { text: hostile }];
  for (const a of values) {
    assert.doesNotThrow(() => notesLimit(a));
    assert.doesNotThrow(() => jobNotesNote(a));
    for (const b of values) assert.doesNotThrow(() => jobNotes(a, b, a));
  }
});

test('research notes delivery: each list section shows at most 20 lines (#324 AC12)', () => {
  const now = NOTES_JOB.now;
  const old = '2000-01-01T00:00:00.000Z';
  const stale = Array.from({ length: 21 }, (_, i) => nfNote(`N${i + 2}`, `tool/s${i + 2}`, old));
  const got = jobNotes([nfNote('N1', 'tool/x', NF_DEC), ...stale], { text: '', now });
  assert.equal(got.stale.length, 21);
  const lines = textOf(got).split('\n');
  const at = lines.indexOf('## Stale, not shown');
  assert.deepEqual(lines.slice(at + 4, -1), [...stale.slice(0, 20).map((n) => `- ${n.id} \`${n.topic}\``), '- and 1 more']);
});

test('research notes delivery: every field stays on its one line (#324 AC13)', () => {
  const LF = String.fromCharCode(10);
  const fact = `# Heading${LF}more text${String.fromCharCode(0x2028)}and the end of it.`;
  const got = jobNotes([nfNote('N1', 'a`b', NF_DEC, fact, `https://example.com/a${String.fromCharCode(13)}b`)], { text: '', now: NOTES_JOB.now });
  const lines = textOf(got).split(LF);
  assert.ok(lines.includes('## N1 ``a`b``'));
  assert.ok(lines.includes('Fact: # Heading more text and the end of it.'));
  assert.ok(lines.includes('Source: https://example.com/a b'));
  assert.ok(!lines.some((l) => l.startsWith('# Heading')));
});

test('research notes delivery: jobNotes grows linearly in every input it reads (#324 AC14)', () => {
  const big = { notes: { maxBytes: 100_000_000 } };
  const runs = (n: number) => { let s = ''; for (let k = 1; s.length < n; k++) s += `${'`'.repeat(k % 5 || 1)}x`; return s; };
  const fill = (unit: string) => (n: number) => unit.repeat(Math.max(1, Math.floor(n / unit.length)));
  const call = (notes: unknown, job: unknown = NOTES_JOB) => () => jobNotes(notes, job, big);
  const shapes = {
    'job text of words': (n: number) => call(NOTES_FIXTURE, { ...NOTES_JOB, text: fill('a b ')(n) }),
    'job text of one word': (n: number) => call(NOTES_FIXTURE, { ...NOTES_JOB, text: fill('a')(n) }),
    'fresh topic of backtick runs': (n: number) => call(nfWith('N1', { topic: runs(n) })),
    'stale topic of backtick runs': (n: number) => call(nfWith('N3', { topic: runs(n) })),
    'fresh topic of home paths': (n: number) => call(nfWith('N1', { topic: fill(' /home/x')(n) })),
    'stale topic of home paths': (n: number) => call(nfWith('N3', { topic: fill(' /home/x')(n) })),
    'fact of key headers': (n: number) => call(nfWith('N1', { fact: fill(`${'-'.repeat(5)}BEGIN `)(n) })),
    'fact of password=': (n: number) => call(nfWith('N1', { fact: fill('password=')(n) })),
    'fact of a@b.': (n: number) => call(nfWith('N1', { fact: fill('a@b.')(n) })),
    'fact of home paths': (n: number) => call(nfWith('N1', { fact: fill(' /home/x')(n) })),
    'source of x': (n: number) => call(nfWith('N1', { source: fill('x')(n) })),
    'source of a@b.': (n: number) => call(nfWith('N1', { source: fill('a@b.')(n) })),
    'many fresh notes': (n: number) => call(Array.from({ length: n / 50 }, (_, i) => nfNote(`N${i + 1}`, `topic${i}/x`, NF_DEC))),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`jobNotes: ${label}`, make);
});

test('research notes delivery: jobNotesNote names what was withheld or why notes.md was not written (#324 AC15)', () => {
  const unchecked = 'notes.md not written: the research notes could not be checked.';
  const found = (what: string) => `notes.md not written: the secrets scan or the personal-data check found ${what} in it.`;
  const six = ['a', 'b', 'c', 'd', 'e', 'f'];
  const seven = Array.from({ length: 7 }, (_, i) => ({ id: `N${i + 1}`, rules: ['email-address'] }));
  const withheldLine = (list: string) => `Research notes withheld from notes.md by the secrets scan or the personal-data check: ${list}.`;
  for (const [i, [result, want]] of [
    [null, unchecked], [[null], unchecked], ['x', unchecked],
    [{ reason: 'secret', secrets: ['private-key'] }, found('private-key')],
    [{ reason: 'secret', secrets: ['private-key', 'home-path'] }, found('private-key, home-path')],
    [{ reason: 'secret', secrets: six }, found('a, b, c, d, e, and 1 more')],
    [{ reason: 'secret', secrets: ['private-key', 7, 'private-key'] }, found('private-key')],
    [{ reason: 'secret', secrets: 'private-key' }, found('a likely secret or personal data')],
    [{ reason: 'secret', secrets: [] }, found('a likely secret or personal data')],
    [{ reason: 'secret', secrets: [7] }, found('a likely secret or personal data')],
    [{ reason: 'secret', secrets: [], withheld: NF_WITHHELD_LIST }, found('a likely secret or personal data')],
    [{ text: 'x', reason: null, withheld: NF_WITHHELD_LIST }, withheldLine('N4 (aws-access-key), N5 (email-address)')],
    [{ text: null, reason: 'none', withheld: NF_WITHHELD_LIST }, withheldLine('N4 (aws-access-key), N5 (email-address)')],
    [{ text: 'x', withheld: seven }, withheldLine('N1 (email-address), N2 (email-address), N3 (email-address), N4 (email-address), N5 (email-address), and 2 more')],
    [{ text: 'x', withheld: [] }, ''],
    [{ text: 'x', withheld: [{ id: 'N04', rules: ['x'] }, { id: 'N4', rules: [7] }, { id: 'N4' }, null] }, ''],
    [{ reason: 'off' }, ''], [{ reason: 'none' }, ''], [NF_RESULT, withheldLine('N4 (aws-access-key), N5 (email-address)')],
    [{ reason: 'error' }, unchecked], [{ reason: 'later' }, unchecked], [nfThrowing('reason'), unchecked],
  ].entries()) assert.equal(jobNotesNote(result), want, `row ${i}`);
});

// ---------------------------------------------------------------- module prose (#323)

const PROSE_H = 'a'.repeat(64);
const PROSE_NOW = '2026-12-11T10:00:00.000Z';
const PROSE_TOKEN = 'gh' + 'p_' + 'A'.repeat(36);
const PROSE_RECORD = { path: 'src/a.mjs', sha256: PROSE_H, purpose: 'Defines a.', conventions: ['One export.', 'No imports.'], job: null, recordedAt: PROSE_NOW };
const PROSE_STORE = `${JSON.stringify({ version: 1, modules: [PROSE_RECORD] }, null, 2)}${ATLAS_LF}`;
/** The reader's problem for a store holding these records. */
const proseStoreProblem = (...records: unknown[]) => problemOf(readAtlasProse(JSON.stringify({ version: 1, modules: records })));
const proseInput = (over: Fields = {}) => ({ path: 'src/a.mjs', sha256: PROSE_H, purpose: 'Adds.', conventions: [], job: null, modulePaths: ['src/a.mjs'], ...over });
/** setAtlasProse's refusal for an input with these fields changed, or null when it records. */
const proseRefusal = (over: Fields, now: unknown = PROSE_NOW, modules: ProseRecord[] = []): string | null => {
  try { setAtlasProse(modules, proseInput(over), now); } catch (e) { assert.ok(e instanceof Error); return e.message; }
  return null;
};
const notRecorded = (problems: string) => `The prose was not recorded: ${problems}.`;

test('module prose: readAtlasProse reads the store and never throws (#323 AC1)', () => {
  assert.deepEqual(readAtlasProse(null), { ok: true, modules: [] });
  assert.deepEqual(readAtlasProse([null]), { ok: false, problem: 'the store is not text' });
  const problems = [
    ['{', 'not valid JSON'],
    ['[]', 'the top level is not an object'],
    ['{"version":2,"modules":[]}', 'version 2 was written by a newer factory; this one reads version 1'],
    ['{"version":"1","modules":[]}', 'version is not 1'],
    ['{"version":1,"modules":{}}', 'modules is not a list'],
  ];
  for (const [text, problem] of problems) assert.deepEqual(readAtlasProse(text), { ok: false, problem }, text);
  assert.deepEqual(readAtlasProse(PROSE_STORE), { ok: true, modules: dig(JSON.parse(PROSE_STORE), 'modules') });
  const leaked = readAtlasProse(JSON.stringify({ version: 1, modules: [{ ...PROSE_RECORD, purpose: 'Key ' + PROSE_TOKEN }] }));
  assert.deepEqual(leaked, { ok: false, problem: 'module 1: purpose: github-token' });
  assert.equal(problemOf(readAtlasProse(`{"${PROSE_TOKEN}"`)), 'not valid JSON');
});

test('module prose: the reader checks each record in field order and refuses the whole store on the first problem (#323 AC2)', () => {
  const pins = [
    [null, 'not an object'],
    [{ ...PROSE_RECORD, path: '../x' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, path: '/x' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, path: 'src//a.mjs' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, path: 'src' + String.fromCharCode(92) + 'a.mjs' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, sha256: 'A'.repeat(64) }, 'sha256 is not 64 lower-case hex digits'],
    [{ ...PROSE_RECORD, purpose: '' }, 'purpose is empty'],
    [{ ...PROSE_RECORD, conventions: ['ok', 'c'.repeat(201)] }, 'convention 2 is 201 characters; the cap is 200'],
    [{ ...PROSE_RECORD, conventions: 'x' }, 'conventions is not a list'],
    [{ ...PROSE_RECORD, conventions: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'there are 6 conventions; at most 5'],
    [{ ...PROSE_RECORD, job: 7 }, 'job is neither null nor text'],
    [{ ...PROSE_RECORD, recordedAt: 'x' }, 'recordedAt is not a date'],
    [{ ...PROSE_RECORD, sha256: 'A'.repeat(64), purpose: 'p'.repeat(201) }, 'sha256 is not 64 lower-case hex digits'],
  ];
  for (const [record, problem] of pins) assert.equal(proseStoreProblem(record), `module 1: ${problem}`, JSON.stringify(record));
  assert.equal(proseStoreProblem(PROSE_RECORD, { ...PROSE_RECORD }), 'module 2: the path is already module 1');
  assert.equal(proseStoreProblem({ ...PROSE_RECORD, path: 'src/b.mjs' }, null), 'module 2: not an object');
  const extra = { ...PROSE_RECORD, extra: 1 };
  assert.deepEqual(readAtlasProse(JSON.stringify({ version: 1, modules: [extra] })), { ok: true, modules: [extra] });
  assert.equal(atlasProseText([extra]), PROSE_STORE);
});

test('module prose: atlasProseText sorts by path and writes the six keys in order (#323 AC3)', () => {
  const record = (path: string) => ({ recordedAt: PROSE_NOW, job: null, conventions: [], purpose: 'P.', sha256: PROSE_H, path, other: true });
  const text = atlasProseText([record('src/b.mjs'), record('src/a.mjs'), record('Z.md')]);
  const sorted = ['Z.md', 'src/a.mjs', 'src/b.mjs'].map((path) => ({ path, sha256: PROSE_H, purpose: 'P.', conventions: [], job: null, recordedAt: PROSE_NOW }));
  assert.equal(text, `${JSON.stringify({ version: 1, modules: sorted }, null, 2)}${ATLAS_LF}`);
  const modules: unknown = dig(JSON.parse(text), 'modules');
  assert.ok(Array.isArray(modules));
  const listed: readonly unknown[] = modules;
  const first = listed[0];
  assert.ok(isPlain(first));
  assert.deepEqual(Object.keys(first), ['path', 'sha256', 'purpose', 'conventions', 'job', 'recordedAt']);
  assert.deepEqual(readAtlasProse(atlasProseText([itemAt(sorted, 2), itemAt(sorted, 0), itemAt(sorted, 1)])), { ok: true, modules: sorted });
});

test('module prose: setAtlasProse trims, records and replaces by path (#323 AC4)', () => {
  const given: ProseRecord[] = [];
  const input = { path: 'src/a.mjs', sha256: PROSE_H, purpose: '  Adds two numbers.  ', conventions: [' Pure. ', 'One export.'], job: 'j1', modulePaths: ['src/a.mjs'] };
  const { modules, record } = setAtlasProse(given, input, PROSE_NOW);
  assert.deepEqual(record, { path: 'src/a.mjs', sha256: PROSE_H, purpose: 'Adds two numbers.', conventions: ['Pure.', 'One export.'], job: 'j1', recordedAt: PROSE_NOW });
  assert.deepEqual(modules, [record]);
  assert.deepEqual(given, []);
  assert.equal(setAtlasProse([], { ...input, purpose: ' Two  Words ' }, PROSE_NOW).record.purpose, 'Two  Words');
  for (const job of [undefined, null]) {
    const r = setAtlasProse([], { ...input, conventions: undefined, job }, PROSE_NOW).record;
    assert.deepEqual([r.conventions, r.job], [[], null]);
  }
  const old = (path: string) => ({ path, sha256: 'b'.repeat(64), purpose: 'Old.', conventions: [], job: null, recordedAt: PROSE_NOW });
  const store = [old('src/b.mjs'), old('src/a.mjs')];
  const replaced = setAtlasProse(store, { ...input, modulePaths: ['src/a.mjs', 'src/b.mjs'] }, PROSE_NOW);
  assert.deepEqual(replaced.modules, [replaced.record, old('src/b.mjs')]);
  assert.deepEqual(store, [old('src/b.mjs'), old('src/a.mjs')]);
});

test('module prose: setAtlasProse refuses in order, by field and rule, never quoting the text (#323 AC5)', () => {
  assert.throws(() => untyped(setAtlasProse, null, proseInput(), PROSE_NOW), { message: 'The store is not a list of module prose.' });
  assert.throws(() => untyped(setAtlasProse, null, proseInput({ path: 'src/zz.mjs' }), 'x'), { message: 'The store is not a list of module prose.' });
  assert.equal(proseRefusal({ path: 'src/b.mjs' }), notRecorded('the atlas does not hold src/b.mjs'));
  assert.equal(proseRefusal({ modulePaths: 'src/a.mjs' }), notRecorded('the atlas does not hold src/a.mjs'));
  assert.equal(proseRefusal({ path: 7 }), notRecorded('the atlas does not hold the path given'));
  for (const path of [PROSE_TOKEN, 'a' + String.fromCharCode(10) + 'b', 'p'.repeat(201)]) {
    assert.equal(proseRefusal({ path }), notRecorded('the atlas does not hold the path given'), String(path.length));
  }
  assert.equal(proseRefusal({ path: 'src/b.mjs', sha256: null, purpose: '' }, 'x'), notRecorded('the atlas does not hold src/b.mjs'));
  for (const now of ['x', 5, null]) assert.equal(proseRefusal({}, now), notRecorded('the time is not a date'));
  const LF = String.fromCharCode(10);
  const emoji = String.fromCodePoint(0x1F600).repeat(200);
  assert.equal(emoji.length, 400);
  assert.equal(proseRefusal({ purpose: emoji }), null);
  const pins: [Fields, string][] = [
    [{ purpose: undefined }, 'purpose is not text'],
    [{ purpose: '   ' }, 'purpose is empty'],
    [{ purpose: 'p'.repeat(201) }, 'purpose is 201 characters; the cap is 200'],
    [{ purpose: 'a' + LF + 'b' }, 'purpose holds a line break or control character'],
    [{ purpose: 'a' + String.fromCharCode(0x2028) + 'b' }, 'purpose holds a line break or control character'],
    [{ purpose: 'a' + String.fromCharCode(9) + 'b' }, 'purpose holds a line break or control character'],
    [{ purpose: 'Key ' + PROSE_TOKEN }, 'purpose: github-token'],
    [{ purpose: 'mail a@b.example.com' }, 'purpose: email-address'],
    [{ conventions: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'there are 6 conventions; at most 5'],
    [{ conventions: ['a', 'b', 'c', 'd', 'e', ''] }, 'there are 6 conventions; at most 5; convention 6 is empty'],
    [{ conventions: ['ok', ''] }, 'convention 2 is empty'],
    [{ conventions: 'x' }, 'conventions is not a list'],
    [{ job: 7 }, 'job is neither null nor text'],
    [{ sha256: 'x' }, 'sha256 is not 64 lower-case hex digits'],
    [{ purpose: 'p'.repeat(201), conventions: [''] }, 'purpose is 201 characters; the cap is 200; convention 1 is empty'],
  ];
  for (const [over, problems] of pins) assert.equal(proseRefusal(over), notRecorded(problems), JSON.stringify(over));
  assert.equal(proseRefusal({ purpose: 'Key ' + PROSE_TOKEN })?.includes(PROSE_TOKEN), false);
});

test('module prose: removeAtlasProse drops one record and keeps the rest in order (#323 AC6)', () => {
  const rec = (path: string) => ({ ...PROSE_RECORD, path });
  const store = [rec('src/a.mjs'), rec('src/b.mjs'), rec('src/c.mjs')];
  assert.deepEqual(removeAtlasProse(store, 'src/b.mjs'), { modules: [rec('src/a.mjs'), rec('src/c.mjs')], record: rec('src/b.mjs') });
  assert.equal(store.length, 3);
  assert.throws(() => untyped(removeAtlasProse, {}, 'src/a.mjs'), { message: 'The store is not a list of module prose.' });
  assert.throws(() => removeAtlasProse(store, 'src/zz.mjs'), { message: 'No module prose for src/zz.mjs.' });
  assert.throws(() => removeAtlasProse(store, PROSE_TOKEN), { message: 'No module prose for the path given.' });
  assert.deepEqual(removeAtlasProse([rec('notes/x.txt')], 'notes/x.txt').modules, []);
});

test('module prose: atlasProseState is current exactly when the stamp equals the entry hash, and never throws (#323 AC7)', () => {
  assert.equal(atlasProseState({ ...PROSE_RECORD, recordedAt: '2000-01-01T00:00:00.000Z' }, PROSE_H), 'current');
  assert.equal(atlasProseState({ ...PROSE_RECORD, recordedAt: '2099-01-01T00:00:00.000Z' }, 'b'.repeat(64)), 'stale');
  assert.equal(atlasProseState({ ...PROSE_RECORD, sha256: 'x' }, 'x'), 'stale');
  assert.equal(atlasProseState(null, PROSE_H), 'stale');
  assert.equal(atlasProseState([null], [null]), 'stale');
  assert.equal(atlasProseState(Object.defineProperty({}, 'sha256', { get() { throw new Error('x'); } }), PROSE_H), 'stale');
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
