// Part of the job program (factory/cli/job.mts): the corrections, learn and learned commands (#582).
import {
  archiveLessons,
  correctionScope,
  findCorrections,
  jobAddedLines,
  lessonsToRefresh,
  pullFeedback,
  renderPullFeedback,
  retroBatch,
  reviewCommentScope,
} from '../../lib/core.mts';
import {
  errorCode,
  gitRaw,
  gitTry,
  loadLessons,
  saveJob,
  writeJobFile,
} from '../../lib/env.mts';
import { attempt } from '../../lib/hosts.mts';
import { dig } from '../../lib/core/values.mts';
import { cfg, codeHost, fail, say } from './session.mts';
import { asJob, listJobs, loadJob } from './jobs.mts';
import { firstLine } from './host-text.mts';
import { retroHandoff } from './next.mts';
import { recordMistake } from './transition.mts';
import { briefLessons } from './lesson-sets.mts';
import { fileLessonTickets, saveMemory, updateLessonTicket } from './lesson-tickets.mts';
import type { Attempt, HostFeedback } from '../../lib/hosts.mts';
import type { Correction, PullFeedback } from '../../lib/core/corrections.mts';
import type { Args, FlagValue } from './args.mts';
import type { JobRecord, ListedJob } from './jobs.mts';

/** `/factory learn`: the retro hand-off over the oldest jobs waiting to be learned, below the batch size too. Writes nothing. */
// The base branch's commits as the correction scan reads them: sha, committer time, subject, Factory-Job trailers.
const CORRECTION_LOG = '%H%x1f%cI%x1f%s%x1f%(trailers:key=Factory-Job,valueonly,unfold,separator=%x2c)%x1e';

/**
 * Human corrections (#469): for each merged job still inside learning.correctionWindowDays of its merge, reads the
 * base branch's commits after the merge that touch the job's files (at most 200 per job), and records each commit
 * findCorrections calls a correction once: on job.corrections, as a human-correction mistake, and by setting the job's
 * learn to pending, which sends it back to the retro. Reads git only; a job git cannot read is skipped. Returns
 * [{ id, fresh }], the jobs with new corrections.
 */
function scanCorrections(jobs: readonly ListedJob[], now: string = new Date().toISOString()): { id: string; fresh: Correction[] }[] {
  const found: { id: string; fresh: Correction[] }[] = [];
  const shown = new Map<string, string | null>();
  const showDiff = (sha: string): string | null | undefined => {
    if (!shown.has(sha)) { const r = gitRaw(['show', '--no-color', '--no-ext-diff', '--no-renames', '--format=', '-U0', sha]); shown.set(sha, r.ok ? r.out : null); }
    return shown.get(sha);
  };
  for (const job of jobs) {
    const scope = correctionScope(job, now, cfg);
    if (!scope.open || !job.baseRef) continue;
    const d = gitRaw(['diff', '--no-color', '--no-ext-diff', '--no-renames', '-U0', `${job.lastGate?.base}...${job.lastGate?.head}`]);
    if (!d.ok) continue;
    const added = jobAddedLines(d.out);
    const paths = Object.keys(added);
    if (!paths.length) continue;
    const log = gitTry(['log', '--no-merges', '-n', '200', `--since=${scope.since}`, `--until=${scope.until}`, `--format=${CORRECTION_LOG}`, job.baseRef, '--', ...paths.map((p) => `:(literal)${p}`)]);
    if (!log.ok) continue;
    const commits = log.out.split('\x1e').map((rec) => rec.replace(/^\s+/, '')).filter(Boolean).reverse().map((rec) => {
      const [sha = '', at, subject, trailer] = rec.split('\x1f');
      const factoryJob = (trailer ?? '').trim() || null;
      return { sha, at, subject, factoryJob, diff: factoryJob ? null : showDiff(sha) };
    });
    const { corrections } = findCorrections(added, commits);
    const seen = new Set((Array.isArray(job.corrections) ? job.corrections : []).map((c: unknown) => dig(c, 'sha')));
    const fresh = corrections.filter((c) => !seen.has(c.sha));
    if (!fresh.length) continue;
    job.corrections = [...(Array.isArray(job.corrections) ? job.corrections : []), ...fresh];
    for (const c of fresh) recordMistake(asJob(job), 'build', 'human-correction', `${c.sha.slice(0, 12)} changed ${c.lines} line(s) this job added, in ${c.files.join(', ')}`);
    job.learn = 'pending';
    saveJob(job);
    found.push({ id: job.id, fresh });
  }
  return found;
}

/** The report line for scanCorrections' result: one line per job with new corrections, or that none were found. */
function correctionLines(found: readonly { id: string; fresh: readonly Correction[] }[]): string {
  if (!found.length) return 'No new human corrections of merged jobs.';
  return found.map(({ id, fresh }) => `Job ${id}: ${fresh.length} human correction(s) recorded (${fresh.map((c) => c.sha.slice(0, 12)).join(', ')}); it goes back to the retro.`).join('\n');
}

/**
 * What people said on factory pull requests (#502): for each merged or rejected job inside
 * learning.correctionWindowDays of its end (reviewCommentScope), reads its pull request's comments, reviews and line
 * comments from the code host, keeps people's feedback (pullFeedback), and records each piece not seen before once: on
 * job.reviewComments ({ id, kind, at }), as a human-review-comment mistake, in pr-comments.md in the job folder (all of
 * it, rewritten), and by setting the job's learn to pending, which sends it back to the retro. A host that cannot read
 * comments, or a read that fails, skips the job. Returns [{ id, fresh }], the jobs with new feedback.
 */
function scanReviewComments(jobs: readonly ListedJob[], now: string = new Date().toISOString()): { id: string; fresh: PullFeedback[] }[] {
  const found: { id: string; fresh: PullFeedback[] }[] = [];
  if (!codeHost.enabled || typeof codeHost.pullFeedback !== 'function') return found;
  for (const job of jobs) {
    if (!reviewCommentScope(job, now, cfg).open) continue;
    let read: Attempt<HostFeedback>;
    try { read = attempt(() => codeHost.pullFeedback(job.pr?.number)); } catch { continue; } // output it cannot parse
    if (!read.ok) continue;
    const all = pullFeedback(read.value, cfg);
    const seen = new Set((Array.isArray(job.reviewComments) ? job.reviewComments : []).map((c: unknown) => dig(c, 'id')));
    const fresh = all.filter((c) => !seen.has(c.id));
    if (!fresh.length) continue;
    job.reviewComments = [...(Array.isArray(job.reviewComments) ? job.reviewComments : []), ...fresh.map(({ id, kind, at }) => ({ id, kind, at }))];
    writeJobFile(job, 'pr-comments.md', renderPullFeedback(all));
    for (const c of fresh) recordMistake(asJob(job), 'review', 'human-review-comment', `${c.kind}${c.path ? ` on ${c.path}` : ''}: ${c.text.replace(/\s+/g, ' ').slice(0, 120)}`);
    job.learn = 'pending';
    saveJob(job);
    found.push({ id: job.id, fresh });
  }
  return found;
}

/** The report line for scanReviewComments' result, or '' when there is nothing new. */
function reviewCommentLines(found: readonly { id: string; fresh: readonly unknown[] }[]): string {
  return found.map(({ id, fresh }) => `Job ${id}: ${fresh.length} pull request comment(s) from people recorded in pr-comments.md; it goes back to the retro.`).join('\n');
}

export const correctionsCommand: (args: Args) => void = ({ _ }) => {
  if (_.length) fail('Usage: corrections');
  const jobs = listJobs();
  const comments = reviewCommentLines(scanReviewComments(jobs));
  say([correctionLines(scanCorrections(jobs)), comments].filter(Boolean).join('\n'));
};

export const learnCommand: (args: Args) => void = ({ _ }) => {
  if (_.length) fail('Usage: learn');
  const jobs = listJobs();
  // Corrections first, so a job a person corrected since its merge is in this retro batch.
  const found = scanCorrections(jobs);
  const comments = reviewCommentLines(scanReviewComments(jobs));
  const { ids } = retroBatch(jobs, cfg, true);
  say(`${found.length ? `${correctionLines(found)}\n` : ''}${comments ? `${comments}\n` : ''}${ids.length ? retroHandoff(ids, jobs) : 'Nothing waiting to be learned.'}`);
};

const LEARNED_USAGE = 'Usage: learned <job> [<job> ...]  |  learned --pending';

/** The jobs `learned` marks: the ones named, each once, or with --pending the batch `learn` offers. Refuses all or none. */
function jobsToMarkLearned(_: readonly string[], flags: Record<string, FlagValue>, jobs: readonly ListedJob[]): JobRecord[] {
  if (Object.hasOwn(flags, 'pending')) {
    if (_.length || flags.pending !== true) fail(LEARNED_USAGE);
    const { ids } = retroBatch(jobs, cfg, true);
    if (!ids.length) fail('Nothing waiting to be learned.');
    // retroBatch picks its ids from these jobs.
    return ids.flatMap((id) => jobs.filter((j) => j.id === id).slice(0, 1)).map(asJob);
  }
  if (!_.length) fail(LEARNED_USAGE);
  // loadJob returns the listed record itself, so a job named twice (by id or by issue number) is one entry here.
  const named = [...new Set(_.map((ref) => loadJob(ref, jobs)))];
  const notPending = named.filter((j) => j.learn !== 'pending');
  if (notPending.length) fail(notPending.map((j) => `Job ${j.id} has nothing waiting to be learned (learn=${j.learn}).`).join('\n'));
  return named;
}

// The jobs are saved before the memory is read and the archive saved, so a broken memory never blocks marking them
// learned; a failed save of the archive is one line and keeps exit 0, since a retry of learned is refused.
export const learnedCommand: (args: Args) => void = ({ _, flags }) => {
  // Read before the arguments, so an unreadable job list is reported even for a usage error.
  const jobs = listJobs();
  const learned = jobsToMarkLearned(_, flags, jobs);
  for (const job of learned) {
    job.learn = 'done';
    saveJob(job);
  }
  const ids = learned.map((j) => j.id);
  say(`Recorded: the factory has learned from ${ids.join(', ')}. Commit factory/memory and factory/LESSONS.md so the lessons are shared.`);
  // The jobs are saved: a broken memory only means no lesson tickets are filed this time.
  let lessons: unknown;
  try {
    lessons = loadLessons();
  } catch (e) {
    return say(`Could not read factory/memory/lessons.json, so no lesson tickets were filed: ${firstLine(e)}.`);
  }
  const retired = archiveLessons(lessons, jobs, cfg);
  if (retired.archived.length) {
    const names = retired.archived.map((a) => a.id).join(', ');
    lessons = retired.lessons;
    try {
      saveMemory(briefLessons(lessons));
      say(`Archived ${retired.archived.length} lesson(s) no job sighted in the last ${retired.after} finished jobs they apply to: ${names}. They stay in factory/memory/lessons.json and leave the briefs of jobs planned from now on; a sighting or lesson unarchive <id> brings one back.`);
    } catch (e) {
      say(`Could not save factory/memory/lessons.json and factory/LESSONS.md after archiving ${names}: ${errorCode(e)}. Run node factory/bin/job.mjs lesson list to see what was saved; the next learned archives any that were not.`);
    }
  }
  // Lesson commands for these jobs edited no ticket, so each one sighted in them is re-written once here.
  for (const lesson of lessonsToRefresh(lessons, ids, cfg)) updateLessonTicket(lesson);
  fileLessonTickets(briefLessons(lessons));
};
