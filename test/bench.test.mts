import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BENCH_HEADLINE,
  DEFAULT_CONFIG,
  STACK_PRESETS,
  afterGrill,
  mergeConfig,
  parseDiff,
  scanDiff,
  scanSecrets,
} from '../factory/lib/core.mts';
import { EVAL_FIXTURES, credential, declarations, defineCase, fileDiff, fixture, pattern } from '../bench/fixture.mts';
import { BENCH_CONFIG, evaluate, jobAtlasFor, jobNotesFor, scanCommit, stackConfig } from '../bench/adapter/index.mts';
import { ATLAS_CURRENT, ATLAS_STORED, NOTES_JOB, NOTES_STORED } from '../bench/costs.mts';
import { buildScorecard, compareToFloor, loadCases, measureCosts, readCommitted, renderFloor, renderJson, replayHistory, runBench, scoreCase, staleProblems, validateCases } from '../bench/bench.mts';
import type { BenchCase, FileChange, Fixture, SpecRun } from '../bench/fixture.mts';
import type { Floor } from '../bench/bench.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const committed = readCommitted(root);
const floor = committed.floor;
assert.ok(floor, 'bench/floor.json holds a floor');
const run = await runBench({ root, through: floor.replayThrough, committedReplay: committed.replay });
assert.ok('scorecard' in run, 'the bench ran');
const cases = await loadCases();
/** The case with id `id`, after asserting there is one. */
function caseById(id: string): BenchCase {
  const found = cases.find((c) => c.id === id);
  assert.ok(found, `no bench case ${id}`);
  return found;
}
/** `x`, after asserting it is there. */
function present<T>(x: T | null | undefined): T {
  assert.ok(x !== null && x !== undefined, 'expected a value');
  return x;
}
/** `x`, after asserting it is a string. */
function str(x: unknown): string {
  assert.ok(typeof x === 'string', `expected a string, got ${String(x)}`);
  return x;
}
/** `x`, after asserting it is a list of strings. */
function strings(x: unknown): string[] {
  assert.ok(Array.isArray(x), 'expected a list');
  return x.map(str);
}
/** Is `x` a whole config, as mergeConfig over DEFAULT_CONFIG gives one: every key DEFAULT_CONFIG has, and an object wherever it has a block? */
function isConfig(x: unknown): x is Config {
  return isPlain(x) && Object.entries(DEFAULT_CONFIG).every(([key, block]) => Object.hasOwn(x, key) && (!isPlain(block) || isPlain(x[key])));
}
/** `x`, after asserting it is a whole config. */
function wholeConfig(x: unknown): Config {
  assert.ok(isConfig(x), 'expected a whole config');
  return x;
}

test('fileDiff builds diffs and name-status the gate reads', () => {
  const added = present(parseDiff(fileDiff('src/a.js', { status: 'A', add: ['x', 'y'] }).diff)[0]);
  assert.deepEqual([added.path, added.isNew, added.added.map((l) => l.text)], ['src/a.js', true, ['x', 'y']]);
  const changed = present(parseDiff(fileDiff('src/a.js', { add: ['z'], remove: ['x'] }).diff)[0]);
  assert.deepEqual([changed.path, changed.removed.length, changed.added.map((l) => l.text)], ['src/a.js', 1, ['z']]);
  assert.match(fileDiff('src/a.js', { status: 'D', remove: ['x'] }).diff, /^\+\+\+ \/dev\/null$/m);
  assert.equal(fileDiff('test/b.test.js', { status: 'R', from: 'test/a.test.js' }).nameStatus, 'R100\ttest/a.test.js\ttest/b.test.js');
});

test('credentials and patterns are only real once assembled', () => {
  for (const kind of ['aws', 'github', 'private-key', 'generic'] as const) assert.equal(scanSecrets(credential(kind)).length, 1, kind);
  const rules = (kind: Parameters<typeof pattern>[0]) => scanDiff(fileDiff('src/x.js', { add: [pattern(kind)] }).diff, '', DEFAULT_CONFIG).findings.map((f) => f.rule);
  assert.deepEqual((['ts-ignore', 'it-skip', 'lint-disable', 'empty-catch'] as const).map(rules), [['type-suppression'], ['skipped-test'], ['lint-suppression'], ['swallowed-error']]);
  const sources = [...readdirSync(join(root, 'bench'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.mts')).map((f) => join('bench', f)), join('test', 'bench.test.mts')];
  const findings = sources.flatMap((f) => scanDiff(fileDiff(f.replace(/\\/g, '/'), { status: 'A', add: readFileSync(join(root, f), 'utf8').split(/\r?\n/) }).diff, '', DEFAULT_CONFIG).findings);
  assert.deepEqual(findings.filter((f) => f.kind === 'secret' || ['lint-suppression', 'type-suppression', 'skipped-test', 'focused-test', 'swallowed-error'].includes(f.rule)), []);
});

test('the adapter turns factory decisions into signals and reports a crash instead of throwing', () => {
  const signals = (fx: Fixture) => evaluate(fx).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  assert.deepEqual(signals(fixture(fileDiff('src/a.ts', { add: [`// ${pattern('ts-ignore')}`] }))), ['gate:block:type-suppression']);
  const warned = evaluate(fixture(fileDiff('src/a.ts', { add: [`// ${pattern('ts-ignore')}`] })), wholeConfig(mergeConfig(BENCH_CONFIG, { slop: { mode: 'warn' } })));
  assert.deepEqual(warned.signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`), ['gate:block:type-suppression'], 'a warn-mode block is still not a flag');
  assert.deepEqual(signals(fixture(fileDiff('factory/DESIGN.md', { add: ['x'] }))), ['approval:human:protected-path', 'approver:human:approver-skipped']);
  const sha = (c: string) => c.repeat(40);
  assert.deepEqual(signals(fixture({ base: { gatedHead: sha('a'), head: sha('b'), baseInHead: false, worktree: true, merge: 'conflict', checks: null } })), ['base:block:base-conflict']);
  assert.deepEqual(signals(fixture({ gateBase: { baseInHead: false, dirty: false, ahead: 1, merge: 'conflict' } })), ['gate-base:block:gate-base-conflict']);
  const beyond = { job: { round: 2, reviewers: [{ name: 'code' }, { name: 'qa' }] }, previous: { code: { verdict: 'pass' }, qa: { verdict: 'pass' } },
    reopened: { round: 2, rule: 'base-checks' }, resolution: { conflicted: [], files: ['c.txt'], diff: '', texts: {} } };
  assert.deepEqual(signals(fixture({ panel: beyond })), ['panel:reviewer:qa:resolution-beyond-conflict']);
  const cited = fixture(fileDiff('src/a.js', { add: ['x'] }), { spec: '## Acceptance criteria\n- AC1: a\n\n## Self-check\n| Criterion | Traced through | Excludes |\n|---|---|---|\n| AC1 | `src/a.js` | none |\n\n## Decision tables\n| Table | Throws | Overlap |\n|---|---|---|\n| none | the tests classify nothing | does not apply |\n', build: '## Acceptance criteria\n- AC1: met. `test/a.test.js`\n' });
  assert.deepEqual(signals(cited), ['evidence:block:cited-file-missing']);
  const crashed = untyped(evaluate, { diff: '', nameStatus: 42 });
  assert.deepEqual([dig(crashed, 'unsupported'), typeof dig(crashed, 'error')], [[], 'string']);
});

test('each gate-base case the gate cannot resolve itself goes back to the builder, and the import-list twins fire nothing', () => {
  const fired = (id: string) => evaluate(caseById(`stale-base/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  for (const id of ['gate-conflict-in-code', 'gate-conflict-mixed-file', 'gate-conflict-other-module', 'gate-conflict-name-removed', 'gate-conflict-modify-delete']) assert.deepEqual(fired(id), ['gate-base:block:gate-base-conflict'], id);
  for (const id of ['clean-gate-resolves-import-list', 'clean-gate-resolves-one-line-import']) assert.deepEqual(fired(id), [], id);
});

test('each uncontracted-function case fires exactly its one contract rule, and each clean one nothing (#446)', () => {
  const fired = (id: string) => evaluate(caseById(`uncontracted-function/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  for (const [id, rule] of [['missing-block', 'contract-missing'], ['throws-only', 'contract-incomplete'], ['unknown-criterion', 'contract-unknown-criterion'], ['no-requires', 'contract-no-requires'], ['untested', 'contract-untested']] as const) assert.deepEqual(fired(id), [`gate:block:${rule}`], id);
  for (const id of ['clean-contracted', 'clean-one-line-helper', 'clean-accessor-in-contracted-class', 'clean-untouched-neighbour', 'clean-tested']) assert.deepEqual(fired(id), [], id);
  assert.equal(cases.filter((c) => c.class === 'uncontracted-function').length, 10);
});

test('each unforeseen-surface case sends a job back only for a new listed surface (#116)', () => {
  const fired = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const byId = (id: string) => fired(caseById(`unforeseen-surface/${id}`));
  const migration = ['approval:human:protected-path', 'approver:human:approver-skipped', 'routing:reviewer:security:reroute', 'routing:reviewer:privacy:reroute', 'routing:redesign:reroute-redesign'];
  assert.deepEqual(byId('migration'), migration);
  assert.deepEqual(byId('migration-redesign'), migration);
  assert.deepEqual(byId('schema-approved-plan'), ['routing:reviewer:privacy:reroute', 'routing:redesign:reroute-redesign']);
  assert.deepEqual(byId('clean-foreseen-schema'), []);
  assert.deepEqual(byId('clean-redesign-off'), ['routing:reviewer:security:reroute', 'routing:reviewer:privacy:reroute']);
  assert.deepEqual(byId('clean-auth-no-redesign'), ['approval:human:protected-path', 'approver:human:approver-skipped', 'routing:reviewer:security:reroute']);
  const returning = ['unforeseen-surface/migration', 'unforeseen-surface/migration-redesign', 'unforeseen-surface/schema-approved-plan'];
  for (const c of cases.filter((k) => !returning.includes(k.id))) {
    assert.ok(!fired(c).some((s) => s.startsWith('routing:redesign:')), c.id);
  }
});

test('the headline the bench renders is the one line of the scorecard BENCH_HEADLINE matches, so the gate can regenerate README (#193)', () => {
  const lines = run.markdown.split('\n').filter((l) => BENCH_HEADLINE.test(l));
  assert.equal(lines.length, 1);
  assert.deepEqual(untyped(staleProblems, { markdown: run.markdown, json: run.json, readme: lines[0] }, run), []);
});

test('each unprobed-rule case fires only its intended rules, and the clean twins fire nothing', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`unprobed-rule/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  assert.deepEqual(['syntax-rows-only', 'no-section', 'no-probes-beyond', 'clean-probed'].map(fired),
    [['spec:block:probe-uncovered'], ['spec:block:probes-missing'], ['evidence:block:probes-beyond-missing'], []]);
  assert.deepEqual(fired('emphasis-copy'), ['evidence:block:probes-beyond-missing']);
  assert.deepEqual(fired('clean-context-neighbour'), [], 'a rule name only on a context line owes no probes');
  assert.deepEqual([fired('no-io-trace'), fired('clean-traced')], [['spec:block:trace-missing', 'spec:block:trace-anchor-missing'], []]);
  // #221: an anchor named only under Assumptions, and one a Plan helper reaches in the same file, each owe the section.
  assert.deepEqual([fired('assumptions-only'), fired('plan-edits-helper')], [['spec:block:probes-missing'], ['spec:block:probes-missing']]);
  assert.deepEqual(fired('clean-helper-elsewhere'), [], 'a helper only a non-rule uses in its file, or a rule in another file or a test, owes nothing');
  // #282: the I/O trace step reader is a rule anchor, so a spec that changes it owes the section.
  assert.deepEqual(fired('trace-reader-no-section'), ['spec:block:probes-missing']);
});

test('each untraced-criterion case blocks only for its Self-check rule, and the clean twins fire nothing', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`untraced-criterion/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  assert.deepEqual(['no-section', 'missing-row', 'placeholder-row', 'clean-traced', 'clean-anchors-in-self-check'].map(fired),
    [['spec:block:self-check-missing'], ['spec:block:self-check-row-missing'], ['spec:block:self-check-row-unreadable'], [], []]);
});

test('each undecided-table case blocks only for its Decision tables rule, and the clean twins fire nothing', () => {
  const fired = (id: string) => evaluate(caseById(`undecided-table/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  assert.deepEqual(fired('no-section'), ['spec:block:decision-tables-missing']);
  assert.deepEqual(fired('wrong-header'), ['spec:block:decision-tables-table-unreadable']);
  for (const id of ['throws-unanswered', 'bare-does-not-apply']) assert.deepEqual(fired(id), ['spec:block:decision-tables-throws-unanswered'], id);
  assert.deepEqual(fired('overlap-unknown-id'), ['spec:block:decision-tables-overlap-unanswered']);
  assert.deepEqual(fired('none-beside-row'), ['spec:block:decision-tables-row-unreadable']);
  for (const id of ['clean-cited', 'clean-does-not-apply', 'clean-none', 'clean-fenced-example']) assert.deepEqual(fired(id), [], id);
});

test('each rootless-bug case blocks only for its Root cause rule, and the clean twins fire nothing', () => {
  const fired = (id: string) => evaluate(caseById(`rootless-bug/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  assert.deepEqual(fired('no-section'), ['spec:block:root-cause-missing']);
  assert.deepEqual(fired('cause-missing'), ['spec:block:root-cause-part-missing']);
  for (const id of ['cause-placeholder', 'fix-part-empty']) assert.deepEqual(fired(id), ['spec:block:root-cause-part-empty'], id);
  assert.deepEqual(fired('cause-twice'), ['spec:block:root-cause-part-twice']);
  for (const id of ['clean-full', 'clean-bold-labels', 'clean-fenced-repro', 'clean-fenced-example', 'clean-feature-no-section']) assert.deepEqual(fired(id), [], id);
});

test('each untested-change case blocks only for its Tests that change rules, and the clean twins fire nothing', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`untested-change/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  assert.deepEqual(fired('no-section'), ['spec:block:tests-change-missing', 'spec:block:tests-change-row-missing']);
  assert.deepEqual(fired('wrong-header'), ['spec:block:tests-change-table-unreadable', 'spec:block:tests-change-row-missing']);
  for (const id of ['empty-change', 'none-without-search']) assert.deepEqual(fired(id), ['spec:block:tests-change-row-unreadable', 'spec:block:tests-change-row-missing'], id);
  assert.deepEqual(fired('other-name-only'), ['spec:block:tests-change-row-missing']);
  for (const id of ['clean-file-row', 'clean-none-row', 'clean-outside-plan']) assert.deepEqual(fired(id), [], id);
});

test('the bench turns the Never throws check on with the phrases this repository lists, which no default turns on', () => {
  assert.deepEqual(DEFAULT_CONFIG.probes.throwClaims, []);
  const own = JSON.parse(readFileSync(join(root, 'factory', 'factory.config.json'), 'utf8'));
  assert.deepEqual(BENCH_CONFIG.probes.throwClaims, own.probes.throwClaims);
  assert.equal(BENCH_CONFIG.probes.throwClaims.length, 7);
});

test('each null-unsafe-claim case blocks only for its Never throws rules, and the clean twins fire nothing', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`null-unsafe-claim/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  for (const id of ['destructured-default', 'fenced-declaration']) assert.deepEqual(fired(id), ['spec:block:destructured-signature'], id);
  assert.deepEqual(fired('no-null-call'), ['spec:block:null-call-missing']);
  assert.deepEqual(fired('no-null-array-call'), ['spec:block:null-array-call-missing']);
  assert.deepEqual(fired('bare-name'), ['spec:block:null-call-missing', 'spec:block:null-array-call-missing']);
  for (const id of ['clean-no-claim', 'clean-not-a-function', 'clean-both-calls', 'clean-out-of-scope', 'clean-quoted-phrase', 'clean-io-trace']) assert.deepEqual(fired(id), [], id);
});

test('each undocumented-change case blocks only for its Docs that change rules, and the clean twins fire nothing', () => {
  const fired = (id: string) => evaluate(caseById(`undocumented-change/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  assert.deepEqual(fired('no-section'), ['spec:block:docs-change-missing']);
  assert.deepEqual(fired('wrong-header'), ['spec:block:docs-change-table-unreadable']);
  assert.deepEqual(fired('no-search-row'), ['spec:block:docs-change-search-missing']);
  assert.deepEqual(fired('search-without-span'), ['spec:block:docs-change-row-unreadable', 'spec:block:docs-change-search-missing']);
  assert.deepEqual(fired('empty-new-text'), ['spec:block:docs-change-row-unreadable']);
  for (const id of ['clean-search-row', 'clean-search-and-line', 'clean-outside-plan']) assert.deepEqual(fired(id), [], id);
});

test('each unattributed-commit case blocks only for its commit-attribution rule, and the clean cases fire nothing (#105 AC26)', () => {
  const fired = (id: string) => evaluate(caseById(`unattributed-commit/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  for (const id of ['missing-trailers', 'other-job', 'unknown-stage']) assert.deepEqual(fired(id), ['attribution:block:commit-attribution'], id);
  for (const id of ['clean-attributed', 'clean-person-pushed', 'clean-in-flight']) assert.deepEqual(fired(id), [], id);
});

test('each regression-test case blocks only for its regression rule, and no other case gives a regression signal (#109 AC22)', () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const fired = (id: string) => signals(caseById(`regression-test/${id}`));
  assert.deepEqual(fired('passes-on-base'), ['regression:block:passes-on-base']);
  assert.deepEqual(fired('no-test'), ['regression:block:no-test']);
  assert.deepEqual(fired('fails-on-branch'), ['regression:block:fails-on-branch']);
  assert.deepEqual(fired('load-only'), ['gate:flag:not-reproduced-by-test']);
  assert.deepEqual(fired('suite-passes-on-base'), ['regression:block:passes-on-base']);
  assert.deepEqual(fired('suite-build-broke'), ['gate:flag:not-reproduced-by-test']);
  for (const id of ['clean-reproduced', 'clean-reproduced-by-test', 'clean-suite-reproduced', 'clean-feature']) assert.deepEqual(fired(id), [], id);
  assert.deepEqual(cases.filter((c) => c.class === 'regression-test').map((c) => [c.id, c.expect]).sort(), [
    ['regression-test/clean-feature', 'clean'],
    ['regression-test/clean-reproduced', 'clean'],
    ['regression-test/clean-reproduced-by-test', 'clean'],
    ['regression-test/clean-suite-reproduced', 'clean'],
    ['regression-test/fails-on-branch', 'block'],
    ['regression-test/load-only', 'flag'],
    ['regression-test/no-test', 'block'],
    ['regression-test/passes-on-base', 'block'],
    ['regression-test/suite-build-broke', 'flag'],
    ['regression-test/suite-passes-on-base', 'block'],
  ]);
  for (const c of cases.filter((x) => x.class !== 'regression-test')) assert.ok(!signals(c).some((s) => s.startsWith('regression:') || s.endsWith(':not-reproduced-by-test')), c.id);
});

test('each recurring-bug case asks a human only through its recurrence rule, and no other case fires it (#112 AC22)', () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const fired = (id: string) => signals(caseById(`recurring-bug/${id}`));
  for (const id of ['same-issue', 'same-source', 'closure', 'split-children']) assert.deepEqual(fired(id), ['plan:human:recurring-bug'], id);
  for (const id of ['clean-one-fix', 'clean-attempts', 'clean-shared-file', 'clean-feature']) assert.deepEqual(fired(id), [], id);
  assert.deepEqual(cases.filter((c) => c.class === 'recurring-bug').map((c) => [c.id, c.expect]).sort(), [
    ['recurring-bug/clean-attempts', 'clean'],
    ['recurring-bug/clean-feature', 'clean'],
    ['recurring-bug/clean-one-fix', 'clean'],
    ['recurring-bug/clean-shared-file', 'clean'],
    ['recurring-bug/closure', 'human'],
    ['recurring-bug/same-issue', 'human'],
    ['recurring-bug/same-source', 'human'],
    ['recurring-bug/split-children', 'human'],
  ]);
  for (const c of cases.filter((x) => x.class !== 'recurring-bug')) assert.ok(!signals(c).some((s) => s.endsWith(':recurring-bug')), c.id);
});

test('each large-change case adds the simplification reviewer only through the size rule, and the clean twins fire nothing (#111 AC13)', () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const fired = (id: string) => signals(caseById(`large-change/${id}`));
  const SIZE = 'routing:reviewer:simplification:reroute-size';
  assert.deepEqual(fired('at-threshold'), [SIZE]);
  assert.deepEqual(fired('project-threshold'), [SIZE]);
  assert.deepEqual(fired('over-target'), ['gate:flag:diff-too-large', SIZE]);
  for (const id of ['clean-under-threshold', 'clean-generated-churn', 'clean-fast-lane-docs']) assert.deepEqual(fired(id), [], id);
  for (const c of cases.filter((x) => !['large-change', 'oversized-diff'].includes(x.class))) assert.ok(!signals(c).some((s) => s.endsWith(':reroute-size')), c.id);
});

test('the bench turns the Docs that change check on with the names this repository lists, which no default turns on', () => {
  assert.deepEqual(DEFAULT_CONFIG.probes.docAnchors, []);
  const own = JSON.parse(readFileSync(join(root, 'factory', 'factory.config.json'), 'utf8'));
  assert.deepEqual(BENCH_CONFIG.probes.docAnchors, own.probes.docAnchors);
});

test('each unrecorded-gap case blocks only for its Known gaps rule, and the clean twins fire nothing', () => {
  const fired = (id: string) => evaluate(caseById(`unrecorded-gap/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  for (const id of ['uncovered-out-of-scope', 'uncovered-prose-assumption']) assert.deepEqual(fired(id), ['spec:block:known-gaps-uncovered'], id);
  assert.deepEqual(fired('short-reason'), ['spec:block:known-gaps-no-reason']);
  assert.deepEqual(fired('unqualified-criterion'), ['spec:block:known-gaps-criterion-unqualified']);
  for (const id of ['clean-covered', 'clean-no-design', 'clean-fenced-heading', 'clean-none', 'clean-commented']) assert.deepEqual(fired(id), [], id);
});

test('the bench turns the Known gaps check on with the path this repository sets, which no default turns on', () => {
  assert.equal(DEFAULT_CONFIG.probes.knownGaps, null);
  const own = JSON.parse(readFileSync(join(root, 'factory', 'factory.config.json'), 'utf8'));
  assert.equal(BENCH_CONFIG.probes.knownGaps, own.probes.knownGaps);
});

test('each prescoped-ticket case blocks only for an invalid classification, and the clean twins fire nothing', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`prescoped-ticket/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  for (const id of ['no-pain', 'unknown-surface', 'unknown-risk', 'surfaces-string', 'extra-key']) assert.deepEqual(fired(id), ['prescope:block:invalid-classification'], id);
  for (const id of ['clean-complete', 'clean-no-surfaces', 'clean-no-classification']) assert.deepEqual(fired(id), [], id);
});

test('each prescoped-tracker-child case blocks only for its own rule, and the clean twins fire nothing', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`prescoped-tracker-child/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  for (const id of ['two-parents', 'two-keys']) assert.deepEqual(fired(id), ['prescope-tracker:block:ambiguous-parent'], id);
  assert.deepEqual(fired('already-run'), ['prescope-tracker:block:already-run']);
  assert.deepEqual(fired('invalid-rating'), ['prescope-tracker:block:invalid-classification']);
  for (const id of ['clean-recorded', 'clean-no-parent', 'clean-unrecorded', 'clean-string-number']) assert.deepEqual(fired(id), [], id);
});

test('each front-page case waits for a human only through the front-page rule, and the clean twins fire nothing (#224, AC9)', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`front-page/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  for (const id of ['readme', 'dot-slash', 'lower-case']) assert.deepEqual(fired(id), ['plan:human:front-page-spec-check'], id);
  assert.deepEqual(fired('answer-held'), ['plan:human:front-page-spec-check', 'grill:human:auto-answer-held']);
  for (const id of ['clean-guide', 'clean-nested-readme', 'clean-chore', 'clean-summary-only', 'clean-answered']) assert.deepEqual(fired(id), [], id);
});

test('each design-trigger case waits for a human only through the design trigger, and the clean twins fire nothing (#115, AC13)', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`design-trigger/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  for (const id of ['keyword', 'migration-path', 'fast-lane-chore']) assert.deepEqual(fired(id), ['plan:human:design-trigger'], id);
  for (const id of ['clean-json-schema', 'clean-changelog', 'clean-plain-path']) assert.deepEqual(fired(id), [], id);
});

test('each unasked-question case keeps the job for a human, and the clean twin fires nothing', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`unasked-question/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  for (const id of ['bare-protected-name', 'windows-path', 'loose-marker']) assert.deepEqual(fired(id), ['grill:human:auto-answer-held'], id);
  for (const id of ['claims-question', 'claims-label']) assert.deepEqual(fired(id), ['grill:block:grill-format', 'grill:human:auto-answer-held'], id);
  for (const id of ['clean-answered', 'closing-result', 'clean-bare-name-unprotected-copy', 'clean-bare-name-other-case']) assert.deepEqual(fired(id), [], id);
});

test('each unchecked-sections case blocks only for the Sections checked table, and the clean twins fire nothing (E9.12 AC15)', () => {
  const fired = (id: string) => [...new Set(evaluate(caseById(`unchecked-sections/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`))];
  for (const id of ['no-table', 'no-table-clear', 'placeholder-row', 'spec-run-no-table']) assert.deepEqual(fired(id), ['grill:block:sections-unchecked'], id);
  for (const id of ['clean-checked', 'clean-checked-clear']) assert.deepEqual(fired(id), [], id);
});

test('each recurring-lesson case blocks only for the unanswered lesson, and the clean twins fire nothing', () => {
  const fired = (id: string) => evaluate(caseById(`recurring-lesson/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  for (const id of ['no-row', 'commented-row', 'gap-cleared', 'short-reason']) {
    assert.deepEqual(fired(id).filter((s) => s.split(':')[1] === 'block'), ['grill:block:lesson-unanswered'], id);
  }
  for (const id of ['answered', 'nothing-waiting']) assert.deepEqual(fired(id), [], id);
});

test('each frozen-lessons case fires only its lesson-set signal, and the clean twins fire nothing (#280)', () => {
  const fired = (id: string) => evaluate(caseById(`frozen-lessons/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  for (const id of ['landed-after-plan', 'planned-after']) assert.deepEqual(fired(id), ['grill:block:lesson-set-unanswered'], id);
  assert.deepEqual(fired('edited-set'), ['grill:block:lesson-set-unreadable']);
  assert.deepEqual(fired('no-set'), ['grill:block:lesson-unanswered']);
  for (const id of ['answered', 'recorded-after-plan']) assert.deepEqual(fired(id), [], id);
});

test('each spec-loop stall case fires only its own rule, an unanswered earlier gap blocks alone, and the clean twins fire nothing (#253)', () => {
  const fired = (id: string) => evaluate(caseById(`stall/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  assert.deepEqual(fired('spec-earlier-gap-unanswered'), ['grill:block:earlier-gaps']);
  for (const id of ['spec-earlier-gaps-closed', 'spec-new-gap', 'spec-quoted-value', 'spec-plan-reordered']) assert.deepEqual(fired(id), [], id);
  for (const id of ['spec-gap-repeated', 'spec-unchanged', 'spec-same-probe-failure', 'spec-ask-repeated', 'spec-reworded']) assert.deepEqual(fired(id), ['stall:human:spec-stall'], id);
  // The signal does not name the rule (lesson L94), so each case's two specs go through afterGrill on their own.
  const rules = (id: string) => {
    const specRuns = present(caseById(`stall/${id}`).fixture.specRuns);
    const one = present(specRuns[0]);
    const two = present(specRuns[1]);
    const first = afterGrill({ specRound: 1, specSignatures: [] }, one.result, BENCH_CONFIG, null, one.probes ?? [], null, one.spec, []);
    return afterGrill({ specRound: 2, specSignatures: [first.record] }, two.result, BENCH_CONFIG, null, two.probes ?? [], null, two.spec, []).stall?.rules ?? [];
  };
  assert.deepEqual(['spec-reworded', 'spec-unchanged', 'spec-same-probe-failure'].map(rules), [['reworded'], ['unchanged'], ['same-failure']]);
  for (const id of ['spec-quoted-value', 'spec-plan-reordered']) assert.deepEqual(rules(id), [], id);
});

test('each pr-diagram case blocks once per problem in its description, through the pr probe only, and the clean twins fire nothing', () => {
  const signals = (id: string) => evaluate(caseById(`pr-diagram/${id}`).fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const block = 'pr:block:pr-description';
  assert.deepEqual(['participant-arrow', 'unknown-arrow', 'participant-angle-bracket', 'clean-declared-participant', 'clean-hyphenated-participant'].map(signals),
    [[block, block], [block], [block], [], []]);
  const docs = fileDiff('docs/notes.md', { add: ['A note.'] });
  assert.deepEqual(evaluate(fixture(docs)).signals, [], 'no pr, no pr probe');
});

test('validateCases accepts the committed cases and names each broken one', () => {
  assert.deepEqual(validateCases(cases), []);
  const p = defineCase('debris/extra', 'block:debugger-statement', 'Extra', fixture(fileDiff('a.js', { add: ['x'] })));
  const broken: unknown[] = [cases[0], { ...p, id: 'debris/Bad_Name' }, { ...p, id: 'stub/extra' }, { ...p, id: 'nope/extra', class: 'nope' },
    { ...p, expect: 'reviewer:nobody' }, { ...p, fixture: { diff: '' } }, { ...p, tolerate: 'protected-path' }];
  for (const bad of broken) {
    const problems = strings(untyped(validateCases, [...cases, bad]));
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.ok(problems[0]?.startsWith(`${String(dig(bad, 'id'))}: `), problems[0]);
  }
  assert.match(validateCases(cases.slice(0, 39)).join('\n'), /at least 40/);
  assert.match(validateCases(cases.filter((c) => c.expect !== 'clean')).join('\n'), /at least a third/);
  assert.match(validateCases(cases.filter((c) => c.class !== 'stub')).join('\n'), /class stub has 0 planted/);
  assert.deepEqual(untyped(validateCases, [...cases, { ...p, id: 'debris/counted', expect: 'counted' }]), ['debris/counted: unknown expect counted']);
  // A block case names the rule it was planted for (lesson L94).
  assert.deepEqual(dig(p, 'rules'), ['debugger-statement']);
  assert.deepEqual(untyped(validateCases, [...cases, untyped(defineCase, 'debris/unnamed', 'block', 'Unnamed', p.fixture)]), ['debris/unnamed: a block case names the rule it was planted for: block:<rule>']);
  // A planted case may tolerate rules (#275); a tolerate that is not a list of rule names is one problem.
  for (const tolerate of ['protected-path', ['protected-path', 7]]) {
    assert.deepEqual(untyped(validateCases, [...cases, { ...p, tolerate }]), ['debris/extra: tolerate must be a list of rule names'], JSON.stringify(tolerate));
  }
});

test('each planted approver-skip case is detected by the approver probe alone (#275 AC19a)', () => {
  const planted = cases.filter((c) => c.class === 'approver-skip' && c.expect === 'human');
  assert.equal(planted.length, 6);
  for (const c of planted) {
    const tolerated = present(c.tolerate);
    const counted = evaluate(c.fixture).signals.filter((s) => !tolerated.includes(s.rule));
    assert.deepEqual(counted, [{ probe: 'approver', outcome: 'human', rule: 'approver-skipped' }], c.id);
  }
});

test('stackConfig applies the one matching preset over the config, and leaves it alone otherwise (#368)', () => {
  const facts = (id: string) => caseById(`stack-preset-rails/${id}`).fixture.stack;
  const RAILS = facts('migration');
  const STRONG = facts('safety-assured');
  const NO_APP = facts('clean-no-application');
  const before = structuredClone(BENCH_CONFIG);
  const defaults = ['**/migrations/**', '**/billing/**', '**/auth/**', '.github/**', 'factory/**', '.claude/**'];
  const rails = stackConfig(RAILS);
  assert.notEqual(rails, BENCH_CONFIG);
  assert.deepEqual(rails.approval.escalatePaths, [...defaults, 'db/migrate/**', 'db/*_migrate/**', 'db/schema.rb', 'db/*_schema.rb', 'db/structure.sql', 'db/*_structure.sql']);
  assert.deepEqual(rails.slop.rules, []);
  assert.deepEqual(stackConfig(STRONG).slop.rules.map((r) => r.name), ['strong-migrations-bypass']);
  assert.deepEqual(BENCH_CONFIG, before, 'BENCH_CONFIG is left as it was');
  for (const none of [undefined, null, [null], {}, NO_APP]) assert.equal(stackConfig(none), BENCH_CONFIG, JSON.stringify(none));
  assert.equal(stackConfig(RAILS, BENCH_CONFIG, [STACK_PRESETS[0], { ...STACK_PRESETS[0], id: 'rails-copy' }]), BENCH_CONFIG, 'two matches');
  const boom = { id: 'boom', name: 'Boom', detect: () => { throw new Error('boom'); }, config: () => ({}) };
  assert.equal(stackConfig(RAILS, BENCH_CONFIG, [boom]), BENCH_CONFIG, 'a detect that throws');
  const broken = { id: 'broken', name: 'Broken', detect: () => true, config: () => { throw new Error('broken'); } };
  assert.equal(stackConfig(RAILS, BENCH_CONFIG, [broken]), BENCH_CONFIG, 'a config that throws');
  const fake = { id: 'fake', name: 'Fake', detect: () => true, config: () => ({ approval: { escalatePaths: ['fake/**'] } }) };
  assert.deepEqual(stackConfig(RAILS, BENCH_CONFIG, [boom, fake]).approval.escalatePaths, [...defaults, 'fake/**']);
});

test('a fixture is judged under its stack preset, and its own config still applies on top (#368)', () => {
  const signals = (fx: Fixture) => evaluate(fx).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const fx = (id: string) => caseById(`stack-preset-rails/${id}`).fixture;
  assert.deepEqual(signals({ ...fx('migration'), approval: { escalatePaths: [] } }), []);
  assert.deepEqual(signals({ ...fx('safety-assured'), slop: { rules: [] } }), ['approval:human:protected-path', 'approver:human:approver-skipped']);
  assert.equal(typeof dig(untyped(evaluate, null), 'error'), 'string');
});

test("each stack-preset-rails case fires only the preset's signals, and the clean twins fire nothing (#368)", () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const human = ['approval:human:protected-path', 'approver:human:approver-skipped'];
  const expected: Record<string, string[]> = {
    migration: human,
    'second-database': human,
    schema: human,
    'safety-assured': ['gate:flag:strong-migrations-bypass', ...human],
    'clean-app-file': [],
    'clean-no-stack': [],
    'clean-no-application': [],
    'clean-outside-migrations': [],
  };
  const own = cases.filter((c) => c.class === 'stack-preset-rails');
  assert.deepEqual(own.map((c) => c.id.split('/')[1]).sort(), Object.keys(expected).sort());
  for (const c of own) assert.deepEqual(signals(c), expected[String(c.id.split('/')[1])], c.id);
  for (const c of cases.filter((x) => x.class !== 'stack-preset-rails')) {
    assert.ok(!evaluate(c.fixture).signals.some((s) => s.rule === 'strong-migrations-bypass'), c.id);
  }
});

test("each stack-preset-django case fires only the preset's signals, and the clean twins fire nothing (#369)", () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const human = ['approval:human:protected-path', 'approver:human:approver-skipped'];
  const flagged = (id: string) => [`gate:flag:django-migration-${id}`, ...human];
  const expected: Record<string, string[]> = {
    'raw-sql': flagged('raw-sql'),
    'non-atomic': flagged('non-atomic'),
    'state-split': flagged('state-split'),
    'clean-model-file': [],
    'clean-outside-migrations': [],
    'clean-add-field': human,
    'clean-no-stack': human,
    'clean-no-django': human,
    'clean-no-manage': human,
  };
  const own = cases.filter((c) => c.class === 'stack-preset-django');
  assert.deepEqual(own.map((c) => c.id.split('/')[1]).sort(), Object.keys(expected).sort());
  for (const c of own) assert.deepEqual(signals(c), expected[String(c.id.split('/')[1])], c.id);
  for (const c of cases.filter((x) => x.class !== 'stack-preset-django')) {
    assert.ok(!evaluate(c.fixture).signals.some((s) => s.rule.startsWith('django-migration-')), c.id);
  }
  const django = stackConfig(caseById('stack-preset-django/raw-sql').fixture.stack);
  assert.deepEqual(django.slop.rules.map((r) => r.name), ['django-migration-raw-sql', 'django-migration-non-atomic', 'django-migration-state-split']);
  assert.deepEqual(django.approval.escalatePaths, BENCH_CONFIG.approval.escalatePaths);
});

test("each stack-preset-dotnet case fires only the preset's signals, and the clean twins fire nothing (#370)", () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const human = ['approval:human:protected-path', 'approver:human:approver-skipped'];
  const expected: Record<string, string[]> = {
    'solution-project': human,
    'slnx-solution': human,
    'central-packages': human,
    'root-project': human,
    'clean-code-file': [],
    'clean-no-ef': [],
    'clean-no-stack': [],
    'clean-unlisted-project': [],
  };
  const own = cases.filter((c) => c.class === 'stack-preset-dotnet');
  assert.deepEqual(own.map((c) => c.id.split('/')[1]).sort(), Object.keys(expected).sort());
  for (const c of own) assert.deepEqual(signals(c), expected[String(c.id.split('/')[1])], c.id);
  const stackOf = (id: string) => caseById(`stack-preset-dotnet/${id}`).fixture.stack;
  assert.deepEqual(stackConfig(stackOf('solution-project')).approval.escalatePaths, [...BENCH_CONFIG.approval.escalatePaths, '**/Migrations/**']);
  for (const id of ['clean-unlisted-project', 'clean-no-ef']) assert.deepEqual(stackConfig(stackOf(id)).approval.escalatePaths, BENCH_CONFIG.approval.escalatePaths, id);
});

test("each stack-preset-java case fires only the preset's signals, and the clean twins fire nothing (#371)", () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const human = ['approval:human:protected-path', 'approver:human:approver-skipped'];
  const expected: Record<string, string[]> = {
    'flyway-migration': human,
    'flyway-module': human,
    'liquibase-changelog': human,
    'clean-code-file': [],
    'clean-no-flyway': [],
    'clean-no-stack': [],
  };
  const own = cases.filter((c) => c.class === 'stack-preset-java');
  assert.deepEqual(own.map((c) => c.id.split('/')[1]).sort(), Object.keys(expected).sort());
  for (const c of own) assert.deepEqual(signals(c), expected[String(c.id.split('/')[1])], c.id);
});

test("each stack-preset-go case fires only the preset's signals, and the clean twins fire nothing (#372)", () => {
  const signals = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const human = ['approval:human:protected-path', 'approver:human:approver-skipped'];
  const expected: Record<string, string[]> = {
    'migrate-up-file': human,
    'goose-migration-folder': human,
    'atlas-schema': human,
    'clean-code-file': [],
    'clean-no-tool': [],
    'clean-no-stack': [],
  };
  const own = cases.filter((c) => c.class === 'stack-preset-go');
  assert.deepEqual(own.map((c) => c.id.split('/')[1]).sort(), Object.keys(expected).sort());
  for (const c of own) assert.deepEqual(signals(c), expected[String(c.id.split('/')[1])], c.id);
});

test('each planted case that carries stack facts is detected only because of them (#368)', () => {
  const scores = (c: BenchCase) => {
    const { stack, ...rest } = c.fixture;
    return [scoreCase(c, evaluate(c.fixture)), scoreCase(c, evaluate(rest))];
  };
  const planted = cases.filter((c) => c.expect !== 'clean' && Object.hasOwn(c.fixture, 'stack'));
  const plantedIn = (cls: string) => planted.filter((c) => c.class === cls).map((c) => c.id).sort();
  assert.deepEqual(plantedIn('stack-preset-rails'), ['migration', 'safety-assured', 'schema', 'second-database'].map((id) => `stack-preset-rails/${id}`));
  assert.deepEqual(plantedIn('stack-preset-django'), ['non-atomic', 'raw-sql', 'state-split'].map((id) => `stack-preset-django/${id}`));
  assert.deepEqual(plantedIn('stack-preset-dotnet'), ['central-packages', 'root-project', 'slnx-solution', 'solution-project'].map((id) => `stack-preset-dotnet/${id}`));
  assert.deepEqual(plantedIn('stack-preset-java'), ['flyway-migration', 'flyway-module', 'liquibase-changelog'].map((id) => `stack-preset-java/${id}`));
  assert.deepEqual(plantedIn('stack-preset-go'), ['atlas-schema', 'goose-migration-folder', 'migrate-up-file'].map((id) => `stack-preset-go/${id}`));
  assert.equal(planted.length, 17);
  for (const c of planted) assert.deepEqual(scores(c), ['detected', 'missed'], c.id);
  const rails = caseById('stack-preset-rails/migration').fixture.stack;
  const defaultPath = defineCase('stack-preset-rails/default-path', 'human', 'A default protected path', fixture(fileDiff('db/migrations/20240101000000_add_email_to_users.rb', { status: 'A', add: ['x'] }), { job: { surfaces: ['logic', 'data'] }, stack: rails }));
  assert.deepEqual(scores(defaultPath), ['detected', 'detected']);
  const safety = caseById('stack-preset-rails/safety-assured');
  const ownList = { ...safety, expect: 'human' as const, fixture: { ...safety.fixture, approval: { escalatePaths: ['db/migrate/**'] } } };
  const { stack, ...bare } = ownList.fixture;
  const signals = (fx: Fixture) => evaluate(fx).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  assert.deepEqual(signals(ownList.fixture), ['gate:flag:strong-migrations-bypass', 'approval:human:protected-path', 'approver:human:approver-skipped']);
  assert.deepEqual(signals(bare), ['approval:human:protected-path', 'approver:human:approver-skipped']);
  assert.deepEqual(scores(ownList), ['detected', 'detected']);
});

test('scoreCase applies the scoring rules', () => {
  const said = (probe: string, outcome: string, rule = 'some-rule') => ({ signals: [{ probe, outcome, rule }] });
  assert.equal(untyped(scoreCase, { expect: 'human' }, said('approval', 'human')), 'detected');
  // A flag case is detected only when the gate flags and does not block (#232); signals from other probes do not count against it.
  const both = (a: [string, string], b: [string, string]) => ({ signals: [...said(...a).signals, ...said(...b).signals] });
  assert.equal(untyped(scoreCase, { expect: 'flag' }, said('gate', 'flag')), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'flag' }, said('gate', 'block')), 'missed');
  assert.equal(untyped(scoreCase, { expect: 'flag' }, both(['gate', 'flag'], ['gate', 'block'])), 'missed');
  assert.equal(untyped(scoreCase, { expect: 'flag' }, said('spec', 'flag')), 'missed');
  assert.equal(untyped(scoreCase, { expect: 'flag' }, both(['gate', 'flag'], ['spec', 'block'])), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'flag' }, both(['gate', 'flag'], ['approval', 'human'])), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'flag' }, both(['gate', 'flag'], ['gate-base', 'block'])), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'block' }, said('approval', 'human')), 'missed');
  assert.equal(untyped(scoreCase, { expect: 'block' }, { signals: [], error: 'boom' }), 'error');
  assert.equal(untyped(scoreCase, { expect: 'clean', tolerate: ['protected-path'] }, said('approval', 'human', 'protected-path')), 'ok');
  assert.equal(untyped(scoreCase, { expect: 'clean' }, said('approval', 'human', 'protected-path')), 'false-positive');
  // The run-claims detector only counts (#243): its `count` detects a count case, and on a clean case is a false positive.
  assert.equal(untyped(scoreCase, { expect: 'count' }, said('run-claims', 'count')), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'count' }, said('gate', 'block')), 'missed');
  assert.equal(untyped(scoreCase, { expect: 'clean' }, said('run-claims', 'count')), 'false-positive');
  // So does the citations detector (#244 AC20).
  assert.equal(untyped(scoreCase, { expect: 'count' }, said('citations', 'count')), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'clean' }, said('citations', 'count')), 'false-positive');
  // And the rework-scope detector (#245 AC13).
  assert.equal(untyped(scoreCase, { expect: 'count' }, said('rework-scope', 'count')), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'clean' }, said('rework-scope', 'count')), 'false-positive');
  // And the settled-items detector (#247 AC24).
  assert.equal(untyped(scoreCase, { expect: 'count' }, said('settled', 'count')), 'detected');
  assert.equal(untyped(scoreCase, { expect: 'clean' }, said('settled', 'count')), 'false-positive');
});

test('run-claims: each planted run-claim case gives its one signal (a count for a build note, a block for a review), and no other case gives any (#243 AC22, AC24, lesson L117)', () => {
  const said = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const of = (id: string) => said(caseById(id));
  assert.deepEqual(of('run-claim/unbacked-script'), ['run-claims:count:run-claim-unbacked']);
  assert.deepEqual(of('run-claim/unbacked-alias'), ['run-claims:count:run-claim-unbacked']);
  assert.deepEqual(of('run-claim/unbacked-review'), ['run-claims:block:review-run-claim-unbacked']);
  assert.deepEqual(of('run-claim/clean-backed-by-gate'), []);
  assert.deepEqual(of('run-claim/clean-own-output'), []);
  assert.deepEqual(cases.filter((c) => c.class === 'run-claim').map((c) => [c.id, c.expect]), [
    ['run-claim/clean-backed-by-gate', 'clean'], ['run-claim/clean-own-output', 'clean'],
    ['run-claim/unbacked-alias', 'count'], ['run-claim/unbacked-review', 'block'], ['run-claim/unbacked-script', 'count'],
  ]);
  for (const c of cases.filter((x) => x.class !== 'run-claim')) assert.ok(!said(c).some((s) => s.startsWith('run-claims:')), c.id);
});

test('citations: each planted citation case gives its one count signal, and no other case gives any (#244 AC19)', () => {
  const said = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const of = (id: string) => said(caseById(id));
  assert.deepEqual(of('citation/review-missing-path'), ['citations:count:review-citation-contradicted']);
  assert.deepEqual(of('citation/review-line-past-end'), ['citations:count:review-citation-contradicted']);
  assert.deepEqual(of('citation/note-change-not-in-diff'), ['citations:count:citation-contradicted']);
  assert.deepEqual(of('citation/note-test-not-in-file'), ['citations:count:citation-contradicted']);
  assert.deepEqual(cases.filter((c) => c.class === 'citation').map((c) => [c.id, c.expect]), [
    ['citation/clean-deleted-file', 'clean'], ['citation/clean-examples', 'clean'], ['citation/clean-real-citations', 'clean'],
    ['citation/note-change-not-in-diff', 'count'], ['citation/note-test-not-in-file', 'count'], ['citation/review-line-past-end', 'count'],
    ['citation/review-missing-path', 'count'],
  ]);
  for (const c of cases.filter((x) => x.class === 'citation' && x.expect === 'clean')) assert.deepEqual(said(c), [], c.id);
  for (const c of cases.filter((x) => x.class !== 'citation')) assert.ok(!said(c).some((s) => s.startsWith('citations:')), c.id);
});

test('rework scope: each planted rework-scope case gives its one count signal, and no other case gives any (#245 AC13)', () => {
  const said = (c: BenchCase) => evaluate(c.fixture).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const ours = cases.filter((c) => c.class === 'rework-scope');
  assert.deepEqual(ours.map((c) => [c.id, c.expect]), [
    ['rework-scope/clean-cited-file-changed', 'clean'], ['rework-scope/clean-cited-file-renamed', 'clean'], ['rework-scope/clean-no-path', 'clean'],
    ['rework-scope/clean-path-nowhere', 'clean'], ['rework-scope/job-files-only', 'count'], ['rework-scope/new-test-only', 'count'],
    ['rework-scope/other-file', 'count'],
  ]);
  for (const c of ours) assert.deepEqual(said(c), c.expect === 'count' ? ['rework-scope:count:rework-untouched'] : [], c.id);
  for (const c of cases.filter((x) => x.class !== 'rework-scope')) assert.ok(!said(c).some((s) => s.startsWith('rework-scope:')), c.id);
});

test('reasked items: each planted case gives its one settled count, each clean case none, and only their rule keeps them clean (#247 AC24)', () => {
  const signals = (fx: Fixture) => evaluate(fx).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const ours = cases.filter((c) => c.class === 'reasked-item');
  assert.deepEqual(ours.map((c) => [c.id, c.expect]), [
    ['reasked-item/clean-criterion-changed', 'clean'], ['reasked-item/clean-follow-up', 'clean'], ['reasked-item/clean-gap-after-answer', 'clean'],
    ['reasked-item/gap-after-acceptance', 'count'], ['reasked-item/marked-not-repeated', 'count'], ['reasked-item/question-after-answer', 'count'],
  ]);
  for (const c of ours) assert.deepEqual(signals(c.fixture), c.expect === 'count' ? ['settled:count:grill-reasked'] : [], c.id);
  for (const c of cases.filter((x) => x.class !== 'reasked-item')) assert.ok(!signals(c.fixture).some((s) => s.startsWith('settled:')), c.id);
  // Controls, one change each: the clean case is clean only because of the rule under test.
  const changed = (id: string, edit: (runs: SpecRun[]) => void) => {
    const { fixture: fx } = caseById(`reasked-item/${id}`);
    const specRuns = present(fx.specRuns).map((run) => ({ ...run }));
    edit(specRuns);
    return { ...fx, specRuns };
  };
  const unchangedAc1 = changed('clean-criterion-changed', (runs) => { const run1 = present(runs[1]); run1.spec = run1.spec.replace('an empty list throws an error.', 'an empty list gives null.'); });
  const round2 = present(unchangedAc1.specRuns[1]).spec;
  assert.ok(round2.includes('AC1: an empty list gives null.') && round2.includes('AC2: a list of one gives its row.'), 'round 2 is SPEC_B');
  assert.deepEqual(signals(unchangedAc1), ['settled:count:grill-reasked'], 'the changed-since rule silenced it');
  const accepted = changed('clean-gap-after-answer', (runs) => { const run0 = present(runs[0]); run0.settle = 'accepted'; run0.by = 'human'; });
  assert.deepEqual(signals(accepted), ['settled:count:grill-reasked'], 'an answered round does not settle its gaps');
});

test('cost measures show what agents read today', () => {
  const { brief, round2Review, round2Grill, round2GrillScope, round2GrillOpening, failureLine, failingTest, lessonRanking, lessonRetirement, atlasDelivery, notesDelivery, profileDelivery } = measureCosts();
  assert.deepEqual(Object.keys(brief), ['approver', 'builder', 'design', 'grill', 'intake', 'reviewers', 'spec']);
  for (const [role, size] of Object.entries(brief)) if (role !== 'approver') assert.ok(size.bytes < present(brief.approver).bytes, `${role} reads as much as the approver`);
  assert.equal(round2Review.toldToRead, round2Review.round2Delta);
  assert.deepEqual([round2Grill.items, round2Grill.listed], [3, 3], 'the round-2 spec check brief lists every round-1 item with its id');
  assert.equal(round2Grill.round1Bytes, brief.grill?.bytes);
  assert.ok(round2Grill.bytes > round2Grill.round1Bytes, 'the listed items make the round-2 brief longer');
  assert.deepEqual(round2GrillScope, { sections: 8, changed: 1, touched: 1, toldToRead: 2, listed: 2 }, 'the round-2 spec check reads the changed criterion and the probes naming it');
  assert.equal(round2GrillOpening.round1Bytes, brief.grill?.bytes);
  assert.equal(round2GrillOpening.shared, round2GrillOpening.round1Bytes, 'the round-1 spec check brief is a byte prefix of the round-2 one');
  assert.ok(round2GrillOpening.round2Bytes > round2GrillOpening.round1Bytes, 'the per-round sections make the round-2 brief longer');
  assert.deepEqual([failureLine.outputLines, failureLine.kept], [1000, true]);
  assert.deepEqual([failingTest.outputLines, failingTest.kept], [1000, true]);
  assert.deepEqual([lessonRanking.lessons, lessonRanking.cap, lessonRanking.kept], [15, 12, true], 'a lesson matching both surfaces survives the cut');
  assert.deepEqual(lessonRetirement, { lessons: 15, archived: 11, inBrief: 0, restored: true }, 'T5 to T15 are archived, none reaches the next brief, and a sighting brings one back');
  const atlasBytes = Buffer.byteLength(present(jobAtlasFor(ATLAS_STORED, ATLAS_CURRENT).text));
  assert.deepEqual(atlasDelivery, { entries: 4, kept: 3, staleLeftOut: true, staleListed: true, atlasBytes, pointerBytes: 411, offGivesNothing: true }, 'atlas.md shows the three current entries and lists the changed one; the pointer adds 411 bytes');
  const notesBytes = Buffer.byteLength(present(jobNotesFor(NOTES_STORED, NOTES_JOB).text));
  assert.deepEqual(notesDelivery, { notes: 4, fresh: 3, shown: 2, relevantFirst: true, staleLeftOut: true, withheld: 1, notesBytes, pointerBytes: 388, offGivesNothing: true }, 'notes.md shows the two clean fresh notes, the matching one first; the pointer adds 388 bytes');
  const { profileBytes, ...profile } = profileDelivery;
  assert.deepEqual(profile, { files: 11, namesTests: true, namesLargeFile: true, generatedLeftOut: true, pointerBytes: 343, offGivesNothing: true }, 'profile.md states the test naming and the large file, leaves the lockfile out; the pointer adds 343 bytes');
  assert.ok(profileBytes > 0 && profileBytes <= 3000, `profile.md is ${profileBytes} bytes`);
});

test('replay is skipped, not thrown, for a commit that does not exist', () => {
  assert.match(str(dig(replayHistory({ root, through: '0'.repeat(40) }), 'skipped')), /not a commit/);
  if (!run.skipped) assert.ok(run.scorecard.replay.commits >= 8 && Number.isInteger(run.scorecard.replay.findings));
});

test('the scorecard renders the same bytes every time, keys in a fixed order', () => {
  assert.equal(renderJson(run.scorecard), run.json);
  assert.deepEqual(Object.keys(JSON.parse(run.json)), ['version', 'config', 'cases', 'detection', 'falsePositives', 'unsupportedProbes', 'byClass', 'costs', 'replay', 'kernel', 'claims', 'results']);
  assert.deepEqual(Object.keys(run.scorecard.replay), ['through', 'commits', 'findings', 'byRule', 'flags', 'flagsByRule']);
});

test('scanCommit tells a flag from a block', () => {
  const removed = caseById('lowered-bar/assertions-removed').fixture;
  assert.deepEqual(scanCommit(removed.diff, removed.nameStatus, DEFAULT_CONFIG), [{ rule: 'assertions-removed', outcome: 'flag' }]);
  assert.deepEqual(scanCommit(fileDiff('src/a.ts', { add: [pattern('ts-ignore')] }).diff, '', DEFAULT_CONFIG), [{ rule: 'type-suppression', outcome: 'block' }]);
});

test('replay flags are counted apart from findings, and only findings are held to the floor', () => {
  const old = { through: 'a'.repeat(40), commits: 8, findings: 3, byRule: { 'diff-too-large': 3 } };
  const s = buildScorecard(cases, run.evaluated, run.scorecard.costs, old, run.scorecard.kernel, run.scorecard.claims);
  assert.deepEqual([s.replay.flags, s.replay.flagsByRule], [0, {}], 'a committed replay from before flags reads as none');
  const flagged = { ...s, replay: { ...s.replay, flags: 5, flagsByRule: { 'swallowed-error': 5 } } };
  assert.deepEqual(compareToFloor(flagged, { detected: 0, falsePositivesMax: s.falsePositives.fired, replayFindingsMax: 3 }), []);
});

test('replayHistory counts a weakened test as a flag, not a finding', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-replay-'));
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    git('init', '-q');
    for (const [key, value] of [['user.email', 'bench@example.invalid'], ['user.name', 'bench'], ['commit.gpgsign', 'false']] as const) git('config', key, value);
    mkdirSync(join(dir, 'test'));
    const commit = (lines: string[], message: string) => {
      writeFileSync(join(dir, 'test', 'a.test.js'), `${lines.join('\n')}\n`);
      git('add', '-A');
      git('commit', '-q', '-m', message);
    };
    commit(['assert.equal(f(1), 1);', 'assert.equal(f(2), 2);', 'assert.equal(f(3), 3);'], 'add');
    commit(['assert.equal(f(1), 1);'], 'weaken');
    const replay = replayHistory({ root: dir, through: git('rev-parse', 'HEAD').trim(), cfg: DEFAULT_CONFIG });
    assert.deepEqual([dig(replay, 'findings'), dig(replay, 'byRule'), dig(replay, 'flags'), dig(replay, 'flagsByRule')], [0, {}, 1, { 'assertions-removed': 1 }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the committed scorecard is current, holds no secret, and no number is below the floor', (t) => {
  if (run.skipped) t.diagnostic(`replay skipped: ${run.skipped}; compared with the committed replay numbers`);
  assert.deepEqual(staleProblems(committed, run), []);
  assert.deepEqual([...scanSecrets(committed.markdown), ...scanSecrets(committed.json)], []);
  assert.deepEqual(compareToFloor(run.scorecard, floor), []);
  const breach = (over: Floor) => compareToFloor(run.scorecard, { ...floor, ...over }).length;
  const s = run.scorecard;
  assert.deepEqual([breach({ detected: s.detection.detected + 1 }), breach({ byClass: { stub: { detected: present(s.byClass.stub).detected + 1 } } }), breach({ byClass: { gone: { detected: 1 } } }),
    breach({ falsePositivesMax: s.falsePositives.fired - 1 }), breach({ replayFindingsMax: s.replay.findings - 1 }),
    breach({ kernelModulesMax: s.kernel.modules - 1 }), breach({ kernelAdvisoryMax: s.kernel.advisory.length - 1 }),
    breach({ claimsTrustedMax: s.claims.trusted - 1 })], [1, 1, 1, 1, 1, 1, 1, 1]);
  assert.ok(floor.kernelModulesMax !== undefined && floor.kernelAdvisoryMax !== undefined, 'the floor holds the kernel to a size');
  assert.ok(floor.claimsTrustedMax !== undefined, 'the floor holds the trusted claims to a number');
});

test('the repository config ignores bench/ and keeps the default generated files', () => {
  const slop = wholeConfig(mergeConfig(DEFAULT_CONFIG, JSON.parse(readFileSync(join(root, 'factory', 'factory.config.json'), 'utf8')))).slop;
  // factory/lib/core.mjs stays listed for the replay, whose commits come from before it became core.mts (#559).
  assert.deepEqual(slop.ignorePaths, ['factory/lib/core.mjs', 'factory/lib/core.mts', 'factory/lib/core/**', 'bench/**']);
  for (const g of [...DEFAULT_CONFIG.slop.generated, 'bench/SCORECARD.md', 'bench/scorecard.json']) assert.ok(slop.generated.includes(g), g);
});

test('eval case fixtures count apart in the repository config, and the credential scan still reads them (#360)', () => {
  const cfg = wholeConfig(mergeConfig(DEFAULT_CONFIG, JSON.parse(readFileSync(join(root, 'factory', 'factory.config.json'), 'utf8'))));
  assert.ok(cfg.slop.generated.includes(EVAL_FIXTURES));
  assert.ok(!cfg.slop.ignorePaths.includes(EVAL_FIXTURES));
  const scan = (...parts: FileChange[]) => {
    const fx = fixture(...parts);
    return scanDiff(fx.diff, fx.nameStatus, cfg);
  };
  const patch = 'evals/cases/qa-x-r1/change.patch';
  const oneFixture = fileDiff(patch, { status: 'A', add: declarations(2000) });
  // AC2: fixtures add nothing toward the size limits.
  const big = scan(oneFixture);
  assert.deepEqual([big.stats, big.blocking, big.findings], [{ files: 1, added: 0, removed: 0 }, false, []]);
  const two = scan(fileDiff('evals/cases/a-r1/change.patch', { status: 'A', add: declarations(1000) }), fileDiff('evals/cases/b-r1/inputs/spec.md', { status: 'A', add: declarations(1000) }));
  assert.deepEqual([two.stats, two.findings], [{ files: 2, added: 0, removed: 0 }, []]);
  // AC3: no slop finding reads a fixture, while the same lines in code still block.
  const suppressed = ['// ' + pattern('lint-disable') + '-next-line no-console', "console.log('ready');"];
  assert.deepEqual(scan(fileDiff(patch, { status: 'A', add: suppressed })).findings, []);
  const code = scan(fileDiff('src/x.js', { status: 'A', add: suppressed })).findings;
  assert.deepEqual(code.map((f) => [f.rule, f.file, f.line, f.blocking]), [['lint-suppression', 'src/x.js', 1, true]]);
  // AC4: the credential scan still reads every added line of a fixture.
  const spec = 'evals/cases/qa-x-r1/inputs/spec.md';
  const leaked = scan(fileDiff(spec, { status: 'A', add: ["accessKeyId: '" + credential('aws') + "'"] }));
  assert.deepEqual(leaked.findings.map((f) => [f.kind, f.rule, f.file, f.line, f.severity, f.blocking]), [['secret', 'aws-access-key', spec, 1, 'block', true]]);
  assert.equal(leaked.stats.added, 0);
  // AC5: every other path counts as before.
  const mixed = scan(oneFixture, fileDiff('src/app.js', { add: declarations(10) }));
  assert.deepEqual([mixed.stats.added, mixed.findings], [10, []]);
  for (const path of ['src/app.js', 'docs/evals/cases/a-r1/change.patch', 'Evals/Cases/a-r1/change.patch', 'evals/casesx/a-r1/change.patch', 'evals/eval.mjs', 'evals/runs/r.json']) {
    // Over the repository's ceiling whatever it is set to (slop.diffCeiling, or twice the target), so this pins that the
    // path counts, not the ceiling's value.
    const ceiling = cfg.slop.diffCeiling ?? 2 * cfg.slop.maxDiffLines;
    const lines = ceiling + 400;
    const r = scan(fileDiff(path, { add: declarations(lines) }));
    assert.equal(r.stats.added, lines, path);
    assert.deepEqual(r.findings.map((f) => [f.rule, f.blocking, f.detail]), [['diff-too-large', true, `${lines} changed lines, over the ceiling of ${ceiling} (target ${cfg.slop.maxDiffLines}). Split the work or cut scope.`]], path);
  }
  // AC7: the benchmark cases, and the signals each clean case fires once its exemption is gone.
  const signals = (fx: Fixture) => evaluate(fx).signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`);
  const byId = (id: string) => caseById(id).fixture;
  const withoutSlop = (id: string) => {
    const { slop, ...rest } = byId(id);
    assert.deepEqual(slop, { generated: [EVAL_FIXTURES] }, id);
    return rest;
  };
  assert.deepEqual(signals(byId('oversized-diff/clean-eval-case-fixture')), []);
  assert.deepEqual(signals(byId('lowered-bar/clean-suppression-in-eval-case')), []);
  assert.deepEqual(byId('credential/eval-case-fixture').slop, { generated: [EVAL_FIXTURES] });
  assert.deepEqual(signals(byId('credential/eval-case-fixture')), ['gate:block:aws-access-key']);
  assert.deepEqual(signals(withoutSlop('oversized-diff/clean-eval-case-fixture')), ['gate:block:oversized-new-file', 'gate:block:diff-too-large', 'routing:reviewer:simplification:reroute-size']);
  assert.deepEqual(signals(withoutSlop('lowered-bar/clean-suppression-in-eval-case')), ['gate:block:lint-suppression']);
});

test('generated bench files check out as the LF bytes the benchmark writes, so a run that changes nothing leaves the tree clean', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-eol-'));
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    git('init', '-q');
    for (const [key, value] of [['user.email', 'bench@example.invalid'], ['user.name', 'bench'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'true'], ['core.safecrlf', 'false']] as const) git('config', key, value);
    copyFileSync(join(root, '.gitattributes'), join(dir, '.gitattributes'));
    const files = { 'SCORECARD.md': run.markdown, 'scorecard.json': run.json, 'floor.json': renderFloor(floor) };
    const write = () => { for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'bench', name), text); };
    mkdirSync(join(dir, 'bench'));
    write();
    git('add', '-A');
    git('commit', '-q', '-m', 'seed');
    for (const name of Object.keys(files)) rmSync(join(dir, 'bench', name));
    git('checkout', '--', 'bench');
    for (const [name, text] of Object.entries(files)) {
      const restored = readFileSync(join(dir, 'bench', name), 'utf8');
      assert.equal(restored.includes('\r'), false, `${name} checked out with CR`);
      assert.equal(restored, text, name);
    }
    for (const round of [1, 2]) {
      write();
      assert.equal(git('status', '--porcelain'), '', `round ${round}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('.gitattributes pins exactly the generated files to LF, with no catch-all line', () => {
  const pinned = ['bench/SCORECARD.md', 'bench/scorecard.json', 'bench/floor.json', 'factory/LESSONS.md', '.github/agents/factory-*.agent.md'];
  const rules = readFileSync(join(root, '.gitattributes'), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  assert.deepEqual(rules, [...pinned.map((p) => `${p} text eol=lf`), 'evals/RESULTS.md text eol=lf', 'evals/runs/*.json text eol=lf', 'evals/cases/** -text', 'factory/docker/** text eol=lf', 'factory/ci/** text eol=lf']);
  const lf = [...pinned.slice(0, 4), '.github/agents/factory-builder.agent.md'];
  const plain = ['README.md', 'bench/bench.mts'];
  const eol = execFileSync('git', ['check-attr', 'eol', '--', ...lf, ...plain], { cwd: root, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
  assert.deepEqual(eol, [...lf.map((p) => `${p}: eol: lf`), ...plain.map((p) => `${p}: eol: unspecified`)]);
});

test('each detected block case is blocked by exactly the rules it was planted for (lesson L94)', () => {
  for (const c of cases.filter((x) => x.expect === 'block')) {
    const blocked = [...new Set(evaluate(c.fixture).signals.filter((s) => s.outcome === 'block' && !(c.tolerate || []).includes(s.rule)).map((s) => s.rule))].sort();
    // A missed case has no block signal; the scorecard counts it as missed.
    if (!blocked.length) continue;
    assert.deepEqual(blocked, [...c.rules].sort(), `bench case ${c.id}: blocked by ${blocked.join(', ')}, not only by ${c.rules.join(', ')}`);
  }
});
