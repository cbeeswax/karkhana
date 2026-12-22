// Tests of overspending: why a job cost more than it should, in factory/lib/core/spend/overspend.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { untyped } from './untyped.mts';
import { dig } from '../factory/lib/core/values.mts';
import type { SpendCause, SpendReport } from '../factory/lib/core/spend/index.mts';
import {
  DEFAULT_CONFIG,
  OVERSPEND,
  OVERSPEND_CAUSES,
  explainSpend,
  sizeBand,
} from '../factory/lib/core.mts';


// ---------------------------------------------------------------- overspending: why a job cost more than it should (#150)

{
const P = DEFAULT_CONFIG.pricing;
// claude-opus-5-5 input costs $4 per million tokens, so 250000 input tokens cost exactly $1.00.
const rec = (stage: string, input: number, run: string): Record<string, unknown> => ({ stage, model: 'claude-opus-5-5', source: 'transcript', input, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, run });
// A job of the fleet: its id, its changed lines (null for none recorded), its usage records and other fields.
type FleetJob = { id: string; usage?: Record<string, unknown>[]; [field: string]: unknown };
const job = (id: string, lines: number | null, usage: Record<string, unknown>[], o: Record<string, unknown> = {}): FleetJob => ({ id, type: 'feature', stage: 'merged', round: 1, specRound: 1, gateFailures: 0, baseRounds: 0,
  verdicts: {}, sloppyWork: [], history: [], lastGate: lines === null ? undefined : { stats: { added: lines, removed: 0 } }, usage, ...o });
const FLEET = [
  job('s1', 100, [rec('build', 250000, 's1')]),
  job('s2', 100, [rec('build', 250000, 's2')]),
  job('s3', 100, [rec('build', 500000, 's3')]),
  job('s4', 100, [rec('build', 500000, 's4')]),
  job('s5', 100, [rec('build', 500000, 's5')]),
  job('l1', 900, [rec('build', 2500000, 'l1')]),
  job('l2', 900, [rec('build', 2500000, 'l2')]),
  job('l3', 900, [rec('build', 2500000, 'l3')]),
  job('l4', 900, [rec('build', 2500000, 'l4')]),
  job('l5', 900, [rec('build', 2500000, 'l5')]),
  job('t1', 100, [rec('spec', 125000, 't1-s'), rec('build', 437500, 't1-b1'), rec('build', 437500, 't1-b2')], {
    specRound: 3, round: 2, verdicts: { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } } },
    sloppyWork: [{ kind: 'spec-repeated', stage: 'spec' }],
    history: [{ stage: 'spec' }, { stage: 'spec' }, { stage: 'build' }, { stage: 'build' }, { stage: 'merged' }] }),
  job('t2', 900, [rec('build', 3500000, 't2')]),
  job('t3', 500, [rec('build', 5000000, 't3')]),
  job('u1', 100, [rec('build', 1250000, 'u1')], { stage: 'build' }),
  job('r1', 100, [rec('build', 750000, 'r1')], { stage: 'rejected' }),
  job('b1', 100, [rec('build', 250000, 'b1')], { type: 'bug' }),
  job('b2', 100, [rec('build', 250000, 'b2')], { type: 'bug' }),
  job('b3', 100, [rec('build', 250000, 'b3')], { type: 'bug' }),
  job('n1', 100, []),
  job('n2', 100, [rec('build', 250000, 'n2'), { stage: 'spec', model: 'opus', tokens: 500, source: 'legacy' }], { type: null }),
  job('n3', 100, [{ ...rec('build', 1000, 'n3'), model: 'claude-haiku-5-5' }]),
  job('n4', 100, [rec('build', 250000, 'n4')], { type: null }),
];
const BRIEFS = { s1: 4000, s2: 4000, s3: 4000, s4: 4000, s5: 4000, t1: 9000 };
const RULES = { factor: 1.5, minGroup: 5, bandEdges: [300, 800] };
const EMPTY_SPEND = { rules: RULES, byJob: {}, judged: 0, notJudged: { 'no-usage': 0, legacy: 0, unpriced: 0 }, noNorm: { 'no-type': 0, 'too-few': 0 }, overspent: [], ranked: [] };
const spend = (jobs: unknown = FLEET, opts: unknown = { briefBytes: BRIEFS }): SpendReport => explainSpend(jobs, P, opts);
const withT1 = (o: Record<string, unknown>): FleetJob[] => FLEET.map((j) => (j.id === 't1' ? { ...j, ...o } : j));
const causeKeys = (v: { causes: readonly SpendCause[] } | undefined): string[] => {
  assert.ok(v);
  return v.causes.map((c) => (c.kind === 'stage' ? `stage:${c.stage}` : c.kind));
};
const UNJUDGED = { group: null, median: null, threshold: null, excess: null, causes: [], triggers: [], finished: true };
const T1_VERDICT = { status: 'overspent', why: null, finished: true, triggers: ['norm'], cost: 4, group: { type: 'feature', band: 'small', fallback: false, jobs: 5 }, median: 2, threshold: 3, excess: 2 };
const pick = (v: unknown, keys: readonly string[]): Record<string, unknown> => Object.fromEntries(keys.map((k) => [k, dig(v, k)]));
const t1Of = (report: SpendReport): Record<string, unknown> => pick(report.byJob.t1, Object.keys(T1_VERDICT));

test('sizeBand puts changed lines in small, medium or large by the edges, and anything that is not a number in unsized (#150 AC1, AC11)', () => {
  for (const n of [0, 300, -5]) assert.equal(sizeBand(n), 'small', String(n));
  for (const n of [301, 800]) assert.equal(sizeBand(n), 'medium', String(n));
  assert.equal(sizeBand(801), 'large');
  for (const n of [null, [null], undefined, NaN, Infinity, '500']) assert.equal(sizeBand(n), 'unsized', String(n));
  assert.equal(sizeBand(500, [100, 200]), 'large');
  for (const edges of [null, [null], [800, 300], [300], ['300', 800], [300, 300], [300, 800, 900]]) assert.equal(sizeBand(500, edges), 'medium', JSON.stringify(edges));
  const throwingEdges = new Proxy([100, 200], { get() { throw new Error('boom'); } });
  for (const args of [[], [null, null], [500, throwingEdges], [Symbol('x')], [{}, {}], [500, Object.create(null)]]) assert.doesNotThrow(() => untyped(sizeBand, ...args));
  assert.equal(sizeBand(500, throwingEdges), 'medium', 'edges that cannot be read are the default edges');
});

test('OVERSPEND and OVERSPEND_CAUSES are the frozen threshold, smallest group, band edges and cause kinds (#150 AC2)', () => {
  assert.deepEqual(OVERSPEND, { factor: 1.5, minGroup: 5, bandEdges: [300, 800] });
  assert.deepEqual(OVERSPEND_CAUSES, ['stage', 'spec-rounds', 'rework-rounds', 'gate-failures', 'fresh-passes', 'sloppy-work', 'brief-size', 'input']);
  for (const v of [OVERSPEND, OVERSPEND.bandEdges, OVERSPEND_CAUSES]) assert.ok(Object.isFrozen(v));
});

test('explainSpend judges no job without fully priced transcript usage, and gives no norm without a type or five merged jobs like it (#150 AC3)', () => {
  const { byJob } = spend();
  const status = (id: string): Record<string, unknown> => pick(byJob[id], ['status', 'why']);
  assert.deepEqual(status('n1'), { status: 'not-judged', why: 'no-usage' });
  assert.deepEqual(status('n2'), { status: 'not-judged', why: 'legacy' }, 'a legacy record is found before a missing type');
  assert.deepEqual(status('n3'), { status: 'not-judged', why: 'unpriced' });
  assert.deepEqual(status('n4'), { status: 'no-norm', why: 'no-type' });
  for (const id of ['n1', 'n2', 'n3', 'n4']) assert.deepEqual(pick(byJob[id], [...Object.keys(UNJUDGED), 'cost']), { ...UNJUDGED, cost: id === 'n4' ? 1 : null }, id);
  for (const id of ['b1', 'b2', 'b3']) {
    assert.deepEqual(pick(byJob[id], ['status', 'why', 'cost', 'group', 'median', 'threshold', 'excess']),
      { status: 'no-norm', why: 'too-few', cost: 1, group: { type: 'bug', band: 'small', fallback: true, jobs: 2 }, median: null, threshold: null, excess: null }, id);
  }
  const missing = job('m1', 100, []);
  delete missing.usage;
  // A usage list holding a null and a number is refused by the fixture's type, so the job is built unchecked.
  const odd = spend([...FLEET, missing, untyped(job, 'm2', 100, [null, 5])]).byJob;
  for (const id of ['m1', 'm2']) assert.deepEqual(pick(odd[id], ['status', 'why']), { status: 'not-judged', why: 'no-usage' }, id);
  // A legacy record holding 0 tokens still keeps the job from being judged.
  const z1 = job('z1', 100, [rec('build', 250000, 'z1'), { stage: 'spec', model: 'opus', tokens: 0, source: 'legacy' }]);
  const withZ1 = spend([...FLEET, z1]);
  assert.deepEqual(pick(withZ1.byJob.z1, ['status', 'why', 'cost']), { status: 'not-judged', why: 'legacy', cost: null });
  assert.equal(withZ1.notJudged.legacy, 2);
});

test('explainSpend judges a job against the merged jobs of its type and size band, not its type alone (#150 AC4)', () => {
  const report = spend();
  assert.deepEqual(t1Of(report), T1_VERDICT);
  assert.deepEqual(pick(report.byJob.t2, ['status', 'cost', 'group', 'median', 'threshold', 'excess', 'causes']),
    { status: 'within', cost: 14, group: { type: 'feature', band: 'large', fallback: false, jobs: 5 }, median: 10, threshold: 15, excess: null, causes: [] });
  for (const id of ['s1', 's2', 's3', 's4', 's5', 'l1', 'l2', 'l3', 'l4', 'l5']) assert.equal(report.byJob[id]?.status, 'within', id);
});

test('explainSpend falls back to the whole type, leaves unfinished and rejected jobs out of the norm, and overspent is strictly above the threshold (#150 AC5)', () => {
  const { byJob } = spend();
  assert.deepEqual(pick(byJob.t3, ['status', 'cost', 'group', 'median', 'threshold', 'excess']),
    { status: 'overspent', cost: 20, group: { type: 'feature', band: 'medium', fallback: true, jobs: 12 }, median: 7, threshold: 10.5, excess: 13 });
  assert.deepEqual([byJob.u1?.status, byJob.u1?.finished, byJob.u1?.cost, byJob.u1?.group?.jobs, byJob.u1?.median, byJob.u1?.excess, causeKeys(byJob.u1)],
    ['overspent', false, 5, 6, 2, 3, ['stage:build', 'input']]);
  assert.deepEqual([byJob.r1?.status, byJob.r1?.cost, byJob.r1?.threshold, byJob.r1?.group?.jobs], ['within', 3, 3, 6]);
  assert.equal(byJob.t1?.group?.jobs, 5);
});

test("explainSpend lists an overspent job's causes, each number beside the group's median (#150 AC6)", () => {
  const causes = [
    { kind: 'stage', stage: 'build', cost: 3.5, norm: 2, excess: 1.5, visits: 2, passes: { first: 1, fresh: 1, continued: 0 } },
    { kind: 'stage', stage: 'spec', cost: 0.5, norm: 0, excess: 0.5, visits: 2, passes: { first: 1, fresh: 0, continued: 0 } },
    { kind: 'spec-rounds', rounds: 3, norm: 1, extra: 2 },
    { kind: 'rework-rounds', rounds: 1, norm: 0, extra: 1, reviewerFails: { code: 1 }, baseRounds: 0, reopenedRule: null },
    { kind: 'fresh-passes', fresh: 1, continued: 0, norm: 0, freshCost: 1.75 },
    { kind: 'sloppy-work', total: 1, norm: 0, byKind: [{ kind: 'spec-repeated', stage: 'spec', count: 1 }] },
    { kind: 'brief-size', bytes: 9000, norm: 4000 },
    { kind: 'input', inputTokens: 1000000, norm: 500000, cacheReadShare: 0, normShare: 0, maxContext: null },
  ];
  assert.deepEqual(spend().byJob.t1?.causes, causes);
  const t1 = FLEET.find((j) => j.id === 't1');
  assert.ok(t1?.usage);
  const usage = t1.usage.map((r) => (r.run === 't1-b2' ? { ...r, slice: { agent: 'a', session: 's', lastContext: 120000 } } : r));
  const edited = spend(withT1({ gateFailures: 2, baseRounds: 1, reopened: { round: 2, rule: 'base-moved' }, usage })).byJob.t1?.causes;
  assert.deepEqual(edited, [
    ...causes.slice(0, 3),
    { ...causes[3], baseRounds: 1, reopenedRule: 'base-moved' },
    { kind: 'gate-failures', failures: 2, norm: 0, extra: 2 },
    ...causes.slice(4, 7),
    { ...causes[7], maxContext: 120000 },
  ]);
});

test('explainSpend orders stage causes by excess and then by name, and counts only spec and build passes as fresh passes (#150 AC7)', () => {
  assert.deepEqual(spend().byJob.t3?.causes, [
    { kind: 'stage', stage: 'build', cost: 20, norm: 6.75, excess: 13.25, visits: 0, passes: { first: 1, fresh: 0, continued: 0 } },
    { kind: 'input', inputTokens: 5000000, norm: 1750000, cacheReadShare: 0, normShare: 0, maxContext: null },
  ]);
  const tie = spend(withT1({ usage: [rec('review', 250000, 't1-r'), rec('review', 0, 't1-r2'), rec('build', 750000, 't1-b')] })).byJob.t1;
  assert.ok(tie);
  assert.equal(tie.cost, 4);
  assert.deepEqual(tie.causes.slice(0, 2), [
    { kind: 'stage', stage: 'build', cost: 3, norm: 2, excess: 1, visits: 2, passes: { first: 1, fresh: 0, continued: 0 } },
    { kind: 'stage', stage: 'review', cost: 1, norm: 0, excess: 1, visits: 0, passes: { first: 1, fresh: 1, continued: 0 } },
  ]);
  assert.ok(!tie.causes.some((c) => c.kind === 'fresh-passes'), 'a second review pass is not a fresh pass');
});

test('explainSpend counts the verdicts, lists the finished overspent jobs and ranks their causes (#150 AC8)', () => {
  const report = spend();
  assert.equal(report.judged, 15);
  assert.deepEqual(report.notJudged, { 'no-usage': 1, legacy: 1, unpriced: 1 });
  assert.deepEqual(report.noNorm, { 'no-type': 1, 'too-few': 3 });
  assert.deepEqual(report.rules, RULES);
  assert.deepEqual(report.overspent, [
    { id: 't3', cost: 20, median: 7, excess: 13, group: { type: 'feature', band: 'medium', fallback: true, jobs: 12 }, causes: ['stage:build', 'input'] },
    { id: 't1', cost: 4, median: 2, excess: 2, group: { type: 'feature', band: 'small', fallback: false, jobs: 5 }, causes: ['stage:build', 'stage:spec', 'spec-rounds', 'rework-rounds', 'fresh-passes', 'sloppy-work', 'brief-size', 'input'] },
  ]);
  assert.deepEqual(report.ranked, [
    { cause: 'input', jobs: 2, excessCost: 15 },
    { cause: 'stage:build', jobs: 2, excessCost: 15 },
    { cause: 'brief-size', jobs: 1, excessCost: 2 },
    { cause: 'fresh-passes', jobs: 1, excessCost: 2 },
    { cause: 'rework-rounds', jobs: 1, excessCost: 2 },
    { cause: 'sloppy-work', jobs: 1, excessCost: 2 },
    { cause: 'spec-rounds', jobs: 1, excessCost: 2 },
    { cause: 'stage:spec', jobs: 1, excessCost: 2 },
  ]);
  assert.deepEqual(spend([]), EMPTY_SPEND);
});

test('explainSpend reads factor, minGroup, edges and briefBytes from opts only when they are usable (#150 AC9)', () => {
  const factor = spend(FLEET, { briefBytes: BRIEFS, factor: 2.5 });
  assert.deepEqual([factor.byJob.t1?.status, factor.byJob.t1?.threshold, factor.byJob.t3?.status, factor.byJob.t3?.threshold, factor.rules.factor], ['within', 5, 'overspent', 17.5, 2.5]);
  const minGroup = spend(FLEET, { briefBytes: BRIEFS, minGroup: 6 }).byJob.t1;
  assert.deepEqual([minGroup?.group, minGroup?.median, minGroup?.status], [{ type: 'feature', band: 'small', fallback: true, jobs: 12 }, 10, 'within']);
  const edges = spend(FLEET, { briefBytes: BRIEFS, edges: [1000, 2000] });
  assert.deepEqual([edges.byJob.t1?.group?.jobs, edges.byJob.t1?.group?.fallback, edges.byJob.t1?.median, edges.rules.bandEdges], [12, false, 10, [1000, 2000]]);
  const bad = [
    ...[0, -1, NaN, Infinity, '2', null].map((v) => ({ factor: v })),
    ...[0, 2.5, -1, '5'].map((v) => ({ minGroup: v })),
    ...[[800, 300], [300], null].map((v) => ({ edges: v })),
  ];
  for (const o of bad) {
    const report = spend(FLEET, { briefBytes: BRIEFS, ...o });
    assert.deepEqual([report.rules, t1Of(report)], [RULES, T1_VERDICT], JSON.stringify(o));
  }
  for (const opts of [null, [], 'x', undefined]) {
    const report = spend(FLEET, opts);
    assert.deepEqual([report.rules, t1Of(report)], [RULES, T1_VERDICT], String(opts));
  }
  for (const briefBytes of [{ t1: -1 }, { t1: '9000' }, { t1: NaN }, { t1: Infinity }, null, [9000], { s1: 4000 }]) {
    assert.ok(!causeKeys(spend(FLEET, { briefBytes }).byJob.t1).includes('brief-size'), JSON.stringify(briefBytes));
  }
});

test('explainSpend never throws, skips an unreadable job or a repeated id, and keeps __proto__ and constructor as ordinary ids (#150 AC10)', () => {
  for (const jobs of [null, [null], 'x', [null, 5, 'a', []]]) assert.deepEqual(untyped(explainSpend, jobs), EMPTY_SPEND, String(jobs));
  const unpriced = explainSpend(FLEET, null, null).byJob;
  assert.deepEqual([unpriced.n1?.why, unpriced.n2?.why], ['no-usage', 'legacy']);
  for (const id of Object.keys(unpriced).filter((k) => k !== 'n1' && k !== 'n2')) assert.deepEqual([unpriced[id]?.status, unpriced[id]?.why], ['not-judged', 'unpriced'], id);
  const unreadable = Object.defineProperty(job('g1', 100, []), 'usage', { get() { throw new Error('boom'); }, enumerable: true });
  assert.deepEqual(spend([unreadable, ...FLEET]), spend(), 'an unreadable job is left out and changes nothing else');
  const twice = spend([...FLEET, { ...FLEET.find((j) => j.id === 't1'), usage: [rec('build', 25000000, 't1-dup')] }]);
  assert.deepEqual(t1Of(twice), T1_VERDICT, 'the second t1 is in no pool');
  const s1 = FLEET.find((j) => j.id === 's1');
  assert.ok(s1);
  const odd = spend([...FLEET, { ...s1, id: '__proto__' }, { ...s1, id: 'constructor' }]).byJob;
  for (const id of ['__proto__', 'constructor']) {
    assert.ok(Object.hasOwn(odd, id), id);
    assert.equal(odd[id]?.status, 'within', id);
  }
  assert.equal(Object.getPrototypeOf(odd), Object.prototype);
  const boom = <T extends object>(key: string, base: T): T => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
  const list = new Proxy([], { get() { throw new Error('boom'); } });
  for (const jobs of [undefined, list, [boom('id', s1)], [{ ...s1, verdicts: { 1: boom('code', {}) } }], [{ ...s1, history: [boom('stage', {})] }]]) {
    for (const pricing of [undefined, null, 'x', P, boom('models', P)]) {
      for (const opts of [undefined, boom('factor', {}), boom('briefBytes', {}), { briefBytes: boom('s1', {}) }, { edges: new Proxy([1, 2], { get() { throw new Error('boom'); } }) }]) {
        assert.doesNotThrow(() => explainSpend(jobs, pricing, opts));
      }
    }
  }
});

test('explainSpend lists two failing reviewers in first-seen order and two sloppy kinds in table order (#150 AC21)', () => {
  const two = {
    round: 3,
    verdicts: { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } }, 2: { qa: { verdict: 'fail' }, code: { verdict: 'fail' } } },
    sloppyWork: [{ kind: 'spec-repeated', stage: 'spec' }, { kind: 'spec-repeated', stage: 'spec' }, { kind: 'gate-stall', stage: 'build' }],
  };
  const t1 = spend(withT1(two)).byJob.t1;
  assert.ok(t1);
  assert.deepEqual([t1.status, t1.cost, t1.median], ['overspent', 4, 2]);
  const rework = t1.causes.find((c) => c.kind === 'rework-rounds');
  assert.deepEqual(rework, { kind: 'rework-rounds', rounds: 2, norm: 0, extra: 2, reviewerFails: { code: 2, qa: 1 }, baseRounds: 0, reopenedRule: null });
  assert.ok(rework?.kind === 'rework-rounds');
  assert.deepEqual(Object.keys(rework.reviewerFails), ['code', 'qa']);
  assert.deepEqual(t1.causes.find((c) => c.kind === 'sloppy-work'),
    { kind: 'sloppy-work', total: 3, norm: 0, byKind: [{ kind: 'spec-repeated', stage: 'spec', count: 2 }, { kind: 'gate-stall', stage: 'build', count: 1 }] });
  const none = spend(withT1({ ...two, verdicts: {} })).byJob.t1?.causes.find((c) => c.kind === 'rework-rounds');
  assert.ok(none?.kind === 'rework-rounds');
  assert.deepEqual([none.reviewerFails, none.rounds], [{}, 2]);
});
}
