// The building journey's ticket (#722 part B1): `journeys brief`'s refusals and the body it prints, in
// factory/lib/core/journeys/ticket.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideJourneysBrief,
  journeyTicket,
} from '../factory/lib/core.mts';
import type { Journey, JourneyList, JourneyRefusal, JourneyTicket } from '../factory/lib/core/journeys/index.mts';

const SELF = 'node factory/bin/job.mjs';
const NOW = '2027-01-01T00:00:00.000Z';
const CFG = { journeyTests: ['e2e/**', 'tests/journeys/**'] };
const journey = (id: string, extra: Partial<Journey> = {}): Journey => ({ id, title: `Journey ${id}`, why: 'A broken one wakes someone at night.', failures: ['the total shows 0', 'the receipt is never sent'], status: 'accepted', first: false, test: null, question: null, answer: null, broke: null, ...extra });
const checkedList = (...journeys: Journey[]): JourneyList => ({ checked: { at: NOW }, journeys, run: null });
const SOURCE = 'Addy Osmani, "Testing for coding agents", 2026-12-20, https://addyo.substack.com/p/testing-for-coding-agents';

/** The rule and message of a decision the test expects to refuse. */
function refusal(d: JourneyRefusal | JourneyTicket): [string, string] {
  assert.equal(d.kind, 'refuse');
  return d.kind === 'refuse' ? [d.rule, d.message] : ['', ''];
}
/** The ticket of a decision the test expects to give one. */
function ticket(d: JourneyRefusal | JourneyTicket): JourneyTicket {
  assert.equal(d.kind, 'ticket', d.kind === 'refuse' ? d.message : '');
  if (d.kind !== 'ticket') throw new Error('no ticket');
  return d;
}

const CRITERIA = (place: string) => [
  '## Acceptance criteria',
  '',
  '1. The test walks the journey from start to end as a user would, and asserts the outcome at more than one point, not only at the end.',
  '2. Each way it can fail listed above would make the test fail.',
  '3. The test creates (seeds) the data it needs, and does not depend on data another test left behind.',
  '4. The test waits for a condition, never for a fixed time.',
  '5. The test finds elements by role, label or test id, not by page structure.',
  '6. The test runs with the project\'s existing test command, with no manual step.',
  `7. ${place}`,
  '8. The change adds the test and what it needs to run (framework setup, seed helpers), and does not change the application\'s behaviour to make the test pass.',
];
const HEAD = [
  'Write one end-to-end journey test for the critical journey "Journey pay".',
  '',
  'Why it matters: A broken one wakes someone at night.',
  '',
  '## Ways it can fail',
  '',
  'Cover each of these with an assertion:',
  '',
  '- the total shows 0',
  '- the receipt is never sent',
  '',
];
const WHEN_FAILS = [
  '## When the test fails',
  '',
  'If the new test fails and the application looks wrong, do not change the application and do not weaken the test: stop the job as blocked with a one-line reason. Whether the test is wrong or the application goes to a person.',
  '',
];
const TRACE = `Trace: ${SOURCE}; journey pay in factory/memory/journeys.json.`;

test('brief is refused with no list, before a person checked it, while a journey is disputed, and with none building', () => {
  assert.deepEqual(refusal(decideJourneysBrief(null, CFG, SELF)), ['no-list', `There is no journey list yet; propose one first: ${SELF} journeys propose --file <json file>.`]);
  const unchecked: JourneyList = { checked: null, journeys: [journey('pay', { status: 'proposed' })], run: null };
  assert.deepEqual(refusal(decideJourneysBrief(unchecked, CFG, SELF)), ['unchecked', `No journey is built before a person checks the list: ${SELF} journeys check [--drop <id>]... [--first <id>].`]);
  const disputed = checkedList(journey('pay', { status: 'disputed', question: 'Is the test wrong or the app? x' }), journey('cart'));
  assert.deepEqual(refusal(decideJourneysBrief(disputed, CFG, SELF)), ['waits-for-person', `Journey pay is disputed and waits for a person to answer; there is no ticket to build until then: ${SELF} journeys answer pay --wrong test|app [--note "<one line>"].`]);
  const notBuilding = `No journey is building, so there is no ticket; run ${SELF} journeys next, then ${SELF} journeys start <id> for the journey it names.`;
  assert.deepEqual(refusal(decideJourneysBrief(checkedList(journey('pay', { first: true }), journey('cart')), CFG, SELF)), ['not-building', notBuilding]);
  assert.deepEqual(refusal(decideJourneysBrief(checkedList(journey('pay', { status: 'passing', test: 'e2e/pay.ts' })), CFG, SELF)), ['not-building', notBuilding]);
});

test('brief prints the building journey\'s ticket: TITLE, BODY with the article\'s criteria and the trace, then NEXT', () => {
  const list = checkedList(journey('cart', { status: 'passing', test: 'e2e/cart.ts' }), journey('pay', { status: 'building', first: true }), journey('search'));
  const t = ticket(decideJourneysBrief(list, CFG, SELF));
  assert.equal(t.id, 'pay');
  assert.equal(t.title, 'Journey test: Journey pay');
  const body = [...HEAD, ...CRITERIA('The test file is placed where a `journeyTests` pattern matches it: `e2e/**`, `tests/journeys/**`.'), '', ...WHEN_FAILS, TRACE];
  assert.equal(t.body, body.join('\n'));
  assert.deepEqual(t.lines, [
    'TITLE: Journey test: Journey pay',
    'BODY:',
    ...body,
    `NEXT: start a job from this ticket and run it like any other job: ${SELF} create --title "<the TITLE text>" --body "<the BODY text>". When that job merges: ${SELF} journeys pass pay --test <path of the new test>. If it blocks because the new test fails and the application looks wrong: ${SELF} journeys dispute pay --reason "<one line>".`,
  ]);
  assert.deepEqual(journeyTicket(journey('pay'), CFG), { title: t.title, body: t.body });
});

test('with no journeyTests pattern, criterion 7 says a person must add one to the config', () => {
  for (const cfg of [{}, { journeyTests: [] }, null]) {
    const { body } = journeyTicket(journey('pay'), cfg);
    assert.ok(body.split('\n').includes('7. The test file is placed in one folder chosen for journey tests. No `journeyTests` pattern is set yet, so a person must add one for that folder to `factory/factory.config.json`; the job does not edit that file.'), body);
  }
});

test('a person\'s recorded answer is in the body, with the note when there is one', () => {
  const app = journeyTicket(journey('pay', { status: 'building', answer: { wrong: 'app', note: 'the total is computed before tax', at: NOW } }), CFG).body.split('\n');
  const at = app.indexOf('## A person\'s answer');
  assert.ok(at > app.indexOf('## When the test fails'), app.join('\n'));
  assert.deepEqual(app.slice(at, at + 6), [
    '## A person\'s answer',
    '',
    'A person answered an earlier dispute: the application was wrong, not the test. Keep the test and fix the application so the test passes; this is the one change to the application\'s behaviour that criterion 8 allows.',
    '',
    'Their note: the total is computed before tax',
    '',
  ]);
  assert.equal(app.at(-1), TRACE);
  const wrongTest = journeyTicket(journey('pay', { status: 'building', answer: { wrong: 'test', note: null, at: NOW } }), CFG).body.split('\n');
  const w = wrongTest.indexOf('## A person\'s answer');
  assert.deepEqual(wrongTest.slice(w), ['## A person\'s answer', '', 'A person answered an earlier dispute: the test was wrong, not the application. Write the test again so it checks what the application should do.', '', TRACE]);
  assert.ok(!journeyTicket(journey('pay'), CFG).body.includes('A person answered'));
});

test('with a journey command configured, criterion 6 names it and NEXT runs the suite before the pass', () => {
  const cfg = { ...CFG, journeys: { command: 'npx playwright test' } };
  const t = ticket(decideJourneysBrief(checkedList(journey('pay', { status: 'building', first: true })), cfg, SELF));
  assert.ok(t.body.split('\n').includes('6. The test runs with the project\'s journey command, `npx playwright test`, with no manual step.'), t.body);
  assert.ok(t.lines.at(-1)?.includes(`When that job merges: ${SELF} journeys run, then ${SELF} journeys pass pay --test <path of the new test>.`), t.lines.at(-1));
});

test('the ticket is deterministic: the same journey and config give the same text', () => {
  const list = checkedList(journey('pay', { status: 'building', answer: { wrong: 'app', note: 'n', at: NOW } }));
  assert.deepEqual(decideJourneysBrief(list, CFG, SELF), decideJourneysBrief(structuredClone(list), structuredClone(CFG), SELF));
  assert.deepEqual(journeyTicket(journey('pay'), {}), journeyTicket(journey('pay'), {}));
});
