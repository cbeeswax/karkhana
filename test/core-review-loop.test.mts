// Tests of factory/lib/core/review-loop.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideLoopStall,
  renderLoopStall,
  reviewRange,
  roundReviewers,
} from '../factory/lib/core.mts';
import {
  A,
  B,
  entry,
} from './core-shared.mts';


test('round reviewers: the recorded panel, in intake order, never empty', () => {
  const reviewers = [{ name: 'code', model: 'm' }, { name: 'qa', model: 'm' }];
  assert.deepEqual(roundReviewers({ round: 2, reviewers }), reviewers);
  assert.deepEqual(roundReviewers({ round: 2, reviewers, panels: { 2: { reviewers: ['qa', 'code'] } } }), reviewers);
  assert.deepEqual(roundReviewers({ round: 2, reviewers, panels: { 2: { reviewers: ['code'] } } }), [reviewers[0]]);
  assert.deepEqual(roundReviewers({ round: 2, reviewers, panels: { 1: { reviewers: ['code'] } } }), reviewers);
  assert.deepEqual(roundReviewers({ round: 2, reviewers, panels: { 2: { reviewers: ['nobody'] } } }), reviewers);
  assert.deepEqual(roundReviewers({ round: 2, reviewers, panels: { 2: { reviewers: [] } } }), reviewers);
  assert.deepEqual(roundReviewers({ round: 3, reviewers, panels: { 2: { reviewers: ['code'] } } }, 2), [reviewers[0]]);
});

test('reviewRange: a printed range only for a well-formed delta record', () => {
  const ranges = (entry: unknown) => ({ code: entry });
  assert.equal(reviewRange(ranges({ rule: 'delta', from: A, to: B }), 'code'), `${A}..${B}`);
  for (const [label, r] of [
    ['reviewer no ranges recorded', undefined],
    ['missing entry', {}],
    ['commit edited', ranges({ rule: 'delta', from: 'HEAD~1', to: B })],
    ['commit option in stored range', ranges({ rule: 'delta', from: '--output=x', to: B })],
    ['commit empty stored range', ranges({ rule: 'delta', from: B, to: B })],
    ['commit rule case', ranges({ rule: 'Delta', from: A, to: B })],
    ['whole-diff rule', ranges({ rule: 'first-review', from: null, to: B })],
    ['to not a sha', ranges({ rule: 'delta', from: A, to: 'HEAD' })],
    ['commit inherited stored range', Object.create({ code: { rule: 'delta', from: A, to: B } })],
    ['entry null', ranges(null)],
  ]) assert.equal(reviewRange(r, 'code'), null, label);
  assert.equal(reviewRange(ranges({ rule: 'delta', from: A, to: B }), 'qa'), null);
});

test('decideLoopStall compares the current round with the last record only (#151, AC5)', () => {
  const last = { round: 1, checked: 'a'.repeat(16), failure: 'b'.repeat(16), repeated: [] };
  const cur = (over: Record<string, unknown>) => ({ round: 2, checked: 'c'.repeat(16), failure: 'd'.repeat(16), repeated: [], ...over });
  const none = { stall: false, rules: [] };
  for (const previous of [undefined, null, {}, 'x', [], [null]]) assert.deepEqual(decideLoopStall(previous, cur({ repeated: ['gap 1'] })), none, JSON.stringify(previous));
  for (const current of [null, undefined, [], 'x']) assert.deepEqual(decideLoopStall([last], current), none, JSON.stringify(current));
  assert.deepEqual(decideLoopStall([last], cur({})), none);
  assert.deepEqual(decideLoopStall([last], cur({ repeated: ['gap 1'] })), { stall: true, rules: ['repeated'] });
  assert.deepEqual(decideLoopStall([last], cur({ checked: last.checked })), { stall: true, rules: ['unchanged'] });
  assert.deepEqual(decideLoopStall([last], cur({ failure: last.failure })), { stall: true, rules: ['same-failure'] });
  assert.deepEqual(decideLoopStall([last], { ...last, round: 2, repeated: ['gap 1'] }), { stall: true, rules: ['repeated', 'unchanged', 'same-failure'] });
  const rows: [string, unknown, unknown][] = [
    ['checked both null', [{ ...last, checked: null }], cur({ checked: null })],
    ['checked both empty', [{ ...last, checked: '' }], cur({ checked: '' })],
    ['failure both empty', [{ ...last, failure: '' }], cur({ failure: '' })],
    ['failure a number', [{ ...last, failure: 7 }], cur({ failure: 7 })],
    ['repeated not an array', [last], cur({ repeated: 'gap 1' })],
    ['repeated an empty label', [last], cur({ repeated: [''] })],
    ['only an earlier record equal', [last, { ...last, checked: 'e'.repeat(16), failure: 'f'.repeat(16) }], cur({ checked: last.checked, failure: last.failure })],
  ];
  for (const [label, previous, current] of rows) assert.deepEqual(decideLoopStall(previous, current), none, label);
});

test('renderLoopStall says what keeps failing with code-made words only (#151, AC6, AC19)', () => {
  const spec = (over: Record<string, unknown>) => ({ round: 2, checked: 'a'.repeat(16), failure: '', repeated: [], ...over });
  const one = { round: 1 };
  assert.equal(renderLoopStall('spec', spec({ repeated: ['G1.1'] }), one, ['repeated'], ['grill-2.md']),
    'The spec check in round 2 found the same problems as round 1, so the spec is not converging: G1.1 is not closed. See grill-2.md.');
  assert.equal(renderLoopStall('spec', spec({}), one, ['unchanged', 'same-failure'], ['grill-2.md']),
    'The spec check in round 2 found the same problems as round 1, so the spec is not converging: spec.md did not change since round 1; the Boundary probes fail the same way as in round 1. See grill-2.md.');
  const review = { round: 3, checked: `abc1234${'f'.repeat(33)}`, failure: '', repeated: ['code finding 1', 'security finding 2'], failed: ['code', 'security'] };
  assert.equal(renderLoopStall('review', review, { round: 2 }, ['repeated', 'unchanged'], ['review-3-code.md', 'review-3-security.md']),
    'Review round 3 failed the same way as round 2, so the rework is not converging: code finding 1 and security finding 2 are marked as not fixed; the reviewers saw the same commit (abc1234) as in round 2. See review-3-code.md, review-3-security.md.');
  const labels = (list: string[]) => renderLoopStall('spec', spec({ repeated: list }), one, ['repeated'], []);
  assert.match(labels(['G1.1', 'G1.2', 'Q1.1']), /: G1\.1, G1\.2 and Q1\.1 are not closed\.$/);
  assert.match(labels(['a', 'b', 'c', 'd', 'e', 'f', 'g']), /: a, b, c, d, e and 2 more are not closed\.$/);
  assert.match(labels(['code\nfinding 1']), /: code finding 1 is not closed/);
  assert.match(renderLoopStall('review', review, { round: 2 }, ['repeated'], []), /security finding 2 are marked as not fixed\.$/, 'the review clause is unchanged');
  assert.match(renderLoopStall('review', { ...review, checked: 'C:\\work\\x.js' }, { round: 2 }, ['unchanged'], []), /same commit \(unknown\)/);
  assert.match(renderLoopStall('spec', spec({}), one, ['unchanged', 'nonsense'], ['../x.md', 'C:/x.md', 'grill-2.md']), /since round 1\. See grill-2\.md\.$/);
  assert.match(renderLoopStall('spec', spec({}), one, ['unchanged'], ['../x.md']), /since round 1\.$/);
  assert.equal(renderLoopStall('spec', null, null, 'repeated', 'grill-2.md'), 'The spec check in round ? found the same problems as round ?, so the spec is not converging: .');
  assert.doesNotThrow(() => renderLoopStall(undefined, { repeated: [null, 3] }, undefined, ['repeated'], [null]));
});

test('decideLoopStall: reworded needs equal substance, different spec text and the same probe result (#246 AC7)', () => {
  const last = { round: 1, checked: 'a'.repeat(16), substance: 's'.repeat(16), failure: '', repeated: [] };
  const b = 'b'.repeat(16);
  const cur = (over: Record<string, unknown>) => ({ round: 2, checked: 'c'.repeat(16), substance: 's'.repeat(16), failure: '', repeated: [], ...over });
  assert.deepEqual(decideLoopStall([last], cur({})), { stall: true, rules: ['reworded'] });
  assert.deepEqual(decideLoopStall([last], cur({ checked: last.checked })), { stall: true, rules: ['unchanged'] });
  assert.deepEqual(decideLoopStall([last], cur({ repeated: ['gap 1'] })), { stall: true, rules: ['repeated', 'reworded'] });
  assert.deepEqual(decideLoopStall([{ ...last, failure: b }], cur({ repeated: ['gap 1'], failure: b })), { stall: true, rules: ['repeated', 'reworded', 'same-failure'] });
  const quiet = [
    [[], cur({})],
    [undefined, cur({})],
    [[{ ...last, failure: b }], cur({ failure: 'd'.repeat(16) })],
    [[last], cur({ failure: 'd'.repeat(16) })],
    [[{ ...last, failure: b }], cur({})],
    [[{ ...last, failure: 7 }], cur({ failure: 7 })],
    [[last], cur({ failure: undefined })],
    [[(({ substance, ...rest }) => rest)(last)], cur({})],
    ...[undefined, null, '', 7].map((substance) => [[{ ...last, substance }], cur({})]),
    [[last], cur({ substance: null })],
    [[last], cur({ substance: 't'.repeat(16) })],
    [[{ ...last, checked: null }], cur({ checked: null })],
    [[last], cur({ checked: null })],
    [[last, { ...last, substance: 'u'.repeat(16) }], cur({})],
  ];
  for (const [previous, current] of quiet) assert.deepEqual(decideLoopStall(previous, current), { stall: false, rules: [] }, JSON.stringify([previous, current]));
});

test('renderLoopStall names a reworded spec in the spec loop only (#246 AC8)', () => {
  const lead = 'The spec check in round 2 found the same problems as round 1, so the spec is not converging: ';
  assert.equal(renderLoopStall('spec', { round: 2 }, { round: 1 }, ['reworded'], ['grill-2.md']), `${lead}spec.md changed only in wording since round 1. See grill-2.md.`);
  assert.equal(renderLoopStall('spec', { round: 2 }, { round: 1 }, ['unchanged', 'reworded'], ['grill-2.md']),
    `${lead}spec.md did not change since round 1; spec.md changed only in wording since round 1. See grill-2.md.`);
  assert.equal(renderLoopStall('review', { round: 2 }, { round: 1 }, ['reworded'], []), 'Review round 2 failed the same way as round 1, so the rework is not converging: .');
});
