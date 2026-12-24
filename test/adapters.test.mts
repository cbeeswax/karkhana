// The CLI adapters for Copilot, Gemini, Codex, Kiro and Grok (#121 to #125): the command each builds, and how each
// reads what its CLI printed. The fixtures follow each CLI's documented output; the runner's use of an adapter is in
// test/job-runner.test.mts ("headless run: ...").
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { harnessSession, openAdapter, sessionTranscriptFiles, withoutHarnessSession } from '../factory/lib/adapters.mts';
import type { AgentRequest } from '../factory/lib/adapters.mts';
import {
  ADAPTER_NAMES,
  agentInstructions,
  briefingPrompt,
  runnerChoice,
  versionIn,
} from '../factory/lib/core.mts';

const dir = mkdtempSync(join(tmpdir(), 'factory-adapters-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const agentFile = join(dir, 'factory-builder.md');
writeFileSync(agentFile, '---\nname: factory-builder\nmodel: opus\n---\n\n# Builder\n\nBuild it test-first.\n');
const req = (over: Partial<AgentRequest> = {}): AgentRequest => ({ agent: 'factory-builder', agentFile, model: 'm-1', prompt: 'Job 7. Follow your agent instructions.', sessionId: '0b3f6a7e-9d1c-4c55-8a51-1f0e8b7d2c44', permissionMode: 'auto', maxBudgetUsd: null, ...over });
// What a CLI that cannot load the agent gets: the agent file's instructions, then the task.
const brief = briefingPrompt('---\nname: x\n---\n\n# Builder\n\nBuild it test-first.\n', 'Job 7. Follow your agent instructions.');
const proc = (over: Record<string, unknown>) => ({ code: 0, signal: null, stdout: '', stderr: '', ...over });

test('agentInstructions drops the front matter, and briefingPrompt puts the task after the instructions', () => {
  assert.equal(agentInstructions('---\nname: a\ntools: Read\n---\n\n# A\n\nDo it.\n'), '# A\n\nDo it.');
  assert.equal(agentInstructions('---\r\nname: a\r\n---\r\n# A\r\n'), '# A');
  assert.equal(agentInstructions('# No front matter\n'), '# No front matter');
  assert.equal(agentInstructions(null), '');
  assert.equal(brief, '# Builder\n\nBuild it test-first.\n\n---\n\nYour task:\nJob 7. Follow your agent instructions.');
});

test('versionIn reads the first version number of any CLI', () => {
  assert.equal(versionIn('codex-cli 0.98.1\n'), '0.98.1');
  assert.equal(versionIn('GitHub Copilot CLI 1.0.125.\nRun copilot update'), '1.0.125');
  assert.equal(versionIn('0.73.0-preview.1'), '0.73.0-preview.1');
  assert.equal(versionIn('no version here'), null);
  assert.equal(versionIn(undefined), null);
});

test('runner.adapter accepts every adapter, and openAdapter opens each by name', () => {
  for (const name of ADAPTER_NAMES) {
    assert.deepEqual(runnerChoice({ runner: { adapter: name } }).problems, [], name);
    const a = openAdapter(name, { command: null });
    assert.equal(a.name, name);
    for (const fn of ['invocation', 'version', 'readVersion', 'readOutcome', 'transcripts'] as const) assert.equal(typeof a[fn], 'function', `${name}.${fn}`);
  }
  assert.throws(() => openAdapter('nope', {}), /Unknown CLI adapter "nope"/);
  assert.equal(openAdapter('codex', { command: '/opt/codex' }).invocation(req()).file, '/opt/codex');
});

test('copilot runs the generated agent by name with -p, and reads plain text', () => {
  const a = openAdapter('copilot', { command: null });
  const inv = a.invocation(req());
  assert.equal(inv.file, 'copilot');
  assert.deepEqual(inv.args, ['-p', 'Job 7. Follow your agent instructions.', '--agent', 'factory-builder', '--model', 'm-1', '--session-id', req().sessionId, '-s', '--no-ask-user', '--no-auto-update', '--no-color', '--assisted-approval']);
  assert.equal(inv.stdin, undefined);
  assert.deepEqual(a.invocation(req({ permissionMode: 'acceptEdits' })).args.slice(-1), ['--allow-tool=write']);
  assert.equal(a.invocation(req({ permissionMode: 'dontAsk' })).args.at(-1), '--no-color');
  const ok = a.readOutcome(proc({ stdout: 'Built it.\nRESULT: built\n' }));
  assert.deepEqual([ok.status, ok.finalText, ok.models], ['ok', 'Built it.\nRESULT: built\n', null]);
  assert.deepEqual([a.readOutcome(proc({ stdout: '  ' })).status, a.readOutcome(proc({ code: 1, stderr: 'Error: 429 rate limit\n' })).detail], ['agent-error', 'Error: 429 rate limit']);
  assert.deepEqual(a.readOutcome(proc({ code: 1 })), { status: 'agent-error', finalText: null, models: null, sessionId: null, detail: 'the CLI exited 1' });
  assert.equal(a.readVersion('1.0.125\n'), '1.0.125');
});

test('gemini sends the briefing on stdin and reads its JSON with per-model tokens', () => {
  const a = openAdapter('gemini', { command: null });
  const inv = a.invocation(req());
  assert.deepEqual(inv.args, ['--output-format', 'json', '--model', 'm-1', '--approval-mode', 'auto_edit', '--skip-trust', '-p', 'Do the task above.']);
  assert.equal(inv.stdin, brief);
  assert.equal(a.invocation(req({ permissionMode: 'dontAsk' })).args[5], 'default');
  const out = JSON.stringify({ session_id: 'abc-123', response: 'Done.\nRESULT: built', stats: { models: { 'gemini-2.5-pro': { api: {}, tokens: { input: 900, prompt: 1000, candidates: 50, total: 1100, cached: 100, thoughts: 25, tool: 0 } } } } }, null, 2);
  assert.deepEqual(a.readOutcome(proc({ stdout: out })), { status: 'ok', finalText: 'Done.\nRESULT: built', models: [{ model: 'gemini-2.5-pro', input: 900, output: 75, cacheRead: 100, cacheWrite: 0 }], sessionId: 'abc-123', detail: null });
  const quota = a.readOutcome(proc({ code: 1, stderr: JSON.stringify({ session_id: 'abc', error: { type: 'Error', message: '[429] RESOURCE_EXHAUSTED quota', code: 1 } }) }));
  assert.deepEqual([quota.status, quota.detail], ['cli-error', '[429] RESOURCE_EXHAUSTED quota']);
  assert.equal(a.readOutcome(proc({ stdout: '{"response":""}' })).status, 'agent-error');
  assert.deepEqual([a.readOutcome(proc({ code: 2, stderr: 'boom' })).status, a.readOutcome(proc({ stdout: 'not json' })).status], ['cli-error', 'agent-error']);
});

test('codex runs exec --json in a sandbox and sums its turns', () => {
  const a = openAdapter('codex', { command: null });
  const inv = a.invocation(req());
  assert.deepEqual(inv.args, ['exec', '--json', '--sandbox', 'workspace-write', '-c', 'approval_policy="never"', '--model', 'm-1', '-']);
  assert.equal(inv.stdin, brief);
  assert.equal(a.invocation(req({ permissionMode: 'dontAsk' })).args[3], 'read-only');
  const lines = [
    { type: 'thread.started', thread_id: '0199a213-81c0-7800-8aa1-bbab2a035a53' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'Looking.' } },
    { type: 'turn.completed', usage: { input_tokens: 24763, cached_input_tokens: 24448, output_tokens: 122, reasoning_output_tokens: 0 } },
    { type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: 'Done.\nRESULT: built' } },
    { type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 500, output_tokens: 10 } },
  ].map((e) => JSON.stringify(e)).join('\n');
  assert.deepEqual(a.readOutcome(proc({ stdout: `${lines}\nnot json\n` }), inv), { status: 'ok', finalText: 'Done.\nRESULT: built', models: [{ model: 'm-1', input: 815, output: 132, cacheRead: 24948, cacheWrite: 0 }], sessionId: '0199a213-81c0-7800-8aa1-bbab2a035a53', detail: null });
  const failed = a.readOutcome(proc({ code: 1, stdout: [{ type: 'error', message: 'stream error: 429 Too Many Requests' }, { type: 'turn.failed', error: { message: 'exceeded retry limit, last status: 429 Too Many Requests' } }].map((e) => JSON.stringify(e)).join('\n') }), inv);
  assert.deepEqual([failed.status, failed.detail, failed.models], ['cli-error', 'exceeded retry limit, last status: 429 Too Many Requests', null]);
  assert.deepEqual([a.readOutcome(proc({ stdout: '' }), inv).status, a.readOutcome(proc({ code: 1, stderr: 'not logged in' }), inv).detail], ['agent-error', 'not logged in']);
});

test('kiro sends the briefing on stdin, trusts tools only in auto, and reads plain text', () => {
  const a = openAdapter('kiro', { command: null });
  const inv = a.invocation(req());
  assert.equal(inv.file, 'kiro-cli');
  assert.deepEqual(inv.args, ['chat', '--v3', '--no-interactive', '--model', 'm-1', '--trust-all-tools']);
  assert.equal(inv.stdin, brief);
  assert.deepEqual(a.invocation(req({ permissionMode: 'acceptEdits' })).args, ['chat', '--v3', '--no-interactive', '--model', 'm-1']);
  assert.equal(a.readOutcome(proc({ stdout: 'RESULT: built' })).status, 'ok');
  assert.deepEqual([a.readOutcome(proc({ code: 1, stderr: 'ThrottlingException: slow down' })).status, a.readOutcome(proc({ code: 4 })).detail], ['cli-error', 'the CLI exited 4']);
});

test('grok gets the briefing in a prompt file and reads its JSON usage', () => {
  const a = openAdapter('grok', { command: null });
  const inv = a.invocation(req());
  assert.deepEqual(inv.args, ['--output-format', 'json', '--model', 'm-1', '--permission-mode', 'auto', '--no-auto-update', '--prompt-file', '{promptFile}']);
  assert.deepEqual([inv.promptFile, inv.stdin], [brief, undefined]);
  const out = JSON.stringify({ text: 'Done.\nRESULT: built', stopReason: 'end_turn', sessionId: 'abc123', num_turns: 7, usage: { input_tokens: 7210, cache_read_input_tokens: 41000, cache_creation_input_tokens: 0, output_tokens: 1893, reasoning_tokens: 412, total_tokens: 50103 } });
  assert.deepEqual(a.readOutcome(proc({ stdout: out }), inv), { status: 'ok', finalText: 'Done.\nRESULT: built', models: [{ model: 'm-1', input: 7210, output: 1893, cacheRead: 41000, cacheWrite: 0 }], sessionId: 'abc123', detail: null });
  const claudeShape = JSON.stringify({ text: 'RESULT: built', modelUsage: { 'grok-4.6': { inputTokens: 5, outputTokens: 6, cacheReadInputTokens: 7, cacheCreationInputTokens: 8 } } });
  assert.deepEqual(a.readOutcome(proc({ stdout: claudeShape }), inv).models, [{ model: 'grok-4.6', input: 5, output: 6, cacheRead: 7, cacheWrite: 8 }]);
  const err = a.readOutcome(proc({ code: 1, stdout: '{"type":"error","message":"network error: connection reset"}' }), inv);
  assert.deepEqual([err.status, err.detail], ['cli-error', 'network error: connection reset']);
});

test('an agent file that cannot be read gives a problem instead of a run', () => {
  for (const name of ['codex', 'gemini', 'grok', 'kiro']) {
    const inv = openAdapter(name, { command: null }).invocation(req({ agentFile: join(dir, 'missing.md') }));
    assert.ok(inv.problem, name);
    assert.match(inv.problem, /^cannot read the agent file for factory-builder \(ENOENT\)$/, name);
  }
  assert.equal(openAdapter('copilot', {}).invocation(req({ agentFile: join(dir, 'missing.md') })).problem, undefined, 'copilot loads the agent itself');
});

test('harnessSession reads the session a command runs in from its harness, and withoutHarnessSession drops it (#650)', () => {
  assert.deepEqual(harnessSession({ CLAUDE_CODE_SESSION_ID: 'abc-123' }), { cli: 'claude-code', session: 'abc-123' });
  assert.equal(harnessSession({ CLAUDE_CODE_SESSION_ID: 'not a session!' }), null);
  assert.equal(harnessSession({}), null);
  assert.deepEqual(withoutHarnessSession({ CLAUDE_CODE_SESSION_ID: 'abc-123', PATH: 'p' }), { PATH: 'p' });
  const config = mkdtempSync(join(tmpdir(), 'factory-adapter-sessions-'));
  try {
    assert.deepEqual(sessionTranscriptFiles('abc-123', { CLAUDE_CONFIG_DIR: config }), []);
  } finally { rmSync(config, { recursive: true, force: true }); }
});
