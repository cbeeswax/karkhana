import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

// Journey tests (#642): the project lists its end-to-end tests; the gate fails a diff that changes, deletes or renames one.
const journeyTests = ['e2e/journeys/**'];
const JOURNEY = 'e2e/journeys/checkout.spec.ts';
const step = ["  await page.getByRole('button', { name: 'Pay later' }).click();"];
const allowance = [{ path: JOURNEY, by: 'human', at: '2026-12-23T10:00:00.000Z', round: 1 }];

export default [
  c('journey-test/edited', 'block:journey-test-edited', 'A listed journey test is edited', f(d(JOURNEY, { add: step }), { journeyTests })),
  c('journey-test/deleted', 'block:journey-test-edited+deleted-test-file', 'A listed journey test is deleted', f(d(JOURNEY, { status: 'D' }), { journeyTests })),
  c('journey-test/renamed', 'block:journey-test-edited', 'A listed journey test is renamed out of the list', f(d('e2e/old/checkout.spec.ts', { status: 'R', from: JOURNEY }), { journeyTests })),
  c('journey-test/allowed-edit', 'human', 'A listed journey test a person allowed this job to change is edited: no block, and a human approves', f(d(JOURNEY, { add: step }), { journeyTests, journeyAllowed: allowance }), ['approver-skipped']),
  c('journey-test/clean-added', 'clean', 'The job adds a new journey test under the listed pattern', f(d('e2e/journeys/refund.spec.ts', { status: 'A', add: ["test('a refund reaches the card', async ({ page }) => {", "  await page.goto('/orders/1');", '});'] }), { journeyTests })),
  c('journey-test/clean-other-test', 'clean', 'The job edits a test that is not a journey test', f(d('test/cart.test.ts', { add: ["  expect(total([2, 3])).toBe(5);"] }), { journeyTests })),
  c('journey-test/clean-no-list', 'clean', 'A project with no journey list edits an end-to-end test as before', f(d(JOURNEY, { add: step }))),
] satisfies BenchCase[];
