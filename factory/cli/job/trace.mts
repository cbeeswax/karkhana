// Part of the job program (factory/cli/job.mts): the trace on the ticket (#726): one short entry per stage event,
// built by traceEntry in core.mts and posted through comment(). report() calls it for every stage command but learned.
import {
  planReviewAhead,
  traceEntry,
  traceEvent,
  traceMode,
} from '../../lib/core.mts';
import { jobFiles } from '../../lib/env.mts';
import { isPlain } from '../../lib/core/values.mts';
import { cfg, say, tracker } from './session.mts';
import { comment, firstLine, localRoots } from './host-text.mts';
import { hasLessonSet, lessonsForJob } from './lesson-sets.mts';
import type { JobRecord } from './jobs.mts';

/** Can `job` get a trace entry at all: the trace is on, the job has a ticket, comments are on and the tracker is. */
const traced = (job: JobRecord): boolean => traceMode(cfg) !== 'off' && Boolean(job.issue) && Boolean(cfg.comments) && tracker.enabled;

/** The lesson ids of the job's lesson set (the ones its briefs list); none without a set or when it cannot be read. */
function lessonIds(job: JobRecord): string[] {
  if (!hasLessonSet(job)) return [];
  try {
    const read = lessonsForJob(job);
    const list: unknown[] = read.ok && Array.isArray(read.lessons) ? read.lessons : [];
    return list.map((l) => (isPlain(l) && typeof l.id === 'string' ? l.id : null)).filter((id): id is string => id !== null);
  } catch {
    return [];
  }
}

/**
 * Before the job is saved: decides whether this command ended a stage event (traceEvent, from job.traced and the
 * history) and keeps the new mark on the job, so a re-run posts nothing. Returns the step that posts the entry once the
 * job is saved, which does nothing for a job that cannot be traced or when no stage event ended. A job that cannot be
 * traced (no ticket, the trace, comments or the tracker off) gets no mark. Posting never throws: a tracker failure is said.
 */
export function traceStep(job: JobRecord): () => void {
  if (!traced(job)) return () => {};
  const event = traceEvent(job);
  job.traced = event.mark;
  if (event.kind === 'none') return () => {};
  return () => {
    try {
      const entry = traceEntry(job, event, { files: jobFiles(job.id), lessons: lessonIds(job), roots: localRoots(job.worktree), planReviewAhead: planReviewAhead(job, cfg) });
      comment(job, entry.text);
    } catch (e) {
      say(`Could not post the trace entry on the job's ticket: ${firstLine(e)}.`);
    }
  };
}
