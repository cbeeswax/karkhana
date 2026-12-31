// Tests of the memory area (factory/lib/core/memory/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  BRIEF_ROLES,
  CHECK_KINDS,
  DEFAULT_CONFIG,
  NOTE_ROLES,
  acceptedPlan,
  addLesson,
  archiveLessons,
  changePromotion,
  correctionRef,
  defersLessonTickets,
  editLesson,
  extendLessonSet,
  isArchived,
  lessonCarry,
  lessonSet,
  lessonsToFile,
  lessonsToPromote,
  lessonsToRefresh,
  markSeen,
  mergeConfig,
  promotionOf,
  promotionTicket,
  readLessonSet,
  renderBrief,
  renderBriefs,
  renderLessons,
  retroBatch,
  selectLessons,
  suggestCheckKind,
  unarchiveLesson,
  waitingLessonsFor,
} from '../factory/lib/core.mts';
import {
  DERIVED,
  LF,
  MAX,
  ORDER_CHARTER,
  ORDER_EARLIER,
  ORDER_JOB,
  ORDER_LESSONS,
  P,
  PROMO_NOW,
  REQUIRED_ANCHORS,
  RL,
  RT0,
  SCOPE_BASE,
  at,
  bareJob,
  briefJob,
  briefLesson,
  cfg,
  check,
  crlf,
  edited,
  idsOf,
  j,
  kind,
  md,
  name,
  names,
  notes,
  ok,
  promoLesson,
  reopened,
  throwing,
  ticket,
  withPromoteAfter,
} from './core-shared.mts';
import { untyped } from './untyped.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { CheckKind, Lesson, Promotion } from '../factory/lib/core/memory/index.mts';
import type { Job } from '../factory/lib/core/types.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';

/** Is `x` a whole config, as mergeConfig over a whole config gives one: an object with every key DEFAULT_CONFIG has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** `base` with `over` laid on it by mergeConfig, checked to be a whole config. */
const merged = (base: unknown, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};
/** `x`, checked to be a plain record. */
const rec = (x: unknown): Record<string, unknown> => {
  assert.ok(isPlain(x), 'a record');
  return x;
};
/** `x`, checked to be a string. */
const str = (x: unknown): string => {
  assert.ok(typeof x === 'string', 'a string');
  return x;
};
/** `x`, checked to be a list. */
const listOf = (x: unknown): unknown[] => {
  assert.ok(Array.isArray(x), 'a list');
  return x;
};
/** The lesson at `i` of a fixture list, checked to be there. */
const memAt = <T,>(list: readonly T[], i: number): T => {
  const l = list[i];
  assert.ok(l !== undefined, `entry ${i}`);
  return l;
};
/** One brief of renderBriefs, checked to be there. */
const briefOf = (briefs: Record<string, string>, file: string): string => {
  const text = briefs[file];
  assert.ok(text !== undefined, file);
  return text;
};
/** Is `k` one of the check kinds? */
const isCheckKind = (k: string): k is CheckKind => CHECK_KINDS.some((c) => c === k);


test('memory: lessons are deduplicated, validated and selected by relevance', () => {
  const now = '2026-01-01T00:00:00.000Z';
  let { lessons } = addLesson([], { text: 'Run migrations with npm run db:migrate, never by hand.', agents: ['builder'], surfaces: ['data'], job: 'j1' }, now);
  ({ lessons } = addLesson(lessons, { text: 'Every screen needs an empty state in the spec.', agents: ['spec'], types: ['feature'], surfaces: ['ui'] }, now));
  ({ lessons } = addLesson(lessons, { text: 'Check the changelog before upgrading a dependency.', agents: ['all'] }, now));
  const again = addLesson(lessons, { text: 'run migrations with npm run db:migrate never by hand', job: 'j2' }, now);
  assert.equal(again.duplicate, true);
  assert.equal(again.lessons.length, 3);
  assert.equal(dig(again.lessons[0], 'seen'), 2);
  assert.deepEqual(dig(again.lessons[0], 'jobs'), ['j1', 'j2']);
  assert.throws(() => addLesson(lessons, { text: 'short' }), /full sentence/);
  assert.throws(() => addLesson(lessons, { text: 'A long enough lesson for this test.', agents: ['janitor'] }), /Unknown tag/);

  const ids = (q: { type?: unknown; surfaces?: unknown }) => selectLessons(again.lessons, q).map((l) => l.id);
  assert.deepEqual(ids({ type: 'bug', surfaces: ['data'] }), ['L1', 'L3'], 'most repeated first, irrelevant ones left out');
  assert.deepEqual(ids({ type: 'feature', surfaces: ['ui'] }).sort(), ['L2', 'L3']);
  assert.deepEqual(ids({ type: 'docs', surfaces: ['docs'] }), ['L3']);
  assert.equal(selectLessons(again.lessons, { type: 'feature', surfaces: ['ui', 'data'] }, 1).length, 1);
});

test('editLesson: rewords or retags a lesson and keeps its seen count, jobs and place', () => {
  const now = '2026-02-01T00:00:00.000Z';
  const a = { id: 'L1', text: 'The old wording of this lesson.', agents: ['builder'], types: ['feature'], surfaces: ['logic'], jobs: ['j1', 'j2'], seen: 3, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' };
  const b = { id: 'L2', text: 'Another lesson about something else.', agents: ['all'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: a.createdAt, updatedAt: a.createdAt };
  const list = [a, b];
  const snapshot = structuredClone(list);

  const r = editLesson(list, 'L1', { text: '  Reword   this lesson so it reads well. ' }, now);
  const edited = rec(r.lessons[0]);
  assert.equal(edited.text, 'Reword this lesson so it reads well.');
  for (const key of ['id', 'seen', 'jobs', 'createdAt', 'agents', 'types', 'surfaces'] as const) assert.deepEqual(edited[key], a[key], key);
  assert.equal(edited.updatedAt, now);
  assert.deepEqual(Object.keys(edited), Object.keys(a));
  assert.equal(r.lesson, edited);
  assert.equal(r.lessons[1], b);
  assert.deepEqual(r.lessons.map((l) => dig(l, 'id')), ['L1', 'L2']);
  assert.deepEqual(list, snapshot, 'the input is not mutated');

  assert.deepEqual(editLesson(list, 'L1', { surfaces: [] }, now).lesson, { ...a, surfaces: [], updatedAt: now });
  assert.deepEqual(editLesson(list, 'L1', { agents: ['spec'], types: ['bug'] }, now).lesson, { ...a, agents: ['spec'], types: ['bug'], updatedAt: now });
  assert.deepEqual(editLesson(list, 'L1', { text: 'the OLD wording of this lesson', surfaces: ['ui'] }, now).lesson, { ...a, text: 'the OLD wording of this lesson', surfaces: ['ui'], updatedAt: now }, 'its own text may be re-submitted');
  assert.equal(str(editLesson(list, 'L1', { text: 'x'.repeat(15) }, now).lesson.text).length, 15);
  assert.equal(str(editLesson(list, 'L1', { text: 'x'.repeat(400) }, now).lesson.text).length, 400);
  assert.deepEqual(list, snapshot);
});

test('editLesson: every failure throws in a fixed order and leaves the list alone', () => {
  const a = { id: 'L1', text: 'The old wording of this lesson.', agents: ['builder'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: 't', updatedAt: 't' };
  const b = { id: 'L2', text: 'Another lesson about something else.', agents: ['all'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: 't', updatedAt: 't' };
  const list = [a, b];
  const snapshot = structuredClone(list);
  const nothing = /^Nothing to change: give text, agents, types or surfaces\.$/;
  const lists = /^agents, types and surfaces must be lists\.$/;
  const short = /^A lesson needs a full sentence saying what to do differently\.$/;
  const cases: [string, unknown, RegExp][] = [
    ['L99', { text: 'A perfectly valid lesson text.' }, /^No lesson L99$/],
    ['L1', null, nothing], ['L1', undefined, nothing], ['L1', {}, nothing], ['L1', { text: undefined }, nothing], ['L1', { seen: 9, id: 'L5' }, nothing],
    ['L1', { agents: 'spec' }, lists], ['L1', { types: [1] }, lists],
    ['L1', { agents: null }, lists], ['L1', { types: null }, lists], ['L1', { surfaces: null }, lists],
    ['L1', { text: 'x'.repeat(14) }, short], ['L1', { text: null }, short],
    ['L1', { text: 'x'.repeat(401) }, /^A lesson must be under 400 characters\. Agents read every one that applies\.$/],
    ['L1', { agents: ['nobody'], surfaces: ['moon'] }, /^Unknown tag\(s\): nobody, moon$/],
    ['L1', { agents: [] }, /^A lesson needs at least one agent; use all for everyone\.$/],
    ['L1', { text: 'another lesson, about something else' }, /^That text is already lesson L2\.$/],
    ['L99', {}, /^No lesson L99$/],
    ['L1', { text: 'too short', agents: ['nobody'] }, short],
    ['L1', { text: 'too short', agents: 'spec' }, lists],
    ['L1', { agents: [], types: ['nope'] }, /^Unknown tag\(s\): nope$/],
  ];
  for (const [id, changes, message] of cases) assert.throws(() => editLesson(list, id, changes, 'now'), { message }, JSON.stringify(changes));
  assert.deepEqual(list, snapshot);
  const kept = editLesson(list, 'L1', { types: ['bug'], seen: 9, id: 'L5' }, 'now').lesson;
  assert.deepEqual([kept.id, kept.seen], ['L1', 1], 'keys other than the four are never copied');
});

test('selectLessons: ranks by matched surfaces, then seen, then recency', () => {
  const day = (d: number) => `2026-01-${String(d).padStart(2, '0')}T00:00:00.000Z`;
  const lesson = (id: string, surfaces: string[], seen: number, d = 1, types: string[] = []) => ({ id, text: `Lesson ${id}.`, agents: ['all'], types, surfaces, jobs: [], seen, createdAt: day(1), updatedAt: day(d) });
  const ids = (lessons: readonly unknown[], surfaces: string[], limit?: number) => selectLessons(lessons, { type: 'feature', surfaces }, limit).map((l) => l.id);
  const both = ['logic', 'perf'];

  // AC1: matching more of the job's surfaces beats seen.
  assert.deepEqual(ids([lesson('one', ['logic'], 3), lesson('general', [], 3), lesson('two', both, 1)], both)[0], 'two');
  // AC2: a surface the job lacks earns no rank, in either input order.
  const narrow = lesson('narrow', ['logic'], 2, 1);
  const broad = lesson('broad', both, 1, 9);
  assert.deepEqual(ids([narrow, broad], ['logic'], 1), ['narrow']);
  assert.deepEqual(ids([broad, narrow], ['logic'], 1), ['narrow']);
  // AC3: seen breaks a tie on matched count, whatever the input order and recency.
  const once = lesson('once', ['logic'], 1, 9);
  const twice = lesson('twice', ['logic'], 2, 1);
  assert.deepEqual(ids([once, twice], both), ['twice', 'once']);
  assert.deepEqual(ids([twice, once], both), ['twice', 'once']);
  // AC4: then the newest first; a full tie keeps input order.
  assert.deepEqual(ids([lesson('old', ['logic'], 2, 1), lesson('new', ['logic'], 2, 5)], both), ['new', 'old']);
  assert.deepEqual(ids([lesson('first', ['logic'], 2, 3), lesson('second', [], 2, 3)], both), ['first', 'second']);
  // AC5: a lesson with no surfaces counts as one matched surface.
  assert.deepEqual(ids([lesson('one', ['logic'], 1), lesson('general', [], 5)], both), ['general', 'one']);
  assert.deepEqual(ids([lesson('one', ['logic'], 2, 1), lesson('general', [], 2, 4)], both), ['general', 'one']);
  assert.deepEqual(ids([lesson('one', ['logic'], 2, 4), lesson('general', [], 2, 1)], both), ['one', 'general']);
  assert.deepEqual(ids([lesson('general', [], 9), lesson('two', both, 1)], both), ['two', 'general']);
  // AC6: repeated surfaces on either side count once.
  assert.deepEqual(ids([lesson('doubled', ['logic', 'logic'], 1), lesson('general', [], 2)], ['logic', 'logic']), ['general', 'doubled']);

  // AC7: with zero or one job surface the order is exactly the old one (seen, then recency).
  const mixed = [lesson('a', ['logic'], 1, 6), lesson('b', [], 3, 2), lesson('c', both, 2, 5), lesson('d', ['logic', 'ui'], 3, 4),
    lesson('e', [], 1, 8), lesson('f', ['ui'], 2, 7), lesson('g', ['perf', 'logic', 'data'], 2, 3)];
  const oldOrder = (surfaces: string[]) => mixed.filter((l) => !l.surfaces.length || l.surfaces.some((s) => surfaces.includes(s)))
    .sort((a, b) => b.seen - a.seen || b.updatedAt.localeCompare(a.updatedAt)).map((l) => l.id);
  for (const surfaces of [[], ['logic'], ['ui']] satisfies string[][]) assert.deepEqual(ids(mixed, surfaces), oldOrder(surfaces), surfaces.join() || 'no surfaces');

  // AC8: the filter is unchanged and the limit holds.
  const filtered = [lesson('ui', ['ui'], 9), lesson('bug', [], 9, 1, ['bug']), lesson('tagged', ['logic'], 1), lesson('general', [], 1)];
  assert.deepEqual(ids(filtered, ['logic']), ['tagged', 'general']);
  assert.deepEqual(ids(filtered, []), ['general']);
  const forty = Array.from({ length: 40 }, (_, i) => lesson(`k${i}`, i % 2 ? ['logic'] : [], 2, i + 1));
  assert.equal(ids(forty, ['logic'], 40).length, 40);
  const cut = ids([lesson('lowest', ['logic'], 1, 28), ...forty], ['logic'], 40);
  assert.deepEqual([cut.length, cut.includes('lowest')], [40, false]);
});
const WAITING_RECORD: Promotion = { state: 'waiting', kind: 'spec-done', draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: '2026-01-01T00:00:00.000Z' };
const LANDED_RECORD: Promotion = { ...WAITING_RECORD, state: 'landed', check: 'missingIoTrace in core', landedAt: '2026-02-01T00:00:00.000Z' };

test('promotionOf: a valid record as stored, else waiting from the seen count, and never a throw (AC1)', () => {
  const derivedFrom = [undefined, null, 'x', [], { state: 'landed' }, { ...WAITING_RECORD, issue: 0 }, { ...WAITING_RECORD, issue: 1.5 },
    { ...WAITING_RECORD, issue: '7', filedAt: 'now' }, { ...WAITING_RECORD, draft: 'x'.repeat(19) }, { ...WAITING_RECORD, kind: 'lint' },
    { ...WAITING_RECORD, filedAt: '2026-01-01' }, { ...LANDED_RECORD, check: null }];
  for (const promotion of derivedFrom) assert.deepEqual(promotionOf(untyped(promoLesson, { promotion })), DERIVED, JSON.stringify(promotion));
  const extra = { ...WAITING_RECORD, extra: 1 };
  assert.deepEqual(promotionOf(promoLesson({ promotion: extra })), WAITING_RECORD, 'extra keys are dropped');
  assert.deepEqual(Object.keys(rec(promotionOf(promoLesson({ promotion: extra })))), Object.keys(WAITING_RECORD));
  assert.deepEqual(promotionOf(promoLesson({ promotion: LANDED_RECORD })), LANDED_RECORD);
  assert.deepEqual(promotionOf(promoLesson({ seen: 1, promotion: LANDED_RECORD })), LANDED_RECORD, 'a landed record holds at any seen count');
  const filed: Promotion = { ...WAITING_RECORD, issue: 241, filedAt: PROMO_NOW, draft: 'a draft of twenty or more characters' };
  assert.deepEqual(promotionOf(promoLesson({ promotion: filed })), filed);
  assert.equal(promotionOf(promoLesson({ seen: 2 })), null);
  for (const n of [0, '3', null, 2.5]) {
    assert.equal(promotionOf(promoLesson({ seen: 2 }), untyped(withPromoteAfter, n)), null, `promoteAfter ${n} reads as 3`);
    assert.deepEqual(promotionOf(promoLesson(), untyped(withPromoteAfter, n)), DERIVED, `promoteAfter ${n} reads as 3`);
  }
  assert.deepEqual(promotionOf(promoLesson(), null), DERIVED, 'a null config reads as 3');
  assert.equal(promotionOf(promoLesson({ seen: 4 }), withPromoteAfter(5)), null);
  assert.equal(promotionOf(untyped(promoLesson, { seen: '3' })), null);
  assert.equal(promotionOf(promoLesson({ updatedAt: undefined }))?.since, null);
  for (const bad of [null, undefined, [null], 'L7', 7]) assert.equal(promotionOf(bad), null, String(bad));
});

test('suggestCheckKind: from who the lesson is for (AC2)', () => {
  for (const agents of [['spec'], ['grill'], ['design'], ['builder', 'spec']]) assert.equal(suggestCheckKind({ agents }), 'spec-done', agents.join());
  assert.equal(suggestCheckKind({ agents: ['builder', 'all'] }), 'slop-rule');
  for (const agents of [['all'], ['reviewers'], [], undefined, 'spec', null]) assert.equal(suggestCheckKind({ agents }), 'gate-check', String(agents));
  assert.equal(suggestCheckKind(null), 'gate-check');
  assert.deepEqual(CHECK_KINDS, ['slop-rule', 'spec-done', 'gate-check', 'test']);
});

const FIX_SHA = '0123456789abcdef0123456789abcdef01234567';
const FIX = { job: 'j9', commits: [{ sha: FIX_SHA, files: ['src/a.js'] }] };

test('correctionRef: a job\'s corrections by hash and repository path only, the first five commits and ten files, else null; never throws (#696)', () => {
  const c = (sha: unknown, files: unknown, more: Record<string, unknown> = {}) => ({ sha, at: null, files, lines: 3, focus: 2, ...more });
  assert.deepEqual(correctionRef({ id: 'j9', corrections: [c(FIX_SHA, ['src/a.js'], { author: 'A Person', email: 'a@example.com', subject: 'their words' })] }), FIX);
  // Local paths, parent steps and backslashes are dropped; a commit left with no file, or with no hash, is dropped.
  const local = ['C:/Users/someone/a.js', 'c:\\x\\a.js', '/home/someone/a.js', '~/a.js', '../a.js', 'src/./a.js', 'src//a.js', 'a\nb', ''];
  assert.deepEqual(correctionRef({ id: 'j9', corrections: [c(FIX_SHA, [...local, 'src/b.js']), c('abc1234', local), c('XYZ', ['src/a.js']), c(FIX_SHA.toUpperCase(), ['src/a.js']), 'junk', null] }), { job: 'j9', commits: [{ sha: FIX_SHA, files: ['src/b.js'] }] });
  const many = Array.from({ length: 12 }, (_, i) => `src/f${i}.js`);
  const ref = correctionRef({ id: 'j9', corrections: Array.from({ length: 7 }, () => c('abc1234', many)) });
  assert.deepEqual([ref?.commits.length, ref?.commits[0]?.files], [5, many.slice(0, 10)]);
  for (const bad of [null, undefined, [null], 'j9', {}, { id: 'j9' }, { id: 'j9', corrections: [] }, { id: '', corrections: [c(FIX_SHA, ['src/a.js'])] }, { id: 'j9', corrections: 'x' }]) assert.equal(correctionRef(bad), null, JSON.stringify(bad));
});

test('changePromotion: a test draft with a correction waits below promoteAfter, keeps its kind, and reads back; a bad correction is refused (#696)', () => {
  const below = promoLesson({ id: 'L1', seen: 1 });
  const r = changePromotion([below], 'L1', { draft: { kind: 'test', correction: FIX } }, cfg, PROMO_NOW);
  const waiting: Promotion = { state: 'waiting', kind: 'test', draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: PROMO_NOW, correction: FIX };
  assert.deepEqual(r.lesson.promotion, waiting);
  assert.deepEqual(promotionOf(r.lesson), waiting, 'the record reads back as written');
  assert.deepEqual(lessonsToFile(r.lessons).map((l) => l.id), ['L1'], 'filed without further sightings');
  // On a lesson already waiting, the correction is added and the kind becomes test.
  assert.deepEqual(changePromotion([promoLesson()], 'L7', { draft: { kind: 'test', correction: FIX } }, cfg, PROMO_NOW).lesson.promotion, { ...DERIVED, kind: 'test', correction: FIX });
  // Its kind stays test; its text can change; it can be filed and land like any other.
  assert.throws(() => changePromotion(r.lessons, 'L1', { draft: { kind: 'slop-rule' } }, cfg, PROMO_NOW), (e) => e instanceof Error && e.message === "Lesson L1's draft comes from a person's correction to job j9, so its kind stays test." && 'baseState' in e);
  const texted = changePromotion(r.lessons, 'L1', { draft: { text: 'A test in test/a.test.mts that fails on the old code.' } }, cfg, PROMO_NOW);
  assert.deepEqual(dig(texted.lesson, 'promotion', 'correction'), FIX);
  const filed = changePromotion(r.lessons, 'L1', { filed: { issue: 12 } }, cfg, PROMO_NOW);
  assert.equal(promotionOf(changePromotion(filed.lessons, 'L1', { landed: { check: 'test/a.test.mts covers it' } }, cfg, PROMO_NOW).lesson)?.correction?.job, 'j9');
  // A correction without kind test, or one that names a local path, a bad hash or nothing, is refused; nothing waits.
  const refusal = "Lesson L1's correction must come with --kind test and name a job and its commits by hash and repository path.";
  assert.throws(() => changePromotion([below], 'L1', { draft: { correction: FIX } }, cfg, PROMO_NOW), /A draft change gives kind, text or both\./);
  for (const draft of [{ kind: 'gate-check', correction: FIX }, { kind: 'test', correction: { ...FIX, commits: [{ sha: FIX_SHA, files: ['/home/someone/a.js'] }] } }, { kind: 'test', correction: { ...FIX, commits: [{ sha: 'zz', files: ['src/a.js'] }] } }, { kind: 'test', correction: { job: 'j9', commits: [] } }, { kind: 'test', correction: null }]) {
    assert.throws(() => changePromotion([below], 'L1', { draft }, cfg, PROMO_NOW), (e) => e instanceof Error && e.message === refusal, JSON.stringify(draft));
  }
  // A stored correction on another kind, or a damaged one, makes the record invalid: below promoteAfter nothing waits.
  for (const correction of [FIX, { job: 'j9', commits: [{ sha: FIX_SHA, files: ['C:/x/a.js'] }] }]) {
    assert.equal(promotionOf(promoLesson({ seen: 1, promotion: { ...waiting, kind: correction === FIX ? 'slop-rule' : 'test', correction } })), null);
  }
});

test('changePromotion: each change, the refusals in order, and every record reads back as written (AC3)', () => {
  const below = promoLesson({ id: 'L1', seen: 1 });
  const list = [below, promoLesson()];
  const frozen = JSON.stringify(list);
  const ok = (lessons: unknown, id: string, change: unknown, c: unknown = cfg) => {
    const r = changePromotion(lessons, id, change, c, PROMO_NOW);
    assert.deepEqual(promotionOf(r.lesson, c), r.lesson.promotion, `${id} ${JSON.stringify(change)} round trips`);
    return r;
  };
  const STATE = /not waiting for a check|has landed|already has ticket|nothing to reopen/;
  const refuses = (lessons: unknown, id: string, change: unknown, message: string, c: unknown = cfg) => assert.throws(() => changePromotion(lessons, id, change, c, PROMO_NOW),
    (e) => e instanceof Error && e.message === message && ('baseState' in e && e.baseState === true) === STATE.test(message), `${id} ${JSON.stringify(change)}`);

  const kind = ok(list, 'L7', { draft: { kind: 'gate-check' } });
  assert.deepEqual(kind.lesson.promotion, { ...DERIVED, kind: 'gate-check' });
  assert.equal(kind.lessons[0], below, 'every other lesson is the same object');
  assert.deepEqual([kind.lesson.seen, kind.lesson.jobs, kind.lesson.updatedAt], [3, ['j1'], '2026-01-03T00:00:00.000Z']);
  assert.equal(JSON.stringify(list), frozen, 'the input is not mutated');
  const sep = String.fromCharCode(0x2028);
  const text = ok(list, 'L7', { draft: { text: `  first line of the draft\r\nsecond${sep}line of it  ` } });
  assert.equal(dig(text.lesson, 'promotion', 'draft'), 'first line of the draft\nsecond line of it');
  const both = ok(text.lessons, 'L7', { draft: { kind: 'spec-done', text: 'x'.repeat(1500) } });
  assert.deepEqual([dig(both.lesson, 'promotion', 'kind'), str(dig(both.lesson, 'promotion', 'draft')).length], ['spec-done', 1500]);
  const noTime = ok([promoLesson({ updatedAt: undefined })], 'L7', { draft: { kind: 'gate-check' } });
  assert.equal(dig(noTime.lesson, 'promotion', 'since'), PROMO_NOW, 'a derived record without a time takes now');

  const filed = ok(list, 'L7', { filed: { issue: 241 } });
  assert.deepEqual([dig(filed.lesson, 'promotion', 'issue'), dig(filed.lesson, 'promotion', 'filedAt')], [241, PROMO_NOW]);
  refuses(filed.lessons, 'L7', { filed: { issue: 242 } }, 'Lesson L7 already has ticket #241.');
  for (const issue of [0, 1.5, '7', 'proj-7', null, undefined]) refuses(list, 'L7', { filed: { issue } }, "Lesson L7's ticket must be an issue number of 1 or more or a key such as PROJ-123.");
  assert.equal(promotionOf(changePromotion(list, 'L7', { filed: { issue: 'PROJ-7' } }, cfg, PROMO_NOW).lessons.find((l) => dig(l, 'id') === 'L7'), cfg)?.issue, 'PROJ-7', 'a lesson may file a keyed ticket (#373)');

  const landed = ok(list, 'L1', { landed: { check: '  missingIoTrace\n in   core.mts  ' } });
  assert.deepEqual(landed.lesson.promotion, { state: 'landed', kind: 'slop-rule', draft: null, issue: null, filedAt: null, check: 'missingIoTrace in core.mts', landedAt: PROMO_NOW, since: PROMO_NOW });
  const again = ok(landed.lessons, 'L1', { landed: { check: 'a second check landed here' } });
  assert.deepEqual([dig(again.lesson, 'promotion', 'check'), dig(again.lesson, 'promotion', 'since')], ['a second check landed here', PROMO_NOW]);
  for (const check of ['short', 'x'.repeat(201), null, 7]) refuses(list, 'L7', { landed: { check } }, "Lesson L7's check must be 10 to 200 characters on one line.");

  const filedLanded = ok(filed.lessons, 'L7', { landed: { check: 'missingIoTrace in core' } });
  const reopened = ok(filedLanded.lessons, 'L7', { reopen: true });
  assert.deepEqual(reopened.lesson.promotion, { ...DERIVED, issue: 241, filedAt: PROMO_NOW });
  refuses(list, 'L7', { reopen: true }, 'Lesson L7 is not landed, so there is nothing to reopen.');
  refuses(list, 'L1', { reopen: true }, 'Lesson L1 is not landed, so there is nothing to reopen.');

  const landedMsg = (doing: string) => `Lesson L7's check has landed (missingIoTrace in core); run lesson landed L7 --reopen before ${doing}.`;
  refuses(filedLanded.lessons, 'L7', { draft: { kind: 'gate-check' } }, landedMsg('changing its draft'));
  refuses([promoLesson({ promotion: LANDED_RECORD })], 'L7', { filed: { issue: 3 } }, landedMsg('filing it'));
  refuses(list, 'L1', { draft: { kind: 'gate-check' } }, 'Lesson L1 is not waiting for a check (seen 1 of 3).');
  refuses(list, 'L1', { filed: { issue: 3 } }, 'Lesson L1 is not waiting for a check (seen 1 of 3).');
  refuses(list, 'L7', { draft: { kind: 'gate-check' } }, 'Lesson L7 is not waiting for a check (seen 3 of 5).', withPromoteAfter(5));
  refuses(list, 'L7', { filed: { issue: 3 } }, 'Lesson L7 is not waiting for a check (seen 3 of 5).', withPromoteAfter(5));

  refuses(list, 'L7', { draft: {} }, 'A draft change gives kind, text or both.');
  refuses(list, 'L7', { draft: { kind: undefined, text: undefined } }, 'A draft change gives kind, text or both.');
  for (const k of [null, '', 'lint']) refuses(list, 'L7', { draft: { kind: k } }, "Lesson L7's check kind must be one of slop-rule, spec-done, gate-check, test.");
  for (const t of [null, '', 'x'.repeat(19), `  ${'x'.repeat(19)}  `, 'x'.repeat(1501), 5]) refuses(list, 'L7', { draft: { text: t } }, "Lesson L7's draft must be 20 to 1500 characters.");
  const shape = 'A promotion change is exactly one of draft, filed, landed or reopen.';
  for (const change of [{}, null, [], 'draft', { bogus: 1 }, { reopen: false }, { draft: {}, landed: {} }]) refuses(list, 'L7', change, shape);
  refuses(list, 'L99', { draft: { kind: 'gate-check' } }, 'No lesson L99');
  refuses(null, 'L7', { reopen: true }, 'No lesson L7');

  // Which refusal wins: one pair from each adjacent level.
  refuses([promoLesson({ id: 'L2', seen: 2 })], 'L2', { draft: { kind: 'bogus' } }, "Lesson L2's check kind must be one of slop-rule, spec-done, gate-check, test.");
  refuses([promoLesson({ promotion: LANDED_RECORD })], 'L7', { draft: { text: 'short' } }, "Lesson L7's draft must be 20 to 1500 characters.");
  refuses(list, 'L99', { filed: { issue: 0 } }, 'No lesson L99');
  refuses(list, 'L99', { draft: {}, landed: {} }, shape);
});

test('promotion: sightings and edits keep the record, and the views read it (AC4)', () => {
  const kept: Promotion = { ...WAITING_RECORD, issue: 241, filedAt: PROMO_NOW };
  const list = [promoLesson({ promotion: kept }), promoLesson({ id: 'L8', text: 'Lesson L8 says something else.', seen: 1 })];
  assert.deepEqual(dig(markSeen(list, 'L7', 'j2', PROMO_NOW).lessons[0], 'promotion'), kept);
  assert.deepEqual(editLesson(list, 'L7', { text: 'Lesson L7 reworded in full.' }, PROMO_NOW).lesson.promotion, kept);
  const added = addLesson(list, { text: 'A brand new lesson about something.' }, PROMO_NOW);
  assert.equal(Object.hasOwn(added.lesson, 'promotion'), false);
  assert.equal(Object.hasOwn(rec(addLesson(list, { text: 'Lesson L8 says something else.' }, PROMO_NOW).lessons[1]), 'promotion'), false);

  const derived = promoLesson({ id: 'L9', text: 'Lesson L9 text here.' });
  const landed = promoLesson({ id: 'L10', text: 'Lesson L10 text here.', promotion: LANDED_RECORD });
  const all = [...list, landed, derived];
  assert.deepEqual(lessonsToPromote(all).map((l) => l.id), ['L7', 'L9']);
  assert.deepEqual(lessonsToFile(all).map((l) => l.id), ['L9']);
  for (const bad of [null, undefined, {}, 'x']) assert.deepEqual([lessonsToPromote(bad), lessonsToFile(bad)], [[], []]);
  assert.deepEqual(lessonsToPromote([null, 7, derived]), [derived]);
});

test('waitingLessonsFor: the brief\'s filter, whoever the lesson is for, and never a throw (AC5)', () => {
  const feature = { type: 'feature', surfaces: ['logic'] };
  assert.deepEqual(waitingLessonsFor(feature, [{ id: 'L7', seen: 3 }]).map((l) => l.id), ['L7']);
  assert.deepEqual(waitingLessonsFor({ type: 'feature', surfaces: 'logic' }, [promoLesson({ surfaces: ['logic'] })]), []);
  const many = Array.from({ length: 15 }, (_, i) => promoLesson({ id: `L${i + 1}`, agents: [['builder'], ['reviewers'], ['approver']][i % 3] }));
  assert.equal(waitingLessonsFor(feature, many, { ...cfg, memory: { ...cfg.memory, maxLessonsInBrief: 2 } }).length, 15);
  const tagged = [promoLesson({ id: 'L1', types: ['bug'] }), promoLesson({ id: 'L2', surfaces: ['ui'] }), promoLesson({ id: 'L3', surfaces: ['ui', 'logic'] }), promoLesson({ id: 'L4', seen: 2 })];
  assert.deepEqual(waitingLessonsFor(feature, tagged).map((l) => l.id), ['L3']);
  assert.deepEqual(waitingLessonsFor({ type: 'bug', surfaces: ['ui'] }, tagged).map((l) => l.id), ['L1', 'L2', 'L3']);
  // Bad shapes on the lesson read as empty, so the lesson applies to every job; bad job fields read as none.
  assert.deepEqual(waitingLessonsFor(feature, [untyped(promoLesson, { types: 'bug', surfaces: [7] })]).map((l) => l.id), ['L7']);
  assert.deepEqual(waitingLessonsFor({ type: 7, surfaces: ['logic'] }, [promoLesson({ types: ['bug'] })]).map((l) => l.id), ['L7']);
  assert.deepEqual(waitingLessonsFor('job', [promoLesson({ surfaces: ['logic'] })]), []);
  assert.deepEqual(waitingLessonsFor(null, [promoLesson()]).map((l) => l.id), ['L7']);
  assert.deepEqual(waitingLessonsFor(null, null), []);
  assert.deepEqual(waitingLessonsFor({}, [null]), []);
});

test('promotionTicket: the key, the title cut after blanking, and the whole body (AC6)', () => {
  const tick = (s: number) => '`'.repeat(s);
  const draft = `Use ${tick(3)}js fences${tick(3)} around the rule text here.`;
  const lesson = promoLesson({ agents: ['builder', 'spec'], jobs: ['j1', 'j2'], seen: 4, text: 'Never cut a path before blanking it.', promotion: { ...WAITING_RECORD, kind: 'slop-rule', draft } });
  const t = promotionTicket(lesson);
  assert.ok(t);
  assert.equal(t.key, 'lesson:L7:20260102030405000');
  assert.equal(t.title, 'Turn lesson L7 into a check (slop-rule): Never cut a path before blanking it.');
  assert.equal(t.body, [
    "A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.",
    '',
    '**The lesson** (L7, for builder, spec)',
    '',
    tick(3), 'Never cut a path before blanking it.', tick(3),
    '',
    '**Seen in jobs:** `j1`, `j2`',
    '',
    '**Drafted check (slop-rule)**',
    '',
    tick(4), draft, tick(4),
    '',
    '**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L7 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.',
    '',
    '---',
    'Filed automatically by the software factory from its lessons.',
    'Factory-Source: lesson:L7:20260102030405000',
  ].join('\n'));

  const templates = {
    'slop-rule': 'Add a `slop.rules` entry to `factory/factory.config.json` (`name`, `pattern`, optional `paths`, `message`, `severity`) whose pattern, within the subset `docs/configuration.md` lists under "Project slop rules", matches the added lines this lesson warns about. Use `flag` when it can also match correct code.',
    'spec-done': 'Add a reader in `factory/lib/core.mts`, called by `spec-done` beside `missingIoTrace`, that refuses a spec repeating this mistake, with a test in the `test/core-spec-*.test.mts` file of its rule and a case in `bench/cases/`.',
    'gate-check': 'Add a check the gate runs that fails a build repeating this mistake: a `checks` entry in `factory/factory.config.json`, or a `scanDiff` rule in `factory/lib/core.mts` with a test.',
    test: 'Add a test, in the project\'s own test style and beside the tests of the code it covers, that fails on the code as the factory shipped it and passes once the mistake is fixed: name its file, its name, its input and the expected result.',
  };
  for (const [kind, template] of Object.entries(templates)) {
    assert.ok(isCheckKind(kind), kind);
    assert.ok(promotionTicket(promoLesson({ promotion: { ...WAITING_RECORD, kind } }))?.body.includes(`**Drafted check (${kind})**\n\n${template}\n\n**Done when**`), kind);
  }

  const bare = promotionTicket({ id: 'L7', seen: 3 });
  assert.ok(bare);
  assert.equal(bare.key, 'lesson:L7:0');
  assert.equal(bare.title, 'Turn lesson L7 into a check (gate-check): ');
  assert.ok(bare.body.includes('**The lesson** (L7, for everyone)') && bare.body.includes('**Seen in jobs:** none recorded'));
  assert.equal(promotionTicket({ id: 'L7', seen: 3, createdAt: 'no digits', jobs: 'j1', agents: [1], text: 5 })?.key, 'lesson:L7:0');
  for (const bad of [null, undefined, [null], promoLesson({ seen: 2 }), promoLesson({ promotion: LANDED_RECORD })]) assert.equal(promotionTicket(bad), null);

  // Blanked before the cut, counted from 1: the root straddles code point 60.
  const straddle = { id: 'L7', seen: 3, text: `${'a'.repeat(57)}/home/u/notes and more words here` };
  const blank = (s: string) => s.replaceAll('/home/u', '<root>');
  assert.equal(promotionTicket(straddle, cfg, blank)?.title, `Turn lesson L7 into a check (gate-check): ${'a'.repeat(57)}<ro...`);
  assert.ok(promotionTicket(straddle, cfg, blank)?.body.includes(`${'a'.repeat(57)}<root>/notes and more words here`));
  for (const odd of ['not a function', () => 7, () => null]) assert.equal(promotionTicket(straddle, cfg, odd)?.title, `Turn lesson L7 into a check (gate-check): ${'a'.repeat(57)}/ho...`);
  const emoji = String.fromCodePoint(0x1F600);
  const title = promotionTicket({ id: 'L7', seen: 3, text: `${'b'.repeat(59)}${emoji}tail` })?.title;
  assert.ok(title?.endsWith(`${'b'.repeat(59)}${emoji}...`), title);
  assert.equal(title?.isWellFormed(), true, 'no lone surrogate');
  assert.equal(promotionTicket({ id: 'L7', seen: 3, text: 'c'.repeat(60) })?.title.endsWith('c'.repeat(60)), true, 'exactly 60 code points get no ...');
});

test('renderLessons: waiting lessons with their drafted tickets, then the checks that landed (AC8)', () => {
  const waiting = promoLesson();
  const filed = promoLesson({ id: 'L8', text: 'Lesson L8 text.', promotion: { ...WAITING_RECORD, issue: 241, filedAt: PROMO_NOW } });
  const landed = promoLesson({ id: 'L14', text: 'Lesson L14 text.', promotion: LANDED_RECORD });
  const quiet = promoLesson({ id: 'L2', text: 'Lesson L2 text.', seen: 1 });
  const md = renderLessons([quiet, waiting, filed, landed], cfg);
  const ticket = (l: unknown) => promotionTicket(l, cfg);
  const expected = [
    '## Waiting for a check', '',
    `### ${ticket(waiting)?.title}`, '', 'Ticket: not filed yet', '', ticket(waiting)?.body, '',
    `### ${ticket(filed)?.title}`, '', 'Ticket: #241', '', ticket(filed)?.body, '',
    '## Checks that landed', '', '- [L14] missingIoTrace in core (landed 2026-02-01)', '',
    '## All lessons', '',
  ].join('\n');
  assert.ok(md.includes(`not by hand.\n\n${expected}`), md);
  assert.doesNotMatch(md, /Keeps happening/);
  const none = renderLessons([quiet], cfg);
  assert.doesNotMatch(none, /## Waiting for a check|## Checks that landed/);
  assert.match(renderLessons([landed], cfg), /not by hand\.\n\n## Checks that landed\n/);
});

// Fixtures for retroBatch's boundary probes (#268 spec), scoped so P and D do not clash with other fixtures.
{
  const P = (id: string) => ({ id, learn: 'pending' });
  const D = (id: string) => ({ id, learn: 'done' });
  const cfgOf = (size: unknown) => ({ ...DEFAULT_CONFIG, memory: { ...DEFAULT_CONFIG.memory, retroBatch: size } });
  const names = (count: number) => Array.from({ length: count }, (_, i) => `j${i + 1}`);
  const batchOf = (ids: string[], pending: number, size: number, cap: number, due: boolean) => ({ ids, pending, size, cap, due });

  test('retroBatch: memory.retroBatch defaults to 10 in core and in the shipped config (#268 AC1)', () => {
    assert.deepEqual(DEFAULT_CONFIG.memory, { maxLessonsInBrief: 12, promoteAfter: 3, sampleCleanJobs: 0.1, retroBatch: 10, retireAfterJobs: 30 });
    const shipped = readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8');
    assert.deepEqual(Object.keys(JSON.parse(shipped).memory).slice(-2), ['sampleCleanJobs', 'retroBatch']);
    assert.equal(JSON.parse(shipped).memory.retroBatch, 10);
  });

  test('retroBatch: every boundary probe row holds (#268 AC2)', () => {
    const rows: [() => unknown, unknown][] = [
      [() => retroBatch(undefined, cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch(null, cfgOf(1)), batchOf([], 0, 1, 15, false)],
      [() => retroBatch([[P('a'), P('b')], [P('c')]], cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch({ a: P('a') }, cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch('a', cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch([D('a'), D('b')], cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch([P('a'), P('a'), P('b')], cfgOf(10), true), batchOf(['a', 'b'], 2, 10, 15, true)],
      [() => retroBatch([null, 'a', [P('b')], P('c')], cfgOf(1)), batchOf(['c'], 1, 1, 15, true)],
      [() => retroBatch([{ learn: 'pending' }, { id: '', learn: 'pending' }, { id: 7, learn: 'pending' }], cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch([null], null, null), batchOf([], 0, 10, 15, false)],
      [() => retroBatch([{ id: 'a', get learn() { throw new Error('x'); } }, P('b')], cfgOf(1)), batchOf([], 0, 1, 15, false)],
      [() => retroBatch([P('12-fix-login'), P('L3-batch-job-3')], cfgOf(2)), batchOf(['12-fix-login', 'L3-batch-job-3'], 2, 2, 15, true)],
      [() => retroBatch([P('constructor'), P('__proto__')], cfgOf(2)), batchOf(['constructor', '__proto__'], 2, 2, 15, true)],
      [() => retroBatch([{ id: 'a', learn: 'Pending' }, { id: 'b', learn: ' pending' }, { id: 'c', learn: 'none' }, { id: 'd' }], cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch([{ id: 'a', learn: 'pending', mistakes: [] }], cfgOf(1)), batchOf(['a'], 1, 1, 15, true)],
      [() => retroBatch([], cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch(names(1000).map(P), cfgOf(10)), batchOf(names(15), 1000, 10, 15, true)],
      [() => retroBatch(names(9).map(P), cfgOf(0)), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), cfgOf('1')), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), cfgOf(2.5)), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), cfgOf(-1)), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), { memory: null }), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), { retroBatch: 1 }), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch([P('a')], cfgOf(1)), batchOf(['a'], 1, 1, 15, true)],
      [() => retroBatch(names(25).map(P), cfgOf(20)), batchOf(names(20), 25, 20, 20, true)],
      [() => retroBatch(names(3).map(P), cfgOf(MAX)), batchOf(names(3), 3, MAX, MAX, false)],
      [() => retroBatch(names(3).map(P), cfgOf(MAX), true), batchOf(names(3), 3, MAX, MAX, true)],
      [() => retroBatch(names(9).map(P), cfgOf(2 ** 53)), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), { ...DEFAULT_CONFIG, memory: { promoteAfter: 3 } }), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), JSON.parse('{"memory":{"retroBatch":1,"retroBatch":10}}')), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(9).map(P), { memory: { retrobatch: 1 } }), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(3).map(P), cfgOf(10)), batchOf(names(3), 3, 10, 15, false)],
      [() => untyped(retroBatch, names(3).map(P), cfgOf(10), false, true), batchOf(names(3), 3, 10, 15, false)],
      [() => retroBatch(names(3).map(P), cfgOf(10), 'true'), batchOf(names(3), 3, 10, 15, false)],
      [() => retroBatch(names(3).map(P), cfgOf(10), 1), batchOf(names(3), 3, 10, 15, false)],
      [() => retroBatch(names(3).map(P), cfgOf(10), true), batchOf(names(3), 3, 10, 15, true)],
      [() => retroBatch([P('a'), D('b')], cfgOf(10), true), batchOf(['a'], 1, 10, 15, true)],
      [() => retroBatch(names(16).map(P), cfgOf(1), true), batchOf(names(15), 16, 1, 15, true)],
      [() => retroBatch(names(10).map(P), cfgOf(10)), batchOf(names(10), 10, 10, 15, true)],
      [() => retroBatch([...names(9).map(P), D('x')], cfgOf(10)), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(15).map(P), cfgOf(10)), batchOf(names(15), 15, 10, 15, true)],
      [() => retroBatch(names(16).map(P), cfgOf(10)), batchOf(names(15), 16, 10, 15, true)],
      [() => retroBatch(names(16).map(P), cfgOf(15)), batchOf(names(15), 16, 15, 15, true)],
      [() => retroBatch(names(17).map(P), cfgOf(16)), batchOf(names(16), 17, 16, 16, true)],
      [() => retroBatch([{ id: 'b', learn: 'pending', createdAt: '2026-02-01' }, { id: 'a', learn: 'pending', createdAt: '2026-01-01' }], cfgOf(2)), batchOf(['b', 'a'], 2, 2, 15, true)],
      [() => retroBatch([D('a'), P('a')], cfgOf(1)), batchOf(['a'], 1, 1, 15, true)],
      [() => retroBatch(new Array(3), cfgOf(1), true), batchOf([], 0, 1, 15, false)],
      [() => retroBatch(names(2).map(P), { memory: { retroBatch: 2n } }), batchOf(['j1', 'j2'], 2, 10, 15, false)],
      [() => retroBatch(names(9).map(P), cfgOf(true)), batchOf(names(9), 9, 10, 15, false)],
      [() => retroBatch(names(3).map(P), Object.assign(Object.create(null), { memory: { retroBatch: 3 } })), batchOf(names(3), 3, 3, 15, true)],
      [() => retroBatch(names(9).map(P), cfgOf(10), true), batchOf(names(9), 9, 10, 15, true)],
    ];
    for (const [run, want] of rows) assert.deepEqual(run(), want, run.toString());
    assert.deepEqual(untyped(retroBatch), batchOf([], 0, 10, 15, false));
    assert.deepEqual(retroBatch(names(3).map(P), { get memory() { throw new Error('x'); } }, true), batchOf(names(3), 3, 10, 15, true));
    assert.deepEqual(retroBatch({ get length() { throw new Error('x'); } }, cfgOf(1), true), batchOf([], 0, 1, 15, false));
    assert.match(retroBatch.toString(), /^function retroBatch\(jobs\s*, cfg\s*= DEFAULT_CONFIG, force\s*= false\)\s*\{/);
  });

  test('retroBatch: a sampled clean job counts toward the batch (#268 AC3)', () => {
    const jobs = [...names(9).map((id) => ({ ...P(id), mistakes: [{ stage: 'gate' }] })), { id: 'clean', learn: 'pending', mistakes: [] }];
    // Counting only jobs with mistakes or sloppy work would give 9 pending and due: false.
    assert.deepEqual(retroBatch(jobs, cfgOf(10)), batchOf([...names(9), 'clean'], 10, 10, 15, true));
  });

  test('retroBatch: the batch is capped at the larger of the size and 15 (#268 AC24)', () => {
    // With no cap, ids would hold all 16.
    assert.deepEqual(retroBatch(names(16).map(P), cfgOf(10)), batchOf(names(15), 16, 10, 15, true));
    // A fixed cap of 15 would give 15 ids.
    assert.deepEqual(retroBatch(names(25).map(P), cfgOf(20)), batchOf(names(20), 25, 20, 20, true));
    // A forced batch at size 1 is capped the same way; with no cap it would hold 16.
    const forced = retroBatch(names(16).map(P), cfgOf(1), true);
    assert.deepEqual([forced.ids, forced.cap], [names(15), 15]);
  });

  test('defersLessonTickets: only a plain object whose learn is exactly pending (#268 AC4)', () => {
    assert.equal(defersLessonTickets({ learn: 'pending' }), true);
    assert.equal(defersLessonTickets(Object.assign(Object.create(null), { learn: 'pending' })), true);
    for (const job of [{ learn: 'done' }, { learn: 'none' }, { learn: 'Pending' }, {}, null, undefined, [null], [{ learn: 'pending' }], 'pending']) {
      assert.equal(defersLessonTickets(job), false, JSON.stringify(job));
    }
    assert.equal(defersLessonTickets({ get learn() { throw new Error('x'); } }), false);
    assert.equal(untyped(defersLessonTickets), false);
  });

  test('lessonsToRefresh: waiting, filed lessons sighted in the given jobs (#268 AC5)', () => {
    const filed = (issue: number): Promotion => ({ ...WAITING_RECORD, issue, filedAt: PROMO_NOW });
    const L1 = promoLesson({ id: 'L1', promotion: filed(7), jobs: ['a'] });
    const L2 = promoLesson({ id: 'L2', promotion: WAITING_RECORD, jobs: ['a'] });
    const L3 = promoLesson({ id: 'L3', promotion: { ...LANDED_RECORD, issue: 8, filedAt: PROMO_NOW }, jobs: ['a'] });
    const L4 = promoLesson({ id: 'L4', promotion: filed(9), jobs: ['b'] });
    const { jobs: _jobs, ...L5 } = promoLesson({ id: 'L5', promotion: filed(10) });
    const L6 = promoLesson({ id: 'L6', promotion: filed(11), jobs: ['c', 'a'] });
    const lessons = [L1, L2, L3, L4, L5, L6];
    const ids = (jobIds: unknown) => lessonsToRefresh(lessons, jobIds, cfg).map((l) => l.id);
    // L1 had no draft change in the batch: the old rule (edit a ticket only after a draft change) would edit nothing.
    assert.deepEqual(ids(['a']), ['L1', 'L6']);
    assert.deepEqual(ids(['a', 'b']), ['L1', 'L4', 'L6']);
    assert.deepEqual(ids([]), []);
    for (const [l, j] of [[null, ['a']], [lessons, null], ['x', ['a']], [lessons, 'a'], [[null], ['a']], [null, null]]) {
      assert.deepEqual(lessonsToRefresh(l, j), [], JSON.stringify([l, j]));
    }
    assert.deepEqual(lessonsToRefresh([L1], [null, 7, 'a']).map((l) => l.id), ['L1']);
    assert.deepEqual(lessonsToRefresh([L1, { ...L6, jobs: 'a' }], ['a']).map((l) => l.id), ['L1']);
    assert.match(lessonsToRefresh.toString(), /^function lessonsToRefresh\(lessons\s*, jobIds\s*, cfg\s*= DEFAULT_CONFIG\)\s*\{/);
  });

  test('retroBatch: is a rule anchor, right after promotionOf (#268 AC6)', () => {
    const { anchors } = DEFAULT_CONFIG.probes;
    assert.equal(anchors.filter((a) => a === 'retroBatch').length, 1);
    assert.equal(anchors[anchors.indexOf('promotionOf') + 1], 'retroBatch');
    assert.equal(anchors[anchors.indexOf('retroBatch') + 1], 'waitingLessonsFor');
    assert.equal(REQUIRED_ANCHORS[REQUIRED_ANCHORS.indexOf('promotionOf') + 1], 'retroBatch');
  });
}

// ------------------------------------------------ lesson sets (#280): a job's lessons are fixed when it is planned

// In a block: the fixtures' names (MEM, LF, hash) are taken at the top level of this file.
{
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-02-01T00:00:00.000Z';
const T2 = '2026-03-01T00:00:00.000Z';
const LF = String.fromCharCode(10);
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const setText = (lessons: readonly unknown[]) => JSON.stringify({ version: 1, lessons }, null, 2) + LF;
const FACTS = { type: 'feature', surfaces: ['logic'] };
const MEM: Lesson[] = [
  { id: 'L1', text: 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.', agents: ['builder'], types: [], surfaces: ['logic'], jobs: ['1-a'], seen: 1, createdAt: T0, updatedAt: T0 },
  { id: 'L2', text: 'An empty list returns null, never undefined, and the spec says so.', agents: ['spec'], types: [], surfaces: ['logic'], jobs: ['1-a', '2-b'], seen: 3, createdAt: T0, updatedAt: T1 },
  { id: 'L3', text: 'Personal data never reaches a log line, not even an email address.', agents: ['all'], types: [], surfaces: ['pii'], jobs: [], seen: 1, createdAt: T0, updatedAt: T0 },
  { id: 'L4', text: 'A bug fix starts with a failing test that reproduces the report.', agents: ['reviewers'], types: ['bug'], surfaces: [], jobs: [], seen: 2, createdAt: T0, updatedAt: T0 },
  { id: 'L5', text: 'Every gh call passes its arguments as an array, never one string.', agents: ['all'], types: [], surfaces: [], jobs: ['3-c'], seen: 4, createdAt: T0, updatedAt: T1,
    promotion: { state: 'landed', kind: 'slop-rule', draft: null, issue: 12, filedAt: T1, check: 'slop rule gh-string in factory.config.json', landedAt: T1, since: T1 } },
  { id: 'L6', text: 'Run the whole suite before handing back, not only one file of it.', agents: ['builder', 'spec'], types: ['feature'], surfaces: [], jobs: [], seen: 2, createdAt: T0, updatedAt: T1 },
];
const L1R = { id: 'L1', text: memAt(MEM, 0).text, agents: ['builder'], types: [], surfaces: ['logic'], seen: 1, createdAt: T0, updatedAt: T0 };
const L2R = { id: 'L2', text: memAt(MEM, 1).text, agents: ['spec'], types: [], surfaces: ['logic'], seen: 3, createdAt: T0, updatedAt: T1,
  promotion: { state: 'waiting', kind: 'spec-done', draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: T1 } };
const L3R = { id: 'L3', text: memAt(MEM, 2).text, agents: ['all'], types: [], surfaces: ['pii'], seen: 1, createdAt: T0, updatedAt: T0 };
const L5R = { id: 'L5', text: memAt(MEM, 4).text, agents: ['all'], types: [], surfaces: [], seen: 4, createdAt: T0, updatedAt: T1, promotion: memAt(MEM, 4).promotion };
const L6R = { id: 'L6', text: memAt(MEM, 5).text, agents: ['builder', 'spec'], types: ['feature'], surfaces: [], seen: 2, createdAt: T0, updatedAt: T1 };
const SET1 = setText([L1R, L2R, L5R, L6R]);
const REC1 = { at: T1, count: 4, sha256: hash(SET1) };
const EMPTY = { text: setText([]), sha256: hash(setText([])), count: 0 };
const BJ = { id: 'J1', title: 'Freeze briefs', ...acceptedPlan({ type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'] }, DEFAULT_CONFIG).fields };
const CAP1 = merged(DEFAULT_CONFIG, { memory: { maxLessonsInBrief: 1 } });
const CFG2 = merged(DEFAULT_CONFIG, { memory: { promoteAfter: 2 } });
// The memory after other jobs ran lesson edit and seen on L1, lesson landed on L2, and lesson add (L7).
const MEM2: Lesson[] = [
  { ...memAt(MEM, 0), text: 'Format every date with formatDate from src/lib/format.js and never write a second formatter.', seen: 3, updatedAt: T2 },
  { ...memAt(MEM, 1), seen: 4, updatedAt: T2, promotion: { state: 'landed', kind: 'spec-done', draft: null, issue: null, filedAt: null, check: 'a spec-done reader in factory/lib/core.mts', landedAt: T2, since: T2 } },
  memAt(MEM, 2), memAt(MEM, 3), memAt(MEM, 4), memAt(MEM, 5),
  { id: 'L7', text: 'Every host call goes through ghTry so a host failure stops no command.', agents: ['builder'], types: [], surfaces: ['logic'], jobs: ['4-d'], seen: 1, createdAt: T2, updatedAt: T2 },
];
const L7R = { id: 'L7', text: memAt(MEM2, 6).text, agents: ['builder'], types: [], surfaces: ['logic'], seen: 1, createdAt: T2, updatedAt: T2 };
// A lesson missing an optional field: no updatedAt.
const MEM3: Omit<Lesson, 'updatedAt'>[] = [...MEM, { id: 'L8', text: 'A spec names the command that runs every test, not one file of them.', agents: ['spec'], types: [], surfaces: [], jobs: [], seen: 2, createdAt: T0 }];
const idsOf = (result: { text: string }) => listOf(dig(JSON.parse(result.text), 'lessons')).map((l) => dig(l, 'id'));
const readsBack = (result: { text: string; count: number; sha256: string }) => readLessonSet(result.text, { at: T2, count: result.count, sha256: result.sha256 }).ok;

test('lessonSet: every lesson that applies, in memory order, jobs dropped and promotion resolved (#280 AC1)', () => {
  assert.deepEqual(lessonSet(MEM, FACTS), { text: SET1, sha256: hash(SET1), count: 4 });
  assert.equal(readsBack(lessonSet(MEM, FACTS)), true);
});

/** The lessons of a lesson set readLessonSet reads, checked to be readable. */
const frozenLessons = (text: unknown, recorded: unknown): unknown[] => {
  const r = readLessonSet(text, recorded);
  assert.ok(r.ok, 'the lesson set reads');
  return r.lessons;
};
test('lessonSet: the first brief after a freeze is byte-identical to the live one, at any cap (#280 AC2)', () => {
  const frozen = frozenLessons(SET1, REC1);
  for (const c of [DEFAULT_CONFIG, CAP1]) assert.deepEqual(renderBriefs(BJ, frozen, c, ['PRODUCT.md']), renderBriefs(BJ, MEM, c, ['PRODUCT.md']));
});

test('lessonSet: other jobs\' lesson commands change the live reading, not the frozen one (#280 AC3)', () => {
  const frozen = frozenLessons(SET1, REC1);
  assert.deepEqual(waitingLessonsFor(BJ, frozen).map((l) => l.id), ['L2']);
  assert.deepEqual(waitingLessonsFor(BJ, MEM2).map((l) => l.id), ['L1']);
  assert.ok(briefOf(renderBriefs(BJ, MEM2), 'brief-builder.md').includes(memAt(MEM2, 6).text));
  assert.ok(!briefOf(renderBriefs(BJ, frozen), 'brief-builder.md').includes(memAt(MEM2, 6).text));
  for (const c of [DEFAULT_CONFIG, CAP1]) assert.deepEqual(renderBriefs(BJ, frozen, c, ['PRODUCT.md']), renderBriefs(BJ, MEM, c, ['PRODUCT.md']));
});

test('lessonSet: damaged input, repeated ids and facts that are not a job (#280 AC4, AC9)', () => {
  assert.deepEqual(lessonSet(null, null), EMPTY);
  assert.deepEqual(lessonSet([null], [null]), EMPTY);
  assert.deepEqual(lessonSet('x', FACTS), EMPTY);
  assert.deepEqual(untyped(lessonSet, undefined), EMPTY);
  assert.deepEqual(untyped(lessonSet), EMPTY);
  const junk = lessonSet([null, 7, 'L1', [memAt(MEM, 0)], { text: 'no id' }, { id: 9 }, memAt(MEM, 0), { ...memAt(MEM, 0), text: 'second L1' }], FACTS);
  assert.equal(junk.count, 1);
  assert.equal(junk.text, setText([L1R]));
  assert.deepEqual(idsOf(lessonSet(MEM, null)), ['L4', 'L5', 'L6']);
  assert.deepEqual(idsOf(lessonSet(MEM, { type: 'feature', surfaces: 'logic' })), ['L5', 'L6']);
  assert.deepEqual(lessonSet(MEM, FACTS, null), lessonSet(MEM, FACTS));
  // The id filter runs before appliesTo: the first L1 is kept and fails appliesTo, the second is a repeat.
  assert.deepEqual(lessonSet([{ ...memAt(MEM, 0), surfaces: ['pii'] }, memAt(MEM, 0)], FACTS), EMPTY);
  // Ids are kept in a Set, so an id an object inherits is not already seen.
  assert.deepEqual(idsOf(lessonSet([{ ...memAt(MEM, 5), id: '__proto__' }, { ...memAt(MEM, 5), id: 'constructor' }], FACTS)), ['__proto__', 'constructor']);
  for (const result of [lessonSet(MEM, FACTS), junk, lessonSet(MEM, null), lessonSet(null, null)]) assert.equal(readsBack(result), true);
});

test('lessonSet: a round trip keeps the promotion the caller\'s cfg gave (#280 AC5)', () => {
  const s = lessonSet(MEM3, FACTS, CFG2);
  const r = readLessonSet(s.text, { at: T2, count: s.count, sha256: s.sha256 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.lessons, JSON.parse(s.text).lessons);
  assert.ok(r.lessons.some((l) => dig(l, 'id') === 'L8'));
  for (const record of r.lessons) assert.deepEqual(promotionOf(record, CFG2), promotionOf(MEM3.find((l) => l.id === dig(record, 'id')), CFG2), String(dig(record, 'id')));
  assert.deepEqual(waitingLessonsFor(BJ, r.lessons, CFG2).map((l) => l.id), ['L2', 'L6', 'L8']);
  assert.deepEqual(waitingLessonsFor(BJ, MEM3, CFG2).map((l) => l.id), ['L2', 'L6', 'L8']);
});

test('extendLessonSet: frozen records stay as they are, new lessons for the facts follow in memory order (#280 AC6, AC8, AC9)', () => {
  const R1S = frozenLessons(SET1, REC1);
  const grown = setText([L1R, L2R, L5R, L6R, L3R, L7R]);
  const wide = extendLessonSet(R1S, MEM2, { type: 'feature', surfaces: ['logic', 'pii'] });
  assert.deepEqual(wide, { text: grown, sha256: hash(grown), count: 6, added: ['L3', 'L7'] });
  assert.deepEqual(extendLessonSet(R1S, MEM2, FACTS).added, ['L7']);
  const same = extendLessonSet(R1S, MEM, FACTS);
  assert.equal(same.text, SET1);
  assert.deepEqual(same.added, []);
  assert.deepEqual(extendLessonSet(null, null, null), { ...EMPTY, added: [] });
  assert.deepEqual(extendLessonSet([null], [null], [null]), { ...EMPTY, added: [] });
  assert.deepEqual(untyped(extendLessonSet), { ...EMPTY, added: [] });
  assert.equal(extendLessonSet([L1R, null, { ...L1R, seen: 9 }], [], FACTS).text, setText([L1R]));
  const twice = extendLessonSet(R1S, [memAt(MEM2, 6), { ...memAt(MEM2, 6), text: 'second L7' }], FACTS);
  assert.equal(twice.text, setText([L1R, L2R, L5R, L6R, L7R]));
  assert.equal(twice.count, 5);
  assert.deepEqual(twice.added, ['L7']);
  for (const result of [wide, same, twice, extendLessonSet(R1S, MEM2, FACTS), extendLessonSet(null, null, null)]) assert.equal(readsBack(result), true);
});

const SET_REASONS = {
  record: 'job.json\'s lessonSet is not the record job.mjs writes',
  missing: 'the file is missing or cannot be read',
  digest: 'its bytes do not match the sha256 job.json recorded',
  format: 'it is not a lesson set as job.mjs writes one',
};
const refused = (problem: keyof typeof SET_REASONS) => ({ ok: false, problem, reason: SET_REASONS[problem] });

test('readLessonSet: reads what lessonSet writes and refuses the rest, first refusal winning (#280 AC7, AC9)', () => {
  assert.deepEqual(readLessonSet(SET1, REC1), { ok: true, lessons: JSON.parse(SET1).lessons });
  assert.deepEqual(readLessonSet(null, null), refused('record'));
  assert.deepEqual(readLessonSet([null], [null]), refused('record'));
  assert.deepEqual(readLessonSet(7, null), refused('record'));
  assert.deepEqual(untyped(readLessonSet), refused('record'));
  assert.deepEqual(readLessonSet(null, REC1), refused('missing'));
  assert.deepEqual(readLessonSet(SET1.replace('"seen": 1', '"seen": 2'), { ...REC1, count: 3 }), refused('digest'));
  assert.deepEqual(readLessonSet(SET1, { ...REC1, count: 3 }), refused('format'));
});

test('readLessonSet: boundary probes (#280)', () => {
  const rec = (text: string) => ({ at: T1, count: listOf(dig(JSON.parse(text), 'lessons')).length, sha256: hash(text) });
  const withCount = (text: string, count: unknown) => ({ at: T1, count, sha256: hash(text) });
  const stray = JSON.stringify({ version: 1, lessons: [L1R], note: 'x' }, null, 2) + LF;
  const wrapped = '[' + SET1 + ']';
  const version = (v: unknown) => JSON.stringify({ version: v, lessons: [] });
  const dupKey = '{"version":1,"lessons":[{"id":"L1","id":"L2"}]}';
  const crlf = SET1.split(LF).join(String.fromCharCode(13) + LF);
  const rows: [string, string | null, unknown, 'pass' | keyof typeof SET_REASONS][] = [
    ['S1 missing', null, REC1, 'missing'],
    ['S1 missing: empty', '', withCount('', 0), 'format'],
    ['S1 twice', SET1 + SET1, withCount(SET1 + SET1, 4), 'format'],
    ['S1 stray key', stray, rec(stray), 'pass'],
    ['S1 stray wrapper', wrapped, withCount(wrapped, 4), 'format'],
    ['version string', version('1'), withCount(version('1'), 0), 'format'],
    ['version=0', version(0), withCount(version(0), 0), 'format'],
    ['version=max', version(1), withCount(version(1), 0), 'pass'],
    ['version=max+1', version(2), withCount(version(2), 0), 'format'],
    ['records any', setText([L1R, L2R]), rec(setText([L1R, L2R])), 'pass'],
    ['records object', JSON.stringify({ version: 1, lessons: {} }), withCount(JSON.stringify({ version: 1, lessons: {} }), 0), 'format'],
    ['S3 missing', setText([{ text: 'x' }]), withCount(setText([{ text: 'x' }]), 1), 'format'],
    ['S3 twice', dupKey, withCount(dupKey, 1), 'pass'],
    ['S3 stray null', setText([null]), withCount(setText([null]), 1), 'format'],
    ['S3 stray key', setText([{ id: 'L1', extra: 1 }]), rec(setText([{ id: 'L1', extra: 1 }])), 'pass'],
    ['id any', setText([{ id: 'Lx-9' }]), rec(setText([{ id: 'Lx-9' }])), 'pass'],
    ['id number', setText([{ id: 7 }]), withCount(setText([{ id: 7 }]), 1), 'format'],
    ['id distinct', setText([{ id: 'L1' }, { id: 'L2' }]), rec(setText([{ id: 'L1' }, { id: 'L2' }])), 'pass'],
    ['id repeated', setText([{ id: 'L1' }, { id: 'L1' }]), withCount(setText([{ id: 'L1' }, { id: 'L1' }]), 2), 'format'],
    ['S2 missing: null', SET1, null, 'record'],
    ['S2 missing: undefined', SET1, undefined, 'record'],
    ['S2 twice', SET1, [REC1, REC1], 'record'],
    ['S2 stray', SET1, { ...REC1, note: 1 }, 'pass'],
    ['at any', SET1, { count: 4, sha256: REC1.sha256 }, 'pass'],
    ['count=0', setText([]), withCount(setText([]), 0), 'pass'],
    ['count=max', SET1, { ...REC1, count: Number.MAX_SAFE_INTEGER }, 'format'],
    ['count=max+1', SET1, { ...REC1, count: Number.MAX_SAFE_INTEGER + 1 }, 'record'],
    ['count fraction', SET1, { ...REC1, count: 1.5 }, 'record'],
    ['count negative', SET1, { ...REC1, count: -1 }, 'record'],
    ['count string', SET1, { ...REC1, count: '4' }, 'record'],
    ['count matches', SET1, REC1, 'pass'],
    ['count short', SET1, { ...REC1, count: 3 }, 'format'],
    ['digest upper', SET1, { ...REC1, sha256: REC1.sha256.toUpperCase() }, 'record'],
    ['digest short', SET1, { ...REC1, sha256: REC1.sha256.slice(1) }, 'record'],
    ['digest matches', SET1, REC1, 'pass'],
    ['digest stale', SET1.replace('"seen": 1', '"seen": 2'), REC1, 'digest'],
    ['digest stale: CR LF', crlf, REC1, 'digest'],
    // Beyond the spec's table: a digest with a trailing line feed, a record that is a list, a set holding __proto__ twice.
    ['digest with a trailing line feed', SET1, { ...REC1, sha256: REC1.sha256 + LF }, 'record'],
    ['proto id repeated', setText([{ id: '__proto__' }, { id: '__proto__' }]), withCount(setText([{ id: '__proto__' }, { id: '__proto__' }]), 2), 'format'],
    ['proto id once', '{"version":1,"lessons":[{"id":"__proto__"}]}', withCount('{"version":1,"lessons":[{"id":"__proto__"}]}', 1), 'pass'],
  ];
  for (const [name, text, recorded, expected] of rows) {
    const want = expected === 'pass' ? { ok: true, lessons: dig(JSON.parse(str(text)), 'lessons') } : refused(expected);
    assert.deepEqual(readLessonSet(text, recorded), want, name);
  }
});
test('archive: lesson sets leave archived lessons out and hold none of the new fields (#237 AC11)', () => {
  const memory = [RL({ archivedAt: RT0 }), RL({ id: 'L2', text: 'The second lesson, long enough to be kept.', seenAt: RT0, restoredAt: RT0, archivedAt: 'x' })];
  const set = lessonSet(memory, { type: 'feature', surfaces: ['logic'] });
  const { archivedAt, jobs, ...l2 } = memAt(memory, 1);
  delete l2.seenAt;
  delete l2.restoredAt;
  assert.equal(set.text, setText([l2]));
  assert.equal(set.count, 1);
  const { jobs: _jobs, ...record } = { ...RL({ id: 'L3', text: 'A third lesson already in the set.' }) };
  const grown = extendLessonSet([record], [{ ...record, jobs: [], archivedAt: RT0 }, ...memory], FACTS);
  assert.deepEqual(JSON.parse(grown.text).lessons, [record, l2]);
  assert.deepEqual(grown.added, ['L2']);
  assert.deepEqual(frozenLessons(SET1, REC1), JSON.parse(SET1).lessons);
});

test('archive: a brief from the live memory leaves archived lessons out (#237 AC12)', () => {
  const second = RL({ id: 'L2', text: 'The second lesson, long enough to be kept.' });
  const briefs = renderBriefs(BJ, [RL({ archivedAt: RT0 }), second]);
  for (const [name, text] of Object.entries(briefs)) {
    assert.ok(!text.includes('[L1]'), name);
    if (/brief(-spec)?\.md$/.test(name)) assert.ok(text.includes('[L2]'), name);
  }
  const waiting = renderBrief(BJ, [RL({ archivedAt: RT0, seen: 3 })]);
  assert.ok(waiting.includes('## Lessons waiting for a check'));
  assert.ok(waiting.includes(RL().text));
  const frozen = JSON.parse(lessonSet([RL({ archivedAt: RT0 }), second], FACTS).text).lessons;
  assert.deepEqual(renderBriefs(BJ, frozen), renderBriefs(BJ, [second]));
});
}
const RNOW = '2026-06-01T00:00:00.000Z';
const rday = (i: number) => new Date(Date.UTC(2026, 1, i)).toISOString();
 // rday(1) is 2026-02-01T00:00:00.000Z
const RLANDED: Promotion = { state: 'landed', kind: 'spec-done', draft: null, issue: null, filedAt: null, check: 'a spec-done reader in factory/lib/core.mts', landedAt: RT0, since: RT0 };
const RJ = (i: number, extra: Record<string, unknown> = {}) => ({ id: `j${i}`, type: 'feature', surfaces: ['logic'], stage: 'merged', learn: 'none', history: [{ stage: 'merged', at: rday(i) }], ...extra });
const rjobs = (count: number, from = 1) => Array.from({ length: count }, (_, i) => RJ(from + i));
const RA = (after: unknown) => mergeConfig(DEFAULT_CONFIG, { memory: { retireAfterJobs: after } });
const retire = (lessons: unknown, list: unknown, c: unknown = RA(3), now: unknown = RNOW) => archiveLessons(lessons, list, c, now).archived;
const L1For = (n: number) => [{ id: 'L1', unseenFor: n }];

test('archive: every boundary probe row holds (#237 Boundary probes)', () => {
  const C5 = mergeConfig(DEFAULT_CONFIG, { memory: { retireAfterJobs: 3, promoteAfter: 5 } });
  const P1 = mergeConfig(DEFAULT_CONFIG, { memory: { retireAfterJobs: 3, promoteAfter: 1 } });
  const badCfg = () => throwing({}, 'memory');
  const rows: [string, () => unknown, unknown][] = [
    ['S1 missing []', () => retire([], rjobs(3)), []],
    ['S1 missing null', () => retire(null, rjobs(3)), []],
    ['S1 missing no clock', () => retire([RL({ updatedAt: undefined, createdAt: undefined })], rjobs(3)), []],
    ['S1 twice', () => retire([RL(), RL({ text: 'A second entry with the same id as the first.' })], rjobs(3)), L1For(3)],
    ['S1 stray entries', () => retire([null, 'L1', [RL()], untyped(RL, { id: 7 }), RL({ id: '' })], rjobs(3)), []],
    ['S1 already archived', () => retire([RL({ archivedAt: RT0 })], rjobs(3)), []],
    ['S1 unreadable archivedAt', () => retire([RL({ archivedAt: 'yesterday' })], rjobs(3)), L1For(3)],
    ['S1 landed', () => retire([RL({ promotion: RLANDED })], rjobs(3)), []],
    ['S1 types bug', () => retire([RL({ types: ['bug'] })], rjobs(3)), []],
    ['S1 surfaces ui', () => retire([RL({ surfaces: ['ui'] })], rjobs(3)), []],
    ['S1 2 jobs apply', () => retire([RL({ surfaces: ['logic'] })], [RJ(1), RJ(2), RJ(3, { surfaces: ['docs'] })]), []],
    ['S1 damaged tags', () => retire([untyped(RL, { surfaces: 'ui' })], rjobs(3)), L1For(3)],
    ['S1 seenAt throws', () => retire([throwing(RL(), 'seenAt')], rjobs(3)), []],
    ['S1 archivedAt throws', () => retire([throwing(RL(), 'archivedAt')], rjobs(3)), []],
    ['S1 stale marker on a waiting lesson', () => retire([RL({ archivedAt: RT0, seen: 3 })], rjobs(3)), []],
    ['id prototype names', () => retire([RL({ id: 'constructor' }), RL({ id: '__proto__', text: 'Another lesson text, long enough here.' })], rjobs(3)), [{ id: 'constructor', unseenFor: 3 }, { id: '__proto__', unseenFor: 3 }]],
    ['id memory order', () => retire([RL({ id: 'L2', seen: 3 }), RL({ id: 'L9', text: 'Lesson nine text, long enough.' }), RL({ id: 'L3', text: 'Lesson three text, long enough.' })], rjobs(3)), [{ id: 'L9', unseenFor: 3 }, { id: 'L3', unseenFor: 3 }]],
    ['seen=0', () => retire([RL({ seen: 0 })], rjobs(3)), L1For(3)],
    ['seen=max', () => retire([RL({ seen: 2 })], rjobs(3)), L1For(3)],
    ['seen=max+1', () => retire([RL({ seen: 3 })], rjobs(3)), []],
    ['seen caller cfg', () => retire([RL({ seen: 4 })], rjobs(3), C5), L1For(3)],
    ['seen promoteAfter 1', () => retire([RL()], rjobs(3), P1), []],
    ['seen not a number', () => retire([untyped(RL, { seen: '9' })], rjobs(3)), L1For(3)],
    ['clock seenAt wins', () => retire([RL({ seenAt: RT0, updatedAt: rday(3) })], rjobs(3)), L1For(3)],
    ['clock seenAt later', () => retire([RL({ seenAt: rday(1) })], rjobs(3)), []],
    ['clock seenAt soon', () => retire([RL({ seenAt: 'soon' })], rjobs(3)), L1For(3)],
    ['clock createdAt', () => retire([untyped(RL, { seenAt: null, updatedAt: 'x' })], rjobs(3)), L1For(3)],
    ['clock seenAt undefined', () => retire([RL({ seenAt: undefined })], rjobs(3)), L1For(3)],
    ['clock restoredAt later', () => retire([RL({ restoredAt: rday(1) })], rjobs(3)), []],
    ['clock seenAt later than restoredAt', () => retire([RL({ seenAt: rday(1), restoredAt: RT0 })], rjobs(3)), []],
    ['clock restoredAt unreadable', () => retire([RL({ restoredAt: 'x' })], rjobs(3)), L1For(3)],
    ['clock restoredAt alone', () => retire([untyped(RL, { updatedAt: 'x', createdAt: 7, restoredAt: RT0 })], rjobs(3)), L1For(3)],
    ['start date only', () => retire([RL({ seenAt: '2026-01-01' })], rjobs(3)), L1For(3)],
    ['start none', () => retire([RL({ updatedAt: 'x', createdAt: 'y' })], rjobs(3)), []],
    ['start=0', () => retire([RL({ seenAt: new Date(0).toISOString() })], rjobs(3)), L1For(3)],
    ['start=max', () => retire([RL({ seenAt: new Date(8.64e15).toISOString() })], rjobs(3)), []],
    ['start=max+1', () => retire([RL({ seenAt: '+275760-09-13T00:00:00.001Z' })], rjobs(3)), L1For(3)],
    ['counted=0', () => retire([RL()], []), []],
    ['S2 missing', () => retire([RL()], null), []],
    ['S2 twice', () => retire([RL()], [RJ(1), RJ(1), RJ(2)]), []],
    ['S2 twice first judged', () => retire([RL()], [RJ(1, { history: [] }), RJ(1), RJ(2), RJ(3)]), []],
    ['S2 history entry not plain', () => retire([RL()], [RJ(1, { history: [null, { stage: 'merged', at: rday(1) }] }), RJ(2), RJ(3)]), L1For(3)],
    ['job type missing', () => retire([RL({ types: ['bug'] })], rjobs(3).map((j) => ({ ...j, type: undefined }))), L1For(3)],
    ['S2 stray entries', () => retire([RL()], [null, 'j1', [RJ(1)], RJ(1, { id: '' }), RJ(2, { id: 7 }), RJ(3)], RA(1)), L1For(1)],
    ['S2 history throws', () => retire([RL()], [throwing(RJ(1), 'history'), RJ(2), RJ(3), RJ(4)]), []],
    ['S2 no finish', () => retire([RL()], [RJ(1, { history: [] }), RJ(2), RJ(3)]), []],
    ['job prototype ids', () => retire([RL()], [RJ(1, { id: 'constructor' }), RJ(2, { id: '__proto__' }), RJ(3)]), L1For(3)],
    ['counted=max', () => retire([RL()], rjobs(1000), RA(30)), L1For(1000)],
    ['stage rejected never learned', () => retire([RL()], [RJ(1, { stage: 'rejected', history: [{ stage: 'rejected', at: rday(1) }] }), RJ(2), RJ(3)]), []],
    ['stage rejected learned', () => retire([RL()], [RJ(1, { stage: 'rejected', learn: 'done', history: [{ stage: 'rejected', at: rday(1) }] }), RJ(2), RJ(3)]), L1For(3)],
    ['stage build', () => retire([RL()], [RJ(1, { stage: 'build' }), RJ(2), RJ(3)]), []],
    ['learn pending', () => retire([RL()], [RJ(1, { learn: 'pending' }), RJ(2), RJ(3)]), []],
    ['learn undefined', () => retire([RL()], [RJ(1, { learn: undefined }), RJ(2), RJ(3)]), L1For(3)],
    ['learn split done', () => retire([RL()], [RJ(1, { stage: 'split', learn: 'done', history: [{ stage: 'split', at: rday(1) }] }), RJ(2), RJ(3)]), L1For(3)],
    ['end last terminal entry', () => retire([RL()], [RJ(1, { history: [{ stage: 'merged', at: rday(1) }, { stage: 'build', at: rday(5) }] }), RJ(2), RJ(3)]), L1For(3)],
    ['end no terminal entry', () => retire([RL()], [RJ(1, { history: [{ stage: 'build', at: rday(1) }] }), RJ(2), RJ(3)]), []],
    ['finished unparseable', () => retire([RL()], [RJ(1, { history: [{ stage: 'merged', at: 'later' }] }), RJ(2), RJ(3)]), []],
    ['finished date only', () => retire([RL()], [RJ(1, { history: [{ stage: 'merged', at: '2026-02-01' }] }), RJ(2), RJ(3)]), L1For(3)],
    ['finished=0', () => retire([RL()], [RJ(1, { history: [{ stage: 'merged', at: new Date(0).toISOString() }] }), RJ(2), RJ(3)]), []],
    ['finished=max', () => retire([RL()], [RJ(1, { history: [{ stage: 'merged', at: new Date(8.64e15).toISOString() }] }), RJ(2), RJ(3)]), L1For(3)],
    ['finished=max+1', () => retire([RL()], [RJ(1, { history: [{ stage: 'merged', at: '+275760-09-13T00:00:00.001Z' }] }), RJ(2), RJ(3)]), []],
    ['S3 missing 30', () => retire([RL()], rjobs(30), DEFAULT_CONFIG), L1For(30)],
    ['S3 missing 29', () => retire([RL()], rjobs(29), DEFAULT_CONFIG), []],
    ['S3 twice', () => retire([RL()], rjobs(2), JSON.parse('{"memory":{"retireAfterJobs":1,"retireAfterJobs":3}}')), []],
    ['S3 case', () => retire([RL()], rjobs(3), { memory: { retireafterjobs: 1 } }), []],
    ['S3 top level', () => retire([RL()], rjobs(3), { retireAfterJobs: 1 }), []],
    ['S3 null cfg', () => retire([RL()], rjobs(30), null), L1For(30)],
    ['S3 cfg throws: archived', () => archiveLessons([untyped(RL, { seen: '9' })], rjobs(30), badCfg(), RNOW).archived, []],
    ['S3 cfg throws: after', () => archiveLessons([untyped(RL, { seen: '9' })], rjobs(30), badCfg(), RNOW).after, 30],
    ['S3 empty cfg', () => retire([untyped(RL, { seen: '9' })], rjobs(30), {}), L1For(30)],
    ['after=0', () => retire([RL()], rjobs(3), RA(0)), []],
    ['after 0 reads as 30', () => retire([RL()], rjobs(30), RA(0)), L1For(30)],
    ['after string', () => retire([RL()], rjobs(3), RA('3')), []],
    ['after fraction', () => retire([RL()], rjobs(3), RA(2.5)), []],
    ['after negative', () => retire([RL()], rjobs(3), RA(-1)), []],
    ['after boolean', () => retire([RL()], rjobs(3), RA(true)), []],
    ['after 1', () => retire([RL()], rjobs(1), RA(1)), L1For(1)],
    ['after=max', () => retire([RL()], rjobs(1000), RA(Number.MAX_SAFE_INTEGER)), []],
    ['after=max+1', () => retire([RL()], rjobs(30), RA(2 ** 53)), L1For(30)],
    ['S4 missing', () => archiveLessons([RL()], rjobs(3), RA(3)).archived, L1For(3)],
    ['S4 twice', () => dig(untyped(archiveLessons, [RL()], rjobs(3), RA(3), RNOW, 'not a time'), 'archived'), L1For(3)],
    ['S4 stray', () => retire([RL()], rjobs(3), RA(3), 'not a time'), []],
    ['S4 number', () => retire([RL()], rjobs(3), RA(3), Date.parse(RNOW)), []],
    ['now date only', () => retire([RL()], rjobs(3), RA(3), '2026-06-01'), L1For(3)],
    ['now empty', () => retire([RL()], rjobs(3), RA(3), ''), []],
    ['R1 edge', () => retire([RL()], rjobs(3), RA(3)), L1For(3)],
    ['R1 past', () => retire([RL()], rjobs(2), RA(3)), []],
    ['R2 edge', () => retire([RL({ seenAt: '2026-01-31T23:59:59.999Z' })], [RJ(1)], RA(1)), L1For(1)],
    ['R2 past', () => retire([RL({ seenAt: rday(1) })], [RJ(1)], RA(1)), []],
  ];
  for (const [name, run, expected] of rows) assert.deepEqual(run(), expected, name);
});

test('archive: memory.retireAfterJobs defaults to 30 and the shipped config leaves it unset (#237 AC1)', () => {
  assert.equal(DEFAULT_CONFIG.memory.retireAfterJobs, 30);
  const shipped = JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
  assert.equal(Object.hasOwn(shipped.memory, 'retireAfterJobs'), false);
  for (const n of [0, -1, 2.5, '3', true, null, 2 ** 53]) assert.equal(archiveLessons([], [], RA(n), RNOW).after, 30, String(n));
  assert.equal(archiveLessons([], [], null, RNOW).after, 30);
  assert.equal(archiveLessons([], [], RA(7), RNOW).after, 7);
});

test('archive: the clock starts at the last sighting or the hand restore, whichever is later (#237 AC3)', () => {
  // The fixture where the two methods disagree: updatedAt would count no job, seenAt counts all three.
  assert.deepEqual(retire([RL({ seenAt: RT0, updatedAt: rday(3) })], rjobs(3)), L1For(3));
  assert.deepEqual(retire([RL({ updatedAt: rday(3) })], rjobs(3)), []);
  assert.deepEqual(retire([untyped(RL, { seenAt: null, updatedAt: 'x', createdAt: rday(1) })], rjobs(3)), []);
  assert.deepEqual(retire([untyped(RL, { updatedAt: 'x', createdAt: 7, restoredAt: rday(2) })], rjobs(3)), []);
  assert.deepEqual(retire([RL({ updatedAt: 'x', createdAt: 'y' })], rjobs(30), RA(1)), []);
});

test('archive: what is archived, what is kept, and the result shape (#237 AC4)', () => {
  const given = [RL(), RL({ id: 'L2', seen: 3 }), RL({ id: 'L3', text: 'A third lesson text, long enough to be one.' })];
  const r = archiveLessons(given, rjobs(4), RA(3), RNOW);
  assert.deepEqual(r.archived, [{ id: 'L1', unseenFor: 4 }, { id: 'L3', unseenFor: 4 }]);
  assert.equal(r.after, 3);
  assert.equal(listOf(r.lessons)[1], given[1]);
  assert.notEqual(r.lessons, given);
  assert.deepEqual(r.lessons, [{ ...given[0], archivedAt: RNOW }, given[1], { ...given[2], archivedAt: RNOW }]);
  assert.deepEqual(given[0], RL(), 'the input is not mutated');
  const landed = RL({ promotion: RLANDED, archivedAt: 'x' });
  assert.equal(listOf(archiveLessons([landed], rjobs(3), RA(3), RNOW).lessons)[0], landed);
});

test('archive: unreadable input archives nothing and returns what was given (#237 AC5)', () => {
  assert.deepEqual(archiveLessons(null, null, RA(3), RNOW), { lessons: null, archived: [], after: 3 });
  assert.deepEqual(archiveLessons([null], [null], RA(3), RNOW), { lessons: [null], archived: [], after: 3 });
  assert.equal(archiveLessons('x', rjobs(3), RA(3), RNOW).lessons, 'x');
  const lessons = [untyped(RL, { seen: '9' })];
  const bad = throwing({}, 'memory');
  const r = archiveLessons(lessons, rjobs(30), bad, RNOW);
  assert.deepEqual([r.archived, r.after], [[], 30]);
  assert.equal(r.lessons, lessons);
  assert.deepEqual(archiveLessons(lessons, rjobs(30), {}, RNOW).archived, L1For(30));
  const marked = [throwing(RL(), 'archivedAt')];
  const m = archiveLessons(marked, rjobs(3), RA(3), RNOW);
  assert.deepEqual(m.archived, []);
  assert.equal(m.lessons, marked);
  assert.equal(isArchived(marked[0]), false);
  const jobs = [throwing(RJ(1), 'history'), RJ(2), RJ(3), RJ(4)];
  assert.equal(archiveLessons(lessons, jobs, RA(3), RNOW).lessons, lessons);
});

test('archive: isArchived reads a parseable archivedAt on a lesson with no promotion (#237 AC6)', () => {
  assert.equal(isArchived(null), false);
  assert.equal(isArchived([null]), false);
  assert.equal(isArchived(RL()), false);
  assert.equal(isArchived(RL({ archivedAt: RT0 })), true);
  assert.equal(isArchived(RL({ archivedAt: RT0 }), null), true);
  for (const archivedAt of ['yesterday', '', 7, null]) assert.equal(isArchived(untyped(RL, { archivedAt })), false, String(archivedAt));
  assert.equal(isArchived(RL({ archivedAt: RT0, seen: 3 })), false);
  assert.equal(isArchived(RL({ archivedAt: RT0, seen: 3 }), mergeConfig(DEFAULT_CONFIG, { memory: { promoteAfter: 5 } })), true);
  assert.equal(isArchived(RL({ archivedAt: RT0, promotion: RLANDED })), false);
  assert.equal(isArchived(throwing(RL(), 'archivedAt')), false);
});

test('archive: an archive reads back as archived and a hand unarchive restarts the clock (#237 AC7, lesson L96)', () => {
  const C5 = mergeConfig(DEFAULT_CONFIG, { memory: { retireAfterJobs: 3, promoteAfter: 5 } });
  const memory = [RL({ seen: 4 }), RL({ id: 'L2', text: 'A lesson stored without an updatedAt field at all.', updatedAt: undefined })];
  const r = archiveLessons(memory, rjobs(3), C5, RNOW);
  assert.deepEqual(r.archived.map((a) => a.id), ['L1', 'L2']);
  for (const a of r.archived) assert.equal(isArchived(listOf(r.lessons).find((l) => dig(l, 'id') === a.id), C5), true, a.id);
  assert.equal(isArchived(listOf(r.lessons)[0]), false);
  const back = unarchiveLesson(r.lessons, 'L1', '2026-07-01T00:00:00.000Z', C5);
  assert.deepEqual(back.lesson, { ...RL({ seen: 4 }), restoredAt: '2026-07-01T00:00:00.000Z' });
  assert.equal(Object.hasOwn(back.lesson, 'archivedAt'), false);
  assert.equal(isArchived(back.lesson, C5), false);
  assert.deepEqual(archiveLessons(back.lessons, rjobs(3), C5, '2026-07-02T00:00:00.000Z').archived, []);
});

test('archive: a sighting sets seenAt and brings an archived lesson back (#237 AC8)', () => {
  const seen = markSeen([RL({ archivedAt: RT0 })], 'L1', 'j9', RNOW);
  assert.deepEqual(seen, { lessons: [{ ...RL(), seen: 2, jobs: ['j9'], updatedAt: RNOW, seenAt: RNOW }], unarchived: true });
  assert.equal(Object.hasOwn(rec(seen.lessons[0]), 'archivedAt'), false);
  assert.equal(markSeen([RL()], 'L1', undefined, RNOW).unarchived, false);
  const stray = markSeen([RL({ archivedAt: 'x' })], 'L1', undefined, RNOW);
  assert.deepEqual([Object.hasOwn(rec(stray.lessons[0]), 'archivedAt'), stray.unarchived], [false, false]);
  assert.equal(markSeen([RL({ archivedAt: RT0, seen: 3 })], 'L1', undefined, RNOW).unarchived, false);
  assert.equal(markSeen([RL({ archivedAt: RT0, seen: 3 })], 'L1', undefined, RNOW, mergeConfig(DEFAULT_CONFIG, { memory: { promoteAfter: 5 } })).unarchived, true);
  const added = addLesson([], { text: 'A brand new lesson about a thing that went wrong.' }, RNOW);
  assert.deepEqual([added.lesson.seenAt, added.unarchived], [RNOW, false]);
  const again = addLesson([RL({ archivedAt: RT0 })], { text: RL().text, job: 'j9' }, RNOW);
  assert.deepEqual([again.duplicate, again.unarchived, dig(again.lessons[0], 'seenAt'), Object.hasOwn(rec(again.lessons[0]), 'archivedAt')], [true, true, RNOW, false]);
  assert.equal(again.lesson.id, 'L1');
  assert.deepEqual(archiveLessons(markSeen([RL()], 'L1', undefined, RNOW).lessons, rjobs(3), RA(3), RNOW).archived, []);
});

test('archive: edits and promotion changes are not sightings (#237 AC9)', () => {
  const edited = editLesson([RL({ seenAt: RT0, archivedAt: RT0 })], 'L1', { text: 'A reworded lesson about a step the spec writer gets wrong.' }, RNOW).lesson;
  assert.deepEqual([edited.seenAt, edited.archivedAt, edited.updatedAt], [RT0, RT0, RNOW]);
  const promoted = changePromotion([RL({ seen: 3, seenAt: RT0, archivedAt: RT0 })], 'L1', { draft: { kind: 'gate-check' } }, DEFAULT_CONFIG, RNOW).lesson;
  assert.deepEqual([promoted.seenAt, promoted.archivedAt], [RT0, RT0]);
});

test('archive: unarchiveLesson refuses an unknown or unarchived lesson (#237 AC10)', () => {
  assert.throws(() => unarchiveLesson([RL({ archivedAt: RT0 })], 'L99', RNOW), { message: 'No lesson L99' });
  assert.throws(() => unarchiveLesson(null, 'L1', RNOW), { message: 'No lesson L1' });
  assert.throws(() => unarchiveLesson([RL()], 'L1', RNOW), { message: 'Lesson L1 is not archived.' });
  assert.throws(() => unarchiveLesson([RL({ archivedAt: 'x' })], 'L1', RNOW), { message: 'Lesson L1 is not archived.' });
  assert.throws(() => unarchiveLesson([throwing(RL(), 'archivedAt')], 'L1', RNOW), { message: 'Lesson L1 is not archived.' });
  const other = RL({ id: 'L2', text: 'Another lesson text, long enough here.' });
  const given = [other, RL({ archivedAt: RT0, seenAt: RT0, jobs: ['j1'], seen: 2 })];
  const r = unarchiveLesson(given, 'L1', RNOW);
  assert.deepEqual(r.lessons, [other, { ...RL({ seenAt: RT0, jobs: ['j1'], seen: 2 }), restoredAt: RNOW }]);
  assert.equal(r.lessons[0], other);
  assert.equal(r.lesson, r.lessons[1]);
});

const NOTES_POINTER = ['## Research notes', '',
  '`notes.md` in this folder holds research notes: facts earlier jobs found outside this repository, each with its source and each still fresh. Before you research how a library, tool, platform or standard behaves, check there first. After you research such a fact and it took real effort, record it with `node factory/bin/job.mjs note add` when your agent file says to.',
  '', ''].join('\n');

test('research notes delivery: notes true adds the fixed 388-byte section to the full brief and the NOTE_ROLES briefs (#324 AC16)', () => {
  assert.equal(Buffer.byteLength(NOTES_POINTER, 'utf8'), 388);
  assert.deepEqual(NOTE_ROLES, ['design', 'spec', 'grill', 'builder']);
  const LESSONS = '## Lessons from earlier jobs\n';
  const jobs: [Job, string[]][] = [[briefJob, ['PRODUCT.md']], [bareJob, []]];
  for (const [job, charter] of jobs) {
    for (const atlas of [false, true]) {
      for (const role of [null, ...BRIEF_ROLES]) {
        const plain = renderBrief(job, [briefLesson], cfg, charter, role, null, null, atlas);
        const at = plain.indexOf(LESSONS);
        const want = role === null || NOTE_ROLES.includes(role) ? plain.slice(0, at) + NOTES_POINTER + plain.slice(at) : plain;
        assert.equal(renderBrief(job, [briefLesson], cfg, charter, role, null, null, atlas, true), want, `${role} ${atlas}`);
        for (const notes of [undefined, false, 'true', 1, {}]) assert.equal(renderBrief(job, [briefLesson], cfg, charter, role, null, null, atlas, notes), plain, `${role} ${String(notes)}`);
      }
    }
    const plain = renderBriefs(job, [briefLesson], cfg, charter, null, null, true);
    const pointed = renderBriefs(job, [briefLesson], cfg, charter, null, null, true, true);
    assert.deepEqual(Object.keys(pointed), Object.keys(plain));
    const grown = Object.keys(plain).filter((file) => pointed[file] !== plain[file]);
    assert.deepEqual(grown, ['brief.md', 'brief-design.md', 'brief-spec.md', 'brief-grill.md', 'brief-builder.md']);
    for (const file of grown) assert.equal(Buffer.byteLength(briefOf(pointed, file)) - Buffer.byteLength(briefOf(plain, file)), 388, file);
    assert.ok(briefOf(pointed, 'brief.md').indexOf('## Repo atlas') < briefOf(pointed, 'brief.md').indexOf('## Research notes'));
    assert.deepEqual(renderBriefs(job, [briefLesson], cfg, charter, null, null, true, 'true'), plain);
  }
  const round1 = renderBrief(ORDER_JOB, ORDER_LESSONS, cfg, ORDER_CHARTER, 'grill', null, null, true, true);
  const round2 = renderBrief(ORDER_JOB, ORDER_LESSONS, cfg, ORDER_CHARTER, 'grill', ORDER_EARLIER, SCOPE_BASE, true, true);
  assert.ok(round1.includes('## Research notes'));
  assert.ok(round2.startsWith(round1) && round2.length > round1.length);
});

// ---------------------------------------------------------------- what carrying a lesson costs (#489)

test('lessonCarry: per lesson carried, repeated while carried, bytes; most bytes carried first; junk skipped', () => {
  const lessons = [
    { id: 'L1', text: 'abcd', jobs: ['j1', 'j9'] },
    { id: 'L2', text: 'é', jobs: [] },
    { id: 'L3', text: 'never carried', jobs: ['j1'] },
    { id: 'L1', text: 'a duplicate id is ignored', jobs: ['j2'] },
    null, { id: 4, text: 'x' }, { id: 'L5' },
  ];
  const set = (...ids: string[]) => JSON.stringify({ version: 1, lessons: ids.map((id) => ({ id, text: '...' })) });
  const sets = [
    { job: 'j1', set: set('L1', 'L2', 'L1') }, { job: 'j2', set: set('L1') }, { job: 'j3', set: set('L2', 'L99') },
    { job: 'j4', set: null }, { job: 'j5', set: '{' }, { job: 'j6', set: '[]' }, null, { set: set('L1') },
  ];
  assert.deepEqual(lessonCarry(lessons, sets), [
    { id: 'L1', carried: 2, repeated: 1, bytes: 4, bytesCarried: 8 },
    { id: 'L2', carried: 2, repeated: 0, bytes: 2, bytesCarried: 4 },
  ]);
  // Ties go by id.
  assert.deepEqual(lessonCarry([{ id: 'L9', text: 'ab' }, { id: 'L8', text: 'ab' }], [{ job: 'j', set: set('L9', 'L8') }]).map((r) => r.id), ['L8', 'L9']);
  for (const [l, s] of [[null, null], ['x', 'y'], [lessons, null], [null, sets]]) assert.deepEqual(lessonCarry(l, s), []);
});
