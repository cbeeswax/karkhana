// Part of the job program (factory/cli/job.mts): the team, adopt, restore and record commands (#582).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  WORK_REF,
  claimHolder,
  isJobId,
  shareDecision,
  teamRows,
  ticketRef,
} from '../../lib/core.mts';
import {
  ROOT,
  gitRaw,
  gitTry,
  jobDir,
  listJobIds,
  saveJob,
} from '../../lib/env.mts';
import { attempt } from '../../lib/hosts.mts';
import { dig } from '../../lib/core/values.mts';
import { SELF, cfg, fail, isTerminal, say, tracker } from './session.mts';
import { asJob, listJobs, loadJob } from './jobs.mts';
import { hasOrigin } from './git.mts';
import { claimHours, instanceName, releaseClaim, takeClaim } from './claims.mts';
import { RECORDS, publishRecord } from './records.mts';
import { sharedRecords } from './shared-jobs.mts';
import { report } from './briefs.mts';
import type { Args } from './args.mts';
import type { JobRecord } from './jobs.mts';
import type { SharedRecord } from './shared-jobs.mts';

// team: every job any instance shared, whoever started it, with its stage and who last moved it.
export const teamCommand: (args: Args) => void = ({ flags }) => {
  if (!hasOrigin()) fail('team reads the jobs shared on origin, and this checkout has no origin remote.');
  const rows = teamRows(sharedRecords(), listJobIds());
  if (flags.json) return say(JSON.stringify(rows, null, 2));
  if (!rows.length) return say(`No job is shared yet. Each instance shares its jobs with team.share on.`);
  for (const r of rows) say(`${String(r.stage ?? 'unreadable').padEnd(12)} ${r.id.padEnd(44)} ${String(r.instance ?? '?').padEnd(20)} ${r.updatedAt ?? ''}${r.here ? '  (here)' : ''}`);
};

/**
 * adopt <job>: resumes here a job another instance shared (E6.2). Copies its record into factory/jobs, cuts its
 * worktree from the shared work, and with team.claim takes over the ticket's claim, which needs --force while the
 * other instance's claim is live. The job then moves as if it had started here.
 */
export const adoptCommand: (args: Args) => void = ({ _, flags }) => {
  const id = _[0];
  if (!isJobId(id)) fail('adopt takes the id of a shared job, as team lists it.');
  if (existsSync(join(jobDir(id), 'job.json'))) fail(`Job ${id} is already here.`);
  if (!hasOrigin()) fail('adopt reads the jobs shared on origin, and this checkout has no origin remote.');
  const record = sharedRecords().find((r) => r.id === id);
  if (!record?.job) fail(`No job ${id} is shared on origin${record ? ' in a readable form' : ''}. Run: ${SELF} team`);
  const job = record.job;
  const me = instanceName();
  let claim = null;
  const issue = job.issue;
  if (issue && dig(cfg, 'team', 'claim') && tracker.enabled && !process.env.FACTORY_LEASE && !isTerminal(job.stage)) {
    const read = attempt(() => tracker.comments(issue));
    if (!read.ok) fail(`Could not read ticket ${ticketRef(issue)}'s comments to take its claim: ${read.err}`);
    const holder = claimHolder(read.value, { now: Date.now(), claimHours: claimHours() });
    if (holder && holder.instance !== me && !flags.force) fail(`Ticket ${ticketRef(issue)} is claimed by the factory instance ${holder.instance}. If it has stopped, run adopt ${id} --force to take the job over.`);
    if (holder) releaseClaim(issue, holder);
    claim = takeClaim(issue);
  }
  const live = placeShared(record, job);
  const adoptedFrom = { instance: record.shared?.instance ?? null, at: new Date().toISOString() };
  job.adoptedFrom = adoptedFrom;
  if (claim) job.claim = claim;
  else delete job.claim;
  saveJob(job);
  report(job, `Adopted job ${id} from ${adoptedFrom.instance ?? 'another instance'}${live ? `, on branch ${job.branch}` : ''}.`);
};

/**
 * Writes a shared record's files into factory/jobs/<id> and, for a job still running, fetches its work into its branch
 * and cuts its worktree at this checkout's path; sets record.job.worktree to match. Returns whether the job is running.
 * The caller saves the job.
 */
function placeShared(record: SharedRecord, job: JobRecord): boolean {
  const { id } = record;
  const live = !isTerminal(job.stage);
  if (live) {
    const fetched = gitTry(['fetch', '-q', 'origin', `+${WORK_REF}${id}:refs/heads/${job.branch}`]);
    if (!fetched.ok) fail(`Could not fetch the work of ${id}: ${fetched.err.split('\n')[0]}`);
    job.worktree = resolve(ROOT, cfg.worktreeDir, id);
    mkdirSync(resolve(ROOT, cfg.worktreeDir), { recursive: true });
    const wt = gitTry(['worktree', 'add', job.worktree, job.branch]);
    if (!wt.ok) fail(`Could not create the worktree for ${id}: ${wt.err}`);
  } else job.worktree = null;
  mkdirSync(jobDir(id), { recursive: true });
  for (const name of gitTry(['ls-tree', '--name-only', record.ref]).out.split('\n')) {
    if (!name || name === 'job.json' || name === 'shared.json' || !shareDecision(name, '', () => []).share) continue;
    writeFileSync(join(jobDir(id), name), gitRaw(['show', `${record.ref}:${name}`]).out);
  }
  return live;
}

/**
 * restore: brings back every job this instance shared and this checkout lacks (E6.4). A CI runner starts each run from
 * a fresh clone; with team.share on and a fixed FACTORY_INSTANCE, a run picks up where the last one stopped. The
 * jobs keep their claims: they are this instance's own.
 */
export const restoreCommand: (args: Args) => void = () => {
  if (!dig(cfg, 'team', 'share')) fail('restore needs team.share on: it reads the jobs this instance shared on origin.');
  if (!hasOrigin()) fail('restore reads the jobs shared on origin, and this checkout has no origin remote.');
  const me = instanceName();
  const here = new Set(listJobIds());
  const mine = sharedRecords().filter((r) => r.job && r.shared?.instance === me && !here.has(r.id));
  for (const record of mine) {
    // The filter kept only records with a job.
    const job = record.job;
    if (!job) continue;
    placeShared(record, job);
    saveJob(job);
  }
  say(mine.length ? `Restored ${mine.length} job(s) of ${me}: ${mine.map((r) => r.id).join(', ')}.` : `Nothing to restore: every job ${me} shared is here.`);
};

/** record <job> republishes one job's record now; record --pending retries every record a failed push left pending. */
export const recordCommand: (args: Args) => void = ({ _, flags }) => {
  if (!RECORDS.enabled) return say('Job records are off (records.enabled in factory/factory.config.json). Nothing published.');
  const jobs = flags.pending ? listJobs().filter((j) => j.record?.pending) : [loadJob(_[0])];
  if (!flags.pending && !_[0]) fail(`Usage: ${SELF} record <job> | record --pending`);
  if (!jobs.length) return say('No record is pending.');
  for (const job of jobs) say(`[${job.id}] ${publishRecord(asJob(job))}`);
};
