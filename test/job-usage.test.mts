// End-to-end tests of the job program: usage, the spend report status and stats print, and the budget, in factory/cli/job/usage.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { runIdentity } from '../factory/lib/core.mts';
import { dig, lookup } from '../factory/lib/core/values.mts';
import { tline } from './job-fixtures.mts';
import {
  JOB,
  createJob,
  list,
  makeRepo,
  present,
  spendJob,
  str,
  toBuild,
  transcripts,
} from './job-harness.mts';
import type { Rec, Repo } from './job-harness.mts';

const transcriptRecords = (r: Repo, id: string) => r.state(id).usage.filter((u) => u.source === 'transcript');

test('usage --transcript records split tokens per model, keeps no text or path, and ms once per call', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Split spend');
    const sentinel = ['SENT', 'INEL', String(process.pid)].join('-');
    const file = t.write('sess-1/subagents/agent-a1.jsonl', [
      JSON.stringify({ type: 'user', message: { content: `${sentinel} prompt` } }),
      tline('m1', { text: sentinel }), tline('m2', { model: 'claude-sonnet-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 40 }), tline('m3'),
      '{broken',
    ]);
    const out = r.job('usage', id, '--stage', 'build', '--transcript', file, '--ms', '1500');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /skipped 1 transcript lines/);
    assert.match(out.out, /^Recorded 3 messages for build: claude-opus-5-5 in 2k out 4k cache read 6k cache write 8k; claude-sonnet-5-5 in 10 out 20 cache read 30 cache write 40$/m);
    assert.doesNotMatch(out.out, new RegExp(t.dir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')), 'the path is never printed');
    const recs = transcriptRecords(r, id);
    assert.deepEqual(recs.map((u) => [u.model, u.messages, u.ms, u.run, present(u.slice).session, present(u.slice).agent]), [
      ['claude-opus-5-5', 2, 1500, 'sess-1:a1:m3', 'sess-1', 'a1'], ['claude-sonnet-5-5', 1, null, 'sess-1:a1:m3', 'sess-1', 'a1'],
    ]);
    const raw = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    assert.equal(raw.includes(sentinel), false, 'no transcript text in job.json');
    assert.equal(raw.includes(t.dir) || raw.includes(JSON.stringify(t.dir).slice(1, -1)) || raw.includes('factory-transcripts-'), false, 'no transcript path in job.json');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript records what the run read into context by kind of call, with no text, and stats pools it (#472)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Context spend');
    const sentinel = ['SENT', 'INEL', String(process.pid)].join('-');
    const withTool = JSON.parse(tline('m1'));
    withTool.message.content = [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: `sed -n 1,9p ${sentinel}.js` } }];
    const file = t.write('sess-ctx/subagents/agent-c1.jsonl', [
      JSON.stringify(withTool),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: `${sentinel} ${'x'.repeat(200)}` }] } }),
      tline('m2'),
    ]);
    const out = r.job('usage', id, '--stage', 'build', '--transcript', file);
    assert.equal(out.code, 0, out.out);
    const [rec] = transcriptRecords(r, id);
    assert.deepEqual(present(rec).context, { toolChars: sentinel.length + 201, calls: 1, top: [{ key: 'shell:sed', chars: sentinel.length + 201, calls: 1 }] });
    assert.equal(readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8').includes(sentinel), false, 'no command or result text in job.json');
    const stats = JSON.parse(r.job('stats').out);
    assert.deepEqual(stats.context.byStage.build, { runs: 1, toolChars: sentinel.length + 201, top: [{ key: 'shell:sed', chars: sentinel.length + 201, calls: 1, share: 1 }] });
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript records only what a resumed subagent added, and nothing when nothing is new', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const a = toBuild(r, 'First job');
    const b = toBuild(r, 'Second job');
    const file = t.write('sess-2/subagents/workflows/wf_1/agent-x.jsonl', [tline('m1'), tline('m2')]);
    assert.equal(r.job('usage', a, '--stage', 'build', '--transcript', file).code, 0);
    const before = r.state(a).usage;
    const again = r.job('usage', a, '--stage', 'build', '--transcript', file);
    assert.equal(again.code, 0);
    assert.match(again.out, new RegExp(`^No new usage since ${present(present(before[0]).slice).lastAt}\\.$`, 'm'));
    assert.equal(r.state(a).usage.length, 1, 'nothing written');
    t.write('sess-2/subagents/workflows/wf_1/agent-x.jsonl', [tline('m3', { input: 7 }), tline('m4', { input: 9 })], true);
    assert.equal(r.job('usage', b, '--stage', 'review', '--transcript', file).code, 0);
    const second = transcriptRecords(r, b);
    assert.deepEqual(second.map((u) => [u.messages, u.input, present(u.slice).firstMessageId, present(u.slice).lastMessageId]), [[2, 16, 'm3', 'm4']]);
    assert.deepEqual(r.state(a).usage, before, 'the first record is unchanged');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript charges a main session to two jobs without counting a message twice', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const a = toBuild(r, 'Job A');
    const b = toBuild(r, 'Job B');
    const file = t.write('main-sess.jsonl', [tline('o1'), tline('o2'), tline('syn', { model: '<synthetic>' })]);
    assert.equal(r.job('usage', a, '--stage', 'orchestrator', '--transcript', file).code, 0);
    const before = r.state(a).usage;
    assert.deepEqual(before.map((u) => [present(u.slice).session, present(u.slice).agent, u.messages, u.run]), [['main-sess', null, 2, 'main-sess:main:o2']]);
    t.write('main-sess.jsonl', [tline('o3')], true);
    assert.equal(r.job('usage', b, '--stage', 'orchestrator', '--transcript', file).code, 0);
    assert.deepEqual(transcriptRecords(r, b).map((u) => [u.messages, present(u.slice).firstMessageId]), [[1, 'o3']]);
    assert.deepEqual(r.state(a).usage, before);
    // A newest record without a usable time, whose message is gone: nothing is recounted, and it says so.
    const lost = r.state(b);
    present(present(lost.usage[0]).slice).lastAt = '';
    writeFileSync(join(r.root, 'factory', 'jobs', b, 'job.json'), JSON.stringify(lost));
    t.write('main-sess.jsonl', [tline('o9')]);
    const out = r.job('usage', b, '--stage', 'orchestrator', '--transcript', file);
    assert.deepEqual([out.code !== 0, /its time is unknown; nothing recorded/.test(out.out), r.state(b).usage.length], [true, true, 1]);
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript reads the key from the path, and refuses paths, files and flags it cannot use', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Bad calls');
    const good = [tline('k1')];
    const okFiles = [['s1/subagents/agent-abc.jsonl', 's1', 'abc'], ['s2/subagents/workflows/wf_1/agent-abc.jsonl', 's2', 'abc'], ['s3.jsonl', 's3', null]] satisfies [string, string, string | null][];
    for (const [rel, session, agent] of okFiles) {
      assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', t.write(rel, good)).code, 0, rel);
      assert.deepEqual([present(present(transcriptRecords(r, id).at(-1)).slice).session, present(present(transcriptRecords(r, id).at(-1)).slice).agent], [session, agent], rel);
    }
    const count = r.state(id).usage.length;
    const usage = /Usage: usage <job> --stage/;
    const named = /Usage: usage <job> --stage[^]*expected <session>\.jsonl or <session>\/subagents\/agent-<id>\.jsonl/;
    const refused = [
      [['--transcript', t.write('s4/subagents/workflows/wf_1/journal.jsonl', good)], named],
      [['--transcript', t.write('loose/agent-abc.jsonl', good)], named],
      [['--transcript', t.write('s5/notes.txt', good)], named],
      [['--transcript', t.write('bad id!.jsonl', good)], named],
      [['--transcript', t.write('s10/subagents/agent-x.y.jsonl', good)], named],
      [['--transcript', t.write(`${'s'.repeat(129)}.jsonl`, good)], named],
      [['--transcript'], usage],
      [['--transcript', t.write('s6.jsonl', good), '--tokens', '5'], usage],
      [[], usage],
      [['--tokens'], usage],
      [['--transcript', join(t.dir, 'missing.jsonl')], /Cannot read transcript missing\.jsonl: ENOENT/],
      [['--transcript', t.write('s7.jsonl', [JSON.stringify({ type: 'user', message: {} })])], /no usage found in transcript; has the format changed\?/],
    ] satisfies [string[], RegExp][];
    for (const [args, message] of refused) {
      const out = r.job('usage', id, '--stage', 'build', ...args);
      assert.notEqual(out.code, 0, args.join(' '));
      assert.match(out.out, present(message), args.join(' '));
      assert.equal(out.out.includes(t.dir), false, `the folder is not printed: ${args.join(' ')}`);
    }
    const noStage = r.job('usage', id, '--transcript', t.write('s8.jsonl', good));
    assert.notEqual(noStage.code, 0);
    assert.match(noStage.out, usage);
    const onlySynthetic = r.job('usage', id, '--stage', 'build', '--transcript', t.write('s9.jsonl', [tline('z', { model: '<synthetic>' })]));
    assert.equal(onlySynthetic.code, 0);
    assert.match(onlySynthetic.out, /No new usage/);
    assert.equal(r.state(id).usage.length, count, 'no failure wrote anything');
    assert.equal(r.job('usage', id, '--stage', 'spec', '--model', 'opus', '--tokens', '500', '--ms', '9').code, 0);
    const legacy = present(r.state(id).usage.at(-1));
    assert.deepEqual(Object.keys(legacy), ['stage', 'model', 'tokens', 'ms', 'source', 'identity', 'recordedAt']);
    assert.deepEqual([legacy.stage, legacy.model, legacy.tokens, legacy.ms, legacy.source], ['spec', 'opus', 500, 9, 'legacy']);
  } finally { t.cleanup(); r.cleanup(); }
});

test('status shows cost, tokens by kind, stage and model, unpriced and legacy tokens; stats returns the usage object', () => {
  const r = makeRepo({ pricing: { opus: 15 } });
  const t = transcripts();
  try {
    const id = toBuild(r, 'Count spend');
    assert.match(r.job('status', id).out, /^usage: none recorded$/m);
    assert.equal(r.job('usage', id, '--stage', 'spec', '--model', 'opus', '--tokens', '1200000').code, 0);
    let status = r.job('status', id).out;
    assert.match(status, /^ {2}legacy, unsplit: 1\.2M tokens \(~\$18\.00 at the old flat rate\)$/m);
    assert.doesNotMatch(status, /^cost:|^tokens:|by stage:/m, 'a legacy-only job shows only the legacy line');
    const file = t.write('s/subagents/agent-q.jsonl', [
      tline('a', { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0, version: '2.1.340' }),
      tline('b', { model: 'claude-haiku-5-5', input: 30000, output: 0, cacheRead: 0, cacheWrite: 0, version: '2.1.340' }),
    ]);
    status = r.job('status', id).out;
    assert.match(status, /^ {2}runs:\r?\n {4}spec unknown on opus via unknown \(1 run\)$/m, 'a legacy-only job lists its run');
    assert.doesNotMatch(status, /by stage:|by CLI:/);
    assert.equal(r.job('usage', id, '--stage', 'build', '--agent', 'factory-builder', '--cli', 'claude-code', '--transcript', file).code, 0);
    status = r.job('status', id).out;
    assert.match(status, /^cost: {3}~\$4\.00 \+ unpriced at standard rates \(pricing 2026-12-06\)$/m, 'a partly unpriced total is never shown as complete');
    assert.match(status, /^tokens: in 1\.0M · out 0 · cache read 0 · cache write 0$/m);
    assert.match(status, /^ {2}by stage: build ~\$4\.00 \+ unpriced$/m, 'the legacy-only spec stage is left out');
    assert.match(status, /^ {2}by model: claude-opus-5-5 ~\$4\.00, claude-haiku-5-5 unpriced$/m);
    assert.match(status, /^ {2}unpriced: claude-haiku-5-5 30k tokens$/m);
    assert.match(status, /^ {2}legacy, unsplit: 1\.2M tokens/m);
    const lines = status.split(/\r?\n/);
    const order = ['  by CLI: claude-code ~$4.00 + unpriced', '  runs:', '    spec unknown on opus via unknown (1 run)', '    build factory-builder on claude-opus-5-5, claude-haiku-5-5 via claude-code 2.1.340 (1 run)'].map((l) => lines.indexOf(l));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > present(order[i - 1]))), `by CLI and runs lines in order: ${order}`);
    assert.ok(lines.indexOf('  by CLI: claude-code ~$4.00 + unpriced') === lines.findIndex((l) => l.startsWith('  by model: ')) + 1, 'by CLI follows by model');
    assert.ok(lines.findIndex((l) => l.startsWith('  legacy, unsplit:')) < present(order[1]), 'runs come after the legacy line');
    const stats = JSON.parse(r.job('stats').out);
    assert.deepEqual(Object.keys(stats.usage.byCli), ['unknown', 'claude-code']);
    assert.equal(stats.usage.byCli.unknown.legacyTokens, 1200000);
    assert.equal(stats.usage.byCli['claude-code'].cost, 4);
    assert.equal(stats.usage.total.cost, 4);
    assert.equal(stats.usage.total.legacyTokens, 1200000);
    assert.equal(stats.usage.byJob[id].cost, 4);
    assert.deepEqual(stats.pricing, { source: 'https://platform.claude.com/docs/en/about-claude/pricing', asOf: '2026-12-06' });
    assert.deepEqual(stats.pricingErrors, []);
    assert.equal(stats.tokens, undefined);
  } finally { t.cleanup(); r.cleanup(); }
});

// The sha256 the factory stores for a brief: over its bytes with CR LF folded to LF.
const lfHash = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
const metaSentinel = () => ['META', 'SENT', String(process.pid)].join('-');
const META = () => `{"agentType":"factory-builder","description":"${metaSentinel()} free text that must never be stored"}`;
const transcriptJob = (sentinel: string) => [
  JSON.stringify({ type: 'user', message: { content: `${sentinel} prompt` } }),
  tline('m1', { text: sentinel, version: '2.1.340' }),
  tline('m2', { model: 'claude-sonnet-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 40, version: '2.1.340' }),
];

test('usage records who ran a subagent, from the flags, the meta file and the transcript, with the brief hash over LF bytes (#104 AC10)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Identity');
    const brief = join(r.root, 'factory', 'jobs', id, 'brief-builder.md');
    writeFileSync(brief, 'one\r\ntwo\r\n');
    const H = createHash('sha256').update('one\ntwo\n').digest('hex');
    assert.notEqual(H, createHash('sha256').update(readFileSync(brief)).digest('hex'), 'the raw bytes hash differently');
    const sentinel = ['SENT', 'INEL', String(process.pid)].join('-');
    const lines = transcriptJob(sentinel);
    const file = t.write('sess-1/subagents/agent-a1.jsonl', lines);
    t.write('sess-1/subagents/agent-a1.meta.json', [META()]);
    const out = r.job('usage', id, '--stage', 'build', '--agent', 'factory-builder', '--cli', 'claude-code', '--transcript', file);
    assert.equal(out.code, 0, out.out);
    assert.doesNotMatch(out.out, /Warning:/);
    const recs = transcriptRecords(r, id);
    assert.deepEqual(recs.map((u) => u.model), ['claude-opus-5-5', 'claude-sonnet-5-5']);
    const firstAt = JSON.parse(present(lines[1])).timestamp;
    for (const u of recs) {
      assert.deepEqual(u.identity, { agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.340', briefHash: H });
      assert.equal(present(u.slice).firstAt, firstAt);
    }
    const raw = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    for (const text of [metaSentinel(), sentinel, t.dir, JSON.stringify(t.dir).slice(1, -1), 'factory-transcripts-']) assert.equal(raw.includes(text), false, 'no meta text, transcript text or path in job.json');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage takes the agent from a regular, small, JSON meta file of the right shape, and otherwise records unknown without a warning (#104 AC11)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Meta files');
    const cases = [
      ['none', () => {}],
      ['big', (meta) => {
        const [open, close] = ['{"agentType":"factory-builder","pad":"', '"}'];
        writeFileSync(meta, `${open}${'x'.repeat(65537 - open.length - close.length)}${close}`);
      }],
      ['notjson', (meta) => writeFileSync(meta, '{not json')],
      ['badname', (meta) => writeFileSync(meta, '{"agentType":"bad name"}')],
      ['folder', (meta) => { mkdirSync(meta); }],
    ] satisfies [string, (meta: string) => void][];
    for (const [name, make] of cases) {
      for (const agent of [[], ['--agent', 'factory-qa']]) {
        const session = `${name}${agent.length}`;
        const file = t.write(`${session}/subagents/agent-a1.jsonl`, [tline(`${session}-m`, { version: '2.1.340' })]);
        const meta = join(dirname(file), 'agent-a1.meta.json');
        make(meta);
        if (name === 'big') assert.equal(statSync(meta).size, 65537);
        const out = r.job('usage', id, '--stage', 'build', ...agent, '--transcript', file);
        assert.equal(out.code, 0, `${name} ${out.out}`);
        assert.doesNotMatch(out.out, /Warning:/, name);
        const rec = present(transcriptRecords(r, id).at(-1));
        assert.equal(present(rec.slice).session, session);
        assert.equal(present(rec.identity).agent, agent.length ? 'factory-qa' : 'unknown', name);
      }
    }
    const file = t.write('good/subagents/agent-a1.jsonl', [tline('good-m')]);
    t.write('good/subagents/agent-a1.meta.json', [META()]);
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', file).code, 0);
    assert.equal(present(present(transcriptRecords(r, id).at(-1)).identity).agent, 'factory-builder');
    const main = t.write('main-x.jsonl', [tline('main-m')]);
    t.write('main-x.meta.json', [META()]);
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', main).code, 0);
    assert.equal(present(present(transcriptRecords(r, id).at(-1)).identity).agent, 'unknown', 'a main session reads no meta file');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage drops flag values of the wrong shape with a warning, warns on a disagreeing agent, and resolves nothing when nothing is recorded (#104 AC12)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Bad flags');
    const H2 = lfHash(readFileSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'), 'utf8'));
    const file = t.write('bad-flags.jsonl', transcriptJob('x'));
    const out = r.job('usage', id, '--stage', 'build', '--agent', 'bad name', '--cli-version', '2.1 340', '--transcript', file);
    assert.equal(out.code, 0, out.out);
    const lines = out.out.split(/\r?\n/);
    const warnAgent = lines.indexOf('Warning: the --agent value is not of the expected shape; it was not recorded.');
    const warnVersion = lines.indexOf('Warning: the --cli-version value is not of the expected shape; it was not recorded.');
    const recorded = lines.findIndex((l) => l.startsWith('Recorded '));
    assert.ok(warnAgent >= 0 && warnVersion > warnAgent && recorded > warnVersion, out.out);
    const recs = transcriptRecords(r, id);
    assert.equal(recs.length, 2, 'the tokens are recorded');
    for (const u of recs) assert.deepEqual(u.identity, { agent: 'unknown', cli: 'unknown', cliVersion: '2.1.340', briefHash: H2 });
    const raw = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    for (const text of ['bad name', '2.1 340']) {
      assert.equal(out.out.includes(text), false, text);
      assert.equal(raw.includes(text), false, text);
    }
    const count = r.state(id).usage.length;
    const again = r.job('usage', id, '--stage', 'build', '--agent', 'bad name', '--transcript', file);
    assert.equal(again.code, 0);
    assert.deepEqual(again.out.trim().split(/\r?\n/).length, 1, again.out);
    assert.match(again.out, /^No new usage since /);
    assert.doesNotMatch(again.out, /Warning:/);
    assert.equal(r.state(id).usage.length, count);

    const sub = t.write('dis/subagents/agent-a1.jsonl', [tline('dis-m')]);
    t.write('dis/subagents/agent-a1.meta.json', [META()]);
    const differs = r.job('usage', id, '--stage', 'build', '--agent', 'factory-spec', '--transcript', sub);
    assert.equal(differs.code, 0);
    assert.match(differs.out, /^Warning: --agent factory-spec differs from the transcript's agent type factory-builder; factory-spec was recorded\.$/m);
    assert.equal(present(present(transcriptRecords(r, id).at(-1)).identity).agent, 'factory-spec');

    const trailing = r.job('usage', id, '--stage', 'spec', '--tokens', '5', '--cli');
    assert.equal(trailing.code, 0, trailing.out);
    const tl = trailing.out.split(/\r?\n/);
    const warnCli = tl.indexOf('Warning: the --cli value is not of the expected shape; it was not recorded.');
    assert.ok(warnCli >= 0 && tl.indexOf('Recorded 5 tokens for spec.') > warnCli, trailing.out);
    assert.equal(present(present(r.state(id).usage.at(-1)).identity).cli, 'unknown');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --tokens records identity with the stage brief\'s hash, or null when the stage has none or it is not a readable regular file (#104 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Tokens identity');
    const dir = join(r.root, 'factory', 'jobs', id);
    const briefSpec = join(dir, 'brief-spec.md');
    writeFileSync(briefSpec, '# spec brief\r\nline\r\n');
    const hash = lfHash('# spec brief\nline\n');
    const out = r.job('usage', id, '--stage', 'spec', '--model', 'opus', '--tokens', '500', '--ms', '9', '--agent', 'factory-spec', '--cli', 'copilot-cli', '--cli-version', '1.0.2');
    assert.equal(out.code, 0, out.out);
    const rec = present(r.state(id).usage.at(-1));
    assert.deepEqual(Object.keys(rec), ['stage', 'model', 'tokens', 'ms', 'source', 'identity', 'recordedAt']);
    const identity = { agent: 'factory-spec', cli: 'copilot-cli', cliVersion: '1.0.2', briefHash: hash };
    assert.deepEqual(rec.identity, identity);
    assert.deepEqual(runIdentity(rec), { ...identity, startedAt: null, endedAt: null });

    assert.equal(r.job('usage', id, '--stage', 'orchestrator', '--tokens', '5').code, 0);
    assert.deepEqual(present(r.state(id).usage.at(-1)).identity, { agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', briefHash: null });

    rmSync(briefSpec);
    assert.equal(r.job('usage', id, '--stage', 'spec', '--tokens', '5').code, 0);
    assert.equal(present(present(r.state(id).usage.at(-1)).identity).briefHash, null);

    mkdirSync(briefSpec);
    const folder = r.job('usage', id, '--stage', 'spec', '--tokens', '5');
    assert.equal(folder.code, 0);
    assert.equal(present(present(r.state(id).usage.at(-1)).identity).briefHash, null);
    assert.doesNotMatch(folder.out, /Warning:|brief-spec/);
  } finally { r.cleanup(); }
});

test('usage help names the identity flags (#104 AC20)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const column = present(lines.find((l) => l.startsWith('  queue '))).indexOf('What is running');
    assert.equal(column, 42);
    const line = lines.find((l) => l.startsWith('  usage <job> '));
    assert.equal(line, `${'  usage <job> --stage --transcript <f>'.padEnd(column)}Record an agent run's or the session's spend and who ran it (--agent, --cli, --cli-version; --tokens <n> [--model] if no transcript)`);
    const bare = r.job('usage', toBuild(r, 'Help'), '--stage', 'build');
    assert.notEqual(bare.code, 0);
    assert.match(bare.out, /Usage: usage <job> --stage <name> \(--transcript <file> \| --tokens <n> \[--model <model>\]\) \[--ms <n>\] \[--agent <name>\] \[--cli <name>\] \[--cli-version <v>\]$/m);
  } finally { r.cleanup(); }
});

test('status and stats still work when pricing.models is not an object', () => {
  const r = makeRepo({ pricing: { models: [] } });
  const t = transcripts();
  try {
    const id = toBuild(r, 'Broken pricing');
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', t.write('p.jsonl', [tline('a', { input: 5, output: 0, cacheRead: 0, cacheWrite: 0 })])).code, 0);
    const status = r.job('status', id);
    assert.equal(status.code, 0);
    assert.match(status.out, /^ {2}unpriced: claude-opus-5-5 5 tokens$/m);
    const stats = r.job('stats');
    assert.equal(stats.code, 0);
    assert.deepEqual(JSON.parse(stats.out).pricingErrors, ['models']);
  } finally { t.cleanup(); r.cleanup(); }
});

test('stats reports input tokens and cache-read share, split by finish time with --split, and refuses a bad date (#279 AC9, AC10)', () => {
  const r = makeRepo();
  const tokenRecord = (o: Rec) => ({ stage: 'build', model: 'claude-opus-5-5', source: 'transcript', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, ...o });
  const finishedHistory = (at: string) => [{ stage: 'intake', at: '2026-11-01T00:00:00.000Z' }, { stage: 'merged', at }];
  const jobs = [
    { id: 't-before', round: 1, stage: 'merged', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', history: finishedHistory('2026-11-20T00:00:00.000Z'), usage: [tokenRecord({ input: 250, cacheRead: 750, output: 5000 })] },
    { id: 't-after', round: 1, stage: 'merged', createdAt: '2026-11-25T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z', history: finishedHistory('2026-12-02T00:00:00.000Z'), usage: [tokenRecord({ input: 2000, cacheWrite: 1000, cacheWrite1h: 400 })] },
  ];
  const stats = (...args: string[]) => spawnSync(process.execPath, [JOB, 'stats', ...args], { cwd: r.root, encoding: 'utf8', env: { ...process.env, FACTORY_ROOT: r.root, ...r.env } });
  const refusal = 'ERROR: stats --split takes a date: YYYY-MM-DD, or a UTC time such as 2026-12-01T09:30:00Z.';
  try {
    for (const job of jobs) {
      mkdirSync(join(r.root, 'factory', 'jobs', job.id), { recursive: true });
      writeFileSync(join(r.root, 'factory', 'jobs', job.id, 'job.json'), JSON.stringify(job));
    }
    const plain = stats();
    assert.equal(plain.status, 0, plain.stderr);
    const s = JSON.parse(plain.stdout);
    assert.deepEqual(Object.keys(s).slice(-8), ['inputTokens', 'context', 'corrections', 'reviewerYield', 'lessonCarry', 'reviewComments', 'checks', 'testLayers'], 'the context report (#472), human corrections (#469), reviewer yield (#485), lesson carry (#489), pull request comments (#502), the check ratings (#658), then the test layers (#725), come last');
    assert.deepEqual([s.inputTokens.byJob['t-before'].cacheReadShare, s.inputTokens.all.jobs, s.inputTokens.split], [0.75, 2, null]);
    for (const key of ['usage', 'passCost', 'sloppyWork']) assert.ok(Object.hasOwn(s, key), key);
    const split = stats('--split', '2026-12-01');
    assert.equal(split.status, 0, split.stderr);
    const { at, before, after } = JSON.parse(split.stdout).inputTokens.split;
    assert.deepEqual([at, before.jobs, after.jobs, before.inputTokens.median, after.inputTokens.median], ['2026-12-01T00:00:00.000Z', 1, 1, 1000, 3000]);
    assert.equal(JSON.parse(stats('--split', '2026-02-30', '--split', '2026-12-01').stdout).inputTokens.split.at, '2026-12-01T00:00:00.000Z', 'the last --split wins');
    // An unreadable job proves the flag is checked before any job is read.
    mkdirSync(join(r.root, 'factory', 'jobs', 'broken'), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'jobs', 'broken', 'job.json'), '{ not json');
    for (const args of [['--split', '2026-02-30'], ['--split'], ['--split='], ['--split', '2026-12-01T09:30:00+01:00']]) {
      const bad = stats(...args);
      assert.deepEqual([bad.status, bad.stdout, bad.stderr.trim()], [1, '', refusal], args.join(' '));
    }
  } finally { r.cleanup(); }
});

test('help lists stats and its --split flag on a line of its own, and status <job> before the last line (#279 AC11, #150 AC16)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const stats = present(lines.find((l) => l.startsWith('  stats ')));
    assert.ok(stats.startsWith('  stats [--split <date>]'), stats);
    const column = present(lines.find((l) => l.startsWith('  queue '))).indexOf('What is running');
    assert.equal(column, 42);
    assert.equal(stats.slice(column), "Totals across jobs as JSON, with overspent jobs and their causes ranked under overspend (a cause's excess is its jobs' whole excess, so it does not add up across causes); --split adds input tokens and cache-read share for jobs finished before <date> (YYYY-MM-DD or a UTC time) and on or after it; context lists, per stage, the kinds of tool call that filled the agents' context; corrections counts merged jobs a person corrected after the merge");
    assert.equal(stats.slice(0, column).trimEnd(), '  stats [--split <date>]');
    assert.equal(lines.filter(Boolean).at(-1), '  next <job> [--json] | status [job] | list');
    assert.equal(lines.filter(Boolean).at(-2), `${'  status <job>'.padEnd(column)}One job's state, time and spend, and whether it cost over 1.5x the median of merged jobs like it, with the causes`);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- overspending (#150)

// claude-opus-5-5 input costs $4 per million tokens, so 250000 input tokens cost exactly $1.00.
const spendRec = (stage: string, input: number, run: string) => ({ stage, model: 'claude-opus-5-5', source: 'transcript', input, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, run });

const STATUS_FLEET = [
  ...['s1', 's2'].map((id) => spendJob(id, 100, [spendRec('build', 250000, id)])),
  ...['s3', 's4', 's5'].map((id) => spendJob(id, 100, [spendRec('build', 500000, id)])),
  spendJob('t1', 100, [spendRec('spec', 125000, 't1-s'), spendRec('build', 437500, 't1-b1'), spendRec('build', 437500, 't1-b2')], {
    specRound: 3, round: 2, verdicts: { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } } },
    sloppyWork: [{ kind: 'spec-repeated', stage: 'spec' }],
    history: [{ stage: 'spec' }, { stage: 'spec' }, { stage: 'build' }, { stage: 'build' }, { stage: 'merged' }] }),
  spendJob('u1', 100, [spendRec('build', 1250000, 'u1')], { stage: 'needs-human', blockedReason: 'x' }),
  spendJob('w1', 500, [spendRec('build', 250000, 'w1')]),
  spendJob('x1', null, [spendRec('build', 250000, 'x1')]),
  ...['d1', 'd2', 'd3', 'd4', 'd5'].map((id) => spendJob(id, 10, [spendRec('build', 0, id)], { type: 'docs' })),
  spendJob('d6', 10, [spendRec('build', 250000, 'd6')], { type: 'docs' }),
  spendJob('b1', 100, [spendRec('build', 250000, 'b1')], { type: 'bug' }),
  spendJob('n1', 100, []),
  spendJob('n2', 100, [spendRec('build', 250000, 'n2'), { stage: 'spec', model: 'opus', tokens: 500, source: 'legacy' }], { type: null }),
  spendJob('n3', 100, [{ ...spendRec('build', 1000, 'n3'), model: 'claude-haiku-5-5' }]),
  spendJob('n4', 100, [spendRec('build', 250000, 'n4')], { type: null }),
];
const SPEND_BRIEFS = { s1: 4000, s2: 4000, s3: 4000, s4: 4000, s5: 4000, t1: 9000 };

// Writes STATUS_FLEET as job.json files, created a minute apart in list order, with brief.md for the jobs in SPEND_BRIEFS
// and a 5000-byte brief-grill.md beside t1's and s1's, which no spend line may read.
function writeSpendFleet(r: Repo, edit: Record<string, Rec> = {}) {
  STATUS_FLEET.forEach((base, i) => {
    const at = (k: number) => new Date(Date.UTC(2026, 10, 1) + i * 60_000 + k * 1000).toISOString();
    const job: Rec = { ...base, title: base.id, risk: 'low', surfaces: [], createdAt: at(0), updatedAt: at(59), ...edit[base.id] };
    job.history = list(job.history).map((h, k) => ({ ...present(h), at: at(k + 1) }));
    const id = str(job.id);
    const dir = join(r.root, 'factory', 'jobs', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'job.json'), `${JSON.stringify(job, null, 2)}\n`);
    const brief = lookup(SPEND_BRIEFS, id);
    if (brief !== undefined) writeFileSync(join(dir, 'brief.md'), 'b'.repeat(brief));
    if (job.id === 't1' || job.id === 's1') writeFileSync(join(dir, 'brief-grill.md'), 'g'.repeat(5000));
  });
}

// The lines `status <id>` prints from its spend line up to its files: line, which must follow them directly.
function spendBlock(r: Repo, id: string) {
  const res = r.job('status', id);
  assert.equal(res.code, 0, res.out);
  const lines = res.out.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('spend:'));
  const files = lines.findIndex((l) => l.startsWith('files:'));
  assert.ok(start > 0 && files > start, res.out);
  assert.match(present(lines[start - 1]), /^(cost:|tokens:|usage:| {2})/, 'the spend lines follow the usage lines');
  return lines.slice(start, files);
}

const T1_SPEND = [
  'spend:  overspent, ~$4.00 is 2.0x the median ~$2.00 of 5 merged feature jobs of small size, ~$2.00 over',
  '  1. build stage ~$3.50 against ~$2.00 (+$1.50): 2 visits, passes 1 first, 1 fresh, 0 continued',
  '  2. spec stage ~$0.50 against ~$0.00 (+$0.50): 2 visits, passes 1 first, 0 fresh, 0 continued',
  '  3. spec rounds: 3 against 1 (+2)',
  '  4. rework rounds: 1 against 0 (+1); reviewer fails: code 1',
  '  5. fresh passes: 1 against 0 (~$1.75), 0 continued',
  '  6. sloppy work: 1 against 0: spec-repeated (spec) x1',
  '  7. brief: 9000 bytes against 4000',
  '  8. input: 1.0M tokens against 500k, cache-read share 0% against 0%',
];

test('status says whether a job cost more than merged jobs like it and lists its causes, and writes nothing (#150 AC12, AC13)', () => {
  const r = makeRepo();
  try {
    writeSpendFleet(r);
    const jobsDir = join(r.root, 'factory', 'jobs');
    const snapshot = () => STATUS_FLEET.map((j) => readFileSync(join(jobsDir, j.id, 'job.json'), 'utf8'));
    const before = snapshot();
    assert.deepEqual(spendBlock(r, 't1'), T1_SPEND);
    const first = {
      u1: 'spend:  overspent, ~$5.00 is 2.5x the median ~$2.00 of 6 merged feature jobs of small size, ~$3.00 over so far',
      w1: 'spend:  within the norm, ~$1.00 against a median ~$2.00 of 7 merged feature jobs (any size: too few medium ones)',
      x1: 'spend:  within the norm, ~$1.00 against a median ~$2.00 of 7 merged feature jobs (any size: this job has no recorded size)',
      d1: 'spend:  within the norm, ~$0.00 against a median ~$0.00 of 5 merged docs jobs of small size',
      b1: 'spend:  no norm, only 0 merged bug jobs to compare with (fewer than 5)',
      n1: 'spend:  not judged, no usage recorded',
      n2: 'spend:  not judged, usage holds legacy records',
      n3: 'spend:  not judged, usage not fully priced',
      n4: 'spend:  no norm, the job has no type',
    };
    for (const [id, line] of Object.entries(first)) assert.equal(spendBlock(r, id)[0], line, id);
    assert.deepEqual(spendBlock(r, 'd6'), [
      'spend:  overspent, ~$1.00 is above the median ~$0.00 of 5 merged docs jobs of small size, ~$1.00 over',
      '  1. build stage ~$1.00 against ~$0.00 (+$1.00): 0 visits, passes 1 first, 0 fresh, 0 continued',
      '  2. input: 250k tokens against 0, cache-read share 0% against none',
    ]);
    const json = r.job('status', 't1', '--json');
    assert.equal(json.code, 0, json.out);
    assert.equal(json.out.trimEnd(), JSON.stringify(r.record('t1'), null, 2));
    assert.deepEqual(snapshot(), before, 'no job.json changes');
  } finally { r.cleanup(); }
});

test('stats lists the finished overspent jobs and the causes ranked across them under overspend, before inputTokens (#150 AC14)', () => {
  const r = makeRepo();
  try {
    writeSpendFleet(r);
    const res = r.job('stats');
    assert.equal(res.code, 0, res.out);
    const s = JSON.parse(res.out);
    const keys = Object.keys(s);
    assert.deepEqual(keys.slice(-9), ['overspend', 'inputTokens', 'context', 'corrections', 'reviewerYield', 'lessonCarry', 'reviewComments', 'checks', 'testLayers']);
    assert.deepEqual(Object.keys(s.overspend), ['rules', 'judged', 'notJudged', 'noNorm', 'overspent', 'ranked']);
    assert.deepEqual(list(s.overspend.overspent).map((o) => dig(o, 'id')), ['t1', 'd6']);
    assert.equal(s.overspend.judged, 15);
    assert.deepEqual(s.overspend.notJudged, { 'no-usage': 1, legacy: 1, unpriced: 1 });
    assert.deepEqual(s.overspend.noNorm, { 'no-type': 1, 'too-few': 1 });
    for (const key of ['usage', 'passCost', 'sloppyWork']) assert.ok(Object.hasOwn(s, key), key);
  } finally { r.cleanup(); }
});

test("status measures a brief by brief.md alone, and leaves the brief cause out when it is missing or not a file (#150 AC15)", () => {
  const r = makeRepo();
  try {
    writeSpendFleet(r);
    const t1 = join(r.root, 'factory', 'jobs', 't1');
    const withoutBrief = [...T1_SPEND.slice(0, 7), '  7. input: 1.0M tokens against 500k, cache-read share 0% against 0%'];
    rmSync(join(t1, 'brief.md'));
    assert.deepEqual(spendBlock(r, 't1'), withoutBrief, 'brief.md deleted');
    mkdirSync(join(t1, 'brief.md'));
    assert.deepEqual(spendBlock(r, 't1'), withoutBrief, 'a directory named brief.md');
    assert.ok(existsSync(join(t1, 'brief-grill.md')));
    rmSync(join(t1, 'brief.md'), { recursive: true });
    writeFileSync(join(t1, 'brief.md'), 'b'.repeat(9000));
    rmSync(join(r.root, 'factory', 'jobs', 's1', 'brief.md'));
    assert.equal(spendBlock(r, 't1')[7], '  7. brief: 9000 bytes against 4000', "s1's brief-grill.md is not read");
  } finally { r.cleanup(); }
});

test('status lists two failing reviewers and two sloppy kinds, and no reviewer part when none failed (#150 AC22)', () => {
  const verdicts = { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } }, 2: { qa: { verdict: 'fail' }, code: { verdict: 'fail' } } };
  const sloppyWork = [{ kind: 'spec-repeated', stage: 'spec' }, { kind: 'spec-repeated', stage: 'spec' }, { kind: 'gate-stall', stage: 'build' }];
  const r = makeRepo();
  try {
    writeSpendFleet(r, { t1: { round: 3, verdicts, sloppyWork } });
    const block = spendBlock(r, 't1');
    assert.equal(block[4], '  4. rework rounds: 2 against 0 (+2); reviewer fails: code 2, qa 1');
    assert.equal(block[6], '  6. sloppy work: 3 against 0: spec-repeated (spec) x2, gate-stall (build) x1');
    writeSpendFleet(r, { t1: { round: 3, verdicts: {}, sloppyWork } });
    assert.equal(spendBlock(r, 't1')[4], '  4. rework rounds: 2 against 0 (+2)');
  } finally { r.cleanup(); }
});

test('budget: a job over its cap waits for a human at its next hand-out, approval grants a fresh cap, and a spent day stops new jobs (#149)', () => {
  const r = makeRepo({ budget: { unit: 'usd', job: { default: { low: 1, medium: 1, high: 1 } }, instance: { day: 5 } } });
  try {
    const { id } = createJob(r, '--title', 'Spender', '--body', 'b');
    // 100,000 legacy tokens at the highest rate of the price list (40 USD per million) is 4 USD: over the 1 USD cap.
    assert.equal(r.job('usage', id, '--stage', 'intake', '--tokens', '100000').code, 0);
    const queued = JSON.parse(r.job('queue').out);
    const held = r.state(id);
    assert.deepEqual([held.stage, held.waitingFor, held.prevStage], ['needs-human', 'budget', 'intake']);
    assert.match(present(held.blockedReason), /^Spending cap reached: ~\$4\.00 since the job started against the \$1\.00 cap/);
    assert.ok(queued.needsHuman.some((j: Rec) => j.id === id));
    assert.match(r.job('status', id).out, /budget: ~\$4\.00 of \$1\.00 \(stop\)/);

    const approved = r.job('approve-human', id);
    assert.equal(approved.code, 0, approved.out);
    const resumed = r.state(id);
    assert.deepEqual([resumed.stage, resumed.waitingFor, list(resumed.budgetGrants).length], ['intake', null, 1]);
    assert.match(r.job('status', id).out, /budget: ~\$0\.00 of \$1\.00 \(ok, 1 grant\)/);
    JSON.parse(r.job('queue').out);
    assert.equal(r.state(id).stage, 'intake', 'a fresh cap holds nothing');

    assert.equal(r.job('usage', id, '--stage', 'intake', '--tokens', '30000').code, 0);
    const day = JSON.parse(r.job('queue').out).budget;
    assert.equal(day.state, 'stop');
    assert.deepEqual(JSON.parse(r.job('queue').out).startNow, []);
    const refused = r.job('create', '--title', 'Another', '--body', 'b');
    assert.equal(refused.code, 1);
    assert.match(refused.out, /The day budget of this checkout is spent: ~\$5\.20 of \$5\.00/);
  } finally { r.cleanup(); }
});

test('a command records the runs of its job\'s sessions that no record holds: a killed agent, a session that ended, the orchestrator\'s tail (#650)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Swept job');
    const sentinel = ['SENT', 'INEL', String(process.pid)].join('-');
    const prompt = (text: string) => JSON.stringify({ type: 'user', message: { content: text } });
    // A harness config folder laid out as Claude Code lays it out: a main session and a subagent it delegated to.
    t.write('projects/proj-a/sess-k.jsonl', [prompt(`${sentinel} go`), tline('o1'), tline('o2')]);
    t.write('projects/proj-a/sess-k/subagents/agent-b1.jsonl', [prompt(`Build job ${id}. ${sentinel}`), tline('b1'), tline('b2')]);
    t.write('projects/proj-a/sess-k/subagents/agent-b1.meta.json', [JSON.stringify({ agentType: 'factory-builder' })]);
    r.env.CLAUDE_CONFIG_DIR = t.dir;
    // Outside any session, no record names sess-k, so nothing can be told for the job.
    assert.doesNotMatch(r.job('status', id).out, /unrecorded:/);
    // Inside sess-k, status says what is unrecorded and writes nothing.
    r.env.CLAUDE_CODE_SESSION_ID = 'sess-k';
    const status = r.job('status', id);
    assert.match(status.out, /^ {2}unrecorded: 40000 tokens in 2 runs not recorded yet; the job's next command records them$/m);
    assert.equal(r.state(id).usage.length, 0, 'status records nothing');
    // The session ends before recording anything; its next command (any that saves the job) records both runs.
    const saved = r.job('usage', id, '--stage', 'build', '--tokens', '5');
    assert.equal(saved.code, 0, saved.out);
    assert.match(saved.out, new RegExp(`Recorded 40000 tokens of 2 unrecorded runs for ${id} \\(orchestrator, build\\)`));
    const swept = () => transcriptRecords(r, id).map((u) => [u.stage, present(u.slice).session, present(u.slice).agent, u.messages, runIdentity(u).agent, runIdentity(u).cli, u.ms]);
    assert.deepEqual(swept(), [['orchestrator', 'sess-k', null, 2, 'orchestrator', 'claude-code', null], ['build', 'sess-k', 'b1', 2, 'factory-builder', 'claude-code', null]]);
    // Idempotent: the next command finds nothing new.
    assert.doesNotMatch(r.job('usage', id, '--stage', 'build', '--tokens', '1').out, /unrecorded run/);
    assert.equal(transcriptRecords(r, id).length, 2);
    // Later, from outside the session: the orchestrator's tail and a builder that was killed before it was recorded.
    delete r.env.CLAUDE_CODE_SESSION_ID;
    t.write('projects/proj-a/sess-k.jsonl', [tline('o3')], true);
    t.write('projects/proj-a/sess-k/subagents/agent-b2.jsonl', [prompt(`Build job ${id} again.`), tline('b3')]);
    t.write('projects/proj-a/sess-k/subagents/agent-b2.meta.json', [JSON.stringify({ agentType: 'factory-builder' })]);
    assert.match(r.job('status', id).out, /unrecorded: 20000 tokens in 2 runs/);
    assert.deepEqual(JSON.parse(r.job('stats').out).unrecorded, { tokens: 20000, runs: 2, noJobTokens: 0, noJobRuns: 0 });
    assert.equal(r.job('usage', id, '--stage', 'build', '--tokens', '1').code, 0);
    assert.deepEqual(swept().slice(2), [['orchestrator', 'sess-k', null, 1, 'orchestrator', 'claude-code', null], ['build', 'sess-k', 'b2', 1, 'factory-builder', 'claude-code', null]]);
    assert.doesNotMatch(r.job('status', id).out, /unrecorded:/);
    assert.equal(readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8').includes(sentinel), false, 'no transcript text in job.json');
  } finally { t.cleanup(); r.cleanup(); }
});
