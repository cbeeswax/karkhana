// The journey list's steps (#722): propose, a person's check, next, start, pass, dispute, a person's answer, show and
// the command line, in factory/lib/core/journeys/steps.mts and command.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOURNEYS_USAGE,
  decideJourneysAnswer,
  decideJourneysCheck,
  decideJourneysDispute,
  decideJourneysLine,
  decideJourneysNext,
  decideJourneysPass,
  decideJourneysPropose,
  decideJourneysStart,
  journeyTestPath,
  journeysShowLines,
  journeysUnreadable,
  journeysWriteFailure,
  proposalUnreadable,
} from '../factory/lib/core.mts';
import type { Journey, JourneyList, JourneyRefusal, JourneySave } from '../factory/lib/core/journeys/index.mts';

const SELF = 'node factory/bin/job.mjs';
const NOW = '2027-01-01T00:00:00.000Z';
const CFG = { journeyTests: ['e2e/**'] };
const entry = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `Journey ${id}`, why: 'It wakes someone at night.', failures: ['it breaks'], ...extra });
const journey = (id: string, extra: Partial<Journey> = {}): Journey => ({ ...entry(id), status: 'accepted', first: false, test: null, question: null, answer: null, broke: null, ...extra });
const checkedList = (...journeys: Journey[]): JourneyList => ({ checked: { at: NOW }, journeys, run: null });

/** The saved list of a decision the test expects to save. */
function saved(d: JourneyRefusal | JourneySave): JourneyList {
  assert.equal(d.kind, 'save', d.kind === 'refuse' ? d.message : '');
  if (d.kind !== 'save') throw new Error('not saved');
  return d.list;
}
/** The rule of a decision the test expects to refuse. */
function ruleOf(d: { kind: string }): string {
  assert.equal(d.kind, 'refuse');
  return 'rule' in d && typeof d.rule === 'string' ? d.rule : '';
}
const statuses = (list: JourneyList) => list.journeys.map((j) => [j.id, j.status]);
const propose = (list: JourneyList | null, value: unknown, again = false) => decideJourneysPropose(list, value, { again, self: SELF });
const check = (list: JourneyList | null, drops: string[] = [], first?: string) => decideJourneysCheck(list, { drops, first, now: NOW, self: SELF });
const pass = (list: JourneyList | null, id: string, t: string, present = true, cfg: unknown = CFG) => decideJourneysPass(list, { id, test: t, cfg, self: SELF }, { present, head: null });

test('propose stores every journey proposed and clears checked; the message names the person\'s check', () => {
  const d = propose(null, [entry('login'), entry('checkout', { first: true })]);
  const list = saved(d);
  assert.deepEqual(statuses(list), [['login', 'proposed'], ['checkout', 'proposed']]);
  assert.deepEqual([list.checked, list.journeys.map((j) => j.first)], [null, [false, true]]);
  assert.equal(d.message, `Stored 2 proposed journeys in factory/memory/journeys.json. A person checks the list next, never the orchestrator: ${SELF} journeys check [--drop <id>]... [--first <id>].`);
  // An unchecked list is replaced freely.
  assert.deepEqual(statuses(saved(propose(list, [entry('search')]))), [['search', 'proposed']]);
});

test('propose refuses a bad proposal with every problem, a checked list without --again, and anything while a dispute waits', () => {
  const bad = propose(null, [entry('Bad'), entry('ok', { title: '' })]);
  assert.equal(ruleOf(bad), 'invalid-proposal');
  assert.equal(bad.kind === 'refuse' && bad.message, 'The proposed list was not stored: journey 1: id must be lower-case letters and digits joined by single hyphens, at most 40 characters; journey 2 (ok): title is empty.');
  const checked = checkedList(journey('login', { first: true }));
  const again = propose(checked, [entry('x')]);
  assert.equal(ruleOf(again), 'already-checked');
  assert.equal(again.kind === 'refuse' && again.message, 'A person already checked the journey list; to replace it, propose again with --again, which keeps the passing journeys still listed.');
  const disputed = checkedList(journey('login', { status: 'disputed', question: 'Is the test wrong or the app? x' }));
  assert.equal(ruleOf(propose(disputed, [entry('x')], true)), 'waits-for-person');
});

test('propose --again keeps each passing journey still listed, with its test and first mark, and drops the rest', () => {
  const list = checkedList(journey('login', { status: 'passing', test: 'e2e/login.spec.ts', first: true }), journey('gone', { status: 'passing', test: 'e2e/gone.spec.ts' }), journey('cart', { status: 'accepted' }));
  const d = propose(list, [entry('login', { title: 'Sign in, reworded' }), entry('cart'), entry('search')], true);
  const next = saved(d);
  assert.equal(next.checked, null);
  assert.deepEqual(statuses(next), [['login', 'passing'], ['cart', 'proposed'], ['search', 'proposed']]);
  assert.deepEqual(next.journeys[0], { ...journey('login', { status: 'passing', test: 'e2e/login.spec.ts', first: true }), title: 'Sign in, reworded' });
  assert.match(d.message, /^Stored 3 proposed journeys in factory\/memory\/journeys\.json \(1 passing journey kept\)\./);
  // A first mark in the proposal wins over the kept one.
  assert.deepEqual(saved(propose(list, [entry('login'), entry('cart', { first: true })], true)).journeys.map((j) => j.first), [false, true]);
});

test('check, a person\'s step: accepts all but the dropped, marks one first, stamps checked, and says it is a person\'s', () => {
  const list = saved(propose(null, [entry('login'), entry('checkout'), entry('search')]));
  const d = check(list, ['search'], 'checkout');
  const after = saved(d);
  assert.deepEqual(statuses(after), [['login', 'accepted'], ['checkout', 'accepted'], ['search', 'dropped']]);
  assert.deepEqual([after.checked, after.journeys.map((j) => j.first)], [{ at: NOW }, [false, true, false]]);
  assert.equal(d.message, `A person checked the journey list: 2 accepted, 1 dropped; checkout is built first. (journeys check is a person's step; the orchestrator never runs it.) Next: ${SELF} journeys next.`);
  assert.match(check(list, ['search', 'search'], 'checkout').message, /: 2 accepted, 1 dropped;/);
  // The proposal's first mark stands when --first is not given.
  assert.deepEqual(saved(check(saved(propose(null, [entry('a'), entry('b', { first: true })])))).journeys.map((j) => j.first), [false, true]);
});

test('check refuses: no list, a checked list, a drop or first that is not kept, dropping every journey, and no first', () => {
  const list = saved(propose(null, [entry('a'), entry('b')]));
  assert.equal(ruleOf(check(null)), 'no-list');
  assert.equal(ruleOf(check(saved(check(list, [], 'a')), [], 'a')), 'already-checked');
  assert.equal(ruleOf(check(list, ['zzz'], 'a')), 'bad-drop');
  assert.equal(ruleOf(check(list, ['b'], 'b')), 'bad-first');
  assert.equal(ruleOf(check(list, ['a', 'b'])), 'nothing-kept');
  const none = check(list);
  assert.equal(ruleOf(none), 'no-first');
  assert.equal(none.kind === 'refuse' && none.message, 'Name the hardest journey, built first, with --first <id>.');
  const odd = check(list, ['BAD ID'], 'a');
  assert.equal(odd.kind === 'refuse' && odd.message, '--drop names the id given, which is not a proposed journey.');
});

test('next in each state: no list, unchecked, first before the rest, building again, a dispute names none, all passing', () => {
  assert.equal(ruleOf(decideJourneysNext(null, SELF)), 'no-list');
  const unchecked = saved(propose(null, [entry('a'), entry('b')]));
  const refused = decideJourneysNext(unchecked, SELF);
  assert.equal(ruleOf(refused), 'unchecked');
  assert.equal(refused.kind === 'refuse' && refused.message, `No journey is built before a person checks the list: ${SELF} journeys check [--drop <id>]... [--first <id>].`);
  const list = checkedList(journey('a'), journey('b', { first: true }));
  assert.deepEqual(decideJourneysNext(list, SELF), { kind: 'build', id: 'b', message: `Build journey b now, the hardest, first: Journey b. Run: ${SELF} journeys start b.` });
  assert.deepEqual(decideJourneysNext(checkedList(journey('a'), journey('b', { first: true, status: 'passing', test: 'e2e/b.ts' })), SELF), { kind: 'build', id: 'a', message: `Build journey a now: Journey a. Run: ${SELF} journeys start a.` });
  const building = decideJourneysNext(checkedList(journey('a', { status: 'building' }), journey('b', { first: true })), SELF);
  assert.deepEqual([building.kind, 'id' in building && building.id], ['building', 'a']);
  assert.equal(building.message, `Journey a is building; finish it first: its ticket is ${SELF} journeys brief; then ${SELF} journeys pass a --test <path>, or ${SELF} journeys dispute a --reason "<one line>".`);
  const wait = decideJourneysNext(checkedList(journey('a', { status: 'disputed', question: 'Is the test wrong or the app? x' }), journey('b')), SELF);
  assert.deepEqual(wait, { kind: 'wait', id: 'a', message: `No journey to build now: journey a's new test fails, and the question, is the test wrong or the app, waits for a person: ${SELF} journeys answer a --wrong test|app [--note "<one line>"].` });
  assert.deepEqual(decideJourneysNext(checkedList(journey('a', { status: 'passing', test: 'e2e/a.ts' }), journey('b', { status: 'dropped' })), SELF), { kind: 'done', message: 'Every accepted journey passes (1 journey); nothing is left to build.' });
});

test('start marks only the journey next names building; a second one, one out of turn, or any before the check is refused', () => {
  const list = checkedList(journey('a'), journey('b', { first: true }));
  const d = decideJourneysStart(list, 'b', SELF);
  assert.deepEqual(statuses(saved(d)), [['a', 'accepted'], ['b', 'building']]);
  assert.equal(d.message, `Journey b is building. Next, its ticket: ${SELF} journeys brief; when the job built from it merges: ${SELF} journeys pass b --test <path>.`);
  assert.equal(ruleOf(decideJourneysStart(list, 'a', SELF)), 'out-of-order');
  const second = decideJourneysStart(saved(d), 'a', SELF);
  assert.equal(ruleOf(second), 'second-building');
  assert.equal(second.kind === 'refuse' && second.message, 'Journey b is already building; pass or dispute it before starting a.');
  assert.equal(ruleOf(decideJourneysStart(saved(d), 'b', SELF)), 'out-of-order');
  assert.equal(ruleOf(decideJourneysStart(saved(propose(null, [entry('a')])), 'a', SELF)), 'unchecked');
  assert.equal(ruleOf(decideJourneysStart(null, 'a', SELF)), 'no-list');
  assert.equal(ruleOf(decideJourneysStart(list, 'zzz', SELF)), 'unknown-journey');
  assert.equal(ruleOf(decideJourneysStart(checkedList(journey('a', { status: 'disputed', question: 'Is the test wrong or the app? x' }), journey('b')), 'b', SELF)), 'waits-for-person');
  assert.equal(ruleOf(decideJourneysStart(checkedList(journey('a', { status: 'passing', test: 'e2e/a.ts' })), 'a', SELF)), 'out-of-order');
});

test('pass: only the building journey, with a file in the checkout that matches journeyTests; else the line to add', () => {
  const list = checkedList(journey('a', { status: 'building', first: true }), journey('b'));
  const d = pass(list, 'a', 'e2e\\a.spec.ts');
  const after = saved(d);
  assert.deepEqual(after.journeys[0], journey('a', { status: 'passing', first: true, test: 'e2e/a.spec.ts' }));
  assert.equal(d.message, `Journey a passes with e2e/a.spec.ts. No journey command is configured, so no run of the suite was checked. Build journey b now: Journey b. Run: ${SELF} journeys start b.`);
  const outside = pass(list, 'a', 'tests/ui/a.spec.ts');
  assert.equal(ruleOf(outside), 'test-unlisted');
  assert.equal(outside.kind === 'refuse' && outside.message, 'tests/ui/a.spec.ts matches no journeyTests pattern, so the gate would not hold it as a journey test; add this line to factory/factory.config.json: "journeyTests": ["e2e/**","tests/ui/**"].');
  const none = pass(list, 'a', 'a.spec.ts', true, {});
  assert.equal(none.kind === 'refuse' && none.message, 'a.spec.ts matches no journeyTests pattern, so the gate would not hold it as a journey test; add this line to factory/factory.config.json: "journeyTests": ["a.spec.ts"].');
  assert.equal(ruleOf(pass(list, 'a', 'e2e/a.spec.ts', false)), 'test-missing');
  for (const bad of ['/abs/a.ts', 'C:/a.ts', '../a.ts', 'e2e/./a.ts', '', 'e2e//a.ts']) assert.equal(ruleOf(pass(list, 'a', bad)), 'test-path', bad);
  assert.equal(ruleOf(pass(list, 'b', 'e2e/b.ts')), 'not-building');
  assert.equal(ruleOf(pass(null, 'a', 'e2e/a.ts')), 'no-list');
});

test('journeyTestPath: repository paths only', () => {
  assert.equal(journeyTestPath('e2e\\login.spec.ts'), 'e2e/login.spec.ts');
  for (const bad of ['/x', 'c:\\x', 'a/../b', '.', 'a\nb']) assert.equal(journeyTestPath(bad), null, bad);
});

test('dispute stops the building journey for a person; nothing else changes until a person answers', () => {
  const list = checkedList(journey('a', { status: 'passing', test: 'e2e/a.ts', first: true }), journey('b', { status: 'building' }), journey('c'));
  const d = decideJourneysDispute(list, { id: 'b', reason: 'the total shows 0 after checkout', self: SELF });
  const after = saved(d);
  assert.deepEqual(after.journeys[1], journey('b', { status: 'disputed', question: 'Is the test wrong or the app? the total shows 0 after checkout' }));
  assert.equal(d.message, `Journey b is disputed and waits for a person: is the test wrong or the app? Nothing else changes until a person answers: ${SELF} journeys answer b --wrong test|app [--note "<one line>"].`);
  assert.equal(decideJourneysNext(after, SELF).kind, 'wait');
  for (const blocked of [decideJourneysStart(after, 'c', SELF), pass(after, 'b', 'e2e/b.ts'), decideJourneysDispute(after, { id: 'b', reason: 'again', self: SELF }), propose(after, [entry('x')], true)]) assert.equal(ruleOf(blocked), 'waits-for-person');
  assert.equal(ruleOf(decideJourneysDispute(list, { id: 'c', reason: 'x', self: SELF })), 'not-building');
  const secret = decideJourneysDispute(list, { id: 'b', reason: `token ${['gh', 'p_', 'A'.repeat(36)].join('')}`, self: SELF });
  assert.equal(ruleOf(secret), 'invalid-text');
  assert.ok(secret.kind === 'refuse' && !secret.message.includes('ghp_'));
  assert.equal(ruleOf(decideJourneysDispute(list, { id: 'b', reason: 'two\nlines', self: SELF })), 'invalid-text');
});

test('answer, a person\'s step: records which was wrong and puts the journey back to building', () => {
  const list = checkedList(journey('b', { status: 'disputed', question: 'Is the test wrong or the app? x' }));
  const d = decideJourneysAnswer(list, { id: 'b', wrong: 'app', note: 'the total is computed before tax', now: NOW, self: SELF });
  assert.deepEqual(saved(d).journeys[0], journey('b', { status: 'building', question: 'Is the test wrong or the app? x', answer: { wrong: 'app', note: 'the total is computed before tax', at: NOW } }));
  assert.equal(d.message, `A person answered for journey b: the app is wrong. It is building again: fix the app, not the test, from the ticket ${SELF} journeys brief, which now holds the answer; then ${SELF} journeys pass b --test <path>. (journeys answer is a person's step; the orchestrator never runs it.)`);
  assert.deepEqual(saved(decideJourneysAnswer(list, { id: 'b', wrong: 'test', note: undefined, now: NOW, self: SELF })).journeys[0]?.answer, { wrong: 'test', note: null, at: NOW });
  assert.equal(ruleOf(decideJourneysAnswer(list, { id: 'b', wrong: 'both', note: undefined, now: NOW, self: SELF })), 'usage');
  assert.equal(ruleOf(decideJourneysAnswer(list, { id: 'b', wrong: 'app', note: 'x'.repeat(201), now: NOW, self: SELF })), 'invalid-text');
  assert.equal(ruleOf(decideJourneysAnswer(checkedList(journey('b', { status: 'building' })), { id: 'b', wrong: 'app', note: undefined, now: NOW, self: SELF })), 'not-disputed');
  assert.equal(ruleOf(decideJourneysAnswer(null, { id: 'b', wrong: 'app', note: undefined, now: NOW, self: SELF })), 'no-list');
});

test('show lists the journeys by status and ends with one NEXT line', () => {
  assert.deepEqual(journeysShowLines(null, SELF), ['No journey list yet.', `NEXT: propose the list of critical journeys: ${SELF} journeys propose --file <json file>`]);
  assert.deepEqual(journeysShowLines(saved(propose(null, [entry('a')])), SELF), ['Journey list, not checked by a person yet:', 'Proposed:', '  - a: Journey a', `NEXT: a person checks the list, never the orchestrator: ${SELF} journeys check [--drop <id>]... [--first <id>]`]);
  const list = checkedList(journey('a', { status: 'passing', first: true, test: 'e2e/a.ts' }), journey('b', { status: 'disputed', question: 'Is the test wrong or the app? x' }), journey('c', { status: 'dropped' }), journey('d', { status: 'building', answer: { wrong: 'test', note: null, at: NOW } }));
  assert.deepEqual(journeysShowLines({ ...list, journeys: list.journeys.filter((j) => j.id !== 'd') }, SELF), [
    `Journey list, checked by a person on ${NOW}:`,
    'Disputed:', '  - b: Journey b (Is the test wrong or the app? x)',
    'Passing:', '  - a: Journey a (first; test e2e/a.ts)',
    'Dropped:', '  - c: Journey c',
    `NEXT: No journey to build now: journey b's new test fails, and the question, is the test wrong or the app, waits for a person: ${SELF} journeys answer b --wrong test|app [--note "<one line>"].`,
  ]);
  assert.ok(journeysShowLines(checkedList(journey('d', { status: 'building', answer: { wrong: 'test', note: null, at: NOW } })), SELF).includes('  - d: Journey d (a person said the test was wrong)'));
});

test('the command line: each step and its flags, and a usage refusal for anything else, never quoting what was typed', () => {
  const line = (...argv: string[]) => {
    const words: string[] = [];
    const flags: [string, string | true][] = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i] ?? '';
      const next = argv[i + 1];
      if (!a.startsWith('--')) words.push(a);
      else if (next !== undefined && !next.startsWith('--')) { flags.push([a.slice(2), next]); i++; } else flags.push([a.slice(2), true]);
    }
    return decideJourneysLine(words, flags);
  };
  assert.deepEqual(line('propose', '--file', 'p.json'), { kind: 'propose', file: 'p.json', again: false });
  assert.deepEqual(line('propose', '--again', '--file', 'p.json'), { kind: 'propose', file: 'p.json', again: true });
  assert.deepEqual(line('show'), { kind: 'show' });
  assert.deepEqual(line('next'), { kind: 'next' });
  assert.deepEqual(line('brief'), { kind: 'brief' });
  assert.deepEqual(line('check', '--drop', 'a', '--drop', 'b', '--first', 'c'), { kind: 'check', drops: ['a', 'b'], first: 'c' });
  assert.deepEqual(line('check'), { kind: 'check', drops: [], first: undefined });
  assert.deepEqual(line('start', 'a'), { kind: 'start', id: 'a' });
  assert.deepEqual(line('pass', 'a', '--test', 'e2e/a.ts'), { kind: 'pass', id: 'a', test: 'e2e/a.ts' });
  assert.deepEqual(line('dispute', 'a', '--reason', 'r'), { kind: 'dispute', id: 'a', reason: 'r' });
  assert.deepEqual(line('answer', 'a', '--wrong', 'app', '--note', 'n'), { kind: 'answer', id: 'a', wrong: 'app', note: 'n' });
  const message = (...argv: string[]) => { const d = line(...argv); return d.kind === 'refuse' ? [d.rule, d.message] : d.kind; };
  assert.deepEqual(message(), ['usage', 'Usage: journeys propose --file <json file> [--again] | show | check [--drop <id>]... [--first <id>] | next | start <id> | brief | run | break [<id>] | pass <id> --test <path> | dispute <id> --reason "<one line>" | answer <id> --wrong test|app [--note "<one line>"]']);
  assert.deepEqual(message('secretword')[0], 'usage');
  assert.ok(!String(message('secretword')[1]).includes('secretword'));
  assert.equal(message('start')[1]?.startsWith('journeys start needs one journey id.'), true);
  assert.equal(message('show', 'x')[1]?.startsWith('journeys show takes no journey id.'), true);
  assert.deepEqual(message('show', '--all'), ['usage', 'journeys show takes no option.']);
  assert.deepEqual(message('start', 'a', '--test', 'x'), ['usage', 'journeys start takes no option.']);
  assert.deepEqual(message('pass', 'a', '--file', 'x'), ['usage', 'journeys pass takes only --test.']);
  assert.deepEqual(message('pass', 'a', '--test'), ['usage', '--test needs a value.']);
  assert.deepEqual(message('propose', '--file', 'p', '--again', 'x'), ['usage', '--again takes no value.']);
  assert.deepEqual(message('check', '--first', 'a', '--first', 'b'), ['usage', '--first may be given once.']);
  assert.deepEqual(message('propose'), ['usage', 'journeys propose needs --file.']);
  assert.deepEqual(message('answer', 'a'), ['usage', 'journeys answer needs --wrong.']);
  assert.deepEqual(message('brief', 'a'), ['usage', `journeys brief takes no journey id. ${JOURNEYS_USAGE}`]);
  assert.deepEqual(message('brief', '--id', 'a'), ['usage', 'journeys brief takes no option.']);
  assert.deepEqual(message('constructor'), message('x'));
});

test('the sentences for an unreadable list, a failed write and an unreadable proposal', () => {
  assert.equal(journeysUnreadable({ code: 'EISDIR' }), 'factory/memory/journeys.json cannot be read (EISDIR). Nothing was changed.');
  assert.equal(journeysUnreadable({ problem: 'not valid JSON' }), 'factory/memory/journeys.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/journeys.json.');
  assert.equal(journeysWriteFailure('EPERM'), 'Could not write factory/memory/journeys.json (EPERM); the list was not changed.');
  assert.equal(proposalUnreadable({ code: 'ENOENT' }), 'The proposal file cannot be read (ENOENT); nothing was stored.');
  assert.equal(proposalUnreadable('json'), 'The proposal file is not valid JSON; nothing was stored.');
});
