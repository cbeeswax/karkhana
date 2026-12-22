// Part of the job program (factory/cli/job.mts): the create, intake and split commands, and starting a job (#582).
import { existsSync, mkdirSync, readFileSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  RISKS,
  SURFACES,
  TYPES,
  acceptedPlan,
  decideTicketIntake,
  decideTrackerChildIntake,
  designTriggerText,
  filedChild,
  instanceBudget,
  instanceStop,
  jobFiles as filesJobNames,
  localSplitStatus,
  nextLocalId,
  recurrenceComment,
  renderPrescopedIntake,
  slugify,
  sourceKeyOf,
  ticketId,
  ticketRef,
  validateTickets,
} from '../../lib/core.mts';
import {
  JOBS_DIR,
  ROOT,
  errorCode,
  gitTry,
  jobDir,
  listJobIds,
  saveJob,
  sh,
  writeJobFile,
} from '../../lib/env.mts';
import { detectSetup, tail } from '../../lib/checks.mts';
import { baseBranchOf } from '../../lib/hosts.mts';
import { dig, isOneOf, isPlain } from '../../lib/core/values.mts';
import { flagText } from './args.mts';
import { LABEL_HUMAN, LABEL_RUNNING, cfg, codeHost, fail, isTerminal, say, tracker } from './session.mts';
import { asJob, jobText, listJobs, loadJob } from './jobs.mts';
import { cleanupWorktree, hasOrigin } from './git.mts';
import { comment, hostText } from './host-text.mts';
import { byWorker, releaseClaim, takeClaim } from './claims.mts';
import { nextHint } from './next.mts';
import { blockJob, label, requireStage, transition } from './transition.mts';
import { freezeLessons, writeLessonSet } from './lesson-sets.mts';
import { refreshAtlasFile } from './context-files.mts';
import { report } from './briefs.mts';
import type { Job } from '../../lib/core/types.mts';
import type { TicketId } from '../../lib/core/tickets.mts';
import type { Surface } from '../../lib/core/config-types.mts';
import type { AcceptedFields } from '../../lib/core/plan.mts';
import type { Args } from './args.mts';
import type { JobRecord, ListedJob } from './jobs.mts';

/** One ticket of tickets.json as split reads it, once validateTickets has checked its shape. */
interface SplitInput {
  title: string;
  body: string;
  dependsOn: unknown[];
  classification: unknown;
}

/** A pre-scoped job's plan as startJob takes it: decideTicketIntake's stage and fields, the history note, and the intake.md text. */
interface PlannedStart {
  stage: string;
  fields: AcceptedFields;
  note: string;
  intakeText: string;
}

/** What startJob takes. */
interface StartInput {
  issue: TicketId | null;
  url: unknown;
  title: string | undefined;
  issueText: string;
  setup: boolean;
  planned?: PlannedStart | null;
  extra?: Job;
  wait?: { waitingFor: string; reason: string } | null;
}

/** A ticket's url as job.json keeps it: a string or null as the tracker gave it, and nothing (no key) for any other value. */
const urlOf = (v: unknown): string | null | undefined => (typeof v === 'string' || v === null ? v : undefined);

const CREATE_USAGE = 'Usage: create <issue-number>  |  create --title "..." [--body "..."]  |  create --parent <job> --ticket <key>';

export const createCommand: (args: Args) => void = ({ _, flags }) => {
  if (flags.parent !== undefined || flags.ticket !== undefined) return createTicketJob({ _, flags });
  let issue: TicketId | null = null;
  let title: unknown = flags.title;
  let body: unknown = flags.body || '';
  let url: unknown = null;
  let planned: PlannedStart | null = null;
  if (_[0]) {
    const id = ticketId(String(_[0]));
    if (id === null) fail(CREATE_USAGE);
    issue = id;
    const jobs = listJobs();
    const existing = jobs.find((j) => j.issue === id && !isTerminal(j.stage));
    if (existing) return report(asJob(existing), `Job already exists for issue ${ticketRef(id)}.`);
    ({ title, body, url } = tracker.ticket(id));
    planned = trackerChildPlan(id, title, body, jobs);
  }
  if (!title || typeof title !== 'string') fail(CREATE_USAGE);
  startJob({ issue, url, title, issueText: `# ${title}\n\n${url ? `${url}\n\n` : ''}${body || '(no description)'}`, setup: !flags['no-setup'], planned });
};

/**
 * A tracker split's child is planned from the classification its parent job recorded (decideTrackerChildIntake); any other
 * issue runs intake. The decision reads the jobs; the issue body gives only its Factory-Source key (sourceKeyOf) for the recurrence check.
 */
function trackerChildPlan(issue: TicketId, title: unknown, body: unknown, jobs: readonly ListedJob[]): PlannedStart | null {
  const history = { self: { id: null, issue, sourceKey: sourceKeyOf(body) }, jobs, at: new Date().toISOString() };
  const decided = decideTrackerChildIntake(issue, jobs, cfg, history);
  if (!decided.skip) {
    if (decided.problems) say(`Issue ${ticketRef(issue)} starts at intake: ${decided.problems.join(' ')}`);
    return null;
  }
  const { key, parent } = decided;
  return {
    stage: decided.stage,
    fields: decided.fields,
    note: `intake skipped: ticket "${key}" was pre-scoped by job ${parent.id}`,
    intakeText: renderPrescopedIntake({ title, key, parentId: parent.id, parentTitle: parent.title, parentIssue: parent.issue, issue, classification: decided.classification }),
  };
}

/** create --parent <job> --ticket <key>: starts the local job for one ticket of a local split, once its dependencies merged. */
function createTicketJob({ _, flags }: Args): void {
  const { parent: ref, ticket: key } = flags;
  if (_.length || typeof ref !== 'string' || typeof key !== 'string') fail(CREATE_USAGE);
  const parent = loadJob(ref);
  const jobs = listJobs();
  const status = localSplitStatus(parent, jobs);
  if (!status) fail(`Job ${parent.id} is not split into local tickets.`);
  const byKey = new Map(status.tickets.map((t) => [t.key, t]));
  const t = byKey.get(key);
  if (!t) fail(`Job ${parent.id} has no ticket "${key}". Its tickets: ${status.tickets.map((x) => x.key).join(', ')}.`);
  if (t.child) {
    const child = jobs.find((j) => j.id === t.child);
    // localSplitStatus names a child only when it found that job among these.
    if (child === undefined) throw new TypeError(`Ticket "${key}"'s job ${t.child} is not among the jobs.`);
    const retry = child.stage === 'rejected' ? ' A rejected ticket is not retried; start a new job with create --title if it is still wanted.' : '';
    return say(`Job already exists for ticket "${key}": ${child.id} (stage ${child.stage}).${retry}\n${nextHint(asJob(child))}`);
  }
  if (t.state === 'waiting') {
    const deps = t.waitingOn.map((d) => { const dep = byKey.get(d); return dep?.child ? `${d} (${dep.child}, ${jobs.find((j) => j.id === dep.child)?.stage})` : `${d} (not started)`; });
    fail(`Ticket "${key}" cannot start yet: it waits on ${deps.join(', ')}.`);
  }
  if (t.state === 'dropped') fail(`Ticket "${key}" will not start: it depends on "${t.droppedBecause}", which was ${byKey.get(String(t.droppedBecause))?.state}.`);
  const entry = parent.tickets?.find((x) => x.key === key);
  // localSplitStatus read the ticket from these same tickets.
  if (entry === undefined) throw new TypeError(`Job ${parent.id} has no ticket "${key}".`);
  const issueText = `# ${t.title}\n\n${entry.body}\n\n---\nPart of job ${parent.id} (${parent.title}), ticket "${key}".`;
  // A ticket the decompose agent rated is planned now; one without a usable rating runs intake.
  const history = { self: { id: null, issue: null, sourceKey: sourceKeyOf(issueText) }, jobs, at: new Date().toISOString() };
  const decided = decideTicketIntake(entry, cfg, history);
  if (!decided.skip && decided.problems) say(`Ticket "${key}" starts at intake: ${decided.problems.join(' ')}`);
  const planned: PlannedStart | null = decided.skip ? {
    stage: decided.stage,
    fields: decided.fields,
    note: `intake skipped: ticket "${key}" was pre-scoped by job ${parent.id}`,
    intakeText: renderPrescopedIntake({ title: t.title, key, parentId: parent.id, parentTitle: parent.title, classification: entry.classification }),
  } : null;
  startJob({
    issue: null, url: null, title: t.title, setup: !flags['no-setup'], planned, issueText,
    extra: { parent: parent.id, ticket: key, dependsOn: (entry.dependsOn ?? []).map((d) => byKey.get(d)?.child) },
  });
}

/**
 * Claims the job's directory, cuts its worktree, and saves it in intake (or, for a pre-scoped ticket, planned at design or spec) before setup runs, and last, refreshes an existing repo atlas (refreshAtlasFile), whose failure adds one sentence to the report and never stops the job. A planned job's lesson set is made from the memory before the directory is claimed, and written with the job.
 * planned: null, or decideTicketIntake's stage and fields with the history note and the generated intake.md text.
 * It records the issue text's Factory-Source key as sourceKey (sourceKeyOf).
 * With `wait` ({ waitingFor, reason }), the job is saved in needs-human from its first save, with prevStage intake: a planner pick waiting for approval.
 * Returns the job.
 */
export function startJob({ issue, url, title, issueText, setup, planned = null, extra = {}, wait = null }: StartInput): JobRecord {
  const spent = instanceStop(instanceBudget(listJobs(), cfg));
  if (spent) fail(spent);
  const lessons = planned ? freezeLessons(planned.fields) : null;
  const claim = issue ? takeClaim(issue) : null;
  const idBase = issue ? `${issue}-${slugify(title)}` : nextLocalId(listJobIds(), slugify(title));
  let id = idBase;
  for (let n = 2; existsSync(jobDir(id)); n++) id = `${idBase}-r${n}`;
  // The directory is the claim: two creates that picked the same id cannot both write it.
  mkdirSync(JOBS_DIR, { recursive: true });
  let claimError: string | null = null;
  try { mkdirSync(jobDir(id)); } catch (e) { claimError = errorCode(e); }
  if (claimError && claim && issue !== null) releaseClaim(issue, claim);
  if (claimError === 'EEXIST') fail(`Job ${id} is being created by another command. Run queue again.`);
  if (claimError) fail(`Could not claim the job directory for ${id}: ${claimError}`);
  // baseRef is the ref the job will merge into: origin/<base> for a job that gets a pull request, the local base otherwise.
  const remote = issue && codeHost.enabled && hasOrigin();
  // Only a job from a ticket asks the host for its default branch; a local job keeps origin/HEAD.
  const pick = baseBranchOf(cfg, codeHost, Boolean(remote));
  const base = pick.branch;
  if (remote) gitTry(['fetch', 'origin', base]);
  const baseRef = remote && gitTry(['rev-parse', '--verify', '--quiet', `origin/${base}`]).ok ? `origin/${base}` : base;
  const branch = `factory/${id}`;
  const worktree = resolve(ROOT, cfg.worktreeDir, id);
  mkdirSync(resolve(ROOT, cfg.worktreeDir), { recursive: true });
  const wt = gitTry(['worktree', 'add', '-b', branch, worktree, baseRef]);
  if (!wt.ok) {
    try { rmdirSync(jobDir(id)); } catch { /* the claim is best-effort cleanup; the worktree error is what matters */ }
    if (claim && issue !== null) releaseClaim(issue, claim);
    fail(`Could not create worktree: ${wt.err}`);
  }

  const now = new Date().toISOString();
  const stage = wait ? 'needs-human' : planned ? planned.stage : 'intake';
  const job: JobRecord = {
    id, issue, url: urlOf(url), title, source: issue ? 'issue' : 'local', sourceKey: sourceKeyOf(issueText), branch, base, baseRef, worktree,
    stage, prevStage: wait ? 'intake' : null, waitingFor: wait ? wait.waitingFor : null, ...(wait ? { blockedReason: wait.reason } : {}), round: 1, baseRounds: 0, specRound: 1, risk: null, pain: null, surfaces: [], reviewers: [],
    type: null, plan: null, mistakes: [], learn: null, verdicts: {}, gateFailures: 0, gateSignatures: [], specSignatures: [], settledSpecRounds: [], specCheckRounds: [], reviewSignatures: [], sloppyWork: [], usage: [], pr: null, attribution: { exemptHead: null }, createdAt: now, updatedAt: now,
    history: [{ ...(wait ? { stage, at: now, note: wait.reason } : planned ? { stage, at: now, note: planned.note } : { stage, at: now }), ...byWorker() }], ...planned?.fields, ...extra,
    ...(claim ? { claim } : {}),
  };
  if (lessons) {
    // Left like an issue.md write error: the claimed directory and the worktree stay, with no job.json.
    const unwritten = writeLessonSet(job, lessons);
    if (unwritten) fail(unwritten);
  }
  writeJobFile(job, 'issue.md', issueText);
  if (planned) writeJobFile(job, 'intake.md', planned.intakeText);
  saveJob(job);

  if (setup) {
    const cmds = cfg.setup === null ? detectSetup(worktree) : cfg.setup;
    const failed = cmds.map((cmd) => ({ cmd, ...sh(cmd, worktree) })).filter((r) => r.code !== 0);
    if (failed.length) writeJobFile(job, 'setup-failed.md', failed.map((f) => `## \`${f.cmd}\` exited ${f.code}\n\n\`\`\`\n${tail(f.out, 60)}\n\`\`\``).join('\n\n'));
  }
  label(job, wait ? [LABEL_RUNNING, LABEL_HUMAN] : [LABEL_RUNNING]);
  comment(job, `picked up. ${wait ? 'Waiting for a person before intake.' : `Starting ${job.stage}.`} To answer the factory while it waits on you, comment here starting with \`${cfg.tracker.commandPrefix}\`: \`${cfg.tracker.commandPrefix} approve\`, \`${cfg.tracker.commandPrefix} reject <why>\`, or \`${cfg.tracker.commandPrefix} <your answer or feedback>\`.`);
  const atlasNote = refreshAtlasFile();
  report(job, `Created job ${id} on branch ${branch}.` + atlasNote + (pick.note ? `\n${pick.note}` : ''));
  return job;
}

export const intakeCommand: (args: Args) => void = ({ _, flags }) => {
  const jobs = listJobs();
  const job = loadJob(_[0], jobs);
  requireStage(job, 'intake');
  const { decision, risk } = flags;
  const reason = flagText(flags.reason);
  const pain = flags.pain || 'low';
  if (!isOneOf(['accept', 'reject', 'needs-info', 'split'], decision)) fail('--decision must be accept, reject, needs-info or split');
  if (decision === 'split') {
    transition(job, 'decompose', reason || 'Too big for one job');
    return report(job, 'Too big for one job. It will be split into tickets.');
  }
  if (decision === 'reject') {
    transition(job, 'rejected', reason || 'Rejected at intake');
    cleanupWorktree(job);
    comment(job, `rejected at intake. ${reason || ''}`);
    if (job.issue && tracker.enabled) tracker.removeLabel(job.issue, cfg.label);
    return report(job, 'Rejected.');
  }
  if (decision === 'needs-info') {
    blockJob(job, `Intake needs more information: ${reason || 'see intake.md'}`, 'answers');
    return report(job, 'Blocked for more information.');
  }
  if (!isOneOf(RISKS, risk)) fail(`--risk must be one of ${RISKS.join(', ')}`);
  const type = flags.type;
  if (!isOneOf(TYPES, type)) fail(`--type must be one of ${TYPES.join(', ')}`);
  if (!isOneOf(['low', 'high'] as const, pain)) fail('--pain must be low or high');
  const named = String(flags.surfaces || '').split(',').map((s) => s.trim()).filter(Boolean);
  const surfaces = named.filter((s): s is Surface => isOneOf(SURFACES, s));
  const unknown = named.filter((s) => !isOneOf(SURFACES, s));
  if (unknown.length) fail(`Unknown surfaces: ${unknown.join(', ')}. Allowed: ${SURFACES.join(', ')}`);
  if (!existsSync(join(jobDir(job.id), 'intake.md'))) fail(`intake.md is missing from ${jobDir(job.id)}. The intake agent must write it before the job is accepted.`);
  // The plan is set now, so the lessons the job reads are fixed now; any earlier set is replaced.
  const unwritten = writeLessonSet(job, freezeLessons({ type, surfaces }));
  if (unwritten) fail(unwritten);
  const issue = jobText(job, 'issue.md');
  const files = filesJobNames({ intake: jobText(job, 'intake.md'), issue });
  // The design triggers' keywords read the issue's title and body, never its URL line (a repository named schema-change).
  const url = typeof job.url === 'string' && job.url ? job.url : null;
  const issueText = typeof issue === 'string' ? issue.split('\n').filter((line) => line.trim() !== url).join('\n') : '';
  const history = { self: { id: job.id, issue: job.issue, sourceKey: typeof job.sourceKey === 'string' ? job.sourceKey : null }, jobs, at: new Date().toISOString() };
  const { stage, fields } = acceptedPlan({ type, risk, pain, surfaces }, cfg, files, issueText, history);
  Object.assign(job, fields);
  // A re-plan as another type drops the recurrence an earlier accept stored.
  if (!Object.hasOwn(fields, 'recurrence')) delete job.recurrence;
  // Likewise the reviewers an earlier accept left out for low yield (#485).
  if (!Object.hasOwn(fields, 'reviewerYield')) delete job.reviewerYield;
  // Re-planned by intake now, so no longer the decompose agent's rating.
  delete job.classifiedBy;
  transition(job, stage, reason);
  const forcedBy = designTriggerText(fields.plan.designTriggers);
  comment(job, `accepted as a **${type}**. Risk **${risk}**, touches: ${surfaces.join(', ') || 'nothing flagged'}. Pipeline: ${fields.plan.stages.join(' → ')}.${forcedBy ? ` Design forced by rule: ${forcedBy}.` : ''}${recurrenceComment(fields.recurrence ?? null)}`);
  const left = fields.reviewerYield?.skipped ?? [];
  report(job, `Accepted.${left.length ? ` Left out for low yield on this project (routing.yield): ${left.map((s) => `${s.name} (${s.fails} fail${s.fails === 1 ? '' : 's'} in ${s.runs} runs)`).join(', ')}.` : ''}`);
};

export const splitCommand: (args: Args) => void = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'decompose');
  const file = join(jobDir(job.id), 'tickets.json');
  if (!existsSync(file)) fail(`tickets.json is missing from ${jobDir(job.id)}. The decompose agent must write it.`);
  let tickets: unknown;
  try { tickets = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { fail(`tickets.json is not valid JSON: ${dig(e, 'message')}`); }
  const { problems, order } = validateTickets(tickets);
  if (problems.length) fail(`tickets.json needs fixing:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  // validateTickets checked each ticket's shape: an object whose key, title and body read as text and whose dependsOn is a list.
  const listed: readonly unknown[] = Array.isArray(tickets) ? tickets : [];
  const ticketOf = (key: unknown): SplitInput => {
    const t = listed.find((x) => dig(x, 'key') === key);
    const dependsOn = dig(t, 'dependsOn');
    return { title: String(dig(t, 'title')), body: String(dig(t, 'body')), dependsOn: Array.isArray(dependsOn) ? dependsOn : [], classification: dig(t, 'classification') };
  };
  // validateTickets checked each classification; copy its four keys in their order, or none when it is absent.
  const ratingOf = (c: unknown) => {
    if (c === undefined) return undefined;
    const surfaces = dig(c, 'surfaces');
    return { type: dig(c, 'type'), risk: dig(c, 'risk'), pain: dig(c, 'pain'), surfaces: Array.isArray(surfaces) ? [...surfaces] : [] };
  };
  if (!job.issue || !tracker.enabled) {
    // A tracker split that a tracker failure interrupted already filed issues: finishing it locally would build them twice.
    const filed = Object.values(job.children || {});
    if (filed.length) fail(`Job ${job.id} already filed tickets on the tracker (${filed.map(ticketRef).join(', ')}); finish the split with GitHub on.`);
    job.tickets = order.map((key) => {
      const { title, body, dependsOn, classification } = ticketOf(key);
      const rated = ratingOf(classification);
      return { key: String(key), title, body, dependsOn: dependsOn.map(String), ...(rated === undefined ? {} : { classification: rated }) };
    });
    transition(job, 'split', `split into ${order.length} local tickets`);
    cleanupWorktree(job);
    return report(job, `Split into ${order.length} local tickets. They start through queue.`);
  }
  // Created in dependency order, and remembered as we go (each number with its classification, in one save) so a retry never files a ticket twice.
  // A hand-edited children or childClassifications that is not an object is replaced, so the assignments below can
  // neither throw nor be lost. Ticket keys are read as own properties only: a key such as `constructor` is not inherited.
  const plain = (v: unknown): Record<string, unknown> => (isPlain(v) ? v : {});
  const children = plain(job.children);
  job.children = children;
  const classifications = plain(job.childClassifications);
  job.childClassifications = classifications;
  const issueOf = (k: unknown): unknown => (Object.hasOwn(children, String(k)) ? children[String(k)] : undefined);
  for (const key of order) {
    if (filedChild(children, key) !== null) continue;
    const t = ticketOf(key);
    const rated = ratingOf(t.classification);
    const deps = t.dependsOn.map((d) => ticketRef(issueOf(d)));
    const body = `${t.body.trim()}\n\n---\nPart of ${ticketRef(job.issue)}.${deps.length ? `\nDepends on ${deps.join(', ')}` : ''}`;
    const made = tracker.create({ title: t.title, labels: [cfg.label], body: hostText(job, body), parent: job.issue });
    children[String(key)] = made.id;
    if (rated !== undefined) classifications[String(key)] = rated;
    saveJob(job);
  }
  comment(job, `too big for one job, so it was split into ${order.map((k) => ticketRef(issueOf(k))).join(', ')}. They are built in dependency order; this ticket stays open to track them.`);
  tracker.removeLabel(job.issue, cfg.label);
  transition(job, 'split', `split into ${order.length} tickets`);
  cleanupWorktree(job);
  report(job, `Split into ${order.length} tickets.`);
};
