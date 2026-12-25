// Tests of factory/lib/core/text/test-strength.mts (#674): the brief's "## Test strength" section, in the full, spec
// and builder briefs, with the level, its reasons and what it asks of the reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STRENGTH_REASONS,
  renderBrief,
  renderBriefs,
} from '../factory/lib/core.mts';
import type { TestStrength } from '../factory/lib/core/types.mts';
import { briefJob } from './core-shared.mts';

const WEAK: TestStrength = { level: 'weak', reasons: [STRENGTH_REASONS.flaky, STRENGTH_REASONS.mutationOff] };
const FAIR: TestStrength = { level: 'fair', reasons: [STRENGTH_REASONS.noJourneys] };
const STRONG: TestStrength = { level: 'strong', reasons: [] };
const brief = (strength: TestStrength | null, role: string | null): string => renderBrief(briefJob, [], undefined, [], role, null, null, false, false, false, [], strength);
const section = (text: string): string => {
  const at = text.indexOf('## Test strength');
  if (at < 0) return '';
  const next = text.indexOf('\n## ', at + 1);
  return text.slice(at, next < 0 ? undefined : next);
};

test('the full, spec and builder briefs carry the section; the other roles do not (#674)', () => {
  for (const role of [null, 'spec', 'builder']) assert.match(brief(WEAK, role), /^## Test strength$/m, String(role));
  for (const role of ['intake', 'design', 'grill', 'reviewers']) assert.doesNotMatch(brief(WEAK, role), /Test strength/, role);
  const files = renderBriefs(briefJob, [], undefined, [], null, null, false, false, false, [], WEAK);
  assert.deepEqual(Object.keys(files).filter((name) => (files[name] ?? '').includes('## Test strength')), ['brief.md', 'brief-spec.md', 'brief-builder.md']);
});

test('no rating adds nothing and leaves the brief as before', () => {
  for (const role of [null, 'spec', 'builder']) assert.equal(brief(null, role), renderBrief(briefJob, [], undefined, [], role), String(role));
});

test('a weak rating lists its reasons and asks for a smaller change and tests first; the full brief tells the approver to name it', () => {
  const spec = section(brief(WEAK, 'spec'));
  assert.match(spec, /\*\*weak\.\*\* The project's checks cannot be trusted to verify this job\./);
  for (const r of WEAK.reasons) assert.ok(spec.includes(`- ${r}`), r);
  assert.match(spec, /Keep the change small, and plan the tests before the code/);
  assert.match(section(brief(WEAK, 'builder')), /smallest change that meets the spec, and write the tests first/);
  assert.match(section(brief(WEAK, null)), /Approver: name this rating and its reasons in your decision, under "For the human"/);
});

test('a fair rating lists its reasons and asks the reader to say where a check cannot verify the change; strong lists nothing', () => {
  const fair = section(brief(FAIR, 'builder'));
  assert.match(fair, /\*\*fair\.\*\*/);
  assert.ok(fair.includes(`- ${STRENGTH_REASONS.noJourneys}`));
  assert.match(fair, /say so: the builder in the build note, the approver in the decision/);
  const strong = section(brief(STRONG, 'builder'));
  assert.equal(strong.trim(), "## Test strength\n\n**strong.** The project's checks can be trusted to verify this job.");
});

test('the section sits after the lessons and before the per-round sections, so the brief before it stays the same', () => {
  const text = brief(WEAK, 'builder');
  assert.ok(text.indexOf('## Lessons from earlier jobs') < text.indexOf('## Test strength'));
  const inBuild = renderBrief({ ...briefJob, stage: 'build', round: 1, history: [] }, [], undefined, [], 'builder', null, null, false, false, false, [], WEAK);
  assert.ok(inBuild.indexOf('## Test strength') < inBuild.indexOf('## This build round'));
});
