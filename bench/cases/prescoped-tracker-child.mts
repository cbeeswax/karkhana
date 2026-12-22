import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// A tracker split's child skips intake only when exactly one split parent recorded its issue, the issue has not run as
// a job, and the recorded classification is valid (decideTrackerChildIntake). Each planted case breaks one of those, so
// the child must run intake instead; the clean twins are a recorded child and three issues that simply run intake.
const RATED = { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] };
const ONE = { id: '7-add-a', title: 'Add a', issue: 7, stage: 'split', children: { api: 101 }, childClassifications: { api: RATED } };
const child = (jobs: unknown[]): Fixture => f({ trackerChild: { issue: 101, jobs } });
const unrecorded = Object.fromEntries(Object.entries(ONE).filter(([k]) => k !== 'childClassifications'));

export default [
  c('prescoped-tracker-child/two-parents', 'block:ambiguous-parent', 'Two split jobs both record issue #101 as a child, so neither rating can be trusted', child([ONE, { ...ONE, id: '9-add-b', issue: 9 }])),
  c('prescoped-tracker-child/two-keys', 'block:ambiguous-parent', 'One split job records issue #101 under two ticket keys', child([{ ...ONE, children: { api: 101, web: 101 }, childClassifications: { api: RATED, web: RATED } }])),
  c('prescoped-tracker-child/already-run', 'block:already-run', 'Issue #101 already ran as a job, so a re-run must not reuse the rating', child([ONE, { id: '101-billing-api', issue: 101, stage: 'merged' }])),
  c('prescoped-tracker-child/invalid-rating', 'block:invalid-classification', 'The recorded rating gives a risk that is not low, medium or high', child([{ ...ONE, childClassifications: { api: { ...RATED, risk: 'severe' } } }])),
  c('prescoped-tracker-child/clean-recorded', 'clean', 'One split recorded issue #101 with a valid rating: the child starts planned', child([ONE])),
  c('prescoped-tracker-child/clean-no-parent', 'clean', 'No split recorded issue #101: it runs intake, which is not a refusal', child([])),
  c('prescoped-tracker-child/clean-unrecorded', 'clean', 'A split made before ratings were recorded (no childClassifications): the child runs intake', child([unrecorded])),
  c('prescoped-tracker-child/clean-string-number', 'clean', 'A hand-edited "101" is not the number the split wrote: the issue runs intake', child([{ ...ONE, children: { api: '101' } }])),
] satisfies BenchCase[];
