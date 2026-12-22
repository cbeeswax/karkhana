// Part of the job program (factory/cli/job.mts): the feedback, block and reject commands (#582). What each decides is
// a pure function in factory/lib/core/commands/ (#588); a command here loads the job, gathers the facts, and applies
// the decision in the order it gives.
import {
  decideBlock,
  decideFeedback,
  decideReject,
} from '../../lib/core.mts';
import {
  gitTry,
  jobFileExists,
  jobFiles,
  writeJobFile,
} from '../../lib/env.mts';
import { cfg, codeHost, fail, tracker } from './session.mts';
import { loadJob } from './jobs.mts';
import { cleanupWorktree, hasOrigin } from './git.mts';
import { comment } from './host-text.mts';
import { blockJob, recordMistake, transition } from './transition.mts';
import { settleSpecRound } from './spec-rounds.mts';
import { report } from './briefs.mts';
import type { Args } from './args.mts';

export const feedbackCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  const decision = decideFeedback(job, {
    text: _.slice(1).join(' '),
    to: flags.to,
    earlierFeedback: jobFiles(job.id).filter((f) => f.startsWith('feedback-')).length,
    grillFileExists: jobFileExists(job.id, `grill-${job.specRound}.md`),
    cfg,
    now: Date.now(),
  });
  if (decision.kind === 'refuse') fail(decision.message);
  writeJobFile(job, decision.file.name, decision.file.content);
  if (decision.mistake) recordMistake(job, decision.mistake.stage, decision.mistake.kind, decision.mistake.detail);
  const then = decision.then;
  if (then.kind === 'report') return report(job, then.message);
  if (then.kind === 'refuse') fail(then.message);
  Object.assign(job, then.changes);
  if (then.specRound.kind === 'raise') {
    if (then.specRound.settle) settleSpecRound(job, then.specRound.settle);
    job.specRound = then.specRound.to;
  }
  Object.assign(job, then.cleared);
  transition(job, then.to, then.note);
  report(job, then.message);
};

export const blockCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  const decision = decideBlock(job, { reason: flags.reason });
  if (decision.kind === 'refuse') fail(decision.message);
  blockJob(job, decision.reason);
  report(job, decision.message);
};

export const rejectCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  // Asked only for a job with a pull request, the one case its answer is used in, so no other job runs git for it.
  const decision = decideReject(job, { reason: flags.reason, codeHostEnabled: codeHost.enabled, originExists: job.pr ? hasOrigin() : false, trackerEnabled: tracker.enabled, cfg });
  if (decision.kind === 'refuse') fail(decision.message);
  for (const step of decision.steps) {
    if (step.kind === 'close-pull') codeHost.closePull(step.number);
    else if (step.kind === 'transition') transition(job, 'rejected', step.note);
    else if (step.kind === 'cleanup-worktree') cleanupWorktree(job);
    else if (step.kind === 'delete-remote-branch') gitTry(['push', 'origin', '--delete', step.branch]);
    else if (step.kind === 'comment') comment(job, step.body);
    else if (step.kind === 'remove-label') tracker.removeLabel(step.issue, step.label);
    else report(job, step.message);
  }
};
