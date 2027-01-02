// End-to-end tests of the job program: the journeys command, in factory/cli/job/journeys.mts (#722): the list of
// critical journeys, a person's check of it, and one journey built at a time, in a throwaway repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  journeysText,
  readJourneys,
} from '../factory/lib/core.mts';
import {
  makeRepo,
  notesDir,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

const SELF = 'node factory/bin/job.mjs';
const listPath = (r: Repo) => join(notesDir(r), 'journeys.json');
const stored = (r: Repo) => JSON.parse(readFileSync(listPath(r), 'utf8'));
const bytes = (r: Repo) => (existsSync(listPath(r)) ? readFileSync(listPath(r), 'utf8') : null);
const statuses = (r: Repo) => stored(r).journeys.map((j: { id: string; status: string }) => `${j.id}:${j.status}`);
const entry = (id: string, title: string) => ({ id, title, why: `A broken ${id} wakes someone at night.`, failures: [`${id} fails silently`, `${id} times out`] });
const PROPOSAL = [entry('sign-in', 'Sign in with email'), entry('checkout', 'Pay for a cart'), entry('search', 'Find a product'), entry('export', 'Export a report')];
const writeFile = (r: Repo, path: string, text: string) => { mkdirSync(join(r.root, path, '..'), { recursive: true }); writeFileSync(join(r.root, path), text); };

/** Runs a journeys command and asserts its exit code; returns its output. */
function run(r: Repo, code: number, ...args: string[]): string {
  const out = r.job('journeys', ...args);
  assert.equal(out.code, code, out.out);
  return out.out.trim();
}

test('journeys: propose, show, next refused, a person\'s check, one journey at a time, a dispute a person answers, then passing', () => {
  const r = makeRepo({ journeyTests: ['e2e/**'] });
  try {
    // Before any list, show says so and next is refused.
    assert.equal(run(r, 0, 'show'), `No journey list yet.\nNEXT: propose the list of critical journeys: ${SELF} journeys propose --file <json file>`);
    writeFile(r, 'proposal.json', JSON.stringify({ journeys: PROPOSAL }));
    assert.equal(run(r, 0, 'propose', '--file', 'proposal.json'), `Stored 4 proposed journeys in factory/memory/journeys.json. A person checks the list next, never the orchestrator: ${SELF} journeys check [--drop <id>]... [--first <id>].`);
    assert.deepEqual(statuses(r), ['sign-in:proposed', 'checkout:proposed', 'search:proposed', 'export:proposed']);
    assert.match(run(r, 0, 'show'), /^Journey list, not checked by a person yet:\nProposed:\n {2}- sign-in: Sign in with email\n[\s\S]*\nNEXT: a person checks the list, never the orchestrator: /);
    assert.equal(run(r, 1, 'next'), `ERROR: No journey is built before a person checks the list: ${SELF} journeys check [--drop <id>]... [--first <id>].`);
    assert.equal(run(r, 1, 'start', 'sign-in'), `ERROR: No journey is built before a person checks the list: ${SELF} journeys check [--drop <id>]... [--first <id>].`);
    // A person checks it: export dropped, checkout first.
    assert.equal(run(r, 0, 'check', '--drop', 'export', '--first', 'checkout'), `A person checked the journey list: 3 accepted, 1 dropped; checkout is built first. (journeys check is a person's step; the orchestrator never runs it.) Next: ${SELF} journeys next.`);
    assert.deepEqual(statuses(r), ['sign-in:accepted', 'checkout:accepted', 'search:accepted', 'export:dropped']);
    assert.ok(Number.isFinite(Date.parse(stored(r).checked.at)));
    assert.equal(run(r, 1, 'propose', '--file', 'proposal.json'), 'ERROR: A person already checked the journey list; to replace it, propose again with --again, which keeps the passing journeys still listed.');
    // The hardest goes first, and only one at a time.
    assert.equal(run(r, 0, 'next'), `Build journey checkout now, the hardest, first: Pay for a cart. Run: ${SELF} journeys start checkout.`);
    assert.equal(run(r, 1, 'start', 'sign-in'), 'ERROR: Journey sign-in is not the one to build now; next names checkout.');
    assert.equal(run(r, 1, 'brief'), `ERROR: No journey is building, so there is no ticket; run ${SELF} journeys next, then ${SELF} journeys start <id> for the journey it names.`);
    assert.equal(run(r, 0, 'start', 'checkout'), `Journey checkout is building. Next, its ticket: ${SELF} journeys brief; when the job built from it merges: ${SELF} journeys pass checkout --test <path>.`);
    // The ticket that builds it as a job: read-only, the title, the body and what to run next.
    const before = bytes(r);
    const brief = run(r, 0, 'brief').split(/\r?\n/);
    assert.equal(bytes(r), before, 'brief changes nothing');
    assert.deepEqual(brief.slice(0, 4), ['TITLE: Journey test: Pay for a cart', 'BODY:', 'Write one end-to-end journey test for the critical journey "Pay for a cart".', '']);
    assert.ok(brief.includes('- checkout fails silently') && brief.includes('- checkout times out'), brief.join('\n'));
    assert.ok(brief.includes('7. The test file is placed where a `journeyTests` pattern matches it: `e2e/**`.'), brief.join('\n'));
    assert.ok(brief.includes('Trace: Addy Osmani, "Testing for coding agents", 2026-12-20, https://addyo.substack.com/p/testing-for-coding-agents; journey checkout in factory/memory/journeys.json.'), brief.join('\n'));
    assert.equal(brief.at(-1), `NEXT: start a job from this ticket and run it like any other job: ${SELF} create --title "<the TITLE text>" --body "<the BODY text>". When that job merges: ${SELF} journeys pass checkout --test <path of the new test>. If it blocks because the new test fails and the application looks wrong: ${SELF} journeys dispute checkout --reason "<one line>".`);
    assert.equal(run(r, 1, 'start', 'sign-in'), 'ERROR: Journey checkout is already building; pass or dispute it before starting sign-in.');
    assert.match(run(r, 0, 'next'), /^Journey checkout is building; finish it first: /);
    // A pass with a test outside journeyTests, or not in the checkout, is refused.
    writeFile(r, 'tests/ui/checkout.spec.ts', 'test("pays", () => {});\n');
    assert.equal(run(r, 1, 'pass', 'checkout', '--test', 'tests/ui/checkout.spec.ts'), 'ERROR: tests/ui/checkout.spec.ts matches no journeyTests pattern, so the gate would not hold it as a journey test; add this line to factory/factory.config.json: "journeyTests": ["e2e/**","tests/ui/**"].');
    assert.equal(run(r, 1, 'pass', 'checkout', '--test', 'e2e/checkout.spec.ts'), 'ERROR: e2e/checkout.spec.ts is not a file in the checkout; write the journey\'s test there first.');
    writeFile(r, 'e2e/checkout.spec.ts', 'test("pays", () => {});\n');
    assert.equal(run(r, 0, 'pass', 'checkout', '--test', 'e2e/checkout.spec.ts'), `Journey checkout passes with e2e/checkout.spec.ts. No journey command is configured, so no run of the suite was checked. Build journey sign-in now: Sign in with email. Run: ${SELF} journeys start sign-in.`);
    // The second journey's new test fails: the question goes to a person and nothing else moves.
    run(r, 0, 'start', 'sign-in');
    assert.equal(run(r, 0, 'dispute', 'sign-in', '--reason', 'the session expires after one second'), `Journey sign-in is disputed and waits for a person: is the test wrong or the app? Nothing else changes until a person answers: ${SELF} journeys answer sign-in --wrong test|app [--note "<one line>"].`);
    assert.equal(run(r, 0, 'next'), `No journey to build now: journey sign-in's new test fails, and the question, is the test wrong or the app, waits for a person: ${SELF} journeys answer sign-in --wrong test|app [--note "<one line>"].`);
    const frozen = bytes(r);
    assert.match(run(r, 1, 'start', 'search'), /^ERROR: Journey sign-in is disputed and waits for a person to answer; nothing else changes until then: /);
    assert.match(run(r, 1, 'pass', 'sign-in', '--test', 'e2e/checkout.spec.ts'), /^ERROR: Journey sign-in is disputed/);
    assert.equal(bytes(r), frozen);
    assert.match(run(r, 1, 'brief'), /^ERROR: Journey sign-in is disputed and waits for a person to answer; there is no ticket to build until then: /);
    assert.equal(run(r, 0, 'answer', 'sign-in', '--wrong', 'app', '--note', 'the session length is read in seconds, not minutes'), `A person answered for journey sign-in: the app is wrong. It is building again: fix the app, not the test, from the ticket ${SELF} journeys brief, which now holds the answer; then ${SELF} journeys pass sign-in --test <path>. (journeys answer is a person's step; the orchestrator never runs it.)`);
    writeFile(r, 'e2e/sign-in.spec.ts', 'test("signs in", () => {});\n');
    assert.match(run(r, 0, 'pass', 'sign-in', '--test', 'e2e/sign-in.spec.ts'), /^Journey sign-in passes with e2e\/sign-in\.spec\.ts\. No journey command is configured, so no run of the suite was checked\. Build journey search now/);
    // With no journey command configured, a run is refused with the line to add.
    assert.equal(run(r, 1, 'run'), 'ERROR: No journey command is configured, so there is nothing to run; add the one command that runs the journey tests to factory/factory.config.json: "journeys": { "command": "<the command>" }.');
    // The file on disk: versioned, as journeysText writes it, with the answer and the tests recorded.
    const text = readFileSync(listPath(r), 'utf8');
    const read = readJourneys(text);
    assert.ok(read.ok && read.list);
    assert.equal(text, journeysText(read.list));
    const file = stored(r);
    assert.equal(file.version, 3);
    assert.equal(file.run, null);
    assert.deepEqual(file.journeys.map((j: { id: string; first: boolean; test: string | null }) => [j.id, j.first, j.test]), [['sign-in', false, 'e2e/sign-in.spec.ts'], ['checkout', true, 'e2e/checkout.spec.ts'], ['search', false, null], ['export', false, null]]);
    assert.deepEqual({ ...file.journeys[0].answer, at: 'x' }, { wrong: 'app', note: 'the session length is read in seconds, not minutes', at: 'x' });
    assert.equal(file.journeys[0].question, 'Is the test wrong or the app? the session expires after one second');
    assert.deepEqual(readdirSync(notesDir(r)), ['journeys.json'], 'no lock or temp file is left behind');
    // propose --again keeps the passing journeys still listed.
    writeFile(r, 'again.json', JSON.stringify([entry('checkout', 'Pay for a cart'), entry('refund', 'Refund an order')]));
    assert.match(run(r, 0, 'propose', '--again', '--file', 'again.json'), /\(1 passing journey kept\)/);
    assert.deepEqual(statuses(r), ['checkout:passing', 'refund:proposed']);
  } finally { r.cleanup(); }
});

test('journeys run: the configured command runs in the main checkout, the last run is stored, and pass rests on it', () => {
  const r = makeRepo({ journeyTests: ['e2e/**'], journeys: { command: 'node suite.js' } });
  try {
    // The suite: prints a line and fails while a marker file is there. Untracked files leave the tree clean.
    writeFile(r, 'suite.js', 'const fs = require("fs"); console.log("journey suite output"); process.exit(fs.existsSync("SUITE_FAILS") ? 1 : 0);\n');
    writeFile(r, 'e2e/checkout.spec.ts', 'test("pays", () => {});\n');
    writeFile(r, 'proposal.json', JSON.stringify(PROPOSAL.slice(0, 2)));
    assert.match(run(r, 1, 'run'), /^ERROR: There is no journey list yet; propose one first: /);
    run(r, 0, 'propose', '--file', 'proposal.json');
    assert.match(run(r, 1, 'run'), /^ERROR: No journey is built before a person checks the list: /);
    run(r, 0, 'check', '--first', 'checkout');
    run(r, 0, 'start', 'checkout');
    const pass = ['pass', 'checkout', '--test', 'e2e/checkout.spec.ts'];
    assert.equal(run(r, 1, ...pass), `ERROR: A journey passes only on a passing run of the journey suite, and none is recorded; run it first: ${SELF} journeys run.`);
    const head = () => r.g('rev-parse', 'HEAD').trim();
    const short = () => head().slice(0, 12);
    // A failing run: its output, the line, exit 1, and the run stored.
    writeFile(r, 'SUITE_FAILS', '');
    const failed = run(r, 1, 'run');
    assert.match(failed, new RegExp(`journey suite output\\s+ERROR: Journey suite failed in \\d+\\.\\d s on ${short()}; its output is above\\.\\nNEXT: fix journey checkout's test and run the suite again`));
    assert.deepEqual([stored(r).run.passed, stored(r).run.commit, stored(r).run.dirty], [false, head(), false]);
    assert.ok(Number.isSafeInteger(stored(r).run.ms) && Number.isFinite(Date.parse(stored(r).run.at)));
    assert.equal(run(r, 1, ...pass), `ERROR: The last run of the journey suite failed; fix it and run it again: ${SELF} journeys run.`);
    // A passing run: one line and the pass to run next; a passing run's output is not printed.
    rmSync(join(r.root, 'SUITE_FAILS'));
    const passed = run(r, 0, 'run');
    assert.match(passed, new RegExp(`^Journey suite passed in \\d+\\.\\d s on ${short()}\\.\\nNEXT: ${SELF} journeys pass checkout --test <path of its test>\\.$`));
    assert.equal(stored(r).run.passed, true);
    assert.match(run(r, 0, 'show'), /\nLast run of the journey suite: passed on [^,]+, commit [0-9a-f]{12}\.\nNEXT: /);
    // A commit after the run makes it stale; uncommitted changes to a tracked file make the next run dirty.
    r.g('commit', '-q', '--allow-empty', '-m', 'later');
    assert.match(run(r, 1, ...pass), /^ERROR: The last run of the journey suite was on commit [0-9a-f]{12}, not the current one; run it again: /);
    writeFileSync(join(r.root, 'README.md'), '# changed\n');
    assert.match(run(r, 0, 'run'), /\nThe working tree had uncommitted changes to tracked files, so journeys pass will not rest on this run\.\nNEXT: commit the changes, then run it again: /);
    assert.equal(run(r, 1, ...pass), `ERROR: The last run of the journey suite was on uncommitted changes; commit and run again: ${SELF} journeys run.`);
    r.g('checkout', '--', 'README.md');
    // A fresh passing run on HEAD, with the list committed and then changed by a run, as in a project that commits it: not dirty, and the pass is accepted.
    r.g('add', 'factory/memory/journeys.json');
    r.g('commit', '-q', '-m', 'the journey list');
    run(r, 0, 'run');
    run(r, 0, 'run');
    assert.equal(stored(r).run.dirty, false);
    assert.match(run(r, 0, ...pass), /^Journey checkout passes with e2e\/checkout\.spec\.ts\. Build journey sign-in now/);
    assert.deepEqual(statuses(r), ['sign-in:accepted', 'checkout:passing']);
  } finally { r.cleanup(); }
});

test('journeys break in env mode: a fake suite that fails only when its journey is checkout; checkout is caught, sign-in still passes, both recorded (#723)', () => {
  const r = makeRepo({ journeyTests: ['e2e/**'], journeys: { command: 'node suite.js', breaks: 'env' } });
  try {
    // The fake journey suite: the feature behind checkout is disabled when the variable names it, and its test notices.
    writeFile(r, 'suite.js', 'process.exit(process.env.FACTORY_BREAK_JOURNEY === "checkout" ? 1 : 0);\n');
    writeFile(r, 'e2e/checkout.spec.ts', 'test("pays", () => {});\n');
    writeFile(r, 'e2e/sign-in.spec.ts', 'test("signs in", () => {});\n');
    writeFile(r, 'proposal.json', JSON.stringify(PROPOSAL.slice(0, 2)));
    run(r, 0, 'propose', '--file', 'proposal.json');
    run(r, 0, 'check', '--first', 'checkout');
    run(r, 0, 'start', 'checkout');
    assert.match(run(r, 1, 'break'), /^ERROR: No journey passes with a test yet, so there is nothing to break\. Journey checkout is building; /);
    run(r, 0, 'run');
    run(r, 0, 'pass', 'checkout', '--test', 'e2e/checkout.spec.ts');
    run(r, 0, 'start', 'sign-in');
    run(r, 0, 'pass', 'sign-in', '--test', 'e2e/sign-in.spec.ts');
    const head = r.g('rev-parse', 'HEAD').trim();
    assert.equal(run(r, 1, 'break'), [
      'Breaking journey sign-in (1 of 2)...',
      'Breaking journey checkout (2 of 2)...',
      'ERROR: sign-in: STILL PASSES with its feature disabled; its test does not check the feature',
      'checkout: caught (the suite failed with the feature disabled)',
      'Journeys broken on purpose: 1 caught, 1 still pass, 0 cannot tell.',
      `NEXT: journey sign-in still passes with the feature disabled; start a job that strengthens each one's test so it fails when its feature is disabled: ${SELF} create --title "Journey test: <its title> does not fail when its feature is disabled" --body "<the journey, its test path, and how the break disables the feature>".`,
    ].join('\n'));
    const broke = () => stored(r).journeys.map((j: { id: string; broke: { commit: string; outcome: string; reason: string | null } | null }) => [j.id, j.broke?.outcome, j.broke?.reason, j.broke?.commit === head]);
    assert.deepEqual(broke(), [['sign-in', 'survived', null, true], ['checkout', 'caught', null, true]]);
    assert.equal(stored(r).version, 3);
    // One journey by id: caught, exit 0; only its break is replaced.
    assert.equal(run(r, 0, 'break', 'checkout'), `Breaking journey checkout (1 of 1)...\ncheckout: caught (the suite failed with the feature disabled)\nJourneys broken on purpose: 1 caught, 0 still pass, 0 cannot tell.\nNEXT: Every accepted journey passes (2 journeys); nothing is left to build.`);
    assert.deepEqual(broke(), [['sign-in', 'survived', null, true], ['checkout', 'caught', null, true]]);
    assert.match(run(r, 0, 'show'), /- sign-in: Sign in with email \(test e2e\/sign-in\.spec\.ts; still passes when broken\)\n {2}- checkout: Pay for a cart \(first; test e2e\/checkout\.spec\.ts; broken on purpose: caught\)/);
  } finally { r.cleanup(); }
});

test('journeys break in commands mode: the break command changes a tracked file, the suite catches it, the restore puts it back; a restore that leaves it changed stops (#723)', () => {
  const r = makeRepo({ journeyTests: ['e2e/**'], journeys: { command: 'node suite.js', breaks: 'commands', break: 'node break.js', restore: 'node restore.js' } });
  try {
    // A tracked feature flag; the break turns it off, the suite fails while it is off, the restore turns it back on
    // unless a marker file says to fail. The break logs the two variables it was given.
    writeFile(r, 'feature.txt', 'on\n');
    r.g('add', 'feature.txt');
    r.g('commit', '-q', '-m', 'the feature flag');
    writeFile(r, 'suite.js', 'const fs = require("fs"); process.exit(fs.readFileSync("feature.txt", "utf8").startsWith("off") ? 1 : 0);\n');
    writeFile(r, 'break.js', 'const fs = require("fs"); fs.writeFileSync("feature.txt", "off\\n"); fs.appendFileSync("breaks.log", process.env.FACTORY_BREAK_JOURNEY + " " + process.env.FACTORY_BREAK_JOURNEY_TEST + "\\n");\n');
    writeFile(r, 'restore.js', 'const fs = require("fs"); if (fs.existsSync("RESTORE_FAILS")) { console.log("restore refused"); process.exit(0); } fs.writeFileSync("feature.txt", "on\\n");\n');
    writeFile(r, 'e2e/checkout.spec.ts', 'test("pays", () => {});\n');
    writeFile(r, 'proposal.json', JSON.stringify(PROPOSAL.slice(1, 2)));
    run(r, 0, 'propose', '--file', 'proposal.json');
    run(r, 0, 'check', '--first', 'checkout');
    run(r, 0, 'start', 'checkout');
    run(r, 0, 'run');
    run(r, 0, 'pass', 'checkout', '--test', 'e2e/checkout.spec.ts');
    assert.equal(run(r, 0, 'break'), 'Breaking journey checkout (1 of 1)...\ncheckout: caught (the suite failed with the feature disabled)\nJourneys broken on purpose: 1 caught, 0 still pass, 0 cannot tell.\nNEXT: Every accepted journey passes (1 journey); nothing is left to build.');
    assert.equal(readFileSync(join(r.root, 'breaks.log'), 'utf8'), 'checkout e2e/checkout.spec.ts\n');
    assert.equal(readFileSync(join(r.root, 'feature.txt'), 'utf8'), 'on\n');
    // The restore leaves the flag off: stop at once, store it, say so loudly, exit 1, and leave the tree as it is.
    writeFile(r, 'RESTORE_FAILS', '');
    const stopped = run(r, 1, 'break');
    assert.match(stopped, /^Breaking journey checkout \(1 of 1\)\.\.\.\nrestore refused\s+ERROR: checkout: cannot tell \(tracked files were left changed, or the restore command failed; its output is above\)\nSTOPPED: the main checkout may still hold the break of journey checkout, because tracked files were left changed or the restore failed\. Look with git status and put it back by hand; no other journey was broken\.\nJourneys broken on purpose: 0 caught, 0 still pass, 1 cannot tell\.\nNEXT: put the main checkout back by hand/);
    assert.deepEqual([stored(r).journeys[0].broke.outcome, stored(r).journeys[0].broke.reason], ['cannot-tell', 'restore-failed']);
    assert.equal(readFileSync(join(r.root, 'feature.txt'), 'utf8'), 'off\n', 'nothing reset the tree');
    assert.equal(run(r, 1, 'break'), 'ERROR: The main checkout has uncommitted changes to tracked files, perhaps a break that was never put back; commit or discard them first (git status lists them), then break again.');
  } finally { r.cleanup(); }
});

test('journeys: a secret in a proposal, a bad proposal file, a damaged list and a wrong command line are refused with one sentence', () => {
  const r = makeRepo();
  try {
    const token = ['gh', 'p_', 'A'.repeat(36)].join('');
    writeFile(r, 'secret.json', JSON.stringify([{ ...entry('sign-in', 'x'), title: `use ${token}` }]));
    const secret = run(r, 1, 'propose', '--file', 'secret.json');
    assert.match(secret, /^ERROR: The proposed list was not stored: journey 1 \(sign-in\): title: [a-z-]+\.$/);
    assert.ok(!secret.includes(token));
    assert.equal(bytes(r), null);
    assert.equal(run(r, 1, 'propose', '--file', 'missing.json'), 'ERROR: The proposal file cannot be read (ENOENT); nothing was stored.');
    writeFile(r, 'broken.json', '{');
    assert.equal(run(r, 1, 'propose', '--file', 'broken.json'), 'ERROR: The proposal file is not valid JSON; nothing was stored.');
    // A hand-damaged list is refused by every step, the file left as it was.
    mkdirSync(notesDir(r), { recursive: true });
    writeFileSync(listPath(r), '{"version":1,"checked":null,"journeys":[{"id":"x"}]}\n');
    const damaged = 'ERROR: factory/memory/journeys.json cannot be read: journey 1 (x): title is not text. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/journeys.json.';
    for (const args of [['show'], ['next'], ['check', '--first', 'x'], ['start', 'x']]) assert.equal(run(r, 1, ...args), damaged, args.join(' '));
    writeFileSync(listPath(r), 'not json');
    assert.equal(run(r, 1, 'show'), 'ERROR: factory/memory/journeys.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/journeys.json.');
    assert.equal(bytes(r), 'not json');
    assert.match(run(r, 1), /^ERROR: Usage: journeys propose --file <json file> \[--again\] \| show \| /);
    assert.equal(run(r, 1, 'start', 'x', '--test', 'y'), 'ERROR: journeys start takes no option.');
  } finally { r.cleanup(); }
});
