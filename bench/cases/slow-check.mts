import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckRun, Fixture } from '../fixture.mts';

// A check whose run took more than twice its `baselineMs`, or whose `baselineMs` is not a whole number above 0, is
// named under `## Check timing` in the gate file (checkPace, renderCheckPace). It never fails the gate, so each is a flag.
const run = (over: CheckRun): Fixture => f({ checkPace: [{ cmd: 'npm test', set: 'main', code: 0, pass: true, ...over }] });

export default [
  c('slow-check/over-twice', 'flag', 'npm test took 21 minutes against a 10-minute baseline', run({ ms: 1260000, baselineMs: 600000 })),
  c('slow-check/failing-and-slow', 'flag', 'npm test failed after 30 minutes against a 10-minute baseline; the timing line is still written', run({ ms: 1800000, baselineMs: 600000, pass: false, code: 1 })),
  c('slow-check/bad-baseline', 'flag', 'The baseline is 0, which the gate shows as ignored', run({ ms: 1260000, baselineMs: 0 })),
  c('slow-check/clean-under-twice', 'clean', 'npm test took 19 minutes against a 10-minute baseline', run({ ms: 1140000, baselineMs: 600000 })),
  c('slow-check/clean-exactly-twice', 'clean', 'npm test took exactly twice its baseline, which is not more than twice', run({ ms: 1200000, baselineMs: 600000 })),
  c('slow-check/clean-no-baseline', 'clean', 'The check has no baselineMs, so nothing is compared', run({ ms: 1260000 })),
  c('slow-check/clean-no-time', 'clean', 'The result has no time, so it cannot be slow', run({ baselineMs: 600000 })),
] satisfies BenchCase[];
