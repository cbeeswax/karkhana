// Tests of the commands area (factory/lib/core/commands/usage.mts, #588): what the usage command decides, phase by
// phase, and the spend lines status prints, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  atlasHash,
  decideUsageLegacy,
  decideUsageRead,
  decideUsageRecords,
  decideUsageSlice,
  decideUsageStart,
  spendVerdictLines,
  usageReportLines,
} from '../factory/lib/core.mts';
import type { LegacyUsageStart, ParsedTranscript, TranscriptUsageStart, UsageFlags, UsageSliceToRecord, UsageStart, UsageStartInput } from '../factory/lib/core/commands/index.mts';
import type { SpendCause, SpendRules, SpendVerdict } from '../factory/lib/core/spend/index.mts';
import type { Job } from '../factory/lib/core/types.mts';

const USAGE_HELP = 'Usage: usage <job> --stage <name> (--transcript <file> | --tokens <n> [--model <model>]) [--ms <n>] [--agent <name>] [--cli <name>] [--cli-version <v>]';
const BAD_NAME = `${USAGE_HELP}\nThe transcript's name is not one this command reads: expected <session>.jsonl or <session>/subagents/agent-<id>.jsonl, with ids of letters, digits, _ and - only.`;
const NOW = '2026-12-22T10:00:00.000Z';
const NO_IDENTITY = { agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', briefHash: null };

const flags = (more: Partial<UsageFlags> = {}): UsageFlags =>
  ({ stage: 'build', transcript: undefined, tokens: undefined, model: undefined, ms: undefined, agent: undefined, cli: undefined, cliVersion: undefined, ...more });

/** decideUsageStart on these flags and a transcript path given as its name and folders, checked not to change its input. */
function start(f: Partial<UsageFlags>, transcriptName = '', transcriptFolders: string[] = ['work', '']): UsageStart {
  const input: UsageStartInput = { flags: flags(f), transcriptName, transcriptFolders };
  const before = structuredClone(input);
  const d = decideUsageStart(input);
  assert.deepEqual(input, before, 'the input is not changed');
  return d;
}

function legacyStart(f: Partial<UsageFlags>): LegacyUsageStart {
  const d = start({ tokens: '100', ...f });
  if (d.kind !== 'legacy') throw new Error(JSON.stringify(d));
  return d;
}

function transcriptStart(f: Partial<UsageFlags> = {}, name = 'sess-1.jsonl', folders: string[] = ['projects', '']): TranscriptUsageStart {
  const d = start({ transcript: `/x/${name}`, ...f }, name, folders);
  if (d.kind !== 'transcript') throw new Error(JSON.stringify(d));
  return d;
}

let clock = 0;
/** One assistant line of a transcript, as the harness writes it. */
const tline = (id: string, { model = 'claude-opus-5-5', input = 1000, output = 2000, cacheRead = 3000, cacheWrite = 4000, version }: { model?: string; input?: number; output?: number; cacheRead?: number; cacheWrite?: number; version?: string } = {}): string => JSON.stringify({
  type: 'assistant', timestamp: new Date(Date.UTC(2026, 11, 1, 0, 0, ++clock)).toISOString(), ...(version === undefined ? {} : { version }),
  message: { id, model, content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite } },
});

function parsed(s: TranscriptUsageStart, lines: string[]): ParsedTranscript {
  const d = decideUsageRead(s, { ok: true, text: lines.join('\r\n') });
  if (d.kind !== 'parsed') throw new Error(JSON.stringify(d));
  return d;
}

function toRecord(s: TranscriptUsageStart, p: ParsedTranscript, jobs: readonly Job[] = []): UsageSliceToRecord {
  const d = decideUsageSlice(s, p, { jobs });
  if (d.kind !== 'identify') throw new Error(JSON.stringify(d));
  return d;
}

/** A job holding one transcript record of `session`/`agent` that ended at message `last`, at `lastAt`. */
const marked = (session: string, agent: string | null, last: string, lastAt: unknown): Job => ({
  id: 'other', usage: [{ source: 'transcript', recordedAt: '2026-12-02T00:00:00.000Z', slice: { session, agent, lastMessageId: last, lastAt } }],
});

test('decideUsageStart refuses a missing stage and anything but exactly one of --transcript and --tokens (#588)', () => {
  const cases: Partial<UsageFlags>[] = [
    { stage: undefined, tokens: '5' }, { stage: true, tokens: '5' }, { stage: '', tokens: '5' },
    { tokens: undefined }, { tokens: '5', transcript: '/x/s.jsonl' }, { tokens: true, transcript: true },
    // --tokens that is no finite number.
    { tokens: true }, { tokens: 'abc' }, { tokens: 'Infinity' }, { tokens: 'NaN' },
    // --tokens that is no count: empty, hex, negative, a fraction, an exponent (#596).
    { tokens: '' }, { tokens: '0x10' }, { tokens: '-3' }, { tokens: '1.5' }, { tokens: '1e3' }, { tokens: ' 5' },
    // A flag with no value, or --ms that is no number of milliseconds (#596).
    { tokens: '5', model: true }, { tokens: '5', ms: true }, { tokens: '5', ms: 'soon' }, { tokens: '5', ms: '-1' }, { tokens: '5', ms: '' },
    { transcript: '/x/s.jsonl', ms: true }, { transcript: '/x/s.jsonl', ms: 'soon' },
  ];
  for (const f of cases) assert.deepEqual(start(f, 's.jsonl'), { kind: 'refuse', message: USAGE_HELP }, JSON.stringify(f));
});

test('decideUsageStart: a legacy record, its model, time and brief by default (#588)', () => {
  assert.deepEqual(start({ tokens: '1200', model: 'opus', ms: '1500', agent: 'a', cli: 'c', cliVersion: 'v' }), {
    kind: 'legacy', stage: 'build', tokens: 1200, model: 'opus', ms: 1500,
    identityFlags: { agent: 'a', cli: 'c', cliVersion: 'v' }, brief: 'brief-builder.md',
  });
  const rows: [Partial<UsageFlags>, keyof LegacyUsageStart, unknown][] = [
    [{}, 'model', 'unknown'], [{ model: '' }, 'model', 'unknown'],
    [{ ms: '0' }, 'ms', null], [{}, 'ms', null], [{ ms: '2.5' }, 'ms', 2.5],
    [{ tokens: '0' }, 'tokens', 0], [{ tokens: '007' }, 'tokens', 7],
    [{ stage: 'spec' }, 'brief', 'brief-spec.md'], [{ stage: 'approve' }, 'brief', 'brief.md'], [{ stage: 'custom' }, 'brief', null],
  ];
  for (const [f, key, want] of rows) assert.deepEqual(legacyStart(f)[key], want, JSON.stringify(f));
});

test('decideUsageStart: the transcript key from the file name and the folders above it (#588)', () => {
  assert.deepEqual(start({ transcript: '/h/p/sess-1.jsonl', ms: '7' }, 'sess-1.jsonl', ['p', 'h', '']), {
    kind: 'transcript', stage: 'build', path: '/h/p/sess-1.jsonl', name: 'sess-1.jsonl', key: { session: 'sess-1', agent: null }, ms: 7,
    identityFlags: { agent: undefined, cli: undefined, cliVersion: undefined },
  });
  const key = (name: string, folders: string[]) => { const d = start({ transcript: name }, name, folders); return d.kind === 'transcript' ? d.key : d.kind; };
  assert.deepEqual(key('agent-a1.jsonl', ['subagents', 'sess-1', 'p', '']), { session: 'sess-1', agent: 'a1' });
  assert.deepEqual(key('agent-a1.jsonl', ['deep', 'subagents', 'sess-2', 'subagents', 'x', '']), { session: 'sess-2', agent: 'a1' }, 'the nearest subagents folder');
  const refused: [string, string[]][] = [
    ['journal.jsonl', ['p', '']], ['notes.txt', ['p', '']], ['.jsonl', ['p', '']], ['sess 1.jsonl', ['p', '']],
    ['agent-a1.jsonl', ['p', 'h', '']], ['agent-a1.jsonl', ['subagents', 'bad id', '']], ['agent-a 1.jsonl', ['subagents', 's', '']],
    // A subagents folder at the top has no folder above it to name the session; the root is never one.
    ['agent-a1.jsonl', ['subagents', '']], ['agent-a1.jsonl', ['subagents']], ['agent-a1.jsonl', []],
    [`${'x'.repeat(129)}.jsonl`, ['p', '']],
  ];
  for (const [name, folders] of refused) assert.deepEqual(start({ transcript: name }, name, folders), { kind: 'refuse', message: BAD_NAME }, `${name} in ${folders.join('/')}`);
  assert.deepEqual(start({ transcript: true }, 'true', ['p', '']), { kind: 'refuse', message: BAD_NAME }, 'a bare --transcript names no file');
});

test('decideUsageLegacy: the record in its key order, who ran it, and the message (#588)', () => {
  const brief = new TextEncoder().encode('# Brief\n');
  const s = legacyStart({ tokens: '1200', model: 'opus', ms: '9', agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.0' });
  const before = structuredClone(s);
  const d = decideUsageLegacy(s, { briefBytes: brief, now: NOW });
  assert.deepEqual(s, before);
  assert.deepEqual(d, {
    kind: 'record', warnings: [], message: 'Recorded 1200 tokens for build.',
    records: [{ stage: 'build', model: 'opus', tokens: 1200, ms: 9, source: 'legacy', identity: { agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.0', briefHash: atlasHash(brief) }, recordedAt: NOW }],
  });
  const first = d.records[0];
  assert.deepEqual(first && Object.keys(first), ['stage', 'model', 'tokens', 'ms', 'source', 'identity', 'recordedAt']);
  const odd = decideUsageLegacy(legacyStart({ cli: 'Bad CLI', agent: true }), { briefBytes: null, now: NOW });
  assert.deepEqual(odd.warnings, [
    'Warning: the --agent value is not of the expected shape; it was not recorded.',
    'Warning: the --cli value is not of the expected shape; it was not recorded.',
  ]);
  assert.deepEqual(odd.records[0]?.identity, NO_IDENTITY);
  // An empty brief file is read, and hashed.
  assert.equal(decideUsageLegacy(legacyStart({}), { briefBytes: new Uint8Array(0), now: NOW }).records[0]?.identity.briefHash, atlasHash(new Uint8Array(0)));
});

test('decideUsageRead: an unreadable transcript names only its file and code; no usage is refused; skipped lines warn (#588)', () => {
  const s = transcriptStart();
  assert.deepEqual(decideUsageRead(s, { ok: false, code: 'ENOENT' }), { kind: 'refuse', message: 'Cannot read transcript sess-1.jsonl: ENOENT' });
  for (const code of [undefined, null, '']) assert.deepEqual(decideUsageRead(s, { ok: false, code }), { kind: 'refuse', message: 'Cannot read transcript sess-1.jsonl: unreadable' });
  const none = { kind: 'refuse', message: 'no usage found in transcript; has the format changed?' };
  assert.deepEqual(decideUsageRead(s, { ok: true, text: '' }), none);
  assert.deepEqual(decideUsageRead(s, { ok: true, text: '{"type":"user"}\n{broken' }), none, 'skipped lines alone are no usage');
  const p = parsed(s, [tline('m1'), '{broken', '', tline('m2')]);
  assert.deepEqual(p.warnings, ['Warning: skipped 1 transcript lines that are not JSON or whose id, model or time is not of the expected shape; their usage is not counted.']);
  assert.deepEqual(p.messages.map((m) => m.id), ['m1', 'm2']);
  assert.equal(p.lines.length, 4, 'split on CRLF and LF alike');
  assert.deepEqual(parsed(s, [tline('m1')]).warnings, []);
  // A synthetic message is a usage line that counts nothing.
  const synthetic = JSON.stringify({ type: 'assistant', timestamp: NOW, message: { id: 'm9', model: '<synthetic>', usage: {} } });
  assert.deepEqual(parsed(s, [synthetic]).messages, []);
});

test('decideUsageSlice: the messages after the newest record of the same transcript, and what to read next (#588)', () => {
  const main = transcriptStart();
  const p = parsed(main, [tline('m1'), tline('m2'), tline('m3')]);
  const before = structuredClone(p);
  assert.deepEqual(toRecord(main, p), { kind: 'identify', warnings: [], messages: p.messages, meta: null, brief: 'brief-builder.md' });
  assert.deepEqual(toRecord(main, p, [marked('sess-1', null, 'm1', NOW)]).messages.map((m) => m.id), ['m2', 'm3']);
  // A record of another transcript, or of a subagent of this session, is no mark.
  assert.equal(toRecord(main, p, [marked('sess-2', null, 'm2', NOW), marked('sess-1', 'a1', 'm2', NOW)]).messages.length, 3);
  assert.deepEqual(p, before, 'the parsed transcript is not changed');
  const sub = transcriptStart({ stage: 'review' }, 'agent-a1.jsonl', ['subagents', 'sess-1', '']);
  const ps = parsed(sub, [tline('m1')]);
  assert.deepEqual(toRecord(sub, ps), { kind: 'identify', warnings: [], messages: ps.messages, meta: { name: 'agent-a1.meta.json', maxBytes: 65536 }, brief: 'brief-reviewers.md' });
  assert.equal(toRecord(transcriptStart({ stage: 'other' }), p).brief, null);
});

test('decideUsageSlice: a mark whose message is gone falls back to its time, or is refused without one (#588)', () => {
  const s = transcriptStart();
  const p = parsed(s, [tline('m1'), tline('m2')]);
  const [m1, m2] = p.messages;
  assert.ok(m1 && m2);
  const fallback = toRecord(s, p, [marked('sess-1', null, 'gone', m1.at)]);
  assert.deepEqual(fallback.warnings, [`Warning: the last recorded message is no longer in the transcript; counting messages after ${m1.at}.`]);
  assert.deepEqual(fallback.messages.map((m) => m.id), ['m2']);
  for (const lastAt of [null, 'yesterday', undefined]) {
    assert.deepEqual(decideUsageSlice(s, p, { jobs: [marked('sess-1', null, 'gone', lastAt)] }), { kind: 'refuse', message: 'The last recorded message of this transcript is no longer in it, and its time is unknown; nothing recorded.' });
  }
  assert.deepEqual(decideUsageSlice(s, p, { jobs: [marked('sess-1', null, 'm2', m2.at)] }), { kind: 'nothing', warnings: [], message: `No new usage since ${m2.at}.` });
  assert.deepEqual(decideUsageSlice(s, p, { jobs: [marked('sess-1', null, 'gone', m2.at)] }), {
    kind: 'nothing', warnings: [`Warning: the last recorded message is no longer in the transcript; counting messages after ${m2.at}.`], message: `No new usage since ${m2.at}.`,
  });
  const empty = parsed(s, [JSON.stringify({ type: 'assistant', timestamp: NOW, message: { id: 'm9', model: '<synthetic>', usage: {} } })]);
  assert.deepEqual(decideUsageSlice(s, empty, { jobs: [] }), { kind: 'nothing', warnings: [], message: 'No new usage in the transcript.' });
});

test('decideUsageRecords: one record per model, who ran it, the context, and the message (#588)', () => {
  const s = transcriptStart({ ms: '1500', cli: 'claude-code' }, 'agent-a1.jsonl', ['subagents', 'sess-1', '']);
  const p = parsed(s, [tline('m1'), tline('m2', { model: 'claude-sonnet-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 40 }), tline('m3', { version: '2.1.7' })]);
  const slice = toRecord(s, p);
  const brief = new TextEncoder().encode('brief');
  const facts = { metaText: '{"agentType":"karkhana:factory-builder","other":1}', briefBytes: brief, root: '/repo', now: NOW };
  const before = structuredClone({ s, p, slice });
  const d = decideUsageRecords(s, p, slice, facts);
  assert.deepEqual({ s, p, slice }, before, 'nothing given is changed');
  assert.equal(d.kind, 'record');
  assert.deepEqual(d.warnings, []);
  assert.equal(d.message, 'Recorded 3 messages for build: claude-opus-5-5 in 2k out 4k cache read 6k cache write 8k; claude-sonnet-5-5 in 10 out 20 cache read 30 cache write 40');
  assert.deepEqual(d.records.map((r) => [r.model, r.messages, r.ms, r.run, r.recordedAt]), [
    ['claude-opus-5-5', 2, 1500, 'sess-1:a1:m3', NOW], ['claude-sonnet-5-5', 1, null, 'sess-1:a1:m3', NOW],
  ]);
  assert.deepEqual(d.records[0]?.identity, { agent: 'karkhana:factory-builder', cli: 'claude-code', cliVersion: '2.1.7', briefHash: atlasHash(brief) });
  assert.deepEqual(d.records[0]?.context, { toolChars: 0, calls: 0, top: [] });
  assert.equal(d.records[1]?.context, undefined);
  // The agent type is read only from a meta file that parses to an object holding it.
  for (const metaText of [null, '{broken', '[1]', '{"type":"x"}', '"agentType"']) {
    assert.equal(decideUsageRecords(s, p, slice, { ...facts, metaText }).records[0]?.identity.agent, 'unknown', String(metaText));
  }
  const differs = decideUsageRecords(s, p, slice, { ...facts, metaText: '{"agentType":"factory-spec"}' });
  assert.equal(differs.records[0]?.identity.agent, 'factory-spec');
  const flagged = transcriptStart({ agent: 'factory-builder', cliVersion: '!' }, 'agent-a1.jsonl', ['subagents', 'sess-1', '']);
  assert.deepEqual(decideUsageRecords(flagged, p, toRecord(flagged, p), { ...facts, metaText: '{"agentType":"factory-spec"}' }).warnings, [
    'Warning: the --cli-version value is not of the expected shape; it was not recorded.',
    'Warning: --agent factory-builder differs from the transcript\'s agent type factory-spec; factory-builder was recorded.',
  ]);
  // The main session names no meta file, so any text given is not read.
  const main = transcriptStart();
  const pm = parsed(main, [tline('m1')]);
  assert.equal(decideUsageRecords(main, pm, toRecord(main, pm), facts).records[0]?.identity.agent, 'unknown');
});

const PRICING = DEFAULT_CONFIG.pricing;
const opusRecord = (more: Record<string, unknown> = {}) => ({
  stage: 'build', model: 'claude-opus-5-5', source: 'transcript', input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 2,
  run: 'sess-1:main:m2', identity: { agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.0', briefHash: null }, ...more,
});

test('usageReportLines: cost, tokens, buckets, runs and what was not priced, each only when there is something to show (#588)', () => {
  assert.deepEqual(usageReportLines({ id: 'j', usage: [] }, PRICING), ['usage: none recorded']);
  assert.deepEqual(usageReportLines({ id: 'j' }, PRICING), ['usage: none recorded']);
  const job: Job = { id: 'j', usage: [opusRecord()], lastGate: { stats: { files: 2, added: 30, removed: 10 } } };
  const before = structuredClone(job);
  assert.deepEqual(usageReportLines(job, PRICING), [
    'cost:   ~$6.00 at standard rates (pricing 2026-12-06) · ~$0.150 per changed line (40)',
    'tokens: in 1.0M · out 100k · cache read 0 · cache write 0',
    '  by stage: build ~$6.00', '  by model: claude-opus-5-5 ~$6.00', '  by CLI: claude-code ~$6.00',
    '  runs:', '    build factory-builder on claude-opus-5-5 via claude-code 2.1.0 (1 run)',
  ]);
  assert.deepEqual(job, before);
  const mixed = usageReportLines({ id: 'j', usage: [opusRecord({ premium: { fast: 1, usGeo: 0 } }), opusRecord({ model: 'mystery-1', run: 'r2', identity: {} }), { stage: 'spec', model: 'opus', tokens: 2_000_000 }] }, { ...PRICING, opus: 15, asOf: undefined });
  assert.deepEqual(mixed, [
    'cost:   ~$6.00 + unpriced at standard rates',
    'tokens: in 2.0M · out 200k · cache read 0 · cache write 0',
    '  premium: 1 messages at fast or US-only rates, priced at standard rates',
    '  by stage: build ~$6.00 + unpriced', '  by model: claude-opus-5-5 ~$6.00, mystery-1 unpriced', '  by CLI: claude-code ~$6.00, unknown unpriced',
    '  unpriced: mystery-1 1.1M tokens',
    '  legacy, unsplit: 2.0M tokens (~$30.00 at the old flat rate)',
    '  runs:',
    '    build factory-builder on claude-opus-5-5 via claude-code 2.1.0 (1 run)',
    '    build unknown on mystery-1 via unknown (1 run)',
    '    spec unknown on opus via unknown (1 run)',
    '  passes: build 1 ~$6.00, 2 fresh unpriced',
  ]);
  assert.deepEqual(usageReportLines({ id: 'j', usage: [{ stage: 'spec', model: 'x', tokens: 5 }, { stage: 'spec', model: 'x', tokens: 5 }] }, PRICING), [
    '  legacy, unsplit: 10 tokens', '  runs:', '    spec unknown on x via unknown (2 runs)',
  ]);
});

test('usageReportLines: a passes line only when a resumable stage had two passes or more (#588)', () => {
  const pass = (run: string, last: string, first: string) => opusRecord({ run, slice: { session: 's', agent: run, firstMessageId: first, lastMessageId: last, firstAt: NOW, lastAt: NOW, lastContext: 1 } });
  const lines = usageReportLines({ id: 'j', usage: [pass('a', 'm2', 'm1'), pass('b', 'm4', 'm3')] }, PRICING);
  const passes = lines.filter((l) => l.startsWith('  passes: '));
  assert.equal(passes.length, 1, lines.join('\n'));
  assert.match(passes[0] ?? '', /^ {2}passes: build 1 ~\$6\.00, 2 \w+ ~\$6\.00$/);
  assert.equal(usageReportLines({ id: 'j', usage: [pass('a', 'm2', 'm1')] }, PRICING).some((l) => l.includes('passes')), false);
});

const RULES: SpendRules = { factor: 1.5, minGroup: 5, bandEdges: [300, 800] };
const FIELDS = { finished: true, triggers: [], cost: null, group: null, median: null, threshold: null, excess: null, causes: [] };

test('spendVerdictLines: each kind of verdict (#588)', () => {
  assert.deepEqual(spendVerdictLines(null, RULES), []);
  assert.deepEqual(spendVerdictLines(undefined, RULES), []);
  const rows: [SpendVerdict, string[]][] = [
    [{ ...FIELDS, status: 'not-judged', why: 'no-usage' }, ['spend:  not judged, no usage recorded']],
    [{ ...FIELDS, status: 'not-judged', why: 'legacy' }, ['spend:  not judged, usage holds legacy records']],
    [{ ...FIELDS, status: 'not-judged', why: 'unpriced' }, ['spend:  not judged, usage not fully priced']],
    [{ ...FIELDS, status: 'no-norm', why: 'no-type', cost: 3 }, ['spend:  no norm, the job has no type']],
    [{ ...FIELDS, status: 'no-norm', why: 'too-few', cost: 3, group: { type: 'feature', band: 'small', fallback: true, jobs: 2 } }, ['spend:  no norm, only 2 merged feature jobs to compare with (fewer than 5)']],
    [{ ...FIELDS, status: 'within', why: null, cost: 3, median: 2.5, group: { type: 'feature', band: 'small', fallback: false, jobs: 6 } }, ['spend:  within the norm, ~$3.00 against a median ~$2.50 of 6 merged feature jobs of small size']],
    [{ ...FIELDS, status: 'within', why: null, cost: 3, median: 2.5, group: { type: 'feature', band: 'unsized', fallback: false, jobs: 6 } }, ['spend:  within the norm, ~$3.00 against a median ~$2.50 of 6 merged feature jobs with no recorded size']],
    [{ ...FIELDS, status: 'within', why: null, cost: 3, median: 2.5, group: { type: 'fix', band: 'large', fallback: true, jobs: 7 } }, ['spend:  within the norm, ~$3.00 against a median ~$2.50 of 7 merged fix jobs (any size: too few large ones)']],
    [{ ...FIELDS, status: 'within', why: null, cost: 3, median: 2.5, group: { type: 'fix', band: 'unsized', fallback: true, jobs: 7 } }, ['spend:  within the norm, ~$3.00 against a median ~$2.50 of 7 merged fix jobs (any size: this job has no recorded size)']],
    // A judged verdict missing its group, cost or median prints nothing.
    [{ ...FIELDS, status: 'within', why: null, cost: 3, median: null, group: { type: 'fix', band: 'large', fallback: false, jobs: 7 } }, []],
    [{ ...FIELDS, status: 'overspent', why: null, cost: 9, median: 0, excess: 9, finished: false, group: { type: 'fix', band: 'small', fallback: false, jobs: 5 } }, ['spend:  overspent, ~$9.00 is above the median ~$0.00 of 5 merged fix jobs of small size, ~$9.00 over so far']],
  ];
  for (const [verdict, want] of rows) {
    const before = structuredClone(verdict);
    assert.deepEqual(spendVerdictLines(verdict, RULES), want, JSON.stringify(verdict));
    assert.deepEqual(verdict, before);
  }
});

test('spendVerdictLines: an overspent job lists each cause, numbered (#588)', () => {
  const causes: SpendCause[] = [
    { kind: 'stage', stage: 'build', cost: 6, norm: 2, excess: 4, visits: 3, passes: { first: 1, fresh: 1, continued: 1 } },
    { kind: 'spec-rounds', rounds: 4, norm: 1, extra: 3 },
    { kind: 'rework-rounds', rounds: 3, norm: 1, extra: 2, reviewerFails: { correctness: 2, security: 1 }, baseRounds: 1, reopenedRule: 'stale-review' },
    { kind: 'rework-rounds', rounds: 3, norm: 1, extra: 2, reviewerFails: {}, baseRounds: 0, reopenedRule: null },
    { kind: 'gate-failures', failures: 5, norm: 1, extra: 4 },
    { kind: 'fresh-passes', fresh: 2, continued: 1, norm: 0, freshCost: 1.234 },
    { kind: 'sloppy-work', total: 3, norm: 1, byKind: [{ kind: 'grill-missing', stage: 'build', count: 2 }, { kind: 'gate-stall', stage: 'review', count: 1 }] },
    { kind: 'brief-size', bytes: 1234.6, norm: 800.2 },
    { kind: 'input', inputTokens: 1_500_000.4, norm: 400_000, cacheReadShare: 0.123, normShare: null, maxContext: 150_400 },
    { kind: 'input', inputTokens: 900, norm: 400, cacheReadShare: null, normShare: 0.5, maxContext: null },
  ];
  const verdict: SpendVerdict = { ...FIELDS, status: 'overspent', why: null, cost: 9, median: 3, excess: 6, causes, group: { type: 'feature', band: 'medium', fallback: false, jobs: 8 } };
  assert.deepEqual(spendVerdictLines(verdict, RULES), [
    'spend:  overspent, ~$9.00 is 3.0x the median ~$3.00 of 8 merged feature jobs of medium size, ~$6.00 over',
    '  1. build stage ~$6.00 against ~$2.00 (+$4.00): 3 visits, passes 1 first, 1 fresh, 1 continued',
    '  2. spec rounds: 4 against 1 (+3)',
    '  3. rework rounds: 3 against 1 (+2); reviewer fails: correctness 2, security 1; base rounds 1; reopened by stale-review',
    '  4. rework rounds: 3 against 1 (+2)',
    '  5. gate failures: 5 against 1 (+4)',
    '  6. fresh passes: 2 against 0 (~$1.23), 1 continued',
    '  7. sloppy work: 3 against 1: grill-missing (build) x2, gate-stall (review) x1',
    '  8. brief: 1235 bytes against 800',
    '  9. input: 1.5M tokens against 400k, cache-read share 12% against none, largest context 150k tokens',
    '  10. input: 900 tokens against 400, cache-read share none against 50%',
  ]);
});
