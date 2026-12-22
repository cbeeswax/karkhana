// The commands area of factory/lib/core.mts (#588): the decisions of the job program's commands as pure functions,
// which the command gathers the facts for and applies. So far the feedback, block and reject commands. Its public
// interface; callers import from core.mts, not from here.
export { decideBlock, decideFeedback, decideReject, nextFeedbackNumber } from './feedback.mts';
export type { BlockDecision, CommandJob, FeedbackDecision, FeedbackFollowUp, FeedbackInput, FlagInput, JobFileWrite, MistakeRecord, Refusal, RejectDecision, RejectInput, RejectStep, ResumeChanges, ResumeStage, SpecRoundStep } from './feedback.mts';
