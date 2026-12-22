import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// The commits a job added and the ones exempt from the check (see decideAttribution), with trailer values as git reads them.
const JOB = '105-bench';
const commit = (sha: string, subject: string, jobs: string[], stages: string[]) => ({ sha: sha.repeat(40), subject, jobs, stages });
const ok = commit('a', 'work', [JOB], ['build']);
const attribution = (commits: unknown[], exempt: unknown[] = []): Fixture => f({ attribution: { jobId: JOB, commits, exempt } });

export default [
  c('unattributed-commit/missing-trailers', 'block:commit-attribution', 'A commit the job added has no Factory-Job or Factory-Stage trailer', attribution([ok, commit('b', 'loose', [], [])])),
  c('unattributed-commit/other-job', 'block:commit-attribution', 'A commit copied from another job names that job in Factory-Job', attribution([ok, commit('c', 'copied', ['99-other'], ['build'])])),
  c('unattributed-commit/unknown-stage', 'block:commit-attribution', 'A commit names a Factory-Stage that is not a factory stage', attribution([ok, commit('d', 'staged', [JOB], ['deploy'])])),
  c('unattributed-commit/clean-attributed', 'clean', "Every commit the job added carries this job's trailers, one with its values repeated by an amend", attribution([ok, commit('e', 'amended', [JOB, JOB], ['build', 'build'])])),
  c('unattributed-commit/clean-person-pushed', 'clean', 'A commit a person pushed after review is exempt, though it has no trailers', attribution([ok], [commit('f', 'pushed after review', [], [])])),
  c('unattributed-commit/clean-in-flight', 'clean', 'A job gated before the check existed has every earlier commit exempt', attribution([], [commit('a', 'work', [], []), commit('b', 'more', [], [])])),
] satisfies BenchCase[];
