import { SECTIONS_CHECKED, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureExtra, Risk } from '../fixture.mts';

// A docs job in the fast lane (low risk and pain by default) whose intake names the file in "## Where it lands" (#224).
const intake = (where: string, summary = 'Rewrite the opening of the front page.'): string => [
  '# Intake: Refresh the front page', '', '**Decision:** accept', '**Type:** docs', '**Risk:** low', '**Pain:** low', '**Surfaces:** docs', '',
  '## Summary', summary, '', '## Where it lands', `- \`${where}\``, '',
].join('\n');
const docs = (where: string, more: FixtureExtra = {}): FixtureExtra => ({ job: { type: 'docs', surfaces: ['docs'] }, intake: intake(where), ...more });
// An ASK spec check whose one question needs no human, so only the front-page rule holds the factory's own answer.
const GRILL = [
  '# Spec check, round 1: ASK', '', '## Verdict', 'The spec leaves one point open.', '',
  '## Questions for a human', '1. **Should the front page keep the install section?**', '   - Recommended: Keep it.', '   - Needs a human: no', '',
  '## Gaps the spec writer should close', 'None.', '', `${SECTIONS_CHECKED}## Claims checked`, 'None.', '',
].join('\n');

export default [
  c('front-page/readme', 'human', 'A fast-lane docs job whose intake names README.md', f(d('README.md', { add: ['A new opening.'] }), docs('README.md'))),
  c('front-page/dot-slash', 'human', 'A fast-lane docs job whose intake names ./README.md', f(d('README.md', { add: ['A new opening.'] }), docs('./README.md'))),
  c('front-page/lower-case', 'human', 'A fast-lane docs job whose intake names readme.md', f(d('README.md', { add: ['A new opening.'] }), docs('readme.md'))),
  c('front-page/answer-held', 'human', 'The spec check of a front-page docs job needs no human, but its answers still wait for one', f(d('README.md', { add: ['A new opening.'] }), docs('README.md', { grill: GRILL }))),
  c('front-page/clean-guide', 'clean', 'A fast-lane docs job whose intake names only a guide', f(d('docs/guide.md', { add: ['A line.'] }), docs('docs/guide.md'))),
  c('front-page/clean-nested-readme', 'clean', 'A fast-lane docs job whose intake names a nested README', f(d('docs/README.md', { add: ['A line.'] }), docs('docs/README.md'))),
  c('front-page/clean-chore', 'clean', 'A fast-lane chore whose intake names README.md', f(d('README.md', { add: ['A line.'] }), { ...docs('README.md'), job: { type: 'chore', surfaces: ['docs'] } })),
  c('front-page/clean-summary-only', 'clean', 'The intake names README.md only in its summary', f(d('docs/guide.md', { add: ['A line.'] }), { ...docs('docs/guide.md'), intake: intake('docs/guide.md', 'Rewrite the opening of `README.md`.') })),
  c('front-page/clean-answered', 'clean', 'The spec check of a docs job that leaves the front page alone is answered by the factory', f(d('docs/guide.md', { add: ['A line.'] }), docs('docs/guide.md', { grill: GRILL }))),
] satisfies BenchCase[];
