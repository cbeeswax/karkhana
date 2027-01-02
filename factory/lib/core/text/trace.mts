// Part of factory/lib/core.mts: the text area (#578), whose public names text/index.mts lists.
// The trace on the ticket (#726): one short entry per stage event, saying which stage ended, who ran it, what was
// decided and what it rests on. Pure: job.mjs gathers the facts (the job, the job folder's file names, the lesson ids)
// and posts the text. It stays outside the kernel: no kernel module imports it. Callers import from core.mts, not here.
import { blankHomes } from '../records.mts';
import { blankRoots, scanSecrets } from '../secrets.mts';
import { runIdentity, runsByStage } from '../spend/usage.mts';
import { LINE_BREAKERS, ticketRef } from '../base.mts';
import { isOneOf, isPlain } from '../values.mts';
import type { HistoryEntry, Job, JobVerdict } from '../types.mts';

/** The values `tracker.trace` takes: no trace, or one entry per stage event. */
export const TRACE_MODES = ['off', 'stages'] as const;
export type TraceMode = typeof TRACE_MODES[number];

/** The most characters one entry may hold, and the most a quoted reason, note or summary may. */
export const TRACE_ENTRY_MAX = 1500;
export const TRACE_QUOTE_MAX = 300;

const CUT = ' (cut)';
const WITHHELD = 'Some details were withheld: the secrets scan flagged them.';

/**
 * What is wrong with `tracker.trace`: nothing when it is absent or one of TRACE_MODES.
 *
 * Requires: nothing; any value is taken for `cfg`.
 * Ensures: [] for a config without tracker.trace or with a TRACE_MODES value, else one line naming the value.
 */
export function traceConfigProblems(cfg: unknown): string[] {
  const tracker = isPlain(cfg) ? cfg.tracker : undefined;
  const value = isPlain(tracker) ? tracker.trace : undefined;
  if (value === undefined || isOneOf(TRACE_MODES, value)) return [];
  return [`tracker.trace must be one of: ${TRACE_MODES.join(', ')} (it is ${JSON.stringify(value)}).`];
}

/**
 * The trace mode a config asks for.
 *
 * Requires: nothing.
 * Ensures: tracker.trace when it is a TRACE_MODES value, else 'stages' (the default).
 */
export function traceMode(cfg: unknown): TraceMode {
  const tracker = isPlain(cfg) ? cfg.tracker : undefined;
  const value = isPlain(tracker) ? tracker.trace : undefined;
  return isOneOf(TRACE_MODES, value) ? value : 'stages';
}

/**
 * Text written by an agent or a person, as an entry may quote it: one line, backticks turned into quotes, at most `max`
 * characters with " (cut)" after a cut, and every `@name`, `#12` and `owner/repo#12` put in a code span, so it can
 * neither mention anyone nor link or close a ticket.
 *
 * Requires: `max` a whole number of 1 or more.
 * Ensures: no line break; no bare `@name` or `#<digits>` outside a code span; at most max + 6 characters before the spans.
 */
export function traceQuote(text: unknown, max: number = TRACE_QUOTE_MAX): string {
  let s = String(text ?? '').replace(LINE_BREAKERS, ' ').replace(/\s+/g, ' ').trim().replaceAll('`', "'");
  if (s.length > max) s = `${s.slice(0, max).trimEnd()}${CUT}`;
  return s.replace(/(?:[\w.-]+\/[\w.-]+)?#\d+|@[A-Za-z0-9_-]+/g, (m) => `\`${m}\``);
}

/** A stage event a command ended, read from the job, or none; `mark` is the history length to keep as job.traced. */
export type TraceEvent =
  | { readonly kind: 'none'; readonly mark: number }
  | { readonly kind: 'event'; readonly mark: number; readonly from: string; readonly to: string; readonly note: string | null };

const historyOf = (job: Job): HistoryEntry[] => (Array.isArray(job.history) ? job.history : []);

/**
 * Did the command that is ending a stage event move the job? The job's `traced` is the history length at the last
 * entry (the record before), its history now the record after. A job with no `traced` yet starts being traced now and
 * gets no entry; a command that added no history entry (a re-run, a wait, a refused move) gets none.
 *
 * Requires: nothing; any job.
 * Ensures: mark is the history length; 'event' only when `traced` is a whole number below it and the history has two or
 * more entries, with `from` the stage before the last entry and `to` the last entry's stage.
 */
export function traceEvent(job: Job): TraceEvent {
  const history = historyOf(job);
  const mark = history.length;
  const before = job.traced;
  if (typeof before !== 'number' || !Number.isInteger(before) || before >= mark || mark < 2) return { kind: 'none', mark };
  const last = history[mark - 1];
  const prior = history[mark - 2];
  const to = typeof last?.stage === 'string' ? last.stage : 'unknown';
  const from = typeof prior?.stage === 'string' ? prior.stage : 'unknown';
  return { kind: 'event', mark, from, to, note: typeof last?.note === 'string' && last.note.trim() ? last.note : null };
}

/** What job.mjs reads for an entry besides the job: the job folder's markdown file names, the brief's lesson ids, the local folders to blank and whether a plan review is ahead. */
export interface TraceSources {
  readonly files: readonly string[];
  readonly lessons: readonly string[];
  readonly roots: readonly unknown[];
  readonly planReviewAhead: boolean;
}

/** An entry's text, and whether the secrets scan made it drop its free text. */
export interface TraceEntry {
  readonly text: string;
  readonly withheld: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

/** The round of the review that ended: the highest round the job holds verdicts for. */
function reviewRound(job: Job): number | null {
  const rounds = Object.keys(isPlain(job.verdicts) ? job.verdicts : {}).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return rounds.length ? Math.max(...rounds) : null;
}

/** The round a stage's heading shows, or null for a stage without rounds. */
function roundOf(job: Job, event: Extract<TraceEvent, { kind: 'event' }>): number | null {
  const spec = num(job.specRound);
  if (event.from === 'spec') return spec;
  if (event.from === 'grill') return spec !== null && event.to === 'spec' ? spec - 1 : spec;
  if (event.from === 'gate') return num(job.lastGate?.round) ?? num(job.round);
  if (event.from === 'review') return reviewRound(job);
  if (['build', 'approve'].includes(event.from)) return num(job.round);
  return null;
}

/** Who ran the stage that ended: the agent and model of its last usage record, every reviewer for a review. */
function whoLine(job: Job, from: string): string {
  if (from === 'gate') return 'the gate (code checks, no agent)';
  if (from === 'needs-human') return 'a person';
  const usage: unknown[] = Array.isArray(job.usage) ? job.usage : [];
  const own = usage.filter((r) => isPlain(r) && r.stage === from);
  if (from === 'review') {
    const rows = runsByStage(own).slice(0, 6);
    return rows.length ? rows.map((r) => `${traceQuote(r.agent, 60)} (${traceQuote(r.models.join(', '), 60)})`).join(', ') : 'not recorded';
  }
  const last = own.at(-1);
  if (!isPlain(last)) return 'not recorded';
  const model = typeof last.model === 'string' && last.model ? last.model : 'unknown';
  return `${traceQuote(runIdentity(last).agent, 60)} (${traceQuote(model, 60)})`;
}

const quoted = (text: unknown): string => `"${traceQuote(text)}"`;

/** Text for inside a code span, where mentions and ticket links are inert: one line, no backtick, at most `max` characters. */
const codeText = (text: unknown, max: number): string => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim().replaceAll('`', "'");
  return s.length > max ? `${s.slice(0, max)}${CUT}` : s;
};

/** Each reviewer's verdict in `round`, with its summary quoted. */
function verdictsLine(job: Job, round: number | null): string {
  const entries: Record<string, JobVerdict> = (round !== null ? job.verdicts?.[String(round)] : undefined) ?? {};
  const parts = Object.entries(entries).slice(0, 8).map(([name, v]) => `${traceQuote(name, 40)} ${traceQuote(v.verdict ?? 'unknown', 20)}${v.summary ? ` (${quoted(String(v.summary).slice(0, 120))})` : ''}`);
  return parts.length ? parts.join('; ') : 'no verdicts recorded';
}

/** The gate's outcome: passed, or the failing checks by command, never their logs. */
function gateLine(job: Job): string {
  const checks = Array.isArray(job.lastGate?.checks) ? job.lastGate.checks : [];
  const failed = checks.filter((c) => c.pass === false);
  const files = num(job.lastGate?.stats?.files);
  const changed = files === null ? '' : ` The change touches ${files} file${files === 1 ? '' : 's'}.`;
  if (!failed.length) return `passed ${checks.length} of ${checks.length} check${checks.length === 1 ? '' : 's'}.${changed}`;
  const named = failed.slice(0, 3).map((c) => `\`${codeText(c.cmd, 80)}\``).join(', ');
  return `failed ${failed.length} of ${checks.length} checks: ${named}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}.${changed}`;
}

/** The approver's or a person's approval decision, when the job holds one. */
function approvalLine(job: Job): string {
  const a = job.approval;
  if (!a || !a.recommendation) return '';
  return ` Approval: ${traceQuote(a.recommendation, 40)} decided by ${traceQuote(a.decidedBy ?? 'unknown', 40)}${a.reason ? `, reason ${quoted(a.reason)}` : ''}.`;
}

const noteSuffix = (note: string | null): string => (note ? `: ${quoted(note)}.` : '.');

/** The decision in one or two sentences, from what the job holds once the command has run. */
function decisionLine(job: Job, event: Extract<TraceEvent, { kind: 'event' }>, round: number | null, sources: TraceSources): string {
  const { from, to, note } = event;
  if (to === 'needs-human') {
    const limit = job.waitingFor === 'budget' ? ' A spending limit decided.' : '';
    return `${from === 'approve' ? approvalLine(job).trim() + ' ' : ''}Stopped for a person: ${quoted(job.blockedReason ?? note ?? 'no reason recorded')}.${limit}`;
  }
  if (to === 'rejected') return `Rejected${noteSuffix(note)}`;
  if (to === 'merged') return `${from === 'approve' ? approvalLine(job).trim() + ' ' : ''}Merged${job.mergedBy ? ` (merged by ${traceQuote(job.mergedBy, 40)})` : ''}.`;
  if (from === 'needs-human') return `A person decided: moved to ${to}${noteSuffix(note)}`;
  if (from === 'intake') {
    if (to === 'decompose') return `Intake found it too big for one job and chose to split it${noteSuffix(note)}`;
    const plan = isPlain(job.plan) && Array.isArray(job.plan.stages) ? job.plan.stages.filter((s): s is string => typeof s === 'string') : [];
    return `Accepted as a ${traceQuote(job.type ?? 'task', 30)}, risk ${traceQuote(job.risk ?? 'unknown', 20)}${plan.length ? `; pipeline ${plan.join(' → ')}` : ''}. Reason: ${quoted(note ?? 'none given')}.`;
  }
  if (from === 'decompose') return `Split into tickets${noteSuffix(note)}`;
  if (from === 'design') return `Design written; moved to ${to}.`;
  const plan = sources.planReviewAhead ? ' A person must approve the plan before any code is written.' : ' No plan approval is needed.';
  if (from === 'spec') return to === 'grill' ? `Spec round ${round ?? '?'} written; sent to the spec check.` : `Spec round ${round ?? '?'} accepted; moved to ${to}.${plan}`;
  if (from === 'grill') {
    if (to === 'spec') return `The spec check of round ${round ?? '?'} sent the spec back for another round${noteSuffix(note)}`;
    return `The spec check of round ${round ?? '?'} passed; moved to ${to}.${plan}`;
  }
  if (from === 'acceptance') return `Acceptance tests written; moved to ${to}${noteSuffix(note)}`;
  if (from === 'gate') {
    if (to === 'design') return `The gate sent the job back to design${noteSuffix(note)}`;
    return `Gate ${gateLine(job)} Moved to ${to}.`;
  }
  if (from === 'review') return `Review round ${round ?? '?'}: ${verdictsLine(job, round)}. Moved to ${to}.`;
  if (from === 'approve') return `${approvalLine(job).trim()} Moved to ${to}${noteSuffix(note)}`.trim();
  return `Moved from ${from} to ${to}${noteSuffix(note)}`;
}

/** The stage files of the stage that ended, of those the job folder holds. */
function stageFiles(from: string, round: number | null, files: readonly string[]): string[] {
  const has = (name: string): boolean => files.includes(name);
  const wanted: string[] = [];
  if (from === 'intake') wanted.push('intake.md');
  if (from === 'design') wanted.push('design.md');
  if (from === 'spec') wanted.push('spec.md');
  if (from === 'grill' && round !== null) wanted.push(`grill-${round}.md`);
  if (from === 'gate' && round !== null) wanted.push(`build-${round}.md`, `gate-${round}.md`);
  if (from === 'review' && round !== null) wanted.push(...files.filter((f) => f.startsWith(`review-${round}-`) && f.endsWith('.md')).sort());
  if (from === 'approve') wanted.push('decision.md');
  if (from === 'needs-human') {
    const feedback = files.filter((f) => /^feedback-\d+\.md$/.test(f)).sort((a, b) => Number(a.slice(9, -3)) - Number(b.slice(9, -3)));
    wanted.push(...feedback.slice(-1));
  }
  return wanted.filter(has).slice(0, 8);
}

/** The sources an entry names: the ticket, the parent job, the brief's lessons and the stage's files. */
function sourcesLine(job: Job, files: readonly string[], lessons: readonly string[]): string {
  const parts: string[] = [];
  if (job.issue !== undefined && job.issue !== null && job.issue !== '') parts.push(`ticket ${ticketRef(job.issue)}`);
  if (typeof job.parent === 'string' && job.parent) parts.push(`parent job \`${codeText(job.parent, 80)}\``);
  if (lessons.length) parts.push(`lessons ${lessons.slice(0, 8).map((l) => traceQuote(l, 20)).join(', ')}${lessons.length > 8 ? ` and ${lessons.length - 8} more` : ''}`);
  if (files.length) parts.push(`files ${files.map((f) => `\`${f}\``).join(', ')}`);
  return parts.length ? parts.join('; ') : 'none recorded';
}

const cap = (text: string): string => (text.length > TRACE_ENTRY_MAX ? `${text.slice(0, TRACE_ENTRY_MAX - CUT.length).trimEnd()}${CUT}` : text);

/**
 * One stage event's entry for the job's ticket: a heading with the stage (and its round), then Who, Decision, Sources
 * and, once a record was published, Record. Free text (reasons, notes, summaries) is quoted with traceQuote. The whole
 * text has the local folders in `sources.roots` and any home folder blanked and is cut to TRACE_ENTRY_MAX; when the
 * secrets scan flags it, the entry keeps only the heading, Who and the file names, and says a part was withheld.
 *
 * Requires: `event` an 'event' traceEvent gave for `job`.
 * Ensures: text of at most TRACE_ENTRY_MAX characters that scanSecrets does not flag; withheld true exactly when the
 * full text was flagged.
 */
export function traceEntry(job: Job, event: Extract<TraceEvent, { kind: 'event' }>, sources: TraceSources): TraceEntry {
  const round = roundOf(job, event);
  const heading = `**Trace: ${event.from}${round !== null ? `, round ${round}` : ''}**`;
  const who = `Who: ${whoLine(job, event.from)}.`;
  const files = stageFiles(event.from, round, sources.files);
  const link = typeof job.record?.link === 'string' && job.record.link ? [`Record: ${job.record.link}`] : [];
  const clean = (lines: string[]): string => blankHomes(blankRoots(lines.join('\n'), [...sources.roots]));
  const full = cap(clean([heading, who, `Decision: ${decisionLine(job, event, round, sources)}`, `Sources: ${sourcesLine(job, files, sources.lessons)}.`, ...link]));
  if (!scanSecrets(full).length) return { text: full, withheld: false };
  const bare = cap(clean([heading, who, ...(files.length ? [`Files: ${files.map((f) => `\`${f}\``).join(', ')}.`] : []), WITHHELD]));
  return { text: scanSecrets(bare).length ? cap(`${heading}\n${WITHHELD}`) : bare, withheld: true };
}
