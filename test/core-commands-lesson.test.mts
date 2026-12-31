// Tests of the commands area (factory/lib/core/commands/lesson.mts, #588): what the lesson command decides, with the
// tracker tickets of lessons waiting for a check and the per-job lesson sets, without a repository or a tracker.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  LESSON_SET_FILE,
  decideFreezeLessons,
  decideLesson,
  decideLessonEdit,
  decideLessonSetRead,
  decideLessonSetWritten,
  decideLessonStart,
  decideLessonUnarchive,
  decideTicketCreated,
  decideTicketFiled,
  decideTicketFiling,
  decideTicketSearch,
  decideTicketUpdate,
  lessonSet,
  ticketFilingFailure,
  ticketUpdateFailure,
  waitingTicket,
} from '../factory/lib/core.mts';
import type { CommandJob, LessonApply, LessonDecision, LessonFlags, LessonInput } from '../factory/lib/core/commands/index.mts';
import type { Config } from '../factory/lib/core/config-types.mts';

const NOW = '2026-12-22T10:00:00.000Z';
const OLD = '2026-01-01T00:00:00.000Z';
const SELF = 'node factory/bin/job.mjs';
const cfg = DEFAULT_CONFIG;
const TEXT = 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.';
const OTHER = 'Never write a second date parser; use parseDate from src/lib/parse.js instead.';
const DRAFT = 'Refuse a spec that adds a second date formatter.';
const CHECK = 'slop rule no-second-formatter';
const USAGE = /^Usage: lesson add --text/;
const WAITS = (id: string, n: number, kind: string) => `Lesson ${id} has now gone wrong ${n} times. Advice is not working: it now waits for a check (${kind}), and the spec check must answer it on every job whose brief carries it.`;

/** A stored lesson `id`, seen `seen` times, with any field changed. */
function lesson(id: string, seen = 1, more: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, text: id === 'L1' ? TEXT : `${OTHER} (${id})`, agents: ['builder'], types: [], surfaces: [], jobs: [], seen, createdAt: OLD, updatedAt: OLD, seenAt: OLD, ...more };
}
const waitingWith = (issue: number | null) => ({ state: 'waiting', kind: 'slop-rule', draft: null, issue, filedAt: issue === null ? null : OLD, check: null, landedAt: null, since: OLD });
const LANDED = { state: 'landed', kind: 'slop-rule', draft: null, issue: null, filedAt: null, check: CHECK, landedAt: OLD, since: OLD };

const job = (learn: string, more: Record<string, unknown> = {}): CommandJob => ({ id: 'j-1', stage: 'merged', branch: 'factory/j-1', round: 1, specRound: 1, learn, ...more });
const input = (lessons: readonly unknown[], more: Partial<LessonInput> = {}): LessonInput => ({ lessons, job: undefined, trackerEnabled: true, cfg, now: NOW, ...more });

/** decideLesson, checked not to change the memory or the job it was given. */
function decide(action: string | undefined, id: string | undefined, flags: LessonFlags, i: LessonInput): LessonDecision {
  const before = structuredClone({ lessons: i.lessons, job: i.job, flags });
  const d = decideLesson(action, id, flags, i);
  assert.deepEqual({ lessons: i.lessons, job: i.job, flags }, before, 'nothing given is changed');
  return d;
}

/** The apply of a decision; fails on anything else. */
function applied(d: LessonDecision): LessonApply {
  assert.equal(d.kind, 'apply', JSON.stringify(d));
  if (d.kind !== 'apply') throw new Error('not an apply');
  return d;
}

const saved = (d: LessonDecision): readonly unknown[] => { const a = applied(d); assert.ok(a.save); return a.save ?? []; };
const find = (lessons: readonly unknown[], id: string): Record<string, unknown> => {
  const l = lessons.find((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && 'id' in x && x.id === id);
  assert.ok(l, id);
  return l;
};

// ---------------------------------------------------------------- decideLessonStart

test('decideLessonStart refuses edit and unarchive without an id or with --job, and a bare edit flag, before the memory is read (#588)', () => {
  const refused = (words: string[], flags: LessonFlags, message: string | RegExp) => {
    const d = decideLessonStart(words, flags);
    assert.equal(d.kind, 'refuse');
    if (d.kind === 'refuse') assert.match(d.message, typeof message === 'string' ? new RegExp(`^${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : message);
  };
  refused(['edit'], {}, USAGE);
  refused(['unarchive'], { job: 'x' }, USAGE);
  refused(['edit', 'L1'], { job: true }, 'lesson edit does not take --job: an edit is not a sighting (use lesson seen).');
  refused(['edit', 'L1'], { text: true }, '--text needs a value.');
  // --job is refused before a bare --text, and --text before the tags, in the tags' order.
  refused(['edit', 'L1'], { text: true, job: 'x' }, 'lesson edit does not take --job: an edit is not a sighting (use lesson seen).');
  refused(['edit', 'L1'], { surfaces: true, agents: true, text: true }, '--text needs a value.');
  refused(['edit', 'L1'], { surfaces: true, types: true }, '--types needs a value; give "" to clear it.');
  refused(['edit', 'L1'], { surfaces: true }, '--surfaces needs a value; give "" to clear it.');
  refused(['unarchive', 'L1'], { job: 'j-1' }, 'lesson unarchive does not take --job: bringing a lesson back is not a sighting (use lesson seen).');
});

test('decideLessonStart: an edit carries only the flags given, tags as trimmed lists; unarchive its id; any other action reads the memory and the --job job (#588)', () => {
  assert.deepEqual(decideLessonStart(['edit', 'L1'], { text: 'New words', agents: ' spec , builder,', types: '' }), { kind: 'edit', id: 'L1', changes: { text: 'New words', agents: ['spec', 'builder'], types: [] } });
  assert.deepEqual(decideLessonStart(['edit', 'L1'], {}), { kind: 'edit', id: 'L1', changes: {} });
  assert.deepEqual(decideLessonStart(['unarchive', 'L2', 'more'], {}), { kind: 'unarchive', id: 'L2' });
  for (const action of ['add', 'seen', 'list', 'draft', 'landed', 'file', 'remove', 'nonsense']) {
    assert.deepEqual(decideLessonStart([action], { job: 'j-1' }), { kind: 'load', job: 'j-1' });
  }
  // A bare or empty --job names no job.
  assert.deepEqual(decideLessonStart(['seen', 'L1'], { job: true }), { kind: 'load', job: null });
  assert.deepEqual(decideLessonStart(['seen', 'L1'], { job: '' }), { kind: 'load', job: null });
  assert.deepEqual(decideLessonStart([], {}), { kind: 'load', job: null });
});

// ---------------------------------------------------------------- edit and unarchive

test('decideLessonEdit saves the edited memory and keeps the seen count; what editLesson refuses is thrown (#588)', () => {
  const memory = [lesson('L1', 2), lesson('L2')];
  const before = structuredClone(memory);
  const d = decideLessonEdit(memory, 'L1', { agents: ['spec'] }, NOW);
  assert.deepEqual(memory, before);
  assert.equal(d.kind, 'apply');
  if (d.kind !== 'apply') return;
  assert.deepEqual(d.lines, ['Edited lesson L1 (seen=2 kept).']);
  assert.deepEqual(d.tickets, { kind: 'none' });
  assert.deepEqual(find(d.save ?? [], 'L1').agents, ['spec']);
  assert.equal(find(d.save ?? [], 'L1').updatedAt, NOW);
  assert.deepEqual(decideLessonEdit(memory, 'L9', { text: OTHER }, NOW), { kind: 'throw', message: 'No lesson L9' });
  assert.deepEqual(decideLessonEdit(memory, 'L1', {}, NOW), { kind: 'throw', message: 'Nothing to change: give text, agents, types or surfaces.' });
  assert.deepEqual(decideLessonEdit(memory, 'L1', { text: `${OTHER} (L2)` }, NOW), { kind: 'throw', message: 'That text is already lesson L2.' });
});

test('decideLessonUnarchive brings a lesson back, and throws a memory that is no list and what unarchiveLesson refuses (#588, #596)', () => {
  const memory = [lesson('L1', 1, { archivedAt: OLD })];
  const d = decideLessonUnarchive(memory, 'L1', { cfg, now: NOW });
  assert.equal(d.kind, 'apply');
  if (d.kind !== 'apply') return;
  assert.deepEqual(d.lines, ['Lesson L1 is back in briefs of jobs planned from now on.']);
  assert.equal(find(d.save ?? [], 'L1').archivedAt, undefined);
  assert.equal(memory[0]?.archivedAt, OLD, 'the memory given is not changed');
  for (const memory of [{}, null, 'x']) assert.deepEqual(decideLessonUnarchive(memory, 'L1', { cfg, now: NOW }), { kind: 'throw', message: 'factory/memory/lessons.json is not a list of lessons.' });
  assert.equal(decideLessonUnarchive([lesson('L1')], 'L1', { cfg, now: NOW }).kind, 'throw', 'a lesson not archived');
});

// ---------------------------------------------------------------- decideLesson: refusals, list

test('decideLesson refuses a bare value flag of the action first, and an unknown action with the usage (#588)', () => {
  const memory = [lesson('L1')];
  for (const [action, flag] of [['add', 'kind'], ['add', 'draft'], ['seen', 'kind'], ['seen', 'draft'], ['draft', 'kind'], ['draft', 'draft'], ['landed', 'check']] as const) {
    assert.deepEqual(decide(action, 'L1', { [flag]: true, text: TEXT }, input(memory)), { kind: 'refuse', message: `--${flag} needs a value.` });
  }
  // kind before draft, whatever the order given.
  assert.deepEqual(decide('seen', 'L1', { draft: true, kind: true }, input(memory)), { kind: 'refuse', message: '--kind needs a value.' });
  // list and remove read no value flag.
  assert.equal(decide('list', undefined, { check: true }, input(memory)).kind, 'apply');
  for (const action of ['nonsense', undefined, 'constructor']) {
    const d = decide(action, undefined, {}, input(memory));
    assert.equal(d.kind, 'refuse');
    if (d.kind === 'refuse') assert.match(d.message, USAGE);
  }
});

test('decideLesson list: no lessons yet, else live ones then archived ones, with tags and promotion notes (#588)', () => {
  assert.deepEqual(decide('list', undefined, {}, input([])), { kind: 'apply', save: null, lines: ['No lessons yet.'], tickets: { kind: 'none' } });
  const memory = [
    lesson('L1', 1, { archivedAt: '2026-03-04T05:06:07.000Z', types: ['bug'], surfaces: ['ui'] }),
    lesson('L2', 3),
    lesson('L3', 3, { promotion: waitingWith(42) }),
    lesson('L4', 1, { promotion: LANDED, agents: ['spec', 'grill'] }),
  ];
  const d = applied(decide('list', undefined, {}, input(memory)));
  assert.equal(d.save, null);
  assert.deepEqual(d.lines[0]?.split('\n'), [
    'L2  seen=3  [builder]  waiting slop-rule, not filed',
    `     ${OTHER} (L2)`,
    'L3  seen=3  [builder]  waiting slop-rule #42',
    `     ${OTHER} (L3)`,
    `L4  seen=1  [spec,grill]  landed: ${CHECK}`,
    `     ${OTHER} (L4)`,
    'Archived (left out of new briefs):',
    'L1  seen=1  [builder] types=bug surfaces=ui  archived 2026-03-04',
    `     ${TEXT}`,
  ]);
});

// ---------------------------------------------------------------- add and seen

test('decideLesson add: a new lesson to all agents, its line, then tickets filed; a refused text is thrown (#588)', () => {
  const d = applied(decide('add', undefined, { text: TEXT }, input([])));
  assert.deepEqual(d.lines, ['Added lesson L1.']);
  const saved1 = d.save ?? [];
  assert.deepEqual(find(saved1, 'L1'), { id: 'L1', text: TEXT, agents: ['all'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: NOW, updatedAt: NOW, seenAt: NOW });
  assert.deepEqual(d.tickets, { kind: 'file', lessons: saved1 });
  const tagged = applied(decide('add', undefined, { text: TEXT, agents: 'spec,builder', types: 'bug', surfaces: 'ui' }, input([], { job: job('done') })));
  assert.deepEqual(find(tagged.save ?? [], 'L1').jobs, ['j-1']);
  assert.deepEqual(find(tagged.save ?? [], 'L1').agents, ['spec', 'builder']);
  assert.deepEqual(decide('add', undefined, { text: 'too short' }, input([])), { kind: 'throw', message: 'A lesson needs a full sentence saying what to do differently.' });
  assert.deepEqual(decide('add', undefined, { text: true }, input([])), { kind: 'throw', message: 'A lesson needs a full sentence saying what to do differently.' });
  assert.deepEqual(decide('add', undefined, { text: TEXT, agents: 'nobody' }, input([])), { kind: 'throw', message: 'Unknown tag(s): nobody' });
});

test('decideLesson add of a known text counts a sighting, and says so with the waiting line once it waits (#588)', () => {
  const once = applied(decide('add', undefined, { text: TEXT }, input([lesson('L1', 1)])));
  assert.deepEqual(once.lines, ['That lesson already exists as L1; counted it as happening again.']);
  assert.equal(find(once.save ?? [], 'L1').seen, 2);
  const third = applied(decide('add', undefined, { text: TEXT.toUpperCase() }, input([lesson('L1', 2)])));
  assert.deepEqual(third.lines, [`That lesson already exists as L1; counted it as happening again.\n${WAITS('L1', 3, 'slop-rule')}`]);
  const back = applied(decide('add', undefined, { text: TEXT }, input([lesson('L1', 1, { archivedAt: OLD })])));
  assert.deepEqual(back.lines, ['That lesson already exists as L1; counted it as happening again.', 'Lesson L1 was archived; this sighting brings it back into briefs of jobs planned from now on.']);
});

test('decideLesson seen: the count, the waiting line, or that a landed check missed; an unknown id is thrown (#588)', () => {
  assert.deepEqual(applied(decide('seen', 'L1', {}, input([lesson('L1', 1)]))).lines, ['Lesson L1 has now gone wrong 2 times.']);
  assert.deepEqual(applied(decide('seen', 'L1', {}, input([lesson('L1', 2)]))).lines, [WAITS('L1', 3, 'slop-rule')]);
  assert.deepEqual(applied(decide('seen', 'L1', {}, input([lesson('L1', 4, { promotion: LANDED })]))).lines, [`Lesson L1 has gone wrong 5 times, though its check landed (${CHECK}). Say in the retro why the check did not catch it.`]);
  assert.deepEqual(decide('seen', 'L9', {}, input([lesson('L1')])), { kind: 'throw', message: 'No lesson L9' });
  assert.deepEqual(decide('seen', undefined, {}, input([lesson('L1')])), { kind: 'throw', message: 'No lesson undefined' });
});

test('decideLesson seen with --kind or --draft: applied after the sighting, refused unless it left the lesson waiting, then the ticket updated (#588)', () => {
  const d = applied(decide('seen', 'L1', { kind: 'spec-done', draft: DRAFT }, input([lesson('L1', 2)])));
  const l1 = find(d.save ?? [], 'L1');
  assert.deepEqual(l1.promotion, { state: 'waiting', kind: 'spec-done', draft: DRAFT, issue: null, filedAt: null, check: null, landedAt: null, since: NOW });
  assert.deepEqual(d.tickets, { kind: 'update-and-file', lesson: l1, lessons: d.save });
  // The base state refused: the hint to run it without the flags.
  assert.deepEqual(decide('seen', 'L1', { kind: 'spec-done' }, input([lesson('L1', 1)])), { kind: 'refuse', message: 'Lesson L1 is not waiting for a check (seen 2 of 3). Run it without --kind and --draft.' });
  assert.deepEqual(decide('seen', 'L1', { draft: DRAFT }, input([lesson('L1', 1, { promotion: LANDED })])), { kind: 'refuse', message: `Lesson L1's check has landed (${CHECK}); run lesson landed L1 --reopen before changing its draft. Run it without --kind and --draft.` });
  // A value out of bounds: its own words.
  assert.deepEqual(decide('seen', 'L1', { kind: 'nope' }, input([lesson('L1', 2)])), { kind: 'refuse', message: "Lesson L1's check kind must be one of slop-rule, spec-done, gate-check, test." });
  assert.deepEqual(decide('add', undefined, { text: TEXT, draft: 'short' }, input([lesson('L1', 2)])), { kind: 'refuse', message: "Lesson L1's draft must be 20 to 1500 characters." });
});

test('decideLesson: a sighting for a job waiting to be learned leaves tickets to its learned, saying so only when one is owed, the tracker on and an origin there (#588)', () => {
  const pending = job('pending');
  const notice = { kind: 'say', lines: ['Ticket filing for lesson(s) waits for learned (job j-1 is waiting to be learned).'] };
  // Owed: the lesson now waits with no ticket.
  assert.deepEqual(applied(decide('seen', 'L1', {}, input([lesson('L1', 2)], { job: pending }))).tickets, { kind: 'by-origin', withOrigin: notice, withoutOrigin: { kind: 'none' } });
  assert.deepEqual(applied(decide('seen', 'L1', {}, input([lesson('L1', 2)], { job: pending, trackerEnabled: false }))).tickets, { kind: 'none' });
  // Not owed: nothing waits, or the waiting lesson has its ticket and no draft changed.
  assert.deepEqual(applied(decide('seen', 'L1', {}, input([lesson('L1', 1)], { job: pending }))).tickets, { kind: 'none' });
  assert.deepEqual(applied(decide('seen', 'L1', {}, input([lesson('L1', 3, { promotion: waitingWith(7) })], { job: pending }))).tickets, { kind: 'none' });
  // Owed: a draft changed on a lesson with a ticket.
  assert.deepEqual(applied(decide('seen', 'L1', { kind: 'gate-check' }, input([lesson('L1', 3, { promotion: waitingWith(7) })], { job: pending }))).tickets.kind, 'by-origin');
  // A job already learned files at once.
  assert.equal(applied(decide('seen', 'L1', {}, input([lesson('L1', 2)], { job: job('done') }))).tickets.kind, 'file');
  assert.deepEqual(find(saved(decide('seen', 'L1', {}, input([lesson('L1', 2)], { job: pending }))), 'L1').jobs, ['j-1']);
});

// ---------------------------------------------------------------- draft, landed, file, remove

test('decideLesson draft: the usage without an id or a change; the draft changed, the ticket updated and filing tried; refusals thrown (#588)', () => {
  const memory = [lesson('L1', 3)];
  for (const [id, flags] of [[undefined, { kind: 'spec-done' }], ['L1', {}]] as const) {
    const d = decide('draft', id, flags, input(memory));
    assert.equal(d.kind, 'refuse');
  }
  const d = applied(decide('draft', 'L1', { draft: DRAFT }, input(memory)));
  assert.deepEqual(d.lines, ["Lesson L1's draft changed."]);
  assert.equal(find(d.save ?? [], 'L1').promotion && typeof find(d.save ?? [], 'L1').promotion, 'object');
  assert.deepEqual(d.tickets, { kind: 'update-and-file', lesson: find(d.save ?? [], 'L1'), lessons: d.save });
  assert.deepEqual(decide('draft', 'L1', { kind: 'gate-check' }, input([lesson('L1', 1)])), { kind: 'throw', message: 'Lesson L1 is not waiting for a check (seen 1 of 3).' });
  assert.deepEqual(decide('draft', 'L9', { kind: 'gate-check' }, input(memory)), { kind: 'throw', message: 'No lesson L9' });
});

test('decideLesson landed: the usage unless exactly one of --check and --reopen; the check landed or reopened, then filing tried (#588)', () => {
  const memory = [lesson('L1', 3)];
  for (const [id, flags] of [[undefined, { check: CHECK }], ['L1', {}], ['L1', { check: CHECK, reopen: true }]] as const) {
    const d = decide('landed', id, flags, input(memory));
    assert.equal(d.kind, 'refuse');
    if (d.kind === 'refuse') assert.match(d.message, USAGE);
  }
  const landed = applied(decide('landed', 'L1', { check: CHECK }, input(memory)));
  assert.deepEqual(landed.lines, [`Lesson L1's check landed: ${CHECK}. Jobs planned from now on are no longer held to it; jobs planned while it waited still answer it.`]);
  assert.deepEqual(landed.tickets, { kind: 'file', lessons: landed.save });
  const reopened = applied(decide('landed', 'L1', { reopen: true }, input([lesson('L1', 3, { promotion: LANDED })])));
  assert.deepEqual(reopened.lines, ['Lesson L1 waits for a check again.']);
  assert.deepEqual(decide('landed', 'L1', { reopen: true }, input(memory)), { kind: 'throw', message: 'Lesson L1 is not landed, so there is nothing to reopen.' });
  assert.deepEqual(decide('landed', 'L1', { check: 'short' }, input(memory)), { kind: 'throw', message: "Lesson L1's check must be 10 to 200 characters on one line." });
});

test('decideLesson file: nothing due, the tracker off, or by origin: file, else the lessons waiting are counted (#588)', () => {
  assert.deepEqual(decide('file', undefined, {}, input([lesson('L1', 3, { promotion: waitingWith(5) })])), { kind: 'apply', save: null, lines: ['Every lesson waiting for a check has a ticket.'], tickets: { kind: 'none' } });
  const memory = [lesson('L1', 3), lesson('L2', 4)];
  const off = { kind: 'apply', save: null, lines: ['GitHub is off or there is no origin: 2 lesson(s) wait for a ticket. Their drafted tickets are in factory/LESSONS.md under "## Waiting for a check".'], tickets: { kind: 'none' } };
  assert.deepEqual(decide('file', undefined, {}, input(memory, { trackerEnabled: false })), off);
  assert.deepEqual(decide('file', undefined, {}, input(memory)), { kind: 'by-origin', withOrigin: { kind: 'apply', save: null, lines: [], tickets: { kind: 'file', lessons: memory } }, withoutOrigin: off });
});

test('decideLesson remove: refused for an unknown id; the memory without it, and a word on its open ticket (#588)', () => {
  const memory = [lesson('L1', 3, { promotion: waitingWith(12) }), lesson('L2')];
  assert.deepEqual(decide('remove', 'L9', {}, input(memory)), { kind: 'refuse', message: 'No lesson L9' });
  assert.deepEqual(decide('remove', undefined, {}, input(memory)), { kind: 'refuse', message: 'No lesson undefined' });
  assert.deepEqual(decide('remove', 'L1', {}, input(memory)), { kind: 'apply', save: [memory[1]], lines: ['Removed lesson L1. Its ticket #12 stays open; close it if the check is no longer wanted.'], tickets: { kind: 'none' } });
  assert.deepEqual(decide('remove', 'L2', {}, input(memory)), { kind: 'apply', save: [memory[0]], lines: ['Removed lesson L2.'], tickets: { kind: 'none' } });
});

// ---------------------------------------------------------------- lesson tickets

test('decideTicketFiling: nothing with no lesson due or the tracker off; by origin, the due lessons and the labels (#588)', () => {
  const memory = [lesson('L1', 3), lesson('L2', 3, { promotion: waitingWith(4) }), lesson('L3', 1), lesson('L4', 5)];
  assert.deepEqual(decideTicketFiling([lesson('L3')], { trackerEnabled: true, cfg }), { kind: 'none' });
  assert.deepEqual(decideTicketFiling(memory, { trackerEnabled: false, cfg }), { kind: 'none' });
  assert.deepEqual(decideTicketFiling(memory, { trackerEnabled: true, cfg }), { kind: 'by-origin', withOrigin: { kind: 'file', due: [memory[0], memory[3]], labels: ['factory:triage'] }, withoutOrigin: { kind: 'none' } });
  const auto: Config = { ...cfg, collect: { ...cfg.collect, autoQueue: true } };
  const d = decideTicketFiling(memory, { trackerEnabled: true, cfg: auto });
  assert.deepEqual(d.kind === 'by-origin' && d.withOrigin.kind === 'file' ? d.withOrigin.labels : null, ['factory:triage', 'factory']);
});

test('waitingTicket blanks the text before the title is cut and the whole after; a lesson not waiting throws (#588)', () => {
  const calls: unknown[] = [];
  const blank = (s: unknown): string => { calls.push(s); return String(s).replaceAll('src/lib', '<root>'); };
  const t = waitingTicket(lesson('L1', 3), cfg, blank);
  assert.ok(!t.title.includes('src/lib') && !t.body.includes('src/lib'), JSON.stringify(t));
  assert.ok(calls.length >= 3, 'the text, then the title and the body');
  assert.throws(() => waitingTicket(lesson('L1', 1), cfg, blank), /^Error: the lesson is not waiting for a check$/);
});

test('decideTicketSearch and decideTicketCreated: the issue, none found, or the failure in the tracker\'s words or a default (#588)', () => {
  assert.deepEqual(decideTicketSearch({ ok: false, err: 'rate limited' }), { kind: 'throw', message: 'rate limited' });
  assert.deepEqual(decideTicketSearch({ ok: false, err: '' }), { kind: 'throw', message: 'the search failed' });
  assert.deepEqual(decideTicketSearch({ ok: true, value: null }), { kind: 'create' });
  assert.deepEqual(decideTicketSearch({ ok: true, value: { id: 0 } }), { kind: 'throw', message: 'the search returned an issue without a ticket id' });
  assert.deepEqual(decideTicketSearch({ ok: true, value: 'x' }), { kind: 'throw', message: 'the search returned an issue without a ticket id' });
  assert.deepEqual(decideTicketSearch({ ok: true, value: { id: 9 } }), { kind: 'found', issue: 9 });
  assert.deepEqual(decideTicketSearch({ ok: true, value: { id: 'PROJ-3' } }), { kind: 'found', issue: 'PROJ-3' });
  assert.deepEqual(decideTicketCreated({ ok: false, err: 'no rights' }), { kind: 'throw', message: 'no rights' });
  assert.deepEqual(decideTicketCreated({ ok: false, err: '' }), { kind: 'throw', message: 'issue create failed' });
  assert.deepEqual(decideTicketCreated({ ok: true, value: { id: null, url: 'https://h/o/r/issues/abc' } }), { kind: 'throw', message: 'issue create printed no issue number (abc)' });
  assert.deepEqual(decideTicketCreated({ ok: true, value: {} }), { kind: 'throw', message: 'issue create printed no issue number (undefined)' });
  assert.deepEqual(decideTicketCreated({ ok: true, value: { id: 101, url: 'u' } }), { kind: 'created', issue: 101 });
});

test('decideTicketFiled records the issue in the memory with the line found or filed; a lesson already filed is thrown; the failure lines (#588)', () => {
  const memory = [lesson('L1', 3), lesson('L2')];
  const before = structuredClone(memory);
  const filed = decideTicketFiled(memory, 'L1', { issue: 101, found: false }, { cfg, now: NOW });
  assert.deepEqual(memory, before);
  assert.equal(filed.kind, 'filed');
  if (filed.kind !== 'filed') return;
  assert.equal(filed.message, 'Filed ticket #101 for lesson L1.');
  assert.deepEqual(find(filed.lessons, 'L1').promotion, { ...waitingWith(101), kind: 'slop-rule', filedAt: NOW, since: OLD });
  const found = decideTicketFiled(memory, 'L1', { issue: 'PROJ-7', found: true }, { cfg, now: NOW });
  assert.equal(found.kind === 'filed' ? found.message : '', "Lesson L1's ticket is PROJ-7 (found by its Factory-Source line).");
  assert.deepEqual(decideTicketFiled(filed.lessons, 'L1', { issue: 102, found: false }, { cfg, now: NOW }), { kind: 'throw', message: 'Lesson L1 already has ticket #101.' });
  assert.equal(ticketFilingFailure('L1', 'boom'), 'Could not file a ticket for lesson L1: boom. It is tried again on the next lesson command or learned.');
  assert.equal(ticketUpdateFailure(101, lesson('L1'), 'edit refused'), 'Could not update ticket #101 for lesson L1: edit refused.');
});

test('decideTicketUpdate edits only a lesson with an issue, with the tracker on, by origin (#588)', () => {
  const filed = lesson('L1', 3, { promotion: waitingWith(8) });
  assert.deepEqual(decideTicketUpdate(lesson('L1', 3), { trackerEnabled: true, cfg }), { kind: 'none' });
  assert.deepEqual(decideTicketUpdate(undefined, { trackerEnabled: true, cfg }), { kind: 'none' });
  assert.deepEqual(decideTicketUpdate(filed, { trackerEnabled: false, cfg }), { kind: 'none' });
  assert.deepEqual(decideTicketUpdate(filed, { trackerEnabled: true, cfg }), { kind: 'by-origin', withOrigin: { kind: 'edit', issue: 8 }, withoutOrigin: { kind: 'none' } });
});

// ---------------------------------------------------------------- lesson sets

test('decideLessonSetRead: the lessons of a set that matches its record, else why not and how to repair it (#588)', () => {
  const set = lessonSet([lesson('L1')], {}, cfg);
  const record = { at: NOW, count: set.count, sha256: set.sha256 };
  const ok = decideLessonSetRead({ id: 'j-1', lessonSet: record }, set.text, SELF);
  assert.equal(ok.ok, true);
  for (const [text, recorded] of [[null, record], ['[]', record], [set.text, { count: 1 }]] as const) {
    const bad = decideLessonSetRead({ id: 'j-1', lessonSet: recorded }, text, SELF);
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.match(bad.problem, new RegExp(`^Job j-1's lesson set, factory/jobs/j-1/${LESSON_SET_FILE}, cannot be read: .+\\. Repair it: unless the job already waits on a person, run ${SELF} block j-1; then run ${SELF} feedback j-1 "<why>" --to intake, which clears the set, and the next intake accept makes a new one\\.$`));
  }
});

test('decideFreezeLessons and decideLessonSetWritten: refused for an unreadable or non-list memory; the set and its record, or the write failure (#588)', () => {
  assert.deepEqual(decideFreezeLessons({ ok: false, why: 'EACCES' }, {}, cfg), { kind: 'refuse', message: "factory/memory/lessons.json cannot be read, so the job's lesson set cannot be made: EACCES" });
  assert.deepEqual(decideFreezeLessons({ ok: true, memory: {} }, {}, cfg), { kind: 'refuse', message: "factory/memory/lessons.json is not a list of lessons, so the job's lesson set cannot be made." });
  const set = lessonSet([lesson('L1')], { type: 'bug' }, cfg);
  assert.deepEqual(decideFreezeLessons({ ok: true, memory: [lesson('L1')] }, { type: 'bug' }, cfg), { kind: 'set', set });
  assert.deepEqual(decideLessonSetWritten('j-1', set, { ok: true, at: NOW }), { kind: 'record', lessonSet: { at: NOW, count: set.count, sha256: set.sha256 } });
  assert.deepEqual(decideLessonSetWritten('j-1', set, { ok: false, code: 'ENOSPC' }), { kind: 'failed', message: 'Could not write lessons.json in factory/jobs/j-1: ENOSPC.' });
});

// ---------------------------------------------------------------- a test draft from a person's correction (#696)

const TEST_DRAFT = 'In test/format.test.mts, "formatDate keeps the time zone": formatDate(new Date(0), "UTC") returns "1970-01-01".';
const SHA = 'abc1234def5678abc1234def5678abc1234def56';
const corrected = (learn = 'pending') => job(learn, { corrections: [{ sha: SHA, at: OLD, files: ['src/lib/format.js'], lines: 3, focus: 2, author: 'Some Person', email: 'person@example.com', subject: 'Fix what the bot did' }] });

test('decideLesson: a test draft on a sighting of a job a person corrected waits at once, its ticket left to learned (#696)', () => {
  const add = applied(decide('add', undefined, { text: TEXT, agents: 'builder', kind: 'test', draft: TEST_DRAFT }, input([], { job: corrected() })));
  const l = find(add.save ?? [], 'L1');
  assert.deepEqual(l.promotion, { state: 'waiting', kind: 'test', draft: TEST_DRAFT, issue: null, filedAt: null, check: null, landedAt: null, since: NOW, correction: { job: 'j-1', commits: [{ sha: SHA, files: ['src/lib/format.js'] }] } });
  assert.deepEqual(add.lines, ['Added lesson L1.', "Its test draft comes from a person's correction to job j-1, so it waits for a check now, and the spec check must answer it on every job whose brief carries it."]);
  assert.deepEqual(add.tickets, { kind: 'by-origin', withOrigin: { kind: 'say', lines: ['Ticket filing for lesson(s) waits for learned (job j-1 is waiting to be learned).'] }, withoutOrigin: { kind: 'none' } });
  // lesson seen on an existing lesson seen once: the same, with the sighting line.
  const seen = applied(decide('seen', 'L1', { kind: 'test' }, input([lesson('L1', 1)], { job: corrected() })));
  assert.equal(find(seen.save ?? [], 'L1').seen, 2);
  assert.deepEqual(seen.lines, ["Lesson L1 has now gone wrong 2 times. Its test draft comes from a person's correction to job j-1, so it waits for a check now, and the spec check must answer it on every job whose brief carries it."]);
  // A job already learned files at once.
  assert.equal(applied(decide('seen', 'L1', { kind: 'test' }, input([lesson('L1', 1)], { job: corrected('done') }))).tickets.kind, 'update-and-file');
  // lesson list shows it as any lesson waiting for a check.
  assert.match(applied(decide('list', undefined, {}, input(add.save ?? []))).lines.join('\n'), /^L1  seen=1  \[builder\]  waiting test, not filed\n/);
});

test('decideLesson: below promoteAfter, a test draft without a correction, or another kind on a corrected job, is refused before anything is saved (#696)', () => {
  const notWaiting = { kind: 'refuse', message: 'Lesson L1 is not waiting for a check (seen 2 of 3). Run it without --kind and --draft.' };
  assert.deepEqual(decide('seen', 'L1', { kind: 'test', draft: TEST_DRAFT }, input([lesson('L1', 1)], { job: job('pending') })), notWaiting);
  assert.deepEqual(decide('seen', 'L1', { kind: 'slop-rule' }, input([lesson('L1', 1)], { job: corrected() })), notWaiting);
  // A correction whose only file is a local path or whose hash is not one names nothing: no correction.
  for (const bad of [{ sha: SHA, files: ['C:/Users/someone/repo/src/a.js', '/home/someone/a.js', '~/a.js', '../a.js'] }, { sha: 'not-a-sha', files: ['src/a.js'] }]) {
    assert.deepEqual(decide('seen', 'L1', { kind: 'test' }, input([lesson('L1', 1)], { job: job('pending', { corrections: [bad] }) })), notWaiting, JSON.stringify(bad));
  }
  // lesson draft names no job, so it cannot start a lesson waiting.
  assert.deepEqual(decide('draft', 'L1', { kind: 'test' }, input([lesson('L1', 1)])), { kind: 'throw', message: 'Lesson L1 is not waiting for a check (seen 1 of 3).' });
});

test('decideLesson: a correction test draft keeps its kind, and its ticket is filed by learned with the correction named by commit and path only (#696)', () => {
  const memory = saved(decide('add', undefined, { text: TEXT, agents: 'builder', kind: 'test', draft: TEST_DRAFT }, input([], { job: corrected() })));
  assert.deepEqual(decide('draft', 'L1', { kind: 'gate-check' }, input(memory)), { kind: 'throw', message: "Lesson L1's draft comes from a person's correction to job j-1, so its kind stays test." });
  const filing = decideTicketFiling(memory, { trackerEnabled: true, cfg });
  assert.equal(filing.kind, 'by-origin');
  if (filing.kind !== 'by-origin') return;
  assert.deepEqual(filing.withOrigin.kind === 'file' ? filing.withOrigin.due.map((l) => l.id) : [], ['L1']);
  const t = waitingTicket(find(memory, 'L1'), cfg, (s) => String(s));
  assert.equal(t.title, `Turn lesson L1 into a check (test): ${TEXT.slice(0, 60)}...`);
  assert.ok(t.body.startsWith("A person corrected code that factory job `j-1` merged. A person fixing merged work is evidence enough once, so this lesson's test is filed without waiting for `memory.promoteAfter` (3) sightings"), t.body);
  assert.ok(t.body.includes(`**The correction**\n\n- commit \`${SHA}\` changed \`src/lib/format.js\`\n`), t.body);
  assert.ok(t.body.includes(`**Drafted check (test)**\n\n\`\`\`\n${TEST_DRAFT}\n\`\`\``), t.body);
  // Privacy: the correction's author, email and message never reach the ticket.
  for (const leak of ['Some Person', 'person@example.com', 'Fix what the bot did']) assert.ok(!t.body.includes(leak) && !t.title.includes(leak), leak);
});
