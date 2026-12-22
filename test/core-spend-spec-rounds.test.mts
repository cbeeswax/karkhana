// Tests of spec-check records and the gaps per spec round, in factory/lib/core/spend/spec-rounds.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gapsPerSpecRound,
  specCheckRecord,
} from '../factory/lib/core.mts';


const SCK_AT = '2026-12-10T00:00:00.000Z';
const SCK_G = { items: [{ section: 'question', n: 1 }, { section: 'gap', n: 1 }, { section: 'gap', n: 2 }] };
const sckRecord = (round: number, result: string, questions: number, gaps: number, reopened: number): Record<string, unknown> => ({ round, result, questions, gaps, reopened, at: SCK_AT });
const throwingGetter = (): never => { throw new Error('x'); };
// Each row: the argument to specCheckRecord and the record it should give.
const SCK_RECORD_ROWS: [unknown, unknown][] = [
  [null, null],
  [[null], null],
  [{}, null],
  [{ round: 1, result: 'clear', grill: SCK_G, open: ['G1.1'], at: SCK_AT }, sckRecord(1, 'clear', 0, 0, 0)],
  [{ round: 2, result: 'revise', grill: SCK_G, open: ['G1.1'], at: SCK_AT }, sckRecord(2, 'revise', 1, 2, 1)],
  [{ round: 2, result: 'ask', grill: null, open: null, at: SCK_AT }, sckRecord(2, 'ask', 0, 0, 0)],
  [{ round: 1, result: 'revise', grill: { items: [null, 'x', { section: 'other' }, { section: 'gap' }] }, open: [null, 'G1.1', 7], at: SCK_AT }, sckRecord(1, 'revise', 0, 1, 1)],
  ...[{ round: 0 }, { round: 1.5 }, { result: 'CLEAR' }, { at: null }].map((change): [unknown, unknown] => [{ round: 2, result: 'revise', grill: SCK_G, open: ['G1.1'], at: SCK_AT, ...change }, null]),
  [{ round: 2, result: 'revise', grill: { get items() { return throwingGetter(); } }, open: [], at: SCK_AT }, null],
  [{ round: 2, result: 'revise', grill: SCK_G, get open() { return throwingGetter(); }, at: SCK_AT }, null],
  [{ get round() { return throwingGetter(); }, result: 'revise', grill: SCK_G, open: [], at: SCK_AT }, null],
  [{ round: 1, result: 'clear', grill: { get items() { return throwingGetter(); } }, open: [], at: SCK_AT }, sckRecord(1, 'clear', 0, 0, 0)],
];

test('specCheckRecord: the record of one accepted spec check, or null, and never a throw (E9.12 AC7)', () => {
  for (const [i, [arg, want]] of SCK_RECORD_ROWS.entries()) {
    const got = specCheckRecord(arg);
    assert.deepEqual(got, want, `row ${i}`);
    if (got) assert.deepEqual(Object.keys(got), ['round', 'result', 'questions', 'gaps', 'reopened', 'at']);
  }
});

test('gapsPerSpecRound: found and new items per spec round, pooled over jobs, and never a throw (E9.12 AC9)', () => {
  const rec = (round: number, questions: number, gaps: number, reopened: number, result: string = 'revise'): Record<string, unknown> => sckRecord(round, result, questions, gaps, reopened);
  const first = { specCheckRounds: [rec(1, 1, 3, 0), rec(2, 0, 2, 1), rec(3, 0, 0, 0, 'clear')] };
  const jobs = [first, { specCheckRounds: [rec(1, 0, 1, 0), rec(2, 0, 1, 2)] }, { specCheckRounds: [] }, {}, { specCheckRounds: 'x' }, { specCheckRounds: null }, null,
    { specCheckRounds: [null, rec(0, 1, 1, 0), rec(1, -1, 0, 0), rec(1, 1, 1, 0, 'maybe'), { round: 1, result: 'clear', questions: 0, gaps: 0 }] }];
  assert.deepEqual(gapsPerSpecRound(jobs), { jobs: 2, rounds: 5, byRound: [
    { round: 1, rounds: 2, found: 5, newFound: 5, meanFound: 2.5, meanNewFound: 2.5 },
    { round: 2, rounds: 2, found: 3, newFound: 1, meanFound: 1.5, meanNewFound: 0.5 },
    { round: 3, rounds: 1, found: 0, newFound: 0, meanFound: 0, meanNewFound: 0 },
  ] });
  const none = { jobs: 0, rounds: 0, byRound: [] };
  for (const arg of [null, [null], [], 'x', [{ get specCheckRounds() { return throwingGetter(); } }, first]]) assert.deepEqual(gapsPerSpecRound(arg), none, String(arg));
  const max = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(gapsPerSpecRound([{ specCheckRounds: [rec(max, 0, 1, 0)] }]).byRound.map((e) => e.round), [max]);
  assert.deepEqual(gapsPerSpecRound([{ specCheckRounds: [rec(max + 1, 0, 1, 0)] }]), none);
});

test('specCheckRecord round-trips through gapsPerSpecRound (E9.12 AC10)', () => {
  for (const record of SCK_RECORD_ROWS.map(([arg]) => specCheckRecord(arg)).filter((r) => r !== null)) {
    const { rounds, byRound } = gapsPerSpecRound([{ specCheckRounds: [record] }]);
    assert.deepEqual([rounds, byRound.length, byRound[0]?.round, byRound[0]?.found], [1, 1, record.round, record.questions + record.gaps], JSON.stringify(record));
  }
});
