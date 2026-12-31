// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: lesson sets and the retire rule.
import type { Job } from '../../factory/lib/core/types.mts';
import type { CorrectionTestFixture } from '../fixture.mts';
import {
  archiveLessons,
  decideLearnedMemory,
  decideLesson,
  decideTicketFiling,
  lessonSet,
  markSeen,
  promotionOf,
  waitingTicket,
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

/**
 * A correction's test draft (#696): the retro's lesson command on a job a person corrected, then that job's `learned`.
 * True when the lesson is due a ticket from that learned and the ticket names every corrected commit by hash and path,
 * and none of `forbidden` (a person's words, a local path); a refused command or a lesson left to more sightings is false.
 */
export function correctionTestFiled(fx: CorrectionTestFixture, now: string): boolean {
  const { action, id, flags, memory, job, forbidden = [] } = fx;
  const d = decideLesson(action, id, flags, { lessons: memory, job, trackerEnabled: true, cfg: BENCH_CONFIG, now });
  if (d.kind !== 'apply' || !d.save) return false;
  const learned = decideLearnedMemory({ ok: true, memory: d.save }, { jobs: [{ ...job, learn: 'done' }], ids: [job.id], cfg: BENCH_CONFIG, now });
  if (learned.kind !== 'memory' || !Array.isArray(learned.file)) return false;
  const filing = decideTicketFiling(learned.file, { trackerEnabled: true, cfg: BENCH_CONFIG });
  const due = filing.kind === 'by-origin' && filing.withOrigin.kind === 'file' ? filing.withOrigin.due : [];
  return due.some((lesson) => {
    const fix = promotionOf(lesson, BENCH_CONFIG)?.correction;
    if (!fix) return false;
    const { title, body } = waitingTicket(lesson, BENCH_CONFIG, (s) => String(s));
    return fix.commits.every((c) => body.includes(c.sha) && c.files.every((f) => body.includes(`\`${f}\``))) && forbidden.every((w) => !body.includes(w) && !title.includes(w));
  });
}
