// Part of the job program (factory/cli/job.mts): the approve, merge and approve-human commands (#582).
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  HOST_POLL_MS,
  LINE_BREAKERS,
  budgetGrant,
  decideApproval,
  decideHostMerge,
  hostWaitSlice,
  isCodeDecision,
  mergeLockHeld,
  waitingOnChecks,
} from '../../lib/core.mts';
import { jobDir } from '../../lib/env.mts';
import { dig, isOneOf } from '../../lib/core/values.mts';
import { SELF, cfg, codeHost, fail, say } from './session.mts';
import { loadJob, readJobText } from './jobs.mts';
import { touchedPaths } from './git.mts';
import { comment } from './host-text.mts';
import { nextHint } from './next.mts';
import { blockJob, requireStage, stageRefusal, transition } from './transition.mts';
import { acceptRecommendations } from './spec-rounds.mts';
import { report } from './briefs.mts';
import { toBuild } from './spec.mts';
import { budgetSize, hostFacts, tryMerge, waitFacts } from './host-merge.mts';
import type { Args } from './args.mts';
import type { JobRecord } from './jobs.mts';

export const approveCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'approve');
  if (waitingOnChecks(job)) fail(`Job ${job.id} is waiting for the host's checks, and its merge is already approved (by ${job.checksWait?.by}). Run: ${SELF} merge ${job.id}`);
  if (!isOneOf(['merge', 'escalate'], flags.decision)) fail('--decision must be merge or escalate');
  const decision = join(jobDir(job.id), 'decision.md');
  if (!existsSync(decision)) fail(`decision.md is missing from ${jobDir(job.id)}. The approver must write it before its recommendation is recorded.`);
  if (isCodeDecision(readJobText(decision))) fail('decision.md was written by the factory, not the approver. The approver must write its own decision.md before its recommendation is recorded.');
  const verdict = decideApproval({ job, recommendation: flags.decision, files: touchedPaths(job), size: budgetSize(job) }, cfg);
  const reason = flags.reason === true ? '' : flags.reason || '';
  job.approval = { decidedBy: 'approver', round: job.round, recommendation: flags.decision, reason, escalations: verdict.reasons, at: new Date().toISOString() };
  if (verdict.merge) return tryMerge(job, 'factory');
  const why = [...verdict.reasons, reason].filter(Boolean).join('. ');
  blockJob(job, `Approval needed: ${why}.${job.pr ? ` Review ${job.pr.url}` : ''}`, 'approval');
  report(job, 'Escalated to a human.');
};

/** Why `merge` cannot run this job, or null. It never fails itself, so a run can also ask it of the job it reloads. */
function mergeRefusal(job: JobRecord): string | null {
  const stage = stageRefusal(job, 'approve');
  if (stage) return stage;
  if (!waitingOnChecks(job)) return `Job ${job.id} is not waiting for the host's checks, so there is nothing to merge.\n${nextHint(job)}`;
  if (!codeHost.enabled || !job.pr) return `Job ${job.id} is waiting for the host's checks, but the host cannot be read here (GitHub is off or there is no pull request). Run merge where gh works, or reject the job.`;
  return null;
}

const mergeLockPath = (job: JobRecord) => join(jobDir(job.id), 'merge.lock');
const readMergeLock = (job: JobRecord): string => { try { return readFileSync(mergeLockPath(job), 'utf8'); } catch { return ''; } };

/**
 * Takes the job's merge.lock, so two `merge` runs never wait for one job at once: { held: false } when this run now
 * holds it, { held: true, at } when a live run does. A lock that is unreadable, old, or names a dead process (or this
 * run's own pid, which the operating system may have reused) is stale and is replaced.
 */
function takeMergeLock(job: JobRecord): { held: false } | { held: true; at: string } {
  const create = (): boolean => {
    let fd: number;
    try { fd = openSync(mergeLockPath(job), 'wx'); } catch (e) { if (dig(e, 'code') === 'EEXIST') return false; throw e; }
    try { writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } finally { closeSync(fd); }
    return true;
  };
  const heldBy = (text: string): { held: true; at: string } => {
    let at: unknown;
    try { at = dig(JSON.parse(text), 'at'); } catch { /* an unreadable lock: when its run started is unknown */ }
    return { held: true, at: typeof at === 'string' ? at.replace(LINE_BREAKERS, ' ').slice(0, 40) : 'at an unknown time' };
  };
  const alive = (pid: number): boolean => { if (pid === process.pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return dig(e, 'code') === 'EPERM'; } };
  if (create()) return { held: false };
  const text = readMergeLock(job);
  if (mergeLockHeld(text, Date.now(), alive)) return heldBy(text);
  try { unlinkSync(mergeLockPath(job)); } catch (e) { if (dig(e, 'code') !== 'ENOENT') throw e; }
  return create() ? { held: false } : heldBy(readMergeLock(job));
}

/** Removes the job's merge.lock only while it still names this run; never throws. */
function dropMergeLock(job: JobRecord): void {
  try { if (dig(JSON.parse(readMergeLock(job)), 'pid') === process.pid) unlinkSync(mergeLockPath(job)); } catch { /* another run's lock, or none: leave it */ }
}

const sleep = (ms: number): void => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * An approved merge waits for the host's checks: watch them for one slice (at most HOST_WATCH_SLICE_MS, never past the
 * wait's deadline), then reload the job and merge through tryMerge, which reads the host again. Writes nothing while it
 * waits, and nothing at all when the job changed meanwhile.
 */
export const mergeCommand: (args: Args) => void = ({ _ }) => {
  const job = loadJob(_[0]);
  const refused = mergeRefusal(job);
  if (refused) fail(refused);
  const lock = takeMergeLock(job);
  if (lock.held) {
    return say(`Another merge run is already waiting for this job's checks; nothing was done.\n[${job.id}] stage=${job.stage} round=${job.round}\n`
      + `NEXT: another merge run is already waiting for this job's checks (started ${lock.at}). Advance other jobs; run ${SELF} merge ${job.id} again once that run has ended.`);
  }
  try {
    // mergeRefusal passed, so the job waits on checks and checksWait is there (waitingOnChecks).
    const { since, by } = job.checksWait ?? {};
    const end = Date.now() + hostWaitSlice({ now: Date.now(), since }, cfg);
    while (Date.now() < end) {
      const t0 = Date.now();
      // Only passes time: what decides is a fresh read of the host, never how the code host's check watch ended.
      codeHost.watchChecks(job.pr?.number, { intervalSeconds: HOST_POLL_MS / 1000, timeoutMs: Math.max(1, end - t0) });
      if (decideHostMerge(hostFacts(job), job.lastGate?.head, 'merge', waitFacts(job), cfg).next !== 'pending') break;
      const spent = Date.now() - t0;
      if (spent < HOST_POLL_MS) sleep(Math.min(HOST_POLL_MS - spent, end - Date.now()));
    }
    const fresh = loadJob(job.id);
    if (mergeRefusal(fresh) || fresh.checksWait?.since !== since || fresh.checksWait?.by !== by) {
      return say(`The job changed while merge was waiting; nothing was merged.\n[${fresh.id}] stage=${fresh.stage} round=${fresh.round}\n${nextHint(fresh)}`);
    }
    return tryMerge(fresh, String(fresh.checksWait?.by));
  } finally {
    dropMergeLock(job);
  }
};

export const approveHumanCommand: (args: Args) => void = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'needs-human');
  const waiting = job.waitingFor;
  if (waiting === 'budget') {
    // A fresh cap from what the job has spent so far, for the stage that was about to run.
    job.budgetGrants = [...(Array.isArray(job.budgetGrants) ? job.budgetGrants : []), budgetGrant(job, cfg)];
    job.blockedReason = null;
    job.waitingFor = null;
    // blockJob moved the job to needs-human, so prevStage names the stage it left.
    transition(job, String(job.prevStage), 'budget raised by a human');
    comment(job, 'spending cap raised by a human. Continuing.');
    return report(job, 'Budget raised: the job continues with a fresh cap.');
  }
  if (waiting === 'plan') {
    job.planApproved = true;
    job.blockedReason = null;
    job.waitingFor = null;
    toBuild(job, 'plan approved by human');
    comment(job, 'plan approved by a human. Building.');
    return report(job, 'Plan approved.');
  }
  if (waiting === 'answers' && job.prevStage === 'grill') {
    acceptRecommendations(job, 'human');
    return report(job, 'Recommended answers accepted. The spec writer will fold them in.');
  }
  if ((waiting === 'approval' || waiting === 'host') && job.prevStage === 'approve') return tryMerge(job, 'human');
  if (waiting === 'pick') {
    job.blockedReason = null;
    job.waitingFor = null;
    transition(job, 'intake', 'pick approved by human');
    comment(job, 'pick approved by a human. Starting intake.');
    return report(job, 'Pick approved.');
  }
  fail(`This job was blocked during "${job.prevStage}", so there is nothing to approve. Reply with: ${SELF} feedback ${job.id} "<guidance>"`);
};
