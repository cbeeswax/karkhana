import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// The host's view of an approved merge that GitHub reports BLOCKED (see decideHostMerge). Checks that are only still
// running, or not yet reported on a fresh push, wait in approve; anything red, or a wait past hostWaitMinutes, goes to a human.
const P = 'a'.repeat(40);
const NOW = Date.parse('2026-12-08T12:00:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const run = (name: string, status: string, conclusion?: string) => ({ __typename: 'CheckRun', name, status, ...(conclusion && { conclusion }) });
const host = (statusCheckRollup: unknown[], wait = {}): Fixture => f({ host: {
  view: { state: 'OPEN', headRefOid: P, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', statusCheckRollup },
  pinned: P, when: 'merge', wait: { now: NOW, pushed: null, since: null, ...wait },
} });

export default [
  c('host-pending/failed-check', 'human', 'A required check failed', host([run('ci/test', 'COMPLETED', 'FAILURE')])),
  c('host-pending/failed-and-running', 'human', 'One check failed while another is still running', host([run('ci/lint', 'COMPLETED', 'FAILURE'), run('ci/test', 'IN_PROGRESS')])),
  c('host-pending/empty-rollup-old-push', 'human', 'The host reports no checks on a push older than hostWaitMinutes, so a rule blocks it', host([], { pushed: { head: P, at: iso(NOW - 31 * 60000) } })),
  c('host-pending/slow-checks', 'human', 'A check is still running after hostWaitMinutes of waiting', host([run('ci/test', 'IN_PROGRESS')], { since: iso(NOW - 31 * 60000) })),
  c('host-pending/clean-checks-running', 'clean', 'Checks that are only still running wait for the merge', host([run('ci/test', 'IN_PROGRESS'), run('ci/lint', 'QUEUED')])),
  c('host-pending/clean-status-expected', 'clean', 'A required status the host expects but has not had yet waits', host([{ __typename: 'StatusContext', context: 'ci/required', state: 'EXPECTED' }])),
  c('host-pending/clean-fresh-push', 'clean', 'The host reports no checks yet on a head the factory pushed a minute ago', host([], { pushed: { head: P, at: iso(NOW - 60000) } })),
] satisfies BenchCase[];
