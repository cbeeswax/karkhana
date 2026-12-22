// Part of the job program (factory/cli/job.mts): the queue command and the ticket commands it acts on (#582).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  budgetHold,
  compareTicketIds,
  countsAsRunning,
  currentPick,
  instanceBudget,
  instanceStop,
  jobFiles as filesJobNames,
  lessonsToFile,
  localSplitStatus,
  parseDependencies,
  parseTrackerCommand,
  pathsIn,
  planStarts,
  plannerChoice,
  promotionTicket,
  readRunnerState,
  renderBriefs,
  renderNextStep,
  retroBatch,
  runnerLockState,
  sloppyTally,
  stalledJobs,
  trustedComment,
} from '../../lib/core.mts';
import {
  alive,
  jobDir,
  loadLessons,
  readRunnerLock,
  readRunnerStateText,
  saveJob,
} from '../../lib/env.mts';
import { attempt } from '../../lib/hosts.mts';
import { dig, timeOf } from '../../lib/core/values.mts';
import { LABEL_RUNNING, SELF, cfg, isTerminal, quietly, say, tracker } from './session.mts';
import { asJob, isJobRecord, listJobs, loadJob } from './jobs.mts';
import { NEXT_CTX, nextHint, retroHandoff, stepOf } from './next.mts';
import { blockJob } from './transition.mts';
import { writeBrief } from './briefs.mts';
import { plannerQueue } from './planner.mts';
import type { PendingIssue, ReadyTicket, TicketId } from '../../lib/core/tickets.mts';
import type { Args } from './args.mts';
import type { JobRecord } from './jobs.mts';

// ---------------------------------------------------------------- commands

/** An issue as queue lists it: its id and title as the tracker gave them. */
interface QueueIssue {
  number: TicketId;
  title: unknown;
}

/** Does a listed ticket have an id a ticket can have (a number or a string)? */
const hasTicketId = <T extends { id: unknown }>(t: T): t is T & { id: TicketId } => typeof t.id === 'number' || typeof t.id === 'string';

/** A ticket's labels as the tracker gave them, as a list: what is not a list holds none. */
const labelsOf = (labels: unknown): unknown[] => (Array.isArray(labels) ? labels : []);

/** What readTracker did for a trusted ticket comment. */
interface TrackerAction {
  job: string;
  by: unknown;
  action: string;
  ok: boolean;
  result: string | undefined;
}

/**
 * A trusted human answered a waiting job, or vetoed a running pick, in a ticket comment: act on it. With `veto`, only a
 * reject is acted on, read from every comment after the job's first own comment; other commands are left unmarked.
 */
function readTracker(job: JobRecord, veto = false): TrackerAction | null {
  const issue = job.issue;
  if (issue === null || issue === undefined) return null;
  const r = attempt(() => tracker.comments(issue));
  if (!r.ok) return null;
  const comments = r.value;
  const startsWith = (body: unknown, head: string): boolean => typeof body === 'string' && body.startsWith(head);
  // Only what was said after the factory last spoke on the ticket (for a veto, after its first comment for this job, so
  // a reject between two steps is not hidden). Going by position avoids trusting this machine's clock to agree with the tracker's.
  const own = veto ? comments.findIndex((c) => startsWith(c.body, `**Factory** (job \`${job.id}\`)`)) : comments.findLastIndex((c) => startsWith(c.body, '**Factory**'));
  const since = timeOf((veto ? job.history[0] : job.history.at(-1))?.at);
  for (const c of comments.slice(own + 1)) {
    if (own < 0 && timeOf(c.createdAt) <= since) continue;
    if (c.id === job.trackerSeen || !trustedComment(c, cfg)) continue;
    const cmd = parseTrackerCommand(c.body, cfg.tracker.commandPrefix);
    if (!cmd || (veto && cmd.action !== 'reject')) continue;
    // A veto is read after other commands may have saved the job: mark the comment seen on the job as it is now.
    let seen = job;
    if (veto) {
      try { seen = loadJob(job.id); } catch { return null; }
    }
    seen.trackerSeen = c.id;
    saveJob(seen);
    const args: Args = { _: cmd.action === 'feedback' ? [job.id, cmd.text] : [job.id], flags: cmd.action === 'reject' ? { reason: cmd.text || 'Rejected on the ticket' } : {} };
    const done = quietly(cmd.action === 'approve' ? 'approve-human' : cmd.action, args);
    return { job: job.id, by: c.author, action: cmd.action, ok: done.ok, result: done.out.split('\n')[0] };
  }
  return null;
}

export const queueCommand: (args: Args) => void = () => {
  let jobs = listJobs();
  const fromTracker: TrackerAction[] = [];
  if (tracker.enabled) for (const j of jobs.filter((x) => x.stage === 'needs-human' && x.issue)) { const t = readTracker(asJob(j)); if (t) fromTracker.push(t); }
  jobs = listJobs();
  const planner = plannerChoice(cfg);
  // The ticket veto of a running pick (#385): a reject on its issue stops it in any stage but approve.
  const pick = planner.planner.enabled && tracker.enabled ? currentPick(jobs) : null;
  const picked = isJobRecord(pick) ? pick : null;
  if (picked?.issue && !isTerminal(picked.stage) && picked.stage !== 'approve') {
    const t = readTracker(picked, true);
    if (t) { fromTracker.push(t); jobs = listJobs(); }
  }
  // A job resumed here after an interruption is held at its cap as report would hold it.
  for (const j of jobs) {
    const hold = budgetHold(j, cfg);
    if (hold) { const held = asJob(j); blockJob(held, hold.reason, 'budget'); saveJob(held); }
  }
  const spend = instanceBudget(jobs, cfg);
  const spent = instanceStop(spend);
  const active = jobs.filter((j) => !isTerminal(j.stage));
  const running = jobs.filter(countsAsRunning).map(asJob);
  // Local splits work with the tracker off: their tickets become local jobs once every dependency merged.
  const pendingTickets: { parent: string; key: string; title: string | undefined }[] = [];
  const ticketCandidates: ReadyTicket[] = [];
  const localBlocked: { parent: string; key: string; title: string | undefined; waitingOn: unknown }[] = [];
  const tracking: { id: string; title: unknown; summary: unknown }[] = [];
  for (const p of jobs) {
    const s = localSplitStatus(p, jobs);
    if (!s?.open) continue;
    tracking.push({ id: p.id, title: p.title, summary: s.summary });
    for (const t of s.tickets) {
      if (t.state === 'ready') {
        pendingTickets.push({ parent: p.id, key: t.key, title: t.title });
        ticketCandidates.push({ parent: p.id, key: t.key, title: t.title, files: pathsIn(p.tickets?.find((x) => x.key === t.key)?.body) });
      }
      if (t.state === 'waiting') localBlocked.push({ parent: p.id, key: t.key, title: t.title, waitingOn: t.waitingOn });
    }
  }
  let pending: QueueIssue[] = [];
  const issueCandidates: PendingIssue[] = [];
  const blocked: (QueueIssue & { waitingOn: TicketId[] })[] = [];
  const claimedElsewhere: QueueIssue[] = [];
  let warning: string | null = null;
  if (tracker.enabled) {
    const r = attempt(() => tracker.readyTickets());
    if (r.ok) {
      const mine = new Set(active.map((j) => j.issue).filter(Boolean));
      const all = attempt(() => tracker.openTicketIds());
      const open = new Set(all.ok ? all.value : []);
      const finished = new Set(jobs.filter((j) => isTerminal(j.stage)).map((j) => j.issue).filter(Boolean));
      // In team mode each person's factory takes only the tickets assigned to them (E6.1); an unreadable list offers none.
      const assigned = dig(cfg, 'team', 'assignedOnly') ? attempt(() => tracker.assignedToMe()) : null;
      if (assigned && !assigned.ok) warning = `Could not read the tickets assigned to you, so none is offered: ${assigned.err}`;
      const mineOnly = assigned ? new Set(assigned.ok ? assigned.value : []) : null;
      for (const i of r.value.filter(hasTicketId).sort((a, b) => compareTicketIds(a.id, b.id))) {
        if (mine.has(i.id)) continue;
        if (mineOnly && !mineOnly.has(i.id)) continue;
        // The tracker's label search lags by a few seconds. For a ticket this factory already
        // finished with, ask for the ticket itself before believing it is queued again.
        if (finished.has(i.id)) {
          const now = attempt(() => tracker.ticketStatus(i.id));
          if (!now.ok) continue;
          const fresh = now.value;
          if (!fresh.open || !labelsOf(fresh.labels).includes(cfg.label)) continue;
          i.labels = fresh.labels;
        }
        const entry: QueueIssue = { number: i.id, title: i.title };
        const waitingOn = parseDependencies(i.body).filter((d) => d !== i.id && open.has(d));
        // Another factory has this ticket. Two runs must never do the same work.
        if (labelsOf(i.labels).includes(LABEL_RUNNING)) claimedElsewhere.push(entry);
        else if (waitingOn.length) blocked.push({ ...entry, waitingOn });
        else {
          pending.push(entry);
          issueCandidates.push({ number: i.id, title: typeof i.title === 'string' ? i.title : undefined, files: pathsIn(`${i.title}\n${i.body ?? ''}`) });
        }
      }
    } else warning = `Could not read GitHub issues: ${r.err}`;
  }
  const firstRunning = running[0];
  if (firstRunning) {
    // A job started before role briefs existed has only brief.md until its next report: write the rest now; a job whose lesson set cannot be read is left as it is.
    const names = Object.keys(renderBriefs(firstRunning, [], cfg, []));
    for (const j of running) if (names.some((n) => !existsSync(join(jobDir(j.id), n)))) writeBrief(j);
  }
  const slots = Math.max(0, cfg.concurrency - running.length);
  // A running job's files: those its intake says it lands in, else those its issue names. Unreadable reads as none.
  const readOrNull = (file: string): string | null => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
  const runningFiles = running.map((j) => {
    const read = (name: string): string | null => readOrNull(join(jobDir(j.id), name));
    return { id: j.id, files: filesJobNames({ intake: read('intake.md'), issue: read('issue.md') }) };
  });
  const plan = planStarts({ readyTickets: ticketCandidates, pendingIssues: issueCandidates, slots, running: runningFiles });
  const stalled = stalledJobs(jobs);
  const unfiled = lessonsWithoutTicket();
  const batch = retroBatch(jobs, cfg);
  // A live headless orchestrator owns the queue; the skill reads this key and leaves the jobs alone.
  const runner = runnerLockState(readRunnerLock(), alive);
  // When none is live, why the last one stopped (its durable state, #127), so an idle factory still says why.
  const lastHeadless = runner.state === 'held' ? null : readRunnerState(readRunnerStateText(), Date.now()).lastRun;
  // At size 1 each job keeps its own hand-off, so the batch's next is the oldest job's.
  const learnBatch = { pending: batch.pending, size: batch.size, cap: batch.cap, due: batch.due, next: batch.due ? retroHandoff(batch.size === 1 ? batch.ids.slice(0, 1) : batch.ids, jobs) : null };
  const idle = !running.length && !plan.starts.length && !pending.length && !pendingTickets.length && batch.due !== true;
  const { key: plannerKey, problems: plannerProblems } = plannerQueue(planner, jobs, idle);
  say(JSON.stringify({
    concurrency: cfg.concurrency,
    freeSlots: slots,
    running: running.map((j) => { const step = stepOf(j); return { id: j.id, stage: j.stage, round: j.round, next: renderNextStep(step, NEXT_CTX), step, stalled: Object.hasOwn(stalled, j.id) }; }),
    ...(batch.pending ? { learnBatch } : {}),
    toLearn: jobs.filter((j) => j.learn === 'pending').map(asJob).map((j) => ({ id: j.id, mistakes: j.mistakes?.length, sloppy: sloppyTally(j).reduce((n, row) => n + row.count, 0), next: nextHint(j, batch) })),
    ...(unfiled.length ? { lessonsWithoutTicket: unfiled } : {}),
    needsHuman: active.filter((j) => j.stage === 'needs-human').map((j) => ({ id: j.id, title: j.title, reason: j.blockedReason })),
    pendingIssues: pending,
    ...(pendingTickets.length ? { pendingTickets } : {}),
    ...(blocked.length || localBlocked.length ? { blockedByDependencies: [...blocked, ...localBlocked] } : {}),
    ...(tracking.length ? { tracking } : {}),
    ...(claimedElsewhere.length ? { claimedElsewhere, claimedElsewhereNote: `These carry the "${LABEL_RUNNING}" label but have no job here. Another factory is working on them; if none is, remove the label to release them.` } : {}),
    ...(fromTracker.length ? { fromTracker } : {}),
    ...(plan.heldBack.length ? { heldBack: plan.heldBack } : {}),
    ...(spend.state === 'warn' || spend.state === 'stop' ? { budget: { state: spend.state, day: spend.day, month: spend.month, note: spent ?? 'Over the warning share of this checkout\'s budget.' } } : {}),
    ...(spend.problems.length ? { budgetProblems: spend.problems } : {}),
    startNow: spent ? [] : plan.starts.map((st) => (!('number' in st) ? `${SELF} create --parent ${st.parent} --ticket ${st.key}` : `${SELF} create ${st.number}`)),
    ...(warning ? { warning } : {}),
    ...(runner.state === 'held' ? { runner: { pid: runner.pid, since: runner.since } } : {}),
    ...(lastHeadless?.stopped ? { lastHeadlessRun: lastHeadless } : {}),
    ...(plannerKey ? { planner: plannerKey } : {}),
    ...(plannerProblems.length ? { plannerProblems } : {}),
  }, null, 2));
};

/** Lessons waiting for a check that have no tracker ticket, for queue. A memory that cannot be read lists none: queue never fails on it. */
function lessonsWithoutTicket(): { id: unknown; title: string | undefined }[] {
  let lessons: unknown;
  try { lessons = loadLessons(); } catch { return []; }
  return lessonsToFile(lessons, cfg).map((l) => ({ id: l.id, title: promotionTicket(l, cfg)?.title }));
}
