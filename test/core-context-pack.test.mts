// Tests of the context pack, in factory/lib/core/context/pack.mts (split from core-context.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  contextPack,
  contextPackNote,
  mergeConfig,
  specCodeNames,
} from '../factory/lib/core.mts';
import { dig } from '../factory/lib/core/values.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { CoreSourceFile } from './core-shared.mts';
import { DEFAULT_CAP_LINE, EMPTY_PACK, FX_PACK, FX_SPEC, FX_SRC, PACK_NOT_FOUND, emptyPack, lf } from './context-pack-fixtures.mts';
import {
  BT,
  TRACE_SPEC,
  pack,
  packSection,
  spanned,
  src,
} from './core-shared.mts';
import { textOf } from './core-context-fixtures.mts';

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
