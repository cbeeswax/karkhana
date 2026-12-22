// The next step (nextStep): what the orchestrator is told to do for a job as it is stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  nextStep,
} from '../factory/lib/core.mts';
import type { NextStep } from '../factory/lib/core/next/index.mts';

const facts = { config: DEFAULT_CONFIG, jobDir: '/jobs/j1', now: Date.parse('2026-12-21T00:00:00Z'), batch: null, localSplit: null };
const inReview = (reviewers: unknown[]) => ({ id: 'j1', stage: 'review', round: 1, specRound: 1, worktree: '/w/j1', reviewers, verdicts: {}, history: [] });

/** The tasks of an agents step; any other kind fails the test. */
function tasksOf(step: NextStep) {
  assert.ok(step.kind === 'agents', `a ${step.kind} step has no tasks`);
  return step.tasks;
}

test('a job in review gives one task per reviewer still to answer, each on its stored model', () => {
  const step = nextStep(inReview([{ name: 'code', model: 'opus' }, { name: 'qa', model: 'sonnet' }]), facts);
  assert.equal(step.kind, 'agents');
  assert.deepEqual(tasksOf(step).map((t) => [t.reviewer, t.model]), [['code', 'opus'], ['qa', 'sonnet']]);
});

test('a reviewer stored with no model is run on the medium reviewer model, so the job still has a next step', () => {
  const step = nextStep(inReview([{ name: 'code' }, { name: 'qa', model: 'sonnet' }]), facts);
  assert.deepEqual(tasksOf(step).map((t) => [t.reviewer, t.model]), [['code', DEFAULT_CONFIG.models.reviewer.medium], ['qa', 'sonnet']]);
});

test('a job in review with no reviewer list is refused by name', () => {
  assert.throws(() => nextStep({ ...inReview([]), reviewers: undefined }, facts), /job j1 is in review with no readable round or reviewer list/);
});
