import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, CorrectionTestFixture, Fixture } from '../fixture.mts';

// A person's correction of a merged job's lines becomes a proposed test (#696): a `test` draft the retro writes on a
// sighting that names the corrected job waits for a check at once, and that job's `learned` files its ticket, naming
// the correction by commit and repository path only. The probe counts a ticket due from learned that names every
// corrected commit and path and none of the person's words. The clean twins must not be filed at once: a test draft on
// a job nobody corrected, another kind of draft on a corrected job, and a correction that names only local paths.
const SHA = 'c0ffee1234567890c0ffee1234567890c0ffee12';
const TEXT = 'Retries are clamped to 0 through 5 with Math.max and Math.min in src/retry.js; never return a negative count.';
const DRAFT = 'In test/retry.test.mts, "retries never goes below zero": retries(-2) returns 0 and retries(9) returns 5.';
const WORDS = 'Clamp the retries properly this time';
const correction = (files: string[]) => ({ sha: SHA, at: '2026-12-02T00:00:00Z', files, lines: 2, focus: 2, subject: WORDS, author: 'A Person', email: ['a', 'example.com'].join('@') });
const job = (corrections: unknown[]) => ({ id: '41-add-retries', stage: 'merged', branch: 'factory/41-add-retries', round: 1, specRound: 1, learn: 'pending', corrections });
const lesson = { id: 'L4', text: TEXT, agents: ['builder'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' };
const run = (over: Partial<CorrectionTestFixture>): Fixture => f({ correctionTest: { action: 'add', id: undefined, flags: { text: TEXT, agents: 'builder', kind: 'test', draft: DRAFT }, memory: [], job: job([correction(['src/retry.js'])]), forbidden: [WORDS, 'A Person'], ...over } });

export default [
  c('correction-test/new-lesson', 'count', 'The retro adds a lesson with a test draft on the corrected job: filed by its learned at one sighting', run({})),
  c('correction-test/known-lesson', 'count', 'The retro sights a lesson seen once with a test draft on the corrected job: filed by its learned', run({ action: 'seen', id: 'L4', flags: { kind: 'test', draft: DRAFT }, memory: [lesson] })),
  c('correction-test/two-files', 'count', 'The correction changed code and docs: the ticket names both paths', run({ job: job([correction(['src/retry.js', 'docs/retry.md'])]) })),
  c('correction-test/clean-no-correction', 'clean', 'A test draft on a job nobody corrected waits for promoteAfter sightings', run({ job: job([]) })),
  c('correction-test/clean-other-kind', 'clean', 'A slop-rule draft on the corrected job is not a test, so it waits for promoteAfter sightings', run({ flags: { text: TEXT, agents: 'builder', kind: 'slop-rule', draft: DRAFT } })),
  c('correction-test/clean-local-paths', 'clean', 'A correction that names only local paths names nothing a ticket may carry', run({ job: job([correction(['C:/Users/someone/repo/src/retry.js', '/home/someone/src/retry.js'])]) })),
] satisfies BenchCase[];
