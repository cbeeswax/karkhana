// The journey list's format (#722): a proposal's field checks, journeys.json read back and written, in factory/lib/core/journeys/list.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkProposal,
  journeyTextProblems,
  journeysText,
  readJourneys,
} from '../factory/lib/core.mts';
import type { Journey, JourneyList } from '../factory/lib/core/journeys/index.mts';

const TOKEN = ['gh', 'p_', 'A'.repeat(36)].join('');
const HOME = process.platform === 'win32' ? ['C:', 'Users', 'zqxjourney', 'x'].join('\\') : ['', 'home', 'zqxjourney', 'x'].join('/');
const entry = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `Sign in as ${id}`, why: 'Nobody can work when sign-in breaks.', failures: ['the session cookie is not set'], ...extra });
const journey = (id: string, extra: Partial<Journey> = {}): Journey => ({ ...entry(id), status: 'accepted', first: false, test: null, question: null, answer: null, broke: null, ...extra });
const problems = (value: unknown): string[] => { const r = checkProposal(value); return r.ok ? [] : r.problems; };

test('checkProposal: a list, or an object with a journeys list, of well-formed journeys is accepted, first defaulting to false', () => {
  assert.deepEqual(checkProposal([entry('login')]), { ok: true, journeys: [{ ...entry('login'), first: false }] });
  assert.deepEqual(checkProposal({ journeys: [entry('login', { first: true }), entry('checkout')] }), { ok: true, journeys: [{ ...entry('login'), first: true }, { ...entry('checkout'), first: false }] });
});

test('checkProposal: the list itself: not a list, empty, or over 30 journeys', () => {
  for (const v of [null, 'x', 3, {}, { journeys: 'x' }]) assert.deepEqual(problems(v), ['the file holds neither a list of journeys nor an object with a journeys list']);
  assert.deepEqual(problems([]), ['the list has 0 journeys; it needs 1 to 30']);
  assert.deepEqual(problems(Array.from({ length: 31 }, (_, i) => entry(`j${i}`))), ['the list has 31 journeys; it needs 1 to 30']);
  assert.equal(checkProposal(Array.from({ length: 30 }, (_, i) => entry(`j${i}`))).ok, true);
});

test('checkProposal: the id is kebab case, 1 to 40 characters, and unique', () => {
  const rule = 'id must be lower-case letters and digits joined by single hyphens, at most 40 characters';
  for (const id of ['Login', 'log_in', '-login', 'login-', 'log--in', '', 'a'.repeat(41)]) assert.deepEqual(problems([entry(id)]), [`journey 1: ${rule}`], id);
  assert.deepEqual(problems([{ ...entry('x'), id: 7 }]), ['journey 1: id is not text']);
  assert.equal(checkProposal([entry('a'.repeat(40)), entry('a1-b2')]).ok, true);
  assert.deepEqual(problems([entry('login'), entry('login')]), ['journey 2 (login): the id is already journey 1']);
});

test('checkProposal: title, why and each failure are one line within their caps; failures has 1 to 5 entries', () => {
  assert.deepEqual(problems([entry('a', { title: 'x'.repeat(121) })]), ['journey 1 (a): title is 121 characters; the cap is 120']);
  assert.equal(checkProposal([entry('a', { title: 'x'.repeat(120), why: 'y'.repeat(200), failures: ['z'.repeat(160)] })]).ok, true);
  assert.deepEqual(problems([entry('a', { why: 'y'.repeat(201) })]), ['journey 1 (a): why is 201 characters; the cap is 200']);
  assert.deepEqual(problems([entry('a', { failures: ['z'.repeat(161)] })]), ['journey 1 (a): failure 1 is 161 characters; the cap is 160']);
  assert.deepEqual(problems([entry('a', { title: 'two\nlines' })]), ['journey 1 (a): title holds a line break or control character']);
  assert.deepEqual(problems([entry('a', { why: '  ' })]), ['journey 1 (a): why is empty']);
  assert.deepEqual(problems([entry('a', { failures: [] })]), ['journey 1 (a): failures has 0 entries; it needs 1 to 5']);
  assert.deepEqual(problems([entry('a', { failures: ['1', '2', '3', '4', '5', '6'] })]), ['journey 1 (a): failures has 6 entries; it needs 1 to 5']);
  assert.deepEqual(problems([entry('a', { failures: 'one' })]), ['journey 1 (a): failures is not a list']);
  assert.deepEqual(problems([entry('a', { failures: ['ok', 4] })]), ['journey 1 (a): failure 2 is not text']);
});

test('checkProposal: a secret or personal data is refused by field and rule name, never quoted', () => {
  const secret = problems([entry('a', { title: `use ${TOKEN}` })]);
  assert.equal(secret.length, 1);
  assert.match(secret[0] ?? '', /^journey 1 \(a\): title: [a-z-]+$/);
  assert.ok(!secret.join().includes(TOKEN));
  assert.deepEqual(problems([entry('a', { why: 'mail dana@example.com' })]), ['journey 1 (a): why: email-address']);
  assert.deepEqual(problems([entry('a', { failures: [`reads ${HOME}`] })]), ['journey 1 (a): failure 1: home-path']);
  // An id that would show a secret is named by position only.
  assert.ok(problems([entry(TOKEN)]).every((p) => p.startsWith('journey 1: ')));
});

test('checkProposal: fields a proposal does not have, a first that is not a boolean, and two firsts', () => {
  assert.deepEqual(problems([entry('a', { status: 'passing' })]), ['journey 1 (a): a field that is not id, title, why, failures or first']);
  assert.deepEqual(problems([entry('a', { first: 'yes' })]), ['journey 1 (a): first is neither true nor false']);
  assert.deepEqual(problems([entry('a', { first: true }), entry('b', { first: true })]), ['more than one journey is marked first; mark at most one, the hardest']);
  assert.deepEqual(problems(['x']), ['journey 1: not an object']);
});

test('journeyTextProblems: a value that is not text, and a clean one', () => {
  assert.deepEqual(journeyTextProblems('reason', 5, 200), ['reason is not text']);
  assert.deepEqual(journeyTextProblems('reason', 'the button moved', 200), []);
});

test('journeysText and readJourneys: the file round-trips, version first, keys in a fixed order', () => {
  const list: JourneyList = { checked: { at: '2027-01-01T00:00:00.000Z' }, journeys: [journey('login', { first: true, status: 'passing', test: 'e2e/login.spec.ts' }), journey('checkout', { status: 'disputed', question: 'Is the test wrong or the app? The total is off.' }), journey('search', { status: 'dropped' })], run: null };
  const text = journeysText(list);
  assert.ok(text.startsWith('{\n  "version": 3,\n  "checked": {\n'));
  assert.ok(text.endsWith('  "run": null\n}\n'));
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(Object.keys(JSON.parse(text).journeys[0]), ['id', 'title', 'why', 'failures', 'status', 'first', 'test', 'question', 'answer', 'broke']);
  assert.deepEqual(readJourneys(text), { ok: true, list });
  assert.deepEqual(readJourneys(null), { ok: true, list: null });
  const answered = { checked: list.checked, journeys: [journey('login', { status: 'building', answer: { wrong: 'app', note: null, at: '2027-01-01T00:00:00.000Z' } })], run: null };
  assert.deepEqual(readJourneys(journeysText(answered)), { ok: true, list: answered });
});

test('readJourneys: a damaged file is refused with its first problem, never quoted', () => {
  const good = { version: 3, checked: null, journeys: [{ ...journey('login'), status: 'proposed' }], run: null };
  const bad = (change: Record<string, unknown>) => readJourneys(JSON.stringify({ ...good, ...change }));
  const j = (extra: Record<string, unknown>) => bad({ journeys: [{ ...good.journeys[0], ...extra }] });
  assert.deepEqual(readJourneys('{'), { ok: false, problem: 'not valid JSON' });
  assert.deepEqual(readJourneys(7), { ok: false, problem: 'the file is not text' });
  assert.deepEqual(readJourneys('[]'), { ok: false, problem: 'the top level is not an object' });
  assert.deepEqual(bad({ version: 4 }), { ok: false, problem: 'version 4 was written by a newer factory; this one reads versions 1 to 3' });
  assert.deepEqual(bad({ version: '1' }), { ok: false, problem: 'version is not 1, 2 or 3' });
  assert.deepEqual(bad({ checked: { at: 'soon' } }), { ok: false, problem: 'checked is neither null nor { at } with a date' });
  assert.deepEqual(bad({ journeys: {} }), { ok: false, problem: 'journeys is not a list' });
  assert.deepEqual(j({ status: 'done' }), { ok: false, problem: 'journey 1 (login): status is not one of proposed, accepted, dropped, building, passing, disputed' });
  assert.deepEqual(j({ title: TOKEN }).ok, false);
  assert.ok(!JSON.stringify(j({ title: TOKEN })).includes(TOKEN));
  assert.deepEqual(j({ extra: 1 }), { ok: false, problem: 'journey 1 (login): a field the journey list does not have' });
  assert.deepEqual(j({ status: 'passing' }), { ok: false, problem: 'journey 1 (login): a passing journey names no test' });
  assert.deepEqual(bad({ journeys: [good.journeys[0], good.journeys[0]] }), { ok: false, problem: 'journey 2 (login): the id is listed twice' });
  assert.deepEqual(j({ status: 'accepted' }), { ok: false, problem: 'the list is not checked, yet a journey is past proposed' });
  assert.deepEqual(bad({ checked: { at: '2027-01-01T00:00:00.000Z' } }), { ok: false, problem: 'the list is checked, yet a journey is still proposed' });
  const checked = { checked: { at: '2027-01-01T00:00:00.000Z' } };
  assert.deepEqual(bad({ ...checked, journeys: [journey('a', { status: 'building' }), journey('b', { status: 'disputed', question: 'Is the test wrong or the app? x' })] }), { ok: false, problem: 'more than one journey is building or disputed' });
  assert.deepEqual(bad({ ...checked, journeys: [journey('a', { first: true }), journey('b', { first: true })] }), { ok: false, problem: 'more than one journey is marked first' });
  assert.deepEqual(bad({ ...checked, journeys: [journey('a', { status: 'disputed' })] }), { ok: false, problem: 'journey 1 (a): a disputed journey holds no question' });
  assert.deepEqual(bad({ ...checked, journeys: [{ ...journey('a'), answer: { wrong: 'both', note: null, at: '2027-01-01T00:00:00.000Z' } }] }), { ok: false, problem: 'journey 1 (a): answer is neither null nor a person\'s answer' });
});
