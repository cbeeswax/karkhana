// Part of the job program (factory/cli/job.mts): the gate's re-route of a job whose diff the classification missed (#582).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LINE_BREAKERS,
  decideReroute,
  extendLessonSet,
  renderReroute,
} from '../../lib/core.mts';
import {
  errorCode,
  jobDir,
  loadLessons,
  saveJob,
  writeJobFile,
} from '../../lib/env.mts';
import { dig, isPlain } from '../../lib/core/values.mts';
import { cfg } from './session.mts';
import { isStoredReviewer } from './jobs.mts';
import { transition } from './transition.mts';
import { hasLessonSet, lessonsForJob, writeLessonSet } from './lesson-sets.mts';
import type { AddedReviewer, AddedSurface, RerouteAdded, SizeReason } from '../../lib/core/routing/index.mts';
import type { JobRecord } from './jobs.mts';

/** One entry of job.reroutes: what a passing gate added, and the lessons its new surfaces brought (or why they did not). */
interface RerouteEntry {
  round: number;
  at: string;
  gated: string | undefined;
  surfaces: { name: string; paths: string[] }[];
  reviewers: AddedReviewer[];
  size?: SizeReason;
  redesign?: string[];
  lessons?: string[];
  lessonsProblem?: string;
}

/**
 * Adds the surfaces and reviewers the diff touches but the job's classification missed, and the simplification reviewer a large
 * diff brings (decideReroute, add-only), records them in job.reroutes (with size when the size rule fired), and, for an entry
 * that added surfaces and a job with a lesson set, adds the lessons for the new surfaces (extendLessonSet) and saves job.json at once;
 * a problem is stored as the entry's lessonsProblem. Says what was added under "## Re-route" in the gate file. Returns what was added.
 * When decideReroute sets added.redesign, the entry records the surface names as redesign and the job is sent back to design (sendBackToDesign) before the lesson-set save, so any save that keeps the new surfaces keeps the return.
 */
export function applyReroute(job: JobRecord, file: string, files: string[]): RerouteAdded {
  const stats = job.lastGate?.stats;
  const lines = stats && typeof stats === 'object' ? stats.added + stats.removed : NaN;
  const d = decideReroute({ job, files, lines }, cfg);
  const { surfaces, reviewers, size, redesign } = d.added;
  const entry: RerouteEntry | null = surfaces.length || reviewers.length
    ? {
      round: job.round, at: new Date().toISOString(), gated: job.lastGate?.head, surfaces: surfaces.map((s) => ({ name: s.name, paths: s.paths.slice(0, 20) })), reviewers,
      ...(size && { size }), ...(redesign && { redesign: redesign.surfaces.map((s) => s.name) }),
    }
    : null;
  if (surfaces.length) job.surfaces = d.surfaces;
  if (entry) {
    const reroutes: unknown[] = Array.isArray(job.reroutes) ? job.reroutes : [];
    job.reroutes = reroutes;
    reroutes.push(entry);
  }
  if (reviewers.length) job.reviewers = d.reviewers.filter(isStoredReviewer);
  if (d.stages && isPlain(job.plan)) job.plan.stages = d.stages;
  const text = readFileSync(join(jobDir(job.id), file), 'utf8').trimEnd();
  writeJobFile(job, file, `${text}\n\n## Re-route\n\n${renderReroute(d.added)}`);
  if (redesign) sendBackToDesign(job, entry?.redesign ?? []);
  // An entry is made whenever surfaces were added.
  if (entry && surfaces.length && hasLessonSet(job)) {
    const problem = extendLessons(job, entry);
    if (problem) entry.lessonsProblem = problem;
  }
  return d.added;
}

/**
 * The gate's return to design: a human plan review made due whatever the config says, the design and spec check stages on the
 * plan, the spec round moved on when its spec check already ran, the gate's failure counters cleared, and the move to design.
 * The review round, verdicts and lastGate stay: no review was spent. In memory only; the caller saves.
 */
function sendBackToDesign(job: JobRecord, names: readonly string[]): void {
  job.planReview = true;
  job.planApproved = false;
  if (isPlain(job.plan)) {
    job.plan.design = true;
    job.plan.specCheck = job.plan.specCheck === true || Boolean(cfg.specReview);
  }
  if (existsSync(join(jobDir(job.id), 'grill-' + job.specRound + '.md'))) job.specRound += 1;
  job.gateFailures = 0;
  job.gateSignatures = [];
  transition(job, 'design', `re-route: ${names.join(', ')}`);
}

/**
 * Adds to the job's lesson set each lesson in the memory that applies to its grown surfaces, records their ids as the
 * re-route entry's lessons, and saves job.json at once, so the file and its digest are not left apart while the gate goes
 * on. Returns null, or why the set was not extended; never throws, so the gate always goes on.
 */
function extendLessons(job: JobRecord, entry: RerouteEntry): string | null {
  try {
    const read = lessonsForJob(job);
    if (!read.ok) return read.problem;
    let memory: unknown;
    try { memory = loadLessons(); } catch { return 'factory/memory/lessons.json cannot be read, so the job\'s lesson set was not extended.'; }
    if (!Array.isArray(memory)) return 'factory/memory/lessons.json is not a list of lessons, so the job\'s lesson set was not extended.';
    const set = extendLessonSet(read.lessons, memory, { type: job.type, surfaces: job.surfaces }, cfg);
    if (!set.added.length) return null;
    const unwritten = writeLessonSet(job, set);
    if (unwritten) return unwritten;
    entry.lessons = set.added;
    saveJob(job);
    return null;
  } catch (e) {
    return `The job's lesson set was not extended: ${errorCode(e)}.`;
  }
}

/** The ticket comment for a gate re-route: the return to design, the reviewers the touched surfaces brought, and the one a large diff brought. */
export function rerouteComment(job: JobRecord, { surfaces, reviewers, size, redesign }: RerouteAdded): string {
  const named = (list: readonly AddedSurface[]): string => list.map((s) => `${s.name} (${String(s.paths[0]).replace(LINE_BREAKERS, ' ')})`).join(', ');
  const touched = named(surfaces);
  const bySurface = reviewers.filter((r) => !size || r.name !== 'simplification').map((r) => r.name);
  const why = [
    ...(redesign ? [`the plan did not cover ${named(redesign.surfaces)}, so the job goes back to design and spec, and a human reviews the plan before it builds again`] : []),
    ...(bySurface.length ? [`the build touches ${touched}, so ${bySurface.join(', ')} now review it`] : []),
    ...(size ? [`the diff has ${size.lines} changed lines, so simplification now reviews it`] : []),
  ];
  const stages = dig(job.plan, 'stages') || [];
  return `${why.join(', and ')}, from round ${job.round}. Pipeline: ${(Array.isArray(stages) ? stages : []).join(' → ')}.`;
}
