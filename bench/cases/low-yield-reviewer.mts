import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureJob, Risk } from '../fixture.mts';

// #485: intake leaves out a reviewer that has caught almost nothing on this project (routing.yield). Skipping is the
// saving, not a problem found, so each planted case is a job where skipping would be unsafe and a brake must keep the
// reviewer: it caught problems here, the job is high risk, or the job falls in the audit sample. The clean twins: a
// low-yield reviewer that is left out, one with too few runs to judge, and a project that turned the rule off.
const history = (name: string, runs: number, fails: number) => Array.from({ length: runs }, (_, i) => ({ verdicts: { 1: { [name]: { verdict: i < fails ? 'fail' : 'pass' } } } }));
const code = d('src/report.js', { add: ['export const total = (rows) => rows.length;'] });
// A medium-risk refactor routes code, qa, security and architecture.
const job = (id: string, risk: Risk = 'medium'): Partial<FixtureJob> => ({ id, type: 'refactor', risk, pain: 'low', surfaces: ['logic'] });

export default [
  c('low-yield-reviewer/caught-before', 'reviewer:qa', 'qa failed 2 of 50 jobs here, so it stays on a medium-risk job', f(code, { job: job('Y3-job'), history: history('qa', 50, 2) })),
  c('low-yield-reviewer/high-risk', 'reviewer:qa', 'qa caught nothing in 50 jobs, but this job is high risk', f(code, { job: job('Y3-job', 'high'), history: history('qa', 50, 0) })),
  c('low-yield-reviewer/audited', 'reviewer:architecture', 'architecture caught nothing in 60 jobs, but this job is in the audit sample', f(code, { job: job('Y0-job'), history: history('architecture', 60, 0) })),
  c('low-yield-reviewer/clean-skipped', 'clean', 'qa caught nothing in 50 jobs and this medium-risk job is not audited: it is left out', f(code, { job: job('Y3-job'), history: history('qa', 50, 0) })),
  c('low-yield-reviewer/clean-too-few-runs', 'clean', 'qa ran only 30 times here: too few to judge, so nothing is decided', f(code, { job: job('Y3-job'), history: history('qa', 30, 0) })),
  c('low-yield-reviewer/clean-off', 'clean', 'A project with routing.yield off', f(code, { job: job('Y3-job'), history: history('qa', 50, 0), routing: { yield: null } })),
] satisfies BenchCase[];
