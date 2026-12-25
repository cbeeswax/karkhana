// Part of the job program (factory/cli/job.mts): the briefs, and report: save a job, publish its record, rewrite its briefs and say what is next (#582).
import {
  budgetHold,
  checkStats,
  decideBaseCharter,
  decideBaseCharterStart,
  isNewDecision,
  rateTestStrength,
  recentGateJobs,
  renderBriefs,
} from '../../lib/core.mts';
import {
  gitRaw,
  listJobs,
  saveJob,
  writeJobFile,
} from '../../lib/env.mts';
import { cfg, isTerminal, say } from './session.mts';
import { nextHint } from './next.mts';
import { blockJob } from './transition.mts';
import { RECORDS, publishRecord } from './records.mts';
import { briefLessons, lessonsForJob } from './lesson-sets.mts';
import { guidelineRoles, hasAtlasFile, hasNotesFile, hasProfileFile, writeAtlasFile, writeNotesFile, writeProfileFile } from './context-files.mts';
import { earlierFor, scopeFor } from './spec-rounds.mts';
import type { Job, TestStrength } from '../../lib/core/types.mts';
import type { JobRecord } from './jobs.mts';

/** The product charter files on the base branch, read in the main checkout; null when the base cannot be listed. */
export function baseCharter(job: Job): string[] | null {
  const start = decideBaseCharterStart(job, cfg);
  return start.kind === 'known' ? start.files : decideBaseCharter(gitRaw(['ls-tree', '-r', '-z', '--full-tree', '--name-only', start.ref]), cfg);
}

/**
 * The project's test strength now (#674): rateTestStrength over checkStats of the recent jobs' gate records and the
 * config, reading every job.json unless `jobs` is given. Null when the job list cannot be read, so a brief or status
 * shows no rating rather than a wrong one.
 */
export function testStrength(jobs?: readonly unknown[]): TestStrength | null {
  try {
    return rateTestStrength(checkStats(recentGateJobs(jobs ?? listJobs())), cfg);
  } catch {
    return null;
  }
}

/**
 * Writes the full brief.md and one brief-<role>.md per stage, while the job is not finished, from the job's lessons
 * (lessonsForJob). In stage grill from spec round 2 the full and grill briefs also carry scopeFor's spec scope. It
 * writes profile.md once (writeProfileFile), writes or removes atlas.md (writeAtlasFile), then notes.md (writeNotesFile), and
 * passes hasAtlasFile(job), hasNotesFile(job) and hasProfileFile(job) to the briefs, which then carry the "## Repo atlas",
 * "## Research notes" and "## Project profile" sections. A profile.md failure line goes before the atlas line. Returns
 * { problem, atlas, notes }: problem null, or the message saying why the job's lesson set cannot be read, in which case
 * atlas.md, notes.md and the brief files are left as they are; atlas writeAtlasFile's line or ''; notes writeNotesFile's
 * line or ''. The full, spec and builder briefs carry the project's test strength (testStrength).
 */
export function writeBrief(job: JobRecord): { problem: string | null; atlas: string; notes: string } {
  if (isTerminal(job.stage)) return { problem: null, atlas: '', notes: '' };
  const read = lessonsForJob(job);
  if (!read.ok) return { problem: read.problem, atlas: '', notes: '' };
  const profile = writeProfileFile(job);
  const atlas = [profile, writeAtlasFile(job)].filter(Boolean).join(' ');
  const notes = writeNotesFile(job);
  const briefs = renderBriefs(job, briefLessons(read.lessons), cfg, baseCharter(job), earlierFor(job), scopeFor(job), hasAtlasFile(job), hasNotesFile(job), hasProfileFile(job), guidelineRoles(job), testStrength());
  for (const [name, text] of Object.entries(briefs)) writeJobFile(job, name, text);
  return { problem: null, atlas, notes };
}

export function report(job: JobRecord, headline: string): void {
  // A job over its spending cap is not handed its next agent stage: it waits for a human (budgetHold).
  const hold = budgetHold(job, cfg);
  if (hold) { blockJob(job, hold.reason, 'budget'); headline += `\n${hold.reason}`; }
  saveJob(job);
  // A decision is saved before its record is published, so a failed publication can never undo or half-write it.
  const published = RECORDS.enabled && isNewDecision(job) ? `\n${publishRecord(job)}` : '';
  const { problem, atlas, notes } = writeBrief(job);
  say(`${headline}${published}\n${problem ? `Briefs not rewritten. ${problem}\n` : ''}${atlas ? `${atlas}\n` : ''}${notes ? `${notes}\n` : ''}[${job.id}] stage=${job.stage} round=${job.round}\n${nextHint(job)}`);
}
