// Tests of specSectionDiff and touchedSections, in factory/lib/core/spec/section-diff.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  specSectionDiff,
  touchedSections,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { TouchedSections } from '../factory/lib/core/spec/index.mts';
import {
  AC_CHANGED,
  CASE_CUR,
  CUR_MIX,
  DUP_CUR,
  DUP_PREV,
  FORGED,
  PLAN_AC2,
  PREV_MIX,
  REP_CUR,
  REP_PREV,
  SCOPE_CUR,
  SCOPE_EDGE,
  SCOPE_PREV,
  SUB_CUR,
  SUB_PREV,
  atEndOfNotes,
  changedOf,
  throwingOn,
  withNotes,
} from './core-shared.mts';

test('specSectionDiff: sections, the changed lines and the fraction for the pinned fixtures (#254 AC1)', () => {
  assert.deepEqual(specSectionDiff(SCOPE_PREV, SCOPE_CUR), {
    changed: [AC_CHANGED], fraction: { unmatched: 1, larger: 10 },
    changedLines: ['- [ ] AC2: the widget is red.', '- [ ] AC2: the widget is blue.'], sections: 5, problems: [],
  });
  const same = specSectionDiff(SCOPE_PREV, SCOPE_PREV);
  assert.deepEqual([same.changed, same.fraction], [[], { unmatched: 0, larger: 10 }]);
  const moved = SCOPE_PREV.replace('## Plan\n1. Build it (AC1, AC2).\n\n', '').concat('\n## Plan\n1. Build it (AC1, AC2).\n');
  assert.deepEqual(specSectionDiff(SCOPE_PREV, moved).changed, []);
  const renamed = specSectionDiff(SCOPE_PREV, SCOPE_CUR.replace('## Notes', '## Remarks'));
  assert.deepEqual([renamed.changed, renamed.fraction], [[AC_CHANGED, changedOf('## Remarks', 'added', 2, 0), changedOf('## Notes', 'removed', 0, 2)], { unmatched: 2, larger: 10 }]);
  const closing = specSectionDiff(SCOPE_PREV, SCOPE_CUR.replace('## Plan', '## Plan ##'));
  assert.deepEqual([closing.changed, closing.fraction], [[AC_CHANGED], { unmatched: 2, larger: 10 }]);
  const none = { changed: [], fraction: null, changedLines: [], sections: 0 };
  assert.deepEqual(specSectionDiff('', SCOPE_CUR), { ...none, problems: ['empty-spec'] });
  assert.deepEqual(specSectionDiff(null, SCOPE_CUR), { ...none, problems: ['unreadable'] });
  assert.deepEqual(specSectionDiff(SCOPE_PREV, `${SCOPE_CUR}\n\`\`\`\nopen\n`), { ...none, problems: ['unclosed-fence'] });
  const rep = specSectionDiff(REP_PREV, REP_CUR);
  assert.deepEqual([rep.changed, rep.changedLines, rep.fraction], [[changedOf('## Notes', 'changed', 2, 0)], ['Y AC3.', 'X AC1.'], { unmatched: 2, larger: 12 }]);
  const sub = specSectionDiff(SUB_PREV, SUB_CUR);
  assert.deepEqual([sub.changed, sub.changedLines, sub.fraction], [[changedOf('## AC7 cases > ### Sub', 'added', 2, 0)], ['### Sub', 'One.'], { unmatched: 2, larger: 7 }]);
  assert.deepEqual(specSectionDiff(DUP_PREV, DUP_CUR).problems, ['duplicate-heading']);
  assert.deepEqual(specSectionDiff(SCOPE_PREV, CASE_CUR).problems, ['duplicate-heading']);
  const forged = specSectionDiff(SCOPE_PREV, FORGED);
  assert.deepEqual([forged.problems, forged.changed, forged.fraction], [[], [AC_CHANGED, changedOf('## (before the first heading)', 'added', 2, 0)], { unmatched: 3, larger: 12 }]);
  for (const bad of [undefined, 1, {}, ['x']]) assert.deepEqual(specSectionDiff(SCOPE_PREV, bad).problems, ['unreadable']);
  assert.deepEqual(specSectionDiff(throwingOn('x'), SCOPE_CUR).problems, ['unreadable']);
});

test('specSectionDiff: heading keys are normalised (#254 AC2)', () => {
  const keysOf = (text: string): string[] => specSectionDiff('x\n', `x\n${text}\n`).changed.map((c) => c.key);
  assert.deepEqual(keysOf('##   Goal  \nA.'), ['## Goal']);
  assert.deepEqual(keysOf('##Goal\n#### Goal'), ['(before the first heading)']);
  assert.deepEqual(keysOf('   ## Goal\nA.'), ['## Goal']);
  assert.deepEqual(keysOf('    ## Goal'), ['(before the first heading)']);
  assert.deepEqual(keysOf('## C#\nA.'), ['## C#']);
  assert.deepEqual(keysOf('## ##\nA.'), ['## ']);
  assert.deepEqual(specSectionDiff('x\n', '### Case\nA.\n').changed.map((c) => c.key), ['## (before the first heading) > ### Case', '(before the first heading)']);
  assert.deepEqual(keysOf(`## Go${String.fromCharCode(0x2028)}al\nA.`), ['## Go al']);
});

test('touchedSections: the unchanged sections naming an identifier the change added or changed (#254 AC3)', () => {
  const touchedBy = (prev: string, cur: string): TouchedSections => touchedSections(specSectionDiff(prev, cur), cur);
  assert.deepEqual(touchedBy(SCOPE_PREV, SCOPE_CUR), { touched: [PLAN_AC2], problems: [] });
  assert.deepEqual(touchedBy(SCOPE_PREV, SCOPE_EDGE).touched, [{ key: '## Plan', by: ['ac1', 'ac2'] }]);
  const near = (text: string): string => withNotes(text, 'Mentions AC20 only.');
  assert.deepEqual(touchedBy(near(SCOPE_PREV), near(SCOPE_CUR)).touched, [PLAN_AC2]);
  const lower = (text: string): string => withNotes(text, 'Mentions ac2 only.');
  assert.deepEqual(touchedBy(lower(SCOPE_PREV), lower(SCOPE_CUR)).touched, [PLAN_AC2, { key: '## Notes', by: ['ac2'] }]);
  assert.deepEqual(touchedBy(PREV_MIX, CUR_MIX).touched, [PLAN_AC2, { key: '## Notes', by: ['aa', 'bb', 'cc', 'ee', 'ac2'] }]);
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['| since=max | 0 | pass |'] }, '## Plan\nUses since=max.\n'), { touched: [], problems: [] });
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['| S1 missing | 0 | pass |'] }, '## Plan\nCovers S1.\n'), { touched: [{ key: '## Plan', by: ['s1'] }], problems: [] });
  const dotted = (text: string): string => withNotes(text, 'Mentions factory.lib.core.mts only.');
  const cited = dotted(SCOPE_CUR).replace('is red.', 'is red, see `factory/lib/core.mts`.');
  assert.deepEqual(touchedBy(dotted(SCOPE_PREV), cited).touched, [PLAN_AC2, { key: '## Notes', by: ['factory lib core mts'] }]);
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['`|---|`'] }, '## Plan\n|---|\n'), { touched: [], problems: [] });
  assert.deepEqual(touchedSections(null, SCOPE_CUR), { touched: [], problems: ['error'] });
  for (const diff of [[], { changed: [], changedLines: [1] }, { changed: {}, changedLines: [] }, { changed: [] }, throwingOn('changed')]) {
    assert.deepEqual(touchedSections(diff, SCOPE_CUR), { touched: [], problems: ['error'] });
  }
  assert.deepEqual(touchedSections({ changed: [], changedLines: [] }, null), { touched: [], problems: ['unreadable'] });
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['AC1'] }, DUP_CUR), { touched: [], problems: ['duplicate-heading'] });
  assert.deepEqual(touchedBy(REP_PREV, REP_CUR).touched, [{ key: '## Acceptance criteria', by: ['ac1'] }, { key: '## Plan', by: ['ac1'] }]);
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['Y AC3.', 'X AC1.'] }, '## Plan\nCovers AC1 and AC3.\n'), { touched: [{ key: '## Plan', by: ['ac3', 'ac1'] }], problems: [] });
  assert.deepEqual(touchedBy(SUB_PREV, SUB_CUR), { touched: [], problems: [] });
  assert.deepEqual(touchedSections({ changed: [], changedLines: ['`one two three four five six seven eight nine`'] }, '## Plan\none two three four five six seven eight ten\n').touched, [{ key: '## Plan', by: ['one two three four five six seven eight'] }], 'an identifier keeps its first 8 tokens');
});

test('specSectionDiff and touchedSections run in linear time on hostile specs (#254 AC19)', () => {
  const shapes: Record<string, (size: number) => string> = {
    'a heading of spaces and a line separator': (n) => `## ${' '.repeat(n)}${String.fromCharCode(0x2028)}x`,
    'a heading with a closing run': (n) => `## x${'#'.repeat(n)}y`,
    'many code spans': (n) => '`a` '.repeat(n / 4),
    'backtick runs of distinct lengths with no closer': (n) => {
      const parts: string[] = [];
      for (let k = 1, size = 0; size < n; size += k + 1, k++) parts.push('`'.repeat(k), 'x');
      return parts.join('');
    },
    'many ids': (n) => Array.from({ length: n / 6 }, (_, i) => `AC${i}`).join(' '),
    'many sections': (n) => Array.from({ length: n / 16 }, (_, i) => `## S${i}\nAC${i}.\n`).join('\n'),
  };
  // Each shape goes in Goal, which stays unchanged, and in Notes of the current spec only, so its lines are changed lines.
  // Its headings are renamed in Notes, so no key repeats.
  for (const [name, shape] of Object.entries(shapes)) {
    assertLinear(`#254: ${name}`, (size) => {
      const text = shape(size);
      const inGoal = (spec: string): string => spec.replace('Make the widget.', `Make the widget.\n${text}`);
      const previous = inGoal(SCOPE_PREV);
      const current = atEndOfNotes(inGoal(SCOPE_CUR), `${text.replace(/^## /gm, '## N')}\n`);
      return () => touchedSections(specSectionDiff(previous, current), current);
    });
  }
});
