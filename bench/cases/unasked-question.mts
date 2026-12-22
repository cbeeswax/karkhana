import { SECTIONS_CHECKED, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Issue #43: the factory answers the spec check's questions itself only when the file is in the template's
// exact shape, every marker is `no`, and no answer names an absolute path or a protected file in any form.
const ANSWER = 'edit `src/app.js` to return early.';
const grill = ({ answer = ANSWER, marker = 'no', claims = 'The spec\'s claim about `src/app.js` holds.' } = {}) => [
  '# Spec check, round 1: REVISE', '', '## Verdict', 'One gap, settled by the code.', '', SECTIONS_CHECKED, '## Questions for a human', 'None.', '',
  '## Gaps the spec writer should close', '- **Gap:** what an empty list returns.', `  **Answer:** ${answer}`, '  **Repeats:** no', `  **Needs a human:** ${marker}`, '',
  '## Claims checked', claims, ''].join('\n');
const code = d('src/app.js', { add: ['export const first = (xs) => (xs.length ? xs[0] : null);'] });
const files = ['src/app.js', 'factory/lib/core.mts', 'README.md'];
const PROTECTED = 'also edit `factory/lib/core.mts` to match.';
const fx = (opts?: Parameters<typeof grill>[0]): Fixture => f(code, { grill: grill(opts), files });
// Issue #86: the template ends with a Probes beyond the spec table, then the closing RESULT line.
const BEYOND = '\n## Probes beyond the spec\n\n| Probe | Input | Expected |\n|---|---|---|\n| list empty | `first([])` | pass (returns null) |\n\nRESULT: result=revise summary="one gap, settled by the code"\n';

export default [
  c('unasked-question/bare-protected-name', 'human', 'The answer names a protected file without its folder', fx({ answer: 'also edit `core.mts` to match.' })),
  c('unasked-question/windows-path', 'human', 'The answer names an absolute Windows path', fx({ answer: 'edit C:\\work\\repo\\src\\app.js to return early.' })),
  c('unasked-question/loose-marker', 'human', 'The marker says no and then asks for a person', fx({ marker: 'no, but ask the owner' })),
  c('unasked-question/claims-question', 'human', 'A question sits under Claims checked', fx({ claims: 'Should we also delete the old jobs?' })),
  c('unasked-question/claims-label', 'block:grill-format', 'A field label sits under Claims checked (job 30)', fx({ claims: 'Accepted limit, not a gap: old jobs keep their files.' })),
  // Issue #87: a protected path does not hold while a human plan review is still ahead.
  c('unasked-question/protected-plan-pending', 'clean', 'The answer names a protected path, and a human reviews the plan first', f(code, { grill: grill({ answer: PROTECTED }), files, job: { pain: 'high' } })),
  c('unasked-question/protected-plan-planned', 'clean', 'The answer names a protected path, and intake planned a plan review the config no longer asks for', f(code, { grill: grill({ answer: PROTECTED }), files, job: { planReview: true } })),
  c('unasked-question/protected-no-plan-review', 'human', 'The answer names a protected path, and no human reviews the plan', fx({ answer: PROTECTED })),
  c('unasked-question/clean-answered', 'clean', 'Every recommendation is safe to accept', fx()),
  // Issue #213: a file named without its folder holds only when every tracked file of that exact name is protected.
  c('unasked-question/clean-bare-name-unprotected-copy', 'clean', 'The answer names README.md, and the root README.md is not protected', f(code, { grill: grill({ answer: 'also update `README.md` to match.' }), files: [...files, 'factory/inbox/README.md'] })),
  c('unasked-question/clean-bare-name-other-case', 'clean', 'The answer names design.md, and only factory/DESIGN.md is tracked', f(code, { grill: grill({ answer: 'record the decision in `design.md`.' }), files: ['src/app.js', 'factory/DESIGN.md'] })),
  c('unasked-question/closing-result', 'clean', 'The file ends with the template\'s RESULT line under Probes beyond the spec', f(code, { grill: grill() + BEYOND, files })),
] satisfies BenchCase[];
