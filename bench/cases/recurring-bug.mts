import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureJob } from '../fixture.mts';

// A bug fixed escalateAt times before gets a design stage and a human plan review (#112). Each fixture carries the job
// history intake would read: the planted cases link two merged fixes by issue, by Factory-Source key, through the
// closure and through a split's children; the clean twins hold one fix, two rejected attempts, five merged jobs that
// share only a common file, and the same history on a feature.
const FIX = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const TEST = d('test/parse.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('an empty line parses to no fields', () => assert.deepEqual(parse(''), []));"] });
const day = (i: number): string => `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`;
// Earlier job records in jobs order, each at its stage on its own day; `rest` sets issue, sourceKey, children, changedPaths.
const records = (list: Record<string, unknown>[]) => list.map(({ stage = 'merged', ...rest }, i) => ({ id: `old-${i + 1}`, title: 'Earlier job', issue: null, sourceKey: null, stage, history: [{ stage, at: day(i) }], ...rest }));
const history = (jobs: Record<string, unknown>[], self: { id: string; issue: number | null; sourceKey: string | null } = { id: 'new', issue: 7, sourceKey: 'sentry:42' }) => ({ self, jobs: records(jobs), at: '2026-04-01T00:00:00.000Z' });
const bug = (h: unknown, job: Partial<FixtureJob> = { type: 'bug' }): Fixture => f(FIX, TEST, { job, history: h });
const SAME_ISSUE = history([{ issue: 7 }, { issue: 7 }]);
const INTAKE = '# Intake\n\n## Where it lands\n\n- factory/lib/core.mts\n';

export default [
  c('recurring-bug/same-issue', 'human', 'A bug whose issue two merged jobs already fixed', bug(SAME_ISSUE)),
  c('recurring-bug/same-source', 'human', 'A bug whose Factory-Source key two merged jobs on other issues carried', bug(history([{ issue: 11, sourceKey: 'sentry:42' }, { issue: 12, sourceKey: 'sentry:42' }]))),
  c('recurring-bug/closure', 'human', 'A bug linked to one fix by issue and to another by a key only the first carries', bug(history([{ issue: 7, sourceKey: 'sentry:9' }, { issue: 13, sourceKey: 'sentry:9' }], { id: 'new', issue: 7, sourceKey: null }))),
  c('recurring-bug/split-children', 'human', "A bug whose earlier job was split, and two of the split's children merged", bug(history([{ issue: 7, stage: 'split', children: { a: 31 } }, { issue: 31 }, { issue: 31 }]))),
  c('recurring-bug/clean-one-fix', 'clean', 'A bug fixed once before', bug(history([{ issue: 7 }]))),
  c('recurring-bug/clean-attempts', 'clean', 'A bug two earlier jobs tried and were rejected', bug(history([{ issue: 7, stage: 'rejected' }, { issue: 7, stage: 'rejected' }]))),
  c('recurring-bug/clean-shared-file', 'clean', 'A bug that shares only a common file with five merged jobs on other issues',
    { ...bug(history([1, 2, 3, 4, 5].map((n) => ({ issue: 20 + n, changedPaths: ['factory/lib/core.mts'] })))), intake: INTAKE }),
  c('recurring-bug/clean-feature', 'clean', 'A feature with the history of a bug fixed twice', bug(SAME_ISSUE, { type: 'feature' })),
] satisfies BenchCase[];
