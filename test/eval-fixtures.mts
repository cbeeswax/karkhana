// The agent eval set's fixtures (#158), shared by test/core.test.mjs and test/evals.test.mts, as the spec writes them.
import { summarizeEvalRun } from '../factory/lib/core.mts';

export const CASE_G = {
  format: 1, id: 'grill-demo', stage: 'grill', agent: 'factory-grill', kind: 'planted',
  from: { issue: 7, round: 1, at: '2026-12-01T00:00:00.000Z', note: 'the round-2 spec closed both gaps' },
  base: '1'.repeat(40), job: { title: 'Demo', type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'] },
  expected: [
    { key: 'missing-null-row', summary: 'AC2 gives no row for a null input.', terms: [['null'], ['ac2', 'row']], section: 'gap' },
    { key: 'order-unstated', summary: 'The order of the returned list is not stated.', terms: [['order'], ['list', 'rows']] },
  ],
};

export const GRILL_OUT = [
  '# Spec check, round 1: REVISE', '', '## Verdict', 'Two gaps.', '', '## Questions for a human', 'None.', '',
  '## Gaps the spec writer should close',
  '- **Gap:** AC2 has no row for a `null` input.', '  **Recommended:** add one.',
  '- **Gap:** The order of the returned list is not stated.', '  **Recommended:** say ascending.', '',
  '## Claims checked', '- AC1 holds.', '',
].join('\n');

export const CASE_R = {
  format: 1, id: 'qa-demo', stage: 'review', agent: 'factory-reviewer-qa', reviewer: 'qa', kind: 'planted',
  from: { issue: 9, round: 1, at: '2026-12-01T00:00:00.000Z', note: 'fixed in round 2' },
  base: '2'.repeat(40), tree: '3'.repeat(40), job: { title: 'Demo', type: 'feature', risk: 'medium', pain: 'low', surfaces: ['logic'] },
  expected: [{
    key: 'pending-untested', summary: 'The pending branch of the merge path has no test.', terms: [['pending'], ['test', 'tests', 'untested']],
    where: [{ path: 'factory/bin/job.mjs', from: 100, to: 120 }],
  }],
};

export const CASE_RC = { ...CASE_R, id: 'qa-clean', kind: 'clean', expected: [] };

// Line 7 (index 6) is the finding's heading and line 8 (index 7) its Where: line.
export const REVIEW_LINES = [
  '# QA review, round 1: FAIL', '', '## Verdict', 'One branch has no test.', '', '## Findings',
  '### [major] The pending branch has no test', '- **Where:** factory/bin/job.mjs:110-112', '- **Evidence:** nothing runs it.', '- **Repeats:** no', '',
  '## What I checked', '- Read the diff.', '',
];
export const REVIEW_OUT = REVIEW_LINES.join('\n');

const inputs = { 'inputs/issue.md': '# Demo issue\n', 'inputs/intake.md': '# Intake: Demo\n', 'inputs/spec.md': '# Spec: Demo\n' };
export const FILES_G = { 'case.json': JSON.stringify(CASE_G, null, 2), ...inputs, 'reference.md': GRILL_OUT };
export const FILES_R = {
  'case.json': JSON.stringify(CASE_R, null, 2), ...inputs, 'inputs/build-1.md': '# Build\n', 'inputs/gate-1.md': '# Gate, round 1: PASS\n', 'change.patch': '', 'reference.md': REVIEW_OUT,
};

const identity = { agent: 'factory-grill', model: 'unknown', cli: 'unknown', cliVersion: 'unknown', briefHash: null, agentHash: null, overlayHash: null };
const grillVerdict = { expected: 'revise-or-ask', got: 'revise', right: true };
export const RUN_INPUT = {
  cases: {
    'grill-demo': { stage: 'grill', kind: 'planted', agent: 'factory-grill', expected: ['missing-null-row', 'order-unstated'] },
    'qa-clean': { stage: 'review', kind: 'clean', agent: 'factory-reviewer-qa', expected: [] },
  },
  attempts: [
    { case: 'grill-demo', k: 1, status: 'scored', verdict: grillVerdict, caught: ['missing-null-row', 'order-unstated'], missed: [], findings: 2, unmatched: 0, falseAlarms: 0, formatProblems: 0, identity, tokens: null },
    { case: 'grill-demo', k: 2, status: 'unreadable', verdict: { ...grillVerdict, got: null, right: false }, caught: [], missed: ['missing-null-row', 'order-unstated'], findings: 0, unmatched: 0, falseAlarms: 0, identity, tokens: null },
    { case: 'qa-clean', k: 1, status: 'scored', verdict: { expected: 'pass', got: 'fail', right: false }, caught: [], missed: [], findings: 2, unmatched: 0, falseAlarms: 2, formatProblems: 0,
      identity: { ...identity, agent: 'factory-reviewer-qa' }, tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15 } },
    { case: 'qa-clean', k: 2, status: 'not-run', verdict: { expected: 'pass', got: null, right: false }, caught: [], missed: [], findings: 0, unmatched: 0, falseAlarms: 0, formatProblems: 0, identity: null, tokens: null },
  ],
};

const hashed = (hash: string) =>Object.fromEntries(Object.entries(RUN_INPUT.cases).map(([id, c]) => [id, { ...c, hash, at: '2026-12-01T00:00:00.000Z' }]));
export const RUN_A = {
  format: 1, run: 'run-a', startedAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T01:00:00.000Z', head: 'abcdef'.repeat(6) + 'abcd', dirty: false, model: null,
  attemptsPerCase: 1, cases: hashed('h1'), attempts: RUN_INPUT.attempts, totals: summarizeEvalRun(RUN_INPUT),
};
export const RUN_B = { ...RUN_A, run: 'run-b', startedAt: '2026-12-02T00:00:00.000Z', attemptsPerCase: 2, cases: { ...RUN_A.cases, 'qa-clean': { ...RUN_A.cases['qa-clean'], hash: 'h2' } } };

// Model trial fixtures (#159): three finished runs of the same four cases, three attempts each.
/** A case as a finished run file lists it. */
interface TrialCase {
  hash: string;
  stage: string;
  kind: string;
  agent: string;
  at: string;
  expected: string[];
}
/** An attempt's outcome as trialAttempt takes it: caught keys, false alarms, verdict right and, optionally, status. */
type Got = [caught: string[], alarms: number, right: boolean, status?: string];

export const TRIAL_CASES: Record<string, TrialCase> = {
  'grill-clean': { hash: 'h-gc', stage: 'grill', kind: 'clean', agent: 'factory-grill', at: '2026-12-01T00:00:00.000Z', expected: [] },
  'grill-demo': { hash: 'h-gd', stage: 'grill', kind: 'planted', agent: 'factory-grill', at: '2026-12-01T00:00:00.000Z', expected: ['missing-null-row', 'order-unstated'] },
  'qa-clean': { hash: 'h-qc', stage: 'review', kind: 'clean', agent: 'factory-reviewer-qa', at: '2026-12-01T00:00:00.000Z', expected: [] },
  'qa-demo': { hash: 'h-qd', stage: 'review', kind: 'planted', agent: 'factory-reviewer-qa', at: '2026-12-01T00:00:00.000Z', expected: ['pending-untested'] },
};
/** One attempt as finish writes it. `got` is [caught keys, false alarms, verdict right, status]; status defaults to scored. */
export function trialAttempt(id: string, k: number, model: string, got: Got) {
  const [caught, alarms, right, status = 'scored'] = got;
  const trial = TRIAL_CASES[id];
  if (!trial) throw new Error(`no trial case ${id}`);
  return {
    case: id, k, status, verdict: { expected: null, got: null, right },
    caught, missed: trial.expected.filter((key) => !caught.includes(key)), findings: caught.length + alarms, unmatched: 0, falseAlarms: alarms, formatProblems: 0,
    identity: { agent: trial.agent, model, cli: 'claude-code', cliVersion: '2.0.0', briefHash: `brief-${id}`, agentHash: `agent-${trial.agent}`, overlayHash: 'overlay-1' },
    tokens: null,
  };
}
/** A finished run file of TRIAL_CASES; `rows` maps each case id to its three attempts' `got` (see trialAttempt). */
export function trialRun(run: string, model: string, attemptModel: string, rows: Record<string, Got[]>) {
  const attempts = Object.entries(rows).flatMap(([id, gots]) => gots.map((got, i) => trialAttempt(id, i + 1, attemptModel, got)));
  return {
    format: 1, run, startedAt: '2026-12-02T00:00:00.000Z', finishedAt: '2026-12-02T01:00:00.000Z', head: 'c'.repeat(40), dirty: false,
    model, attemptsPerCase: 3, cases: TRIAL_CASES, attempts, totals: summarizeEvalRun({ cases: TRIAL_CASES, attempts }),
  };
}
const TRIAL_BOTH = ['missing-null-row', 'order-unstated'];
const TRIAL_QA = ['pending-untested'];
export const TRIAL_BASE = trialRun('trial-opus', 'opus', 'claude-opus-5-5', {
  'grill-clean': [[[], 0, true], [[], 1, false], [[], 0, true]],
  'grill-demo': [[TRIAL_BOTH, 0, true], [TRIAL_BOTH, 0, true], [['missing-null-row'], 0, true]],
  'qa-clean': [[[], 0, true], [[], 0, true], [[], 0, true]],
  'qa-demo': [[TRIAL_QA, 0, true], [TRIAL_QA, 0, true], [TRIAL_QA, 0, true]],
});
export const TRIAL_CAND = trialRun('trial-sonnet', 'sonnet', 'claude-sonnet-5-5', {
  'grill-clean': [[[], 0, true], [[], 0, true], [[], 0, true]],
  'grill-demo': [[TRIAL_BOTH, 0, true], [TRIAL_BOTH, 0, true], [TRIAL_BOTH, 0, true]],
  'qa-clean': [[[], 3, false], [[], 0, true], [[], 0, true]],
  'qa-demo': [[TRIAL_QA, 0, true], [TRIAL_QA, 0, true], [TRIAL_QA, 0, true]],
});
export const TRIAL_LOSE = trialRun('trial-sonnet-b', 'sonnet', 'claude-sonnet-5-5', {
  'grill-clean': [[[], 2, false], [[], 0, true], [[], 0, true]],
  'grill-demo': [[['order-unstated'], 0, true], [TRIAL_BOTH, 0, false], [[], 0, false, 'unreadable']],
  'qa-clean': [[[], 0, true], [[], 0, true], [[], 0, true]],
  'qa-demo': [[TRIAL_QA, 0, true], [TRIAL_QA, 0, true], [TRIAL_QA, 0, true]],
});
