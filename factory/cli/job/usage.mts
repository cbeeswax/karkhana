// Part of the job program (factory/cli/job.mts): the usage command and the spend report status and stats print (#582).
// What the command decides is a pure function in factory/lib/core/commands/usage.mts (#588), in phases: it gathers
// the facts each phase names, calls it, and applies the last one. The spend lines are made there too.
import { statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  decideUsageLegacy,
  decideUsageRead,
  decideUsageRecords,
  decideUsageSlice,
  decideUsageStart,
  explainSpend,
  sessionsToSweep,
  transcriptNeedsReading,
  unrecordedLine,
  unrecordedRecords,
  unrecordedRuns,
  unrecordedTotals,
  spendVerdictLines,
  usageReportLines,
} from '../../lib/core.mts';
import {
  ROOT,
  jobDir,
  saveJob,
  savedJobIds,
} from '../../lib/env.mts';
import {
  jobFileSize,
  readTextFile,
  regularFileBytes,
} from '../../lib/job-files.mts';
import { harnessSession, sessionTranscriptFiles } from '../../lib/adapters.mts';
import { dig } from '../../lib/core/values.mts';
import { flagText } from './args.mts';
import { cfg, fail, say } from './session.mts';
import { listJobs, loadJob } from './jobs.mts';
import type { Job } from '../../lib/core/types.mts';
import type { SessionTranscript, SpendReport, SpendRules, SpendVerdict, UnrecordedRun, UnrecordedTotals } from '../../lib/core/spend/index.mts';
import type { Args } from './args.mts';
import type { JobRecord, ListedJob } from './jobs.mts';

// The name of each folder above `file`, resolved, nearest first and the root last: basename/dirname, so either
// separator works on Windows.
function folderNames(file: string): string[] {
  const out: string[] = [];
  for (let dir = dirname(resolve(file)); ; dir = dirname(dir)) {
    out.push(basename(dir));
    if (dirname(dir) === dir) return out;
  }
}

// The bytes of the job's brief file `name`, or null for no name (as the decision gives it) or a file that is not there.
const briefBytesOf = (job: JobRecord, name: string | null): Buffer | null => (name ? regularFileBytes(join(jobDir(job.id), name)) : null);

// Records what an agent run, or the orchestrator's own session, spent. With --transcript, only the
// messages after the newest record of the same transcript are counted, so nothing is charged twice.
// The path is never stored or printed to stdout: it holds the user's home folder name.
// --agent, --cli and --cli-version name who ran it; resolveRunIdentity in core.mts decides what is stored.
export const usageCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  const transcript = flagText(flags.transcript) ?? '';
  const start = decideUsageStart({
    flags: { stage: flags.stage, transcript: flags.transcript, tokens: flags.tokens, model: flags.model, ms: flags.ms, agent: flags.agent, cli: flags.cli, cliVersion: flags['cli-version'] },
    transcriptName: basename(transcript),
    transcriptFolders: folderNames(transcript),
  });
  if (start.kind === 'refuse') fail(start.message);
  const now = new Date().toISOString();
  if (start.kind === 'legacy') {
    const done = decideUsageLegacy(start, { briefBytes: briefBytesOf(job, start.brief), now });
    for (const w of done.warnings) say(w);
    job.usage.push(...done.records);
    saveJob(job);
    return say(done.message);
  }
  const read = decideUsageRead(start, readTextFile(start.path));
  if (read.kind === 'refuse') fail(read.message);
  for (const w of read.warnings) say(w);
  const slice = decideUsageSlice(start, read, { jobs: listJobs() });
  if (slice.kind === 'refuse') fail(slice.message);
  for (const w of slice.warnings) say(w);
  if (slice.kind === 'nothing') return say(slice.message);
  // The meta file is read only for a subagent, the one case the decision names one.
  const metaBytes = slice.meta ? regularFileBytes(join(dirname(start.path), slice.meta.name), slice.meta.maxBytes) : null;
  const done = decideUsageRecords(start, read, slice, { metaText: metaBytes ? metaBytes.toString('utf8') : null, briefBytes: briefBytesOf(job, slice.brief), root: ROOT, now });
  for (const w of done.warnings) say(w);
  job.usage.push(...done.records);
  saveJob(job);
  say(done.message);
};

// One job's spend, as `status` prints it: lines with nothing to show are left out.
export const usageLines = (job: ListedJob): string[] => usageReportLines(job, cfg.pricing);

// A job id that names one directory under factory/jobs, and nothing above or beside it.
const JOB_DIR_NAME = /^[A-Za-z0-9._-]+$/;

// The size in bytes of each job's brief.md, null when it is missing or not a regular file; by job id, as own keys.
function briefBytes(jobs: readonly Job[]): Record<string, number | null> {
  const ids = jobs.map((j) => j?.id).filter((id): id is string => typeof id === 'string' && JOB_DIR_NAME.test(id) && id !== '.' && id !== '..');
  return Object.fromEntries(ids.map((id) => [id, jobFileSize(id, 'brief.md')]));
}

// The one overspend report status and stats both read.
export const spendReport = (jobs: readonly Job[]): SpendReport => explainSpend(jobs, cfg.pricing, { briefBytes: briefBytes(jobs) });

// One job's overspend verdict, as `status` prints it under its usage; `rules` are those of the report it came from.
export const spendLines = (verdict: SpendVerdict | null | undefined, rules: SpendRules): string[] => spendVerdictLines(verdict, rules);

// ---------------------------------------------------------------- unrecorded runs (#650)

// A transcript's file name and folders give its key as `usage --transcript` reads them: agent-<id>.jsonl is a subagent.
const AGENT_FILE = /^agent-([A-Za-z0-9_-]{1,128})\.jsonl$/;

// Reads the transcripts of `sessions` that may hold unrecorded messages, with the harness that found each; a file
// that cannot be read, or that a record already covers by its time, is left out.
function readSessions(jobs: readonly Job[], sessions: readonly string[]): Array<{ cli: string; transcript: SessionTranscript }> {
  const out: Array<{ cli: string; transcript: SessionTranscript }> = [];
  for (const session of sessions) {
    for (const { cli, file } of sessionTranscriptFiles(session, process.env)) {
      const agent = AGENT_FILE.exec(basename(file))?.[1] ?? null;
      let modifiedAt: string;
      try { modifiedAt = statSync(file).mtime.toISOString(); } catch { continue; }
      if (!transcriptNeedsReading(jobs, session, agent, modifiedAt)) continue;
      const read = readTextFile(file);
      if (!read.ok) continue;
      const meta = agent === null ? null : regularFileBytes(join(dirname(file), `agent-${agent}.meta.json`), 65536);
      let agentType: unknown;
      try { agentType = meta ? dig(JSON.parse(meta.toString('utf8')), 'agentType') : undefined; } catch { agentType = undefined; }
      out.push({ cli, transcript: { session, agent, agentType, lines: read.text.split(/\r?\n/) } });
    }
  }
  return out;
}

// The unrecorded runs in the sessions of job `id` (or of every job when id is null), with the harness of each.
function findUnrecorded(jobs: readonly Job[], id: string | null): Array<{ cli: string; run: UnrecordedRun }> {
  const current = harnessSession(process.env);
  const ids = id === null ? jobs.map((j) => j.id).filter((j): j is string => typeof j === 'string') : [id];
  const sessions = [...new Set(ids.flatMap((j) => sessionsToSweep(jobs, j, id === null ? null : current?.session ?? null)))];
  const read = readSessions(jobs, sessions);
  const runs = unrecordedRuns({ jobs, current: id !== null && current ? { session: current.session, job: id } : null, transcripts: read.map((r) => r.transcript) });
  // unrecordedRuns keeps the order of the transcripts it read, leaving some out; match each run back to its harness.
  return runs.map((run) => ({ cli: read.find((r) => r.transcript.session === run.session && r.transcript.agent === run.agent)?.cli ?? 'unknown', run }));
}

/**
 * After a command saved jobs, records for each the runs of its sessions that no record holds yet (unrecordedRuns):
 * a killed agent, the orchestrator's messages after its last record, a session that ended before recording.
 * Idempotent by message id. Never fails the command: recording is advisory, so an error only skips it.
 */
export function recordUnrecorded(): void {
  for (const id of [...savedJobIds]) {
    try {
      const job = loadJob(id);
      if (!Array.isArray(job.usage)) continue;
      const found = findUnrecorded(listJobs(), job.id).filter((f) => f.run.job === job.id);
      if (!found.length) continue;
      const now = new Date().toISOString();
      for (const { cli, run } of found) job.usage.push(...unrecordedRecords(run, { cli, root: ROOT, now }));
      saveJob(job);
      const tokens = found.reduce((n, f) => n + f.run.tokens, 0);
      process.stderr.write(`Recorded ${tokens} tokens of ${found.length} unrecorded run${found.length === 1 ? '' : 's'} for ${job.id} (${[...new Set(found.map((f) => f.run.stage))].join(', ')}).\n`);
    } catch { /* recording never blocks a job */ }
  }
}

// The line status prints for job `id` when its sessions hold unrecorded tokens; nothing when none do or on error.
export function unrecordedLines(jobs: readonly Job[], id: string): string[] {
  try {
    const line = unrecordedLine(findUnrecorded(jobs, id).map((f) => f.run), id);
    return line === null ? [] : [line];
  } catch { return []; }
}

// The unrecorded tokens in the sessions of every job, as stats reports them; null on error.
export function unrecordedStats(jobs: readonly Job[]): UnrecordedTotals | null {
  try { return unrecordedTotals(findUnrecorded(jobs, null).map((f) => f.run)); } catch { return null; }
}
