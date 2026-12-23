// Part of factory/lib/core.mts, split by area: the config area. The job stage machine as data (#620): which stage a job
// may move to from which. transition() in factory/cli/job/transition.mts refuses a move this table does not list, and
// test/core-config-stage-moves.test.mts walks the table in every order. Callers import from core.mts, not from here.
import { isOneOf } from '../values.mts';
import { STAGES, TERMINAL } from './vocabulary.mts';
import type { Stage } from '../config-types.mts';

/** For each stage, the stages a job may move to from it. */
export type StageMoves = Readonly<Record<Stage, readonly Stage[]>>;

/**
 * The allowed moves. A stage that lists itself records a note without moving (the gate run again, a re-check in
 * approve, a second stop). Every unfinished stage can stop for a person or be rejected; a finished one never moves.
 * What a stopped job may resume into depends on the stage it was stopped in: see stageMoveRefusal.
 */
export const STAGE_MOVES: StageMoves = {
  intake: ['decompose', 'design', 'spec', 'needs-human', 'rejected'],
  decompose: ['split', 'needs-human', 'rejected'],
  design: ['spec', 'needs-human', 'rejected'],
  spec: ['grill', 'acceptance', 'build', 'needs-human', 'rejected'],
  grill: ['spec', 'acceptance', 'build', 'needs-human', 'rejected'],
  acceptance: ['build', 'needs-human', 'rejected'],
  build: ['gate', 'needs-human', 'rejected'],
  // Back to design when the gate reroutes the job; to itself when an interrupted gate is run again.
  gate: ['gate', 'design', 'build', 'review', 'needs-human', 'rejected'],
  // To gate when the branch moved after review and is gated as a new round.
  review: ['build', 'gate', 'approve', 'needs-human', 'rejected'],
  approve: ['approve', 'build', 'gate', 'merged', 'needs-human', 'rejected'],
  'needs-human': ['needs-human', 'rejected'],
  merged: [],
  rejected: [],
  split: [],
};

/** The stages a person's feedback can resume a stopped job into, whatever stage it was stopped in. */
export const FEEDBACK_RESUME: readonly ('intake' | 'design' | 'spec' | 'acceptance' | 'build')[] = ['intake', 'design', 'spec', 'acceptance', 'build'];

/** The row of `stage` in `table`, or null for a text that is not a stage. */
function row(table: StageMoves, stage: string | null | undefined): readonly Stage[] | null {
  return isOneOf(STAGES, stage) ? table[stage] : null;
}

/** Where a job stopped in `prev` may go: on stopping or rejection, into a stage feedback can name, back into `prev`, or on to a stage after `prev`. */
function fromStop(table: StageMoves, prev: string | null | undefined): readonly string[] {
  const left = isOneOf(STAGES, prev) && !isOneOf(TERMINAL, prev) && prev !== 'needs-human' ? [prev, ...table[prev]] : [];
  return [...new Set<string>([...table['needs-human'], ...FEEDBACK_RESUME, ...left])];
}

/**
 * Why a job may not move from `from` to `to`, or null when it may. `prev` is the stage the job left last (its
 * prevStage), read only for a job in needs-human. A `from` that is not a stage can only stop or be rejected.
 *
 * Requires: nothing; any text is taken for `from`, `to` and `prev`.
 * Ensures: null exactly when `to` is listed for `from` in `table` (for needs-human: in what fromStop gives for `prev`).
 */
export function stageMoveRefusal(from: string, to: string, prev?: string | null, table: StageMoves = STAGE_MOVES): string | null {
  const head = `A job cannot move from "${from}" to "${to}"`;
  if (isOneOf(TERMINAL, from)) return `${head}: a ${from} job is finished.`;
  const moves: readonly string[] = from === 'needs-human' ? fromStop(table, prev) : row(table, from) ?? table['needs-human'];
  if (moves.includes(to)) return null;
  const stopped = from === 'needs-human' && prev ? `Stopped in "${prev}", it` : `From "${from}" it`;
  return `${head}. ${stopped} can move to: ${moves.join(', ')}.`;
}
