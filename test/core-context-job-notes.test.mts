// Tests of research notes delivery, in factory/lib/core/context/job-notes.mts (split from core-context.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  jobNotes,
  jobNotesNote,
  notesLimit,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import { lf } from './context-pack-fixtures.mts';
import {
  NF_AWS,
  NF_DEC,
  NF_HEAD,
  NF_N1,
  NF_N2,
  NF_NOV,
  NF_STALE,
  NF_TEXT,
  NF_WITHHELD,
  NF_WITHHELD_LIST,
  NOTES_FIXTURE,
  NOTES_JOB,
  nfNote,
  nfWith,
} from './core-shared.mts';
import { textOf } from './core-context-fixtures.mts';

const NF_LEFT_OUT = 'The size cap (`notes.maxBytes`) left these fresh notes out. Read one with `node factory/bin/job.mjs note show <id>`.';
const NF_RESULT = { text: NF_TEXT, reason: null, shown: ['N2', 'N1'], stale: ['N3'], withheld: NF_WITHHELD_LIST, dropped: [], secrets: [], limit: 8000 };
const nfEmpty = (reason: string, limit: number | null) => ({ text: null, reason, shown: [], stale: [], withheld: [], dropped: [], secrets: [], limit });
const NF_ERROR = nfEmpty('error', null);
const nfShown = (notes: unknown, text: string, now = NOTES_JOB.now) => jobNotes(notes, { text, now }).shown;
const nfThrowing = (key: string) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error('x'); } });

test('research notes delivery: notes.maxBytes is the cap, 8000 by default, and notesLimit never throws (#324 AC1)', () => {
  assert.deepEqual(DEFAULT_CONFIG.notes, { freshDays: 90, maxBytes: 8000 });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('atlas') + 1], 'notes');
  assert.equal(notesLimit(DEFAULT_CONFIG), 8000);
  assert.equal(notesLimit({ notes: { maxBytes: 0 } }), 0);
  assert.equal(notesLimit({ notes: { maxBytes: 500 } }), 500);
  const fallbacks = [{ notes: { maxBytes: -1 } }, { notes: { maxBytes: 1.5 } }, { notes: { maxBytes: '8000' } }, null, [null], { notes: [null] }, nfThrowing('notes')];
  fallbacks.forEach((c, i) => assert.equal(notesLimit(c), 8000, `fallback ${i}`));
});

test('research notes delivery: jobNotes renders the fresh notes, the stale ones by topic and the withheld ones by rule (#324 AC2)', () => {
  assert.equal(Buffer.byteLength(NF_TEXT, 'utf8'), 1194);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB, DEFAULT_CONFIG), NF_RESULT);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB), NF_RESULT);
});

test('research notes delivery: fresh notes are ranked by topic words in the job text, then latest verified, then store order (#324 AC3)', () => {
  const A = nfNote('N1', 'mermaid/edge-text', NF_NOV);
  const B = nfNote('N2', 'git/log', NF_DEC);
  for (const [text, want] of [
    ['Fix the MERMAID diagram', ['N1', 'N2']],
    [`mermaid${String.fromCharCode(0xa0)}x`, ['N1', 'N2']],
    [`a${String.fromCharCode(13)}mermaid`, ['N1', 'N2']],
    ['edge_text', ['N1', 'N2']],
    ['mermaidedge', ['N2', 'N1']],
    [`merm${String.fromCharCode(0xe4)}id`, ['N2', 'N1']],
    ['', ['N2', 'N1']],
  ] as const) assert.deepEqual(nfShown([A, B], text), want, JSON.stringify(text));
  assert.deepEqual(nfShown([{ ...A, topic: 'Mermaid/Edge-Text' }, B], 'Fix the MERMAID diagram'), ['N1', 'N2']);
  const C = nfNote('N3', 'edge/edge', NF_DEC);
  const D = nfNote('N4', 'mermaid/edge', NF_DEC);
  assert.deepEqual(nfShown([C, D], 'mermaid edge'), ['N4', 'N3']);
  assert.deepEqual(nfShown([nfNote('N5', 'node/x', NF_DEC), nfNote('N6', 'node/x', NF_DEC)], 'node'), ['N5', 'N6']);
  assert.deepEqual(nfShown([nfNote('N7', 'a/x/mermaid', NF_DEC), nfNote('N8', 'b/c', NF_DEC)], 'a x'), ['N7', 'N8']);
});

test('research notes delivery: only fresh notes are shown, and a time that cannot be read makes every note stale (#324 AC4)', () => {
  assert.ok(!NF_TEXT.includes('fetch keeps connections'));
  assert.ok(!NF_TEXT.includes('nodejs.org/api/globals'));
  for (const now of [undefined, 'soon']) {
    assert.deepEqual(jobNotes(NOTES_FIXTURE, { text: NOTES_JOB.text, now }), { ...nfEmpty('none', 8000), stale: ['N1', 'N2', 'N3', 'N4', 'N5'] }, String(now));
  }
});

test('research notes delivery: a fresh note a scan matches is withheld by id and rules; a stale one is only listed (#324 AC5)', () => {
  const both = jobNotes(nfWith('N4', { fact: `The key ${NF_AWS} belongs to owner@example.org in the file.` }), NOTES_JOB);
  assert.deepEqual(both.withheld, [{ id: 'N4', rules: ['aws-access-key', 'email-address'] }, NF_WITHHELD_LIST[1]]);
  assert.ok(!textOf(both).includes(NF_AWS) && !textOf(both).includes('owner@example.org') && !textOf(both).includes('aws/cli/profile') && !textOf(both).includes('docs.aws'));
  const topicFirst = jobNotes(nfWith('N5', { topic: 'gh/api/owner@example.org', fact: `Holds ${NF_AWS} as a key, long enough.` }), NOTES_JOB);
  assert.deepEqual(topicFirst.withheld[1], { id: 'N5', rules: ['aws-access-key', 'email-address'] });
  const staleKey = jobNotes(nfWith('N3', { fact: `fetch keeps connections alive ${NF_AWS}.` }), NOTES_JOB);
  assert.deepEqual(staleKey, NF_RESULT);
  const token = 'gh' + 'p_' + 'A'.repeat(36);
  const staleTopic = jobNotes(nfWith('N3', { topic: token }), NOTES_JOB);
  assert.equal(staleTopic.text, lf(...NF_HEAD(), '', ...NF_N2, '', ...NF_N1, ...NF_STALE('- N3 (its topic is withheld)'), ...NF_WITHHELD));
  assert.deepEqual(staleTopic.stale, ['N3']);
});

test('research notes delivery: ranked notes are kept while they fit under the cap, and the rest are listed under Left out (#324 AC7)', () => {
  assert.equal(Buffer.byteLength(NF_HEAD('Size cap: 570 bytes (`notes.maxBytes`).').join('\n')), 362);
  assert.equal(Buffer.byteLength(NF_N2.join('\n')), 208);
  assert.equal(Buffer.byteLength(NF_N1.join('\n')), 196);
  for (const [maxBytes, reason, shown, dropped] of [
    [570, null, ['N2'], ['N1']],
    [569, null, ['N1'], ['N2']],
    [558, null, ['N1'], ['N2']],
    [557, 'none', [], ['N2', 'N1']],
  ]) {
    const got = jobNotes(NOTES_FIXTURE, NOTES_JOB, { notes: { maxBytes } });
    assert.deepEqual([got.reason, got.shown, got.dropped, got.limit], [reason, shown, dropped, maxBytes], String(maxBytes));
  }
  const capped = jobNotes(NOTES_FIXTURE, NOTES_JOB, { notes: { maxBytes: 570 } }).text;
  assert.equal(capped, lf(...NF_HEAD('Size cap: 570 bytes (`notes.maxBytes`).'), '', ...NF_N2, ...NF_STALE('- N3 `node/fetch/keepalive`'), ...NF_WITHHELD,
    '', '## Left out', '', NF_LEFT_OUT, '', '- N1 `git/log/first-parent`'));
});

test('research notes delivery: no note to show gives reason none and the lists (#324 AC8)', () => {
  assert.deepEqual(jobNotes([], NOTES_JOB), nfEmpty('none', 8000));
  assert.deepEqual(jobNotes(NOTES_FIXTURE.slice(2), NOTES_JOB), { ...nfEmpty('none', 8000), stale: ['N3'], withheld: NF_WITHHELD_LIST });
});

test('research notes delivery: a cap of 0 is off, and nothing is read (#324 AC9)', () => {
  const off = { notes: { maxBytes: 0 } };
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB, off), nfEmpty('off', 0));
  assert.deepEqual(jobNotes([nfThrowing('topic')], nfThrowing('text'), off), nfEmpty('off', 0));
});

test('research notes delivery: records the store check refuses, and repeated ids, are skipped (#324 AC10)', () => {
  const [, N2] = NOTES_FIXTURE;
  assert.deepEqual(jobNotes([null, N2], NOTES_JOB).shown, ['N2']);
  for (const bad of [null, [null], 'N1', { ...N2, fact: 7 }, { ...N2, id: 'N0' }, { ...N2, verifiedAt: 'soon' }, { ...N2, freshDays: 'x' }, { ...N2, job: 7 }]) {
    const got = jobNotes([bad], NOTES_JOB);
    assert.deepEqual(got, nfEmpty('none', 8000), JSON.stringify(bad));
  }
  const twice = jobNotes([N2, { ...N2, fact: 'A second fact with the same id as N2.' }], NOTES_JOB);
  assert.deepEqual(twice.shown, ['N2']);
  assert.ok(!textOf(twice).includes('A second fact'));
});

test('research notes delivery: null arguments and values that throw give the error result or the defaults (#324 AC11)', () => {
  assert.deepEqual(jobNotes(null, NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes(undefined, NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes('N1', NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes([null], NOTES_JOB), nfEmpty('none', 8000));
  for (const job of [null, [null]]) assert.deepEqual(jobNotes(NOTES_FIXTURE, job), { ...nfEmpty('none', 8000), stale: ['N1', 'N2', 'N3', 'N4', 'N5'] });
  const defaultLine = 'Size cap: 8000 bytes (the default: `notes.maxBytes` is not a whole number of 0 or more).';
  const text = lf(...NF_HEAD(defaultLine), '', ...NF_N2, '', ...NF_N1, ...NF_STALE('- N3 `node/fetch/keepalive`'), ...NF_WITHHELD);
  assert.equal(Buffer.byteLength(NF_HEAD(defaultLine).join('\n')), 411);
  assert.equal(Buffer.byteLength(text), 1242);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, NOTES_JOB, null), { ...NF_RESULT, text });
  assert.deepEqual(jobNotes([...NOTES_FIXTURE, nfThrowing('topic')], NOTES_JOB), NF_ERROR);
  assert.deepEqual(jobNotes(NOTES_FIXTURE, nfThrowing('text')), NF_ERROR);
});

test('research notes delivery: jobNotes, jobNotesNote and notesLimit never throw (#324 AC11a)', () => {
  const hostile = new Proxy({}, { get() { throw new Error('x'); }, ownKeys() { throw new Error('x'); }, getPrototypeOf() { throw new Error('x'); } });
  const values = [undefined, null, [null], 'x', 7, {}, [], hostile, nfThrowing('notes'), nfThrowing('reason'), [hostile], { text: hostile }];
  for (const a of values) {
    assert.doesNotThrow(() => notesLimit(a));
    assert.doesNotThrow(() => jobNotesNote(a));
    for (const b of values) assert.doesNotThrow(() => jobNotes(a, b, a));
  }
});

test('research notes delivery: each list section shows at most 20 lines (#324 AC12)', () => {
  const now = NOTES_JOB.now;
  const old = '2000-01-01T00:00:00.000Z';
  const stale = Array.from({ length: 21 }, (_, i) => nfNote(`N${i + 2}`, `tool/s${i + 2}`, old));
  const got = jobNotes([nfNote('N1', 'tool/x', NF_DEC), ...stale], { text: '', now });
  assert.equal(got.stale.length, 21);
  const lines = textOf(got).split('\n');
  const at = lines.indexOf('## Stale, not shown');
  assert.deepEqual(lines.slice(at + 4, -1), [...stale.slice(0, 20).map((n) => `- ${n.id} \`${n.topic}\``), '- and 1 more']);
});

test('research notes delivery: every field stays on its one line (#324 AC13)', () => {
  const LF = String.fromCharCode(10);
  const fact = `# Heading${LF}more text${String.fromCharCode(0x2028)}and the end of it.`;
  const got = jobNotes([nfNote('N1', 'a`b', NF_DEC, fact, `https://example.com/a${String.fromCharCode(13)}b`)], { text: '', now: NOTES_JOB.now });
  const lines = textOf(got).split(LF);
  assert.ok(lines.includes('## N1 ``a`b``'));
  assert.ok(lines.includes('Fact: # Heading more text and the end of it.'));
  assert.ok(lines.includes('Source: https://example.com/a b'));
  assert.ok(!lines.some((l) => l.startsWith('# Heading')));
});

test('research notes delivery: jobNotes grows linearly in every input it reads (#324 AC14)', () => {
  const big = { notes: { maxBytes: 100_000_000 } };
  const runs = (n: number) => { let s = ''; for (let k = 1; s.length < n; k++) s += `${'`'.repeat(k % 5 || 1)}x`; return s; };
  const fill = (unit: string) => (n: number) => unit.repeat(Math.max(1, Math.floor(n / unit.length)));
  const call = (notes: unknown, job: unknown = NOTES_JOB) => () => jobNotes(notes, job, big);
  const shapes = {
    'job text of words': (n: number) => call(NOTES_FIXTURE, { ...NOTES_JOB, text: fill('a b ')(n) }),
    'job text of one word': (n: number) => call(NOTES_FIXTURE, { ...NOTES_JOB, text: fill('a')(n) }),
    'fresh topic of backtick runs': (n: number) => call(nfWith('N1', { topic: runs(n) })),
    'stale topic of backtick runs': (n: number) => call(nfWith('N3', { topic: runs(n) })),
    'fresh topic of home paths': (n: number) => call(nfWith('N1', { topic: fill(' /home/x')(n) })),
    'stale topic of home paths': (n: number) => call(nfWith('N3', { topic: fill(' /home/x')(n) })),
    'fact of key headers': (n: number) => call(nfWith('N1', { fact: fill(`${'-'.repeat(5)}BEGIN `)(n) })),
    'fact of password=': (n: number) => call(nfWith('N1', { fact: fill('password=')(n) })),
    'fact of a@b.': (n: number) => call(nfWith('N1', { fact: fill('a@b.')(n) })),
    'fact of home paths': (n: number) => call(nfWith('N1', { fact: fill(' /home/x')(n) })),
    'source of x': (n: number) => call(nfWith('N1', { source: fill('x')(n) })),
    'source of a@b.': (n: number) => call(nfWith('N1', { source: fill('a@b.')(n) })),
    'many fresh notes': (n: number) => call(Array.from({ length: n / 50 }, (_, i) => nfNote(`N${i + 1}`, `topic${i}/x`, NF_DEC))),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`jobNotes: ${label}`, make);
});

test('research notes delivery: jobNotesNote names what was withheld or why notes.md was not written (#324 AC15)', () => {
  const unchecked = 'notes.md not written: the research notes could not be checked.';
  const found = (what: string) => `notes.md not written: the secrets scan or the personal-data check found ${what} in it.`;
  const six = ['a', 'b', 'c', 'd', 'e', 'f'];
  const seven = Array.from({ length: 7 }, (_, i) => ({ id: `N${i + 1}`, rules: ['email-address'] }));
  const withheldLine = (list: string) => `Research notes withheld from notes.md by the secrets scan or the personal-data check: ${list}.`;
  for (const [i, [result, want]] of [
    [null, unchecked], [[null], unchecked], ['x', unchecked],
    [{ reason: 'secret', secrets: ['private-key'] }, found('private-key')],
    [{ reason: 'secret', secrets: ['private-key', 'home-path'] }, found('private-key, home-path')],
    [{ reason: 'secret', secrets: six }, found('a, b, c, d, e, and 1 more')],
    [{ reason: 'secret', secrets: ['private-key', 7, 'private-key'] }, found('private-key')],
    [{ reason: 'secret', secrets: 'private-key' }, found('a likely secret or personal data')],
    [{ reason: 'secret', secrets: [] }, found('a likely secret or personal data')],
    [{ reason: 'secret', secrets: [7] }, found('a likely secret or personal data')],
    [{ reason: 'secret', secrets: [], withheld: NF_WITHHELD_LIST }, found('a likely secret or personal data')],
    [{ text: 'x', reason: null, withheld: NF_WITHHELD_LIST }, withheldLine('N4 (aws-access-key), N5 (email-address)')],
    [{ text: null, reason: 'none', withheld: NF_WITHHELD_LIST }, withheldLine('N4 (aws-access-key), N5 (email-address)')],
    [{ text: 'x', withheld: seven }, withheldLine('N1 (email-address), N2 (email-address), N3 (email-address), N4 (email-address), N5 (email-address), and 2 more')],
    [{ text: 'x', withheld: [] }, ''],
    [{ text: 'x', withheld: [{ id: 'N04', rules: ['x'] }, { id: 'N4', rules: [7] }, { id: 'N4' }, null] }, ''],
    [{ reason: 'off' }, ''], [{ reason: 'none' }, ''], [NF_RESULT, withheldLine('N4 (aws-access-key), N5 (email-address)')],
    [{ reason: 'error' }, unchecked], [{ reason: 'later' }, unchecked], [nfThrowing('reason'), unchecked],
  ].entries()) assert.equal(jobNotesNote(result), want, `row ${i}`);
});
