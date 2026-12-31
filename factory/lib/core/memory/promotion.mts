// Part of factory/lib/core.mts, split by area: the memory area, whose index.mts lists its public names. Callers import from core.mts, not from here.
import { isTicketId } from '../tickets.mts';
import { LINE_BREAKERS, ticketRef } from '../base.mts';
import { DEFAULT_CONFIG } from '../config/index.mts';
import { countable, dig, filled, isOneOf, isPlain } from '../values.mts';
import { appliesTo, jobFacts, onlyStrings } from './lesson-match.mts';
import type { TicketId } from '../tickets.mts';
import type { StoredLesson } from './lesson-match.mts';

// ------------------------------------------------ promotion: a lesson that keeps recurring waits for a check

/** The kinds of check a recurring lesson can become; `test` is a test in the project's own suite (#696). */
export const CHECK_KINDS = Object.freeze(['slop-rule', 'spec-done', 'gate-check', 'test'] as const);

/** A kind of check a recurring lesson can become. */
export type CheckKind = typeof CHECK_KINDS[number];

/** A person's correction a `test` draft comes from (#696): the corrected job, and each commit by its hash and the repository paths it changed. */
export interface CorrectionRef {
  job: string;
  commits: { sha: string; files: string[] }[];
}

/** A lesson's promotion as promotionOf reads it: waiting for a check, or the check landed. `correction` only on a `test` draft made from a person's correction. */
export interface Promotion {
  state: 'waiting' | 'landed';
  kind: CheckKind;
  draft: string | null;
  issue: TicketId | null;
  filedAt: string | null;
  check: string | null;
  landedAt: string | null;
  since: string | null;
  correction?: CorrectionRef;
}

const PROMOTION_STATES = ['waiting', 'landed'] as const;
const DRAFT_CHARS: readonly [number, number] = [20, 1500];
const CHECK_CHARS: readonly [number, number] = [10, 200];

/** Sightings at which a lesson waits for a check: memory.promoteAfter when it is a whole number of 1 or more, else 3. */
export const promoteAt = (cfg: unknown): number => {
  const n = dig(cfg, 'memory', 'promoteAfter');
  return countable(n) ? n : 3;
};
export const within = (s: string, [min, max]: readonly [number, number]): boolean => s.length >= min && s.length <= max;
const isIssue = (n: unknown): n is TicketId => isTicketId(n);
const isCheck = (s: unknown): s is string => typeof s === 'string' && within(s, CHECK_CHARS) && s.search(LINE_BREAKERS) < 0;

// A correction is named by commit and repository path only, and kept small: it goes into a public ticket.
const CORRECTION_COMMITS = 5;
const CORRECTION_FILES = 10;
const SHA = /^[0-9a-f]{7,40}$/;
const oneLine = (s: unknown, max: number): s is string => typeof s === 'string' && s.length > 0 && s.length <= max && s.search(LINE_BREAKERS) < 0;
/** A path inside the repository as git prints it: relative, forward slashes, no `.` or `..` part, no drive letter or home folder. */
const isRepoPath = (p: unknown): p is string => oneLine(p, 300) && !p.includes('\x5c') && !/^[A-Za-z]:|^~/.test(p) && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
const isCorrectionCommit = (c: unknown): c is { sha: string; files: string[] } => isPlain(c) && typeof c.sha === 'string' && SHA.test(c.sha) && Array.isArray(c.files) && c.files.length > 0 && c.files.length <= CORRECTION_FILES && c.files.every(isRepoPath);
const isCorrectionRef = (r: unknown): r is CorrectionRef => isPlain(r) && oneLine(r.job, 200) && Array.isArray(r.commits) && r.commits.length > 0 && r.commits.length <= CORRECTION_COMMITS && r.commits.every(isCorrectionCommit);

/**
 * The correction a `test` draft names, from a job's record (#696): its id and, for each of its first five
 * `corrections` with a full or short hash, the hash and up to ten of its files that are repository paths. Nothing
 * else of the record is copied, so no author, message or local path reaches a ticket. Null when no commit is left
 * or `job` has no id. Never throws.
 */
export function correctionRef(job: unknown): CorrectionRef | null {
  if (!isPlain(job) || !oneLine(job.id, 200) || !Array.isArray(job.corrections)) return null;
  const commits = job.corrections.flatMap((c) => {
    if (!isPlain(c) || typeof c.sha !== 'string' || !SHA.test(c.sha) || !Array.isArray(c.files)) return [];
    const files = c.files.filter(isRepoPath).slice(0, CORRECTION_FILES);
    return files.length ? [{ sha: c.sha, files }] : [];
  }).slice(0, CORRECTION_COMMITS);
  return commits.length ? { job: job.id, commits } : null;
}

/** Is this a promotion record the factory can act on? Anything else reads as no record. */
function validPromotion(p: unknown): p is Promotion {
  if (!isPlain(p) || !isOneOf(PROMOTION_STATES, p.state) || !isOneOf(CHECK_KINDS, p.kind) || !filled(p.since)) return false;
  if (p.correction !== undefined && !(p.kind === 'test' && isCorrectionRef(p.correction))) return false;
  if (p.draft !== null && !(typeof p.draft === 'string' && within(p.draft.trim(), DRAFT_CHARS))) return false;
  if (p.issue === null ? p.filedAt !== null : !(isIssue(p.issue) && filled(p.filedAt))) return false;
  return p.state === 'landed' ? isCheck(p.check) && filled(p.landedAt) : p.check === null && p.landedAt === null;
}

/** The check a lesson most likely needs, from who it is addressed to. */
export function suggestCheckKind(lesson: unknown): CheckKind {
  const agents = onlyStrings(isPlain(lesson) ? lesson.agents : null);
  if (['spec', 'grill', 'design'].some((a) => agents.includes(a))) return 'spec-done';
  return agents.includes('builder') ? 'slop-rule' : 'gate-check';
}

/**
 * The lesson's promotion as the factory acts on it, or null. A valid stored record is returned as stored; with no
 * valid record, a lesson seen promoteAfter times or more reads as waiting, so old files need no migration and a
 * damaged record protects jobs rather than releasing them. Never throws.
 */
export function promotionOf(lesson: unknown, cfg: unknown = DEFAULT_CONFIG): Promotion | null {
  if (!isPlain(lesson)) return null;
  const p = lesson.promotion;
  if (validPromotion(p)) return { state: p.state, kind: p.kind, draft: p.draft, issue: p.issue, filedAt: p.filedAt, check: p.check, landedAt: p.landedAt, since: p.since, ...(p.correction ? { correction: p.correction } : {}) };
  if (typeof lesson.seen !== 'number' || lesson.seen < promoteAt(cfg)) return null;
  return { state: 'waiting', kind: suggestCheckKind(lesson), draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: typeof lesson.updatedAt === 'string' ? lesson.updatedAt : null };
}

/** A draft as stored: CR LF to LF, every other line breaker but LF to a space, trimmed. Null when out of bounds. */
function cleanDraft(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const clean = text.replace(/\r\n/g, '\n').replace(LINE_BREAKERS, (c) => (c === '\n' ? c : ' ')).trim();
  return within(clean, DRAFT_CHARS) ? clean : null;
}

/** A landed check as stored: one line, whitespace collapsed. Null when out of bounds. */
function cleanCheck(check: unknown): string | null {
  if (typeof check !== 'string') return null;
  const clean = check.replace(LINE_BREAKERS, ' ').replace(/\s+/g, ' ').trim();
  return isCheck(clean) ? clean : null;
}

const CHANGE_SHAPE = 'A promotion change is exactly one of draft, filed, landed or reopen.';

/** The new promotion record a change makes from `base` (promotionOf), or throws on values out of bounds and then on the base state. */
function applyPromotionChange(lesson: StoredLesson, change: StoredLesson, base: Promotion | null, cfg: unknown, now: string): Promotion {
  const { id } = lesson;
  const [key] = Object.keys(change);
  // A refusal of the base state is marked, so a caller can tell it from a value out of bounds.
  const stateRefusal = (message: string): Error & { baseState: boolean } => Object.assign(new Error(message), { baseState: true });
  const notWaiting = () => stateRefusal(`Lesson ${id} is not waiting for a check (seen ${lesson.seen} of ${promoteAt(cfg)}).`);
  const landedFirst = (b: Promotion, doing: string) => stateRefusal(`Lesson ${id}'s check has landed (${b.check}); run lesson landed ${id} --reopen before ${doing}.`);
  const since = (b: Promotion): string => (filled(b.since) ? b.since : now);
  if (key === 'draft') {
    const d = isPlain(change.draft) ? change.draft : {};
    const kind = d.kind;
    const hasKind = kind !== undefined;
    const hasText = d.text !== undefined;
    if (!hasKind && !hasText) throw new Error('A draft change gives kind, text or both.');
    if (hasKind && !isOneOf(CHECK_KINDS, kind)) throw new Error(`Lesson ${id}'s check kind must be one of ${CHECK_KINDS.join(', ')}.`);
    const text = hasText ? cleanDraft(d.text) : null;
    if (hasText && text === null) throw new Error(`Lesson ${id}'s draft must be ${DRAFT_CHARS[0]} to ${DRAFT_CHARS[1]} characters.`);
    const correction = d.correction;
    if (correction !== undefined && !(kind === 'test' && isCorrectionRef(correction))) throw new Error(`Lesson ${id}'s correction must come with --kind test and name a job and its commits by hash and repository path.`);
    // A person correcting merged work is evidence enough once (#696): a `test` draft from it waits without further sightings.
    const from: Promotion | null = base ?? (isCorrectionRef(correction) ? { state: 'waiting', kind: 'test', draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: now } : null);
    if (!from) throw notWaiting();
    if (from.state === 'landed') throw landedFirst(from, 'changing its draft');
    if (from.correction && hasKind && kind !== 'test') throw stateRefusal(`Lesson ${id}'s draft comes from a person's correction to job ${from.correction.job}, so its kind stays test.`);
    return { ...from, ...(isOneOf(CHECK_KINDS, kind) ? { kind } : {}), ...(hasText ? { draft: text } : {}), ...(isCorrectionRef(correction) ? { correction } : {}), since: since(from) };
  }
  if (key === 'filed') {
    const issue = isPlain(change.filed) ? change.filed.issue : undefined;
    if (!isIssue(issue)) throw new Error(`Lesson ${id}'s ticket must be an issue number of 1 or more or a key such as PROJ-123.`);
    if (!base) throw notWaiting();
    if (base.state === 'landed') throw landedFirst(base, 'filing it');
    if (base.issue !== null) throw stateRefusal(`Lesson ${id} already has ticket ${ticketRef(base.issue)}.`);
    return { ...base, issue, filedAt: now, since: since(base) };
  }
  if (key === 'landed') {
    const check = cleanCheck(isPlain(change.landed) ? change.landed.check : undefined);
    if (check === null) throw new Error(`Lesson ${id}'s check must be ${CHECK_CHARS[0]} to ${CHECK_CHARS[1]} characters on one line.`);
    const from: Promotion = base || { state: 'waiting', kind: suggestCheckKind(lesson), draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: now };
    return { ...from, state: 'landed', check, landedAt: now, since: since(from) };
  }
  if (base?.state !== 'landed') throw stateRefusal(`Lesson ${id} is not landed, so there is nothing to reopen.`);
  return { ...base, state: 'waiting', check: null, landedAt: null, since: since(base) };
}

/**
 * The one way a promotion record changes. `change` is exactly one of `{ draft: { kind?, text?, correction? } }` (a
 * `correction` (correctionRef) comes with kind `test` and makes a lesson below promoteAfter wait), `{ filed: { issue } }`,
 * `{ landed: { check } }` or `{ reopen: true }`. Returns `{ lessons, lesson }` with only that lesson's `promotion`
 * replaced; the input is not mutated. Refusals throw, in this order: the change's shape, an unknown id, the values,
 * then the base state (an Error with `baseState: true`). Every record written is valid, so promotionOf reads it back as written.
 */
export function changePromotion(lessons: unknown, id: unknown, change: unknown, cfg: unknown = DEFAULT_CONFIG, now: string = new Date().toISOString()): { lessons: unknown[]; lesson: StoredLesson } {
  const keys = isPlain(change) ? Object.keys(change) : [];
  if (!isPlain(change) || keys.length !== 1 || !['draft', 'filed', 'landed', 'reopen'].includes(keys[0] ?? '') || (keys[0] === 'reopen' && change.reopen !== true)) throw new Error(CHANGE_SHAPE);
  const list: readonly unknown[] = Array.isArray(lessons) ? lessons : [];
  const old = list.find((l): l is StoredLesson => isPlain(l) && l.id === id);
  if (!old) throw new Error(`No lesson ${id}`);
  const lesson = { ...old, promotion: applyPromotionChange(old, change, promotionOf(old, cfg), cfg, now) };
  return { lessons: list.map((l) => (l === old ? lesson : l)), lesson };
}

/** Lessons that keep recurring and wait for a check: advice has stopped working. Landed ones drop out. In lesson order. */
export function lessonsToPromote(lessons: unknown, cfg: unknown = DEFAULT_CONFIG): StoredLesson[] {
  return Array.isArray(lessons) ? lessons.filter((l): l is StoredLesson => isPlain(l) && promotionOf(l, cfg)?.state === 'waiting') : [];
}

/** Waiting lessons that have no tracker ticket yet. In lesson order. */
export function lessonsToFile(lessons: unknown, cfg: unknown = DEFAULT_CONFIG): StoredLesson[] {
  return lessonsToPromote(lessons, cfg).filter((l) => promotionOf(l, cfg)?.issue === null);
}

/**
 * Waiting lessons with a ticket that were sighted in one of `jobIds`: `learned` re-writes their tickets once, because
 * lesson commands for a job still waiting to be learned edit none. In lesson order. Never throws.
 */
export function lessonsToRefresh(lessons: unknown, jobIds: unknown, cfg: unknown = DEFAULT_CONFIG): StoredLesson[] {
  try {
    if (!Array.isArray(lessons) || !Array.isArray(jobIds)) return [];
    const covered = new Set(jobIds.filter((id): id is string => typeof id === 'string'));
    return lessons.filter((l): l is StoredLesson => {
      const p = promotionOf(l, cfg);
      return isPlain(l) && p?.state === 'waiting' && p.issue !== null && Array.isArray(l.jobs) && l.jobs.some((j) => typeof j === 'string' && covered.has(j));
    });
  } catch {
    return [];
  }
}

/** Is `job` still waiting to be learned? Then lesson commands naming it leave tickets to its `learned`. Never throws. */
export function defersLessonTickets(job: unknown): boolean {
  try {
    return isPlain(job) && job.learn === 'pending';
  } catch {
    return false;
  }
}

/**
 * The waiting lessons a job's brief carries and its spec check must answer: those in `lessons` (the job's lesson set, or
 * the live memory for a job planned without one) whose types and surfaces match the job, whoever they are addressed to
 * and however many. Never throws; a job that is not a plain object matches as a job with no type and no surfaces.
 */
export function waitingLessonsFor(job: unknown, lessons: unknown, cfg: unknown = DEFAULT_CONFIG): StoredLesson[] {
  const facts = jobFacts(job);
  return lessonsToPromote(lessons, cfg).filter((l) => appliesTo(l, facts));
}
