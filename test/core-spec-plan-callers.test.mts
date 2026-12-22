// Tests of the Plan callers rule, in factory/lib/core/spec/plan-callers.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  callerSourcePaths,
  missingBoundaryProbes,
  missingIoTrace,
  missingProbesBeyond,
  planCallers,
  ruleAnchors,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { MakeWork } from './hostile-inputs.mts';
import type { PlanCaller } from '../factory/lib/core/spec/index.mts';
import { untyped } from './untyped.mts';
import {
  BOM,
  callers,
  coreSources,
  md,
  rules,
} from './core-shared.mts';
import { NO_SECTION, first } from './core-spec-fixtures.mts';

// ---------------------------------------------------------------- Plan callers (#221)
// Fixtures from the spec of job 221. Characters a file write could mangle are built at runtime (lesson L37).

const PCR = String.fromCharCode(13);
const PLF = String.fromCharCode(10);
const PTAB = String.fromCharCode(9);
const PBSL = String.fromCharCode(92);
const PNBSP = String.fromCharCode(160);
const PC = { probes: { anchors: ['decideSkip'] } };
const TC = { probes: { traceAnchors: ['pushStep'] } };
const STEP_H = '1. Change `skipHelper` in `src/rules.mjs`.';
// SPEC_H with its Plan step replaced by `lines`.
const planOf = (...lines: string[]): string => md('# Spec: skip faster', '', '## Plan', '', ...lines, '');
const SPEC_H = planOf(STEP_H);
const SPEC_HP = md(SPEC_H, '## Boundary probes', '', '- S1: `skip <job>`', '', '| Probe | Input | Expected |', '|---|---|---|',
  '| S1 missing | no line | pass |', '| S1 twice | two lines | hold |', '| S1 stray | other text | pass |', '| job any | the line skip a | hold |', '');
const SRC_H = md("const skipHelper = (job) => job.risk === 'low';", '', 'export function decideSkip(job) {', '  return skipHelper(job);', '}', '',
  'function unrelated(job) {', '  return skipHelper(job);', '}', '');
const SRC = { path: 'src/rules.mjs', text: SRC_H };
const VIA = [{ anchor: 'decideSkip', calls: ['skipHelper'], path: 'src/rules.mjs' }];
const SPEC_N = md('# Spec: name a rule', '', '## Plan', '', '1. Tidy the docs.', '', '## Assumptions', '', '- `decideSkip` is unchanged.', '');
const SPEC_T = md('# Spec: push faster', '', '## Plan', '', '1. Change `pushHelper` in `src/flow.mjs`.', '');
const SRC_T = md('function pushHelper(job) {', '  return job.branch;', '}', '', 'export function pushStep(job) {', '  return pushHelper(job);', '}', '');
// SRC_H with its lines edited by `edit`, which gets the array of lines.
const srcWith = (edit: (lines: string[]) => void): string => { const lines = SRC_H.split(PLF); edit(lines); return lines.join(PLF); };
const RENAMED = SRC_H.split('skipHelper').join('skip');
const TIDY = planOf('1. Tidy the docs.');

// [label, spec, text of src/rules.mjs (null: no sources), expected, cfg]. 'hold' is the anchor through VIA, 'named' the
// anchor named with no via, 'pass' nothing.
/** What a Plan callers row expects: the anchor through VIA, named with no via, nothing, or the whole result. */
type CallerWant = 'hold' | 'named' | 'pass' | unknown[];
const CALLER_ROWS: [string, string, string | null, CallerWant, unknown?][] = [
  ['S1 missing', TIDY, SRC_H, 'pass'],
  ['S1 twice', planOf(STEP_H, '2. Change `skipHelper` in `src/rules.mjs` again.'), SRC_H, 'hold'],
  ['S1 stray, Assumptions', md(TIDY, '## Assumptions', '', '- `skipHelper` in `src/rules.mjs` stays.', ''), SRC_H, 'pass'],
  ['S1 stray, Out of scope', md(TIDY, '## Out of scope', '', '- `skipHelper` in `src/rules.mjs`.', ''), SRC_H, 'pass'],
  ['S1 stray, level 3 Plan', md('# Spec: skip faster', '', '## Goal', '', '### Plan', '', STEP_H, ''), SRC_H, 'pass'],
  ['S1 stray, second Plan', md(TIDY, '## Plan', '', STEP_H, ''), SRC_H, 'pass'],
  ['S1 stray, no-break space', planOf(`1. Change skip${PNBSP}Helper in src/rules.mjs.`), SRC_H, 'pass'],
  ['S1 stray, lower-case prose', planOf('1. Change skip in `src/rules.mjs`.'), RENAMED, 'pass'],
  ['S1 stray, unpaired backtick', planOf('1. Change `skip in src/rules.mjs.'), RENAMED, 'pass'],
  ['S1 stray, no file', planOf('1. Change `skipHelper`.'), SRC_H, 'pass'],
  ['helper any, prose', planOf('1. Change skipHelper in src/rules.mjs.'), SRC_H, 'hold'],
  ['helper any, lower case in a span', planOf('1. Change `skip` in `src/rules.mjs`.'), RENAMED,
    [['decideSkip'], ['probes-missing'], [{ anchor: 'decideSkip', calls: ['skip'], path: 'src/rules.mjs' }]]],
  ['helper any, fenced', planOf('```js', 'skipHelper()', '// src/rules.mjs', '```'), SRC_H, 'hold'],
  ['helper any, heading case', SPEC_H.replace('## Plan', '## plan  '), SRC_H, 'hold'],
  ['helper any, comment', planOf('1. Tidy the docs.', '<!-- skipHelper in src/rules.mjs -->'), SRC_H, 'hold'],
  ['file any, name alone', planOf('1. Change `skipHelper` in `rules.mjs`.'), SRC_H, 'hold'],
  ['file any, trailing dot', planOf('1. Change skipHelper in rules.mjs.'), SRC_H, 'hold'],
  ['file any, backslash', planOf(`1. Change \`skipHelper\` in \`src${PBSL}rules.mjs\`.`), SRC_H, 'hold'],
  ['file any, other folder', planOf('1. Change `skipHelper` in `other/rules.mjs`.'), SRC_H, 'hold'],
  ['file any, .bak', planOf('1. Change `skipHelper` in `rules.mjs.bak`.'), SRC_H, 'pass'],
  ['file any, case', planOf('1. Change `skipHelper` in `RULES.mjs`.'), SRC_H, 'pass'],
  ['file any, mjsx', planOf('1. Change `skipHelper` in `src/rules.mjsx`.'), SRC_H, 'pass'],
  ['step=0', planOf('0. Change `skipHelper` in `src/rules.mjs`.'), SRC_H, 'hold'],
  ['step=max', planOf('999999999. Change `skipHelper` in `src/rules.mjs`.'), SRC_H, 'hold'],
  ['step any', planOf('Change `skipHelper` in `src/rules.mjs`.'), SRC_H, 'hold'],
  ['S2 missing', SPEC_H, srcWith((l) => l.splice(2, 3)), 'pass'],
  ['S2 twice', SPEC_H, srcWith((l) => l.push('export function decideSkip(job) {', '  return skipHelper(job);', '}')), 'hold'],
  ['S2 stray, indented', SPEC_H, srcWith((l) => { l[2] = `  ${l[2]}`; }), 'pass'],
  ['S2 stray, property', SPEC_H, srcWith((l) => { l[2] = 'commands.decideSkip = (job) => {'; }), 'pass'],
  ['S2 stray, class', SPEC_H, srcWith((l) => { l[2] = 'export class decideSkip {'; }), 'pass'],
  ['head any, async', SPEC_H, srcWith((l) => { l[2] = 'export async function decideSkip(job) {'; }), 'hold'],
  ['head any, default', SPEC_H, srcWith((l) => { l[2] = 'export default function decideSkip(job) {'; }), 'hold'],
  ['head any, generator', SPEC_H, srcWith((l) => { l[2] = 'function* decideSkip(job) {'; }), 'hold'],
  ['head any, arrow', SPEC_H, srcWith((l) => l.splice(2, 3, 'export const decideSkip = (job) => skipHelper(job);')), 'hold'],
  ['anchor any', SPEC_H, SRC_H.split('decideSkip').join('$skip_2'),
    [['$skip_2'], ['probes-missing'], [{ ...VIA[0], anchor: '$skip_2' }]], { probes: { anchors: ['$skip_2'] } }],
  ['params any', SPEC_H, srcWith((l) => { l[2] = 'export function decideSkip(job, check = skipHelper) {'; l[3] = '  return check(job);'; }), 'hold'],
  ['S3 missing', SPEC_H, srcWith((l) => { l[0] = "import { skipHelper } from './helpers.mjs';"; }), 'pass'],
  ['S3 twice, function', SPEC_H, srcWith((l) => l.splice(1, 0, 'function skipHelper(job) {', '  return true;', '}')), 'hold'],
  ['S3 twice, number', SPEC_H, srcWith((l) => l.splice(1, 0, 'const skipHelper = 3;')), 'hold'],
  ['S3 stray, number', SPEC_H, srcWith((l) => { l[0] = 'const skipHelper = 3;'; }), 'pass'],
  ['S3 stray, call', SPEC_H, srcWith((l) => { l[0] = 'const skipHelper = loadHelper();'; }), 'pass'],
  ['S3 stray, nested', SPEC_H, srcWith((l) => { l.splice(0, 1); l.splice(6, 0, '  const skipHelper = (j) => j;'); }), 'pass'],
  ['S3 stray, typed', SPEC_H, srcWith((l) => { l[0] = 'const skipHelper: Check = (job) => true;'; }), 'pass'],
  ['declared any, function', SPEC_H, srcWith((l) => l.splice(0, 1, 'export function skipHelper(job) {', '  return true;', '}')), 'hold'],
  ['declared any, var', SPEC_H, srcWith((l) => { l[0] = 'var skipHelper = job => true;'; }), 'hold'],
  ['declared any, byte order mark', SPEC_H, BOM + SRC_H, 'hold'],
  ['init any, async', SPEC_H, srcWith((l) => { l[0] = 'const skipHelper = async (job) => true;'; }), 'hold'],
  ['init any, function', SPEC_H, srcWith((l) => { l[0] = 'const skipHelper = function (job) { return true; };'; }), 'hold'],
  ['S4 missing', SPEC_H, srcWith((l) => { l[3] = "  return job.risk === 'low';"; }), 'pass'],
  ['S4 twice', SPEC_H, srcWith((l) => { l[3] = '  return skipHelper(job) && skipHelper(job);'; }), 'hold'],
  ['S4 stray, column-0 comment', SPEC_H, srcWith((l) => l.splice(3, 0, '// end')), 'pass'],
  ['S4 stray, property', SPEC_H, srcWith((l) => { l[3] = '  return job.skipHelper(job);'; }), 'pass'],
  ['S4 stray, longer name', SPEC_H, srcWith((l) => { l[3] = '  return skipHelperX(job);'; }), 'pass'],
  ['use any, callback', SPEC_H, srcWith((l) => { l[3] = '  return [job].map(skipHelper);'; }), 'hold'],
  ['use any, optional call', SPEC_H, srcWith((l) => { l[3] = '  return skipHelper?.(job);'; }), 'hold'],
  ['use any, spread', SPEC_H, srcWith((l) => { l[3] = '  return [...skipHelper(job)];'; }), 'hold'],
  ['use any, string', SPEC_H, srcWith((l) => { l[3] = "  return 'skipHelper';"; }), 'hold'],
  ['use any, comment', SPEC_H, srcWith((l) => { l[3] = '  // calls skipHelper'; }), 'hold'],
  ['use any, CR LF', SPEC_H, SRC_H.split(PLF).join(PCR + PLF), 'hold'],
  ['use any, lone CR', SPEC_H, SRC_H.split(PLF).join(PCR), 'hold'],
  ['indent any, tab', SPEC_H, srcWith((l) => { l[3] = `${PTAB}return skipHelper(job);`; }), 'hold'],
  ['indent any, closing brace', SPEC_H, srcWith((l) => l.splice(3, 1, '  if (job) {', '}', '  return skipHelper(job);')), 'hold'],
  ['indent any, closing paren', SPEC_H, srcWith((l) => l.splice(3, 0, '  const a = (', ')')), 'hold'],
  ['args any', SPEC_H, srcWith((l) => { l[3] = '  return skipHelper();'; }), 'hold'],
  ['S5 missing', SPEC_N.replace(`## Assumptions${PLF}`, ''), null, 'named'],
  ['S5 twice', md(SPEC_N, '## Assumptions', '', '- `decideSkip` again.', ''), null, 'named'],
  ['S5 stray, Self-check', SPEC_N.replace('## Assumptions', '## Self-check'), null, 'pass'],
  ['S5 stray, SELF-CHECK', SPEC_N.replace('## Assumptions', '## SELF-CHECK'), null, 'pass'],
  ['S5 stray, level 3', SPEC_N.replace('## Assumptions', '### Self-check'), null, 'named'],
  ['S5 stray, colon', SPEC_N.replace('## Assumptions', '## Self-check:'), null, 'named'],
  ['S5 stray, unclosed fence', SPEC_N.replace('1. Tidy the docs.', '```').replace('## Assumptions', '## Self-check'), null, 'named'],
  ['heading any, Out of scope', SPEC_N.replace('## Assumptions', '## Out of scope'), null, 'named'],
  ['heading any, OUT OF SCOPE', SPEC_N.replace('## Assumptions', '## OUT OF SCOPE'), null, 'named'],
  ['heading any, as written', SPEC_N, null, 'named'],
];

test('Plan callers: every row of the Boundary probes table (#221)', () => {
  const outcomes: Record<'hold' | 'named' | 'pass', unknown[]> = { hold: [['decideSkip'], ['probes-missing'], VIA], named: [['decideSkip'], ['probes-missing'], []], pass: [[], [], []] };
  for (const [label, spec, text, want, cfg = PC] of CALLER_ROWS) {
    const r = missingBoundaryProbes(spec, cfg, text === null ? [] : [{ path: 'src/rules.mjs', text }]);
    assert.deepEqual([r.anchors, rules(r), r.via], typeof want === 'string' ? outcomes[want] : want, label);
  }
});

test('Plan callers: an anchor named anywhere outside Self-check fires, for Boundary probes and the I/O trace (AC1 to AC3)', () => {
  assert.deepEqual(ruleAnchors({ spec: SPEC_N }, PC).spec, ['decideSkip']);
  for (const heading of ['## Assumptions', '## Out of scope']) {
    const r = missingBoundaryProbes(SPEC_N.replace('## Assumptions', heading), PC);
    assert.deepEqual([r.anchors, rules(r), r.via], [['decideSkip'], ['probes-missing'], []], heading);
  }
  for (const heading of ['## Self-check', '## SELF-CHECK']) {
    assert.deepEqual(missingBoundaryProbes(SPEC_N.replace('## Assumptions', heading), PC), { anchors: [], problems: [], via: [] }, heading);
  }
  const traced = SPEC_N.replace('decideSkip', 'pushStep');
  const t = missingIoTrace(traced, TC);
  assert.deepEqual([t.anchors, rules(t), Object.hasOwn(t, 'via')], [['pushStep'], NO_SECTION, false]);
  assert.deepEqual(missingIoTrace(traced.replace('## Assumptions', '## Self-check'), TC), { anchors: [], problems: [] });
  const beyond = missingProbesBeyond({ spec: SPEC_N, text: '# Spec check', file: 'grill-1.md' }, PC);
  assert.deepEqual(beyond.map((p) => p.rule), ['probes-beyond-missing']);
});

test('Plan callers: callerSourcePaths keeps JavaScript and TypeScript sources outside test and generated paths (AC4)', () => {
  const files = ['src/a.mjs', 'src/b.MJS', 'src/c.json', 'test/a.mjs', 'src/a.test.mjs', 'dist/x.js', 'src/x.min.js', 'src/a.mjs', 'src/t.tsx', 'src/d.d.ts', 'Makefile', 7];
  assert.deepEqual(callerSourcePaths(files, DEFAULT_CONFIG), ['src/a.mjs', 'src/t.tsx', 'src/d.d.ts']);
  assert.deepEqual(callerSourcePaths(['a.js', 'a.cjs', 'a.jsx', 'a.ts', 'a.mts', 'a.cts', 'a.py', '', 'a.js.map']), ['a.js', 'a.cjs', 'a.jsx', 'a.ts', 'a.mts', 'a.cts']);
  assert.deepEqual([callerSourcePaths(null), callerSourcePaths([null])], [[], []]);
  assert.deepEqual(callerSourcePaths(['test/a.mjs', null], null), ['test/a.mjs']);
  assert.deepEqual(callerSourcePaths(['test/a.mjs', 'dist/a.mjs'], { slop: { testPaths: 'x', generated: [7, '', '**/dist/**'] } }), ['test/a.mjs']);
  // slop.ignorePaths is not read: this repository lists factory/lib/core.mts there.
  assert.deepEqual(callerSourcePaths(['factory/lib/core.mts'], { slop: { ignorePaths: ['factory/lib/core.mts'] } }), ['factory/lib/core.mts']);
});

test('Plan callers: the anchors argument, declarations and bodies (AC5 to AC7)', () => {
  assert.deepEqual(callers(SPEC_H, [SRC]), VIA);
  const both = [{ anchor: 'decideSkip', calls: ['skipHelper'], path: 'src/rules.mjs' }, { anchor: 'unrelated', calls: ['skipHelper'], path: 'src/rules.mjs' }];
  assert.deepEqual(callers(SPEC_H, [SRC], ['decideSkip', 'unrelated']), both);
  assert.deepEqual(callers(SPEC_H, [SRC], ['unrelated', 'decideSkip', 'unrelated']), [both[1], both[0]]);
  assert.deepEqual(callers(SPEC_H, [SRC], ['path:src/rules.mjs', 'rules.decideSkip', 'decideSkip(']), []);
  for (const line of ['const skipHelper = 3;', 'const skipHelper: Check = (job) => true;', 'const skipHelper = <T>(job: T) => true;', 'const { skipHelper } = b;', 'export class skipHelper {']) {
    assert.deepEqual(callers(SPEC_H, [{ path: 'src/rules.mjs', text: srcWith((l) => { l[0] = line; }) }]), [], line);
  }
  for (const line of ['export class decideSkip {', 'export default function (job) {', 'commands.decideSkip = (job) => {']) {
    assert.deepEqual(callers(SPEC_H, [{ path: 'src/rules.mjs', text: srcWith((l) => { l[2] = line; }) }]), [], line);
  }
  const cfgSpec = planOf('1. Read `cfg` in `src/rules.mjs`.');
  assert.deepEqual(callers(cfgSpec, [{ path: 'src/rules.mjs', text: md('const cfg = loadConfig();', 'export function decideSkip(job) {', '  return cfg.x;', '}') }]), []);
  assert.deepEqual(callers(SPEC_H, [{ path: 'src/rules.mjs', text: srcWith((l) => l.splice(3, 0, '')) }]), VIA, 'an empty line does not end a body');
  const loose = md("const skipHelper = (job) => job.risk === 'low';", 'export function decideSkip(job) {', '}', 'skipHelper(decideSkip);');
  assert.deepEqual(callers(SPEC_H, [{ path: 'src/rules.mjs', text: loose }]), [], 'a line in no body belongs to no anchor');
  assert.deepEqual(callers(SPEC_H, [{ path: 'src/rules.mjs', text: md('export function skipHelper(job) {', '  return skipHelper(job);', '}') }], ['skipHelper']), [], 'its own name');
});

test('Plan callers: the Plan section, its names and its file names (AC8, AC9)', () => {
  const step = (line: string): PlanCaller[] => callers(planOf(line), [SRC]);
  for (const line of ['1. Change `skipHelper` in `src/rules.mjs`.', '1. Change skipHelper in rules.mjs.', `1. Change skipHelper in src${PBSL}rules.mjs`, '1. `rules.mjs` and skipHelper']) assert.deepEqual(step(line), VIA, line);
  for (const line of ['1. Change skipHelper in rules.mjs.bak', '1. Change skipHelper in Rules.mjs', '1. Change skipHelper in rules', '1. Change `skiphelper` in rules.mjs']) assert.deepEqual(step(line), [], line);
  const named = (file: string): PlanCaller[] => callers(planOf(`1. Change skipHelper in ${file}.`), [{ path: 'factory/lib/core.mts', text: SRC_H }]);
  for (const file of ['`factory/lib/core.mts`', 'core.mts', 'core.mts...', `factory${PBSL}lib${PBSL}core.mts`]) assert.deepEqual(named(file).map((v) => v.path), ['factory/lib/core.mts'], file);
  for (const file of ['core.mts.bak', 'CORE.mjs', 'core']) assert.deepEqual(named(file), [], file);
  assert.deepEqual(callers(md('## Plan', '```', 'skipHelper rules.mjs'), [SRC]), VIA, 'an unclosed fence runs to the end');
  assert.deepEqual(callers(md('## Plan', 'rules.mjs', '# Next', '`skipHelper`'), [SRC]), [], 'a level 1 heading ends the Plan');
  assert.deepEqual(callers(md(`## Pl${String.fromCharCode(0x200b)}an`, STEP_H), [SRC]), VIA, 'invisible characters are removed');
});

test('Plan callers: each rejected method would fire, the chosen one does not (AC10, lesson L52)', () => {
  const imported = srcWith((l) => { l[0] = "import { skipHelper } from './helpers.mjs';"; });
  const helpers = { path: 'src/helpers.mjs', text: 'export const skipHelper = (job) => true;' };
  assert.deepEqual(callers(planOf('1. Change `skipHelper` in `src/rules.mjs` and `src/helpers.mjs`.'), [{ path: 'src/rules.mjs', text: imported }, helpers]), [], 'any file');
  assert.deepEqual(callers(md(TIDY, '## Assumptions', '', '- `skipHelper` in `src/rules.mjs` stays.', ''), [SRC]), [], 'whole spec');
  assert.deepEqual(callers(SPEC_H, [{ path: 'src/rules.mjs', text: srcWith((l) => { l[0] = 'const skipHelper = loadHelper();'; }) }]), [], 'any declaration');
  assert.deepEqual(callers(planOf('1. Change `skipHelper`.'), [SRC]), [], 'no file');
});

test('Plan callers: calls follow the Plan, the path is the first named source with a use (AC11)', () => {
  const two = md('const helperA = () => 1;', 'const helperB = () => 2;', 'export function decideSkip(job) {', '  return helperA() + helperB() + helperA();', '}');
  assert.deepEqual(callers(planOf('1. Change `helperB` and `helperA` in `src/rules.mjs`.'), [{ path: 'src/rules.mjs', text: two }]),
    [{ anchor: 'decideSkip', calls: ['helperB', 'helperA'], path: 'src/rules.mjs' }]);
  const pair = [{ path: 'src/b.mjs', text: SRC_H }, { path: 'src/a.mjs', text: srcWith((l) => l.splice(1, 0, 'const helperA = () => 1;', '')) }];
  assert.deepEqual(callers(planOf('1. Change `skipHelper` and `helperA` in `src/b.mjs` and `src/a.mjs`.'), pair), [{ ...VIA[0], path: 'src/b.mjs' }]);
  assert.deepEqual(callers(planOf('1. Change `skipHelper` in `src/a.mjs`.'), pair), [{ ...VIA[0], path: 'src/a.mjs' }]);
});

test('Plan callers: missingBoundaryProbes adds caller anchors after the named ones and says why (AC12)', () => {
  const tail = 'these decide whether a job skips a human, a review or a stage. Add a "## Boundary probes" section that declares the rule\'s allowed inputs and probes each of them. See "Boundary probes" in .claude/agents/factory-spec.md.';
  const r = missingBoundaryProbes(SPEC_H, PC, [SRC]);
  assert.deepEqual([r.anchors, rules(r), r.via], [['decideSkip'], ['probes-missing'], VIA]);
  assert.equal(first(r.problems).message, `Lesson L10: the spec's Plan names skipHelper, which decideSkip uses in src/rules.mjs; ${tail}`);
  const two = missingBoundaryProbes(SPEC_H, { probes: { anchors: ['decideSkip', 'unrelated'] } }, [SRC]);
  assert.ok(first(two.problems).message.startsWith("Lesson L10: the spec's Plan names skipHelper, which decideSkip uses in src/rules.mjs; skipHelper, which unrelated uses in src/rules.mjs; these decide"), first(two.problems).message);
  const mixed = missingBoundaryProbes(planOf(STEP_H, '2. Change `afterGrill`.'), { probes: { anchors: ['afterGrill', 'decideSkip'] } }, [SRC]);
  assert.deepEqual(mixed.anchors, ['afterGrill', 'decideSkip']);
  assert.ok(first(mixed.problems).message.startsWith("Lesson L10: the spec names afterGrill, and its Plan names skipHelper, which decideSkip uses in src/rules.mjs; these decide"), first(mixed.problems).message);
  const both = missingBoundaryProbes(planOf(STEP_H, '2. Change `decideSkip`.'), PC, [SRC]);
  assert.deepEqual([both.anchors, both.via], [['decideSkip'], []]);
  assert.match(first(both.problems).message, /^Lesson L10: the spec names decideSkip, which decide whether/);
  assert.deepEqual(missingBoundaryProbes(SPEC_H, PC), { anchors: [], problems: [], via: [] });
  assert.deepEqual(missingBoundaryProbes(SPEC_HP, PC, [SRC]), { anchors: ['decideSkip'], problems: [], via: VIA });
  for (const sources of [null, 'x']) assert.deepEqual(missingBoundaryProbes(SPEC_H, PC, sources), { anchors: [], problems: [], via: [] }, String(sources));
});

test('Plan callers: the caller rule does not feed the I/O trace check (AC13)', () => {
  const flow = [{ path: 'src/flow.mjs', text: SRC_T }];
  assert.deepEqual([missingIoTrace(SPEC_T, TC), untyped(missingIoTrace, SPEC_T, TC, flow)], [{ anchors: [], problems: [] }, { anchors: [], problems: [] }]);
  assert.deepEqual(callers(SPEC_T, flow, ['pushStep']), [{ anchor: 'pushStep', calls: ['pushHelper'], path: 'src/flow.mjs' }]);
});

test('Plan callers: planCallers and callerSourcePaths never throw (AC14, lesson L78)', () => {
  assert.deepEqual(planCallers(null, ['decideSkip']), []);
  assert.deepEqual(planCallers([null], ['decideSkip']), []);
  assert.deepEqual(planCallers(undefined, undefined), []);
  assert.deepEqual(callers(SPEC_H, [null]), []);
  assert.deepEqual(callers(null, null), []);
  assert.deepEqual(callers(SPEC_H, [{ path: 7, text: SRC_H }, { path: 'src/rules.mjs', text: null }, [SRC], 'x']), []);
  assert.deepEqual(untyped(callers, SPEC_H, [SRC], null), []);
  assert.deepEqual(untyped(callers, SPEC_H, [SRC], [null, 7, '', 'decideSkip']), VIA);
  assert.deepEqual(callers(SPEC_H, [SRC], ['constructor', '__proto__', 'toString', 'decideSkip']), VIA);
  assert.deepEqual(callers(planOf('1. `constructor` `toString` `__proto__` in rules.mjs'), [{ path: 'src/rules.mjs', text: md('function toString() {}', 'function decideSkip() {', '  constructor; toString; __proto__;', '}') }]),
    [{ anchor: 'decideSkip', calls: ['toString'], path: 'src/rules.mjs' }]);
});

test('Plan callers: the issue\'s case on the real factory/lib/core.mts (AC15)', () => {
  const sources = coreSources();
  const r = missingBoundaryProbes(planOf('1. Make `citedPath` in `factory/lib/core/markdown.mts` accept Windows paths.'), DEFAULT_CONFIG, sources);
  assert.deepEqual([r.anchors, rules(r), r.via], [['itemEvidence'], ['probes-missing'], [{ anchor: 'itemEvidence', calls: ['citedPath'], path: 'factory/lib/core/markdown.mts' }]]);
  assert.deepEqual(missingBoundaryProbes(planOf('1. Make `citedPath` accept Windows paths.'), DEFAULT_CONFIG, sources), { anchors: [], problems: [], via: [] });
});

test('Plan callers: planCallers, callerSourcePaths and missingBoundaryProbes run in linear time (AC20)', () => {
  const at = (text: string): { path: string; text: string }[] => [{ path: 'src/rules.mjs', text }];
  const run = (spec: string, sources: unknown, anchors: readonly string[] = ['decideSkip']): (() => PlanCaller[]) => () => planCallers({ spec, sources }, anchors);
  const names = (n: number): string[] => Array.from({ length: n }, (_, i) => `h${i}`);
  const anchorsOf = (n: number): string[] => Array.from({ length: n }, (_, i) => `a${i}`);
  const manyAnchors = (n: number): string => md("const skipHelper = (job) => job.risk === 'low';", ...anchorsOf(n).flatMap((a) => [`export function ${a}(job) {`, '  return skipHelper(job);', '}']));
  const body = (...lines: string[]): { path: string; text: string }[] => at(md("const skipHelper = (job) => job.risk === 'low';", 'export function decideSkip(job) {', ...lines, '}'));
  const backticks = (size: number): string => { let s = '1. '; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return s; };
  const shapes: Record<string, MakeWork> = {
    '(a) many Plan names, each a helper': (size) => {
      const hs = names(size / 12);
      return run(planOf(`1. Change ${hs.map((h) => `\`${h}\``).join(' ')} in \`src/rules.mjs\`.`), at(md(...hs.map((h) => `const ${h} = () => 1;`), 'export function decideSkip(job) {', `  return ${hs.join(' + ')};`, '}')));
    },
    '(b) backtick runs with no closer': (size) => run(planOf(backticks(size), STEP_H), [SRC]),
    '(c) many anchors': (size) => run(SPEC_H, at(manyAnchors(size / 40)), anchorsOf(size / 40)),
    '(d) uses on one line': (size) => run(SPEC_H, body(`  ${'skipHelper(job); '.repeat(size / 17)}`)),
    '(d) uses on many lines': (size) => run(SPEC_H, body(...Array(size / 20).fill('  skipHelper(job);'))),
    '(e) function and spaces': (size) => run(SPEC_H, at(`function${' '.repeat(size)}`)),
    '(f) const, a long name, spaces': (size) => run(SPEC_H, at(`const ${'a'.repeat(size / 2)}${' '.repeat(size / 2)}x`)),
    '(g) const a = and spaces': (size) => run(SPEC_H, at(`const a =${' '.repeat(size)}x`)),
    '(h) lone CRs': (size) => run(SPEC_H, at(PCR.repeat(size))),
    '(i) many named sources': (size) => {
      const n = size / 20;
      const files = Array.from({ length: n }, (_, i) => `f${i}.mjs`);
      return run(planOf(`1. Change \`skipHelper\` in ${files.join(' ')}.`), files.map((f) => ({ path: `src/${f}`, text: "const skipHelper = (job) => job.risk === 'low';" })));
    },
    '(j) export repeated': (size) => run(SPEC_H, at('export '.repeat(size / 7))),
    '(k) one long name': (size) => { const n = `Q${'a'.repeat(size)}`; return run(planOf(`1. Change \`${n}\` in rules.mjs.`), body(`  return ${n}();`).map((s) => ({ ...s, text: `const ${n} = () => 1;${PLF}${s.text}` }))); },
    '(l) dots in a file name run': (size) => run(planOf(`a${'.'.repeat(size)}a`, '.'.repeat(size), STEP_H), [SRC]),
    '(m) dots before a use': (size) => run(SPEC_H, body(`  ${'.'.repeat(size)}skipHelper`)),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`planCallers: ${label}`, make);
  assertLinear('callerSourcePaths: a deep path', (size) => { const files = [`${'a/'.repeat(size)}x.mjs`]; return () => callerSourcePaths(files); });
  assertLinear('callerSourcePaths: many paths', (size) => { const files = Array.from({ length: size / 10 }, (_, i) => `src/f${i}.mjs`); return () => callerSourcePaths(files); });
  assertLinear('missingBoundaryProbes: many anchors', (size) => { const sources = at(manyAnchors(size / 40)); return () => missingBoundaryProbes(SPEC_H, PC, sources); });
});
