// Tests of the gate area (factory/lib/core/gate/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  BENCH_COMMAND,
  BENCH_HEADLINE,
  BENCH_MARKERS,
  BENCH_OUTPUTS,
  BUILTIN_RULES,
  CHECK_OUTPUT_LINES,
  COMMIT_LOG_FORMAT,
  DEFAULT_CONFIG,
  MAX_SLOP_RULES,
  MECHANICAL_KINDS,
  SCAN_PATTERNS,
  SLOW_FACTOR,
  TRAILER_JOB,
  TRAILER_STAGE,
  afterReviews,
  benchFailure,
  checkLogNames,
  checkPace,
  checkSlopScopes,
  classifyBaseConflict,
  commitRecords,
  commitTrailers,
  compileSlopRules,
  completeRegeneration,
  conflictRegions,
  decideAttribution,
  decideGateBase,
  decideGateFailure,
  decidePanel,
  decideRegressionTest,
  decideReviewRanges,
  diffCeiling,
  failureSignature,
  headAndTail,
  isBlocking,
  isFlag,
  lastReviewed,
  mergeConfig,
  mergeMessage,
  needsRegeneration,
  regressionPlan,
  renderAttribution,
  renderCheck,
  renderCheckOutput,
  renderCheckPace,
  renderFindings,
  renderResolvedConflicts,
  renderStall,
  resolveHeadline,
  resolveImportList,
  reviewRange,
  scanDiff,
  slopFinding,
  withTrailers,
} from '../factory/lib/core.mts';
import { CAP_SHAPES, CATASTROPHIC, HOSTILE_TAILS, assertLinear, hostileTails } from './hostile-inputs.mts';
import {
  A as SHARED_A,
  B as SHARED_B,
  BASE as SHARED_BASE,
  BC,
  BOM,
  BS,
  C as SHARED_C,
  CLOSE as SHARED_CLOSE,
  COE,
  CR,
  F,
  G_LINE,
  G_TEXT,
  HEX,
  LF,
  MAX,
  MID as SHARED_MID,
  NV,
  OPEN as SHARED_OPEN,
  REASON,
  RED,
  REGULAR,
  RESOLVED_F,
  RUN1,
  RUN3,
  RUN5,
  T,
  TAB,
  at,
  block,
  broken,
  cfg,
  changeOf,
  check,
  coreSource,
  crlf,
  depNames,
  depsOf,
  diff3,
  diffOf,
  entry,
  fact,
  facts,
  fakeAws,
  fallback,
  fires,
  flagDetail,
  gateAt,
  hunkOf,
  invalid,
  j,
  keywordsOf,
  kind,
  lineOf,
  lockRule,
  marker,
  modes,
  name,
  names,
  noModule,
  ok,
  on,
  out,
  panel,
  passed,
  passes,
  probe,
  reopened,
  resolved,
  ruleFindings,
  rules,
  rulesOf,
  sig,
  sizeFindings,
  sizeLines,
  sized,
  slopRules,
  split,
  stall,
  swapped,
  throwing,
  udiff,
  withRules,
  without,
} from './core-shared.mts';
import type { PathLine, ReasonCode } from './core-shared.mts';
import { untyped } from './untyped.mts';
import { dig, isPlain, lookup } from '../factory/lib/core/values.mts';
import type { Config, SlopRule } from '../factory/lib/core/config-types.mts';
import type { CheckView, ConflictKind, Finding, GateFailureDecision, PanelDecision, RegressionVerdict, Regeneration, RenderedFile, ResolvedFile, ReviewRange } from '../factory/lib/core/gate/index.mts';
import type { GateBaseDecision } from '../factory/lib/core/host.mts';
import type { Job } from '../factory/lib/core/types.mts';

// core-shared.mts destructures these from arrays, so its types have them possibly undefined: each is narrowed once here.
const defined = (s: string | undefined): string => {
  assert.ok(s !== undefined);
  return s;
};
const [A, B, C] = [defined(SHARED_A), defined(SHARED_B), defined(SHARED_C)];
const [OPEN, MID, BASE, CLOSE] = [defined(SHARED_OPEN), defined(SHARED_MID), defined(SHARED_BASE), defined(SHARED_CLOSE)];

// mergeConfig gives unknown; every merge here starts from a whole config, so the result is one.
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
const merged = (base: Config, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};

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
  // The gate takes a checkout for the factory's own repository only when every marker is tracked (#578): a marker that
  // names a moved file would silently turn the bench resolvers off here.
  for (const path of [...BENCH_MARKERS, ...BENCH_OUTPUTS, BENCH_COMMAND.script]) assert.equal(existsSync(new URL(`../${path}`, import.meta.url)), true, `${path} exists in this repository`);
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

test('panel: a resolution inside the conflict blocks gets the conflict-only reviewer, anything beyond brings the full panel back', () => {
  assert.deepEqual(panel(), { reviewers: ['code'], rule: 'conflict-only', reason: 'only the base conflict was resolved', beyond: [] });
  const outside = panel({ resolution: resolved({ diff: udiff('a.txt', '@@ -2,5 +2 @@', '@@ -8 +4 @@') }) });
  assert.deepEqual([outside.rule, outside.reviewers, outside.beyond, outside.reason], ['full', ['code', 'qa'], ['a.txt:8'], 'the resolution changes lines outside the conflict']);
  const other = panel({ resolution: resolved({ files: ['a.txt', 'c.txt'], diff: `${udiff('a.txt', '@@ -2,5 +2 @@')}\n${udiff('c.txt', '@@ -1 +1 @@')}` }) });
  assert.deepEqual([other.rule, other.beyond], ['full', ['c.txt']]);
  assert.deepEqual(panel({ resolution: resolved({ files: ['a.txt', 'gone.txt'] }) }).beyond, ['gone.txt'], 'a deleted file shows only in the file list');
  assert.deepEqual(panel({ resolution: resolved({ files: ['a.txt'], diff: '' }) }).beyond, ['a.txt'], 'a conflicted file with blocks but no hunks was deleted or changed mode');
  const plain = { 'a.txt': 'one\ntwo\n' };
  assert.equal(panel({ resolution: resolved({ texts: plain, wholeFile: ['a.txt'] }) }).rule, 'conflict-only', 'a binary or modify/delete file git reported is all conflict');
  assert.deepEqual(panel({ resolution: resolved({ texts: plain }) }).beyond, ['a.txt'], 'a conflicted file without markers that git did not report as binary or modify/delete');
  const unread = 'the resolution could not be read';
  assert.deepEqual([panel({ resolution: resolved({ texts: {} }) }).rule, panel({ resolution: resolved({ texts: {} }) }).reason], ['full', unread], 'a conflicted file whose text could not be read');
  assert.equal(panel({ resolution: resolved({ texts: {}, wholeFile: ['a.txt'] }) }).reason, unread, 'even one git reported as binary or modify/delete');
  const checks = { ...reopened, rule: 'base-checks' };
  assert.equal(panel({ reopened: checks, resolution: { conflicted: [], files: [], diff: '', texts: {} } }).rule, 'conflict-only', 'a base-checks round that changed nothing');
  const fix = panel({ reopened: checks, resolution: { conflicted: [], files: ['b.txt'], diff: udiff('b.txt', '@@ -1 +1 @@'), texts: {} } });
  assert.deepEqual([fix.rule, fix.beyond], ['full', ['b.txt']]);
  const insertion = (after: number): PanelDecision => panel({ resolution: resolved({ diff: udiff('a.txt', `@@ -${after},0 +3 @@`) }) });
  for (const after of [2, 3, 5]) assert.equal(insertion(after).rule, 'conflict-only', `an insertion after line ${after}, between the markers`);
  assert.deepEqual([insertion(1).rule, insertion(1).beyond], ['full', ['a.txt:1']], 'an insertion just before the opening marker');
  assert.deepEqual([insertion(6).rule, insertion(6).beyond], ['full', ['a.txt:6']], 'an insertion just after the closing marker');
  assert.deepEqual(insertion(7).beyond, ['a.txt:7']);
  assert.deepEqual(insertion(0).beyond, ['a.txt:0'], 'an insertion at the top of the file');
  assert.deepEqual(panel({ resolution: resolved({ diff: udiff('a.txt', '@@ -5,3 +5 @@') }) }).beyond, ['a.txt:5'], 'a hunk that straddles the block end');
  const many = Array.from({ length: 30 }, (_, i) => `f${i}.txt`);
  assert.equal(panel({ resolution: resolved({ files: ['a.txt', ...many] }) }).beyond.length, 20);
});

test('afterReviews: a round reads its own panel', () => {
  const reviewers = [{ name: 'code' }, { name: 'qa' }];
  const panels = { 2: { reviewers: ['code'], rule: 'conflict-only' } };
  const v = (verdict: string): { verdict: string } => ({ verdict });
  assert.deepEqual(dig(afterReviews({ round: 2, reviewers, panels, verdicts: { 2: {} } }, cfg), 'pending'), ['code']);
  assert.equal(dig(afterReviews({ round: 2, reviewers, panels, verdicts: { 2: { code: v('pass') } } }, cfg), 'stage'), 'approve');
  const failed = afterReviews({ round: 2, reviewers, panels, verdicts: { 2: { code: v('fail') } } }, cfg);
  assert.deepEqual([dig(failed, 'stage'), dig(failed, 'round'), dig(failed, 'failed')], ['build', 3, ['code']]);
  const next = decidePanel({ reopened: { ...reopened, round: 2 }, previous: {}, resolution: resolved() }, { round: 3, reviewers }, cfg);
  assert.deepEqual([next.rule, next.reviewers], ['full', ['code', 'qa']], 'the round after a failed conflict-only review gets the full panel');
});
const [A64, B64]: [string, string] = ['a'.repeat(64), 'b'.repeat(64)];
const atRound = (key: string | number, entry: unknown): Record<string, unknown> => ({ [key]: { code: entry } });
const rangeInput = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ reviewers: ['code'], round: 2, gated: B, verdicts: atRound(1, { verdict: 'fail', commit: A }), facts: { [A]: ok }, ...over });
const codeRange = (over: Record<string, unknown>): ReviewRange | undefined => decideReviewRanges(rangeInput(over)).code;

test('decideReviewRanges: each rule and boundary probe', () => {
  const ownProto = (entry: unknown): object => { const m = {}; Object.defineProperty(m, '__proto__', { value: entry, enumerable: true }); return m; };
  const rows: [string, Record<string, unknown>, string][] = [
    ['the defaults (returning reviewer, R1 edge, R2 edge, merges=0)', {}, 'delta'],
    ['first round', { round: 1, verdicts: {} }, 'first-review'],
    ['S1 missing', { gated: undefined }, 'unreadable'],
    ['S1 twice', { gated: `${A}\n${B}` }, 'unreadable'],
    ['S1 stray', { gated: 'HEAD' }, 'unreadable'],
    ['gated upper case', { gated: B.toUpperCase() }, 'unreadable'],
    ['gated short', { gated: B.slice(0, 7) }, 'unreadable'],
    ['gated trailing newline', { gated: `${B}\n` }, 'unreadable'],
    ['gated long hash', { gated: B64, verdicts: atRound(1, { commit: A64 }), facts: { [A64]: ok } }, 'delta'],
    ['gated mixed sha lengths', { gated: B64 }, 'delta'],
    ['S2 missing (reviewer new in round 2)', { verdicts: {} }, 'first-review'],
    ['S2 stray', { verdicts: atRound(1, 'pass') }, 'unrecorded'],
    ['commit absent', { verdicts: atRound(1, { verdict: 'pass' }) }, 'unrecorded'],
    ['commit verdict entry null', { verdicts: atRound(1, null) }, 'unrecorded'],
    ['commit number', { verdicts: atRound(1, { commit: 1 }) }, 'unrecorded'],
    ['commit short', { verdicts: atRound(1, { commit: A.slice(0, 7) }) }, 'unreadable'],
    ['commit with space', { verdicts: atRound(1, { commit: `${A} ` }) }, 'unreadable'],
    ['commit carriage return', { verdicts: atRound(1, { commit: `${A}\r` }) }, 'unreadable'],
    ['commit equals gated', { verdicts: atRound(1, { commit: B }) }, 'unchanged'],
    ['vround=0', { verdicts: atRound(0, { commit: A }) }, 'first-review'],
    ['vround leading zero', { verdicts: atRound('01', { commit: A }) }, 'first-review'],
    ['round key decimal', { verdicts: atRound('1.0', { commit: A }) }, 'first-review'],
    ['round key padded', { verdicts: atRound(' 1', { commit: A }) }, 'first-review'],
    ['vround=max', { round: MAX, verdicts: atRound(MAX - 1, { commit: A }) }, 'delta'],
    ['vround=max+1', { round: MAX, verdicts: atRound('9007199254740992', { commit: A }) }, 'first-review'],
    ['R1 past (the current round is ignored)', { verdicts: atRound(2, { commit: A }) }, 'first-review'],
    ['round=0', { round: 0 }, 'first-review'],
    ['round=max', { round: MAX }, 'delta'],
    ['round=max+1', { round: MAX + 1 }, 'first-review'],
    ['round text', { round: '2' }, 'first-review'],
    ['commit verdicts null', { verdicts: null }, 'first-review'],
    ['commit inherited verdict', { verdicts: { 1: Object.create({ code: { commit: A } }) } }, 'first-review'],
    ['S3 missing (null facts)', { facts: {} }, 'unreadable'],
    ['S3 twice', { facts: { [A]: ok, [C]: { ancestor: false, merges: 0 } } }, 'delta'],
    ['S3 stray', { facts: { [A]: { ancestor: 'true', merges: '0' } } }, 'unreadable'],
    ['merges as text', { facts: { [A]: { ancestor: true, merges: '0' } } }, 'unreadable'],
    ['ancestor facts entry array', { facts: { [A]: [true, 0] } }, 'unreadable'],
    ['ancestor inherited facts', { facts: Object.create({ [A]: ok }) }, 'unreadable'],
    ['ancestor false (non-ancestor fallback)', { facts: { [A]: { ancestor: false, merges: 0 } } }, 'not-ancestor'],
    ['ancestor false with merges', { facts: { [A]: { ancestor: false, merges: 2 } } }, 'not-ancestor'],
    ['ancestor null', { facts: { [A]: { ancestor: null, merges: 0 } } }, 'unreadable'],
    ['R2 past (merge in range)', { facts: { [A]: { ancestor: true, merges: 1 } } }, 'merge-in-range'],
    ['merges=max', { facts: { [A]: { ancestor: true, merges: MAX } } }, 'merge-in-range'],
    ['merges=max+1', { facts: { [A]: { ancestor: true, merges: MAX + 1 } } }, 'unreadable'],
    ['merges negative', { facts: { [A]: { ancestor: true, merges: -1 } } }, 'unreadable'],
    ['merges fraction', { facts: { [A]: { ancestor: true, merges: 0.5 } } }, 'unreadable'],
    ['merges null', { facts: { [A]: { ancestor: true, merges: null } } }, 'unreadable'],
    ['S2 twice (the newest earlier verdict wins)', { round: 3, verdicts: { 1: { code: { commit: C } }, 2: { code: { commit: A } } } }, 'delta'],
    ['commit skipped round (conflict-only round 2 without code)', { round: 3, verdicts: { 1: { code: { commit: A } }, 2: { qa: { commit: C } } } }, 'delta'],
  ];
  for (const [label, over, rule] of rows) {
    const r = codeRange(over);
    assert.equal(r?.rule, rule, label);
    const gated = Object.hasOwn(over, 'gated') ? over.gated : B;
    assert.equal(r?.to, typeof gated === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(gated) ? gated : null, label);
    if (rule !== 'delta') assert.equal(r?.from, null, label);
  }
  assert.deepEqual({ ...codeRange({}) }, { from: A, to: B, rule: 'delta' });
  assert.equal(codeRange({ round: 3, verdicts: { 1: { code: { commit: C } }, 2: { code: { commit: A } } } })?.from, A);
  assert.equal(codeRange({ gated: B64, verdicts: atRound(1, { commit: A64 }), facts: { [A64]: ok } })?.from, A64);

  const names = (over: Record<string, unknown>): string[] => Object.keys(decideReviewRanges(rangeInput(over)));
  assert.deepEqual(names({ reviewers: [] }), [], 'S4 missing');
  assert.deepEqual(names({ reviewers: ['code', 'code'] }), ['code'], 'S4 twice');
  assert.deepEqual(names({ reviewers: 'code' }), [], 'S4 stray');
  assert.deepEqual(names({ reviewers: [null, 5, 'code'] }), ['code'], 'reviewer non-string');
  assert.deepEqual(names({ verdicts: { 1: { code: { commit: A }, qa: { commit: A } } } }), ['code'], 'reviewer not on panel');
  const result = decideReviewRanges(rangeInput({ reviewers: ['constructor'], verdicts: {} }));
  assert.equal(Object.getPrototypeOf(result), null);
  // A reviewer named after an Object.prototype member: a key held as a string, so the types read the map's own entry.
  const constructorKey: string = 'constructor';
  const toStringKey: string = 'toString';
  const protoKey: string = '__proto__';
  assert.deepEqual({ ...result[constructorKey] }, { from: null, to: B, rule: 'first-review' }, 'reviewer constructor');
  assert.equal(decideReviewRanges(rangeInput({ reviewers: ['toString'], verdicts: { 1: { toString: { commit: A } } } }))[toStringKey]?.rule, 'delta', 'reviewer toString');
  const proto = decideReviewRanges(rangeInput({ reviewers: ['__proto__'], verdicts: { 1: ownProto({ commit: A }) } }));
  assert.ok(Object.hasOwn(proto, '__proto__'));
  assert.equal(proto[protoKey]?.rule, 'delta', 'reviewer proto');
});

test('lastReviewed: newest earlier round, across skipped rounds, null-prototype map', () => {
  const verdicts = { 1: { code: { verdict: 'fail', commit: A }, qa: { verdict: 'pass' } }, 2: { code: { verdict: 'pass', commit: B } }, 3: { qa: { commit: C } } };
  const last = lastReviewed(verdicts, ['code', 'qa', 'security', 'qa'], 3);
  assert.equal(Object.getPrototypeOf(last), null);
  assert.deepEqual({ ...last }, { code: { round: 2, commit: B }, qa: { round: 1, commit: null }, security: null });
  assert.deepEqual({ ...lastReviewed(verdicts, ['qa'], 4) }, { qa: { round: 3, commit: C } });
  assert.deepEqual({ ...lastReviewed(verdicts, 'code', 3) }, {});
  assert.deepEqual({ ...lastReviewed(verdicts, ['code'], 2.5) }, { code: null });
});

test('range decisions never throw', () => {
  const odd = [undefined, null, '', 'code', 0, 7, NaN, true, [], ['code'], [null], {}, { code: null }, { 1: null }, { 1: 'x' }, { 1: [] }, Object.create(null), () => {}, Symbol('s')];
  for (const x of odd) {
    assert.doesNotThrow(() => lastReviewed(x, ['code'], 2));
    assert.doesNotThrow(() => lastReviewed({ 1: { code: x } }, x, x));
    assert.doesNotThrow(() => decideReviewRanges(x));
    for (const key of ['reviewers', 'verdicts', 'round', 'gated', 'facts']) assert.doesNotThrow(() => decideReviewRanges(rangeInput({ [key]: x })));
    assert.doesNotThrow(() => decideReviewRanges(rangeInput({ facts: { [A]: x } })));
    assert.doesNotThrow(() => decideReviewRanges(rangeInput({ verdicts: { 1: { code: x } } })));
    assert.doesNotThrow(() => reviewRange(x, 'code'));
    assert.doesNotThrow(() => reviewRange({ code: x }, x));
  }
});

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

// One line per suppression family, each built from pieces so no scanner flags this file.
const suppressionLines = {
  'lint-suppression': ['// es', 'lint-disable-next-line'].join(''),
  'type-suppression': ['// @ts', '-ignore'].join(''),
  'skipped-test': ['it', '.skip("later", () => {})'].join(''),
  'focused-test': ['it', '.only("x", () => {})'].join(''),
};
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

test('checkSlopScopes throws on a scope outside the closed table, and accepts the three it holds', () => {
  for (const scope of ['code-outside-test', 'constructor', 'toString', undefined]) {
    assert.throws(() => checkSlopScopes([['r', /x/, scope]]), { name: 'Error', message: `unknown scope ${JSON.stringify(scope)} in slop rule r` });
  }
  assert.equal(checkSlopScopes([]), undefined);
  for (const scope of ['code', 'code-outside-tests', 'code-statements']) assert.equal(checkSlopScopes([['r', /x/, scope]]), undefined);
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

test('checkSlopScopes checks a row severity after its scope: block, flag or none', () => {
  for (const severity of ['warn', 'Block', null, '']) {
    assert.throws(() => checkSlopScopes([['r', /x/, 'code', severity]]), { name: 'Error', message: `unknown severity ${JSON.stringify(severity)} in slop rule r` });
  }
  for (const severity of ['block', 'flag', undefined]) assert.equal(checkSlopScopes([['r', /x/, 'code', severity]]), undefined);
  for (const scope of ['code', 'code-outside-tests', 'code-statements', 'statements-outside-tests', 'pipeline', 'pipeline-or-script']) {
    assert.equal(checkSlopScopes([['r', /x/, scope]]), undefined, scope);
  }
  assert.throws(() => checkSlopScopes([['r', /x/, 'nope', 'warn']]), { name: 'Error', message: 'unknown scope "nope" in slop rule r' });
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

test('slopFinding decides blocking: a flag never blocks, a block blocks only in fail mode', () => {
  assert.deepEqual(slopFinding({ rule: 'r', file: 'a.js', line: 3, detail: 'd' }, 'fail'), { kind: 'slop', rule: 'r', file: 'a.js', line: 3, detail: 'd', severity: 'block', blocking: true });
  assert.deepEqual(Object.keys(slopFinding({ rule: 'r', file: 'a.js' }, 'fail')), ['kind', 'rule', 'file', 'severity', 'blocking']);
  for (const mode of ['fail', 'warn', undefined, 'other']) {
    assert.equal(slopFinding({ rule: 'r', severity: 'flag' }, mode).blocking, false, String(mode));
    // A blocking field is not part of the input slopFinding takes, so this call is unchecked.
    assert.equal(dig(untyped(slopFinding, { rule: 'r', severity: 'flag', blocking: true }, mode), 'blocking'), false, String(mode));
    assert.equal(slopFinding({ rule: 'r', severity: 'block' }, mode).blocking, mode === 'fail', String(mode));
  }
  assert.equal(slopFinding({ rule: 'r', severity: undefined }, 'fail').severity, 'block');
  for (const severity of [null, '', 'Flag', 'warn']) {
    assert.throws(() => slopFinding({ rule: 'my-rule', severity }, 'fail'), (e: unknown) => e instanceof Error && /unknown severity/.test(e.message) && e.message.includes('my-rule'), String(severity));
  }
});

const FLAGS_INTRO = ['## Flags for reviewers', '', 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless.', ''];

test('renderFindings writes the scan sections, then the flags, leaving out empty ones', () => {
  for (const input of [{}, { main: [], job: [] }, undefined]) assert.deepEqual(renderFindings(input), []);
  const main = [
    slopFinding({ rule: 'lint-suppression', file: 'src/a.js', line: 3 }, 'fail'),
    slopFinding({ rule: 'oversized-new-file', file: 'src/b.js', detail: '612 lines (limit 500)' }, 'warn'),
    slopFinding({ rule: 'some-flag-rule', file: 'test/a.test.js', line: 12, detail: 'detail', severity: 'flag' }, 'fail'),
  ];
  const job: [Finding, Finding] = [
    slopFinding({ rule: 'diff-too-large', detail: '900 changed lines (limit 1). Split the work or cut scope.' }, 'fail'),
    slopFinding({ rule: 'some-flag-rule', file: 'test/b.test.js', severity: 'flag' }, 'warn'),
  ];
  assert.deepEqual(renderFindings({ main, job }), [
    '## Slop and secrets scan\n\n- BLOCKING `lint-suppression` in src/a.js:3\n- warning `oversized-new-file` in src/b.js: 612 lines (limit 500)',
    "## Slop and secrets scan (this job's config)\n\n- BLOCKING `diff-too-large`: 900 changed lines (limit 1). Split the work or cut scope.",
    [...FLAGS_INTRO, '- `some-flag-rule` in test/a.test.js:12: detail', "- `some-flag-rule` in test/b.test.js (this job's config)"].join('\n'),
  ]);
  assert.deepEqual(renderFindings({ job: [job[1]] }), [[...FLAGS_INTRO, "- `some-flag-rule` in test/b.test.js (this job's config)"].join('\n')]);
  // A finding without a severity is refused by Finding, so this call is unchecked.
  assert.deepEqual(untyped(renderFindings, { main: [{ kind: 'secret', rule: 's', file: 'a', line: 1, blocking: true }] }), ['## Slop and secrets scan\n\n- BLOCKING `s` in a:1']);
});

test('renderFindings files a finding under flags only when the gate does not count it as blocking', () => {
  // A blocking that is not a boolean is refused by Finding, so these calls are unchecked.
  const one = (blocking: unknown): unknown => untyped(renderFindings, { main: [{ kind: 'slop', rule: 'r', severity: 'flag', blocking }] });
  assert.deepEqual(one(true), ['## Slop and secrets scan\n\n- BLOCKING `r`']);
  assert.deepEqual(one(1), ['## Slop and secrets scan\n\n- BLOCKING `r`']);
  assert.deepEqual(one(0), [[...FLAGS_INTRO, '- `r`'].join('\n')]);
});

test('renderFindings keeps every row on one line', () => {
  const out = renderFindings({ main: [slopFinding({ rule: 'r', file: 'a.js', detail: 'x\r## Checks', severity: 'flag' }, 'fail')] });
  const lines = out.join('\n').split('\n');
  assert.ok(!lines.includes('## Checks'));
  assert.deepEqual(lines.at(-1), '- `r` in a.js: x ## Checks');
});

test('a scan of flags only never blocks, never renders as blocking and never feeds the stall brake', () => {
  for (const mode of ['fail', 'warn']) {
    const flags = [slopFinding({ rule: 'f', file: 'a.js', line: 1, severity: 'flag' }, mode), slopFinding({ rule: 'g', severity: 'flag' }, mode)];
    assert.equal(flags.some((f) => f.blocking), false);
    const text = renderFindings({ main: flags, job: flags }).join('\n');
    for (const term of ['BLOCKING', 'warning', '## Slop and secrets scan']) assert.ok(!text.includes(term), term);
    const facts = { findings: [...flags.map((f) => ({ ...f, set: 'main' })), ...flags.map((f) => ({ ...f, set: 'job' }))] };
    assert.deepEqual(failureSignature(facts), { signature: '', parts: [] });
  }
});

test('the flags section starts with the heading the review contract names', () => {
  const [section] = renderFindings({ main: [slopFinding({ rule: 'r', severity: 'flag' }, 'fail')] });
  assert.ok(section !== undefined);
  assert.ok(section.startsWith('## Flags for reviewers\n'));
});

test('isBlocking reads blocking by truthiness, and isFlag is a flag that does not block', () => {
  for (const blocking of [true, 1, 'x', {}]) assert.equal(isBlocking({ blocking }), true, String(blocking));
  for (const blocking of [false, 0, '', null, undefined, NaN]) assert.equal(isBlocking({ blocking }), false, String(blocking));
  for (const f of [undefined, null]) assert.equal(isBlocking(f), false);
  const cases: [unknown, boolean][] = [
    [{ severity: 'flag' }, true], [{ severity: 'flag', blocking: 0 }, true], [{ severity: 'flag', blocking: 1 }, false],
    [{ severity: 'flag', blocking: true }, false], [{ severity: 'Flag' }, false], [{ severity: 'block', blocking: false }, false], [null, false],
  ];
  for (const [f, expected] of cases) assert.equal(isFlag(f), expected, JSON.stringify(f));
});

test('failureSignature keeps a finding whose blocking is truthy', () => {
  assert.deepEqual(failureSignature({ findings: [{ set: 'main', rule: 'r', blocking: 1 }] }).parts, ['scan main r']);
  assert.deepEqual(failureSignature({ findings: [{ set: 'main', rule: 'r', blocking: 0 }] }).parts, []);
});
const flagsOf = (diff: string, nameStatus: string = '', c: Config = cfg): [string, string | undefined][] => scanDiff(diff, nameStatus, c).findings.filter(isFlag).map((f) => [f.rule, f.detail]);
const WEAKENING = ['test-cases-removed', 'assertions-removed'];
const weakening = (diff: string, nameStatus: string = '', c: Config = cfg): [string, string | undefined][] => flagsOf(diff, nameStatus, c).filter(([rule]) => WEAKENING.includes(rule));
// Catch lines are written with @C and assembled here, so no scanner flags this file.
const withCatch = (line: string): string => line.replace('@C', ['cat', 'ch'].join(''));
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

// One positive fixture per flag rule.
const FLAG_FIXTURES = {
  'test-cases-removed': changeOf('test/a.test.js', ["it('a', () => {"]),
  'assertions-removed': changeOf('test/a.test.js', ['assert.ok(x);']),
  'swallowed-error': diffOf('src/a.js', [withCatch('} @C (e) {}')]),
  'snapshot-without-test': changeOf('a.snap', ['a'], ['b']),
};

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
  const intro = 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless.';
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

test('renderCheck writes one line per check, with counts and failing names', () => {
  const check = (over?: CheckView): string => renderCheck({ cmd: 'node --test test/', pass: true, code: 0, ms: 365000, out: RUN3, ...over });
  assert.equal(check(), '- PASS `node --test test/` (6m 5s). Exit code 0. Tests: 1 run, 1 passed, 0 failed.');
  assert.equal(check({ pass: false, code: 1, ms: 302000, out: RUN1 }), [
    '- FAIL `node --test test/` (5m 2s). Exit code 1. Tests: 9 run, 3 passed, 4 failed, 1 skipped, 1 todo.',
    '  Failing tests:', '  - fails plainly', '  - name with - dash # hash', '  - inner bad', '  - t\\c.test.mjs'].join('\n'));
  assert.equal(check({ pass: false, code: 1, out: RUN5 }), '- FAIL `node --test test/` (6m 5s). Exit code 1. Tests: 3 run, 2 passed, 0 failed, 1 cancelled. The failing test names could not be read; see the output below.');
  assert.equal(check({ out: RUN5 }), '- PASS `node --test test/` (6m 5s). Exit code 0. Tests: 3 run, 2 passed, 0 failed, 1 cancelled. The failing test names could not be read.');
  assert.equal(check({ cmd: 'npm run lint', ms: 3000, out: 'all good' }), '- PASS `npm run lint` (3s). Exit code 0. Test counts unavailable: the output has no node --test summary.');
});

test('renderCheck ignores baselineMs (#390)', () => {
  const result = { cmd: 'npm test', pass: true, code: 0, ms: 5000, out: 'ok' };
  // baselineMs is not a field renderCheck reads, so its type refuses it: the call with it is unchecked.
  assert.equal(untyped(renderCheck, { ...result, baselineMs: 1 }), renderCheck(result));
});

test('checkPace reads a check result against its baselineMs, first rule wins (#390)', () => {
  assert.equal(SLOW_FACTOR, 2);
  const none = { state: 'none', baselineMs: null };
  const invalid = { state: 'invalid', baselineMs: null };
  const at = (state: string): { state: string; baselineMs: number } => ({ state, baselineMs: 600000 });
  for (const [input, want] of [
    [null, none], [[null], none], [undefined, none], [{ ms: 5 }, none], [{ ms: 5, baselineMs: null }, none], [{ ms: 5, baselineMs: undefined }, none],
    [{ ms: 5, baselineMs: 0 }, invalid], [{ ms: 5, baselineMs: -1 }, invalid], [{ ms: 5, baselineMs: 1.5 }, invalid], [{ ms: 5, baselineMs: '600000' }, invalid],
    [{ ms: 5, baselineMs: 9007199254740992 }, invalid], [{ ms: 5, baselineMs: NaN }, invalid], [{ ms: 5, baselineMs: true }, invalid], [{ ms: 99999999, baselineMs: 0 }, invalid],
    [{ ms: 1200001, baselineMs: 600000 }, at('slow')], [{ ms: 1200000, baselineMs: 600000 }, at('within')], [{ ms: 1140000, baselineMs: 600000 }, at('within')],
    [{ ms: 3, baselineMs: 1 }, { state: 'slow', baselineMs: 1 }],
    [{ ms: 9007199254740991, baselineMs: 9007199254740991 }, { state: 'within', baselineMs: 9007199254740991 }],
    [{ baselineMs: 600000 }, at('within')], [{ ms: NaN, baselineMs: 600000 }, at('within')], [{ ms: Infinity, baselineMs: 600000 }, at('within')], [{ ms: '9999999', baselineMs: 600000 }, at('within')],
  ]) assert.deepEqual(checkPace(input), want, JSON.stringify(input) ?? String(input));
});

test('renderCheckPace lists only slow checks and ignored baselines, under ## Check timing (#390)', () => {
  for (const odd of [null, [null], 'x', [], undefined, {}]) assert.equal(renderCheckPace(odd), '', String(odd));
  assert.equal(renderCheckPace([{ cmd: 'npm test', set: 'main', ms: 1140000, baselineMs: 600000 }, { cmd: 'npm test', ms: 5 }]), '');
  assert.equal(renderCheckPace([{ cmd: 'npm test', set: 'main', ms: 1260000, baselineMs: 600000 }]),
    '## Check timing\n\n- `npm test` took 21m 0s, more than twice its baseline of 10m 0s. Not blocking.');
  assert.equal(renderCheckPace([{ cmd: 'node own.js', set: 'job', ms: 5, baselineMs: 0 }]),
    "## Check timing\n\n- `node own.js` (this job's config): baseline ignored, `baselineMs` must be a whole number of milliseconds above 0.");
  assert.equal(renderCheckPace([{ cmd: 'npm\ntest', set: 'main', ms: 3000, baselineMs: 1000 }, null, { cmd: 7, ms: 3000, baselineMs: 1000 }]),
    '## Check timing\n\n- `npm test` took 3s, more than twice its baseline of 1s. Not blocking.');
});

test('renderCheck prints the clean counts form only for a full passing run', () => {
  const summary = (c: Record<string, unknown>): string => Object.entries(c).map(([k, v]) => `# ${k} ${v}`).join('\n');
  const check = (c: Record<string, unknown>): string => renderCheck({ cmd: 'c', pass: true, code: 0, ms: 0, out: summary(c) });
  const notFull = 'The counts do not describe a full passing run.';
  assert.equal(check({ tests: 5, pass: 2, fail: 0, skipped: 1, todo: 2 }), '- PASS `c` (0s). Exit code 0. Tests: 5 run, 2 passed, 0 failed, 1 skipped, 2 todo.');
  assert.equal(check({ tests: 1, pass: 1, fail: 0 }), '- PASS `c` (0s). Exit code 0. Tests: 1 run, 1 passed, 0 failed.', 'node 20 prints no optional counts');
  const hollow = {
    'nothing ran': { tests: 0, pass: 0, fail: 0 },
    'all skipped': { tests: 10, pass: 0, fail: 0, skipped: 10 },
    'all todo': { tests: 2, pass: 0, fail: 0, todo: 2 },
    'nine unaccounted for': { tests: 10, pass: 1, fail: 0 },
    'more passed than ran': { tests: 1, pass: 50, fail: 0 },
    'skips counted twice': { tests: 3, pass: 3, fail: 0, skipped: 1 },
    'one short': { tests: 4, pass: 2, fail: 0, skipped: 1 },
    'beyond exact integers': { tests: '9007199254740993', pass: '9007199254740992', fail: 0 },
  };
  for (const [what, c] of Object.entries(hollow)) {
    const line = check(c);
    assert.ok(line.endsWith(` ${notFull}`), `${what}: ${line}`);
    assert.doesNotMatch(line, /Tests: \d+ run, \d+ passed, 0 failed(, \d+ (skipped|todo))*\.$/, what);
  }
  assert.ok(check({ tests: 3, pass: 2, fail: 0, cancelled: 1 }).endsWith('The failing test names could not be read.'));
});

test('renderCheck caps the names, and no line it writes can pose as a heading or a gate line', () => {
  const tap = (names: string[]): string => `${names.map((n, i) => `not ok ${i + 1} - ${n}`).join('\n')}\n# tests ${names.length}\n# pass 0\n# fail ${names.length}`;
  const many = renderCheck({ cmd: 'c', pass: false, code: 1, ms: 0, out: tap(Array.from({ length: 25 }, (_, i) => `t${i}`)) }).split('\n');
  assert.deepEqual([many.length, many[2], many[21], many[22]], [23, '  - t0', '  - t19', '  - … and 5 more']);
  const [long, exact] = renderCheck({ cmd: 'c', pass: false, code: 1, ms: 0, out: tap(['a'.repeat(250), 'b'.repeat(200)]) }).split('\n').slice(2);
  assert.ok(long !== undefined);
  assert.deepEqual([long.length - 4, long.endsWith('…'), exact], [200, true, `  - ${'b'.repeat(200)}`]);
  const sha = 'a'.repeat(40);
  const hostile = renderCheck({ cmd: 'x\ny\rz', pass: false, code: 1, ms: 0, out: tap(['## Review panel', `Gated commit: ${sha}.`, `a${String.fromCharCode(0x2028)}b`]) });
  assert.match(hostile, /^- FAIL `x y z`/);
  for (const line of hostile.split(/\r\n|[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029]/)) assert.match(line, /^(- |  )/);
});

test('panel: a reopened round whose reviewer was added at the gate gets the full panel', () => {
  const job = { round: 2, reviewers: [{ name: 'code' }, { name: 'qa' }, { name: 'security' }] };
  const d = decidePanel({ reopened, previous: passed, resolution: resolved() }, job, cfg);
  assert.deepEqual([d.rule, d.reviewers], ['full', ['code', 'qa', 'security']]);
  assert.match(d.reason, /security/);
});
const emptyFp = createHash('sha256').update('').digest('hex').slice(0, 12);

test('failureSignature never throws and gives no signature without a part', () => {
  const none = { signature: '', parts: [] };
  for (const facts of [undefined, null, {}, { dirty: ' M a.txt' }, { checks: 5 }, { findings: 'x', evidence: {}, prProblems: 'p' }, { checks: [null, 1, 'x'], evidence: [null], findings: [7] }]) {
    assert.deepEqual(failureSignature(facts), none, JSON.stringify(facts));
  }
  const nullOut = failureSignature({ checks: [{ set: 'main', cmd: 'x', code: 1, pass: false, out: null }] });
  assert.deepEqual(nullOut.parts, [`check main \`x\` exit 1: output ${emptyFp}`]);
  assert.match(nullOut.signature, /^[0-9a-f]{16}$/);
  assert.equal(nullOut.signature, createHash('sha256').update(nullOut.parts.join('\n')).digest('hex').slice(0, 16));
  assert.deepEqual(failureSignature({ checks: [{ set: 'main', cmd: 5, code: 1, pass: false, out: null }] }), none);
  const [exitPart] = failureSignature({ checks: [{ set: 'main', cmd: 'x', code: null, pass: false, out: 'boom' }] }).parts;
  assert.ok(exitPart !== undefined);
  assert.match(exitPart, /exit \?/);
  const posix = failureSignature({ roots: ['/home/u/repo'], evidence: [{ rule: 'cited-file-missing', message: 'AC2 cites `/home/u/repo/jobs/x/a.md`, which is not a committed file' }] });
  const [posixPart] = posix.parts;
  assert.ok(posixPart !== undefined);
  assert.match(posixPart, /<root>\/jobs\/x\/a\.md/);
  assert.ok(!posix.parts[0]?.includes('/home/u/repo'));
});

test('failureSignature gives one part per fact that made the gate fail', () => {
  const parts = (facts: unknown): string[] => failureSignature(facts).parts;
  assert.deepEqual(parts({ dirty: [' M a.txt', '', '?? b.txt'] }), ['dirty:  M a.txt', 'dirty: ?? b.txt']);
  assert.deepEqual(parts({ noCommits: true }), ['no-commits']);
  assert.deepEqual(parts({ conflict: { base: 'abc', files: ['a.txt', 'b.txt'] } }), ['conflict abc: a.txt', 'conflict abc: b.txt']);
  assert.deepEqual(parts({ conflict: { base: 'abc', files: [] } }), ['conflict abc']);
  assert.deepEqual(parts({ prProblems: ['pr.md is missing'] }), ['pr: pr.md is missing']);
  assert.deepEqual(parts({ evidence: [{ rule: 'no-evidence', message: 'AC1 has none' }] }), ['evidence no-evidence: AC1 has none']);
  const findings = [{ set: 'main', rule: 'debug', file: 'a.js', line: 3, blocking: true }, { set: 'job', rule: 'secret', blocking: true }, { set: 'main', rule: 'todo', file: 'b.js', blocking: false }];
  assert.deepEqual(parts({ findings }), ['scan job secret', 'scan main debug a.js']);
  assert.deepEqual(parts({ jobConfigError: 'bad json' }), ['job-config: bad json']);
  assert.deepEqual(parts({ jobConfigError: '' }), []);
  assert.deepEqual(parts({ checks: [check('x', { pass: true }), check('', { cmd: 'lint', ms: 9, name: 'lint' })] }), [`check main \`lint\` exit 1: output ${emptyFp}`]);
});

test('failureSignature fingerprints other output without positions, roots, timings, ids, colour or order', () => {
  const lint = (root: string, [p1, p2, p3]: [string, string, string], { time = '2026-01-02T03:04:05Z', took = '12ms', id = 'a1b2c3d4e5', eol = '\n', drop = false }: { time?: string; took?: string; id?: string; eol?: string; drop?: boolean } = {}): string => [
    `${root}/src/x.js:${p1}`, '  3:5  error  Unexpected var  no-var', `${root}/src/y.js:${p2}`, '  10:1  error  Missing semicolon  semi',
    ...(drop ? [] : [`${root}/src/z.js:${p3}`, '  1:1  error  Unused x  no-unused-vars']), `finished at ${time} in ${took} (commit ${id})`,
  ].join(eol);
  const run1 = { roots: ['C:\\work\\a'], checks: [check(lint('C:/work/a', ['3:5', '10:1', '1:1']), { cmd: 'npx eslint .' })] };
  const reordered = lint('c:/WORK/b', ['4:6', '11:2', '2:2'], { time: '2026-02-03 04:05:06', took: '1.5 s', id: 'ffee0011aa', eol: '\r\n' })
    .split('\r\n').map((l) => l.replace(/^ {2}\d+:\d+/, '  7:9')).reverse().map((l, i) => (i === 0 ? `\x1b[31m${l}\x1b[0m` : l)).join('\r\n');
  const run2 = { roots: ['C:/work/b'], checks: [check(reordered, { cmd: 'npx eslint .' })] };
  assert.equal(sig(run1), sig(run2), 'same lint errors');
  assert.notEqual(sig(run1), sig({ ...run1, checks: [check(lint('C:/work/a', ['3:5', '10:1', '1:1'], { drop: true }), { cmd: 'npx eslint .' })] }), 'one error fixed');
  assert.notEqual(sig({ checks: [check('3 problems')] }), sig({ checks: [check('2 problems')] }), 'count changed');
  const base = sig({ checks: [check('boom')] });
  for (const over of [{ cmd: 'npm run lint' }, { code: 2 }, { set: 'job' }]) assert.notEqual(sig({ checks: [check('boom', over)] }), base, JSON.stringify(over));
  const e302 = ['x.py:3:1: E302 expected 2 blank lines', 'x.py:9:1: E302 expected 2 blank lines'];
  assert.notEqual(sig({ checks: [check(e302.join('\n'))] }), sig({ checks: [check(e302[0])] }), 'two identical messages differ from one');
  assert.equal(sig({ checks: [check(e302.join('\n'))] }), sig({ checks: [check([...e302].reverse().join('\n'))] }), 'order');
  assert.notEqual(sig({ checks: [check('expected 1048576 bytes, got 1048577')] }), sig({ checks: [check('expected 1048576 bytes, got 1048578')] }), 'other numbers kept');
});

test('failureSignature reads findings by rule and file, and a conflict by base and files', () => {
  const finding = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ set: 'main', rule: 'debug', file: 'a.js', line: 3, blocking: true, ...over });
  const one = sig({ findings: [finding()] });
  assert.equal(sig({ findings: [finding({ line: 40 })] }), one);
  assert.notEqual(sig({ findings: [finding({ file: 'b.js' })] }), one);
  assert.notEqual(sig({ findings: [finding({ rule: 'todo' })] }), one);
  assert.equal(sig({ findings: [finding(), finding({ rule: 'todo', blocking: false })] }), one);
  assert.notEqual(sig({ findings: [finding(), finding({ line: 9 })] }), one);
  const conflict = (base: string): string => sig({ conflict: { base, files: ['a.txt'] } });
  assert.equal(conflict('abc'), conflict('abc'));
  assert.notEqual(conflict('abc'), conflict('def'));
});

test('decideGateFailure stops a repeat of the last failure, then the cap, else retries', () => {
  const d = (failures: number, previous: unknown, signature: unknown): GateFailureDecision => decideGateFailure({ failures, previous, signature }, DEFAULT_CONFIG);
  const retry = { next: 'build', rule: 'retry' };
  const stall = { next: 'human', rule: 'stall' };
  assert.deepEqual(d(1, [], 'a'), retry);
  assert.deepEqual(d(2, ['a', 'b'], 'b'), stall);
  assert.deepEqual(d(2, ['b', 'a'], 'b'), retry);
  assert.deepEqual(d(2, [''], ''), retry);
  assert.deepEqual(d(1, undefined, 'b'), retry);
  assert.deepEqual(d(1, 'b', 'b'), retry);
  assert.deepEqual(d(5, ['a'], 'b'), retry);
  assert.deepEqual(d(6, ['a'], 'b'), { next: 'human', rule: 'cap' });
  assert.deepEqual(d(6, ['b'], 'b'), stall);
});

test('renderStall names the first three parts of the failure', () => {
  const fp = `check main \`node check.js\` exit 1: output ${'a'.repeat(12)}`;
  assert.equal(renderStall([fp], 'gate-1.md'), 'The gate failed the same way twice in a row, so the build is not converging: check main `node check.js` exit 1, same output. See gate-1.md.');
  assert.equal(renderStall(['a', 'b', 'c', 'd', 'e'], 'gate-2.md'), 'The gate failed the same way twice in a row, so the build is not converging: a; b; c; and 2 more. See gate-2.md.');
  const cmd = 'x'.repeat(250);
  const long = `check main \`${cmd}\` exit 1, same output`;
  const reason = renderStall([`check main \`${cmd}\` exit 1: output ${'b'.repeat(12)}`], 'gate-1.md');
  const summary = reason.slice('The gate failed the same way twice in a row, so the build is not converging: '.length, -'. See gate-1.md.'.length);
  assert.equal(summary, `${long.slice(0, 199)}…`);
  assert.equal(summary.length, 200);
});

const numbered = (n: number, prefix: string = 'L'): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

test('headAndTail keeps 40 head and 80 tail lines by default', () => {
  assert.deepEqual(CHECK_OUTPUT_LINES, { head: 40, tail: 80 });
  const short = numbered(120);
  assert.equal(headAndTail(short.join('\r\n')), short.join('\n'));
  assert.equal(headAndTail(`${short.join('\n')}\n\n`), short.join('\n'));
  const long = headAndTail(numbered(1000).join('\n')).split('\n');
  assert.deepEqual(long, [...numbered(40), '… 880 lines left out …', ...numbered(1000).slice(920)]);
  const one = headAndTail(numbered(121).join('\n')).split('\n');
  assert.equal(one[40], '… 1 line left out …');
  assert.ok(!one.includes('L41') && one.includes('L40') && one.includes('L42'));
});

test('headAndTail counts every line it leaves out and never throws', () => {
  for (const size of [{ head: 0, tail: 0 }, { head: 0, tail: 5 }, { head: 5, tail: 0 }, { head: 40, tail: 80 }]) {
    for (let n = 0; n <= 300; n++) {
      const input = numbered(n, 'x');
      const out = headAndTail(input.join('\n'), size);
      const lines = out === '' ? [] : out.split('\n');
      const marker = lines.map((l) => /^… (\d+) lines? left out …$/.exec(l)).find(Boolean);
      const kept = lines.filter((l) => /^x\d+$/.test(l));
      assert.equal(kept.length + (marker ? Number(marker[1]) : 0), n, `n=${n} ${JSON.stringify(size)}`);
      if (marker) for (const l of kept) {
        const i = Number(l.slice(1));
        assert.ok(i <= size.head || i > n - size.tail, `${l} kept for n=${n} ${JSON.stringify(size)}`);
      }
    }
  }
  const text = numbered(10).join('\n');
  for (const bad of [-1, 1.5, NaN, '3']) assert.equal(headAndTail(text, { head: bad, tail: bad }), '… 10 lines left out …');
  assert.equal(headAndTail(null), '');
  assert.equal(headAndTail(undefined), '');
  assert.equal(headAndTail(''), '');
  assert.equal(headAndTail(42), '42');
});

test('checkLogNames gives one unique, safe file name per failed check', () => {
  assert.deepEqual(checkLogNames('gate-2', [{ name: 'go vet', set: 'main' }, { name: 'test', set: 'job' }]), ['gate-2-main-go-vet.log', 'gate-2-job-test.log']);
  const same = ['test', 'test', 'test 2', 'Test'].map((name) => ({ name, set: 'main' }));
  assert.deepEqual(checkLogNames('gate-1', same), ['gate-1-main-test.log', 'gate-1-main-test-2.log', 'gate-1-main-test-2-2.log', 'gate-1-main-test-3.log']);
  assert.deepEqual(checkLogNames('gate-1', [{ name: 'test', set: 'main' }, { name: 'test', set: 'job' }]), ['gate-1-main-test.log', 'gate-1-job-test.log']);

  const safe = /^[a-z0-9]+(-[a-z0-9]+)*\.log$/;
  const unsafe = ['../../etc/passwd', 'a\\b', 'C:\\x', '..', '', '***', 'constructor', '__proto__', 'n'.repeat(200)].map((name) => ({ name, set: 'main' }));
  const odd = [{ set: 'main' }, { name: 7, set: 'main' }, 'not an object', null];
  const names = checkLogNames('base-3', [...unsafe, ...odd]);
  assert.equal(names.length, unsafe.length + odd.length);
  for (const n of names) assert.match(n, safe);
  assert.deepEqual(names.slice(3, 6), ['base-3-main-check.log', 'base-3-main-check-2.log', 'base-3-main-check-3.log']);
  assert.ok((names[8]?.length ?? NaN) - 'base-3-main-.log'.length <= 60);
  for (const bad of [null, undefined, 'x', {}]) assert.deepEqual(checkLogNames('gate-1', bad), []);
});

test('renderCheckOutput shows the trimmed output and names the full log', () => {
  const section = (body: string[], count: string): string => ['### Output of `node --test`', '', '```', ...body, '```', '',
    `Full output, ${count}: \`x.log\`. It is in the job folder, which is not committed: read it, but never copy its path into anything that leaves this machine (build note, pr.md, comments, lessons).`].join('\n');
  assert.equal(renderCheckOutput({ cmd: 'node --test', out: 'a\nb\nc\n' }, 'x.log'), section(['a', 'b', 'c'], '3 lines'));
  assert.equal(renderCheckOutput({ cmd: 'node --test', out: 'a' }, 'x.log'), section(['a'], '1 line'));
  assert.equal(renderCheckOutput({ cmd: 'node --test', out: '' }, 'x.log'), section([''], '0 lines'));
  for (const out of [null, undefined]) assert.equal(renderCheckOutput({ cmd: 'node --test', out }, 'x.log'), section([''], '0 lines'));
  const big = renderCheckOutput({ cmd: 'node --test', out: numbered(1000).join('\n') }, 'x.log');
  assert.ok(big.includes('\n… 880 lines left out …\n') && big.includes('Full output, 1000 lines'));
});
const npmAdd = (path: string, ...names: string[]): string => hunkOf(path, [' "dependencies": {', ...names.map((n) => `+    "${n}": "1.0.0",`), ' }']);
const lockChange = (path: string): string => hunkOf(path, ['+x']);

test('npm: entries added under the four dependency headers are flagged, peerDependencies-only ones do not count', () => {
  for (const header of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    assert.deepEqual(depNames('package.json', [`  "${header}": {`, '+    "left-pad": "^1.3.0",', '+    "@scope/pkg": "1"', '  }']), ['left-pad', '@scope/pkg'], header);
    assert.deepEqual(depNames('package.json', [`+  "${header}": {`, '+    "chalk": "5"', '+  }']), ['chalk'], header);
  }
  assert.deepEqual(depsOf('package.json', ['  "dependencies": {', '+    "a": "1",', '+    "a": "2"']), [{ name: 'a', line: 2, counts: true }]);
  assert.deepEqual(depsOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  }']), [{ name: 'react', line: 2, counts: false }]);
  assert.deepEqual(depsOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  },', '  "devDependencies": {', '+    "react": "18"', '  }']),
    [{ name: 'react', line: 2, counts: true }]);
  const scan = scanDiff(hunkOf('package.json', ['  "dependencies": {', '+    "left-pad": "1",', '+    "chalk": "5"']), '', cfg);
  assert.deepEqual(scan.findings.map(({ rule, line, detail, severity, blocking }) => ({ rule, line, detail, severity, blocking })), [
    { rule: 'added-dependency', line: 2, detail: 'left-pad', severity: 'flag', blocking: false },
    { rule: 'added-dependency', line: 3, detail: 'chalk', severity: 'flag', blocking: false },
  ]);
  assert.equal(scan.blocking, false);
});

test('npm: other objects, one-line objects, entries after the section and header-less hunks are not reported', () => {
  const file = ['{', '"name": "x",', '"version": "1.0.0",', '"scripts": {', '"test": "node --test"', '},', '"engines": {', '"node": ">=20"', '},',
    '"overrides": {', '"a": "1"', '},', '"resolutions": {', '"b": "1"', '},', '"dependencies": { "c": "1" },', '"dependencies": {', '"d": "1"', '},', '"e": "1"', '}'];
  assert.deepEqual(depNames('package.json', file.map((l) => `+${l}`)), ['d']);
  assert.deepEqual(depNames('package.json', ['+    "left-pad": "^1.3.0",']), []);
  assert.deepEqual(scanDiff(hunkOf('package.json', ['+    "left-pad": "^1.3.0",']), '', cfg, { tracked: ['package.json', 'package-lock.json'] }).findings, []);
});

test('the full manifest text finds a header far above the hunk; a text that disagrees with the diff falls back', () => {
  const body = ['{', '  "dependencies": {', ...Array.from({ length: 20 }, (_, i) => `    "dep${i}": "1.0.0",`), '    "chalk": "^5.0.0",', '    "zed": "1.0.0"', '  }', '}'];
  const diff = hunkOf('package.json', ['     "dep18": "1.0.0",', '     "dep19": "1.0.0",', '+    "chalk": "^5.0.0",', '     "zed": "1.0.0"'], 21);
  const added = (manifests: unknown): unknown[] => ruleFindings('added-dependency', diff, '', cfg, { manifests }).map((f) => [f.detail, f.line]);
  assert.deepEqual(added(undefined), []);
  assert.deepEqual(added({ 'package.json': `${body.join('\n')}\n` }), [['chalk', 23]]);
  assert.deepEqual(added({ 'package.json': `${body.join('\r\n')}\r\n` }), [['chalk', 23]]);
  assert.deepEqual(added({ 'package.json': body.join('\n').replace('chalk', 'other') }), []);
  for (const manifests of [{ 'package.json': null }, { 'package.json': 5 }, { 'package.json': {} }, 'x', 5, null]) assert.deepEqual(added(manifests), []);
  const header = hunkOf('package.json', ['  "dependencies": {', '+    "a": "1"']);
  const fallback = scanDiff(header, '', cfg).findings;
  assert.deepEqual(scanDiff(header, '', cfg, { manifests: { 'package.json': 'nothing like it' } }).findings, fallback);
  const both = [diff, diff.replaceAll('package.json', 'sub/package.json')].join('\n');
  const manifests = Object.create(null);
  manifests['package.json'] = body.join('\n');
  assert.deepEqual(ruleFindings('added-dependency', both, '', cfg, { manifests }).map((f) => f.file), ['package.json']);
  const cargo = ['[dependencies]', ...Array.from({ length: 20 }, (_, i) => `dep${i} = "1"`), 'serde = "1"'];
  const cargoDiff = hunkOf('Cargo.toml', [' dep19 = "1"', '+serde = "1"'], 21);
  assert.deepEqual(ruleFindings('added-dependency', cargoDiff, '', cfg).length, 0);
  assert.deepEqual(ruleFindings('added-dependency', cargoDiff, '', cfg, { manifests: { 'Cargo.toml': cargo.join('\n') } }).map((f) => [f.detail, f.line]), [['serde', 22]]);
});

test('dependency-without-lockfile blocks a manifest whose own tracked lockfile is unchanged', () => {
  const [f] = lockRule(npmAdd('package.json', 'left-pad', 'chalk'), ['package.json', 'package-lock.json']);
  assert.deepEqual(f, { kind: 'slop', rule: 'dependency-without-lockfile', file: 'package.json', line: 2, detail: 'left-pad, chalk added; package-lock.json not changed', severity: 'block', blocking: true });
  assert.equal(scanDiff(npmAdd('package.json', 'left-pad'), '', cfg, { tracked: ['package.json', 'package-lock.json'] }).blocking, true);
  const tracked = ['package.json', 'package-lock.json'];
  assert.deepEqual(lockRule([npmAdd('package.json', 'left-pad'), lockChange('package-lock.json')].join('\n'), tracked), []);
  assert.deepEqual(lockRule(npmAdd('package.json', 'left-pad'), [...tracked, 'bun.lockb'], 'M\tpackage.json\nM\tbun.lockb'), []);
  assert.deepEqual(lockRule(npmAdd('package.json', 'left-pad'), ['package.json']), []);
  assert.deepEqual(lockRule(npmAdd('a/package.json', 'left-pad'), ['a/package.json', 'b/package-lock.json']), []);
  assert.deepEqual(lockRule(hunkOf('package.json', ['  "dependencies": {', '-    "x": "1",', '+    "x": "2",']), tracked), []);
  assert.deepEqual(lockRule(hunkOf('Cargo.toml', [' [dependencies]', '+serde = "1"']), ['Cargo.toml', 'Cargo.lock']).map((x) => [x.severity, x.detail]),
    [['block', 'serde added; Cargo.lock not changed']]);
  assert.deepEqual(lockRule(hunkOf('go.mod', ['+require github.com/a/b v1.2.3']), ['go.mod', 'go.sum']).map((x) => [x.severity, x.detail]),
    [['block', 'github.com/a/b added; go.sum not changed']]);
});

test('dependency-without-lockfile: own-directory blocks, parent-directory flags, and what never fires it', () => {
  const x = 'packages/x/package.json';
  const goReq = (path: string, ...more: string[]): string => hunkOf(path, ['+require example.com/x v1.0.0', ...more]);
  const none: unknown[] = [];
  const block = (detail: string): unknown[] => [['block', detail]];
  const flag = (lock: string): unknown[] => [['flag', `left-pad added; ${lock} not changed (lockfile in a parent directory)`]];
  const rows: [string, string[], unknown[]][] = [
    [npmAdd(x, 'left-pad'), [x, 'packages/x/package-lock.json'], block('left-pad added; packages/x/package-lock.json not changed')],
    [npmAdd(x, 'left-pad'), [x, 'package-lock.json'], flag('package-lock.json')],
    [npmAdd(x, 'left-pad'), [x, 'pnpm-lock.yaml'], flag('pnpm-lock.yaml')],
    [[npmAdd(x, 'left-pad'), lockChange('package-lock.json')].join('\n'), [x, 'packages/x/package-lock.json', 'package-lock.json'], none],
    [[npmAdd(x, 'left-pad'), lockChange('packages/x/package-lock.json')].join('\n'), [x, 'packages/x/package-lock.json', 'package-lock.json'], none],
    [npmAdd(x, 'left-pad'), [x, 'packages/xy/package-lock.json'], none],
    [npmAdd('package.json', 'left-pad'), ['package.json', 'yarn.lock'], none],
    [[npmAdd('package.json', 'left-pad'), lockChange('yarn.lock')].join('\n'), ['package.json', 'yarn.lock', 'package-lock.json'], none],
    [npmAdd('package.json', 'left-pad'), ['package.json', 'yarn.lock', 'package-lock.json'], block('left-pad added; package-lock.json not changed')],
    [npmAdd(x, 'left-pad'), [x, 'packages/x/yarn.lock', 'package-lock.json'], flag('package-lock.json')],
    [hunkOf('package.json', ['  "peerDependencies": {', '+    "react": "18"']), ['package.json', 'package-lock.json'], none],
    [hunkOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  },', '  "devDependencies": {', '+    "react": "18"']), ['package.json', 'package-lock.json'],
      block('react added; package-lock.json not changed')],
    [hunkOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  },', '  "dependencies": {', '+    "left-pad": "1"']), ['package.json', 'package-lock.json'],
      block('left-pad added; package-lock.json not changed')],
    [[goReq('tools/go.mod'), lockChange('go.sum')].join('\n'), ['tools/go.mod', 'go.sum', 'tools/go.sum'], block('example.com/x added; tools/go.sum not changed')],
    [goReq('tools/go.mod'), ['tools/go.mod', 'go.sum'], none],
    [goReq('go.mod', '+replace example.com/x => ../x'), ['go.mod', 'go.sum'], none],
    [goReq('go.mod', '+replace example.com/x => github.com/fork/x v1.2.3'), ['go.mod', 'go.sum'], block('example.com/x added; go.sum not changed')],
    [hunkOf('crates/a/Cargo.toml', [' [dependencies]', '+left-pad = "1"']), ['crates/a/Cargo.toml', 'Cargo.lock'], flag('Cargo.lock')],
  ];
  for (const [diff, tracked, expected] of rows) {
    assert.deepEqual(lockRule(diff, tracked).map((f) => [f.severity, f.detail]), expected, `${tracked.join(', ')}`);
  }
  const row12 = rows[12];
  assert.ok(row12);
  const peerFirst = lockRule(row12[0], row12[1]);
  assert.equal(peerFirst[0]?.line, 5);
  const parent = scanDiff(npmAdd(x, 'left-pad'), '', cfg, { tracked: [x, 'package-lock.json'] });
  assert.equal(parent.blocking, false);
  const flags = renderFindings({ main: parent.findings }).join('\n');
  assert.ok(flags.includes('## Flags for reviewers') && flags.includes('`dependency-without-lockfile` in packages/x/package.json:2'), flags);
  assert.ok(!flags.includes('## Slop and secrets scan'), flags);
});

test('scanDiff without a tracked list gives the dependency flags and never the lockfile rule', () => {
  const diff = npmAdd('package.json', 'left-pad');
  const expected = scanDiff(diff, '', cfg).findings;
  assert.deepEqual(expected.map((f) => f.rule), ['added-dependency']);
  for (const opts of [undefined, null, {}, { tracked: 'x' }, 5]) assert.deepEqual(scanDiff(diff, '', cfg, opts).findings, expected);
});

test('the dependency rules skip test, ignored and generated paths, and files that are not manifests', () => {
  const tracked = (path: string): string[] => [path, path.replace('package.json', 'package-lock.json')];
  const c = merged(cfg, { slop: { ignorePaths: ['vendor/**'], generated: ['gen/**'] } });
  for (const path of ['test/fixtures/package.json', 'vendor/package.json', 'gen/package.json', 'src/package.json.js', 'bench/cases/x.mjs', 'README.md']) {
    const rules = scanDiff(npmAdd(path, 'left-pad'), '', c, { tracked: tracked(path) }).findings.map((f) => f.rule);
    assert.ok(!rules.includes('added-dependency') && !rules.includes('dependency-without-lockfile'), `${path}: ${rules}`);
  }
});

test('in warn mode the lockfile block does not block; the dependency flags never block', () => {
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  const own = scanDiff(npmAdd('package.json', 'left-pad'), '', warn, { tracked: ['package.json', 'package-lock.json'] });
  assert.deepEqual(own.findings.map((f) => [f.rule, f.severity, f.blocking]), [['added-dependency', 'flag', false], ['dependency-without-lockfile', 'block', false]]);
  assert.equal(own.blocking, false);
  for (const c of [cfg, warn]) {
    const up = scanDiff(npmAdd('a/package.json', 'left-pad'), '', c, { tracked: ['a/package.json', 'package-lock.json'] });
    assert.equal(up.findings.length, 2);
    assert.ok(up.findings.every(isFlag));
  }
});

test('the manifest regexes are in SCAN_PATTERNS, and the dependency rules scan hostile input in linear time', () => {
  for (const name of ['NPM_SECTION', 'NPM_ENTRY', 'CARGO_TABLE', 'TOML_KEY', 'GO_REQUIRE', 'GO_LOCAL_REPLACE', 'REQUIREMENTS_FILE', 'REQUIREMENT', 'POETRY_TABLE', 'PY_ARRAY_ENTRY']) {
    assert.ok(SCAN_PATTERNS.some((p) => p.name === name), name);
  }
  // The tail and the tracked list grow together: size / 10 nested lockfiles plus the root one.
  const trackedAt = (size: number): string[] => [...Array.from({ length: size / 10 }, (_, i) => `src/m${i}/package-lock.json`), 'package-lock.json'];
  const cases: [string, (tail: string) => string[]][] = [
    ['package.json', (tail) => ['  "dependencies": {', `+  "a"${tail}`, `+"${tail}`]],
    ['Cargo.toml', (tail) => [' [dependencies]', `+serde${tail}`, `+[${tail}`]],
    ['go.mod', (tail) => [' require (', `+replace${tail}`, `+require${tail}`, `+github.com/a/b${tail}`]],
    ['requirements.txt', (tail) => [' requests', `+requests${tail}`]],
  ];
  for (const [path, linesOf] of cases) {
    assertLinear(path, (size) => {
      const [diff, tracked] = [hunkOf(path, linesOf(`${' '.repeat(size)}x`)), trackedAt(size)];
      return () => scanDiff(diff, '', cfg, { tracked });
    });
  }
  const deepAt = (size: number): string => hunkOf(`${'a/'.repeat(size / 2)}package.json`, ['+  "dependencies": {', '+    "left-pad": "1"']);
  assertLinear('deep path', (size) => { const [diff, tracked] = [deepAt(size), trackedAt(size)]; return () => lockRule(diff, tracked); });
  const found = lockRule(deepAt(100_000), trackedAt(100_000));
  assert.deepEqual(found.map((f) => [f.severity, f.detail]), [['flag', 'left-pad added; package-lock.json not changed (lockfile in a parent directory)']]);
});
const { paths: _paths, ...HEX_ANYWHERE } = HEX;
const ruleRows = (diff: string, c: Config): [string, string, boolean][] => scanDiff(diff, '', c).findings.map((f) => [f.rule, f.severity, f.blocking]);

test('BUILTIN_RULES holds every rule scanDiff can emit, and slop.rules defaults to none', () => {
  assert.deepEqual(cfg.slop.rules, []);
  assert.equal(MAX_SLOP_RULES, 50);
  assert.ok(Object.isFrozen(BUILTIN_RULES));
  assert.equal(new Set(BUILTIN_RULES).size, BUILTIN_RULES.length);
  const secrets = SCAN_PATTERNS.slice(0, SCAN_PATTERNS.findIndex((p) => p.name === 'PLACEHOLDER')).map((p) => p.name);
  const rows = SCAN_PATTERNS.filter((p) => p.name.includes('#')).map((p) => p.name.split('#')[0] ?? '');
  const others = ['oversized-new-file', 'test-cases-removed', 'assertions-removed', 'swallowed-error', 'snapshot-without-test', 'added-dependency',
    'dependency-without-lockfile', 'deleted-test-file', 'merge-leftover-file', 'diff-too-large', 'threshold-lowered', 'invalid-slop-rule'];
  for (const name of [...secrets, ...rows, ...others]) assert.ok(BUILTIN_RULES.includes(name), name);
  const source = coreSource();
  const literal = [...source.matchAll(/slopFinding\(\{ rule: '([a-z][a-z0-9-]*)'/g)].map((m) => m[1] ?? '');
  assert.ok(literal.length >= 11, `${literal.length} literal rules`);
  for (const name of literal) assert.ok(BUILTIN_RULES.includes(name), name);
});

test('compileSlopRules: the whole value is a list of at most 50 entries', () => {
  for (const v of [undefined, []]) assert.deepEqual(compileSlopRules(v), { rules: [], problems: [] });
  for (const v of [null, 'x', 5, {}]) assert.deepEqual(compileSlopRules(v), { rules: [], problems: [{ index: null, name: null, error: 'slop.rules must be a list' }] });
  const many = (n: number): SlopRule[] => Array.from({ length: n }, (_, i) => ({ ...HEX, name: `r-${i}` }));
  assert.deepEqual(compileSlopRules(many(51)), { rules: [], problems: [{ index: null, name: null, error: 'slop.rules has 51 entries; at most 50' }] });
  const fifty = compileSlopRules(many(50));
  assert.deepEqual([fifty.rules.length, fifty.problems], [50, []]);
});

test('compileSlopRules: each entry fails on its first failed check, with that error', () => {
  const throwing = { ...HEX };
  Object.defineProperty(throwing, 'message', { enumerable: true, get() { throw new Error('boom'); } });
  for (const [entry, error] of [
    [null, 'must be an object'], [[], 'must be an object'], ['no-hex', 'must be an object'],
    [{ ...HEX, serverity: 'flag', flags: 'i' }, 'unknown key "serverity"'], [JSON.parse('{"__proto__":{},"name":"a"}'), 'unknown key "__proto__"'],
    ...['No-Hex', '9-lives', 'no_hex', '', `a${'b'.repeat(64)}`, 7].map((name) => [{ ...HEX, name, severity: 'warn' }, 'name must match ^[a-z][a-z0-9-]{0,63}$']),
    ...['skipped-test', 'invalid-slop-rule', 'threshold-lowered'].map((name) => [{ ...HEX, name }, `name "${name}" is a built-in rule`]),
    ...['warn', 'Block', undefined].map((severity) => [{ ...HEX, severity, message: '' }, 'severity must be "block" or "flag"']),
    ...['  ', undefined, 7].map((message) => [{ ...HEX, message, paths: [] }, 'message must be a non-blank string']),
    ...[[], 'src/**/*.css', [' '], [7]].map((paths) => [{ ...HEX, paths, pattern: '' }, 'paths must be a non-empty list of non-blank strings']),
    ...['', 7, undefined].map((pattern) => [{ ...HEX, pattern }, 'pattern must be a non-empty string']),
    [{ ...HEX, pattern: '(a)\\1' }, 'pattern: the escape \\1 at index 3'], [{ ...HEX, pattern: '.{63}y' }, 'pattern: pattern needs more than 64 steps'],
    [{ ...HEX, pattern: 'a*' }, 'pattern matches an empty line, so it would fire on every line'],
    [{ ...HEX, paths: ['src/**', 'a'.repeat(120)] }, 'paths[1]: pattern needs more than 64 steps'], [throwing, 'could not be read: boom'],
  ]) {
    const name = typeof entry?.name === 'string' ? entry.name : null;
    assert.deepEqual(compileSlopRules([entry]), { rules: [], problems: [{ index: 0, name, error }] }, error);
  }
  const r = compileSlopRules([{ ...HEX, severity: 'x' }, HEX, null, { ...HEX, name: 'b' }]);
  assert.deepEqual(r.problems, [{ index: 0, name: 'no-hex-colour', error: 'severity must be "block" or "flag"' },
    { index: 1, name: 'no-hex-colour', error: 'name "no-hex-colour" is also used by slop.rules[0]' }, { index: 2, name: null, error: 'must be an object' }]);
  assert.deepEqual(r.rules.map((x) => x.name), ['b']);
});

test('a config rule admits paths through its globs, case-sensitively and with \\ read as /', () => {
  const [hexRule, all] = compileSlopRules([HEX, { ...HEX_ANYWHERE, name: 'b' }]).rules;
  assert.ok(hexRule && all);
  const { admits, test: matches, message, severity } = hexRule;
  assert.deepEqual(['src/ui/a.css', 'src\\ui\\a.css', 'SRC/ui/a.css', 'src/ui/a.ts'].map(admits), [true, true, false, false]);
  assert.ok(all.admits('anything/at.all'));
  assert.deepEqual([matches(RED), matches('color: red'), message, severity], [true, false, 'Use a design token', 'block']);
});

test('a config rule fires on an added line of a file it admits', () => {
  const r = scanDiff(diffOf('src/ui/button.css', [RED]), '', withRules([HEX]));
  assert.deepEqual(r.findings, [{ kind: 'slop', rule: 'no-hex-colour', file: 'src/ui/button.css', line: 1, detail: 'Use a design token', severity: 'block', blocking: true }]);
  assert.equal(r.blocking, true);
});

test('a config rule reads no removed, context, ignored or generated line, and no file outside its paths', () => {
  const css = 'src/ui/button.css';
  for (const [diff, c] of [[diffOf('src/ui/button.ts', [RED]), cfg], [changeOf(css, [RED]), cfg], [hunkOf(css, [` ${RED}`, '+x']), cfg],
    [diffOf(css, [RED]), merged(cfg, { slop: { ignorePaths: [css] } })], [diffOf(css, [RED]), merged(cfg, { slop: { generated: [css] } })]] satisfies [string, Config][]) {
    assert.deepEqual(scanDiff(diff, '', withRules([HEX], c)), scanDiff(diff, '', withRules([], c)));
  }
  const quoted = ['diff --git "a/src/\\303\\251.css" "b/src/\\303\\251.css"', '--- "a/src/\\303\\251.css"', '+++ "b/src/\\303\\251.css"', '@@ -1,1 +1,1 @@', `+${RED}`].join('\n');
  for (const [diff, rule, file] of [[diffOf(css, ['/* color: #ff0000; */']), HEX, css], [diffOf('test/a.css', [RED]), { ...HEX, paths: ['**/*.css'] }, 'test/a.css'],
    [diffOf('docs/colours.md', [RED]), HEX_ANYWHERE, 'docs/colours.md'], [quoted, HEX, '"b/src/\\303\\251.css"']] satisfies [string, unknown, string][]) {
    assert.deepEqual(scanDiff(diff, '', withRules([rule])).findings.map((f) => [f.rule, f.file]), [['no-hex-colour', file]], file);
  }
});

test('a config rule obeys its severity and slop.mode, and only adds to the built-in rows', () => {
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  const diff = diffOf('src/ui/button.css', [RED]);
  const r = scanDiff(diff, '', withRules([HEX], warn));
  assert.deepEqual(ruleRows(diff, withRules([HEX], warn)), [['no-hex-colour', 'block', false]]);
  assert.ok(renderFindings({ main: r.findings })[0]?.includes('- warning `no-hex-colour`'));
  for (const c of [cfg, warn]) {
    const flagged = scanDiff(diff, '', withRules([{ ...HEX, severity: 'flag' }], c));
    assert.deepEqual([flagged.findings.map(isFlag), flagged.blocking], [[true], false]);
  }
  const both = diffOf('src/ui/a.css', [`${RED} ${suppressionLines['lint-suppression']}`]);
  assert.deepEqual(ruleRows(both, withRules([HEX, { ...HEX, name: 'second', severity: 'flag' }])).map(([rule]) => rule), ['lint-suppression', 'no-hex-colour', 'second']);
});

test('invalid-slop-rule blocks in every mode, first, and beside a valid rule that fires', () => {
  const rules = [{ ...HEX, severity: 'x' }, null, { ...HEX, name: 'ok' }];
  for (const mode of ['fail', 'warn']) {
    const r = scanDiff(diffOf('src/ui/button.css', [RED]), '', withRules(rules, merged(cfg, { slop: { mode } })));
    assert.deepEqual(r.findings.slice(0, 2), [
      { kind: 'slop', rule: 'invalid-slop-rule', detail: 'slop.rules[0] ("no-hex-colour"): severity must be "block" or "flag"', severity: 'block', blocking: true },
      { kind: 'slop', rule: 'invalid-slop-rule', detail: 'slop.rules[1]: must be an object', severity: 'block', blocking: true }]);
    assert.deepEqual(r.findings.slice(2).map((f) => f.rule), ['ok']);
  }
  assert.equal(scanDiff('', '', withRules('x')).findings[0]?.detail, 'slop.rules: slop.rules must be a list');
  const long = scanDiff('', '', withRules([{ ...HEX, name: `a${'b'.repeat(80)}` }])).findings[0]?.detail;
  assert.equal(long, `slop.rules[0] (${JSON.stringify(`a${'b'.repeat(80)}`).slice(0, 66)}): name must match ^[a-z][a-z0-9-]{0,63}$`);
});

test('scanDiff never throws on a bad slop.rules value and reports each one', () => {
  for (const rules of [null, 'x', [null], [{}], [[]], [{ ...HEX, pattern: '('.repeat(100_000) }], [{ ...HEX, extra: 1 }], [{ ...HEX, pattern: '(a)\\1' }]]) {
    const r = scanDiff(diffOf('src/ui/button.css', [RED]), '', withRules(rules));
    assert.ok(r.findings.some((f) => f.rule === 'invalid-slop-rule' && f.blocking), JSON.stringify(rules).slice(0, 40));
  }
});

test('with no slop.rules key, the existing fixtures scan as with rules: []', () => {
  const { rules: _rules, ...slop } = cfg.slop;
  const without = { ...cfg, slop };
  const diffs = [...Object.values(suppressionLines).map((l) => diffOf('src/b.js', [l])), ...Object.values(FLAG_FIXTURES), npmAdd('package.json', 'left-pad')];
  // A config with no slop.rules key is refused by Config, so this call is unchecked.
  for (const diff of diffs) assert.deepEqual(untyped(scanDiff, diff, 'A\tx.orig', without, { tracked: ['package-lock.json'] }), scanDiff(diff, 'A\tx.orig', cfg, { tracked: ['package-lock.json'] }));
});

test('config rules scan hostile lines and deep paths in linear time', () => {
  const tails = { 12_500: hostileTails(12_500), 100_000: HOSTILE_TAILS };
  // Tail k at a size assertLinear runs, read from the table above.
  const tailAt = (size: number, k: number): string => {
    const t = lookup(tails, String(size))?.[k];
    assert.ok(t !== undefined, `tail ${k} at size ${size}`);
    return t;
  };
  for (const pattern of [...CATASTROPHIC, ...CAP_SHAPES]) {
    const c = withRules([{ name: 'hostile', pattern, message: 'm', severity: 'flag' }]);
    for (let k = 0; k < HOSTILE_TAILS.length; k++) {
      assertLinear(`${pattern} on tail ${k}`, (size) => { const diff = diffOf('src/h.js', [tailAt(size, k)]); return () => scanDiff(diff, '', c); });
    }
  }
  const deep = withRules([{ name: 'deep', pattern: 'x', paths: ['**/**/**/*.css'], message: 'm', severity: 'flag' }]);
  const deepAt = (size: number): string => diffOf(`${'a/'.repeat(size / 2)}x.css`, ['x']);
  assertLinear('deep path', (size) => { const diff = deepAt(size); return () => scanDiff(diff, '', deep); });
  assert.deepEqual(scanDiff(deepAt(100_000), '', deep).findings.map((f) => f.rule), ['deep']);
});

// ---------------------------------------------------------------- commit attribution (#105)

const attrLF = String.fromCharCode(10);
const [attrUS, attrRS, attrNUL] = [31, 30, 0].map((c) => String.fromCharCode(c));
const attrA = { sha: 'a'.repeat(40), subject: 'a', jobs: ['105-x'], stages: ['build'] };
const attrB = { sha: 'b'.repeat(40), subject: 'b', jobs: [], stages: ['build'] };
const attrC = { sha: 'c'.repeat(40), subject: 'c', jobs: ['99-other'], stages: ['deploy'] };
const attrD = { sha: 'd'.repeat(40), subject: 'd', jobs: ['105-x', '105-x'], stages: ['build', 'nope'] };
const attrE = { sha: 'e'.repeat(40), subject: 'e', jobs: ['105-x'], stages: ['build', 'build'] };
const attrEmpty = (jobId = '') => ({ pass: true, jobId, checked: 0, missing: [], foreign: [], badStage: [], exempt: [] });
const attrAC4 = () => decideAttribution({ jobId: '105-x', commits: [attrA, attrB, attrC, attrD, attrE] });

test('commitTrailers writes the two trailer lines and throws on a bad job id or stage (#105 AC1)', () => {
  assert.equal(TRAILER_JOB, 'Factory-Job');
  assert.equal(TRAILER_STAGE, 'Factory-Stage');
  assert.equal(commitTrailers('105-x', 'build'), `Factory-Job: 105-x${attrLF}Factory-Stage: build`);
  for (const jobId of [undefined, null, 5, '', `105${attrLF}x`, `105${String.fromCharCode(13)}`, `a${String.fromCharCode(0x2028)}b`]) {
    assert.throws(() => commitTrailers(jobId, 'build'), Error, String(jobId));
  }
  for (const stage of ['deploy', 'Build', undefined, null]) assert.throws(() => commitTrailers('105-x', stage), Error, String(stage));
  // The global regex is never left mid-search: the same call answers the same twice.
  assert.equal(commitTrailers('105-x', 'gate'), commitTrailers('105-x', 'gate'));
});

test('withTrailers puts the trailers in the last paragraph after the trimmed message (#105 AC2)', () => {
  assert.equal(withTrailers(`Merge main into factory/105-x${attrLF}${attrLF}`, '105-x', 'gate'), `Merge main into factory/105-x${attrLF}${attrLF}Factory-Job: 105-x${attrLF}Factory-Stage: gate`);
  assert.throws(() => withTrailers('m', '', 'gate'));
  assert.throws(() => withTrailers('m', '105-x', 'deploy'));
});

test('commitRecords splits git log -z output, and a record of other than five fields keeps no trailer values (#105 AC3)', () => {
  assert.equal(COMMIT_LOG_FORMAT, '%H%x1f%s%x1f%(trailers:key=Factory-Job,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Factory-Stage,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Co-authored-by,valueonly,unfold,separator=%x1e)');
  const text = ['a1', 'one', `105-x${attrRS}105-x`, 'build', 'X <x@y>'].join(attrUS) + attrNUL
    + ['b2', 'two'].join(attrUS) + attrNUL
    + ['c3', 'x', '105-x', 'build', '', ''].join(attrUS) + attrNUL + attrNUL;
  assert.deepEqual(commitRecords(text), [
    { sha: 'a1', subject: 'one', jobs: ['105-x', '105-x'], stages: ['build'], coAuthors: ['X <x@y>'] },
    { sha: 'b2', subject: 'two', jobs: [], stages: [], coAuthors: [] },
    { sha: 'c3', subject: 'x', jobs: [], stages: [], coAuthors: [] },
  ]);
  assert.deepEqual(commitRecords('only'), [{ sha: 'only', subject: '', jobs: [], stages: [], coAuthors: [] }]);
  for (const v of ['', null, [null], undefined, 5, {}]) assert.deepEqual(commitRecords(v), [], JSON.stringify(v));
});

test('decideAttribution classifies each commit as missing, foreign, badStage or passing, first rule wins (#105 AC4)', () => {
  assert.deepEqual(attrAC4(), {
    pass: false, jobId: '105-x', checked: 5,
    missing: [{ sha: 'b'.repeat(40), subject: 'b' }],
    foreign: [{ sha: 'c'.repeat(40), subject: 'c', jobs: ['99-other'] }],
    badStage: [{ sha: 'd'.repeat(40), subject: 'd', stages: ['nope'] }],
    exempt: [],
  });
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [attrA, attrE] }), { ...attrEmpty('105-x'), checked: 2 });
  // A job id is exact and case-sensitive; only the differing values are listed, repeats kept.
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [{ ...attrA, jobs: ['105-X', '105-x', '105-X'] }] }).foreign, [{ sha: 'a'.repeat(40), subject: 'a', jobs: ['105-X', '105-X'] }]);
});

test('decideAttribution never throws for JSON values and reads only what counts (#105 AC5)', () => {
  assert.deepEqual(decideAttribution(null), attrEmpty());
  assert.deepEqual(decideAttribution([null]), attrEmpty());
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [null, 'x', { sha: 5 }, [1]], exempt: null }), attrEmpty('105-x'));
  const noJob = decideAttribution({ jobId: '', commits: [attrA] });
  assert.deepEqual(noJob.foreign, [{ sha: 'a'.repeat(40), subject: 'a', jobs: ['105-x'] }]);
  assert.equal(noJob.pass, false);
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [], exempt: [attrB] }), { ...attrEmpty('105-x'), exempt: [{ sha: 'b'.repeat(40), subject: 'b' }] });
  for (const v of [undefined, 0, 'x', true, [], {}, { jobId: 5, commits: {}, exempt: 'x' }, { commits: [{ sha: 'a', subject: 7, jobs: [1, null], stages: 'build' }] }]) {
    assert.doesNotThrow(() => decideAttribution(v), JSON.stringify(v));
  }
  assert.deepEqual(decideAttribution({ jobId: 'j', commits: [{ sha: 'a', subject: 7, jobs: [1, 'j'], stages: [null, 'gate'] }] }), { ...attrEmpty('j'), checked: 1 });
});

test('renderAttribution writes the Commit attribution section (#105 AC6)', () => {
  const result = { ...attrAC4(), exempt: [{ sha: 'f'.repeat(40), subject: `a${attrLF}b` }] };
  assert.equal(renderAttribution(result), [
    '## Commit attribution',
    '',
    'Checked 5 commit(s) the job added for `Factory-Job: 105-x` and a `Factory-Stage` that names a factory stage: 3 failed, 1 exempt.',
    '',
    'Failed:',
    '- `bbbbbbb` b: no Factory-Job or no Factory-Stage trailer',
    '- `ccccccc` c: Factory-Job 99-other is not this job',
    '- `ddddddd` d: Factory-Stage nope is not a factory stage',
    '',
    "Exempt (reachable from `attribution.exemptHead`: on the branch before this job's trailers were checked, or before a head the factory adopted after review):",
    '- `fffffff` a b',
  ].join(attrLF));
  const clean = 'Checked 0 commit(s) the job added for `Factory-Job: 105-x` and a `Factory-Stage` that names a factory stage: 0 failed, 0 exempt.';
  assert.equal(renderAttribution(attrEmpty('105-x')), ['## Commit attribution', '', clean].join(attrLF));
  const many = renderAttribution({ jobId: '105-x', checked: 25, missing: Array.from({ length: 25 }, (_, i) => ({ sha: String(i).padStart(40, '0'), subject: '' })) }).split(attrLF);
  assert.equal(many.filter((l) => l.endsWith('(no subject): no Factory-Job or no Factory-Stage trailer')).length, 20);
  assert.equal(many.at(-1), '- and 5 more');
  assert.equal(renderAttribution(null), '');
  assert.equal(renderAttribution([null]), '');
  for (const v of [undefined, 1, 'x', {}, { checked: -1, missing: [null, 1, { sha: 5, subject: null }], foreign: [{ jobs: [null] }], badStage: 'x', exempt: {} }]) {
    assert.doesNotThrow(() => renderAttribution(v), JSON.stringify(v));
  }
  assert.ok(renderAttribution({ checked: -1, jobId: `a${attrLF}b` }).includes('Checked 0 commit(s) the job added for `Factory-Job: a b`'));
});

test('mergeMessage lists the subjects, then the trailers and each distinct co-author (#105 AC7)', () => {
  const commits = [{ subject: 'one', coAuthors: ['X <x@y>'] }, { subject: 'two', coAuthors: ['X <x@y>', 'Y <y@z>'] }];
  assert.equal(mergeMessage({ jobId: '105-x', commits }), ['* one', '* two', '', 'Factory-Job: 105-x', 'Factory-Stage: approve', 'Co-authored-by: X <x@y>', 'Co-authored-by: Y <y@z>'].join(attrLF));
  assert.equal(mergeMessage({ jobId: '105-x', commits: [] }), `Factory-Job: 105-x${attrLF}Factory-Stage: approve`);
  assert.equal(mergeMessage({ jobId: '105-x', commits: [null, { subject: `a${attrLF}b`, coAuthors: [5, `c${attrLF}d`] }, { subject: 3 }] }), ['* a b', '* ', '', 'Factory-Job: 105-x', 'Factory-Stage: approve', 'Co-authored-by: c d'].join(attrLF));
  for (const v of [null, {}, { jobId: '' }, { commits }]) assert.throws(() => mergeMessage(v), Error, JSON.stringify(v));
});

test('failureSignature adds one part per attribution sha (#105 AC9)', () => {
  assert.deepEqual(failureSignature({ attribution: ['abc'] }).parts, ['attribution abc']);
  assert.deepEqual(failureSignature({ attribution: ['abc', 5, 'def'] }).parts, ['attribution abc', 'attribution def']);
  assert.deepEqual(failureSignature({ attribution: 'abc' }).parts, []);
  assert.equal(failureSignature({ attribution: ['b', 'a'] }).signature, failureSignature({ attribution: ['a', 'b'] }).signature);
  assert.notEqual(failureSignature({ attribution: ['a'] }).signature, failureSignature({ attribution: ['b'] }).signature);
});

// The regression check (#109): regressionPlan, decideRegressionTest and the stall brake's regression part. One block, so
// its fixtures add no top-level name (LF, CR and TAB are already top-level names in this file).
{
  const TAB = String.fromCharCode(9);
  const LF = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  const BS = String.fromCharCode(92);
  const row = (...fields: string[]): string => fields.join(TAB);
  // RG_BUG and RG_CFG: a bug job, and main's config with the command set.
  const RG_BUG = { type: 'bug' };
  const RG_CFG = merged(DEFAULT_CONFIG, { regression: { cmd: 'node --test {files}' } });
  // RG_NS: every status git prints, in an order that is not sorted.
  const RG_NS = [
    row('M', 'src/add.js'),
    row('A', 'test/zeta.test.js'),
    row('M', 'test/alpha.test.js'),
    row('R087', 'test/old.test.js', 'test/renamed.test.js'),
    row('C100', 'test/source.test.js', 'test/copy.test.js'),
    row('D', 'test/gone.test.js'),
    row('T', 'test/link.test.js'),
    row('A', 'test/__snapshots__/a.test.js.snap'),
    row('A', 'test/data.lock'),
    row('A', 'test/zeta.test.js'),
  ].join(LF);
  const withRegression = (regression: unknown): Config => merged(DEFAULT_CONFIG, { regression });
  const ruleOf = (input: unknown, cfg: unknown): string => regressionPlan(input, cfg).rule;
  const none = (rule: string): { rule: string; files: string[]; cmd: null } => ({ rule, files: [], cmd: null });

  test('regression check: DEFAULT_CONFIG.regression is off, right after checks (#109 AC1)', () => {
    assert.deepEqual(DEFAULT_CONFIG.regression, { cmd: null, paths: null });
    const keys = Object.keys(DEFAULT_CONFIG);
    assert.equal(keys[keys.indexOf('checks') + 1], 'regression');
  });

  test('regression check: regressionPlan reads its rules in order (#109 AC2)', () => {
    const input = { ...RG_BUG, nameStatus: RG_NS };
    assert.deepEqual(regressionPlan({ type: 'feature' }, withRegression({ cmd: 7 })), none('not-bug'));
    assert.equal(ruleOf({ type: 'chore', nameStatus: RG_NS }, RG_CFG), 'not-bug');
    assert.deepEqual(regressionPlan(input, withRegression({ cmd: null, paths: 'x' })), none('not-configured'));
    assert.deepEqual(regressionPlan(input, DEFAULT_CONFIG), none('not-configured'));
    assert.equal(ruleOf(input, { ...DEFAULT_CONFIG, regression: undefined }), 'not-configured');
    assert.equal(ruleOf(input, { ...DEFAULT_CONFIG, regression: null }), 'not-configured');
    assert.equal(ruleOf(input, withRegression({ cmd: undefined })), 'not-configured');
    const invalid = ['node --test {files}', { cmd: '  ' }, { cmd: 'a {files} {files}' }, { cmd: 'node --test {files}', paths: [] },
      { cmd: 'node --test {files}', paths: ['', 'x'] }, { cmd: 7 }, [{ cmd: 'node --test {files}' }], { cmd: 'node --test {files}', paths: 'test/*.js' },
      { cmd: 'node --test {files}', paths: [3] }];
    for (const regression of invalid) assert.deepEqual(regressionPlan(input, withRegression(regression)), none('config-invalid'), JSON.stringify(regression));
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('M', 'src/add.js') }, RG_CFG), 'no-test');
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', 'test/a b.test.js') }, RG_CFG), 'unsafe-path');
    assert.equal(ruleOf(input, RG_CFG), 'run');
    // A command with no {files} runs the whole suite as it is (#467).
    assert.deepEqual(regressionPlan(input, withRegression({ cmd: 'node --test' })), { rule: 'run', files: ['test/alpha.test.js', 'test/copy.test.js', 'test/renamed.test.js', 'test/zeta.test.js'], cmd: 'node --test', mode: 'suite' });
    // The slop globs come from cfg.slop: a value that is not a list counts as [], and entries that are not strings are skipped.
    const slopCfg = (slop: unknown): unknown => ({ regression: { cmd: 'x {files}' }, slop });
    const one = { ...RG_BUG, nameStatus: row('A', 'test/a.test.js') };
    assert.equal(ruleOf(one, slopCfg({ testPaths: 'test/**' })), 'no-test');
    assert.deepEqual(regressionPlan(one, slopCfg({ testPaths: [7, 'test/**'], generated: 'x' })).files, ['test/a.test.js']);
    assert.equal(ruleOf(one, slopCfg(null)), 'no-test');
  });

  test('regression check: the picked paths are the new sides of the test files, sorted once each (#109 AC3)', () => {
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: RG_NS }, RG_CFG), {
      rule: 'run',
      files: ['test/alpha.test.js', 'test/copy.test.js', 'test/renamed.test.js', 'test/zeta.test.js'],
      cmd: 'node --test test/alpha.test.js test/copy.test.js test/renamed.test.js test/zeta.test.js',
      mode: 'files',
    });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: RG_NS }, withRegression({ cmd: 'node --test {files}', paths: ['test/z*.js'] })).files, ['test/zeta.test.js']);
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: row('M', 'test/a.test.js') + CR + LF + row('A', 'test/b.test.js') }, RG_CFG).files, ['test/a.test.js', 'test/b.test.js']);
    for (const nameStatus of [row('M', 'src/add.js'), '', null, [null]]) assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus }, RG_CFG), none('no-test'), String(nameStatus));
    // 0, 1 and 2 rows: the empty case, the separator and the order.
    const template = withRegression({ cmd: 'run {files} --x' });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: '' }, template), none('no-test'));
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: row('A', 'test/b.test.js') }, template), { rule: 'run', files: ['test/b.test.js'], cmd: 'run test/b.test.js --x', mode: 'files' });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: [row('A', 'test/b.test.js'), row('A', 'test/a.test.js')].join(LF) }, template),
      { rule: 'run', files: ['test/a.test.js', 'test/b.test.js'], cmd: 'run test/a.test.js test/b.test.js --x', mode: 'files' });
    // A row without its path field, an empty status and an empty quoted path are skipped; a carriage return inside a row stays.
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: ['A', row('', 'test/a.test.js'), row('R100', 'test/a.test.js'), row('A', '""')].join(LF) }, RG_CFG), 'no-test');
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: row('A', 'test/a.test.js' + CR + CR) }, RG_CFG), { rule: 'unsafe-path', files: ['test/a.test.js' + CR], cmd: null });
  });

  test('regression check: a picked path outside the safe set gives unsafe-path, naming only those paths (#109 AC4)', () => {
    const nameStatus = [
      row('A', 'test/my file.test.js'),
      row('A', '"test/' + BS + '303' + BS + '251.test.js"'),
      row('A', 'test/-x.test.js'),
      row('A', 'test/a' + String.fromCharCode(160) + '.test.js'),
      row('A', 'test/a.test.js' + CR + 'x'),
      row('A', 'test/ok.test.js'),
    ].join(LF);
    const unsafe = ['test/my file.test.js', 'test/' + String.fromCharCode(233) + '.test.js', 'test/-x.test.js', 'test/a' + String.fromCharCode(160) + '.test.js', 'test/a.test.js' + CR + 'x'];
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus }, RG_CFG), { rule: 'unsafe-path', files: unsafe.sort(), cmd: null });
    assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', 'test/ok.test.js') }, RG_CFG), 'run');
    const any = withRegression({ cmd: 'x {files}', paths: ['**'] });
    for (const path of ['test//a.test.js', 'test/./a.test.js', 'test/../a.test.js', '/test/a.test.js', 'test/a.test.js/', 'test/a$b.test.js']) {
      assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', path) }, any), 'unsafe-path', path);
    }
    for (const path of ['test/.hidden/a_b-c.test.js', 'Test/A9.test.js', 'test/a-.test.js', 'test/...']) assert.equal(ruleOf({ ...RG_BUG, nameStatus: row('A', path) }, any), 'run', path);
  });

  test('regression check: regressionPlan never throws, and grows linearly on branch text (#109 AC5)', () => {
    assert.deepEqual(regressionPlan(null, RG_CFG), none('not-bug'));
    assert.deepEqual(regressionPlan([null], RG_CFG), none('not-bug'));
    assert.deepEqual(regressionPlan(RG_BUG, null), none('not-configured'));
    assert.deepEqual(regressionPlan(RG_BUG, [null]), none('not-configured'));
    assert.deepEqual(regressionPlan(Symbol('x'), RG_CFG), none('not-bug'));
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: Symbol('x') }, RG_CFG), none('no-test'));
    const throwingType = Object.defineProperty({}, 'type', { get() { throw new Error('x'); } });
    assert.deepEqual(regressionPlan(throwingType, RG_CFG), none('config-invalid'));
    const throwingCfg = Object.defineProperty({}, 'regression', { get() { throw new Error('x'); } });
    assert.deepEqual(regressionPlan({ ...RG_BUG, nameStatus: RG_NS }, throwingCfg), none('config-invalid'));
    const linear = (label: string, make: (n: number) => string): void => assertLinear(`regressionPlan: ${label}`, (n) => { const input = { ...RG_BUG, nameStatus: make(n) }; return () => regressionPlan(input, RG_CFG); });
    linear('n rows', (n) => Array.from({ length: n }, (_, i) => row('A', 'test/t' + i + '.test.js')).join(LF));
    linear("one row of 'a/' n times", (n) => row('A', 'a/'.repeat(n)));
    linear('one quoted row of n octal escapes', (n) => row('A', '"' + (BS + '303').repeat(n) + '"'));
  });

  const RUN_PLAN = { rule: 'run', files: ['test/add.test.js', 'test/other.test.js'], cmd: 'node --test test/add.test.js test/other.test.js' };
  const decide = (over: Record<string, unknown>): RegressionVerdict => decideRegressionTest({ plan: RUN_PLAN, branch: { code: 0, out: '' }, base: { code: 0, out: '' }, baseRef: 'main', baseSha: 'abcdef1234567890', ...over });
  const planOnly = (rule: string, files: string[] = []): RegressionVerdict => decideRegressionTest({ plan: { rule, files, cmd: null }, branch: null, base: null });
  const NO_TEST = 'Regression check (no-test): this is a bug job, but the branch adds or changes no test file. Add a test that fails without the fix and passes with it.';

  test('regression check: decideRegressionTest reads the plan, then the branch run, the setup and the base run (#109 AC6)', () => {
    const rule = (over: Record<string, unknown>): string => decide(over).rule;
    assert.equal(rule({ branch: { code: 1 }, base: { code: 1 } }), 'fails-on-branch');
    assert.equal(rule({ branch: { code: 0 }, base: { setupFailed: { cmd: 'npm ci', code: 2 }, code: 0 } }), 'base-setup-failed');
    assert.equal(rule({ branch: { code: 0 }, base: { code: 0 } }), 'passes-on-base');
    assert.equal(rule({ branch: { code: 0 }, base: { code: 1 } }), 'reproduced');
    assert.equal(rule({ branch: { code: 0 }, base: null }), 'passes-on-base');
    for (const branch of [null, {}, { code: '0' }]) assert.equal(rule({ branch, base: { code: 1 } }), 'fails-on-branch', JSON.stringify(branch));
    assert.equal(rule({ branch: { code: 1 }, base: { setupFailed: { cmd: 'npm ci', code: 2 } } }), 'fails-on-branch');
    for (const code of [1.5, '1', null]) assert.equal(rule({ base: { code } }), 'passes-on-base', String(code));
    assert.equal(rule({ base: { setupFailed: [null], code: 1 } }), 'reproduced');
    assert.deepEqual(['not-configured', 'config-invalid', 'no-test', 'unsafe-path'].map((r) => planOnly(r).pass), [true, true, false, false]);
    assert.deepEqual(planOnly('not-bug'), { pass: true, rule: 'not-bug', reason: null, section: null });
    // A plan that is not run decides alone, whatever the runs say.
    assert.equal(decideRegressionTest({ plan: { rule: 'no-test', files: [], cmd: null }, branch: { code: 0 }, base: { code: 1 } }).rule, 'no-test');
    const failing: [Record<string, unknown>, boolean][] = [[{ branch: { code: 1 } }, true], [{ base: { setupFailed: { cmd: 'x', code: 1 } } }, false], [{ base: { code: 0 } }, true], [{ base: { code: 1 } }, false]];
    for (const [over, fails] of failing) assert.equal(decide(over).pass, !fails, JSON.stringify(over));
  });

  test('regression check: the four reasons, and none when the check passes (#109 AC7)', () => {
    assert.equal(planOnly('no-test').reason, NO_TEST);
    assert.equal(planOnly('unsafe-path', ['test/a b.js', 'test/-x.js']).reason,
      'Regression check (unsafe-path): the gate cannot pass `test/a b.js`, `test/-x.js` to a shell command on every system. Rename each so that every part of its path is non-empty, holds only ASCII letters, digits, ".", "_" and "-", does not start with "-", and is not "." or "..".');
    assert.equal(decide({ branch: { code: 2 } }).reason,
      'Regression check (fails-on-branch): the regression test files (`test/add.test.js`, `test/other.test.js`) fail on the branch: `node --test test/add.test.js test/other.test.js` exited with code 2. Make them pass with the fix. If the command cannot run these files, a human must fix `regression` in factory/factory.config.json on the base branch.');
    assert.ok(decide({ branch: null, plan: { ...RUN_PLAN, cmd: 7 } }).reason?.includes('fail on the branch: `?` exited with code ?.'));
    assert.equal(decide({}).reason,
      'Regression check (passes-on-base): the regression test files (`test/add.test.js`, `test/other.test.js`) pass on main at abcdef1 with the fix left out, so they do not reproduce the bug. Change them so that at least one test fails without the fix and passes with it.');
    assert.ok(decide({ baseRef: '', baseSha: null }).reason?.includes('pass on the base at an unknown commit with the fix left out'));
    for (const over of [{ base: { code: 1 } }, { base: { setupFailed: { cmd: 'x', code: 1 } } }]) assert.equal(decide(over).reason, null);
    for (const r of ['not-configured', 'config-invalid']) assert.equal(planOnly(r).reason, null);
  });

  test('regression check: the gate file section (#109 AC8)', () => {
    assert.equal(decide({}).section, [
      '## Regression test',
      '',
      'FAIL: Regression check (passes-on-base): the regression test files (`test/add.test.js`, `test/other.test.js`) pass on main at abcdef1 with the fix left out, so they do not reproduce the bug. Change them so that at least one test fails without the fix and passes with it.',
      '',
      '- Files: `test/add.test.js`, `test/other.test.js`',
      '- Command: `node --test test/add.test.js test/other.test.js`',
      '- On the branch: exit code 0',
      '- On main at abcdef1: exit code 0',
    ].join(LF));
    assert.equal(planOnly('no-test').section, '## Regression test' + LF + LF + 'FAIL: ' + NO_TEST);
    const head = ['- Files: `test/add.test.js`, `test/other.test.js`', '- Command: `node --test test/add.test.js test/other.test.js`', '- On the branch: exit code 0'];
    const lines = (over: Record<string, unknown>): string[] | undefined => decide(over).section?.split(LF).slice(2);
    assert.deepEqual(lines({ base: { code: 1 } }), ['PASS: the regression test files fail on the base code and pass on the branch.', '', ...head, '- On main at abcdef1: exit code 1', '- Judged by exit code: the per-test results of the two runs could not both be read.']);
    assert.deepEqual(lines({ branch: { code: 1 }, base: null })?.slice(-1), ['- On the branch: exit code 1']);
    assert.deepEqual(lines({ base: { setupFailed: { cmd: 'npm ci', code: 2 } } }),
      ['WARNING: this is a bug job, but the regression check did not finish: a setup command failed on the base code, so the test files were not run there.', '', ...head, '- On main at abcdef1: setup `npm ci` exit code 2']);
    assert.ok(decide({ base: { setupFailed: { cmd: 7 } } }).section?.endsWith('- On main at abcdef1: setup `?` exit code ?'));
    assert.equal(planOnly('not-configured').section, '## Regression test' + LF + LF + 'WARNING: this is a bug job, but the regression check did not run: `regression.cmd` is not set in factory/factory.config.json on the base branch. Set it to a command that runs only the test files put in place of `{files}`, such as `node --test {files}`, or to the project\'s whole test command (`dotnet test`, `mvn test`, `go test -json ./...`), which then runs on the base code with the branch\'s test files laid over it.');
    assert.equal(planOnly('config-invalid').section, '## Regression test' + LF + LF + 'WARNING: this is a bug job, but the regression check did not run: `regression` in factory/factory.config.json on the base branch is not valid. `regression.cmd` must be null or a non-blank string holding `{files}` at most once, `regression.paths` null or a non-empty list of non-empty strings, and `regression.results` null or a relative path inside the checkout, or a list of 1 to 20 of them.');
    assert.deepEqual(planOnly('unsafe-path', ['test/a b.js']).section?.split(LF).slice(-1), ['- Files: `test/a b.js`']);
  });

  test('regression check: no line break from a file, the command, the base or the setup reaches a reason or a section (#109 AC9)', () => {
    const plan = { rule: 'run', files: ['a.test.js' + LF + 'b'], cmd: 'node --test a.test.js' + LF + 'rm -rf x' };
    const failed = decideRegressionTest({ plan, branch: { code: 1 }, base: null, baseRef: 'ma' + LF + 'in', baseSha: 'abc' });
    assert.ok(failed.reason !== null && failed.section !== null);
    assert.ok(failed.reason.includes('node --test a.test.js rm -rf x'));
    assert.ok(failed.section.includes('node --test a.test.js rm -rf x'));
    assert.ok(failed.reason.includes('`a.test.js b`'));
    assert.ok(!failed.reason.includes(LF));
    const onBase = decideRegressionTest({ plan, branch: { code: 0 }, base: { code: 0 }, baseRef: 'ma' + LF + 'in', baseSha: 'abc' + CR + 'def123' });
    assert.ok(onBase.reason !== null);
    assert.ok(onBase.reason.includes('pass on ma in at abc def with'));
    assert.ok(!onBase.reason.includes(LF));
    const setup = decideRegressionTest({ plan, branch: { code: 0 }, base: { setupFailed: { cmd: 'npm' + LF + 'ci', code: 1 } }, baseRef: 'main', baseSha: 'abc' });
    assert.ok(setup.section !== null);
    assert.ok(setup.section.endsWith('setup `npm ci` exit code 1'));
  });

  test('regression check: decideRegressionTest never throws, and treats what the gate never builds as not-bug (#109 AC10)', () => {
    const notBug = { pass: true, rule: 'not-bug', reason: null, section: null };
    const throwingPlan = Object.defineProperty({}, 'plan', { get() { throw new Error('x'); } });
    const inputs = [null, [null], { plan: null }, { plan: [null] }, { plan: { rule: 'other' } }, Symbol('x'), throwingPlan, undefined, { plan: { rule: 'toString' } }];
    inputs.forEach((input, i) => assert.deepEqual(decideRegressionTest(input), notBug, `input ${i}`));
  });

  test('regression check: a failing rule and its files join the stall signature (#109 AC11)', () => {
    assert.deepEqual(failureSignature({ regression: { rule: 'passes-on-base', files: ['test/a.test.js', 'test/b.test.js'] } }).parts, ['regression passes-on-base: test/a.test.js test/b.test.js']);
    assert.deepEqual(failureSignature({ regression: { rule: 'no-test', files: [] } }).parts, ['regression no-test']);
    assert.deepEqual(failureSignature({ regression: { rule: 'unsafe-path', files: [7, 'test/a b.js'] } }).parts, ['regression unsafe-path: test/a b.js']);
    assert.deepEqual(failureSignature({ regression: { rule: 'fails-on-branch' } }).parts, ['regression fails-on-branch']);
    for (const regression of [{ rule: 'reproduced', files: ['x'] }, null, [null], { rule: 'base-setup-failed' }, 'passes-on-base']) {
      assert.deepEqual(failureSignature({ regression }).parts, [], JSON.stringify(regression));
    }
    assert.deepEqual(failureSignature(null), { signature: '', parts: [] });
    assert.deepEqual(failureSignature([null]), { signature: '', parts: [] });
    const sig = (files: unknown): string => failureSignature({ regression: { rule: 'passes-on-base', files } }).signature;
    assert.equal(sig(['test/a.test.js']), sig(['test/a.test.js']));
    assert.notEqual(sig(['test/a.test.js']), sig(['test/b.test.js']));
  });

  test('regression check: the bug playbook tells the builder what the gate runs (#109 AC24)', () => {
    assert.ok(DEFAULT_CONFIG.playbooks.bug.approach.includes('The failing test stays as the regression test. The gate runs the test files you add or change on the base code, where they must fail, and on the branch, where they must pass.'));
  });
}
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
