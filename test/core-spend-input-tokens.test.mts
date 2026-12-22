// Tests of input tokens and the cache-read share, in factory/lib/core/spend/input-tokens.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inputTokenStats,
  splitTime,
} from '../factory/lib/core.mts';


// ---------------------------------------------------------------- input tokens and cache-read share (#279)

const tokenRecord = (o: Record<string, unknown>): Record<string, unknown> => ({ stage: 'build', model: 'claude-opus-5-5', source: 'transcript', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, ...o });
const legacyRecord = (tokens: number): Record<string, unknown> => ({ stage: 'spec', model: 'opus', tokens });
const finishedHistory = (at: string, stage: string = 'merged'): { stage: string; at: string }[] => [{ stage: 'intake', at: '2026-11-01T00:00:00.000Z' }, { stage, at }];
const TOKEN_JOBS = [
  { id: 'a', stage: 'merged', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', history: finishedHistory('2026-11-20T00:00:00.000Z'), usage: [tokenRecord({ input: 250, cacheRead: 750, output: 5000 })] },
  { id: 'b', stage: 'merged', createdAt: '2026-11-25T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z', history: finishedHistory('2026-12-02T00:00:00.000Z'), usage: [tokenRecord({ input: 2000, cacheWrite: 1000, cacheWrite1h: 400 })] },
  { id: 'c', stage: 'rejected', createdAt: '2026-11-10T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', history: finishedHistory('2026-12-03T00:00:00.000Z', 'rejected'), usage: [tokenRecord({ output: 50 })] },
  { id: 'd', stage: 'merged', createdAt: '2026-11-02T00:00:00.000Z', updatedAt: '2026-11-15T00:00:00.000Z', history: finishedHistory('2026-11-15T00:00:00.000Z'), usage: [legacyRecord(500)] },
  { id: 'e', stage: 'build', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-04T00:00:00.000Z', history: [{ stage: 'build', at: '2026-11-04T00:00:00.000Z' }] },
  { id: 'f', stage: 'review', createdAt: '2026-11-04T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z', history: [{ stage: 'review', at: '2026-11-30T00:00:00.000Z' }], usage: [tokenRecord({ input: 4000, cacheRead: 4000 }), legacyRecord(700)] },
];
const SPLIT = Date.parse('2026-12-01T00:00:00.000Z');
const EMPTY_TOKENS = { jobs: 0, noUsage: 0, legacyOnly: 0, inputTokens: { median: null, mean: null }, cacheReadShare: { jobs: 0, median: null, mean: null } };
const EMPTY_TOKEN_STATS = { byJob: {}, all: EMPTY_TOKENS, split: null };

test('splitTime accepts a date or a UTC time that round-trips, and nothing else (#279 AC1)', () => {
  assert.equal(splitTime('2026-12-01'), 1796083200000);
  assert.equal(splitTime('2026-12-01T09:30:00Z'), 1796117400000);
  assert.equal(splitTime('2026-12-01T09:30:00.123Z'), 1796117400123);
  assert.equal(splitTime('2024-02-29'), 1709164800000);
  const refused = ['2026-02-30', '2026-13-01', '2026-12-01T24:00:00Z', '2026-12-01T10:60:00Z', '2026-02-30T00:00:00Z', '2026-12-01T09:30:00+01:00',
    '2026-12-01T09:30:00z', '2026-12-01T09:30:00.12Z', '', ' 2026-12-01', true, 1796083200000, undefined, null, [null]];
  for (const text of refused) assert.equal(splitTime(text), null, String(text));
});

test('inputTokenStats gives each job its input tokens, cache-read share and finish time (#279 AC2, AC2a)', () => {
  const s = inputTokenStats(TOKEN_JOBS, null);
  assert.deepEqual(Object.keys(s.byJob), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(s.byJob.a, { usage: 'transcript', inputTokens: 1000, cacheReadShare: 0.75, partial: false, legacyTokens: 0, finishedAt: '2026-11-20T00:00:00.000Z', side: null });
  assert.deepEqual(s.byJob.b, { usage: 'transcript', inputTokens: 3000, cacheReadShare: 0, partial: false, legacyTokens: 0, finishedAt: '2026-12-02T00:00:00.000Z', side: null }, 'cacheWrite1h is part of cacheWrite');
  assert.deepEqual(s.byJob.c, { usage: 'transcript', inputTokens: 0, cacheReadShare: null, partial: false, legacyTokens: 0, finishedAt: '2026-12-03T00:00:00.000Z', side: null });
  assert.deepEqual(s.byJob.d, { usage: 'legacy', inputTokens: null, cacheReadShare: null, partial: false, legacyTokens: 500, finishedAt: '2026-11-15T00:00:00.000Z', side: null });
  assert.deepEqual(s.byJob.e, { usage: 'none', inputTokens: null, cacheReadShare: null, partial: false, legacyTokens: 0, finishedAt: null, side: null });
  assert.deepEqual(s.byJob.f, { usage: 'transcript', inputTokens: 8000, cacheReadShare: 0.5, partial: true, legacyTokens: 700, finishedAt: null, side: null });
  assert.equal(s.split, null);
  const tokenless = inputTokenStats([{ id: 'g', usage: [tokenRecord({ input: 100 }), { stage: 'spec', model: 'opus' }] }], null);
  assert.deepEqual(tokenless.byJob.g, { usage: 'transcript', inputTokens: 100, cacheReadShare: 0, partial: false, legacyTokens: 0, finishedAt: null, side: null });
});

test('inputTokenStats summarises the set with the median and mean of per-job values (#279 AC3)', () => {
  const { all } = inputTokenStats(TOKEN_JOBS, null);
  assert.deepEqual([all.jobs, all.noUsage, all.legacyOnly], [4, 1, 1]);
  assert.deepEqual(all.inputTokens, { median: 2000, mean: 3000 });
  assert.deepEqual([all.cacheReadShare.jobs, all.cacheReadShare.median], [3, 0.5]);
  const mean = all.cacheReadShare.mean;
  assert.ok(mean !== null);
  assert.ok(Math.abs(mean - 1.25 / 3) < 1e-12, String(mean));
  assert.ok(Math.abs(mean - 4750 / 12000) > 1e-6, 'the mean of per-job shares, not one pooled share');
});

test('inputTokenStats splits finished jobs by their finish time, not by when they were created or last updated (#279 AC4)', () => {
  const s = inputTokenStats(TOKEN_JOBS, SPLIT);
  assert.deepEqual(Object.fromEntries(Object.entries(s.byJob).map(([id, j]) => [id, j.side])), { a: 'before', b: 'after', c: 'after', d: 'before', e: null, f: null });
  assert.ok(s.split);
  assert.deepEqual([s.split.at, s.split.unfinished], ['2026-12-01T00:00:00.000Z', 2]);
  assert.deepEqual(s.split.before, { jobs: 1, noUsage: 0, legacyOnly: 1, inputTokens: { median: 1000, mean: 1000 }, cacheReadShare: { jobs: 1, median: 0.75, mean: 0.75 } });
  assert.deepEqual(s.split.after, { jobs: 2, noUsage: 0, legacyOnly: 0, inputTokens: { median: 1500, mean: 1500 }, cacheReadShare: { jobs: 1, median: 0, mean: 0 } });
  const [jobA, jobB] = TOKEN_JOBS;
  assert.ok(jobA && jobB);
  assert.ok(Date.parse(jobA.updatedAt) >= SPLIT, 'by updatedAt, job a would be after');
  assert.ok(Date.parse(jobB.createdAt) < SPLIT, 'by createdAt, job b would be before');
  assert.deepEqual(s.all, inputTokenStats(TOKEN_JOBS, null).all);
});

test('inputTokenStats reads only the last terminal history entry, and a split at the finish time is after (#279 AC5)', () => {
  const one = (history: unknown, split: unknown): { finishedAt: unknown; side: unknown; unfinished: unknown } => {
    const s = inputTokenStats([{ id: 'x', history }], split);
    return { finishedAt: s.byJob.x?.finishedAt, side: s.byJob.x?.side, unfinished: s.split?.unfinished };
  };
  const atSplit = [{ stage: 'merged', at: '2026-12-01T00:00:00.000Z' }];
  assert.equal(one(atSplit, SPLIT).side, 'after');
  assert.equal(one(atSplit, SPLIT - 1).side, 'after');
  assert.equal(one(atSplit, SPLIT + 1).side, 'before');
  assert.deepEqual(one([{ stage: 'merged', at: '2026-11-01T00:00:00.000Z' }, { stage: 'split', at: '2026-12-09T00:00:00.000Z' }], SPLIT), { finishedAt: '2026-12-09T00:00:00.000Z', side: 'after', unfinished: 0 });
  assert.deepEqual(one([{ stage: 'merged', at: '2026-11-01T00:00:00.000Z' }, { stage: 'split', at: 'not a date' }], SPLIT), { finishedAt: null, side: null, unfinished: 1 }, 'no fall back to an earlier terminal entry');
  assert.equal(one([{ stage: 'merged', at: '2026-11-20T00:00:00.000Z' }, null, 'merged'], null).finishedAt, '2026-11-20T00:00:00.000Z');
  for (const history of [[{ stage: 'merged', at: 'not a date' }], null, [{ stage: 'approve', at: '2026-11-01T00:00:00.000Z' }]]) {
    assert.deepEqual(one(history, SPLIT), { finishedAt: null, side: null, unfinished: 1 }, JSON.stringify(history));
  }
  for (const split of [NaN, 1e20, '2026-12-01']) assert.equal(inputTokenStats(TOKEN_JOBS, split).split, null, String(split));
});

test('inputTokenStats medians sort numerically and average the middle two (#279 AC6)', () => {
  const inputs = (...ns: number[]): unknown => inputTokenStats(ns.map((input, i) => ({ id: `j${i}`, usage: [tokenRecord({ input })] })), null).all.inputTokens;
  assert.deepEqual(inputs(1000, 6000, 2000), { median: 2000, mean: 3000 });
  assert.deepEqual(inputs(10000, 1000, 3000, 2000), { median: 2500, mean: 4000 });
  assert.deepEqual(inputs(700), { median: 700, mean: 700 });
});

test('inputTokenStats gives null, never 0, for an empty set (#279 AC7)', () => {
  assert.deepEqual(inputTokenStats([], null), EMPTY_TOKEN_STATS);
  assert.deepEqual(inputTokenStats([], SPLIT).split, { at: '2026-12-01T00:00:00.000Z', before: EMPTY_TOKENS, after: EMPTY_TOKENS, unfinished: 0 });
  const { all } = inputTokenStats([TOKEN_JOBS[2]], null);
  assert.deepEqual([all.inputTokens, all.cacheReadShare], [{ median: 0, mean: 0 }, { jobs: 0, median: null, mean: null }]);
});

test('inputTokenStats and splitTime never throw (#279 AC8)', () => {
  assert.deepEqual(inputTokenStats(null, null), EMPTY_TOKEN_STATS);
  assert.deepEqual(inputTokenStats([null], null), EMPTY_TOKEN_STATS);
  assert.equal(inputTokenStats([null, TOKEN_JOBS[0]], null).all.jobs, 1);
  assert.deepEqual(inputTokenStats({ length: 1 }, SPLIT), EMPTY_TOKEN_STATS);
  const throwing = { id: 'boom', get usage() { throw new Error('boom'); } };
  assert.deepEqual(inputTokenStats([TOKEN_JOBS[0], throwing], SPLIT), EMPTY_TOKEN_STATS);
  for (const v of [undefined, 7, 'x', {}, [undefined, 1, [], 'x']]) {
    assert.doesNotThrow(() => inputTokenStats(v, v));
    assert.doesNotThrow(() => splitTime(v));
  }
  const s = inputTokenStats([{ id: 'constructor', usage: [tokenRecord({ input: 10 })] }], null);
  assert.ok(Object.hasOwn(s.byJob, 'constructor'));
  const constructorKey: string = 'constructor';
  assert.equal(s.byJob[constructorKey]?.inputTokens, 10);
});
