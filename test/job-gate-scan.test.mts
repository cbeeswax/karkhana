// End-to-end tests of the job program: the gate's contracts, custom reviewers and duplication checks, in factory/cli/job/gate-run.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  jobText,
  makeRepo,
  onMain,
  passReviews,
  present,
  specDone,
  toBuild,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

// Function contracts (#446): the gate's contract check end to end. The spec's one criterion is AC1.
const SUM_BARE = 'export function sum(a, b) {\n  return a + b;\n}\n';
const sumWith = (tag: string) => `/**\n * Adds two numbers.\n * Requires: a and b are finite numbers.\n * Ensures (${tag}): returns a + b.\n */\n${SUM_BARE}`;
const CONTRACT_PROBLEM = 'Exported functions or classes were added or changed without a valid contract block, or a contract tag names no criterion of spec.md (listed under "Function contracts"). Add the block the function-contracts skill describes; do not remove the export or the tag to get past the check.';
const SUM_MISSING_ROW = '- BLOCKING `contract-missing` in src/sum.mjs:1: function sum has no /** */ doc block';

/** Commits `text` as src/sum.mjs in job `id`'s worktree, making the folder first. */
function commitSum(r: Repo, id: string, text: string) {
  mkdirSync(join(worktreeOf(r.state(id)), 'src'), { recursive: true });
  r.commit(id, 'src/sum.mjs', text);
}

test('contracts: the gate fails an uncontracted export, then an unknown tag, then passes a contracted one (#446 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add sum');
    specDone(r, id);
    commitSum(r, id, SUM_BARE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    let gate = jobText(r, id, 'gate-1.md');
    assert.ok(present(present(gate.split('## Must fix\n\n')[1]).split('\n\n')[0]).split('\n').includes(`- ${CONTRACT_PROBLEM}`), gate);
    assert.ok(gate.includes(`## Function contracts\n\nMode \`public\`: 1 public declaration checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.\n\n${SUM_MISSING_ROW}`), gate);
    assert.ok(gate.indexOf('## Acceptance criteria evidence') < gate.indexOf('## Function contracts'));
    assert.equal(r.state(id).stage, 'build');
    assert.ok(jobText(r, id, 'brief-builder.md').includes("## Function contracts\n\nThis project's `contracts` setting is `public`."));

    commitSum(r, id, sumWith('AC7'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- BLOCKING `contract-unknown-criterion` in src/sum.mjs:4: AC7 is not a criterion of spec.md'), gate);
    assert.ok(!gate.includes('contract-missing'), gate);

    commitSum(r, id, sumWith('AC-1'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('- BLOCKING `contract-untested` in src/sum.mjs:6: function sum is new and contracted, but no test file this diff changes names it'));

    mkdirSync(join(worktreeOf(r.state(id)), 'test'), { recursive: true });
    r.commit(id, 'test/sum.test.mjs', "import { sum } from '../src/sum.mjs';\nif (sum(1, 2) !== 3) throw new Error('sum');\n");
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('## Function contracts\n\nMode `public`: 1 public declaration checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.\n\nNo findings.'));
  } finally { r.cleanup(); }
});

test('contracts: off turns the gate check and every brief section off, and a branch cannot turn it off (#446 AC14)', () => {
  const off = makeRepo({ contracts: 'off' });
  try {
    const id = toBuild(off, 'Add sum');
    specDone(off, id);
    commitSum(off, id, SUM_BARE);
    assert.match(off.job('gate', id).out, /Gate PASSED/);
    assert.ok(!jobText(off, id, 'gate-1.md').includes('## Function contracts'));
    for (const brief of ['brief-builder.md', 'brief-spec.md', 'brief-reviewers.md', 'brief.md']) assert.ok(!jobText(off, id, brief).includes('## Function contracts'), brief);
  } finally { off.cleanup(); }
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add sum');
    specDone(r, id);
    const config = JSON.parse(readFileSync(join(r.root, 'factory', 'factory.config.json'), 'utf8'));
    r.commit(id, 'factory/factory.config.json', JSON.stringify({ ...config, contracts: 'off' }));
    commitSum(r, id, SUM_BARE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes(SUM_MISSING_ROW));
  } finally { r.cleanup(); }
});

test('contracts: the same contract finding twice in a row goes to a human (#446 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add sum');
    specDone(r, id);
    commitSum(r, id, SUM_BARE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(r.job('gate', id).out, /Gate FAILED the same way twice: not converging\./);
    const s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.ok(present(s.blockedReason).includes('scan main contract-missing src/sum.mjs'), present(s.blockedReason));
  } finally { r.cleanup(); }
});

test('contracts: an invalid contracts value stops every job.mjs command (#446 AC2)', () => {
  const r = makeRepo();
  try {
    const path = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), contracts: 'strict' }));
    for (const command of [['status'], ['list']]) {
      const out = r.job(...command);
      assert.deepEqual([out.code, out.out.trim()], [1, 'ERROR: contracts must be one of: off, public, all (it is "strict").'], command.join(' '));
    }
  } finally { r.cleanup(); }
});

test('custom reviewers: a missing rules file stops every command; with it, the reviewer is routed, named in NEXT: and gives its verdict (#483)', () => {
  const r = makeRepo({ routing: { custom: { 'house-rules': { always: true } } } });
  try {
    const refused = r.job('queue');
    assert.equal(refused.code, 1);
    assert.match(refused.out, /routing\.custom names the reviewer "house-rules", but factory\/custom\/reviewers\/house-rules\.md is missing/);
    mkdirSync(join(r.root, 'factory', 'custom', 'reviewers'), { recursive: true });
    mkdirSync(join(r.root, 'factory', 'custom', 'guidelines'), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'custom', 'reviewers', 'house-rules.md'), '# House rules\n\n- Every exported function has a doc comment.\n');
    onMain(r, 'factory/custom/guidelines/spec.md', '# Spec guidelines\n\n- Name the feature flag.\n');
    const id = toBuild(r, 'Add a report', ['--risk', 'low', '--surfaces', 'logic'], 'feature');
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'house-rules']);
    assert.match(jobText(r, id, 'brief-spec.md'), /`factory\/custom\/guidelines\/spec\.md`/);
    assert.doesNotMatch(jobText(r, id, 'brief-builder.md'), /Team guidelines/);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const gate = r.job('gate', id);
    assert.match(gate.out, /Gate PASSED/);
    assert.match(gate.out, /"factory-reviewer-custom" as house-rules \(model sonnet, whole diff\)/);
    passReviews(r, id);
    assert.equal(present(present(r.state(id).verdicts[1])['house-rules']).verdict, 'pass');
  } finally { r.cleanup(); }
});

// Duplicated code (#504): the gate's duplication check end to end.
const MEAN_BODY = ['  const a = input.trim();', '  const b = a.split(",");', '  const c = b.map(Number);', '  const d = c.filter(Number.isFinite);', '  const e = d.reduce((x, y) => x + y, 0);', '  return e / d.length;'];
const meanFn = (name: string) => [`function ${name}(input) {`, ...MEAN_BODY, '}', `module.exports = { ${name} };`, ''].join('\n');

test('duplication: the gate lists a copied run as a warning and passes; under block it fails; a test file copy is not read (#504)', () => {
  for (const [mode, result] of [['flag', /Gate PASSED/], ['block', /Gate FAILED/]] satisfies [string, RegExp][]) {
    const r = makeRepo({ duplication: { mode, minLines: 6 } });
    try {
      onMain(r, 'stats.js', meanFn('average'));
      const id = toBuild(r, 'Add mean');
      specDone(r, id);
      r.commit(id, 'mean.js', meanFn('mean'));
      assert.match(r.job('gate', id).out, result, mode);
      const gate = jobText(r, id, 'gate-1.md');
      const level = mode === 'block' ? 'BLOCKING' : 'warning';
      assert.ok(gate.includes(`## Duplicated code\n\nMode \`${mode}\`, runs of 6 or more meaningful added lines, against 3 source file(s).\n\n- ${level} \`duplicated-block\` mean.js:2-7 (6 meaningful lines) repeats stats.js:2.`), gate);
      assert.equal(gate.includes('The diff copies code that already exists in the repository'), mode === 'block', gate);
    } finally { r.cleanup(); }
  }
  const r = makeRepo();
  try {
    onMain(r, 'stats.js', meanFn('average'));
    const id = toBuild(r, 'Add a test');
    specDone(r, id);
    mkdirSync(join(worktreeOf(r.state(id)), 'test'), { recursive: true });
    r.commit(id, 'test/mean.test.js', meanFn('mean'));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Duplicated code'), 'a diff that adds to no source file reads nothing');
  } finally { r.cleanup(); }
});

// Journey tests (#642): the gate's journey rule end to end.
const JOURNEY_FILE = 'e2e/checkout.test.js';
const JOURNEY_TEXT = "// The checkout journey.\nconsole.log('checkout');\n";
const JOURNEY_ROW = '- BLOCKING `journey-test-edited` in e2e/checkout.test.js: journey test changed. Journey tests are the contract: make them pass, do not change them. A person who wants this job to change it runs: node factory/bin/job.mjs feedback <job> "<why>" --allow-journey e2e/checkout.test.js';

test('journey tests: a build that edits a listed journey test fails the gate; with no list the same edit passes (#642)', () => {
  const r = makeRepo({ journeyTests: ['e2e/**'] });
  try {
    mkdirSync(join(r.root, 'e2e'));
    onMain(r, JOURNEY_FILE, JOURNEY_TEXT);
    const id = toBuild(r, 'Change checkout');
    assert.ok(jobText(r, id, 'brief-builder.md').includes('## Journey tests\n\n'), 'the builder is told the contract');
    assert.ok(jobText(r, id, 'brief-builder.md').includes('- `e2e/**`'));
    specDone(r, id);
    r.commit(id, JOURNEY_FILE, `${JOURNEY_TEXT}// pay later\n`);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes(`## Slop and secrets scan\n\n${JOURNEY_ROW}`), gate);
    assert.ok(present(gate.split('## Must fix\n\n')[1]).includes('A journey test was changed, deleted or renamed'), gate);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
  const off = makeRepo();
  try {
    mkdirSync(join(off.root, 'e2e'));
    onMain(off, JOURNEY_FILE, JOURNEY_TEXT);
    const id = toBuild(off, 'Change checkout');
    assert.ok(!jobText(off, id, 'brief-builder.md').includes('## Journey tests'));
    specDone(off, id);
    off.commit(id, JOURNEY_FILE, `${JOURNEY_TEXT}// pay later\n`);
    assert.match(off.job('gate', id).out, /Gate PASSED/);
    assert.ok(!jobText(off, id, 'gate-1.md').includes('journey-test-edited'));
  } finally { off.cleanup(); }
});

test('journey tests: an invalid journeyTests value stops every job.mjs command (#642)', () => {
  const r = makeRepo();
  try {
    const path = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), journeyTests: 'e2e/**' }));
    const out = r.job('status');
    assert.deepEqual([out.code, out.out.trim()], [1, 'ERROR: journeyTests must be a list of path patterns, each a non-empty string (it is "e2e/**").']);
  } finally { r.cleanup(); }
});

// Journey trust (#719): a journey test the job adds is read at the gate and flagged, never failing it.
const PW_IMPORT = "import { test, expect } from '@playwright/test';";
const WAITING_JOURNEY = [PW_IMPORT, "test('pay', async ({ page }) => {", "  await page.getByRole('button', { name: 'Pay' }).click();", '  await page.waitForTimeout(1000);', "  await expect(page.getByText('Paid')).toBeVisible();", '});', ''].join('\n');
const CLEAN_JOURNEY = [PW_IMPORT, "test('pay', async ({ page }) => {", "  await page.getByRole('button', { name: 'Pay' }).click();", "  await expect(page.getByText('Paid')).toBeVisible();", '  await expect(page).toHaveURL(/receipt/);', '});', ''].join('\n');

/** A job in repo `r` that adds `text` as e2e/pay.journey.js, at its gate. */
function journeyJob(r: Repo, text: string): string {
  const id = toBuild(r, 'Add the pay journey');
  specDone(r, id);
  mkdirSync(join(worktreeOf(r.state(id)), 'e2e'), { recursive: true });
  r.commit(id, 'e2e/pay.journey.js', text);
  return id;
}

test('journey trust: an added journey test with a fixed wait and one assertion is flagged, the gate passes; a clean one adds no section (#719)', () => {
  const r = makeRepo({ journeyTests: ['e2e/**'] });
  try {
    const id = journeyJob(r, WAITING_JOURNEY);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('\n## Journey tests\n\n- `e2e/pay.journey.js` (Playwright): 1 fixed wait (line 4). Wait on a condition instead: an element, a response or a web-first assertion.\n- `e2e/pay.journey.js` (Playwright): 1 assertion call seen in this file. A journey should check the outcome at more than one point.\n'), gate);
    assert.ok(gate.includes('Whether each journey creates its own data is not checked.'), gate);
    const kinds = (r.state(id).sloppyWork ?? []).filter((e) => String(e.kind).startsWith('gate-journey-')).map((e) => [e.kind, e.stage, e.round, e.detail]);
    assert.deepEqual(kinds, [['gate-journey-fixed-wait', 'build', 1, '1 file'], ['gate-journey-single-assertion', 'build', 1, '1 file']]);
  } finally { r.cleanup(); }
  const s = makeRepo({ journeyTests: ['e2e/**'] });
  try {
    const id = journeyJob(s, CLEAN_JOURNEY);
    assert.match(s.job('gate', id).out, /Gate PASSED/);
    assert.ok(!jobText(s, id, 'gate-1.md').includes('## Journey tests'));
    assert.equal((s.state(id).sloppyWork ?? []).some((e) => String(e.kind).startsWith('gate-journey-')), false);
  } finally { s.cleanup(); }
});
