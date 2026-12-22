import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, BudgetCaps, Fixture, Job } from '../fixture.mts';

// Spending caps (#149): a job whose spend since its last grant reached its cap waits for a human before its next agent
// stage. Unpriced spend is charged at the highest rates of the price list, never as nothing. The diff is a plain docs
// change that fires nothing else.
const CAPS = { unit: 'usd', job: { default: { low: 10, medium: 20, high: 40 } } };
const rec = (o: Record<string, unknown>) => ({ source: 'transcript', model: 'claude-opus-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, stage: 'build', recordedAt: '2026-12-14T10:00:00.000Z', ...o });
const job = (usage: unknown[], o: Job = {}): Job => ({ type: 'feature', risk: 'low', stage: 'build', round: 1, verdicts: {}, usage, ...o });
const spent = (j: Job, caps: BudgetCaps = CAPS): Fixture => f(d('docs/notes.md', { add: ['A note.'] }), { budget: { job: j, caps } });
// The default unit: weighted tokens, which measure any model; and agent runs, which measure any CLI.
const TOKEN_CAPS = { job: { default: { low: 1e6, medium: 2e6, high: 3e6 } }, runs: { job: 3 } };
const visits = (n: number) => Array.from({ length: n }, (_, i) => ({ stage: i % 2 ? 'build' : 'spec', at: `2026-12-14T0${i}:00:00.000Z` }));

export default [
  c('overspend/over-cap', 'human', 'The job spent 12 USD at Opus rates against its 10 USD cap', spent(job([rec({ output: 6e5 })]))),
  c('overspend/unpriced-model', 'human', 'The spend is on a model the price list lacks, charged at the ceiling rates', spent(job([rec({ model: 'claude-unpriced', output: 3e5 })]))),
  c('overspend/malformed-grant', 'human', 'A grant with no number opens no fresh cap', spent(job([rec({ output: 6e5 })], { budgetGrants: [{ at: 'x', spent: 'all' }] }))),
  c('overspend/unrated-job', 'human', 'Before intake rated it, the job is held at the highest cap of its row', spent(job([rec({ output: 2.1e6 })], { risk: undefined, stage: 'design' }))),
  c('overspend/clean-under-cap', 'clean', 'The job spent 6 USD against its 10 USD cap', spent(job([rec({ output: 3e5 })]))),
  c('overspend/clean-after-grant', 'clean', 'Over the cap before a human granted a fresh one, under it since', spent(job([rec({ output: 6e5 })], { budgetGrants: [{ at: '2026-12-14T11:00:00.000Z', spent: 10 }] }))),
  c('overspend/clean-review-under-way', 'clean', 'Over the cap, but a verdict of the round is in: the round finishes', spent(job([rec({ output: 6e5 })], { stage: 'review', verdicts: { 1: { code: { verdict: 'pass' } } } }))),
  c('overspend/tokens-any-model', 'human', 'In weighted tokens, a model no price list holds: 300k output weighs 1.5M against a 1M cap', spent(job([rec({ model: 'gpt-5', output: 3e5 })]), TOKEN_CAPS)),
  c('overspend/runs-no-usage', 'human', 'A CLI that reports no tokens: three agent runs against a limit of three', spent(job([], { history: visits(3) }), TOKEN_CAPS)),
  c('overspend/clean-tokens-under-cap', 'clean', 'In weighted tokens: 2M cache reads weigh 100k, far under the cap', spent(job([rec({ cacheRead: 2e6 })], { history: visits(2) }), TOKEN_CAPS)),
  c('overspend/clean-gate', 'clean', 'Over the cap at the gate, which runs no agent', spent(job([rec({ output: 6e5 })], { stage: 'gate' }))),
] satisfies BenchCase[];
