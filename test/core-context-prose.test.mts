// Tests of module prose, in factory/lib/core/context/prose.mts (split from core-context.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  atlasProseState,
  atlasProseText,
  readAtlasProse,
  removeAtlasProse,
  setAtlasProse,
} from '../factory/lib/core.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { ProseRecord } from '../factory/lib/core/context/index.mts';
import { untyped } from './untyped.mts';
import {
  ATLAS_LF,
} from './core-shared.mts';
import type { Fields } from './core-context-fixtures.mts';
import { itemAt, problemOf, PROSE_TOKEN } from './core-context-fixtures.mts';

// ---------------------------------------------------------------- module prose (#323)

const PROSE_H = 'a'.repeat(64);
const PROSE_NOW = '2026-12-11T10:00:00.000Z';
const PROSE_RECORD = { path: 'src/a.mjs', sha256: PROSE_H, purpose: 'Defines a.', conventions: ['One export.', 'No imports.'], job: null, recordedAt: PROSE_NOW };
const PROSE_STORE = `${JSON.stringify({ version: 1, modules: [PROSE_RECORD] }, null, 2)}${ATLAS_LF}`;
/** The reader's problem for a store holding these records. */
const proseStoreProblem = (...records: unknown[]) => problemOf(readAtlasProse(JSON.stringify({ version: 1, modules: records })));
const proseInput = (over: Fields = {}) => ({ path: 'src/a.mjs', sha256: PROSE_H, purpose: 'Adds.', conventions: [], job: null, modulePaths: ['src/a.mjs'], ...over });
/** setAtlasProse's refusal for an input with these fields changed, or null when it records. */
const proseRefusal = (over: Fields, now: unknown = PROSE_NOW, modules: ProseRecord[] = []): string | null => {
  try { setAtlasProse(modules, proseInput(over), now); } catch (e) { assert.ok(e instanceof Error); return e.message; }
  return null;
};
const notRecorded = (problems: string) => `The prose was not recorded: ${problems}.`;

test('module prose: readAtlasProse reads the store and never throws (#323 AC1)', () => {
  assert.deepEqual(readAtlasProse(null), { ok: true, modules: [] });
  assert.deepEqual(readAtlasProse([null]), { ok: false, problem: 'the store is not text' });
  const problems = [
    ['{', 'not valid JSON'],
    ['[]', 'the top level is not an object'],
    ['{"version":2,"modules":[]}', 'version 2 was written by a newer factory; this one reads version 1'],
    ['{"version":"1","modules":[]}', 'version is not 1'],
    ['{"version":1,"modules":{}}', 'modules is not a list'],
  ];
  for (const [text, problem] of problems) assert.deepEqual(readAtlasProse(text), { ok: false, problem }, text);
  assert.deepEqual(readAtlasProse(PROSE_STORE), { ok: true, modules: dig(JSON.parse(PROSE_STORE), 'modules') });
  const leaked = readAtlasProse(JSON.stringify({ version: 1, modules: [{ ...PROSE_RECORD, purpose: 'Key ' + PROSE_TOKEN }] }));
  assert.deepEqual(leaked, { ok: false, problem: 'module 1: purpose: github-token' });
  assert.equal(problemOf(readAtlasProse(`{"${PROSE_TOKEN}"`)), 'not valid JSON');
});

test('module prose: the reader checks each record in field order and refuses the whole store on the first problem (#323 AC2)', () => {
  const pins = [
    [null, 'not an object'],
    [{ ...PROSE_RECORD, path: '../x' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, path: '/x' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, path: 'src//a.mjs' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, path: 'src' + String.fromCharCode(92) + 'a.mjs' }, 'path is not a repository path'],
    [{ ...PROSE_RECORD, sha256: 'A'.repeat(64) }, 'sha256 is not 64 lower-case hex digits'],
    [{ ...PROSE_RECORD, purpose: '' }, 'purpose is empty'],
    [{ ...PROSE_RECORD, conventions: ['ok', 'c'.repeat(201)] }, 'convention 2 is 201 characters; the cap is 200'],
    [{ ...PROSE_RECORD, conventions: 'x' }, 'conventions is not a list'],
    [{ ...PROSE_RECORD, conventions: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'there are 6 conventions; at most 5'],
    [{ ...PROSE_RECORD, job: 7 }, 'job is neither null nor text'],
    [{ ...PROSE_RECORD, recordedAt: 'x' }, 'recordedAt is not a date'],
    [{ ...PROSE_RECORD, sha256: 'A'.repeat(64), purpose: 'p'.repeat(201) }, 'sha256 is not 64 lower-case hex digits'],
  ];
  for (const [record, problem] of pins) assert.equal(proseStoreProblem(record), `module 1: ${problem}`, JSON.stringify(record));
  assert.equal(proseStoreProblem(PROSE_RECORD, { ...PROSE_RECORD }), 'module 2: the path is already module 1');
  assert.equal(proseStoreProblem({ ...PROSE_RECORD, path: 'src/b.mjs' }, null), 'module 2: not an object');
  const extra = { ...PROSE_RECORD, extra: 1 };
  assert.deepEqual(readAtlasProse(JSON.stringify({ version: 1, modules: [extra] })), { ok: true, modules: [extra] });
  assert.equal(atlasProseText([extra]), PROSE_STORE);
});

test('module prose: atlasProseText sorts by path and writes the six keys in order (#323 AC3)', () => {
  const record = (path: string) => ({ recordedAt: PROSE_NOW, job: null, conventions: [], purpose: 'P.', sha256: PROSE_H, path, other: true });
  const text = atlasProseText([record('src/b.mjs'), record('src/a.mjs'), record('Z.md')]);
  const sorted = ['Z.md', 'src/a.mjs', 'src/b.mjs'].map((path) => ({ path, sha256: PROSE_H, purpose: 'P.', conventions: [], job: null, recordedAt: PROSE_NOW }));
  assert.equal(text, `${JSON.stringify({ version: 1, modules: sorted }, null, 2)}${ATLAS_LF}`);
  const modules: unknown = dig(JSON.parse(text), 'modules');
  assert.ok(Array.isArray(modules));
  const listed: readonly unknown[] = modules;
  const first = listed[0];
  assert.ok(isPlain(first));
  assert.deepEqual(Object.keys(first), ['path', 'sha256', 'purpose', 'conventions', 'job', 'recordedAt']);
  assert.deepEqual(readAtlasProse(atlasProseText([itemAt(sorted, 2), itemAt(sorted, 0), itemAt(sorted, 1)])), { ok: true, modules: sorted });
});

test('module prose: setAtlasProse trims, records and replaces by path (#323 AC4)', () => {
  const given: ProseRecord[] = [];
  const input = { path: 'src/a.mjs', sha256: PROSE_H, purpose: '  Adds two numbers.  ', conventions: [' Pure. ', 'One export.'], job: 'j1', modulePaths: ['src/a.mjs'] };
  const { modules, record } = setAtlasProse(given, input, PROSE_NOW);
  assert.deepEqual(record, { path: 'src/a.mjs', sha256: PROSE_H, purpose: 'Adds two numbers.', conventions: ['Pure.', 'One export.'], job: 'j1', recordedAt: PROSE_NOW });
  assert.deepEqual(modules, [record]);
  assert.deepEqual(given, []);
  assert.equal(setAtlasProse([], { ...input, purpose: ' Two  Words ' }, PROSE_NOW).record.purpose, 'Two  Words');
  for (const job of [undefined, null]) {
    const r = setAtlasProse([], { ...input, conventions: undefined, job }, PROSE_NOW).record;
    assert.deepEqual([r.conventions, r.job], [[], null]);
  }
  const old = (path: string) => ({ path, sha256: 'b'.repeat(64), purpose: 'Old.', conventions: [], job: null, recordedAt: PROSE_NOW });
  const store = [old('src/b.mjs'), old('src/a.mjs')];
  const replaced = setAtlasProse(store, { ...input, modulePaths: ['src/a.mjs', 'src/b.mjs'] }, PROSE_NOW);
  assert.deepEqual(replaced.modules, [replaced.record, old('src/b.mjs')]);
  assert.deepEqual(store, [old('src/b.mjs'), old('src/a.mjs')]);
});

test('module prose: setAtlasProse refuses in order, by field and rule, never quoting the text (#323 AC5)', () => {
  assert.throws(() => untyped(setAtlasProse, null, proseInput(), PROSE_NOW), { message: 'The store is not a list of module prose.' });
  assert.throws(() => untyped(setAtlasProse, null, proseInput({ path: 'src/zz.mjs' }), 'x'), { message: 'The store is not a list of module prose.' });
  assert.equal(proseRefusal({ path: 'src/b.mjs' }), notRecorded('the atlas does not hold src/b.mjs'));
  assert.equal(proseRefusal({ modulePaths: 'src/a.mjs' }), notRecorded('the atlas does not hold src/a.mjs'));
  assert.equal(proseRefusal({ path: 7 }), notRecorded('the atlas does not hold the path given'));
  for (const path of [PROSE_TOKEN, 'a' + String.fromCharCode(10) + 'b', 'p'.repeat(201)]) {
    assert.equal(proseRefusal({ path }), notRecorded('the atlas does not hold the path given'), String(path.length));
  }
  assert.equal(proseRefusal({ path: 'src/b.mjs', sha256: null, purpose: '' }, 'x'), notRecorded('the atlas does not hold src/b.mjs'));
  for (const now of ['x', 5, null]) assert.equal(proseRefusal({}, now), notRecorded('the time is not a date'));
  const LF = String.fromCharCode(10);
  const emoji = String.fromCodePoint(0x1F600).repeat(200);
  assert.equal(emoji.length, 400);
  assert.equal(proseRefusal({ purpose: emoji }), null);
  const pins: [Fields, string][] = [
    [{ purpose: undefined }, 'purpose is not text'],
    [{ purpose: '   ' }, 'purpose is empty'],
    [{ purpose: 'p'.repeat(201) }, 'purpose is 201 characters; the cap is 200'],
    [{ purpose: 'a' + LF + 'b' }, 'purpose holds a line break or control character'],
    [{ purpose: 'a' + String.fromCharCode(0x2028) + 'b' }, 'purpose holds a line break or control character'],
    [{ purpose: 'a' + String.fromCharCode(9) + 'b' }, 'purpose holds a line break or control character'],
    [{ purpose: 'Key ' + PROSE_TOKEN }, 'purpose: github-token'],
    [{ purpose: 'mail a@b.example.com' }, 'purpose: email-address'],
    [{ conventions: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'there are 6 conventions; at most 5'],
    [{ conventions: ['a', 'b', 'c', 'd', 'e', ''] }, 'there are 6 conventions; at most 5; convention 6 is empty'],
    [{ conventions: ['ok', ''] }, 'convention 2 is empty'],
    [{ conventions: 'x' }, 'conventions is not a list'],
    [{ job: 7 }, 'job is neither null nor text'],
    [{ sha256: 'x' }, 'sha256 is not 64 lower-case hex digits'],
    [{ purpose: 'p'.repeat(201), conventions: [''] }, 'purpose is 201 characters; the cap is 200; convention 1 is empty'],
  ];
  for (const [over, problems] of pins) assert.equal(proseRefusal(over), notRecorded(problems), JSON.stringify(over));
  assert.equal(proseRefusal({ purpose: 'Key ' + PROSE_TOKEN })?.includes(PROSE_TOKEN), false);
});

test('module prose: removeAtlasProse drops one record and keeps the rest in order (#323 AC6)', () => {
  const rec = (path: string) => ({ ...PROSE_RECORD, path });
  const store = [rec('src/a.mjs'), rec('src/b.mjs'), rec('src/c.mjs')];
  assert.deepEqual(removeAtlasProse(store, 'src/b.mjs'), { modules: [rec('src/a.mjs'), rec('src/c.mjs')], record: rec('src/b.mjs') });
  assert.equal(store.length, 3);
  assert.throws(() => untyped(removeAtlasProse, {}, 'src/a.mjs'), { message: 'The store is not a list of module prose.' });
  assert.throws(() => removeAtlasProse(store, 'src/zz.mjs'), { message: 'No module prose for src/zz.mjs.' });
  assert.throws(() => removeAtlasProse(store, PROSE_TOKEN), { message: 'No module prose for the path given.' });
  assert.deepEqual(removeAtlasProse([rec('notes/x.txt')], 'notes/x.txt').modules, []);
});

test('module prose: atlasProseState is current exactly when the stamp equals the entry hash, and never throws (#323 AC7)', () => {
  assert.equal(atlasProseState({ ...PROSE_RECORD, recordedAt: '2000-01-01T00:00:00.000Z' }, PROSE_H), 'current');
  assert.equal(atlasProseState({ ...PROSE_RECORD, recordedAt: '2099-01-01T00:00:00.000Z' }, 'b'.repeat(64)), 'stale');
  assert.equal(atlasProseState({ ...PROSE_RECORD, sha256: 'x' }, 'x'), 'stale');
  assert.equal(atlasProseState(null, PROSE_H), 'stale');
  assert.equal(atlasProseState([null], [null]), 'stale');
  assert.equal(atlasProseState(Object.defineProperty({}, 'sha256', { get() { throw new Error('x'); } }), PROSE_H), 'stale');
});
