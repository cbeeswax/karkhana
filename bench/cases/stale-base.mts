import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureJob } from '../fixture.mts';

// The facts the merge step gathers before a merge (see decideBaseCheck). `gated` is the head the gate and reviewers saw.
const gated = 'a'.repeat(40);
const merged = 'b'.repeat(40);
const base = (over: Record<string, unknown>, job?: Partial<FixtureJob>): Fixture => f({ base: { gatedHead: gated, head: gated, baseInHead: false, worktree: true, merge: null, checks: null, ...over }, ...(job && { job }) });

// The facts the gate gathers before its checks (see decideGateBase): the base moved and the branch has work on it.
const gateBase = (merge: string): Fixture => f({ gateBase: { baseInHead: false, dirty: false, ahead: 1, merge } });

// A round reopened by a base conflict in a.txt, after code and qa both passed. The block is lines 2 to 6;
// markers are assembled at runtime so this file never looks like an unresolved merge.
const conflicted = ['one', `${'<'.repeat(7)} ours`, 'job', '='.repeat(7), 'main', `${'>'.repeat(7)} theirs`, 'seven', ''].join('\n');
const hunks = (path: string, ...headers: string[]): string => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...headers.flatMap((h) => [h, '-x', '+y'])].join('\n');
const panel = (files: string[], diff: string, reopened: { round: number; rule: string; [field: string]: unknown } | null = { round: 2, rule: 'base-conflict', reviewedHead: gated, base: merged }): Fixture => f({ panel: {
  job: { round: 2, reviewers: [{ name: 'code' }, { name: 'qa' }] },
  previous: { code: { verdict: 'pass' }, qa: { verdict: 'pass' } },
  reopened,
  resolution: { conflicted: ['a.txt'], files, diff, texts: { 'a.txt': conflicted } },
} });

export default [
  c('stale-base/merge-conflicts', 'block:base-conflict', 'The base moved and merging it into the branch conflicts', base({ merge: 'conflict' })),
  c('stale-base/repeated-conflict', 'block:base-conflict', 'A second base conflict at merge goes back to the builder: base-conflict rounds have their own cap', base({ merge: 'conflict' }, { round: 3, baseRounds: 2 })),
  c('stale-base/base-rounds-used', 'human', 'A base conflict after every base-conflict round is used goes to a human', base({ merge: 'conflict' }, { round: 4, baseRounds: 3 })),
  c('stale-base/combination-fails', 'block:base-checks', 'The base moved, merges cleanly, and the gate fails on the merged head', base({ head: merged, merge: 'clean', checks: 'fail' })),
  c('stale-base/branch-changed', 'block:head-moved', 'A commit was added to the branch after the gate and the reviews, so it is gated again', base({ head: merged, baseInHead: true, keepsPinned: true })),
  c('stale-base/pushed-after-review', 'block:head-moved', 'A commit was pushed to the pull request after review, so it is gated again', f({ pin: { pinned: gated, local: gated, remote: merged, keepsPinned: true } })),
  c('stale-base/clean-base-contained', 'clean', 'The base did not move since the gate', base({ baseInHead: true })),
  c('stale-base/clean-recheck-passes', 'clean', 'The base moved, merges cleanly, and the gate passes on the merged head', base({ head: merged, merge: 'clean', checks: 'pass' })),
  c('stale-base/gate-merge-conflicts', 'block:gate-base-conflict', 'At the gate, merging the moved base into the branch conflicts', gateBase('conflict')),
  c('stale-base/clean-gate-merges-moved-base', 'clean', 'At the gate, the moved base merges cleanly and the checks run on the result', gateBase('clean')),
  c('stale-base/resolution-edits-outside-block', 'reviewer:qa', 'A conflict-only round also edits a line outside the conflict block', panel(['a.txt'], hunks('a.txt', '@@ -2,5 +2 @@', '@@ -7 +3 @@'))),
  c('stale-base/resolution-edits-other-file', 'reviewer:qa', 'A conflict-only round resolves the conflict and also changes another file', panel(['a.txt', 'c.txt'], `${hunks('a.txt', '@@ -2,5 +2 @@')}\n${hunks('c.txt', '@@ -1 +1 @@')}`)),
  c('stale-base/clean-pure-resolution', 'clean', 'A conflict-only round changes only the lines inside the conflict block', panel(['a.txt'], hunks('a.txt', '@@ -2,5 +2 @@'))),
  c('stale-base/clean-normal-round', 'clean', 'A round that no base conflict reopened gets the full panel', panel(['a.txt', 'c.txt'], hunks('c.txt', '@@ -1 +1 @@'), null)),
] satisfies BenchCase[];
