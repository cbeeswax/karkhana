// Part of the job program (factory/cli/job.mts): the merge of the pinned head, the base check and the waits on the host (#582).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COMMIT_LOG_FORMAT,
  HOST_NEXT_STEP,
  commitRecords,
  decideBaseCheck,
  decideHeadPin,
  decideHostMerge,
  filesRecord,
  mergeMessage,
  repoSizeFrom,
  sizeBudget,
  waitingOnChecks,
  withTrailers,
} from '../../lib/core.mts';
import {
  git,
  gitRaw,
  gitTry,
  jobDir,
  saveJob,
  writeJobFile,
} from '../../lib/env.mts';
import { tail } from '../../lib/checks.mts';
import { attempt } from '../../lib/hosts.mts';
import { dig } from '../../lib/core/values.mts';
import { cfg, codeHost, tracker } from './session.mts';
import { worktreeOf } from './jobs.mts';
import { changedFiles, cleanupWorktree, isAncestor, short } from './git.mts';
import { comment, hostText, tellTicket } from './host-text.mts';
import { blockJob, transition } from './transition.mts';
import { openPr } from './records.mts';
import { report } from './briefs.mts';
import { adoptAttribution, runGate } from './gate-run.mts';
import type { RepoSize } from '../../lib/core/spend/index.mts';
import type { BaseCheckDecision, BaseCheckFacts, HeadPinDecision, HostMergeDecision, HostPending } from '../../lib/core/host.mts';
import type { JobRecord } from './jobs.mts';
import type { GateOutcome } from './gate-run.mts';

/** The clock and the push record decideHostMerge needs; `since` is when the wait for the host's checks began. */
export const waitFacts = (job: JobRecord, since: unknown = dig(job.checksWait, 'since') ?? null) => ({ now: Date.now(), pushed: job.pr?.pushed ?? null, since });

/** The pull request as the host sees it; null with no pull request, GitHub off, or an answer that is not JSON. */
export function hostFacts(job: JobRecord): unknown {
  return job.pr && codeHost.enabled ? codeHost.pull(job.pr.number) : null;
}

/** The remote branch's head, fetched into its tracking ref only (never the job's branch); '' when it cannot be read. */
export function remoteHead(job: JobRecord): string {
  const ref = `refs/remotes/origin/${job.branch}`;
  const r = gitTry(['fetch', 'origin', `+refs/heads/${job.branch}:${ref}`]).ok ? gitTry(['rev-parse', '--verify', `${ref}^{commit}`]) : { ok: false, out: '' };
  return r.ok ? r.out : '';
}

/** decideHeadPin with the remote branch's real head, read when the host shows a commit other than the pinned one. */
export function pinRemote(job: JobRecord, remote: string = remoteHead(job)): HeadPinDecision {
  const pinned = job.lastGate?.head ?? null;
  const l = gitTry(['rev-parse', '--verify', `${job.branch}^{commit}`]);
  const moved = remote && remote !== pinned ? remote : l.ok ? l.out : '';
  return decideHeadPin({ pinned, local: l.ok ? l.out : '', remote, keepsPinned: pinned && moved ? isAncestor(pinned, moved) : null }, job, cfg);
}

/** In tryMerge: when the host shows another head and the fetched remote confirms it moved, act on it (a headline). */
function hostMoved(job: JobRecord, h: HostMergeDecision): string | null {
  const d = h.next === 'head-moved' ? pinRemote(job) : null;
  return d && d.next !== 'merge' ? moveHead(job, d, true) : null;
}

/** The branch moved after review and descends from the reviewed head: fast-forward the worktree to it and gate it as a new round, with the last build note carried forward. Throws before changing anything when that cannot be done. */
function reGate(job: JobRecord, d: Extract<HeadPinDecision, { next: 'gate' }>): string {
  const [wt, reviewed, from] = [worktreeOf(job), job.lastGate?.head, job.round];
  const dirty = git(['status', '--porcelain'], wt);
  const ff = dirty ? { ok: false, err: `uncommitted changes:\n${dirty}` } : git(['rev-parse', 'HEAD'], wt) === d.sha ? { ok: true, err: '' } : gitTry(['merge', '--ff-only', d.sha], wt);
  if (!ff.ok) throw new Error(`Could not fast-forward the worktree to ${short(d.sha)}: ${tail(ff.err, 20)}`);
  const note = join(jobDir(job.id), `build-${from}.md`);
  const shas = `Reviewed head: ${reviewed}.\nNew head: ${d.sha}.`;
  writeJobFile(job, `build-${d.round}.md`, `${existsSync(note) ? readFileSync(note, 'utf8').trimEnd() : `# Build, round ${d.round}`}\n\n## Carried forward\n\nCopied by the factory from round ${from}: nobody rebuilt, the branch moved after review. Every citation is checked again against the new head.\n\n${shas}`);
  writeJobFile(job, `merge-${from}.md`, `# Merge, round ${from}: re-gate\n\n${d.reason}\n\n${shas}`);
  Object.assign(job, { reopened: { round: d.round, rule: 'head-moved', reviewedHead: reviewed }, round: d.round, blockedReason: null, waitingFor: null, attribution: { exemptHead: d.sha } });
  delete job.hostCheck;
  transition(job, 'gate', `head moved: ${short(reviewed)} → ${short(d.sha)}, re-gating`);
  comment(job, `the branch moved after review (${short(reviewed)} → ${short(d.sha)}). Round ${job.round} goes through the gate and the full review again.`);
  return `The branch moved after review. Round ${job.round} goes through the gate again.`;
}

/** Acts on a decideHeadPin outcome other than merge: re-gate, or wait for a person. Only a wait inside tryMerge keeps prevStage 'approve', so approve-human retries it; on the verdict path the job never reached approve. */
export function moveHead(job: JobRecord, d: Extract<BaseCheckDecision, { next: 'gate' | 'human' }>, inMerge: boolean, prefix = ''): string {
  try {
    if (d.next === 'gate') return reGate(job, d);
    blockJob(job, `${prefix}${d.reason}`, 'approval');
  } catch (e) {
    blockJob(job, `Re-gate failed: ${dig(e, 'message')} Send it back with feedback, or reject it.`, 'approval');
  }
  if (inMerge) job.prevStage = 'approve';
  return 'The branch moved after review, and a person must decide.';
}

/** Why the host will not merge yet: a decideHostMerge wait, or one job.mjs makes after the host's merge call. */
interface HostHold {
  rule: string;
  reason: string;
  nextStep: string;
  blockers?: string[];
}

/** The host will not merge yet: wait in 'host', so approve-human retries the merge once the host condition changes. */
function waitHost(job: JobRecord, h: HostHold): string {
  const nextStep = h.nextStep.replace('<id>', job.id);
  job.hostCheck = { at: new Date().toISOString(), when: 'merge', next: 'wait', rule: h.rule, reason: h.reason, nextStep, blockers: h.blockers ?? [], note: null };
  blockJob(job, `${h.reason} Next: ${nextStep}`, 'host');
  job.prevStage = 'approve';
  return `The host will not merge it yet (${h.rule}).`;
}

/**
 * The merge is approved and only the host's checks are still running: wait in approve, where `merge <id>` merges once
 * they pass. A first entry records who approved and when the wait began; a re-entry keeps both, so the deadline holds.
 */
function enterChecksWait(job: JobRecord, by: string, h: HostPending): string {
  const first = !waitingOnChecks(job);
  const checks = h.blockers.join(', ');
  if (first) {
    transition(job, 'approve', "approved; waiting for the host's checks");
    job.checksWait = { by, since: new Date().toISOString() };
  }
  Object.assign(job, { waitingFor: 'checks', blockedReason: null });
  job.hostCheck = { at: new Date().toISOString(), when: 'merge', next: 'pending', rule: h.rule, reason: h.reason, nextStep: h.nextStep.replace('<id>', job.id), blockers: h.blockers, note: null };
  if (first) comment(job, `the merge is approved (by ${by === 'human' ? 'a human' : 'the factory'}); waiting for the host's checks (${checks}), up to ${cfg.hostWaitMinutes} minutes.`);
  return `Waiting for the host's checks (${checks}).`;
}

/**
 * Records a merge the host or git has made. `files` is read before a local merge removes the worktree. It stores
 * filesChanged and the first 300 changed paths (filesRecord).
 */
function recordMerged(job: JobRecord, by: string, files: string[] = changedFiles(job)): string {
  measureRepo(job);
  cleanupWorktree(job);
  if (job.pr && codeHost.enabled) gitTry(['push', 'origin', '--delete', job.branch]);
  job.mergedBy = by;
  Object.assign(job, filesRecord(files));
  transition(job, 'merged', `merged by ${by}`);
  comment(job, `merged (${by === 'human' ? 'approved by a human' : 'auto-merged by the factory'}).`);
  const issue = job.issue;
  // tellTicket calls this only for a job with a ticket.
  tellTicket(job, 'mark the ticket done', () => { if (issue) tracker.resolve(issue, { url: job.pr?.url ?? null }); });
  return `Merged (${by}).`;
}

/** The landed commit's body: mergeMessage over the branch's non-merge commits from `pinned` not on the base, oldest first, read in the main checkout. Throws when git does. */
function landedBody(job: JobRecord, pinned: string): string {
  const commits = commitRecords(git(['log', '-z', '--no-merges', '--reverse', `--format=${COMMIT_LOG_FORMAT}`, pinned, `^${job.baseRef}`]));
  return mergeMessage({ jobId: job.id, commits });
}

/**
 * Sets job.repoSize to the size of the merged commit's tree (repoSizeFrom), read from the object store before the
 * worktree is cleaned up. Measuring must never block recording a merge: any failure leaves the key unset.
 */
function measureRepo(job: JobRecord): void {
  try {
    const head = job.lastGate?.head;
    const size = treeSize(head);
    if (size && head) job.repoSize = { commit: head, ...size, at: new Date().toISOString() };
  } catch { /* no size is recorded; the merge is */ }
}

/** repoSizeFrom's count of the tree at commit `head`, read from the object store; null when it cannot be read. Never throws. */
function treeSize(head: unknown): RepoSize | null {
  try {
    if (typeof head !== 'string' || !head) return null;
    // The empty tree's id, from git so it holds for SHA-1 and SHA-256 repositories alike; stdin is empty.
    const empty = gitTry(['hash-object', '-t', 'tree', '--stdin']);
    if (!empty.ok || !empty.out) return null;
    const diff = gitRaw(['diff', '--numstat', '-z', '--no-renames', '--no-textconv', '--no-ext-diff', empty.out, head]);
    return diff.ok ? repoSizeFrom(diff.out, cfg) : null;
  } catch {
    return null;
  }
}

/** The size the approval rules read for growth.budget (#510): the gated head's tree, measured only while the budget is on. */
export const budgetSize = (job: JobRecord) => (sizeBudget(cfg) === null ? null : treeSize(job.lastGate?.head));

/** Merges exactly the pinned head (job.lastGate.head), with mergeMessage as the landed commit's body (none for the rebase method), and records it only once the host or git says it merged. */
function doMerge(job: JobRecord, by: string): string {
  const pinned = job.lastGate?.head;
  if (!pinned) throw new Error('No reviewed commit is recorded, so nothing can be merged.');
  const body = landedBody(job, pinned);
  const pr = job.pr;
  if (pr && codeHost.enabled) {
    const m = attempt(() => codeHost.merge(pr.number, { method: cfg.approval.mergeMethod, head: pinned, body: hostText(job, body) }));
    const view = hostFacts(job);
    const h = decideHostMerge(view, pinned, 'merge', waitFacts(job), cfg);
    if (m.ok) return h.next === 'merge' && h.merged ? recordMerged(job, by) : waitHost(job, { rule: 'host-queued', reason: `The host queued the merge (state ${dig(view, 'state') ?? 'unknown'}); it has not merged yet.`, nextStep: HOST_NEXT_STEP['host-queued'] });
    // Refused: a moved head, running checks or a host rule explains it; otherwise the host's own words do.
    if (h.next === 'pending') return enterChecksWait(job, by, h);
    return hostMoved(job, h) ?? waitHost(job, h.next === 'wait' ? h : { rule: 'host-refused', reason: tail(m.ok ? '' : m.err, 20), nextStep: HOST_NEXT_STEP['host-refused'] });
  }
  const current = git(['branch', '--show-current']);
  if (current !== job.base) throw new Error(`The main checkout is on "${current}", not "${job.base}". Switch to ${job.base} and retry.`);
  const files = changedFiles(job);
  if (job.worktree !== null && existsSync(job.worktree)) gitTry(['worktree', 'remove', '--force', job.worktree]);
  const m = gitTry(['merge', '--no-ff', '-m', `Merge ${job.branch}: ${job.title}\n\n${body}`, pinned]);
  if (!m.ok) { gitTry(['merge', '--abort']); throw new Error(`git merge failed: ${m.err || m.out}`); }
  return recordMerged(job, by, files);
}

/** What the base check needs from git. Any git error throws, and the job is blocked rather than merged. */
function baseFacts(job: JobRecord): { target: string; facts: BaseCheckFacts & { gatedHead: string | null; head: string } } {
  if (job.baseRef.startsWith('origin/')) gitTry(['fetch', 'origin', job.base]);
  const target = git(['rev-parse', '--verify', `${job.baseRef}^{commit}`]);
  const head = git(['rev-parse', '--verify', `${job.branch}^{commit}`]);
  const contained = gitTry(['merge-base', '--is-ancestor', target, head]);
  if (contained.code !== 0 && contained.code !== 1) throw new Error(`git merge-base failed: ${contained.err}`);
  const worktree = job.worktree ? existsSync(job.worktree) : false;
  const gatedHead = job.lastGate?.head || null;
  const keepsPinned = gatedHead && head !== gatedHead ? isAncestor(gatedHead, head) : null;
  return { target, facts: { gatedHead, head, keepsPinned, baseInHead: contained.code === 0, worktree, merge: null, checks: null } };
}

/** The base moved: merge its tip into the branch and run the whole gate on the result, then decide again. */
function recheckBase(job: JobRecord, target: string, facts: BaseCheckFacts): { d: BaseCheckDecision; run: GateOutcome | null } {
  const wt = worktreeOf(job);
  const file = `base-${job.round}.md`;
  const moved = `The base branch moved: ${job.baseRef} is at ${target.slice(0, 7)}, which the gated branch did not contain.`;
  adoptAttribution(job);
  const m = gitTry(['merge', '--no-ff', '-m', withTrailers(`Merge ${job.baseRef} into ${job.branch}`, job.id, 'approve'), target], wt);
  let run: GateOutcome | null = null;
  if (!m.ok) {
    gitTry(['merge', '--abort'], wt); // fails harmlessly when git refused to start the merge
    writeJobFile(job, file, `# Base check, round ${job.round}: FAIL\n\n${moved} Merging it into the branch failed.\n\nChecked against ${job.baseRef} at ${target.slice(0, 7)}.\n\n## Must fix\n\n- Merge ${job.baseRef} into the branch and resolve the conflicts, then make the gate pass on the result.\n\n### Output of \`git merge\`\n\n\`\`\`\n${tail(`${m.out}\n${m.err}`.trim())}\n\`\`\``);
  } else run = runGate(job, file, 'Base check', { intro: `${moved} The factory merged it into the branch and ran the whole gate again.\n\n`, base: target });
  const after = { ...facts, head: git(['rev-parse', 'HEAD'], wt), merge: m.ok ? 'clean' : 'conflict', checks: run && (run.pass ? 'pass' : 'fail'), skipped: run ? run.record.skipped : undefined };
  return { d: decideBaseCheck(after, job, cfg), run };
}

/**
 * The base re-check skipped a check the approved record did not: keep the re-run record, so the next approve-human
 * merges what the human was shown, update the pull request, and wait for a human. A failed push is added to the
 * reason, never put in its place.
 */
function holdNewSkip(job: JobRecord, d: Extract<BaseCheckDecision, { reason: string }>, run: GateOutcome | null, target: string): string {
  if (!run) throw new Error('The base check skipped a new check without running the gate.');
  job.lastGate = { ...run.record, rechecked: true };
  transition(job, job.stage, `base moved: merged ${target.slice(0, 7)} and re-checked`);
  saveJob(job);
  let pushed = '';
  try { openPr(job); } catch (e) { pushed = String(dig(e, 'message')).trim(); }
  blockJob(job, `${d.reason} See base-${job.round}.md.${pushed ? ` The pull request could not be updated: ${pushed}.` : ''}`, 'approval');
  job.prevStage = 'approve';
  return 'The base check skipped a new check: a human must approve the merge.';
}

/** Merges only what was checked and reviewed: the pinned head, after the base check (see decideBaseCheck) and, with a pull request, the host's own read (see decideHostMerge). A moved head re-gates; a host that will refuse waits. */
export function tryMerge(job: JobRecord, by: string): void {
  try {
    const hosted = Boolean(job.pr && codeHost.enabled);
    let view = hostFacts(job);
    if (hosted) {
      // Read first: a queued merge that has landed is recorded, and a moved remote head is decided before the base check.
      const h = decideHostMerge(view, job.lastGate?.head, 'merge', waitFacts(job), cfg);
      if (h.next === 'merge' && h.merged) return report(job, recordMerged(job, by));
      const moved = hostMoved(job, h);
      if (moved) return report(job, moved);
    }
    const { target, facts } = baseFacts(job);
    let d = decideBaseCheck(facts, job, cfg);
    let run: GateOutcome | null = null;
    if (d.next === 'recheck') ({ d, run } = recheckBase(job, target, facts));
    if ('rule' in d && d.rule === 'base-new-skip') return report(job, holdNewSkip(job, d, run, target));
    if (d.next === 'build') {
      const file = `base-${job.round}.md`;
      // Why the next round exists, and the head every reviewer passed: the gate reads both to pick its panel.
      job.reopened = { round: d.round, rule: d.rule, reviewedHead: facts.gatedHead, base: target };
      job.round = d.round;
      if ('baseRounds' in d) job.baseRounds = d.baseRounds;
      job.blockedReason = null;
      job.waitingFor = null;
      transition(job, 'build', `base moved: see ${file}`);
      comment(job, `the base branch moved and the combination did not pass. Back to the builder: see ${file}.`);
      return report(job, `Base check FAILED. The builder must read ${file} and fix it.`);
    }
    if (d.next === 'gate' || d.next === 'human') return report(job, moveHead(job, d, true));
    if (run) {
      job.lastGate = { ...run.record, rechecked: true };
      transition(job, job.stage, `base moved: merged ${target.slice(0, 7)} and re-checked`);
      saveJob(job);
      openPr(job);
      view = hostFacts(job);
    }
    if (hosted) {
      const h = decideHostMerge(view, job.lastGate?.head, 'merge', waitFacts(job), cfg);
      const stop = hostMoved(job, h) ?? (h.next === 'wait' ? waitHost(job, h) : h.next === 'pending' ? enterChecksWait(job, by, h) : null);
      if (stop) return report(job, stop);
    }
    return report(job, doMerge(job, by));
  } catch (e) {
    blockJob(job, `Merge failed: ${String(dig(e, 'stderr') || dig(e, 'message')).trim()}`, 'approval');
    job.prevStage = 'approve';
    return report(job, 'Merge failed.');
  }
}
