// Tests of continuing a run and the cost of each pass, in factory/lib/core/spend/resume.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { untyped } from './untyped.mts';
import type { UsagePass } from '../factory/lib/core/spend/index.mts';
import type { Job } from '../factory/lib/core/types.mts';
import {
  DEFAULT_CONFIG,
  RESUME_FALLBACKS,
  RESUME_REASON_TEXT,
  RESUME_STAGES,
  computeStats,
  parseTranscriptUsage,
  resumeDecision,
  usagePasses,
  usageRecords,
} from '../factory/lib/core.mts';
import {
  T,
  fallback,
  split,
} from './core-shared.mts';
import { emptyBucket, usageLine } from './core-spend-fixtures.mts';


const CFG = { enabled: true, maxIdleMinutes: 4, maxContextTokens: 120000 };
// A transcript record, its slice loose so a test can drop or damage a field of it.
type RunRec = { stage: string; slice: Record<string, unknown>; [field: string]: unknown };
const runRec = (stage: string, lastAt: string, slice: Record<string, unknown> = {}): RunRec => ({
  stage, model: 'claude-opus-5-5', source: 'transcript', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0,
  messages: 1, run: `S:A1:${stage}-${lastAt}`,
  slice: { session: 'S', agent: 'A1', firstMessageId: 'f', lastMessageId: 'l', lastAt, lastContext: 50000, ...slice },
  ms: null, recordedAt: lastAt,
});
const BUILD_JOB = {
  id: 'j', stage: 'build', round: 1,
  history: [{ stage: 'build', at: T(0) }, { stage: 'gate', at: T(10) }, { stage: 'build', at: T(11) }],
  usage: [runRec('build', T(9))],
};
const SPEC_JOB = {
  id: 'j', stage: 'spec', round: 1, specRound: 2,
  history: [{ stage: 'spec', at: T(0) }, { stage: 'grill', at: T(10) }, { stage: 'spec', at: T(11) }],
  usage: [runRec('spec', T(9))],
};
const NOW_T12 = Date.parse(T(12));
const OPTS = { now: NOW_T12, config: CFG };
const RESUMED = { resume: true, agent: 'A1', session: 'S', contextTokens: 50000, idleMs: 180000 };
// BUILD_JOB with its one record's slice changed.
const sliced = (slice: Record<string, unknown>, job: Job & { stage: string } = BUILD_JOB): Job => ({ ...job, usage: [runRec(job.stage, T(9), slice)] });

test('resumeDecision continues the newest run of a spec or build revision', () => {
  assert.deepEqual(resumeDecision(BUILD_JOB, 'build', OPTS), RESUMED);
  assert.deepEqual(resumeDecision(SPEC_JOB, 'spec', OPTS), RESUMED);
  assert.deepEqual(RESUME_STAGES, ['spec', 'build']);
  assert.deepEqual(RESUME_FALLBACKS, ['off', 'stage', 'no-run', 'retry', 'base-moved', 'idle', 'size-unknown', 'too-large']);
});

test('resumeDecision tells a retry inside the stage visit from a revision by time, not by round', () => {
  // Both runs of BUILD_JOB are in round 1, so a rule comparing rounds would call the T(9) run a retry.
  assert.deepEqual(resumeDecision(BUILD_JOB, 'build', OPTS), RESUMED);
  for (const at of [T(11), T(11.5)]) assert.deepEqual(resumeDecision({ ...BUILD_JOB, usage: [runRec('build', at)] }, 'build', OPTS), fallback('retry'), at);
  const histories = [[], [{ stage: 'gate', at: T(10) }], [{ stage: 'build', at: T(0) }, { stage: 'gate', at: T(10) }, { stage: 'build', at: 'x' }]];
  for (const history of histories) assert.deepEqual(resumeDecision({ ...BUILD_JOB, history }, 'build', OPTS), fallback('retry'), JSON.stringify(history));
  const future = { ...BUILD_JOB, history: [...BUILD_JOB.history, { stage: 'build', at: T(20) }], usage: [runRec('build', T(15))] };
  assert.deepEqual(resumeDecision(future, 'build', OPTS), fallback('retry'), 'a lastAt after now counts as a retry');
});

test('resumeDecision applies its rules in order, and the first that matches decides', () => {
  const noUsage = Object.fromEntries(Object.entries(BUILD_JOB).filter(([key]) => key !== 'usage'));
  const noContext = runRec('build', T(9));
  delete noContext.slice.lastContext;
  const base = { round: 1, rule: 'base-conflict' };
  const at20 = { now: Date.parse(T(20)), config: CFG };
  type Row = [number, unknown, unknown, unknown, unknown];
  const rows: Row[] = [
    ...[{ ...CFG, enabled: false }, { ...CFG, enabled: 'true' }, { ...CFG, maxIdleMinutes: -1 }, { ...CFG, maxIdleMinutes: NaN }, { ...CFG, maxIdleMinutes: '4' }, { ...CFG, maxContextTokens: Infinity }, null, 5]
      .map((config): Row => [1, BUILD_JOB, 'build', { now: NOW_T12, config }, fallback('off')]),
    ...[null, { now: 'yesterday', config: CFG }, { config: CFG }].map((opts): Row => [2, BUILD_JOB, 'build', opts, fallback('off')]),
    [3, BUILD_JOB, 'build', { now: T(12), config: CFG }, RESUMED],
    [4, BUILD_JOB, 'build', { now: NOW_T12 }, RESUMED],
    ...['review', 'grill', 'intake', null].map((stage): Row => [5, BUILD_JOB, stage, OPTS, fallback('stage')]),
    ...[{ ...BUILD_JOB, usage: [] }, noUsage, { ...BUILD_JOB, usage: 'x' }, { ...BUILD_JOB, usage: [null] }, { ...BUILD_JOB, usage: [{ stage: 'build', tokens: 5, source: 'legacy' }] }, { ...BUILD_JOB, usage: [runRec('spec', T(9))] }]
      .map((job): Row => [6, job, 'build', OPTS, fallback('no-run')]),
    ...[sliced({ agent: null }), sliced({ agent: 'bad id!' }), sliced({ session: '' }), { ...BUILD_JOB, usage: [{ ...runRec('build', T(9)), slice: null }] }]
      .map((job): Row => [7, job, 'build', OPTS, fallback('no-run')]),
    [8, sliced({ lastAt: 'garbage' }), 'build', OPTS, fallback('no-run')],
    ...['base-conflict', 'base-checks'].map((rule): Row => [9, { ...BUILD_JOB, reopened: { round: 1, rule } }, 'build', OPTS, fallback('base-moved')]),
    ...[{ round: 1, rule: 'head-moved' }, { round: 0, rule: 'base-conflict' }, null].map((reopened): Row => [10, { ...BUILD_JOB, reopened }, 'build', OPTS, RESUMED]),
    [11, { ...SPEC_JOB, reopened: base }, 'spec', OPTS, RESUMED],
    [12, BUILD_JOB, 'build', { now: Date.parse(T(13)), config: CFG }, { ...RESUMED, idleMs: 240000 }],
    [13, BUILD_JOB, 'build', { now: Date.parse(T(13)) + 1, config: CFG }, fallback('idle')],
    ...[{ ...BUILD_JOB, usage: [noContext] }, ...[undefined, null, '5', -1, NaN].map((lastContext) => sliced({ lastContext }))]
      .map((job): Row => [14, job, 'build', OPTS, fallback('size-unknown')]),
    [15, sliced({ lastContext: 120000 }), 'build', OPTS, { ...RESUMED, contextTokens: 120000 }],
    [16, sliced({ lastContext: 120001 }), 'build', OPTS, fallback('too-large')],
    [17, { ...BUILD_JOB, usage: [runRec('build', T(11))], reopened: base }, 'build', OPTS, fallback('retry')],
    [18, { ...BUILD_JOB, reopened: base }, 'build', at20, fallback('base-moved')],
    [19, sliced({ lastContext: 999999 }), 'build', at20, fallback('idle')],
    [20, sliced({ lastContext: null }), 'build', at20, fallback('idle')],
    [21, BUILD_JOB, 'review', { now: NOW_T12, config: { ...CFG, enabled: false } }, fallback('off')],
  ];
  for (const [row, job, stage, opts, expected] of rows) {
    assert.deepEqual(resumeDecision(job, stage, opts), expected, `row ${row}: ${String(stage)} ${JSON.stringify(opts)}`);
  }
});

test('resumeDecision reads the context at the run\'s last message, which the average would undercount', () => {
  const { messages } = parseTranscriptUsage([
    usageLine('m1', { at: T(8), input: 0, output: 0, cacheRead: 10000, cacheWrite: 0 }),
    usageLine('m2', { at: T(9), input: 0, output: 0, cacheRead: 130000, cacheWrite: 0 }),
  ]);
  const usage = usageRecords(messages, { stage: 'build', session: 'S', agent: 'A1', now: T(9) });
  assert.equal(usage.length, 1);
  const [only] = usage;
  assert.ok(only);
  assert.equal(only.slice.lastContext, 130000);
  assert.equal((only.cacheRead + only.cacheWrite) / only.messages, 70000, 'the rejected average would pass the limit');
  assert.deepEqual(resumeDecision({ ...BUILD_JOB, usage }, 'build', OPTS), fallback('too-large'));
});

test('resumeDecision picks the newest run of the stage, a tie going to the later record', () => {
  const agentOf = (d: object): unknown => ('agent' in d ? d.agent : undefined);
  assert.equal(agentOf(resumeDecision({ ...BUILD_JOB, usage: [runRec('build', T(9)), runRec('build', T(5), { agent: 'A0' })] }, 'build', OPTS)), 'A1');
  assert.equal(agentOf(resumeDecision({ ...BUILD_JOB, usage: [runRec('build', T(9), { agent: 'A0' }), runRec('build', T(9))] }, 'build', OPTS)), 'A1');
  assert.deepEqual(resumeDecision({ ...BUILD_JOB, usage: [runRec('build', T(9)), runRec('spec', T(9.5), { agent: 'A2' })] }, 'build', OPTS), RESUMED);
});

test('resumeDecision continues a run usageRecords wrote, under a non-default config', () => {
  const { messages } = parseTranscriptUsage([
    usageLine('a', { at: T(8) }),
    usageLine('b', { at: T(9), input: 10, output: 20, cacheRead: 300, cacheWrite: 4000 }),
  ]);
  const usage = usageRecords(messages, { stage: 'build', session: 'S', agent: 'A1', now: T(9) });
  const d = resumeDecision({ ...BUILD_JOB, usage }, 'build', { now: NOW_T12, config: { enabled: true, maxIdleMinutes: 10, maxContextTokens: 200000 } });
  const [first] = usage;
  assert.ok(first);
  assert.equal(first.slice.lastContext, 4330);
  assert.deepEqual(d, { resume: true, agent: 'A1', session: 'S', contextTokens: first.slice.lastContext, idleMs: 180000 });
});

test('resumeDecision and usagePasses never throw', () => {
  const throwing = <T extends object>(key: string, base: T): T => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
  const jobs = [undefined, null, 0, 'x', [], [null], {}, Object.create(null), BUILD_JOB, throwing('usage', BUILD_JOB), throwing('history', BUILD_JOB)];
  const optsList = [undefined, null, 5, [], {}, OPTS, { now: NOW_T12 }, throwing('now', OPTS), throwing('config', OPTS), { now: NOW_T12, config: throwing('enabled', CFG) }];
  for (const job of jobs) {
    for (const stage of [undefined, null, 'build', 'spec', 'constructor', {}]) {
      for (const opts of optsList) assert.doesNotThrow(() => resumeDecision(job, stage, opts));
    }
  }
  assert.deepEqual(resumeDecision(null, 'build', OPTS), fallback('no-run'));
  assert.deepEqual(resumeDecision([null], 'build', OPTS), fallback('no-run'));
  assert.deepEqual(resumeDecision(BUILD_JOB, 'build', null), fallback('off'));
  assert.deepEqual(resumeDecision(throwing('usage', BUILD_JOB), 'build', OPTS), fallback('no-run'));
  const records = [undefined, null, 'x', [null], [throwing('stage', runRec('build', T(9)))], [{ ...runRec('build', T(9)), slice: throwing('agent', runRec('build', T(9)).slice) }]];
  for (const r of records) for (const pricing of [undefined, null, 'x', DEFAULT_CONFIG.pricing, throwing('models', DEFAULT_CONFIG.pricing)]) assert.doesNotThrow(() => usagePasses(r, pricing));
});

const passRec = (stage: string, run: string, session: string, agent: string | null, model: string, input: number): Record<string, unknown> => split({ stage, run, model, input, slice: { session, agent, firstMessageId: 'f', lastMessageId: 'l', lastAt: T(1) }, recordedAt: `${run}-at` });
const PASSES = [
  passRec('spec', 'S:A1:a', 'S', 'A1', 'claude-opus-5-5', 1000000),
  passRec('build', 'S:B1:b', 'S', 'B1', 'claude-opus-5-5', 1000000),
  passRec('build', 'S:B1:b', 'S', 'B1', 'm-x', 10),
  passRec('spec', 'S:A1:c', 'S', 'A1', 'claude-opus-5-5', 250000),
  passRec('spec', 'S:A2:d', 'S', 'A2', 'claude-opus-5-5', 500000),
  passRec('spec', 'T:main:e', 'T', null, 'm-x', 7),
  { stage: 'spec', tokens: 5, source: 'legacy' },
  null,
];
const passRow = (p: UsagePass): unknown[] => [p.stage, p.kind, p.run, p.agent, p.messages, p.cost];

test('usagePasses groups transcript records by run into first, continued and fresh passes', () => {
  const passes = usagePasses(PASSES, DEFAULT_CONFIG.pricing);
  assert.deepEqual(passes.map(passRow), [
    ['spec', 'first', 'S:A1:a', 'A1', 1, 4],
    ['build', 'first', 'S:B1:b', 'B1', 2, 4],
    ['spec', 'continued', 'S:A1:c', 'A1', 1, 1],
    ['spec', 'fresh', 'S:A2:d', 'A2', 1, 2],
    ['spec', 'fresh', 'T:main:e', null, 1, null],
  ]);
  const build = passes[1];
  assert.ok(build);
  assert.deepEqual(build.unpriced, { 'm-x': 10 });
  assert.equal(build.input, 1000010);
  assert.deepEqual([build.session, build.recordedAt], ['S', 'S:B1:b-at']);
  for (const p of passes) for (const k of Object.keys(emptyBucket())) assert.ok(Object.hasOwn(p, k), `${p.run} has ${k}`);
  const late = usagePasses([...PASSES.slice(0, 6), passRec('spec', 'S:A1:a', 'S', 'A1', 'claude-opus-5-5', 1)], DEFAULT_CONFIG.pricing);
  assert.deepEqual(late.map((p) => p.run), passes.map((p) => p.run));
  assert.deepEqual([late[0]?.kind, late[0]?.messages], ['first', 2]);
});

test('usagePasses gives no passes for anything but transcript records, and unpriced passes without pricing', () => {
  for (const none of [[], null, [null], 'x', PASSES.slice(6)]) assert.deepEqual(untyped(usagePasses, none), [], JSON.stringify(none));
  const unpriced = usagePasses(PASSES, null);
  assert.deepEqual(unpriced.map((p) => [p.stage, p.kind, p.run]), usagePasses(PASSES, DEFAULT_CONFIG.pricing).map((p) => [p.stage, p.kind, p.run]));
  assert.ok(unpriced.every((p) => p.cost === null));
  const thrower = Object.defineProperty({ ...PASSES[0] }, 'stage', { get() { throw new Error('boom'); }, enumerable: true });
  assert.deepEqual(usagePasses([thrower], DEFAULT_CONFIG.pricing), []);
});

test('computeStats pools first, fresh and continued passes of spec and build as passCost', () => {
  const empty = { passes: 0, cost: null, avgCost: null, unpricedPasses: 0 };
  const s = computeStats([{ id: 'a', stage: 'merged', usage: PASSES.slice(0, 6) }, { id: 'b', stage: 'build' }], DEFAULT_CONFIG.pricing);
  assert.deepEqual(s.passCost, {
    spec: {
      first: { passes: 1, cost: 4, avgCost: 4, unpricedPasses: 0 },
      fresh: { passes: 2, cost: 2, avgCost: 2, unpricedPasses: 1 },
      continued: { passes: 1, cost: 1, avgCost: 1, unpricedPasses: 0 },
    },
    build: {
      first: { passes: 1, cost: null, avgCost: null, unpricedPasses: 1 },
      fresh: empty,
      continued: empty,
    },
  });
  assert.equal(s.merged, 1, 'the other keys are kept');
  assert.deepEqual(computeStats([]).passCost, { spec: { first: empty, fresh: empty, continued: empty }, build: { first: empty, fresh: empty, continued: empty } });
});

test('RESUME_REASON_TEXT gives the text shown for each fallback, or null for none', () => {
  assert.deepEqual(Object.keys(RESUME_REASON_TEXT), RESUME_FALLBACKS);
  assert.deepEqual(RESUME_REASON_TEXT, {
    off: null,
    stage: null,
    'no-run': null,
    retry: 'the last run of this stage was in this visit, so this is a retry',
    'base-moved': 'the base branch moved since the last run',
    idle: 'the last run ended more than resume.maxIdleMinutes ago, so its cache has likely expired',
    'size-unknown': 'the last run\'s context size was not recorded',
    'too-large': 'the last run\'s context is larger than resume.maxContextTokens',
  });
});
