// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// The next step of a job as data (nextStep), its NEXT: prose (renderNextStep), and the rules the headless orchestrator
// (factory/lib/runner.mjs) follows: reading an agent's RESULT: line, the follow-up it allows, retries, the runner lock,
// stops and exit codes. Pure functions, no I/O.
import { LINE_BREAKERS } from './base.mts';
import {
  DEFAULT_CONFIG,
  RISKS,
  SURFACES,
  TYPES,
} from './config.mts';
import { isPlain } from './paths.mts';
import { afterReviews } from './review.mjs';
import { blankRoots } from './secrets.mts';
import {
  CUSTOM_REVIEWER_AGENT,
  reviewerAgent,
} from './routing.mjs';
import {
  HOST_WATCH_SLICE_MS,
  hostWaitDeadline,
  waitingOnChecks,
} from './host.mjs';
import {
  RESUME_REASON_TEXT,
  resumeDecision,
  retroReason,
} from './spend.mts';
import { own } from './values.mts';
import { reviewRange, roundReviewers } from './review-loop.mts';

export const fmtTokens = (n) => (n < 1000 ? String(n) : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);

// ---------------------------------------------------------------- the next step as data

/** Each stage an agent works in: its agent, its slot in `models`, and the follow-up command its RESULT: line feeds. */
const AGENT_STAGES = {
  intake: ['factory-intake', 'intake', 'intake'],
  decompose: ['factory-decompose', 'decompose', 'split'],
  design: ['factory-design', 'design', 'design-done'],
  spec: ['factory-spec', 'spec', 'spec-done'],
  grill: ['factory-grill', 'grill', 'grill'],
  acceptance: ['factory-acceptance', 'spec', 'acceptance-done'],
  build: ['factory-builder', 'builder', 'gate'],
  approve: ['factory-approver', 'approver', 'approve'],
};

/** The skill's prompt for one agent run, character for character; a reviewer's adds its range, and a custom reviewer's its name (#483). */
const promptFor = (job, jobDir, range, custom = null) => `Job ${job.id}. Job dir: ${jobDir}. Worktree: ${job.worktree}. Round: ${job.round}. Spec round: ${job.specRound}.${range === undefined ? '' : ` Review range: ${range ?? 'whole diff'}.`}${custom === null ? '' : ` Custom reviewer: ${custom}.`} Follow your agent instructions.`;

/**
 * What the orchestrator does next for `job`, as data: `{ job, stage, round, specRound, jobDir, worktree, kind, ... }`
 * with the keys of its kind (`agents`, `command`, `human` or `done`). `facts` is `{ config, jobDir, now, batch,
 * localSplit }`: the retro batch (read only for a job whose learn is pending) and the local split status (for a split
 * job with tickets). renderNextStep turns it into the NEXT: prose; the headless orchestrator acts on it.
 */
export function nextStep(job, facts) {
  const { config = DEFAULT_CONFIG, jobDir, now, batch, localSplit } = facts;
  const base = { job: job.id, stage: job.stage, round: job.round, specRound: job.specRound, jobDir, worktree: job.worktree };
  const task = (agent, model, usageStage, followUp, reviewer = null, range = null) =>
    ({ agent, model, reviewer, range, usageStage, prompt: promptFor(job, jobDir, reviewer === null ? undefined : range, agent === CUSTOM_REVIEWER_AGENT ? reviewer : null), followUp });
  if (job.stage === 'review') {
    const pending = afterReviews(job, config).pending || [];
    const ranges = job.panels?.[job.round]?.ranges;
    const tasks = roundReviewers(job).filter((r) => pending.includes(r.name)).map((r) =>
      task(reviewerAgent(r.name), r.model, 'review', { command: 'verdict', args: [job.id, r.name], result: 'review' }, r.name, reviewRange(ranges, r.name)));
    return { ...base, kind: 'agents', parallel: true, tasks, continueRun: null, freshReason: null };
  }
  if (job.stage === 'gate') {
    const why = job.reopened?.round === job.round && job.reopened.rule === 'head-moved' ? 'head-moved' : 'interrupted';
    return { ...base, kind: 'command', command: { name: 'gate', args: [job.id] }, why, hostChecks: null };
  }
  if (waitingOnChecks(job)) {
    const b = job.hostCheck?.blockers;
    const blockers = Array.isArray(b) && b.length && b.every((x) => typeof x === 'string') ? [...b] : null;
    return { ...base, kind: 'command', command: { name: 'merge', args: [job.id] }, why: 'host-checks', hostChecks: { blockers, until: hostWaitDeadline(job.checksWait.since, config) } };
  }
  if (Object.hasOwn(AGENT_STAGES, job.stage)) {
    const [agent, slot, command] = AGENT_STAGES[job.stage];
    let continueRun = null;
    let freshReason = null;
    if (job.stage === 'spec' || job.stage === 'build') {
      const d = resumeDecision(job, job.stage, { now, config: config.resume });
      if (d.resume) continueRun = { agentRun: d.agent, idleMinutes: Math.floor(d.idleMs / 60_000), contextTokens: d.contextTokens };
      else freshReason = d.reason;
    }
    const followUp = { command, args: [job.id], result: job.stage };
    return { ...base, kind: 'agents', parallel: false, tasks: [task(agent, config.models[slot], job.stage, followUp)], continueRun, freshReason };
  }
  if (job.stage === 'needs-human') return { ...base, kind: 'human', waitingFor: job.waitingFor ?? null, reason: job.blockedReason ?? null };
  const retro = job.learn === 'pending' && isPlain(batch)
    ? { due: batch.due, pending: batch.pending, size: batch.size, ids: batch.ids, model: config.models.approver, because: retroReason(job) }
    : null;
  const tracking = isPlain(localSplit) ? { open: localSplit.open, count: job.tickets.length, summary: localSplit.summary } : null;
  return { ...base, kind: 'done', retro, tracking };
}

// ---------------------------------------------------------------- the step as NEXT: prose

/** What each follow-up command's `then:` line adds after `<command> <job>`. */
const THEN_FLAGS = {
  intake: ` --decision <accept|reject|needs-info|split> --risk <low|medium|high> --type <${TYPES.join('|')}> --pain <low|high> --surfaces <csv of ${SURFACES.join(',')}> --reason "<one line>"`,
  grill: ' --result <clear|revise|ask> --summary "<one line>"',
  approve: ' --decision <merge|escalate> --reason "<one line>"',
};

const contextLine = (s, specRound) => `Job dir: ${s.jobDir} | Worktree: ${s.worktree} | Round: ${s.round}${specRound ? ` | Spec round: ${s.specRound}` : ''}`;

/**
 * The retro hand-off: `{ ids, model, jobDir, worktree, round }` (the last three for a one-job hand-off). `ctx` is
 * `{ self, jobsDir }`: how the job script is run, and where the job folders are.
 */
export function renderRetroHandoff(h, ctx) {
  const agent = `NEXT: delegate to agent "factory-retro" (model ${h.model})`;
  if (h.ids.length === 1) return `${agent}. ${contextLine(h, false)}\n      then: ${ctx.self} learned ${h.ids[0]}`;
  return `${agent} for a batch of ${h.ids.length} jobs. Jobs dir: ${ctx.jobsDir} | Jobs: ${h.ids.join(' ')}\n      then: ${ctx.self} learned <each id after jobs= in the retro's RESULT line, separated by spaces>`;
}

/** The NEXT:, WAITING ON HUMAN, DONE: or TRACKING: prose of a nextStep result; `ctx` is `{ self, jobsDir }`. */
export function renderNextStep(s, ctx) {
  const self = ctx.self;
  if (s.kind === 'command') {
    if (s.command.name === 'gate') return `NEXT: ${self} gate ${s.job}   (${s.why === 'head-moved' ? 'the branch moved after review, so the new head is gated again' : 'a previous gate run was interrupted'})`;
    const names = s.hostChecks.blockers ? s.hostChecks.blockers.join(', ') : 'checks the host has not reported yet';
    const until = s.hostChecks.until ? `, until ${s.hostChecks.until} at the latest` : '';
    return `NEXT: ${self} merge ${s.job}   (the host's checks are still running: ${names}; each run waits up to ${HOST_WATCH_SLICE_MS / 60_000} minutes${until})`;
  }
  if (s.kind === 'agents' && s.parallel) {
    const list = s.tasks.map((t) => `"${t.agent}"${t.agent === CUSTOM_REVIEWER_AGENT ? ` as ${t.reviewer}` : ''} (model ${t.model}, ${t.range ? `range ${t.range}` : 'whole diff'})`).join(', ');
    return `NEXT: delegate to these reviewer agents, in parallel if your harness can: ${list}. ${contextLine(s, false)}\n      after each: ${self} verdict ${s.job} <reviewer> <pass|fail> --summary "<one line>"`;
  }
  if (s.kind === 'agents') {
    const [t] = s.tasks;
    const fresh = `delegate to agent "${t.agent}" (model ${t.model}). ${contextLine(s, s.stage === 'spec' || s.stage === 'grill')}`;
    const c = s.continueRun;
    const why = s.freshReason === null ? null : RESUME_REASON_TEXT[s.freshReason];
    const head = c
      ? `NEXT: continue agent run ${c.agentRun} of "${t.agent}" if your harness can, else ${fresh} (last run ${c.idleMinutes} min ago, context ${fmtTokens(c.contextTokens)} tokens)`
      : `NEXT: ${fresh}${why ? ` (fresh: ${why})` : ''}`;
    const flags = Object.hasOwn(THEN_FLAGS, t.followUp.command) ? THEN_FLAGS[t.followUp.command] : '';
    return `${head}\n      then: ${self} ${t.followUp.command} ${s.job}${flags}`;
  }
  if (s.kind === 'human') {
    const id = s.job;
    return `WAITING ON HUMAN (${s.waitingFor || 'guidance'}): ${s.reason || 'no reason recorded'}\n      human says go:      ${self} approve-human ${id}\n      human wants changes: ${self} feedback ${id} "<what they said>"\n      human says drop it:  ${self} reject ${id} --reason "<why>"`;
  }
  const r = s.retro;
  let retro = null;
  if (r) {
    const done = `DONE: job is ${s.stage}, and ${r.because}.`;
    retro = !r.due
      ? `${done} It waits for a retro batch (${r.pending} of ${r.size} pending; /factory learn runs one now).`
      : `${done}\n      ${renderRetroHandoff(r.size === 1 ? { ...s, ids: [s.job], model: r.model } : { ids: r.ids, model: r.model }, ctx)}`;
  }
  const t = s.tracking;
  if (!t) return retro || `DONE: job is ${s.stage}.`;
  const line = t.open ? `TRACKING: split into ${t.count} local jobs. ${t.summary}. Children start through queue.` : `DONE: split into ${t.count} local jobs, all settled: ${t.summary}.`;
  return retro ? `${retro}\n${line}` : line;
}

// ---------------------------------------------------------------- reading an agent's RESULT: line

const RESULT_KEYS = ['decision', 'type', 'risk', 'pain', 'surfaces', 'reason', 'tickets', 'result', 'summary', 'verdict'];
/** Control characters a RESULT: line may not hold: LINE_BREAKERS without the tab, which separates tokens. */
const RESULT_CONTROL = new RegExp(LINE_BREAKERS.source);
const FREE_TEXT_START = /(?:^|[ \t])(reason|summary)="/;
const NOT_ONE_WORD = /[\s"]/;

/** The first `n` code points of `s`. */
const headPoints = (s, n) => [...s.slice(0, 2 * n)].slice(0, n).join('');
/** The last `n` code points of `s`. */
const tailPoints = (s, n) => [...s.slice(-2 * n)].slice(-n).join('');

/**
 * Reads the RESULT: line an agent ends its final message with: only the last non-blank line counts, so text an agent
 * quoted earlier cannot steer a command. Gives `{ ok: true, status, fields }` or `{ ok: false, problem }`. Never throws.
 */
export function parseResultLine(text) {
  const no = (problem) => ({ ok: false, problem });
  const lines = typeof text === 'string' ? text.split(/\r?\n/) : [];
  let line = lines.findLast((l) => l.trim() !== '')?.trim();
  if (line === undefined) return no('no final message');
  if (line.length >= 2 && line.startsWith('`') && line.endsWith('`')) line = line.slice(1, -1);
  const head = /^RESULT:[ \t]+/.exec(line);
  if (!head) return no('the last line is not a RESULT: line');
  if (RESULT_CONTROL.test(line.replaceAll('\t', ' '))) return no('the RESULT: line holds a control character');
  let body = line.slice(head[0].length);
  const pairs = [];
  const free = FREE_TEXT_START.exec(body);
  if (free) {
    const key = free[1];
    const start = free.index + free[0].length;
    const close = body.lastIndexOf('"');
    if (close < start) return no(`${key} has no closing quote`);
    if (close !== body.length - 1) return no(`text follows the closing quote of ${key}`);
    const value = body.slice(start, close);
    if (!value) return no(`${key} is empty`);
    body = body.slice(0, free.index);
    pairs.push([key, headPoints(value, 500), true]);
  }
  const tokens = body.split(/[ \t]+/).filter(Boolean);
  const words = tokens.filter((t) => !t.includes('='));
  if (words.length > 1) return no('more than one status word');
  pairs.unshift(...tokens.filter((t) => t.includes('=')).map((t) => [t.slice(0, t.indexOf('=')), t.slice(t.indexOf('=') + 1), false]));
  const unknown = pairs.find(([k]) => !RESULT_KEYS.includes(k));
  if (unknown) return no(`unknown field ${unknown[0]}`);
  const fields = {};
  for (const [k, v] of pairs) {
    if (Object.hasOwn(fields, k)) return no(`${k} is given twice`);
    fields[k] = v;
  }
  const empty = pairs.find(([, v]) => v === '');
  if (empty) return no(`${empty[0]} has no value`);
  const spaced = pairs.find(([, v, isFree]) => !isFree && NOT_ONE_WORD.test(v));
  if (spaced) return no(`${spaced[0]} is not one word`);
  return { ok: true, status: words[0] ?? null, fields };
}

/**
 * What each follow-up accepts from a RESULT: line: a status word, or fields in the order they become flags, each a list
 * of allowed values, `surfaces`, `count` or `text`. `required` must be present; `requiredFor` adds fields for a decision.
 */
export const RESULT_SHAPES = Object.freeze({
  intake: { fields: { decision: ['accept', 'reject', 'needs-info', 'split'], risk: RISKS, type: TYPES, pain: ['low', 'high'], surfaces: 'surfaces', reason: 'text' }, required: ['decision'], requiredFor: { accept: ['risk', 'type'] } },
  decompose: { fields: { tickets: 'count' }, required: ['tickets'] },
  design: { status: 'designed' },
  spec: { status: 'spec-written' },
  grill: { fields: { result: ['clear', 'revise', 'ask'], summary: 'text' }, required: ['result', 'summary'] },
  acceptance: { status: 'tests-written' },
  build: { status: 'built' },
  review: { fields: { verdict: ['pass', 'fail'], summary: 'text' }, required: ['verdict', 'summary'] },
  approve: { fields: { decision: ['merge', 'escalate'], reason: 'text' }, required: ['decision', 'reason'] },
});

const fieldProblem = (rule, value) => {
  if (Array.isArray(rule)) return rule.includes(value) ? null : `must be one of ${rule.join(', ')}`;
  if (rule === 'surfaces') return value.split(',').every((s) => SURFACES.includes(s)) ? null : `must be a comma-separated list of ${SURFACES.join(', ')}`;
  if (rule === 'count') return /^[0-9]+$/.test(value) ? null : 'must be a whole number';
  return null;
};

/**
 * The follow-up job.mjs argv for a task's parsed result: `{ argv }`, `{ blocked: reason }` for `RESULT: blocked`, or
 * `{ problem }`. Every flag is one `--name=value` element; free text has each of `roots` blanked. Never throws.
 */
export function followUpArgs(task, parsed, roots) {
  const f = isPlain(task) ? task.followUp : null;
  if (!isPlain(f) || typeof f.command !== 'string' || !Array.isArray(f.args) || !f.args.every((a) => typeof a === 'string') || typeof f.result !== 'string' || !Object.hasOwn(RESULT_SHAPES, f.result)) return { problem: 'no task' };
  if (!isPlain(parsed) || parsed.ok !== true || !isPlain(parsed.fields)) return { problem: isPlain(parsed) && typeof parsed.problem === 'string' ? parsed.problem : 'no result' };
  const { status, fields } = parsed;
  const text = (v) => blankRoots(v, roots);
  if (status === 'blocked') return typeof fields.reason === 'string' ? { blocked: text(fields.reason) } : { problem: 'blocked needs a reason' };
  const shape = RESULT_SHAPES[f.result];
  const name = f.result;
  const keys = Object.keys(fields);
  if (shape.status) {
    if (status !== shape.status) return { problem: `${name}: expected RESULT: ${shape.status}` };
    if (keys.length) return { problem: `${name}: ${keys[0]} is not a field of this RESULT` };
    return { argv: [f.command, ...f.args] };
  }
  if (status !== null) return { problem: `${name}: ${status} is not a field of this RESULT` };
  const stray = keys.find((k) => !Object.hasOwn(shape.fields, k));
  if (stray) return { problem: `${name}: ${stray} is not a field of this RESULT` };
  const decision = fields.decision;
  const forDecision = shape.requiredFor && Object.hasOwn(shape.requiredFor, decision) ? shape.requiredFor[decision] : [];
  const flags = [];
  for (const [key, rule] of Object.entries(shape.fields)) {
    if (!Object.hasOwn(fields, key)) {
      if (shape.required.includes(key)) return { problem: `${name}: ${key} is required` };
      if (forDecision.includes(key)) return { problem: `${name}: ${key} is required for ${decision}` };
      continue;
    }
    const wrong = fieldProblem(rule, fields[key]);
    if (wrong) return { problem: `${name}: ${key} ${wrong}` };
    // The ticket count is only checked (split reads tickets.json), and a verdict is an argument, not a flag.
    if (rule === 'count' || (name === 'review' && key === 'verdict')) continue;
    flags.push(`--${key}=${rule === 'text' ? text(fields[key]) : fields[key]}`);
  }
  return { argv: [f.command, ...f.args, ...(name === 'review' ? [fields.verdict] : []), ...flags] };
}

// ---------------------------------------------------------------- what the runner may run, and how it retries

/** The job.mjs subcommands the headless orchestrator may run. Never a human's: approve-human, feedback, reject, answer. */
export const RUNNER_COMMANDS = Object.freeze(['queue', 'next', 'create', 'usage', 'block', 'intake', 'split', 'design-done', 'spec-done', 'grill', 'acceptance-done', 'gate', 'verdict', 'approve', 'merge']);

/** May the runner spawn job.mjs with `argv`: an array of strings, none with a NUL, whose first is in RUNNER_COMMANDS. */
export function allowedRunnerCommand(argv) {
  return Array.isArray(argv) && argv.length > 0 && [...argv].every((a) => typeof a === 'string' && !a.includes('\0')) && RUNNER_COMMANDS.includes(argv[0]);
}

/** The argv of a queue `startNow` entry, `<self> create <n>` (an issue number or a key such as PROJ-123) or `<self> create --parent <p> --ticket <k>`, else null. */
export function startArgs(line, self) {
  if (typeof self !== 'string' || !self || typeof line !== 'string' || !line.startsWith(`${self} create `)) return null;
  const rest = line.slice(self.length + ' create '.length);
  if (/^(?:[1-9][0-9]*|[A-Z][A-Z0-9_]*-[1-9][0-9]*)$/.test(rest)) return ['create', rest];
  const m = /^--parent ([A-Za-z0-9._-]+) --ticket ([a-z0-9][a-z0-9-]*)$/.exec(rest);
  return m ? ['create', '--parent', m[1], '--ticket', m[2]] : null;
}

/** After the `count`-th failure of one task in one round: run it again, or block the job. */
export const decideAgentRetry = (count) => (count < 2 ? 'retry' : 'block');

// ------------------------------------------------ the watchdog (#127): outages, durable state, watch mode

// Words a CLI failure uses when the model service is only briefly out of reach: a rate or usage limit, an overload, a
// gateway error or the network. Such a failure is the service's, not the agent's, so the runner waits instead of stopping.
const TRANSIENT = /\b(?:429|529|50[234]|rate[ _-]?limit(?:ed)?|usage limit|too many requests|overloaded|service unavailable|bad gateway|gateway time-?out|RESOURCE_EXHAUSTED|quota exceeded|throttl\w*|ThrottlingException|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network error|fetch failed)\b/i;

/** Does a CLI failure's `detail` say the service is briefly unavailable (see TRANSIENT)? */
export const transientCliError = (detail) => typeof detail === 'string' && TRANSIENT.test(detail);

/** How many waits in a row the runner allows for one outage before it stops: about five hours in all. */
export const OUTAGE_MAX_WAITS = 14;

/**
 * How long to wait after the `count`-th transient failure in a row: 1, 2, 4, 8 and 16 units, then 30 units each time,
 * a unit being a minute unless `unitMs` says otherwise (tests use milliseconds). Null once OUTAGE_MAX_WAITS have passed.
 */
export function outageWaitMs(count, unitMs = 60_000) {
  if (!Number.isSafeInteger(count) || count < 1 || count > OUTAGE_MAX_WAITS) return null;
  return Math.min(2 ** (count - 1), 30) * unitMs;
}

// A failure count older than this is dropped when the state is read: its step has long since moved on.
const FAILURE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * The headless runner's durable state, read from the text of `.factory/runner-state.json` at time `now` (ms):
 * `{ failures, outage, lastRun }`. `failures` maps a task key to `{ n, at }`, so a restarted run does not give a task
 * fresh tries; `outage` counts the transient failures in a row; `lastRun` is `{ at, stopped }` of the last run that
 * ended. Anything missing or unreadable reads as empty, and counts older than 14 days are dropped.
 */
export function readRunnerState(text, now) {
  const empty = { failures: {}, outage: 0, lastRun: null };
  let raw;
  try { raw = JSON.parse(text); } catch { return empty; }
  if (!isPlain(raw)) return empty;
  const failures = {};
  for (const [key, v] of Object.entries(isPlain(raw.failures) ? raw.failures : {})) {
    const at = isPlain(v) ? Date.parse(v.at) : NaN;
    if (Number.isSafeInteger(v?.n) && v.n > 0 && Number.isFinite(at) && now - at < FAILURE_TTL_MS) own(failures, key, () => ({ n: v.n, at: v.at }));
  }
  const outage = Number.isSafeInteger(raw.outage) && raw.outage > 0 ? raw.outage : 0;
  const run = raw.lastRun;
  const stopped = isPlain(run?.stopped) && typeof run.stopped.reason === 'string'
    ? { reason: run.stopped.reason, detail: typeof run.stopped.detail === 'string' ? run.stopped.detail : null } : null;
  const lastRun = isPlain(run) && typeof run.at === 'string' ? { at: run.at, stopped } : null;
  return { failures, outage, lastRun };
}

// ------------------------------------------------ CLI adapters that cannot load a factory agent (#121 to #125)

/** An agent file's instructions: its text without the YAML front matter between the first two `---` lines. */
export function agentInstructions(text) {
  if (typeof text !== 'string') return '';
  const front = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return (front ? text.slice(front[0].length) : text).trim();
}

/**
 * The one prompt a CLI gets when it cannot load a factory agent by name: the agent file's instructions, then the
 * task prompt the runner would have sent, so the run follows the same instructions as a Claude Code subagent.
 */
export function briefingPrompt(agentText, prompt) {
  return `${agentInstructions(agentText)}\n\n---\n\nYour task:\n${typeof prompt === 'string' ? prompt : ''}`;
}

/** The first version number in a CLI's `--version` output (`1.0.125`, `0.73.0-preview.1`), or null. */
export function versionIn(text) {
  return typeof text === 'string' ? /\b\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.]+)?\b/.exec(text)?.[0] ?? null : null;
}

/** The key one task's failures are counted under: a new round or spec round starts the count again. */
export const failureKey = (job, step, who) => JSON.stringify([job, step.stage, step.round, step.specRound, who]);

/**
 * After one headless pass in watch mode (`run.mjs --watch`): 'again' when a later pass can get further (the queue ran
 * dry, an outage outlasted its waits, a job script call failed), else 'end' (a person stopped it, another run holds the
 * lock, the CLI cannot run, a refused command or a bug, all of which a new pass would only repeat).
 */
export function watchAgain(stopped) {
  if (stopped === null) return 'again';
  const reason = isPlain(stopped) ? stopped.reason : null;
  return ['outage', 'job-script', 'block-failed'].includes(reason) ? 'again' : 'end';
}

/** Does `step` still hold `task` (the task with the round and spec round it was started in)? */
export function stepHoldsTask(step, task) {
  if (!isPlain(step) || !isPlain(task) || step.kind !== 'agents' || !Array.isArray(step.tasks)) return false;
  return step.round === task.round && step.specRound === task.specRound
    && step.tasks.some((t) => isPlain(t) && t.agent === task.agent && t.usageStage === task.usageStage);
}

/** Are two steps the same step: kind, stage, round, spec round, and the command or the list of agents? */
export function sameStep(a, b) {
  if (!isPlain(a) || !isPlain(b) || ['kind', 'stage', 'round', 'specRound'].some((k) => a[k] !== b[k])) return false;
  if (a.kind === 'command') return isPlain(a.command) && isPlain(b.command) && a.command.name === b.command.name;
  if (a.kind === 'agents') {
    const agents = (s) => JSON.stringify(Array.isArray(s.tasks) ? s.tasks.map((t) => (isPlain(t) ? t.agent : null)) : null);
    return agents(a) === agents(b);
  }
  return true;
}

/** What a worker does after a `command` step's command ended: 'wait', 'follow' or 'fail'. Never throws. */
export function afterCommand(step, next, code, output) {
  const merge = isPlain(step) && step.kind === 'command' && isPlain(step.command) && step.command.name === 'merge';
  if (merge && typeof output === 'string' && output.toLowerCase().includes('another merge run is already waiting')) return 'wait';
  if (!sameStep(step, next)) return 'follow';
  if (merge && code === 0) return 'follow';
  return 'fail';
}

/** A failure in words, for a retry prompt and a block reason. Never throws. */
export function failureText(failure) {
  if (!isPlain(failure)) return 'unknown failure';
  const str = (k) => (typeof failure[k] === 'string' ? failure[k] : '?');
  const num = (k) => (Number.isFinite(failure[k]) ? failure[k] : '?');
  switch (failure.kind) {
    case 'no-result': return `no usable RESULT: line (${str('problem')})`;
    case 'bad-result': return str('problem');
    case 'refused': return typeof failure.error === 'string' ? `the job script refused ${str('command')}: ${failure.error}` : `the job script refused ${str('command')} (exit ${num('code')})`;
    case 'same-step': return `${str('command')} left the job at the same step`;
    case 'timeout': return `timed out after ${num('minutes')} minutes`;
    case 'agent-error': return str('detail');
    case 'no-tasks': return 'the step lists no agent to run';
    default: return 'unknown failure';
  }
}

/** The prompt of a fresh run after a failed one: the prompt, then the last 4000 code points of what went wrong. */
export function withFailure(prompt, text) {
  if (typeof prompt !== 'string') return null;
  return `${prompt}\n\nYour last run failed, so this is a fresh run. What went wrong:\n${typeof text === 'string' ? tailPoints(text, 4000) : ''}`;
}

/**
 * The `job.mjs usage` argv list for one agent run: one per transcript file, else one per model of the CLI's JSON.
 * `ctx` is `{ job, cli, cliVersion, ms }`.
 */
export function usageArgs(task, outcome, files, ctx) {
  if (!isPlain(task) || !isPlain(ctx)) return [];
  const head = ['usage', ctx.job, `--stage=${task.usageStage}`, `--agent=${task.agent}`, `--cli=${ctx.cli}`, ...(ctx.cliVersion === null ? [] : [`--cli-version=${ctx.cliVersion}`]), `--ms=${ctx.ms}`];
  if (Array.isArray(files) && files.length) return files.map((file) => [...head, `--transcript=${file}`]);
  const models = isPlain(outcome) && Array.isArray(outcome.models) ? outcome.models : [];
  return models.map((m) => [...head, `--tokens=${m.input + m.output + m.cacheRead + m.cacheWrite}`, `--model=${m.model}`]);
}

// ---------------------------------------------------------------- the runner lock, starting a CLI, stops

/**
 * What `.factory/runner.lock`'s text says: `free` (no lock), `broken`, `held` by a live run, `orphans` (a dead run whose
 * agents still run) or `stale`. `alive(pid)` reads a pid; one that throws or is not a function reads every pid as dead.
 */
export function runnerLockState(text, alive) {
  if (typeof text !== 'string') return { state: 'free' };
  let lock;
  try { lock = JSON.parse(text); } catch { return { state: 'broken' }; }
  if (!isPlain(lock) || !Number.isSafeInteger(lock.pid) || lock.pid <= 0) return { state: 'broken' };
  const live = (pid) => { try { return typeof alive === 'function' && Boolean(alive(pid)); } catch { return false; } };
  const children = (Array.isArray(lock.children) ? lock.children : []).filter((c) => Number.isSafeInteger(c) && c > 0);
  if (live(lock.pid)) return { state: 'held', pid: lock.pid, since: typeof lock.at === 'string' ? lock.at : null, children };
  const running = children.filter(live);
  return running.length ? { state: 'orphans', pid: lock.pid, children: running } : { state: 'stale', pid: lock.pid };
}

/** Why the CLI `file` cannot be started without a shell on `platform`, or null. */
export function cliStartProblem(file, platform) {
  if (platform !== 'win32' || typeof file !== 'string' || !['.cmd', '.bat'].includes(file.slice(-4).toLowerCase())) return null;
  return `the CLI "${file}" is a .cmd or .bat script, which runs only through a shell; set runner.command to the full path of the CLI's .exe`;
}

/** The detail of a CLI spawn that failed with error `code`. */
export function spawnErrorDetail(file, code, platform) {
  const c = typeof code === 'string' ? code : 'unknown error';
  const hint = platform === 'win32' && (c === 'ENOENT' || c === 'EINVAL') ? '; on Windows the CLI must be an .exe found on PATH or named in runner.command, not a .cmd or .bat' : '';
  return `the CLI "${typeof file === 'string' ? file : ''}" could not start (${c})${hint}`;
}

/** A one-line string the runner did not write, made safe to log: roots blanked, line breaks a space, 300 code points. */
export function outsideLine(value, roots) {
  return typeof value === 'string' ? headPoints(blankRoots(value, roots).replace(LINE_BREAKERS, ' '), 300) : '';
}

/** Output the runner did not write, made safe to log: roots blanked, then its last 2000 code points. */
export function outsideTail(value, roots) {
  return typeof value === 'string' ? tailPoints(blankRoots(value, roots), 2000) : '';
}

/** The exit code of `node factory/bin/run.mjs` for its `stopped` summary. */
export function runExitCode(stopped) {
  if (stopped === null) return 0;
  const reason = isPlain(stopped) ? stopped.reason : null;
  return reason === 'lock-held' ? 2 : reason === 'aborted' ? 130 : 1;
}

/**
 * What one SIGINT or SIGTERM does: 'stop' when none came before (`firstAt` not a finite number), 'ignore' within 1000 ms
 * of the first (one Ctrl+C that npm run forwards arrives twice), else 'force'. Times are performance.now() values.
 */
export function signalAction(firstAt, now) {
  if (!Number.isFinite(firstAt)) return 'stop';
  if (!Number.isFinite(now)) return 'force';
  return now - firstAt < 1000 ? 'ignore' : 'force';
}
