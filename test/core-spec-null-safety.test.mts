// Tests of the Never throws check, in factory/lib/core/spec/null-safety.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_CONFIG,
  mergeConfig,
  missingNullSafety,
  ruleAnchors,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { AnchorCheck } from '../factory/lib/core/spec/index.mts';
import {
  md,
  rules,
} from './core-shared.mts';
import { TICKS, first, mergedConfig, nth } from './core-spec-fixtures.mts';
import type { Lines } from './core-spec-fixtures.mts';

// ---------------------------------------------------------------- Never throws (lesson L78, job 239)
// Fixture N of job 239's spec, one array entry per line; labels name the criterion or the Boundary probes row.

/** A line of N as a test writes it: null drops it, and an array in its place becomes its lines. */
type NLine = string | null | readonly NLine[];
/** N's eleven lines, each of which a test may rewrite. */
type NLines = Lines<11, NLine>;
const N_LINES: Lines<11> = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: `parseRow(line)` never throws.',
  '- [ ] AC2: `parseRow(null)` and `parseRow([null])` give [].',
  '',
  '## Plan',
  '1. Add `parseRow(line, opts = {})` to `src/rows.js`.',
  '',
  '## Out of scope',
  '- `parseRow(line, { sep } = {})` never throws either.',
];
// Where N's lines 3, 4, 5, 8 and 10 sit in N_LINES.
const [NL3, NL4, NL5, NL8, NL10] = [2, 3, 4, 7, 9] as const;
const NS_N = md(...N_LINES);
/** N after `change` edits a copy of its lines: null drops a line, an array in a line's place becomes its lines. */
const nWith = (change: (lines: NLines) => void, join: string = '\n'): string => { const l: NLines = [...N_LINES]; change(l); return l.flat().filter((x) => x !== null).join(join); };
/** N without line 5, with line 4 written as given. */
const nClaim = (line4: string): string => nWith((l) => { l[NL4] = line4; l[NL5] = null; });
/** N with line 5 written as given. */
const nCalls = (line5: NLine): string => nWith((l) => { l[NL5] = line5; });
/** N with line 8 written as `1. Add `, the code span `x`, and a full stop. */
const nPlan = (x: string): string => nWith((l) => { l[NL8] = `1. Add \`${x}\`.`; });
/** N with line 4 removed, line 5 written as AC1 done, and `lines` appended at the end. */
const nAppended = (...lines: string[]): string => nWith((l) => { l[NL4] = null; l[NL5] = '- [ ] AC1: done.'; l.push('', ...lines); });
const nsDone = (l: NLines): void => { l[NL4] = '- [ ] AC1: done.'; l[NL5] = '- [ ] AC2: done.'; };
const NS_CR = String.fromCharCode(13);
const NS_LF = String.fromCharCode(10);
const NS_TAB = String.fromCharCode(9);
const NS_ZW = String.fromCharCode(0x200b);
const NS_NBSP = String.fromCharCode(0xa0);
const NS_HOLD = ['null-call-missing', 'null-array-call-missing'];
const NS_SIG = ['destructured-signature'];
const NS_SEE = 'See "Never throws" in .claude/agents/factory-spec.md.';
// The check is off by default (lesson L78 is JavaScript's); these tests opt in with the phrases this repository lists.
const NS_PHRASES = ['never throw', 'does not throw', "doesn't throw", 'must not throw', 'cannot throw', 'nothing throws', 'without throwing'];
const NS_CFG = mergeConfig(DEFAULT_CONFIG, { probes: { throwClaims: NS_PHRASES } });
const nullSafety = (spec: unknown, cfg: unknown = NS_CFG): AnchorCheck => missingNullSafety(spec, cfg);
const NS_FENCE_CLAIM = [`${TICKS}js`, '/** Never throws. */', 'export function parseRow({ line }) {}', TICKS] as const;
const NS_FENCE_SPACE = [`${TICKS}js`, '// never throws', 'export function parseRow ({ line }) {}', TICKS];
const NS_FENCE_TWO = [`${TICKS}js`, '// never throws', 'function alpha(x) {}', 'function beta(y) {}', TICKS];
const nsSig = (r: AnchorCheck): string | undefined => r.problems.find((p) => p.rule === 'destructured-signature')?.message.match(/The signature `([^`]*)`/)?.[1];
const nsNamed = (r: AnchorCheck): (string | undefined)[] => r.problems.map((p) => p.message.match(/holds `(\w+)\(`/)?.[1]);

// Job 239's Boundary probes table: [Probe, input, the rules missingNullSafety gives, anchors when not ['parseRow']].
const NULL_SAFETY_PROBES: [string, string, string[], string[]?][] = [
  ['S1 missing', nWith((l) => { l[NL4] = '- [ ] AC1: done.'; }), [], []],
  ['S1 twice', nWith((l) => { l[NL4] = [l[NL4], l[NL4]]; }), []],
  ['S1 stray (upper case)', nClaim('- [ ] AC1: `parseRow(line)` NEVER Throws.'), NS_HOLD],
  ['S1 stray (does not throw)', nClaim('- [ ] AC1: `parseRow(line)` does not throw.'), NS_HOLD],
  ["S1 stray (doesn't throw)", nClaim("- [ ] AC1: `parseRow(line)` doesn't throw."), NS_HOLD],
  ['S1 stray (curly apostrophe)', nClaim(`- [ ] AC1: \`parseRow(line)\` doesn${String.fromCharCode(0x2019)}t throw.`), [], []],
  ['S1 stray (must not throw)', nClaim('- [ ] AC1: `parseRow(line)` must not throw.'), NS_HOLD],
  ['S1 stray (cannot throw)', nClaim('- [ ] AC1: `parseRow(line)` cannot throw.'), NS_HOLD],
  ['S1 stray (nothing throws)', nClaim('- [ ] AC1: nothing throws in `parseRow(line)`.'), NS_HOLD],
  ['S1 stray (without throwing)', nClaim('- [ ] AC1: `parseRow(line)` returns without throwing.'), NS_HOLD],
  ['S1 stray (three spaces)', nClaim('- [ ] AC1: `parseRow(line)` never   throws.'), NS_HOLD],
  ['S1 stray (no-break space)', nClaim(`- [ ] AC1: \`parseRow(line)\` never${NS_NBSP}throws.`), NS_HOLD],
  ['S1 stray (tab)', nClaim(`- [ ] AC1: \`parseRow(line)\` never${NS_TAB}throws.`), NS_HOLD],
  ['S1 stray (lone carriage return)', nClaim(`- [ ] AC1: \`parseRow(line)\` never${NS_CR}throws.`), NS_HOLD],
  ['S1 stray (zero-width space and a space)', nClaim(`- [ ] AC1: \`parseRow(line)\` never${NS_ZW} throws.`), NS_HOLD],
  ['S1 stray (zero-width space alone)', nClaim(`- [ ] AC1: \`parseRow(line)\` never${NS_ZW}throws.`), [], []],
  ['S1 stray (zero-width space in the name)', nClaim(`- [ ] AC1: \`parse${NS_ZW}Row(line)\` never throws.`), NS_HOLD],
  ['S1 stray (CRLF lines)', nWith((l) => { l[NL5] = null; }, NS_CR + NS_LF), NS_HOLD],
  ['S1 stray (wrapped over two lines)', nWith((l) => { l[NL4] = ['- [ ] AC1: `parseRow(line)` never', 'throws.']; l[NL5] = null; }), [], []],
  ['S1 stray (level-three heading)', nWith((l) => { l[NL4] = '- [ ] AC1: done.'; l[NL5] = null; l[NL8] = [l[NL8], '### `parseRow(line)` never throws']; }), NS_HOLD],
  ['S1 stray (never-throws)', nClaim('- [ ] AC1: `parseRow(line)` never-throws.'), [], []],
  ['S1 stray (xnever throws)', nClaim('- [ ] AC1: `parseRow(line)` xnever throws.'), [], []],
  ['S1 stray (right after the backtick)', nClaim('- [ ] AC1: `parseRow(line)`never throws.'), NS_HOLD],
  ['S1 stray (phrase in its own span)', nClaim('- [ ] AC1: `parseRow(line)` says `never throws`.'), [], []],
  ['S1 stray (a span between the words)', nClaim('- [ ] AC1: `parseRow(line)` never `x` throws.'), [], []],
  ['S1 stray (conditional)', nClaim('- [ ] AC1: if `parseRow(line)` never throws, log it.'), NS_HOLD],
  ['S1 stray (question)', nClaim('- [ ] AC1: should `parseRow(line)` never throw?'), NS_HOLD],
  ['S1 stray (one-line comment)', nClaim('<!-- - [ ] AC1: `parseRow(line)` never throws. -->'), [], []],
  ['S1 stray (between comment lines)', nWith((l) => { l[NL4] = ['<!--', l[NL4], '-->']; l[NL5] = null; }), [], []],
  ['S1 stray (I/O trace)', nAppended('## I/O trace', '1. `parseRow(line)` never throws.'), [], []],
  ['S1 stray (Boundary probes)', nAppended('## Boundary probes', 'Rows that call `parseRow(line)` must not throw.'), [], []],
  ['S1 stray (Self-check)', nAppended('## Self-check', '1. `parseRow(line)` never throws.'), [], []],
  ['S1 stray (Assumptions)', nAppended('## Assumptions', '1. `parseRow(line)` never throws.'), [], []],
  ['S1 stray (upper-case Out of scope)', nWith((l) => { l[NL10] = '## OUT OF SCOPE  '; }), []],
  ['S1 stray (Out of scope with a colon)', nWith((l) => { l[NL10] = '## Out of scope:'; }), NS_SIG],
  ['S1 stray (Out of scope at level three)', nWith((l) => { l[NL10] = '### Out of scope'; }), NS_SIG],
  ['S1 stray (unclosed fence)', nWith((l) => { l[NL8] = [l[NL8], TICKS]; }), NS_SIG],
  ['S1 stray (commented Assumptions heading)', nWith((l) => { l[NL8] = ['<!--', '## Assumptions', '-->', '1. Add `parseRow(line, { sep } = {})`.']; }), NS_SIG],
  ['fn bare called', nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow` never throws.'; }), []],
  ['fn bare field', nWith((l) => { l[NL4] = '- [ ] AC1: `skipped` never throws.'; }), [], []],
  ['fn bare dotted', nWith((l) => { l[NL4] = '- [ ] AC1: `rows.parseRow` never throws.'; }), [], []],
  ['fn dotted call', nWith((l) => { l[NL4] = '- [ ] AC1: `rows.parseRow(line)` never throws.'; }), []],
  ['fn export', nWith((l) => { l[NL4] = '- [ ] AC1: `export function parseRow(line)` never throws.'; }), []],
  ['fn function space', nWith((l) => { l[NL4] = '- [ ] AC1: `function parseRow (line)` never throws.'; }), []],
  ['fn name space', nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow (line)` never throws.'; }), [], []],
  ['fn bare spaced', nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow` never throws.'; l[NL5] = null; l[NL8] = '1. Add `function parseRow (line)`.'; }), NS_HOLD],
  ['fn bare spaced destructured', nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow` never throws.'; l[NL5] = null; l[NL8] = '1. Add `function parseRow ({ line })`.'; }), [...NS_SIG, ...NS_HOLD]],
  ['fn bare name space', nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow` never throws.'; l[NL5] = null; l[NL8] = '1. Add `parseRow (line)`.'; }), [], []],
  ['fn glued', nClaim('- [ ] AC1: `functionparseRow(line)` never throws.'), NS_HOLD, ['functionparseRow']],
  ['fn fence space', nWith((l) => { l[NL8] = [l[NL8], ...NS_FENCE_SPACE]; }), NS_SIG],
  ['fn two', nWith((l) => { l[NL4] = '- [ ] AC1: `zeta(x)` and `parseRow(line)` never throw.'; }), NS_HOLD, ['zeta', 'parseRow']],
  ['fn repeated', nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow(a)` and `parseRow(b)` never throws.'; }), []],
  ['fn git', nWith((l) => { l[NL4] = '- [ ] AC1: the git call never throws.'; }), [], []],
  ['fn fence claim', nWith((l) => { l[NL8] = [l[NL8], ...NS_FENCE_CLAIM]; }), NS_SIG],
  ['fn fence quiet', nWith((l) => { l[NL4] = '- [ ] AC1: done.'; l[NL8] = [l[NL8], NS_FENCE_CLAIM[0], '/** Parses. */', ...NS_FENCE_CLAIM.slice(2)]; }), [], []],
  ['fn fence two', nWith((l) => { nsDone(l); l[NL8] = [l[NL8], ...NS_FENCE_TWO]; }), [...NS_HOLD, ...NS_HOLD], ['alpha', 'beta']],
  ['fn fence exempt', nWith((l) => { nsDone(l); l.push(...NS_FENCE_TWO); }), [], []],
  ['args destructured default', nPlan('parseRow(line, { sep } = {})'), NS_SIG],
  ['args array default', nPlan('parseRow([a, b] = [])'), NS_SIG],
  ['args function', nPlan('function parseRow({ line })'), NS_SIG],
  ['args export function', nPlan('export function parseRow({ line })'), NS_SIG],
  ['args function space', nPlan('function parseRow ({ line })'), NS_SIG],
  ['args function tab', nPlan(`function parseRow${NS_TAB}({ line })`), NS_SIG],
  ['args async', nPlan('async function parseRow({ line })'), NS_SIG],
  ['args no-break space', nPlan(`function parseRow${NS_NBSP}({ line })`), NS_SIG],
  ['args generator', nPlan('function* parseRow({ line })'), []],
  ['args name space', nPlan('parseRow ({ sep } = {})'), []],
  ['args nested', nPlan('parseRow(line, { sep: { a } } = {})'), NS_SIG],
  ['args object call', nPlan('parseRow({ line, sep })'), []],
  ['args comparison', nPlan('parseRow({ line } == x)'), []],
  ['args arrow', nPlan('parseRow({ line } => x)'), []],
  ['args plain function', nPlan('function parseRow(line, opts = {})'), []],
  ['args unclosed', nPlan('parseRow(line, { sep } = {}'), []],
  ['args rest', nPlan('parseRow(...{ sep })'), []],
  ['args const arrow', nPlan('const parseRow = ({ sep } = {}) => sep'), []],
  ['args criteria', nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow(line, { sep } = {})` never throws.'; }), NS_SIG],
  ['args fence', nWith((l) => { l[NL8] = [l[NL8], `${TICKS}js`, 'parseRow(line, { sep } = {})', TICKS]; }), NS_SIG],
  ['args comment', nWith((l) => { l[NL8] = '<!-- 1. Add `parseRow(line, { sep } = {})`. -->'; }), []],
  ['S2 missing', nCalls('- [ ] AC2: `parseRow([null])` gives [].'), ['null-call-missing']],
  ['S2 twice', nCalls('- [ ] AC2: `parseRow(null)`, `parseRow(null)` and `parseRow([null])` give [].'), []],
  ['S2 stray (nullable)', nCalls('- [ ] AC2: `parseRow(nullable)` and `parseRow([null])` give [].'), ['null-call-missing']],
  ['S2 stray (NULL)', nCalls('- [ ] AC2: `parseRow(NULL)` and `parseRow([null])` give [].'), ['null-call-missing']],
  ['S2 stray (null first)', nCalls('- [ ] AC2: `null, parseRow(x)` and `parseRow([null])` give [].'), ['null-call-missing']],
  ['S2 stray (null in another span)', nCalls('- [ ] AC2: `parseRow(x)` with `null` and `parseRow([null])` give [].'), ['null-call-missing']],
  ['S2 stray (null outside the span)', nCalls('- [ ] AC2: `parseRow(` null and `parseRow([null])` give [].'), ['null-call-missing']],
  ['S2 stray (calls in the Plan)', nWith((l) => { l[NL5] = '- [ ] AC2: done.'; l[NL8] = '1. Add `parseRow(null)` and `parseRow([null])`.'; }), NS_HOLD],
  ['S2 stray (second criteria section)', nWith((l) => { l[NL5] = '- [ ] AC2: done.'; l.push('', '## Acceptance criteria', '- [ ] AC3: `parseRow(null)` and `parseRow([null])` give [].'); }), NS_HOLD],
  ['S2 stray (line 5 commented)', nWith((l) => { l[NL5] = `<!-- ${l[NL5]} -->`; }), NS_HOLD],
  ['S2 stray (?? null)', nCalls('- [ ] AC2: `parseRow(x) ?? null` and `parseRow([null])` give [].'), []],
  ['S2 stray ([ null ] alone)', nCalls('- [ ] AC2: `parseRow([ null ])` gives [].'), ['null-call-missing']],
  ['S2 stray ([ tab null ] alone)', nCalls(`- [ ] AC2: \`parseRow([${NS_TAB}null ])\` gives [].`), ['null-call-missing']],
  ['S2 stray ([[null]] alone)', nCalls('- [ ] AC2: `parseRow([[null]])` gives [].'), ['null-call-missing']],
  ['S2 stray (mixed-case criteria heading)', nWith((l) => { l[NL3] = '## ACCEPTANCE Criteria'; }), []],
  ['callee fence', nWith((l) => { l[NL5] = ['- [ ] AC2: gives [] for:', `${TICKS}js`, 'parseRow(null);', 'parseRow([ null ]);', TICKS]; }), []],
  ['callee dotted', nCalls('- [ ] AC2: `rows.parseRow(null)` and `rows.parseRow([null])` give [].'), []],
  ['callee longer', nCalls('- [ ] AC2: `parseRows(null)` and `parseRows([null])` give [].'), NS_HOLD],
  ['S3 missing', nCalls('- [ ] AC2: `parseRow(null)` gives [].'), ['null-array-call-missing']],
  ['S3 twice', nCalls('- [ ] AC2: `parseRow(null)`, `parseRow([null])` and `parseRow([null])` give [].'), []],
  ['S3 stray ([ null ])', nCalls('- [ ] AC2: `parseRow(null)` and `parseRow([ null ])` give [].'), []],
  ['S3 stray ([null, 1])', nCalls('- [ ] AC2: `parseRow(null)` and `parseRow([null, 1])` give [].'), ['null-array-call-missing']],
  ['S3 stray ([[null]])', nCalls('- [ ] AC2: `parseRow(null)` and `parseRow([[null]])` give [].'), []],
  ['target both', nCalls('- [ ] AC2: `parseRow([null], null)` gives [].'), []],
  ['target object', nCalls('- [ ] AC2: `parseRow({ rows: [null] }, null)` gives [].'), []],
];

test('Never throws: every row of the Boundary probes table', () => {
  for (const [label, input, expected, anchors = ['parseRow']] of NULL_SAFETY_PROBES) {
    const r = nullSafety(input);
    assert.deepEqual([rules(r), r.anchors], [expected, anchors], label);
  }
});

test('Never throws: the result, inputs and configs that tie nothing, and the phrase list as read (AC1)', () => {
  assert.deepEqual(nullSafety(NS_N), { anchors: ['parseRow'], problems: [] });
  for (const input of [null, undefined, 42, {}, [null], '']) {
    assert.deepEqual(nullSafety(input), { anchors: [], problems: [] }, String(input));
    assert.deepEqual(missingNullSafety(input), { anchors: [], problems: [] }, `${String(input)}, default config`);
  }
  const configs = [null, [null], 42, {}, { probes: {} }, { probes: { throwClaims: [] } }, { probes: { throwClaims: 'never throw' } }];
  for (const cfg of configs) assert.deepEqual(nullSafety(NS_N, cfg), { anchors: [], problems: [] }, JSON.stringify(cfg));
  const raises = nWith((l) => { l[NL4] = '- [ ] AC1: `parseRow(line)` never raises.'; });
  assert.deepEqual(nullSafety(raises), { anchors: [], problems: [] });
  assert.deepEqual(nullSafety(raises, { probes: { throwClaims: ['  NEVER   raise ', 7, null, '', '   '] } }), { anchors: ['parseRow'], problems: [] });
});

test('Never throws: probes.throwClaims is off by default, its own key, merged as arrays are (AC2, human feedback 2)', () => {
  assert.deepEqual(DEFAULT_CONFIG.probes.throwClaims, []);
  assert.deepEqual(missingNullSafety(NS_N), { anchors: [], problems: [] }, 'an installed project that does not opt in');
  assert.deepEqual(mergedConfig({ probes: { anchors: [] } }).probes.throwClaims, []);
  assert.deepEqual(mergedConfig({ probes: { testAnchors: [] } }).probes.throwClaims, []);
  const repo = mergedConfig(JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8')));
  assert.deepEqual(repo.probes.throwClaims, NS_PHRASES, 'this repository opts in');
  assert.deepEqual(missingNullSafety(NS_N, repo), { anchors: ['parseRow'], problems: [] });
  const own = mergedConfig({ probes: { throwClaims: ['x'] } }).probes;
  assert.deepEqual([own.anchors, own.traceAnchors, own.testAnchors, own.throwClaims],
    [DEFAULT_CONFIG.probes.anchors, DEFAULT_CONFIG.probes.traceAnchors, DEFAULT_CONFIG.probes.testAnchors, ['x']]);
});

test('Never throws: a claim is a phrase in a stretch of text between code spans (AC3)', () => {
  const cr = nClaim(`- [ ] AC1: \`parseRow(line)\` never${NS_CR}throws.`);
  assert.ok(cr.includes(NS_CR) && !cr.includes(NS_CR + NS_LF), 'the carriage return is lone');
  assert.deepEqual(rules(nullSafety(cr)), NS_HOLD);
  const crlf = nWith((l) => { l[NL5] = null; }, NS_CR + NS_LF);
  assert.ok(crlf.split(NS_LF).slice(0, -1).every((line) => line.endsWith(NS_CR)), 'every line ends in a carriage return and a line feed');
  assert.deepEqual(nullSafety(nClaim(`- [ ] AC1: \`parse${NS_ZW}Row(line)\` never throws.`)).anchors, ['parseRow']);
});

test('Never throws: sections, fences and HTML comments (AC4)', () => {
  const exempt = ['## I/O trace', '## Assumptions', '## Self-check'].map((h) => nAppended(h, '1. `parseRow(line)` never throws.'));
  exempt.push(nAppended('## Boundary probes', 'Rows that call `parseRow(line)` must not throw.'));
  for (const spec of exempt) assert.deepEqual(nullSafety(spec), { anchors: [], problems: [] }, spec);
  assert.deepEqual(rules(nullSafety(nWith((l) => { l[NL8] = [l[NL8], TICKS]; }))), NS_SIG, 'an unclosed fence: no section is exempt');
  assert.deepEqual(rules(nullSafety(nWith((l) => { l.push('', TICKS); }))), NS_SIG, 'an unclosed fence after Out of scope');
});

test('Never throws: what a claim ties, in first-seen order (AC5)', () => {
  const r = nullSafety(nWith((l) => { l[NL8] = [l[NL8], ...NS_FENCE_SPACE]; }));
  assert.deepEqual([r.anchors, rules(r), nsSig(r)], [['parseRow'], NS_SIG, 'function parseRow ({ line })']);
  assert.deepEqual(nsNamed(nullSafety(nWith((l) => { l[NL4] = '- [ ] AC1: `zeta(x)` and `parseRow(line)` never throw.'; }))), ['zeta', 'zeta']);
  assert.deepEqual(nsNamed(nullSafety(nWith((l) => { nsDone(l); l[NL8] = [l[NL8], ...NS_FENCE_TWO]; }))), ['alpha', 'alpha', 'beta', 'beta']);
  const blockFirst = nWith((l) => { nsDone(l); l[NL8] = [...NS_FENCE_TWO, '1. `gamma(x)` never throws.']; });
  assert.deepEqual(nullSafety(blockFirst).anchors, ['alpha', 'beta', 'gamma'], "a block's names count at the block");
});

test('Never throws: the signature each tied name is written with (AC6)', () => {
  const sigOf = (x: string): string | undefined => nsSig(nullSafety(nPlan(x)));
  assert.equal(sigOf('function parseRow({ line })'), 'function parseRow({ line })');
  assert.equal(sigOf('function parseRow ({ line })'), 'function parseRow ({ line })');
  assert.equal(sigOf(`function parseRow${NS_TAB}({ line })`), `function parseRow${NS_TAB}({ line })`);
  assert.equal(sigOf('export function parseRow({ line })'), 'function parseRow({ line })');
  assert.equal(sigOf('async function parseRow({ line })'), 'function parseRow({ line })');
  assert.equal(sigOf(`function parseRow${NS_NBSP}({ line })`), `function parseRow${NS_NBSP}({ line })`);
  assert.equal(sigOf('parseRow(line, { sep } = {})'), 'parseRow(line, { sep } = {})');
  assert.equal(sigOf('parseRow(line, { sep ] } = {})'), 'parseRow(line, { sep ] } = {})', 'a closer that does not match is skipped');
  assert.equal(nsSig(nullSafety(nWith((l) => { l[NL8] = [l[NL8], ...NS_FENCE_CLAIM]; }))), 'function parseRow({ line })');
  assert.equal(nsSig(nullSafety(nWith((l) => { l[NL8] = '1. Add `parseRow([a] = [])` then `parseRow({ b } = {})`.'; }))), 'parseRow([a] = [])', 'the first signature in the spec');
  assert.equal(sigOf('function parseRow(x = parseRow({ a } = {}), { b })'), 'function parseRow(x = parseRow({ a } = {}), { b })', 'the outer list starts first');
  assert.equal(first(nullSafety(nPlan('parseRow(line, { sep } = {})')).problems).message,
    `Lesson L78: the spec says each of parseRow never throws. The signature \`parseRow(line, { sep } = {})\` destructures a parameter of parseRow: a default applies only to undefined, so \`parseRow(null)\` throws a TypeError. Take the argument whole and read its fields only when it is a plain object. ${NS_SEE}`);
});

test('Never throws: null and [null] calls in the first criteria section (AC7)', () => {
  const pass = [
    '- [ ] AC2: `parseRow(null)` and `parseRow([ null ])`.',
    '- [ ] AC2: `parseRow(null)` and `parseRow([[null]])`.',
    '- [ ] AC2: `parseRow([null], null)`.',
    '- [ ] AC2: `parseRow({ rows: [null] }, null)`.',
    '- [ ] AC2: `rows.parseRow(null)` and `rows.parseRow([null])`.',
    '- [ ] AC2: `parseRow(x) ?? null` and `parseRow([null])`.',
  ];
  for (const line of pass) assert.deepEqual(rules(nullSafety(nCalls(line))), [], line);
  assert.deepEqual(rules(nullSafety(nCalls('- [ ] AC2: `parseRow(null)` and `parseRow([null, 1])`.'))), ['null-array-call-missing']);
  assert.deepEqual(rules(nullSafety(nCalls('- [ ] AC2: `parseRows(null)` and `parseRows([null])`.'))), NS_HOLD);
  assert.deepEqual(rules(nullSafety(nCalls('- [ ] AC2: `9parseRow(null)` and `xparseRow([null])`.'))), NS_HOLD, 'a name inside a longer one is no call');
});

test('Never throws: problem order, the L78 prefix and the messages (AC8)', () => {
  const r = nullSafety(nWith((l) => { l[NL5] = null; }));
  assert.deepEqual(r.problems, [
    { rule: 'null-call-missing', message: 'Lesson L78: the spec says each of parseRow never throws. No code span or code block line of the acceptance criteria holds `parseRow(` with null after it. Add `parseRow(null)`, or null inside the argument it takes whole, to a criterion with the result it gives. See "Never throws" in .claude/agents/factory-spec.md.' },
    { rule: 'null-array-call-missing', message: 'No code span or code block line of the acceptance criteria holds `parseRow(` with [null] after it. Add `parseRow([null])`, or [null] inside the argument it takes whole, to a criterion with the result it gives. See "Never throws" in .claude/agents/factory-spec.md.' },
  ]);
  const sig = nullSafety(nWith((l) => { l[NL5] = null; l[NL8] = '1. Add `parseRow(line, { sep } = {})`.'; }));
  assert.deepEqual(rules(sig), [...NS_SIG, ...NS_HOLD]);
  assert.ok(first(sig.problems).message.startsWith('Lesson L78: the spec says each of parseRow never throws. The signature'), first(sig.problems).message);
  assert.ok(!nth(sig.problems, 1).message.startsWith('Lesson L78'), 'only the first message is prefixed');
  const two = nullSafety(nWith((l) => { l[NL4] = '- [ ] AC1: `zeta(x)` and `parseRow(line)` never throw.'; }));
  assert.ok(first(two.problems).message.startsWith('Lesson L78: the spec says each of zeta, parseRow never throws. No code span'), first(two.problems).message);
  assert.deepEqual(nullSafety(nWith((l) => { l[NL4] = '- [ ] AC1: done.'; l[NL8] = '1. Add `parseRow({ a } = {})`.'; })), { anchors: [], problems: [] });
});

test('Never throws: the exempt sections, where specAnchors disagrees (AC9, lesson L52)', () => {
  const base = (l: NLines): void => { l[NL4] = null; l[NL5] = '- [ ] AC1: done.'; l[NL8] = '1. Add the row parser.'; };
  const traced = nWith((l) => { base(l); l.push('', '## I/O trace', '1. `parseRow(line)` never throws.'); });
  const untraced = nWith(base);
  const scope = (spec: unknown): string[] => ruleAnchors({ spec }, { probes: { anchors: ['parseRow'] } }).spec;
  assert.deepEqual([nullSafety(traced).anchors, scope(traced), scope(untraced)], [[], ['parseRow'], ['parseRow']]);
});

test('Never throws: missingNullSafety runs in linear time (AC10)', () => {
  const HEAD = N_LINES.slice(0, NL4);
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const many = (row: (i: number) => string, size: number): string => { const l = [...HEAD]; for (let i = 0; l.join('\n').length < size; i++) l.push(...Array(100).fill(0).map((_, k) => row(i * 100 + k))); return md(...l); };
  const half = (size: number): string => ' '.repeat(size / 2);
  const shapes: Record<string, (size: number) => string> = {
    '(a) unclosed backtick runs': (size) => { let s = '`f(x)` never throws '; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return md(...HEAD, s); },
    '(b) repeated call spans': (size) => md(...HEAD, `never throws ${fill('`f(x)` ', size)}`),
    '(c) unclosed f(': (size) => md(...HEAD, `never throws \`${fill('f(', size)}\``),
    '(d) f( then as many )': (size) => md(...HEAD, `never throws \`${fill('f(', size / 2)}${')'.repeat(size / 4)}\``),
    '(e) f( then {': (size) => md(...HEAD, `never throws \`f(${fill('{', size)}\``),
    '(f) a long name': (size) => md(...HEAD, `never throws \`${fill('a', size)}(x)\``),
    '(g) xnever throws': (size) => md(...HEAD, `\`f(x)\` ${fill('xnever throws ', size)}`),
    '(h) criteria f(null)': (size) => md(...HEAD, `\`${fill('f(null) ', size)}\``),
    '(i) f( then [ ': (size) => md(...HEAD, `\`f(${fill('[ ', size)}null\``),
    '(j) unclosed comment': (size) => md(...HEAD, '<!--', fill('a', size)),
    '(k) a. repeated': (size) => md(...HEAD, `never throws \`${fill('a.', size)}\``),
    '(l) function f( repeated': (size) => md(...HEAD, `never throws \`${fill('function    f(', size)}\``),
    '(m) many claim lines': (size) => many(() => '- `g(x)` never throws.', size),
    '(n) many fences': (size) => { const l = [...HEAD]; while (l.join('\n').length < size) for (let k = 0; k < 50; k++) l.push(`${TICKS}js`, '// never throws', 'function h({ a }) {}', TICKS); return md(...l); },
    '(o) function, spaces, f(': (size) => md(...HEAD, `never throws \`function${' '.repeat(size)}f(\``),
    '(p) distinct destructured names': (size) => many((i) => `- \`g${i}(x, { a } = {})\` never throws.`, size),
    '(q) f   ( repeated': (size) => md(...HEAD, `never throws \`${fill('f   (', size)}\``),
    '(r) function f, spaces, a pattern': (size) => md(...HEAD, `never throws \`function f${' '.repeat(size)}({ a } = {})\``),
    '(s) spaces then as many (': (size) => md(...HEAD, `never throws \`${half(size)}${'('.repeat(size / 2)}\``),
    '(t) function, spaces, f, spaces': (size) => md(...HEAD, `never throws \`function${half(size)}f${half(size)}\``),
    '(u) export repeated': (size) => md(...HEAD, `never throws \`${fill('export ', size)}x\``),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Never throws: ${label}`, (size) => { const spec = make(size); return () => nullSafety(spec); });
});
