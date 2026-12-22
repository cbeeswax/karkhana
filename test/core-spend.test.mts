// Tests of the spend area (factory/lib/core/spend/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { untyped } from './untyped.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { DetectedSloppy, RepoSize, SloppyEntry, SloppyRate, SloppyRates, SpendCause, SpendReport, UsageBucket, UsagePass } from '../factory/lib/core/spend/index.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { HistoryEntry, Job } from '../factory/lib/core/types.mts';
import {
  AUTO_ANSWER_NOTE,
  BRIEF_ROLES,
  DEFAULT_CONFIG,
  OVERSPEND,
  OVERSPEND_CAUSES,
  RESUME_FALLBACKS,
  RESUME_REASON_TEXT,
  RESUME_STAGES,
  REVIEW_SLOPPY_RULES,
  SLOPPY_MONTHS_MAX,
  SLOPPY_WORK_KINDS,
  STAGES,
  STALL_FACTOR,
  STALL_FLOOR_MS,
  STALL_MIN_VISITS,
  STALL_STAGES,
  briefFileFor,
  checkReview,
  computeStats,
  decideApproval,
  decideApprover,
  detectedSloppy,
  explainSpend,
  findMark,
  gapsPerSpecRound,
  growthConfigProblems,
  growthOf,
  growthRules,
  growthStats,
  growthStatus,
  inputTokenStats,
  jobTimeline,
  learnOnFinish,
  parseTranscriptUsage,
  readSizeEstimate,
  repoSizeFrom,
  resolveRunIdentity,
  resumeDecision,
  retroReason,
  runIdentity,
  runsByStage,
  sampled,
  sizeBand,
  sizeBudget,
  sizeBudgetReason,
  sliceAfterMark,
  sloppyEntry,
  sloppyRates,
  sloppyRatesByMonth,
  sloppyTally,
  specCheckRecord,
  splitTime,
  stageDurations,
  stalledJobs,
  summarizeUsage,
  unbackedRunClaims,
  usagePasses,
  usageRecords,
} from '../factory/lib/core.mts';
import { assertLinear, hostileTails } from './hostile-inputs.mts';
import { PRICING, TL1, TL1_FILES } from './timeline-fixtures.mts';
import {
  DASHBOARD,
  GR_LF,
  MIN,
  NOTE_KINDS,
  P,
  R1,
  RATES,
  RUN_CHECKS,
  STALL_NOW,
  T,
  at,
  cfg,
  claimsIn,
  coreSource,
  counts,
  edited,
  entry,
  facts,
  fallback,
  gd,
  grThrows,
  j,
  kind,
  loadGrowthTrend,
  loadPageFunction,
  note,
  on,
  passes,
  probe,
  rated,
  reopened,
  rules,
  sized,
  split,
  stall,
  throwing,
  visitJob,
  visits,
  without,
} from './core-shared.mts';


test('computeStats summarises jobs for a retro', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const s = computeStats([
    { stage: 'merged', mergedBy: 'factory', round: 2, gateFailures: 1, verdicts: { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } } }, history: [{ stage: 'intake', at }, { stage: 'merged', at }] },
    { stage: 'needs-human', round: 1, gateFailures: 0, verdicts: {}, history: [{ stage: 'intake', at }, { stage: 'needs-human', at, note: 'Risk is high' }] },
    { stage: 'spec', history: [{ stage: 'spec', at, note: AUTO_ANSWER_NOTE }, { stage: 'spec', at, note: AUTO_ANSWER_NOTE }] },
  ]);
  assert.equal(s.specEscalationsAvoided, 2);
  assert.equal(computeStats([]).specEscalationsAvoided, 0);
  assert.equal(s.merged, 1);
  assert.equal(s.autoMerged, 1);
  assert.equal(s.reworkRounds, 1);
  assert.deepEqual(s.reviewerFails, { code: 1 });
  assert.deepEqual(s.blockedReasons, { 'Risk is high': 1 });
});

// ---------------------------------------------------------------- usage and cost

// One synthetic transcript line for an assistant message. Nothing here is copied from a real transcript.
interface UsageLineOptions { model?: unknown; at?: unknown; input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown; oneHour?: unknown; extra?: Record<string, unknown>; text?: string; version?: unknown }
const usageLine = (id: unknown, { model = 'claude-opus-5-5', at = '2026-12-01T10:00:00.000Z', input = 1, output = 2, cacheRead = 3, cacheWrite = 4, oneHour, extra = {}, text = 'ok', version }: UsageLineOptions = {}): string => JSON.stringify({
  type: 'assistant', timestamp: at, ...(version === undefined ? {} : { version }),
  message: { id, model, content: [{ type: 'text', text }], usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite, ...(oneHour === undefined ? {} : { cache_creation: { ephemeral_1h_input_tokens: oneHour } }), ...extra } },
});
const RECORD_KEYS = ['stage', 'model', 'source', 'input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h', 'messages', 'run', 'slice', 'identity', 'ms', 'recordedAt'];
const RECORD_KEYS_PREMIUM = [...RECORD_KEYS.slice(0, 8), 'premium', ...RECORD_KEYS.slice(8)];

test('parseTranscriptUsage reads only assistant usage lines, and counts usage lines and unparsable lines', () => {
  const lines = [
    usageLine('m1', { input: 10, output: 20, cacheRead: 30, cacheWrite: 40, oneHour: 15, extra: { speed: 'fast', inference_geo: 'us' } }),
    JSON.stringify({ type: 'user', message: { id: 'u1', usage: { input_tokens: 99 } } }),
    JSON.stringify({ type: 'assistant', message: { id: 7, usage: { input_tokens: 99 } } }),
    JSON.stringify({ type: 'assistant', message: { id: 'nousage', usage: 'x' } }),
    JSON.stringify(null),
    '{not json',
    '',
    '   ',
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:00:05Z', message: { id: 'm2', model: 'claude-sonnet-5-5', usage: { input_tokens: -5, output_tokens: 'many', cache_read_input_tokens: Infinity, cache_creation_input_tokens: 8 } } }),
  ];
  const r = parseTranscriptUsage(lines);
  assert.equal(r.usageLines, 2);
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.messages, [
    { id: 'm1', at: '2026-12-01T10:00:00.000Z', model: 'claude-opus-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 40, cacheWrite1h: 15, fast: true, usGeo: true, version: null },
    { id: 'm2', at: '2026-12-01T10:00:05Z', model: 'claude-sonnet-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 8, cacheWrite1h: 0, fast: false, usGeo: false, version: null },
  ]);
  assert.deepEqual(parseTranscriptUsage([]), { messages: [], usageLines: 0, skipped: 0 });
});

test('parseTranscriptUsage stores only ids, models and times of a safe shape, and counts the rest as skipped', () => {
  const long = (n: number): string => 'a'.repeat(n);
  const kept = [usageLine(long(128)), usageLine('Ab_9-x', { model: 'claude-opus-5-5.1', at: '2026-12-01T10:00:00+02:00' }), usageLine('noms', { at: '2026-12-01T10:00:00Z' })];
  const dropped = [
    ...[long(129), '', 'a/b', 'a b', `id${String.fromCharCode(10)}next`].map((id) => usageLine(id)),
    ...['Claude-Opus', long(65), 'x<y>', '', null].map((model) => usageLine('m', { model })),
    ...['', 'yesterday', '2026-12-01 10:00:00', `2026-12-01T10:00:00Z${long(10)}`, null].map((at) => usageLine('m', { at })),
  ];
  const r = parseTranscriptUsage([...kept, ...dropped, usageLine('syn', { model: '<synthetic>', at: 'not a time' })]);
  assert.deepEqual(r.messages.map((m) => m.id), [long(128), 'Ab_9-x', 'noms']);
  assert.equal(r.skipped, dropped.length, 'each line of the wrong shape is skipped');
  assert.equal(r.usageLines, kept.length + 1, 'a synthetic line is a usage line, left out but not skipped');
});

test('parseTranscriptUsage counts a message id once, with its last line, at its first position', () => {
  const r = parseTranscriptUsage([
    usageLine('a', { output: 1 }), usageLine('b', { input: 7, output: 8, cacheRead: 9, cacheWrite: 10 }), usageLine('a', { output: 2 }), usageLine('a', { input: 5, output: 6, cacheRead: 7, cacheWrite: 8 }),
  ]);
  assert.deepEqual(r.messages.map((m) => [m.id, m.input, m.output, m.cacheRead, m.cacheWrite]), [['a', 5, 6, 7, 8], ['b', 7, 8, 9, 10]]);
  assert.equal(r.usageLines, 4);
});

test('parseTranscriptUsage leaves out synthetic and zero-usage messages, which still count as usage lines', () => {
  const r = parseTranscriptUsage([usageLine('s', { model: '<synthetic>' }), usageLine('z', { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }), usageLine('k')]);
  assert.deepEqual(r.messages.map((m) => m.id), ['k']);
  assert.equal(r.usageLines, 3);
});

test('no transcript text reaches the parser output or the records, and records have exactly the documented keys', () => {
  const sentinel = ['SENT', 'INEL', String(Date.now())].join('-');
  const lines = [
    JSON.stringify({ type: 'user', message: { role: 'user', content: `${sentinel} user text` } }),
    usageLine('m1', { text: `${sentinel} assistant text`, extra: { [`${sentinel}_field`]: sentinel, note: sentinel } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T10:01:00.000Z', message: { id: 'm2', model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', input: { command: sentinel } }], usage: { input_tokens: 1, speed: 'fast' } } }),
  ];
  const parsed = parseTranscriptUsage(lines);
  const records = usageRecords(parsed.messages, { stage: 'build', session: 's1', agent: null, ms: 5, now: '2026-12-02T00:00:00.000Z' });
  assert.doesNotMatch(JSON.stringify(parsed), new RegExp(sentinel));
  assert.doesNotMatch(JSON.stringify(records), new RegExp(sentinel));
  assert.deepEqual(records.map((r) => Object.keys(r)), [RECORD_KEYS, RECORD_KEYS_PREMIUM]);
  const [first] = records;
  assert.ok(first);
  assert.deepEqual(Object.keys(first.slice), ['session', 'agent', 'firstMessageId', 'lastMessageId', 'firstAt', 'lastAt', 'lastContext']);
});

test('usageRecords writes one record per model in first-seen order, sharing run and slice, with ms on the first only', () => {
  const { messages } = parseTranscriptUsage([
    usageLine('a', { model: 'm-x', at: '2026-12-01T00:00:01Z', input: 1, output: 1, cacheRead: 1, cacheWrite: 3, oneHour: 2 }),
    usageLine('b', { model: 'm-y', at: '2026-12-01T00:00:02Z', input: 10, extra: { speed: 'fast' } }),
    usageLine('c', { model: 'm-x', at: '2026-12-01T00:00:03Z', input: 1, output: 1, cacheRead: 1, cacheWrite: 1, extra: { inference_geo: 'us' } }),
  ]);
  const slice = { session: 'S', agent: 'A', firstMessageId: 'a', lastMessageId: 'c', firstAt: '2026-12-01T00:00:01Z', lastAt: '2026-12-01T00:00:03Z', lastContext: 4 };
  const identity = { agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', briefHash: null };
  assert.deepEqual(usageRecords(messages, { stage: 'build', session: 'S', agent: 'A', ms: 42, now: 'NOW' }), [
    { stage: 'build', model: 'm-x', source: 'transcript', input: 2, output: 2, cacheRead: 2, cacheWrite: 4, cacheWrite1h: 2, premium: { fast: 0, usGeo: 1 }, messages: 2, run: 'S:A:c', slice, identity, ms: 42, recordedAt: 'NOW' },
    { stage: 'build', model: 'm-y', source: 'transcript', input: 10, output: 2, cacheRead: 3, cacheWrite: 4, cacheWrite1h: 0, premium: { fast: 1, usGeo: 0 }, messages: 1, run: 'S:A:c', slice, identity, ms: null, recordedAt: 'NOW' },
  ]);
  assert.equal(usageRecords(messages, { stage: 'x', session: 'S', now: 'NOW' })[0]?.run, 'S:main:c');
  assert.deepEqual(usageRecords([], { stage: 'x', session: 'S' }), []);
});

test('findMark takes the newest transcript record with the exact session and agent, across jobs', () => {
  const rec = (session: string, agent: string | null, last: string, recordedAt: string): Record<string, unknown> => ({ source: 'transcript', slice: { session, agent, firstMessageId: 'f', lastMessageId: last, lastAt: `at-${last}` }, recordedAt });
  const jobs = [
    { usage: [rec('S', null, 'm1', '2026-12-01T00:00:00Z'), rec('S', 'A', 'x9', '2026-12-09T00:00:00Z'), { stage: 'spec', tokens: 5, at: '2026-12-10' }] },
    { usage: [rec('S', null, 'm3', '2026-12-03T00:00:00Z'), rec('T', null, 'y', '2026-12-05T00:00:00Z')] },
    { stage: 'build' },
    { usage: [rec('S', null, 'm2', '2026-12-02T00:00:00Z'), { source: 'legacy', tokens: 1, recordedAt: '2026-12-31' }] },
  ];
  assert.deepEqual(findMark(jobs, 'S', null), { lastMessageId: 'm3', lastAt: 'at-m3' });
  assert.deepEqual(findMark(jobs, 'S', 'A'), { lastMessageId: 'x9', lastAt: 'at-x9' });
  assert.equal(findMark(jobs, 'S', 'B'), null);
  assert.equal(findMark(jobs, 'U', null), null);
  assert.equal(findMark([], 'S', null), null);
});

test('sliceAfterMark returns what came after the mark, or falls back to newer timestamps when the mark is gone', () => {
  const msgs = [{ id: 'a', at: '2026-12-01T00:00:01Z' }, { id: 'b', at: '2026-12-01T00:00:02Z' }, { id: 'c', at: '' }, { id: 'd', at: '2026-12-01T00:00:04Z' }];
  assert.deepEqual(untyped(sliceAfterMark, msgs, null), { messages: msgs, fallback: false });
  assert.deepEqual(untyped(sliceAfterMark, msgs, { lastMessageId: 'b', lastAt: 'ignored' }), { messages: msgs.slice(2), fallback: false });
  assert.deepEqual(untyped(sliceAfterMark, msgs, { lastMessageId: 'd', lastAt: '' }), { messages: [], fallback: false });
  assert.deepEqual(untyped(sliceAfterMark, msgs, { lastMessageId: 'gone', lastAt: '2026-12-01T00:00:01Z' }), { messages: [msgs[1], msgs[3]], fallback: true });
  for (const lastAt of ['', undefined, null, 'yesterday']) {
    assert.deepEqual(untyped(sliceAfterMark, msgs, { lastMessageId: 'gone', lastAt }), { messages: [], fallback: true, noTime: true }, `a mark without a usable time recounts nothing (${lastAt})`);
  }
});

const emptyBucket = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 0, cost: null, unpriced: {}, premiumMessages: 0, legacyTokens: 0, legacyCost: null });

test('summarizeUsage sums split kinds and cost, keeps unpriced and legacy tokens apart, by stage and model', () => {
  const pricing = { opus: 15, models: { 'claude-opus-5-5': RATES } };
  const records = [
    { stage: 'spec', model: 'opus', tokens: 1e6, ms: 1, at: 'x' },
    split({ stage: 'build', input: 1e6, cacheWrite: 2e6, cacheWrite1h: 1e6, messages: 3, premium: { fast: 1, usGeo: 2 } }),
    split({ stage: 'constructor', model: 'constructor', output: 10, cacheRead: 5, messages: 1 }),
    { stage: 'build', model: 'x', tokens: 7, source: 'legacy' },
    split({ stage: undefined, model: undefined, input: 1 }),
  ];
  const s = summarizeUsage(records, pricing);
  assert.deepEqual(s.total, { input: 1e6 + 1, output: 10, cacheRead: 5, cacheWrite: 2e6, cacheWrite1h: 1e6, messages: 5, cost: 4 + 5 + 8, unpriced: { constructor: 15, unknown: 1 }, premiumMessages: 3, legacyTokens: 1e6 + 7, legacyCost: 15 });
  assert.deepEqual(Object.keys(s.byStage), ['spec', 'build', 'constructor', 'unknown']);
  assert.deepEqual(s.byStage.spec, { ...emptyBucket(), legacyTokens: 1e6, legacyCost: 15 });
  assert.deepEqual(s.byStage.build, { ...emptyBucket(), input: 1e6, cacheWrite: 2e6, cacheWrite1h: 1e6, messages: 3, cost: 17, premiumMessages: 3, legacyTokens: 7 });
  assert.deepEqual(s.byStage.constructor, { ...emptyBucket(), output: 10, cacheRead: 5, messages: 1, unpriced: { constructor: 15 } });
  assert.deepEqual(Object.keys(s.byModel), ['opus', 'claude-opus-5-5', 'constructor', 'x', 'unknown']);
  assert.deepEqual(s.byModel.x, { ...emptyBucket(), legacyTokens: 7 });
  for (const none of [null, undefined, []]) assert.deepEqual(summarizeUsage(none, pricing), { total: emptyBucket(), byStage: {}, byModel: {}, byCli: {} });
  assert.equal(summarizeUsage(records, {}).total.cost, null, 'nothing priced gives null, not 0');
});

// Values JSON.parse can give, and a few that it cannot, for the never-throws checks of the identity functions.
const IDENTITY_HOSTILE = [undefined, null, [null], 'x', 7, true, [], {}, { identity: null }, { identity: [null] }, { slice: 'x' }, { identity: { agent: ['a'] }, slice: { firstAt: 7 } }];
const UNKNOWN_IDENTITY = { agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', briefHash: null };
const UNKNOWN_RUN = { ...UNKNOWN_IDENTITY, startedAt: null, endedAt: null };

test('parseTranscriptUsage keeps each message\'s CLI version when it has the version shape, else null, from its last line', () => {
  const versions = parseTranscriptUsage([
    usageLine('a', { version: '2.1.340' }),
    usageLine('b', { version: '2.1 340' }),
    usageLine('c', { version: 'x'.repeat(33) }),
    usageLine('d', { version: 7 }),
    usageLine('e'),
    usageLine('f', { version: '1.0.0' }),
    usageLine('f', { version: '1.0.1' }),
  ]);
  assert.deepEqual(versions.messages.map((m) => [m.id, m.version]), [['a', '2.1.340'], ['b', null], ['c', null], ['d', null], ['e', null], ['f', '1.0.1']]);
  assert.equal(versions.skipped, 0, 'a bad version never makes a line skipped');
  const [firstVersion] = versions.messages;
  assert.ok(firstVersion);
  assert.deepEqual(Object.keys(firstVersion).slice(-2), ['usGeo', 'version']);
});

// Each row: the flags, the transcript's values, the identity expected (agent, CLI, version) and the warnings expected.
type IdentityRow = [Record<string, unknown>, Record<string, unknown> | null, [string, string, string], string[]];
const IDENTITY_ROWS: IdentityRow[] = [
  [{ agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.340' }, { agentType: 'factory-spec', version: '9.9.9' }, ['factory-builder', 'claude-code', '2.1.340'],
    ["Warning: --agent factory-builder differs from the transcript's agent type factory-spec; factory-builder was recorded."]],
  [{}, { agentType: 'software-factory:factory-builder', version: '2.1.340' }, ['software-factory:factory-builder', 'unknown', '2.1.340'], []],
  [{ agent: 'bad name', cliVersion: '' }, { agentType: 'factory-qa', version: '2.0.1' }, ['factory-qa', 'unknown', '2.0.1'],
    ['Warning: the --agent value is not of the expected shape; it was not recorded.', 'Warning: the --cli-version value is not of the expected shape; it was not recorded.']],
  [{ cli: true }, null, ['unknown', 'unknown', 'unknown'], ['Warning: the --cli value is not of the expected shape; it was not recorded.']],
  [{ agent: 'orchestrator', cli: 'Claude-Code' }, { agentType: 7, version: null }, ['orchestrator', 'unknown', 'unknown'], ['Warning: the --cli value is not of the expected shape; it was not recorded.']],
];

test('resolveRunIdentity takes a valid flag, then a valid transcript value, then unknown, and warns about dropped flags and disagreements', () => {
  for (const [flags, transcript, [agent, cli, cliVersion], warnings] of IDENTITY_ROWS) {
    const r = resolveRunIdentity({ flags, transcript, briefHash: null });
    assert.deepEqual(r, { identity: { agent, cli, cliVersion, briefHash: null }, warnings }, JSON.stringify(flags));
  }
  assert.deepEqual(resolveRunIdentity({ flags: { agent: 'factory-builder' }, transcript: { agentType: 'software-factory:factory-builder' } }).warnings, []);
  assert.equal(resolveRunIdentity({ briefHash: 'a'.repeat(64) }).identity.briefHash, 'a'.repeat(64));
  for (const briefHash of ['A'.repeat(64), 'a'.repeat(63), 42]) assert.equal(resolveRunIdentity({ briefHash }).identity.briefHash, null, String(briefHash));
  const inherited = Object.create({ agent: 'factory-builder' });
  assert.equal(resolveRunIdentity({ flags: inherited }).identity.agent, 'unknown', 'an inherited flag is not read');
  assert.deepEqual(resolveRunIdentity({ flags: { agent: undefined } }).warnings, [], 'a flag whose value is undefined was not given');
});

test('resolveRunIdentity never throws, and gives unknown for null and non-plain parts', () => {
  const none = { identity: UNKNOWN_IDENTITY, warnings: [] };
  for (const input of [null, [null], { flags: null, transcript: [null] }, { flags: [null] }, { flags: 'x', transcript: 7, briefHash: [null] }, undefined]) {
    assert.deepEqual(resolveRunIdentity(input), none, JSON.stringify(input));
  }
  for (const input of IDENTITY_HOSTILE) assert.doesNotThrow(() => resolveRunIdentity(input));
});

test('briefFileFor names the brief each stage\'s agent reads, and null for anything else', () => {
  const table = { intake: 'brief-intake.md', design: 'brief-design.md', spec: 'brief-spec.md', grill: 'brief-grill.md', build: 'brief-builder.md', review: 'brief-reviewers.md', approve: 'brief.md', decompose: 'brief.md' };
  for (const [stage, file] of Object.entries(table)) assert.equal(briefFileFor(stage), file, stage);
  const throwing = { toString() { throw new Error('x'); } };
  for (const stage of [Symbol('x'), throwing, 'orchestrator', 'retro', 'gate', 'constructor', 'Build', null, [null], undefined, 7, ['build']]) {
    assert.equal(briefFileFor(stage), null, typeof stage === 'symbol' ? 'symbol' : String(Array.isArray(stage) ? stage : typeof stage));
  }
  for (const file of new Set(Object.values(table))) assert.ok(file === 'brief.md' || BRIEF_ROLES.includes(file.slice(6, -3)), file);
});

test('usageRecords gives every record its own identity copy and the slice its first message\'s time; runIdentity reads them back', () => {
  const { messages } = parseTranscriptUsage([
    usageLine('a', { model: 'm-x', at: '2026-12-01T00:00:01Z', version: '2.1.339' }),
    usageLine('b', { model: 'm-y', at: '2026-12-01T00:00:02Z', version: '2.1.340' }),
    usageLine('c', { model: 'm-x', at: '2026-12-01T00:00:03Z', version: '2.1.340' }),
  ]);
  const ID = { agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.340', briefHash: 'a'.repeat(64) };
  const records = usageRecords(messages, { stage: 'build', session: 'S', agent: 'A', now: 'NOW', identity: ID });
  assert.equal(records.length, 2);
  for (const r of records) assert.deepEqual(runIdentity(r), { ...ID, startedAt: '2026-12-01T00:00:01Z', endedAt: '2026-12-01T00:00:03Z' });
  assert.deepEqual(records.map((r) => [r.run, r.slice.session, r.slice.agent, r.slice.lastMessageId, r.slice.lastAt]), [['S:A:c', 'S', 'A', 'c', '2026-12-01T00:00:03Z'], ['S:A:c', 'S', 'A', 'c', '2026-12-01T00:00:03Z']]);
  const [r0, r1] = records;
  assert.ok(r0 && r1);
  r0.identity.agent = 'changed';
  assert.equal(r1.identity.agent, 'factory-builder', 'no two records share the identity object');
  assert.notEqual(r0.identity, ID);
  for (const identity of [undefined, null, [null], 'x', { agent: 'a b' }]) {
    assert.deepEqual(usageRecords(messages, { stage: 'build', session: 'S', identity })[0]?.identity, UNKNOWN_IDENTITY, JSON.stringify(identity));
  }

  const summary = summarizeUsage(usageRecords(messages, { stage: 'build', session: 'S', agent: 'A', now: 'NOW', identity: ID }), {});
  assert.equal(summary.byCli['claude-code']?.messages, 3, 'both records of a two-model call land under its CLI');
});

test('runIdentity reads records written before identity as unknown, and never throws', () => {
  assert.deepEqual(runIdentity({ stage: 'spec', model: 'opus', tokens: 5 }), UNKNOWN_RUN);
  assert.deepEqual(runIdentity({ source: 'transcript', slice: { session: 'S', agent: null, lastAt: '2026-12-01T00:00:03Z' } }), { ...UNKNOWN_RUN, endedAt: '2026-12-01T00:00:03Z' });
  assert.deepEqual(runIdentity({ identity: { agent: 'a b', cli: 'X', cliVersion: '', briefHash: 'z' } }), UNKNOWN_RUN);
  assert.deepEqual(runIdentity({ slice: { firstAt: 'yesterday', lastAt: null } }), UNKNOWN_RUN);
  for (const record of IDENTITY_HOSTILE) {
    assert.doesNotThrow(() => runIdentity(record));
    assert.deepEqual(runIdentity(record), UNKNOWN_RUN, JSON.stringify(record));
  }
});

test('summarizeUsage groups by CLI, with legacy and identity-less records under unknown and free-text CLI names kept as own keys', () => {
  const withCli = (cli: string, o: Record<string, unknown> = {}): Record<string, unknown> => split({ identity: { agent: 'a', cli, cliVersion: '1', briefHash: null }, ...o });
  const records = [
    { stage: 'spec', model: 'opus', tokens: 5 },
    split({ input: 7 }),
    withCli('claude-code', { input: 3 }),
    withCli('constructor', { output: 4 }),
    withCli('__proto__', { cacheRead: 2 }),
  ];
  const s = summarizeUsage(records, {});
  assert.deepEqual(Object.keys(s), ['total', 'byStage', 'byModel', 'byCli']);
  assert.deepEqual(Object.keys(s.byCli), ['unknown', 'claude-code', 'constructor']);
  assert.deepEqual(s.byCli.unknown, { ...emptyBucket(), input: 7, cacheRead: 2, messages: 2, unpriced: { 'claude-opus-5-5': 9 }, legacyTokens: 5 });
  assert.deepEqual(s.byCli.constructor, { ...emptyBucket(), output: 4, messages: 1, unpriced: { 'claude-opus-5-5': 4 } });
  assert.equal(Object.hasOwn(s.byCli, '__proto__'), false);
  assert.equal(Object.getPrototypeOf(s.byCli), Object.prototype);
  const without = summarizeUsage(records.map((r) => { const { identity, ...rest } = r; return rest; }), {});
  for (const key of ['total', 'byStage', 'byModel'] as const) assert.deepEqual(s[key], without[key], key);
});

test('runsByStage lists each stage\'s runs by agent, CLI and version, with their models and distinct runs', () => {
  const ID_B = { agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.340', briefHash: null };
  const ID_Q = { agent: 'factory-reviewer-qa', cli: 'claude-code', cliVersion: '2.1.340', briefHash: null };
  const RUNS = [
    { stage: 'spec', model: 'opus', tokens: 5 },
    split({ stage: 'build', model: 'claude-opus-5-5', run: 'S:A:c', identity: ID_B }),
    split({ stage: 'build', model: 'claude-haiku-5-5', run: 'S:A:c', identity: ID_B }),
    split({ stage: 'review', model: 'claude-sonnet-5-5', run: 'S:Q1:x', identity: ID_Q }),
    { stage: 'spec', model: 'opus', tokens: 7, source: 'legacy' },
    split({ stage: 'build', model: 'claude-opus-5-5', run: 'S:A:c', identity: ID_B }),
    split({ stage: 'review', model: 'claude-sonnet-5-5', run: 'S:Q2:y', identity: ID_Q }),
  ];
  assert.deepEqual(runsByStage(RUNS), [
    { stage: 'spec', agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', models: ['opus'], runs: 2 },
    { stage: 'build', agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.340', models: ['claude-opus-5-5', 'claude-haiku-5-5'], runs: 1 },
    { stage: 'review', agent: 'factory-reviewer-qa', cli: 'claude-code', cliVersion: '2.1.340', models: ['claude-sonnet-5-5'], runs: 2 },
  ]);
  assert.deepEqual(runsByStage([{ stage: '', model: 7 }, split({ stage: 'constructor', model: 'constructor', run: 7 }), split({ stage: 'constructor', model: 'constructor', run: 7 })]), [
    { stage: 'unknown', agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', models: ['unknown'], runs: 1 },
    { stage: 'constructor', agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', models: ['constructor'], runs: 2 },
  ]);
  for (const none of [[], null, [null], 'x']) assert.deepEqual(runsByStage(none), [], JSON.stringify(none));
  for (const records of [undefined, 7, {}, [[null]], IDENTITY_HOSTILE]) assert.doesNotThrow(() => runsByStage(records));
});

test('summarizeUsage keeps a model named __proto__ as an ordinary key', () => {
  const s = summarizeUsage([split({ stage: '__proto__', model: '__proto__', input: 2 })], {});
  assert.deepEqual(Object.keys(s.byStage), ['__proto__']);
  assert.equal(Object.getPrototypeOf(s.byStage), Object.prototype);
  assert.deepEqual(JSON.parse(JSON.stringify(s.total.unpriced)), JSON.parse('{"__proto__":2}'));
});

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

test('computeStats reports usage by job with cost per changed line, the pricing used and its errors', () => {
  const pricing = { source: 'https://example.invalid/pricing', asOf: '2026-12-06', models: { 'claude-opus-5-5': RATES, broken: { input: 1 }, 'a-bad': [] } };
  const s = computeStats([
    { id: 'j1', stage: 'merged', usage: [split({ input: 1e6 })], lastGate: { stats: { files: 1, added: 300, removed: 100 } } },
    { id: 'j2', stage: 'build', usage: [split({ output: 1e6 })] },
    { id: 'j3', stage: 'build', usage: [{ stage: 'spec', model: 'opus', tokens: 5 }], lastGate: { stats: { files: 0, added: 0, removed: 0 } } },
    { id: 'j4', stage: 'build' },
  ], pricing);
  assert.equal(s.merged, 1, 'the non-usage fields are kept');
  assert.equal(s.usage.total.cost, 24);
  assert.deepEqual(Object.keys(s.usage.byJob), ['j1', 'j2', 'j3', 'j4']);
  assert.deepEqual([s.usage.byJob.j1?.changedLines, s.usage.byJob.j1?.costPerChangedLine], [400, 4 / 400]);
  assert.deepEqual([s.usage.byJob.j2?.changedLines, s.usage.byJob.j2?.costPerChangedLine], [null, null]);
  assert.deepEqual([s.usage.byJob.j3?.changedLines, s.usage.byJob.j3?.costPerChangedLine, s.usage.byJob.j3?.legacyTokens], [0, null, 5]);
  assert.deepEqual(s.usage.byJob.j4, { ...emptyBucket(), changedLines: null, costPerChangedLine: null });
  assert.equal(s.costPerChangedLine, 4 / 400, 'only jobs with both a cost and changed lines');
  assert.deepEqual(s.pricing, { source: 'https://example.invalid/pricing', asOf: '2026-12-06' });
  assert.deepEqual(s.pricingErrors, ['a-bad', 'broken']);
  for (const gone of ['tokens', 'cost', 'tokensByStage', 'tokensByModel']) assert.equal(Object.hasOwn(s, gone), false, gone);
});

test('computeStats with no usage, no pricing, or a pricing.models that is not an object', () => {
  const empty = computeStats([{ stage: 'build' }, { stage: 'build', usage: [] }]);
  assert.deepEqual(empty.usage.total, emptyBucket());
  assert.equal(empty.costPerChangedLine, null);
  assert.deepEqual(empty.pricing, { source: null, asOf: null });
  assert.deepEqual(empty.pricingErrors, []);
  for (const models of [[], 'x']) {
    const s = computeStats([{ id: 'j', stage: 'build', usage: [split({ input: 5 })] }], { models });
    assert.equal(s.usage.total.cost, null);
    assert.deepEqual(s.usage.total.unpriced, { 'claude-opus-5-5': 5 });
    assert.deepEqual(s.pricingErrors, ['models']);
  }
});
 // T(0) = '2026-12-01T10:00:00.000Z'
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

test('usageRecords stores the last message\'s context size on every record of the call', () => {
  const at = (s: number): string => `2026-12-01T00:00:0${s}Z`;
  // Messages missing fields, with a negative one, as a damaged record would give.
  const records = untyped(usageRecords, [
    { id: 'a', at: at(1), model: 'm-x', input: 9, output: 9, cacheRead: 9, cacheWrite: 9, cacheWrite1h: 0 },
    { id: 'b', at: at(2), model: 'm-y', input: -5, output: 2, cacheRead: 3, cacheWrite: undefined, cacheWrite1h: 0 },
  ], { stage: 'build', session: 'S', agent: 'A', now: 'NOW_T12' });
  assert.ok(Array.isArray(records));
  assert.deepEqual(records.map((r) => dig(r, 'slice', 'lastContext')), [5, 5], 'a missing or negative field counts 0, and all records share it');
  const one = usageRecords(parseTranscriptUsage([usageLine('m')]).messages, { stage: 'build', session: 'S', agent: 'A', now: 'NOW_T12' });
  const [one0] = one;
  assert.ok(one0);
  assert.equal(one0.slice.lastContext, 10);
  assert.deepEqual(Object.keys(one0.slice), ['session', 'agent', 'firstMessageId', 'lastMessageId', 'firstAt', 'lastAt', 'lastContext']);
  assert.deepEqual(Object.keys(one0), RECORD_KEYS);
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

const REVIEW_RULES = ['heading-without-verdict', 'verdict-contradicts-heading', 'nothing-checked', 'fail-without-findings', 'finding-without-repeats'];

test('REVIEW_SLOPPY_RULES: the five frozen rules checkReview can raise, each raised by some review (#241 AC1 a)', () => {
  assert.deepEqual(REVIEW_SLOPPY_RULES, REVIEW_RULES);
  assert.ok(Object.isFrozen(REVIEW_SLOPPY_RULES));
  const checked = '\n\n## What I checked\n- read the diff\n';
  const raised = (text: string, verdict: string): string[] => checkReview(text, verdict).map((p) => p.rule);
  const cases: Record<string, string[]> = {
    'heading-without-verdict': raised(`# Review${checked}`, 'pass'),
    'verdict-contradicts-heading': raised(`# Review: FAIL${checked}`, 'pass'),
    'nothing-checked': raised('# Review: PASS\n', 'pass'),
    'fail-without-findings': raised(`# Review: FAIL${checked}`, 'fail'),
    'finding-without-repeats': raised(`# Review: FAIL${checked}\n## Findings\n\n### One\nBroken.\n`, 'fail'),
  };
  for (const rule of REVIEW_SLOPPY_RULES) assert.ok(cases[rule]?.includes(rule), `${rule}: ${cases[rule]}`);
});

test('REVIEW_SLOPPY_RULES: holds every rule literal in checkReview, so a verdict refusal always records (#241 AC1 b)', () => {
  const lines = coreSource().split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('export function checkReview('));
  assert.ok(start >= 0, 'checkReview not found');
  const end = start + lines.slice(start).findIndex((l) => l === '}');
  const rules = [...lines.slice(start, end + 1).join('\n').matchAll(/rule: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(rules)].sort(), [...REVIEW_SLOPPY_RULES].sort());
});

const BARE_STALL = { kind: 'gate-stall', stage: 'build', round: null, at: null };

test('sloppyEntry: copies the stage, keeps a safe round, a non-empty at and a pattern-safe detail, and refuses unknown kinds (AC2)', () => {
  for (const opts of [null, [null], undefined, 'x', 7, []]) assert.deepEqual(sloppyEntry('gate-stall', opts), BARE_STALL, JSON.stringify(opts));
  assert.deepEqual(untyped(sloppyEntry, 'gate-stall'), BARE_STALL);
  assert.deepEqual(sloppyEntry('spec-unchanged', { round: 2, at: 'T', detail: 'spec round 2' }), { kind: 'spec-unchanged', stage: 'spec', round: 2, at: 'T', detail: 'spec round 2' });
  for (const round of [1.5, '2', NaN, 2 ** 53, null]) assert.equal(sloppyEntry('gate-stall', { round }).round, null, String(round));
  assert.equal(sloppyEntry('gate-stall', { round: 0 }).round, 0);
  for (const at of ['', 7, null, ['T']]) assert.equal(sloppyEntry('gate-stall', { at }).at, null, JSON.stringify(at));
  for (const kind of ['constructor', '__proto__', 'toString', '', 'criterion-not-met', undefined, null, 7]) {
    assert.throws(() => sloppyEntry(kind, { round: 1 }), (e: unknown) => e instanceof Error && e.message === `Unknown sloppy-work kind: ${String(kind)}`, String(kind));
  }
});

test('detectedSloppy: maps each loop rule, gate stall and build-note problem to a kind, in order, duplicates kept (AC3)', () => {
  const spec = detectedSloppy('spec-loop', { rules: ['repeated', 'unchanged', 'same-failure'], specRound: 2 });
  assert.deepEqual(spec, ['spec-repeated', 'spec-unchanged', 'spec-same-failure'].map((kind) => ({ kind, detail: 'spec round 2' })));
  for (const specRound of [undefined, null, 0, -1, 1.5, '2']) assert.deepEqual(detectedSloppy('spec-loop', { rules: ['repeated'], specRound }), [{ kind: 'spec-repeated' }], String(specRound));
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['other', 7, null, 'repeated'], specRound: 1 }), [{ kind: 'spec-repeated', detail: 'spec round 1' }]);
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['repeated'], failed: ['code', 'qa'] }), [{ kind: 'rework-repeated', detail: 'code, qa' }]);
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['unchanged'], failed: 'code' }), [{ kind: 'rework-unchanged' }]);
  for (const failed of [undefined, [], [7]]) assert.deepEqual(detectedSloppy('review-loop', { rules: ['unchanged'], failed }), [{ kind: 'rework-unchanged' }], JSON.stringify(failed));
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['repeated'], failed: ['code', 7] }), [{ kind: 'rework-repeated', detail: 'code' }]);
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['same-failure'], failed: ['code'] }), []);
  assert.deepEqual(detectedSloppy('gate', { rule: 'stall' }), [{ kind: 'gate-stall' }]);
  for (const rule of ['cap', 'retry', undefined, 'constructor']) assert.deepEqual(detectedSloppy('gate', { rule }), [], String(rule));
  assert.deepEqual(detectedSloppy('build-note', { problems: [
    { rule: 'cited-file-missing', message: 'x', criterion: 'AC1' }, { rule: 'criterion-not-met', message: 'y', criterion: 'AC2' }, null,
    { rule: 'cited-file-missing', message: 'z', criterion: 'AC1' }, { rule: 'no-evidence', message: 'w', criterion: 7 },
  ] }), [{ kind: 'cited-file-missing', detail: 'AC1' }, { kind: 'cited-file-missing', detail: 'AC1' }, { kind: 'no-evidence' }]);
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'gate-stall', message: 'x' }, { rule: 'spec-repeated', message: 'y' }] }), []);
  assert.deepEqual(detectedSloppy('build-note', { problems: [
    { rule: 'spec-missing' }, { rule: 'no-criteria' }, { rule: 'rework-unchanged' }, { rule: 'constructor' }, { rule: 7 }, ['no-evidence'], 'no-evidence',
  ] }), []);
  assert.deepEqual(detectedSloppy('build-note', { problems: NOTE_KINDS.map((rule) => ({ rule, message: 'm' })) }), NOTE_KINDS.map((kind) => ({ kind })));
  for (const [source, facts] of [
    ['grill', { rules: ['repeated'] }], ['', { rules: ['repeated'] }], [null, { rules: ['repeated'] }], ['constructor', { rules: ['repeated'] }],
    ['spec-loop', null], ['spec-loop', undefined], ['spec-loop', [null]], ['spec-loop', 'x'], ['spec-loop', { rules: 'repeated', specRound: 2 }],
    ['review-loop', { failed: ['code'] }], ['build-note', { problems: {} }], ['gate', null],
  ]) assert.deepEqual(detectedSloppy(source, facts), [], `${source} ${JSON.stringify(facts)}`);
  const hostile = { get rules() { throw new Error('boom'); } };
  assert.deepEqual(detectedSloppy('spec-loop', hostile), []);
});
const ALL_FIVE = REVIEW_RULES.map((rule) => ({ rule }));
const THREE = ['verdict-contradicts-heading', 'nothing-checked', 'fail-without-findings'].map((rule) => ({ rule }));
// Each case: its label, the source, the facts, and the items detectedSloppy should give.
type RefusalCase = [string, string, unknown, { kind: string; detail?: string }[]];
const REFUSAL_CASES: RefusalCase[] = [
  ['AC2 spec-missing', 'spec-done', { rule: 'spec-missing' }, [{ kind: 'spec-missing' }]],
  ['AC2 no-criteria', 'spec-done', { rule: 'no-criteria' }, [{ kind: 'spec-no-criteria' }]],
  ...['spec-no-criteria', 'gate-stall', 'spec-repeated', 'NO-CRITERIA', 'constructor', undefined, 7, ['no-criteria']]
    .map((rule): RefusalCase => [`AC2 rule ${JSON.stringify(rule)}`, 'spec-done', { rule }, []]),
  ['S1 missing', 'spec-done', {}, []],
  ['S1 twice', 'spec-done', { rule: ['spec-missing', 'no-criteria'] }, []],
  ['S1 stray', 'spec-done', { rule: 'no-criteria', note: 'x' }, [{ kind: 'spec-no-criteria' }]],
  ['AC3 missing with round', 'grill', { missing: true, specRound: 3 }, [{ kind: 'grill-missing', detail: 'spec round 3' }]],
  ...[0, -1, 1.5, '2', null, undefined, 2 ** 53, 'two']
    .map((specRound): RefusalCase => [`AC3 specRound ${String(specRound)}`, 'grill', { missing: true, specRound }, [{ kind: 'grill-missing' }]]),
  ...['true', 1, [true]].map((missing): RefusalCase => [`AC3 missing ${JSON.stringify(missing)}`, 'grill', { missing, specRound: 2 }, []]),
  ['S2 missing', 'grill', { specRound: 2 }, []],
  ['S2 twice', 'grill', { missing: [true, true], specRound: 2 }, []],
  ['S2 stray: missing wins', 'grill', { missing: true, specRound: 2, beyond: [P], format: ['x'] }, [{ kind: 'grill-missing', detail: 'spec round 2' }]],
  ['round=max', 'grill', { missing: true, specRound: 9007199254740991 }, [{ kind: 'grill-missing', detail: 'spec round 9007199254740991' }]],
  ['round=max+1', 'grill', { missing: true, specRound: 9007199254740992 }, [{ kind: 'grill-missing' }]],
  ['S3 missing', 'grill', { beyond: [], lessonRows: [], format: [] }, []],
  ['S3 twice', 'grill', { beyond: [P, P], lessonRows: [P, P], format: ['a', 'b'] }, [{ kind: 'grill-refused', detail: 'probes beyond, lesson rows, format' }]],
  ['S3 stray: not arrays', 'grill', { beyond: 'x', lessonRows: {}, format: null }, []],
  ['S3 stray: key order', 'grill', { format: ['x'], beyond: [P] }, [{ kind: 'grill-refused', detail: 'probes beyond, format' }]],
  ['AC3 specRound not read when refused', 'grill', { lessonRows: [P], specRound: 2 }, [{ kind: 'grill-refused', detail: 'lesson rows' }]],
  ['beyond any', 'grill', { beyond: [P] }, [{ kind: 'grill-refused', detail: 'probes beyond' }]],
  ['lesson any', 'grill', { lessonRows: [P] }, [{ kind: 'grill-refused', detail: 'lesson rows' }]],
  ['format any', 'grill', { format: ['x'] }, [{ kind: 'grill-refused', detail: 'format' }]],
  ['AC11 earlier gaps', 'grill', { earlierGaps: [P] }, [{ kind: 'grill-refused', detail: 'earlier gaps' }]],
  ['AC11 all four', 'grill', { beyond: [P], lessonRows: [P], earlierGaps: [P], format: ['x'] }, [{ kind: 'grill-refused', detail: 'probes beyond, lesson rows, earlier gaps, format' }]],
  ['E9.12 AC5 sections checked', 'grill', { sectionsChecked: [P] }, [{ kind: 'grill-refused', detail: 'sections checked' }]],
  ['E9.12 AC5 all five', 'grill', { beyond: [P], lessonRows: [P], earlierGaps: [P], format: ['x'], sectionsChecked: [P] },
    [{ kind: 'grill-refused', detail: 'probes beyond, lesson rows, earlier gaps, format, sections checked' }]],
  ['E9.12 AC5 sections checked empty', 'grill', { sectionsChecked: [] }, []],
  ['#508 tool probes', 'grill', { toolProbes: [P] }, [{ kind: 'grill-refused', detail: 'tool probes' }]],
  ['#508 sections checked and tool probes', 'grill', { sectionsChecked: [P], toolProbes: [P] }, [{ kind: 'grill-refused', detail: 'sections checked, tool probes' }]],
  ['AC11 earlier gaps a string', 'grill', { earlierGaps: 'x' }, []],
  ['AC11 earlier gaps an object', 'grill', { earlierGaps: {} }, []],
  ['AC11 missing wins over earlier gaps', 'grill', { missing: true, specRound: 2, earlierGaps: [P] }, [{ kind: 'grill-missing', detail: 'spec round 2' }]],
  ['S4 missing', 'verdict', {}, []],
  ['S4 twice: missing wins', 'verdict', { missing: true, reviewer: 'code', problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-missing', detail: 'code' }]],
  ['S4 stray', 'verdict', { missing: 1, reviewer: 'code' }, []],
  ['name any: code', 'verdict', { missing: true, reviewer: 'code' }, [{ kind: 'review-missing', detail: 'code' }]],
  ...['', 7, 'a/b', undefined].map((reviewer): RefusalCase => [`name any: ${JSON.stringify(reviewer)}`, 'verdict', { missing: true, reviewer }, [{ kind: 'review-missing' }]]),
  ['S5 missing: empty', 'verdict', { reviewer: 'code', problems: [] }, []],
  ['S5 missing: none', 'verdict', { reviewer: 'code' }, []],
  ['S5 twice', 'verdict', { reviewer: 'code', problems: [{ rule: 'finding-without-repeats' }, { rule: 'finding-without-repeats' }] }, [{ kind: 'review-refused', detail: 'code: finding-without-repeats' }]],
  ['S5 stray: not items', 'verdict', { reviewer: 'code', problems: [null, 'nothing-checked', { rule: 7 }, { rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'code: nothing-checked' }]],
  ['S5 stray: an object', 'verdict', { reviewer: 'code', problems: {} }, []],
  ['S5 stray: first-seen order', 'verdict', { reviewer: 'code', problems: [{ rule: 'nothing-checked' }, { rule: 'heading-without-verdict' }] }, [{ kind: 'review-refused', detail: 'code: nothing-checked, heading-without-verdict' }]],
  ['who any: line feed', 'verdict', { reviewer: 'code' + String.fromCharCode(10), problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ['who any: none', 'verdict', { problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ['who any: slash', 'verdict', { reviewer: 'a/b', problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ['who any: empty', 'verdict', { reviewer: '', problems: [{ rule: 'nothing-checked' }] }, [{ kind: 'review-refused', detail: 'nothing-checked' }]],
  ...REVIEW_RULES.map((rule): RefusalCase => [`check any: ${rule}`, 'verdict', { reviewer: 'code', problems: [{ rule }] }, [{ kind: 'review-refused', detail: `code: ${rule}` }]]),
  ...['gate-stall', 'spec-repeated', 'criterion-not-met', 'constructor']
    .map((rule): RefusalCase => [`check any: ${rule}`, 'verdict', { reviewer: 'code', problems: [{ rule }] }, []]),
  ['check any: all five', 'verdict', { reviewer: 'code', problems: ALL_FIVE }, [{ kind: 'review-refused' }]],
  ['who any: exactly 80', 'verdict', { reviewer: 'abcdefghijk', problems: THREE }, [{ kind: 'review-refused', detail: 'abcdefghijk: verdict-contradicts-heading, nothing-checked, fail-without-findings' }]],
  ['who any: 81', 'verdict', { reviewer: 'abcdefghijkl', problems: THREE }, [{ kind: 'review-refused', detail: 'verdict-contradicts-heading, nothing-checked, fail-without-findings' }]],
  ['AC4 one entry where an entry per problem gives four', 'verdict', { reviewer: 'code', problems: [
    { rule: 'verdict-contradicts-heading' }, { rule: 'nothing-checked' }, { rule: 'finding-without-repeats' }, { rule: 'finding-without-repeats' },
  ] }, [{ kind: 'review-refused', detail: 'code: verdict-contradicts-heading, nothing-checked, finding-without-repeats' }]],
];

test('detectedSloppy: spec-done, grill and verdict refusals give at most one item each (#241 AC2 to AC4, Boundary probes)', () => {
  for (const [label, source, facts, want] of REFUSAL_CASES) assert.deepEqual(detectedSloppy(source, facts), want, label);
  const longest = 'code: verdict-contradicts-heading, nothing-checked, finding-without-repeats';
  assert.equal(longest.length, 75);
  assert.equal('probes beyond, lesson rows, format'.length, 34);
  assert.equal('probes beyond, lesson rows, earlier gaps, format'.length, 48);
  assert.equal('abcdefghijk: verdict-contradicts-heading, nothing-checked, fail-without-findings'.length, 80);
});

test('detectedSloppy: the new sources never throw, and the old ones never emit their kinds (#241 AC5)', () => {
  const throwing = (key: string): object => ({ get [key]() { throw new Error('boom'); } });
  for (const source of ['spec-done', 'grill', 'verdict']) {
    for (const facts of [null, undefined, [null], 'x', 7, throwing('rule'), throwing('missing'), throwing('problems')]) {
      assert.deepEqual(detectedSloppy(source, facts), [], `${source} ${String(facts)}`);
    }
  }
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'spec-missing' }, { rule: 'review-refused' }, { rule: 'grill-refused' }] }), []);
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['spec-missing', 'grill-missing'] }), []);
});

test('detectedSloppy: every refusal item round-trips through sloppyEntry and counts once in sloppyRates (#241 AC6)', () => {
  for (const [label, , , want] of REFUSAL_CASES) {
    for (const item of want) {
      assert.ok(isSloppyKind(item.kind), item.kind);
      const { stage } = SLOPPY_WORK_KINDS[item.kind];
      const entry = sloppyEntry(item.kind, { round: 1, at: 'T', detail: item.detail });
      assert.deepEqual(entry, { kind: item.kind, stage, round: 1, at: 'T', ...(item.detail === undefined ? {} : { detail: item.detail }) }, label);
      const r = sloppyRates([{ history: [{ stage }], sloppyWork: [entry] }]);
      assert.deepEqual([r.byStage[stage]?.occurrences, r.byStage[stage]?.visits, r.byKind], [1, 1, { [item.kind]: 1 }], label);
    }
  }
});
// A SloppyRates whose kind keys may be any string, as the core's own result type has them.
const isSloppyKind = (kind: string): kind is keyof typeof SLOPPY_WORK_KINDS => Object.hasOwn(SLOPPY_WORK_KINDS, kind);
const rates = (spec: SloppyRate, build: SloppyRate, byKind: Record<string, number> = {}, grill: SloppyRate = counts(), review: SloppyRate = counts()): SloppyRates => ({ byStage: { spec, build, grill, review }, byKind });

test('sloppyRates: occurrences over visits per stage, pooled across jobs, never throwing (AC5, AC20)', () => {
  const none = rates(counts(), counts());
  for (const jobs of [null, undefined, [null], 'x', [], [7, 'x', []], {}]) assert.deepEqual(rated(jobs), none, JSON.stringify(jobs));
  assert.deepEqual(Object.keys(rated([]).byStage), ['spec', 'build', 'grill', 'review']);
  for (const jobs of [null, [null]]) assert.deepEqual(Object.keys(rated(jobs).byStage), ['spec', 'build', 'grill', 'review'], JSON.stringify(jobs));
  const twice = [{ history: [{ stage: 'review' }], sloppyWork: [untyped(sloppyEntry, 'review-refused'), untyped(sloppyEntry, 'review-refused')] }];
  assert.deepEqual(rated(twice).byStage.review, { occurrences: 2, visits: 1, rate: 2 }, 'a review rate may pass 1 (#241 AC7)');
  for (const sloppyWork of [undefined, null, {}, 'x']) {
    assert.deepEqual(rated([{ history: visits('build'), sloppyWork }]), rates(counts(), counts(0, 1, 0)), JSON.stringify(sloppyWork));
  }
  assert.deepEqual(rated([{ sloppyWork: undefined }]), none);
  assert.deepEqual(rated([{ sloppyWork: [stall()] }]), rates(counts(), counts(1, 0, 0), { 'gate-stall': 1 }));
  const a = { history: [{ stage: 'build' }], sloppyWork: [sloppyEntry('gate-stall', { round: 1, at: 'T' })] };
  const b = { history: [{ stage: 'build' }, { stage: 'build' }, { stage: 'build' }], sloppyWork: [] };
  assert.deepEqual(rated([a, b]).byStage.build, { occurrences: 1, visits: 4, rate: 0.25 });
  const hostile = [{ get history() { throw new Error('boom'); } }];
  assert.deepEqual(rated(hostile), none);
});

test('sloppyRates: every kind round-trips through sloppyEntry to one occurrence of its stage (AC6)', () => {
  for (const kind of Object.keys(SLOPPY_WORK_KINDS)) {
    assert.ok(isSloppyKind(kind), kind);
    const { stage } = SLOPPY_WORK_KINDS[kind];
    for (const entry of [sloppyEntry(kind, { round: 1, at: 'T', detail: 'AC1' }), untyped(sloppyEntry, kind)]) {
      const r = rated([{ history: [{ stage, at: 'T' }], sloppyWork: [entry] }]);
      assert.deepEqual(r.byStage[stage], { occurrences: 1, visits: 1, rate: 1 }, kind);
      assert.deepEqual(r.byKind, { [kind]: 1 }, kind);
    }
  }
});

test('sloppyRates: one missing citation at two gates and a stall counts three times (AC19)', () => {
  const p = { rule: 'cited-file-missing', message: 'm', criterion: 'AC1' };
  const found = [...detectedSloppy('build-note', { problems: [p] }), ...detectedSloppy('build-note', { problems: [p] }), ...detectedSloppy('gate', { rule: 'stall' })];
  const entries = found.map((f) => sloppyEntry(f.kind, { round: 1, at: 'T', detail: f.detail }));
  assert.deepEqual(entries.map((e) => e.kind), ['cited-file-missing', 'cited-file-missing', 'gate-stall']);
  const r = rated([{ history: visits('build', 'build'), sloppyWork: entries }]);
  assert.deepEqual(r.byStage.build, { occurrences: 3, visits: 2, rate: 1.5 });
  assert.deepEqual(r.byKind, { 'cited-file-missing': 2, 'gate-stall': 1 });
});

// The Boundary probes table of job 240: what sloppyRates counts (S1, S3) and what sloppyEntry keeps as detail (S2).
const RATE_PROBES: [string, unknown, SloppyRates][] = [
  ['S1 missing: no sloppyWork key', [{ history: visits('build') }], rates(counts(), counts(0, 1, 0))],
  ['S1 missing: sloppyWork undefined', [{ history: visits('build'), sloppyWork: undefined }], rates(counts(), counts(0, 1, 0))],
  ['S1 twice', [{ history: visits('build', 'build'), sloppyWork: [stall(), stall()] }], rates(counts(), counts(2, 2, 1), { 'gate-stall': 2 })],
  ['S1 stray: an object', [{ history: visits('build'), sloppyWork: {} }], rates(counts(), counts(0, 1, 0))],
  ['S1 stray: null', [{ history: visits('build'), sloppyWork: null }], rates(counts(), counts(0, 1, 0))],
  ['S1 stray: not entries', [{ history: visits('build'), sloppyWork: [null, 7, 'gate-stall', ['gate-stall']] }], rates(counts(), counts(0, 1, 0))],
  ['S1 stray: extra key, no round or at', [{ history: visits('build'), sloppyWork: [{ kind: 'gate-stall', stage: 'build', note: 'x' }] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['kind any: criterion-not-met', [{ history: visits('build'), sloppyWork: [stall({ kind: 'criterion-not-met' })] }], rates(counts(), counts(0, 1, 0))],
  ['kind any: constructor', [{ history: visits('build'), sloppyWork: [stall({ kind: 'constructor' })] }], rates(counts(), counts(0, 1, 0))],
  ['kind any: toString (beyond the spec)', [{ history: visits('build'), sloppyWork: [stall({ kind: 'toString' })] }], rates(counts(), counts(0, 1, 0))],
  ['kind any: __proto__',[{ history: visits('build'), sloppyWork: [stall({ kind: '__proto__' })] }], rates(counts(), counts(0, 1, 0))],
  ['stage any: recharged to spec', [{ history: visits('build'), sloppyWork: [stall({ stage: 'spec' })] }], rates(counts(1, 0, 0), counts(0, 1, 0), { 'gate-stall': 1 })],
  ['stage any: gate', [{ history: visits('build'), sloppyWork: [stall({ stage: 'gate' })] }], rates(counts(), counts(0, 1, 0))],
  ['stage any: constructor', [{ history: visits('build'), sloppyWork: [stall({ stage: 'constructor' })] }], rates(counts(), counts(0, 1, 0))],
  ['round=0', [{ history: visits('build'), sloppyWork: [stall({ round: 0 })] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['round=max', [{ history: visits('build'), sloppyWork: [stall({ round: Number.MAX_SAFE_INTEGER })] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['at any', [{ history: visits('build'), sloppyWork: [stall({ at: 'not a date' })] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['S3 missing: no history', [{ sloppyWork: [stall()] }], rates(counts(), counts(1, 0, 0), { 'gate-stall': 1 })],
  ['S3 twice', [{ history: visits('spec', 'spec'), sloppyWork: [] }], rates(counts(0, 2, 0), counts())],
  ['S3 stray: not visits', [{ history: [null, 'spec', { stage: 7 }] }], rates(counts(), counts())],
  ['S3 stray: an object', [{ history: {} }], rates(counts(), counts())],
  ['visited any: grill', [{ history: visits('grill') }], rates(counts(), counts(), {}, counts(0, 1, 0))],
  ['visited any: build', [{ history: visits('build') }], rates(counts(), counts(0, 1, 0))],
  ['when any', [{ history: [{ stage: 'build', at: 'garbage' }] }], rates(counts(), counts(0, 1, 0))],
  ['rate edge: 1 in 1', [{ history: visits('build'), sloppyWork: [stall()] }], rates(counts(), counts(1, 1, 1), { 'gate-stall': 1 })],
  ['rate edge: 0 in 0', [{}], rates(counts(), counts())],
  ['rate past: 2 in 1', [{ history: visits('build'), sloppyWork: [stall(), stall()] }], rates(counts(), counts(2, 1, 2), { 'gate-stall': 2 })],
  ['rate past: 3 in 0', [{ sloppyWork: [stall(), stall(), stall()] }], rates(counts(), counts(3, 0, 0), { 'gate-stall': 3 })],
  ['stage any: pooled across jobs', [
    { history: visits('build'), sloppyWork: [stall()] }, { history: visits('build', 'build', 'build'), sloppyWork: [] },
  ], rates(counts(), counts(1, 4, 0.25), { 'gate-stall': 1 })],
];

test('sloppyRates: every S1 and S3 row of the Boundary probes', () => {
  for (const [probe, jobs, want] of RATE_PROBES) assert.deepEqual(rated(jobs), want, probe);
  for (const [kind, { stage }] of Object.entries(SLOPPY_WORK_KINDS)) {
    const r = rated([{ sloppyWork: [{ kind, stage, round: 1, at: 'T' }] }]);
    assert.deepEqual([r.byStage[stage]?.occurrences, r.byKind], [1, { [kind]: 1 }], `kind any: ${kind}`);
  }
});

test('sloppyEntry: every S2 row of the Boundary probes', () => {
  const backslash = String.fromCharCode(92);
  const entry = (detail: unknown): SloppyEntry => sloppyEntry('gate-stall', { round: 1, at: 'T', detail });
  const kept = (detail: string): Record<string, unknown> => ({ kind: 'gate-stall', stage: 'build', round: 1, at: 'T', detail });
  const dropped = { kind: 'gate-stall', stage: 'build', round: 1, at: 'T' };
  assert.deepEqual(sloppyEntry('gate-stall', { round: 1, at: 'T' }), dropped, 'S2 missing');
  for (const detail of [`AC1 at C:${backslash}x.js`, 'see /home/u/x.js', 'AC1\nAC2', 'AC1\rAC2', '', 7, 'a'.repeat(81), 'AC1 `x`', null]) {
    assert.deepEqual(entry(detail), dropped, JSON.stringify(detail));
  }
  for (const detail of ['a'.repeat(80), 'spec round 2', 'code, security', 'L10, L14', 'AC1']) assert.deepEqual(entry(detail), kept(detail), detail);
  const p = { rule: 'cited-file-missing', message: 'm', criterion: 'AC1' };
  const twice = detectedSloppy('build-note', { problems: [p, { ...p, message: 'n' }] }).map((f) => sloppyEntry(f.kind, { round: 1, at: 'T', detail: f.detail }));
  assert.deepEqual(twice, [{ ...kept('AC1'), kind: 'cited-file-missing' }, { ...kept('AC1'), kind: 'cited-file-missing' }], 'S2 twice');
});

test('computeStats adds sloppyWork, the per-stage sloppy-work rate, beside its other keys (AC7)', () => {
  const jobs = [{ stage: 'build', history: visits('spec', 'build'), sloppyWork: [stall(), sloppyEntry('spec-unchanged', { round: 1, at: 'T' })] }];
  assert.deepEqual(computeStats(jobs).sloppyWork, sloppyRates(jobs));
  assert.deepEqual(computeStats([]).sloppyWork, rates(counts(), counts()));
});

// ---------------------------------------------------------------- sloppy work by month and for the retro (#242)

const E = (kind: string): SloppyEntry => sloppyEntry(kind, { round: 1, at: 'T' });
const noMonths = { months: [], undated: 0, dropped: 0 };
const MONTH_J1 = { createdAt: '2026-10-05T10:00:00.000Z', history: visits('spec', 'build'), sloppyWork: [E('spec-unchanged')] };
const MONTH_J2 = { createdAt: '2026-12-31T23:30:00.000Z', history: visits('build', 'build'), sloppyWork: [E('gate-stall'), E('no-evidence')] };
const MONTH_J3 = { createdAt: 'garbage', history: visits('build'), sloppyWork: [E('gate-stall')] };
const monthNames = (r: { months: { month: string }[] }): string[] => r.months.map((m) => m.month);
// Adds the stage counts and byKind of several sloppyRates-shaped results, as one pooled result would hold them.
const summed = (parts: readonly SloppyRates[]): SloppyRates => {
  const total = rates(counts(), counts());
  for (const p of parts) {
    for (const [stage, s] of Object.entries(p.byStage)) {
      const row = total.byStage[stage];
      assert.ok(row, stage);
      row.occurrences += s.occurrences;
      row.visits += s.visits;
    }
    for (const [kind, n] of Object.entries(p.byKind)) total.byKind[kind] = (total.byKind[kind] ?? 0) + n;
  }
  for (const s of Object.values(total.byStage)) s.rate = s.visits > 0 ? s.occurrences / s.visits : 0;
  return total;
};

test('sloppyRatesByMonth: each UTC month of job creation, without gaps, with undated jobs left out (#242 AC1)', () => {
  assert.equal(SLOPPY_MONTHS_MAX, 24);
  const r = sloppyRatesByMonth([MONTH_J1, MONTH_J2, MONTH_J3]);
  assert.deepEqual(r, {
    months: [
      { month: '2026-10', jobs: 1, ...rates(counts(1, 1, 1), counts(0, 1, 0), { 'spec-unchanged': 1 }) },
      { month: '2026-11', jobs: 0, ...rates(counts(), counts()) },
      { month: '2026-12', jobs: 1, ...rates(counts(), counts(2, 2, 1), { 'gate-stall': 1, 'no-evidence': 1 }) },
    ],
    undated: 1,
    dropped: 0,
  });
  for (const m of r.months) assert.deepEqual(Object.keys(m), ['month', 'jobs', 'byStage', 'byKind'], m.month);
  assert.deepEqual(sloppyRatesByMonth([MONTH_J1, MONTH_J1]), {
    months: [{ month: '2026-10', jobs: 2, ...rates(counts(2, 2, 1), counts(0, 2, 0), { 'spec-unchanged': 2 }) }],
    undated: 0,
    dropped: 0,
  });
});

test('sloppyRatesByMonth: the months plus the undated or dropped jobs add up to the pooled rate (#242 AC2)', () => {
  const r = sloppyRatesByMonth([MONTH_J1, MONTH_J2, MONTH_J3]);
  const pooled = sloppyRates([MONTH_J1, MONTH_J2, MONTH_J3]);
  assert.deepEqual(summed([...r.months, sloppyRates([MONTH_J3])]), pooled);
  assert.deepEqual([pooled.byStage.spec?.occurrences, pooled.byStage.spec?.visits, pooled.byStage.build?.occurrences, pooled.byStage.build?.visits], [1, 1, 3, 4]);
  assert.deepEqual(pooled.byKind, { 'spec-unchanged': 1, 'gate-stall': 2, 'no-evidence': 1 });
  const old = { createdAt: '2024-12-15T00:00:00.000Z', history: visits('spec', 'build'), sloppyWork: [E('no-evidence')] };
  const recent = { createdAt: '2026-12-01T00:00:00.000Z', history: visits('build'), sloppyWork: [E('gate-stall')] };
  const w = sloppyRatesByMonth([old, recent]);
  assert.equal(w.dropped, 1);
  assert.deepEqual(summed([...w.months, sloppyRates([old])]), sloppyRates([old, recent]));
});

test('sloppyRatesByMonth: the month is cut in UTC whatever the machine time zone (#242 AC3)', () => {
  const late = { createdAt: '2026-11-30T23:30:00.000Z' };
  const run = () => [monthNames(sloppyRatesByMonth([MONTH_J2])), monthNames(sloppyRatesByMonth([late])), sloppyRatesByMonth([MONTH_J1, MONTH_J2, late])];
  const want = run();
  assert.deepEqual(want[0], ['2026-12']);
  assert.deepEqual(want[1], ['2026-11']);
  const saved = process.env.TZ;
  try {
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      process.env.TZ = tz;
      assert.deepEqual(run(), want, tz);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test('sloppyRatesByMonth: at most 24 months, ending at the latest job, spelled like a job month (#242 AC4)', () => {
  const at = (createdAt: string): { createdAt: string } => ({ createdAt });
  const far = sloppyRatesByMonth([at('2024-12-15T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')]);
  assert.equal(far.months.length, 24);
  assert.deepEqual([far.months[0]?.month, far.months[23]?.month, far.dropped], ['2025-01', '2026-12', 1]);
  const edge = sloppyRatesByMonth([at('2025-01-15T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')]);
  assert.deepEqual(monthNames(edge), monthNames(far));
  assert.equal(edge.dropped, 0);
  assert.deepEqual(monthNames(sloppyRatesByMonth([at('2026-12-01T00:00:00.000Z')])), ['2026-12']);
  const two = sloppyRatesByMonth([at('2026-12-01T00:00:00.000Z'), at('2026-12-20T00:00:00.000Z')]);
  assert.deepEqual(two.months.map((m) => [m.month, m.jobs]), [['2026-12', 2]]);
  for (const m of far.months) assert.match(m.month, /^\d{4}-\d{2}$/);
  const low = sloppyRatesByMonth([at('0000-01-01T00:00:00.000Z'), at('0000-03-01T00:00:00.000Z')]);
  assert.deepEqual(low.months.map((m) => [m.month, m.jobs]), [['0000-01', 1], ['0000-02', 0], ['0000-03', 1]]);
  const high = sloppyRatesByMonth([at('9999-12-01T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')]);
  assert.equal(high.months.length, 24);
  assert.deepEqual([high.months[0]?.month, high.months[23]?.month, high.dropped], ['9998-01', '9999-12', 1]);
  for (const m of high.months) assert.equal(m.jobs, m.month === '9999-12' ? 1 : 0, m.month);
});

test('sloppyRatesByMonth: the whole job counts in its creation month, not when its visits happened (#242 AC5)', () => {
  const job = {
    createdAt: '2026-11-30T23:00:00.000Z',
    history: [{ stage: 'build', at: '2026-12-01T09:00:00.000Z' }],
    sloppyWork: [sloppyEntry('gate-stall', { round: 1, at: '2026-12-01T10:00:00.000Z' })],
  };
  const r = sloppyRatesByMonth([job]);
  assert.deepEqual(monthNames(r), ['2026-11']);
  assert.deepEqual(r.months[0]?.byStage.build, counts(1, 1, 1));
});

test('sloppyRatesByMonth: createdAt gives a month only when it is its own toISOString (#242 AC6)', () => {
  const T = '2026-10-01T00:00:00.000Z';
  const boom = () => { throw new Error('x'); };
  for (const job of [
    { createdAt: T, get history() { return boom(); } },
    { createdAt: T, get sloppyWork() { return boom(); } },
    { get createdAt() { return boom(); } },
    { createdAt: 'garbage', get sloppyWork() { return boom(); } },
  ]) {
    assert.deepEqual(sloppyRatesByMonth([MONTH_J1, job]), noMonths, Object.keys(Object.getOwnPropertyDescriptors(job)).join());
  }
  const undated = [
    {}, { createdAt: undefined }, { createdAt: null }, { createdAt: 7 }, { createdAt: new String('2026-12-01T00:00:00.000Z') },
    ...['', 'garbage', '2026-13-01T00:00:00.000Z', ' 2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z\n',
      '2026-12-01T00:00:00Z', '2026-12-01T01:00:00.000+01:00', '2026-02-30T00:00:00.000Z', '2026-12-31T24:00:00.000Z',
      '2026-12-01T00:00:00.000z', '+010000-01-01T00:00:00.000Z', '-000001-01-01T00:00:00.000Z'].map((createdAt) => ({ createdAt })),
  ];
  for (const job of undated) {
    const withHistory = { ...job, history: visits('build'), sloppyWork: [stall()] };
    assert.deepEqual(sloppyRatesByMonth([withHistory]), { months: [], undated: 1, dropped: 0 }, JSON.stringify(job.createdAt));
    // A createdAt of the wrong type is refused by Job, so computeStats is called unchecked.
    assert.equal(dig(untyped(computeStats, [withHistory]), 'sloppyWork', 'byStage', 'build', 'occurrences'), 1, 'an undated job still counts in the pooled rate');
  }
  assert.deepEqual(monthNames(sloppyRatesByMonth([{ createdAt: '2026-12-01T00:00:00.000Z' }])), ['2026-12']);
  assert.deepEqual(monthNames(sloppyRatesByMonth([{ createdAt: '0000-01-01T00:00:00.000Z' }])), ['0000-01']);
});

test('sloppyRatesByMonth: never throws and counts only plain jobs (#242 AC7)', () => {
  for (const jobs of [null, undefined, 'x', {}, [], [null], [7, 'x', []]]) assert.deepEqual(sloppyRatesByMonth(jobs), noMonths, JSON.stringify(jobs));
  for (const sloppyWork of [undefined, null, {}, [null, 'gate-stall']]) {
    const r = sloppyRatesByMonth([{ createdAt: '2026-12-01T00:00:00.000Z', history: visits('build'), sloppyWork }]);
    assert.deepEqual(r.months, [{ month: '2026-12', jobs: 1, ...rates(counts(), counts(0, 1, 0)) }], JSON.stringify(sloppyWork));
  }
  // Node strips the parameter's type to spaces, so whitespace may follow the name.
  assert.match(sloppyRatesByMonth.toString(), /^function sloppyRatesByMonth\(jobs\s*\)\s*\{/);
});

test('computeStats adds sloppyWorkByMonth beside an unchanged sloppyWork (#242 AC8)', () => {
  const jobs = [MONTH_J1, MONTH_J2, MONTH_J3];
  assert.deepEqual(computeStats(jobs).sloppyWorkByMonth, sloppyRatesByMonth(jobs));
  assert.deepEqual(computeStats(jobs).sloppyWork, sloppyRates(jobs));
  assert.deepEqual(computeStats([]).sloppyWorkByMonth, noMonths);
});

test('sloppyTally: one row per table kind, in table order, counting what sloppyRates counts (#242 AC9)', () => {
  const job = {
    sloppyWork: [E('no-evidence'), E('spec-unchanged'), E('no-evidence'), { kind: 'constructor', stage: 'build' }, { kind: '__proto__', stage: 'build' },
      { kind: 'gate-stall' }, null, 'gate-stall', { kind: 'gate-stall', stage: 'spec' }],
  };
  const tally = sloppyTally(job);
  assert.deepEqual(tally, [
    { kind: 'spec-unchanged', stage: 'spec', count: 1 },
    { kind: 'gate-stall', stage: 'build', count: 1 },
    { kind: 'no-evidence', stage: 'build', count: 2 },
  ]);
  const pooled = Object.values(sloppyRates([job]).byKind).reduce((a, b) => a + b, 0);
  assert.equal(tally.reduce((n, row) => n + row.count, 0), pooled);
  assert.equal(pooled, 4);
});

test('sloppyTally: never throws and takes the job whole (#242 AC10)', () => {
  for (const job of [null, undefined, [null], {}, 7, ...[undefined, null, {}, 'x'].map((sloppyWork) => ({ sloppyWork }))]) {
    assert.deepEqual(sloppyTally(job), [], JSON.stringify(job));
  }
  assert.deepEqual(sloppyTally({ get sloppyWork() { throw new Error('x'); } }), []);
  // Node strips the parameter's type to spaces, so whitespace may follow the name.
  assert.match(sloppyTally.toString(), /^function sloppyTally\(job\s*\)\s*\{/);
});

test('learnOnFinish: mistakes or sloppy work owe a retro; a clean merged job is sampled (#242 AC11)', () => {
  const cases: [Record<string, unknown>, string, unknown, string][] = [
    [{ mistakes: [{}] }, 'rejected', 0, 'pending'],
    [{ mistakes: [], sloppyWork: [stall()] }, 'rejected', 0, 'pending'],
    [{ mistakes: [], sloppyWork: [stall()] }, 'split', 0, 'pending'],
    [{ mistakes: [], sloppyWork: [{ kind: 'constructor', stage: 'build' }] }, 'rejected', 0, 'none'],
    [{ mistakes: [], sloppyWork: [] }, 'merged', 1, 'pending'],
    [{ mistakes: [], sloppyWork: [] }, 'merged', 0, 'none'],
    [{ mistakes: [] }, 'rejected', 1, 'none'],
    [{}, 'merged', 'x', 'none'],
    [{}, 'merged', NaN, 'none'],
    [{}, 'merged', undefined, 'none'],
  ];
  // A rate that is not a number is refused by the types, so the rows are run unchecked.
  for (const [job, stage, rate, want] of cases) assert.equal(untyped(learnOnFinish, { id: 'j', ...job }, stage, rate), want, `${JSON.stringify(job)} ${stage} ${rate}`);
  assert.equal(learnOnFinish(null, 'merged', 1), 'none');
  assert.equal(learnOnFinish([null], 'merged', 1), 'none');
  // Today's rule in transition(), for jobs with no sloppy work.
  const before = (job: { id: string; mistakes?: unknown[] }, stage: string, rate: number): string => ((job.mistakes || []).length || (stage === 'merged' && sampled(job.id, rate)) ? 'pending' : 'none');
  for (const id of ['j', 'a-job', '242-x']) {
    for (const mistakes of [undefined, [], [{}], [{}, {}]]) {
      for (const sloppyWork of [undefined, []]) {
        for (const stage of ['merged', 'rejected', 'split']) {
          for (const rate of [0, 1]) {
            const job = { id, ...(mistakes ? { mistakes } : {}), ...(sloppyWork ? { sloppyWork } : {}) };
            assert.equal(learnOnFinish(job, stage, rate), before(job, stage, rate), `${JSON.stringify(job)} ${stage} ${rate}`);
          }
        }
      }
    }
  }
});

test('retroReason: names the mistakes and the sloppy work by kind, stage and count only (#242 AC12)', () => {
  const sloppy = [E('no-evidence'), E('no-evidence'), E('spec-unchanged')];
  assert.equal(retroReason({ mistakes: [{}, {}], sloppyWork: sloppy }),
    'it made 2 mistake(s) along the way, and handed on 3 piece(s) of sloppy work: spec-unchanged (spec) x1, no-evidence (build) x2');
  assert.equal(retroReason({ mistakes: [], sloppyWork: sloppy }),
    'it handed on 3 piece(s) of sloppy work along the way: spec-unchanged (spec) x1, no-evidence (build) x2');
  assert.equal(retroReason({ mistakes: [{}, {}] }), 'it made 2 mistake(s) along the way');
  assert.equal(retroReason({ mistakes: [{}], sloppyWork: [{ kind: 'nope', stage: 'build' }] }), 'it made 1 mistake(s) along the way');
  for (const job of [{ mistakes: [] }, {}, null, [null]]) assert.equal(retroReason(job), 'it was picked for a routine retro', JSON.stringify(job));
  const detailed = { mistakes: [], sloppyWork: [{ kind: 'no-evidence', stage: 'build', round: 7, at: '2026-12-01T10:00:00.000Z', detail: 'AC9' }] };
  const text = retroReason(detailed);
  assert.equal(text, 'it handed on 1 piece(s) of sloppy work along the way: no-evidence (build) x1');
  for (const leak of ['AC9', '2026', 'round']) assert.ok(!text.includes(leak), leak);
});

// ---------------------------------------------------------------- job timeline (#106)

const tlAt = (hm: string): string => `2026-12-01T${hm}:00.000Z`;
// AC1's bucket notation U(...): every field it does not name is 0, and legacyCost is null.
const bucketU = (input: number, output: number, messages: number, cost: number | null, unpriced: Record<string, number>, legacyTokens: number): UsageBucket => ({ input, output, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages, cost, unpriced, premiumMessages: 0, legacyTokens, legacyCost: null });
const tlVisit = (stage: string, hm: string, ms: number, note: string | null, agents: string[], models: string[], usage: UsageBucket | null, files: string[], verdicts: unknown[] = [], sloppyWork: unknown[] = [], approval: unknown = null): Record<string, unknown> & { files: unknown[]; sloppyWork: unknown[] } =>
  ({ stage, at: tlAt(hm), ms, note, agents, models, usage, files, verdicts, sloppyWork, approval });
const emptyOutside = () => ({ usage: [], verdicts: [], sloppyWork: [], approval: null, files: [] });
const EMPTY_TIMELINE = { id: null, title: null, stage: null, mergedBy: null, round: null, gateFailures: null, filesChanged: null, unreadable: true, visits: [], outside: emptyOutside() };
const VISIT_KEYS = ['stage', 'at', 'ms', 'note', 'agents', 'models', 'usage', 'files', 'verdicts', 'sloppyWork', 'approval'];
const TL1_TIMELINE = {
  id: '7-demo', title: 'Demo job', stage: 'merged', mergedBy: 'human', round: 2, gateFailures: 0, filesChanged: 3, unreadable: false,
  visits: [
    tlVisit('intake', '10:00', 300000, null, ['factory-intake'], [], null, ['intake.md', 'issue.md']),
    tlVisit('spec', '10:05', 600000, null, ['factory-spec'], ['model-a'], bucketU(1000, 2000, 2, 0.003, {}, 0), []),
    tlVisit('grill', '10:15', 300000, null, ['factory-grill'], [], null, ['grill-1.md']),
    tlVisit('spec', '10:20', 600000, 'spec has gaps: see grill-1.md', ['factory-spec'], ['model-a'], bucketU(500, 500, 1, 0.001, {}, 0), ['spec-1.md', 'spec.md']),
    tlVisit('build', '10:30', 1200000, null, ['factory-builder'], ['opus'], bucketU(0, 0, 0, null, {}, 5000), [], [], [{ kind: 'run-claim-unbacked', round: 1, detail: '1 claim, line 4' }]),
    tlVisit('gate', '10:50', 120000, null, [], [], null, ['gate-1.md']),
    tlVisit('review', '10:52', 480000, null, ['factory-reviewer-code', 'factory-reviewer-qa'], ['model-b'], bucketU(100, 100, 1, null, { 'model-b': 200 }, 0), [],
      [{ round: 1, reviewer: 'code', verdict: 'pass', summary: 'fine' }, { round: 1, reviewer: 'qa', verdict: 'fail', summary: 'AC3 has no test' }]),
    tlVisit('build', '11:00', 1200000, 'rework after review: qa', ['factory-builder'], [], null, []),
    tlVisit('needs-human', '11:20', 600000, 'Blocked by an agent. See the job files.', [], [], null, []),
    tlVisit('build', '11:30', 300000, 'human feedback 1', ['factory-builder'], [], null, ['build-1.md', 'build-2.md', 'feedback-1.md', 'pr.md']),
    tlVisit('review', '11:35', 300000, null, ['factory-reviewer-qa'], [], null, ['review-1-qa.md'], [{ round: 2, reviewer: 'qa', verdict: 'pass', summary: '' }]),
    tlVisit('approve', '11:40', 300000, null, ['factory-approver'], [], null, ['decision.md'], [], [],
      { decidedBy: 'code', recommendation: null, reason: '', escalations: ['Touches protected paths: factory/lib/core.mts'] }),
    tlVisit('merged', '11:45', 0, 'merged by human', [], [], null, []),
  ],
  outside: {
    usage: [{ stage: 'orchestrator', models: ['model-a'], usage: bucketU(10, 10, 1, 0.00002, {}, 0) }, { stage: 'build', models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0) }],
    verdicts: [{ round: 3, reviewer: 'code', verdict: 'pass', summary: '' }],
    sloppyWork: [{ kind: 'gate-stall', round: 1, detail: null }],
    approval: null,
    files: ['brief.md', 'design.md', 'feedback-2.md'],
  },
};
const M1 = { id: 5, round: '2', history: [null, { stage: 'spec', at: 'yesterday', note: 7 }, { stage: '', at: '2026-12-01T10:00:00.000Z' }, { stage: 'build', at: '2026-12-01T10:00:00.000Z' }], usage: 'x', verdicts: [], sloppyWork: {}, approval: [] };
const M1_ARGS: [unknown, unknown, unknown, unknown] = [M1, [null, 'spec.md', 42], null, Date.parse('2026-12-01T10:30:00.000Z')];

test('jobTimeline: TL1 gives one visit per history item with its agent, usage, files and verdicts, and the rest apart (#106 AC1)', () => {
  const t = jobTimeline(TL1, TL1_FILES, PRICING, 0);
  assert.deepEqual(t, TL1_TIMELINE);
  assert.deepEqual(Object.keys(t), ['id', 'title', 'stage', 'mergedBy', 'round', 'gateFailures', 'filesChanged', 'unreadable', 'visits', 'outside']);
  assert.deepEqual(Object.keys(t.outside), ['usage', 'verdicts', 'sloppyWork', 'approval', 'files']);
  for (const v of t.visits) assert.deepEqual(Object.keys(v), VISIT_KEYS, v.stage);
  const specVisit = t.visits[1];
  assert.ok(specVisit?.usage);
  assert.deepEqual(Object.keys(specVisit.usage), Object.keys(summarizeUsage([], {}).total), 'a bucket is summarizeUsage\'s total shape');
  const text = JSON.stringify(t);
  for (const secret of ['sess-1', 'agent-1', 'msg-9', 'someone']) assert.ok(!text.includes(secret), secret);
  assert.notEqual(jobTimeline(TL1, TL1_FILES, PRICING, 0).visits, t.visits, 'each call returns a new object');
});

test('jobTimeline: malformed history items are dropped first, and missing facts read null (#106 AC2)', () => {
  const t = jobTimeline(...M1_ARGS);
  const none = { models: [], usage: null, verdicts: [], sloppyWork: [], approval: null };
  assert.deepEqual(t, {
    id: null, title: null, stage: null, mergedBy: null, round: null, gateFailures: null, filesChanged: null, unreadable: false,
    visits: [
      { stage: 'spec', at: 'yesterday', ms: null, note: null, agents: ['factory-spec'], files: ['spec.md'], ...none },
      { stage: 'build', at: '2026-12-01T10:00:00.000Z', ms: 1800000, note: null, agents: ['factory-builder'], files: [], ...none },
    ],
    outside: emptyOutside(),
  });
  for (const v of t.visits) assert.deepEqual(Object.keys(v), VISIT_KEYS);
});

test('jobTimeline: a visit lasts until the next visit, a terminal last visit lasts 0, an open one until now (#106 AC3)', () => {
  const t = jobTimeline(TL1, TL1_FILES, PRICING, 0);
  assert.equal(t.visits[4]?.ms, 1200000);
  assert.equal(stageDurations(TL1, 0).build, 2700000, 'per-stage totals are not per-visit times');
  assert.deepEqual([t.visits[1]?.ms, t.visits[3]?.ms], [600000, 600000]);
  assert.equal(stageDurations(TL1, 0).spec, 1200000);
  assert.equal(t.visits[12]?.ms, 0);
  const open = { history: [{ stage: 'build', at: '2026-12-01T10:00:00.000Z' }] };
  assert.equal(jobTimeline(open, [], null, Date.parse('2026-12-01T10:30:00.000Z')).visits[0]?.ms, 1800000);
  assert.equal(jobTimeline(open, [], null, Date.parse('2026-12-01T09:30:00.000Z')).visits[0]?.ms, 0, 'never negative');
  const before = Date.now();
  const ms = jobTimeline(open, [], null, NaN).visits[0]?.ms;
  assert.ok(typeof ms === 'number');
  assert.ok(ms >= before - Date.parse('2026-12-01T10:00:00.000Z'), 'a now that is not finite reads as Date.now()');
});

test('jobTimeline: an item goes on the last visit of its stage started at or before its time (#106 AC4 to AC7)', () => {
  const t = jobTimeline(TL1, TL1_FILES, PRICING, 0);
  assert.deepEqual(t.visits[3]?.usage, bucketU(500, 500, 1, 0.001, {}, 0), 'the 10:31 spec record goes to the visit that ended at 10:30');
  assert.equal(t.visits[4]?.sloppyWork.length, 1, 'build sloppy work at 10:52 stays on build');
  assert.equal(t.outside.usage[1]?.stage, 'build', 'a record older than every visit of its stage goes outside');
  assert.deepEqual(t.visits[6]?.models, ['model-b'], 'review-qa usage goes on the review visit');
  const job = (extra: Record<string, unknown>): Record<string, unknown> => ({ history: [{ stage: 'approve', at: '2026-12-01T10:00:00.000Z' }], ...extra });
  const late = { decidedBy: 'human', recommendation: 'merge', reason: 'ok', escalations: ['a', 7, 'b'], at: '2026-12-01T10:05:00.000Z' };
  assert.deepEqual(jobTimeline(job({ approval: late }), [], null, 0).visits[0]?.approval, { decidedBy: 'human', recommendation: 'merge', reason: 'ok', escalations: ['a', 'b'] });
  const early = { ...late, at: '2026-12-01T09:00:00.000Z', decidedBy: 7, reason: null, escalations: 'x' };
  assert.deepEqual(jobTimeline(job({ approval: early }), [], null, 0).outside.approval, { decidedBy: null, recommendation: 'merge', reason: '', escalations: [] });
  const usage = [{ stage: 7, model: 'm', source: 'transcript', input: 1, messages: 1, recordedAt: 'never' }, { model: 'm', source: 'transcript', input: 1, messages: 1, at: '2026-12-01T10:01:00.000Z' }];
  assert.deepEqual(jobTimeline(job({ usage }), [], null, 0).outside.usage.map((g) => [g.stage, g.usage.input]), [['unknown', 2]]);
  const verdicts = { x: { qa: { verdict: 'pass', at: '2026-12-01T10:01:00.000Z', summary: 3 }, code: { verdict: 1 } }, 2: 'x' };
  assert.deepEqual(jobTimeline(job({ verdicts }), [], null, 0).outside.verdicts, [{ round: null, reviewer: 'qa', verdict: 'pass', summary: '' }]);
  const sloppyWork = [{ kind: 'k', stage: 'approve', round: 1.5, detail: 4, at: '2026-12-01T10:01:00.000Z' }, { stage: 'approve', at: '2026-12-01T10:01:00.000Z' }];
  assert.deepEqual(jobTimeline(job({ sloppyWork, mistakes: [{ detail: 'never read' }] }), [], null, 0).visits[0]?.sloppyWork, [{ kind: 'k', round: null, detail: null }]);
});

test('jobTimeline: agents come from the stage, and review names each reviewer placed on it once (#106 AC8)', () => {
  const R1 = { history: [{ stage: 'review', at: '2026-12-01T10:00:00.000Z' }], verdicts: { 1: { qa: { verdict: 'fail', at: '2026-12-01T10:01:00.000Z' } }, 2: { qa: { verdict: 'pass', at: '2026-12-01T10:02:00.000Z' } } } };
  const [review] = jobTimeline(R1, [], null, 0).visits;
  assert.ok(review);
  assert.deepEqual(review.agents, ['factory-reviewer-qa']);
  assert.deepEqual(review.verdicts.map((v) => v.round), [1, 2]);
  const fixed: Record<string, string> = { intake: 'factory-intake', decompose: 'factory-decompose', design: 'factory-design', spec: 'factory-spec', grill: 'factory-grill', build: 'factory-builder', approve: 'factory-approver' };
  const stages = [...Object.keys(fixed), 'review', 'gate', 'needs-human', 'merged', 'rejected', 'split', 'other', 'constructor', 'toString', '__proto__', 'hasOwnProperty'];
  const history = stages.map((stage) => ({ stage, at: '2026-12-01T10:00:00.000Z' }));
  assert.deepEqual(jobTimeline({ history }, [], null, 0).visits.map((v) => v.agents), stages.map((s) => (Object.hasOwn(fixed, s) ? [fixed[s]] : [])));
});

test('jobTimeline: stage, model and reviewer names that are Object.prototype members are ordinary names (#106 AC8a)', () => {
  const P1 = JSON.parse(`{"history":[{"stage":"constructor","at":"2026-12-01T10:00:00.000Z"},{"stage":"review","at":"2026-12-01T10:01:00.000Z"}],
   "usage":[{"stage":"constructor","model":"model-a","source":"transcript","input":1,"output":1,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":0,"messages":1,"ms":null,"recordedAt":"2026-12-01T10:00:30.000Z"},
            {"stage":"__proto__","model":"model-a","source":"transcript","input":1,"output":1,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":0,"messages":1,"ms":null,"recordedAt":"2026-12-01T10:00:30.000Z"},
            {"stage":"toString","model":"model-a","source":"transcript","input":1,"output":1,"cacheRead":0,"cacheWrite":0,"cacheWrite1h":0,"messages":1,"ms":null,"recordedAt":"2026-12-01T10:00:30.000Z"}],
   "verdicts":{"1":{"__proto__":{"verdict":"pass","at":"2026-12-01T10:02:00.000Z"}}}}`);
  const t = jobTimeline(P1, [], PRICING, Date.parse('2026-12-01T10:05:00.000Z'));
  assert.equal(t.unreadable, false);
  assert.deepEqual(t.visits, [
    { stage: 'constructor', at: '2026-12-01T10:00:00.000Z', ms: 60000, note: null, agents: [], models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0), files: [], verdicts: [], sloppyWork: [], approval: null },
    { stage: 'review', at: '2026-12-01T10:01:00.000Z', ms: 240000, note: null, agents: ['factory-reviewer-__proto__'], models: [], usage: null, files: [], verdicts: [{ round: 1, reviewer: '__proto__', verdict: 'pass', summary: '' }], sloppyWork: [], approval: null },
  ]);
  assert.deepEqual(t.outside, {
    ...emptyOutside(),
    usage: [{ stage: '__proto__', models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0) }, { stage: 'toString', models: ['model-a'], usage: bucketU(1, 1, 1, 0.000002, {}, 0) }],
  });
});

test('jobTimeline: job files go on the last visit of the stage their whole name belongs to (#106 AC9)', () => {
  const history: HistoryEntry[] = ['intake', 'decompose', 'design', 'spec', 'grill', 'build', 'gate', 'review', 'approve'].map((stage) => ({ stage, at: '2026-12-01T10:00:00.000Z' }));
  history.push({ stage: 'build', at: '2026-12-01T10:00:00.000Z', note: 'human feedback 12' });
  const files = ['issue.md', 'intake.md', 'decompose.md', 'design.md', 'design-2.md', 'spec.md', 'spec-3.md', 'probes-3.md', 'grill-1.md', 'build-1.md', 'pr.md',
    'gate-1.md', 'review-2-qa.md', 'review-2-my-name9.md', 'decision.md', 'base-1.md', 'feedback-12.md', 7,
    'feedback-1.md', 'feedback-x.md', 'brief.md', 'brief-spec.md', 'context.md', 'atlas.md', 'merge-1.md', 'Spec.md', 'spec-.md', 'review-qa-1.md', 'review-1-QA.md', 'spec.md.bak', 'xspec.md'];
  const t = jobTimeline({ history }, files, null, 0);
  assert.deepEqual(t.visits.map((v) => [v.stage, v.files]), [
    ['intake', ['issue.md', 'intake.md']], ['decompose', ['decompose.md']], ['design', ['design.md', 'design-2.md']],
    ['spec', ['spec.md', 'spec-3.md', 'probes-3.md']], ['grill', ['grill-1.md']], ['build', []], ['gate', ['gate-1.md']],
    ['review', ['review-2-qa.md', 'review-2-my-name9.md']], ['approve', ['decision.md', 'base-1.md']], ['build', ['build-1.md', 'pr.md', 'feedback-12.md']],
  ]);
  assert.deepEqual(t.outside.files, ['feedback-1.md', 'feedback-x.md', 'brief.md', 'brief-spec.md', 'context.md', 'atlas.md', 'merge-1.md', 'Spec.md', 'spec-.md', 'review-qa-1.md', 'review-1-QA.md', 'spec.md.bak', 'xspec.md']);
  assert.deepEqual(jobTimeline({ history }, 'spec.md', null, 0).visits[3]?.files, [], 'files that are not an array give none');
});

test('jobTimeline: lists keep their input order, and a repeated input is kept each time (#106 AC9a)', () => {
  const TL2 = { ...TL1, sloppyWork: [...TL1.sloppyWork, { kind: 'scope-creep', stage: 'build', round: 1, at: '2026-12-01T10:51:00.000Z' }], verdicts: { ...TL1.verdicts, 3: { code: { verdict: 'pass' }, qa: { verdict: 'fail', summary: 'late' } } } };
  const t = jobTimeline(TL2, ['spec.md', 'spec.md', 'zz.md', 'zz.md'], PRICING, 0);
  assert.deepEqual(t.visits[4]?.sloppyWork, [{ kind: 'run-claim-unbacked', round: 1, detail: '1 claim, line 4' }, { kind: 'scope-creep', round: 1, detail: null }]);
  assert.deepEqual(t.outside.verdicts, [{ round: 3, reviewer: 'code', verdict: 'pass', summary: '' }, { round: 3, reviewer: 'qa', verdict: 'fail', summary: 'late' }]);
  assert.deepEqual(t.visits[3]?.files, ['spec.md', 'spec.md']);
  assert.deepEqual(t.outside.files, ['zz.md', 'zz.md']);
  const expected = structuredClone(TL1_TIMELINE);
  for (const v of expected.visits) v.files = [];
  const [expected3, expected4, got4] = [expected.visits[3], expected.visits[4], t.visits[4]];
  assert.ok(expected3 && expected4 && got4);
  expected3.files = ['spec.md', 'spec.md'];
  expected4.sloppyWork = got4.sloppyWork;
  expected.outside.verdicts = t.outside.verdicts;
  expected.outside.files = ['zz.md', 'zz.md'];
  assert.deepEqual(t, expected);
});

test('jobTimeline: never throws, and a job it cannot read gives the empty timeline (#106 AC10)', () => {
  assert.deepEqual(jobTimeline(null, null, null, null), EMPTY_TIMELINE);
  assert.deepEqual(jobTimeline([null], [null], [null], NaN), EMPTY_TIMELINE);
  for (const job of [undefined, 7, 'x', [], [TL1], true]) assert.deepEqual(jobTimeline(job, TL1_FILES, PRICING, 0), EMPTY_TIMELINE, String(job));
  const throwing = { history: [{ stage: 'spec', at: '2026-12-01T10:00:00.000Z' }], get usage() { throw new Error('x'); } };
  assert.deepEqual(jobTimeline(throwing, [], null, 0), EMPTY_TIMELINE);
  assert.notEqual(dig(untyped(jobTimeline, null), 'outside'), dig(untyped(jobTimeline, null), 'outside'), 'a fresh empty timeline each time');
  const noHistory = jobTimeline({ usage: TL1.usage }, TL1_FILES, PRICING, 0);
  assert.equal(noHistory.unreadable, false);
  assert.deepEqual(noHistory.visits, []);
  assert.deepEqual(noHistory.outside.files, TL1_FILES);
  assert.deepEqual(noHistory.outside.usage.map((g) => g.stage), ['spec', 'review-qa', 'build', 'orchestrator']);
  const odd = [{ history: 'x', usage: {}, verdicts: 'x', sloppyWork: 'x', approval: 'x' }, { history: [{ stage: 'spec', at: {} }], usage: [{ stage: 'spec', model: {}, tokens: 'x', at: [] }]},
    { history: [{ stage: 'approve', at: '2026-12-01T10:00:00.000Z' }], verdicts: { 1: null, 2: [], 3: { qa: null } }, sloppyWork: [null, [], { kind: 'k', at: 7 }] }];
  for (const job of odd) for (const pricing of [null, [null], 7, { models: null }, { models: { m: null } }]) assert.equal(jobTimeline(job, [{}, null], pricing, 'x').unreadable, false);
});

const NO_OUTSIDE = () => ({ usage: [], verdicts: [], sloppyWork: [], approval: null, files: [] });
// The first of the groups timelineRows gave, or undefined.
const firstGroup = (rows: unknown): unknown => {
  const groups = dig(rows, 'groups');
  return Array.isArray(groups) ? groups[0] : undefined;
};
const UNREADABLE_ROWS = { summary: '', groups: [{ head: 'The job record could not be read.', lines: [], files: [] }] };
const noVisitsRows = (summary: string): unknown => ({ summary, groups: [{ head: 'No stage visits recorded.', lines: [], files: [] }] });

test('timelineRows: TL1 as one group per visit and one for what fits no visit (#106 AC14)', () => {
  const timelineRows = loadPageFunction('function timelineRows(t) {', 'timelineRows', true);
  const g = (head: string, lines: string[], files: string[]): unknown => ({ head, lines, files });
  assert.deepEqual(timelineRows(jobTimeline(TL1, TL1_FILES, PRICING, 0)), {
    summary: 'round 2 · gate failures 0 · merged by human · files changed 3',
    groups: [
      g('intake · factory-intake · 2026-12-01 10:00 UTC · 5m', ['usage not recorded'], ['intake.md', 'issue.md']),
      g('spec · factory-spec · 2026-12-01 10:05 UTC · 10m', ['model-a · 3k tokens · ~$0.00'], []),
      g('spec check · factory-grill · 2026-12-01 10:15 UTC · 5m', ['usage not recorded'], ['grill-1.md']),
      g('spec · factory-spec · 2026-12-01 10:20 UTC · 10m', ['model-a · 1k tokens · ~$0.00', 'spec has gaps: see grill-1.md'], ['spec-1.md', 'spec.md']),
      g('build · factory-builder · 2026-12-01 10:30 UTC · 20m', ['opus · legacy 5k tokens', 'sloppy work: run-claim-unbacked (1 claim, line 4)'], []),
      g('gate · no agent · 2026-12-01 10:50 UTC · 2m', [], ['gate-1.md']),
      g('review · factory-reviewer-code, factory-reviewer-qa · 2026-12-01 10:52 UTC · 8m', ['model-b · 200 tokens · unpriced 200 tokens', 'round 1 code pass: fine', 'round 1 qa fail: AC3 has no test'], []),
      g('build · factory-builder · 2026-12-01 11:00 UTC · 20m', ['usage not recorded', 'rework after review: qa'], []),
      g('needs-human · no agent · 2026-12-01 11:20 UTC · 10m', ['Blocked by an agent. See the job files.'], []),
      g('build · factory-builder · 2026-12-01 11:30 UTC · 5m', ['usage not recorded', 'human feedback 1'], ['build-1.md', 'build-2.md', 'feedback-1.md', 'pr.md']),
      g('review · factory-reviewer-qa · 2026-12-01 11:35 UTC · 5m', ['usage not recorded', 'round 2 qa pass'], ['review-1-qa.md']),
      g('approve · factory-approver · 2026-12-01 11:40 UTC · 5m', ['usage not recorded', 'approval decided by code: Touches protected paths: factory/lib/core.mts'], ['decision.md']),
      g('merged · no agent · 2026-12-01 11:45 UTC · 0s', ['merged by human'], []),
      g('Not tied to a stage visit', ['orchestrator · model-a · 20 tokens · ~$0.00', 'build · model-a · 2 tokens · ~$0.00', 'round 3 code pass', 'sloppy work: gate-stall'], ['brief.md', 'design.md', 'feedback-2.md']),
    ],
  });
  assert.deepEqual(timelineRows(jobTimeline(...M1_ARGS)), { summary: '', groups: [
    g('spec · factory-spec · time not recorded · duration not recorded', ['usage not recorded'], ['spec.md']),
    g('build · factory-builder · 2026-12-01 10:00 UTC · 30m', ['usage not recorded'], []),
  ] });
});

test('timelineRows: an unreadable timeline and an empty one, and lines for every kind of fact (#106 AC14)', () => {
  const timelineRows = loadPageFunction('function timelineRows(t) {', 'timelineRows', true);
  assert.deepEqual(timelineRows(jobTimeline({}, [], {}, 0)), noVisitsRows(''));
  assert.deepEqual(timelineRows({ visits: [], outside: NO_OUTSIDE() }), noVisitsRows(''));
  assert.deepEqual(timelineRows({ round: 4, mergedBy: null, visits: [], outside: NO_OUTSIDE() }), noVisitsRows('round 4'));
  for (const [i, t] of [null, [null], 7, undefined, 'x', jobTimeline(null, null, null, null), { unreadable: false, visits: null },
    { visits: [], outside: { ...NO_OUTSIDE(), usage: null } }, { visits: [], outside: { ...NO_OUTSIDE(), files: 'x' } }, { visits: [], outside: [] },
    { visits: [null], outside: NO_OUTSIDE() }, { visits: [], get outside() { throw new Error('x'); } }].entries()) {
    assert.deepEqual(timelineRows(t), UNREADABLE_ROWS, 'case ' + i);
  }
  const gate = { stage: 'gate', at: 7, ms: null, note: null, agents: [], models: [], usage: null, files: [], verdicts: [], sloppyWork: [], approval: null };
  assert.deepEqual(timelineRows({ visits: [gate], outside: NO_OUTSIDE() }), { summary: '', groups: [{ head: 'gate · no agent · time not recorded · duration not recorded', lines: [], files: [] }] });
  for (const at of [[], null, 'yesterday']) {
    const head = dig(firstGroup(timelineRows({ visits: [{ ...gate, at }], outside: NO_OUTSIDE() })), 'head');
    assert.ok(typeof head === 'string');
    assert.match(head, /time not recorded/);
  }
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 0, cost: null, unpriced: {}, premiumMessages: 0, legacyTokens: 0, legacyCost: null };
  const approval = { decidedBy: 'approver', recommendation: 'merge', reason: 'all green', escalations: ['a', 'b'] };
  const outside = { ...NO_OUTSIDE(), usage: [{ stage: 'retro', models: [], usage }], approval };
  assert.deepEqual(dig(timelineRows({ visits: [], outside }), 'groups'), [{ head: 'Not tied to a stage visit', lines: ['retro · no tokens', 'approval decided by approver, recommends merge: a; b. all green'], files: [] }]);
  assert.deepEqual(dig(firstGroup(timelineRows({ visits: [], outside: { ...NO_OUTSIDE(), approval: { decidedBy: null, recommendation: null, reason: '', escalations: [] } } })), 'lines'), ['approval']);
});

test('unbackedRunClaims and its run-claims source run in linear time (#243 AC13)', () => {
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const call = (text: string, checks: unknown = RUN_CHECKS, document: string = 'build-note') => (): unknown => unbackedRunClaims({ document, text, checks });
  const growing = (size: number): string => {
    let s = 'ran ';
    for (let n = 1; s.length < size; n++) s += `${'`'.repeat(n)}x`;
    return s;
  };
  const shapes: Record<string, (size: number) => () => unknown> = {
    g1: (size) => call(growing(size)),
    g2: (size) => call(fill('ran `npm x` ', size)),
    g3: (size) => call(`${fill('not ', size)}ran \`node x.js\``),
    g4: (size) => call(fill('1 ', size)),
    g5: (size) => call(fill('exit ', size)),
    g6: (size) => call(fill('printed ', size)),
    g7: (size) => call(fill('12 of ', size)),
    g8: (size) => call(fill('<!--', size)),
    g9: (size) => call(fill('<!-- --> ', size)),
    g10: (size) => call(fill('- ran `node x.js`\n', size)),
    g11: (size) => call(fill('```\nran `node x.js`\n', size)),
    g12: (size) => call(`## What I checked\n${fill('The tests passed.\n', size)}`, RUN_CHECKS, 'review'),
    g14: (size) => call(fill('Ran `node x.js`\n', size), []),
    g15: (size) => call(`${fill('Ran `node x.js`\n', size)}exit code 0`, []),
    g16: (size) => call(`${fill('if ', size)}\`node x.js\` fails`),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(label, make);
  assert.equal(claimsIn(fill('Ran `node x.js`\n', 1000), []).length, 63);
  assert.deepEqual(claimsIn(`${fill('Ran `node x.js`\n', 1000)}exit code 0`, []), []);
  for (let t = 0; t < 8; t++) assertLinear(`g13 tail ${t}`, (size) => call(`Ran \`node x.js\` ${hostileTails(size)[t]}`));
  assertLinear('run-claims source', (size) => {
    const claims = Array.from({ length: size }, (_, i) => ({ line: i + 1, kind: 'command' }));
    return () => detectedSloppy('run-claims', { document: 'build-note', claims });
  });
});

test('detectedSloppy run-claims: one entry per file, counting the claims and listing their lines (#243 AC15)', () => {
  const at = (...lines: number[]): { line: number; kind: string }[] => lines.map((line) => ({ line, kind: 'command' }));
  const note = (claims: unknown): DetectedSloppy[] => detectedSloppy('run-claims', { document: 'build-note', claims });
  const review = (reviewer: unknown, claims: unknown): DetectedSloppy[] => detectedSloppy('run-claims', { document: 'review', reviewer, claims });
  assert.deepEqual(note(at(6)), [{ kind: 'run-claim-unbacked', detail: '1 claim, line 6' }]);
  assert.deepEqual(note(at(4, 9, 4)), [{ kind: 'run-claim-unbacked', detail: '3 claims, lines 4, 9, 4' }]);
  assert.deepEqual(review('code', at(4)), [{ kind: 'review-run-claim-unbacked', detail: 'code: 1 claim, line 4' }]);
  const twenty = at(...Array.from({ length: 20 }, (_, i) => 1000 + i));
  assert.deepEqual(review('code', twenty), [{ kind: 'review-run-claim-unbacked', detail: 'code: 20 claims' }]);
  assert.deepEqual(note(twenty), [{ kind: 'run-claim-unbacked', detail: '20 claims' }]);
  for (const reviewer of ['x'.repeat(75), 'a/b', 7, '', undefined]) {
    assert.deepEqual(review(reviewer, at(4)), [{ kind: 'review-run-claim-unbacked', detail: '1 claim, line 4' }], String(reviewer));
  }
  assert.deepEqual(detectedSloppy('run-claims', { document: 'build-note', reviewer: 'code', claims: at(4) }), [{ kind: 'run-claim-unbacked', detail: '1 claim, line 4' }]);
  for (const claims of [[], [null], [{ line: 0, kind: 'command' }], [{ line: 1.5, kind: 'tests' }], [{ line: 1, kind: 'other' }], 'x', undefined, [{ rule: 'gate-stall' }]]) {
    assert.deepEqual(note(claims), [], JSON.stringify(claims));
  }
  assert.deepEqual(note([7, { line: 2, kind: 'tests' }]), [{ kind: 'run-claim-unbacked', detail: '1 claim, line 2' }]);
  const throwing = { document: 'build-note', get claims() { throw new Error('boom'); } };
  for (const facts of [null, [null], 'x', { document: 'spec', claims: at(1) }, { claims: at(1) }, { document: 'constructor', claims: at(1) }, throwing]) {
    assert.deepEqual(detectedSloppy('run-claims', facts), [], String(dig(facts, 'document') ?? facts));
  }
  for (const [found] of [note(at(6)), review('code', at(4)), note(twenty)]) {
    assert.ok(found);
    const entry = sloppyEntry(found.kind, { round: 1, at: 'T', detail: found.detail });
    assert.deepEqual([entry.kind, entry.detail], [found.kind, found.detail]);
  }
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'run-claim-unbacked' }, { rule: 'review-run-claim-unbacked' }] }), []);
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['run-claim-unbacked'] }), []);
});

test('a reworded stall is recorded as spec-reworded sloppy work, in the spec loop only (#246 AC9)', () => {
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['reworded'], specRound: 2 }), [{ kind: 'spec-reworded', detail: 'spec round 2' }]);
  assert.deepEqual(detectedSloppy('spec-loop', { rules: ['repeated', 'reworded', 'same-failure'], specRound: 3 }),
    ['spec-repeated', 'spec-reworded', 'spec-same-failure'].map((kind) => ({ kind, detail: 'spec round 3' })));
  assert.deepEqual(detectedSloppy('review-loop', { rules: ['reworded'], failed: ['code'] }), []);
  assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'spec-reworded' }] }), []);
});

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

test('computeStats ends with growth and keeps every earlier key in order (E9.12 AC11, #110 AC13)', () => {
  assert.deepEqual(Object.keys(computeStats([])), ['jobs', 'byStage', 'merged', 'rejected', 'autoMerged', 'humanMerged', 'reworkRounds', 'gateFailures', 'reviewerFails',
    'blockedReasons', 'specEscalationsAvoided', 'avgStageMs', 'usage', 'costPerChangedLine', 'pricing', 'pricingErrors', 'passCost', 'sloppyWork', 'sloppyWorkByMonth', 'gapsPerSpecRound', 'growth']);
  assert.deepEqual(computeStats([]).gapsPerSpecRound, { jobs: 0, rounds: 0, byRound: [] });
});

// ---------------------------------------------------------------- code growth (#110)

const GR_TAB = String.fromCharCode(9);
const GR_NUL = String.fromCharCode(0);
const GR_CR = String.fromCharCode(13);
const grRec = (added: string, removed: string, path: string): string => added + GR_TAB + removed + GR_TAB + path + GR_NUL;
const GR_NUMSTAT = grRec('3', '0', 'a.js') + grRec('-', '-', 'img.png') + grRec('10', '0', 'package-lock.json')
  + grRec('2', '0', 'dir/b c.md') + grRec('-', '-', 'a/logo.min.png');
const grMerged = (at: string): { stage: string; at: string }[] => [{ stage: 'build', at: '2026-09-01T00:00:00.000Z' }, { stage: 'merged', at }];
const GR_JOBS: unknown[] = [
  { id: 'ga', stage: 'merged', history: grMerged('2026-10-05T10:00:00.000Z'), estimate: { added: 100, removed: 0, specRound: 1 },
    lastGate: { stats: { files: 3, added: 400, removed: 350 } },
    repoSize: { commit: 'a'.repeat(40), files: 10, lines: 1000, binary: 0, at: '2026-10-05T09:59:59.000Z' } },
  { id: 'gb', stage: 'merged', history: grMerged('2026-10-20T00:00:00.000Z'), estimate: { added: 300, removed: 20, specRound: 2 },
    lastGate: { stats: { files: 2, added: 320, removed: 20 } },
    repoSize: { commit: 'b'.repeat(40), files: 12, lines: 1400, binary: 1, at: '2026-10-20T00:00:00.000Z' } },
  { id: 'gc', stage: 'merged', history: grMerged('2026-12-01T00:00:00.000Z'),
    lastGate: { stats: { files: 1, added: 90, removed: 10 } },
    repoSize: { commit: 'c'.repeat(40), files: 13, lines: 1600, binary: 1, at: '2026-11-30T23:59:59.000Z' } },
  { id: 'gd', stage: 'merged', history: grMerged('2026-12-03T00:00:00.000Z'), estimate: { added: 0, removed: 0, specRound: 1 },
    lastGate: { stats: { files: 1, added: 150, removed: 0 } } },
  { id: 'ge', stage: 'review', history: [], estimate: { added: 100, removed: 0, specRound: 1 },
    lastGate: { stats: { files: 1, added: 50, removed: 80 } } },
  { id: 'gf', stage: 'merged', history: grMerged('2026-12-02T00:00:00.000Z'),
    lastGate: { conflict: true, stats: { files: 0, added: 0, removed: 0 } } },
  { id: 'gg', stage: 'merged', history: [{ stage: 'merged', at: 'yesterday' }],
    lastGate: { stats: { files: 1, added: 10, removed: 0 } } },
  null,
  7,
];
const GR_STATS = {
  merged: 6, measured: 5, estimated: 3, added: 970, removed: 380, net: 590, netPerJob: 118,
  over: [
    { id: 'gd', estimate: { added: 0, removed: 0 }, actual: { added: 150, removed: 0, net: 150 }, factor: null, excess: 150 },
    { id: 'ga', estimate: { added: 100, removed: 0 }, actual: { added: 400, removed: 350, net: 50 }, factor: 4, excess: 300 },
  ],
  repo: { first: { at: '2026-10-05T09:59:59.000Z', lines: 1000, files: 10 }, last: { at: '2026-11-30T23:59:59.000Z', lines: 1600, files: 13 } },
  byMonth: [
    { month: '2026-10', merged: 2, measured: 2, net: 350, netPerJob: 175, repoLines: 1400, repoDelta: null, outsideNet: null },
    { month: '2026-11', merged: 0, measured: 0, net: 0, netPerJob: null, repoLines: null, repoDelta: null, outsideNet: null },
    { month: '2026-12', merged: 3, measured: 2, net: 230, netPerJob: 115, repoLines: 1600, repoDelta: 200, outsideNet: -30 },
  ],
  undated: 1,
  dropped: 0,
};
const GR_EMPTY = { merged: 0, measured: 0, estimated: 0, added: 0, removed: 0, net: 0, netPerJob: null, over: [], repo: { first: null, last: null }, byMonth: [], undated: 0, dropped: 0 };
const GR_SPEC_LINES = ['# Spec: sized', '', '## Plan', '1. Do it.', '', '## Size estimate', '- Added: 420', '- Removed: 60', '', '## Test plan', 'Unit tests.'];
const grSpec = (lines: readonly string[]): string => lines.join(GR_LF) + GR_LF;
const GR_SPEC = grSpec(GR_SPEC_LINES);
// GR_SPEC with its line `from` replaced by `to` (a list of lines, possibly empty).
const grSwap = (from: string, ...to: string[]): string => {
  const i = GR_SPEC_LINES.indexOf(from);
  assert.ok(i >= 0, from);
  return grSpec([...GR_SPEC_LINES.slice(0, i), ...to, ...GR_SPEC_LINES.slice(i + 1)]);
};
const grJob = (ea: number, er: number, sa: number, sr: number): Job => ({ estimate: { added: ea, removed: er, specRound: 1 }, lastGate: { stats: { files: 1, added: sa, removed: sr } } });
// A job record of GR_JOBS: an object, which is all computeStats reads of it before its own checks.
const isJobRecord = (x: unknown): x is Job => isPlain(x);
const GR_NONE = { estimate: null, actual: null, verdict: 'no-actual', factor: null, excess: null };

test('growth is the last config key, and growthRules takes each usable value and defaults the rest (#110 AC1)', () => {
  const d = { overFactor: 2, minExcess: 150 };
  assert.deepEqual(DEFAULT_CONFIG.growth, { ...d, budget: null }, 'growth.budget is off by default (#510)');
  assert.deepEqual(Object.keys(DEFAULT_CONFIG).slice(-2), ['growth', 'runner']);
  assert.deepEqual(growthRules(undefined), d);
  assert.deepEqual(growthRules({}), d);
  assert.deepEqual(growthRules({ overFactor: 3, minExcess: 0 }), { overFactor: 3, minExcess: 0 });
  assert.deepEqual(growthRules({ overFactor: 1.01 }), { overFactor: 1.01, minExcess: 150 });
  for (const overFactor of [1, Infinity, '3', NaN]) assert.equal(growthRules({ overFactor }).overFactor, 2, String(overFactor));
  for (const minExcess of [2.5, -1, 9007199254740992, '10']) assert.equal(growthRules({ minExcess }).minExcess, 150, String(minExcess));
  assert.deepEqual(growthRules({ overFactor: 3, minExcess: 'x' }), { overFactor: 3, minExcess: 150 });
});

test('growthRules never throws: other values give the defaults, a throwing getter costs only its own value (#110 AC2)', () => {
  for (const raw of [null, [null], 7, 'x']) assert.deepEqual(growthRules(raw), { overFactor: 2, minExcess: 150 }, JSON.stringify(raw));
  assert.deepEqual(growthRules({ get overFactor() { return grThrows(); }, minExcess: 10 }), { overFactor: 2, minExcess: 10 });
});

// Every spec text AC3 accepts, with the estimate it gives.
const GR_ACCEPTED: [string, { added: number; removed: number }][] = [
  [GR_SPEC, { added: 420, removed: 60 }],
  [grSwap('## Size estimate', '## size ESTIMATE  '), { added: 420, removed: 60 }],
  [GR_SPEC.split(GR_LF).join(GR_CR + GR_LF), { added: 420, removed: 60 }],
  [grSpec(GR_SPEC_LINES.map((l) => (l === '- Added: 420' ? '* added:420' : l === '- Removed: 60' ? `-${GR_TAB}Removed :${GR_TAB}60` : l))), { added: 420, removed: 60 }],
  [grSwap('- Added: 420', `- Added: 420${GR_TAB}`), { added: 420, removed: 60 }],
  [grSpec([...GR_SPEC_LINES, '## Size estimate', '- Added: 1', '- Removed: 1']), { added: 420, removed: 60 }],
  [grSwap('- Added: 420', '- Added: 007'), { added: 7, removed: 60 }],
  [grSwap('- Added: 420', '- Added: 0'), { added: 0, removed: 60 }],
];

test('readSizeEstimate reads the first Size estimate section: heading case, CRLF, item spelling and trailing blanks (#110 AC3)', () => {
  for (const [text, estimate] of GR_ACCEPTED) assert.deepEqual(readSizeEstimate(text), { estimate, problem: null }, JSON.stringify(text));
});

test('readSizeEstimate names the first rule a spec breaks, Added before Removed (#110 AC4)', () => {
  const noSection = 'no ## Size estimate section';
  const notWhole = 'the Added: value is not a whole number of lines';
  const rows: [string, string][] = [
    [grSpec(GR_SPEC_LINES.filter((l) => !['## Size estimate', '- Added: 420', '- Removed: 60'].includes(l))), noSection],
    [grSwap('## Size estimate', '### Size estimate'), noSection],
    [grSpec(GR_SPEC_LINES.flatMap((l) => (l === '## Size estimate' ? ['```', l] : l === '- Removed: 60' ? [l, '```'] : [l]))), noSection],
    [grSwap('- Added: 420', '  - Added: 420'), 'no Added: item'],
    [grSwap('- Added: 420', '```', '- Added: 420', '```'), 'no Added: item'],
    [grSpec([...GR_SPEC_LINES.filter((l) => l !== '- Added: 420'), '- Added: 420']), 'no Added: item'],
    [grSwap('- Added: 420', '- Added: 420', '- Added: 5'), 'more than one Added: item'],
    ...['~420', '1,000', '400-450', '9007199254740992', '', `420${String.fromCharCode(0xa0)}`, `4${GR_CR}5`]
      .map((v): [string, string] => [grSwap('- Added: 420', `- Added:${v === '' ? '' : ' '}${v}`), notWhole]),
    [grSwap('- Removed: 60'), 'no Removed: item'],
    [grSwap('- Removed: 60', '- Removed: -60'), 'the Removed: value is not a whole number of lines'],
    [grSpec(GR_SPEC_LINES.filter((l) => l !== '- Removed: 60').map((l) => (l === '- Added: 420' ? '- Added: ~420' : l))), notWhole],
  ];
  for (const [text, problem] of rows) assert.deepEqual(readSizeEstimate(text), { estimate: null, problem }, JSON.stringify(text));
});

test('readSizeEstimate never throws: anything but text is not text (#110 AC5)', () => {
  for (const spec of [null, [null], 7, undefined]) assert.deepEqual(readSizeEstimate(spec), { estimate: null, problem: 'not text' }, String(spec));
  assert.deepEqual(readSizeEstimate(''), { estimate: null, problem: 'no ## Size estimate section' });
});

test('repoSizeFrom counts the files and text lines of a numstat listing, generated files left out (#110 AC6)', () => {
  const size = (files: number, lines: number, binary: number): RepoSize => ({ files, lines, binary });
  for (const cfg of [DEFAULT_CONFIG, null, { slop: { generated: 'x' } }]) assert.deepEqual(repoSizeFrom(GR_NUMSTAT, cfg), size(3, 5, 1), JSON.stringify(cfg));
  assert.deepEqual(repoSizeFrom(GR_NUMSTAT, { slop: { generated: [] } }), size(5, 15, 2));
  assert.deepEqual(repoSizeFrom(GR_NUMSTAT, { slop: { generated: ['**/*.md'] } }), size(4, 13, 2));
  assert.deepEqual(repoSizeFrom('', DEFAULT_CONFIG), size(0, 0, 0));
  assert.deepEqual(repoSizeFrom(grRec('3', '0', 'a.js').slice(0, -1), DEFAULT_CONFIG), size(1, 3, 0));
  assert.deepEqual(repoSizeFrom(grRec('1', '0', `a${GR_TAB}b`), DEFAULT_CONFIG), size(1, 1, 0));
});

test('repoSizeFrom gives null on a malformed record, and never throws (#110 AC7)', () => {
  const malformed = [grRec('3', '0', ''), `3${GR_TAB}0${GR_NUL}`, grRec('x', '0', 'a'), grRec('-', '0', 'a'), grRec('-3', '0', 'a'),
    grRec('3', '0', 'a') + GR_NUL + grRec('1', '0', 'b'), grRec('x', '0', 'package-lock.json')];
  for (const text of malformed) assert.equal(repoSizeFrom(text, DEFAULT_CONFIG), null, JSON.stringify(text));
  assert.deepEqual(repoSizeFrom(grRec('-', '-', 'a/logo.min.png'), DEFAULT_CONFIG), { files: 0, lines: 0, binary: 0 });
  assert.equal(repoSizeFrom(null, DEFAULT_CONFIG), null);
  assert.equal(repoSizeFrom([null], DEFAULT_CONFIG), null);
  assert.deepEqual(repoSizeFrom(GR_NUMSTAT, [null]), { files: 3, lines: 5, binary: 1 });
  assert.equal(repoSizeFrom(GR_NUMSTAT, { get slop() { return grThrows(); } }), null);
});

test('size budget (#510): a job that adds lines past growth.budget needs a human at approval; shrinking never does', () => {
  const on = (budget: unknown): Omit<Config, 'growth'> & { growth: Omit<Config['growth'], 'budget'> & { budget: unknown } } => ({ ...DEFAULT_CONFIG, growth: { ...DEFAULT_CONFIG.growth, budget } });
  assert.equal(DEFAULT_CONFIG.growth.budget, null, 'off by default');
  assert.deepEqual([null, 0, -5, 1.5, '900', NaN, undefined].map((b) => sizeBudget(on(b))), [null, null, null, null, null, null, null]);
  assert.deepEqual([sizeBudget(on(1)), sizeBudget(on(1000)), sizeBudget(null), sizeBudget({ growth: 7 })], [1, 1000, null, null]);
  // Config check: absent and null pass; anything else that is not a whole number of 1 or more is named.
  assert.deepEqual([growthConfigProblems(DEFAULT_CONFIG), growthConfigProblems({}), growthConfigProblems(on(500))], [[], [], []]);
  assert.deepEqual(growthConfigProblems(on(0)), ['growth.budget must be null or a whole number of lines, 1 or more (it is 0).']);
  assert.deepEqual(growthConfigProblems(on('1000')), ['growth.budget must be null or a whole number of lines, 1 or more (it is "1000").']);
  const grows = grJob(10, 0, 40, 10);
  const shrinks = grJob(10, 0, 5, 30);
  const reason = (job: unknown, lines: number | null, cfg: unknown = on(1000)): string | null => sizeBudgetReason({ job, size: lines === null ? null : { files: 3, lines, binary: 0 } }, cfg);
  assert.equal(reason(grows, 1200, DEFAULT_CONFIG), null, 'budget off');
  assert.equal(reason(grows, 1000), null, 'at the budget is within it');
  assert.equal(reason(grows, 1001), 'The merge brings the repository to 1001 lines, over growth.budget (1000); this job adds 30 net. Approve it and raise growth.budget with the reason, or send it back for a smaller change');
  assert.equal(reason(shrinks, 5000), null, 'a job that removes lines is never held');
  assert.equal(reason(grJob(0, 0, 7, 7), 5000), null, 'net 0 is not growth');
  const unread = reason({ lastGate: null }, 5000);
  assert.ok(typeof unread === 'string');
  assert.match(unread, /^The merge brings the repository to 5000 lines, over growth\.budget \(1000\); its net lines could not be read\./);
  // On with no usable size: fail closed.
  for (const size of [null, { lines: -1 }, { lines: '9' }, 7]) {
    assert.equal(sizeBudgetReason({ job: grows, size }, on(1000)), "The repository's size at this job's head could not be measured, so growth.budget (1000 lines) was not checked", JSON.stringify(size));
  }
  assert.equal(sizeBudgetReason(undefined, on(1000)), "The repository's size at this job's head could not be measured, so growth.budget (1000 lines) was not checked");
  // growthRules keeps its two keys; the budget is read on its own.
  assert.deepEqual(growthRules(on(1000).growth), { overFactor: 2, minExcess: 150 });
  // decideApprover and decideApproval both carry the reason; without a size, the old calls are unchanged when the budget is off.
  // on(1000) with the budget's type kept, as the approval rules take a whole config.
  const onBudget = (budget: number): Config => ({ ...DEFAULT_CONFIG, growth: { ...DEFAULT_CONFIG.growth, budget } });
  const cfg = { ...onBudget(1000), approval: { ...DEFAULT_CONFIG.approval, auditRate: 0, autoMerge: true, escalatePaths: [], escalateRisk: [] } };
  const job = { id: 'j1', risk: 'low', ...grows, lastGate: { ...grows.lastGate, checks: [{ cmd: 'npm test' }] } };
  const big = { files: 3, lines: 1500, binary: 0 };
  assert.deepEqual(decideApprover({ job, files: ['src/a.js'], size: big }, cfg).reasons, [reason(grows, 1500)]);
  assert.deepEqual(decideApproval({ job, recommendation: 'merge', files: ['src/a.js'], size: big }, cfg), { merge: false, reasons: [reason(grows, 1500)] });
  assert.equal(decideApproval({ job, recommendation: 'merge', files: ['src/a.js'], size: { ...big, lines: 900 } }, cfg).merge, true);
  assert.equal(decideApproval({ job, recommendation: 'merge', files: ['src/a.js'] }, { ...cfg, growth: DEFAULT_CONFIG.growth }).merge, true);
});

test('growthOf compares added lines with the estimate: over past both minExcess and overFactor (#110 AC8)', () => {
  const rows: [[number, number, number, number], string, number | null, number][] = [
    [[100, 0, 400, 350], 'over', 4, 300],
    [[100, 500, 100, 900], 'within', 1, 0],
    [[100, 0, 249, 0], 'within', 2.49, 149],
    [[100, 0, 250, 0], 'over', 2.5, 150],
    [[200, 0, 400, 0], 'within', 2, 200],
    [[200, 0, 401, 0], 'over', 2.005, 201],
    [[0, 0, 150, 0], 'over', null, 150],
    [[0, 0, 149, 0], 'within', null, 149],
    [[10, 0, 30, 0], 'within', 3, 20],
  ];
  for (const [counts, verdict, factor, excess] of rows) {
    const g = growthOf(grJob(...counts), DEFAULT_CONFIG.growth);
    assert.deepEqual([g.verdict, g.factor, g.excess], [verdict, factor, excess], counts.join('/'));
    assert.deepEqual(g.estimate, { added: counts[0], removed: counts[1] });
  }
  assert.deepEqual(growthOf(grJob(100, 0, 400, 350), DEFAULT_CONFIG.growth).actual, { added: 400, removed: 350, net: 50 });
  const five = growthOf(grJob(100, 0, 400, 350), { overFactor: 5, minExcess: 0 });
  assert.deepEqual([five.verdict, five.factor, five.excess], ['within', 4, 300]);
  assert.deepEqual(growthOf(grJob(0, 0, 0, 40), { overFactor: 2, minExcess: 0 }),
    { estimate: { added: 0, removed: 0 }, actual: { added: 0, removed: 40, net: -40 }, verdict: 'within', factor: null, excess: 0 });
});

test('growthOf reports an absent or unusable estimate or gate count as absent, never as 0, and never throws (#110 AC9)', () => {
  const stats = { lastGate: { stats: { files: 1, added: 5, removed: 1 } } };
  for (const estimate of [undefined, null, { added: '100', removed: 0 }, { added: 1.5, removed: 0 }, { added: -1, removed: 0 }]) {
    assert.deepEqual(growthOf({ ...stats, estimate }, DEFAULT_CONFIG.growth),
      { estimate: null, actual: { added: 5, removed: 1, net: 4 }, verdict: 'no-estimate', factor: null, excess: null }, JSON.stringify(estimate));
  }
  const gates = [undefined, { conflict: true, stats: { added: 5, removed: 0 } }, { conflict: true, stats: { files: 0, added: 0, removed: 0 } },
    { stats: null }, { stats: { added: '5', removed: 0 } }];
  for (const lastGate of gates) {
    assert.deepEqual(growthOf({ estimate: { added: 100, removed: 0, specRound: 1 }, lastGate }, DEFAULT_CONFIG.growth),
      { ...GR_NONE, estimate: { added: 100, removed: 0 } }, JSON.stringify(lastGate));
  }
  assert.deepEqual(growthOf({}, DEFAULT_CONFIG.growth), GR_NONE);
  assert.deepEqual(growthOf(null, DEFAULT_CONFIG.growth), GR_NONE);
  assert.deepEqual(growthOf([null], DEFAULT_CONFIG.growth), GR_NONE);
  assert.deepEqual(growthOf({ estimate: { added: 1, removed: 0 }, get lastGate() { return grThrows(); } }, null), GR_NONE);
  assert.deepEqual(growthOf({}, [null]), GR_NONE);
});

test("growth round trips: an estimate read keeps its numbers, a measured size reaches repo.last, the caller's rules apply (#110 AC10)", () => {
  for (const [text] of GR_ACCEPTED) {
    const { estimate } = readSizeEstimate(text);
    assert.deepEqual(growthOf({ estimate: { ...estimate, specRound: 1 } }, DEFAULT_CONFIG.growth).estimate, estimate, JSON.stringify(text));
  }
  const at = '2026-12-02T00:00:00.000Z';
  const job = { stage: 'merged', history: [{ stage: 'merged', at }], repoSize: { commit: 'c'.repeat(40), ...repoSizeFrom(GR_NUMSTAT, DEFAULT_CONFIG), at } };
  assert.deepEqual(growthStats([job], DEFAULT_CONFIG.growth).repo.last, { at, lines: 5, files: 3 });
  assert.deepEqual(growthStats(GR_JOBS, { overFactor: 5, minExcess: 0 }).over.map((o) => o.id), ['gd']);
});

test('growthStats: totals, over-estimate jobs, repository size and the monthly trend of the merged jobs (#110 AC11)', () => {
  assert.deepEqual(growthStats(GR_JOBS, DEFAULT_CONFIG.growth), GR_STATS);
  assert.deepEqual(Object.keys(growthStats(GR_JOBS, DEFAULT_CONFIG.growth)),
    ['merged', 'measured', 'estimated', 'added', 'removed', 'net', 'netPerJob', 'over', 'repo', 'byMonth', 'undated', 'dropped']);
});

test('growthStats edges: never throws, a 24-month window, equal times in input order (#110 AC12)', () => {
  for (const [jobs, rules] of [[[], DEFAULT_CONFIG.growth], [null, DEFAULT_CONFIG.growth], [[null], DEFAULT_CONFIG.growth], ['x', null],
    [[{ stage: 'merged', get lastGate() { return grThrows(); } }], DEFAULT_CONFIG.growth]]) {
    assert.deepEqual(growthStats(jobs, rules), GR_EMPTY, String(jobs));
  }
  const one = (id: string, at: string): Record<string, unknown> => ({ id, stage: 'merged', history: [{ stage: 'merged', at }], lastGate: { stats: { added: 1, removed: 0 } } });
  const window = growthStats([one('w1', '2024-12-31T23:59:59.999Z'), one('w2', '2025-01-01T00:00:00.000Z'), one('w3', '2026-12-15T00:00:00.000Z')], DEFAULT_CONFIG.growth);
  assert.equal(window.byMonth.length, 24);
  assert.deepEqual([window.byMonth[0]?.month, window.byMonth[0]?.merged, window.byMonth[23]?.month], ['2025-01', 1, '2026-12']);
  assert.deepEqual([window.dropped, window.merged, window.measured, window.net], [1, 3, 3, 3]);
  const at = '2026-12-05T00:00:00.000Z';
  const sized = (lines: number): Record<string, unknown> => ({ stage: 'merged', history: [{ stage: 'merged', at }], repoSize: { commit: 'e'.repeat(40), files: 1, lines, binary: 0, at } });
  const ties = growthStats([sized(10), sized(20)], DEFAULT_CONFIG.growth);
  assert.deepEqual([ties.repo.first?.lines, ties.repo.last?.lines, ties.byMonth[0]?.repoLines], [10, 20, 20]);
  const over = (id: string, history: unknown[]): Record<string, unknown> => ({ id, stage: 'merged', history, estimate: { added: 0, removed: 0 }, lastGate: { stats: { added: 200, removed: 0 } } });
  assert.deepEqual(growthStats([over('u', []), over('v', [{ stage: 'merged', at: '2026-12-01T00:00:00.000Z' }])], DEFAULT_CONFIG.growth).over.map((o) => o.id), ['v', 'u']);
});

test('computeStats ends with growth, from growthStats with the rules it is given (#110 AC13)', () => {
  const plainJobs = GR_JOBS.slice(0, 7).filter(isJobRecord);
  assert.deepEqual(computeStats(plainJobs).growth, growthStats(plainJobs, DEFAULT_CONFIG.growth));
  assert.deepEqual(computeStats(plainJobs).growth, GR_STATS);
  assert.deepEqual(computeStats(plainJobs, {}, { overFactor: 5, minExcess: 0 }).growth.over.map((o) => o.id), ['gd']);
});

test('growthStatus prints one line per growthOf verdict, so far until the job merges (#110 AC14)', () => {
  const [ga, gb, gc, gd, ge, gf] = GR_JOBS;
  const rows: [unknown, string][] = [
    [ga, 'growth: +400 -350 (net +50) against an estimate of +100 -0: over, 4.0x, 300 lines past it'],
    [gb, 'growth: +320 -20 (net +300) against an estimate of +300 -20: within'],
    [gc, 'growth: +90 -10 (net +80), no size estimate'],
    [gd, 'growth: +150 -0 (net +150) against an estimate of +0 -0: over, 150 lines past it'],
    [ge, 'growth: +50 -80 (net -30) so far against an estimate of +100 -0: within'],
    [gf, 'growth: no gate count yet, no size estimate'],
    [{ stage: 'spec', estimate: { added: 250, removed: 30, specRound: 1 } }, 'growth: no gate count yet, estimate +250 -30'],
    [{ stage: 'build', lastGate: { stats: { added: 7, removed: 0 } } }, 'growth: +7 -0 (net +7) so far, no size estimate'],
  ];
  for (const [job, line] of rows) assert.equal(growthStatus(job, DEFAULT_CONFIG.growth), line);
  assert.equal(growthStatus(ga, { overFactor: 5, minExcess: 0 }), 'growth: +400 -350 (net +50) against an estimate of +100 -0: within');
});

test('growthStatus never throws (#110 AC15)', () => {
  const none = 'growth: no gate count yet, no size estimate';
  assert.equal(growthStatus(null, DEFAULT_CONFIG.growth), none);
  assert.equal(growthStatus([null], DEFAULT_CONFIG.growth), none);
  assert.equal(growthStatus({ get stage() { return grThrows(); } }, null), none);
  assert.equal(growthStatus(GR_JOBS[0], [null]), 'growth: +400 -350 (net +50) against an estimate of +100 -0: over, 4.0x, 300 lines past it');
});

test('the dashboard shows code growth after the sloppy-work trend, through text nodes only (#110 AC22)', () => {
  const html = DASHBOARD();
  assert.match(html, /<span class="stat" id="s-sloppy-months"><\/span>\r?\n\s*<span class="stat" id="s-growth"><\/span>/);
  assert.match(html, /setOrClear\('s-sloppy-months', [^\r\n]*\r?\n {4}const growth = growthTrend\(s\.stats\.growth\);\r?\n {4}setOrClear\('s-growth', 'Growth', growth\.text\);\r?\n {4}document\.getElementById\('s-growth'\)\.title = growth\.title;/);
  assert.match(html, /^function growthTrend\(growth\) \{\r?$/m);
  assert.doesNotMatch(html, /innerHTML/);
  const growthTrend = loadGrowthTrend();
  assert.deepEqual(growthTrend(growthStats(GR_JOBS, DEFAULT_CONFIG.growth)),
    { text: '+590 net lines over 5 merged jobs (+118 per job) · repo 1600 lines · 2 over estimate', title: 'Over estimate: gd, ga' });
  assert.deepEqual(growthTrend(GR_EMPTY), { text: '', title: '' });
  assert.deepEqual(growthTrend({ merged: 1, measured: 0, net: 0, netPerJob: null, over: [], repo: { first: null, last: null } }), { text: 'no line counts for 1 merged job', title: '' });
  const base = { merged: 2, measured: 1, net: -30, netPerJob: -30, over: [], repo: { first: null, last: { at: 'x', lines: 12, files: 1 } } };
  assert.deepEqual(growthTrend(base), { text: '-30 net lines over 1 merged job (-30 per job) · repo 12 lines', title: '' });
  assert.equal(dig(growthTrend({ ...base, net: 5, measured: 2, netPerJob: 2.5 }), 'text'), '+5 net lines over 2 merged jobs (+3 per job) · repo 12 lines');
  assert.deepEqual(growthTrend({ ...base, over: [{ id: 7 }] }), { text: '-30 net lines over 1 merged job (-30 per job) · repo 12 lines · 1 over estimate', title: '' });
  assert.equal(dig(growthTrend({ ...base, repo: null }), 'text'), '-30 net lines over 1 merged job (-30 per job)');
  assert.equal(dig(growthTrend({ ...base, repo: { first: null, last: { at: 'x', lines: '12', files: 1 } } }), 'text'), '-30 net lines over 1 merged job (-30 per job)');
});

test('readSizeEstimate and repoSizeFrom run in linear time on their worst shapes (#110 AC24)', () => {
  const extra = (n: number): string => grSwap('- Removed: 60', '- Removed: 60', ...Array.from({ length: n }, () => '- Added: 1'));
  const shapes: Record<string, (n: number) => string> = {
    'many Added items': (n) => extra(Math.floor(n / 10)),
    'a heading with trailing spaces': (n) => `## Size estimate${' '.repeat(n)}`,
    'a heading with trailing spaces then x': (n) => `## Size estimate${' '.repeat(n)}x`,
    'a long Added value': (n) => `## Size estimate${GR_LF}- Added: ${'1'.repeat(n)}`,
    'a long fence opener': (n) => grSwap('- Removed: 60', '- Removed: 60', `${'`'.repeat(n)}x`),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`readSizeEstimate: ${label}`, (n) => { const spec = make(n); return () => readSizeEstimate(spec); });
  const listings: Record<string, (n: number) => string> = {
    'many records': (n) => grRec('1', '0', 'f').repeat(Math.floor(n / 10)),
    'a deep path': (n) => grRec('1', '0', `${'a/'.repeat(n)}f.js`),
    'a path of .min': (n) => grRec('1', '0', '.min'.repeat(n)),
  };
  for (const [label, make] of Object.entries(listings)) assertLinear(`repoSizeFrom: ${label}`, (n) => { const text = make(n); return () => repoSizeFrom(text, DEFAULT_CONFIG); });
});
