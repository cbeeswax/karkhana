// grill-<n>.md as the factory reads it (factory/lib/core/grill-file.mts): the readers that moved there out of grill
// (#551), each read on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRILL_TITLE, MARKS, grillFormatProblems, grillItemId, markerValue, parseGrill, repeatsValue } from '../factory/lib/core/grill-file.mts';
import { SCOPE_ERROR, SCOPE_RULES } from '../factory/lib/core/spec-scope.mts';

test('repeatsValue and markerValue: what a Repeats: marker says', () => {
  assert.equal(markerValue('**  yes, again '), 'yes, again');
  assert.equal(repeatsValue(['no', 'yes it does']), true);
  assert.equal(repeatsValue(['no.', 'No']), false);
  assert.equal(repeatsValue(['no', 'maybe']), null);
  assert.equal(repeatsValue([]), null);
});

test('grillItemId: Q or G, the round and the item, or null', () => {
  assert.equal(grillItemId({ round: 2, section: 'question', n: 3 }), 'Q2.3');
  assert.equal(grillItemId({ round: 1, section: 'gap', n: 1 }), 'G1.1');
  for (const item of [null, [], { round: 0, section: 'gap', n: 1 }, { round: 1, section: 'other', n: 1 }, { round: 1, section: 'gap', n: 1.5 }]) assert.equal(grillItemId(item), null);
});

test('parseGrill and grillFormatProblems: a well-formed file reads clean, a broken one says why', () => {
  const ok = parseGrill('# Spec check, round 1: ASK\n## Verdict\nASK\n## Questions for a human\n- Which port? **Recommended:** 8080 **Needs a human:** no\n## Gaps the spec writer should close\nNone.\n');
  assert.deepEqual(ok.sections, { question: 1, gap: 1 });
  assert.equal(ok.items.length, 1);
  assert.deepEqual([ok.items[0]?.section, ok.items[0]?.n, ok.items[0]?.recommendation, ok.items[0]?.needsHuman, ok.items[0]?.subject], ['question', 1, '8080', false, 'Which port?']);
  assert.deepEqual(grillFormatProblems(ok), []);
  // The stray line and the fence that opens are both unclaimed.
  const bad = parseGrill('## Questions for a human\nstray text\n```\n');
  assert.deepEqual(grillFormatProblems(bad), [
    'the spec check file has no "## Gaps the spec writer should close" section',
    'the spec check file has 2 line(s) in its questions or gaps that are not part of an item or a bare "None."',
    'the spec check file has a code fence that never closes',
  ]);
  assert.equal(grillFormatProblems(null).length, 2);
  assert.equal(parseGrill(undefined).items.length, 0);
  assert.ok(GRILL_TITLE.test('# Spec check, round 12: CLEAR') && !GRILL_TITLE.test('# Spec check, round 0: CLEAR'));
  assert.equal('`a*b_c~`'.replace(MARKS, ''), 'abc');
});

test('SCOPE_RULES and SCOPE_ERROR: the reasons for a full read, in order', () => {
  assert.equal(SCOPE_RULES[0], 'no-snapshot');
  assert.equal(SCOPE_RULES.at(-1), 'error');
  assert.equal(new Set(SCOPE_RULES).size, SCOPE_RULES.length);
  assert.equal(SCOPE_ERROR, 'The factory could not work out what changed.');
});
