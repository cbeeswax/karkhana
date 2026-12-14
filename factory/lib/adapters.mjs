// CLI adapters: how the headless orchestrator (runner.mjs) starts one agent CLI and reads what it printed. An adapter
// never spawns anything itself: the runner owns processes, stdin, timeouts and killing process trees.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  ADAPTER_NAMES,
  briefingPrompt,
  versionIn,
} from './core.mjs';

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

// ------------------------------------------------ the other CLIs (#121 to #125)
// Each was built from its documentation (checked 2026-12-14), not from a run: none of them is installed on the
// machine the factory is developed on. docs/how-it-works.md lists what each one records and what it cannot.

/** `text` parsed as one JSON object, else the object between its first `{` and last `}`, else null. */
function jsonIn(text) {
  if (typeof text !== 'string') return null;
  for (const candidate of [text.trim(), text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    try { const v = JSON.parse(candidate); if (isPlain(v)) return v; } catch { /* try the next */ }
  }
  return null;
}

/** An outcome in the runner's shape; `detail` is cut to 300 code points. */
const outcomeOf = (status, finalText, models, sessionId, detail) => ({
  status,
  finalText: typeof finalText === 'string' && finalText.trim() ? finalText : null,
  models: models ?? null,
  sessionId: typeof sessionId === 'string' && SESSION_ID.test(sessionId) ? sessionId : null,
  detail: typeof detail === 'string' ? [...detail].slice(0, 300).join('') : null,
});

/** How a process ended, for a failure with nothing better to say. */
const endedText = (proc) => (proc.code === null ? `the CLI was ended by ${proc.signal}` : `the CLI exited ${proc.code}`);

/**
 * The agent file's instructions with the task after them (briefingPrompt), for a CLI that cannot load a factory
 * agent by name; `{ problem }` when the agent file cannot be read, which stops the run as a CLI problem.
 */
function briefing(req) {
  try { return { text: briefingPrompt(readFileSync(req.agentFile, 'utf8'), req.prompt) }; } catch (e) {
    return { problem: `cannot read the agent file for ${req.agent} (${typeof e?.code === 'string' ? e.code : 'unknown error'})` };
  }
}

/**
 * The outcome of a CLI that prints only its final message as plain text: ok with that text when it exits 0 and printed
 * one; a CLI problem when it exits otherwise and said why on stderr; else the agent's failure. It records no tokens.
 */
function readPlainOutcome(proc) {
  const p = isPlain(proc) ? proc : {};
  const text = typeof p.stdout === 'string' ? p.stdout : '';
  if (p.code === 0) return text.trim() ? outcomeOf('ok', text, null, null, null) : outcomeOf('agent-error', null, null, null, 'the CLI printed no final message');
  const said = firstLine(p.stderr);
  return said ? outcomeOf('cli-error', text, null, null, said) : outcomeOf('agent-error', text, null, null, endedText(p));
}

/** One model's token counts in the runner's shape; `input` never counts cached tokens twice. */
const tokens = (model, input, cacheRead, cacheWrite, output) => ({ model, input: count(input), output: count(output), cacheRead: count(cacheRead), cacheWrite: count(cacheWrite) });

/** Plain version output: the first version number in it (versionIn). */
const readAnyVersion = (stdout) => versionIn(stdout);

/**
 * GitHub Copilot CLI (#121): `copilot -p` with the generated `.github/agents/<agent>.agent.md` chosen by `--agent`.
 * `auto` asks for assisted approval (a safety review approves eligible requests), `acceptEdits` allows file writes,
 * `dontAsk` allows nothing more, so a request that needs a person is denied. Its JSON output is not documented, so it
 * runs with `-s` (only the final message) and records no tokens.
 */
function copilot(options) {
  const file = isPlain(options) && typeof options.command === 'string' ? options.command : 'copilot';
  const permission = { auto: ['--assisted-approval'], acceptEdits: ['--allow-tool=write'], dontAsk: [] };
  return {
    name: 'copilot',
    invocation: (req) => ({
      file,
      args: ['-p', req.prompt, '--agent', req.agent, '--model', req.model, '--session-id', req.sessionId, '-s', '--no-ask-user', '--no-auto-update', '--no-color', ...(permission[req.permissionMode] ?? [])],
    }),
    version: () => ({ file, args: ['--version'] }),
    readVersion: readAnyVersion,
    readOutcome: readPlainOutcome,
    transcripts: () => [],
  };
}

/**
 * Gemini CLI (#122): `gemini --output-format json`, the agent's instructions on stdin and the `-p` text after them.
 * `auto` and `acceptEdits` approve file edits (`auto_edit`); shell commands still need a person and are refused in a
 * headless run. `dontAsk` approves nothing.
 */
function gemini(options) {
  const file = isPlain(options) && typeof options.command === 'string' ? options.command : 'gemini';
  const approval = { auto: 'auto_edit', acceptEdits: 'auto_edit', dontAsk: 'default' };
  return {
    name: 'gemini',
    invocation: (req) => {
      const brief = briefing(req);
      if (brief.problem) return { file, args: [], problem: brief.problem };
      // Gemini reads stdin first and appends the -p text, so the whole briefing goes on stdin and -p only starts the run.
      return { file, args: ['--output-format', 'json', '--model', req.model, '--approval-mode', approval[req.permissionMode] ?? 'default', '--skip-trust', '-p', 'Do the task above.'], stdin: brief.text };
    },
    version: () => ({ file, args: ['--version'] }),
    readVersion: readAnyVersion,
    /** `{ session_id, response, stats: { models: { <model>: { tokens } } }, error }`; a failure may print it to stderr. */
    readOutcome: (proc) => {
      const p = isPlain(proc) ? proc : {};
      const json = jsonIn(p.stdout) ?? jsonIn(p.stderr);
      if (!json) return p.code === 0 ? outcomeOf('agent-error', null, null, null, 'the CLI printed no JSON result') : outcomeOf('cli-error', null, null, null, firstLine(p.stderr) ?? endedText(p));
      const models = Object.entries(isPlain(json.stats?.models) ? json.stats.models : {}).filter(([m, v]) => MODEL_ID.test(m) && isPlain(v?.tokens)).map(([m, v]) => {
        const t = v.tokens;
        // Gemini's prompt count includes the cached tokens; its thoughts are output the model was billed for.
        return tokens(m, count(t.prompt) - count(t.cached), t.cached, 0, count(t.candidates) + count(t.thoughts));
      });
      if (isPlain(json.error)) return outcomeOf('cli-error', null, models, json.session_id, String(json.error.message ?? json.error.type ?? 'the CLI reported an error'));
      if (typeof json.response !== 'string' || !json.response.trim()) return outcomeOf('agent-error', null, models, json.session_id, 'the CLI result has no final message');
      if (p.code !== 0) return outcomeOf('cli-error', json.response, models, json.session_id, endedText(p));
      return outcomeOf('ok', json.response, models, json.session_id, null);
    },
    transcripts: () => [],
  };
}

/**
 * OpenAI Codex CLI (#123): `codex exec --json -` with the briefing on stdin. It also reads the project's AGENTS.md.
 * `auto` and `acceptEdits` run in the `workspace-write` sandbox (writes inside the checkout, no network) and never ask;
 * `dontAsk` runs read-only.
 */
function codex(options) {
  const file = isPlain(options) && typeof options.command === 'string' ? options.command : 'codex';
  const sandbox = { auto: 'workspace-write', acceptEdits: 'workspace-write', dontAsk: 'read-only' };
  return {
    name: 'codex',
    invocation: (req) => {
      const brief = briefing(req);
      if (brief.problem) return { file, args: [], problem: brief.problem };
      return { file, args: ['exec', '--json', '--sandbox', sandbox[req.permissionMode] ?? 'read-only', '-c', 'approval_policy="never"', '--model', req.model, '-'], stdin: brief.text, model: req.model };
    },
    version: () => ({ file, args: ['--version'] }),
    readVersion: readAnyVersion,
    /**
     * JSON lines: `thread.started` (thread_id), `item.completed` with an `agent_message` item (the last one is the
     * final message), `turn.completed` (usage, summed over turns), `turn.failed` and `error` (what went wrong).
     */
    readOutcome: (proc, inv) => {
      const p = isPlain(proc) ? proc : {};
      let thread = null;
      let final = null;
      let failed = null;
      let lastError = null;
      const sum = { input: 0, cached: 0, cacheWrite: 0, output: 0 };
      let usage = false;
      for (const raw of (typeof p.stdout === 'string' ? p.stdout : '').split(/\r?\n/)) {
        let e;
        try { e = JSON.parse(raw); } catch { continue; }
        if (!isPlain(e)) continue;
        if (e.type === 'thread.started' && typeof e.thread_id === 'string') thread = e.thread_id;
        else if (e.type === 'item.completed' && isPlain(e.item) && e.item.type === 'agent_message' && typeof e.item.text === 'string') final = e.item.text;
        else if (e.type === 'turn.failed') failed = String(e.error?.message ?? 'the turn failed');
        else if (e.type === 'error') lastError = String(e.message ?? 'the CLI reported an error');
        else if (e.type === 'turn.completed' && isPlain(e.usage)) {
          usage = true;
          sum.input += count(e.usage.input_tokens);
          sum.cached += count(e.usage.cached_input_tokens);
          sum.cacheWrite += count(e.usage.cache_write_input_tokens);
          sum.output += count(e.usage.output_tokens);
        }
      }
      const model = isPlain(inv) && typeof inv.model === 'string' && MODEL_ID.test(inv.model) ? inv.model : 'codex';
      // OpenAI counts cached input inside input_tokens, and reasoning inside output_tokens.
      const models = usage ? [tokens(model, sum.input - sum.cached, sum.cached, sum.cacheWrite, sum.output)] : null;
      if (failed) return outcomeOf('cli-error', final, models, thread, failed);
      if (final === null) return p.code === 0 ? outcomeOf('agent-error', null, models, thread, lastError ?? 'the CLI printed no final message') : outcomeOf('cli-error', null, models, thread, lastError ?? firstLine(p.stderr) ?? endedText(p));
      if (p.code !== 0) return outcomeOf('cli-error', final, models, thread, lastError ?? firstLine(p.stderr) ?? endedText(p));
      return outcomeOf('ok', final, models, thread, null);
    },
    transcripts: () => [],
  };
}

/**
 * Kiro CLI (#124), which replaced the Amazon Q Developer CLI: `kiro-cli chat --v3 --no-interactive` with the briefing
 * on stdin. Kiro has no reviewed permission mode: a headless run is refused every tool it has not been told to trust,
 * so `auto` trusts all tools and the others trust none (the run can then only read and answer). Its JSON success
 * events are not documented, so it reads the plain final message and records no tokens.
 */
function kiro(options) {
  const file = isPlain(options) && typeof options.command === 'string' ? options.command : 'kiro-cli';
  return {
    name: 'kiro',
    invocation: (req) => {
      const brief = briefing(req);
      if (brief.problem) return { file, args: [], problem: brief.problem };
      return { file, args: ['chat', '--v3', '--no-interactive', '--model', req.model, ...(req.permissionMode === 'auto' ? ['--trust-all-tools'] : [])], stdin: brief.text };
    },
    version: () => ({ file, args: ['--version'] }),
    readVersion: readAnyVersion,
    readOutcome: readPlainOutcome,
    transcripts: () => [],
  };
}

/**
 * Grok Build, xAI's CLI (#125): `grok --output-format json --prompt-file <file>`. It does not read stdin, and the
 * briefing is longer than a Windows command line allows, so the runner writes it to a file for the run
 * (`promptFile`) and puts that file's path in place of `{promptFile}`. The permission mode is passed on as it is.
 */
function grok(options) {
  const file = isPlain(options) && typeof options.command === 'string' ? options.command : 'grok';
  return {
    name: 'grok',
    invocation: (req) => {
      const brief = briefing(req);
      if (brief.problem) return { file, args: [], problem: brief.problem };
      return { file, args: ['--output-format', 'json', '--model', req.model, '--permission-mode', req.permissionMode, '--no-auto-update', '--prompt-file', '{promptFile}'], promptFile: brief.text, model: req.model };
    },
    version: () => ({ file, args: ['--version'] }),
    readVersion: readAnyVersion,
    /** `{ text, sessionId, usage, modelUsage }` on success, `{ type: "error", message }` on failure. */
    readOutcome: (proc, inv) => {
      const p = isPlain(proc) ? proc : {};
      const json = jsonIn(p.stdout) ?? jsonIn(p.stderr);
      if (!json) return p.code === 0 ? outcomeOf('agent-error', null, null, null, 'the CLI printed no JSON result') : outcomeOf('cli-error', null, null, null, firstLine(p.stderr) ?? endedText(p));
      if (json.type === 'error') return outcomeOf('cli-error', null, null, null, String(json.message ?? 'the CLI reported an error'));
      // Per model when Grok gives Claude Code's modelUsage shape, else the run's usage under the model asked for.
      let models = modelsOf(json.modelUsage);
      if (!models.length && isPlain(json.usage)) {
        const u = json.usage;
        const model = isPlain(inv) && typeof inv.model === 'string' && MODEL_ID.test(inv.model) ? inv.model : 'grok';
        models = [tokens(model, u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, u.output_tokens)];
      }
      if (typeof json.text !== 'string' || !json.text.trim()) return outcomeOf('agent-error', null, models, json.sessionId, 'the CLI result has no final message');
      if (p.code !== 0) return outcomeOf('cli-error', json.text, models, json.sessionId, endedText(p));
      return outcomeOf('ok', json.text, models, json.sessionId, null);
    },
    transcripts: () => [],
  };
}

const ADAPTERS = { 'claude-code': claudeCode, codex, copilot, gemini, grok, kiro };

/** The CLI adapter called `name` (runner.adapter), with `options` `{ command }`. An unknown name throws. */
export function openAdapter(name, options) {
  if (Object.hasOwn(ADAPTERS, name)) return ADAPTERS[name](options);
  throw new Error(`Unknown CLI adapter ${JSON.stringify(name)}. Known: ${ADAPTER_NAMES.join(', ')}.`);
}
