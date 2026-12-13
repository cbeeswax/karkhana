// CLI adapters: how the headless orchestrator (runner.mjs) starts one agent CLI and reads what it printed. An adapter
// never spawns anything itself: the runner owns processes, stdin, timeouts and killing process trees.
import { lstatSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ADAPTER_NAMES } from './core.mjs';

const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,99}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
const VERSION_WORD = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,31}$/;

const firstLine = (text) => (typeof text === 'string' ? text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) : undefined);
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);

/** The token counts of a Claude Code `modelUsage` object, one entry per model id of the expected shape, in key order. */
function modelsOf(usage) {
  if (!isPlain(usage)) return [];
  return Object.keys(usage).filter((m) => MODEL_ID.test(m) && isPlain(usage[m])).map((model) => {
    const u = usage[model];
    return { model, input: count(u.inputTokens), output: count(u.outputTokens), cacheRead: count(u.cacheReadInputTokens), cacheWrite: count(u.cacheCreationInputTokens) };
  });
}

/**
 * How a Claude Code process that started and ended on its own went: `{ status, finalText, models, sessionId, detail }`,
 * status `ok`, `agent-error` (the agent's run failed) or `cli-error` (the CLI itself could not work). The rows are read
 * in order and the first that applies wins.
 */
function readOutcome(proc) {
  const { code, signal, stdout, stderr } = isPlain(proc) ? proc : {};
  let json = null;
  try { const v = JSON.parse(String(stdout ?? '').trim()); if (isPlain(v)) json = v; } catch { json = null; }
  const ended = code === null ? `the CLI was ended by ${signal}` : `the CLI exited ${code}`;
  const out = (status, detail) => ({
    status,
    finalText: json && typeof json.result === 'string' ? json.result : null,
    models: json ? modelsOf(json.modelUsage) : null,
    sessionId: json && typeof json.session_id === 'string' && SESSION_ID.test(json.session_id) ? json.session_id : null,
    detail: detail === null ? null : [...detail].slice(0, 300).join(''),
  });
  if (!json) return code === 0 ? out('agent-error', 'the CLI printed no JSON result') : out('cli-error', firstLine(stderr) ?? ended);
  if (json.subtype !== 'success') return out('agent-error', typeof json.subtype === 'string' ? `the CLI reported ${json.subtype}` : 'the CLI reported no subtype');
  if (json.is_error === true) return out('cli-error', firstLine(json.result) ?? 'the CLI reported an error');
  if (typeof json.result !== 'string') return out('agent-error', 'the CLI result has no final message');
  if (code !== 0) return out('cli-error', ended);
  return out('ok', null);
}

/** The CLI's version from `--version` output: its first word, when it looks like a version (a short word with a digit), else null. */
function readVersion(stdout) {
  const word = typeof stdout === 'string' ? stdout.trim().split(/\s+/)[0] : '';
  return VERSION_WORD.test(word) && /[0-9]/.test(word) ? word : null;
}

/**
 * The transcripts `job.mjs usage --transcript` reads for a run: `<session>.jsonl` and its subagents' `agent-*.jsonl`
 * under every project folder of the Claude config folder. A filesystem error gives nothing for the part it hit.
 */
function transcripts(outcome, env) {
  const session = isPlain(outcome) ? outcome.sessionId : null;
  if (typeof session !== 'string' || !SESSION_ID.test(session)) return [];
  const config = isPlain(env) && typeof env.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR : join(homedir(), '.claude');
  const names = (dir) => { try { return readdirSync(dir).sort(); } catch { return []; } };
  const isFile = (path) => { try { return lstatSync(path).isFile(); } catch { return false; } };
  const found = [];
  for (const project of names(join(config, 'projects'))) {
    const dir = join(config, 'projects', project);
    if (isFile(join(dir, `${session}.jsonl`))) found.push(join(dir, `${session}.jsonl`));
    const subagents = join(dir, session, 'subagents');
    for (const name of names(subagents)) if (/^agent-.+\.jsonl$/.test(name) && isFile(join(subagents, name))) found.push(join(subagents, name));
  }
  return found;
}

/** Claude Code: `claude -p` with the agent file, the model, a fresh session id and the configured permission mode. */
function claudeCode(options) {
  const file = isPlain(options) && typeof options.command === 'string' ? options.command : 'claude';
  return {
    name: 'claude-code',
    invocation: (req) => ({
      file,
      args: ['-p', '--output-format', 'json', '--agent', req.agent, '--model', req.model, '--session-id', req.sessionId,
        '--permission-mode', req.permissionMode, '--permission-prompts', 'none',
        ...(typeof req.maxBudgetUsd === 'number' ? ['--max-budget-usd', String(req.maxBudgetUsd)] : [])],
      stdin: req.prompt,
    }),
    version: () => ({ file, args: ['--version'] }),
    readVersion,
    readOutcome,
    transcripts,
  };
}

/** The CLI adapter called `name` (runner.adapter), with `options` `{ command }`. An unknown name throws. */
export function openAdapter(name, options) {
  if (name === 'claude-code') return claudeCode(options);
  throw new Error(`Unknown CLI adapter ${JSON.stringify(name)}. Known: ${ADAPTER_NAMES.join(', ')}.`);
}
