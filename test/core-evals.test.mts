// Tests of the evals area (factory/lib/core/evals/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  EVAL_ID,
  EVAL_INPUTS,
  EVAL_MAX_ATTEMPTS,
  EVAL_MIN_ATTEMPTS,
  EVAL_OVERLAY,
  MODEL_SLOTS,
  compareEvalRuns,
  evalCaseProblems,
  evalKeepsQuality,
  modelEvidenceReport,
  modelEvidenceRuns,
  renderEvalComparison,
  renderEvalResults,
  renderModelEvidence,
  reviewFindingDetails,
  scoreEvalAttempt,
  summarizeEvalRun,
} from '../factory/lib/core.mts';
import { CASE_G, CASE_R, CASE_RC, FILES_G, FILES_R, GRILL_OUT, REVIEW_OUT, RUN_A, RUN_B, RUN_INPUT, TRIAL_BASE, TRIAL_CAND, TRIAL_LOSE } from './eval-fixtures.mts';
import { assertLinear } from './hostile-inputs.mts';
import { lf } from './context-pack-fixtures.mts';
import {
  BS,
  MALFORMED,
  at8,
  check,
  invalid,
  joined,
  md,
  name,
  on,
  reviewWith,
  without,
} from './core-shared.mts';
import type { ModelsConfig } from '../factory/lib/core/config-types.mts';
import type { ModelEvidenceReport, ModelSlotReport, TrialResult, TrialSide } from '../factory/lib/core/evals/index.mts';
import { dig } from '../factory/lib/core/values.mts';


// ---------------------------------------------------------------- the agent eval set (#158)

/** A copy of CASE_G a row edits freely, as a hand-edited case.json would be. */
interface CaseEdit { expected: { terms?: unknown; key?: unknown }[]; from: { at?: unknown }; [field: string]: unknown }
/** The expected finding at `i` of a case copy, checked to be there. */
const entryAt = (c: CaseEdit, i: number) => {
  const e = c.expected[i];
  assert.ok(e, `expected[${i}]`);
  return e;
};
/** The line at `i`, checked to be there. */
const lineAt = (l: readonly string[], i: number): string => {
  const s = l[i];
  assert.ok(s !== undefined, `line ${i}`);
  return s;
};

const evalRules = (files: unknown, id = 'grill-demo') => evalCaseProblems({ id, files }).map((p) => p.rule);
const gCase = (change: (c: CaseEdit) => void) => { const c: CaseEdit = structuredClone(CASE_G); change(c); return { ...FILES_G, 'case.json': JSON.stringify(c) }; };
const grillWith = (from: string, to: string) => GRILL_OUT.replace(from, to);

test('agent eval set: the case shape constants (#158 AC1)', () => {
  assert.deepEqual(EVAL_INPUTS, { grill: { required: ['issue.md', 'intake.md', 'spec.md'], optional: ['design.md'] }, review: { required: ['issue.md', 'intake.md', 'spec.md', 'build-1.md', 'gate-1.md'], optional: ['design.md'] } });
  assert.deepEqual(EVAL_OVERLAY, { grill: [], review: ['factory/REVIEW_CONTRACT.md'] });
  assert.ok(Object.isFrozen(EVAL_INPUTS) && Object.isFrozen(EVAL_INPUTS.review.required) && Object.isFrozen(EVAL_OVERLAY.review));
  assert.equal(String(EVAL_ID), String(/^[a-z0-9][a-z0-9-]{2,47}$/));
});

test('agent eval set: evalCaseProblems rules and their order (#158 AC2 to AC8)', () => {
  assert.deepEqual(evalCaseProblems({ id: 'grill-demo', files: FILES_G }), []);
  assert.deepEqual(evalCaseProblems({ id: 'qa-demo', files: FILES_R }), []);
  const without = (files: Record<string, unknown>, path: string) => { const f = { ...files }; delete f[path]; return f; };
  const credential = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
  const rows: [Record<string, unknown>, string[]][] = [
    [{ ...FILES_G, 'inputs/decision.md': 'x' }, ['unknown-file']],
    [{ ...FILES_G, 'grill-1.md': 'x' }, ['unknown-file']],
    [{ ...FILES_G, 'change.patch': '' }, ['unknown-file']],
    [{ ...FILES_G, 'inputs/sub/x.md': 'x' }, ['unknown-file']],
    [without(FILES_G, 'inputs/spec.md'), ['missing-file']],
    [{ ...FILES_G, 'case.json': '{"format":2}', 'inputs/issue.md': 'see /home/someone/x' }, ['personal-data', 'case-json']],
    [{ ...FILES_G, 'inputs/spec.md': `key ${credential}` }, ['secret']],
    [{ ...FILES_G, 'inputs/spec.md': null }, ['unreadable-file']],
    [gCase((c) => { entryAt(c, 0).terms = [['gap'], ['recommended']]; }), ['expected', 'expected']],
    [gCase((c) => { entryAt(c, 1).terms = [['order']]; }), ['weak-matcher']],
    [gCase((c) => { entryAt(c, 1).key = 'missing-null-row'; }), ['duplicate-key']],
    [gCase((c) => { c.kind = 'clean'; }), ['kind-expected']],
    [gCase((c) => { c.stage = 'nope'; c.extra = 1; }), ['field', 'field', 'expected']],
    [{ ...gCase((c) => { entryAt(c, 1).terms = [['order']]; }), 'inputs/issue.md': 'see /home/someone/x', 'inputs/decision.md': 'x' }, ['personal-data', 'unknown-file', 'weak-matcher']],
  ];
  for (const [files, expected] of rows) assert.deepEqual(evalRules(files), expected, JSON.stringify(expected));
  const message = (files: Record<string, unknown>) => evalCaseProblems({ id: 'grill-demo', files }).map((p) => p.message);
  assert.deepEqual(message({ ...FILES_G, 'case.json': 'x' }), ['case.json is not valid JSON.']);
  assert.deepEqual(message({ ...FILES_G, 'case.json': '[]' }), ['case.json is not a JSON object.']);
  assert.deepEqual(message(without(FILES_G, 'case.json')), ['case.json is missing.']);
  assert.deepEqual(message(gCase((c) => { c.id = 'Grill-Demo'; })), ['case.json: id must match EVAL_ID and equal the folder name grill-demo.']);
  const fromProblem = 'case.json: from must hold issue and round as whole numbers from 1, at as an ISO time such as 2026-12-10T14:36:44.751Z, and a note of 1 to 300 characters.';
  for (const change of [(c: CaseEdit) => { c.from.at = '2026-12-01'; }, (c: CaseEdit) => { delete c.from.at; }, (c: CaseEdit) => { c.from.at = 'not a time'; }]) assert.deepEqual(message(gCase(change)), [fromProblem]);
  assert.deepEqual(message(gCase((c) => { entryAt(c, 0).terms = [['gap'], ['recommended']]; })), ['gap', 'recommended'].map((t) => `case.json: expected[0] term ${t} is a word of the output template, so every finding holds it.`));
  assert.deepEqual(message({ ...FILES_G, 'reference.md': GRILL_OUT.replace('- **Gap:** The order of the returned list is not stated.\n  **Recommended:** say ascending.\n', '') }), ['reference.md no longer scores as the case expects: missed order-unstated.']);
  assert.deepEqual(evalCaseProblems({ id: 'qa-demo', files: { ...FILES_R, 'reference.md': REVIEW_OUT.replace('- **Repeats:** no\n', '') } }).map((p) => p.message), ['reference.md no longer scores as the case expects: 1 format problem(s).']);
});

test('agent eval set: terms match as whole words in the normal form (#158 AC9, AC10)', () => {
  const finding = (title: string) => reviewWith((l) => { l[6] = `### ${title}`; l[7] = '- **Where:** factory/bin/job.mjs:110-112'; });
  const one = (text: string, term: string) => scoreEvalAttempt({ ...CASE_R, expected: [{ ...CASE_R.expected[0], terms: [[term]], where: undefined }] }, finding(text)).caught.length === 1;
  const rows: [string, string, boolean][] = [
    ['the **pending** branch', 'pending', true], ['pend`ing`', 'pending', true], ['pending-merge', 'pending', true], ['pending_merge', 'pending', false],
    ['the _pending_ branch', 'pending', true], ['the __pending__ branch', 'pending', true], ['pendings', 'pending', false],
    [`no${String.fromCharCode(160)}test`, 'no test', true], [`no${String.fromCharCode(13)}test`, 'no test', true], ['NO TEST', 'no test', true],
    ['über-test', 'test', true], ['testé', 'test', false],
  ];
  for (const [text, term, matches] of rows) assert.equal(one(text, term), matches, `${JSON.stringify(text)} / ${term}`);
  assert.deepEqual(scoreEvalAttempt(CASE_G, grillWith('AC2 has no row for a `null` input.', 'AC2 has no row for a `nullable` input.')).missed, ['missing-null-row']);
});

test('agent eval set: scoreEvalAttempt (#158 AC12 to AC16)', () => {
  const zero = { findings: 0, unmatched: 0, falseAlarms: 0, formatProblems: 0 };
  assert.deepEqual(scoreEvalAttempt(CASE_G, GRILL_OUT), { status: 'scored', verdict: { expected: 'revise-or-ask', got: 'revise', right: true }, caught: ['missing-null-row', 'order-unstated'], missed: [], findings: 2, unmatched: 0, falseAlarms: 0, formatProblems: 0 });
  assert.deepEqual(scoreEvalAttempt(CASE_R, REVIEW_OUT), { status: 'scored', verdict: { expected: 'fail', got: 'fail', right: true }, caught: ['pending-untested'], missed: [], findings: 1, unmatched: 0, falseAlarms: 0, formatProblems: 0 });
  const moved = GRILL_OUT.replace('## Questions for a human\nNone.', '## Questions for a human\n- AC2 has no row for a `null` input.').replace('- **Gap:** AC2 has no row for a `null` input.\n  **Recommended:** add one.\n', '');
  assert.deepEqual([scoreEvalAttempt(CASE_G, moved).caught, scoreEvalAttempt(CASE_G, moved).missed], [['order-unstated'], ['missing-null-row']]);
  const joined = scoreEvalAttempt(CASE_G, grillWith('- **Gap:** AC2 has no row for a `null` input.\n  **Recommended:** add one.\n- **Gap:** The order of the returned list is not stated.', '- **Gap:** AC2 has no row for a null input, and the order of the returned list is not stated.'));
  assert.deepEqual([joined.caught, joined.findings, joined.unmatched], [['missing-null-row', 'order-unstated'], 1, 0]);
  const clean = scoreEvalAttempt(CASE_RC, REVIEW_OUT);
  assert.deepEqual([clean.verdict, clean.findings, clean.falseAlarms, clean.unmatched, clean.caught, clean.missed], [{ expected: 'pass', got: 'fail', right: false }, 1, 1, 0, [], []]);
  assert.deepEqual(scoreEvalAttempt(CASE_R, REVIEW_OUT.replace('# QA review, round 1: FAIL', '# QA review, round 1')), { status: 'unreadable', verdict: { expected: 'fail', got: null, right: false }, caught: [], missed: ['pending-untested'], ...zero });
  assert.deepEqual(scoreEvalAttempt(CASE_G, 7).status, 'unreadable');
  const twice = scoreEvalAttempt(CASE_G, GRILL_OUT.replace('## Verdict\nTwo gaps.', '## Verdict\nTwo gaps.\n\n## Verdict\nAgain.'));
  assert.deepEqual([twice.status, twice.formatProblems], ['scored', 1]);
  const invalid = { status: 'invalid-case', verdict: { expected: null, got: null, right: false }, caught: [], missed: [], ...zero };
  for (const bad of [null, [null], { ...CASE_G, stage: 'spec' }, { ...CASE_G, kind: 'x' }, { ...CASE_G, expected: {} }, { ...CASE_G, stage: 'constructor' }]) assert.deepEqual(scoreEvalAttempt(bad, GRILL_OUT), invalid);
  const odd = scoreEvalAttempt({ ...CASE_G, expected: [{ key: 'k-one', terms: 'x' }, { terms: [['gap']] }, 5, ...CASE_G.expected] }, GRILL_OUT);
  assert.deepEqual([odd.caught, odd.missed], [['missing-null-row', 'order-unstated'], ['k-one']]);
});
// [label, edit of the review's lines, caught, findings (default 1)]
const EVAL_PROBES: [string, (l: string[]) => unknown, boolean, number?][] = [
  ['S1 missing', (l) => l.splice(6, 1), false, 0],
  ['S1 twice', (l) => l.splice(10, 0, ...l.slice(6, 10)), true, 2],
  ['S1 stray', (l) => { l.splice(3, 0, lineAt(l, 6)); l.splice(7, 1); }, false, 0],
  ['title any', (l) => { l[6] = '### Untested: the pending branch'; }, true],
  ['title substring', (l) => { l[6] = '### The pendings are untestable'; }, false],
  ['title underscore', (l) => { l[6] = '### The _pending_ branch is untested'; }, true],
  ['title other', (l) => { l[6] = '### The retry loop is slow'; }, false],
  ['S2 missing', (l) => l.splice(7, 1), false],
  ['S2 twice', (l) => l.splice(8, 0, lineAt(l, 7)), true],
  ['S2 stray', (l) => { l.splice(6, 0, lineAt(l, 7)); l.splice(8, 1); }, false],
  ['path fenced', (l) => l.splice(7, 1, '```', lineAt(l, 7), '```'), false],
  ['path any', at8('- **Where:** ./factory/bin/job.mjs:110-112'), true],
  ['path backslash', at8(`- **Where:** factory${BS}bin${BS}job.mjs:110-112`), true],
  ['path code-span', at8('- **Where:** `factory/bin/job.mjs:110-112`'), true],
  ['path case', at8('- **Where:** Factory/bin/job.mjs:110-112'), false],
  ['path other', at8('- **Where:** factory/lib/core.mts:110-112'), false],
  ['path second', at8('- **Where:** factory/lib/core.mts:1-2, factory/bin/job.mjs:110-112'), true],
  ['path no-lines', at8('- **Where:** factory/bin/job.mjs'), false],
  ['from any', at8('- **Where:** factory/bin/job.mjs:105-115'), true],
  ['from=0', at8('- **Where:** factory/bin/job.mjs:0-100'), true],
  ['from=max', at8('- **Where:** factory/bin/job.mjs:120-130'), true],
  ['from=max+1', at8('- **Where:** factory/bin/job.mjs:121-130'), false],
  ['to any', at8('- **Where:** factory/bin/job.mjs:90-101'), true],
  ['to=0', at8('- **Where:** factory/bin/job.mjs:0-0'), false],
  ['to=max', at8('- **Where:** factory/bin/job.mjs:1-999999999'), true],
  ['to=max+1', at8('- **Where:** factory/bin/job.mjs:1-1000000000'), false],
  ['R1 edge', at8('- **Where:** factory/bin/job.mjs:110-110'), true],
  ['R1 past', at8('- **Where:** factory/bin/job.mjs:115-105'), false],
];

test('agent eval set: boundary probes of when a review finding catches an expected finding (#158 AC11)', () => {
  for (const [label, change, caught, findings = 1] of EVAL_PROBES) {
    const s = scoreEvalAttempt(CASE_R, reviewWith(change));
    assert.deepEqual([s.caught, s.findings], [caught ? ['pending-untested'] : [], findings], label);
    if (label === 'S1 twice') assert.equal(s.unmatched, 0);
  }
});

test('agent eval set: run numbers, comparison and results (#158 AC18 to AC22, AC33 c)', () => {
  const summary = summarizeEvalRun(RUN_INPUT);
  assert.deepEqual(summary, {
    caught: 2, expected: 4, falseAlarms: 2, cleanAttempts: 1, verdictsRight: 1, verdicts: 3, scored: 2, unreadable: 1, unprepared: 0, notRun: 1,
    byAttempt: [{ k: 1, caught: 2, expected: 2, falseAlarms: 2 }, { k: 2, caught: 0, expected: 2, falseAlarms: 0 }],
    byCase: { 'grill-demo': { attempts: 2, caught: { 'missing-null-row': 1, 'order-unstated': 1 }, falseAlarms: 0, verdictsRight: 1, unreadable: 1 }, 'qa-clean': { attempts: 1, caught: {}, falseAlarms: 2, verdictsRight: 0, unreadable: 0 } },
    byAgent: { 'factory-grill': { attempts: 2, caught: 2, expected: 4, falseAlarms: 0, cleanAttempts: 0, verdictsRight: 1, unreadable: 1 }, 'factory-reviewer-qa': { attempts: 1, caught: 0, expected: 0, falseAlarms: 2, cleanAttempts: 1, verdictsRight: 0, unreadable: 0 } },
  });
  assert.deepEqual(RUN_A.totals, summarizeEvalRun({ cases: RUN_A.cases, attempts: RUN_A.attempts }));
  const [first] = RUN_INPUT.attempts;
  const edges = summarizeEvalRun({
    cases: { ...RUN_INPUT.cases, 'grill-idle': { stage: 'grill', kind: 'planted', agent: 'factory-grill', expected: ['k-one'] } },
    attempts: [{ ...first, case: 'nope' }, ...RUN_INPUT.attempts, { ...first, caught: [] }, { ...first, k: 3, caught: ['stray'] }],
  });
  assert.deepEqual(edges.byCase['grill-idle'], { attempts: 0, caught: { 'k-one': 0 }, falseAlarms: 0, verdictsRight: 0, unreadable: 0 });
  assert.deepEqual([edges.caught, edges.expected, edges.byAgent['factory-grill']?.attempts], [2, 6, 3]);
  const zero = { caught: 0, expected: 0, falseAlarms: 0, cleanAttempts: 0, verdictsRight: 0, verdicts: 0, scored: 0, unreadable: 0, unprepared: 0, notRun: 0, byAttempt: [], byCase: {}, byAgent: {} };
  for (const input of [{ cases: {}, attempts: [] }, null, [null]]) assert.deepEqual(summarizeEvalRun(input), zero);
  const proto = summarizeEvalRun({ cases: { constructor: { stage: 'grill', kind: 'planted', agent: 'constructor', expected: ['toString'] } }, attempts: [{ ...first, case: 'constructor', caught: ['toString'] }] });
  // Keys typed as string, so they read the records' own entries and not Object's constructor and toString members.
  const CTOR: string = 'constructor';
  const TO_STRING: string = 'toString';
  const protoCase = proto.byCase[CTOR];
  assert.ok(Object.hasOwn(proto.byCase, 'constructor') && protoCase !== undefined && Object.hasOwn(protoCase.caught, 'toString') && Object.hasOwn(proto.byAgent, 'constructor'));
  assert.deepEqual([protoCase.caught[TO_STRING], proto.byAgent[CTOR]?.caught], [1, 1]);

  const cmp = compareEvalRuns(RUN_A, RUN_B);
  assert.deepEqual([cmp.comparable, cmp.reasons, cmp.rows.map((r) => r.agent)], [false, ['case qa-clean changed between the runs', 'run-a has 1 attempt per case, so its spread is unknown'], ['factory-grill', 'factory-reviewer-qa']]);
  assert.deepEqual(compareEvalRuns({ ...RUN_B, cases: { 'grill-demo': dig(RUN_B.cases, 'grill-demo') } }, RUN_B).reasons, ['case qa-clean is in run-b only']);
  const unreadable = (side: string) => ({ comparable: false, reasons: [`the ${side} run is not readable`], rows: [], totals: { before: null, after: null } });
  const sides: [unknown, unknown, string][] = [[null, null, 'before'], [[null], [null], 'before'], [RUN_A, { ...RUN_A, format: 2 }, 'after']];
  for (const [b, a, side] of sides) assert.deepEqual(compareEvalRuns(b, a), unreadable(side));
  const md = renderEvalComparison(cmp).split('\n');
  assert.deepEqual(md.slice(0, 3), ['## Agent eval: run-a to run-b', '', 'Not comparable: case qa-clean changed between the runs; run-a has 1 attempt per case, so its spread is unknown.']);
  assert.ok(md.includes('| (all) | 2 of 4 | 2 of 4 | 2 on 1 | 2 on 1 | 1 of 3 | 1 of 3 |'));
  assert.ok(renderEvalComparison({ ...cmp, comparable: true, rows: [{ agent: 'a|b', before: null, after: null }] }).includes('Comparable: the same cases with the same contents, and at least 2 attempts per case in each run.\n'));
  assert.ok(renderEvalComparison({ ...cmp, rows: [{ agent: 'a|b', before: null, after: null }] }).includes('| a\\|b | - | - | - | - | - | - |'));
  for (const bad of [null, [null]]) assert.equal(renderEvalComparison(bad), '');

  const head = ['# Agent eval results', '', 'Generated by `node evals/eval.mts` from `evals/runs/*.json`; do not edit it by hand. How to run an eval: `docs/production.md`, "The agent eval set".', ''];
  assert.equal(renderEvalResults(null), [...head, 'No runs yet.', ''].join('\n'));
  assert.equal(renderEvalResults([null]), [...head, 'No runs yet.', '', 'Skipped 1 unreadable run file(s).', ''].join('\n'));
  const text = renderEvalResults([RUN_A, RUN_B]);
  assert.ok(text.endsWith('|\n') && !text.endsWith('\n\n'));
  assert.ok(text.indexOf('## run-b') < text.indexOf('## run-a'));
  assert.ok(text.includes('\nCaught 2 of 4 (by attempt: 2, 0); false alarms 2 on 1 clean attempt; verdicts right 1 of 3; 1 unreadable, 0 unprepared, 1 not run.\n'));
  assert.ok(text.includes(['| Case | Stage | Kind | Caught by key | False alarms | Verdicts right |', '|---|---|---|---|---|---|',
    '| grill-demo | grill | planted | missing-null-row 1/2, order-unstated 1/2 | 0 | 1 of 2 |', '| qa-clean | review | clean | - | 2 | 0 of 1 |', ''].join('\n')));
  assert.ok(renderEvalResults([{ ...RUN_A, attempts: [], model: 'm|x' }]).includes('(by attempt: none); false alarms 0 on 0 clean attempts;'));
});

test('agent eval set: the readers never throw on JSON values (#158 AC23)', () => {
  const missing = [{ rule: 'case-json', message: 'case.json is missing.' }];
  for (const v of [null, [null], undefined, 1, 'x', {}, { files: [null] }]) {
    assert.deepEqual(evalCaseProblems(v), missing);
    assert.deepEqual(reviewFindingDetails(v), []);
    assert.equal(typeof renderEvalResults(v), 'string');
  }
  for (const files of [{ 'case.json': '{"format":1,"from":null,"job":[],"expected":[null,{"terms":[[null]],"where":[null]}]}' }, { 'case.json': '{"format":1,"stage":"grill","expected":[{"where":{}}]}' }]) {
    assert.ok(evalCaseProblems({ id: 'x', files }).every((p) => typeof p.message === 'string'));
  }
});

test('agent eval set: scoring grows linearly with the output (#158 AC24)', () => {
  const head = '# QA review, round 1: FAIL\n\n## Findings\n';
  const tail = '\n\n## What I checked\n- Read.\n';
  const ticks = (n: number) => Array.from({ length: n }, (_, i) => '`'.repeat(i % 50 + 1) + 'a').join(' ');
  const shapes: [string, unknown, (n: number) => string][] = [
    ['review with n findings', CASE_R, (n) => head + '### x\n- **Where:** factory/bin/job.mjs:1-2\npending\n'.repeat(n) + tail],
    ['Where: line of unclosed backtick runs', CASE_R, (n) => `${head}### x\n- **Where:** ${ticks(n)}${tail}`],
    ['grill with n gaps', CASE_G, (n) => `# Spec check, round 1: REVISE\n\n## Gaps the spec writer should close\n${`- **Gap:** ${'a'.repeat(60)}\n`.repeat(n)}`],
    ['heading of n spaces', CASE_R, (n) => `# x${' '.repeat(n * 20)}x\n`],
  ];
  for (const [label, evalCase, make] of shapes) {
    assertLinear(label, (n) => { const text = make(n); return () => scoreEvalAttempt(evalCase, text); }, { small: 1_000, big: 8_000 });
  }
});

// ------------------------------------------------ model trials (#159): does a cheaper model keep quality, per stage
{
const GRILL = 'factory-grill';
/** A case of a trial run copy a row edits freely. */
interface EditableCase { hash?: unknown }
/** An attempt of a trial run copy a row edits freely. */
interface EditableAttempt { case?: unknown; k?: unknown; status?: unknown; identity?: Record<string, unknown> | null; [field: string]: unknown }
/** A copy of a trial run a row edits freely, as a damaged or hand-edited run file would be. */
interface EditableRun { model?: unknown; format?: unknown; attemptsPerCase?: unknown; cases: Record<string, EditableCase | null>; attempts: EditableAttempt[]; [field: string]: unknown }
const trialPair = (): [EditableRun, EditableRun] => [structuredClone(TRIAL_BASE), structuredClone(TRIAL_CAND)];
const eachAttempt = (run: EditableRun, pick: (a: EditableAttempt) => boolean, change: (a: EditableAttempt) => void) => { for (const a of run.attempts.filter(pick)) change(a); };
const isCase = (id: string, k?: number) => (a: EditableAttempt) => a.case === id && (k === undefined || a.k === k);
/** An attempt's identity, checked to be there. */
const identityOf = (a: EditableAttempt | undefined) => {
  assert.ok(a?.identity, 'the attempt has an identity');
  return a.identity;
};
/** A run copy's case, checked to be there. */
const caseOf = (run: EditableRun, id: string) => {
  const c = run.cases[id];
  assert.ok(c, `case ${id}`);
  return c;
};
/** One side of a trial, checked to be there. */
const sideOf = (side: TrialSide | null): TrialSide => {
  assert.ok(side, 'the trial side is readable');
  return side;
};
const NOT_READABLE = { outcome: 'not-comparable', reasons: ['the baseline run is not readable', 'the candidate run is not readable'], cases: [], planted: 0, clean: 0, attemptsPerCase: null, baseline: null, candidate: null };
const NO_CASES = ['the agent has no planted case in both runs', 'the agent has no clean case in both runs'];
const AGENTS = ['factory-approver', 'factory-builder', 'factory-decompose', 'factory-design', 'factory-grill', 'factory-intake', 'factory-retro', 'factory-reviewer-code', 'factory-reviewer-qa', 'factory-scout', 'factory-spec'];
const CASE_AGENTS = ['factory-grill', 'factory-grill', 'factory-reviewer-qa'];
const TRIAL_RUNS = { 'trial-opus': TRIAL_BASE, 'trial-sonnet': TRIAL_CAND, 'trial-sonnet-b': TRIAL_LOSE };
const reportInput = (evidence: unknown, change: Record<string, unknown> = {}) => ({ models: DEFAULT_CONFIG.models, evidence, runs: TRIAL_RUNS, agents: AGENTS, caseAgents: CASE_AGENTS, ...change });
const withModels = (change: (m: ModelsConfig) => void) => { const m = structuredClone(DEFAULT_CONFIG.models); change(m); return m; };
const trialOf = (slot: string, agent: string, candidate: string, baseline = 'trial-opus') => ({ [slot]: { [agent]: { baseline, candidate } } });
const slotOf = (report: ModelEvidenceReport, slot: string): ModelSlotReport => {
  const found = report.slots.find((s) => s.slot === slot);
  assert.ok(found, `slot ${slot}`);
  return found;
};
const MALFORMED = {
  approver: { 'factory-approver': { baseline: 'Bad Name', candidate: 'trial-sonnet' } },
  builder: { 'factory-builder': { baseline: 'trial-opus', candidate: 'trial-sonnet', note: 'x' } },
  constructor: {},
  design: { 'factory-design': { baseline: 'trial-opus', candidate: 'trial-opus' } },
  grill: { 'factory-reviewer-qa': { baseline: 'trial-opus', candidate: 'trial-sonnet' } },
  reviewer: {},
  spec: [],
};
const R1_STATUSES = ['no-eval', 'no-eval', 'no-eval', 'no-eval', 'untried', 'no-eval', 'no-eval', 'untried', 'untried', 'untried'];
// AC10's rows: [row, report input, check of the report].
const REPORT_ROWS: [string, unknown, (r: ModelEvidenceReport) => void][] = [
  ['R1', reportInput(undefined), (r) => {
    assert.deepEqual([r.ok, r.problems, r.unslotted, r.slots.map((s) => s.status)], [true, [], ['factory-scout'], R1_STATUSES]);
    assert.deepEqual(slotOf(r, 'approver').agents, ['factory-approver', 'factory-retro']);
    assert.deepEqual([slotOf(r, 'reviewer.low').agents, slotOf(r, 'reviewer.low').measured], [['factory-reviewer-code', 'factory-reviewer-qa'], ['factory-reviewer-qa']]);
  }],
  ['R2', reportInput(trialOf('grill', GRILL, 'trial-sonnet')), (r) => assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why, r.ok], ['backed', 'on the baseline model; sonnet also kept quality', true])],
  ['R3', reportInput(trialOf('grill', GRILL, 'trial-sonnet'), { models: withModels((m) => { m.grill = 'sonnet'; }) }),
    (r) => assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why], ['backed', 'sonnet kept quality against opus'])],
  ['R4', reportInput(trialOf('grill', GRILL, 'trial-sonnet-b'), { models: withModels((m) => { m.grill = 'sonnet'; }) }),
    (r) => assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why, r.ok], ['unsupported', 'sonnet lost quality against opus', false])],
  ['R5', reportInput(trialOf('grill', GRILL, 'trial-sonnet-b')),
    (r) => assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why, r.ok], ['backed', 'on the baseline model; sonnet lost quality', true])],
  ['R6', reportInput(trialOf('grill', GRILL, 'trial-sonnet'), { models: withModels((m) => { m.grill = 'fable'; }) }),
    (r) => assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why], ['unsupported', "the slot's model fable is neither run's model"])],
  ['R7', reportInput(trialOf('grill', GRILL, 'trial-sonnet'), { runs: { 'trial-opus': TRIAL_BASE, 'trial-sonnet-b': TRIAL_LOSE } }),
    (r) => assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why], ['unsupported', 'not comparable: the candidate run is not readable'])],
  ['R8', reportInput(trialOf('reviewer.high', 'factory-reviewer-qa', 'trial-sonnet-b')),
    (r) => assert.deepEqual([slotOf(r, 'reviewer.high').status, slotOf(r, 'reviewer.high').trials[0]?.why, r.ok], ['partly-backed', 'on the baseline model; sonnet also kept quality', true])],
  ['R9', reportInput(trialOf('reviewer.high', 'factory-reviewer-qa', 'trial-sonnet-b'), { models: withModels((m) => { m.reviewer.high = 'sonnet'; }) }),
    (r) => assert.deepEqual([slotOf(r, 'reviewer.high').status, slotOf(r, 'reviewer.high').trials[0]?.supports, r.ok], ['unsupported', true, false])],
  ['R10', reportInput(trialOf('grill', GRILL, 'trial-sonnet', 'constructor')),
    (r) => assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why], ['unsupported', 'not comparable: the baseline run is not readable'])],
  ['R11', reportInput(trialOf('grill', GRILL, 'trial-sonnet'), { models: null }), (r) => {
    assert.deepEqual(r.slots.map((s) => s.model), Array(10).fill(null));
    assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why, r.ok], ['unsupported', "the slot's model - is neither run's model", false]);
  }],
  ['R12', reportInput(undefined, { models: withModels((m) => { Object.assign(m, { reviewer: 'opus' }); }) }), (r) => {
    assert.deepEqual(r.slots.map((s) => [s.model, s.status]).slice(7), Array(3).fill([null, 'untried']));
    assert.deepEqual(r.slots.map((s) => s.model).slice(0, 7), ['fable', 'opus', 'opus', 'opus', 'opus', 'opus', 'opus']);
    assert.equal(r.ok, true);
  }],
  ['R13', reportInput(trialOf('grill', GRILL, 'trial-sonnet'), { runs: null, agents: GRILL, caseAgents: null }), (r) => {
    assert.deepEqual(r.unslotted, []);
    assert.deepEqual([slotOf(r, 'grill').status, slotOf(r, 'grill').trials[0]?.why], ['unsupported', 'not comparable: the baseline run is not readable; the candidate run is not readable']);
    assert.deepEqual(r.slots.filter((s) => s.slot !== 'grill').map((s) => s.status), Array(9).fill('no-eval'));
    assert.deepEqual(r.slots.slice(7).map((s) => s.agents), [[], [], []]);
    assert.equal(r.ok, false);
  }],
  ['R14', reportInput(undefined, { agents: [...AGENTS, 'factory-zeta', 'factory-scout', null] }),
    (r) => assert.deepEqual([r.unslotted, r.slots.map((s) => s.status), r.ok], [['factory-scout', 'factory-zeta'], R1_STATUSES, true])],
  ['R15', reportInput({ approver: { 'factory-approver': { baseline: 'trial-opus', candidate: 'trial-sonnet' }, 'factory-retro': { baseline: 'trial-opus', candidate: 'trial-sonnet' } } }), (r) => {
    const why = `not comparable: ${NO_CASES.join('; ')}`;
    assert.deepEqual([slotOf(r, 'approver').status, slotOf(r, 'approver').trials.map((t) => [t.agent, t.why]), r.ok], ['unsupported', [['factory-approver', why], ['factory-retro', why]], false]);
  }],
];
const reportOf = (row: string) => {
  const found = REPORT_ROWS.find(([name]) => name === row);
  assert.ok(found, `row ${row}`);
  return modelEvidenceReport(found[1]);
};
const renderedRow = (row: string, slot: string) => renderModelEvidence(reportOf(row)).split('\n').find((l) => l.startsWith(`| ${slot} |`));

test('model trials: the attempt bounds and the model slots (#159 AC1)', () => {
  assert.deepEqual([EVAL_MIN_ATTEMPTS, EVAL_MAX_ATTEMPTS], [3, 10]);
  assert.deepEqual(MODEL_SLOTS, {
    intake: ['factory-intake'], decompose: ['factory-decompose'], design: ['factory-design'], spec: ['factory-spec', 'factory-acceptance'], grill: [GRILL], builder: ['factory-builder'],
    approver: ['factory-approver', 'factory-retro'], 'reviewer.low': 'reviewers', 'reviewer.medium': 'reviewers', 'reviewer.high': 'reviewers',
  });
  assert.deepEqual(Object.keys(MODEL_SLOTS), ['intake', 'decompose', 'design', 'spec', 'grill', 'builder', 'approver', 'reviewer.low', 'reviewer.medium', 'reviewer.high']);
  assert.ok(Object.isFrozen(MODEL_SLOTS));
  for (const list of Object.values(MODEL_SLOTS).filter(Array.isArray)) assert.ok(Object.isFrozen(list));
});

test('model trials: a candidate that keeps quality for one agent, though the whole run raises more false alarms (#159 AC3)', () => {
  assert.deepEqual(evalKeepsQuality(TRIAL_BASE, TRIAL_CAND, GRILL), {
    outcome: 'keeps', reasons: [], cases: ['grill-clean', 'grill-demo'], planted: 1, clean: 1, attemptsPerCase: 3,
    baseline: { run: 'trial-opus', model: 'opus', numbers: { caught: 5, expected: 6, falseAlarms: 1, cleanAttempts: 3, verdictsRight: 5, verdicts: 6, unreadable: 0,
      caughtByKey: { 'grill-demo/missing-null-row': 3, 'grill-demo/order-unstated': 2 } } },
    candidate: { run: 'trial-sonnet', model: 'sonnet', numbers: { caught: 6, expected: 6, falseAlarms: 0, cleanAttempts: 3, verdictsRight: 6, verdicts: 6, unreadable: 0,
      caughtByKey: { 'grill-demo/missing-null-row': 3, 'grill-demo/order-unstated': 3 } } },
  });
  assert.deepEqual([summarizeEvalRun(TRIAL_BASE).falseAlarms, summarizeEvalRun(TRIAL_CAND).falseAlarms], [1, 3]);
});

test('model trials: a candidate that loses quality, with one reason per failed check in order (#159 AC4)', () => {
  const r = evalKeepsQuality(TRIAL_BASE, TRIAL_LOSE, GRILL);
  assert.equal(r.outcome, 'loses');
  assert.deepEqual(r.reasons, ['caught grill-demo/missing-null-row in 1 of 3 attempts, the baseline in 3', 'raised 2 false alarm(s), the baseline 1', 'got 3 verdict(s) right, the baseline 5', 'had 1 unreadable attempt(s), the baseline 0']);
  assert.deepEqual(r.candidate.numbers, { caught: 3, expected: 6, falseAlarms: 2, cleanAttempts: 3, verdictsRight: 3, verdicts: 6, unreadable: 1, caughtByKey: { 'grill-demo/missing-null-row': 1, 'grill-demo/order-unstated': 2 } });
});

test('model trials: the rule reads only the named agent\'s cases (#159 AC5)', () => {
  const qa = evalKeepsQuality(TRIAL_BASE, TRIAL_CAND, 'factory-reviewer-qa');
  assert.deepEqual([qa.outcome, qa.cases, qa.reasons], ['loses', ['qa-clean', 'qa-demo'], ['raised 3 false alarm(s), the baseline 0', 'got 5 verdict(s) right, the baseline 6']]);
  const lose = evalKeepsQuality(TRIAL_BASE, TRIAL_LOSE, 'factory-reviewer-qa');
  assert.deepEqual([lose.outcome, lose.reasons], ['keeps', []]);
  assert.deepEqual(sideOf(lose.baseline).numbers, { caught: 3, expected: 3, falseAlarms: 0, cleanAttempts: 3, verdictsRight: 6, verdicts: 6, unreadable: 0, caughtByKey: { 'qa-demo/pending-untested': 3 } });
});

test('model trials: when two runs are not a trial, every failed rule in order (#159 AC6)', () => {
  const lf = `grill-clean${String.fromCharCode(10)}x`;
  const onModel = (name: string, model: string) => (b: EditableRun, c: EditableRun) => { c.model = name; eachAttempt(c, () => true, (a) => { identityOf(a).model = model; }); };
  // [edit of the BASE and CAND copies, reasons, optional further check of the result]
  type TrialRow = [(b: EditableRun, c: EditableRun) => void, string[], ((r: TrialResult, b: EditableRun, c: EditableRun) => void)?];
  const rows: TrialRow[] = [
    [(b, c) => { c.model = null; }, ['the candidate run was not started with --model'], (r, b, c) => assert.equal(compareEvalRuns(TRIAL_BASE, c).comparable, true)],
    [onModel('opus', 'claude-opus-5-5'), ['both runs are on model opus']],
    [onModel('Opus', 'claude-opus-5-5'), ['both runs are on model opus']],
    [onModel('opus-fast', 'claude-opus-fast'), ['both runs are on model opus']],
    [(b, c) => { delete c.cases['grill-clean']; c.attempts = c.attempts.filter((a) => a.case !== 'grill-clean'); }, ['case grill-clean is in the baseline only', 'the agent has no clean case in both runs']],
    [(b, c) => { c.cases['grill-demo'] = null; }, ['case grill-demo is in the baseline only', 'the agent has no planted case in both runs']],
    [(b, c) => { caseOf(c, 'grill-demo').hash = 'h-x'; }, ['case grill-demo differs between the runs', 'the agent has no planted case in both runs']],
    [(b, c) => { c.attemptsPerCase = 2; c.attempts = c.attempts.filter((a) => a.k !== 3); }, ['the candidate run does not have 3 or more attempts per case']],
    [(b, c) => { c.attemptsPerCase = 11; }, ['the candidate run has more than 10 attempts per case']],
    [(b, c) => { b.attemptsPerCase = c.attemptsPerCase = Number.MAX_SAFE_INTEGER; }, ['the baseline run has more than 10 attempts per case', 'the candidate run has more than 10 attempts per case'],
      (r) => assert.equal(r.attemptsPerCase, null)],
    [(b, c) => { b.attemptsPerCase = c.attemptsPerCase = 4; }, ['attempt grill-clean.4 in the baseline is not scored or unreadable', 'attempt grill-demo.4 in the baseline is not scored or unreadable',
      'attempt grill-clean.4 in the candidate is not scored or unreadable', 'attempt grill-demo.4 in the candidate is not scored or unreadable']],
    [(b, c) => eachAttempt(c, isCase('grill-demo', 2), (a) => { a.status = 'not-run'; a.identity = null; }), ['attempt grill-demo.2 in the candidate is not scored or unreadable']],
    [(b, c) => { c.attempts = c.attempts.filter((a) => !isCase('grill-demo', 3)(a)); }, ['attempt grill-demo.3 in the candidate is not scored or unreadable']],
    [(b, c) => { identityOf(c.attempts.find(isCase('grill-demo'))).agentHash = 'agent-other'; }, ['the agent file differs between the runs or is not recorded']],
    [(b, c) => eachAttempt(c, () => true, (a) => { identityOf(a).overlayHash = null; }), ['the overlay differs between the runs or is not recorded']],
    [(b, c) => eachAttempt(c, () => true, (a) => { identityOf(a).cli = 'copilot-cli'; }), ['the command-line tool differs between the runs or is not recorded']],
    [(b, c) => eachAttempt(c, isCase('grill-clean'), (a) => { identityOf(a).briefHash = 'brief-new'; }), ['the brief of case grill-clean differs between the runs or is not recorded']],
    [(b, c) => eachAttempt(c, isCase('grill-demo', 1), (a) => { identityOf(a).model = 'claude-opus-5-5'; }), ['attempt grill-demo.1 in the candidate ran on another model']],
    [(b, c) => eachAttempt(c, isCase('grill-demo', 1), (a) => { identityOf(a).model = 'unknown'; }), [], (r) => assert.equal(r.outcome, 'keeps')],
    [(b) => { b.format = 2; }, ['the baseline run is not readable'], (r) => assert.deepEqual([r.baseline, r.cases, r.attemptsPerCase], [null, [], null])],
    [(b, c) => { c.model = null; caseOf(c, 'grill-demo').hash = 'h-x'; }, ['the candidate run was not started with --model', 'case grill-demo differs between the runs', 'the agent has no planted case in both runs']],
    [(b, c) => { c.cases[lf] = caseOf(c, 'grill-clean'); delete c.cases['grill-clean']; eachAttempt(c, isCase('grill-clean'), (a) => { a.case = lf; }); },
      ['case grill-clean is in the baseline only', 'case grill-clean x is in the candidate only', 'the agent has no clean case in both runs']],
  ];
  for (const [i, [edit, reasons, more]] of rows.entries()) {
    const [b, c] = trialPair();
    edit(b, c);
    const r = evalKeepsQuality(b, c, GRILL);
    assert.deepEqual(r.reasons, reasons, `row ${i + 1}`);
    if (reasons.length) assert.equal(r.outcome, 'not-comparable', `row ${i + 1}`);
    more?.(r, b, c);
  }
  assert.deepEqual(evalKeepsQuality(TRIAL_BASE, TRIAL_CAND, 'factory-spec').reasons, NO_CASES);
});

test('model trials: the first record of a case and k counts, and attempts beyond attemptsPerCase do not (#159 AC7)', () => {
  const [, again] = trialPair();
  again.attempts.push({ ...structuredClone(again.attempts.find(isCase('grill-demo', 1))), status: 'not-run' });
  assert.equal(evalKeepsQuality(TRIAL_BASE, again, GRILL).outcome, 'keeps');
  const [, extra] = trialPair();
  extra.attempts.push({ ...structuredClone(extra.attempts.find(isCase('grill-demo', 1))), k: 4, caught: [], verdict: { expected: null, got: null, right: false } });
  const r = evalKeepsQuality(TRIAL_BASE, extra, GRILL);
  assert.equal(r.outcome, 'keeps');
  assert.deepEqual(sideOf(r.candidate).numbers, sideOf(evalKeepsQuality(TRIAL_BASE, TRIAL_CAND, GRILL).candidate).numbers);
  const grillCases = { 'grill-clean': extra.cases['grill-clean'], 'grill-demo': extra.cases['grill-demo'] };
  assert.equal(summarizeEvalRun({ cases: grillCases, attempts: extra.attempts }).verdicts, 7, 'without the k filter');
});

test('model trials: the four functions never throw on JSON values (#159 AC8)', () => {
  assert.deepEqual(evalKeepsQuality(null, null, null), NOT_READABLE);
  assert.deepEqual(evalKeepsQuality([null], [null], GRILL), NOT_READABLE);
  for (const agent of [null, 5]) {
    const r = evalKeepsQuality(TRIAL_BASE, TRIAL_CAND, agent);
    assert.deepEqual([r.outcome, r.reasons], ['not-comparable', NO_CASES]);
  }
  const values = [null, [null], undefined, 0, 5, 'x', true, {}, [], { cases: null }, { format: 1, run: 'x', cases: { a: null }, attempts: [null, 1, { case: 'a', k: 1e300 }] }];
  for (const v of values) {
    for (const w of values) assert.equal(typeof evalKeepsQuality(v, w, GRILL).outcome, 'string');
    assert.ok(Array.isArray(modelEvidenceRuns(v)));
    assert.ok(Array.isArray(modelEvidenceReport(v).problems));
    assert.ok(Array.isArray(modelEvidenceReport({ models: v, evidence: v, runs: v, agents: v, caseAgents: v }).problems));
    assert.equal(typeof renderModelEvidence(v), 'string');
    assert.equal(typeof renderModelEvidence({ slots: [v], problems: [], unslotted: [] }), 'string');
  }
});

test('model trials: modelEvidenceReport reads its input and checks the record (#159 AC9)', () => {
  const notObject = { ok: false, problems: ['the report input is not an object'], slots: [], unslotted: [] };
  for (const v of [null, [null], 'x', undefined]) assert.deepEqual(modelEvidenceReport(v), notObject);
  const input = (evidence: unknown) => ({ models: DEFAULT_CONFIG.models, evidence, runs: {}, agents: AGENTS, caseAgents: CASE_AGENTS });
  const r = modelEvidenceReport(input(MALFORMED));
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems, [
    'modelEvidence.approver.factory-approver.baseline must be a run name',
    'modelEvidence.builder.factory-builder must hold exactly baseline and candidate',
    'modelEvidence.constructor is not a model slot',
    'modelEvidence.design.factory-design: baseline and candidate must be different runs',
    'modelEvidence.grill.factory-reviewer-qa: grill does not drive this agent',
    'modelEvidence.reviewer is not a model slot',
    'modelEvidence.spec must be an object',
  ]);
  assert.deepEqual(modelEvidenceReport(input([])).problems, ['modelEvidence must be an object']);
  assert.deepEqual(modelEvidenceReport(input({ grill: null })).problems, ['modelEvidence.grill must be an object']);
  const lf = `${GRILL}${String.fromCharCode(10)}x`;
  assert.deepEqual(modelEvidenceReport(input({ grill: { [lf]: { baseline: 'trial-opus', candidate: 'trial-sonnet' } } })).problems, ['modelEvidence.grill.factory-grill x: grill does not drive this agent']);
});

test('model trials: each slot\'s status and each trial\'s support (#159 AC10, R1 to R15)', () => {
  for (const [row, input, check] of REPORT_ROWS) {
    const r = modelEvidenceReport(input);
    assert.deepEqual(r.slots.map((s) => s.slot), Object.keys(MODEL_SLOTS), row);
    check(r);
  }
  const r2 = slotOf(reportOf('R2'), 'grill');
  assert.deepEqual([r2.model, r2.agents, r2.measured, r2.trials.length], ['opus', [GRILL], [GRILL], 1]);
  assert.deepEqual(r2.trials[0], { agent: GRILL, baseline: 'trial-opus', candidate: 'trial-sonnet', result: evalKeepsQuality(TRIAL_BASE, TRIAL_CAND, GRILL), supports: true, why: 'on the baseline model; sonnet also kept quality' });
});

test('model trials: renderModelEvidence (#159 AC11)', () => {
  assert.equal(renderModelEvidence(reportOf('R1')), [
    '## Model evidence', '', '| Stage | Model | Status | Evidence |', '|---|---|---|---|',
    '| intake | fable | no-eval | no eval |', '| decompose | opus | no-eval | no eval |', '| design | opus | no-eval | no eval |', '| spec | opus | no-eval | no eval |',
    '| grill | opus | untried | no trial; eval cases for factory-grill |', '| builder | opus | no-eval | no eval |', '| approver | opus | no-eval | no eval |',
    '| reviewer.low | sonnet | untried | no trial; eval cases for factory-reviewer-qa |', '| reviewer.medium | sonnet | untried | no trial; eval cases for factory-reviewer-qa |',
    '| reviewer.high | opus | untried | no trial; eval cases for factory-reviewer-qa |', '', 'Agents on no slot: factory-scout.', '',
  ].join('\n'));
  assert.equal(renderedRow('R2', 'grill'), '| grill | opus | backed | factory-grill: trial-opus (opus) to trial-sonnet (sonnet), keeps quality: caught 5 to 6 of 6, false alarms 1 to 0, verdicts right 5 to 6 of 6, unreadable 0 to 0; 2 cases (1 planted, 1 clean), 3 attempts each; on the baseline model; sonnet also kept quality |');
  assert.equal(renderedRow('R7', 'grill'), '| grill | opus | unsupported | factory-grill: trial-opus to trial-sonnet, not comparable: the candidate run is not readable |');
  assert.equal(renderedRow('R8', 'reviewer.high'), '| reviewer.high | opus | partly-backed | factory-reviewer-qa: trial-opus (opus) to trial-sonnet-b (sonnet), keeps quality: caught 3 to 3 of 3, false alarms 0 to 0, verdicts right 6 to 6 of 6, unreadable 0 to 0; 2 cases (1 planted, 1 clean), 3 attempts each; on the baseline model; sonnet also kept quality / no supporting trial for 1 of 2 agents |');
  assert.equal(renderedRow('R11', 'grill'), "| grill | - | unsupported | factory-grill: trial-opus (opus) to trial-sonnet (sonnet), keeps quality: caught 5 to 6 of 6, false alarms 1 to 0, verdicts right 5 to 6 of 6, unreadable 0 to 0; 2 cases (1 planted, 1 clean), 3 attempts each; the slot's model - is neither run's model |");
  assert.equal(renderedRow('R12', 'reviewer.low'), '| reviewer.low | - | untried | no trial; eval cases for factory-reviewer-qa |');
  assert.equal(renderModelEvidence(reportOf('R14')).split('\n').at(-2), 'Agents on no slot: factory-scout, factory-zeta.');
  const why = `not comparable: ${NO_CASES.join('; ')}`;
  assert.equal(renderedRow('R15', 'approver'), `| approver | opus | unsupported | factory-approver: trial-opus to trial-sonnet, ${why} / factory-retro: trial-opus to trial-sonnet, ${why} |`);
  const lines = renderModelEvidence(modelEvidenceReport(reportInput(MALFORMED))).split('\n');
  assert.ok(lines.includes('Problems in modelEvidence:') && lines.includes('- modelEvidence.spec must be an object'));
  assert.deepEqual(lines.slice(lines.indexOf('Problems in modelEvidence:') - 1, lines.indexOf('Problems in modelEvidence:') + 1), ['', 'Problems in modelEvidence:']);
  assert.equal(renderModelEvidence({ slots: [], problems: [], unslotted: [] }).split('\n').at(-2), 'Agents on no slot: none.');
  for (const v of [null, [null], { slots: [], problems: [] }]) assert.equal(renderModelEvidence(v), '');
});

test('model trials: modelEvidenceRuns picks the run names a record points to (#159 AC23)', () => {
  for (const v of [null, [null], 'x', undefined, {}]) assert.deepEqual(modelEvidenceRuns(v), []);
  const evidence = JSON.parse('{ "__proto__": { "factory-grill": { "baseline": "trial-p", "candidate": "trial-q" } },'
    + ' "grill": { "factory-grill": { "baseline": "trial-b", "candidate": "trial-a" }, "factory-x": null },'
    + ' "reviewer.high": { "factory-reviewer-qa": { "baseline": "trial-a", "candidate": 5 } },'
    + ' "intake": "x",'
    + ' "spec": { "factory-spec": { "baseline": "Bad Name", "candidate": "trial-c" } } }');
  assert.ok(Object.hasOwn(evidence, '__proto__'));
  assert.deepEqual(modelEvidenceRuns(evidence), ['trial-a', 'trial-b', 'trial-c']);
});
}

test('compareEvalRuns: each side says whether its briefs carried lessons and what its recorded attempts spent (#489)', () => {
  const run = (name: string, extra: Record<string, unknown>, tokens: unknown[]) => ({ format: 1, run: name, attemptsPerCase: 2, cases: {}, attempts: tokens.map((t, k) => ({ case: 'x', k: k + 1, tokens: t })), ...extra });
  const on = run('with', {}, [{ total: 1000 }, { total: 1200 }, null, { total: -1 }, { total: 1.5 }]);
  const off = run('without', { lessons: 'off' }, [{ total: 700 }]);
  const cmp = compareEvalRuns(on, off);
  assert.deepEqual([cmp.lessons, cmp.tokens], [{ before: 'on', after: 'off' }, { before: { total: 2200, attempts: 2 }, after: { total: 700, attempts: 1 } }]);
  const md = renderEvalComparison(cmp).split('\n');
  assert.ok(md.includes('Lessons in the briefs: on before, off after.'), md.join('\n'));
  assert.ok(md.includes('Tokens: 2200 over 2 attempts (1100 each) before; 700 over 1 attempt (700 each) after.'), md.join('\n'));
  // Both on and nothing recorded: neither line.
  const plain = renderEvalComparison(compareEvalRuns(run('a', {}, []), run('b', { lessons: 'on' }, [])));
  assert.ok(!plain.includes('Lessons in the briefs') && !plain.includes('Tokens:'), plain);
  assert.ok(renderEvalComparison(compareEvalRuns(run('a', {}, [{ total: 5 }]), run('b', {}, []))).includes('Tokens: 5 over 1 attempt (5 each) before; none recorded after.'));
});
