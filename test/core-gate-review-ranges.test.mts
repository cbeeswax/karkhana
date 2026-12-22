// Tests of the review ranges, in factory/lib/core/gate/review-ranges.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideReviewRanges,
  lastReviewed,
  reviewRange,
} from '../factory/lib/core.mts';
import {
  A as SHARED_A,
  B as SHARED_B,
  C as SHARED_C,
  MAX,
  ok,
} from './core-shared.mts';
import type { ReviewRange } from '../factory/lib/core/gate/index.mts';
import { defined } from './core-gate-fixtures.mts';

const [A, B, C] = [defined(SHARED_A), defined(SHARED_B), defined(SHARED_C)];

const [A64, B64]: [string, string] = ['a'.repeat(64), 'b'.repeat(64)];
const atRound = (key: string | number, entry: unknown): Record<string, unknown> => ({ [key]: { code: entry } });
const rangeInput = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ reviewers: ['code'], round: 2, gated: B, verdicts: atRound(1, { verdict: 'fail', commit: A }), facts: { [A]: ok }, ...over });
const codeRange = (over: Record<string, unknown>): ReviewRange | undefined => decideReviewRanges(rangeInput(over)).code;

test('decideReviewRanges: each rule and boundary probe', () => {
  const ownProto = (entry: unknown): object => { const m = {}; Object.defineProperty(m, '__proto__', { value: entry, enumerable: true }); return m; };
  const rows: [string, Record<string, unknown>, string][] = [
    ['the defaults (returning reviewer, R1 edge, R2 edge, merges=0)', {}, 'delta'],
    ['first round', { round: 1, verdicts: {} }, 'first-review'],
    ['S1 missing', { gated: undefined }, 'unreadable'],
    ['S1 twice', { gated: `${A}\n${B}` }, 'unreadable'],
    ['S1 stray', { gated: 'HEAD' }, 'unreadable'],
    ['gated upper case', { gated: B.toUpperCase() }, 'unreadable'],
    ['gated short', { gated: B.slice(0, 7) }, 'unreadable'],
    ['gated trailing newline', { gated: `${B}\n` }, 'unreadable'],
    ['gated long hash', { gated: B64, verdicts: atRound(1, { commit: A64 }), facts: { [A64]: ok } }, 'delta'],
    ['gated mixed sha lengths', { gated: B64 }, 'delta'],
    ['S2 missing (reviewer new in round 2)', { verdicts: {} }, 'first-review'],
    ['S2 stray', { verdicts: atRound(1, 'pass') }, 'unrecorded'],
    ['commit absent', { verdicts: atRound(1, { verdict: 'pass' }) }, 'unrecorded'],
    ['commit verdict entry null', { verdicts: atRound(1, null) }, 'unrecorded'],
    ['commit number', { verdicts: atRound(1, { commit: 1 }) }, 'unrecorded'],
    ['commit short', { verdicts: atRound(1, { commit: A.slice(0, 7) }) }, 'unreadable'],
    ['commit with space', { verdicts: atRound(1, { commit: `${A} ` }) }, 'unreadable'],
    ['commit carriage return', { verdicts: atRound(1, { commit: `${A}\r` }) }, 'unreadable'],
    ['commit equals gated', { verdicts: atRound(1, { commit: B }) }, 'unchanged'],
    ['vround=0', { verdicts: atRound(0, { commit: A }) }, 'first-review'],
    ['vround leading zero', { verdicts: atRound('01', { commit: A }) }, 'first-review'],
    ['round key decimal', { verdicts: atRound('1.0', { commit: A }) }, 'first-review'],
    ['round key padded', { verdicts: atRound(' 1', { commit: A }) }, 'first-review'],
    ['vround=max', { round: MAX, verdicts: atRound(MAX - 1, { commit: A }) }, 'delta'],
    ['vround=max+1', { round: MAX, verdicts: atRound('9007199254740992', { commit: A }) }, 'first-review'],
    ['R1 past (the current round is ignored)', { verdicts: atRound(2, { commit: A }) }, 'first-review'],
    ['round=0', { round: 0 }, 'first-review'],
    ['round=max', { round: MAX }, 'delta'],
    ['round=max+1', { round: MAX + 1 }, 'first-review'],
    ['round text', { round: '2' }, 'first-review'],
    ['commit verdicts null', { verdicts: null }, 'first-review'],
    ['commit inherited verdict', { verdicts: { 1: Object.create({ code: { commit: A } }) } }, 'first-review'],
    ['S3 missing (null facts)', { facts: {} }, 'unreadable'],
    ['S3 twice', { facts: { [A]: ok, [C]: { ancestor: false, merges: 0 } } }, 'delta'],
    ['S3 stray', { facts: { [A]: { ancestor: 'true', merges: '0' } } }, 'unreadable'],
    ['merges as text', { facts: { [A]: { ancestor: true, merges: '0' } } }, 'unreadable'],
    ['ancestor facts entry array', { facts: { [A]: [true, 0] } }, 'unreadable'],
    ['ancestor inherited facts', { facts: Object.create({ [A]: ok }) }, 'unreadable'],
    ['ancestor false (non-ancestor fallback)', { facts: { [A]: { ancestor: false, merges: 0 } } }, 'not-ancestor'],
    ['ancestor false with merges', { facts: { [A]: { ancestor: false, merges: 2 } } }, 'not-ancestor'],
    ['ancestor null', { facts: { [A]: { ancestor: null, merges: 0 } } }, 'unreadable'],
    ['R2 past (merge in range)', { facts: { [A]: { ancestor: true, merges: 1 } } }, 'merge-in-range'],
    ['merges=max', { facts: { [A]: { ancestor: true, merges: MAX } } }, 'merge-in-range'],
    ['merges=max+1', { facts: { [A]: { ancestor: true, merges: MAX + 1 } } }, 'unreadable'],
    ['merges negative', { facts: { [A]: { ancestor: true, merges: -1 } } }, 'unreadable'],
    ['merges fraction', { facts: { [A]: { ancestor: true, merges: 0.5 } } }, 'unreadable'],
    ['merges null', { facts: { [A]: { ancestor: true, merges: null } } }, 'unreadable'],
    ['S2 twice (the newest earlier verdict wins)', { round: 3, verdicts: { 1: { code: { commit: C } }, 2: { code: { commit: A } } } }, 'delta'],
    ['commit skipped round (conflict-only round 2 without code)', { round: 3, verdicts: { 1: { code: { commit: A } }, 2: { qa: { commit: C } } } }, 'delta'],
  ];
  for (const [label, over, rule] of rows) {
    const r = codeRange(over);
    assert.equal(r?.rule, rule, label);
    const gated = Object.hasOwn(over, 'gated') ? over.gated : B;
    assert.equal(r?.to, typeof gated === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(gated) ? gated : null, label);
    if (rule !== 'delta') assert.equal(r?.from, null, label);
  }
  assert.deepEqual({ ...codeRange({}) }, { from: A, to: B, rule: 'delta' });
  assert.equal(codeRange({ round: 3, verdicts: { 1: { code: { commit: C } }, 2: { code: { commit: A } } } })?.from, A);
  assert.equal(codeRange({ gated: B64, verdicts: atRound(1, { commit: A64 }), facts: { [A64]: ok } })?.from, A64);

  const names = (over: Record<string, unknown>): string[] => Object.keys(decideReviewRanges(rangeInput(over)));
  assert.deepEqual(names({ reviewers: [] }), [], 'S4 missing');
  assert.deepEqual(names({ reviewers: ['code', 'code'] }), ['code'], 'S4 twice');
  assert.deepEqual(names({ reviewers: 'code' }), [], 'S4 stray');
  assert.deepEqual(names({ reviewers: [null, 5, 'code'] }), ['code'], 'reviewer non-string');
  assert.deepEqual(names({ verdicts: { 1: { code: { commit: A }, qa: { commit: A } } } }), ['code'], 'reviewer not on panel');
  const result = decideReviewRanges(rangeInput({ reviewers: ['constructor'], verdicts: {} }));
  assert.equal(Object.getPrototypeOf(result), null);
  // A reviewer named after an Object.prototype member: a key held as a string, so the types read the map's own entry.
  const constructorKey: string = 'constructor';
  const toStringKey: string = 'toString';
  const protoKey: string = '__proto__';
  assert.deepEqual({ ...result[constructorKey] }, { from: null, to: B, rule: 'first-review' }, 'reviewer constructor');
  assert.equal(decideReviewRanges(rangeInput({ reviewers: ['toString'], verdicts: { 1: { toString: { commit: A } } } }))[toStringKey]?.rule, 'delta', 'reviewer toString');
  const proto = decideReviewRanges(rangeInput({ reviewers: ['__proto__'], verdicts: { 1: ownProto({ commit: A }) } }));
  assert.ok(Object.hasOwn(proto, '__proto__'));
  assert.equal(proto[protoKey]?.rule, 'delta', 'reviewer proto');
});

test('lastReviewed: newest earlier round, across skipped rounds, null-prototype map', () => {
  const verdicts = { 1: { code: { verdict: 'fail', commit: A }, qa: { verdict: 'pass' } }, 2: { code: { verdict: 'pass', commit: B } }, 3: { qa: { commit: C } } };
  const last = lastReviewed(verdicts, ['code', 'qa', 'security', 'qa'], 3);
  assert.equal(Object.getPrototypeOf(last), null);
  assert.deepEqual({ ...last }, { code: { round: 2, commit: B }, qa: { round: 1, commit: null }, security: null });
  assert.deepEqual({ ...lastReviewed(verdicts, ['qa'], 4) }, { qa: { round: 3, commit: C } });
  assert.deepEqual({ ...lastReviewed(verdicts, 'code', 3) }, {});
  assert.deepEqual({ ...lastReviewed(verdicts, ['code'], 2.5) }, { code: null });
});

test('range decisions never throw', () => {
  const odd = [undefined, null, '', 'code', 0, 7, NaN, true, [], ['code'], [null], {}, { code: null }, { 1: null }, { 1: 'x' }, { 1: [] }, Object.create(null), () => {}, Symbol('s')];
  for (const x of odd) {
    assert.doesNotThrow(() => lastReviewed(x, ['code'], 2));
    assert.doesNotThrow(() => lastReviewed({ 1: { code: x } }, x, x));
    assert.doesNotThrow(() => decideReviewRanges(x));
    for (const key of ['reviewers', 'verdicts', 'round', 'gated', 'facts']) assert.doesNotThrow(() => decideReviewRanges(rangeInput({ [key]: x })));
    assert.doesNotThrow(() => decideReviewRanges(rangeInput({ facts: { [A]: x } })));
    assert.doesNotThrow(() => decideReviewRanges(rangeInput({ verdicts: { 1: { code: x } } })));
    assert.doesNotThrow(() => reviewRange(x, 'code'));
    assert.doesNotThrow(() => reviewRange({ code: x }, x));
  }
});
