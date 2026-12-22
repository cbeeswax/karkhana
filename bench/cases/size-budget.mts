import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Issue #510: with growth.budget set, a job that adds net lines and brings the repository's tree over the budget needs
// a human at approval; a job that removes lines never does, and an unmeasured size fails closed. `repoLines` is the
// size of the tree at the gated head; the gate's stats give the job's net lines.
const code = d('src/report.js', { add: ['export const total = (rows) => rows.reduce((n, r) => n + r.amount, 0);'] });
const gate = (added: number, removed: number) => ({ none: false, checks: [], stats: { files: 1, added, removed } });
const fx = ({ budget = 10000, repoLines, added = 40, removed = 0 }: { budget?: number | null; repoLines?: number; added?: number; removed?: number } = {}): Fixture => f(code, { growth: { budget }, repoLines, gate: gate(added, removed), files: ['src/report.js'] });

export default [
  c('size-budget/over', 'human', 'The job adds 40 net lines and takes the repository to 10,040, past a budget of 10,000', fx({ repoLines: 10040 })),
  c('size-budget/far-over', 'human', 'The repository is already past its budget, and the job adds more', fx({ repoLines: 25000, added: 5, removed: 1 })),
  c('size-budget/unmeasured', 'human', 'The budget is on, but the size of the head could not be measured', fx({})),
  c('size-budget/clean-within', 'clean', 'The job grows the repository, and it stays within the budget', fx({ repoLines: 9000 })),
  c('size-budget/clean-at-budget', 'clean', 'The job takes the repository exactly to its budget', fx({ repoLines: 10000 })),
  c('size-budget/clean-shrinks', 'clean', 'The repository is over its budget, and this job removes more lines than it adds', fx({ repoLines: 25000, added: 10, removed: 60 })),
  c('size-budget/clean-off', 'clean', 'No budget is set, so size never holds a merge', fx({ budget: null, repoLines: 25000 })),
] satisfies BenchCase[];
