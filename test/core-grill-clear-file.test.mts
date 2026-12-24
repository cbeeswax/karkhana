// A spec check recorded as clear lists no item (#636): specCheckResultProblems, and decideGrillCheck's use of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectedSloppy,
  specCheckResultProblems,
} from '../factory/lib/core.mts';

const SECTIONS = '## Sections checked\n| Section | Checked | Raised |\n|---|---|---|\n| ## Plan | steps 1 to 4 | none |\n\n';
const GAP = '- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Needs a human:** no\n';
const QUESTION = '1. **Should an empty list give null?**\n   - Recommended: yes.\n   - Needs a human: yes, scope\n';
const file = (questions: string, gaps: string): string => `# Spec check, round 1: CLEAR\n\n## Verdict\nNothing open.\n\n${SECTIONS}## Questions for a human\n${questions}\n## Gaps the spec writer should close\n${gaps}`;
const rules = (text: unknown, ...other: unknown[]): string[] => specCheckResultProblems({ text, file: 'grill-1.md', result: other.length ? other[0] : 'clear' }).map((p) => p.rule);

test('a clear spec check that lists a gap or a question is refused, and one with None. under both headings is not (#636)', () => {
  assert.deepEqual(rules(file('None.\n', 'None.\n')), []);
  assert.deepEqual(rules(file('None.\n', GAP)), ['clear-with-items']);
  assert.deepEqual(rules(file(QUESTION, 'None.\n')), ['clear-with-items']);
  const [both] = specCheckResultProblems({ text: file(QUESTION, GAP + GAP), file: 'grill-3.md', result: 'clear' });
  assert.equal(both?.message, 'grill-3.md is recorded as clear, but it lists 3 items under "## Questions for a human" or "## Gaps the spec writer should close". A clear spec check has none: record revise or ask, or write a bare "None." under each heading.');
  assert.match(specCheckResultProblems({ text: file('None.\n', GAP), result: 'clear' })[0]?.message ?? '', /^the spec check file is recorded as clear, but it lists 1 item under/);
});

test('an item inside a code block is not an item; one inside an HTML comment is read, as parseGrill reads it, and refused (#636)', () => {
  assert.deepEqual(rules(file('None.\n', `None.\n\n\`\`\`markdown\n${GAP}\`\`\`\n`)), []);
  assert.deepEqual(rules(file('None.\n', `None.\n\n<!--\n${GAP}-->\n`)), ['clear-with-items']);
});

test('revise and ask are not read by this check, and nothing it is given makes it throw (#636)', () => {
  for (const result of ['revise', 'ask', 'CLEAR', '', null, undefined, 7]) assert.deepEqual(rules(file('None.\n', GAP), result), [], String(result));
  for (const text of [null, undefined, 7, {}, '']) assert.deepEqual(rules(text), []);
  for (const arg of [null, undefined, 'x', [], 7]) assert.deepEqual(specCheckResultProblems(arg), []);
  const hostile = { get text(): string { throw new Error('no'); }, result: 'clear' };
  assert.deepEqual(specCheckResultProblems(hostile), []);
});

test('the refusal is recorded as sloppy work under the name result (#636)', () => {
  const problems = specCheckResultProblems({ text: file('None.\n', GAP), file: 'grill-1.md', result: 'clear' });
  assert.deepEqual(detectedSloppy('grill', { result: problems }), [{ kind: 'grill-refused', detail: 'result' }]);
  assert.deepEqual(detectedSloppy('grill', { result: [] }), []);
  assert.deepEqual(detectedSloppy('grill', { result: 'clear' }), [], 'a result that is not a list of problems records nothing');
});
