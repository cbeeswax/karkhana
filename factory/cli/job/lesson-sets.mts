// Part of the job program (factory/cli/job.mts): lesson sets: the lessons a job reads, fixed when it is planned (#280) (#582).
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  lessonSet,
  readLessonSet,
} from '../../lib/core.mts';
import {
  errorCode,
  jobDir,
  loadLessons,
  writeJobFile,
} from '../../lib/env.mts';
import { SELF, cfg, fail } from './session.mts';
import type { LessonSetFile } from '../../lib/core/memory/index.mts';
import type { JobRecord } from './jobs.mts';

// ------------------------------------------------ lesson sets: the lessons a job reads, fixed when it is planned (#280)

export const LESSON_SET_FILE = 'lessons.json';
export const hasLessonSet = (job: JobRecord) => job.lessonSet !== undefined && job.lessonSet !== null;

/** Why a job's lesson set cannot be read, and how to repair it. */
const unreadableSet = (id: string, reason: string): string => `Job ${id}'s lesson set, factory/jobs/${id}/${LESSON_SET_FILE}, cannot be read: ${reason}. Repair it: unless the job already waits on a person, run ${SELF} block ${id}; then run ${SELF} feedback ${id} "<why>" --to intake, which clears the set, and the next intake accept makes a new one.`;

/**
 * The lessons a job reads: `{ ok: true, lessons }` from its lesson set, or from the live memory for a job without one
 * (whose read error throws, as loadLessons does); `{ ok: false, problem }` when the set cannot be read. Never the live
 * memory in place of a set: a spec check would pass against a list its brief never showed.
 */
export function lessonsForJob(job: JobRecord): { ok: true; lessons: unknown } | { ok: false; problem: string } {
  if (!hasLessonSet(job)) return { ok: true, lessons: loadLessons() };
  const file = join(jobDir(job.id), LESSON_SET_FILE);
  let text: string | null = null;
  // A link or a directory reads as missing: job.mjs writes a plain file, and following a link could hang on a pipe.
  try { if (lstatSync(file).isFile()) text = readFileSync(file, 'utf8'); } catch { /* missing */ }
  const read = readLessonSet(text, job.lessonSet);
  return read.ok ? read : { ok: false, problem: unreadableSet(job.id, read.reason) };
}

/**
 * The lessons a brief lists: `lessons` when it is a list. The live memory may be anything its file holds; a brief from
 * one that is not a list throws, as reading it as a list did before this script was typed.
 */
export function briefLessons(lessons: unknown): readonly unknown[] {
  if (!Array.isArray(lessons)) throw new TypeError('factory/memory/lessons.json is not a list of lessons.');
  return lessons;
}

/** The job's lesson set made from the memory now, for `facts` (type and surfaces). Fails when the memory cannot be read. */
export function freezeLessons(facts: unknown): LessonSetFile {
  let lessons: unknown;
  // A parse error names no path; any other read error's message does, so only its code is printed.
  try { lessons = loadLessons(); } catch (e) { fail(`factory/memory/lessons.json cannot be read, so the job's lesson set cannot be made: ${e instanceof SyntaxError ? e.message : errorCode(e)}`); }
  if (!Array.isArray(lessons)) fail('factory/memory/lessons.json is not a list of lessons, so the job\'s lesson set cannot be made.');
  return lessonSet(lessons, facts, cfg);
}

/** Writes lessons.json and records its digest in job.lessonSet (job.json is the caller's to save). Returns null, or why it could not. */
export function writeLessonSet(job: JobRecord, set: LessonSetFile): string | null {
  try { writeJobFile(job, LESSON_SET_FILE, set.text); } catch (e) { return `Could not write ${LESSON_SET_FILE} in factory/jobs/${job.id}: ${errorCode(e)}.`; }
  job.lessonSet = { at: new Date().toISOString(), count: set.count, sha256: set.sha256 };
  return null;
}
