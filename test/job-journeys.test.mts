// End-to-end tests of the job program: the journeys command, in factory/cli/job/journeys.mts (#722): the list of
// critical journeys, a person's check of it, and one journey built at a time, in a throwaway repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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
    assert.equal(run(r, 0, 'pass', 'checkout', '--test', 'e2e/checkout.spec.ts'), `Journey checkout passes with e2e/checkout.spec.ts. Build journey sign-in now: Sign in with email. Run: ${SELF} journeys start sign-in.`);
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
    assert.match(run(r, 0, 'pass', 'sign-in', '--test', 'e2e/sign-in.spec.ts'), /^Journey sign-in passes with e2e\/sign-in\.spec\.ts\. Build journey search now/);
    // The file on disk: versioned, as journeysText writes it, with the answer and the tests recorded.
    const text = readFileSync(listPath(r), 'utf8');
    const read = readJourneys(text);
    assert.ok(read.ok && read.list);
    assert.equal(text, journeysText(read.list));
    const file = stored(r);
    assert.equal(file.version, 1);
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
