// Tests of the commands area (factory/lib/core/commands/context.mts, #588): what the note, prose and atlas commands
// decide, and the lines atlas.md and notes.md report, without a repository or a store on disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  atlasHash,
  atlasProseUse,
  decideAtlasBuild,
  decideAtlasSaved,
  decideAtlasStart,
  decideNoteChange,
  decideNoteRead,
  decideNoteStart,
  decideNoteStore,
  decideProseListed,
  decideProseRemove,
  decideProseSet,
  decideProseStamp,
  decideProseStart,
  decideProseStore,
  decideProseTarget,
  jobFileLine,
  notesWriteFailure,
  proseWriteFailure,
} from '../factory/lib/core.mts';
import type { AtlasSave, NoteChangeStart, ProseSetStart } from '../factory/lib/core/commands/index.mts';
import type { ProseRecord, ResearchNote } from '../factory/lib/core/context/index.mts';

const NOW = '2026-12-22T10:00:00.000Z';
const SELF = 'node factory/bin/job.mjs';
const cfg = DEFAULT_CONFIG;
const NOTE_USAGE = `Usage: note add --topic <topic> --fact "<fact>" --source "<url|command|path>" [--fresh-days <1-3650>] [--job <job>]
       note update <id> [--fact "..."] [--source "..."] [--fresh-days <1-3650|default>]   (at least one)
       note verify <id>   |   note remove <id>   |   note list   |   note show <id|topic>`;
const PROSE_USAGE = `Usage: prose set <path> --purpose "<one line>" [--convention "<one line>"]... [--job <job>]
       prose remove <path>`;
const refuse = (message: string) => ({ kind: 'refuse', message });
const thrown = (message: string) => ({ kind: 'throw', message });

/** `fn(value)`, checked not to change `value`. */
function unchanged<T, R>(value: T, fn: (v: T) => R): R {
  const before = structuredClone(value);
  const out = fn(value);
  assert.deepEqual(value, before, 'the input is not changed');
  return out;
}

const NOTE: ResearchNote = { id: 'N1', topic: 'node/fetch', fact: 'fetch keeps connections alive.', source: 'https://nodejs.org/api/globals.html', recordedAt: '2026-12-01T00:00:00.000Z', verifiedAt: '2026-12-01T00:00:00.000Z', freshDays: null, job: null };

// ---------------------------------------------------------------- note

test('decideNoteStart: the usage, a stray flag, a bare flag and an empty update are refused, in that order (#588)', () => {
  const start = (words: string[], flags: Record<string, string | true> = {}) => unchanged({ words, flags }, decideNoteStart);
  assert.deepEqual(start([]), refuse(NOTE_USAGE));
  assert.deepEqual(start(['nope']), refuse(NOTE_USAGE));
  assert.deepEqual(start(['toString']), refuse(NOTE_USAGE), 'an inherited name is no action');
  assert.deepEqual(start(['add', 'x']), refuse(NOTE_USAGE));
  assert.deepEqual(start(['list', 'x']), refuse(NOTE_USAGE));
  assert.deepEqual(start(['show']), refuse(NOTE_USAGE));
  assert.deepEqual(start(['remove', 'N1', 'N2']), refuse(NOTE_USAGE));
  assert.deepEqual(start(['list'], { topic: 'x', job: true }), refuse('note list does not take --topic.'), 'stray before bare');
  assert.deepEqual(start(['verify', 'N1'], { fact: 'x' }), refuse('note verify does not take --fact.'));
  assert.deepEqual(start(['add'], { topic: 'a', fact: true, source: true }), refuse('--fact needs a value.'), 'the first bare flag');
  assert.deepEqual(start(['update', 'N1']), refuse(NOTE_USAGE));
  assert.deepEqual(start(['nope', 'x'], { bad: true }), refuse(NOTE_USAGE), 'the usage first');
});

test('decideNoteStart: each action, --job, --fresh-days read as default, digits or text, and the update order (#588)', () => {
  assert.deepEqual(decideNoteStart({ words: ['list'], flags: {} }), { kind: 'list' });
  assert.deepEqual(decideNoteStart({ words: ['show', 'node/fetch'], flags: {} }), { kind: 'show', ref: 'node/fetch' });
  assert.deepEqual(decideNoteStart({ words: ['remove', 'N1'], flags: {} }), { kind: 'remove', ref: 'N1' });
  assert.deepEqual(decideNoteStart({ words: ['add'], flags: { topic: 't', fact: 'f', source: 's' } }),
    { kind: 'add', job: undefined, topic: 't', fact: 'f', source: 's', freshDays: undefined });
  assert.deepEqual(decideNoteStart({ words: ['add'], flags: { job: 'j-1', 'fresh-days': '30' } }),
    { kind: 'add', job: 'j-1', topic: undefined, fact: undefined, source: undefined, freshDays: 30 });
  const days = (v: string) => { const s = decideNoteStart({ words: ['add'], flags: { 'fresh-days': v } }); return s.kind === 'add' ? s.freshDays : 'not add'; };
  assert.equal(days('default'), null);
  assert.equal(days('0'), 0, 'digits are a number, which the context area checks');
  assert.equal(days('1e3'), '1e3', 'other text is passed on for the context area to refuse');
  assert.deepEqual(decideNoteStart({ words: ['verify', 'N1'], flags: {} }), { kind: 'update', ref: 'N1', verb: 'Verified', changes: {} });
  const update = decideNoteStart({ words: ['update', 'N1'], flags: { 'fresh-days': 'default', source: 's', fact: 'f' } });
  assert.deepEqual(update, { kind: 'update', ref: 'N1', verb: 'Updated', changes: { fact: 'f', source: 's', freshDays: null } });
  assert.deepEqual(update.kind === 'update' ? Object.keys(update.changes) : [], ['fact', 'source', 'freshDays'], 'fact, source, freshDays, whatever the flag order');
});

test('decideNoteRead: list every note, show the notes a ref names, refuse a ref that names none (#588)', () => {
  const facts = { now: NOW, cfg, self: SELF };
  const list = unchanged([NOTE], (notes) => decideNoteRead({ kind: 'list' }, notes, facts));
  assert.equal(list.kind, 'say');
  assert.match(list.kind === 'say' ? list.lines.join('\n') : '', /^Notes stay fresh for 90 days[\s\S]*\nN1 {2}fresh until 2027-03-01 {2}node\/fetch/);
  assert.deepEqual(decideNoteRead({ kind: 'list' }, [], facts), { kind: 'say', lines: ['No research notes yet.'] });
  const show = decideNoteRead({ kind: 'show', ref: 'N1' }, [NOTE, { ...NOTE, id: 'N2' }], facts);
  assert.equal(show.kind === 'say' ? show.lines.length : 0, 1);
  assert.match(show.kind === 'say' ? show.lines[0] ?? '' : '', /^N1 /);
  const two = decideNoteRead({ kind: 'show', ref: 'node/fetch' }, [NOTE, { ...NOTE, id: 'N2' }], facts);
  assert.equal(two.kind === 'say' ? (two.lines[0] ?? '').split('\n\n').length >= 2 : false, true, 'the notes of a topic, a blank line apart');
  assert.deepEqual(decideNoteRead({ kind: 'show', ref: 'other' }, [NOTE], facts), refuse(`No research note matches "other". Run: ${SELF} note list`));
});

test('decideNoteChange: add, update, verify and remove give the store text and the message; a refusal is a Thrown (#588)', () => {
  const facts = { now: NOW, cfg, job: undefined };
  const add: NoteChangeStart = { kind: 'add', job: 'flag', topic: 'node/other', fact: 'A fact about the keep-alive.', source: 'docs/x.md', freshDays: undefined };
  const added = unchanged([NOTE], (notes) => decideNoteChange(add, notes, { ...facts, job: 'j-1' }));
  assert.equal(added.kind, 'save');
  assert.equal(added.kind === 'save' ? added.message : '', 'Added note N2 (fresh until 2027-03-22).');
  const stored: unknown = JSON.parse(added.kind === 'save' ? added.text : '{}');
  assert.deepEqual(stored, { version: 1, notes: [NOTE, { id: 'N2', topic: 'node/other', fact: 'A fact about the keep-alive.', source: 'docs/x.md', recordedAt: NOW, verifiedAt: NOW, freshDays: null, job: 'j-1' }] }, 'the loaded job id, not the --job text');
  assert.deepEqual(decideNoteChange({ ...add, topic: undefined }, [NOTE], facts), thrown('The note was not saved: topic is missing.'));
  assert.deepEqual(decideNoteChange({ ...add, freshDays: 'x' }, [], facts), thrown('The note was not saved: freshDays must be a whole number from 1 to 3650.'));
  const verified = unchanged([NOTE], (notes) => decideNoteChange({ kind: 'update', ref: 'N1', verb: 'Verified', changes: {} }, notes, facts));
  assert.equal(verified.kind === 'save' ? verified.message : '', 'Verified note N1 (fresh until 2027-03-22).');
  const updated = decideNoteChange({ kind: 'update', ref: 'N1', verb: 'Updated', changes: { freshDays: 10 } }, [NOTE], facts);
  assert.equal(updated.kind === 'save' ? updated.message : '', 'Updated note N1 (fresh until 2027-01-01).');
  assert.deepEqual(decideNoteChange({ kind: 'update', ref: 'N9', verb: 'Updated', changes: { fact: 'x' } }, [NOTE], facts), thrown('No research note N9.'));
  const removed = unchanged([NOTE], (notes) => decideNoteChange({ kind: 'remove', ref: 'N1' }, notes, facts));
  assert.deepEqual(removed, { kind: 'save', text: '{\n  "version": 1,\n  "notes": []\n}\n', message: 'Removed note N1. It stays in git history if factory/memory/notes.json was committed with it.' });
  assert.deepEqual(decideNoteChange({ kind: 'remove', ref: 'N1' }, [], facts), thrown('No research note N1.'));
});

test('decideNoteStore and notesWriteFailure: a read failure, a store readNotes refuses, no file, and notes (#588)', () => {
  assert.deepEqual(decideNoteStore({ ok: false, code: 'EACCES' }), thrown('factory/memory/notes.json cannot be read (EACCES). Nothing was changed.'));
  const bad = decideNoteStore({ ok: true, text: 'not json' });
  assert.equal(bad.kind, 'throw');
  assert.match(bad.kind === 'throw' ? bad.message : '', /^factory\/memory\/notes\.json cannot be read: .+\. Nothing was changed\. Fix the file by hand, or restore it with git checkout factory\/memory\/notes\.json\.$/);
  assert.deepEqual(decideNoteStore({ ok: true, text: null }), { kind: 'notes', notes: [] });
  assert.deepEqual(decideNoteStore({ ok: true, text: JSON.stringify({ version: 1, notes: [NOTE] }) }), { kind: 'notes', notes: [NOTE] });
  assert.equal(notesWriteFailure('ENOSPC'), 'Could not write factory/memory/notes.json (ENOSPC); the store was not changed.');
});

// ---------------------------------------------------------------- prose

/** decideProseStart of `words`, every flag given once in order. */
const proseStart = (words: string[], repeated: [string, string | true][] = []) =>
  unchanged({ words, flags: Object.fromEntries(repeated), repeated }, decideProseStart);

test('decideProseStart: the usage, a stray flag, a bare flag, a repeated --purpose or --job, and set without --purpose (#588)', () => {
  assert.deepEqual(proseStart([]), refuse(PROSE_USAGE));
  assert.deepEqual(proseStart(['set']), refuse(PROSE_USAGE));
  assert.deepEqual(proseStart(['nope', 'a.mts']), refuse(PROSE_USAGE));
  assert.deepEqual(proseStart(['set', 'a.mts', 'b.mts']), refuse(PROSE_USAGE));
  assert.deepEqual(proseStart(['remove', 'a.mts'], [['purpose', true]]), refuse('prose remove does not take --purpose.'), 'stray before bare');
  assert.deepEqual(proseStart(['set', 'a.mts'], [['purpose', 'p'], ['convention', true]]), refuse('--convention needs a value.'));
  assert.deepEqual(proseStart(['set', 'a.mts'], [['job', 'a'], ['purpose', 'p'], ['purpose', 'q'], ['job', 'b']]), refuse('--purpose may be given once.'));
  assert.deepEqual(proseStart(['set', 'a.mts'], [['purpose', 'p'], ['job', 'a'], ['job', 'b']]), refuse('--job may be given once.'));
  assert.deepEqual(proseStart(['set', 'a.mts'], [['convention', 'c']]), refuse('prose set needs --purpose.'));
});

test('decideProseStart: remove, and set with its conventions in order and --job as given; a quiet run checks no flag (#588)', () => {
  assert.deepEqual(proseStart(['remove', 'a.mts']), { kind: 'remove', path: 'a.mts' });
  assert.deepEqual(proseStart(['set', 'a.mts'], [['convention', 'one'], ['purpose', 'p'], ['convention', 'two'], ['job', 'j-1']]),
    { kind: 'set', path: 'a.mts', purpose: 'p', conventions: ['one', 'two'], job: 'j-1' });
  assert.deepEqual(proseStart(['set', 'a.mts'], [['purpose', 'p']]), { kind: 'set', path: 'a.mts', purpose: 'p', conventions: [], job: undefined });
  assert.deepEqual(decideProseStart({ words: ['set', 'a.mts'], flags: { purpose: true, job: true, other: 'x' }, repeated: [] }),
    { kind: 'set', path: 'a.mts', purpose: true, conventions: [], job: true }, 'without repeated, the flags are taken as they are');
});

test('decideProseTarget: the main checkout without --job, the job worktree that is a folder, else refused (#588)', () => {
  const facts = { worktreeIsFolder: true, mainRoot: '/repo' };
  assert.deepEqual(decideProseTarget(null, { ...facts, worktreeIsFolder: false }), { kind: 'tree', root: '/repo', where: 'the main checkout', job: null });
  assert.deepEqual(unchanged({ id: 'j-1', worktree: '/wt' }, (job) => decideProseTarget(job, facts)), { kind: 'tree', root: '/wt', where: "job j-1's worktree", job: 'j-1' });
  const none = refuse("Job j-1 has no worktree; run prose set without --job to describe the main checkout's file.");
  assert.deepEqual(decideProseTarget({ id: 'j-1', worktree: '/wt' }, { ...facts, worktreeIsFolder: false }), none);
  assert.deepEqual(decideProseTarget({ id: 'j-1' }, facts), none);
});

const RECORD: ProseRecord = { path: 'src/a.mts', sha256: 'a'.repeat(64), purpose: 'Adds.', conventions: [], job: null, recordedAt: '2026-12-01T00:00:00.000Z' };

test('decideProseStore: a read failure, a refused store, no records, and records (#588)', () => {
  const name = 'factory/memory/atlas-prose.json';
  assert.deepEqual(decideProseStore({ modules: null, code: 'EISDIR' }), thrown(`${name} cannot be read (EISDIR). Nothing was changed.`));
  assert.deepEqual(decideProseStore({ modules: null, problem: 'it is not JSON' }), thrown(`${name} cannot be read: it is not JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout ${name}.`));
  assert.deepEqual(decideProseStore({ modules: null, code: '' }), thrown(`${name} cannot be read. Nothing was changed.`));
  assert.deepEqual(decideProseStore({ modules: [RECORD] }), { kind: 'modules', modules: [RECORD] });
  assert.equal(proseWriteFailure('EROFS'), `Could not write ${name} (EROFS); the store was not changed.`);
});

test('decideProseRemove: the store without the record, or the refusal when there is none (#588)', () => {
  const removed = unchanged([RECORD], (modules) => decideProseRemove(modules, 'src/a.mts'));
  assert.deepEqual(removed, { kind: 'save', text: '{\n  "version": 1,\n  "modules": []\n}\n', message: 'Removed the prose for src/a.mts. It stays in git history if factory/memory/atlas-prose.json was committed with it.' });
  assert.deepEqual(decideProseRemove([], 'src/b.mts'), thrown('No module prose for src/b.mts.'));
});

test('decideProseListed and decideProseStamp: a failed listing by status or code, the modules, and the stamp (#588)', () => {
  const facts = { where: 'the main checkout', cfg };
  assert.deepEqual(decideProseListed('src/a.mts', { ok: false, status: 128, code: 'unknown' }, facts), thrown('Could not list the tracked files of the main checkout (git exited with 128); nothing was recorded.'));
  assert.deepEqual(decideProseListed('src/a.mts', { ok: false, status: null, code: 'ENOENT' }, facts), thrown('Could not list the tracked files of the main checkout (ENOENT); nothing was recorded.'));
  const files = ['src/a.mts', 'test/a.test.mts', 'README.md'];
  const listed = unchanged(files, (f) => decideProseListed('src/a.mts', { ok: true, files: f }, facts));
  assert.equal(listed.kind, 'modules');
  assert.equal(listed.kind === 'modules' && listed.stamp, true);
  assert.equal(listed.kind === 'modules' && listed.modulePaths.includes('src/a.mts'), true);
  const other = decideProseListed('src/z.mts', { ok: true, files }, facts);
  assert.equal(other.kind === 'modules' ? other.stamp : 'thrown', false, 'a path that is no module is not read');
  assert.deepEqual(decideProseStamp('src/a.mts', { kind: 'not-file' }), thrown('src/a.mts is not a regular file; nothing was recorded.'));
  assert.deepEqual(decideProseStamp('src/a.mts', { kind: 'unreadable', code: 'EACCES' }), thrown('src/a.mts cannot be read (EACCES); nothing was recorded.'));
  assert.deepEqual(decideProseStamp('bad\u0007path', { kind: 'not-file' }), thrown('the path given is not a regular file; nothing was recorded.'));
  const bytes = new TextEncoder().encode('export const a = 1;\n');
  assert.deepEqual(decideProseStamp('src/a.mts', { kind: 'bytes', bytes }), { kind: 'stamp', sha256: atlasHash(bytes) });
});

test('decideProseSet: the store with the record set at now and the stamp reported, or the refusal (#588)', () => {
  const start: ProseSetStart = { kind: 'set', path: 'src/a.mts', purpose: ' Adds numbers. ', conventions: ['Pure.'], job: 'flag' };
  const facts = { sha256: 'b'.repeat(64), modulePaths: ['src/a.mts'], job: 'j-1', now: NOW };
  const set = unchanged({ modules: [RECORD], start }, (v) => decideProseSet(v.modules, v.start, facts));
  assert.equal(set.kind === 'save' ? set.message : '', `Recorded prose for src/a.mts (stamped ${'b'.repeat(12)}).`);
  assert.deepEqual(JSON.parse(set.kind === 'save' ? set.text : '{}'), { version: 1, modules: [{ path: 'src/a.mts', sha256: 'b'.repeat(64), purpose: 'Adds numbers.', conventions: ['Pure.'], job: 'j-1', recordedAt: NOW }] });
  assert.deepEqual(decideProseSet([], start, { ...facts, sha256: null, modulePaths: [] }), thrown('The prose was not recorded: the atlas does not hold src/a.mts.'));
  const noPurpose = decideProseSet([], { ...start, purpose: true }, facts);
  assert.match(noPurpose.kind === 'throw' ? noPurpose.message : '', /^The prose was not recorded: purpose/);
});

// ---------------------------------------------------------------- atlas

const bytes = (text: string) => new TextEncoder().encode(text);
const TRACKED = {
  files: ['src/a.mts', 'src/b.mts', 'README.md'],
  sources: [{ path: 'src/a.mts', bytes: bytes('export function add() {}\n') }, { path: 'src/b.mts', bytes: bytes("import { add } from './a.mts';\nadd();\n") }, { path: 'README.md', bytes: bytes('# R\n') }],
};

test('decideAtlasStart: off at atlas.maxBytes 0; any --full value forces the full build and reads no stored atlas (#588)', () => {
  assert.deepEqual(decideAtlasStart({ ...cfg, atlas: { maxBytes: 0 } }, true), { kind: 'say', lines: ['The atlas is off (atlas.maxBytes is 0): nothing was built or written.'] });
  assert.deepEqual(decideAtlasStart(cfg, undefined), { kind: 'build', full: false, readStored: true });
  assert.deepEqual(decideAtlasStart(cfg, true), { kind: 'build', full: true, readStored: false });
  assert.deepEqual(decideAtlasStart(cfg, 'no'), { kind: 'build', full: true, readStored: false });
});

test('decideAtlasBuild: full, no atlas, unreadable and incremental report lines; skipped paths; a failed build is refused (#588)', () => {
  const input = { tracked: TRACKED, stored: undefined, picked: 3, cfg };
  const full = unchanged(TRACKED, (tracked) => decideAtlasBuild({ full: true }, { ...input, tracked, stored: { never: 'read' } }));
  assert.equal(full.kind, 'save');
  const save = full.kind === 'save' ? full : null;
  assert.equal(save?.summary, 'Entries: 3, read as JavaScript or TypeScript: 2, names: 1.');
  assert.deepEqual(save?.after, ['Full rebuild (--full).']);
  const fresh = decideAtlasBuild({ full: false }, input);
  assert.deepEqual(fresh.kind === 'save' ? fresh.after : [], ['Full rebuild (no atlas).']);
  assert.equal(fresh.kind === 'save' ? fresh.text : '', save?.text, 'the same atlas either way');
  const unreadable = decideAtlasBuild({ full: false }, { ...input, stored: null, picked: 5 });
  assert.deepEqual(unreadable.kind === 'save' ? unreadable.after : [], ['Full rebuild (the atlas on disk could not be read).', 'Skipped tracked paths that are not regular files or could not be read: 2.']);
  const stored: unknown = JSON.parse(save?.text ?? '{}');
  const again = decideAtlasBuild({ full: false }, { ...input, stored });
  assert.deepEqual(again.kind === 'save' ? again.after : [], ['Reused: 3, rebuilt: 0, dropped: 0, callers re-read: 0.']);
  const broken = { get files(): never { throw new Error('unreadable'); } };
  assert.deepEqual(decideAtlasBuild({ full: true }, { ...input, tracked: broken }), refuse('The atlas could not be built; nothing was written.'));
});

test('decideAtlasBuild: a withheld file is named by its rules; decideAtlasSaved reports the save or refuses its failure (#588)', () => {
  const ghp = 'ghp' + '_' + 'x1Y2'.repeat(9);
  const tracked = { files: ['src/k.mjs'], sources: [{ path: 'src/k.mjs', bytes: bytes(`// Token ${ghp} here.\n`) }] };
  const built = decideAtlasBuild({ full: true }, { tracked, stored: undefined, picked: 1, cfg });
  assert.deepEqual(built.kind === 'save' ? built.after : [], ['Full rebuild (--full).', 'Withheld by the secrets scan: src/k.mjs (github-token).']);
  const save: AtlasSave = { kind: 'save', text: '{}', summary: 'Entries: 1.', after: ['Full rebuild (--full).'] };
  assert.deepEqual(decideAtlasSaved(save, { ok: true, how: 'unchanged' }), { kind: 'say', lines: ['Atlas unchanged: .factory/atlas.json. Entries: 1.', 'Full rebuild (--full).'] });
  assert.deepEqual(decideAtlasSaved(save, { ok: false, code: 'EACCES' }), refuse('Could not write .factory/atlas.json (EACCES); the atlas on disk was not changed.'));
});

// ---------------------------------------------------------------- atlas.md and notes.md

test('jobFileLine: the write failure or the note, then the removal failure, then the rest, empty ones left out (#588)', () => {
  const ok = { ok: true } as const;
  const line = (note: string, removal: Parameters<typeof jobFileLine>[1]['removal'], write: Parameters<typeof jobFileLine>[1]['write'], after = '') => jobFileLine('atlas.md', { note, removal, write, after });
  assert.equal(line('', ok, { kind: 'written' }), '');
  assert.equal(line('atlas.md not written: off.', ok, { kind: 'none' }), 'atlas.md not written: off.');
  assert.equal(line('', { ok: false, missing: true, code: 'ENOENT' }, { kind: 'written' }), '', 'no earlier file is no failure');
  assert.equal(line('ignored', { ok: false, missing: false, code: 'EPERM' }, { kind: 'failed', code: 'EACCES' }, 'Prose left out.'),
    'atlas.md not written: it could not be written (EACCES). An earlier atlas.md could not be removed (EPERM). Prose left out.');
  assert.equal(jobFileLine('notes.md', { note: '', removal: { ok: false, missing: false, code: 'unknown' }, write: { kind: 'written' }, after: '' }), 'An earlier notes.md could not be removed (unknown).');
});

test('atlasProseUse: the records, or none and the sentence naming the code or the problem (#588)', () => {
  assert.deepEqual(atlasProseUse({ modules: [RECORD] }), { prose: [RECORD], note: '' });
  assert.deepEqual(atlasProseUse({ modules: null, code: 'EACCES' }), { prose: null, note: 'Recorded module prose was left out of atlas.md: factory/memory/atlas-prose.json cannot be read (EACCES).' });
  assert.deepEqual(atlasProseUse({ modules: null, problem: 'it is not JSON' }), { prose: null, note: 'Recorded module prose was left out of atlas.md: factory/memory/atlas-prose.json cannot be read (it is not JSON).' });
});
