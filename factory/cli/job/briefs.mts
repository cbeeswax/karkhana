// Part of the job program (factory/cli/job.mts): the briefs, and report: save a job, publish its record, rewrite its briefs and say what is next (#582).
import {
  BRIEF_ROLES,
  PROJECT_AGENT_FOLDERS,
  PROJECT_SKILL_FOLDERS,
  budgetHold,
  checkStats,
  decideBaseCharter,
  decideBaseCharterStart,
  guideAgentsFor,
  guideFront,
  isNewDecision,
  rateTestStrength,
  recentGateJobs,
  renderBriefs,
  skillsNamedInAgent,
} from '../../lib/core.mts';
import {
  ROOT,
  gitRaw,
  listJobs,
  saveJob,
  writeJobFile,
} from '../../lib/env.mts';
import { fileStat, readDirEntries, readTextFile, realPath } from '../../lib/job-files.mts';
import { cfg, isTerminal, say } from './session.mts';
import { nextHint } from './next.mts';
import { blockJob } from './transition.mts';
import { RECORDS, publishRecord } from './records.mts';
import { briefLessons, lessonsForJob } from './lesson-sets.mts';
import { traceStep } from './trace.mts';
import { guidelineRoles, hasAtlasFile, hasNotesFile, hasProfileFile, writeAtlasFile, writeNotesFile, writeProfileFile } from './context-files.mts';
import { earlierFor, scopeFor } from './spec-rounds.mts';
import { join, sep } from 'node:path';
import type { Job, ProjectGuide, ProjectGuides, TestStrength } from '../../lib/core/types.mts';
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

/** The largest skill or agent file the briefs read, in bytes: a larger one is not listed. */
const GUIDE_FILE_MAX = 1024 * 1024;

/** The text of `file` when its real path (links followed) is a regular file of at most GUIDE_FILE_MAX bytes inside `root`; else null. Never throws. */
function guideText(file: string, root: string): string | null {
  const real = realPath(file);
  if (real === null || !(real === root || real.startsWith(root + sep))) return null;
  const st = fileStat(real);
  if (!st.ok || !st.file || st.size > GUIDE_FILE_MAX) return null;
  const read = readTextFile(real);
  return read.ok ? read.text : null;
}

/**
 * The project's own skills and agents (#673), read in the main checkout (the worktree may lack uncommitted ones): each
 * `<name>/SKILL.md` under PROJECT_SKILL_FOLDERS and each `.md` file not starting with `factory-` under
 * PROJECT_AGENT_FOLDERS, with guideFront's name and description and the absolute path; a file whose real path leaves the
 * project root is not read. `named` holds, for each brief role and the approver, the skill names its factory agents'
 * `## Skills` sections mention (guideAgentsFor, skillsNamedInAgent). Nothing from the home folder or a plugin. Never throws:
 * a folder or file that cannot be read adds nothing.
 */
export function projectGuides(job: Job, root: string = ROOT): ProjectGuides {
  const top = realPath(root) ?? root;
  const found: ProjectGuide[] = [];
  const add = (kind: ProjectGuide['kind'], folder: string, file: string, fallback: string): void => {
    const text = guideText(file, top);
    if (text === null) return;
    const front = guideFront(text);
    found.push({ kind, name: front.name ?? fallback, description: front.description, path: file, folder });
  };
  for (const folder of PROJECT_SKILL_FOLDERS) {
    const dir = join(root, ...folder.split('/'));
    for (const e of readDirEntries(dir) ?? []) if (e.isDirectory() || e.isSymbolicLink()) add('skill', folder, join(dir, e.name, 'SKILL.md'), e.name);
  }
  for (const folder of PROJECT_AGENT_FOLDERS) {
    const dir = join(root, ...folder.split('/'));
    for (const e of readDirEntries(dir) ?? []) {
      if ((e.isFile() || e.isSymbolicLink()) && e.name.endsWith('.md') && !e.name.startsWith('factory-')) add('agent', folder, join(dir, e.name), e.name.replace(/(\.agent)?\.md$/, ''));
    }
  }
  const named: Record<string, string[]> = {};
  for (const role of [...BRIEF_ROLES, 'approver']) {
    named[role] = [...new Set(guideAgentsFor(role, job.reviewers).flatMap((agent) => skillsNamedInAgent(guideText(join(root, '.claude', 'agents', `${agent}.md`), top))))];
  }
  return { found, named };
}

/**
 * Writes the full brief.md and one brief-<role>.md per stage, while the job is not finished, from the job's lessons
 * (lessonsForJob). In stage grill from spec round 2 the full and grill briefs also carry scopeFor's spec scope. It
 * writes profile.md once (writeProfileFile), writes or removes atlas.md (writeAtlasFile), then notes.md (writeNotesFile), and
 * passes hasAtlasFile(job), hasNotesFile(job) and hasProfileFile(job) to the briefs, which then carry the "## Repo atlas",
 * "## Research notes" and "## Project profile" sections. A profile.md failure line goes before the atlas line. Returns
 * { problem, atlas, notes }: problem null, or the message saying why the job's lesson set cannot be read, in which case
 * atlas.md, notes.md and the brief files are left as they are; atlas writeAtlasFile's line or ''; notes writeNotesFile's
 * line or ''. The full, spec and builder briefs carry the project's test strength (testStrength), and every brief the
 * project's own skills and agents (projectGuides).
 */
export function writeBrief(job: JobRecord): { problem: string | null; atlas: string; notes: string } {
  if (isTerminal(job.stage)) return { problem: null, atlas: '', notes: '' };
  const read = lessonsForJob(job);
  if (!read.ok) return { problem: read.problem, atlas: '', notes: '' };
  const profile = writeProfileFile(job);
  const atlas = [profile, writeAtlasFile(job)].filter(Boolean).join(' ');
  const notes = writeNotesFile(job);
  const briefs = renderBriefs(job, briefLessons(read.lessons), cfg, baseCharter(job), earlierFor(job), scopeFor(job), hasAtlasFile(job), hasNotesFile(job), hasProfileFile(job), guidelineRoles(job), testStrength(), projectGuides(job));
  for (const [name, text] of Object.entries(briefs)) writeJobFile(job, name, text);
  return { problem: null, atlas, notes };
}

/**
 * Ends every stage command but learned: holds a job over its spending cap for a human, saves the job, publishes its
 * record at a new decision, posts the stage's trace entry on its ticket (traceStep, #726), rewrites its briefs and says
 * what is next.
 */
export function report(job: JobRecord, headline: string): void {
  // A job over its spending cap is not handed its next agent stage: it waits for a human (budgetHold).
  const hold = budgetHold(job, cfg);
  if (hold) { blockJob(job, hold.reason, 'budget'); headline += `\n${hold.reason}`; }
  // Whether this command ended a stage event is decided before the save, which keeps the mark; the entry is posted after.
  const trace = traceStep(job);
  saveJob(job);
  // A decision is saved before its record is published, so a failed publication can never undo or half-write it.
  const published = RECORDS.enabled && isNewDecision(job) ? `\n${publishRecord(job)}` : '';
  // After the record, so an entry at a decision can link the record just published.
  trace();
  const { problem, atlas, notes } = writeBrief(job);
  say(`${headline}${published}\n${problem ? `Briefs not rewritten. ${problem}\n` : ''}${atlas ? `${atlas}\n` : ''}${notes ? `${notes}\n` : ''}[${job.id}] stage=${job.stage} round=${job.round}\n${nextHint(job)}`);
}
