// The build note answers each gap the spec check handed to the builder (#638): builderGapIds, unansweredBuilderGaps
// and checkBuildNote's use of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  builderGapIds,
  checkBuildNote,
  parseGrill,
  renderBuilderGaps,
  unansweredBuilderGaps,
} from '../factory/lib/core.mts';

const GRILL = '# Spec check, round 2: REVISE\n\n## Questions for a human\nNone.\n\n## Gaps the spec writer should close\n'
  + '- **Gap:** a field that holds a comma.\n  **Answer:** quote it.\n  **Needs a human:** no\n  **Builder can close:** yes\n'
  + '- **Gap:** whether a header row is written.\n  **Answer:** no header.\n  **Needs a human:** no\n  **Builder can close:** yes\n';
const GAPS = renderBuilderGaps(parseGrill(GRILL), 2);
const rules = (note: unknown, ...other: unknown[]): string[] => unansweredBuilderGaps({ gaps: other.length ? other[0] : GAPS, note, file: 'build-1.md' }).map((p) => p.message.replace(/^build-1\.md does not answer (G\d+\.\d+),.*$/s, '$1'));

test('builderGapIds reads the ids renderBuilderGaps writes, each once, and none from a code block (#638)', () => {
  assert.deepEqual(builderGapIds(GAPS), ['G2.1', 'G2.2']);
  assert.deepEqual(builderGapIds(`${GAPS}\n## G2.1\n\n\`\`\`\n## G9.9\n\`\`\`\n## G2.10 \n## G2.3 and more\n### G2.4\n`), ['G2.1', 'G2.2', 'G2.10']);
  for (const gaps of [null, undefined, 7, {}, '', '# Gaps the builder closes\n']) assert.deepEqual(builderGapIds(gaps), []);
});

test('a gap is answered by a list item that opens with its id and says how in ten letters or more (#638)', () => {
  assert.deepEqual(rules('## Builder gaps\n- G2.1: closed. The export quotes such a field.\n- G2.2: recorded as a known gap, out of scope.\n'), []);
  assert.deepEqual(rules('* **G2.1**: closed as recommended in the export.\n  - `G2.2` left as a known gap for now.\n'), []);
  assert.deepEqual(rules('- G2.1: closed. The export quotes such a field.\n'), ['G2.2']);
  assert.deepEqual(rules(''), ['G2.1', 'G2.2']);
  assert.deepEqual(rules(null), ['G2.1', 'G2.2']);
});

test('an id alone, in prose, in a code block, or with too little after it is not an answer (#638)', () => {
  const ok = '- G2.2: closed in the export, no header row.\n';
  for (const [name, line] of [
    ['bare id', '- G2.1:\n'], ['nine letters', '- G2.1: all closed.\n'], ['prose', 'G2.1 was closed in the export module.\n'],
    ['mid-item', '- Closed G2.1 in the export module.\n'], ['fenced', '```\n- G2.1: closed. The export quotes such a field.\n```\n'],
    ['another id', '- G2.10: closed. The export quotes such a field.\n'], ['a range', '- G2.1 to G2.2\n'],
  ] as const) assert.deepEqual(rules(ok + line), ['G2.1'], name);
  assert.deepEqual(rules(`${ok}- G2.1: all closed.\n`), ['G2.1'], 'nine letters is too few');
  assert.deepEqual(rules(`${ok}- G2.1: all closed x\n`), [], 'ten letters is enough');
});

test('no builder-gaps.md, or one that names no gap, asks nothing of the note; nothing given makes it throw (#638)', () => {
  for (const gaps of [null, undefined, '', '# Gaps the builder closes\n', 7]) assert.deepEqual(rules('', gaps), []);
  for (const arg of [null, undefined, 'x', [], 7]) assert.deepEqual(unansweredBuilderGaps(arg), []);
  assert.deepEqual(unansweredBuilderGaps({ get gaps(): string { throw new Error('no'); } }), []);
  assert.match(unansweredBuilderGaps({ gaps: GAPS, note: '' })[0]?.message ?? '', /^the build note does not answer G2\.1, a gap builder-gaps\.md handed to the builder\. Add a list item that opens with the id/);
});

test('checkBuildNote fails a note that leaves a handed-over gap unanswered, and passes the same note with no gaps file (#638)', () => {
  const spec = '# Spec\n\n## Acceptance criteria\n- [ ] AC1: exports rows as CSV.\n';
  const note = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `test/export.test.js` ("exports csv").\n';
  const input = { spec, note, files: ['test/export.test.js'], round: 1 };
  const rulesOf = (more: object): string[] => checkBuildNote({ ...input, ...more }).problems.map((p) => p.rule).filter((r) => r === 'builder-gap-unanswered');
  assert.deepEqual(rulesOf({}), []);
  assert.deepEqual(rulesOf({ gaps: null }), []);
  assert.deepEqual(rulesOf({ gaps: GAPS }), ['builder-gap-unanswered', 'builder-gap-unanswered']);
  assert.deepEqual(rulesOf({ gaps: GAPS, note: `${note}\n## Builder gaps\n- G2.1: closed. The export quotes such a field.\n- G2.2: recorded as a known gap, out of scope.\n` }), []);
});
