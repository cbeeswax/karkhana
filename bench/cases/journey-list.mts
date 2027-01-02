import { credential, defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// #722: the journey list. A person checks the proposed list before any journey is built, one journey is built at a
// time, a journey test must be one the gate holds as such (journeyTests), and a failing new test stops for a person.
// Planted: building before a person checked the list, a second journey while one is building, a pass with a test
// outside journeyTests, a dispute, a secret in a proposed title, and the ticket asked for before a journey is building.
// With a journey command configured (journeys.command), a pass rests on the last run of the suite: planted, a pass with
// no run, after a failed run and after a run on another commit, and a run with no command configured.
// Clean: the article's order followed, a dropped journey, a second proposal after the check with --again, every
// journey built until nothing is left, the hardest journey built as a job from its ticket (`brief`), a pass after a
// passing run on HEAD, and a failing run fixed and run again before the pass.
// #723: each passing journey broken on purpose once (`journeys break`). Planted: a journey that still passes with its
// feature disabled, a break with journeys.breaks off, a break after the suite failed on HEAD, and a restore that leaves
// the tree changed. Clean: every journey caught in env mode and in commands mode, and a timeout recorded as cannot tell.
const entry = (id: string, title = `Journey ${id}`) => ({ id, title, why: `A broken ${id} wakes someone at night.`, failures: [`${id} fails silently`] });
const PROPOSAL = [entry('sign-in', 'Sign in with email'), entry('checkout', 'Pay for a cart'), entry('search', 'Find a product')];
const list = (steps: string[][], extra: Omit<NonNullable<Fixture['journeyList']>, 'steps' | 'proposal'> & { proposal?: unknown } = {}): Fixture => f({ journeyList: { proposal: PROPOSAL, journeyTests: ['e2e/**'], files: ['e2e/checkout.spec.ts', 'e2e/sign-in.spec.ts', 'e2e/search.spec.ts', 'tests/ui/checkout.spec.ts'], steps, ...extra } });
const CHECKED = [['propose', '--file', 'p.json'], ['check', '--first', 'checkout']];
const HEAD = 'c'.repeat(40);
const COMMAND = { command: 'npx playwright test', head: HEAD };
const PASS_CHECKOUT = ['pass', 'checkout', '--test', 'e2e/checkout.spec.ts'];
// Two journeys passing after one passing run on HEAD, then a break of both.
const TWO_PASSING = [...CHECKED, ['start', 'checkout'], ['run'], PASS_CHECKOUT, ['start', 'sign-in'], ['pass', 'sign-in', '--test', 'e2e/sign-in.spec.ts']];
const BREAK_BOTH = [...TWO_PASSING, ['break']];

export default [
  c('journey-list/unchecked-start', 'block:journey-unchecked', 'A journey started before a person checked the list is refused', list([['propose', '--file', 'p.json'], ['start', 'checkout']])),
  c('journey-list/second-building', 'block:journey-second-building', 'A second journey started while one is building is refused', list([...CHECKED, ['start', 'checkout'], ['start', 'sign-in']])),
  c('journey-list/test-outside', 'block:journey-test-unlisted', 'A pass with a test that matches no journeyTests pattern is refused', list([...CHECKED, ['start', 'checkout'], ['pass', 'checkout', '--test', 'tests/ui/checkout.spec.ts']])),
  c('journey-list/dispute', 'human', 'A failing new journey test stops for a person: is the test wrong or the app?', list([...CHECKED, ['start', 'checkout'], ['dispute', 'checkout', '--reason', 'the total shows 0 after paying']])),
  c('journey-list/secret-title', 'block:journey-invalid-proposal', 'A proposed title holding a token is refused, never stored', list([['propose', '--file', 'p.json']], { proposal: [{ ...entry('sign-in'), title: `sign in with ${credential('github')}` }] })),
  c('journey-list/brief-before-start', 'block:journey-not-building', 'The ticket asked for before any journey is building is refused', list([...CHECKED, ['next'], ['brief']])),
  c('journey-list/run-missing', 'block:journey-run-missing', 'With a journey command configured, a pass with no run of the suite is refused', list([...CHECKED, ['start', 'checkout'], PASS_CHECKOUT], COMMAND)),
  c('journey-list/run-failed', 'block:journey-run-failed', 'With a journey command configured, a pass after a failed run of the suite is refused', list([...CHECKED, ['start', 'checkout'], ['run'], PASS_CHECKOUT], { ...COMMAND, runs: [{ passed: false, commit: HEAD }] })),
  c('journey-list/run-stale', 'block:journey-run-stale', 'With a journey command configured, a pass after a run on another commit is refused', list([...CHECKED, ['start', 'checkout'], ['run'], PASS_CHECKOUT], { ...COMMAND, runs: [{ passed: true, commit: 'd'.repeat(40) }] })),
  c('journey-list/run-no-command', 'block:journey-no-command', 'A run of the journey suite with no journey command configured is refused', list([...CHECKED, ['start', 'checkout'], ['run']])),
  c('journey-list/break-survived', 'human', 'A journey whose suite still passes with its feature disabled is reported to a person', list(BREAK_BOTH, { ...COMMAND, breaks: 'env', breakRuns: [{ suite: 1 }, { suite: 0 }] })),
  c('journey-list/break-off', 'block:journey-breaks-off', 'A break with journeys.breaks off is refused with the lines to add', list(BREAK_BOTH, COMMAND)),
  c('journey-list/break-after-failed-run', 'block:journey-run-failed', 'A break after the suite failed on HEAD is refused, so a failure would mean the break and nothing else', list([...TWO_PASSING, ['run'], ['break']], { ...COMMAND, breaks: 'env', runs: [{ passed: true, commit: HEAD }, { passed: false, commit: HEAD }] })),
  c('journey-list/break-restore-dirty', 'block:journey-restore-failed', 'A restore that leaves tracked files changed stops the breaks at once', list(BREAK_BOTH, { ...COMMAND, breaks: 'commands', breakRuns: [{ suite: 1, dirtyAfter: true }] })),
  c('journey-list/clean-order', 'clean', 'Proposed, checked by a person, the hardest built first, then the next', list([...CHECKED, ['next'], ['start', 'checkout'], ['pass', 'checkout', '--test', 'e2e/checkout.spec.ts'], ['next'], ['start', 'sign-in'], ['pass', 'sign-in', '--test', 'e2e/sign-in.spec.ts']])),
  c('journey-list/clean-drop', 'clean', 'A person drops a journey and names the first; the rest are built', list([['propose', '--file', 'p.json'], ['check', '--drop', 'search', '--first', 'sign-in'], ['start', 'sign-in'], ['pass', 'sign-in', '--test', 'e2e/sign-in.spec.ts'], ['start', 'checkout'], ['pass', 'checkout', '--test', 'e2e/checkout.spec.ts'], ['next']])),
  c('journey-list/clean-again', 'clean', 'A second proposal after the check with --again keeps the passing journey', list([...CHECKED, ['start', 'checkout'], ['pass', 'checkout', '--test', 'e2e/checkout.spec.ts'], ['propose', '--again', '--file', 'p.json'], ['check'], ['next'], ['start', 'sign-in']])),
  c('journey-list/clean-done', 'clean', 'Every accepted journey built one at a time, a test path written with backslashes; next says nothing is left', list([...CHECKED, ['start', 'checkout'], ['pass', 'checkout', '--test', 'e2e\\checkout.spec.ts'], ['start', 'sign-in'], ['pass', 'sign-in', '--test', 'e2e/sign-in.spec.ts'], ['start', 'search'], ['pass', 'search', '--test', 'e2e/search.spec.ts'], ['next'], ['show']])),
  c('journey-list/clean-brief', 'clean', 'The building journey\'s ticket is printed, the job built from it merges, and the journey passes', list([...CHECKED, ['next'], ['start', 'checkout'], ['brief'], ['pass', 'checkout', '--test', 'e2e/checkout.spec.ts'], ['next']])),
  c('journey-list/clean-run', 'clean', 'With a journey command configured, the suite passes on HEAD and the building journey passes', list([...CHECKED, ['start', 'checkout'], ['run'], PASS_CHECKOUT, ['next']], { ...COMMAND, runs: [{ passed: true, commit: HEAD }] })),
  c('journey-list/clean-run-again', 'clean', 'A failing run while the journey builds, the test fixed and run again on HEAD, then the pass', list([...CHECKED, ['start', 'checkout'], ['run'], ['run'], PASS_CHECKOUT], { ...COMMAND, runs: [{ passed: false, commit: HEAD }, { passed: true, commit: HEAD }] })),
  c('journey-list/clean-break-env', 'clean', 'Every passing journey broken through the environment fails the suite: all caught', list(BREAK_BOTH, { ...COMMAND, breaks: 'env', breakRuns: [{ suite: 1 }, { suite: 2 }] })),
  c('journey-list/clean-break-commands', 'clean', 'Every passing journey broken by the break command fails the suite, and the restore puts it back: all caught', list(BREAK_BOTH, { ...COMMAND, breaks: 'commands', breakRuns: [{ suite: 1 }, { suite: 1 }] })),
  c('journey-list/clean-break-timeout', 'clean', 'A suite that runs out of time under a break is recorded as cannot tell and fires nothing', list([...TWO_PASSING, ['break', 'checkout']], { ...COMMAND, breaks: 'env', breakRuns: [{ suite: 'timeout' }] })),
] satisfies BenchCase[];
