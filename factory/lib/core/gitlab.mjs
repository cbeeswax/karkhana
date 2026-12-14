// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// The pure side of the GitLab adapter (factory/lib/gitlab.mjs): a merge request read from GitLab's REST API v4 turned
// into the view decideHostMerge reads (GitHub's field names), and a project member's access level turned into the
// role tracker.trusted lists, so the merge rules and the comment trust rule stay the same on either host.
import { isPlain } from './paths.mjs';

// detailed_merge_status values (GitLab 15.6+) and what decideHostMerge should make of each. Any other value blocks,
// so an unknown rule waits for a person rather than merging.
const SETTLING = ['checking', 'unchecked', 'preparing', 'approvals_syncing'];
const PIPELINE_RUNNING = ['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled'];

/** A head pipeline as one rollup entry: success and skipped are green, a running one is running, the rest is red. */
function pipelineCheck(p) {
  const status = typeof p.status === 'string' ? p.status : '';
  const name = `pipeline ${Number.isInteger(p.id) ? p.id : ''}`.trim();
  if (status === 'success') return { name, status: 'COMPLETED', conclusion: 'SUCCESS' };
  if (status === 'skipped') return { name, status: 'COMPLETED', conclusion: 'SKIPPED' };
  if (PIPELINE_RUNNING.includes(status)) return { name, status: 'IN_PROGRESS' };
  // failed, canceled and manual (a pipeline waiting for someone to start a job) all need a person.
  return { name, status: 'COMPLETED', conclusion: status ? status.toUpperCase() : 'UNKNOWN' };
}

/**
 * A GitLab merge request (GET /projects/:id/merge_requests/:iid) as `{ state, headRefOid, mergeable,
 * mergeStateStatus, reviewDecision, statusCheckRollup }`, the view decideHostMerge reads; null when `mr` is not an
 * object. A field GitLab leaves out maps to a value decideHostMerge treats as unreadable or blocked, never as clean.
 */
export function gitlabPullView(mr) {
  if (!isPlain(mr)) return null;
  const state = { opened: 'OPEN', merged: 'MERGED', closed: 'CLOSED', locked: 'CLOSED' }[mr.state] ?? '';
  const detail = typeof mr.detailed_merge_status === 'string' ? mr.detailed_merge_status : '';
  const conflict = mr.has_conflicts === true || detail === 'conflict';
  let status = 'BLOCKED';
  if (mr.draft === true || mr.work_in_progress === true || detail === 'draft_status') status = 'DRAFT';
  else if (conflict) status = 'DIRTY';
  else if (detail === 'need_rebase') status = 'BEHIND';
  else if (detail === 'mergeable') status = 'CLEAN';
  else if (SETTLING.includes(detail)) status = 'UNKNOWN';
  const reviewDecision = { not_approved: 'REVIEW_REQUIRED', requested_changes: 'CHANGES_REQUESTED' }[detail] ?? '';
  return {
    state,
    headRefOid: typeof mr.sha === 'string' ? mr.sha : null,
    mergeable: conflict ? 'CONFLICTING' : 'MERGEABLE',
    mergeStateStatus: status,
    reviewDecision,
    statusCheckRollup: isPlain(mr.head_pipeline) ? [pipelineCheck(mr.head_pipeline)] : [],
  };
}

/**
 * The role tracker.trusted compares for a GitLab project member's access level: Owner (50) is OWNER, Maintainer (40)
 * MEMBER, Developer (30) COLLABORATOR, as on GitHub the owner, an organization member and a collaborator with write
 * access; anyone else, a member below Developer or not a member at all, is NONE.
 */
export function gitlabRole(accessLevel) {
  if (!Number.isInteger(accessLevel)) return 'NONE';
  if (accessLevel >= 50) return 'OWNER';
  if (accessLevel >= 40) return 'MEMBER';
  if (accessLevel >= 30) return 'COLLABORATOR';
  return 'NONE';
}
