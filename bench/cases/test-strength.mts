import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// The project's test strength in the briefs (#674). A project whose checks cannot be trusted (none configured, a flaky
// check, an unreadable failure) or verify only in part (none recorded yet, too slow, no journey tests, the mutation
// check off) gets its spec, builder and full briefs listing the reason, which is counted. A strong project's list none.
const STRONG = { checks: ['npm test'], journeyTests: ['e2e/**'], mutation: { mode: 'flag' as const } };
const run = (over: Record<string, unknown> = {}) => ({ cmd: 'npm test', pass: true, ms: 2000, rating: { speed: 'fast', failure: null }, ...over });
const gated = (i: number, checks: unknown[], flaky?: unknown[]) => ({ id: `j-${i}`, updatedAt: `2026-12-${String(i).padStart(2, '0')}T10:00:00.000Z`, lastGate: { checks, ...(flaky ? { flaky } : {}) } });
const GOOD = [gated(1, [run()]), gated(2, [run({ pass: false, rating: { speed: 'fast', failure: 'tests' } })])];
const project = (jobs: unknown[], over: Record<string, unknown> = {}, reason?: string): Fixture =>
  f({ job: { stage: 'build', round: 1 }, testStrength: { jobs, ...STRONG, ...over, ...(reason ? { reason } : {}) } });

export default [
  c('test-strength/no-checks', 'count', 'No check is configured and no gate has recorded one: the briefs say nothing verifies a change', project([], { checks: [] }, 'none')),
  c('test-strength/flaky', 'count', 'A recent gate found a check flaky: the briefs say its result cannot be trusted', project([...GOOD, gated(3, [run()], [{ cmd: 'npm test', set: 'main', failing: ['adds'] }])], {}, 'flaky')),
  c('test-strength/unreadable', 'count', "A recent check failed without a readable failure: the briefs name it", project([...GOOD, gated(3, [run({ pass: false, rating: { speed: 'fast', failure: 'unreadable' } })])], {}, 'unreadable')),
  c('test-strength/too-slow', 'count', 'A check takes over ten minutes at the median: the briefs say it is too slow to run each round', project([gated(1, [run({ ms: 900_000, rating: { speed: 'too-slow', failure: null } })])], {}, 'tooSlow')),
  c('test-strength/no-journeys', 'count', 'No journey tests are listed: the briefs say so', project(GOOD, { journeyTests: [] }, 'noJourneys')),
  c('test-strength/mutation-off', 'count', 'The mutation check is off: the briefs say so', project(GOOD, { mutation: { mode: 'off' } }, 'mutationOff')),
  c('test-strength/unrecorded', 'count', 'Checks are configured but no gate has recorded one yet: the briefs say how they behave is unknown', project([], {}, 'unrecorded')),
  c('test-strength/clean-strong', 'clean', 'Checks configured and recorded, fast, readable and steady, with journeys and mutation on: no reason', project(GOOD)),
  c('test-strength/clean-detected', 'clean', 'No check in the config, but the gate ran detected checks: no reason', project(GOOD, { checks: [] })),
  c('test-strength/clean-old-flaky', 'clean', 'A flaky check older than the 20 most recent gated jobs no longer counts: no reason', project([gated(1, [run()], [{ cmd: 'npm test' }]), ...Array.from({ length: 20 }, (_, i) => gated(i + 2, [run()]))])),
] satisfies BenchCase[];
