// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: lesson sets and the retire rule.
import type { Job } from '../../factory/lib/core/types.mts';
import {
  archiveLessons,
  lessonSet,
  markSeen,
} from '../../factory/lib/core.mts';
import { BENCH_CONFIG, isPlainObject } from './config.mts';
import { briefFor } from './brief.mts';

/** The lessons of a lesson set's text, as lessonSet writes them; none when the text holds no list. */
export function lessonsIn(text: string): unknown[] {
  const parsed: unknown = JSON.parse(text);
  return isPlainObject(parsed) && Array.isArray(parsed.lessons) ? parsed.lessons : [];
}

/** What lessonRetirement measures: the lessons, how many were archived, how many of those the next brief shows, and whether a sighting restores one. */
export interface LessonRetirement {
  lessons: number;
  archived: number;
  inBrief: number;
  restored: boolean;
}

/** The retire rule over a memory and a job list, the spec brief of a job planned afterwards, and whether sighting the first archived lesson puts it back in the next set. */
export function lessonRetirement(lessons: readonly unknown[], jobs: readonly unknown[], job: Job, now: string): LessonRetirement {
  const { lessons: kept, archived } = archiveLessons(lessons, jobs, BENCH_CONFIG, now);
  const after: readonly unknown[] = Array.isArray(kept) ? kept : [];
  const setOf = (memory: unknown): unknown[] => lessonsIn(lessonSet(memory, job, BENCH_CONFIG).text);
  const brief = briefFor(job, setOf(after), 'spec');
  const first = archived[0]?.id ?? null;
  const restored = first !== null && setOf(markSeen(after, first, undefined, now, BENCH_CONFIG).lessons).some((l) => isPlainObject(l) && l.id === first);
  return { lessons: lessons.length, archived: archived.length, inBrief: archived.filter(({ id }) => brief.includes(`[${id}]`)).length, restored };
}
