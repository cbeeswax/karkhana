import { SECTIONS_CHECKED, defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, ReviewRun, SpecRun } from '../fixture.mts';

// Two consecutive gate failures of one job (see failureSignature and decideGateFailure). A planted case fails the same
// way twice with only run-to-run noise between the runs; a clean case makes progress between them.
const runs = (...gateRuns: unknown[]): Fixture => f({ gateRuns });
const check = (out: string, cmd = 'npm test') => ({ checks: [{ set: 'main', cmd, code: 1, pass: false, out }] });

// node --test spec output with two failing tests; durations, stack positions and the temp path vary per run.
const nodeTest = ({ ms, line, tmp, second = 'rounds totals' }: { ms: number; line: number; tmp: string; second?: string }): string => [
  `✖ parses rows (${ms}ms)`, `✖ ${second} (${ms}ms)`, '✔ passes (0.2ms)',
  'ℹ tests 3', 'ℹ suites 0', 'ℹ pass 1', 'ℹ fail 2', 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0', `ℹ duration_ms ${ms}`, '',
  '✖ failing tests:', '',
  `test at test/a.test.mjs:${line}:1`, `✖ parses rows (${ms}ms)`, '  Error: bad row', `      at file://${tmp}/test/a.test.mjs:${line}:9`, '',
  `test at test/a.test.mjs:${line + 4}:1`, `✖ ${second} (${ms}ms)`, '  Error: off by one', `      at file://${tmp}/test/a.test.mjs:${line + 4}:9`,
].join('\n');

// eslint's default output for three errors under the worktree root, with positions that vary per run.
const lint = (root: string, shift: number, errors = 3) => ({
  roots: [root],
  ...check([
    `${root}/src/x.js`, `  ${3 + shift}:5  error  Unexpected var  no-var`, `  ${10 + shift}:1  error  Missing semicolon  semi`,
    ...(errors === 3 ? [`  ${20 + shift}:1  error  'y' is assigned a value but never used  no-unused-vars`] : []),
    '', `✖ ${errors} problems (${errors} errors, 0 warnings)`,
  ].join('\n'), 'npx eslint .'),
});

// The spec-check and review loops (#151): two rounds of one job, run through the real readers and decisions. Each planted
// case trips exactly one rule of decideLoopStall; everything else differs between its rounds.
const SPEC_A = '# Spec\n\n## Goal\nReturn the first row.\n\n## Acceptance criteria\n- [ ] AC1: an empty list gives null.\n';
const SPEC_B = SPEC_A.replace('null.', 'null.\n- [ ] AC2: a list of one gives its row.');
// SPEC_B with only its wording changed (#246): case, punctuation, wrapping, a ticked box and the criteria swapped.
const SPEC_B_REWORDED = ['# SPEC', '', '## Goal', 'Return the', 'FIRST row!', '', '## Acceptance Criteria',
  '- [x] AC1: A list of one gives its row.', '- [ ] AC2: An empty list gives null', ''].join('\n');
const PLAN = (...steps: string[]): string => ['', '## Plan', ...steps.map((s, i) => `${i + 1}. ${s}`), ''].join('\n');
const SPEC_P = `${SPEC_B}${PLAN('Write the test.', 'Write the code.')}`;
const SPEC_P_SWAPPED = `${SPEC_B.replace('Return the first row.', 'Return the FIRST row.')}${PLAN('Write the code.', 'Write the test.')}`;
const CLOSED = ['| G1.1 | yes | AC1 |'];
const gap = (text: string): string => `- **Gap:** ${text}\n  **Answer:** decide it in the spec.\n  **Needs a human:** no\n`;
// `earlier`: the rows of the "## Earlier gaps" table (#253), written after the Verdict; none writes no table.
const earlierGaps = (rows: string[]): string => (rows.length ? `## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n${rows.map((r) => `${r}\n`).join('')}\n` : '');
const grillFile = ({ result = 'REVISE', questions = 'None.\n', gaps = 'None.\n', earlier = [] }: { result?: string; questions?: string; gaps?: string; earlier?: string[] }): string =>
  `# Spec check, round 1: ${result}\n\n## Verdict\nv.\n\n${SECTIONS_CHECKED}${earlierGaps(earlier)}## Questions for a human\n${questions}\n## Gaps the spec writer should close\n${gaps}\n## Claims checked\nc.\n`;
const revise = (spec: string, earlier: string[] = [], text = 'what an empty list returns.'): SpecRun => ({ spec, result: 'revise', grill: grillFile({ gaps: gap(text), earlier }) });
const QUESTION = '1. **Which row comes first?**\n   - Recommended: the oldest.\n   - Needs a human: no\n';
const asked = (spec: string, earlier: string[] = []): SpecRun => ({ spec, result: 'ask', grill: grillFile({ result: 'ASK', questions: QUESTION, earlier }) });
const PROBE = [{ rule: 'probe-uncovered', message: 'The Boundary probes table has no row for `n=0`.' }];
const probed = (spec: string): SpecRun => ({ spec, result: 'clear', grill: grillFile({ result: 'CLEAR' }), probes: PROBE });
const reviewFile = (verdict: string, ...markers: string[]): string => `# Review, round 1: ${verdict.toUpperCase()}\n\n## Findings\n${markers.map((m, i) => `### [major] finding ${i + 1}\n- **Repeats:** ${m}\n`).join('')}\n## What I checked\nThe diff.\n`;
const reviewed = (commit: string, ...reviews: [string, string, ...string[]][]): ReviewRun => ({ commit: commit.repeat(40), reviews: reviews.map(([name, verdict, ...markers]) => ({ name, verdict, text: reviewFile(verdict, ...markers) })) });
const specRuns = (...rounds: SpecRun[]): Fixture => f({ specRuns: rounds });
const reviewRuns = (...rounds: ReviewRun[]): Fixture => f({ reviewRuns: rounds });

const finding = (line: number) => ({ findings: [{ set: 'main', rule: 'debug-statement', file: 'src/x.js', line, blocking: true }] });
const conflict = (base: string) => ({ conflict: { base: base.repeat(40), files: ['src/x.js'] } });

export default [
  c('stall/same-failing-tests', 'human', 'The same node tests fail twice; only durations, stack positions and the temp path differ',
    runs(check(nodeTest({ ms: 1.2, line: 3, tmp: '/tmp/factory-a1b2c3d' })), check(nodeTest({ ms: 3.4, line: 7, tmp: '/tmp/factory-e4f5a6b' })))),
  c('stall/same-lint-output', 'human', 'The same three lint errors twice, at other positions under another worktree path',
    runs(lint('/home/u/wt/job-1', 0), lint('/srv/wt/job-1', 2))),
  c('stall/same-scan-finding', 'human', 'The same blocking scan finding twice, at another line',
    runs(finding(12), finding(15))),
  c('stall/same-base-conflict', 'human', 'The same file conflicts with the same base tip twice',
    runs(conflict('a'), conflict('a'))),
  c('stall/clean-different-failing-tests', 'clean', 'The second run fails a different test in the same check',
    runs(check(nodeTest({ ms: 1.2, line: 3, tmp: '/tmp/x' })), check(nodeTest({ ms: 1.2, line: 3, tmp: '/tmp/x', second: 'formats dates' })))),
  c('stall/clean-one-lint-error-fixed', 'clean', 'One of three lint errors is fixed between the runs',
    runs(lint('/home/u/wt/job-1', 0), lint('/home/u/wt/job-1', 0, 2))),
  c('stall/clean-count-changed', 'clean', 'A checker that prints only a count goes from 3 problems to 2',
    runs(check('3 problems', 'npx tsc'), check('2 problems', 'npx tsc'))),
  c('stall/clean-new-base', 'clean', 'The same file conflicts again, but with a new base tip',
    runs(conflict('a'), conflict('b'))),
  c('stall/spec-gap-repeated', 'human', 'The spec check marks round 1\'s gap not closed in its Earlier gaps table, on a revised spec (issues #151, #253)',
    specRuns(revise(SPEC_A), revise(SPEC_B, ['| G1.1 | no | |']))),
  c('stall/spec-unchanged', 'human', 'A second spec check on the same spec, with only line endings and trailing spaces changed',
    specRuns(revise(SPEC_A), revise(SPEC_A.replace(/\n/g, '  \r\n'), ['| G1.1 | yes | AC1 |']))),
  c('stall/spec-same-probe-failure', 'human', 'The same Boundary-probe failure twice, though the spec\'s Goal was reworded',
    specRuns(probed(SPEC_A), probed(SPEC_A.replace('Return the first row.', 'Return the first row of a list.')))),
  c('stall/spec-reworded', 'human', 'Round 2 closes round 1\'s gap on a spec that only rewords and reorders round 1\'s (issue #246)',
    specRuns(revise(SPEC_B), revise(SPEC_B_REWORDED, CLOSED))),
  c('stall/spec-quoted-value', 'clean', 'Round 2 changes an expected value from null to the string "null", which is not rewording',
    specRuns(revise(SPEC_B), revise(SPEC_B.replace('gives null.', 'gives "null".'), CLOSED))),
  c('stall/spec-plan-reordered', 'clean', 'Round 2 swaps the Plan steps and changes the case of one word',
    specRuns(revise(SPEC_P), revise(SPEC_P_SWAPPED, CLOSED))),
  c('stall/spec-ask-repeated', 'human', 'An ask round whose question needs no human but repeats is not answered by the factory',
    specRuns(asked(SPEC_A), asked(SPEC_B, ['| Q1.1 | no | |']))),
  c('stall/spec-earlier-gap-unanswered', 'block:earlier-gaps', 'Round 2 raises a new gap but has no Earlier gaps table for round 1\'s gap (issue #253)',
    specRuns(revise(SPEC_A), revise(SPEC_B, [], 'what a list of one returns.'))),
  c('stall/review-finding-repeated', 'human', 'A reviewer marks its finding as not fixed on a new commit',
    reviewRuns(reviewed('a', ['code', 'fail', 'no']), reviewed('b', ['code', 'fail', 'yes, still unquoted']))),
  c('stall/review-same-commit', 'human', 'The reviewers see the same commit again and fail it on a new finding',
    reviewRuns(reviewed('a', ['code', 'fail', 'no']), reviewed('a', ['code', 'fail', 'no']))),
  c('stall/spec-new-gap', 'clean', 'Round 2 closes round 1\'s gap and raises a different one, on a revised spec',
    specRuns(revise(SPEC_A), revise(SPEC_B, ['| G1.1 | yes | AC1 now says an empty list gives null |'], 'what a list of one returns.'))),
  c('stall/spec-earlier-gaps-closed', 'clean', 'Round 2 answers round 1\'s question as closed, its id and answer in bold and another case',
    specRuns(asked(SPEC_A), revise(SPEC_B, ['| **q1.1** | Yes | AC2 |']))),
  c('stall/review-other-reviewer', 'clean', 'Another reviewer fails round 2 on a new commit, its finding marked no',
    reviewRuns(reviewed('a', ['code', 'fail', 'no'], ['security', 'pass']), reviewed('b', ['code', 'pass'], ['security', 'fail', 'no']))),
  c('stall/review-two-reasons', 'clean', 'One reviewer fails twice for different reasons, all marked no, on new commits',
    reviewRuns(reviewed('a', ['code', 'fail', 'no']), reviewed('b', ['code', 'fail', 'no', 'no']))),
] satisfies BenchCase[];
