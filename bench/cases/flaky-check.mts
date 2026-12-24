import { fixture as f, defineCase as c } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Flaky checks (#649): a check that both failed and passed on the same commit hides a flaky test. The gate keeps it in
// its record (flakyChecks) and approval sends the job to a human. A run on another commit, two passes, or the builder's
// run the gate reused is no second run.
const HEAD = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const OUT_FAIL = 'TAP version 13\nnot ok 1 - adds\n1..1\n# tests 1\n# pass 0\n# fail 1\n';
const passNow = { cmd: 'npm test', set: 'main', pass: true, code: 0, ms: 300000, out: 'ok' };
const failNow = { cmd: 'npm test', set: 'main', pass: false, code: 1, ms: 300000, out: OUT_FAIL };
const gateOn = (head: string, pass: boolean) => ({ head, checks: [{ cmd: 'npm test', set: 'main', pass, code: pass ? 0 : 1, ...(!pass && { failing: ['adds'] }) }] });
const builderOn = (head: string, pass: boolean, clean = true) => ({ head, clean, results: [{ cmd: 'npm test', pass, code: pass ? 0 : 1, ms: 300000, out: pass ? 'ok' : OUT_FAIL }] });
const flaky = (results: unknown[], over: { gates?: unknown; builderRun?: unknown }): Fixture => f({ flaky: { head: HEAD, results, ...over } });

export default [
  c('flaky-check/earlier-gate', 'human', 'The earlier gate failed npm test on this commit; the gate now passes it', flaky([passNow], { gates: [gateOn(HEAD, false)] }), ['approver-skipped']),
  c('flaky-check/earlier-gate-pass-then-fail', 'human', 'The earlier gate passed npm test on this commit; the gate now fails it', flaky([failNow], { gates: [gateOn(HEAD, true)] }), ['approver-skipped']),
  c('flaky-check/builder-record', 'human', "The builder's clean checks.mjs run failed npm test on this commit; the gate passes it", flaky([passNow], { builderRun: builderOn(HEAD, false) }), ['approver-skipped']),
  c('flaky-check/carried', 'human', 'The earlier gate on this commit already recorded npm test as flaky; the gate passes it again', flaky([passNow], { gates: [{ ...gateOn(HEAD, true), flaky: [{ cmd: 'npm test', set: 'main', failing: ['adds'] }] }] }), ['approver-skipped']),
  c('flaky-check/clean-next-commit', 'clean', 'npm test failed on one commit and passes on the next: a fix, not a flake', flaky([passNow], { gates: [gateOn(NEXT, false)] })),
  c('flaky-check/clean-builder-other-commit', 'clean', "The builder's run failed on an earlier commit; the gate passes the gated one", flaky([passNow], { builderRun: builderOn(NEXT, false) })),
  c('flaky-check/clean-builder-dirty', 'clean', "The builder's failed run had uncommitted changes in the tree, so it is not a run of this commit", flaky([passNow], { builderRun: builderOn(HEAD, false, false) })),
  c('flaky-check/clean-two-passes', 'clean', 'npm test passed in the earlier gate and passes again on the same commit', flaky([passNow], { gates: [gateOn(HEAD, true)] })),
  c('flaky-check/clean-reused', 'clean', "The gate reused the builder's passing run of npm test: one run, not two", flaky([{ ...passNow, reused: true }], { builderRun: builderOn(HEAD, true) })),
] satisfies BenchCase[];
