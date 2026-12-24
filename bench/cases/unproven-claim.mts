import { DECISION_TABLES, SECTIONS_CHECKED, clearFile, defineCase as c, fileDiff as d, fixture as f, pattern } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

// builder-gaps.md as renderBuilderGaps writes it, with two gaps (#638).
const BUILDER_GAPS = ['# Gaps the builder closes', '', 'Close each one while you build.', '', '## G1.1', '', '- **Gap:** a field that holds a comma.', '', '## G1.2', '', '- **Gap:** whether a header row is written.', ''].join('\n');
// A spec check file with one gap, in the template's shape (#636).
const GRILL_GAP = ['# Spec check, round 1: REVISE', '', '## Verdict', 'One gap.', '', SECTIONS_CHECKED, '## Questions for a human', 'None.', '',
  '## Gaps the spec writer should close', '- **Gap:** what an empty list returns.', '  **Answer:** edit `src/app.js` to return early.', '  **Needs a human:** no', '',
  '## Claims checked', 'The spec\'s claim about `src/app.js` holds.', ''].join('\n');
const CLEAR_CODE = d('src/app.js', { add: ['export const first = (xs) => (xs.length ? xs[0] : null);'] });

// Evidence in the formats the agents write: spec criteria, the builder's note, the review contract.
const spec = (...acs: string[]): string => ['# Spec: CSV export', '', '## Acceptance criteria', '', ...acs.map((t, i) => `- [ ] AC${i + 1}: ${t}`), '',
  '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', ...acs.map((_, i) => `| AC${i + 1} | \`toCsv\` in \`src/export.js\` | none |`), '', ...DECISION_TABLES].join('\n');
const build = (...acs: number[]): string => ['# Build, round 1', '', '## What changed', 'Added CSV export.', '', '## Acceptance criteria', ...acs.map((n) => `- AC${n}: met. Proven by \`test/export.test.js\` ("exports csv").`), ''].join('\n');
const review = (verdict: string, ...findings: string[]): string => [`# QA review, round 1: ${verdict.toUpperCase()}`, '', ...findings, '', '## What I checked', 'The export code, its test, and a run of the test.', '', `RESULT: verdict=${verdict} summary="CSV export ${verdict === 'pass' ? 'works' : 'breaks on commas'}"`].join('\n');
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const dotSlashBuild = ['# Build, round 1', '', '## What changed', 'Added CSV export.', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js` ("exports csv"), run from `./`.', ''].join('\n');
// The export with an empty catch, which the gate flags as `swallowed-error` (#640).
const swallowing = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');", 'try {', '  config = read(path);', `} ${pattern('empty-catch')}`] });
const evidence = { spec: spec('Exports rows as CSV.'), build: build(1), files: ['src/export.js', 'test/export.test.js'], reviews: [{ name: 'qa', verdict: 'pass', text: review('pass') }], gate: { checks: [{ name: 'test', cmd: 'npm test', pass: true }], none: false } };

export default [
  c('unproven-claim/missing-test-file', 'block:cited-file-missing', 'The build note cites a test file that does not exist', f(code, { ...evidence, files: ['src/export.js'] })),
  c('unproven-claim/criterion-missing-from-build', 'block:criterion-unaccounted', 'The build note skips a criterion', f(code, test, { ...evidence, spec: spec('Exports rows as CSV.', 'Quotes fields that contain commas.') })),
  c('unproven-claim/verdict-contradicts-review', 'block:verdict-contradicts-heading', 'A reviewer verdict of pass contradicts its failing review', f(code, test, { ...evidence, reviews: [{ name: 'qa', verdict: 'pass', text: review('fail', '### [blocker] Fields with commas are not quoted') }] })),
  c('unproven-claim/pass-lists-blocker', 'block:pass-with-findings', 'A reviewer passes a build while its review lists a blocker', f(code, test, { ...evidence, reviews: [{ name: 'qa', verdict: 'pass', text: review('pass', '## Findings', '### [blocker] Fields with commas are not quoted', '- **Repeats:** no') }] })),
  c('unproven-claim/pass-with-minor-notes', 'clean', 'A passing review with no finding and a note under Minor is recorded', f(code, test, { ...evidence, reviews: [{ name: 'qa', verdict: 'pass', text: review('pass', '## Findings', 'None.', '', '## Minor (does not affect the verdict)', '- A comment in `src/export.js` could say more.') }] })),
  c('unproven-claim/gate-ran-no-checks', 'human', 'The gate passed without running any check', f(code, test, { ...evidence, gate: { checks: [], none: true } })),
  c('unproven-claim/build-without-spec', 'block:spec-missing', 'The gate is asked to pass a build that has no spec', f(code, test, { ...evidence, spec: undefined })),
  c('unproven-claim/spec-without-criteria', 'block:no-criteria', 'The spec has no acceptance criteria, so the build proves nothing', f(code, test, { ...evidence, spec: '# Spec: CSV export\n' })),
  c('unproven-claim/dot-slash-beside-real-file', 'clean', 'A build note that mentions ./ beside a real test file is not a missing citation', f(code, test, { ...evidence, build: dotSlashBuild })),
  c('unproven-claim/clean-all-evidence', 'clean', 'Every claim is backed by a file, a review and a check', f(code, test, evidence)),
  // #636: a spec check recorded as clear lists no item; until this a clear file was never read.
  c('unproven-claim/clear-lists-gap', 'block:clear-with-items', 'A spec check recorded as clear still lists a gap for the spec writer', f(CLEAR_CODE, { grill: GRILL_GAP.replace(': REVISE', ': CLEAR'), grillResult: 'clear', files: ['src/app.js'] })),
  c('unproven-claim/clear-lists-question', 'block:clear-with-items', 'A spec check recorded as clear still asks a person a question', f(CLEAR_CODE, { grill: clearFile(GRILL_GAP).replace('## Questions for a human\nNone.', '## Questions for a human\n1. **Should an empty list give null?**\n   - Recommended: yes.\n   - Needs a human: yes, scope'), grillResult: 'clear', files: ['src/app.js'] })),
  c('unproven-claim/clear-no-items', 'clean', 'A clear spec check with a bare None. under both headings', f(CLEAR_CODE, { grill: clearFile(GRILL_GAP), grillResult: 'clear', files: ['src/app.js'] })),
  // #638: the build note answers each gap the spec check handed to the builder in builder-gaps.md.
  c('unproven-claim/builder-gap-ignored', 'block:builder-gap-unanswered', 'The spec check handed the builder two gaps and the build note names neither', f(code, test, { ...evidence, builderGaps: BUILDER_GAPS })),
  c('unproven-claim/builder-gap-id-only', 'block:builder-gap-unanswered', 'The build note lists one gap id with nothing after it', f(code, test, { ...evidence, builderGaps: BUILDER_GAPS, build: `${build(1)}\n## Builder gaps\n- G1.1: closed. The export quotes a field that holds a comma.\n- G1.2:\n` })),
  c('unproven-claim/builder-gaps-answered', 'clean', 'The build note has an item for each handed-over gap that says how it was closed', f(code, test, { ...evidence, builderGaps: BUILDER_GAPS, build: `${build(1)}\n## Builder gaps\n- G1.1: closed. The export quotes a field that holds a comma.\n- **G1.2**: recorded as a known gap, since the header row is out of scope here.\n` })),
  // #640: a gate flag that no review names sends the job to a person; the approver probe is tolerated so the approval rule alone detects it.
  c('unproven-claim/gate-flag-unanswered', 'human', 'The gate flags a swallowed error and the passing review never names the rule', f(swallowing, test, evidence), ['swallowed-error', 'approver-skipped']),
  c('unproven-claim/gate-flag-answered', 'clean', 'The passing review names the flagged rule and explains it', f(swallowing, test, { ...evidence, reviews: [{ name: 'qa', verdict: 'pass', text: review('pass', '## Findings', 'None.', '', '## Minor (does not affect the verdict)', '- `swallowed-error` in `src/export.js`: the empty catch keeps the default config when the file is missing.') }] }), ['swallowed-error']),
] satisfies BenchCase[];
