// Tests of transcript usage, cost and run identity, in factory/lib/core/spend/usage.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { untyped } from './untyped.mts';
import { dig } from '../factory/lib/core/values.mts';
import {
  BRIEF_ROLES,
  briefFileFor,
  findMark,
  parseTranscriptUsage,
  resolveRunIdentity,
  runIdentity,
  runsByStage,
  sliceAfterMark,
  summarizeUsage,
  usageRecords,
} from '../factory/lib/core.mts';
import {
  RATES,
  split,
} from './core-shared.mts';
import { emptyBucket, usageLine } from './core-spend-fixtures.mts';


// ---------------------------------------------------------------- usage and cost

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
