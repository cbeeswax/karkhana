// Part of factory/lib/core.mts: the spend area (#574), whose public names spend/index.mts lists.
// Unrecorded runs (#650): the messages of a job's agent sessions that no usage record holds yet. The orchestrator is
// told to record each run, but its instructions are advisory: a run cut off when its session ends (a killed agent),
// the orchestrator's own messages after its last record, and a session that ended before recording anything are
// picked up here, by message id after each transcript's mark, so nothing is counted twice. Callers import from core.mts.
import { isObject, isPlain } from '../values.mts';
import { tokenCount } from '../pricing.mts';
import type { Job } from '../types.mts';
import { listOf } from './shared.mts';
import { TRANSCRIPT_ID, findMark, parseTranscriptUsage, resolveRunIdentity, sliceAfterMark, usageRecords } from './usage.mts';
import { transcriptContext } from './context-fill.mts';
import type { TranscriptMessage, UsageRecord } from './usage.mts';

/** One transcript of a session as the command read it: its key, the agent type its meta file names, and its lines. */
export interface SessionTranscript {
  readonly session: string;
  /** The subagent's id, or null for the main session. */
  readonly agent: string | null;
  /** The meta file's agentType for a subagent, undefined for the main session or a missing meta file. */
  readonly agentType: unknown;
  readonly lines: readonly string[];
}

/** The session a command runs inside, as its harness names it, and the job the command ran for. */
export interface CurrentSession {
  readonly session: string;
  readonly job: string;
}

/** What unrecordedRuns reads: every job (for marks and owners), the current session or null, and the transcripts. */
export interface UnrecordedInput {
  readonly jobs: readonly Job[];
  readonly current: CurrentSession | null;
  readonly transcripts: readonly SessionTranscript[];
}

/** The unrecorded messages of one transcript, and the job and stage they are charged to (job null: no job can be told). */
export interface UnrecordedRun {
  readonly job: string | null;
  readonly stage: string;
  readonly session: string;
  readonly agent: string | null;
  readonly agentType: unknown;
  readonly messages: readonly TranscriptMessage[];
  readonly tokens: number;
  readonly lines: readonly string[];
}

// The stage each factory agent's run is charged to; a reviewer's is review, an agent not named here `other`.
const AGENT_STAGE: Readonly<Record<string, string>> = {
  'factory-intake': 'intake', 'factory-decompose': 'decompose', 'factory-design': 'design', 'factory-spec': 'spec', 'factory-grill': 'grill',
  'factory-acceptance': 'acceptance', 'factory-builder': 'build', 'factory-approver': 'approve', 'factory-retro': 'retro',
};
// A planning run belongs to no job, so it is never charged to one (the factory skill records none for it).
const NO_JOB_AGENTS = new Set(['factory-planner']);

/** The bare agent name of an agent type, without a plugin prefix (`karkhana:factory-builder` is `factory-builder`). */
const bareAgent = (agentType: unknown): string => (typeof agentType === 'string' ? agentType.slice(agentType.lastIndexOf(':') + 1) : '');

/** The stage a subagent of `agentType` is charged to. */
function agentStage(agentType: unknown): string {
  const name = bareAgent(agentType);
  if (name.startsWith('factory-reviewer-')) return 'review';
  return Object.hasOwn(AGENT_STAGE, name) ? AGENT_STAGE[name] ?? 'other' : 'other';
}

const tokensOf = (messages: readonly TranscriptMessage[]): number => messages.reduce((n, m) => n + m.input + m.output + m.cacheRead + m.cacheWrite, 0);

/** The transcript records of every job, as [job id, record] pairs. */
function transcriptRecords(jobs: readonly Job[]): Array<[string, Record<string, unknown>]> {
  const out: Array<[string, Record<string, unknown>]> = [];
  for (const j of jobs) {
    if (typeof j?.id !== 'string') continue;
    for (const r of listOf(j.usage)) if (isObject(r) && r.source === 'transcript' && isObject(r.slice)) out.push([j.id, r]);
  }
  return out;
}

/** The job of the newest transcript record of `session` across `jobs`, or null when the session has none. */
function sessionOwner(jobs: readonly Job[], session: string): string | null {
  let best: [string, string] | null = null;
  for (const [id, r] of transcriptRecords(jobs)) {
    if (!isObject(r.slice) || r.slice.session !== session) continue;
    const at = String(r.recordedAt);
    if (!best || at > best[1]) best = [id, at];
  }
  return best ? best[0] : null;
}

const escapeRe = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/**
 * The ids of `ids` that the transcript's first user message names as a whole word: a factory agent is delegated with
 * a prompt that names its job. Only that message is searched and only ids are returned, so no text leaves here.
 */
function jobsNamed(lines: readonly string[], ids: readonly string[]): string[] {
  for (const line of lines) {
    if (!line.includes('"user"')) continue;
    let entry: unknown;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!isPlain(entry) || entry.type !== 'user' || !isPlain(entry.message)) continue;
    const text = JSON.stringify(entry.message.content ?? '');
    return ids.filter((id) => new RegExp(`(?<![A-Za-z0-9._-])${escapeRe(id)}(?![A-Za-z0-9._-])`).test(text));
  }
  return [];
}

/**
 * The sessions whose transcripts may hold unrecorded runs of job `jobId`: every session its transcript records name,
 * then the current session when it is not among them. Ids of another shape are left out.
 * Requires: jobs as listJobs gives them. Ensures: distinct session ids, in first-seen order. Never throws.
 */
export function sessionsToSweep(jobs: readonly Job[], jobId: string, current: string | null): string[] {
  const out = new Set<string>();
  for (const [id, r] of transcriptRecords(jobs)) {
    const session = isObject(r.slice) ? r.slice.session : undefined;
    if (id === jobId && typeof session === 'string' && TRANSCRIPT_ID.test(session)) out.add(session);
  }
  if (current !== null && TRANSCRIPT_ID.test(current)) out.add(current);
  return [...out];
}

/**
 * Whether a transcript last written at `modifiedAt` (an ISO time) may hold messages no record has: false only when
 * its newest record was made at or after that time, since a record is made after the messages it counts are written.
 * Never throws.
 */
export function transcriptNeedsReading(jobs: readonly Job[], session: string, agent: string | null, modifiedAt: string): boolean {
  let newest: string | null = null;
  for (const [, r] of transcriptRecords(jobs)) {
    if (!isObject(r.slice) || r.slice.session !== session || r.slice.agent !== agent) continue;
    const at = String(r.recordedAt);
    if (newest === null || at > newest) newest = at;
  }
  return newest === null || modifiedAt > newest;
}

/**
 * The unrecorded runs in `transcripts`: for each, the messages after its mark across every job (findMark,
 * sliceAfterMark), charged to a job by these rules, first match wins:
 *   - a subagent whose first user message names exactly one job id: that job;
 *   - a subagent that names several: no job;
 *   - otherwise (the main session, or a subagent naming none) the job of the session's newest transcript record, or
 *     for a session with none, the current session's job when it is the current session; else no job.
 * The main session is charged to stage `orchestrator`; a subagent to its agent's stage (agentStage). A planner's run,
 * a transcript with nothing new and one whose mark is gone with no time are left out.
 * Ensures: runs in the order of `transcripts`, each with at least one message. Never throws.
 */
export function unrecordedRuns(input: UnrecordedInput): UnrecordedRun[] {
  const { jobs, current } = input;
  const ids = jobs.map((j) => j?.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
  const out: UnrecordedRun[] = [];
  for (const t of input.transcripts) {
    if (NO_JOB_AGENTS.has(bareAgent(t.agentType))) continue;
    const { messages, noTime } = sliceAfterMark(parseTranscriptUsage(t.lines).messages, findMark([...jobs], t.session, t.agent));
    if (noTime || !messages.length) continue;
    const owner = sessionOwner(jobs, t.session) ?? (current !== null && current.session === t.session ? current.job : null);
    const named = t.agent === null ? [] : jobsNamed(t.lines, ids);
    const job = named.length === 1 ? named[0] ?? null : named.length > 1 ? null : owner;
    const stage = t.agent === null ? 'orchestrator' : agentStage(t.agentType);
    out.push({ job, stage, session: t.session, agent: t.agent, agentType: t.agentType, messages, tokens: tokensOf(messages), lines: t.lines });
  }
  return out;
}

/**
 * The usage records of one unrecorded run, as `usage --transcript` would write them: who ran it (the orchestrator for
 * the main session, else the meta file's agent type; `cli` the harness whose transcripts were read; no brief hash,
 * since the brief may have changed since the run), and what its tool calls read into context.
 * Requires: run from unrecordedRuns; root the main checkout; now an ISO time. Never throws.
 */
export function unrecordedRecords(run: UnrecordedRun, facts: { readonly cli: string; readonly root: string; readonly now: string }): UsageRecord[] {
  const flags = { agent: run.agent === null ? 'orchestrator' : undefined, cli: facts.cli, cliVersion: undefined };
  const { identity } = resolveRunIdentity({ flags, transcript: { agentType: run.agentType, version: run.messages.at(-1)?.version }, briefHash: null });
  const context = transcriptContext(run.lines, new Set(run.messages.map((m) => m.id)), [facts.root]);
  return usageRecords(run.messages, { stage: run.stage, session: run.session, agent: run.agent, ms: null, identity, context, now: facts.now });
}

/** Unrecorded tokens summed: those charged to a job, those charged to none, and how many runs each. */
export interface UnrecordedTotals {
  readonly tokens: number;
  readonly runs: number;
  readonly noJobTokens: number;
  readonly noJobRuns: number;
}

/** The unrecorded tokens of `runs`, split by whether a job could be told. Never throws. */
export function unrecordedTotals(runs: readonly UnrecordedRun[]): UnrecordedTotals {
  const withJob = runs.filter((r) => r.job !== null);
  const noJob = runs.filter((r) => r.job === null);
  const sum = (list: readonly UnrecordedRun[]): number => list.reduce((n, r) => n + tokenCount(r.tokens), 0);
  return { tokens: sum(withJob), runs: withJob.length, noJobTokens: sum(noJob), noJobRuns: noJob.length };
}

/**
 * The line `status <job>` prints under its usage when the job's sessions hold unrecorded tokens, else null: those
 * charged to the job, and those in its sessions that no job can be told for.
 */
export function unrecordedLine(runs: readonly UnrecordedRun[], jobId: string): string | null {
  const mine = unrecordedTotals(runs.filter((r) => r.job === jobId));
  const none = unrecordedTotals(runs.filter((r) => r.job === null));
  const parts: string[] = [];
  if (mine.runs) parts.push(`${mine.tokens} tokens in ${mine.runs} run${mine.runs === 1 ? '' : 's'} not recorded yet; the job's next command records them`);
  if (none.noJobRuns) parts.push(`${none.noJobTokens} tokens in ${none.noJobRuns} run${none.noJobRuns === 1 ? '' : 's'} of its sessions that no job can be told for`);
  return parts.length ? `  unrecorded: ${parts.join('; ')}` : null;
}
