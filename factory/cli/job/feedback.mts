// Part of the job program (factory/cli/job.mts): the feedback, block and reject commands (#582).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { budgetGrant } from '../../lib/core.mts';
import {
  gitTry,
  jobDir,
  jobFiles,
  writeJobFile,
} from '../../lib/env.mts';
import { isOneOf } from '../../lib/core/values.mts';
import { cfg, codeHost, fail, isTerminal, tracker } from './session.mts';
import { loadJob } from './jobs.mts';
import { cleanupWorktree, hasOrigin } from './git.mts';
import { comment } from './host-text.mts';
import { blockJob, recordMistake, transition } from './transition.mts';
import { settleSpecRound } from './spec-rounds.mts';
import { report } from './briefs.mts';
import type { Args } from './args.mts';

export const feedbackCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  const text = _.slice(1).join(' ').trim();
  if (!text) fail('Usage: feedback <job> "<what the human said>" [--to <stage>]');
  if (isTerminal(job.stage)) fail(`Job ${job.id} is already ${job.stage}.`);
  const n = jobFiles(job.id).filter((f) => f.startsWith('feedback-')).length + 1;
  writeJobFile(job, `feedback-${n}.md`, `# Human feedback ${n}\n\nGiven while the job was in: ${job.stage}${job.blockedReason ? ` (${job.blockedReason})` : ''}\n\n${text}`);
  // Guidance on a pick waiting to start corrects nothing the factory did, so it is no mistake.
  if (job.waitingFor !== 'pick') recordMistake(job, job.stage === 'needs-human' ? job.prevStage : job.stage, job.waitingFor === 'answers' ? 'human-answer' : 'human-correction', text);
  if (job.stage !== 'needs-human') return report(job, `Feedback recorded as feedback-${n}.md.`);
  // Feedback on a job stopped at its cap resumes it with a fresh cap, so it does not stop again at once.
  if (job.waitingFor === 'budget') job.budgetGrants = [...(Array.isArray(job.budgetGrants) ? job.budgetGrants : []), budgetGrant(job, cfg)];
  const prev = job.prevStage;
  const to = flags.to || (prev === 'approve' || prev === 'review' || prev === 'gate' ? 'build' : prev === 'grill' ? 'spec' : prev);
  if (!isOneOf(['intake', 'design', 'spec', 'acceptance', 'build'], to)) fail(`Cannot resume into "${to}". Use --to intake, design, spec, acceptance or build.`);
  // Back to intake, the job is planned again: its next accept makes a new lesson set (this also repairs a broken one).
  if (to === 'intake') job.lessonSet = null;
  if (to === 'build' && (prev === 'approve' || prev === 'review')) job.round += 1;
  if (to === 'build') job.gateFailures = 0;
  job.gateSignatures = [];
  job.specSignatures = [];
  job.reviewSignatures = [];
  if (to === 'spec' && existsSync(join(jobDir(job.id), 'grill-' + job.specRound + '.md'))) {
    // A human's answer to the spec check's questions settles them; any other feedback that resumes the spec settles nothing.
    if (prev === 'grill' && job.waitingFor === 'answers') settleSpecRound(job, 'answered');
    job.specRound += 1;
  }
  job.blockedReason = null;
  job.waitingFor = null;
  transition(job, to, `human feedback ${n}`);
  report(job, `Feedback recorded as feedback-${n}.md. Job resumed.`);
};

export const blockCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  if (isTerminal(job.stage) || job.stage === 'needs-human') fail(`Job ${job.id} is ${job.stage}.`);
  blockJob(job, typeof flags.reason === 'string' && flags.reason ? flags.reason : 'Blocked by an agent. See the job files.');
  report(job, 'Blocked.');
};

export const rejectCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  if (isTerminal(job.stage)) fail(`Job ${job.id} is already ${job.stage}.`);
  const reason = typeof flags.reason === 'string' && flags.reason ? flags.reason : 'Rejected';
  if (job.pr && codeHost.enabled) codeHost.closePull(job.pr.number);
  transition(job, 'rejected', reason);
  cleanupWorktree(job);
  if (job.pr && hasOrigin()) gitTry(['push', 'origin', '--delete', job.branch]);
  comment(job, `rejected. ${reason}`);
  if (job.issue && tracker.enabled) tracker.removeLabel(job.issue, cfg.label);
  report(job, 'Rejected.');
};
