// Tests of stage durations and stalled jobs, in factory/lib/core/spend/stalls.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Job } from '../factory/lib/core/types.mts';
import {
  STAGES,
  STALL_FACTOR,
  STALL_FLOOR_MS,
  STALL_MIN_VISITS,
  STALL_STAGES,
  stageDurations,
  stalledJobs,
} from '../factory/lib/core.mts';
import {
  MIN,
  STALL_NOW,
  entry,
  probe,
  visitJob,
} from './core-shared.mts';


// A merged job with one closed visit of `minutes` to `stage`.
const closedVisit = (id: string, stage: string, minutes: number): Job => visitJob(id, [[stage, 2000 + minutes], ['approve', 2000], ['merged', 2000]]);
const typicalOf = (jobs: readonly unknown[], stage: string = 'build'): number | undefined => {
  const result = stalledJobs([...jobs, probe(stage)], STALL_NOW);
  return Object.hasOwn(result, 'probe') ? result.probe?.typicalMs : undefined;
};

test('stalledJobs exports its constants and returns {} for anything that is not a list of jobs (#91)', () => {
  assert.deepEqual([STALL_STAGES, STALL_FACTOR, STALL_MIN_VISITS, STALL_FLOOR_MS], [['build', 'gate', 'review'], 3, 3, 600000]);
  for (const jobs of [undefined, null, 'jobs', 42, {}, { length: 1, 0: probe() }]) assert.deepEqual(stalledJobs(jobs, STALL_NOW), {});
  const base = [10, 20, 600].map((m, i) => closedVisit(`m${i}`, 'build', m));
  assert.deepEqual(Object.keys(stalledJobs([null, undefined, 'x', 7, ...base, probe()], STALL_NOW)), ['probe']);
});

test('stalledJobs: the typical time is the median closed visit, unrounded for an even count (#91)', () => {
  assert.equal(typicalOf([10, 20, 600].map((m, i) => closedVisit(`m${i}`, 'build', m))), 20 * MIN);
  assert.equal(typicalOf([10, 20, 30, 40].map((m, i) => closedVisit(`m${i}`, 'build', m))), 25 * MIN);
  for (const stage of STALL_STAGES) assert.equal(typicalOf([30, 10, 20].map((m, i) => closedVisit(`m${i}`, stage, m)), stage), 20 * MIN);
});

test('stalledJobs: an open visit never enters the baseline (#91)', () => {
  const base = [10, 20, 600].map((m, i) => closedVisit(`m${i}`, 'build', m));
  assert.equal(typicalOf(base), 20 * MIN);
  assert.equal(typicalOf([...base, visitJob('waiting', [['intake', 700], ['build', 600]])]), 20 * MIN);
});

test('stalledJobs: a stage needs three closed visits before it has a typical time (#91)', () => {
  // The visits sit in one merged job that alternates build and gate, so per-job totals would give one sample.
  const oneJob = (n: number): Job => {
    const pairs: [string, number][] = [];
    for (let i = 0; i < 2 * n; i++) pairs.push([i % 2 ? 'gate' : 'build', 3000 - 10 * i]);
    return visitJob('m', [...pairs, ['merged', 3000 - 20 * n]]);
  };
  for (const n of [0, 1, 2]) assert.equal(typicalOf([oneJob(n)]), undefined, `${n} closed visits`);
  assert.equal(typicalOf([oneJob(3)]), 10 * MIN);
});

test('stalledJobs: over three times the typical visit marks, at or under it does not (#91)', () => {
  const base = [10, 20, 600].map((m, i) => closedVisit(`m${i}`, 'build', m));
  const at = (minutes: number): unknown => stalledJobs([...base, visitJob('j', [['intake', 2000], ['build', minutes]])], STALL_NOW);
  assert.deepEqual(at(61), { j: { stage: 'build', inStageMs: 61 * MIN, typicalMs: 20 * MIN } });
  assert.deepEqual(at(60), {});
  assert.deepEqual(at(59), {});
});

test('stalledJobs: a visit is never marked under the ten-minute floor (#91)', () => {
  const base = [1, 2, 3].map((m, i) => closedVisit(`m${i}`, 'review', m));
  const at = (minutes: number): boolean => Object.hasOwn(stalledJobs([...base, visitJob('j', [['gate', 2000], ['review', minutes]])], STALL_NOW), 'j');
  assert.deepEqual([at(9), at(10), at(11)], [false, false, true]);
});

test('stalledJobs: no stage but build, gate and review is ever marked (#91)', () => {
  const base = [10, 20, 30].map((m, i) => closedVisit(`m${i}`, 'build', m));
  const others = STAGES.filter((s) => !STALL_STAGES.includes(s));
  assert.deepEqual(others, ['intake', 'decompose', 'design', 'spec', 'grill', 'acceptance', 'approve', 'needs-human', 'merged', 'rejected', 'split']);
  for (const stage of others) {
    const jobs = [...base, visitJob('j', [['build', 1000]], { stage }), visitJob('k', [[stage, 1000]])];
    assert.deepEqual(stalledJobs(jobs, STALL_NOW), {}, stage);
  }
});

test('stalledJobs compares one visit with typical visits, not a total over rounds (#91)', () => {
  const job = visitJob('j', [['build', 100], ['gate', 80], ['build', 78], ['gate', 58], ['build', 56], ['gate', 36], ['build', 1]], { round: 3 });
  assert.equal(stageDurations(job, STALL_NOW).build, 61 * MIN);
  assert.deepEqual(stalledJobs([job], STALL_NOW), {});
  assert.equal(typicalOf([job]), 20 * MIN, 'the job\'s own closed visits count');
});

test('stalledJobs never throws on bad data and never marks it (#91)', () => {
  const base = [10, 20, 30].map((m, i) => closedVisit(`m${i}`, 'build', m));
  const last = (e: unknown): Record<string, unknown> => ({ id: 'j', stage: 'build', history: [entry('intake', 2000), e] });
  const bad: unknown[] = [
    { id: 'j', stage: 'build' },
    { id: 'j', stage: 'build', history: 'build' },
    { id: 'j', stage: 'build', history: { 0: { stage: 'build', at: '2026-01-01T00:00:00Z' }, length: 1 } },
    { id: 'j', stage: 'build', history: [null, { stage: 'build', at: '2026-01-01T00:00:00Z' }, null] },
    last({ stage: 'build', at: 'not a date' }),
    last(entry('build', -1000)),
    last(entry('gate', 1000)),
    last({ stage: 'build', at: Date.parse('2026-01-01T00:00:00Z') }),
    last(null),
    { id: '', stage: 'build', history: [{ stage: 'build', at: '2026-01-01T00:00:00Z' }] },
    { id: 7, stage: 'build', history: [{ stage: 'build', at: '2026-01-01T00:00:00Z' }] },
  ];
  for (const job of bad) assert.deepEqual(stalledJobs([...base, job], STALL_NOW), {}, JSON.stringify(job));
  // Closed visits touching an unusable entry, or running backwards, stay out of the median.
  const noisy = { id: 'n', stage: 'merged', history: [
    entry('build', 900), { stage: 'gate', at: 'not a date' }, entry('build', 800), null, entry('build', 700), entry('gate', 900), entry('merged', 600),
  ] };
  assert.equal(typicalOf([...base, noisy]), 20 * MIN);
});

test('stalledJobs keys its result by free-text ids without touching the prototype (#91)', () => {
  const base = [10, 20, 30].map((m, i) => closedVisit(`m${i}`, 'build', m));
  const result = stalledJobs([...base, visitJob('constructor', [['build', 1000]]), visitJob('__proto__', [['build', 1000]]), visitJob('constructor', [['build', 2000]])], STALL_NOW);
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.deepEqual(Object.keys(result), ['constructor', '__proto__']);
  assert.ok(Object.hasOwn(result, '__proto__') && Object.hasOwn(result, 'constructor'));
  const constructorKey: string = 'constructor';
  assert.equal(result[constructorKey]?.inStageMs, 1000 * MIN, 'the first job with an id keeps its entry');
});

test('stalledJobs is deterministic and leaves its input alone (#91)', () => {
  const jobs = [...[10, 20, 30].map((m, i) => closedVisit(`m${i}`, 'build', m)), visitJob('j', [['build', 1000]]), visitJob('k', [['gate', 5]])];
  const before = structuredClone(jobs);
  const first = stalledJobs(jobs, STALL_NOW);
  assert.deepEqual(stalledJobs(jobs, STALL_NOW), first);
  assert.deepEqual(jobs, before);
  assert.deepEqual(Object.keys(first), ['j']);
});
