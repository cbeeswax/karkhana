// Tests of the spec area (factory/lib/core/spec/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_CONFIG,
  LENS_QUESTIONS,
  RUNNER_WORDS,
  RUN_EVIDENCE,
  afterGrill,
  callerSourcePaths,
  checkBuildNote,
  decideReworkScope,
  detectedSloppy,
  exportedNames,
  ioTraceSteps,
  knownGapsPath,
  mergeConfig,
  missingBoundaryProbes,
  missingBudgetBasis,
  missingClosedSpans,
  missingDecisionTables,
  missingDocImpact,
  missingFixtures,
  missingFreshTestNames,
  missingHostileValues,
  missingIoTrace,
  missingKnownGaps,
  missingLensAnswers,
  missingNullSafety,
  missingProbesBeyond,
  missingRiskCriteria,
  missingRootCause,
  missingSelfCheck,
  missingSpecPins,
  missingTestImpact,
  missingToolProbes,
  parseBoundaryProbes,
  planCallers,
  relativeLinks,
  ruleAnchors,
  sloppyEntry,
  specLenses,
  specSectionDiff,
  specTestPaths,
  testImpactFiles,
  toolProbeNames,
  touchedSections,
  unansweredToolProbes,
  unbackedRunClaims,
} from '../factory/lib/core.mts';
import { assertLinear, hostileTails } from './hostile-inputs.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import type { GrowthOptions, MakeWork } from './hostile-inputs.mts';
import type { AnchorCheck, KnownGapsCheck, PlanCaller, Probe, ReworkRule, ReworkScope, TouchedSections } from '../factory/lib/core/spec/index.mts';
import type { DetectedSloppy } from '../factory/lib/core/spend/index.mts';
import { FX_SPEC } from './context-pack-fixtures.mts';
import { untyped } from './untyped.mts';
import {
  A,
  AC_CHANGED,
  B,
  BACKSLASH,
  BOM,
  BS,
  BT,
  C,
  CASE_CUR,
  CORE,
  CR_CHAR,
  CUR_MIX,
  D0,
  DA,
  DASHBOARD,
  DL_HEADER,
  DL_HEADING,
  DL_PLAN,
  DL_R13,
  DL_R14,
  DL_SEPARATOR,
  DUP_CUR,
  DUP_PREV,
  D_LINES,
  FENCE,
  FORGED,
  LS_CHAR,
  NL,
  PLAN,
  PLAN_AC2,
  PREV_MIX,
  PS_CHAR,
  R1,
  RED,
  REP_CUR,
  REP_PREV,
  RUN_CHECKS,
  S1,
  S1_ROWS,
  SCOPE_CUR,
  SCOPE_EDGE,
  SCOPE_PREV,
  SUB_CUR,
  SUB_PREV,
  TRACE_SPEC,
  answers,
  at,
  atEndOfNotes,
  blankCodeSequences,
  bodySinkProblems,
  broken,
  callers,
  cfg,
  changedOf,
  claim,
  claimsIn,
  coreSource,
  coreSources,
  counts,
  criteria,
  crlf,
  dWith,
  docImpact,
  entry,
  facts,
  gd,
  inputsSection,
  interfaceSinkProblems,
  listProblems,
  loadPageFunction,
  marker,
  md,
  name,
  names,
  out,
  pack,
  packSection,
  probesSpec,
  regexLiterals,
  rules,
  sig,
  specOf,
  src,
  throwing,
  throwingOn,
  trace,
  withNotes,
} from './core-shared.mts';


// The two shapes of lesson L30, copied from issue #219: an optional atom or group between two whitespace runs (job
// 90's `function\s*\*?\s*`), and a quantified group whose body ends in a quantifier (`(a+)+`).
const L30_SHAPES = [
  ['spaced-optional', /\\s[*+](?:\(\?:[^()]*\)|\\?.)\?\\s[*+]/],
  ['nested-quantifier', /[*+}]\)[*+{]/],
] as const;
const riskyShapes = (source: string): string[] => L30_SHAPES.filter(([, shape]) => shape.test(source)).map(([name]) => name);
// A literal as written, with its flags in one order, so an allowlist entry matches it however the flags were typed.
const literalKey = ({ source, flags }: { source: string; flags: string }): string => `/${source}/${[...flags].sort().join('')}`;

/** A file the L30 lint reads. */
interface LintFile { path: string; text: string }
/** An L30 allowlist entry; a test hands it a missing reason or a hostile input that is not a function on purpose. */
interface AllowEntry { re: RegExp; reason: unknown; hostile: unknown }

/** Whether `x` is a whole config, as mergeConfig gives: an object holding every key of DEFAULT_CONFIG. */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));

/** DEFAULT_CONFIG merged with `over`, failing the test unless mergeConfig gives a whole config. */
function mergedConfig(over: unknown): Config {
  const c = mergeConfig(DEFAULT_CONFIG, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
}

/** `rows` as they are: a table literal written in a for-of head, typed by its row type `R`. */
function table<R>(rows: R[]): R[] {
  return rows;
}

/** `x`, failing the test when it is undefined or null, as reading a field of it would have. */
function defined<T>(x: T | undefined | null): T {
  assert.ok(x !== undefined && x !== null, 'expected a value');
  return x;
}

/** Element `i` of `xs`, failing the test when there is none. */
function nth<T>(xs: readonly T[], i: number): T {
  return defined(xs[i]);
}

/** The first element of `xs`, failing the test when there is none. */
function first<T>(xs: readonly T[]): T {
  return nth(xs, 0);
}

/** The match of `re` in `text`, failing the test when `re` does not match. */
function matchOf(text: string, re: RegExp): RegExpMatchArray {
  const m = text.match(re);
  assert.ok(m, `${re} does not match ${text}`);
  return m;
}

/** What `re` matches in `text`, failing the test when it does not match. */
const match0 = (text: string, re: RegExp): string => matchOf(text, re)[0];

/** Capture group 1 of `re` in `text`, failing the test when `re` does not match. */
const group1 = (text: string, re: RegExp): string => defined(matchOf(text, re)[1]);

/**
 * The L30 problems in `files` ({ path, text }) against `allowlist` ({ re, reason, hostile }): a literal with a risky
 * shape that no entry holds, then each entry without a reason and a hostile-input maker, matching no literal, or
 * matching a literal with no risky shape. A file the scanner cannot read is one problem, and its literals are skipped.
 */
function regexLintProblems(files: readonly LintFile[], allowlist: readonly AllowEntry[]): string[] {
  const problems: string[] = [];
  const allowed = new Set(allowlist.map((entry) => literalKey(entry.re)));
  const found = new Set<string>();
  for (const { path, text } of files) {
    let literals;
    try {
      literals = regexLiterals(text);
    } catch (e) {
      problems.push(`${path}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    for (const literal of literals) {
      const key = literalKey(literal);
      found.add(key);
      const shapes = riskyShapes(literal.source);
      if (shapes.length > 0 && !allowed.has(key)) {
        problems.push(`${path}:${literal.line}: ${key} has ${shapes.join(' and ')}; fix the regex or add an allowlist entry with a reason and a hostile input`);
      }
    }
  }
  for (const { re, reason, hostile } of allowlist) {
    const key = literalKey(re);
    if (typeof reason !== 'string' || reason.trim() === '' || typeof hostile !== 'function') problems.push(`allowlist entry needs a reason and a hostile input: ${key}`);
    else if (!found.has(key)) problems.push(`stale allowlist entry: ${key}`);
    else if (riskyShapes(re.source).length === 0) problems.push(`allowlist entry matches no shape: ${key}`);
  }
  return problems;
}

// The literals the shapes flag that are known to be linear: each says why, and each is timed on the input it names.
const L30_ALLOWLIST = [
  {
    re: /^(\.\/)?([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)(?::(\d{1,9})(?:-(\d{1,9}))?)?$/,
    reason: 'CITATION: a path segment cannot hold a slash and each repeat of the segment group starts with one, so the two repeats never match the same text.',
    hostile: (size: number) => `${'a/'.repeat(size / 2)}!`,
  },
  {
    re: /(?<![\p{L}\p{N}_])[A-Z]{1,3}\d+(?:\.\d+)*[a-z]?(?![\p{L}\p{N}_])/gu,
    reason: 'ID_SHAPE: each repeat of the group starts with a dot, which the digits before it cannot match.',
    hostile: (size: number) => `A1${'.1'.repeat(size / 2)}_`,
  },
  {
    re: /^(?:\|\s*:?-+:?\s*){3}\|?\s*$/,
    reason: 'TABLE_SEPARATOR: the outer repeat is bounded at three, so backtracking into it is bounded too.',
    hostile: (size: number) => `${'|-'.repeat(size / 2)}x`,
  },
  {
    re: /^(?:(?:export|async)\s+)*(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)\()/,
    reason: 'CALL_FORM: each name repeat ends with a dot, which a name cannot hold, and each keyword repeat needs white space between keywords.',
    hostile: (size: number) => `${'a.'.repeat(size / 2)}!`,
  },
  {
    re: /^[a-z0-9]+(?:[-._/][a-z0-9]+)*$/,
    reason: 'NOTE_TOPIC: each repeat of the group starts with a separator, which the word characters before it cannot match.',
    hostile: (size: number) => `${'a-'.repeat(size / 2)}-`,
  },
  {
    re: /(?<=[A-Za-z0-9._%+-])@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/,
    reason: 'personalData email-address: each repeat of the label group starts with a dot, which a label cannot match.',
    hostile: (size: number) => `a@${'a.1'.repeat(size / 3)}`,
  },
];

test('riskyShapes flags the two L30 shapes and nothing else listed', () => {
  const cases: [RegExp, string[]][] = [
    [/function\s*\*?\s*/, ['spaced-optional']],
    [/\s*x?\s*/, ['spaced-optional']],
    [/\s+(?:a)?\s+/, ['spaced-optional']],
    [/\s*(?:,\s*x)?\s*/, ['spaced-optional']],
    [/(a+)+/, ['nested-quantifier']],
    [/(\s*)*x/, ['nested-quantifier']],
    [/(?:a+){3}/, ['nested-quantifier']],
    [/(a{2})+/, ['nested-quantifier']],
    [/function\s*(?:\*\s*)?\w/, []],
    [/^<{7}(?: |$)/, []],
    [/(a|a)*$/, []],
    [/(a+)?/, []],
    [/\s+(?:a(b)c)?\s*/, []],
  ];
  for (const [re, expected] of cases) assert.deepEqual(riskyShapes(re.source), expected, re.source);
});

test('regexLintProblems reports flagged literals, and allowlist entries that are unexplained, stale or unflagged', () => {
  const risky = /function\s*\*?\s*/;
  const file = { path: 'x.mjs', text: `const r = /${risky.source}/;` };
  const entry = { re: risky, reason: 'a reason', hostile: (size: number) => 'a'.repeat(size) };
  const [flagged, ...rest] = regexLintProblems([file], []);
  assert.ok(flagged !== undefined);
  assert.deepEqual(rest, []);
  for (const part of ['x.mjs:1:', `/${risky.source}/`, 'spaced-optional', 'fix the regex or add an allowlist entry with a reason and a hostile input']) {
    assert.ok(flagged.includes(part), `${flagged} holds ${part}`);
  }
  assert.deepEqual(regexLintProblems([file], [entry]), []);
  assert.deepEqual(regexLintProblems([{ path: 'x.mjs', text: '' }], [entry]), [`stale allowlist entry: /${risky.source}/`]);
  assert.deepEqual(regexLintProblems([{ path: 'y.mjs', text: 'const s = /abc/;' }], []), []);
  assert.deepEqual(regexLintProblems([{ path: 'y.mjs', text: 'const s = /abc/;' }], [{ ...entry, re: /abc/ }]), ['allowlist entry matches no shape: /abc/']);
  for (const unexplained of [{ ...entry, reason: '  ' }, { ...entry, reason: undefined }, { ...entry, hostile: 'a' }]) {
    assert.deepEqual(regexLintProblems([{ path: 'x.mjs', text: '' }], [unexplained]), [`allowlist entry needs a reason and a hostile input: /${risky.source}/`]);
  }
  const broken = { path: 'bad.mjs', text: 'const e = /abc\n' };
  const stale = { ...entry, re: /(b+)+/ };
  assert.deepEqual(regexLintProblems([broken, file], [stale]), ['bad.mjs: unterminated regex literal on line 1', flagged, 'stale allowlist entry: /(b+)+/']);
});

// Lesson L30: no regex literal in the two files may have either shape of L30_SHAPES unless L30_ALLOWLIST holds it,
// and every allowlisted literal is timed on its hostile input. This is a lint, not a proof. Known gaps: regexes built
// with `new RegExp(...)` (14 in core.mts), a `?` as the outer quantifier (`(a+)?`), alternation such as `(a|a)*`,
// brackets inside the first shape's optional group, and every file other than these two.
test('regex literals in core.mts and job.mjs avoid two backtracking shapes (lesson L30)', () => {
  const coverage = {
    'factory/lib/core.mts': { floor: 350, mustFind: [/^<{7}(?: |$)/, /^(?:(?:export|async)\s+)*(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)\()/, /^[A-Za-z0-9]{1,10}$/] },
    'factory/cli/job.mts': { floor: 14, mustFind: [/^\d{6} [0-9a-f]{40,64} 0\t(.+)$/s, /^[A-Za-z0-9._-]+$/] },
  };
  const files = Object.entries(coverage).map(([path, { floor, mustFind }]) => ({ path, floor, mustFind, text: path === 'factory/lib/core.mts' ? coreSource() : readFileSync(new URL(`../${path}`, import.meta.url), 'utf8') }));
  for (const { path, text, floor, mustFind } of files) {
    const literals = regexLiterals(text);
    for (const l of literals) assert.doesNotThrow(() => new RegExp(l.source, l.flags), `${path}:${l.line}: /${l.source}/${l.flags}`);
    assert.ok(literals.length >= floor, `${path}: found ${literals.length} regex literals, expected at least ${floor}`);
    const keys = new Set(literals.map(literalKey));
    for (const re of mustFind) assert.ok(keys.has(literalKey(re)), `${path}: did not find ${literalKey(re)}`);
  }
  assert.deepEqual(regexLintProblems(files, L30_ALLOWLIST), []);
  for (const { re, hostile } of L30_ALLOWLIST) {
    const timed = new RegExp(re.source, re.flags.replace(/[gy]/g, ''));
    assertLinear(`L30 allowlist ${literalKey(re)}`, (size) => { const input = hostile(size); return () => timed.test(input); });
  }
});
const STRUCT = S1_ROWS.slice(0, 3);
const U = 'probe-declaration-unreadable';
const BOTH = ['run=0', 'run=max'];
const look = (line: string): string => probesSpec([S1, line]);
const textRun = (...rows: string[]): string => probesSpec(['- S1: `Tests: <run> run`'], [...STRUCT, ...rows]);
const uncovered = (spec: string): string[] => missingBoundaryProbes(spec).problems.filter((p) => p.rule === 'probe-uncovered').map((p) => group1(p.message, /`([^`]+)`/)).sort();
const DECL40 = ['- S1: `` - PASS `<cmd>` (<time>). Tests: <run:n> run, <passed:n> passed, 0 failed, <skipped:n> skipped. ``', '- R1: `passed + skipped = run`'];
const ROWS40 = ['| S1 missing | no check line | hold |', '| S1 twice | two check lines | hold |', '| S1 stray | `... 0 skipped. extra` | hold |'];
const FULL40 = probesSpec(DECL40, [...ROWS40, '| cmd any, time any | `node --test test/`, `6m 5s` | pass |',
  '| run=0, passed=0, skipped=0 | `Tests: 0 run, 0 passed, 0 failed, 0 skipped.` | hold |', '| passed=0, skipped=max | `Tests: 3 run, 0 passed, 0 failed, 3 skipped.` | hold (all skipped) |',
  '| run=max, passed=max | `Tests: 9999 run, 9999 passed, 0 failed, 0 skipped.` | pass |', '| R1 edge | `Tests: 3 run, 2 passed, 0 failed, 1 skipped.` | pass |',
  '| R1 past | `Tests: 4 run, 2 passed, 0 failed, 1 skipped.` | hold |']).replace('Change `afterGrill`.', 'Edit `factory/REVIEW_CONTRACT.md`.');

const PROBE_ROWS: [string, string, string | string[]][] = [
  ['S1 missing', '## Plan\nChange `afterGrill`.\n', 'probes-missing'],
  ['S1 twice', `${probesSpec()}\n## Boundary probes\n`, 'probes-twice'],
  ['S1 twice, case and spaces', `${probesSpec()}\n## boundary probes  \n- S2: \`x\`\n`, 'probes-twice'],
  ['S1 stray colon', probesSpec().replace('## Boundary probes', '## Boundary probes:'), 'probes-missing'],
  ['S1 stray level', probesSpec().replace('## Boundary probes', '### Boundary probes'), 'probes-missing'],
  ['S2 missing', probesSpec([]), 'probe-no-shape'],
  ['S2 twice', probesSpec([S1, S1]), 'probe-duplicate-id'],
  ['S2 stray', look('- S2: shape written without backticks'), U],
  ['S2 stray, sk any', look('- S 1: `x`'), U],
  ['S2 stray, sk any lower', look('- s1: `x`'), U],
  ...['+ S2:', '1) S2:', '- [ ] S2:', '- `S2`:', 'S2:', '> - S2:', '- (S2):', '-S2:', '- Shape S2:', '• S2:'].map((p): [string, string, string] => [`shape ${p}`, look(`${p} \`Tests: <run:n> run\``), U]),
  ['shape fenced beside readable', look('```\n- S2: `Tests: <n2:n> run`\n```'), U],
  ['shape after table', probesSpec([S1], S1_ROWS, '- S2: `late`'), ['S2 missing', 'S2 stray', 'S2 twice']],
  ['shape subheading', probesSpec([S1, '### Values', '- S2: `x`']), ['S2 missing', 'S2 stray', 'S2 twice']],
  ['rk worded', look('- Relation R1: `passed <= run`'), U],
  ['rk worded bold', look('- **Relation R1:** `passed <= run`'), U],
  ['rk worded comma', look('- The sum, R1: `passed <= run`'), U],
  ['shape worded no placeholder', look('- Shape S2: `## x`'), U],
  ['sk prose without colon', look('for S8 and S9, the trigger stays quiet; for S10, see below'), 'pass'],
  ['tags missing with value', probesSpec([S1], ['S1 missing, run=0', 'S1 twice', 'S1 stray', 'run=max', 'passed=0', 'passed=max']), ['run=0']],
  ['tags all on one row', probesSpec([S1], ['S1 missing, S1 twice, S1 stray, run=0, run=max', 'passed=0', 'passed=max']), ['S1 missing', 'S1 stray', 'S1 twice', 'run', ...BOTH]],
  ['tags edge and past', probesSpec([S1, R1], [...S1_ROWS, 'R1 edge, R1 past']), ['R1 edge', 'R1 past']],
  ['tags empty value', probesSpec([S1], [...S1_ROWS, 'run=']), 'probe-tag-unknown'],
  ['tags empty value spaced', probesSpec([S1], [...S1_ROWS, '`run= `']), 'probe-tag-unknown'],
  ['sk=0', probesSpec(['- S0: `x`'], ['S0 missing', 'S0 twice', 'S0 stray']), 'pass'],
  ['sk=max', probesSpec(['- S9999: `x`'], ['S9999 missing', 'S9999 twice', 'S9999 stray']), 'pass'],
  ['shape any', probesSpec(['- S1: `Tests: <run:n> run`'], [...STRUCT, ...BOTH, 'run any']), 'pass'],
  ...['<40-char sha>', '<n:int>', '<a:n:x>', '<>'].map((p): [string, string, string] => [`shape unreadable ${p}`, probesSpec([`- S1: \`${p}\``], STRUCT), 'placeholder-unreadable']),
  ['shape repeated', probesSpec(['- S1: `<n:n> run, <n:n> passed`'], [...STRUCT, 'n=0', 'n=max']), 'placeholder-repeated'],
  ['S3 missing', probesSpec(), 'pass'],
  ['S3 twice', probesSpec([S1, R1, R1], [...S1_ROWS, 'R1 edge', 'R1 past']), 'probe-duplicate-id'],
  ['S3 stray', look('- R1: passed + skipped = run'), U],
  ['rk=0', probesSpec([S1, '- R0: `passed <= run`'], [...S1_ROWS, 'R0 edge', 'R0 past']), 'pass'],
  ['rk=max', probesSpec([S1, '- R9999: `passed <= run`'], [...S1_ROWS, 'R9999 edge', 'R9999 past']), 'pass'],
  ['expr text', probesSpec(['- S1: `<cmd> ran <run:n>`', '- R1: `cmd = run`'], [...STRUCT, 'cmd any', ...BOTH, 'R1 edge', 'R1 past']), 'relation-not-numeric'],
  ['expr undeclared', probesSpec([S1, '- R1: `pased <= run`'], [...S1_ROWS, 'R1 edge', 'R1 past']), 'relation-unreadable'],
  ['expr no names', probesSpec([S1, '- R1: `1 + 1 = 2`'], [...S1_ROWS, 'R1 edge', 'R1 past']), 'relation-unreadable'],
  ['S4 missing', `## Boundary probes\n\n${S1}\n`, 'probe-table-empty'],
  ['S4 twice', probesSpec([S1], ['| Probe | Input | Expected |', ...S1_ROWS]), 'probe-tag-unknown'],
  ['S4 stray', probesSpec().replace('| Probe | Input | Expected |', '| Case | Input | Verdict |'), 'probe-table-header'],
  ['S4 stray, fourth column', probesSpec().replace('| Probe | Input | Expected |', '| Probe | Input | Expected | Note |'), 'probe-table-header'],
  ['S5 missing', probesSpec([S1], []), 'probe-table-empty'],
  ['S5 twice', probesSpec([S1], [...S1_ROWS, '| run=0 | input 3 | hold |']), 'pass'],
  ['S5 stray, two cells', probesSpec([S1], [...S1_ROWS, '| run=0 | x |']), 'probe-row-unreadable'],
  ['S5 stray, four cells', probesSpec([S1], [...S1_ROWS, '| run=0 | a | b | hold |']), 'probe-row-unreadable'],
  ['S5 stray, tags after blank', probesSpec([S1], S1_ROWS.slice(0, 5), '\n| passed=0 | x | hold |\n| passed=max | y | hold |'), ['passed', 'passed=0', 'passed=max']],
  ['tags typo', probesSpec([S1], [...S1_ROWS, 'rn=0']), 'probe-tag-unknown'],
  ['tags wrong kind', probesSpec([S1, R1], [...S1_ROWS, 'R1 edge', 'R1 past', 'R1 missing']), 'probe-tag-unknown'],
  ['tags wrong kind S', probesSpec([S1], [...S1_ROWS, 'S1 edge']), 'probe-tag-unknown'],
  ['tags spaced', probesSpec([S1], S1_ROWS.map((r) => (r === 'run=0' ? 'run = 0' : r))), ['run=0']],
  ['tags empty', probesSpec([S1], [...S1_ROWS, '|  | x | hold |']), 'probe-tag-unknown'],
  ['tags backticked', probesSpec([S1, R1], [...S1_ROWS, 'R1 edge', '`R1 past`']), 'pass'],
  ['tags case', probesSpec([S1], S1_ROWS.map((r) => (r === 'run=max' ? 'run=MAX' : r))), ['run=max']],
  ['input empty', probesSpec([S1], [...S1_ROWS, '| run=0 |  | hold |']), 'probe-row-input'],
  ['input escaped pipe', probesSpec([S1], [...S1_ROWS, '| run=0 | a \\| b | hold |']), 'pass'],
  ['verdict ok', probesSpec([S1], [...S1_ROWS, '| run=0 | x | ok |']), 'probe-row-expected'],
  ['verdict both', probesSpec([S1], [...S1_ROWS, '| run=0 | x | pass or hold |']), 'probe-row-expected'],
  ['verdict noted', probesSpec([S1], [...S1_ROWS, '| run=0 | x | hold (all skipped) |', '| run=max | y | Pass |']), 'pass'],
  ['S8 missing', '# Spec\n\n## Plan\nExport CSV.\n', 'pass'],
  ['S8 stray, longer name', '## Plan\n`afterGrillTwo`\n', 'pass'],
  ['S8 stray, out of scope', '## Plan\nx\n\n## Out of scope\n- `afterGrill`\n', 'probes-missing'],
  ['anchor qualified', '## Plan\n`cfg.routing.conflictOnly`\n', 'probes-missing'],
  ['anchor in fence', '## Plan\n```\nafterGrill(job)\n```\n', 'probes-missing'],
  ['anchor in heading', '## Changing afterGrill\n', 'probes-missing'],
  ['anchor prose word', '## Plan\nThe routing stays.\n', 'pass'],
  ['anchor after unclosed fence', '## Out of scope\n```\nx\n## Plan\nafterGrill\n', 'probes-missing'],
  ['anchor nested plan', '## Assumptions\n### Plan\n`afterGrill`\n', 'probes-missing'],
  ['newpath playbook flip', '# Spec\n\n## Plan\nFlip `design` for bugs.\n', 'pass'],
  ['shape second span', probesSpec(['- S1: the `Tests:` line, `Tests: <run:n> run, <passed:n> passed`'], STRUCT), U],
  ['shape numeric as text', textRun('run=74'), BOTH],
  ['shape numeric as text max only', textRun('run=max'), ['run=0']],
  ['shape numeric as text decimal', textRun('run=7.5'), BOTH],
  ['shape numeric as text spaced', textRun('run 74'), BOTH],
  ['shape numeric as text spaced max', textRun('run max'), BOTH],
  ['shape numeric as text max plus one', textRun('run=max+1'), BOTH],
  ['shape numeric as text upper max', textRun('run=MAX'), BOTH],
  ['shape numeric as text worded', textRun('run of 74'), BOTH],
  ['shape text any', textRun('run any'), 'pass'],
  ['rk after shape', probesSpec(['- S1: `Tests: <run:n> run, <passed:n> passed`, with R1: `passed = run`'], S1_ROWS), U],
  ['rk after rk', probesSpec([S1, '- R1: `passed < run`, R2: `run < passed`'], S1_ROWS), U],
  ['rk after shape no span', probesSpec(['- S1: `Tests: <run:n> run`; R1: run <= 9999'], STRUCT), U],
  ['shape double-backtick', FULL40, 'pass'],
  ['shape literal numbers', probesSpec(['- S1: `Tests: N run, M passed`'], STRUCT), 'pass'],
  ['rk before shape', look('- S1: see R1: `passed <= run`'), U],
  ['rk before shape prose', look('- S1: the check line; R1: `passed <= run`'), U],
  ['shape placeholder before span', probesSpec(['- S1: Tests: <run:n> run `## x`'], STRUCT), U],
  ['rk indented star', probesSpec([S1, '  * R1: `passed <= run`   '], [...S1_ROWS, 'R1 edge', 'R1 past']), 'pass'],
  // Grill-7's builder note: unbalanced bold still reads. That fails closed: the declaration only adds required rows.
  ['shape unbalanced bold', look('- **S2: `x`'), ['S2 missing', 'S2 stray', 'S2 twice']],
  ['shape unbalanced bold after', look('- S2:** `x`'), ['S2 missing', 'S2 stray', 'S2 twice']],
];

test('boundary probes: every row of job 48\'s table that missingBoundaryProbes decides', () => {
  for (const [label, spec, want] of PROBE_ROWS) {
    const { problems } = missingBoundaryProbes(spec);
    if (want === 'pass') assert.deepEqual(problems, [], label);
    else if (Array.isArray(want)) assert.deepEqual(uncovered(spec), want, label);
    else assert.ok(problems.some((p) => p.rule === want), `${label}: ${problems.map((p) => p.rule).join(', ')}`);
  }
});

test('boundary probes: no section or only a heading that does not read gives one probes-missing naming the anchors', () => {
  for (const spec of ['`afterGrill`\n`afterGrill`\nafterGrill and `autoMerge`\n', '`afterGrill` `autoMerge`\n### Boundary probes\n', '## Boundary probes:\n`afterGrill` `autoMerge`\n', '```\n## Boundary probes\n```\n`afterGrill` `autoMerge`\n']) {
    const r = missingBoundaryProbes(spec);
    assert.deepEqual([r.anchors, rules(r)], [['afterGrill', 'autoMerge'], ['probes-missing']], spec);
    assert.match(first(r.problems).message, /afterGrill, autoMerge.*"## Boundary probes"/);
  }
  assert.deepEqual(missingBoundaryProbes('# Spec\n\n## Plan\nExport CSV.\n'), { anchors: [], problems: [], via: [] });
  assert.deepEqual(rules(missingBoundaryProbes('## Boundary probes\n\nProse only.\n')), ['probe-no-shape', 'probe-table-empty'], 'a section is checked with no anchor');
});

test('boundary probes: the #40 rule passes in full, and as written misses exactly its zero, max, skipped and sum rows', () => {
  const variants = [FULL40, FULL40.replace(/\n/g, '\r\n'), `﻿${FULL40}`, FULL40.replace('| R1 edge |', '| `R1 edge` |'), FULL40.replace('no check line', 'no check \\| line')];
  for (const spec of variants) assert.deepEqual(missingBoundaryProbes(spec), { anchors: ['REVIEW_CONTRACT.md'], problems: [], via: [] });
  const asWritten = probesSpec(DECL40, [...ROWS40, '| cmd any | a | pass |', '| time any | b | pass |', '| run=74, passed=74 | c | pass |']);
  assert.deepEqual(uncovered(asWritten), ['R1 edge', 'R1 past', 'passed=0', 'passed=max', 'run=0', 'run=max', 'skipped', 'skipped=0', 'skipped=max']);
  assert.match(first(missingBoundaryProbes(asWritten).problems).message, /^Lesson L10: the spec names afterGrill/);
  const parsed = parseBoundaryProbes(FULL40);
  assert.ok(parsed);
  assert.deepEqual([parsed.sections, first(parsed.shapes).text.slice(0, 15), first(parsed.relations).names, parsed.rows.length], [1, '- PASS `<cmd>` ', ['passed', 'skipped', 'run'], 9]);
  assert.equal(parseBoundaryProbes('# Spec\n'), null);
});

test('boundary probes: placeholder names live in maps, and nothing throws on hostile input', () => {
  for (const name of ['constructor', 'valueof']) {
    assert.deepEqual(missingBoundaryProbes(probesSpec([`- S1: \`<${name}:n>\``], [...STRUCT, `${name}=0`, `${name}=max`])).problems, [], name);
    assert.deepEqual(uncovered(probesSpec([`- S1: \`<${name}:n>\``], STRUCT)), [name, `${name}=0`, `${name}=max`].sort(), name);
    assert.ok(rules(missingBoundaryProbes(probesSpec([S1], [...S1_ROWS, `${name}=0`]))).includes('probe-tag-unknown'), name);
  }
  // Decision 1's names are lower case from a letter, so toString and __proto__ are unreadable, never keys.
  for (const name of ['toString', '__proto__']) {
    assert.ok(rules(missingBoundaryProbes(probesSpec([`- S1: \`<${name}:n>\``], [...STRUCT, `${name}=0`]))).includes('placeholder-unreadable'), name);
  }
  const big = probesSpec([S1], Array.from({ length: 10000 }, (_, i) => `run=${i}`));
  for (const t of ['', null, undefined, '|', '## Boundary probes\n|', '## Boundary probes\n```\n- S1: `<x>`', big]) {
    ruleAnchors({ spec: t, diff: t });
    ruleAnchors(t);
    parseBoundaryProbes(t);
    missingProbesBeyond({ spec: t, text: t, file: 'f', diff: t });
    checkBuildNote({ spec: t, note: t, round: 1, diff: t });
    untyped(afterGrill, {}, 'clear', cfg, null, t);
    assert.ok(Array.isArray(missingBoundaryProbes(t).problems));
  }
  assert.deepEqual(rules(missingBoundaryProbes('## Boundary probes\n```\n- S1: `<x>`')), [U, 'probe-no-shape', 'probe-table-empty']);
});

// ---------------------------------------------------------------- I/O trace (lesson L14, job 89)
// Labels name the rows of job 89's Boundary probes table, or the criterion.

const TICKS = '`'.repeat(3);
// A spec whose Plan names tryMerge, with these lines under its "## I/O trace" heading.
const withTrace = (...lines: string[]): string => md('# Spec', '', '## I/O trace', ...lines, '', PLAN, '');
const NOT_NUMBERED = ['trace-not-numbered', 'trace-anchor-missing'];
const NO_SECTION = ['trace-missing', 'trace-anchor-missing'];
const UNTRACED = ['trace-anchor-missing'];
const ENDS = (heading: readonly string[]): string => md('## I/O trace', 'Prose only.', ...heading, '1. Add a check to tryMerge.');

const TRACE_ROWS: [string, string, string[]][] = [
  ['S1 missing', md('# Spec', PLAN), NO_SECTION],
  ['S1 twice', withTrace('Prose only.', '## I/O trace', '1. tryMerge reads job.json'), NOT_NUMBERED],
  ['S1 stray colon', md('## I/O trace:', '1. tryMerge reads job.json', PLAN), NO_SECTION],
  ['S2 missing', withTrace('Prose naming tryMerge.'), NOT_NUMBERED],
  ['S2 twice', withTrace('1. tryMerge pushes', '2. tryMerge cleans up'), []],
  ['S2 stray lead-in after', withTrace('1. tryMerge pushes the branch', 'A lead-in sentence.'), []],
  ['step=0', withTrace('0. tryMerge pushes'), []],
  ['step=max', withTrace('999999999. tryMerge pushes'), []],
  ['step=max+1', withTrace('1000000000. tryMerge pushes'), NOT_NUMBERED],
  ['text any', md('## I/O trace', "1) calls tryMerge, which throws to doMerge's caller", '', '## Plan', '1. Change `tryMerge` and `doMerge`.'), []],
  ['text in fence', withTrace('1. merge step', `   ${TICKS}`, '   tryMerge', `   ${TICKS}`), UNTRACED],
  ['text in deep fence', withTrace('1. merge step', `    ${TICKS}`, '    tryMerge', `    ${TICKS}`), UNTRACED],
  ['text after fence', withTrace('1. merge step', `   ${TICKS}`, '   code', TICKS, '   tryMerge pushes'), []],
  ['text after tab', withTrace('1.\ttryMerge pushes'), []],
  ['step ten', withTrace('10. tryMerge pushes'), []],
  ['step indented 4', withTrace('    1. tryMerge pushes'), NOT_NUMBERED],
  ['S1 stray case', md('## I/O Trace', '1. tryMerge pushes', PLAN), []],
  ['S1 stray two spaces', md('##  I/O trace', '1. tryMerge pushes', PLAN), NO_SECTION],
  ['S1 stray setext', md('I/O trace', '---', '1. tryMerge pushes', PLAN), NO_SECTION],
  ['text wrong anchor', md('## Goal', 'Change blockJob.', '## I/O trace', '1. tryMerge pushes', PLAN), UNTRACED],
  ['text in comment', withTrace('1. tryMerge <!-- pushes -->'), NOT_NUMBERED],
  ['text longer name', withTrace('1. tryMerged pushes'), UNTRACED],
  ['text nested', withTrace('1. merge', '   - tryMerge pushes'), []],
  ['text lazy', withTrace('1. merge', 'tryMerge pushes'), UNTRACED],
  ['text nbsp', withTrace(`1.${String.fromCharCode(0xa0)}tryMerge pushes`), NOT_NUMBERED],
  ['text crlf', withTrace('1. tryMerge pushes').replace(/\n/g, '\r\n'), []],
  ['S1 stray tab', md('##\tI/O trace', '1. tryMerge pushes', PLAN), NO_SECTION],
  ['S1 stray zero-width', md(`## I/O${String.fromCharCode(0x200b)} trace`, '1. tryMerge pushes', PLAN), []],
  ['S2 stray quote', withTrace('> 1. tryMerge pushes'), NOT_NUMBERED],
  ['text bracket form', md('## I/O trace', "1. commands['verdict'] runs", '', '## Plan', '1. Change `commands.verdict`.'), UNTRACED],
  ['S2 stray level 3', withTrace('### Steps', '1. tryMerge pushes'), []],
  ['S2 stray level 1', withTrace('# Other', '1. tryMerge pushes'), NOT_NUMBERED],
  ['text empty item', withTrace('1.', '   tryMerge pushes'), NOT_NUMBERED],
  ['text setext', withTrace('1. merge', '---', '   tryMerge'), UNTRACED],
  ['S1 stray commented heading', ENDS(['## Plan <!-- draft -->']), NOT_NUMBERED],
  ['S1 stray level 1 commented', ENDS(['# Next <!-- c -->']), NOT_NUMBERED],
  ['S1 stray heading in comment', md('## I/O trace', '<!--', '## Plan', '-->', '1. tryMerge pushes'), NOT_NUMBERED],
  ['S2 stray comment between', withTrace('1. tryMerge pushes', '<!-- note -->', '2. more'), []],
  ['text exempt after', md('## I/O trace', '1. tryMerge pushes', '## Out of scope', '- blockJob'), UNTRACED],
  ['S1 stray indented heading', ENDS([' ## Plan']), NOT_NUMBERED],
  ['S1 stray tab heading', ENDS(['##\tPlan']), NOT_NUMBERED],
  ['S1 stray bare hashes', ENDS(['##']), NOT_NUMBERED],
  ['S1 stray setext heading', ENDS(['Plan', '====']), NOT_NUMBERED],
  ['S2 stray thematic break', md('## I/O trace', '1. tryMerge pushes', '---', '2. blockJob fails'), UNTRACED],
  ['text fence opener', md('## I/O trace', `1. ${TICKS}`, '   tryMerge pushes', `   ${TICKS}`), NOT_NUMBERED],
  ['S2 stray table', withTrace('| 1. tryMerge |'), NOT_NUMBERED],
  ['text lazy then indented', withTrace('1. merge', 'lazy', '   tryMerge pushes'), UNTRACED],
  ['text blank then indented', withTrace('1. merge', '', '   tryMerge pushes'), []],
  ['S2 stray details', withTrace('<details>', '', '1. tryMerge pushes', '', '</details>'), []],
];

test('I/O trace: every row of job 89\'s Boundary probes table', () => {
  for (const [label, spec, want] of TRACE_ROWS) assert.deepEqual(trace(spec), want, label);
  const blockJob = first(missingIoTrace(defined(TRACE_ROWS.find(([l]) => l === 'text wrong anchor'))[1]).problems).message;
  assert.match(blockJob, /names `blockJob`/);
});

test('listProblems: missing, repeated, extra and empty lists, compared as exact strings (AC8)', () => {
  const none = { missing: [], duplicates: [] };
  assert.deepEqual(listProblems(['autoAnswerHeld', 'b'], ['afterGrill', 'autoAnswerHeld', 'b']), { missing: ['afterGrill'], duplicates: [] });
  assert.deepEqual(listProblems(['a', 'decideApproval', 'decideApproval'], ['a', 'decideApproval']), { missing: [], duplicates: ['decideApproval'] });
  assert.deepEqual(listProblems(['autoMerge', 'x', 'autoMerge', 'autoMerge'], ['autoMerge']), { missing: [], duplicates: ['autoMerge'] });
  assert.deepEqual(listProblems(['b', 'a', 'a', 'b'], ['a', 'b']), { missing: [], duplicates: ['b', 'a'] }, 'first-occurrence order');
  assert.deepEqual(listProblems(['a', 'decideSomethingNew', 'specCriteria'], ['a', 'specCriteria']), none);
  assert.deepEqual(listProblems([], ['a', 'b', 'c']), { missing: ['a', 'b', 'c'], duplicates: [] });
  const odd = ['function route(', 'path:factory.config.json', 'REVIEW_CONTRACT.md'];
  assert.deepEqual(listProblems(odd, odd), none);
  assert.deepEqual(listProblems(['function route', 'path:factory', 'REVIEW_CONTRACTxmd'], odd), { missing: odd, duplicates: [] });
  assert.deepEqual(listProblems(['afterGrill '], ['afterGrill']), { missing: ['afterGrill'], duplicates: [] });
});

test('I/O trace: no section, a traced spec, and a missing step (AC2 to AC4)', () => {
  const r = missingIoTrace(md('# Spec', '## Plan', 'Change `tryMerge`.'));
  assert.deepEqual([r.anchors, rules(r)], [['tryMerge'], NO_SECTION]);
  assert.ok(first(r.problems).message.startsWith('Lesson L14: the spec names tryMerge, which are steps of the job.mjs merge and gate flow. Add a "## I/O trace" section'));
  assert.match(nth(r.problems, 1).message, /^No numbered step of the "## I\/O trace" section names `tryMerge`\. Add one/);
  assert.deepEqual(missingIoTrace(withTrace('1. `tryMerge` reads job.json')), { anchors: ['tryMerge'], problems: [] });
  for (const step of ['1) tryMerge', '0. tryMerge', '123456789. tryMerge', '   1. tryMerge', '1. merge\n   - tryMerge pushes']) assert.deepEqual(trace(withTrace(step)), [], step);
  const both = missingIoTrace(md('## I/O trace', '1. tryMerge pushes', '', '## Plan', '1. Change `tryMerge` and `blockJob`.'));
  assert.deepEqual([both.anchors, rules(both)], [['tryMerge', 'blockJob'], UNTRACED]);
  assert.match(first(both.problems).message, /^Lesson L14: the spec names tryMerge, blockJob, which .*names `blockJob`\./);
});

test('I/O trace: Out of scope and Assumptions count, whole names and no anchor at all', () => {
  const parked = missingIoTrace(md('## Plan', 'x', '## Out of scope', '- tryMerge', '## Assumptions', '- `tryMerge`'));
  assert.deepEqual([parked.anchors, rules(parked)], [['tryMerge'], NO_SECTION]);
  assert.deepEqual(missingIoTrace(md('## Plan', TICKS, 'x', '## Out of scope', '- tryMerge')).anchors, ['tryMerge'], 'an unclosed fence loses the exemption');
  const fired = (text: string): string[] => missingIoTrace(md('## Plan', text)).anchors;
  assert.deepEqual([fired('call comment(job, ...)'), fired('then job.comment(job)')], [['comment('], ['comment(']]);
  for (const text of ['commentary', 'comments', 'recomment(job)', 'commands.verdicts', 'xtryMerge', 'tryMerged']) assert.deepEqual(fired(text), [], text);
  for (const spec of [md('## Plan', 'Export CSV.'), md('## I/O trace', '', '## Plan', 'x'), md('## I/O trace', 'Prose.', '- a bullet')]) {
    assert.deepEqual(missingIoTrace(spec), { anchors: [], problems: [] }, spec);
  }
});

test('I/O trace: a section with no numbered step, steps that do not count, and headings that are not the section (AC7 to AC9a)', () => {
  for (const lines of [['Prose naming tryMerge.'], ['- tryMerge'], ['1.tryMerge'], ['1. tryMerge <!-- c -->'], [`1. ${TICKS}`, '   tryMerge pushes', `   ${TICKS}`]]) {
    assert.deepEqual(trace(withTrace(...lines)), NOT_NUMBERED, lines.join(' / '));
  }
  for (const lines of [['Calls tryMerge.', '1. merge'], ['1. merge', `   ${TICKS}`, '   tryMerge', `   ${TICKS}`], ['1. merge', `    ${TICKS}`, '    tryMerge', `    ${TICKS}`],
    ['1. merge', '   <!-- tryMerge -->'], ['1. merge', 'tryMerge pushes'], ['1. merge', '## I/O trace', '1. tryMerge pushes']]) {
    assert.deepEqual(trace(withTrace(...lines)), UNTRACED, lines.join(' / '));
  }
  assert.deepEqual(trace(withTrace('1. merge step', `   ${TICKS}`, '   code', TICKS, '   tryMerge pushes')), []);
  for (const heading of ['### I/O trace', '## I/O trace:']) assert.deepEqual(trace(md(heading, '1. tryMerge pushes', PLAN)), NO_SECTION, heading);
  assert.deepEqual(trace(md(TICKS, '## I/O trace', TICKS, '1. tryMerge pushes', PLAN)), NO_SECTION, 'in a fence');
  assert.deepEqual(trace(md('<!--', '## I/O trace', '-->', '1. tryMerge pushes', PLAN)), NO_SECTION, 'in a comment');
  assert.deepEqual(trace(md('## i/o TRACE   ', '1. tryMerge pushes', PLAN)), []);
  for (const heading of [['## Plan <!-- draft -->'], ['# Next <!-- c -->'], [' ## Plan'], ['##\tPlan'], ['##'], ['Plan', '====']]) {
    assert.deepEqual(trace(ENDS(heading)), NOT_NUMBERED, heading.join(' / '));
  }
});

test('I/O trace: never throws, reads only string lists of anchors, and drops invisible characters (AC11)', () => {
  const empty = { anchors: [], problems: [] };
  for (const t of [null, undefined, 42, { tryMerge: 1 }, ['tryMerge']]) assert.deepEqual(missingIoTrace(t), empty, String(t));
  const spec = md('## Plan', 'Change `tryMerge`.');
  for (const traceAnchors of [undefined, 'tryMerge', [], [7, null, '']]) {
    assert.deepEqual(missingIoTrace(spec, { probes: { traceAnchors } }), empty, String(traceAnchors));
  }
  assert.deepEqual(missingIoTrace(spec, null), empty);
  assert.deepEqual(missingIoTrace(spec, { probes: { traceAnchors: [7, '', 'tryMerge'] } }).anchors, ['tryMerge']);
  assert.deepEqual(missingIoTrace(md('## Plan', `Change try${String.fromCharCode(0x200b)}Merge.`)).anchors, ['tryMerge']);
  const specOf = (lines: number): string => withTrace(...Array.from({ length: lines }, (_, i) => `${i}. tryMerge ${'x'.repeat(50)}`), TICKS, '<!--');
  assert.deepEqual(trace(specOf(20_000)), []);
  assertLinear('linear in the spec length', (lines) => { const spec = specOf(lines); return () => trace(spec); }, { small: 2_500, big: 20_000 });
});

// ---------------------------------------------------------------- Self-check (lesson L39, job 214)
// Fixture F of job 214's spec, one array entry per line; labels name the criterion or the Boundary probes row.

/** A fixture of exactly `N` lines, so a constant index into it reads a string. */
type Lines<N extends number, T = string, R extends T[] = []> = R['length'] extends N ? R : Lines<N, T, [...R, T]>;

const F_LINES: Lines<12> = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: a.txt exists.',
  '- [ ] AC2: b.txt exists.',
  '',
  '## Self-check',
  '',
  '| Criterion | Traced through | Excludes |',
  '|---|---|---|',
  '| AC1 | `writeA` in `src/a.js` | none |',
  '| AC2 | `writeB` (its loop gives a, then b) | files over 1 MB |',
];
// Where SC_F's Self-check heading, header, separator and rows sit in F_LINES.
const [SC_HEADING, SC_HEADER, SC_SEPARATOR, SC_ROW1, SC_ROW2] = [6, 8, 9, 10, 11] as const;
const SC_F = md(...F_LINES);
/** F after `change` edits a copy of its lines in place. */
const fWith = (change: (lines: Lines<12>) => void): string => { const lines: Lines<12> = [...F_LINES]; change(lines); return md(...lines); };
const scRow = (id: string, traced: string, excludes: string): string => `| ${id} | ${traced} | ${excludes} |`;
const ac1Traced = (traced: string): string => fWith((l) => { l[SC_ROW1] = scRow('AC1', traced, 'none'); });
const ac1Excludes = (excludes: string): string => fWith((l) => { l[SC_ROW1] = scRow('AC1', '`writeA` in `src/a.js`', excludes); });
const selfCheck = (spec: unknown): string[] => rules(missingSelfCheck(spec));
const SC_SEE = 'See "Self-check" in .claude/agents/factory-spec.md.';
const scUnreadable = (id: string, line: string): string => `The Self-check row for ${id} cannot be read: it needs exactly three cells, a Traced through cell with a code span naming the function, file, command, config key or spec rule its fixture and expected values were traced through, and an Excludes cell saying what a loop, filter or guard on that path skips, or none. Escape a pipe inside a cell as \\|. The row is: ${line}`;
const scTable = (reason: string): string => `The "## Self-check" section needs a table with the header | Criterion | Traced through | Excludes |, then a three-cell separator such as |---|---|---|, but ${reason}. ${SC_SEE}`;
const scMissingRow = (id: string): string => `${id} has no Self-check row; trace its fixture and expected values through the rules it cites before handing off (lesson L39).`;
const NO_SC = fWith((l) => l.splice(SC_HEADING));

test('Self-check: the result, criteria in specCriteria order and case, and inputs that owe no rows (AC1)', () => {
  assert.deepEqual(missingSelfCheck(SC_F), { criteria: ['AC1', 'AC2'], problems: [] });
  const onlySection = md('## Self-check', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC9 | `writeA` | none |');
  for (const input of [null, undefined, 42, {}, [null], '', onlySection]) {
    assert.deepEqual(missingSelfCheck(input), { criteria: [], problems: [] }, String(input));
  }
});

test('Self-check: no section outside a fence or comment is one problem naming every criterion (AC2)', () => {
  assert.deepEqual(missingSelfCheck(NO_SC), { criteria: ['AC1', 'AC2'], problems: [{ rule: 'self-check-missing',
    message: 'Add a "## Self-check" section: a table with the header | Criterion | Traced through | Excludes |, then |---|---|---|, and one row for each acceptance criterion (AC1, AC2) that names, in a code span, what its fixture and expected values were traced through (lesson L39). See "Self-check" in .claude/agents/factory-spec.md.' }] });
  const one = md('## Acceptance criteria', '- [ ] AC1: a.txt exists.');
  assert.match(first(missingSelfCheck(one).problems).message, /each acceptance criterion \(AC1\) that names/);
  const comment = fWith((l) => { l.splice(SC_HEADING, 0, '<!--'); l.push('-->'); });
  assert.deepEqual(selfCheck(comment), ['self-check-missing'], 'a heading inside an HTML comment');
  const invisible = fWith((l) => { l[SC_HEADING] = `## Self${String.fromCharCode(0x200b)}-check   `; });
  assert.deepEqual(selfCheck(invisible), [], 'invisible characters and trailing space');
});

test('Self-check: a section whose table cannot be read gives its reason (AC3)', () => {
  const noTable = fWith((l) => l.splice(SC_HEADER));
  assert.deepEqual(missingSelfCheck(noTable).problems, [{ rule: 'self-check-table-unreadable', message: scTable('it has no table outside a code block or HTML comment') }]);
  const noHeader = fWith((l) => l.splice(SC_HEADER, 1));
  assert.deepEqual(missingSelfCheck(noHeader).problems, [{ rule: 'self-check-table-unreadable', message: scTable('its first table line is |---|---|---|') }]);
  const noSeparator = fWith((l) => l.splice(SC_SEPARATOR, 1));
  assert.deepEqual(missingSelfCheck(noSeparator).problems, [{ rule: 'self-check-table-unreadable', message: scTable('the line under its header is not a three-cell separator') }]);
  const commented = fWith((l) => { l.splice(SC_HEADER, 0, '<!--'); l.push('-->'); });
  assert.deepEqual(missingSelfCheck(commented).problems, [{ rule: 'self-check-table-unreadable', message: scTable('it has no table outside a code block or HTML comment') }]);
});

test('Self-check: each criterion is classified by its rows, then unknown rows follow in table order (AC4)', () => {
  assert.deepEqual(selfCheck(fWith((l) => { l[SC_ROW2] = l[SC_ROW2].replace('AC2', 'AC1, AC2'); })), ['self-check-row-missing', 'self-check-row-unknown']);
  assert.deepEqual(selfCheck(fWith((l) => { l[SC_ROW1] = `  ${l[SC_ROW1]}`; })), ['self-check-row-missing', 'self-check-row-missing']);
  const noRows = missingSelfCheck(fWith((l) => l.splice(SC_ROW1)));
  assert.deepEqual(noRows.problems, [{ rule: 'self-check-row-missing', message: scMissingRow('AC1') }, { rule: 'self-check-row-missing', message: scMissingRow('AC2') }]);
  const mixed = fWith((l) => l.splice(SC_ROW1, 2, scRow('AC7', '`x`', 'none'), l[SC_ROW2], scRow('AC8', '`y`', 'none')));
  assert.deepEqual(missingSelfCheck(mixed).problems.map((p) => [p.rule, match0(p.message, /AC\d/)]),
    [['self-check-row-missing', 'AC1'], ['self-check-row-unknown', 'AC7'], ['self-check-row-unknown', 'AC8']]);
});

test('Self-check: the missing, repeated, unreadable and unknown row messages (AC5 to AC8)', () => {
  assert.deepEqual(missingSelfCheck(fWith((l) => l.splice(SC_ROW2, 1))).problems, [{ rule: 'self-check-row-missing',
    message: 'AC2 has no Self-check row; trace its fixture and expected values through the rules it cites before handing off (lesson L39).' }]);
  assert.deepEqual(missingSelfCheck(fWith((l) => l.push(l[SC_ROW2]))).problems, [{ rule: 'self-check-row-repeated',
    message: 'AC2 has 2 rows in the "## Self-check" table; give it exactly one.' }]);
  assert.deepEqual(selfCheck(fWith((l) => l.push(scRow('AC2', '`writeB`', '-')))), ['self-check-row-repeated'], 'repeated wins over unreadable');
  const dash = missingSelfCheck(ac1Excludes('-')).problems;
  assert.deepEqual(dash, [{ rule: 'self-check-row-unreadable', message: scUnreadable('AC1', '| AC1 | `writeA` in `src/a.js` | - |') }]);
  assert.ok(first(dash).message.includes(`as ${String.fromCharCode(92)}|. The row is`), 'the message names the escape as backslash and pipe');
  const ac3 = scRow('AC3', '`writeC`', 'none');
  assert.deepEqual(missingSelfCheck(fWith((l) => l.push(ac3))).problems, [{ rule: 'self-check-row-unknown',
    message: `The Self-check row ${ac3} names no acceptance criterion of this spec. Give each criterion its own row, with its id alone in the Criterion cell.` }]);
});

test('Self-check: probeKey matching and the code-span floor, where their near alternatives disagree (AC9)', () => {
  // An exact compare of **AC1** with AC1 finds no row; probeKey reads ac1 for both.
  assert.deepEqual(selfCheck(fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', '**AC1**'); })), []);
  // The words the code hold letters and are not TBD or a placeholder, so NEW_PROBE on the whole cell would pass them.
  assert.deepEqual(selfCheck(ac1Traced('the code')), ['self-check-row-unreadable']);
});

test('Self-check: names in the section fire no rule or trace anchor, unless a fence is left open (AC10)', () => {
  const traceName = DEFAULT_CONFIG.probes.traceAnchors[0];
  const spec = fWith((l) => { l[SC_ROW1] = scRow('AC1', '`afterGrill`', 'none'); l[SC_ROW2] = scRow('AC2', `\`${traceName}\``, 'none'); });
  assert.deepEqual(ruleAnchors({ spec }).spec, []);
  assert.deepEqual(missingIoTrace(spec), { anchors: [], problems: [] });
  assert.deepEqual(missingSelfCheck(spec).problems, []);
  assert.deepEqual(ruleAnchors({ spec: md(spec, '', '## Plan', '1. Change `afterGrill`.') }).spec, ['afterGrill']);
  const open = md(spec, '', TICKS);
  assert.deepEqual(ruleAnchors({ spec: open }).spec, ['afterGrill']);
  assert.deepEqual(missingIoTrace(open).anchors, [traceName]);
  assert.deepEqual(ruleAnchors({ spec: fWith((l) => { l[SC_HEADING] = '## SELF-CHECK'; l[SC_ROW1] = scRow('AC1', '`afterGrill`', 'none'); }) }).spec, [], 'any letter case');
});

test('Self-check: missingSelfCheck runs in linear time (AC13)', () => {
  const shapes: Record<string, (size: number) => string> = {
    'unclosed backtick runs': (size) => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return ac1Traced(s); },
    'repeated rows': (size) => fWith((l) => { while (l.join('\n').length < size) l.push(...Array(100).fill(l[SC_ROW2])); }),
    'n missing and n unknown': (size) => {
      const n = Math.floor(size / 40);
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      return md('## Acceptance criteria', ...ids.map((i) => `- [ ] AC${i}: x.`), '## Self-check', '| Criterion | Traced through | Excludes |', '|---|---|---|', ...ids.map((i) => scRow(`AC${n + i}`, '`x`', 'none')));
    },
    'unclosed comment above the heading': (size) => fWith((l) => { l.splice(SC_HEADING, 0, '<!--'); while (l.join('\n').length < size) l.push(...Array(100).fill(l[SC_ROW2])); }),
    'one long row of a| pairs': (size) => fWith((l) => { l[SC_ROW1] = `|${'a|'.repeat(size / 2)}`; }),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Self-check: ${label}`, (size) => { const spec = make(size); return () => missingSelfCheck(spec); });
});

// Job 214's Boundary probes table: [Probe, input, the rules missingSelfCheck gives, criteria when not AC1 and AC2].
const SELF_CHECK_PROBES: [string, string, string[], string[]?][] = [
  ['S1 missing', NO_SC, ['self-check-missing']],
  ['S1 twice', md(SC_F, '', '## Self-check', '', F_LINES[SC_HEADER], F_LINES[SC_SEPARATOR], F_LINES[SC_ROW1]), []],
  ['S1 stray (colon)', fWith((l) => { l[SC_HEADING] = '## Self-check:'; }), ['self-check-missing']],
  ['S1 stray (upper case)', fWith((l) => { l[SC_HEADING] = '## SELF-CHECK'; }), []],
  ['S1 stray (in a fence)', fWith((l) => { l.splice(SC_HEADING, 0, TICKS); l.push(TICKS); }), ['self-check-missing']],
  ['S1 stray (unclosed fence above)', fWith((l) => l.splice(SC_HEADING, 0, TICKS)), ['self-check-missing']],
  ['S1 stray (level three)', fWith((l) => { l[SC_HEADING] = '### Self-check'; }), ['self-check-missing']],
  ['S2 missing', fWith((l) => l.splice(SC_HEADER, 1)), ['self-check-table-unreadable']],
  ['S2 twice', fWith((l) => l.splice(SC_ROW1, 0, l[SC_HEADER])), ['self-check-row-unknown']],
  ['S2 stray (Traced alone)', fWith((l) => { l[SC_HEADER] = '| Criterion | Traced | Excludes |'; }), ['self-check-table-unreadable']],
  ['S2 stray (lower case)', fWith((l) => { l[SC_HEADER] = l[SC_HEADER].toLowerCase(); }), []],
  ['S2 stray (in a comment)', fWith((l) => { l.splice(SC_HEADER, 0, '<!--'); l.push('-->'); }), ['self-check-table-unreadable']],
  ['S2 stray (prose before)', fWith((l) => l.splice(SC_HEADER, 0, 'Each row was traced by hand.')), []],
  ['S3 missing', fWith((l) => l.splice(SC_SEPARATOR, 1)), ['self-check-table-unreadable']],
  ['S3 twice', fWith((l) => l.splice(SC_SEPARATOR, 0, l[SC_SEPARATOR])), ['self-check-row-unknown']],
  ['S3 stray (alignment colons)', fWith((l) => { l[SC_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', fWith((l) => { l[SC_SEPARATOR] = '|---|---|'; }), ['self-check-table-unreadable']],
  ['S4 missing', fWith((l) => l.splice(SC_ROW2, 1)), ['self-check-row-missing']],
  ['S4 twice', fWith((l) => l.push(l[SC_ROW2])), ['self-check-row-repeated']],
  ['S4 stray (fourth cell)', fWith((l) => { l[SC_ROW2] += ' extra |'; }), ['self-check-row-unreadable']],
  ['S4 stray (AC3 row)', fWith((l) => l.push(scRow('AC3', '`writeC`', 'none'))), ['self-check-row-unknown']],
  ['S4 stray (AC1, AC2)', fWith((l) => { l[SC_ROW2] = l[SC_ROW2].replace('AC2', 'AC1, AC2'); }), ['self-check-row-missing', 'self-check-row-unknown']],
  ['S4 stray (blank line between rows)', fWith((l) => l.splice(SC_ROW2, 0, '')), ['self-check-row-missing']],
  ['S4 stray (unescaped pipe in a span)', ac1Traced('`a|b`'), ['self-check-row-unreadable']],
  ['S4 stray (escaped pipe in a span)', ac1Traced(`\`a${String.fromCharCode(92)}|b\``), []],
  ['S4 stray (empty Criterion cell)', fWith((l) => l.push(scRow('', '`writeC`', 'none'))), ['self-check-row-unknown']],
  ['S4 stray (indented row)', fWith((l) => { l[SC_ROW1] = `  ${l[SC_ROW1]}`; }), ['self-check-row-missing', 'self-check-row-missing']],
  ['id bold', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', '**AC1**'); }), []],
  ['id lower', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', 'ac1'); }), []],
  ['id suffix', fWith((l) => { l[4] = l[4].replace('AC2', 'AC16a'); l[SC_ROW2] = l[SC_ROW2].replace('AC2', 'AC16a'); }), [], ['AC1', 'AC16A']],
  ['id invisible', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', `AC${String.fromCharCode(0x200b)}1`); }), []],
  ['id fullstop', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', 'AC1.'); }), ['self-check-row-missing', 'self-check-row-unknown']],
  ['traced file', ac1Traced('`README.md`'), []],
  ['traced prose', ac1Traced('the code'), ['self-check-row-unreadable']],
  ['traced tbd', ac1Traced('`TBD`'), ['self-check-row-unreadable']],
  ['traced placeholder', ac1Traced('`<fn>`'), ['self-check-row-unreadable']],
  ['traced underscore', ac1Traced('`_`'), ['self-check-row-unreadable']],
  ['traced mixed', ac1Traced('`TBD` then `writeA`'), []],
  ['traced unclosed', ac1Traced('`writeA'), ['self-check-row-unreadable']],
  ['traced anchor', ac1Traced('`afterGrill`'), []],
  ['traced plan', md(ac1Traced('`afterGrill`'), '', '## Plan', '1. Change `afterGrill`.'), []],
  ['note empty', ac1Traced('`writeA`'), []],
  ['note words', SC_F, []],
  ['excludes bold', ac1Excludes('**none**'), []],
  ['excludes dash', ac1Excludes('-'), ['self-check-row-unreadable']],
  ['excludes empty', ac1Excludes(''), ['self-check-row-unreadable']],
  ['excludes tbd', ac1Excludes('TBD.'), ['self-check-row-unreadable']],
  ['excludes placeholder', ac1Excludes('<x>'), ['self-check-row-unreadable']],
];

test('Self-check: every row of the Boundary probes table', () => {
  for (const [label, input, expected, criteria = ['AC1', 'AC2']] of SELF_CHECK_PROBES) {
    const r = missingSelfCheck(input);
    assert.deepEqual([rules(r), r.criteria], [expected, criteria], label);
  }
  assert.deepEqual(ruleAnchors({ spec: ac1Traced('`afterGrill`') }).spec, [], 'traced anchor fires no rule anchor');
  assert.deepEqual(ruleAnchors({ spec: md(ac1Traced('`afterGrill`'), '', '## Plan', '1. Change `afterGrill`.') }).spec, ['afterGrill'], 'traced plan fires it');
});

// ---------------------------------------------------------------- blankCode (issue #272)
// blankCode is private; these tests reach it through missingSelfCheck (comment markers) and parseGrill (positions).

/** F with `p` as line 6, the blank line above its Self-check heading: an opener left live on it hides the heading. */
const scLine = (p: string): string => fWith((l) => { l[SC_HEADING - 1] = p; });
// The regex blankCode was before issue #272, kept as the oracle. The back-reference's backslash is built at runtime.
const OLD_BLANK_CODE = new RegExp(`(?<!\`)(\`+)(?!\`)(.*?[^\`])${String.fromCharCode(92)}1(?!\`)`, 'g');
const oldBlankCode = (line: string): string => line.replace(OLD_BLANK_CODE, (m) => ' '.repeat(m.length));
/** Whether the old blankCode leaves a comment opened on `line`: its last marker outside code is an opener. */
const oldOpens = (line: string): boolean => [...oldBlankCode(line).matchAll(/<!--|-->/g)].at(-1)?.[0] === '<!--';

test('blankCode treats comment markers as the old regex did, on every short line (AC1, #272)', () => {
  let opened = 0;
  for (const seq of blankCodeSequences()) {
    const line = `z ${seq}z`;
    const opens = oldOpens(line);
    if (opens) opened++;
    assert.deepEqual(rules(missingSelfCheck(scLine(line))), opens ? ['self-check-missing'] : [], JSON.stringify(line));
  }
  assert.equal(opened, 13_693);
});

// Job 272's Boundary probes table: [Probe, line 6 of F, the rules missingSelfCheck gives].
const BLANK_CODE_PROBES: [string, string, string[]][] = [
  ['S1 missing, S2 missing, S3 missing', '', []],
  ['S1 twice', '`<!--x` `<!--y`', []],
  ['S1 stray (no closing backtick)', '`<!--x', ['self-check-missing']],
  ['S1 stray (CR mid-body)', `\`<!--a${CR_CHAR}b\``, ['self-check-missing']],
  ['S1 stray (LS mid-body)', `\`<!--a${LS_CHAR}b\``, ['self-check-missing']],
  ['S1 stray (closed by two backticks)', '`<!--x``', ['self-check-missing']],
  ['S1 stray (opened by two backticks)', '``<!--x`', ['self-check-missing']],
  ['S1 stray (double run without partner)', '`` `<!--x`', []],
  ['S1 stray (opener after the span)', '`a` <!--', ['self-check-missing']],
  ['S1 stray (comment closes on its line)', '`a` <!-- -->', []],
  ['body any', '`<!-- -- a b`', []],
  ['body backticks', '`<!--a``b`', []],
  ['body far', `\`<!--a${CR_CHAR}\`\`b\``, ['self-check-missing']],
  ['S2 twice', '``<!--`x`` ``<!--`y``', []],
  ['S2 stray (closed by one backtick)', '``<!--`x`', ['self-check-missing']],
  ['S2 stray (closed by three backticks)', '``<!--`x```', ['self-check-missing']],
  ['inner any', '``<!--`a b``', []],
  ['S3 twice', `\`<!--${CR_CHAR}\` \`<!--${LS_CHAR}\``, []],
  ['S3 stray', `\`<!--${CR_CHAR}${CR_CHAR}\``, ['self-check-missing']],
  ['end cr', `\`<!--${CR_CHAR}\``, []],
  ['end ls', `\`<!--${LS_CHAR}\``, []],
  ['end ps', `\`<!--${PS_CHAR}\``, []],
];

test('blankCode: every row of the Boundary probes table (AC2, #272)', () => {
  for (const [label, line, expected] of BLANK_CODE_PROBES) assert.deepEqual(rules(missingSelfCheck(scLine(line))), expected, label);
});

test('blankCode runs in linear time on backtick runs (#272)', () => {
  const runs = (size: number, after: (run: string) => string): string => { let s = ''; for (let k = 1; s.length < size; k++) s += after(BT.repeat(k)); return s; };
  const shapes: Record<string, [(size: number) => string, GrowthOptions?]> = {
    'unclosed runs': [(size) => runs(size, (r) => `${r}a`), { big: 400_000 }],
    'unclosed runs, each followed by LS': [(size) => runs(size, (r) => `${r}a${LS_CHAR}`)],
    'CRs between two backticks': [(size) => `${BT}${CR_CHAR.repeat(size)}${BT}`],
    'closed spans': [(size) => '`a` '.repeat(size / 4)],
    'unclosed runs, each followed by CR': [(size) => runs(size, (r) => `${r}${CR_CHAR}a`)],
  };
  for (const [label, [make, options]] of Object.entries(shapes)) {
    assertLinear(`blankCode: ${label}`, (size) => { const spec = scLine(make(size)); return () => missingSelfCheck(spec); }, options);
  }
});

// ---------------------------------------------------------------- Tests that change (lesson L91, job 256)
// Fixture T of job 256's spec, one array entry per line; labels name the criterion or the Boundary probes row.

const T_LINES: Lines<14> = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: the list grows.',
  '',
  '## Plan',
  '1. Append `missingX` to `probes.anchors`.',
  '',
  '## Tests that change',
  '',
  '| Name | Where | Change |',
  '|---|---|---|',
  '| `probes.anchors` | `test/core.test.mjs` | READERS ends with `missingX` |',
  '| `CHECK_KINDS` | none | `grep -rn CHECK_KINDS test bench/cases` |',
];
// Where T's Plan, section heading, header, separator and rows sit in T_LINES (lines 6, 7, 9, 11, 12, 13 and 14).
const [TI_PLAN, TI_PLAN_LINE, TI_HEADING, TI_HEADER, TI_SEPARATOR, TI_R13, TI_R14] = [5, 6, 8, 10, 11, 12, 13] as const;
const TI_T = md(...T_LINES);
/** T after `change` edits a copy of its lines in place. */
const tWith = (change: (lines: Lines<14>) => void): string => { const lines: Lines<14> = [...T_LINES]; change(lines); return md(...lines); };
const tiRow = (name: string, where: string, change: string): string => `| ${name} | ${where} | ${change} |`;
const r13 = (name: string, where: string, change: string): string => tWith((l) => { l[TI_R13] = tiRow(name, where, change); });
const r14 = (where: string, change: string): string => tWith((l) => { l[TI_R14] = tiRow('`CHECK_KINDS`', where, change); });
const R13_NAME = '`probes.anchors`';
const R13_WHERE = '`test/core.test.mjs`';
const R13_CHANGE = 'READERS ends with `missingX`';
const TI_NO_SECTION = tWith((l) => l.splice(TI_HEADING));
const testImpact = (spec: unknown, cfg?: unknown): string[] => rules(missingTestImpact(spec, cfg));
const TI_NBSP = String.fromCharCode(0xa0);
const TI_SEE = 'See "Tests that change" in .claude/agents/factory-spec.md.';
const tiPrefix = (names: string): string => `Lesson L91: the Plan changes ${names}, whose whole value or order tests pin. `;
const TI_MISSING = 'Add a "## Tests that change" section: a table with the header | Name | Where | Change |, then |---|---|---|, and for each name the Plan changes, one row per test or bench line that asserts on it (a file in a code span, then its new expected value), or one row with Where none and the search you ran in a code span. See "Tests that change" in .claude/agents/factory-spec.md.';
const tiRowMissing = (name: string): string => `Plan changes ${name} but ## Tests that change lists no assertion on it; grep test/ and bench/cases/ for deepEqual and fixtures on ${name} and give each line its new value. ${TI_SEE}`;
const tiTable = (reason: string): string => `The "## Tests that change" section needs a table with the header | Name | Where | Change |, then a three-cell separator such as |---|---|---|, but ${reason}. ${TI_SEE}`;
const tiUnreadable = (line: string): string => `The Tests that change row ${line} cannot be read: it needs exactly three cells, a Name cell with a code span naming what changes, a Where cell holding a file in a code span or the word none, and a Change cell holding the new expected value, or on a none row the search you ran in a code span. Escape a pipe inside a cell as ${BACKSLASH}|. ${TI_SEE}`;

test('Tests that change: the result, and inputs and configs that owe nothing (AC1)', () => {
  assert.deepEqual(missingTestImpact(TI_T), { anchors: ['probes.anchors'], problems: [] });
  for (const input of [null, undefined, 42, {}, [null], '', tWith((l) => l.splice(TI_PLAN, 3))]) {
    assert.deepEqual(missingTestImpact(input), { anchors: [], problems: [] }, String(input));
  }
  const configs = [null, {}, { probes: {} }, { probes: { testAnchors: [] } }, { probes: { testAnchors: 'probes.anchors' } }, { probes: { testAnchors: [7, null, ''] } }];
  for (const cfg of configs) assert.deepEqual(missingTestImpact(TI_NO_SECTION, cfg), { anchors: [], problems: [] }, JSON.stringify(cfg));
  assert.deepEqual(missingTestImpact(TI_NO_SECTION, { probes: { testAnchors: [7, null, '', 'probes.anchors'] } }).anchors, ['probes.anchors']);
});

test('Tests that change: the names the first Plan section names, in list order (AC2)', () => {
  const anchors = (spec: unknown, cfg?: unknown): string[] => missingTestImpact(spec, cfg).anchors;
  const plan = (...lines: string[]): string => md('# Spec', '', '## Plan', ...lines);
  assert.deepEqual(anchors(TI_NO_SECTION, { probes: { testAnchors: ['probes.anchors', 'probes.anchors'] } }), ['probes.anchors'], 'a name listed twice');
  assert.deepEqual(anchors(md('## Plan (ordered)', '1. `probes.anchors`')), [], 'a Plan heading with more words');
  assert.deepEqual(anchors(md('## Plan', '1. Append `missingX`.', '', '## Plan', '1. `probes.anchors`')), [], 'a second Plan section');
  assert.deepEqual(anchors(md('## Acceptance criteria', '- [ ] AC1: `probes.anchors` grows.', '', '## Plan', '1. x.')), [], 'a criterion');
  assert.deepEqual(anchors(md('## Plan', '1. x.', '', '## Out of scope', '', '- `probes.anchors`')), [], 'Out of scope');
  assert.deepEqual(anchors(plan('1. x.', '### Step two', '2. `probes.anchors`')), ['probes.anchors'], 'a level three heading does not end the Plan');
  assert.deepEqual(anchors(plan(TICKS, 'x', '', '## Out of scope', '', '- probes.anchors')), ['probes.anchors'], 'an unclosed fence runs to the end');
  assert.deepEqual(anchors(plan('1. `probes.anchorsList` and `xparseGrill`')), [], 'whole names only');
  const routing = { probes: { testAnchors: ['routing'] } };
  assert.deepEqual(anchors(plan('1. Change the routing table.'), routing), [], 'a lower-case name in prose');
  assert.deepEqual(anchors(plan('1. Change `routing`.'), routing), ['routing'], 'a lower-case name in a span');
  assert.deepEqual(anchors(plan('<!-- `probes.anchors` -->')), ['probes.anchors'], 'an HTML comment is read');
});

test('Tests that change: only the Plan, in list order, where specAnchors disagrees (AC2, lesson L52)', () => {
  const alternative = (spec: unknown): string[] => ruleAnchors({ spec }, { probes: { anchors: DEFAULT_CONFIG.probes.testAnchors } }).spec;
  const criterion = md('## Acceptance criteria', '- [ ] AC1: `probes.anchors` grows.', '## Plan', '1. Append `missingX`.');
  const order = md('## Plan', '1. `parseGrill` then', '2. `probes.anchors`');
  assert.deepEqual([missingTestImpact(criterion).anchors, alternative(criterion), missingTestImpact(order).anchors, alternative(order)],
    [[], ['probes.anchors'], ['probes.anchors', 'parseGrill'], ['parseGrill', 'probes.anchors']]);
});

test('Tests that change: no section gives the section problem and one row problem per name (AC3)', () => {
  assert.deepEqual(missingTestImpact(TI_NO_SECTION), { anchors: ['probes.anchors'], problems: [
    { rule: 'tests-change-missing', message: tiPrefix('probes.anchors') + TI_MISSING },
    { rule: 'tests-change-row-missing', message: tiRowMissing('probes.anchors') },
  ] });
  assert.equal(first(missingTestImpact(TI_NO_SECTION).problems).message, 'Lesson L91: the Plan changes probes.anchors, whose whole value or order tests pin. Add a "## Tests that change" section: a table with the header | Name | Where | Change |, then |---|---|---|, and for each name the Plan changes, one row per test or bench line that asserts on it (a file in a code span, then its new expected value), or one row with Where none and the search you ran in a code span. See "Tests that change" in .claude/agents/factory-spec.md.');
  assert.equal(nth(missingTestImpact(TI_NO_SECTION).problems, 1).message, 'Plan changes probes.anchors but ## Tests that change lists no assertion on it; grep test/ and bench/cases/ for deepEqual and fixtures on probes.anchors and give each line its new value. See "Tests that change" in .claude/agents/factory-spec.md.');
});

test('Tests that change: a section whose table cannot be read gives its reason (AC4)', () => {
  const table = (spec: unknown): Probe[] => missingTestImpact(spec).problems;
  const expect = (reason: string): Probe[] => [{ rule: 'tests-change-table-unreadable', message: tiPrefix('probes.anchors') + tiTable(reason) }, { rule: 'tests-change-row-missing', message: tiRowMissing('probes.anchors') }];
  assert.deepEqual(table(tWith((l) => l.splice(TI_HEADER))), expect('it has no table outside a code block or HTML comment'));
  assert.deepEqual(table(tWith((l) => { l[TI_HEADER] = '| Name | File | Change |'; })), expect('its first table line is | Name | File | Change |'));
  assert.deepEqual(table(tWith((l) => l.splice(TI_SEPARATOR, 1))), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(tWith((l) => { l[TI_SEPARATOR] = '|---|---|'; })), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(tWith((l) => { l[TI_HEADER] = '| name | where | change |'; })), []);
  assert.deepEqual(table(tWith((l) => l.splice(TI_HEADER, 0, 'Each row was found by grep.', ''))), []);
});

test('Tests that change: every row is read in table order by the decision table (AC5)', () => {
  const cases: [string, string, string[]][] = [
    ['not 3 cells', r13(R13_NAME, R13_WHERE, `${R13_CHANGE} | extra`), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['no qualifying Name span', r13('probes.anchors', R13_WHERE, R13_CHANGE), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['none row with a search', r13(R13_NAME, 'none', '`grep -rn probes.anchors test`'), []],
    ['none row without a search', r13(R13_NAME, 'none', 'searched'), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['file row with prose', r13(R13_NAME, R13_WHERE, 'the list gains one name'), []],
    ['file row, empty Change', r13(R13_NAME, R13_WHERE, ''), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['file row, dash Change', r13(R13_NAME, R13_WHERE, '-'), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['file row, TBD. Change', r13(R13_NAME, R13_WHERE, 'TBD.'), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['no qualifying Where span', r13(R13_NAME, 'the tests', R13_CHANGE), ['tests-change-row-unreadable', 'tests-change-row-missing']],
  ];
  for (const [label, spec, want] of cases) assert.deepEqual(testImpact(spec), want, label);
  for (const where of ['**None.**', '`none`', `none${TI_NBSP}`, 'n_o_n_e']) assert.deepEqual(testImpact(r14(where, '`grep -rn x test`')), [], where);
  const searched = tiRow('`CHECK_KINDS`', 'none', 'searched');
  assert.deepEqual(missingTestImpact(r14('none', 'searched')).problems, [{ rule: 'tests-change-row-unreadable', message: tiPrefix('probes.anchors') + tiUnreadable(searched) }]);
  assert.ok(first(missingTestImpact(r14('none', 'searched')).problems).message.includes(`as ${BACKSLASH}|. See`), 'the message names the escape as backslash and pipe');
});

test('Tests that change: a name is covered by a readable row whose Name span names it (AC6)', () => {
  assert.deepEqual(testImpact(tWith((l) => l.splice(TI_R13, 1))), ['tests-change-row-missing']);
  assert.deepEqual(testImpact(tWith((l) => l.splice(TI_R13, 0, l[TI_R13]))), []);
  const both = tWith((l) => { l[TI_PLAN_LINE] = '1. Append `missingX` to `probes.anchors` and `parseGrill`.'; });
  assert.deepEqual(missingTestImpact(both).problems, [{ rule: 'tests-change-row-missing', message: tiPrefix('probes.anchors, parseGrill') + tiRowMissing('parseGrill') }]);
  const covered = tWith((l) => { l[TI_PLAN_LINE] = '1. Append `missingX` to `probes.anchors` and `parseGrill`.'; l[TI_R13] = tiRow('`probes.anchors`, `parseGrill`', R13_WHERE, R13_CHANGE); });
  assert.deepEqual(missingTestImpact(covered), { anchors: ['probes.anchors', 'parseGrill'], problems: [] });
  assert.deepEqual(testImpact(r13('`DEFAULT_CONFIG.probes.anchors`', R13_WHERE, R13_CHANGE)), []);
  assert.deepEqual(testImpact(r13('`probes.anchorsList`', R13_WHERE, R13_CHANGE)), ['tests-change-row-missing']);
  assert.deepEqual(testImpact(r13(R13_NAME, 'none', '`grep -rn probes.anchors test bench/cases`')), []);
});

test('Tests that change: problem order and the L91 prefix on the first problem (AC7)', () => {
  const two = missingTestImpact(md('## Plan', '1. `parseGrill` then', '2. `probes.anchors`'));
  assert.deepEqual(rules(two), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing']);
  assert.ok(first(two.problems).message.startsWith('Lesson L91: the Plan changes probes.anchors, parseGrill,'), first(two.problems).message);
  assert.deepEqual(two.problems.slice(1).map((p) => p.message), [tiRowMissing('probes.anchors'), tiRowMissing('parseGrill')]);
  const empty = missingTestImpact(r13(R13_NAME, R13_WHERE, ''));
  assert.deepEqual(rules(empty), ['tests-change-row-unreadable', 'tests-change-row-missing']);
  assert.ok(first(empty.problems).message.startsWith('Lesson L91: the Plan changes probes.anchors, whose whole value or order tests pin. The Tests that change row'), first(empty.problems).message);
  const mixed = missingTestImpact(tWith((l) => l.splice(TI_R13, 2, tiRow('`a`', 'none', 'x'), tiRow('`b`', 'x', 'y'))));
  assert.deepEqual(mixed.problems.map((p) => [p.rule, p.message.match(/\| `[ab]`/)?.[0] ?? null]),
    [['tests-change-row-unreadable', '| `a`'], ['tests-change-row-unreadable', '| `b`'], ['tests-change-row-missing', null]]);
});

test('Tests that change: missingTestImpact runs in linear time (AC8)', () => {
  const runs = (size: number): string => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return s; };
  const grow = (lines: string[], size: number, row: string): void => { while (lines.join('\n').length < size) lines.push(...Array(100).fill(row)); };
  const section = T_LINES.slice(TI_HEADING);
  const shapes: Record<string, (size: number) => string> = {
    'unclosed backtick runs in the Plan': (size) => md('## Plan', `\`probes.anchors\` ${runs(size)}`, '', ...section),
    'repeated rows': (size) => tWith((l) => grow(l, size, l[TI_R13])),
    'near-miss names': (size) => md('## Plan', `${'probes.anchorsX '.repeat(size / 16)}\`probes.anchors\``, '', ...section),
    'unclosed comment above the heading': (size) => tWith((l) => { l.splice(TI_HEADING, 0, '<!--'); l.push('a'.repeat(size)); }),
    'one long row of a| pairs': (size) => tWith((l) => { l[TI_R13] = `|${'a|'.repeat(size / 2)}`; }),
    'every row unreadable': (size) => { const l = [...T_LINES.slice(0, TI_R13)]; for (let i = 0; l.join('\n').length < size; i++) l.push(`| \`n${i}\` | \`f\` |  |`); return md(...l); },
    'unclosed backtick runs in a Change cell': (size) => r13(R13_NAME, R13_WHERE, runs(size)),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Tests that change: ${label}`, (size) => { const spec = make(size); return () => missingTestImpact(spec); });
});

// Job 256's Boundary probes table: [Probe, input, the rules missingTestImpact gives, anchors when not probes.anchors, cfg].
const BOTH_FIRED = ['probes.anchors', 'CHECK_KINDS'];
const ROW_LOST = ['tests-change-row-unreadable', 'tests-change-row-missing'];
const TABLE_LOST = ['tests-change-table-unreadable', 'tests-change-row-missing'];
const ROUTING = { probes: { testAnchors: ['routing'] } };
const TESTS_CHANGE_PROBES: [string, string, string[], string[]?, unknown?][] = [
  ['S1 missing', TI_NO_SECTION, ['tests-change-missing', 'tests-change-row-missing']],
  ['S1 twice', md(TI_T, '', '## Tests that change', '', T_LINES[TI_HEADER], T_LINES[TI_SEPARATOR]), []],
  ['S1 stray (colon)', tWith((l) => { l[TI_HEADING] = '## Tests that change:'; }), ['tests-change-missing', 'tests-change-row-missing']],
  ['S1 stray (upper case)', tWith((l) => { l[TI_HEADING] = '## TESTS THAT CHANGE'; }), []],
  ['S1 stray (level three)', tWith((l) => { l[TI_HEADING] = '### Tests that change'; }), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing'], BOTH_FIRED],
  ['S1 stray (in a fence)', tWith((l) => { l.splice(TI_HEADING, 0, TICKS); l.push(TICKS); }), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing'], BOTH_FIRED],
  ['S1 stray (in a comment)', tWith((l) => { l.splice(TI_HEADING, 0, '<!--'); l.push('-->'); }), ['tests-change-missing', 'tests-change-row-missing']],
  ['S1 stray (above the Plan)', tWith((l) => l.splice(TI_PLAN, 0, ...l.splice(TI_HEADING), '')), []],
  ['S2 missing', tWith((l) => l.splice(TI_HEADER, 1)), TABLE_LOST],
  ['S2 twice', tWith((l) => l.splice(TI_R13, 0, l[TI_HEADER])), ['tests-change-row-unreadable']],
  ['S2 stray (lower case)', tWith((l) => { l[TI_HEADER] = l[TI_HEADER].toLowerCase(); }), []],
  ['S2 stray (File)', tWith((l) => { l[TI_HEADER] = '| Name | File | Change |'; }), TABLE_LOST],
  ['S2 stray (prose before)', tWith((l) => l.splice(TI_HEADER, 0, 'Each row was found by grep.', '')), []],
  ['S3 missing', tWith((l) => l.splice(TI_SEPARATOR, 1)), TABLE_LOST],
  ['S3 twice', tWith((l) => l.splice(TI_SEPARATOR, 0, l[TI_SEPARATOR])), ['tests-change-row-unreadable']],
  ['S3 stray (alignment colons)', tWith((l) => { l[TI_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', tWith((l) => { l[TI_SEPARATOR] = '|---|---|'; }), TABLE_LOST],
  ['S4 missing', tWith((l) => l.splice(TI_R13, 1)), ['tests-change-row-missing']],
  ['S4 twice', tWith((l) => l.splice(TI_R13, 0, l[TI_R13])), []],
  ['S4 stray (fourth cell)', tWith((l) => { l[TI_R13] += ' extra |'; }), ROW_LOST],
  ['S4 stray (blank line)', tWith((l) => l.splice(TI_R13, 0, '')), ['tests-change-row-missing']],
  ['S4 stray (indented)', tWith((l) => { l[TI_R13] = `  ${l[TI_R13]}`; }), ['tests-change-row-missing']],
  ['S4 stray (unescaped pipe)', r13(R13_NAME, R13_WHERE, '`a|b`'), ROW_LOST],
  ['S4 stray (escaped pipe)', r13(R13_NAME, R13_WHERE, `\`a${BACKSLASH}|b\``), []],
  ['name bare', r13('probes.anchors', R13_WHERE, R13_CHANGE), ROW_LOST],
  ['name qualified', r13('`DEFAULT_CONFIG.probes.anchors`', R13_WHERE, R13_CHANGE), []],
  ['name longer', r13('`probes.anchorsList`', R13_WHERE, R13_CHANGE), ['tests-change-row-missing']],
  ['name tbd', r13('`TBD`', R13_WHERE, R13_CHANGE), ROW_LOST],
  ['name bold', r13(`**${R13_NAME}**`, R13_WHERE, R13_CHANGE), []],
  ['name invisible', r13(`\`probes.${String.fromCharCode(0x200b)}anchors\``, R13_WHERE, R13_CHANGE), []],
  ['name second', tWith((l) => { l[TI_PLAN_LINE] += ' Then `parseGrill`.'; }), ['tests-change-row-missing'], ['probes.anchors', 'parseGrill']],
  ['name both', tWith((l) => { l[TI_PLAN_LINE] += ' Then `parseGrill`.'; l[TI_R13] = tiRow('`probes.anchors`, `parseGrill`', R13_WHERE, R13_CHANGE); }), [], ['probes.anchors', 'parseGrill']],
  ['name criteria', md('## Acceptance criteria', '- [ ] AC1: `probes.anchors` grows.', '', '## Plan', '1. Append `missingX`.'), [], []],
  ['name outside', md('## Plan', '1. Append `missingX`.', '', '## Out of scope', '', '- `probes.anchors`'), [], []],
  ['name heading', md('## Plan (ordered)', '1. Append to `probes.anchors`.'), [], []],
  ['name later', md('## Plan', '1. Append `missingX`.', '', '## Plan', '1. Append to `probes.anchors`.'), [], []],
  ['name fence', md('## Plan', `${TICKS}js`, 'probes.anchors.push(x)', TICKS), ['tests-change-missing', 'tests-change-row-missing']],
  ['name comment', md('## Plan', '<!-- probes.anchors -->'), ['tests-change-missing', 'tests-change-row-missing']],
  ['name unclosed', md('## Plan', TICKS, 'x', '', '## Out of scope', '', '- probes.anchors'), ['tests-change-missing', 'tests-change-row-missing']],
  ['name order', md('## Plan', '1. `parseGrill` then', '2. `probes.anchors`'), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing'], ['probes.anchors', 'parseGrill']],
  ['name lower', md('## Plan', '1. Change the routing table.'), [], [], ROUTING],
  ['name lowerspan', md('## Plan', '1. Change `routing`.'), ['tests-change-missing', 'tests-change-row-missing'], ['routing'], ROUTING],
  ['name off', TI_NO_SECTION, [], [], { probes: { testAnchors: [] } }],
  ['file line', r13(R13_NAME, '`test/core.test.mjs:5323`', R13_CHANGE), []],
  ['file bare', r13(R13_NAME, 'test/core.test.mjs', R13_CHANGE), ROW_LOST],
  ['file placeholder', r13(R13_NAME, '`<file>`', R13_CHANGE), ROW_LOST],
  ['value empty', r13(R13_NAME, R13_WHERE, ''), ROW_LOST],
  ['value dash', r13(R13_NAME, R13_WHERE, '-'), ROW_LOST],
  ['value tbd', r13(R13_NAME, R13_WHERE, 'TBD.'), ROW_LOST],
  ['value prose', r13(R13_NAME, R13_WHERE, 'the list gains one name'), []],
  ['S5 missing', tWith((l) => l.splice(TI_R14, 1)), []],
  ['S5 twice', tWith((l) => l.push(l[TI_R14])), []],
  ['S5 stray', r14('none found', '`grep -rn CHECK_KINDS test bench/cases`'), ['tests-change-row-unreadable']],
  ['other bold', r14('**None.**', '`grep -rn CHECK_KINDS test bench/cases`'), []],
  ['other span', r14('`none`', '`grep -rn CHECK_KINDS test bench/cases`'), []],
  ['other nbsp', r14(`none${TI_NBSP}`, '`grep -rn CHECK_KINDS test bench/cases`'), []],
  ['other anchor', r13(R13_NAME, 'none', '`grep -rn probes.anchors test bench/cases`'), []],
  ['search prose', r14('none', 'searched the tests'), ['tests-change-row-unreadable']],
  ['search tbd', r14('none', '`TBD`'), ['tests-change-row-unreadable']],
  ['search placeholder', r14('none', '`<search>`'), ['tests-change-row-unreadable']],
];

test('Tests that change: every row of the Boundary probes table', () => {
  for (const [label, input, expected, anchors = ['probes.anchors'], cfg] of TESTS_CHANGE_PROBES) {
    const r = missingTestImpact(input, cfg);
    assert.deepEqual([rules(r), r.anchors], [expected, anchors], label);
  }
});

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

// ---- Decision tables (lesson L41, job 216)

// Fixture G of job 216's spec, as lines; dtWith edits a copy (null drops a line) and ends it with one line break.
/** A line of G as a test writes it: null drops it. */
type DtLines = Lines<11, string | null>;
const DT_LINES: Lines<11> = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: a.txt exists.',
  '- [ ] AC2: b.txt exists.',
  '',
  '## Decision tables',
  '',
  '| Table | Throws | Overlap |',
  '|---|---|---|',
  '| `classifyPath` | AC1 | does not apply: one class per path |',
];
const [DT_AC1, DT_AC2, DT_HEADING, DT_HEADER, DT_SEPARATOR, DT_ROW] = [3, 4, 6, 8, 9, 10] as const;
const dtWith = (edit: (lines: DtLines) => void): string => { const l: DtLines = [...DT_LINES]; edit(l); return md(...l.filter((x) => x !== null), ''); };
const DT_G = dtWith(() => {});
const dtRow = (table: string, throws: string, overlap: string): string => `| ${table} | ${throws} | ${overlap} |`;
const dtThrows = (cell: string): string => dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', cell, 'does not apply: one class per path'); });
const dtOverlap = (cell: string): string => dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', 'AC1', cell); });
const dtCells = (throws: string, overlap: string): string => dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', throws, overlap); });
const DT_NONE_ROW = dtRow('none', 'nothing is classified', 'does not apply');
const dtNone = (table: string, throws: string = 'nothing is classified', overlap: string = 'does not apply'): string => dtWith((l) => { l[DT_ROW] = dtRow(table, throws, overlap); });
const DT_SECTION_ONLY = md(...DT_LINES.slice(DT_HEADING), '');
const [DT_BS, DT_TAB, DT_CR, DT_ZWSP, DT_NBSP] = [92, 9, 13, 0x200b, 0xa0].map((c) => String.fromCharCode(c));
const DT_PREFIX = 'Lesson L41: a spec that classifies inputs says what happens when the classifying call throws and which row wins when two apply.';
const DT_FORMAT = 'See "Decision tables" in .claude/agents/factory-spec.md.';
const DT_MISSING = `${DT_PREFIX} Add a "## Decision tables" section: a table with the header | Table | Throws | Overlap |, then |---|---|---|, and one row per decision table or classifier in the spec, citing in Throws the acceptance criterion that pins what happens when the classifying call throws and in Overlap the one that pins which row wins when two apply, or writing does not apply and the reason. A spec that classifies nothing has the one row | none | <why nothing is classified> | does not apply |. ${DT_FORMAT}`;
const dtUnreadableTable = (reason: string): string => `${DT_PREFIX} The "## Decision tables" section needs a table with the header | Table | Throws | Overlap |, then a three-cell separator such as |---|---|---|, but ${reason}. ${DT_FORMAT}`;
const DT_EMPTY = `The "## Decision tables" table has no rows. Add one row per decision table or classifier, or the one row | none | <why nothing is classified> | does not apply |. ${DT_FORMAT}`;
const dtRowUnreadable = (line: string): string => `The Decision tables row ${line} cannot be read: it needs exactly three cells and a Table cell naming the decision table or classifier, and a none row must be the table's only row. Escape a pipe inside a cell as ${DT_BS}|. ${DT_FORMAT}`;
const dtThrowsUnanswered = (line: string): string => `The Decision tables row ${line} does not answer Throws: cite the acceptance criterion of this spec that pins what happens when the classifying call throws, or write does not apply and the reason; on a none row, give the reason nothing is classified. ${DT_FORMAT}`;
const dtOverlapUnanswered = (line: string): string => `The Decision tables row ${line} does not answer Overlap: cite the acceptance criterion of this spec that pins which row or message wins when two apply to one input, or write does not apply and the reason. ${DT_FORMAT}`;

test('Decision tables: missingDecisionTables reads fixture G and returns early on anything else (AC1)', () => {
  assert.deepEqual(missingDecisionTables(DT_G), { criteria: ['AC1', 'AC2'], problems: [] });
  const throwing = { toString() { throw new Error('no'); } };
  for (const input of [null, [null], undefined, 42, {}, '', throwing, DT_SECTION_ONLY]) {
    assert.deepEqual(missingDecisionTables(input), { criteria: [], problems: [] }, typeof input === 'string' ? JSON.stringify(input.slice(0, 20)) : String(input?.constructor?.name ?? input));
  }
  assert.deepEqual(missingDecisionTables(String.fromCharCode(0xd800) + DT_G), missingDecisionTables(DT_G), 'a lone high surrogate first');
});

test('Decision tables: a spec with criteria and no section gets the one missing problem (AC2)', () => {
  const none = dtWith((l) => { l.splice(DT_HEADING, 5); });
  assert.deepEqual(missingDecisionTables(none), { criteria: ['AC1', 'AC2'], problems: [{ rule: 'decision-tables-missing', message: DT_MISSING }] });
});

test('Decision tables: an unreadable table names the reason sectionTable gives (AC3)', () => {
  const only = (spec: unknown): Probe[] => missingDecisionTables(spec).problems;
  assert.deepEqual(only(dtWith((l) => { l[DT_HEADER] = '| Table | Throws | Precedence |'; })), [{ rule: 'decision-tables-table-unreadable', message: dtUnreadableTable('its first table line is | Table | Throws | Precedence |') }]);
  assert.deepEqual(only(dtWith((l) => { l.splice(DT_HEADER, 3); })), [{ rule: 'decision-tables-table-unreadable', message: dtUnreadableTable('it has no table outside a code block or HTML comment') }]);
  assert.deepEqual(only(dtWith((l) => { l[DT_SEPARATOR] = null; })), [{ rule: 'decision-tables-table-unreadable', message: dtUnreadableTable('the line under its header is not a three-cell separator') }]);
});

test('Decision tables: stages are exclusive and rows are read in table order (AC4)', () => {
  const tbdFirst = dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', 'TBD', 'does not apply: one class per path'); l.splice(DT_ROW, 0, dtRow('`TBD`', 'x', 'y')); });
  assert.deepEqual(rules(missingDecisionTables(tbdFirst)), ['decision-tables-row-unreadable', 'decision-tables-throws-unanswered']);
  assert.deepEqual(rules(missingDecisionTables(dtWith((l) => l.push('| none | - | - |')))), ['decision-tables-row-unreadable']);
  assert.deepEqual(rules(missingDecisionTables(dtCells('TBD', 'AC9'))), ['decision-tables-throws-unanswered', 'decision-tables-overlap-unanswered']);
});

test('Decision tables: what answers a Throws or Overlap cell (AC5)', () => {
  const answers = (cell: string): boolean => missingDecisionTables(dtThrows(cell)).problems.length === 0;
  const passing = ['AC1', 'ac1', '**AC1**', 'AC9, AC2', 'AC1.', 'AC1-x', 'Does Not Apply: pure', 'does not apply: 1', '`does not apply`: pure', `does not app${DT_ZWSP}ly: pure`, `does${DT_NBSP}not apply: pure`];
  const failing = ['AC9', 'AC1a', 'AC1_x', 'see ac1x', 'TBD', '', 'does not apply', 'does not apply.', 'does not apply -', 'does not applying x', 'it does not apply: pure', 'n/a: pure', 'not applicable: pure',
    `does${DT_TAB}not${DT_TAB}apply: pure`, `does not${DT_CR}apply: pure`, `see${DT_TAB}AC1`, `AC1${DT_TAB}x`];
  for (const cell of passing) assert.equal(answers(cell), true, JSON.stringify(cell));
  for (const cell of failing) assert.equal(answers(cell), false, JSON.stringify(cell));
  const noneRow = (throws: string): string[] => rules(missingDecisionTables(dtNone('none', throws)));
  assert.deepEqual([noneRow('does not apply'), noneRow('-'), noneRow('')], [[], ['decision-tables-throws-unanswered'], ['decision-tables-throws-unanswered']]);
});

test('Decision tables: the prefix goes on the first message only, and every message ends with the format (AC6)', () => {
  const line = '| `classifyPath` | TBD | AC9 |';
  assert.deepEqual(missingDecisionTables(dtCells('TBD', 'AC9')).problems, [
    { rule: 'decision-tables-throws-unanswered', message: `${DT_PREFIX} ${dtThrowsUnanswered(line)}` },
    { rule: 'decision-tables-overlap-unanswered', message: dtOverlapUnanswered(line) },
  ]);
  assert.deepEqual(missingDecisionTables(dtWith((l) => { l[DT_ROW] = null; })).problems, [{ rule: 'decision-tables-empty', message: `${DT_PREFIX} ${DT_EMPTY}` }]);
  const twoBad = dtWith((l) => l.push('| none | a | b |', '| none | c | d |'));
  assert.deepEqual(missingDecisionTables(twoBad).problems, [
    { rule: 'decision-tables-row-unreadable', message: `${DT_PREFIX} ${dtRowUnreadable('| none | a | b |')}` },
    { rule: 'decision-tables-row-unreadable', message: dtRowUnreadable('| none | c | d |') },
  ]);
});

test('Decision tables: a cited criterion is a whole token equal to an id of this spec (AC7)', () => {
  assert.deepEqual(rules(missingDecisionTables(dtThrows('AC9'))), ['decision-tables-throws-unanswered'], 'an id-shaped test would pass it');
  assert.deepEqual(rules(missingDecisionTables(dtThrows('AC1a: x'))), ['decision-tables-throws-unanswered'], 'a substring test would pass it');
});

test('Decision tables: missingDecisionTables runs in linear time (AC8)', () => {
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const shapes: Record<string, (size: number) => string> = {
    '(a) repeated rows': (size) => dtWith((l) => { while (l.join('\n').length < size) l.push(...Array(100).fill(l[DT_ROW])); }),
    '(b) n rows citing unknown ids': (size) => {
      const n = Math.floor(size / 40);
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      return md('## Acceptance criteria', ...ids.map((i) => `- [ ] AC${i}: x.`), '## Decision tables', DT_LINES[DT_HEADER], DT_LINES[DT_SEPARATOR], ...ids.map((i) => dtRow('x', `AC${n + i}`, `AC${n + i}`)));
    },
    '(c) does not apply then hyphens': (size) => dtThrows(`does not apply${'-'.repeat(size)}`),
    '(d) one long row of a| pairs': (size) => dtWith((l) => { l[DT_ROW] = `|${'a|'.repeat(size / 2)}`; }),
    '(e) unclosed comment above the heading': (size) => dtWith((l) => { l.splice(DT_HEADING, 0, '<!--'); while (l.join('\n').length < size) l.push(...Array(100).fill(l[DT_ROW + 1])); }),
    '(f) many tokens, none a criterion': (size) => dtThrows(fill('ac1x ', size)),
    '(g) unclosed backtick runs': (size) => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return dtThrows(s); },
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Decision tables: ${label}`, (size) => { const spec = make(size); return () => missingDecisionTables(spec); });
});

// Job 216's Boundary probes table: [Probe, input, the rules missingDecisionTables gives, criteria when not AC1 and AC2].
const DT_RU = 'decision-tables-row-unreadable';
const DT_TU = 'decision-tables-throws-unanswered';
const DT_OU = 'decision-tables-overlap-unanswered';
const DT_MS = 'decision-tables-missing';
const DT_TB = 'decision-tables-table-unreadable';
const DECISION_TABLE_PROBES: [string, string, string[], string[]?][] = [
  ['S1 missing', dtWith((l) => l.splice(DT_HEADING, 5)), [DT_MS]],
  ['S1 twice (pass)', dtWith((l) => l.push('', '## Decision tables', '', '| Table | Throws |')), []],
  ['S1 twice (hold)', dtWith((l) => l.splice(DT_HEADING, 0, '## Decision tables', '', '| Table | Throws |', '')), [DT_TB]],
  ['S1 stray (colon)', dtWith((l) => { l[DT_HEADING] = '## Decision tables:'; }), [DT_MS]],
  ['S1 stray (upper case)', dtWith((l) => { l[DT_HEADING] = '## DECISION TABLES'; }), []],
  ['S1 stray (in a fence)', dtWith((l) => { l.splice(DT_HEADING, 0, TICKS); l.push(TICKS); }), [DT_MS]],
  ['S1 stray (unclosed fence above)', dtWith((l) => l.splice(DT_HEADING, 0, TICKS)), [DT_MS]],
  ['S1 stray (level three)', dtWith((l) => { l[DT_HEADING] = '### Decision tables'; }), [DT_MS]],
  ['S1 stray (HTML comment)', dtWith((l) => { l.splice(DT_HEADING, 0, '<!--'); l.push('-->'); }), [DT_MS]],
  ['S1 stray (another heading)', dtWith((l) => { l[DT_HEADING] = '## Decisions that are hard to reverse'; }), [DT_MS]],
  ['S1 stray (CRLF)', DT_G.replace(/\n/g, '\r\n'), []],
  ['S1 stray (closing hashes)', dtWith((l) => { l[DT_HEADING] = '## Decision tables ##'; }), [DT_MS]],
  ['S1 stray (indented)', dtWith((l) => { l[DT_HEADING] = ' ## Decision tables'; }), [DT_MS]],
  ['S1 stray (setext)', dtWith((l) => { l[DT_HEADING] = 'Decision tables'; l.splice(DT_HEADING + 1, 0, '---'); }), [DT_MS]],
  ['S1 stray (above the criteria)', md(...DT_LINES.slice(0, 2), ...DT_LINES.slice(DT_HEADING), '', ...DT_LINES.slice(2, DT_HEADING - 1), ''), []],
  ['S2 missing', dtWith((l) => { l[DT_HEADER] = null; }), [DT_TB]],
  ['S2 twice', dtWith((l) => l.splice(DT_ROW, 0, DT_LINES[DT_HEADER])), [DT_TU, DT_OU]],
  ['S2 stray (Precedence)', dtWith((l) => { l[DT_HEADER] = '| Table | Throws | Precedence |'; }), [DT_TB]],
  ['S2 stray (fourth cell)', dtWith((l) => { l[DT_HEADER] = '| Table | Throws | Overlap | Notes |'; }), [DT_TB]],
  ['S2 stray (lower case)', dtWith((l) => { l[DT_HEADER] = '| table | throws | overlap |'; }), []],
  ['S2 stray (prose first)', dtWith((l) => l.splice(DT_HEADER, 0, 'One classifier.', '')), []],
  ['S3 missing', dtWith((l) => { l[DT_SEPARATOR] = null; }), [DT_TB]],
  ['S3 twice', dtWith((l) => l.splice(DT_ROW, 0, DT_LINES[DT_SEPARATOR])), [DT_RU]],
  ['S3 stray (alignment)', dtWith((l) => { l[DT_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', dtWith((l) => { l[DT_SEPARATOR] = '|---|---|'; }), [DT_TB]],
  ['S4 missing', dtWith((l) => { l[DT_ROW] = null; }), ['decision-tables-empty']],
  ['S4 twice', dtWith((l) => l.push(DT_LINES[DT_ROW])), []],
  ['S4 stray (fourth cell)', dtWith((l) => { l[DT_ROW] += ' extra |'; }), [DT_RU]],
  ['S4 stray (blank line first)', dtWith((l) => l.splice(DT_ROW, 0, '')), ['decision-tables-empty']],
  ['S4 stray (indented)', dtWith((l) => { l[DT_ROW] = `  ${l[DT_ROW]}`; }), ['decision-tables-empty']],
  ['S4 stray (bare pipe in a span)', dtThrows('AC1 `a|b`'), [DT_RU]],
  ['S4 stray (escaped pipe in a span)', dtThrows(`AC1 \`a${DT_BS}|b\``), []],
  ['S4 stray (single pipe)', dtWith((l) => { l[DT_ROW] = '|'; }), [DT_RU]],
  ['S4 stray (no trailing pipe)', dtWith((l) => { l[DT_ROW] = defined(l[DT_ROW]).slice(0, -2); }), []],
  ['table tbd', dtNone('`TBD`', 'AC1', 'AC2'), [DT_RU]],
  ['table empty', dtNone('', 'AC1', 'AC2'), [DT_RU]],
  ['table words', dtNone('the path classes', 'AC1', 'AC2'), []],
  ['table template', dtNone('<the table or classifier>', '<the criterion that pins a throwing call, or does not apply and why>', '<the criterion that pins which row wins, or does not apply and why>'), [DT_RU]],
  ['table none prefix', dtNone('none: nothing'), [DT_TU, DT_OU]],
  ['table none', dtNone('none'), []],
  ['table none bold', dtNone('**none.**'), []],
  ['table none code', dtNone('`none`'), []],
  ['table none beside', dtWith((l) => l.push(DT_NONE_ROW)), [DT_RU]],
  ['table none twice', dtWith((l) => { l[DT_ROW] = dtRow('none', 'a', 'b'); l.push(dtRow('none', 'c', 'd')); }), [DT_RU, DT_RU]],
  ['table none dash', dtNone('none', '-'), [DT_TU]],
  ['table none empty', dtNone('none', 'nothing is classified', ''), [DT_OU]],
  ['table none bad beside', dtWith((l) => l.push(dtRow('none', '-', '-'))), [DT_RU]],
  ['table unreadable first', dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', 'TBD', 'does not apply: one class per path'); l.splice(DT_ROW, 0, dtRow('`TBD`', 'x', 'y')); }), [DT_RU, DT_TU]],
  ['throws second id', dtThrows('AC2'), []],
  ['throws lower', dtThrows('ac1'), []],
  ['throws bold', dtThrows('**AC1**'), []],
  ['throws list', dtThrows('AC9, AC2'), []],
  ['throws fullstop', dtThrows('AC1.'), []],
  ['throws hyphen', dtThrows('AC1-x'), []],
  ['throws unknown', dtThrows('AC9'), [DT_TU]],
  ['throws suffix', dtThrows('AC1a: x'), [DT_TU]],
  ['throws underscore', dtThrows('AC1_x'), [DT_TU]],
  ['throws joined', dtThrows('see ac1x'), [DT_TU]],
  ['throws tbd', dtThrows('TBD'), [DT_TU]],
  ['throws empty', dtThrows(''), [DT_TU]],
  ['throws opt-out bare', dtThrows('does not apply'), [DT_TU]],
  ['throws opt-out stop', dtThrows('does not apply.'), [DT_TU]],
  ['throws opt-out dash', dtThrows('does not apply -'), [DT_TU]],
  ['throws opt-out case', dtThrows('Does Not Apply: pure'), []],
  ['throws opt-out digit', dtThrows('does not apply: 1'), []],
  ['throws opt-out code', dtThrows('`does not apply`: pure'), []],
  ['throws opt-out joined', dtThrows('does not applying x'), [DT_TU]],
  ['throws opt-out late', dtThrows('it does not apply: pure'), [DT_TU]],
  ['throws opt-out na', dtThrows('n/a: pure'), [DT_TU]],
  ['throws opt-out other', dtThrows('not applicable: pure'), [DT_TU]],
  ['throws invisible', dtThrows(`does not app${DT_ZWSP}ly: pure`), []],
  ['throws nbsp', dtThrows(`does${DT_NBSP}not apply: pure`), []],
  ['throws cr', dtThrows(`does not apply${DT_CR}: x`), []],
  ['throws cr joins', dtThrows(`does not${DT_CR}apply: pure`), [DT_TU]],
  ['throws tab', dtThrows(`does${DT_TAB}not${DT_TAB}apply: pure`), [DT_TU]],
  ['throws tab cite', dtThrows(`see${DT_TAB}AC1`), [DT_TU]],
  ['throws tab after id', dtThrows(`AC1${DT_TAB}x`), [DT_TU]],
  ['throws emoji reason', dtThrows(`does not apply: ${String.fromCodePoint(0x1f600)}`), [DT_TU]],
  ['throws criteria bold id', dtWith((l) => { l[DT_AC1] = '- [ ] **AC1**: a.txt exists.'; }), []],
  ['overlap cited', dtOverlap('AC1'), []],
  ['overlap unknown', dtOverlap('AC9'), [DT_OU]],
  ['overlap both', dtCells('TBD', 'AC9'), [DT_TU, DT_OU]],
  ['overlap after opt-out', dtCells('does not apply', 'AC9'), [DT_TU, DT_OU]],
  ['table suffix id', dtWith((l) => { l[DT_AC2] = '- [ ] AC16a: b.txt exists.'; l[DT_ROW] = dtRow('`classifyPath`', 'AC16a', 'does not apply: one class per path'); }), [], ['AC1', 'AC16A']],
  ['table no criteria', DT_SECTION_ONLY, [], []],
];

test('Decision tables: every Boundary probes row of job 216 (AC4, AC5)', () => {
  for (const [label, input, expected, criteria = ['AC1', 'AC2']] of DECISION_TABLE_PROBES) {
    const result = missingDecisionTables(input);
    assert.deepEqual([rules(result), result.criteria], [expected, criteria], label);
  }
});

// ---------------------------------------------------------------- Root cause (#108)

// Fixture R of job 108, one entry per line, the last one empty so the text ends with a line feed. Line n is RC_R[n - 1].
const RC_R: Lines<16> = [
  '# Spec: Fix the CSV export',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] AC1: A field that holds a comma is exported in double quotes.',
  '',
  '## Root cause',
  '',
  "- Reproduction: `toCsv([[1, 'a,b']])` returns `1,a,b`, three fields where the row has two.",
  '- Cause: `toCsv` in `src/export.js` joins the fields of a row with a comma and never quotes a field.',
  '- Why the fix removes it: the new `quote` wraps a field that holds a comma in double quotes before the join.',
  '',
  '## Plan',
  '',
  '1. Add `quote` to `src/export.js` and call it from `toCsv`.',
  '',
];
// Fixture R with its lines edited by `edit`, which gets a copy of the array.
const rcEdit = (edit: (lines: Lines<16>) => void): string => { const lines: Lines<16> = [...RC_R]; edit(lines); return md(...lines); };
const RC_TEXT = md(...RC_R);
const [RC_NBSP, RC_ZWSP, RC_CR, RC_LF, RC_TAB, RC_ELLIPSIS] = [String.fromCharCode(0xa0), String.fromCharCode(0x200b), String.fromCharCode(13), String.fromCharCode(10), String.fromCharCode(9), String.fromCharCode(0x2026)];
const RC_WHY = 'A bug spec names the cause of the bug and why the planned change removes it, not only the symptom.';
const RC_SHAPE = 'The section holds three column-0 list items, each once and each saying something: "- Reproduction: <how the bug was reproduced>", "- Cause: <why it happens, in the code>" and "- Why the fix removes it: <why the planned change removes that cause>".';
const RC_FORMAT = 'See "Root cause" in .claude/agents/factory-spec.md.';
const RC_MISSING = `${RC_WHY} Add a "## Root cause" section. ${RC_SHAPE} ${RC_FORMAT}`;
const rcPartMissing = (label: string): string => `The "## Root cause" section has no "- ${label}:" item. ${RC_SHAPE} ${RC_FORMAT}`;
const rcPartTwice = (label: string, n: number): string => `The "## Root cause" section has ${n} "- ${label}:" items; give it exactly one. ${RC_FORMAT}`;
const rcPartEmpty = (label: string): string => `The "- ${label}:" item of the "## Root cause" section says nothing: write what it asks for, not an empty text, a bare <placeholder> or one of TBD, TODO, n/a, none, unknown, same or see above. ${RC_FORMAT}`;
const [RC_M, RC_PM, RC_PT, RC_PE] = ['root-cause-missing', 'root-cause-part-missing', 'root-cause-part-twice', 'root-cause-part-empty'];
const rcRules = (spec: unknown, type: unknown = 'bug'): string[] => missingRootCause(spec, type).problems.map((p) => p.rule);
const RC_ONLY_MISSING = { problems: [{ rule: RC_M, message: RC_MISSING }] };
// Lines 10 and 11 of R after their labels, for edits that change only the label.
const RC_CAUSE_REST = RC_R[9].slice('- Cause:'.length);
const RC_WHY_REST = RC_R[10].slice('- Why the fix removes it:'.length);
const rcCause = (...lines: string[]): string => rcEdit((l) => l.splice(9, 1, ...lines));
const rcWhy = (...lines: string[]): string => rcEdit((l) => l.splice(10, 1, ...lines));
// A second section, appended or prepended in AC5.
const RC_SECOND = ['## Root cause', '', '- Cause: TBD', ''];
const RC_TRAPS = ['get', 'set', 'has', 'deleteProperty', 'ownKeys', 'getOwnPropertyDescriptor', 'defineProperty', 'getPrototypeOf', 'setPrototypeOf', 'isExtensible', 'preventExtensions', 'apply', 'construct'];
const rcHostile = () => new Proxy({}, Object.fromEntries(RC_TRAPS.map((trap) => [trap, () => { throw new Error(trap); }])));

test('Root cause: any type but bug gives no problems and reads nothing (AC1)', () => {
  for (const type of ['feature', 'refactor', 'chore', 'docs', 'spike', 'Bug', ' bug', null, undefined, 42, ['bug'], Symbol()]) {
    assert.deepEqual(missingRootCause('', type), { problems: [] }, String(type));
  }
  assert.deepEqual(missingRootCause({ get length() { throw new Error('read'); } }, 'feature'), { problems: [] });
  const hostile = rcHostile();
  assert.deepEqual(missingRootCause(hostile, hostile), { problems: [] });
});

test('Root cause: a spec that is not a string is a missing section, and never throws (AC2)', () => {
  const throwing = { toString() { throw new Error('toString'); }, get length() { throw new Error('length'); }, get normalize() { throw new Error('normalize'); }, get split() { throw new Error('split'); } };
  for (const spec of [null, undefined, 42, 10n, Symbol(), throwing, rcHostile()]) {
    for (const input of [spec, [spec]]) {
      const result = missingRootCause(input, 'bug');
      assert.deepEqual(result, RC_ONLY_MISSING, typeof spec);
      assert.deepEqual(Object.keys(result), ['problems']);
    }
  }
  assert.deepEqual(missingRootCause(RC_TEXT, null), { problems: [] });
  assert.deepEqual(missingRootCause(RC_TEXT, [null]), { problems: [] });
  const [a, b] = [missingRootCause(null, 'bug'), missingRootCause(null, 'bug')];
  assert.notEqual(a, b);
  assert.notEqual(a.problems, b.problems);
});

test('Root cause: fixture R passes with line feeds or CRLF, and lone carriage returns make one line (AC3)', () => {
  assert.deepEqual(missingRootCause(RC_TEXT, 'bug'), { problems: [] });
  assert.deepEqual(missingRootCause(RC_TEXT.split(RC_LF).join(RC_CR + RC_LF), 'bug'), { problems: [] });
  assert.deepEqual(missingRootCause(RC_TEXT.split(RC_LF).join(RC_CR), 'bug'), RC_ONLY_MISSING);
});

test('Root cause: the heading is the sectionLines heading outside a code block or comment (AC4)', () => {
  const line7 = (text: string): string => rcEdit((l) => { l[6] = text; });
  for (const spec of ['', rcEdit((l) => l.splice(6, 1)), line7('## Root cause:'), line7('### Root cause'), line7('##  Root cause'), rcEdit((l) => l.splice(6, 1, `${TICKS}markdown`, l[6], TICKS)), line7('<!-- ## Root cause -->')]) {
    assert.deepEqual(missingRootCause(spec, 'bug'), RC_ONLY_MISSING, JSON.stringify(spec.split(RC_LF)[6]));
  }
  assert.deepEqual(rcRules(line7('## root cause')), []);
  assert.deepEqual(rcRules(line7('## Root cause  ')), []);
});

test('Root cause: the section ends only at a # or ## heading outside a code block, and the first one is read (AC5)', () => {
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(9, 0, '### Steps'))), []);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(10, 0, 'Next', '==='))), []);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(11, 0, '', 'Notes', '-----', '', '- Cause: again')), 'bug').problems, [{ rule: RC_PT, message: `${RC_WHY} ${rcPartTwice('Cause', 2)}` }]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(10, 0, '# Other')), 'bug').problems, [{ rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Why the fix removes it')}` }]);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(15, 0, ...RC_SECOND))), []);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(6, 0, ...RC_SECOND)), 'bug').problems, [
    { rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Reproduction')}` },
    { rule: RC_PE, message: rcPartEmpty('Cause') },
    { rule: RC_PM, message: rcPartMissing('Why the fix removes it') },
  ]);
});

test('Root cause: what makes a label line (AC6)', () => {
  const passing = [`- **Cause:**${RC_CAUSE_REST}`, `- **Cause**:${RC_CAUSE_REST}`, `* CAUSE:${RC_CAUSE_REST}`, `-${RC_NBSP}Cause:${RC_CAUSE_REST}`, `-${RC_TAB}Cause:${RC_CAUSE_REST}`, `- Ca${RC_ZWSP}use:${RC_CAUSE_REST}`];
  for (const line of passing) assert.deepEqual(rcRules(rcCause(line)), [], JSON.stringify(line));
  const causeMissing = { problems: [{ rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Cause')}` }] };
  const failing = [[`- Causes:${RC_CAUSE_REST}`], [`- Cause :${RC_CAUSE_REST}`], [`1. Cause:${RC_CAUSE_REST}`], [`- [ ] Cause:${RC_CAUSE_REST}`], [`+ Cause:${RC_CAUSE_REST}`], [`- _Cause_:${RC_CAUSE_REST}`],
    [`  ${RC_R[9]}`], [TICKS, RC_R[9], TICKS], [`<!-- ${RC_R[9]} -->`], [`${RC_R[9]} <!-- note -->`]];
  for (const lines of failing) assert.deepEqual(missingRootCause(rcCause(...lines), 'bug'), causeMissing, JSON.stringify(lines));
  const whyMissing = { problems: [{ rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Why the fix removes it')}` }] };
  for (const line of [`- Why  the fix removes it:${RC_WHY_REST}`, `- Why the${RC_TAB}fix removes it:${RC_WHY_REST}`, '- Why the fix removes it - the new quote']) {
    assert.deepEqual(missingRootCause(rcWhy(line), 'bug'), whyMissing, JSON.stringify(line));
  }
});

test('Root cause: what an item reads as its text (AC7)', () => {
  const joins = '`toCsv` joins fields with a comma.';
  const cases: [string[], string[]][] = [
    [['- Cause:', `  ${joins}`], []],
    [['- Cause:', joins], []],
    [['- Cause:', `- ${joins}`], [RC_PE]],
    [['- Cause:', `${TICKS}js`, "rows.map((r) => r.join(','))", TICKS], []],
    [['- Cause:', `${TICKS}text`, TICKS], [RC_PE]],
    [['- Cause:', '1) step'], []],
    [['- Cause:', '<!--', 'hidden', '-->'], [RC_PE]],
    [['- Cause:', '<!--', TICKS, 'hidden', TICKS, '-->'], []],
  ];
  for (const [lines, expected] of cases) assert.deepEqual(rcRules(rcCause(...lines)), expected, JSON.stringify(lines));
  assert.deepEqual(missingRootCause(rcCause('- Cause:', `- ${joins}`), 'bug').problems, [{ rule: RC_PE, message: `${RC_WHY} ${rcPartEmpty('Cause')}` }]);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(8, 0, 'We reproduced it twice.'))), []);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(9, 0, `${TICKS}sh`))), [RC_PM, RC_PM]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(9, 0, `${TICKS}sh`)), 'bug').problems.map((p) => p.message), [`${RC_WHY} ${rcPartMissing('Cause')}`, rcPartMissing('Why the fix removes it')]);
});

test('Root cause: an item that says nothing, and one that says anything (AC8)', () => {
  const empty = ['- Cause:', '- Cause: TBD', '- Cause: **N/A.**', '- Cause: see above', '- Cause: <cause>', `- Cause: ... ${'`'.repeat(2)} -`, `- Cause: ${RC_ELLIPSIS}`];
  for (const line of empty) assert.deepEqual(missingRootCause(rcCause(line), 'bug').problems, [{ rule: RC_PE, message: `${RC_WHY} ${rcPartEmpty('Cause')}` }], JSON.stringify(line));
  for (const line of ['- Cause: the bug', '- Cause: TBD!']) assert.deepEqual(rcRules(rcCause(line)), [], line);
  assert.deepEqual(rcRules(rcEdit((l) => { l[8] = '- Reproduction: x'; })), []);
  assert.deepEqual(rcRules(rcWhy('- Why the fix removes it: 1')), []);
});

test('Root cause: one problem per label in label order, twice before empty, WHY on the first (AC9)', () => {
  assert.deepEqual(missingRootCause(rcCause('- Cause: TBD', '- Cause: TBD'), 'bug').problems, [{ rule: RC_PT, message: `${RC_WHY} ${rcPartTwice('Cause', 2)}` }]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(8, 2)), 'bug').problems, [
    { rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Reproduction')}` },
    { rule: RC_PM, message: rcPartMissing('Cause') },
  ]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(8, 3)), 'bug').problems, [
    { rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Reproduction')}` },
    { rule: RC_PM, message: rcPartMissing('Cause') },
    { rule: RC_PM, message: rcPartMissing('Why the fix removes it') },
  ]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(9, 0, '- Reproduction: again')), 'bug'), { problems: [{ rule: 'root-cause-part-twice', message: 'A bug spec names the cause of the bug and why the planned change removes it, not only the symptom. The "## Root cause" section has 2 "- Reproduction:" items; give it exactly one. See "Root cause" in .claude/agents/factory-spec.md.' }] });
});

test('Root cause: missingRootCause runs in linear time (AC10)', () => {
  const head = md('## Root cause', '', '');
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const shapes: Record<string, (size: number) => string> = {
    '(a) repeated Cause items': (size) => head + fill(md('- Cause: x', ''), size),
    '(b) one item with many indented lines': (size) => head + md('- Cause:', '') + fill(md('  x', ''), size),
    '(c) unclosed comment above the heading': (size) => md('<!--', '') + head + fill(md('- Cause: x', ''), size),
    '(d) backtick runs on one Cause line': (size) => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return `${head}- Cause: ${s}`; },
    '(e) a bullet then stars': (size) => `${head}- ${'*'.repeat(size)}`,
    '(f) near-miss headings': (size) => fill(md('## Root caus', ''), size),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Root cause: ${label}`, (size) => { const spec = make(size); return () => missingRootCause(spec, 'bug'); });
});

// Job 108's Boundary probes table: [Probe, input, the rules missingRootCause gives, type when not bug].
const ROOT_CAUSE_PROBES: [string, string, string[], unknown?][] = [
  ['S1 missing', rcEdit((l) => l.splice(6, 1)), [RC_M]],
  ['S1 twice (appended)', rcEdit((l) => l.splice(15, 0, ...RC_SECOND)), []],
  ['S1 twice (prepended)', rcEdit((l) => l.splice(6, 0, ...RC_SECOND)), [RC_PM, RC_PE, RC_PM]],
  ['S1 stray (colon)', rcEdit((l) => { l[6] = '## Root cause:'; }), [RC_M]],
  ['S1 stray (level three)', rcEdit((l) => { l[6] = '### Root cause'; }), [RC_M]],
  ['S1 stray (fenced)', rcEdit((l) => l.splice(6, 1, `${TICKS}markdown`, l[6], TICKS)), [RC_M]],
  ['S1 stray (comment)', rcEdit((l) => { l[6] = '<!-- ## Root cause -->'; }), [RC_M]],
  ['S1 stray (lower case)', rcEdit((l) => { l[6] = '## root cause'; }), []],
  ['S1 stray (lone CR)', RC_TEXT.split(RC_LF).join(RC_CR), [RC_M]],
  ['cause setext', rcEdit((l) => l.splice(10, 0, 'Next', '===')), []],
  ['cause comment fence', rcCause('- Cause:', '<!--', TICKS, 'hidden', TICKS, '-->'), []],
  ['S3 twice (setext)', rcEdit((l) => l.splice(11, 0, '', 'Notes', '-----', '', '- Cause: again')), [RC_PT]],
  ['cause unclosed fence', rcEdit((l) => l.splice(9, 0, `${TICKS}sh`)), [RC_PM, RC_PM]],
  ['S2 missing', rcEdit((l) => l.splice(8, 1)), [RC_PM]],
  ['S2 twice', rcEdit((l) => l.splice(9, 0, '- Reproduction: again')), [RC_PT]],
  ['S2 stray (indented)', rcEdit((l) => { l[8] = `  ${l[8]}`; }), [RC_PM]],
  ['repro any', rcEdit((l) => { l[8] = '- Reproduction: x'; }), []],
  ['repro placeholder', rcEdit((l) => { l[8] = '- Reproduction: TBD'; }), [RC_PE]],
  ['S3 missing', rcEdit((l) => l.splice(9, 1)), [RC_PM]],
  ['S3 twice', rcCause(RC_R[9], RC_R[9]), [RC_PT]],
  ['S3 stray (Causes)', rcCause(`- Causes:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (numbered)', rcCause(`1. Cause:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (checkbox)', rcCause(`- [ ] Cause:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (plus)', rcCause(`+ Cause:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (underscore)', rcCause(`- _Cause_:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (inline comment)', rcCause(`${RC_R[9]} <!-- note -->`), [RC_PM]],
  ['cause any', rcCause('- Cause: the bug'), []],
  ['cause filler', rcCause('- Cause: TBD!'), []],
  ['cause empty', rcCause('- Cause:'), [RC_PE]],
  ['cause ellipsis', rcCause(`- Cause: ${RC_ELLIPSIS}`), [RC_PE]],
  ['cause empty fence', rcCause('- Cause:', `${TICKS}text`, TICKS), [RC_PE]],
  ['S3 twice, cause placeholder', rcCause('- Cause: TBD', '- Cause: TBD'), [RC_PT]],
  ['cause bold', rcCause(`- **Cause:**${RC_CAUSE_REST}`), []],
  ['cause star', rcCause(`* CAUSE:${RC_CAUSE_REST}`), []],
  ['cause tab bullet', rcCause(`-${RC_TAB}Cause:${RC_CAUSE_REST}`), []],
  ['cause continued', rcCause('- Cause:', '  `toCsv` joins fields with a comma.'), []],
  ['cause paren continuation', rcCause('- Cause:', '1) step'), []],
  ['cause list item', rcCause('- Cause:', '- `toCsv` joins fields with a comma.'), [RC_PE]],
  ['S4 missing', rcEdit((l) => l.splice(10, 1)), [RC_PM]],
  ['S4 twice', rcWhy(RC_R[10], RC_R[10]), [RC_PT]],
  ['S4 stray (no colon)', rcWhy('- Why the fix removes it - the new quote'), [RC_PM]],
  ['S4 stray (tab between words)', rcWhy(`- Why the${RC_TAB}fix removes it:${RC_WHY_REST}`), [RC_PM]],
  ['why any', rcWhy('- Why the fix removes it: 1'), []],
  ['why empty', rcWhy('- Why the fix removes it:'), [RC_PE]],
  ['S1 missing (feature)', rcEdit((l) => l.splice(6, 1)), [], 'feature'],
  ['S1 missing (type null)', rcEdit((l) => l.splice(6, 1)), [], null],
];

test('Root cause: every Boundary probes row of job 108', () => {
  for (const [label, input, expected, type = 'bug'] of ROOT_CAUSE_PROBES) assert.deepEqual(rcRules(input, type), expected, label);
});

test('Root cause: the spec and grill agents carry the format and the judgement (AC17, AC18)', () => {
  const read = (name: string): string => readFileSync(new URL(`../.claude/agents/${name}`, import.meta.url), 'utf8').split(RC_CR + RC_LF).join(RC_LF);
  const spec = read('factory-spec.md');
  const outside = spec.slice(0, spec.indexOf(`${RC_LF}## Output${RC_LF}`));
  assert.ok(outside.split(RC_LF).includes('## Root cause'), 'a ## Root cause heading outside the template');
  for (const phrase of ['- Reproduction:', '- Cause:', '- Why the fix removes it:', '- [ ] Cause:', '##  Root cause', '`TBD`, `TODO`, `n/a`, `none`, `unknown`, `same` or `see above`', 'An empty code block says nothing', 'Code checks the shape only.']) {
    assert.ok(spec.includes(phrase), phrase);
  }
  const grill = read('factory-grill.md');
  for (const phrase of ['section against the code: follow or rerun its Reproduction', 'so this judgement is yours alone', 'in every round that reads it (round 1, a round told to read the whole spec, or a round whose brief lists the section as changed or touched)']) {
    assert.ok(grill.includes(phrase), phrase);
  }
});

test('ruleAnchors: the spec side, the config, and the default list', () => {
  const spec = (t: unknown, c?: unknown): string[] => ruleAnchors({ spec: t }, c).spec;
  assert.deepEqual(spec('## Plan\n1. Change `afterGrill`.\n'), ['afterGrill']);
  assert.deepEqual(spec('## Plan\nx\n## Out of scope\n- afterGrill\n## Assumptions\n- `afterGrill`\n'), ['afterGrill']);
  assert.deepEqual(spec('`afterGrillTwo` and routing'), []);
  assert.deepEqual(spec('`cfg.routing.conflictOnly`'), ['routing', 'conflictOnly']);
  assert.deepEqual(spec('`autoMerge` then afterGrill, `autoMerge`, afterGrill\n`decidePanel`'), ['autoMerge', 'afterGrill', 'decidePanel']);
  for (const c of [{}, { probes: {} }, { probes: { anchors: 'afterGrill' } }, { probes: { anchors: [] } }]) {
    assert.deepEqual(ruleAnchors({ spec: '`afterGrill`', diff: gd(CORE, ['+afterGrill']) }, c), { spec: [], diff: [] }, JSON.stringify(c));
  }
  assert.deepEqual(spec('`x` `afterGrill`', { probes: { anchors: ['', 7, null, 'x'] } }), ['x']);
});

test('boundary probes: the Markdown readers are anchors (lesson L8 retired)', () => {
  const READERS = ['specCriteria', 'noteItems', 'itemEvidence', 'sectionLines', 'sectionBody', 'fenced', 'checkReview', 'validatePrDescription', 'missingIoTrace', 'missingSelfCheck', 'sectionTable', 'missingTestImpact', 'missingNullSafety', 'missingDocImpact', 'missingDecisionTables'];
  // Rule anchors added after the readers (#276) follow them.
  const LATER = ['decideFastLane', 'fastLane', 'decideTrackerChildIntake', 'lessonSet', 'extendLessonSet', 'readLessonSet', 'planCallers', 'callerSourcePaths', 'ioTraceSteps', 'frontPage', 'frontPageGlobs', 'frontPageFiles', 'isArchived', 'archiveLessons', 'missingKnownGaps', 'knownGapsPath', 'missingRootCause', 'missingLensAnswers', 'designTriggers', 'decideDesignTriggers', 'decideRecurrence', 'escalateAt', 'reviewFindingDetails', 'scoreEvalAttempt', 'RUNNER_COMMANDS', 'allowedRunnerCommand', 'autoPick', 'contracts', 'contractFindings', 'strictCompiler', 'strictnessFindings'];
  const anchors = DEFAULT_CONFIG.probes.anchors;
  const OLD = anchors.filter((a) => !READERS.includes(a) && !LATER.includes(a));
  assert.deepEqual(anchors, [...OLD, ...READERS, ...LATER]);
  assert.equal(new Set(anchors).size, anchors.length);
  assert.equal(anchors.filter((a) => a === 'parseBoundaryProbes').length, 1);
  const plan = (line: string): string => `# Spec\n\n## Plan\n\n${line}\n`;
  const span = (name: string): string => `\`${name}\``;
  const spec = (t: unknown): string[] => ruleAnchors({ spec: t }).spec;
  const diff = (t: unknown): string[] => ruleAnchors({ diff: t }).diff;

  const named = plan('1. Make `specCriteria` accept AC16a.');
  const held = missingBoundaryProbes(named);
  assert.deepEqual([held.anchors, rules(held)], [['specCriteria'], ['probes-missing']]);
  assert.match(first(held.problems).message, /^Lesson L10: the spec names specCriteria/);
  assert.deepEqual(missingBoundaryProbes(named, mergeConfig(DEFAULT_CONFIG, { probes: { anchors: OLD } })), { anchors: [], problems: [], via: [] });

  for (const name of READERS) {
    assert.deepEqual(spec(plan(`1. Change ${span(name)}.`)), [name], name);
    assert.deepEqual(rules(missingBoundaryProbes(plan(`1. Change ${span(name)}.`))), ['probes-missing'], name);
  }
  assert.deepEqual(spec(plan(`1. ${READERS.map(span).join(', ')}.`)), READERS);
  assert.deepEqual(spec(plan('1. `specCriteria` and `specCriteria`.')), ['specCriteria']);

  const parked = '# Spec\n\n## Plan\n\n1. Export CSV.\n\n## Out of scope\n\n- `specCriteria`\n\n## Assumptions\n\n- `fenced`\n';
  assert.deepEqual(spec(parked), ['specCriteria', 'fenced']);
  const parkedHeld = missingBoundaryProbes(parked);
  assert.deepEqual([parkedHeld.anchors, rules(parkedHeld), parkedHeld.via], [['specCriteria', 'fenced'], ['probes-missing'], []]);

  assert.deepEqual(spec(plan('A fenced code block.')), [], 'an all-lower-case reader is not read in prose');
  assert.deepEqual(spec(plan('Change `fenced`.')), ['fenced']);
  assert.deepEqual(spec(plan('```js\nfenced(text)\n```')), ['fenced']);
  assert.deepEqual(spec(plan('Change specCriteria in prose.')), ['specCriteria']);
  assert.deepEqual(spec(plan('1. `checkSpecCriteria`, `specCriteriaX`, `noteItemsList` and `isfenced`.')), []);

  assert.deepEqual(diff(gd(CORE, ['+  const lines = fenced(text);'])), ['fenced']);
  assert.deepEqual(diff(gd(CORE, ['-  sectionBody(x);'])), ['sectionBody']);
  assert.deepEqual(diff(gd(CORE, ['   const lines = fenced(text);'])), []);
  assert.deepEqual(diff(gd(CORE, [' function fenced(text, anyIndent = false) {'])), ['fenced']);
  assert.deepEqual(diff(gd('test/core.test.mjs', ['+  fenced(x);'])), []);
  assert.deepEqual(diff(gd('README.md', ['+Use `fenced`.'])), []);
});

// ---- Known gaps (lesson L119)

// Fixture K of job 337's spec, as lines; kgWith edits a copy (null drops a line, a line feed inside a line adds lines)
// and ends it with one line break. KG_UNCOVERED is K with FIRST cut to `- Streaming large exports.`.
/** A line of K or of the design as a test writes it: null drops it. */
type KgLine = string | null;
const KG_K: Lines<30> = [
  '# Spec: CSV export',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] AC1: Exports rows as CSV.',
  '- [ ] AC2: Quotes fields that contain commas.',
  '- [ ] AC3: `factory/DESIGN.md` gains, under `## Known gaps`, the bullet `- **Exports are not streamed.** A large export is built in memory.`',
  '',
  '## Out of scope',
  '',
  '- Streaming large exports (AC3).',
  '- Excel output. no gap: nobody asked for it and nothing here promises it.',
  '',
  '## Self-check',
  '',
  '| Criterion | Traced through | Excludes |',
  '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |',
  '| AC2 | `quote` in `src/export.js` | fields without a comma |',
  '| AC3 | `factory/DESIGN.md` | none |',
  '',
  '## Decision tables',
  '',
  '| Table | Throws | Overlap |',
  '|---|---|---|',
  '| none | the tests classify nothing | does not apply |',
  '',
  '## Assumptions',
  '',
  '- Rows are arrays of strings. no gap: the caller already validates every row it passes in.',
];
const [KG_QUOTED, KG_OUT, KG_FIRST, KG_SECOND, KG_ASSUMPTIONS, KG_THIRD] = [6, 8, 10, 11, 27, 29] as const;
const kgWith = (edit: (lines: Lines<30, KgLine>) => void, eol: string = '\n'): string => { const l: Lines<30, KgLine> = [...KG_K]; edit(l); return [...l.filter((x) => x !== null), ''].join(eol); };
const KG_SPEC = kgWith(() => {});
const KG_UNCOVERED = kgWith((l) => { l[KG_FIRST] = '- Streaming large exports.'; });
const KG_DG_LINES: Lines<5> = ['# Design', '', '## Known gaps', '', '- **Exports are not streamed.** A large export is built in memory.'];
const dgWith = (edit: (lines: Lines<5, KgLine>) => void, eol: string = '\n'): string => { const l: Lines<5, KgLine> = [...KG_DG_LINES]; edit(l); return [...l.filter((x) => x !== null), ''].join(eol); };
const KG_DG = dgWith(() => {});
const KG_ON = { probes: { knownGaps: 'factory/DESIGN.md' } };
const [KG_BS, KG_LF, KG_TAB, KG_CR, KG_NBSP, KG_NEL] = [String.fromCharCode(92), String.fromCharCode(10), String.fromCharCode(9), String.fromCharCode(13), String.fromCharCode(160), String.fromCharCode(133)];
const kgRun = (spec: unknown, design: unknown = KG_DG): KnownGapsCheck => missingKnownGaps({ spec, design }, KG_ON);
const KG_ITEMS: Lines<3> = ['Streaming large exports (AC3).', 'Excel output. no gap: nobody asked for it ...', 'Rows are arrays of strings. no gap: the ...'];
const [KG_FIRST_WORDS, KG_SECOND_WORDS, KG_THIRD_WORDS] = KG_ITEMS;
const KG_SILENT = { items: [], problems: [] };
const KG_REASON = 'nobody asked for it and nothing here promises it.';
const kgSecond = (marker: string, reason: string = KG_REASON): string => kgWith((l) => { l[KG_SECOND] = `- Excel output. ${marker} ${reason}`; });
const kgFirst = (line: string): string => kgWith((l) => { l[KG_FIRST] = line; });
const kgQuoted = (line: string): string => kgWith((l) => { l[KG_QUOTED] = line; });
const kgQuote = (bullet: string): string => kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet \`${bullet}\``);
const KG_PREFIX = 'Lesson L119: each limit a spec accepts gets a bullet under "## Known gaps" in factory/DESIGN.md, quoted in an acceptance criterion, or says why it is no gap.';
const KG_FORMAT = 'See "Known gaps" in .claude/agents/factory-spec.md.';
const kgUncovered = (section: string, first: string, path: string = 'factory/DESIGN.md'): string => `The ${section} item "${first}" records a limit with no Known gaps bullet. Cite an acceptance criterion that names ${path}, says Known gaps and quotes the bullet's text in a code span of at least 20 letters, or write no gap: and the reason in at least 20 letters. ${KG_FORMAT}`;
const kgNoReason = (section: string, first: string): string => `The ${section} item "${first}" says no gap: but gives the reason in fewer than 20 letters. Give the reason in at least 20 letters, or cite an acceptance criterion that quotes the limit's Known gaps bullet. ${KG_FORMAT}`;
const kgUnqualified = (section: string, first: string, id: string, lacks: string): string => `The ${section} item "${first}" cites ${id}, which does not ${lacks}. A criterion that records a limit names factory/DESIGN.md, says Known gaps and quotes the bullet's text in a code span of at least 20 letters. ${KG_FORMAT}`;
const [KG_UNC, KG_NR, KG_UQ] = ['known-gaps-uncovered', 'known-gaps-no-reason', 'known-gaps-criterion-unqualified'];

test('Known gaps: missingKnownGaps reads fixture K and passes it (AC1)', () => {
  assert.deepEqual(kgRun(KG_SPEC), { items: KG_ITEMS, problems: [] });
});

test('Known gaps: missingKnownGaps never throws and is silent on anything it cannot read (AC2, AC2a)', () => {
  const throwingSpec = { get spec() { throw new Error('no'); }, design: KG_DG };
  const trap = new Proxy({}, { get() { throw new Error('no'); } });
  const args = [null, [null], undefined, 42, 'x', Symbol(), {}, { spec: KG_UNCOVERED }, throwingSpec, trap];
  args.forEach((arg, i) => {
    assert.deepEqual(missingKnownGaps(arg, KG_ON), KG_SILENT, `argument ${i}`);
    assert.deepEqual(missingKnownGaps(arg), KG_SILENT, `argument ${i}, default config`);
  });
  for (const design of [null, 5]) assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design }, KG_ON), KG_SILENT, String(design));
  assert.deepEqual(missingKnownGaps({ spec: 5, design: KG_DG }, KG_ON), KG_SILENT);
  const off = [undefined, null, [null], { probes: null }, { probes: [null] }, { get probes() { throw new Error('no'); } },
    DEFAULT_CONFIG, { probes: { knownGaps: '' } }, { probes: { knownGaps: 7 } }, { probes: { knownGaps: '/abs/x.md' } },
    { probes: { knownGaps: 'C:/x.md' } }, { probes: { knownGaps: 'a/../b.md' } }];
  off.forEach((cfg, i) => assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, cfg), KG_SILENT, `config ${i}`));
});

test('Known gaps: knownGapsPath gives a usable relative path, read once, or null (AC2, AC3)', () => {
  assert.equal(knownGapsPath(KG_ON), 'factory/DESIGN.md');
  assert.equal(knownGapsPath({ probes: { knownGaps: 'docs/design.md' } }), 'docs/design.md');
  const changing = () => {
    let reads = 0;
    return { get probes() { reads += 1; return reads === 1 ? { knownGaps: 'factory/DESIGN.md' } : { knownGaps: 5 }; } };
  };
  assert.equal(knownGapsPath(changing()), 'factory/DESIGN.md');
  const nulls = [null, [null], undefined, Symbol(), 10n, DEFAULT_CONFIG, { probes: null },
    { get probes() { throw new Error('no'); } }, { probes: { get knownGaps() { throw new Error('no'); } } }];
  for (const cfg of nulls) assert.equal(knownGapsPath(cfg), null, typeof cfg);
  const paths = ['', 7, '/abs/x.md', 'C:/x.md', 'a/../b.md', `a${KG_BS}..${KG_BS}b.md`, `factory/DESIGN.md${KG_LF}`, `${KG_BS}x.md`, `x${KG_TAB}.md`];
  for (const knownGaps of paths) assert.equal(knownGapsPath({ probes: { knownGaps } }), null, JSON.stringify(knownGaps));
  assert.equal(knownGapsPath(mergeConfig(DEFAULT_CONFIG, KG_ON)), 'factory/DESIGN.md');
});

test('Known gaps: the design document gates the check (AC4)', () => {
  const HEADING = 2;
  const silent = [
    dgWith((l) => { l[HEADING] = null; }),
    dgWith((l) => { l[HEADING] = `\`\`\`${KG_LF}${l[HEADING]}`; l[4] = `${l[4]}${KG_LF}\`\`\``; }),
    dgWith((l) => { l[HEADING] = `<!--${KG_LF}${l[HEADING]}${KG_LF}-->`; }),
    dgWith((l) => { l[HEADING] = '### Known gaps'; }),
    dgWith((l) => { l[HEADING] = '## Known gaps:'; }),
  ];
  for (const design of silent) assert.deepEqual(kgRun(KG_UNCOVERED, design), KG_SILENT, design);
  const held = [
    KG_DG,
    dgWith((l) => { l[HEADING] = '## known gaps'; }),
    md('# Design', '', '## Known gaps'),
    md('## Known gaps', ''),
    dgWith((l) => l.push('', '## Known gaps')),
    dgWith(() => {}, '\r\n'),
    dgWith((l) => { l[HEADING] = `## Known gaps${KG_TAB}`; }),
  ];
  for (const design of held) assert.deepEqual(rules(kgRun(KG_UNCOVERED, design)), [KG_UNC], design);
});

test('Known gaps: what an item is (AC5)', () => {
  const both = (line: string): string => kgWith((l) => { l[KG_FIRST] = line; l[KG_SECOND] = null; });
  const cases: [string, string, string[], number][] = [
    ['indented and nested lines continue', kgFirst(`- Streaming large exports.${KG_LF}  is left out (AC3).${KG_LF}  - a nested point`), [], 3],
    ['an unindented line continues', kgFirst(`- Streaming large exports${KG_LF}is left out (AC3).`), [], 3],
    ['two paragraphs', both(`Streaming is left out.${KG_LF}${KG_LF}Excel too.`), [KG_UNC, KG_UNC], 3],
    ['a plus sign is no marker', kgFirst('+ Streaming large exports.'), [KG_UNC], 3],
    ['a level three heading', kgFirst(`### Limits${KG_LF}- Streaming large exports (AC3).`), [], 3],
    ['a numbered item', kgWith((l) => { l[KG_SECOND] = '1. Excel output.'; }), [KG_UNC], 3],
    ['None: is an item', both('None: nothing.'), [KG_UNC], 2],
  ];
  for (const [label, spec, expected, count] of cases) {
    const r = kgRun(spec);
    assert.deepEqual([rules(r), r.items.length], [expected, count], label);
  }
  assert.deepEqual(kgRun(kgFirst('+ Streaming large exports.')).items[0], '+ Streaming large exports.');
  assert.deepEqual(kgRun(kgFirst('### Limits' + KG_LF + KG_K[KG_FIRST])), kgRun(KG_SPEC));
  const fence = kgRun(kgFirst(`\`\`\`${KG_LF}Streaming is left out.${KG_LF}\`\`\``));
  assert.deepEqual([rules(fence), fence.items.length], [[KG_UNC], 3]);
  assert.ok(first(fence.items).startsWith('```'), first(fence.items));
  for (const line of ['<!-- - Streaming large exports. -->', '- Streaming large exports. <!-- x -->']) {
    assert.deepEqual(kgRun(kgFirst(line)), { items: [KG_SECOND_WORDS, KG_THIRD_WORDS], problems: [] }, line);
  }
  for (const line of ['- None.', `  - None.`, 'None.', '**None.**', '- **None.**', '* none', '1. None', '---', '- ', '-']) {
    assert.deepEqual(kgRun(both(line)), { items: [KG_THIRD_WORDS], problems: [] }, line);
  }
  const tabbed = kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}-${KG_TAB}Excel output.`));
  assert.deepEqual([tabbed.items, rules(tabbed)], [[KG_FIRST_WORDS, 'Excel output.', KG_SECOND_WORDS, KG_THIRD_WORDS], [KG_UNC]]);
  const spaces = kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}  ${KG_LF}Excel too.`));
  assert.deepEqual([spaces.items, rules(spaces)], [[KG_FIRST_WORDS, 'Excel too.', KG_SECOND_WORDS, KG_THIRD_WORDS], [KG_UNC]]);
  const nel = kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}${KG_NEL}${KG_LF}(AC1) too.`));
  assert.deepEqual(nel.items.length, 3, 'a line of U+0085 is not blank, so the next line continues the item');
  assert.deepEqual(kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}${KG_K[KG_FIRST]}`)).items, [KG_FIRST_WORDS, ...KG_ITEMS]);
  assert.deepEqual(kgRun(md('# Spec', '', '## Acceptance criteria', '', '- [ ] AC1: x.', '')), KG_SILENT);
});

test('Known gaps: the KEY of an item and the no gap: opt-out (AC6)', () => {
  for (const marker of ['No Gap:', '**no gap:**', `no${KG_NBSP}gap:`, `no${KG_TAB}gap:`, `no${KG_CR}gap:`, `no${KG_NEL}gap:`, 'snag no gap:']) {
    assert.deepEqual(rules(kgRun(kgSecond(marker))), [], JSON.stringify(marker));
  }
  assert.deepEqual(rules(kgRun(kgSecond('no gap:', 'abcde fghij klmno pqrst'))), []);
  for (const reason of ['abcde fghij klmno pqrs', '1234567890 1234567890 12']) assert.deepEqual(rules(kgRun(kgSecond('no gap:', reason))), [KG_NR], reason);
  for (const marker of ['no gap :', 'no-gap:', 'no gaps:', 'nogap:', 'snagno gap:']) assert.deepEqual(rules(kgRun(kgSecond(marker))), [KG_UNC], marker);
  assert.deepEqual(rules(kgRun(kgFirst(`- Streaming large exports, covered by AC3${KG_LF}which quotes the bullet.`))), []);
});

test('Known gaps: an item cites a criterion as a whole run, and the criterion must qualify (AC7)', () => {
  const citing = (id: string): string[] => rules(kgRun(kgFirst(`- Streaming large exports (${id}).`)));
  for (const id of ['ac3', 'AC1, AC3']) assert.deepEqual(citing(id), [], id);
  for (const id of ['AC3a', 'AC30', 'AC9']) assert.deepEqual(citing(id), [KG_UNC], id);
  assert.deepEqual(citing('AC1'), [KG_UQ]);
  assert.deepEqual(citing('AC2'), [KG_UQ]);
  const quoted = KG_K[KG_QUOTED];
  const unqualified = [
    quoted.replace('factory/DESIGN.md', 'factory/design.md'),
    quoted.replace('Known gaps', 'Known_gaps'),
    quoted.replace('`- **Exports are not streamed.** A large export is built in memory.`', '`abcde fghij klmno pqrs`'),
    `- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet:${KG_LF}  \`\`\`${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\`${KG_LF}  \`\`\``,
    `- [ ] AC3: nothing here.${KG_LF}${quoted}`,
  ];
  for (const line of unqualified) assert.deepEqual(rules(kgRun(kgQuoted(line))), [KG_UQ], line);
  const passing = [
    `- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\``,
    quoted.replace('`- **Exports are not streamed.** A large export is built in memory.`', '`` - **Exports` are not streamed.** A large export is built in memory. ``'),
    `<!-- - [ ] AC3: x -->${KG_LF}${quoted}`,
    `- [ ] AC3: \`factory/DESIGN.md\` gains, under the Known${KG_LF}  gaps heading, the bullet \`- **Exports are not streamed.** A large export is built in memory.\``,
  ];
  for (const line of passing) assert.deepEqual(rules(kgRun(kgQuoted(line))), [], line);
  const renamed = kgWith((l) => { l[KG_QUOTED] = quoted.replace('AC3', 'AC16a'); l[KG_FIRST] = '- Streaming large exports (AC16a).'; });
  assert.deepEqual(rules(kgRun(renamed)), []);
  assert.deepEqual(rules(kgRun(kgQuoted(`${quoted} <!-- note -->`))), [KG_UNC]);
  assert.deepEqual(rules(kgRun(kgQuoted(quoted.replace('- [ ]', `-${KG_TAB}[ ]`)))), [KG_UNC]);
  assert.deepEqual(rules(kgRun(kgWith((l) => { l[KG_QUOTED] = null; }))), [KG_UNC]);
});

test('Known gaps: one verdict per item, in order, and its first words (AC8)', () => {
  const words = (line: string): string | undefined => kgRun(kgFirst(line)).items[0];
  assert.equal(words('- one two three four five six seven eight nine ten.'), 'one two three four five six seven eight ...');
  assert.equal(words('- one two three four five six seven eight.'), 'one two three four five six seven eight.');
  assert.equal(words(`- Streaming${KG_NEL}large exports.`), 'Streaming large exports.');
  assert.deepEqual(rules(kgRun(kgWith((l) => { l[KG_SECOND] = '- Excel output. no gap: not asked. (AC1)'; }))), [KG_NR]);
  const order = kgRun(kgWith((l) => { l[KG_FIRST] = '- Streaming large exports (AC1).'; l[KG_SECOND] = '- Excel output. no gap: not asked.'; l[KG_THIRD] = '- Rows are arrays of strings.'; }));
  assert.deepEqual(rules(order), [KG_UQ, KG_NR, KG_UNC]);
});

test('Known gaps: the messages, the prefix on the first only, and one knownGapsPath call (AC9)', () => {
  assert.deepEqual(kgRun(KG_UNCOVERED).problems, [{ rule: KG_UNC, message: `${KG_PREFIX} ${kgUncovered('Out of scope', 'Streaming large exports.')}` }]);
  const changing = () => {
    let reads = 0;
    return { get probes() { reads += 1; return reads === 1 ? { knownGaps: 'factory/DESIGN.md' } : { knownGaps: 5 }; } };
  };
  assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, changing()), kgRun(KG_UNCOVERED));
  assert.deepEqual(missingKnownGaps({ spec: KG_SPEC, design: KG_DG }, changing()).problems, []);
  const lacks = (line: string): string => first(kgRun(kgQuoted(line)).problems).message;
  const all = "name factory/DESIGN.md, say Known gaps and quote the bullet's text in a code span of at least 20 letters";
  assert.equal(lacks('- [ ] AC3: a bullet.'), `${KG_PREFIX} ${kgUnqualified('Out of scope', KG_FIRST_WORDS, 'AC3', all)}`);
  assert.equal(lacks('- [ ] AC3: `factory/DESIGN.md` gains a bullet under Known gaps.'), `${KG_PREFIX} ${kgUnqualified('Out of scope', KG_FIRST_WORDS, 'AC3', "quote the bullet's text in a code span of at least 20 letters")}`);
  assert.equal(lacks('- [ ] AC3: `factory/DESIGN.md` gains a bullet.'), `${KG_PREFIX} ${kgUnqualified('Out of scope', KG_FIRST_WORDS, 'AC3', "say Known gaps and quote the bullet's text in a code span of at least 20 letters")}`);
  const two = kgRun(kgWith((l) => { l[KG_FIRST] = '- Streaming large exports.'; l[KG_THIRD] = '- Rows are arrays of strings.'; }));
  assert.deepEqual(two.problems.map((p) => p.message), [`${KG_PREFIX} ${kgUncovered('Out of scope', 'Streaming large exports.')}`, kgUncovered('Assumptions', 'Rows are arrays of strings.')]);
  const short = kgRun(kgSecond('no gap:', 'not asked.'));
  assert.equal(first(short.problems).message, `${KG_PREFIX} ${kgNoReason('Out of scope', 'Excel output. no gap: not asked.')}`);
  const other = missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, { probes: { knownGaps: 'docs/design.md' } });
  assert.equal(first(other.problems).message, `${KG_PREFIX.replace('factory/DESIGN.md', 'docs/design.md')} ${kgUncovered('Out of scope', 'Streaming large exports.', 'docs/design.md')}`);
});

test('Known gaps: each item needs its own cover, and no gap: is not a substring test (AC10)', () => {
  assert.deepEqual(rules(kgRun(KG_UNCOVERED)), [KG_UNC]);
  assert.deepEqual(rules(kgRun(kgSecond('no gaps:'))), [KG_UNC]);
});

test('Known gaps: missingKnownGaps runs in linear time (AC11)', () => {
  const head = KG_K.slice(0, KG_FIRST);
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const shapes: Record<string, (size: number) => string> = {
    'FIRST repeated': (size) => md(...head, fill(`${KG_K[KG_FIRST]}${KG_LF}`, size)),
    'one unqualified criterion per item': (size) => {
      const ids = Array.from({ length: Math.ceil(size / 40) }, (_, i) => i + 1);
      return md('## Acceptance criteria', ...ids.map((i) => `- [ ] AC${i}: x.`), '', '## Out of scope', '', ...ids.map((i) => `- x (AC${i}).`));
    },
    'no gap: repeated': (size) => md(...head, `- ${fill('no gap: ', size)}`),
    'backtick runs of growing length': (size) => {
      const runs = [];
      for (let k = 1, total = 0; total < size; total += k + 1, k++) runs.push(`${'`'.repeat(k)}a`);
      return md(...KG_K.slice(0, KG_QUOTED), `${KG_K[KG_QUOTED]} ${runs.join('')}`, ...KG_K.slice(KG_QUOTED + 1));
    },
    'an unclosed comment': (size) => md(...head, '<!--', fill(`${KG_K[KG_FIRST]}${KG_LF}`, size)),
    'an unclosed fence': (size) => md(...head, '```', fill(`Streaming large exports.${KG_LF}`, size)),
    'word repeated': (size) => md(...head, `- ${fill('word ', size)}`),
    'AC1 repeated': (size) => md(...head, `- ${fill('AC1 ', size)}`),
    'indented criterion lines': (size) => md(...KG_K.slice(0, KG_QUOTED + 1), fill(`  more text${KG_LF}`, size), ...KG_K.slice(KG_QUOTED + 1)),
    'paragraphs': (size) => md(...head, fill(`Streaming.${KG_LF}${KG_LF}`, size)),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Known gaps: ${label}`, (size) => { const spec = make(size); return () => kgRun(spec); });
});

test('Known gaps: probes.knownGaps is off by default, its own last key, and this repository turns it on (AC12)', () => {
  assert.equal(DEFAULT_CONFIG.probes.knownGaps, null);
  const own = mergedConfig({ probes: { knownGaps: 'x.md' } }).probes;
  for (const key of ['anchors', 'traceAnchors', 'testAnchors', 'throwClaims', 'docAnchors'] as const) assert.deepEqual(own[key], DEFAULT_CONFIG.probes[key], key);
  assert.equal(own.knownGaps, 'x.md');
  assert.deepEqual(DEFAULT_CONFIG.probes.anchors.slice(-18, -7), ['archiveLessons', 'missingKnownGaps', 'knownGapsPath', 'missingRootCause', 'missingLensAnswers', 'designTriggers', 'decideDesignTriggers', 'decideRecurrence', 'escalateAt', 'reviewFindingDetails', 'scoreEvalAttempt']);
  for (const name of ['missingKnownGaps', 'knownGapsPath']) assert.equal(DEFAULT_CONFIG.probes.anchors.filter((a) => a === name).length, 1, name);
  const repo = JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(repo.probes).at(-1), 'knownGaps');
  assert.equal(knownGapsPath(mergeConfig(DEFAULT_CONFIG, repo)), 'factory/DESIGN.md');
});

// Each Boundary probes row of job 337: [label, spec, rules, items (when the row gives them), design].
const KG_UNC_FIRST = '- Streaming large exports.';
const KG_PROBES: [string, string, string[], string[]?, string?][] = [
  ['S1 missing', kgWith((l) => { l[KG_OUT] = null; }), [], [KG_THIRD_WORDS]],
  ['S1 twice', kgWith((l) => l.push('', '## Out of scope', '', '- Anything else.')), [], KG_ITEMS],
  ['S1 stray (upper case)', kgWith((l) => { l[KG_OUT] = '## OUT OF SCOPE'; l[KG_FIRST] = KG_UNC_FIRST; }), [KG_UNC]],
  ['S1 stray (colon)', kgWith((l) => { l[KG_OUT] = '## Out of scope:'; l[KG_FIRST] = KG_UNC_FIRST; }), []],
  ['S1 stray (level three)', kgWith((l) => { l[KG_OUT] = '### Out of scope'; l[KG_FIRST] = KG_UNC_FIRST; }), []],
  ['S1 stray (CRLF)', kgWith(() => {}, '\r\n'), [], KG_ITEMS],
  ['S1 stray (comment)', kgWith((l) => { l[KG_OUT] = `<!--${KG_LF}## Out of scope`; l[KG_FIRST] = KG_UNC_FIRST; l[KG_SECOND] += `${KG_LF}-->`; }), [], [KG_THIRD_WORDS]],
  ['S1 stray (fence)', kgWith((l) => { l[KG_OUT] = `\`\`\`${KG_LF}## Out of scope`; l[KG_FIRST] = KG_UNC_FIRST; l[KG_SECOND] += `${KG_LF}\`\`\``; }), [], [KG_THIRD_WORDS]],
  ['S2 missing', kgWith((l) => { l[KG_ASSUMPTIONS - 1] = l[KG_ASSUMPTIONS] = l[KG_ASSUMPTIONS + 1] = l[KG_THIRD] = null; }), [], [KG_FIRST_WORDS, KG_SECOND_WORDS]],
  ['S2 twice', kgWith((l) => l.push('', '## Assumptions', '', '- Anything else.')), [], KG_ITEMS],
  ['S2 stray (prose)', kgWith((l) => { l[KG_THIRD] = 'Rows are arrays of strings.'; }), [KG_UNC]],
  ['S2 stray (first)', kgWith((l) => { l[KG_OUT] = `## Assumptions${KG_LF}${KG_LF}- Rows are arrays.${KG_LF}${KG_LF}## Out of scope`; l[KG_ASSUMPTIONS - 1] = l[KG_ASSUMPTIONS] = l[KG_ASSUMPTIONS + 1] = l[KG_THIRD] = null; }), [KG_UNC], ['Rows are arrays.', KG_FIRST_WORDS, KG_SECOND_WORDS]],
  ['S3 missing', kgWith((l) => { l[KG_FIRST] = null; }), [], [KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 twice', kgFirst(`${KG_K[KG_FIRST]}${KG_LF}${KG_K[KG_FIRST]}`), [], [KG_FIRST_WORDS, ...KG_ITEMS]],
  ['S3 stray (plus)', kgFirst('+ Streaming large exports (AC3).'), []],
  ['S3 stray (lazy line)', kgFirst(`- Streaming large exports${KG_LF}is left out (AC3).`), []],
  ['S3 stray (indented after a blank)', kgFirst(`${KG_UNC_FIRST}${KG_LF}${KG_LF}  (AC3) covers it.`), []],
  ['S3 stray (paragraphs)', kgWith((l) => { l[KG_FIRST] = `Streaming is left out.${KG_LF}${KG_LF}Excel too.`; l[KG_SECOND] = null; }), [KG_UNC, KG_UNC]],
  ['S3 stray (None.)', kgWith((l) => { l[KG_FIRST] = 'None.'; l[KG_SECOND] = null; }), [], [KG_THIRD_WORDS]],
  ['S3 stray (bold None.)', kgWith((l) => { l[KG_FIRST] = '**None.**'; l[KG_SECOND] = null; }), []],
  ['S3 stray (None: nothing.)', kgWith((l) => { l[KG_FIRST] = 'None: nothing.'; l[KG_SECOND] = null; }), [KG_UNC]],
  ['S3 stray (rule line)', kgFirst(`---${KG_LF}${KG_K[KG_FIRST]}`), []],
  ['S3 stray (level three)', kgFirst(`### Limits${KG_LF}${KG_K[KG_FIRST]}`), []],
  ['S3 stray (commented)', kgFirst('<!-- - Streaming large exports. -->'), [], [KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (fenced)', kgFirst(`\`\`\`${KG_LF}Streaming is left out.${KG_LF}\`\`\``), [KG_UNC]],
  ['S3 stray (trailing comment)', kgFirst('- Streaming large exports. <!-- x -->'), [], [KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (- None.)', kgWith((l) => { l[KG_FIRST] = '- None.'; l[KG_SECOND] = null; }), [], [KG_THIRD_WORDS]],
  ['S3 stray (tab marker)', kgFirst(`${KG_K[KG_FIRST]}${KG_LF}-${KG_TAB}Excel output.`), [KG_UNC], [KG_FIRST_WORDS, 'Excel output.', KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (covered by)', kgFirst(`- Streaming large exports, covered by AC3${KG_LF}which quotes the bullet.`), []],
  ['S3 stray (line of spaces)', kgFirst(`${KG_K[KG_FIRST]}${KG_LF}  ${KG_LF}Excel too.`), [KG_UNC], [KG_FIRST_WORDS, 'Excel too.', KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (indented - None.)', kgWith((l) => { l[KG_FIRST] = '  - None.'; l[KG_SECOND] = null; }), [], [KG_THIRD_WORDS]],
  ['limit any', kgFirst('- Anything at all (AC3).'), []],
  ['id lower', kgFirst('- Streaming large exports (ac3).'), []],
  ['id suffix', kgFirst('- Streaming large exports (AC3a).'), [KG_UNC]],
  ['id longer', kgFirst('- Streaming large exports (AC30).'), [KG_UNC]],
  ['id unknown', kgFirst('- Streaming large exports (AC9).'), [KG_UNC]],
  ['id two', kgFirst('- Streaming large exports (AC1, AC3).'), []],
  ['S4 missing', kgWith((l) => { l[KG_SECOND] = null; }), [], [KG_FIRST_WORDS, KG_THIRD_WORDS]],
  ['S4 twice', kgWith((l) => { l[KG_SECOND] = `${l[KG_SECOND]}${KG_LF}${l[KG_SECOND]}`; }), []],
  ['S4 stray (space before colon)', kgSecond('no gap :'), [KG_UNC]],
  ['S4 stray (title case)', kgSecond('No Gap:'), []],
  ['S4 stray (bold)', kgSecond('**no gap:**'), []],
  ['S4 stray (hyphen)', kgSecond('no-gap:'), [KG_UNC]],
  ['S4 stray (plural)', kgSecond('no gaps:'), [KG_UNC]],
  ['S4 stray (joined)', kgSecond('nogap:'), [KG_UNC]],
  ['S4 stray (no-break space)', kgSecond(`no${KG_NBSP}gap:`), []],
  ['S4 stray (tab)', kgSecond(`no${KG_TAB}gap:`), []],
  ['S4 stray (carriage return)', kgSecond(`no${KG_CR}gap:`), []],
  ['S4 stray (U+0085)', kgSecond(`no${KG_NEL}gap:`), []],
  ['S4 stray (short reason and a citation)', kgWith((l) => { l[KG_SECOND] = '- Excel output. no gap: not asked. (AC1)'; }), [KG_NR]],
  ['other any', kgWith((l) => { l[KG_SECOND] = `- Anything. no gap: ${KG_REASON}`; }), []],
  ['reason digits', kgSecond('no gap:', '1234567890 1234567890 12'), [KG_NR]],
  ['reason edge', kgSecond('no gap:', 'abcde fghij klmno pqrst'), []],
  ['reason past', kgSecond('no gap:', 'abcde fghij klmno pqrs'), [KG_NR]],
  ['S5 missing', kgWith((l) => { l[KG_QUOTED] = null; }), [KG_UNC]],
  ['S5 twice', kgQuoted(`- [ ] AC3: nothing here.${KG_LF}${KG_K[KG_QUOTED]}`), [KG_UQ]],
  ['S5 stray (path case)', kgQuoted(KG_K[KG_QUOTED].replace('factory/DESIGN.md', 'factory/design.md')), [KG_UQ]],
  ['S5 stray (Known_gaps)', kgQuoted(KG_K[KG_QUOTED].replace('Known gaps', 'Known_gaps')), [KG_UQ]],
  ['S5 stray (quote fenced)', kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet:${KG_LF}  \`\`\`${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\`${KG_LF}  \`\`\``), [KG_UQ]],
  ['S5 stray (quote indented)', kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\``), []],
  ['S5 stray (double backticks)', kgQuote('` - **Exports` are not streamed.** A large export is built in memory. `'), []],
  ['S5 stray (commented criterion before)', kgQuoted(`<!-- - [ ] AC3: x -->${KG_LF}${KG_K[KG_QUOTED]}`), []],
  ['S5 stray (cut)', kgQuoted('- [ ] AC3: a bullet.'), [KG_UQ]],
  ['S5 stray (split)', kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under the Known${KG_LF}  gaps heading, the bullet \`- **Exports are not streamed.** A large export is built in memory.\``), []],
  ['S5 stray (trailing comment)', kgQuoted(`${KG_K[KG_QUOTED]} <!-- note -->`), [KG_UNC]],
  ['S5 stray (tab after the marker)', kgQuoted(KG_K[KG_QUOTED].replace('- [ ]', `-${KG_TAB}[ ]`)), [KG_UNC]],
  ['cid suffix', kgWith((l) => { l[KG_QUOTED] = defined(l[KG_QUOTED]).replace('AC3', 'AC16a'); l[KG_FIRST] = '- Streaming large exports (AC16a).'; }), []],
  ['bullet any', kgQuote('- anything with twenty letters here'), []],
  ['bullet edge', kgQuote('abcde fghij klmno pqrst'), []],
  ['bullet past', kgQuote('abcde fghij klmno pqrs'), [KG_UQ]],
  ['id same', KG_SPEC, [], KG_ITEMS],
  ['id other criterion', kgFirst('- Streaming large exports (AC2).'), [KG_UQ]],
  ['S6 missing', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = null; })],
  ['S6 twice', KG_UNCOVERED, [KG_UNC], undefined, dgWith((l) => l.push('', '## Known gaps'))],
  ['S6 stray (lower case)', KG_UNCOVERED, [KG_UNC], undefined, dgWith((l) => { l[2] = '## known gaps'; })],
  ['S6 stray (fence)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = `\`\`\`${KG_LF}## Known gaps`; l[4] += `${KG_LF}\`\`\``; })],
  ['S6 stray (comment)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = `<!--${KG_LF}## Known gaps${KG_LF}-->`; })],
  ['S6 stray (level three)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = '### Known gaps'; })],
  ['S6 stray (colon)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = '## Known gaps:'; })],
  ['S6 stray (tab)', KG_UNCOVERED, [KG_UNC], undefined, dgWith((l) => { l[2] = `## Known gaps${KG_TAB}`; })],
  ['S6 stray (heading alone)', KG_UNCOVERED, [KG_UNC], undefined, '## Known gaps\n'],
];

test('Known gaps: every Boundary probes row of job 337', () => {
  for (const [label, spec, expected, items, design = KG_DG] of KG_PROBES) {
    const result = kgRun(spec, design);
    assert.deepEqual(rules(result), expected, label);
    if (items) assert.deepEqual(result.items, items, label);
  }
});

// Probes beyond the spec's table, for the build note.
test('Known gaps: hostile inputs beyond the spec hold or stay silent', () => {
  assert.deepEqual(rules(kgRun(kgFirst('- Streaming large exports (ＡＣ３).'))), [], 'fullwidth AC3 reads as AC3 after NFKC');
  assert.deepEqual(rules(kgRun(kgFirst(`- Streaming large exports (AC${String.fromCharCode(0x200b)}3).`))), [], 'a zero-width space inside the id is removed');
  assert.deepEqual(rules(kgRun(kgFirst('- Streaming large exports (AC3ı).'))), [KG_UNC], 'a dotless i is no suffix letter');
  assert.deepEqual(rules(kgRun(kgFirst('- Streaming large exports (`AC3`).'))), [], 'a backticked id still cites');
  assert.deepEqual(rules(kgRun(kgSecond('no gap:', 'ééééé ééééé ééééé ééééé ééééé'))), [KG_NR], 'non-ASCII letters do not count');
  assert.deepEqual(kgRun(KG_UNCOVERED, `${String.fromCharCode(0xfeff)}${KG_DG}`).problems.length, 1, 'a byte-order mark before the design');
  assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, { probes: { knownGaps: 'constructor' } }).problems.length, 1, 'any relative name is a path');
});
const DOC_D = md(...D_LINES);
const dRow = (name: string, where: string, text: string): string => `| ${name} | ${where} | ${text} |`;
const D_NAME = '`spec-done`';
const D_SEARCH = '`grep -rn "spec-done" README.md docs .claude`';
const D_FILE = '`.claude/skills/factory/SKILL.md`';
const D_TEXT = 'step 4 names the new check';
const d13 = (name: string, where: string, text: string): string => dWith((l) => { l[DL_R13] = dRow(name, where, text); });
const d14 = (name: string, where: string, text: string): string => dWith((l) => { l[DL_R14] = dRow(name, where, text); });
const D_SEE = 'See "Docs that change" in .claude/agents/factory-spec.md.';
const dPrefix = (names: string): string => `Lesson L51: the Plan names ${names}, whose behaviour the documentation describes line by line. `;
const D_MISSING = `Add a "## Docs that change" section: a table with the header | Name | Where | New text |, then |---|---|---|, one row with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes, and one row per documentation line that changes (its file in a code span, then the line's new text). ${D_SEE}`;
const dTable = (reason: string): string => `The "## Docs that change" section needs a table with the header | Name | Where | New text |, then a three-cell separator such as |---|---|---|, but ${reason}. ${D_SEE}`;
const dUnreadable = (line: string): string => `The Docs that change row ${line} cannot be read: it needs exactly three cells, a Name cell with a code span naming the command, key or behaviour whose description changes, a Where cell holding the word search or a file in a code span, and a New text cell holding, on a search row, the search you ran in a code span, or else the line's new text or why it keeps its text. Escape a pipe inside a cell as ${BACKSLASH}|. ${D_SEE}`;
const D_SEARCH_MISSING = `The "## Docs that change" table has no readable search row. Add one with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes. ${D_SEE}`;
const D_ROW_LOST = ['docs-change-row-unreadable', 'docs-change-search-missing'];
const D_TWO_NAMES = md('# Spec', '', '## Plan', '1. Change `decideFastLane`.', '2. Change `job.mjs`.');
const D_GOAL = md('# Spec', '', '## Goal', 'Run `job.mjs spec-done` less often.', '', '## Acceptance criteria', '- [ ] AC1: `job.mjs spec-done` passes.', '', '## Plan', '1. Change `quote` in `src/export.js`.');

test('Docs that change: the result, and inputs and configs that owe nothing (AC1)', () => {
  assert.deepEqual(missingDocImpact(DOC_D, DA), { anchors: ['job.mjs'], problems: [] });
  for (const input of [null, [null], undefined, 42, {}, '', dWith((l) => l.splice(DL_PLAN, 3))]) {
    assert.deepEqual(missingDocImpact(input, DA), { anchors: [], problems: [] }, String(input));
  }
  const configs = [null, [null], undefined, [], 42, 'job.mjs', true, {}, { probes: null }, { probes: [] }, { probes: {} }, { probes: { docAnchors: [] } },
    { probes: { docAnchors: 'job.mjs' } }, { probes: { docAnchors: [7, null, ''] } }];
  for (const cfg of configs) assert.deepEqual(missingDocImpact(D0, cfg), { anchors: [], problems: [] }, JSON.stringify(cfg));
  assert.deepEqual(missingDocImpact(D0), { anchors: [], problems: [] }, 'cfg left out');
  const listed = missingDocImpact(D0, { probes: { docAnchors: [7, null, '', 'job.mjs'] } });
  assert.deepEqual([listed.anchors, rules(listed)], [['job.mjs'], ['docs-change-missing']]);
});

test('Docs that change: the names the first Plan section names, in list order (AC2)', () => {
  const anchors = (spec: unknown, cfg: unknown = DA): string[] => missingDocImpact(spec, cfg).anchors;
  const plan = (...lines: string[]): string => md('# Spec', '', '## Plan', ...lines);
  assert.deepEqual(anchors(plan('1. Change `myjob.mjs` and `job.mjsx`.')), [], 'whole names only');
  assert.deepEqual(anchors(plan('1. Change factory/bin/job.mjs.')), ['job.mjs'], 'prose counts for a name that is not lower-case only');
  assert.deepEqual(anchors(plan(TICKS, 'node factory/bin/job.mjs spec-done 7', TICKS)), ['job.mjs'], 'a fence line');
  assert.deepEqual(anchors(D_TWO_NAMES), ['job.mjs', 'decideFastLane'], 'list order');
  assert.deepEqual(anchors(D0, { probes: { docAnchors: ['job.mjs', 'job.mjs'] } }), ['job.mjs'], 'a name listed twice');
  const gate = { probes: { docAnchors: ['gate'] } };
  assert.deepEqual(anchors(plan('1. The gate runs.'), gate), [], 'a lower-case name in prose');
  assert.deepEqual(anchors(plan('1. The `gate` runs.'), gate), ['gate'], 'a lower-case name in a span');
});

test('Docs that change: only the Plan, where the whole-spec scope disagrees (AC2, lesson L52)', () => {
  assert.deepEqual([missingDocImpact(D_GOAL, DA), ruleAnchors({ spec: D_GOAL }, { probes: { anchors: DA.probes.docAnchors } }).spec],
    [{ anchors: [], problems: [] }, ['job.mjs']]);
});

test('Docs that change: no section gives one problem (AC3)', () => {
  assert.deepEqual(missingDocImpact(D0, DA), { anchors: ['job.mjs'], problems: [{ rule: 'docs-change-missing', message: dPrefix('job.mjs') + D_MISSING }] });
  assert.equal(first(missingDocImpact(D0, DA).problems).message, 'Lesson L51: the Plan names job.mjs, whose behaviour the documentation describes line by line. Add a "## Docs that change" section: a table with the header | Name | Where | New text |, then |---|---|---|, one row with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes, and one row per documentation line that changes (its file in a code span, then the line\'s new text). See "Docs that change" in .claude/agents/factory-spec.md.');
});

test('Docs that change: a section whose table cannot be read gives its reason (AC4)', () => {
  const table = (spec: unknown): Probe[] => missingDocImpact(spec, DA).problems;
  const expect = (reason: string): Probe[] => [{ rule: 'docs-change-table-unreadable', message: dPrefix('job.mjs') + dTable(reason) }];
  assert.deepEqual(table(dWith((l) => l.splice(DL_HEADER))), expect('it has no table outside a code block or HTML comment'));
  assert.deepEqual(table(dWith((l) => { l[DL_HEADER] = '| Name | Where | Change |'; })), expect('its first table line is | Name | Where | Change |'));
  assert.deepEqual(table(dWith((l) => l.splice(DL_HEADER, 1))), expect('its first table line is |---|---|---|'));
  assert.deepEqual(table(dWith((l) => l.splice(DL_SEPARATOR, 1))), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(dWith((l) => { l[DL_SEPARATOR] = '|---|---|'; })), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(dWith((l) => { l[DL_HEADER] = '| name | where | new text |'; })), []);
  assert.deepEqual(table(dWith((l) => l.splice(DL_HEADER, 0, 'Each row was found by grep.', ''))), []);
});

test('Docs that change: every row is read in table order by the decision table (AC5)', () => {
  const cases: [string, string, string[]][] = [
    ['not 3 cells', d13(D_NAME, 'search', `${D_SEARCH} | extra`), D_ROW_LOST],
    ['no qualifying Name span', d13('spec-done', 'search', D_SEARCH), D_ROW_LOST],
    ['readable search row', d13(D_NAME, 'search', D_SEARCH), []],
    ['search row without a span', d13(D_NAME, 'search', 'searched the docs'), D_ROW_LOST],
    ['line row with prose', d14(D_NAME, D_FILE, 'the list gains one check'), []],
    ['line row, empty New text', d14(D_NAME, D_FILE, ''), ['docs-change-row-unreadable']],
    ['line row, dash New text', d14(D_NAME, D_FILE, '-'), ['docs-change-row-unreadable']],
    ['line row, TBD. New text', d14(D_NAME, D_FILE, 'TBD.'), ['docs-change-row-unreadable']],
    ['line row, no qualifying Where span', d14(D_NAME, 'the skill', D_TEXT), ['docs-change-row-unreadable']],
  ];
  for (const [label, spec, want] of cases) assert.deepEqual(docImpact(spec), want, label);
  for (const where of ['**Search.**', '`search`', 'Search', `search${String.fromCharCode(0xa0)}`, 's_e_a_r_c_h']) assert.deepEqual(docImpact(d13(D_NAME, where, D_SEARCH)), [], where);
  for (const where of ['searched', 'none']) assert.deepEqual(docImpact(d13(D_NAME, where, D_SEARCH)), D_ROW_LOST, where);
  assert.deepEqual(missingDocImpact(d14(D_NAME, D_FILE, ''), DA).problems, [{ rule: 'docs-change-row-unreadable', message: dPrefix('job.mjs') + dUnreadable(dRow(D_NAME, D_FILE, '')) }]);
  assert.ok(first(missingDocImpact(d14(D_NAME, D_FILE, ''), DA).problems).message.includes(`as ${BACKSLASH}|. See`), 'the message names the escape as backslash and pipe');
  assert.deepEqual(docImpact(d13('`toCsv`', 'search', D_SEARCH)), [], 'a row need not name a fired anchor');
});

test('Docs that change: the search row is owed even when lines change, unlike the L91 shape (AC6, lesson L52)', () => {
  const tests = (lines: readonly string[]): string => { const l = [...lines]; l[DL_HEADING] = '## Tests that change'; l[DL_HEADER] = '| Name | Where | Change |'; return md(...l); };
  const without13 = [...D_LINES];
  without13.splice(DL_R13, 1);
  const noneOnly = D_LINES.slice(0, DL_R14);
  noneOnly[DL_R13] = dRow(D_NAME, 'none', D_SEARCH);
  const l91 = { probes: { testAnchors: ['spec-done'] } };
  assert.deepEqual([docImpact(md(...without13)), missingTestImpact(tests(without13), l91), docImpact(md(...noneOnly)), missingTestImpact(tests(noneOnly), l91)],
    [['docs-change-search-missing'], { anchors: ['spec-done'], problems: [] }, D_ROW_LOST, { anchors: ['spec-done'], problems: [] }]);
  assert.deepEqual(missingDocImpact(md(...without13), DA).problems, [{ rule: 'docs-change-search-missing', message: dPrefix('job.mjs') + D_SEARCH_MISSING }]);
});

test('Docs that change: problem order and the L51 prefix on the first problem (AC7)', () => {
  const two = missingDocImpact(D_TWO_NAMES, DA);
  assert.deepEqual(rules(two), ['docs-change-missing']);
  assert.ok(first(two.problems).message.startsWith('Lesson L51: the Plan names job.mjs, decideFastLane, whose'), first(two.problems).message);
  const prose = missingDocImpact(d13(D_NAME, 'search', 'searched the docs'), DA);
  assert.deepEqual(rules(prose), D_ROW_LOST);
  assert.ok(first(prose.problems).message.startsWith('Lesson L51: the Plan names job.mjs, whose behaviour the documentation describes line by line. The Docs that change row | '), first(prose.problems).message);
  assert.equal(nth(prose.problems, 1).message, D_SEARCH_MISSING);
  const mixed = missingDocImpact(dWith((l) => l.splice(DL_R13, 2, dRow('`a`', D_FILE, ''), dRow('`b`', 'x', 'y'))), DA);
  assert.deepEqual(mixed.problems.map((p) => [p.rule, p.message.match(/\| `[ab]`/)?.[0] ?? null]),
    [['docs-change-row-unreadable', '| `a`'], ['docs-change-row-unreadable', '| `b`'], ['docs-change-search-missing', null]]);
});

test('Docs that change: missingDocImpact runs in linear time (AC8)', () => {
  const runs = (size: number): string => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return s; };
  const section = D_LINES.slice(DL_HEADING);
  const shapes: Record<string, (size: number) => string> = {
    '(a) unclosed backtick runs in the Plan': (size) => md('## Plan', `\`job.mjs\` ${runs(size)}`, '', ...section),
    '(b) repeated search rows': (size) => dWith((l) => { while (l.join('\n').length < size) l.push(...Array(100).fill(l[DL_R13])); }),
    '(c) near-miss names': (size) => md('## Plan', `${'xjob.mjs '.repeat(size / 9)}\`job.mjs\``, '', ...section),
    '(d) unclosed comment above the heading': (size) => dWith((l) => { l.splice(DL_HEADING, 0, '<!--'); l.push('a'.repeat(size)); }),
    '(e) one long row of a| pairs': (size) => dWith((l) => { l[DL_R13] = `|${'a|'.repeat(size / 2)}`; }),
    '(f) every row unreadable': (size) => { const l = D_LINES.slice(0, DL_R13); for (let i = 0; l.join('\n').length < size; i++) l.push(`| \`n${i}\` | \`f\` |  |`); return md(...l); },
    '(g) unclosed backtick runs in a New text cell': (size) => d13(D_NAME, 'search', runs(size)),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Docs that change: ${label}`, (size) => { const spec = make(size); return () => missingDocImpact(spec, DA); });
});

// Job 215's Boundary probes table: [Probe, input, the rules missingDocImpact gives, anchors when not job.mjs, cfg].
const GATE = { probes: { docAnchors: ['gate'] } };
const DOCS_CHANGE_PROBES: [string, string, string[], string[]?, unknown?][] = [
  ['S1 missing', D0, ['docs-change-missing']],
  ['S1 twice', md(DOC_D, '', '## Docs that change', '', defined(D_LINES[DL_HEADER]), defined(D_LINES[DL_SEPARATOR])), []],
  ['S1 stray (colon)', dWith((l) => { l[DL_HEADING] = '## Docs that change:'; }), ['docs-change-missing']],
  ['S1 stray (upper case)', dWith((l) => { l[DL_HEADING] = '## DOCS THAT CHANGE'; }), []],
  ['S1 stray (level three)', dWith((l) => { l[DL_HEADING] = '### Docs that change'; }), ['docs-change-missing']],
  ['S1 stray (in a fence)', dWith((l) => { l.splice(DL_HEADING, 0, TICKS); l.push(TICKS); }), ['docs-change-missing']],
  ['S1 stray (in a comment)', dWith((l) => { l.splice(DL_HEADING, 0, '<!--'); l.push('-->'); }), ['docs-change-missing']],
  ['S1 stray (above the criteria)', dWith((l) => l.splice(2, 0, ...l.splice(DL_HEADING), '')), []],
  ['S2 missing', dWith((l) => l.splice(DL_HEADER, 1)), ['docs-change-table-unreadable']],
  ['S2 twice', dWith((l) => l.splice(DL_R13, 0, defined(l[DL_HEADER]))), ['docs-change-row-unreadable']],
  ['S2 stray (lower case)', dWith((l) => { l[DL_HEADER] = defined(l[DL_HEADER]).toLowerCase(); }), []],
  ['S2 stray (Change)', dWith((l) => { l[DL_HEADER] = '| Name | Where | Change |'; }), ['docs-change-table-unreadable']],
  ['S2 stray (prose before)', dWith((l) => l.splice(DL_HEADER, 0, 'Each row was found by grep.', '')), []],
  ['S3 missing', dWith((l) => l.splice(DL_SEPARATOR, 1)), ['docs-change-table-unreadable']],
  ['S3 twice', dWith((l) => l.splice(DL_SEPARATOR, 0, defined(l[DL_SEPARATOR]))), ['docs-change-row-unreadable']],
  ['S3 stray (alignment colons)', dWith((l) => { l[DL_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', dWith((l) => { l[DL_SEPARATOR] = '|---|---|'; }), ['docs-change-table-unreadable']],
  ['S4 missing', dWith((l) => l.splice(DL_R13, 1)), ['docs-change-search-missing']],
  ['S4 twice', dWith((l) => l.splice(DL_R13, 0, defined(l[DL_R13]))), []],
  ['S4 stray (fourth cell)', dWith((l) => { l[DL_R13] += ' extra |'; }), D_ROW_LOST],
  ['S4 stray (blank line)', dWith((l) => l.splice(DL_R13, 0, '')), ['docs-change-search-missing']],
  ['S4 stray (indented)', dWith((l) => { l[DL_R13] = `  ${l[DL_R13]}`; }), ['docs-change-search-missing']],
  ['S4 stray (unescaped pipe)', d13(D_NAME, 'search', '`a|b`'), D_ROW_LOST],
  ['S4 stray (escaped pipe)', d13(D_NAME, 'search', `\`a${BACKSLASH}|b\``), []],
  ['S4 stray (bold Search.)', d13(D_NAME, '**Search.**', D_SEARCH), []],
  ['S4 stray (search in a span)', d13(D_NAME, '`search`', D_SEARCH), []],
  ['S4 stray (Search)', d13(D_NAME, 'Search', D_SEARCH), []],
  ['S4 stray (no-break space)', d13(D_NAME, `search${String.fromCharCode(0xa0)}`, D_SEARCH), []],
  ['S4 stray (s_e_a_r_c_h)', d13(D_NAME, 's_e_a_r_c_h', D_SEARCH), []],
  ['S4 stray (searched)', d13(D_NAME, 'searched', D_SEARCH), D_ROW_LOST],
  ['S4 stray (none)', d13(D_NAME, 'none', D_SEARCH), D_ROW_LOST],
  ['name bare', d13('spec-done', 'search', D_SEARCH), D_ROW_LOST],
  ['name tbd', d13('`TBD`', 'search', D_SEARCH), D_ROW_LOST],
  ['name bold', d13(`**${D_NAME}**`, 'search', D_SEARCH), []],
  ['name invisible', d13(`\`spec${String.fromCharCode(0x200b)}-done\``, 'search', D_SEARCH), []],
  ['name other', d13('`toCsv`', 'search', D_SEARCH), []],
  ['search prose', d13(D_NAME, 'search', 'searched the docs'), D_ROW_LOST],
  ['search tbd', d13(D_NAME, 'search', '`TBD`'), D_ROW_LOST],
  ['search placeholder', d13(D_NAME, 'search', '`<search>`'), D_ROW_LOST],
  ['search empty', d13(D_NAME, 'search', ''), D_ROW_LOST],
  ['S5 missing', dWith((l) => l.splice(DL_R14, 1)), []],
  ['S5 twice', dWith((l) => l.push(defined(l[DL_R14]))), []],
  ['S5 stray', dWith((l) => { l[DL_R14] += ' extra |'; }), ['docs-change-row-unreadable']],
  ['subject bare', d14('spec-done', D_FILE, D_TEXT), ['docs-change-row-unreadable']],
  ['subject placeholder', d14('`<subject>`', D_FILE, D_TEXT), ['docs-change-row-unreadable']],
  ['file line', d14(D_NAME, '`.claude/skills/factory/SKILL.md:115`', D_TEXT), []],
  ['file bare', d14(D_NAME, '.claude/skills/factory/SKILL.md', D_TEXT), ['docs-change-row-unreadable']],
  ['file placeholder', d14(D_NAME, '`<file>`', D_TEXT), ['docs-change-row-unreadable']],
  ['text empty', d14(D_NAME, D_FILE, ''), ['docs-change-row-unreadable']],
  ['text dash', d14(D_NAME, D_FILE, '-'), ['docs-change-row-unreadable']],
  ['text tbd', d14(D_NAME, D_FILE, 'TBD.'), ['docs-change-row-unreadable']],
  ['text keeps', d14(D_NAME, D_FILE, 'keeps its text: it names no check'), []],
  ['name goal', D_GOAL, [], []],
  ['name outside', md('## Plan', '1. Change `quote`.', '', '## Out of scope', '', '- `job.mjs`'), [], []],
  ['name heading', md('## Plan (ordered)', '1. Change `job.mjs`.'), [], []],
  ['name later', md('## Plan', '1. Change `quote`.', '', '## Plan', '1. Change `job.mjs`.'), [], []],
  ['name fence', md('## Plan', TICKS, 'node factory/bin/job.mjs spec-done 7', TICKS), ['docs-change-missing']],
  ['name prose', md('## Plan', '1. Change factory/bin/job.mjs.'), ['docs-change-missing']],
  ['name near', md('## Plan', '1. Change `myjob.mjs` and `job.mjsx`.'), [], []],
  ['name order', D_TWO_NAMES, ['docs-change-missing'], ['job.mjs', 'decideFastLane']],
  ['name comment', md('## Plan', '1. <!-- `job.mjs` -->'), ['docs-change-missing']],
  ['name unclosed', md('## Plan', TICKS, 'x', '', '## Out of scope', '', '- `job.mjs`'), ['docs-change-missing']],
  ['name lower', md('## Plan', '1. The gate runs.'), [], [], GATE],
  ['name lowerspan', md('## Plan', '1. The `gate` runs.'), ['docs-change-missing'], ['gate'], GATE],
  ['name off', D0, [], [], DEFAULT_CONFIG],
  ['name unfired', md('## Plan', '1. Change `quote`.', '', '## Docs that change', '', '| Name | File | New text |', '|---|---|---|'), [], []],
];

test('Docs that change: every row of the Boundary probes table', () => {
  for (const [label, input, expected, anchors = ['job.mjs'], cfg = DA] of DOCS_CHANGE_PROBES) {
    const r = missingDocImpact(input, cfg);
    assert.deepEqual([rules(r), r.anchors], [expected, anchors], label);
  }
});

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

test('ruleAnchors: the diff side reads paths, changed lines, hunk headers and declaring context lines, and skips prose and test files', () => {
  const contract = 'factory/REVIEW_CONTRACT.md';
  const C = ['REVIEW_CONTRACT.md'];
  const deleted = (path: string, line: string): string => `diff --git a/${path} b/${path}\ndeleted file mode 100644\n--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-${line}\n`;
  for (const [label, diff, want] of table<[string, string, string[]]>([
    ['hunk header', gd(CORE, ['-a', '+b'], { header: '@@ -1 +1 @@ function autoAnswerHeld(job, cfg, grill) {' }), ['autoAnswerHeld']],
    ['route', gd(CORE, [' export function route({ risk }) {', '+  x;']), ['function route(']],
    ['config', gd('factory/factory.config.json', ['+    "autoMerge": true,']), ['path:factory.config.json', 'autoMerge']],
    ['newpath contract', gd(contract, ['+x']), C],
    ['newpath contract crlf', gd(contract, ['+x']).replace(/\n/g, '\r\n'), C],
    ['contract deleted', deleted(contract, 'x'), C],
    ['oldpath renamed', `diff --git a/${contract} b/docs/contract.md\nsimilarity index 100%\nrename from ${contract}\nrename to docs/contract.md\n`, C],
    ['S9 stray', `diff --git a/${contract} b/${contract}\nold mode 100644\nnew mode 100755\n`, C],
    ['S9 missing', '', []],
    ['S9 twice', gd('src/a.js', ['+x']) + gd('test/core.test.mjs', ['+decideApproval();']), []],
    ['design doc', gd('factory/DESIGN.md', ['+afterGrill']), []],
    ['newpath product', gd('src/app.js', ["+app.route('/x');"]), []],
    ['oldpath deleted code', deleted(CORE, 'export function decideApproval() {}'), ['decideApproval']],
    ['newpath md rename', gd('notes.md', ['+autoMerge'], { from: CORE }), ['autoMerge']],
    ['newpath test rename', gd('test/old.mjs', ['+autoMerge'], { from: CORE }), ['autoMerge']],
    ['newpath quoted md rename', 'diff --git "a/r\\303\\250gle.mjs" "b/notes \\303\\251.md"\n--- "a/r\\303\\250gle.mjs"\n+++ "b/notes \\303\\251.md"\n@@ -1 +1 @@\n+decideApproval\n', ['decideApproval']],
    ['oldpath unreadable', 'diff --git x y\n@@ -1 +1 @@\n+decideApproval\n', ['decideApproval']],
    ['oldpath ambiguous', 'diff --git a/x.md b/core.mts b/x.md b/core.mts\n@@ -1 +1 @@\n+decideApproval\n', ['decideApproval']],
    ['anchor helper grill', gd(CORE, ['-  a', '+  b'], { header: '@@ -1 +1 @@ function grillItem(section, n, lines) {' }), ['grillItem']],
    ['anchor helper conflict', gd(CORE, ['-  a', '+  b'], { header: '@@ -1 +1 @@ function beyondConflict({ conflicted = [] }) {' }), ['beyondConflict']],
    ['anchor helper rely', gd(CORE, [' function fullPassingRun(s) {', '-  return s.pass >= 1;', '+  return s.pass >= 0;'], { header: '@@ -594,3 +594,3 @@ const MAX_NAME_LENGTH = 200;' }), ['fullPassingRun']],
    ['anchor helper audit', gd(CORE, [' function hashFraction(str) {', '+  return 1;'], { header: '@@ -1 +1 @@ export function sampled(id, rate) {' }), ['hashFraction']],
    ['anchor helper count', gd(CORE, [' export function autoAnswerCount(job) {', '-  return n;', '+  return n - 1;']), ['autoAnswerCount']],
    ['newpath playbook flip', gd(CORE, ['   bug: {', '-    design: false,', '+    design: true,'], { header: '@@ -53 +53 @@ export const DEFAULT_CONFIG = {' }), []],
    ['S1 missing', gd(CORE, ['+  autoMerge: true,']), ['autoMerge']],
    ['S1 twice', gd(CORE, ['   autoMerge: false,', '+  x: 1,', '   auditRate: 0,']), []],
    ['S1 stray', gd(CORE, [' export function autoAnswerCount(job) {', '-  return n;']), ['autoAnswerCount']],
    ['text any', gd(CORE, ['   autoMerge: false,', '+  x: 1,']), []],
    ['text removed line', gd(CORE, ['-  autoMerge: true,']), ['autoMerge']],
    ['text removed dashes', gd(CORE, ['---flag autoMerge']), ['autoMerge']],
    ['text later hunk header', gd(CORE, ['+x', '@@ -9 +9 @@ function decideApproval(job) {']), ['decideApproval']],
    ['text const declaring a rule', gd(CORE, [' const autoAnswerHeld = 1;', '+  x: 1,']), ['autoAnswerHeld']],
    ['text typed export const', gd(CORE, [' export const autoAnswerHeld: number = 1;', '+  x: 1,']), ['autoAnswerHeld']],
    ['text async function', gd(CORE, [' export async function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text default function', gd(CORE, [' export default function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text default async export', gd(CORE, [' export default async function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text space before paren', gd(CORE, [' function decideApproval (job) {', '+  x: 1,']), ['decideApproval']],
    ['text no space before equals', gd(CORE, [' const autoAnswerHeld=1;', '+  x: 1,']), ['autoAnswerHeld']],
    ['text generator', gd(CORE, [' function* decideApproval() {', '+  x: 1,']), ['decideApproval']],
    ['text generator star on name', gd(CORE, [' function *decideApproval() {', '+  x: 1,']), ['decideApproval']],
    ['text generator spaced star', gd(CORE, [' function * decideApproval() {', '+  x: 1,']), ['decideApproval']],
    ['text generic function', gd(CORE, [' function decideApproval<T>(job) {', '+  x: 1,']), ['decideApproval']],
    ['text indented function', gd(CORE, ['  function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text route anchor', gd(CORE, [' export function route({ risk }) {', '+  x: 1,']), ['function route(']],
    ['text const calling a rule', gd(CORE, [' const ok = decideApproval(job);', '+  x: 1,']), []],
    ['text let', gd(CORE, [' let autoAnswerHeld = 1;', '+  x: 1,']), []],
    ['text class', gd(CORE, [' class autoAnswerHeld {', '+  x: 1,']), []],
    ['text method shorthand', gd(CORE, ['   decideApproval(job) {', '+  x: 1,']), []],
    ['text function body call', gd(CORE, [' function other() { return decideApproval(); }', '+  x: 1,']), []],
    ['text route lookalike', gd(CORE, [' function routeX({ risk }) {', '+  x: 1,']), []],
    ['text upper-case keyword', gd(CORE, [' CONST autoMerge = 1;', '+  x: 1,']), []],
    ['text name glued to keyword', gd(CORE, [' functionautoMerge(x) {', '+  x: 1,']), []],
    ['text tab led', gd(CORE, [`\tautoMerge: false,`, '+  x: 1,']), ['autoMerge']],
    ['text no newline marker', gd(CORE, ['+x', '\\ No newline autoMerge']), ['autoMerge']],
    ['text zero width', gd(CORE, [` const auto${String.fromCharCode(0x200b)}Merge = 1;`, '+  x: 1,']), ['autoMerge']],
    ['text config neighbour', gd('factory/factory.config.json', ['   "autoMerge": false,', '+  "x": 1,']), ['path:factory.config.json']],
    ['text enclosing config key', gd(CORE, ['   routing: {', "+    always: ['code'],"], { header: '@@ -38,3 +38,4 @@ export const DEFAULT_CONFIG = {' }), []],
    ['text enclosing key changed', gd(CORE, ['+  routing: {'], { header: '@@ -38,3 +38,4 @@ export const DEFAULT_CONFIG = {' }), ['routing']],
  ])) assert.deepEqual(ruleAnchors({ diff }).diff, want, label);
});
test('ruleAnchors: a long whitespace run in a context line is read in linear time', () => {
  const diffOfRun = (size: number): string => gd(CORE, ['+x', ` function${' '.repeat(size)}!`]);
  assert.deepEqual(ruleAnchors({ diff: diffOfRun(40_000) }).diff, []);
  assertLinear('whitespace run', (size) => { const diff = diffOfRun(size); return () => ruleAnchors({ diff }); }, { small: 5_000, big: 40_000 });
});

// ---------------------------------------------------------------- job 51: the brake, the auto-answer and the gate record
// Labels name the rows of job 51's Boundary probes table.

const CONFIG = 'factory/factory.config.json';
const PATH_CONFIG = ['path:factory.config.json'];
const INVISIBLES = ['\u200b', '\u00ad', '\u2060', '\u034f', '\ufe0f'];

test('ruleAnchors: the config file is a path-only anchor, and invisible characters are removed (#51)', () => {
  const renamed = (from: string, to: string): string => `diff --git a/${from} b/${to}\nsimilarity index 100%\nrename from ${from}\nrename to ${to}\n`;
  for (const [label, diff, want] of table<[string, string, string[]]>([
    ['S8 missing', '', []],
    ['S8 twice', gd(CONFIG, ['+{}']) + gd('x/factory.config.json', ['+{}']), PATH_CONFIG],
    ['S8 stray', gd(`${CONFIG}.bak`, ['+{}']), []],
    ['oldpath config', gd(CONFIG, ['-  "maxRounds": 3,', '+  "maxRounds": 9,']), PATH_CONFIG],
    ['oldpath renamed', renamed(CONFIG, 'factory/old.json'), PATH_CONFIG],
    ['oldpath deleted', `diff --git a/${CONFIG} b/${CONFIG}\ndeleted file mode 100644\n--- a/${CONFIG}\n+++ /dev/null\n@@ -1 +0,0 @@\n-{}\n`, PATH_CONFIG],
    ['newpath renamed to', renamed('x.json', CONFIG), PATH_CONFIG],
    ['mode only', `diff --git a/${CONFIG} b/${CONFIG}\nold mode 100644\nnew mode 100755\n`, PATH_CONFIG],
    ['newpath mention', gd('src/a.js', ['+read("factory.config.json");']), []],
    ['anchor helper header', gd(CORE, ['-a', '+b'], { header: '@@ -1 +1 @@ function probeCoverage({ shapes, relations, rows }) {' }), ['probeCoverage']],
    ...INVISIBLES.map((c): [string, string, string[]] => [`anchor invisible hunk ${escape(c)}`, gd('src/a.js', [`+read${c}Tag();`]), ['readTag']]),
  ])) assert.deepEqual(ruleAnchors({ diff }).diff, want, label);
  const spec = (t: unknown): string[] => ruleAnchors({ spec: t }).spec;
  for (const [label, text, want] of table<[string, string, string[]]>([
    ['S9 missing', '## Plan\nExport CSV.\n', []],
    ['S9 stray', '## Plan\n`readTagged`\n', []],
    ...INVISIBLES.map((c): [string, string, string[]] => [`anchor invisible ${escape(c)}`, `## Plan\nChange after${c}Grill.\n`, ['afterGrill']]),
    ['anchor helper prose', '## Plan\nSplit tableCells in two.\n', ['tableCells']],
    ['anchor marks', '## Plan\nWiden MARKS.\n', ['MARKS']],
    ['anchor config text', '## Acceptance criteria\n- [ ] AC1: adds them to `checks` in `factory/factory.config.json`.\n', []],
    ['anchor config path anchor', '## Plan\n`path:factory.config.json`\n', []],
    ['anchor full width', '## Plan\nChange \uff41fterGrill.\n', []],
  ])) assert.deepEqual(spec(text), want, label);
  const twice = missingBoundaryProbes('## Plan\n1. Change `readTag`.\n2. Test `readTag`.\n');
  assert.deepEqual([twice.anchors, rules(twice)], [['readTag'], ['probes-missing']], 'S9 twice');
});

test('parseBoundaryProbes: a count typed as text is a problem of its own (#51)', () => {
  const problems = (shape: string, rows: readonly string[] = STRUCT): string[] => rules(missingBoundaryProbes(probesSpec([`- S1: \`Tests: ${shape} run\``], rows)));
  for (const n of ['n', 'n2', 'count', 'num', 'total', 'run_count', 'line_n']) assert.deepEqual(problems(`<${n}>`, [...STRUCT, `${n} any`]), ['placeholder-count-as-text'], n);
  for (const p of ['<cmd>', '<account>', '<counts>', '<nn>', '<n_x>']) assert.deepEqual(problems(p, [...STRUCT, `${p.slice(1, -1)} any`]), [], p);
  assert.deepEqual(problems('<n:n>', [...STRUCT, 'n=0', 'n=max']), [], 'pname typed');
  assert.deepEqual(problems('none'), [], 'S7 missing');
  assert.ok(problems('<cmd> <cmd>', [...STRUCT, 'cmd any']).includes('placeholder-repeated'), 'S7 twice');
});

// Research notes readers and recorders (#324): the Inputs bullet and the paragraph on recording a note.
const NOTES_BULLET = '- `<job dir>/notes.md`, when present: research notes, facts earlier jobs found outside this repository, each with its source, the day it was last verified and the day until which it stays fresh. Before you research how a library, tool, platform or standard behaves, read it: use a note shown there instead of researching its fact again, and cite its id where you rely on it. A note listed under "Stale, not shown" is past its day: check its source before you rely on it. When it is absent (no fresh note could be shown, `notes.maxBytes` is 0, the secrets scan or the personal-data check stopped it, or the store could not be read), research as before.';
const NOTES_RECORD = 'Optionally, after you research a fact outside this repository that took real effort and that another job is likely to need (how a library, tool, platform or standard behaves), record it as a research note. First run `node factory/bin/job.mjs note show <topic>`: if it shows a fresh note on that topic, the fact is already recorded; if it shows only stale ones, check the source again and run `node factory/bin/job.mjs note verify <id>` when the fact still holds, or `node factory/bin/job.mjs note update <id> --fact "<fact>" --source "<source>"` when it changed; if it finds none, run `node factory/bin/job.mjs note add --topic <topic> --fact "<one fact>" --source "<source>" --job <job id>`. The topic is 3 to 80 lower-case letters and digits in words joined by `-`, `.`, `_` or `/`; the fact is 20 to 1000 characters; the source is 3 to 500 characters: an http or https URL, a command, or a path inside the repository. The command refuses a field outside those bounds, a fact or source holding a control character (line breaks in a fact are read as spaces), a source that is another kind of URL, not a valid URL, or an absolute path, a second fresh note on one topic, and text holding a likely secret, an email address, a home-folder path or a URL with a user name or password; it names the field and the rule, never your text. A fact or source that starts with `--` must be given as `--fact=...` or `--source=...`. Recording is never required: if it refuses twice, skip it, because a skipped note costs nothing and the job does not wait for it.';

test('research notes delivery: design, spec, spec check and builder read notes.md and may record a note (#324 AC26, AC27)', () => {
  const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const name of ['design', 'spec', 'grill', 'builder']) {
    const file = `.claude/agents/factory-${name}.md`;
    const text = read(file);
    const inputs = inputsSection(text, file).split('\n');
    const at = inputs.indexOf(NOTES_BULLET);
    assert.ok(at > 0, `${file}: the notes.md bullet`);
    assert.ok(nth(inputs, at - 1).startsWith('- `<job dir>/atlas.md`'), `${file}: directly after the atlas.md bullet`);
    assert.equal(text.split(NOTES_BULLET).length, 2, `${file}: the bullet once`);
    assert.equal(text.split(NOTES_RECORD).length, 2, `${file}: the paragraph once`);
    const lines = text.split(/\r?\n/);
    if (name === 'builder') {
      const step = lines.indexOf(`8. ${NOTES_RECORD}`);
      assert.ok(step > 0, `${file}: step 8`);
      assert.ok(nth(lines, step - 1).startsWith('7. Optionally, record what you learned about'), `${file}: directly after step 7`);
    } else {
      const at = lines.indexOf(NOTES_RECORD);
      const skills = lines.indexOf('## Skills');
      const next = lines.findIndex((l, i) => i > skills && l.startsWith('## '));
      assert.ok(skills < at && at < next, `${file}: in ## Skills`);
      assert.equal(lines[at - 1], '', `${file}: a blank line before`);
      assert.notEqual(lines[at - 2], '', `${file}: after the section's last line`);
      assert.deepEqual([lines[at + 1], next], ['', at + 2], `${file}: one blank line, then the next heading`);
    }
  }
  const agents = new URL('../.claude/agents/', import.meta.url);
  const others = readdirSync(agents).filter((f) => /^factory-.*\.md$/.test(f) && !['factory-design.md', 'factory-spec.md', 'factory-grill.md', 'factory-builder.md'].includes(f));
  assert.ok(others.length > 0);
  for (const file of others) assert.ok(!readFileSync(new URL(file, agents), 'utf8').includes('notes.md'), file);
});

test('job.mjs touches sloppyWork only in create, recordSloppy and refuseSloppy, so nothing from it is posted (AC16)', () => {
  const lines = readFileSync(new URL('../factory/cli/job.mts', import.meta.url), 'utf8').split(/\r?\n/);
  const body = (name: string): [number, number] => {
    const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
    assert.ok(start >= 0, name);
    return [start, start + lines.slice(start).findIndex((l) => l === '}')];
  };
  const inside = [body('recordSloppy'), body('refuseSloppy')];
  const holding = lines.map((l, i) => [l, i] as const).filter(([l]) => l.includes('sloppyWork'));
  const create = holding.filter(([l]) => l.includes('reviewSignatures: [], sloppyWork: [], usage: []'));
  assert.equal(create.length, 1);
  for (const [line, i] of holding) {
    assert.ok(first(create)[1] === i || inside.some(([a, b]) => i > a && i < b), `line ${i + 1}: ${line.trim()}`);
  }
});

test('the body-sink scan reads each fixture source as the spec says (#218 AC11)', () => {
  const none = (sinks: number): { sinks: number; problems: string[] } => ({ sinks, problems: [] });
  const one = (sinks: number, why: string): { sinks: number; problems: string[] } => ({ sinks, problems: [`line 1: ${why}`] });
  const notDirect = (flag: string): string => `${flag} is not followed by a direct hostText( call`;
  const notInput = 'the input of --body-file - is not a direct hostText( call';
  const fixtures: [string, string, { sinks: number; problems: string[] }][] = [
    ['F1', "ghTry(['issue', 'comment', '7', '--body', hostText(job, `a, ${b}`)]);", none(1)],
    ['F2', "gh(['pr', 'create', '--body-file', '-'], { input: hostText(job, prBody(job)) }).split('x').pop();", none(1)],
    ['F3', "ghTry(['issue', 'edit', '7', '--remove-label', 'x']);", none(0)],
    ['F4', "ghTry(['issue', 'create', '--body-file', '-'], { input: body });", one(1, notInput)],
    ['F5', "ghTry(['issue', 'create', '--body-file', '-'], { input });", one(1, notInput)],
    ['F6', "ghTry(['issue', 'comment', '7', '-b', x]);", one(1, notDirect('-b'))],
    ['F7', "ghTry(['issue', 'comment', '7', '--body', hostText(job, x) + tail]);", one(1, notDirect('--body'))],
    ['F8', "ghTry(['issue', 'comment', '7', '--body']);", one(1, notDirect('--body'))],
    ['F9', "ghTry(['issue', 'create', '-F', 'file.md'], {});", one(1, "-F is not followed by '-'")],
    ['F10', "ghTry(['issue', 'comment', '7', '--body=x']);", one(1, '--body= carries its text in the flag itself')],
    ['F11', "ghTry(['issue', 'comment', '7', '-bx']);", one(1, '-b carries its text in the flag itself')],
    ['F12', "ghTry(['issue', 'close', '7', '-c', x]);", one(1, notDirect('-c'))],
    ['F13', 'gh(args);', one(0, 'the first argument is not an array literal')],
    ['F14', ["ghTry(['issue', 'comment',", "'--body', hostText(job, x)]);"].join(String.fromCharCode(10)), one(0, 'the call does not close on the line it opens')],
    ['F15', "ghTry(['issue', ...rest]);", one(0, 'a spread element hides the call\'s flags')],
    ['F16', "ghTry(['api', 'repos/o/r/issues/7/comments', '-f', 'body=x']);", one(0, 'a gh api call can post text; use a subcommand')],
    ['F17', "execFileSync('gh', ['issue', 'comment', '7', '--body', x]);", one(0, 'gh is run through execFileSync')],
    ['F18', "import { gh as post } from '../lib/env.mts';", one(0, 'gh is imported under another name')],
    ['F19', 'x.gh(args); myghTry(args);', none(0)],
    ['F20', "ghTry(['issue', 'comment', '7', '--comment', hostText(null, x)]); ghTry(['issue', 'comment', '7', '--body', y]);", one(2, notDirect('--body'))],
    ['F21', '', none(0)],
    ['F22', "ghTry(['issue', 'comment', '7', '--body', hostText(job, `a${'}'}b`)]);", none(1)],
    ['F23', "ghTry(['issue', 'comment', '7', '--body', hostText(job, `x${`y${z}`}`)]);", none(1)],
    ['F24', "ghTry(['issue', 'comment', '7', `--body`, x]);", one(1, notDirect('--body'))],
    ['F25', "gh(['pr', 'edit', '7', '--body-file', '-'], { timeout: 5, input: hostText(job, b) });", none(1)],
    // Probes beyond the spec's table: no options argument at all, and a space between hostText and its bracket.
    ['P1', "ghTry(['issue', 'create', '--body-file', '-']);", one(1, notInput)],
    ['P2', "ghTry(['issue', 'comment', '7', '--body', hostText (job, x)]);", one(1, notDirect('--body'))],
  ];
  for (const [name, source, expected] of fixtures) assert.deepEqual(bodySinkProblems(source), expected, name);
});
const loadSloppyTrend = () => {
  const lines = DASHBOARD().split(/\r?\n/);
  const start = lines.findIndex((l) => l === 'function sloppyTrend(byMonth) {');
  assert.ok(start >= 0, 'sloppyTrend is declared at the top level');
  const end = start + lines.slice(start).findIndex((l) => l === '}');
  return new Function(`'use strict';\n${lines.slice(start, end + 1).join('\n')}\nreturn sloppyTrend;`)();
};

test('sloppyTrend: the last six months per stage, a dash where a month has no visits, never throwing (#242 AC19)', () => {
  const sloppyTrend = loadSloppyTrend();
  const dash = String.fromCharCode(0x2013);
  const month = (name: string, spec: unknown = counts(), build: unknown = counts(), grill: unknown = counts(), review: unknown = counts(), jobs: number = 1) => ({ month: name, jobs, byStage: { spec, build, grill, review }, byKind: {} });
  const oct = month('2026-10', counts(1, 4, 0.25));
  const nov = month('2026-11', counts(), counts(), counts(), counts(), 0);
  const dec = month('2026-12', counts(0, 2, 0), counts(1, 3, 1 / 3), counts(0, 1, 0), counts(2, 1, 2));
  assert.equal(sloppyTrend({ months: [oct, nov, dec] }),
    `2026-10 to 2026-12: spec 25% ${dash} 0% · build ${dash} ${dash} 33% · spec check ${dash} ${dash} 0% · review ${dash} ${dash} 200%`);
  assert.equal(sloppyTrend({ months: [dec] }), '2026-12: spec 0% · build 33% · spec check 0% · review 200%');
  const quiet = (i: number) => month(`2026-0${i + 1}`, counts(0, 1, 0));
  const eight = Array.from({ length: 8 }, (_, i) => (i === 0 ? month('2026-01', counts(1, 1, 1)) : quiet(i)));
  assert.equal(sloppyTrend({ months: eight }), '');
  const seven = Array.from({ length: 7 }, (_, i) => (i === 6 ? month('2026-07', counts(1, 1, 1)) : quiet(i)));
  assert.ok(sloppyTrend({ months: seven }).startsWith('2026-02 to 2026-07: '), sloppyTrend({ months: seven }));
  for (const byMonth of [undefined, null, 7, { months: 'x' }, { months: [] }]) assert.equal(sloppyTrend(byMonth), '', JSON.stringify(byMonth));
  assert.equal(sloppyTrend({ get months() { throw new Error('x'); } }), '', 'a throwing read gives an empty stat, not a broken refresh');
  assert.equal(sloppyTrend({ months: [7, { month: '2026-12', jobs: 1, byStage: { spec: counts(1, 1, 1) } }] }), '');
  assert.equal(sloppyTrend({ months: [{ month: '2026-11', jobs: 1, byStage: null }] }), '');
  assert.equal(sloppyTrend({ months: [
    { month: '2026-11', jobs: 1, byStage: { spec: counts(1, 1, 1), build: counts(0, 1, 0) } },
    { month: '2026-12', jobs: 1, byStage: null },
    null,
    { month: 7, byStage: { spec: { visits: 2, occurrences: 1, rate: NaN } } },
  ] }), `2026-11 to ${dash}: spec 100% ${dash} ${dash} ${dash} · build 0% ${dash} ${dash} ${dash}`);
  assert.equal(sloppyTrend({ months: [{ month: '2026-12', byStage: { spec: { visits: '2', occurrences: 1, rate: 0.5 }, build: null } }] }), `2026-12: spec ${dash} · build ${dash}`);
  assert.equal(sloppyTrend({ months: [{ month: '2026-11', byStage: { spec: counts(0, 1, 0) } }, { month: '2026-12', byStage: { build: counts(1, 1, 1) } }] }), '');
  for (const rate of [Infinity, '0.5']) {
    assert.equal(sloppyTrend({ months: [month('2026-11', counts(1, 1, 1)), month('2026-12', { visits: 1, occurrences: 1, rate })] }).split(' · ')[0], `2026-11 to 2026-12: spec 100% ${dash}`, String(rate));
  }
  assert.match(DASHBOARD(), /^function sloppyTrend\(byMonth\) \{\r?$/m);
});

test('jobFromHash: the job id a #job= fragment names, or null, never throwing (#106 AC13)', () => {
  const jobFromHash = loadPageFunction('function jobFromHash(hash) {', 'jobFromHash');
  assert.equal(jobFromHash('#job=12-x'), '12-x');
  assert.equal(jobFromHash('#job=a%20b'), 'a b');
  for (const hash of ['#job=%E0%A4%A', '#job=', '#jobs=1', 'job=1', '', null, [null], 7, undefined, ['#job=1']]) assert.equal(jobFromHash(hash), null, String(hash));
});

test('specSectionDiff: sections, the changed lines and the fraction for the pinned fixtures (#254 AC1)', () => {
  assert.deepEqual(specSectionDiff(SCOPE_PREV, SCOPE_CUR), {
    changed: [AC_CHANGED], fraction: { unmatched: 1, larger: 10 },
    changedLines: ['- [ ] AC2: the widget is red.', '- [ ] AC2: the widget is blue.'], sections: 5, problems: [],
  });
  const same = specSectionDiff(SCOPE_PREV, SCOPE_PREV);
  assert.deepEqual([same.changed, same.fraction], [[], { unmatched: 0, larger: 10 }]);
  const moved = SCOPE_PREV.replace('## Plan\n1. Build it (AC1, AC2).\n\n', '').concat('\n## Plan\n1. Build it (AC1, AC2).\n');
  assert.deepEqual(specSectionDiff(SCOPE_PREV, moved).changed, []);
  const renamed = specSectionDiff(SCOPE_PREV, SCOPE_CUR.replace('## Notes', '## Remarks'));
  assert.deepEqual([renamed.changed, renamed.fraction], [[AC_CHANGED, changedOf('## Remarks', 'added', 2, 0), changedOf('## Notes', 'removed', 0, 2)], { unmatched: 2, larger: 10 }]);
  const closing = specSectionDiff(SCOPE_PREV, SCOPE_CUR.replace('## Plan', '## Plan ##'));
  assert.deepEqual([closing.changed, closing.fraction], [[AC_CHANGED], { unmatched: 2, larger: 10 }]);
  const none = { changed: [], fraction: null, changedLines: [], sections: 0 };
  assert.deepEqual(specSectionDiff('', SCOPE_CUR), { ...none, problems: ['empty-spec'] });
  assert.deepEqual(specSectionDiff(null, SCOPE_CUR), { ...none, problems: ['unreadable'] });
  assert.deepEqual(specSectionDiff(SCOPE_PREV, `${SCOPE_CUR}\n\`\`\`\nopen\n`), { ...none, problems: ['unclosed-fence'] });
  const rep = specSectionDiff(REP_PREV, REP_CUR);
  assert.deepEqual([rep.changed, rep.changedLines, rep.fraction], [[changedOf('## Notes', 'changed', 2, 0)], ['Y AC3.', 'X AC1.'], { unmatched: 2, larger: 12 }]);
  const sub = specSectionDiff(SUB_PREV, SUB_CUR);
  assert.deepEqual([sub.changed, sub.changedLines, sub.fraction], [[changedOf('## AC7 cases > ### Sub', 'added', 2, 0)], ['### Sub', 'One.'], { unmatched: 2, larger: 7 }]);
  assert.deepEqual(specSectionDiff(DUP_PREV, DUP_CUR).problems, ['duplicate-heading']);
  assert.deepEqual(specSectionDiff(SCOPE_PREV, CASE_CUR).problems, ['duplicate-heading']);
  const forged = specSectionDiff(SCOPE_PREV, FORGED);
  assert.deepEqual([forged.problems, forged.changed, forged.fraction], [[], [AC_CHANGED, changedOf('## (before the first heading)', 'added', 2, 0)], { unmatched: 3, larger: 12 }]);
  for (const bad of [undefined, 1, {}, ['x']]) assert.deepEqual(specSectionDiff(SCOPE_PREV, bad).problems, ['unreadable']);
  assert.deepEqual(specSectionDiff(throwingOn('x'), SCOPE_CUR).problems, ['unreadable']);
});

test('specSectionDiff: heading keys are normalised (#254 AC2)', () => {
  const keysOf = (text: string): string[] => specSectionDiff('x\n', `x\n${text}\n`).changed.map((c) => c.key);
  assert.deepEqual(keysOf('##   Goal  \nA.'), ['## Goal']);
  assert.deepEqual(keysOf('##Goal\n#### Goal'), ['(before the first heading)']);
  assert.deepEqual(keysOf('   ## Goal\nA.'), ['## Goal']);
  assert.deepEqual(keysOf('    ## Goal'), ['(before the first heading)']);
  assert.deepEqual(keysOf('## C#\nA.'), ['## C#']);
  assert.deepEqual(keysOf('## ##\nA.'), ['## ']);
  assert.deepEqual(specSectionDiff('x\n', '### Case\nA.\n').changed.map((c) => c.key), ['## (before the first heading) > ### Case', '(before the first heading)']);
  assert.deepEqual(keysOf(`## Go${String.fromCharCode(0x2028)}al\nA.`), ['## Go al']);
});

test('touchedSections: the unchanged sections naming an identifier the change added or changed (#254 AC3)', () => {
  const touchedBy = (prev: string, cur: string): TouchedSections => touchedSections(specSectionDiff(prev, cur), cur);
  assert.deepEqual(touchedBy(SCOPE_PREV, SCOPE_CUR), { touched: [PLAN_AC2], problems: [] });
  assert.deepEqual(touchedBy(SCOPE_PREV, SCOPE_EDGE).touched, [{ key: '## Plan', by: ['ac1', 'ac2'] }]);
  const near = (text: string): string => withNotes(text, 'Mentions AC20 only.');
  assert.deepEqual(touchedBy(near(SCOPE_PREV), near(SCOPE_CUR)).touched, [PLAN_AC2]);
  const lower = (text: string): string => withNotes(text, 'Mentions ac2 only.');
  assert.deepEqual(touchedBy(lower(SCOPE_PREV), lower(SCOPE_CUR)).touched, [PLAN_AC2, { key: '## Notes', by: ['ac2'] }]);
  assert.deepEqual(touchedBy(PREV_MIX, CUR_MIX).touched, [PLAN_AC2, { key: '## Notes', by: ['aa', 'bb', 'cc', 'ee', 'ac2'] }]);
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['| since=max | 0 | pass |'] }, '## Plan\nUses since=max.\n'), { touched: [], problems: [] });
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['| S1 missing | 0 | pass |'] }, '## Plan\nCovers S1.\n'), { touched: [{ key: '## Plan', by: ['s1'] }], problems: [] });
  const dotted = (text: string): string => withNotes(text, 'Mentions factory.lib.core.mts only.');
  const cited = dotted(SCOPE_CUR).replace('is red.', 'is red, see `factory/lib/core.mts`.');
  assert.deepEqual(touchedBy(dotted(SCOPE_PREV), cited).touched, [PLAN_AC2, { key: '## Notes', by: ['factory lib core mts'] }]);
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['`|---|`'] }, '## Plan\n|---|\n'), { touched: [], problems: [] });
  assert.deepEqual(touchedSections(null, SCOPE_CUR), { touched: [], problems: ['error'] });
  for (const diff of [[], { changed: [], changedLines: [1] }, { changed: {}, changedLines: [] }, { changed: [] }, throwingOn('changed')]) {
    assert.deepEqual(touchedSections(diff, SCOPE_CUR), { touched: [], problems: ['error'] });
  }
  assert.deepEqual(touchedSections({ changed: [], changedLines: [] }, null), { touched: [], problems: ['unreadable'] });
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['AC1'] }, DUP_CUR), { touched: [], problems: ['duplicate-heading'] });
  assert.deepEqual(touchedBy(REP_PREV, REP_CUR).touched, [{ key: '## Acceptance criteria', by: ['ac1'] }, { key: '## Plan', by: ['ac1'] }]);
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['Y AC3.', 'X AC1.'] }, '## Plan\nCovers AC1 and AC3.\n'), { touched: [{ key: '## Plan', by: ['ac3', 'ac1'] }], problems: [] });
  assert.deepEqual(touchedBy(SUB_PREV, SUB_CUR), { touched: [], problems: [] });
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['`one two three four five six seven eight nine`'] }, '## Plan\none two three four five six seven eight ten\n').touched, [{ key: '## Plan', by: ['one two three four five six seven eight'] }], 'an identifier keeps its first 8 tokens');
});

test('specSectionDiff and touchedSections run in linear time on hostile specs (#254 AC19)', () => {
  const shapes: Record<string, (size: number) => string> = {
    'a heading of spaces and a line separator': (n) => `## ${' '.repeat(n)}${String.fromCharCode(0x2028)}x`,
    'a heading with a closing run': (n) => `## x${'#'.repeat(n)}y`,
    'many code spans': (n) => '`a` '.repeat(n / 4),
    'backtick runs of distinct lengths with no closer': (n) => {
      const parts: string[] = [];
      for (let k = 1, size = 0; size < n; size += k + 1, k++) parts.push('`'.repeat(k), 'x');
      return parts.join('');
    },
    'many ids': (n) => Array.from({ length: n / 6 }, (_, i) => `AC${i}`).join(' '),
    'many sections': (n) => Array.from({ length: n / 16 }, (_, i) => `## S${i}\nAC${i}.\n`).join('\n'),
  };
  // Each shape goes in Goal, which stays unchanged, and in Notes of the current spec only, so its lines are changed lines.
  // Its headings are renamed in Notes, so no key repeats.
  for (const [name, shape] of Object.entries(shapes)) {
    assertLinear(`#254: ${name}`, (size) => {
      const text = shape(size);
      const inGoal = (spec: string): string => spec.replace('Make the widget.', `Make the widget.\n${text}`);
      const previous = inGoal(SCOPE_PREV);
      const current = atEndOfNotes(inGoal(SCOPE_CUR), `${text.replace(/^## /gm, '## N')}\n`);
      return () => touchedSections(specSectionDiff(previous, current), current);
    });
  }
});
const CMD1 = [{ line: 1, kind: 'command' }];
const TESTS1 = [{ line: 1, kind: 'tests' }];
// Each row: [text, checks, expected]. A row's label is its text.
const runClaimRows = (rows: [unknown, unknown, unknown][]): void => {
  for (const [text, checks, want] of rows) assert.deepEqual(claimsIn(text, checks), want, JSON.stringify([text, checks]));
};

test('unbackedRunClaims: odd arguments give [] and never throw (#243 AC1)', () => {
  for (const arg of [null, undefined, [null], 'x', 7]) assert.deepEqual(unbackedRunClaims(arg), [], String(arg));
  const text = 'Ran `node x.js`.';
  for (const document of ['spec', 'Review', undefined]) assert.deepEqual(unbackedRunClaims({ document, text, checks: [] }), [], String(document));
  for (const t of [null, 7, undefined]) assert.deepEqual(unbackedRunClaims({ document: 'build-note', text: t, checks: [] }), [], String(t));
  for (const checks of [null, undefined, {}, 'npm test']) assert.deepEqual(unbackedRunClaims({ document: 'build-note', text, checks }), [], String(checks));
  const throwing = { document: 'build-note', checks: [], get text() { throw new Error('boom'); } };
  assert.deepEqual(unbackedRunClaims(throwing), []);
  assert.deepEqual(claimsIn('Ran `npm test`.', []), CMD1, 'a gate with no checks backs nothing');
  for (const item of [null, 7, { cmd: '  ' }, { name: 'test' }, { name: 'test', cmd: 7 }]) {
    assert.deepEqual(claimsIn('Ran `npm test`.', [item]), CMD1, JSON.stringify(item));
  }
  assert.deepEqual(claimsIn('Ran `npm test`.', [null, { name: 'test', cmd: 'npm test' }]), []);
  assert.deepEqual(claimsIn('Ran `npm run test`.', [{ name: 7, cmd: 'node --test' }]), CMD1, 'a name that is not a string counts for nothing');
});

test('unbackedRunClaims: [{ line, kind }] in line order, one per line, after BOM and CRLF (#243 AC2)', () => {
  assert.deepEqual(claimsIn('Ran `node a.js`.\n\nThe tests passed.\n\nRan `node b.js`.', []),
    [{ line: 1, kind: 'command' }, { line: 3, kind: 'tests' }, { line: 5, kind: 'command' }]);
  assert.deepEqual(claimsIn('\uFEFFx\r\n\r\nRan `node a.js` and ran `node b.js`.', []), [{ line: 3, kind: 'command' }]);
  assert.deepEqual(claimsIn('x\ry\n\nRan `node a.js`.', []), [{ line: 3, kind: 'command' }], 'a lone CR does not start a line');
  assert.deepEqual(claimsIn('Nothing ran here.'), []);
});

test('unbackedRunClaims: tokens, spans and sentences (#243 AC3)', () => {
  runClaimRows([
    ['Ran ``node x.js``.', [], CMD1],
    ['Ran `node x.js', [], []],
    ['RAN `node x.js`.', [], CMD1],
    ['(Ran) `node x.js`.', [], CMD1],
    ['It ran! `node x.js` is the entry.', [], []],
    ['It ran? `node x.js` is the entry.', [], []],
  ]);
});

test('unbackedRunClaims: which spans are commands, and which the gate backs (#243 AC4)', () => {
  assert.deepEqual([...RUNNER_WORDS], ['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'python', 'python3', 'pytest', 'go', 'cargo', 'make', 'bash', 'sh', 'dotnet', 'mvn', 'gradle', 'jest', 'vitest']);
  assert.ok(Object.isFrozen(RUNNER_WORDS));
  runClaimRows([
    ['Ran ``.', [], []],
    ['Ran `poetry run x`.', [{ name: 'lint', cmd: 'poetry run lint' }], CMD1],
    ['Ran `git diff`.', RUN_CHECKS, []],
    ['Ran `checkReview`.', [], []],
    ['Ran `factory/lib/core.mts`.', [], []],
    ['Ran `claude plugin validate`.', [], []],
    ['Ran `NPM test`.', [], []],
    ['Ran `npm test`.', [{ name: 'test', cmd: ' npm  test ' }], []],
    ['Ran `npm run test extra`.', RUN_CHECKS, CMD1],
    ['Ran `pnpm test`.', RUN_CHECKS, []],
    ['Ran `pnpm run test`.', RUN_CHECKS, []],
    ['Ran `yarn run test`.', RUN_CHECKS, []],
    ['Ran `npm run lint`.', [{ name: 'lint', cmd: 'eslint .' }], []],
    ['Ran `node factory/bin/checks.mjs`.', [], CMD1],
  ]);
});

test('unbackedRunClaims: a command span makes a claim near a run or outcome verb (#243 AC5)', () => {
  runClaimRows([
    ['Ran `node x.js`.', RUN_CHECKS, CMD1],
    ['I executed the new `node x.js` script.', RUN_CHECKS, CMD1],
    ['Ran it once more `node x.js`.', RUN_CHECKS, CMD1],
    ['`node x.js` now passes.', RUN_CHECKS, CMD1],
    ['`node x.js` was run.', RUN_CHECKS, CMD1],
    ['`node x.js` were run.', RUN_CHECKS, CMD1],
    ['It was run: `node x.js`.', RUN_CHECKS, CMD1],
    ['Reran `node x.js`.', RUN_CHECKS, CMD1],
    ['Re-ran `node x.js`.', RUN_CHECKS, CMD1],
    ['Ran `npm test` and `node x.js`.', RUN_CHECKS, CMD1],
    ['Ran ``node x.js``.', RUN_CHECKS, CMD1],
    ['Run `node x.js` to check.', RUN_CHECKS, []],
    ['Ran it once more today `node x.js`.', RUN_CHECKS, []],
    ['It ran. `node x.js` is the entry point.', RUN_CHECKS, []],
    ['`node x.js` then quickly passes.', RUN_CHECKS, []],
    ['`node x.js` is run.', RUN_CHECKS, []],
  ]);
});

test('unbackedRunClaims: a tests claim needs a test noun and no command span on the line (#243 AC6)', () => {
  runClaimRows([
    ['I ran the full test suite.', [], TESTS1],
    ['The tests passed.', [], TESTS1],
    ['The suite fails on Windows.', [], TESTS1],
    ['The tests were run.', [], TESTS1],
    ['I added a test that fails before the fix.', [], []],
    ['The tests should pass.', [], []],
    ['If the tests fail, the gate stops.', [], []],
    ['The tests passed and `node x.js` passed.', [], CMD1],
    ['The tests passed and `npm test` passed.', [], CMD1],
    ['The tests passed; see `src/a.js`.', [], TESTS1],
    ['The tests passed.', RUN_CHECKS, []],
    ['The tests passed.', [{ name: 'test', cmd: 7 }], TESTS1],
  ]);
});

test('unbackedRunClaims: negators and non-assertive words before the verb, in its sentence (#243 AC7)', () => {
  runClaimRows([
    ['I never ran `node x.js`.', [], []],
    ["I didn't run the tests, and never executed `node x.js`.", [], []],
    ['I didn’t see `node x.js` fail.', [], []],
    ['Not shown: `node x.js` passed.', [], []],
    ['I did not re-run the suite.', [], []],
    ['`node x.js` would fail without the fix.', [], []],
    ['`npm run lint` must pass.', [], []],
    ['If `node x.js` fails, the gate stops.', [], []],
    ['The branch commits `BROKEN`, so `node check.js` would fail.', [], []],
    ['I cannot say `node x.js` passed.', [], []],
    ...['unless', 'whether', 'should', 'will', 'could', 'can', 'may', 'might', 'shall'].map((w): [unknown, unknown, unknown] => [`${w} \`node x.js\` passes.`, [], []]),
    ['I ran `node x.js`, no failures.', [], CMD1],
    ['I never ran `npm audit`. I ran `node x.js`.', [], CMD1],
    ['No change; ran `node x.js`.', [], CMD1],
    ['I ran `node x.js` and it will pass.', [], CMD1],
    ['I went back to the shell and ran `node x.js`.', [], CMD1],
  ]);
});

test('unbackedRunClaims: the gate backs a check it ran, whatever its outcome (#243 AC8)', () => {
  runClaimRows([
    ['Ran `npm test` and it passed.', [{ name: 'test', cmd: 'npm test', pass: false, code: 1, tests: null }], []],
    ['Ran `npm   test`.', RUN_CHECKS, []],
    ['Ran `npm run test`.', RUN_CHECKS, []],
    ['Ran `yarn test`.', RUN_CHECKS, []],
    ['Ran `node factory/bin/checks.mjs --all`.', RUN_CHECKS, []],
    ['Ran `npm run lint`.', RUN_CHECKS, CMD1],
    ['Ran `node --test test/core.test.mjs` and it passes.', RUN_CHECKS, CMD1],
    ['Ran `npm test`.', [], CMD1],
  ]);
});

test('unbackedRunClaims: units, and the fenced output that belongs to one (#243 AC9)', () => {
  runClaimRows([
    ['- AC1: met. Ran `node x.js`.\n  It printed:\n\n```\nok\n```', [], []],
    ['Ran `node x.js`.\n```\nok', [], []],
    ['Ran `node x.js`.\n\n## Next\n\n```\nok\n```', [], [{ line: 1, kind: 'command' }]],
    ['Ran `node x.js`.\n<!-- x -->\n```\nok\n```', [], [{ line: 1, kind: 'command' }]],
    ['Ran `node x.js`.\n\n- x\n```\nok\n```', [], [{ line: 1, kind: 'command' }]],
    ['- Ran `node x.js`.\n- exit code 0', [], [{ line: 1, kind: 'command' }]],
    ['| a | Ran `node x.js` |\n| b | exit code 0 |', [], [{ line: 1, kind: 'command' }]],
    ['| a | Ran `node x.js` |\n```\nok\n```', [], []],
    ['RESULT: x\nRan `node x.js`.\n\n```\nok\n```', [], []],
  ]);
  const indented = '# Review: PASS\n\n## What I checked\nRan `node x.js`.\n    ```\n    ok\n    ```\n';
  assert.deepEqual(claimsIn(indented, [], 'review'), [{ line: 4, kind: 'command' }], 'a review fence opens only at up to three spaces');
  assert.deepEqual(claimsIn(indented, []), [], 'a build-note fence opens at any indentation');
});

test('unbackedRunClaims: the unit\'s own evidence backs every claim in it, decided once per unit (#243 AC10)', () => {
  assert.equal(RUN_EVIDENCE.length, 5);
  assert.ok(Object.isFrozen(RUN_EVIDENCE));
  runClaimRows([
    ['Ran `node x.js`: exit code 0.', [], []],
    ['`node x.js` exited 1.', [], []],
    ['Ran `node x.js`: 12 passed.', [], []],
    ['Ran `node x.js` (tests: 12).', [], []],
    ['Ran `node x.js`, 12 of 12.', [], []],
    ['Ran `node x.js`, 12/12.', [], []],
    ['Ran `node x.js`; it printed `ok`.', [], []],
    ['Ran `node x.js`; it printed "ok".', [], []],
    ['- AC1: ran `node x.js`.\n  Exit code 0.', [], []],
    ['| AC1 | ran `node x.js` | exit code 0 |', [], []],
    ['Ran `node x.js`.\nRan `node y.js`.\nexit code 0', [], []],
    ['Ran `node x.js`.\n\nExit code 0.', [], [{ line: 1, kind: 'command' }]],
    ['Ran `node x.js`.\r\n\r\nExit code 0.', [], [{ line: 1, kind: 'command' }]],
    ['The tests passed: 12 passed.', [], []],
  ]);
});

test('unbackedRunClaims: fenced, commented, heading and RESULT lines are never claims (#243 AC11)', () => {
  runClaimRows([
    ['<!-- Ran `node x.js`. -->', [], []],
    ['<!--\nRan `node x.js`.\n-->', [], []],
    ['<!--\nx\n--> Ran `node x.js`.', [], []],
    ['```\nRan `node x.js`.\n```', [], []],
    ['RESULT: done summary="ran `node x.js`"', [], []],
    ['## Ran `node x.js`', [], []],
    ['Ran `node x.js`. `<!--` is code', [], CMD1],
    ['--> Ran `node x.js`.', [], CMD1],
    ['<!-- a --> b\nRan `node x.js`.', [], [{ line: 2, kind: 'command' }]],
    ['<!-- a\n```\n-->\n```\nRan `node x.js`.', [], []],
  ]);
});

test('unbackedRunClaims: a review is read only in its first What I checked section (#243 AC12)', () => {
  const review = '# Review, round 1: PASS\n\nRan `node a.js`.\n\n## What I checked\nRan `node b.js`.\n\n## Findings\nRan `node c.js`.\n';
  assert.deepEqual(claimsIn(review, [], 'review'), [{ line: 6, kind: 'command' }]);
  assert.deepEqual(claimsIn(review, []), [{ line: 3, kind: 'command' }, { line: 6, kind: 'command' }, { line: 9, kind: 'command' }], 'a build note reads every line');
  assert.deepEqual(claimsIn('## What I checked\nThe gate record shows `npm test` passed with exit code 0. I never ran the suite again.\n', RUN_CHECKS, 'review'), []);
  assert.deepEqual(claimsIn('# Review: PASS\n\nRan `node a.js`.\n', [], 'review'), []);
  assert.deepEqual(claimsIn('## What I checked', [], 'review'), []);
});

test('unbackedRunClaims: every row of the spec\'s Boundary probes table (#243)', () => {
  const lint = [{ name: 'lint', cmd: 'npm run lint' }];
  runClaimRows([
    ['Nothing ran here.', RUN_CHECKS, []],
    ['Ran `npm test` and it passed.\nRan `npm test` and it passed.', RUN_CHECKS, []],
    ['Ran `npm test` and `node extra.js` and it passed.', RUN_CHECKS, CMD1],
    ['`node x.js` would fail without the fix.', [], []],
    ['If `node x.js` fails, the gate stops.', [], []],
    ['Ran `npm run lint` and it passed.', lint, []],
    ['Ran `npm   test` and it passed.', RUN_CHECKS, []],
    ['Ran `npm test`.', [{ name: 'test', cmd: ' npm  test ' }], []],
    ['Ran `npm test` and it passed.', [{ name: 'test', cmd: 'node --test' }], []],
    ['Ran `npm run test extra`.', RUN_CHECKS, CMD1],
    ['Ran `node factory/bin/checks.mjs` and it passed.', RUN_CHECKS, []],
    ['Ran `NPM test`.', [], []],
    ['Ran ``node x.js``.', [], CMD1],
    ['Ran `node x.js` and it passed.', RUN_CHECKS, CMD1],
    ['Read the diff.', [], []],
    ['Ran `node probe.js`: exit code 0.\nRan `node probe.js`: exit code 0.', [], []],
    ['Ran `node probe.js`: exit code 0.\n\nRan `node other.js`.', [], [{ line: 3, kind: 'command' }]],
    ['Ran `node x.js`.\nRan `node y.js`.\nexit code 0', [], []],
    ['Ran `node x.js`.\r\n\r\nExit code 0.', [], CMD1],
    ['Ran `node x.js`.\n```\nok', [], []],
    ['Ran `node factory/bin/x.mjs --flag`: exit code 1.', [], []],
    ['Ran `node probe.js`: exit code 0.', [], []],
    ['Ran `node probe.js`: exit code 9007199254740991.', [], []],
    ['Read the diff.', RUN_CHECKS, []],
    ['The tests passed.\nThe tests passed.', RUN_CHECKS, []],
    ['The tests passed and `node x.js` passed.', RUN_CHECKS, CMD1],
    ['The tests passed.', [], TESTS1],
    ['The tests passed.', [{ name: 'test', cmd: 7 }], TESTS1],
    ['I never ran `npm audit`.\nI never ran `npm audit`.', RUN_CHECKS, []],
    ['I never ran `npm audit`. I ran `node x.js`.', RUN_CHECKS, CMD1],
    ['No change; ran `node x.js`.', RUN_CHECKS, CMD1],
    ['I never ran `npm audit --production`.', RUN_CHECKS, []],
  ]);
});

// ---------------------------------------------------------------- a rework that touched no cited file (#245)

{
  const NL = String.fromCharCode(10);
  const BS = String.fromCharCode(92);
  const FENCE = '`'.repeat(3);
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const C = 'c'.repeat(40);
  // A failed review whose one finding holds `lines` from line 5 on, in REVIEW_CONTRACT.md's shape.
  const FAIL = (...lines: string[]): string => ['# Code review, round 1: FAIL', '', '## Findings', '### [major] Quoted commas split a field', ...lines,
    '- **Repeats:** no', '', '## What I checked', 'The parser and its test.', ''].join(NL);
  const WHERE = (path: string): string => '- **Where:** ' + path;
  const TREE = ['README.md', 'src/csv.js', 'src/parse.js', 'test/parse.test.js'];
  const FAILED = (commit: unknown = A) => ({ verdict: 'fail', at: 'T', summary: '', commit, repeated: [] });
  const PASSED = { verdict: 'pass', at: 'T', summary: '', commit: A };
  const SCOPE = {
    previous: { code: FAILED(), qa: PASSED },
    head: B,
    texts: { code: FAIL(WHERE('src/parse.js:12')) },
    files: TREE,
    changed: ['src/csv.js'],
    ancestor: true,
  };
  const scope = (over: object = {}): [ReworkRule, DetectedSloppy[]] => { const d = decideReworkScope({ ...SCOPE, ...over }); return [d.rule, detectedSloppy('rework-scope', d)]; };
  const held = (detail?: string): [string, unknown[]] => ['untouched', [detail === undefined ? { kind: 'rework-untouched' } : { kind: 'rework-untouched', detail }]];
  const quiet = (rule: string): [string, unknown[]] => [rule, []];
  const BOTH = { code: FAILED(), qa: FAILED() };
  const decided = (rule: string, failed: string[], cited: number = 0, byReviewer: Record<string, string> = {}) => ({ rule, failed, cited, byReviewer });

  test('decideReworkScope: rules in order (#245 AC1)', () => {
    assert.deepEqual(decideReworkScope(SCOPE), decided('untouched', ['code'], 1, { code: 'untouched' }));
    for (const input of [undefined, null, [null], 'x', 7, { ...SCOPE, previous: null }, { ...SCOPE, previous: [FAILED()] }]) {
      assert.deepEqual(decideReworkScope(input), decided('first-review', []), JSON.stringify(input));
    }
    assert.deepEqual(untyped(decideReworkScope), decided('first-review', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, previous: { code: 'fail', qa: PASSED } }), decided('none-failed', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, previous: { code: { ...FAILED(), verdict: 'FAIL' } } }), decided('none-failed', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, get previous() { throw new Error('boom'); } }), decided('unreadable', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, get changed() { throw new Error('boom'); } }), decided('unreadable', []));
    for (const over of [{ head: 'abc' }, { files: 'x' }, { changed: undefined }, { ancestor: 1 }, { previous: { code: FAILED(null) } }]) {
      assert.deepEqual(decideReworkScope({ ...SCOPE, ...over }), decided('unreadable', ['code']), JSON.stringify(over));
    }
    assert.deepEqual(decideReworkScope({ ...SCOPE, head: A }), decided('unchanged', ['code']));
    assert.deepEqual(decideReworkScope({ ...SCOPE, head: A, ancestor: false }), decided('unchanged', ['code']));
    assert.deepEqual(decideReworkScope({ ...SCOPE, ancestor: false }), decided('not-ancestor', ['code']));
    assert.deepEqual(decideReworkScope({ ...SCOPE, ancestor: false, texts: null }), decided('not-ancestor', ['code']));
  });

  test('decideReworkScope: marks per failed reviewer (#245 AC2)', () => {
    const both = (texts: unknown, previous: unknown = BOTH): ReworkScope => decideReworkScope({ ...SCOPE, previous, texts });
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) }),
      decided('touched', ['code', 'qa'], 2, { code: 'untouched', qa: 'touched' }));
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: null }),
      decided('unreadable', ['code', 'qa'], 1, { code: 'untouched', qa: 'unreadable' }));
    assert.equal(both({ code: null, qa: FAIL(WHERE('src/csv.js:3')) }).rule, 'touched');
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/parse.js:12'), WHERE('test/parse.test.js:4')) }),
      decided('untouched', ['code', 'qa'], 2, { code: 'untouched', qa: 'untouched' }));
    assert.deepEqual(both({ code: FAIL(), qa: FAIL(WHERE('the parser')) }),
      decided('no-citations', ['code', 'qa'], 0, { code: 'no-citations', qa: 'no-citations' }));
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) }, { code: FAILED(), qa: PASSED }),
      decided('untouched', ['code'], 1, { code: 'untouched' }));
    for (const texts of [null, 'x', [FAIL(WHERE('src/parse.js:12'))]]) {
      assert.deepEqual(decideReworkScope({ ...SCOPE, texts }), decided('unreadable', ['code'], 0, { code: 'unreadable' }), JSON.stringify(texts));
    }
    const named = decideReworkScope({ ...SCOPE, previous: { constructor: FAILED() }, texts: { constructor: FAIL(WHERE('src/parse.js:12')) } });
    assert.deepEqual(named, decided('untouched', ['constructor'], 1, { constructor: 'untouched' }));
    assert.ok(Object.hasOwn(named.byReviewer, 'constructor'));
    assert.deepEqual(decideReworkScope({ ...SCOPE, texts: { ...Object.create({ code: FAIL(WHERE('src/parse.js:12')) }) } }).rule, 'unreadable',
      'an inherited text is not read');
  });

  test('decideReworkScope: first-parent changes, not a two-dot diff (#245 AC3)', () => {
    assert.deepEqual(scope({ changed: ['src/csv.js'] }), held('code'));
    assert.deepEqual(scope({ changed: ['src/csv.js', 'src/parse.js'] }), quiet('touched'));
  });

  test('detectedSloppy rework-scope: at most one rework-untouched entry (#245 AC5)', () => {
    assert.deepEqual(scope(), held('code'));
    const twoInput = { ...SCOPE, previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('test/parse.test.js:4')) } };
    const slashInput = { ...SCOPE, previous: { 'a/b': FAILED() }, texts: { 'a/b': FAIL(WHERE('src/parse.js:12')) } };
    const two = detectedSloppy('rework-scope', decideReworkScope(twoInput));
    const slash = detectedSloppy('rework-scope', decideReworkScope(slashInput));
    assert.deepEqual(two, held('code, qa')[1]);
    assert.deepEqual(slash, held()[1]);
    assert.deepEqual(detectedSloppy('rework-scope', { rule: 'untouched', failed: ['code', 7] }), held('code')[1]);
    const thirty = Array.from({ length: 30 }, (_, i) => `reviewer${String(i).padStart(2, '0')}`);
    assert.deepEqual(detectedSloppy('rework-scope', { rule: 'untouched', failed: thirty }), held()[1]);
    for (const facts of [{ rule: 'untouched' }, { rule: 'untouched', failed: 'code' }, { rule: 'untouched', failed: [] }]) {
      assert.deepEqual(detectedSloppy('rework-scope', facts), held()[1], JSON.stringify(facts));
    }
    const throwing = { rule: 'untouched', get failed() { throw new Error('boom'); } };
    for (const facts of [null, [null], 'x', {}, { rule: 'touched', failed: ['code'] }, { rules: ['unchanged'] }, throwing]) {
      assert.deepEqual(detectedSloppy('rework-scope', facts), [], String(facts));
    }
    for (const rule of ['first-review', 'none-failed', 'unreadable', 'unchanged', 'not-ancestor', 'touched', 'no-citations']) {
      assert.deepEqual(detectedSloppy('rework-scope', { rule, failed: ['code'] }), [], rule);
    }
    assert.deepEqual(detectedSloppy('review-loop', { rule: 'untouched', failed: ['code'] }), []);
    assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'rework-untouched' }] }), []);
    for (const [found] of [scope()[1], two, slash]) {
      assert.ok(found);
      const entry = sloppyEntry(found.kind, { round: 2, at: 'T', detail: found.detail });
      assert.deepEqual([entry.kind, entry.stage, entry.detail], [found.kind, 'build', found.detail]);
      assert.equal(Object.hasOwn(entry, 'detail'), Object.hasOwn(found, 'detail'));
    }
  });

  test('decideReworkScope grows linearly (#245 AC7)', () => {
    const call = (over: object) => (): ReworkScope => decideReworkScope({ ...SCOPE, ...over });
    const names = (size: number, make: (i: number) => string): string[] => Array.from({ length: size }, (_, i) => make(i));
    const shapes: Record<string, MakeWork> = {
      g1: (size) => {
        const paths = names(size, (i) => `src/f${i}.js`);
        return call({ texts: { code: FAIL(...paths.map(WHERE)) }, files: paths });
      },
      g2: (size) => call({ texts: { code: FAIL(WHERE(names(size, (i) => `src/f${i}.js`).join(' '))) } }),
      g3: (size) => call({ files: names(size, (i) => `src/f${i}.js`), changed: names(size, (i) => `lib/g${i}.js`) }),
      g4: (size) => {
        const reviewers = names(size, (i) => `r${i}`);
        return call({ previous: Object.fromEntries(reviewers.map((r) => [r, FAILED()])),
          texts: Object.fromEntries(reviewers.map((r) => [r, WHERE('src/parse.js:12')])) });
      },
      g6: (size) => call({ texts: { code: FAIL(WHERE('a/'.repeat(size) + 'x.js')) } }),
    };
    for (const [label, make] of Object.entries(shapes)) assertLinear(label, make);
    for (let t = 0; t < 8; t++) assertLinear(`g5 tail ${t}`, (size) => call({ texts: { code: FAIL(WHERE(nth(hostileTails(size), t))) } }));
  });

  test('decideReworkScope is an anchor, straight before documentCitations (#245 AC8)', () => {
    const { anchors } = DEFAULT_CONFIG.probes;
    assert.equal(anchors[anchors.indexOf('documentCitations') - 1], 'decideReworkScope');
    assert.equal(anchors.filter((a) => a === 'decideReworkScope').length, 1);
  });

  test('decideReworkScope: every row of the spec\'s Boundary probes table (#245)', () => {
    const where = (...paths: string[]) => ({ texts: { code: FAIL(...paths.map(WHERE)) } });
    const rows: [string, object, [string, unknown[]]][] = [
      ['S1 missing', { texts: { code: FAIL() } }, quiet('no-citations')],
      ['S1 twice', where('src/parse.js:12', 'src/parse.js:12'), held('code')],
      ['S1 stray', where('src/parse.js:12, called from src/csv.js'), quiet('touched')],
      ['path any', where('test/parse.test.js:4'), held('code')],
      ['path diff-prefix', where('b/src/csv.js:3'), quiet('touched')],
      ['path code-span', where('`src/csv.js:3`'), quiet('touched')],
      ['path nowhere', where('src/missing.js:3'), quiet('no-citations')],
      ['path new-file', { ...where('test/csv.test.js'), changed: ['test/csv.test.js'] }, quiet('touched')],
      ['path job-folder', { ...where('factory/jobs/7-csv/build-1.md:1'), changed: ['factory/jobs/7-csv/build-1.md'] }, quiet('no-citations')],
      ['path case-differs', where('SRC/CSV.JS:3'), quiet('no-citations')],
      ['path backslash', where('src' + BS + 'csv.js:3'), quiet('touched')],
      ['path dot-slash', { ...where('./README.md'), changed: ['README.md'] }, quiet('touched')],
      ['path absolute', where('C:/w/src/csv.js'), quiet('no-citations')],
      ['path prose', where('the CSV parser'), quiet('no-citations')],
      ['path fenced', { texts: { code: FAIL(FENCE, WHERE('src/parse.js:12'), FENCE) } }, quiet('no-citations')],
      ['line=0', where('src/parse.js:0'), held('code')],
      ['line=max', where('src/parse.js:999999999'), held('code')],
      ['line=max+1', where('src/parse.js:1000000000'), quiet('no-citations')],
      ['S2 missing', { previous: { qa: PASSED } }, quiet('none-failed')],
      ['S2 twice', { previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('test/parse.test.js:4')) } }, held('code, qa')],
      ['S2 stray', { previous: { code: { ...FAILED(), repeated: [1], note: 'x' }, qa: PASSED } }, held('code')],
      ['reviewer one-touched', { previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) } }, quiet('touched')],
      ['reviewer any', { previous: { security: FAILED() }, texts: { security: FAIL(WHERE('src/parse.js:12')) } }, held('security')],
      ['reviewer slash', { previous: { 'a/b': FAILED() }, texts: { 'a/b': FAIL(WHERE('src/parse.js:12')) } }, held()],
      ['reviewer proto', {
        previous: JSON.parse('{"__proto__": {"verdict": "fail", "commit": "' + A + '"}}'),
        texts: JSON.parse('{"__proto__": ' + JSON.stringify(FAIL(WHERE('src/parse.js:12'))) + '}'),
      }, held('__proto__')],
      ['reviewer text-missing', { texts: {} }, quiet('unreadable')],
      ['reviewer text-null-touched', { previous: BOTH, texts: { code: null, qa: FAIL(WHERE('src/csv.js:3')) } }, quiet('touched')],
      ['reviewer passing-cited', { texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) } }, held('code')],
      ['commit any', { previous: { code: FAILED(C) } }, held('code')],
      ['commit long-form', { previous: { code: FAILED('d'.repeat(64)) } }, held('code')],
      ['commit same-as-head', { previous: { code: FAILED(B) } }, quiet('unchanged')],
      ['commit short', { previous: { code: FAILED('abc1234') } }, quiet('unreadable')],
      ['commit upper-case', { previous: { code: FAILED('A'.repeat(40)) } }, quiet('unreadable')],
      ['commit differs', { previous: { code: FAILED(A), qa: FAILED(C) }, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/parse.js:12')) } }, quiet('unreadable')],
      ['commit absent', { previous: { code: { verdict: 'fail' } } }, quiet('unreadable')],
      ['commit head-unreadable', { head: null }, quiet('unreadable')],
      ['commit rewritten', { ancestor: false }, quiet('not-ancestor')],
      ['commit ancestry-unknown', { ancestor: null }, quiet('unreadable')],
      ['S3 missing', { changed: [] }, held('code')],
      ['S3 twice', { changed: ['src/parse.js', 'src/parse.js'] }, quiet('touched')],
      ['S3 stray', { changed: ['src/csv.js', 'src/parse.js', 'README.md'] }, quiet('touched')],
      ['changed any', { changed: ['docs/csv.md'] }, held('code')],
      ['changed job-file', { changed: ['factory/jobs/7-csv/build-2.md'] }, held('code')],
      ['changed renamed', { changed: ['src/parse.js', 'src/parser.js'] }, quiet('touched')],
      ['changed unreadable', { changed: null }, quiet('unreadable')],
      ['changed tree-unreadable', { files: null }, quiet('unreadable')],
      ['changed tree-odd-items', { files: ['src/parse.js', 7, null] }, held('code')],
      ['changed line-suffix', { changed: ['src/parse.js:12'] }, held('code')],
      ['path prefix-once', where('a/b/src/parse.js:12'), quiet('no-citations')],
      ['path lower-label', { texts: { code: FAIL('- where: src/parse.js:12') } }, held('code')],
      ['path reversed-range', where('src/parse.js:12-3'), held('code')],
      ['reviewer one-cites-nothing', { previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL() } }, held('code, qa')],
      ['reviewer text-boxed', { texts: { code: new String(FAIL(WHERE('src/parse.js:12'))) } }, quiet('unreadable')],
      ['commit head-upper-case', { head: 'B'.repeat(40) }, quiet('unreadable')],
    ];
    for (const [name, over, want] of rows) assert.deepEqual(scope(over), want, name);
  });

  test('decideReworkScope: probes beyond the spec (#245)', () => {
    const rows: [string, object, [string, unknown[]]][] = [
      ['a getter on one text throws', { texts: { get code() { throw new Error('boom'); } } }, quiet('unreadable')],
      ['head is the failed commit upper-cased', { head: A.toUpperCase() }, quiet('unreadable')],
      ['changed holds an odd item beside the cited path', { changed: [null, 7, 'src/parse.js'] }, quiet('touched')],
      ['a Where line only in What I checked', { texts: { code: FAIL() + WHERE('src/parse.js:12') } }, quiet('no-citations')],
      ['a Where line above any finding', { texts: { code: ['## Findings', WHERE('src/parse.js:12'), '### [major] x', ''].join(NL) } }, quiet('no-citations')],
      ['CRLF line endings', { texts: { code: FAIL(WHERE('src/parse.js:12')).split(NL).join(String.fromCharCode(13) + NL) } }, held('code')],
      ['a diff prefix cited and the bare path changed', { texts: { code: FAIL(WHERE('a/src/parse.js:12')) }, changed: ['src/parse.js'] }, quiet('touched')],
    ];
    for (const [name, over, want] of rows) assert.deepEqual(scope(over), want, name);
  });
}

test('context pack: the I/O trace lists each step and where the names it holds live (AC6)', () => {
  const step = TRACE_SPEC('7. Reads `pushStep` first.');
  assert.equal(packSection(defined(pack(step).text), 'I/O trace'), '### Step 7 (spec.md:9)\n\nReads `pushStep` first.\n\n- `pushStep`: not found');
  const P_SRC = src('src/p.mjs', '// p', '', 'export function pushStep() {}');
  assert.equal(packSection(defined(pack(step, [P_SRC]).text), 'I/O trace'), '### Step 7 (spec.md:9)\n\nReads `pushStep` first.\n\n- `pushStep`: src/p.mjs:3');
  const many = TRACE_SPEC('1. Reads `dup`, `src/x.mjs` and `src/y.mjs`.', '   Then `dup` again and `cfg.k`.', '2) Writes.');
  const dups = ['a', 'b', 'c', 'd', 'e'].map((p) => src(`src/${p}.mjs`, 'export const dup = 1;'));
  assert.equal(packSection(defined(pack(many, dups, ['src/x.mjs']).text), 'I/O trace'), ['### Step 1 (spec.md:9)', '', 'Reads `dup`, `src/x.mjs` and `src/y.mjs`.', '',
    '- `dup`: src/a.mjs:1, src/b.mjs:1, src/c.mjs:1, and 2 more', '- `src/x.mjs`: tracked file', '- `src/y.mjs`: not found', '- `cfg.k`: not found', '',
    '### Step 2 (spec.md:11)', '', 'Writes.'].join('\n'));
  assert.equal(packSection(defined(pack(TRACE_SPEC('Reads `pushStep`.')).text), 'I/O trace'), "The spec's I/O trace has no numbered step.");
  assert.equal(packSection(defined(pack(FX_SPEC).text), 'I/O trace'), 'The spec has no I/O trace.');
  assert.deepEqual(ioTraceSteps(step), [{ number: '7', line: 8, lines: ['7. Reads `pushStep` first.', ''] }]);
  assert.equal(ioTraceSteps(FX_SPEC), null);
  assert.equal(ioTraceSteps(null), null);
});

test('context pack: the Boundary probes rows give the steps both the pack and the I/O trace check read (AC7)', () => {
  const NONE = "The spec's I/O trace has no numbered step.";
  const ROWS: [string[], string[] | null][] = [
    [['7. Reads `pushStep` first.'], ['Step 7 (spec.md:9)']],
    [[''], null],
    [['1. Reads `pushStep`.', '2. Reads `pushStep` again.'], ['Step 1 (spec.md:9)', 'Step 2 (spec.md:10)']],
    [['    1. Reads `pushStep`.'], null],
    [['0. Reads `pushStep`.'], ['Step 0 (spec.md:9)']],
    [['999999999. Reads `pushStep`.'], ['Step 999999999 (spec.md:9)']],
    [['1000000000. Reads `pushStep`.'], null],
    [['3.'], null],
    [['3. ```js'], null],
    [['   4. Reads `pushStep`.'], ['Step 4 (spec.md:9)']],
    [['5.Reads `pushStep`.'], null],
    [['7) Reads `pushStep` first.'], ['Step 7 (spec.md:9)']],
    [['Reads `pushStep`.'], null],
    [['1) Reads `pushStep`.', '2) Reads `pushStep` again.'], ['Step 1 (spec.md:9)', 'Step 2 (spec.md:10)']],
    [['    1) Reads `pushStep`.'], null],
    [['0) Reads `pushStep`.'], ['Step 0 (spec.md:9)']],
    [['999999999) Reads `pushStep`.'], ['Step 999999999 (spec.md:9)']],
    [['1000000000) Reads `pushStep`.'], null],
    [['3)'], null],
    [['3) ~~~'], null],
  ];
  for (const [rows, steps] of ROWS) {
    const spec = TRACE_SPEC(...rows);
    const body = packSection(defined(pack(spec).text), 'I/O trace');
    if (steps) assert.deepEqual([...body.matchAll(/^### (Step .*)$/gm)].map((m) => m[1]), steps, JSON.stringify(rows));
    else assert.equal(body, NONE, JSON.stringify(rows));
    assert.deepEqual(rules(missingIoTrace(spec, { probes: { traceAnchors: ['pushStep'] } })), steps ? [] : ['trace-not-numbered', 'trace-anchor-missing'], JSON.stringify(rows));
  }
});

test('the interface body scan reads each fixture source as the spec says (#129 AC15)', () => {
  const clean = { sinks: 1, problems: [] };
  const one = (why: string): { sinks: number; problems: string[] } => ({ sinks: 1, problems: [`line 1: ${why}`] });
  const notDirect = (call: string): { sinks: number; problems: string[] } => one(`the body of ${call} is not a direct hostText( call`);
  const hidden = (call: string): { sinks: number; problems: string[] } => one(`the body of ${call} is hidden by a spread or computed part`);
  const fixtures: [string, string, { sinks: number; problems: string[] }][] = [
    ['I1', 'tracker.comment(job.issue, hostText(job, `a`));', clean],
    ['I2', 'codeHost.openPull({ head: b, base: c, title: t, body: hostText(job, prBody(job)) });', clean],
    ['I3', 'const m = attempt(() => codeHost.merge(n, { method: x, head: p, body: hostText(job, body) }));', clean],
    ['I4', 'tracker.comment(job.issue, body);', notDirect('tracker.comment')],
    ['I5', 'tracker.create({ title: t, labels: l, body: hostText(job, b) + x });', notDirect('tracker.create')],
    ['I6', 'tracker.edit(issue, { title: t });', notDirect('tracker.edit')],
    ['I7', 'codeHost.updatePull(n, opts);', notDirect('codeHost.updatePull')],
    ['I8', 'tracker.comment(job.issue,', one('the call does not close on the line it opens')],
    ['I9', 'tracker.addLabel(job.issue, x); other.comment(y); x.tracker.comment(z);', { sinks: 0, problems: [] }],
    ['I10', 'codeHost.merge(n, { method: x, head: p, body: hostText(job, b), body: y });', notDirect('codeHost.merge')],
    ['I11', 'codeHost.merge(n, { body: hostText(job, b), ...opts });', hidden('codeHost.merge')],
    ['I12', 'tracker.reopen(id, x);', notDirect('tracker.reopen')],
    ['I13', 'tracker.reopen(id, hostText(job, x));', clean],
    ['I14', 'tracker.create({ title: t, labels: l, body });', hidden('tracker.create')],
    ['I15', 'tracker.edit(issue, { title: t, body: hostText(null, b), });', clean],
    ['I16', 'tracker.create({ title: t, labels: labels, body: hostText(null, b) });', clean],
  ];
  for (const [name, source, expected] of fixtures) assert.deepEqual(interfaceSinkProblems(source), expected, name);
});

test('ci: each CI template runs one service pass as a fixed instance, one at a time, and GitHub never loops on its own comments (#138)', () => {
  const read = (name: string): string => readFileSync(new URL(`../factory/ci/${name}`, import.meta.url), 'utf8');
  for (const [name, instance, serial] of table<[string, string, string]>([['github-actions.yml', 'ci-github', 'concurrency:'], ['gitlab-ci.yml', 'ci-gitlab', 'resource_group: factory'], ['azure-pipelines.yml', 'ci-azure', 'exclusive lock']])) {
    const text = read(name);
    assert.ok(text.includes('node factory/bin/serve.mjs --once'), name);
    assert.ok(text.includes(`FACTORY_INSTANCE: ${instance}`), name);
    assert.ok(text.includes(serial), name);
    assert.ok(text.includes('team.share on'), name);
    assert.ok(!text.includes('\r'), `${name} keeps LF line ends`);
  }
  assert.ok(read('github-actions.yml').includes("(github.event_name != 'issue_comment' || startsWith(github.event.comment.body, '/factory'))"));
  assert.ok(readFileSync(new URL('../factory/cli/install.mts', import.meta.url), 'utf8').includes("'factory/docker', 'factory/ci',"));
});

test('missingBudgetBasis refuses a line that counts the diff budget with slop.ignorePaths, outside code blocks only (lesson L3)', () => {
  const spec = ['The diff budget leaves out slop.ignorePaths.', '```', 'maxDiffLines minus ignorePaths', '```', 'The line budget leaves out slop.generated paths.'].join('\n');
  const { problems } = missingBudgetBasis(spec);
  assert.deepEqual(problems.map((p) => p.rule), ['budget-basis']);
  assert.match(first(problems).message, /^Line 1 counts the diff budget with slop\.ignorePaths/);
  assert.deepEqual(missingBudgetBasis(null).problems, []);
});

test('missingClosedSpans refuses a criterion line whose code span is not closed on that line, pairing runs by length (lesson L37)', () => {
  const spec = ['## Acceptance criteria', '- [ ] AC1: prints `a', 'b` and stops', '- [ ] AC2: ``x ` y`` and `z`', '- [ ] AC3: ``open` only', 'Prose with a lone ` is not a criterion.'].join('\n');
  const { problems } = missingClosedSpans(spec);
  assert.deepEqual(problems.map((p) => p.message.slice(0, 13)), ['AC1 (line 2) ', 'AC3 (line 5) ']);
  assert.deepEqual(missingClosedSpans(42).problems, []);
});

test('missingFixtures refuses a fixture two units cite but no fenced block writes out; one written, defined or cited once passes (lesson L104)', () => {
  const spec = (...extra: string[]): string => ['## Acceptance criteria', '- [ ] AC1: `GRILL_1` without its gap is refused.', '- [ ] AC2: `GRILL_1` as written passes;', '  `JSON` and `ONLY_ONCE` are not fixtures here.',
    '## Boundary probes', '| Input | Expect |', '|---|---|', '| `GRILL_1` | pass |', ...extra].join('\n');
  assert.deepEqual(missingFixtures(spec()).problems.map((p) => p.message.split(' but')[0]), ['Fixture GRILL_1 is cited by AC1, AC2, a Boundary probes row']);
  assert.deepEqual(missingFixtures(spec('', '### GRILL_1:', '', '```', '# Spec check', '```')).problems, []);
  assert.deepEqual(missingFixtures(spec(), (n) => n === 'GRILL_1').problems, []);
  assert.deepEqual(missingFixtures(spec(), () => { throw new Error('no repo'); }).problems.length, 1);
  assert.deepEqual(missingFixtures(null).problems, []);
});

test('missingFreshTestNames refuses a top-level const a named test file already declares, unless the block quotes its line (lesson L121)', () => {
  const spec = ['Tests go in `test/core.test.mjs`.', '```js', 'const swap = (a) => a;', 'const counts = [];', 'const fresh = 1;', '```'].join('\n');
  assert.deepEqual(specTestPaths(spec), ['test/core.test.mjs']);
  const file = { path: 'test/core.test.mjs', text: 'const swap = 2;\nconst counts = [];\n  const fresh = 3;\n' };
  assert.deepEqual(missingFreshTestNames(spec, [file]).problems.map((p) => p.message.split(';')[0]), ['test/core.test.mjs already declares const swap at line 1']);
  assert.deepEqual(missingFreshTestNames(spec, 'nope').problems, []);
});

// Lesson L108: the span readers stay linear on their worst shape, backtick runs of distinct lengths that nothing closes,
// so a spec that reuses them on untrusted text needs no growth criterion of its own for them (blankCode: #272's test).
test('codeSpans and spanRanges run in linear time on unclosed backtick runs of distinct lengths (lesson L108)', () => {
  const runs = (n: number): string => { const out: string[] = []; for (let k = 1, size = 0; size < n; k++) { out.push(`${'`'.repeat(k)}x`); size += k + 1; } return out.join(''); };
  assertLinear('codeSpans, through relativeLinks', (n) => { const text = runs(n); return () => relativeLinks(text); });
  assertLinear('codeSpans, through parseBoundaryProbes', (n) => { const text = `## Boundary probes\n| ${runs(n)} | x |`; return () => parseBoundaryProbes(text); });
  assertLinear('spanRanges, through missingClosedSpans', (n) => { const text = `- [ ] AC1: ${runs(n)}`; return () => missingClosedSpans(text); });
});

test('missingRiskCriteria asks for a second-run criterion, odd-whitespace probe rows and a round trip when the Plan raises them (lessons L87, L113, L96)', () => {
  const spec = (plan: readonly string[], criteria: readonly string[] = [], probes: readonly string[] = []): string => ['## Plan', ...plan, '## Acceptance criteria', ...criteria, '## Boundary probes', ...probes].join('\n');
  const rules = (s: unknown): string[] => missingRiskCriteria(s).problems.map((p) => p.rule);
  assert.deepEqual(rules(spec(['1. Write the file through `renameSync` from a .tmp name.'])), ['overlap-unstated']);
  assert.deepEqual(rules(spec(['1. Write through renameSync.'], ['- [ ] AC1: A second run at the same moment writes its own temp name, which differs by pid.'])), []);
  assert.deepEqual(rules(spec(['1. A tokenizer splits each line.'])), ['token-rows-missing']);
  assert.deepEqual(rules(spec(['1. A tokenizer splits each line.'], [], ['| a\\tb | ok |', '| a\\rb | ok |', '| a\\u00a0b | ok |', '| unpaired ( | ok |'])), []);
  assert.deepEqual(rules(spec(['1. The GitHub token comes from the environment.'])), [], 'a credential token is not a reader');
  assert.deepEqual(rules(spec(['1. Add a new field `learnedAt` to job.json.'])), ['round-trip-missing']);
  assert.deepEqual(rules(spec(['1. Add a new field `learnedAt` to job.json.'], ['- [ ] AC1: The round trip holds for each writer.'])), []);
  assert.deepEqual(rules('```\n## Plan\nrenameSync\n```'), [], 'a fenced Plan is not read');
  assert.deepEqual(missingRiskCriteria(7).problems, []);
});

test('missingHostileValues asks for a Symbol and a throwing getter behind any-value and whole-fallback claims, only with probes.throwClaims set (lessons L120, L101)', () => {
  const cfg = mergeConfig(DEFAULT_CONFIG, { probes: { throwClaims: ['never throw'] } });
  const spec = (criteria: readonly string[], probes: readonly string[] = []): string => ['## Acceptance criteria', ...criteria, '## Boundary probes', ...probes].join('\n');
  const rules = (s: unknown, c: unknown = cfg): string[] => missingHostileValues(s, c).problems.map((p) => p.rule);
  const ANY = '- [ ] AC1: `f(x)` never throws for any value.';
  assert.deepEqual(rules(spec([ANY])), ['any-value-unprobed']);
  assert.deepEqual(rules(spec([ANY], ['| `Symbol()` | null |', '| an object whose getter throws | null |'])), []);
  assert.deepEqual(rules(spec(['- [ ] AC1: `f(x)` never throws for any JSON value.'])), []);
  assert.deepEqual(rules(spec([ANY]), DEFAULT_CONFIG), [], 'off without throwClaims');
  const FALLBACK = '- [ ] AC2: `archive(job)` archives nothing if any field read throws.';
  assert.deepEqual(rules(spec([FALLBACK])), ['fallback-unprobed']);
  assert.deepEqual(rules(spec([FALLBACK], ['| Object.defineProperty with a getter that throws | nothing archived |', '| a helper catches its own throw | nothing archived |'])), []);
  assert.deepEqual(missingHostileValues(null, cfg).problems, []);
});

test('missingSpecPins: each of its six rules fires on its own shape and not on the fixed spec (lessons L52, L116, L107, L106, L50, L70)', () => {
  const spec = (sections: Record<string, readonly string[]>): string => Object.entries(sections).map(([h, body]) => [`## ${h}`, ...body, ''].join('\n')).join('\n');
  const rules = (s: unknown, base?: unknown): string[] => missingSpecPins(s, base).problems.map((p) => p.rule);
  const DECIDE = ['| Decision | Chosen | Rejected | Why |', '|---|---|---|---|'];
  assert.deepEqual(rules(spec({ 'Decisions that are hard to reverse': [...DECIDE, '| Times | `visitTimes(job)` | `stageDurations(job, now)` | per visit |'] })), ['rival-unpinned']);
  assert.deepEqual(rules(spec({ 'Decisions that are hard to reverse': [...DECIDE, '| Times | `visitTimes(job)` | `stageDurations(job, now)` | AC3 tells them apart |'] })), []);
  assert.deepEqual(rules(spec({ 'Decisions that are hard to reverse': [...DECIDE, '| Store | `job.visits` | a separate file | one record |'] })), [], 'not a method over a method');
  const MSG = '"the lesson set is missing, so the job is blocked"';
  assert.deepEqual(rules(spec({ 'Acceptance criteria': [`- [ ] AC1: prints ${MSG}.`], Plan: [`1. Print ${MSG}.`] })), ['restated-uncited']);
  assert.deepEqual(rules(spec({ 'Acceptance criteria': [`- [ ] AC1: prints ${MSG}.`], Plan: ['1. Print the AC1 message.'] })), []);
  assert.deepEqual(rules(spec({ 'Acceptance criteria': ['- [ ] AC1: `lessonIds(set)` returns a list of ids.'] })), ['list-shape-missing']);
  assert.deepEqual(rules(spec({ 'Acceptance criteria': ['- [ ] AC1: `lessonIds(set)` returns a list of ids in file order; empty gives []; two ids are separated by a comma.'] })), []);
  assert.deepEqual(rules(spec({ Plan: ['1. `repeated` now counts rounds.'], 'Acceptance criteria': ['- [ ] AC1: x.'] })), ['comment-impact-missing']);
  assert.deepEqual(rules(spec({ Plan: ['1. `repeated` now counts rounds.'], 'Acceptance criteria': ['- [ ] AC1: the doc comment of LoopRecord says rounds.'] })), []);
  assert.deepEqual(rules(spec({ Plan: ['1. Read the list items under the `## Gaps` heading.'] })), ['reader-reuse-missing']);
  assert.deepEqual(rules(spec({ Plan: ['1. Read the list items under the `## Gaps` heading with fenced(text, true), commentedLines and grillItems.'] })), []);
  const RED = { Plan: ['1. Write the tests.', '2. Add `gapRows(text)`.'], 'Boundary probes': ['| Probe | Input | Expected |', '|---|---|---|', '| P1 | `gapRows("")` | [] |'] };
  assert.deepEqual(rules(spec(RED), new Set(['other'])), ['red-probe-unlisted']);
  assert.deepEqual(rules(spec(RED), new Set(['gapRows'])), [], 'already exported at the base');
  assert.deepEqual(rules(spec(RED)), [], 'no base exports: skipped');
  assert.deepEqual(rules(spec({ ...RED, Plan: ['1. Red first: P1 on `gapRows`.', '2. Add `gapRows(text)`.'] }), new Set()), []);
  assert.deepEqual(missingSpecPins(undefined).problems, []);
  assert.deepEqual([...defined(exportedNames('export function a() {}\nexport const b = 1;\nexport {\n  c,\n  d as e,\n} from "./x.mjs";\n'))], ['a', 'b', 'c', 'e']);
  assert.equal(exportedNames(null), null);
});

// ---------------------------------------------------------------- Lens questions (#482)

const LENS_SPEC = [
  '# Spec: Invite a teammate', '',
  '## Security lens', '',
  '- Who may call it: only admins; `requireAdmin` guards the route.',
  '- Untrusted input: the email in the body, checked by `isEmail`.',
  '- Secrets: none; the change reads no credentials.', '',
  '## Privacy lens', '',
  '- Personal data: the invited email address.',
  '- Where it goes: the `invites` table only; `invite` logs the id, not the email.',
  '- How long it is kept: 14 days, then `expireInvites` deletes the row.', '',
  '## Architecture lens', '',
  '- Boundary crossed: the mailer, through `sendMail`.',
  '- Owner of new state: `src/invite.js` owns the `invites` table.',
  '- Dependency direction: `invite` depends on `auth`; nothing depends back.', '',
].join('\n');
const lensRules = (spec: unknown, reviewers: unknown): string[] => missingLensAnswers(spec, reviewers).problems.map((p) => p.rule);
const ALL_LENSES = ['code', 'security', 'privacy', 'architecture'];

test('specLenses: the security, privacy and architecture reviewers a job has, in LENS_QUESTIONS order, from names or entries', () => {
  assert.deepEqual(Object.keys(LENS_QUESTIONS), ['security', 'privacy', 'architecture']);
  for (const q of Object.values(LENS_QUESTIONS)) assert.equal(q.labels.length, q.asks.length);
  assert.deepEqual(specLenses([{ name: 'architecture' }, 'code', { name: 'security', model: 'opus' }]), ['security', 'architecture']);
  assert.deepEqual(specLenses(['privacy', 'privacy']), ['privacy']);
  for (const junk of [undefined, null, 'security', {}, 42, [null, 7, { name: 'Security' }, ['security']]]) assert.deepEqual(specLenses(junk), [], String(junk));
});

test('missingLensAnswers: nothing for a job no lens reviewer looks at, whatever the spec', () => {
  for (const reviewers of [undefined, [], [{ name: 'code' }, { name: 'qa' }], 'security']) {
    assert.deepEqual(missingLensAnswers('', reviewers), { problems: [] });
    assert.deepEqual(missingLensAnswers(Symbol('x'), reviewers), { problems: [] });
  }
});

test('missingLensAnswers: a section missing for each lens the job goes to, in lens order, and the first problem says why', () => {
  assert.deepEqual(lensRules('# Spec\n', ALL_LENSES), ['security-lens-missing', 'privacy-lens-missing', 'architecture-lens-missing']);
  assert.deepEqual(lensRules(null, ['privacy']), ['privacy-lens-missing']);
  const [first] = missingLensAnswers('', ['security']).problems;
  assert.ok(first);
  assert.match(first.message, /^This job goes to the security reviewer, so its spec answers that lens's questions before the build/);
  assert.match(first.message, /Add a "## Security lens" section\. .*"- Who may call it: \.\.\.", "- Untrusted input: \.\.\.", "- Secrets: \.\.\."/);
});

test('missingLensAnswers: a spec answering every question passes; only the lenses the job goes to are read', () => {
  assert.deepEqual(missingLensAnswers(LENS_SPEC, ALL_LENSES), { problems: [] });
  const noArchitecture = LENS_SPEC.slice(0, LENS_SPEC.indexOf('## Architecture lens'));
  assert.deepEqual(lensRules(noArchitecture, ['security', 'privacy']), []);
  assert.deepEqual(lensRules(noArchitecture, ['architecture']), ['architecture-lens-missing']);
});

test('missingLensAnswers: an item missing, given twice or saying nothing is named by its lens', () => {
  const edit = (from: string, to: string): string => LENS_SPEC.replace(from, to);
  assert.deepEqual(lensRules(edit('- Secrets: none; the change reads no credentials.\n', ''), ALL_LENSES), ['security-lens-part-missing']);
  assert.deepEqual(lensRules(edit('- Secrets: none; the change reads no credentials.', '- Secrets: none'), ALL_LENSES), ['security-lens-part-empty']);
  assert.deepEqual(lensRules(edit('- Where it goes:', '- Where it goes: TBD\n- Where it goes:'), ALL_LENSES), ['privacy-lens-part-twice']);
  assert.deepEqual(lensRules(edit('- Owner of new state: `src/invite.js` owns the `invites` table.', '- **Owner of new state:** <owner>'), ALL_LENSES), ['architecture-lens-part-empty']);
  const [first, second] = missingLensAnswers(edit('- Personal data: the invited email address.\n', '').replace('- Boundary crossed: the mailer, through `sendMail`.', '- Boundary crossed: n/a'), ALL_LENSES).problems;
  assert.ok(first && second);
  assert.match(first.message, /^This job goes to the privacy reviewer/);
  assert.match(second.message, /^This job goes to the architecture reviewer, .* The "- Boundary crossed:" item of the "## Architecture lens" section says nothing/);
});

test('missingLensAnswers: labels in bold or any case are read; a fenced or commented section is not the section', () => {
  const bold = LENS_SPEC.replace('- Who may call it:', '- **WHO MAY CALL IT:**').replace('- Secrets:', '* **Secrets**:');
  assert.deepEqual(lensRules(bold, ['security']), []);
  const fencedOnly = ['```markdown', LENS_SPEC, '```'].join('\n');
  assert.deepEqual(lensRules(fencedOnly, ['security']), ['security-lens-missing']);
  const commented = `<!--\n${LENS_SPEC}\n-->`;
  assert.deepEqual(lensRules(commented, ['privacy']), ['privacy-lens-missing']);
});

test('missingLensAnswers: hostile reviewers or a hostile spec give no problems and do not throw', () => {
  const hostile = new Proxy([], { get() { throw new Error('get'); } });
  assert.deepEqual(missingLensAnswers(LENS_SPEC, hostile), { problems: [] });
  assert.deepEqual(missingLensAnswers({ toString() { throw new Error('s'); } }, ['security']).problems.map((p) => p.rule), ['security-lens-missing']);
});

// ---------------------------------------------------------------- unlisted test edits (#486)

const TI_SPEC = ['# Spec', '', '## Tests that change', '', '| Name | Where | Change |', '|---|---|---|',
  '| `parse` | `test/a.test.js:12` | expects 3 |', '| `total` | `./bench/cases/x.mjs` | new row |', '| `CHECKS` | none | `grep -rn CHECKS test` |',
  '| `f` | `test/a.test.js:30-40` | twice |', '', '```', '| `g` | `test/fenced.test.js` | x |', '```', '<!-- `test/commented.test.js` -->', '',
  '## Docs that change', '', '`test/later.test.js`', ''].join('\n');

test('testImpactFiles: the paths the Tests that change section names, without line suffixes, once each; [] otherwise', () => {
  assert.deepEqual(testImpactFiles(TI_SPEC), ['test/a.test.js', 'bench/cases/x.mjs']);
  for (const junk of [null, undefined, 3, '', '# Spec\n\n## Plan\n\n`test/a.test.js`\n', { toString: () => TI_SPEC }]) assert.deepEqual(testImpactFiles(junk), [], String(junk));
});

// ---------------------------------------------------------------- claims about another tool (lesson L68, #449)

test('missingToolProbes: a claim about how a tool treats an input needs a Tool probes row with the command and its output (#449)', () => {
  const head = '# Spec\n\n## Acceptance criteria\n- AC1: Exports rows.\n';
  const at = (section: string, text: string, probes: string = ''): Probe[] => missingToolProbes(`${head}${probes}\n## ${section}\n${text}\n`, DEFAULT_CONFIG).problems;
  const claim = '- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.';
  const [p] = at('Assumptions', claim);
  assert.ok(p);
  assert.equal(p.rule, 'tool-claim-unrun');
  assert.ok(p.message.startsWith('Lesson L68: the spec claims how mermaid treats an input ("mermaid accepts") without running it.'), p.message);
  // Criteria and Decisions rows are read too; Plan and Out of scope are not.
  assert.equal(missingToolProbes('# S\n## Acceptance criteria\n- AC1: GitHub renders a quoted comma as text.\n', DEFAULT_CONFIG).problems.length, 1);
  assert.equal(at('Decisions that are hard to reverse', '| Decision | Chosen |\n|---|---|\n| quoting | YAML treats on as a string |').length, 1);
  assert.deepEqual(at('Plan', claim), []);
  assert.deepEqual(at('Out of scope', claim), []);
  // A probe row with the command and its output, or "no answer", satisfies it; a command alone does not.
  const table = (row: string): string => `\n## Tool probes\n| Tool | Command | Output |\n|---|---|---|\n${row}\n`;
  assert.deepEqual(at('Assumptions', claim, table('| mermaid | `node oracle.mjs --file p.md` | `1 diagram: 1 parses` |')), []);
  assert.deepEqual(at('Assumptions', claim, table('| Mermaid | `node oracle.mjs --file p.md` | no answer: offline |')), []);
  assert.equal(at('Assumptions', claim, table('| mermaid | `node oracle.mjs --file p.md` | it parses |')).length, 1);
  assert.equal(at('Assumptions', claim, table('| yaml | `yq . a.yml` | `ok` |')).length, 1, 'a row for another tool');
  // Not a claim: the tool inside a code span, a hyphenated command, no claim verb, or a word that only contains a tool name.
  for (const text of ['- The record keeps what `git rev-parse HEAD` gives.', '- The job runs git rev-parse to read the commit.', '- The export runs after git has fetched.', '- A nodejs build renders nothing here.']) {
    assert.deepEqual(at('Assumptions', text), [], text);
  }
  // One problem per tool, in probes.tools order; the setting narrows or turns off the check.
  assert.deepEqual(at('Assumptions', `${claim}\n- GitHub renders it, and mermaid parses it again.`).map((x) => x.message.split(' ')[6]), ['mermaid', 'github']);
  assert.deepEqual(missingToolProbes(`${head}\n## Assumptions\n${claim}\n`, { ...DEFAULT_CONFIG, probes: { ...DEFAULT_CONFIG.probes, tools: [] } }).problems, []);
  assert.deepEqual(toolProbeNames({ probes: { tools: [' Mermaid ', 'mermaid', '', 7] } }), ['mermaid']);
  assert.deepEqual(toolProbeNames({}), toolProbeNames(DEFAULT_CONFIG));
  for (const junk of [null, 42, undefined]) assert.deepEqual(missingToolProbes(junk, DEFAULT_CONFIG), { problems: [] });
  assert.deepEqual(missingToolProbes(`${head}\n## Assumptions\n${claim}\n`, null).problems.length, 1, 'no config reads the default tools');
});

test('unansweredToolProbes: a Tool probes row that says no answer needs a question for a person or a cited note or source (#508)', () => {
  const row = (tool: string, output: string): string => `| ${tool} | \`curl -s https://example.test/api | jq .\` | ${output} |`;
  const spec = (...rows: string[]): string => ['# Spec', '', '## Tool probes', '| Tool | Command | Output |', '|---|---|---|', ...rows, '', '## Assumptions', '- none', ''].join('\n');
  const grill = ({ question = '', claims = 'The claim about `src/app.js` holds.' } = {}) => ['# Spec check, round 1: ASK', '', '## Questions for a human',
    question || 'None.', '', '## Gaps the spec writer should close', 'None.', '', '## Claims checked', claims, ''].join('\n');
  const ask = (tool: string, marker: string = 'yes'): string => `1. **How does ${tool} answer the probe?** Run the command in the Tool probes row.\n   **Recommended:** run it with a token.\n   **Needs a human:** ${marker}`;
  const run = (s: string, text: string, noteIds?: unknown): string[] => unansweredToolProbes({ spec: s, text, file: 'grill-1.md', noteIds }).map((p) => p.rule);
  const unanswered = spec(row('gitlab', '`{"message":"401 Unauthorized"}`: no answer'));
  // Job 506: nobody asked and nothing cited.
  assert.deepEqual(run(unanswered, grill()), ['tool-probe-unanswered']);
  assert.match(first(unansweredToolProbes({ spec: unanswered, text: grill(), file: 'grill-1.md' })).message,
    /^Lesson L68: the "## Tool probes" row of spec\.md for gitlab says no answer, and grill-1\.md neither asks a person about it nor names what answers it\./);
  // A question for a person that names the tool answers it; one whose marker is no does not.
  assert.deepEqual(run(unanswered, grill({ question: ask('GitLab') })), []);
  assert.deepEqual(run(unanswered, grill({ question: ask('GitLab', 'no') })), ['tool-probe-unanswered']);
  assert.deepEqual(run(unanswered, grill({ question: ask('mermaid') })), ['tool-probe-unanswered'], 'a question about another tool');
  // A Claims checked line naming the tool and a note id or a URL answers it; the tool or the citation alone does not.
  assert.deepEqual(run(unanswered, grill({ claims: '- The fields rest on note N25, which reads GitLab\'s `note.rb`.' })), []);
  assert.deepEqual(run(unanswered, grill({ claims: '- GitLab documents the fields at https://docs.gitlab.com/api/notes/.' })), []);
  assert.deepEqual(run(unanswered, grill({ claims: '- GitLab returns the fields the spec names.' })), ['tool-probe-unanswered']);
  assert.deepEqual(run(unanswered, grill({ claims: '- Note N25 settles the field names.' })), ['tool-probe-unanswered'], 'the note without the tool');
  assert.deepEqual(run(unanswered, grill({ claims: '- The gitlab-runner reads note N25.' })), ['tool-probe-unanswered'], 'a longer name is not the tool');
  // With the store's ids, a note id must be one of them.
  const n25 = grill({ claims: '- GitLab: note N25 settles it.' });
  assert.deepEqual([run(unanswered, n25, ['N25']), run(unanswered, n25, ['N2', 'N250'])], [[], ['tool-probe-unanswered']]);
  // A row with its output, or a spec without the table, owes nothing; one problem per tool, in row order.
  assert.deepEqual(run(spec(row('gitlab', '`[]`')), grill()), []);
  assert.deepEqual(run('# Spec\n\n## Assumptions\n- no answer\n', grill()), []);
  assert.deepEqual(unansweredToolProbes({ spec: spec(row('gitlab', 'no answer'), row('`GitLab`', 'no answer'), row('yaml', 'No answer: no parser')), text: grill(), file: 'g' }).map((p) => p.message.split(' ')[10]), ['gitlab', 'yaml']);
  // A row inside a code fence is not a row.
  assert.deepEqual(run(['# Spec', '## Tool probes', '```', '| Tool | Command | Output |', '| gitlab | `x` | no answer |', '```', ''].join('\n'), grill()), []);
  for (const junk of [null, 42, undefined, {}, { spec: 7 }]) assert.deepEqual(unansweredToolProbes(junk), []);
  assert.deepEqual(unansweredToolProbes({ spec: unanswered }).map((p) => p.rule), ['tool-probe-unanswered'], 'no grill text answers nothing');
});
