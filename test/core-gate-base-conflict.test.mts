// Tests of the base-conflict resolvers, in factory/lib/core/gate/conflict-blocks.mts, import-union.mts, bench-headline.mts, base-conflict.mts and regeneration.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BENCH_COMMAND,
  BENCH_HEADLINE,
  BENCH_MARKERS,
  BENCH_OUTPUTS,
  MECHANICAL_KINDS,
  benchFailure,
  classifyBaseConflict,
  completeRegeneration,
  conflictRegions,
  decideGateBase,
  needsRegeneration,
  renderResolvedConflicts,
  resolveHeadline,
  resolveImportList,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  BASE as SHARED_BASE,
  BC,
  BOM,
  CLOSE as SHARED_CLOSE,
  F,
  G_LINE,
  G_TEXT,
  MID as SHARED_MID,
  OPEN as SHARED_OPEN,
  REASON,
  REGULAR,
  RESOLVED_F,
  block,
  crlf,
  diff3,
  fact,
  gateAt,
  kind,
  lineOf,
  modes,
  noModule,
} from './core-shared.mts';
import type { ReasonCode } from './core-shared.mts';
import { untyped } from './untyped.mts';
import { dig, lookup } from '../factory/lib/core/values.mts';
import type { ConflictKind, Regeneration, RenderedFile, ResolvedFile } from '../factory/lib/core/gate/index.mts';
import type { GateBaseDecision } from '../factory/lib/core/host.mts';
import { defined } from './core-gate-fixtures.mts';

const [OPEN, MID, BASE, CLOSE] = [defined(SHARED_OPEN), defined(SHARED_MID), defined(SHARED_BASE), defined(SHARED_CLOSE)];

// The first mechanical kind, the core import list, which resolveImportList takes.
const hasModule = (k: Readonly<ConflictKind>): k is Readonly<ConflictKind> & { module: string } => typeof k.module === 'string';
const IMPORT_KIND: Readonly<ConflictKind> & { module: string } = (() => {
  const [first] = MECHANICAL_KINDS;
  assert.ok(first && hasModule(first), 'MECHANICAL_KINDS starts with a kind that names its module');
  return first;
})();

test('conflict regions: one per block, marker lines included', () => {
  const two = ['a', ...block('x', 'y'), 'b', ...block('p', 'q'), ''].join('\n');
  assert.deepEqual(conflictRegions(two), [[2, 6], [8, 12]]);
  assert.deepEqual(conflictRegions(['a', `${OPEN} ours`, 'x', `${BASE} base`, 'o', MID, 'y', `${CLOSE} theirs`].join('\n')), [[2, 8]], 'a diff3 section stays inside its block');
  assert.deepEqual(conflictRegions(['a', ...block('x', 'y')].join('\r\n')), [[2, 6]]);
  assert.deepEqual(conflictRegions(['a', `${OPEN} ours`, 'x', MID, 'y', ''].join('\n')), [[2, 5]], 'an unclosed block runs to the last line');
  assert.deepEqual(conflictRegions('a\nb\n'), []);
  assert.deepEqual(conflictRegions(''), []);
  assert.deepEqual(conflictRegions(undefined), []);
});

test('gate base: the mechanical kinds are three frozen kinds, and the resolvers stay private', async () => {
  assert.deepEqual(MECHANICAL_KINDS, [
    { kind: 'core-import-list', paths: ['**/*.mjs', '**/*.mts', '**/*.js'], module: 'core.mts', resolver: 'import-union' },
    { kind: 'bench-scorecard', paths: ['bench/SCORECARD.md', 'bench/scorecard.json'], resolver: 'regenerate', needs: 'bench' },
    { kind: 'readme-headline', paths: ['README.md'], resolver: 'headline', needs: 'bench' },
  ]);
  assert.ok([MECHANICAL_KINDS, ...MECHANICAL_KINDS, ...MECHANICAL_KINDS.map((k) => k.paths)].every(Object.isFrozen));
  assert.deepEqual([BENCH_MARKERS, BENCH_OUTPUTS, BENCH_COMMAND], [MARKS, OUTS, { script: 'bench/run.mts', timeoutMs: 300_000 }]);
  assert.ok([BENCH_MARKERS, BENCH_OUTPUTS, BENCH_COMMAND].every(Object.isFrozen));
  assert.equal(BENCH_HEADLINE.source, String.raw`^Planted problems detected: \d+ of \d+; false positives: \d+ of \d+; replay findings: \d+$`);
  assert.equal('RESOLVERS' in await import('../factory/lib/core.mts'), false);
});

test('gate base: an import list resolves to the sorted union of both sides, whichever side is ours', () => {
  const block = { start: 3, end: 8, statement: 1, ours: ['beta'], theirs: ['charlie'], resolved: BC };
  assert.deepEqual(resolveImportList(F(), IMPORT_KIND), { ok: true, text: RESOLVED_F, blocks: [block] });
  const swapped = resolveImportList(F({ ours: ['  charlie,'], theirs: ['  beta,'] }), IMPORT_KIND);
  assert.deepEqual(swapped, { ok: true, text: RESOLVED_F, blocks: [{ ...block, ours: ['charlie'], theirs: ['beta'] }] });
  const g = { start: 1, end: 7, statement: 1, ours: ['two'], theirs: ['three'], resolved: ['one', 'three', 'two'] };
  const gText = `${G_LINE('one, three, two')}\n\nrun(one);\n`;
  assert.deepEqual(resolveImportList(G_TEXT(), IMPORT_KIND), { ok: true, text: gText, blocks: [g] });
  assert.deepEqual(resolveImportList(G_TEXT(G_LINE('one, three'), undefined, G_LINE('one, two')), IMPORT_KIND), { ok: true, text: gText, blocks: [{ ...g, ours: ['three'], theirs: ['two'] }] });
  assert.deepEqual(resolveImportList(crlf(F()), IMPORT_KIND), { ok: true, text: crlf(RESOLVED_F), blocks: [block] });
  assert.deepEqual(resolveImportList(lineOf(F(), 4, '  beta,\r'), IMPORT_KIND), { ok: false, reason: REASON.I1 });
});

test('gate base: the classifier never throws, and reads a malformed kind list as no kind', () => {
  assert.deepEqual(classifyBaseConflict('app.mjs'), { mechanical: false, files: [], refused: [] });
  const reasons = (list: unknown, kinds?: unknown): string[] => classifyBaseConflict(list, kinds).refused.map((r) => r.reason);
  assert.deepEqual(reasons([null]), [REASON.F0]);
  assert.deepEqual(reasons([{ path: 7 }]), [REASON.F0]);
  assert.deepEqual(reasons([{ path: 'a.mjs', stages: null, text: 'x' }]), [REASON.F1]);
  assert.deepEqual(reasons([{ path: 'a.mjs', stages: REGULAR, text: 5 }]), [REASON.F3]);
  const refusedF4 = [{ path: 'app.mjs', reason: REASON.F4 }];
  for (const kinds of [null, 'x', [null], noModule, kind({ paths: '**/*.mjs' }), kind({ paths: [7] })]) {
    assert.deepEqual(classifyBaseConflict([fact()], kinds), { mechanical: false, files: [], refused: refusedF4 }, JSON.stringify(kinds));
    assert.deepEqual(gateAt([fact()], kinds), { next: 'build', rule: 'gate-base-conflict', refused: refusedF4 });
  }
  const resolvedF = resolveImportList(F(), IMPORT_KIND);
  assert.ok(resolvedF.ok);
  const { text, blocks } = resolvedF;
  assert.deepEqual(classifyBaseConflict([fact()]), { mechanical: true, files: [{ path: 'app.mjs', kind: 'core-import-list', how: 'text', text, blocks }], refused: [] });
});

test('gate base: the gate file lists each resolved block, and the review contract explains the section', () => {
  const { files } = classifyBaseConflict([fact()]);
  // The classifier's records are refused by renderResolvedConflicts' type, which wants headline records completed.
  const section = untyped(renderResolvedConflicts, files);
  assert.ok(typeof section === 'string');
  assert.equal(section, '## Base conflicts the gate resolved\n\n- `app.mjs`, lines 3-8 (core-import-list, the import at line 1): the branch added `beta`; the base added `charlie`; resolved to `beta`, `charlie`.');
  const odd = [{ path: 'a`b.mjs', kind: 'k', blocks: [{ start: 1, end: 7, statement: 1, ours: [], theirs: ['c`d'], resolved: ['c`d'] }] }];
  const oddText = untyped(renderResolvedConflicts, odd);
  assert.ok(typeof oddText === 'string');
  assert.equal(oddText.split('\n')[2], '- `ab.mjs`, lines 1-7 (k, the import at line 1): the branch added nothing; the base added `cd`; resolved to `cd`.');
  const contract = readFileSync(new URL('../factory/REVIEW_CONTRACT.md', import.meta.url), 'utf8');
  assert.ok(contract.includes('A `## Base conflicts the gate resolved` section lists the base conflicts the gate resolved itself when it merged the base (import lists it joined, and the bench files and README headline lines it regenerated from the merged code): the merged lines are in your diff like any other change, and the section needs no answer.'));
  assert.ok(section.startsWith('## Base conflicts the gate resolved\n'));
});

// Job 193: the bench kinds. HF is a README conflict only in the benchmark headline, JF one in bench/scorecard.json.
const HL = (d: number | string, p: number | string): string => `Planted problems detected: ${d} of ${p}; false positives: 0 of 2; replay findings: 0`;
const MARKS = ['install.mjs', 'bench/run.mts', 'bench/bench.mts', 'bench/adapter/index.mts', 'bench/floor.json'];
const [SCM, SCJ] = ['bench/SCORECARD.md', 'bench/scorecard.json'];
const OUTS = [SCM, SCJ];
const H_TEXT = `${['# demo', '', ...diff3([HL(3, 4)], [HL(1, 2)], [HL(2, 3)]), '', 'more'].join('\n')}\n`;
const HF = (text: string = H_TEXT, over: Record<string, unknown> = {}): Record<string, unknown> => ({ path: 'README.md', stages: REGULAR, text, ...over });
const hd = (n: number, line: string | string[] | null): Record<string, unknown> => HF(lineOf(H_TEXT, n, line));
const JF = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ path: SCJ, stages: REGULAR, text: `${diff3(['{"n": 3}'], ['{"n": 1}'], ['{"n": 2}']).join('\n')}\n`, ...over });
const SC = `# Factory scorecard\n\n${HL(4, 5)}\n\n| Measure | Value |\n`;
const H_BLOCK = { start: 3, end: 9, ours: HL(3, 4), base: HL(1, 2), theirs: HL(2, 3) };
const AC6_CHANGED = ['README.md', SCJ, SCM];
const AC7 = { readme: `# demo\n\n${HL(2, 3)}\n\nmore\n`, changed: [SCJ, SCM] };
const N9 = '9'.repeat(1000);
const NINES = `Planted problems detected: ${N9} of ${N9}; false positives: ${N9} of ${N9}; replay findings: ${N9}`;
const C4 = (p: string): string => `the bench did not write ${p}`;
const C6 = (p: string): string => `the bench changed a file it does not generate: ${p}`;
const NO_BENCH = Symbol('no bench key');
const benchAt = (conflicted: unknown, bench: unknown = MARKS, kinds: unknown = MECHANICAL_KINDS): GateBaseDecision => decideGateBase({ baseInHead: false, dirty: false, ahead: 1, merge: 'conflict', conflicted, ...(bench === NO_BENCH ? {} : { bench }) }, kinds);
const resOf = (list: unknown): unknown => classifyBaseConflict(list, MECHANICAL_KINDS, { bench: MARKS });
const regen = (over: Record<string, unknown> | null = {}, list: unknown[] | null = [HF(), JF()]): Regeneration => completeRegeneration(list === null ? null : resOf(list), over === null ? null : { scorecard: SC, readme: H_TEXT, outputs: OUTS, changed: AC6_CHANGED, ...over });
const kindX = (over?: Record<string, unknown>): Record<string, unknown>[] => [{ kind: 'x', paths: [SCJ], resolver: 'regenerate', ...over }];
const JS: BenchExpected = { files: [[SCJ, 'regenerate']] };
const MIXED: [[string, string], [string, string], [string, string]] = [['app.mjs', 'text'], ['README.md', 'headline'], [SCJ, 'regenerate']];

// [probe, conflicted, expected, bench, kinds]: reason ids hold; an object passes (files as [path, how], block count, first base).
// What a bench probe expects: the reason ids of the refused files, or what the resolution holds.
type BenchExpected = ReasonCode[] | { files?: [string, string][]; blocks?: number; base?: null };
const BENCH_GATE_PROBES: [string, unknown[], BenchExpected, unknown?, unknown?][] = [
  ['S1 missing', [JF()], ['F4'], []],
  ['S1 twice', [JF()], JS, [...MARKS, 'install.mjs']],
  ['S1 stray', [JF()], ['F4'], MARKS.map((m) => (m === 'bench/run.mts' ? `${m} ` : m))],
  ['marker any', [JF()], JS, [...MARKS].reverse().concat('extra.txt')],
  ['marker install absent', [JF()], ['F4'], MARKS.slice(1)],
  ['marker floor absent', [JF()], ['F4'], MARKS.slice(0, -1)],
  ['marker upper case', [JF()], ['F4'], MARKS.map((m) => m.replace('install', 'Install'))],
  ['marker backslash', [JF()], ['F4'], MARKS.map((m) => m.replace('bench/run', 'bench\\run'))],
  ['marker not a list', [JF()], ['F4'], 'install.mjs'],
  ['marker null', [JF()], ['F4'], null],
  ['marker field absent', [JF()], ['F4'], NO_BENCH],
  ['marker junk entries', [JF()], JS, [...MARKS, null, 7]],
  ['S2 missing', [], []],
  ['S2 twice', [JF(), JF()], ['F0', 'F0']],
  ['S2 stray', [JF({ path: `${SCJ}.orig` })], ['F4']],
  ['scorecard_path any', [JF({ path: SCM })], { files: [[SCM, 'regenerate']] }],
  ['scorecard_path floor', [JF({ path: 'bench/floor.json' })], ['F4']],
  ['scorecard_path nested', [JF({ path: `x/${SCJ}` })], ['F4']],
  ['scorecard_path backslash', [JF({ path: 'bench\\scorecard.json' })], ['F4']],
  ['scorecard_path upper case', [JF({ path: 'bench/SCORECARD.JSON' })], ['F4']],
  ['scorecard_path readme elsewhere', [HF(H_TEXT, { path: 'docs/README.md' })], ['F4']],
  ['scorecard_path modify delete', [JF({ stages: { 1: '100644', 2: '100644' } })], ['F1']],
  ['scorecard_path symlink', [JF({ stages: modes('120000') })], ['F2']],
  ['scorecard_path unreadable', [JF({ text: null })], ['F3']],
  ['scorecard_path no markers', [JF({ text: '{"n": 1}\n' })], JS],
  ['scorecard_path with imports', [fact(), HF(), JF()], { files: MIXED }],
  ['scorecard_path with other file', [fact(), HF(), JF(), JF({ path: 'src/x.txt' })], ['F4']],
  ['scorecard_path kind needs other', [JF()], ['F4'], MARKS, kindX({ needs: 'other' })],
  ['scorecard_path kind needs null', [JF()], ['F4'], MARKS, kindX({ needs: null })],
  ['scorecard_path kind glob', [JF()], ['F4'], MARKS, kindX({ paths: ['bench/*.json'], needs: 'bench' })],
  ['scorecard_path kind without needs', [JF()], JS, NO_BENCH, kindX()],
  ['S3 missing', [hd(3, null)], ['H2']],
  ['S3 twice', [hd(5, [`${OPEN} HEAD`, `${BASE} 1111111`])], ['H3']],
  ['S3 stray', [hd(3, `${OPEN}< HEAD`)], ['H2']],
  ['ours_label any', [hd(3, `${OPEN} factory/job-a`)], {}],
  ['ours_label empty', [hd(3, OPEN)], {}],
  ['ours_label crlf', [HF(crlf(H_TEXT))], { blocks: 1 }],
  ['ours_label mixed endings', [hd(4, `${HL(3, 4)}\r`)], ['H1']],
  ['ours_label bom', [HF(BOM + H_TEXT)], {}],
  ['ours_label two blocks', [HF(lineOf(H_TEXT, 11, ['more', ...H_TEXT.split('\n').slice(2, 9)]))], { blocks: 2 }],
  ['S4 missing', [hd(4, null)], ['H4']],
  ['S4 twice', [hd(4, [HL(3, 4), HL(3, 4)])], ['H4']],
  ['S4 stray', [hd(4, `${HL(3, 4)} `)], ['H4']],
  ['detected=0, planted=0, fired=0, clean=0, findings=0', [hd(4, 'Planted problems detected: 0 of 0; false positives: 0 of 0; replay findings: 0')], {}],
  ['detected=max, planted=max, fired=max, clean=max, findings=max', [hd(4, NINES)], {}],
  ['detected negative', [hd(4, HL(-1, 4))], ['H4']],
  ['detected decimal', [hd(4, HL(1.5, 4))], ['H4']],
  ['detected non-ascii digit', [hd(4, HL(String.fromCharCode(0x663), 4))], ['H4']],
  ['planted truncated', [hd(4, 'Planted problems detected: 3 of 4; false positives: 0 of 2')], ['H4']],
  ['fired quoted', [hd(4, `> ${HL(3, 4)}`)], ['H4']],
  ['clean lower case', [hd(4, `p${HL(3, 4).slice(1)}`)], ['H4']],
  ['findings base empty', [hd(6, null)], { base: null }],
  ['findings base two lines', [hd(6, [HL(1, 2), HL(1, 2)])], ['H4']],
  ['findings base other text', [hd(6, 'Benchmark: none')], ['H4']],
  ['findings theirs other text', [hd(8, 'See the scorecard.')], ['H4']],
  ['findings other line in block', [hd(4, [HL(3, 4), 'extra'])], ['H4']],
  ['S5 missing', [hd(5, null)], ['H3']],
  ['S5 twice', [hd(6, [HL(1, 2), `${BASE} 1111111`])], ['H3']],
  ['S5 stray', [hd(5, `${BASE}| 1111111`)], ['H3']],
  ['base_label any', [hd(5, `${BASE} merged common ancestors`)], {}],
  ['S6 missing', [hd(7, null)], ['H3']],
  ['S6 twice', [hd(8, [HL(2, 3), MID])], ['H3']],
  ['S6 stray', [hd(7, `${MID} x`)], ['H3']],
  ['S7 missing', [hd(9, null)], ['H3']],
  ['S7 twice', [hd(11, ['more', `${CLOSE} 2222222`])], ['H3']],
  ['S7 stray', [hd(9, `${CLOSE}x`)], ['H3']],
  ['theirs_label any', [hd(9, `${CLOSE} main`)], {}],
  ['ours_label setext underline', [hd(11, ['more', 'Title', MID])], ['H3']],
  ['detected tab', [hd(4, HL(3, 4).replace('detected: ', 'detected:\t'))], ['H4']],
  ['detected leading zeros', [hd(4, 'Planted problems detected: 007 of 008; false positives: 0 of 2; replay findings: 0')], {}],
  ['scorecard_path json at readme', [JF({ path: 'README.md' })], ['H4']],
  ['scorecard_path readme text', [HF(H_TEXT, { path: SCM })], { files: [[SCM, 'regenerate']] }],
  ['scorecard_path both', [JF({ path: SCM }), JF()], { files: [[SCM, 'regenerate'], [SCJ, 'regenerate']] }],
  ['scorecard_path readme lower case', [HF(H_TEXT, { path: 'readme.md' })], ['F4']],
  ['scorecard_path readme dot slash', [HF(H_TEXT, { path: './README.md' })], ['F4']],
  ['scorecard_path executable readme', [HF(H_TEXT, { stages: modes('100755') })], {}],
  ['scorecard_path four mixed files', [fact(), JF({ path: SCM }), HF(), JF()], { files: [MIXED[0], [SCM, 'regenerate'], ...MIXED.slice(1)] }],
  ['findings theirs empty', [hd(8, null)], ['H4']],
  ['detected indented', [hd(4, `  ${HL(3, 4)}`)], ['H4']],
  ['ours_label old mac endings', [HF(H_TEXT.replace(/\n/g, '\r'))], ['H1']],
  ['detected sides equal', [hd(4, HL(2, 3))], {}],
];

const regenView = (r: Extract<Regeneration, { ok: true }>): Record<string, unknown> => ({ headline: r.headline, writes: r.writes, stage: r.stage, rewritten: r.files.find((f) => f.how === 'headline')?.rewritten, conflicted: r.files.filter((f) => f.how === 'regenerate').map((f) => f.conflicted) });
// The blocks of a resolved file, or none for a file without blocks.
const blocksOf = (f: ResolvedFile | undefined): unknown[] => (f && 'blocks' in f ? f.blocks : []);
const AC7_WRITES: [{ path: string; text: string }] = [{ path: 'README.md', text: `# demo\n\n${HL(4, 5)}\n\nmore\n` }];
// [probe, facts over AC6's (null: no facts), expected, resolution's files (null: no resolution)]: a string holds, an object passes.
const BENCH_REGEN_PROBES: [string, Record<string, unknown> | null, string | Record<string, unknown>, (unknown[] | null)?][] = [
  ['S8 missing', { changed: [] }, {}],
  ['S8 twice', { changed: [...AC6_CHANGED, SCJ] }, {}],
  ['S8 stray', { changed: [...AC6_CHANGED, 'bench/floor.json'] }, C6('bench/floor.json')],
  ['changed_path any', { changed: [...AC6_CHANGED, 'stray.txt'] }, C6('stray.txt')],
  ['changed_path readme unconflicted', { changed: ['README.md'] }, C6('README.md'), [JF()]],
  ['changed_path import file', { readme: null, changed: ['app.mjs'] }, { stage: ['app.mjs', SCJ, SCM] }, [fact(), JF()]],
  ['changed_path not a list', { changed: null }, 'C5'],
  ['changed_path dot slash', { changed: [...AC6_CHANGED, `./${SCJ}`] }, C6(`./${SCJ}`)],
  ['changed_path backslash', { changed: [...AC6_CHANGED, 'bench\\SCORECARD.md'] }, C6('bench\\SCORECARD.md')],
  ['changed_path non-string entry', { changed: [7] }, 'C5'],
  ['changed_path import file not in resolution', { changed: [...AC6_CHANGED, 'app.mjs'] }, C6('app.mjs')],
  ['S9 missing', { outputs: [] }, C4(SCM)],
  ['S9 twice', { outputs: [SCM, SCM, SCJ] }, {}],
  ['S9 stray', { outputs: [SCM] }, C4(SCJ)],
  ['output_path any', { outputs: [...OUTS, 'x'] }, {}],
  ['output_path not a list', { outputs: null }, C4(SCM)],
  ['output_path case', { outputs: [SCM, 'bench/scorecard.JSON'] }, C4(SCJ)],
  ['S10 missing', { scorecard: null }, 'C2'],
  ['S10 twice', { scorecard: lineOf(SC, 3, [HL(4, 5), HL(4, 5)]) }, 'C3'],
  ['S10 stray', { scorecard: lineOf(SC, 3, `${HL(4, 5)}\r`) }, { headline: HL(4, 5) }],
  ['headlines no newline', { scorecard: HL(4, 5) }, { headline: HL(4, 5) }],
  ['headlines table cell', { scorecard: lineOf(SC, 3, `| ${HL(4, 5)} |`) }, 'C3'],
  ['headlines byte-order mark', { scorecard: `${BOM}${HL(4, 5)}\n` }, 'C3'],
  ['headlines=0', { scorecard: '# Factory scorecard\n' }, 'C3'],
  ['headlines=max', {}, { headline: HL(4, 5) }],
  ['headlines=max+1', { scorecard: `${SC}${HL(5, 6)}\n` }, 'C3'],
  ['R1 edge', {}, { headline: HL(4, 5), stage: AC6_CHANGED }],
  ['R1 past', { scorecard: lineOf(SC, 3, [HL(4, 5), HL(5, 6)]) }, 'C3'],
  ['S11 missing', { ...AC7, readme: '# demo\n' }, { writes: [] }, [JF()]],
  ['S11 twice', { ...AC7, readme: lineOf(AC7.readme, 5, HL(2, 3)) }, { rewritten: [{ line: 3, was: HL(2, 3) }, { line: 5, was: HL(2, 3) }] }, [JF()]],
  ['S11 stray', { ...AC7, readme: lineOf(AC7.readme, 3, `${HL(2, 3)} `) }, { writes: [] }, [JF()]],
  ['stale_line any', AC7, { writes: AC7_WRITES }, [JF()]],
  ['stale_line current', { ...AC7, readme: lineOf(AC7.readme, 3, HL(4, 5)) }, { writes: [] }, [JF()]],
  ['stale_line crlf', { ...AC7, readme: crlf(AC7.readme) }, { writes: [{ path: 'README.md', text: crlf(AC7_WRITES[0].text) }] }, [JF()]],
  ['stale_line absent readme', { ...AC7, readme: null }, { writes: [] }, [JF()]],
  ['stale_line outside a block', { readme: `${H_TEXT}${HL(1, 2)}\n` }, { rewritten: [{ line: 12, was: HL(1, 2) }] }],
  ['stale_line in a fence', { ...AC7, readme: lineOf(AC7.readme, 3, ['```text', HL(2, 3), '```']) }, { rewritten: [{ line: 4, was: HL(2, 3) }] }, [JF()]],
  ['stale_line conflicted readme unreadable', { readme: null }, 'C7'],
  ['stale_line readme changed', { readme: lineOf(H_TEXT, 4, HL(9, 9)) }, 'C8'],
  ['stale_line resolution unreadable', {}, 'C1', null],
  ['stale_line facts null', null, 'C2'],
  ['stale_line two reasons', { scorecard: null, changed: [...AC6_CHANGED, 'stray.txt'] }, 'C2'],
  ['scorecard_path readme only conflict', { changed: ['README.md'] }, { stage: ['README.md', SCM, SCJ], conflicted: [false, false] }, [HF()]],
  ['headlines table row', { scorecard: `${SC}| Planted problems detected | 4 of 5 (80%) |\n` }, { headline: HL(4, 5) }],
  ['stale_line quoted', { ...AC7, readme: `> ${HL(2, 3)}\n` }, { writes: [] }, [JF()]],
  ['stale_line no final newline', { ...AC7, readme: `# demo\n\n${HL(2, 3)}` }, { writes: [{ path: 'README.md', text: `# demo\n\n${HL(4, 5)}` }], rewritten: [{ line: 3, was: HL(2, 3) }] }, [JF()]],
];

test('gate base: the boundary probes of the bench kinds, at the classifier and after the bench ran', () => {
  for (const [probe, conflicted, expected, bench, kinds] of BENCH_GATE_PROBES) {
    const d = benchAt(conflicted, bench, kinds);
    if (Array.isArray(expected)) {
      assert.deepEqual([d.next, dig(d, 'rule')], ['build', 'gate-base-conflict'], probe);
      assert.ok(d.next === 'build');
      assert.deepEqual(d.refused?.map((r) => r.reason), expected.map((id) => REASON[id]), probe);
      continue;
    }
    assert.deepEqual([d.next, dig(d, 'rule')], ['resolve', 'gate-base-mechanical'], `${probe}: ${JSON.stringify(dig(d, 'refused'))}`);
    assert.ok(d.next === 'resolve');
    assert.deepEqual(d.resolution.files.map((f) => [f.path, f.how]), expected.files ?? [['README.md', 'headline']], probe);
    if (expected.blocks) assert.equal(blocksOf(d.resolution.files[0]).length, expected.blocks, probe);
    if ('base' in expected) assert.equal(dig(blocksOf(d.resolution.files[0])[0], 'base'), expected.base, probe);
  }
  for (const [probe, over, expected, list] of BENCH_REGEN_PROBES) {
    const r = regen(over, list);
    if (typeof expected === 'string') assert.deepEqual(r, { ok: false, reason: lookup(REASON, expected) ?? expected }, probe);
    else {
      assert.equal(r.ok, true, `${probe}: ${dig(r, 'reason')}`);
      assert.ok(r.ok);
      for (const [k, v] of Object.entries(expected)) assert.deepEqual(regenView(r)[k], v, probe);
    }
  }
});

test('gate base: a scorecard conflict is mechanical only where every bench marker is tracked (AC2, AC5)', () => {
  const regenerated = { mechanical: true, files: [{ path: SCJ, kind: 'bench-scorecard', how: 'regenerate' }], refused: [] };
  assert.deepEqual(benchAt([JF()]), { next: 'resolve', rule: 'gate-base-mechanical', resolution: regenerated });
  const refused = { next: 'build', rule: 'gate-base-conflict', refused: [{ path: SCJ, reason: REASON.F4 }] };
  for (const bench of [NO_BENCH, null, 'install.mjs', [], ...MARKS.map((m) => MARKS.filter((x) => x !== m))]) assert.deepEqual(benchAt([JF()], bench), refused, String(bench));
  const f4 = { mechanical: false, files: [], refused: refused.refused };
  for (const k of [kindX({ needs: 'other' }), kindX({ needs: null }), kindX({ paths: ['bench/*.json'], needs: 'bench' })]) assert.deepEqual(classifyBaseConflict([JF()], k, { bench: MARKS }), f4);
  assert.deepEqual(classifyBaseConflict([JF()], kindX(), { bench: MARKS }).files, [{ ...regenerated.files[0], kind: 'x' }]);
  for (const o of [null, undefined, 'x', MARKS, { bench: [7, null] }]) assert.deepEqual(classifyBaseConflict([JF()], MECHANICAL_KINDS, o), f4, String(o));
  assert.deepEqual(classifyBaseConflict([JF()], MECHANICAL_KINDS, { bench: MARKS }), regenerated);
  assert.deepEqual(classifyBaseConflict([fact()], noModule, { bench: MARKS }).refused, [{ path: 'app.mjs', reason: REASON.F4 }]);
});

test('gate base: a README conflict only in the benchmark headline resolves to its blocks, in LF or CR LF (AC3, AC4)', () => {
  const blocks = { ok: true, how: 'headline', blocks: [H_BLOCK] };
  assert.deepEqual(resolveHeadline(H_TEXT), blocks);
  assert.deepEqual(resolveHeadline(crlf(H_TEXT)), blocks);
  assert.deepEqual(resolveHeadline(7), { ok: false, reason: REASON.F3 });
  const d = benchAt([fact(), HF(), JF()]);
  assert.ok(d.next === 'resolve');
  assert.deepEqual([d.next, d.resolution.files.map((f) => [f.path, f.kind, f.how])], ['resolve', [['app.mjs', 'core-import-list', 'text'], ['README.md', 'readme-headline', 'headline'], [SCJ, 'bench-scorecard', 'regenerate']]]);
  assert.equal(needsRegeneration(d.resolution.files), true);
  assert.deepEqual(benchAt([fact(), HF(), JF(), JF({ path: 'src/x.txt' })]), { next: 'build', rule: 'gate-base-conflict', refused: [{ path: 'src/x.txt', reason: REASON.F4 }] });
  for (const files of [classifyBaseConflict([fact()]).files, [], null, 'x', [null], [{ how: 'text' }, 7]]) assert.equal(needsRegeneration(files), false, JSON.stringify(files));
  for (const files of [[null, { how: 'regenerate' }], [{ how: 'headline' }]]) assert.equal(needsRegeneration(files), true);
});

test('gate base: after the bench ran, the fresh headline replaces the conflicted and the stale lines of README (AC6, AC7, AC8)', () => {
  const readme = { path: 'README.md', kind: 'readme-headline', how: 'headline' };
  const regenerated = (path: string, conflicted: boolean): Record<string, unknown> => ({ path, kind: 'bench-scorecard', how: 'regenerate', conflicted });
  assert.deepEqual(regen(), {
    ok: true, headline: HL(4, 5), writes: AC7_WRITES, stage: AC6_CHANGED,
    files: [{ ...readme, blocks: [H_BLOCK], rewritten: [], headline: HL(4, 5) }, regenerated(SCJ, true), regenerated(SCM, false)],
  });
  const crlfRegen = completeRegeneration(resOf([HF(crlf(H_TEXT)), JF()]), { scorecard: crlf(SC), readme: crlf(H_TEXT), outputs: OUTS, changed: AC6_CHANGED });
  assert.ok(crlfRegen.ok);
  assert.deepEqual(crlfRegen.writes, [{ path: 'README.md', text: crlf(AC7_WRITES[0].text) }]);
  const stale = regen(AC7, [JF()]);
  assert.ok(stale.ok);
  assert.deepEqual([stale.writes, stale.stage, stale.files.at(-1)], [AC7_WRITES, [SCJ, SCM, 'README.md'], { ...readme, blocks: [], rewritten: [{ line: 3, was: HL(2, 3) }], headline: HL(4, 5) }]);
  for (const text of [lineOf(AC7.readme, 3, HL(4, 5)), null]) {
    const r = regen({ ...AC7, readme: text }, [JF()]);
    assert.ok(r.ok);
    assert.deepEqual([r.writes, r.stage.includes('README.md'), r.files.length], [[], false, 2]);
  }
  for (const facts of [null, 'x']) assert.deepEqual(completeRegeneration(resOf([HF(), JF()]), facts), { ok: false, reason: REASON.C2 });
  assert.deepEqual(completeRegeneration(null, null), { ok: false, reason: REASON.C1 });
  assert.deepEqual(completeRegeneration([], { scorecard: SC, readme: H_TEXT, outputs: OUTS, changed: AC6_CHANGED }), { ok: false, reason: REASON.C1 });
});

test('gate base: the gate file names each regenerated file, each replaced headline block and each stale line (AC9)', () => {
  const block = (a: number, b: number): string => `- \`README.md\`, lines ${a}-${b} (readme-headline): the branch had \`${HL(3, 4)}\`; the base had \`${HL(2, 3)}\`; replaced with the regenerated headline \`${HL(4, 5)}\`.`;
  const regenerated = (path: string, how: string): string => `- \`${path}\` (bench-scorecard): ${how}; regenerated by \`node bench/run.mts\` on the merged code.`;
  // completeRegeneration's records are plain records to the types, so renderResolvedConflicts is called unchecked.
  const all = regen();
  assert.ok(all.ok);
  const allText = untyped(renderResolvedConflicts, all.files);
  assert.ok(typeof allText === 'string');
  assert.deepEqual(allText.split('\n').slice(2), [block(3, 9), regenerated(SCJ, 'conflicted'), regenerated(SCM, 'did not conflict')]);
  const stale = `- \`README.md\`, line 3 (readme-headline): did not conflict; the stale headline \`${HL(2, 3)}\` was replaced with the regenerated headline \`${HL(4, 5)}\`.`;
  const staleRegen = regen(AC7, [JF()]);
  assert.ok(staleRegen.ok);
  const staleText = untyped(renderResolvedConflicts, [staleRegen.files.at(-1)]);
  assert.ok(typeof staleText === 'string');
  assert.equal(staleText.split('\n')[2], stale);
  const two: RenderedFile = { path: 'README.md', kind: 'readme-headline', how: 'headline', blocks: [H_BLOCK, { start: 13, end: 18, ours: HL(3, 4), base: null, theirs: HL(2, 3) }], rewritten: [{ line: 20, was: `x \`y\` ${HL(1, 2)}` }], headline: HL(4, 5) };
  assert.deepEqual(renderResolvedConflicts([two]).split('\n').slice(2), [block(3, 9), block(13, 18), `- \`README.md\`, line 20 (readme-headline): did not conflict; the stale headline \`x y ${HL(1, 2)}\` was replaced with the regenerated headline \`${HL(4, 5)}\`.`]);
});

test('gate base: a bench run that fails is named by its exit, its error line, its timeout or its signal, never a stack frame (AC10)', () => {
  const failed = (s: number, line?: string): string => `regenerating the bench failed (exit ${s})${line === undefined ? '' : `: ${line}`}`;
  const crash = ['file:///w/bench/bench.mjs:12', "SyntaxError: Unexpected token '<' in JSON at position 0", '    at JSON.parse (<anonymous>)', '    at readCommitted (file:///w/bench/bench.mjs:12:3)', '', 'Node.js v26.13.1'].join('\n');
  const tick = '`';
  const cases: [unknown, string][] = [
    [{ status: 1, stdout: 'x\nPlanted problems detected is 1, below the floor of 9\n', stderr: '' }, failed(1, 'Planted problems detected is 1, below the floor of 9')],
    [{ status: 1, stdout: '', stderr: crash }, failed(1, "SyntaxError: Unexpected token '<' in JSON at position 0")],
    [{ status: 1 }, failed(1)],
    [{ status: 1, stderr: '    at x (y.mjs:1:1)\nNode.js v26.13.1\n' }, failed(1)],
    [{ status: 1, stdout: 'Error: early\n', stderr: 'later\n' }, failed(1, 'later')],
    [{ status: 2, stderr: `a ${tick}b${tick} c` }, failed(2, 'a b c')],
    [{ status: 1, stdout: 'z'.repeat(300) }, failed(1, 'z'.repeat(200))],
    [{ status: 1, stdout: `${tick}${tick}\n` }, failed(1)],
    [Object.assign(new Error('x'), { status: 1, stderr: 'Error: boom\n' }), failed(1, 'Error: boom')],
    [{ code: 'ETIMEDOUT', status: null, signal: 'SIGTERM', stdout: '', stderr: '' }, 'regenerating the bench timed out after 300 s'],
    [{ code: 'ENOBUFS', status: null, signal: 'SIGTERM' }, 'regenerating the bench could not run (ENOBUFS)'],
    [{ code: 'ENOENT' }, 'regenerating the bench could not run (ENOENT)'],
    [{ status: null, signal: 'SIGKILL' }, 'regenerating the bench was stopped by SIGKILL'],
    [{ status: 1, stderr: Buffer.from('Error: x') }, failed(1)],
    ...[{}, null, undefined, 'x', 7].map((e): [unknown, string] => [e, 'regenerating the bench could not run (error)']),
  ];
  for (const [e, expected] of cases) assert.equal(benchFailure(e), expected, JSON.stringify(e));
});

test('gate base: the bench kinds grow linearly with a hostile headline, README or bench output (AC17)', () => {
  // Each run: the input it grows, the call it times, and what must hold of the call's result on a large input.
  const linearRun = <I, O>(make: (n: number) => I, call: (input: I) => O, holds: (out: O) => unknown) => ({
    holds: (n: number): unknown => holds(call(make(n))),
    work: (n: number) => { const input = make(n); return (): O => call(input); },
  });
  const runs = {
    'long headline': linearRun((n) => [hd(4, HL('1'.repeat(n), 4))], benchAt, (d) => d.next === 'resolve'),
    'headline junk': linearRun((n) => [hd(4, `Planted problems detected: ${'1'.repeat(n)}`)], benchAt, (d) => d.next === 'build' && d.refused?.[0]?.reason === REASON.H4),
    'stale README': linearRun((n) => ({ ...AC7, readme: `${HL(2, 3)}\n`.repeat(n / 40) }), (f) => regen(f, [JF()]), (r) => r.ok),
    'error run': linearRun((n) => ({ status: 1, stderr: `${'Error'.repeat(n / 5)} x\n` }), benchFailure, (w) => w.startsWith('regenerating the bench failed (exit 1): ')),
  };
  for (const [label, { holds, work }] of Object.entries(runs)) {
    assert.ok(holds(100_000), label);
    assertLinear(label, work);
  }
});
