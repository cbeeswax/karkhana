// Gaps the builder can close cost no spec round (#399): the spec check marks each gap "Builder can close: yes|no", and
// a revise round whose gaps are all builder-closable goes to build with them in builder-gaps.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  afterGrill,
  builderClosable,
  parseGrill,
  renderBuilderGaps,
} from '../factory/lib/core.mts';
import type { Job } from '../factory/lib/core/types.mts';
import { untyped } from './untyped.mts';

// One gap item as the spec check writes it, with its markers.
const gap = (n: number, { human = 'no', builder = 'yes', answer = 'add the missing error message.' }: { human?: string; builder?: string | null; answer?: string } = {}) => [
  `- **Gap:** gap ${n}.`,
  `  **Answer:** ${answer} **Evidence:** conventional default.`,
  `  **Needs a human:** ${human}`,
  ...(builder === null ? [] : [`  **Builder can close:** ${builder}`]),
].join('\n');
const grillText = (gaps: string[], questions = 'None.') => [
  '# Spec check, round 1: REVISE', '', '## Verdict', 'Small gaps.', '',
  '## Questions for a human', questions, '',
  '## Gaps the spec writer should close', ...gaps, '',
  '## Claims checked', 'Nothing to report.', '',
].join('\n');
const JOB: Job = { id: 'J1', specRound: 1, specSignatures: [], history: [], plan: {} };

test('parseGrill reads the Builder can close marker as yes, no or unreadable', () => {
  const read = (builder: string | null) => parseGrill(grillText([gap(1, { builder })])).items[0]?.builderCanClose;
  assert.deepEqual([read('yes'), read('no'), read(null), read('maybe')], [true, false, null, null]);
});

test('builderClosable: only gaps, every one builder-closable, none for a human, nothing that would hold an answer', () => {
  const ok = (text: string, job = JOB) => builderClosable(job, DEFAULT_CONFIG, parseGrill(text), []);
  assert.equal(ok(grillText([gap(1), gap(2)])), true);
  assert.equal(ok(grillText([gap(1), gap(2, { builder: 'no' })])), false, 'one gap changes the design');
  assert.equal(ok(grillText([gap(1, { builder: null })])), false, 'no marker');
  assert.equal(ok(grillText([gap(1, { human: 'yes, scope' })])), false, 'needs a human');
  assert.equal(ok(grillText([gap(1)], '1. **Which?**\n   - Recommended: A\n   - Needs a human: no')), false, 'a question waits for a person');
  assert.equal(ok(grillText([gap(1, { answer: 'edit `C:\\x\\y.mjs`.' })])), false, 'an absolute path holds');
  assert.equal(ok(grillText(['None.'])), false, 'no items');
  // The automatic-answer budget is not spent by this route, so a spent budget does not hold it.
  assert.equal(ok(grillText([gap(1)]), { ...JOB, history: Array<{ note: string }>(9).fill({ note: 'factory accepted the recommended answers' }) }), true);
  assert.equal(builderClosable(JOB, DEFAULT_CONFIG, null), false);
  assert.equal(untyped(builderClosable, null, DEFAULT_CONFIG, { items: [{}] }), false, 'never throws');
});

test('afterGrill sends a builder-closable revise round to build, or to plan review when one is ahead', () => {
  const g = parseGrill(grillText([gap(1)]));
  const next = afterGrill(JOB, 'revise', DEFAULT_CONFIG, g, [], [], '# Spec\n', []);
  assert.deepEqual([next.stage, next.builderGaps, typeof next.record], ['build', true, 'object']);
  const planned = afterGrill({ ...JOB, planReview: true }, 'revise', DEFAULT_CONFIG, g, [], [], '# Spec\n', []);
  assert.deepEqual([planned.stage, planned.waitingFor, planned.builderGaps], ['needs-human', 'plan', true]);
  // A design gap keeps the round with the spec writer.
  const design = afterGrill(JOB, 'revise', DEFAULT_CONFIG, parseGrill(grillText([gap(1, { builder: 'no' })])), [], [], '# Spec\n', []);
  assert.deepEqual([design.stage, design.builderGaps], ['spec', undefined]);
});

test('renderBuilderGaps lists each gap with its id and the spec check text', () => {
  const text = renderBuilderGaps(parseGrill(grillText([gap(1), gap(2)])), 3);
  assert.ok(text.startsWith('# Gaps the builder closes\n\nThe spec check (grill-3.md) found only gaps'), text);
  assert.match(text, /\n## G3\.1\n\n- \*\*Gap:\*\* gap 1\.\n/);
  assert.match(text, /\n## G3\.2\n\n- \*\*Gap:\*\* gap 2\.\n/);
  assert.equal(renderBuilderGaps(null, 1).includes('## G'), false, 'never throws, lists nothing');
});
