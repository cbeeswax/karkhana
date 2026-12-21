// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import { isPlain } from './paths.mts';
import {
  newSkipReason,
  roundsUsed,
} from './review.mjs';
import {
  MECHANICAL_KINDS,
  classifyBaseConflict,
} from './gate.mjs';
import {
  NOTES_LOCK_MAX_MS,
} from './context.mjs';
import { at, readable, under } from './values.mts';

export const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** A commit id as git or the host prints it, trimmed and lower-cased; null when it is not one. */
const readSha = (x) => (typeof x === 'string' && SHA.test(x.trim().toLowerCase()) ? x.trim().toLowerCase() : null);
const hostEnum = (x) => (typeof x === 'string' ? x.trim().toUpperCase() : '');
const SEND_BACK = 'Send it back with feedback, or reject it.';

/** Is the branch still at the pinned head (job.lastGate.head, what the gate and every reviewer passed)? remote: the fetched pull request head, or null locally. keepsPinned: the moved head descends from the pinned one. A move re-gates as a new round. */
export function decideHeadPin({ pinned, local, remote = null, keepsPinned = null }, job, cfg = DEFAULT_CONFIG) {
  const [P, L, R] = [readSha(pinned), readSha(local), readSha(remote)];
  const hasRemote = remote !== null && remote !== undefined;
  const short = (s) => String(s).slice(0, 7);
  if (!P) return { next: 'human', rule: 'head-unpinned', reason: `The job has no reviewed commit to merge, so nothing can be pinned. ${SEND_BACK}` };
  if (!L || (hasRemote && !R)) return { next: 'human', rule: 'head-unreadable', reason: `The branch head could not be read, so the factory cannot tell whether it is the reviewed commit ${short(P)}. ${SEND_BACK}` };
  if (L === P && (!hasRemote || R === P)) return { next: 'merge' };
  const sha = R && R !== P ? R : L;
  if ((L !== P && R && R !== P && R !== L) || keepsPinned !== true) {
    return { next: 'human', rule: 'head-diverged', reason: `The branch was reset or force-pushed: it is at ${short(sha)}, which does not build on the reviewed commit ${short(P)}. ${SEND_BACK}` };
  }
  if (!under(roundsUsed(job).review, cfg.maxRounds)) {
    return { next: 'human', rule: 'head-moved', reason: `The branch moved after review (reviewed ${short(P)}, now ${short(sha)}), and all ${cfg.maxRounds} rounds are used. ${SEND_BACK}` };
  }
  return { next: 'gate', rule: 'head-moved', round: job.round + 1, sha, reason: `The branch moved after review (reviewed ${short(P)}, now ${short(sha)}), so the new commit goes through the gate and review again.` };
}

/** What a person does about each host wait. host-queued and host-refused are made by job.mjs after `gh pr merge`. */
export const HOST_NEXT_STEP = {
  'host-closed': 'Reopen the pull request, then approve-human to retry; or reject.', 'host-draft': 'Mark it ready for review, then approve-human to retry.',
  'host-conflict': 'Send it back: feedback <id> "merge the base".', 'host-blocked': 'Clear what blocks it, then approve-human to retry.',
  'host-behind': 'approve-human to retry (the base check merges the base), or update the branch on the host.',
  'host-unreadable': 'Check the pull request on the host, then approve-human to retry.', 'host-queued': "Wait for the host's merge queue, then approve-human to record it.",
  'host-refused': 'Check the pull request on the host, then approve-human to retry; or reject.',
  'host-pending': 'Wait: `merge <id>` merges once the checks pass.',
  'host-slow-checks': 'Find out why the checks have not finished; once they pass, approve-human to retry.',
};
const GREEN_CONCLUSIONS = ['SUCCESS', 'NEUTRAL', 'SKIPPED'];
const RUNNING_STATUSES = ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED'];
/** The longest one `merge` run waits for the host's checks, and the least time between two reads of the host. */
export const HOST_WATCH_SLICE_MS = 8 * 60_000;
export const HOST_POLL_MS = 15_000;
/** A merge.lock older than this is stale even when its process looks alive: the pid may have been reused. */
export const MERGE_LOCK_MAX_MS = 60 * 60_000;

const green = (c) => (hostEnum(c?.status) === 'COMPLETED' && GREEN_CONCLUSIONS.includes(hostEnum(c?.conclusion))) || hostEnum(c?.state) === 'SUCCESS';
const checkName = (c) => String(c?.name ?? c?.context ?? 'an unnamed check').replace(LINE_BREAKERS, ' ').slice(0, 100);
/** A rollup entry is green, running or red; an unknown status or state is red, so it fails toward a human. */
function checkState(c) {
  if (!isPlain(c)) return 'red';
  if (green(c)) return 'green';
  const status = hostEnum(c.status);
  if (status) return RUNNING_STATUSES.includes(status) ? 'running' : 'red';
  return ['PENDING', 'EXPECTED'].includes(hostEnum(c.state)) ? 'running' : 'red';
}
/** Date.parse of a string, or null: a number or an array that Date.parse would read is not a recorded time. */
export const readTime = (v) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
/** hostWaitMinutes in milliseconds, or null when waiting is off. */
function waitMs(cfg) {
  const v = isPlain(cfg) ? cfg.hostWaitMinutes : undefined;
  return Number.isFinite(v) && v > 0 ? v * 60_000 : null;
}
/** now - Date.parse(at) when both are readable, else NaN, which fails every comparison. */
const ageOf = (now, at) => (Number.isFinite(now) && readTime(at) !== null ? now - readTime(at) : NaN);

/** What stops the host merging a BLOCKED pull request, as far as its view says. Never empty. */
function hostBlockers(view) {
  const blockers = [];
  const decision = hostEnum(view.reviewDecision);
  if (decision === 'REVIEW_REQUIRED') blockers.push('a required review');
  if (decision === 'CHANGES_REQUESTED') blockers.push('changes requested by a reviewer');
  const checks = Array.isArray(view.statusCheckRollup) ? view.statusCheckRollup : [];
  for (const c of checks.filter((x) => !green(x)).slice(0, 10)) blockers.push(checkName(c));
  return blockers.length ? blockers : ['a ruleset or another branch rule'];
}

/**
 * A BLOCKED pull request: does it wait for checks that are only still running (`pending`), or stop for a person?
 * facts: `{ now, pushed, since }` from job.mjs; a head the factory pushed less than hostWaitMinutes ago with no check
 * reported yet also waits, and a wait that began hostWaitMinutes ago (or whose start cannot be read) stops.
 */
function blockedByHost(view, pinned, facts, cfg) {
  const blockers = hostBlockers(view);
  const stop = (rule, reason, names = blockers) => ({ next: 'wait', rule, reason, nextStep: HOST_NEXT_STEP[rule], blockers: names });
  const blocked = stop('host-blocked', `The host blocks the merge: ${blockers.join(', ')}.`);
  const rollup = view.statusCheckRollup ?? [];
  const states = Array.isArray(rollup) ? Array.from(rollup, checkState) : ['red'];
  const ms = waitMs(cfg);
  if (ms === null || states.includes('red') || ['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(hostEnum(view.reviewDecision))) return blocked;
  const f = isPlain(facts) ? facts : {};
  const pushedAge = isPlain(f.pushed) && readSha(f.pushed.head) === readSha(pinned) ? ageOf(f.now, f.pushed.at) : NaN;
  const runningNames = rollup.filter((_, i) => states[i] === 'running').slice(0, 10).map(checkName);
  if (!runningNames.length && !(pushedAge >= 0 && pushedAge < ms)) return blocked;
  const names = runningNames.length ? runningNames : ['checks the host has not reported yet'];
  const age = ageOf(f.now, f.since);
  if (f.since === null || f.since === undefined || (age >= 0 && age < ms)) {
    return { next: 'pending', rule: 'host-pending', reason: `The host's checks are still running: ${names.join(', ')}.`, nextStep: HOST_NEXT_STEP['host-pending'], blockers: names };
  }
  if (age >= ms) return stop('host-slow-checks', `The host's checks are still running after ${Math.floor(age / 60_000)} minutes: ${names.join(', ')}.`, names);
  return stop('host-slow-checks', `The host's checks are still running, and when the factory began waiting for them cannot be read: ${names.join(', ')}.`, names);
}

/** How long one `merge` run waits now: at most HOST_WATCH_SLICE_MS, and never past the wait's deadline. arg: `{ now, since }`. */
export function hostWaitSlice(arg, cfg = DEFAULT_CONFIG) {
  const ms = waitMs(cfg);
  const since = isPlain(arg) ? readTime(arg.since) : null;
  if (ms === null || since === null || !Number.isFinite(arg.now) || arg.now < since) return 0;
  return Math.min(HOST_WATCH_SLICE_MS, Math.max(0, since + ms - arg.now));
}

/** When a wait that began at `since` goes to a person (ISO), or null when waiting is off or that cannot be worked out. */
export function hostWaitDeadline(since, cfg = DEFAULT_CONFIG) {
  const [ms, t] = [waitMs(cfg), readTime(since)];
  const end = ms === null || t === null ? NaN : t + ms;
  return Number.isFinite(end) && Number.isFinite(new Date(end).getTime()) ? new Date(end).toISOString() : null;
}

/** Is this job's merge approved and waiting for the host's checks, so `merge` may run it without the approver deciding again? */
export function waitingOnChecks(job) {
  return isPlain(job) && job.stage === 'approve' && job.waitingFor === 'checks' && isPlain(job.checksWait) && ['factory', 'human'].includes(job.checksWait.by);
}

/** Is a lock file's text `{ pid, at }` held: a positive integer pid that alive(pid) says is running, taken under maxMs ago. */
function lockHeld(text, now, alive, maxMs) {
  if (typeof text !== 'string' || typeof alive !== 'function') return false;
  let lock;
  try { lock = JSON.parse(text); } catch { return false; }
  if (!isPlain(lock) || !Number.isInteger(lock.pid) || lock.pid <= 0) return false;
  const age = ageOf(now, lock.at);
  if (!(age >= 0 && age < maxMs)) return false;
  try { return alive(lock.pid) === true; } catch { return false; }
}

/** Does a live `merge` run hold this job's merge.lock? text: the lock file; alive(pid): is that process running. Never throws. */
export function mergeLockHeld(text, now, alive) {
  return lockHeld(text, now, alive, MERGE_LOCK_MAX_MS);
}

/** Does a live `note` or `prose` command hold the memory file lock whose text this is (taken under NOTES_LOCK_MAX_MS ago)? Never throws. */
export function notesLockHeld(text, now, alive) {
  try { return lockHeld(text, now, alive, NOTES_LOCK_MAX_MS); } catch { return false; }
}

/**
 * Will the host merge the pinned head? view: `gh pr view`'s parsed JSON, or null. when: 'approve' or 'merge'.
 * facts `{ now, pushed, since }` and cfg (hostWaitMinutes) decide whether a BLOCKED view only waits for running checks.
 */
export function decideHostMerge(view, pinned, when, facts, cfg = DEFAULT_CONFIG) {
  if (view === null || view === undefined) return { next: 'merge', note: 'the host could not be read' };
  const wait = (rule, reason, blockers = []) => ({ next: 'wait', rule, reason, nextStep: HOST_NEXT_STEP[rule], blockers });
  const plain = typeof view === 'object' && !Array.isArray(view);
  const oid = plain ? readSha(view.headRefOid) : null;
  const state = plain ? hostEnum(view.state) : '';
  if (!oid || !['OPEN', 'CLOSED', 'MERGED'].includes(state)) return wait('host-unreadable', 'The host answered, but its view of the pull request has no readable head or state.');
  if (oid !== readSha(pinned)) return { next: 'head-moved', remote: oid };
  if (state === 'MERGED') return { next: 'merge', merged: true, note: 'already merged' };
  if (state === 'CLOSED') return wait('host-closed', 'The pull request is closed on the host.');
  const status = hostEnum(view.mergeStateStatus);
  if (status === 'DRAFT') return wait('host-draft', 'The pull request is a draft.');
  if (hostEnum(view.mergeable) === 'CONFLICTING' || status === 'DIRTY') return wait('host-conflict', 'The pull request conflicts with its base on the host.');
  if (status === 'BEHIND' && when === 'approve') return { next: 'merge', note: 'the base check will bring the branch up to date' };
  if (status === 'BEHIND') return wait('host-behind', 'The host requires the branch to be up to date with its base, and it is behind.');
  if (status === 'BLOCKED') return blockedByHost(view, pinned, facts, cfg);
  if (status === 'UNSTABLE') return { next: 'merge', note: 'checks that are not required are failing' };
  if (status === 'UNKNOWN') return { next: 'merge', note: 'the host has not worked out mergeability yet' };
  return { next: 'merge' };
}

/**
 * Before a merge: is what was gated still what will merge? job.mjs gathers the facts; this decides.
 * Called once with merge and checks null, and again after a re-check with both filled in.
 * Only a clean merge the script made, gated green, skips another review: it adds no lines of the job's own.
 */
export function decideBaseCheck({ gatedHead, head, keepsPinned = null, baseInHead, worktree, merge, checks, skipped }, job, cfg = DEFAULT_CONFIG) {
  if (merge === 'conflict') {
    const { base } = roundsUsed(job);
    if (under(base, cfg.maxBaseRounds)) return { next: 'build', rule: 'base-conflict', reviewAgain: true, round: job.round + 1, baseRounds: base + 1 };
    const why = readable(base, cfg.maxBaseRounds)
      ? `all ${cfg.maxBaseRounds} base-conflict rounds (maxBaseRounds) are used`
      : "the base-conflict round cap (maxBaseRounds) or the job's count of base-conflict rounds cannot be read";
    return { next: 'human', rule: 'base-conflict', reviewAgain: true, reason: `The base branch moved and merging it into the branch conflicts, and ${why}.` };
  }
  if (checks === 'fail') {
    if (under(roundsUsed(job).review, cfg.maxRounds)) return { next: 'build', rule: 'base-checks', reviewAgain: true, round: job.round + 1 };
    return { next: 'human', rule: 'base-checks', reviewAgain: true, reason: `The base branch moved and the gate fails on the merged head, and all ${cfg.maxRounds} rounds are used.` };
  }
  if (merge === 'clean' && checks === 'pass') {
    // A skip on a record no human saw never merges.
    const reason = newSkipReason(skipped, job);
    return reason ? { next: 'human', rule: 'base-new-skip', reason } : { next: 'merge', recheck: true, reviewAgain: false };
  }
  if (merge === 'clean') throw new Error('A clean merge of the base must be gated before it is decided.');
  // The branch moved after the gate: decideHeadPin re-gates it, or asks a human.
  if (gatedHead && head !== gatedHead) return decideHeadPin({ pinned: gatedHead, local: head, keepsPinned }, job, cfg);
  if (baseInHead) return { next: 'merge', recheck: false };
  if (!worktree) return { next: 'human', rule: 'base-unchecked', reason: 'The base branch moved and the worktree is gone, so the merged result cannot be checked. Send it back with feedback, or reject it.' };
  return { next: 'recheck' };
}

// ---------------------------------------------------------------- the base at the gate, and each round's review panel

/**
 * At the gate: does a moved base need merging before the checks run? job.mjs gathers the facts; this decides.
 * Called first with merge null, and again with merge filled in when a merge was tried.
 * The factory never merges into a dirty tree, into a branch with nothing built, or above a commit that fails the attribution check (unattributed present and anything but the number 0): the gate fails on those itself.
 * A conflict with `conflicted` (an array of job.mjs's conflict facts) that classifyBaseConflict finds mechanical is
 * resolved by the gate itself (`next: 'resolve'`); without the array the answer is today's.
 */
export function decideGateBase({ baseInHead, dirty, ahead, merge, conflicted, bench, unattributed }, kinds = MECHANICAL_KINDS) {
  if (merge === 'conflict') {
    if (!Array.isArray(conflicted)) return { next: 'build', rule: 'gate-base-conflict' };
    const resolution = classifyBaseConflict(conflicted, kinds, { bench });
    if (resolution.mechanical) return { next: 'resolve', rule: 'gate-base-mechanical', resolution };
    return { next: 'build', rule: 'gate-base-conflict', refused: resolution.refused };
  }
  if (merge === 'clean' || dirty || !ahead || baseInHead) return { next: 'gate' };
  if (unattributed !== undefined && unattributed !== 0) return { next: 'gate' };
  return { next: 'merge' };
}


// ---------------------------------------------------------------- the base branch a job is cut from

const BRANCH_CHARS = /^[A-Za-z0-9._/-]{1,255}$/;

/**
 * A branch name the code host gave, when it is plain enough to pass to git and print.
 * Ensures (AC1): returns `value` unchanged when it is a string of 1 to 255 ASCII letters, digits, `.`, `_`, `-` or `/`
 * that git would accept as a branch (no leading `-`, `.` or `/`, no trailing `/` or `.`, no `..`, `//`, `/.` or `.lock/`,
 * no trailing `.lock`, not `HEAD`); `null` for anything else. Never throws.
 */
export function branchName(value) {
  if (typeof value !== 'string' || !BRANCH_CHARS.test(value)) return null;
  if (/^[-./]/.test(value) || /[/.]$/.test(value) || value.endsWith('.lock') || value === 'HEAD') return null;
  return ['..', '//', '/.', '.lock/'].some((part) => value.includes(part)) ? null : value;
}

/** A trimmed non-empty string, or null. */
const filled = (x) => (typeof x === 'string' && x.trim() ? x.trim() : null);

/**
 * The branch a job is cut from or a release is tagged on, and where it came from.
 * facts: `{ configured, host, originHead, current }`: the `baseBranch` setting, the code host's default branch, the
 * output of `git symbolic-ref --short refs/remotes/origin/HEAD` and of `git branch --show-current`, each null when unknown.
 * Ensures (AC2): returns `{ branch, source, note }` from the first of config, host (only a name `branchName` accepts),
 * origin-head, current and `main` that applies; a non-plain `facts` gives `main`. Never throws.
 * Ensures (AC3): `note` names the `git remote set-head` fix when the host's branch is taken and origin/HEAD points elsewhere.
 */
export function pickBaseBranch(facts) {
  const f = isPlain(facts) ? facts : {};
  if (typeof f.configured === 'string' && f.configured) return { branch: f.configured, source: 'config', note: null };
  const head = filled(f.originHead)?.replace(/^origin\//, '') || null;
  const host = branchName(f.host);
  if (host) {
    const note = head && head !== host
      ? `The base branch is ${host}, the code host's default branch, but origin/HEAD in this checkout points at ${head}. To bring it in step, run: git remote set-head origin ${host}`
      : null;
    return { branch: host, source: 'host', note };
  }
  if (head) return { branch: head, source: 'origin-head', note: null };
  const current = filled(f.current);
  if (current) return { branch: current, source: 'current', note: null };
  return { branch: 'main', source: 'default', note: null };
}
