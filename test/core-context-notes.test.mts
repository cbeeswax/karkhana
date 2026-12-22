// Tests of research notes, in factory/lib/core/context/notes.mts (split from core-context.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  NOTES_LOCK_MAX_MS,
  NOTES_VERSION,
  addNote,
  findNotes,
  noteFreshness,
  notesFreshDays,
  notesLockHeld,
  notesText,
  personalData,
  readNotes,
  removeNote,
  renderNote,
  renderNoteList,
  updateNote,
} from '../factory/lib/core.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { NoteChange, ResearchNote } from '../factory/lib/core/context/index.mts';
import { assertLinear } from './hostile-inputs.mts';
import { untyped } from './untyped.mts';
import { lf } from './context-pack-fixtures.mts';
import {
  joined,
} from './core-shared.mts';
import type { Fields } from './core-context-fixtures.mts';
import { itemAt, problemOf, holdsNoPiece } from './core-context-fixtures.mts';

// ---------------------------------------------------------------- research notes (#320)

const NOTE_STORE = lf(
  '{',
  '  "version": 1,',
  '  "notes": [',
  '    {',
  '      "id": "N1",',
  '      "topic": "node/test-runner/only-flag",',
  '      "fact": "Node 20 runs only the tests marked only when --test-only is given.",',
  '      "source": "https://nodejs.org/docs/latest-v20.x/api/test.html",',
  '      "recordedAt": "2025-01-01T00:00:00.000Z",',
  '      "verifiedAt": "2026-01-01T00:00:00.000Z",',
  '      "freshDays": null,',
  '      "job": null',
  '    },',
  '    {',
  '      "id": "N2",',
  '      "topic": "claude/plugin-format",',
  '      "fact": "A Claude Code plugin manifest lives at .claude-plugin/plugin.json.",',
  '      "source": "docs/copilot.md",',
  '      "recordedAt": "2026-01-01T00:00:00.000Z",',
  '      "verifiedAt": "2026-01-01T00:00:00.000Z",',
  '      "freshDays": 30,',
  '      "job": "12-demo",',
  '      "tags": [',
  '        "kept"',
  '      ]',
  '    }',
  '  ]',
  '}',
);
const NOTE_NOW = '2026-02-15T00:00:00.000Z';
const NOTE_VALID = { topic: 'node/fetch/keepalive', fact: 'fetch keeps connections alive by default since Node 19.', source: 'https://nodejs.org/api/globals.html#fetch' };
// Built at runtime, so no line of this file holds a token.
const NOTE_TOKEN = 'gh' + 'p_' + 'A'.repeat(36);
const storeNotes = (): ResearchNote[] => { const read = readNotes(NOTE_STORE); assert.ok(read.ok); return read.notes; };
const storeNote = (i: number, extra: Partial<ResearchNote> = {}): ResearchNote => ({ ...itemAt(storeNotes(), i), ...extra });
/** Is `x` the two stored notes, each an object? */
const isTwoNotes = (x: unknown): x is [Fields, Fields] => Array.isArray(x) && x.length === 2 && x.every(isPlain);
const storeWith = (edit: (notes: [Fields, Fields]) => void) => { const store: unknown = JSON.parse(NOTE_STORE); const notes = dig(store, 'notes'); assert.ok(isTwoNotes(notes)); edit(notes); return JSON.stringify(store); };
const freshLine = (days: number) => `Notes stay fresh for ${days} days after they were last verified (notes.freshDays); a note's own freshDays overrides it.`;
const STALE_UNREAD = { fresh: false, staleAt: null, days: 90 };
/** AC35: whatever a writer returns from a readable store, the reader reads. */
const roundTrips = (result: NoteChange): NoteChange => { assert.equal(readNotes(notesText(result.notes)).ok, true, JSON.stringify(result.notes)); return result; };
const refusesNote = (input: unknown, problems: string, notes: ResearchNote[] = []) => assert.throws(() => addNote(notes, input, NOTE_NOW, DEFAULT_CONFIG), { message: `The note was not saved: ${problems}.` });

test('research notes: readNotes reads the store and notesText writes it back byte for byte (#320 AC1)', () => {
  const read = readNotes(NOTE_STORE);
  assert.deepEqual(read, { ok: true, notes: dig(JSON.parse(NOTE_STORE), 'notes') });
  assert.deepEqual(read.notes[1]?.tags, ['kept']);
  assert.equal(notesText(read.notes), NOTE_STORE);
  assert.equal(notesText([]), lf('{', '  "version": 1,', '  "notes": []', '}'));
  assert.equal(NOTES_VERSION, 1);
});

test('research notes: no file is an empty store, and anything but text is refused (#320 AC2)', () => {
  assert.deepEqual(readNotes(null), { ok: true, notes: [] });
  for (const text of [[null], undefined, 7]) assert.deepEqual(readNotes(text), { ok: false, problem: 'the store is not text' }, String(text));
});

test('research notes: readNotes names the first problem, in a fixed order (#320 AC3)', () => {
  const top = 'the top level is not an object';
  const notOne = 'version is not 1';
  const badId = 'note 2: id is not N followed by a number';
  for (const [text, problem] of [
    ['{', 'not valid JSON'], ['[]', top], ['null', top], ['"x"', top],
    ['{"version":2,"notes":7}', 'version 2 was written by a newer factory; this one reads version 1'],
    ['{"version":3,"notes":[]}', 'version 3 was written by a newer factory; this one reads version 1'],
    ...['"1"', null, 0, 2.5, -1, '1e21'].map((v) => [v === null ? '{"notes":[]}' : `{"version":${v},"notes":[]}`, notOne]),
    ['{"version":1}', 'notes is not a list'],
    ['{"version":1,"notes":[null]}', 'note 1: not an object'],
    ...['n2', 'N0', 'N', 7, 'N9007199254740993'].map((id) => [storeWith((n) => { n[1].id = id; }), badId]),
    [storeWith((n) => { n[1].id = 'N1'; }), 'note 2 (N1): the id is already note 1'],
    [storeWith((n) => { n[0].topic = 7; n[0].verifiedAt = 'soon'; }), 'note 1 (N1): topic is not text'],
    [storeWith((n) => { n[0].verifiedAt = 'soon'; }), 'note 1 (N1): verifiedAt is not a date'],
    ...[1.5, '30'].map((v) => [storeWith((n) => { n[0].freshDays = v; }), 'note 1 (N1): freshDays is neither null nor a whole number']),
    [storeWith((n) => { n[0].job = 7; }), 'note 1 (N1): job is neither null nor text'],
  ]) assert.deepEqual(readNotes(text), { ok: false, problem }, text);
  assert.equal(readNotes(storeWith((n) => { n[1].id = 'N9007199254740991'; })).ok, true);
  assert.equal(readNotes(storeWith((n) => { n[0].freshDays = 0; })).ok, true);
  const trimmed = readNotes(storeWith((n) => { delete n[0].freshDays; delete n[0].job; }));
  assert.equal(trimmed.ok, true);
  assert.deepEqual(Object.keys(itemAt(trimmed.notes, 0)), ['id', 'topic', 'fact', 'source', 'recordedAt', 'verifiedAt']);
  assert.ok(!problemOf(readNotes('{"version":1,"notes":[')).includes('['), 'the parse error is not quoted');
});

test('research notes: notesFreshDays reads notes.freshDays from 1 to 3650 and says when it fell back (#320 AC4)', () => {
  const fallback = 'notes.freshDays is not a whole number from 1 to 3650, so notes stay fresh for 90 days after they were last verified; a note\'s own freshDays overrides it.';
  assert.deepEqual(notesFreshDays(DEFAULT_CONFIG), { days: 90, line: freshLine(90) });
  for (const days of [1, 3650]) assert.deepEqual(notesFreshDays({ notes: { freshDays: days } }), { days, line: freshLine(days) });
  for (const v of [0, 3651, 1.5, '30', null]) assert.deepEqual(notesFreshDays({ notes: { freshDays: v } }), { days: 90, line: fallback }, String(v));
  for (const cfg of [null, [null], undefined, {}, { notes: [null] }, { notes: {} }, { notes: 'x' }]) {
    assert.deepEqual(notesFreshDays(cfg), { days: 90, line: freshLine(90) }, JSON.stringify(cfg));
  }
});

test('research notes: freshness is half-open and reads now as a string, a number or a Date (#320 AC5)', () => {
  const n1 = storeNote(0);
  const before = '2026-03-31T23:59:59.999Z';
  const at = '2026-04-01T00:00:00.000Z';
  for (const now of [before, Date.parse(before), new Date(before)]) assert.deepEqual(noteFreshness(n1, now, DEFAULT_CONFIG), { fresh: true, staleAt: at, days: 90 });
  for (const now of [at, Date.parse(at), new Date(at)]) assert.deepEqual(noteFreshness(n1, now, DEFAULT_CONFIG), { fresh: false, staleAt: at, days: 90 });
});

test('research notes: freshness counts from verifiedAt, and a note\'s own freshDays beats config (#320 AC6)', () => {
  assert.deepEqual(noteFreshness(storeNote(0), NOTE_NOW, DEFAULT_CONFIG), { fresh: true, staleAt: '2026-04-01T00:00:00.000Z', days: 90 });
  assert.deepEqual(noteFreshness(storeNote(1), NOTE_NOW, DEFAULT_CONFIG), { fresh: false, staleAt: '2026-01-31T00:00:00.000Z', days: 30 });
  assert.deepEqual(noteFreshness(storeNote(0), '2026-01-11T00:00:00.000Z', { notes: { freshDays: 10 } }), { fresh: false, staleAt: '2026-01-11T00:00:00.000Z', days: 10 });
});

test('research notes: an unreadable note or time is stale with no staleAt (#320 AC7)', () => {
  const n1 = storeNote(0);
  for (const [note, now] of [
    [null, NOTE_NOW], [[null], NOTE_NOW], [storeNote(0, { verifiedAt: 'soon' }), NOTE_NOW], [n1, 'soon'], [n1, null],
    [storeNote(0, { verifiedAt: '+275760-09-13T00:00:00.000Z' }), NOTE_NOW],
  ]) assert.deepEqual(noteFreshness(note, now, DEFAULT_CONFIG), STALE_UNREAD, JSON.stringify([note, now]));
  for (const freshDays of [0, 3651]) assert.equal(noteFreshness(storeNote(0, { freshDays }), NOTE_NOW, DEFAULT_CONFIG).days, 90);
  assert.deepEqual(noteFreshness(storeNote(0, { verifiedAt: '2026-06-01T00:00:00.000Z' }), NOTE_NOW, DEFAULT_CONFIG), { fresh: true, staleAt: '2026-08-30T00:00:00.000Z', days: 90 });
});

test('research notes: the never-throw functions hold for values that throw when read (#320 AC36)', () => {
  const n1 = storeNote(0);
  const boom = () => { throw new Error('x'); };
  for (const now of [Symbol(), 10n, { valueOf: boom }]) assert.deepEqual(noteFreshness(n1, now, DEFAULT_CONFIG), STALE_UNREAD, typeof now);
  assert.deepEqual(noteFreshness({ get verifiedAt() { return boom(); } }, NOTE_NOW, DEFAULT_CONFIG), STALE_UNREAD);
  assert.deepEqual(notesFreshDays({ get notes() { return boom(); } }), { days: 90, line: freshLine(90) });
  assert.deepEqual(noteFreshness(n1, NOTE_NOW, { get notes() { return boom(); } }), { fresh: true, staleAt: '2026-04-01T00:00:00.000Z', days: 90 });
  assert.equal(notesLockHeld('{"pid":1,"at":"x"}', Symbol(), () => true), false);
  const throwingText = { toString: boom };
  assert.deepEqual(readNotes(throwingText), { ok: false, problem: 'the store is not text' });
  assert.deepEqual(personalData(throwingText), []);
});

test('research notes: personalData names emails, home-folder paths and URL credentials (#320 AC8)', () => {
  const bs = String.fromCharCode(92);
  for (const [text, rules] of [
    ['user@example.com', ['email-address']],
    ...['pkg@1.2.3', 'node@22.x', 'https://host/@user', 'https://x.com/home/page', 'x/home/alice', '/home/'].map((t) => [t, []]),
    ['git@github.com:org/repo', ['email-address']],
    ...[`C:${bs}Users${bs}alice`, 'C:/Users/alice', '/home/bob', '"/Users/bob"', '/HOME/Bob'].map((t) => [t, ['home-path']]),
    ['file at /home/runner/work', ['home-path']],
    ['https://user:pw@host/x', ['url-credentials']],
    ['https://user:pw@example.com/x', ['email-address', 'url-credentials']],
    ['mail a@b.io from /home/me via https://u@h', ['email-address', 'home-path', 'url-credentials']],
    [null, []], [[null], []],
  ]) assert.deepEqual(personalData(text), rules, JSON.stringify(text));
});

test('research notes: personalData runs in linear time (#320 AC9)', () => {
  for (const [label, make] of [
    ['a', (n: number) => 'a'.repeat(n)], ['@ a.', (n: number) => '@' + 'a.'.repeat(n)], ['a@', (n: number) => 'a@'.repeat(n)], ['a@ a.1', (n: number) => 'a@' + 'a.1'.repeat(n)],
    ['/home', (n: number) => '/home'.repeat(n)], [' /home', (n: number) => ' /home'.repeat(n)], ['://', (n: number) => '://'.repeat(n)],
  ] as const) assertLinear(`personalData on ${label}`, (n) => { const text = make(n); return () => personalData(text); });
});

test('research notes: addNote adds the next id with recordedAt and verifiedAt now, keeping the records it was given (#320 AC10)', () => {
  const notes = storeNotes();
  const result = roundTrips(addNote(notes, { ...NOTE_VALID, job: '12-demo' }, NOTE_NOW, DEFAULT_CONFIG));
  const want = { id: 'N3', topic: 'node/fetch/keepalive', fact: NOTE_VALID.fact, source: NOTE_VALID.source, recordedAt: NOTE_NOW, verifiedAt: NOTE_NOW, freshDays: null, job: '12-demo' };
  assert.deepEqual(result.note, want);
  assert.deepEqual(Object.keys(result.note), Object.keys(want));
  assert.equal(result.notes.length, 3);
  assert.equal(result.notes[0], notes[0]);
  assert.equal(result.notes[1], notes[1]);
  assert.equal(result.notes[2], result.note);
  assert.equal(notes.length, 2);
  for (const job of [undefined, null, '']) assert.equal(roundTrips(addNote([], { ...NOTE_VALID, job }, NOTE_NOW, DEFAULT_CONFIG)).note.job, null);
  assert.throws(() => untyped(addNote, 'x', NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG), { message: 'The store is not a list of notes.' });
  for (const now of ['soon', 7]) assert.throws(() => addNote(notes, NOTE_VALID, now, DEFAULT_CONFIG), { message: 'The note was not saved: the time is not a date.' });
  const rec = (id: string, topic: string) => storeNote(0, { id, topic });
  assert.equal(addNote([], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG).note.id, 'N1');
  assert.equal(roundTrips(addNote([rec('N1', 'a/one'), rec('N5', 'a/five')], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG)).note.id, 'N6');
  assert.equal(roundTrips(addNote([itemAt(notes, 0)], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG)).note.id, 'N2');
  assert.throws(() => addNote([rec('N9007199254740991', 'a/last')], NOTE_VALID, NOTE_NOW, DEFAULT_CONFIG), { message: 'The note was not saved: no id is left after N9007199254740991.' });
});

test('research notes: addNote folds white space in the fact and trims the source and job (#320 AC11)', () => {
  const c = String.fromCharCode;
  const fact = `  fetch${c(9)}keeps${c(13)}connections${c(0xa0)}alive by default.  `;
  const { note } = roundTrips(addNote([], { ...NOTE_VALID, fact, source: '  docs/x.md  ', job: ' 12-demo ' }, NOTE_NOW, DEFAULT_CONFIG));
  assert.equal(note.fact, 'fetch keeps connections alive by default.');
  assert.equal(note.source, 'docs/x.md');
  assert.equal(note.job, '12-demo');
  for (const sep of [c(10), c(0x2028), c(0x2029)]) assert.equal(addNote([], { ...NOTE_VALID, fact: `fetch keeps${sep}connections alive.` }, NOTE_NOW, DEFAULT_CONFIG).note.fact, 'fetch keeps connections alive.');
  refusesNote({ ...NOTE_VALID, topic: ' node/x' }, 'topic must be lower-case letters and digits in words joined by - . _ or /');
});

test('research notes: addNote checks the length of each field in code points (#320 AC12)', () => {
  const emoji = String.fromCodePoint(0x1f600);
  assert.equal(addNote([], { ...NOTE_VALID, topic: 'a'.repeat(80) }, NOTE_NOW, DEFAULT_CONFIG).note.topic.length, 80);
  refusesNote({ ...NOTE_VALID, topic: 'a'.repeat(81) }, 'topic is 81 characters; the cap is 80');
  refusesNote({ ...NOTE_VALID, topic: 'ab' }, 'topic is 2 characters; it needs at least 3');
  assert.equal(addNote([], { ...NOTE_VALID, fact: emoji.repeat(1000) }, NOTE_NOW, DEFAULT_CONFIG).note.fact.length, 2000);
  refusesNote({ ...NOTE_VALID, fact: emoji.repeat(1001) }, 'fact is 1001 characters; the cap is 1000');
  refusesNote({ ...NOTE_VALID, fact: 'a'.repeat(19) }, 'fact is 19 characters; it needs at least 20');
  assert.equal(addNote([], { ...NOTE_VALID, source: 'a'.repeat(500) }, NOTE_NOW, DEFAULT_CONFIG).note.source.length, 500);
  refusesNote({ ...NOTE_VALID, source: 'a'.repeat(501) }, 'source is 501 characters; the cap is 500');
  refusesNote({ ...NOTE_VALID, job: 'a'.repeat(201) }, 'job is 201 characters; the cap is 200');
  for (const input of [null, [null], {}]) refusesNote(input, 'topic is missing; fact is missing; source is missing');
});

test('research notes: addNote checks the shape of each field (#320 AC13)', () => {
  const topicShape = 'topic must be lower-case letters and digits in words joined by - . _ or /';
  for (const topic of ['Node/x', 'a--b', 'a/b/']) refusesNote({ ...NOTE_VALID, topic }, topicShape);
  const both = roundTrips(addNote(roundTrips(addNote([], { ...NOTE_VALID, topic: 'node/x' }, NOTE_NOW, DEFAULT_CONFIG)).notes, { ...NOTE_VALID, topic: 'node-x' }, NOTE_NOW, DEFAULT_CONFIG));
  assert.deepEqual(both.notes.map((n) => n.topic), ['node/x', 'node-x']);
  // n4 has the topic shape; at 2 characters only its length is refused (AC12's minimum of 3), never its shape.
  refusesNote({ ...NOTE_VALID, topic: 'n4' }, 'topic is 2 characters; it needs at least 3');
  assert.equal(addNote([], { ...NOTE_VALID, topic: 'n42' }, NOTE_NOW, DEFAULT_CONFIG).note.topic, 'n42');
  refusesNote({ ...NOTE_VALID, fact: `fetch keeps${String.fromCharCode(0x85)}connections alive.` }, 'fact holds a control character');
  refusesNote({ ...NOTE_VALID, source: `docs/x.md${String.fromCharCode(10)}more` }, 'source holds a control character');
  refusesNote({ ...NOTE_VALID, job: `a${String.fromCharCode(0)}b` }, 'job holds a control character');
  refusesNote({ ...NOTE_VALID, source: 'ftp://example.com/x' }, 'source is a ftp URL; only http and https are allowed');
  refusesNote({ ...NOTE_VALID, source: 'https://[' }, 'source is not a valid URL');
  for (const source of ['HTTPS://Example.com/x', 'npm view node versions', 'docs/copilot.md']) {
    assert.equal(roundTrips(addNote([], { ...NOTE_VALID, source }, NOTE_NOW, DEFAULT_CONFIG)).note.source, source);
  }
  for (const freshDays of [0, 3651, 1.5, '30']) refusesNote({ ...NOTE_VALID, freshDays }, 'freshDays must be a whole number from 1 to 3650');
  for (const freshDays of [1, 3650]) assert.equal(roundTrips(addNote([], { ...NOTE_VALID, freshDays }, NOTE_NOW, DEFAULT_CONFIG)).note.freshDays, freshDays);
  assert.throws(() => addNote(storeNotes(), { ...NOTE_VALID, job: 7 }, NOTE_NOW, DEFAULT_CONFIG), { message: 'The note was not saved: job must be a job id.' });
});

test('research notes: secrets and personal data are refused by field and rule, never quoted (#320 AC14)', () => {
  const quietly = (input: unknown, problems: string) => {
    assert.throws(() => addNote([], input, NOTE_NOW, DEFAULT_CONFIG), (e) => e instanceof Error && e.message === `The note was not saved: ${problems}.` && holdsNoPiece(e.message, NOTE_TOKEN));
  };
  quietly({ ...NOTE_VALID, fact: `The deploy key is ${NOTE_TOKEN} in the old config.` }, 'fact: github-token');
  quietly({ ...NOTE_VALID, source: 'https://user:pw@example.com/x' }, 'source: email-address; source: url-credentials');
  quietly({ ...NOTE_VALID, topic: 'sk-' + 'ant-' + 'a'.repeat(20) }, 'topic: anthropic-key');
  const long = `The key ${NOTE_TOKEN} ${'x'.repeat(952)}`;
  assert.equal([...long].length, 1001);
  quietly({ ...NOTE_VALID, fact: long, source: NOTE_TOKEN }, 'fact is 1001 characters; the cap is 1000; source: github-token');
});

test('research notes: a source holding an absolute local path is refused, a repository path is kept (#320 privacy review)', () => {
  const bs = String.fromCharCode(92);
  const absolute = 'source is an absolute path; give a path inside the repository';
  const refused = ['/opt/build/x.txt', '/var/lib/x', `D:${bs}proj${bs}a.md`, 'C:/Projects/x', `${bs}${bs}host${bs}share${bs}x`, '//host/share/x', '~/notes/a', `~${bs}notes`, 'cat /opt/ci/agent/work/x.md', 'see "/mnt/c/clients"'];
  for (const source of refused) refusesNote({ ...NOTE_VALID, source }, absolute);
  // A home folder is both: the shape problem first, then the personal-data rule (AC12's order).
  refusesNote({ ...NOTE_VALID, source: '/home/bob/x' }, `${absolute}; source: home-path`);
  const kept = ['https://x.com/home/page', 'HTTPS://Example.com/opt/x', 'docs/copilot.md', './docs/x.md', 'npm view node versions', 'node --test test/a.test.mjs', 'git log -- factory/lib', 'RFC 9110 section 5 / 6', 'a~/b'];
  for (const source of kept) assert.equal(roundTrips(addNote([], { ...NOTE_VALID, source }, NOTE_NOW, DEFAULT_CONFIG)).note.source, source);
  // A fact may name a system path, which is often the fact itself; a home folder in a fact is still refused.
  assert.equal(addNote([], { ...NOTE_VALID, fact: 'Linux reads host names from /etc/hosts first.' }, NOTE_NOW, DEFAULT_CONFIG).note.fact, 'Linux reads host names from /etc/hosts first.');
  refusesNote({ ...NOTE_VALID, fact: 'The cache lives under /home/bob/.npm by default.' }, 'fact: home-path');
});

test('research notes: at most one fresh note per topic, checked after every other problem (#320 AC15)', () => {
  const notes = storeNotes();
  const onN1 = { ...NOTE_VALID, topic: 'node/test-runner/only-flag' };
  assert.throws(() => addNote(notes, onN1, NOTE_NOW, DEFAULT_CONFIG), { message: 'Note N1 on topic node/test-runner/only-flag is fresh until 2026-04-01: change it with note update N1, or confirm it with note verify N1.' });
  const later = roundTrips(addNote(notes, onN1, '2026-04-01T00:00:00.000Z', DEFAULT_CONFIG));
  assert.deepEqual(later.notes.map((n) => n.id), ['N1', 'N2', 'N3']);
  assert.equal(roundTrips(addNote(notes, { ...NOTE_VALID, topic: 'claude/plugin-format' }, NOTE_NOW, DEFAULT_CONFIG)).note.id, 'N3');
  refusesNote({ ...onN1, fact: 'a'.repeat(19) }, 'fact is 19 characters; it needs at least 20', notes);
  // Two fresh notes on one topic (a hand edit): the first in findNotes order is named, the one verified latest.
  const twins = [storeNote(0), storeNote(0, { id: 'N2', verifiedAt: '2026-02-01T00:00:00.000Z' })];
  assert.throws(() => addNote(twins, onN1, NOTE_NOW, DEFAULT_CONFIG), { message: 'Note N2 on topic node/test-runner/only-flag is fresh until 2026-05-02: change it with note update N2, or confirm it with note verify N2.' });
});

test('research notes: updateNote changes fact, source or freshDays and re-verifies the note in place (#320 AC16)', () => {
  const notes = storeNotes();
  const fact = 'The plugin manifest is .claude-plugin/plugin.json in the repository.';
  const result = roundTrips(updateNote(notes, 'N2', { fact }, NOTE_NOW, DEFAULT_CONFIG));
  assert.deepEqual(result.note, { ...notes[1], fact, verifiedAt: NOTE_NOW });
  assert.deepEqual(Object.keys(result.note), Object.keys(itemAt(notes, 1)));
  assert.equal(result.notes[1], result.note);
  assert.equal(result.notes[0], notes[0]);
  assert.deepEqual(noteFreshness(result.note, NOTE_NOW, DEFAULT_CONFIG), { fresh: true, staleAt: '2026-03-17T00:00:00.000Z', days: 30 });
  for (const changes of [{}, null, [null], { topic: 'x/y', job: 'other', fact: undefined }]) {
    assert.deepEqual(roundTrips(updateNote(notes, 'N2', changes, NOTE_NOW, DEFAULT_CONFIG)).note, { ...notes[1], verifiedAt: NOTE_NOW }, JSON.stringify(changes));
  }
  assert.equal(roundTrips(updateNote(notes, 'N2', { freshDays: null }, NOTE_NOW, DEFAULT_CONFIG)).note.freshDays, null);
  assert.equal(roundTrips(updateNote(notes, 'N1', { source: ' docs/y.md ', freshDays: 7 }, NOTE_NOW, DEFAULT_CONFIG)).note.source, 'docs/y.md');
  assert.throws(() => updateNote(notes, 'N9', { fact: 'short' }, NOTE_NOW, DEFAULT_CONFIG), { message: 'No research note N9.' });
  assert.throws(() => updateNote(notes, 'N1', {}, 'soon', DEFAULT_CONFIG), { message: 'The note was not saved: the time is not a date.' });
  assert.throws(() => updateNote(notes, 'N1', { fact: 'short' }, NOTE_NOW, DEFAULT_CONFIG), { message: 'The note was not saved: fact is 5 characters; it needs at least 20.' });
  assert.throws(() => untyped(updateNote, null, 'N1', {}, NOTE_NOW, DEFAULT_CONFIG), { message: 'The store is not a list of notes.' });
  const twins = [storeNote(0), storeNote(0, { id: 'N2' })];
  assert.throws(() => updateNote(twins, 'N2', {}, NOTE_NOW, DEFAULT_CONFIG), { message: 'Note N1 on topic node/test-runner/only-flag is fresh until 2026-04-01: change it with note update N1, or confirm it with note verify N1.' });
});

test('research notes: removeNote drops one note (#320 AC17)', () => {
  const notes = storeNotes();
  const result = roundTrips(removeNote(notes, 'N1'));
  assert.deepEqual(result, { notes: [notes[1]], note: notes[0] });
  assert.throws(() => removeNote(notes, 'N9'), { message: 'No research note N9.' });
  assert.throws(() => untyped(removeNote, {}, 'N1'), { message: 'The store is not a list of notes.' });
});

test('research notes: findNotes takes an id or a topic, freshest first (#320 AC18)', () => {
  const notes = storeNotes();
  assert.deepEqual(findNotes(notes, 'N2', NOTE_NOW, DEFAULT_CONFIG), [notes[1]]);
  for (const ref of ['n2', 'N9']) assert.deepEqual(findNotes(notes, ref, NOTE_NOW, DEFAULT_CONFIG), []);
  const on = (id: string, day: string) => storeNote(0, { id, topic: 't', verifiedAt: `${day}T00:00:00.000Z` });
  const four = [on('N1', '2025-06-01'), on('N2', '2026-02-01'), on('N3', '2025-12-01'), on('N4', '2025-12-01')];
  assert.deepEqual(findNotes(four, 't', '2026-03-01T00:00:00.000Z', DEFAULT_CONFIG).map((n) => n.id), ['N2', 'N3', 'N4', 'N1']);
  const unread = [storeNote(0, { id: 'N1', topic: 't', verifiedAt: 'soon' }), ...four];
  assert.deepEqual(findNotes(unread, 't', '2026-03-01T00:00:00.000Z', DEFAULT_CONFIG).map((n) => n.id), ['N2', 'N3', 'N4', 'N1', 'N1']);
  assert.notEqual(findNotes(notes, 'N2', NOTE_NOW, DEFAULT_CONFIG), notes);
  assert.deepEqual(findNotes([], 't', NOTE_NOW, DEFAULT_CONFIG), []);
  assert.deepEqual(untyped(findNotes, null, 't', NOTE_NOW, DEFAULT_CONFIG), []);
});

test('research notes: renderNoteList prints the rule and one line per note (#320 AC19)', () => {
  assert.equal(renderNoteList([], NOTE_NOW, DEFAULT_CONFIG), 'No research notes yet.');
  assert.equal(renderNoteList(storeNotes(), NOTE_NOW, DEFAULT_CONFIG), joined(
    freshLine(90),
    'N1  fresh until 2026-04-01  node/test-runner/only-flag  Node 20 runs only the tests marked only when --test-only is given.',
    'N2  stale since 2026-01-31  claude/plugin-format  A Claude Code plugin manifest lives at .claude-plugin/plugin.json.',
  ));
  const line = (fact: string) => itemAt(renderNoteList([storeNote(0, { fact })], NOTE_NOW, DEFAULT_CONFIG).split(String.fromCharCode(10)), 1);
  const emoji = String.fromCodePoint(0x1f600);
  assert.ok(line('a'.repeat(100)).endsWith(`  ${'a'.repeat(100)}`));
  assert.ok(line(emoji.repeat(101)).endsWith(`  ${emoji.repeat(97)}...`));
  assert.ok(line(`a${String.fromCharCode(0x2028)}b${String.fromCharCode(0x85)}c`).endsWith('  a b c'));
  assert.equal(itemAt(renderNoteList([storeNote(0, { verifiedAt: 'soon' })], NOTE_NOW, DEFAULT_CONFIG).split(String.fromCharCode(10)), 1).slice(0, 42), 'N1  stale (its verifiedAt cannot be read) ');
});

test('research notes: renderNote prints eight lines, nothing cut (#320 AC20)', () => {
  assert.equal(renderNote(storeNote(1), NOTE_NOW, DEFAULT_CONFIG), joined(
    'N2  stale since 2026-01-31',
    'topic: claude/plugin-format',
    'fact: A Claude Code plugin manifest lives at .claude-plugin/plugin.json.',
    'source: docs/copilot.md',
    'recorded: 2026-01-01T00:00:00.000Z',
    'verified: 2026-01-01T00:00:00.000Z',
    'fresh for: 30 days after verified (this note\'s own freshDays)',
    'job: 12-demo',
  ));
  const lines = (note: ResearchNote, cfg: unknown = DEFAULT_CONFIG) => renderNote(note, NOTE_NOW, cfg).split(String.fromCharCode(10));
  const n1 = lines(storeNote(0));
  assert.equal(n1.length, 8);
  assert.equal(n1[0], 'N1  fresh until 2026-04-01');
  assert.equal(n1[6], 'fresh for: 90 days after verified (notes.freshDays)');
  assert.equal(n1[7], 'job: none');
  const soon = lines(storeNote(0, { verifiedAt: 'soon' }));
  assert.equal(soon[0], 'N1  stale (its verifiedAt cannot be read)');
  assert.equal(soon[5], 'verified: soon');
  assert.equal(lines(storeNote(0, { freshDays: 0 }))[6], 'fresh for: 90 days after verified (notes.freshDays)');
  assert.equal(lines(storeNote(0), { notes: { freshDays: 10 } })[6], 'fresh for: 10 days after verified (notes.freshDays)');
  const { job, ...noJob } = storeNote(0);
  assert.equal(job, null);
  assert.equal(lines(noJob)[7], 'job: none');
  const long = 'b'.repeat(300);
  assert.equal(lines(storeNote(0, { fact: `${long}${String.fromCharCode(13)}end` }))[2], `fact: ${long} end`);
});

test('research notes: notesLockHeld holds a live lock for under a minute (#320 AC21)', () => {
  const now = Date.parse(NOTE_NOW);
  const L = (at: number) => JSON.stringify({ pid: 123, at: new Date(at).toISOString() });
  const yes = () => true;
  assert.equal(NOTES_LOCK_MAX_MS, 60_000);
  for (const [text, alive, want] of [
    [L(now - 59_999), yes, true], [L(now - 60_000), yes, false], [L(now - 59_999), () => false, false], [L(now + 1), yes, false],
    ['x', yes, false], [null, yes, false], [[null], yes, false],
    [L(now), () => { throw new Error('x'); }, false], [L(now), 'yes', false],
  ]) assert.equal(notesLockHeld(text, now, alive), want, JSON.stringify([text, String(alive)]));
});
