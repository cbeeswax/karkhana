// Fixed inputs for the cost measures: what agents are made to read.
import { credential, fileDiff } from './fixture.mts';

export const BRIEF_JOB = { title: 'Bench job', type: 'feature', risk: 'medium', pain: 'high', surfaces: ['logic', 'docs'] };

// Two lessons for everyone and two per role. One is for bugs and one for UI work, so this job drops both;
// the other 14 are more than a brief holds (12), so selection also truncates.
const TAGS = ['all', 'intake', 'design', 'spec', 'grill', 'builder', 'reviewers', 'approver'];
export const LESSONS = TAGS.flatMap((agent, i) => [0, 1].map((k) => {
  const n = 2 * i + k + 1;
  return {
    id: `L${n}`, text: `Lesson ${n} for ${agent}: check the step this role keeps getting wrong before handing over.`,
    agents: [agent], types: n === 3 ? ['bug'] : [], surfaces: n === 5 ? ['ui'] : [], jobs: [], seen: (n % 4) + 1,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: `2026-02-${String(n).padStart(2, '0')}T00:00:00.000Z`,
  };
}));

// R1 matches both of the job's surfaces but is the oldest of 13 seen-2 lessons, so ranking by seen and recency
// alone puts it 13th and a 12-lesson brief drops it. R2 to R13 match one surface (or are general);
// R14 and R15 are seen once and rank last either way.
export const RANKED_JOB = { title: 'Ranked lessons job', type: 'feature', risk: 'medium', pain: 'high', surfaces: ['logic', 'perf'] };
export const RANKED_LESSONS = Array.from({ length: 15 }, (_, i) => {
  const n = i + 1;
  return {
    id: `R${n}`, text: `Ranked lesson ${n}: check the step the spec writer keeps getting wrong before handing over.`,
    agents: ['spec'], types: [], surfaces: n === 1 ? ['logic', 'perf'] : n % 2 ? [] : ['logic'], jobs: [], seen: n >= 14 ? 1 : 2,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: `2026-03-${String(n).padStart(2, '0')}T00:00:00.000Z`,
  };
});

// Lesson retirement (#237): 15 lessons for the spec writer that apply to every job, and 30 counted jobs that finished
// on 2026-03-01 to 2026-03-30. T1 waits for a check (seen 3) and T2's check landed, so neither is archived; T3 was
// sighted after every job; T4 on 2026-03-01T12:00, so only 29 jobs finished after it. T5 to T15 are archived.
export const RETIRE_JOB = { title: 'Retired lessons job', type: 'feature', risk: 'medium', pain: 'high', surfaces: ['logic'] };
const RETIRE_OLD = '2026-01-01T00:00:00.000Z';
export const RETIRE_LESSONS = Array.from({ length: 15 }, (_, i) => {
  const n = i + 1;
  return {
    id: `T${n}`, text: `Retired lesson ${n}: check the step the spec writer keeps getting wrong before handing over.`,
    agents: ['spec'], types: [], surfaces: [], jobs: [], seen: n === 1 ? 3 : 1, createdAt: RETIRE_OLD, updatedAt: RETIRE_OLD,
    ...(n === 2 ? { promotion: { state: 'landed', kind: 'spec-done', draft: null, issue: null, filedAt: null, check: 'a spec-done reader in factory/lib/core.mts', landedAt: RETIRE_OLD, since: RETIRE_OLD } } : {}),
    ...(n === 3 ? { seenAt: '2026-04-01T00:00:00.000Z' } : n === 4 ? { seenAt: '2026-03-01T12:00:00.000Z' } : {}),
  };
});
export const RETIRE_JOBS = Array.from({ length: 30 }, (_, i) => ({
  id: `r${i + 1}`, type: 'feature', surfaces: ['logic'], stage: 'merged', learn: 'none',
  history: [{ stage: 'merged', at: `2026-03-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` }],
}));
export const RETIRE_NOW = '2026-04-02T00:00:00.000Z';

const source = (name: string): string[] => Array.from({ length: 20 }, (_, i) => `export const ${name}${i} = ${i};`);
export const WHOLE_DIFF = ['alpha', 'beta', 'gamma', 'delta'].map((name) => fileDiff(`src/${name}.js`, { status: 'A', add: source(name) }).diff).join('');
export const ROUND2_DELTA = fileDiff('src/gamma.js', { remove: ['export const gamma3 = 3;'], add: ['export const gamma3 = 33;'] }).diff;

// A round-1 spec check file with one question and two gaps, and the id and first line the round-2 brief must list for each.
export const ROUND1_GRILL = [
  '# Spec check, round 1: REVISE', '', '## Verdict', 'The spec leaves two cases open.', '',
  '## Questions for a human', '- **Question:** which name?', '  **Recommended:** keep it.', '  **Repeats:** no', '  **Needs a human:** no', '',
  '## Gaps the spec writer should close', '- **Gap:** the empty case.', '  **Answer:** return [].', '  **Repeats:** no', '  **Needs a human:** no',
  '- **Gap:** the error message.', '  **Answer:** name the file.', '  **Repeats:** no', '  **Needs a human:** no', '',
  '## Claims checked', 'The reader never throws.', '',
].join('\n');
export const ROUND1_ITEMS = [
  { id: 'Q1.1', line: '- **Question:** which name?' },
  { id: 'G1.1', line: '- **Gap:** the empty case.' },
  { id: 'G1.2', line: '- **Gap:** the error message.' },
];

// A two-round spec where one criterion changes and one Boundary probes row names it: the round-2 spec check's scope.
export const ROUND1_SPEC = [
  '# Spec: Bench feature', '', '## Goal', 'Count the widgets.', '',
  '## Acceptance criteria', '- [ ] AC1: an empty list gives 0.', '- [ ] AC2: a list of three gives 3.', '',
  '## Out of scope', 'Sorting.', '',
  '## Plan', '1. Write countWidgets in src/widgets.js.', '',
  '## Test plan', 'One unit test per criterion.', '',
  '## Boundary probes', '- S1: `<item>`', '', '| Probe | Input | Expected |', '|---|---|---|', '| S1 missing | [] | pass (AC1) |', '| S1 twice | [1, 1] | pass (AC2) |', '',
  '## Assumptions', 'None.', '',
].join('\n');
export const ROUND2_SPEC = ROUND1_SPEC.replace('- [ ] AC2: a list of three gives 3.', '- [ ] AC2: a list of three gives 3, and a list of two gives 2.');
export const SCOPE_HISTORY = [
  { stage: 'grill', at: '2026-01-01T01:00:00.000Z' },
  { stage: 'spec', at: '2026-01-01T02:00:00.000Z' },
  { stage: 'grill', at: '2026-01-01T03:00:00.000Z' },
];

export const FIRST_FAILURE = 'FIRST FAILURE: expected 2, got 3';
export const CHECK_OUTPUT = [FIRST_FAILURE, ...Array.from({ length: 999 }, (_, i) => `ok ${i + 2} - noise check ${i + 2} passed`)].join('\n');

// node --test TAP output whose one failing test is far above the tail the gate keeps.
export const FIRST_FAILING_TEST = 'rejects an expired token';
export const NODE_TEST_OUTPUT = [
  `not ok 1 - ${FIRST_FAILING_TEST}`, '  ---', '  duration_ms: 1.5', "  failureType: 'testCodeFailure'", '  ...',
  ...Array.from({ length: 992 }, (_, i) => `ok ${i + 2} - noise test ${i + 2} passed`),
  '# tests 993', '# pass 992', '# fail 1',
].join('\n');

// The repo atlas a job reads (#322): four stored entries; in the worktree src/c.mjs changed and src/e.mjs is new.
const atlasEntry = (path: string, sha256: string) => ({ path, sha256, bytes: 10, purpose: null, names: [{ name: 'x', line: 1, exported: true, callers: [] }] });
export const ATLAS_STORED = { version: 1, entries: ['a', 'b', 'c', 'd'].map((c) => atlasEntry(`src/${c}.mjs`, c.repeat(64))) };
export const ATLAS_CURRENT = [
  { path: 'src/a.mjs', sha256: 'a'.repeat(64) },
  { path: 'src/b.mjs', sha256: 'b'.repeat(64) },
  { path: 'src/c.mjs', sha256: 'e'.repeat(64) },
  { path: 'src/d.mjs', sha256: 'd'.repeat(64) },
  { path: 'src/e.mjs', sha256: 'f'.repeat(64) },
];

// The research notes a job reads (#324): N2 matches the job's words, N3 is stale and N4 holds a credential.
const storedNote = (id: string, topic: string, verifiedAt: string, fact: string, source: string) => ({ id, topic, fact, source, recordedAt: verifiedAt, verifiedAt, freshDays: null, job: null });
export const NOTES_STORED = [
  storedNote('N1', 'git/log/first-parent', '2026-12-01T00:00:00.000Z', 'git log --first-parent follows only the first parent of each merge commit.', 'https://git-scm.com/docs/git-log'),
  storedNote('N2', 'node/test-runner/only-flag', '2026-11-01T00:00:00.000Z', 'Node 20 runs only the tests marked only when --test-only is given.', 'https://nodejs.org/docs/latest-v20.x/api/test.html'),
  storedNote('N3', 'node/fetch/keepalive', '2026-01-01T00:00:00.000Z', 'fetch keeps connections alive by default since Node 19.', 'https://nodejs.org/api/globals.html#fetch'),
  storedNote('N4', 'aws/cli/profile', '2026-12-01T00:00:00.000Z', `The CLI reads the key ${credential('aws')} from the profile file.`, 'https://docs.aws.amazon.com/cli/'),
];
export const NOTES_NOW = '2026-12-11T00:00:00.000Z';
export const NOTES_JOB = { text: 'Run node --test only on the changed files', now: NOTES_NOW };
