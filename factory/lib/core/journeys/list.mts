// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { scanSecrets } from '../secrets.mts';
import { isPlain } from '../values.mts';
import { NOTE_CONTROL, codePoints, personalData } from '../context/notes.mts';
import type { JourneyRun } from './config.mts';

// ---------------------------------------------------------------- the journey list (#722)

// factory/memory/journeys.json: a project's critical journeys, the ones a failure of would wake someone at night, with
// the ways each can fail; a person checks the list, then the journeys are built one at a time. `job.mjs journeys` is the
// only writer; everything it decides is in this area.
export const JOURNEYS_VERSION = 3;
export const JOURNEYS_NAME = 'factory/memory/journeys.json';
export const JOURNEYS_MAX = 30;
const FAILURES_MAX = 5;
const ID_CAP = 40;
/** The cap in code points of each one-line text field. */
export const JOURNEY_CAPS = { title: 120, why: 200, failure: 160, reason: 200, note: 200, path: 200 } as const;

/** Where a journey stands: proposed, then (a person) accepted or dropped, building, then passing or disputed. */
export type JourneyStatus = 'proposed' | 'accepted' | 'dropped' | 'building' | 'passing' | 'disputed';
const STATUSES: readonly JourneyStatus[] = ['proposed', 'accepted', 'dropped', 'building', 'passing', 'disputed'];

/** A person's answer to a dispute: which was wrong, the test or the app, a note, and when. */
export interface JourneyAnswer {
  wrong: 'test' | 'app';
  note: string | null;
  at: string;
}

/** What a break on purpose found (#723): the suite failed (`caught`), passed (`survived`), or the factory cannot tell. */
export type JourneyBreakOutcome = 'caught' | 'survived' | 'cannot-tell';
/** Why a break cannot tell: the break command failed, the suite ran out of time, a service was not ready, or the restore failed or left the tree changed. */
export type JourneyBreakReason = 'break-failed' | 'timeout' | 'services' | 'restore-failed';
const BREAK_OUTCOMES: readonly JourneyBreakOutcome[] = ['caught', 'survived', 'cannot-tell'];
const BREAK_REASONS: readonly JourneyBreakReason[] = ['break-failed', 'timeout', 'services', 'restore-failed'];

/** The last break of a passing journey (#723): when, on which commit, what it found, and why it cannot tell (null when it can). */
export interface JourneyBreak {
  at: string;
  commit: string;
  outcome: JourneyBreakOutcome;
  reason: JourneyBreakReason | null;
}

/** One journey as journeys.json stores it. */
export interface Journey {
  id: string;
  title: string;
  why: string;
  failures: string[];
  status: JourneyStatus;
  first: boolean;
  test: string | null;
  question: string | null;
  answer: JourneyAnswer | null;
  broke: JourneyBreak | null;
}

/** The journey list: when a person checked it (null before), the journeys in the order proposed, and the last run of the journey suite (null before). */
export interface JourneyList {
  checked: { at: string } | null;
  journeys: Journey[];
  run: JourneyRun | null;
}

/** One proposed journey, as `journeys propose --file` reads it. */
export interface ProposedJourney {
  id: string;
  title: string;
  why: string;
  failures: string[];
  first: boolean;
}

/** What readJourneys gives: the list (null when there is no file), or the first problem found. */
export type JourneysRead = { ok: true; list: JourneyList | null } | { ok: false; problem: string };

const JOURNEY_KEYS: readonly (keyof Journey)[] = ['id', 'title', 'why', 'failures', 'status', 'first', 'test', 'question', 'answer', 'broke'];
const PROPOSAL_KEYS: readonly string[] = ['id', 'title', 'why', 'failures', 'first'];

/**
 * The problems of one one-line text labelled `label` with the cap `cap`: not text, empty, over the cap, a line break or
 * control character, a secret (by the secrets scan's rule name) or personal data (by the check's rule name). A problem
 * never quotes the text.
 * Requires: label is a short field name; cap is a positive whole number.
 * Ensures: [] for a clean one-line text within the cap; never throws.
 */
export function journeyTextProblems(label: string, value: unknown, cap: number): string[] {
  if (typeof value !== 'string') return [`${label} is not text`];
  if (!value.trim()) return [`${label} is empty`];
  const length = codePoints(value);
  if (length > cap) return [`${label} is ${length} characters; the cap is ${cap}`];
  const shape = NOTE_CONTROL.test(value) ? [`${label} holds a line break or control character`] : [];
  const rules = [...new Set(scanSecrets(value).map((h) => h.rule)), ...personalData(value)];
  return [...shape, ...rules.map((rule) => `${label}: ${rule}`)];
}

/**
 * Whether id is a journey id: lower-case letters and digits joined by single hyphens, 1 to 40 characters.
 * Requires: id is any text.
 * Ensures: true only for kebab case within the cap, with no leading, trailing or doubled hyphen; never throws.
 */
export function isJourneyId(id: string): boolean {
  return id.length <= ID_CAP && /^[a-z0-9-]+$/.test(id) && !id.startsWith('-') && !id.endsWith('-') && !id.includes('--');
}

/** The problems of an id: kebab case, 1 to 40 characters. */
function idProblems(id: unknown): string[] {
  if (typeof id !== 'string') return ['id is not text'];
  if (!isJourneyId(id)) return [`id must be lower-case letters and digits joined by single hyphens, at most ${ID_CAP} characters`];
  return [];
}

/** The problems of the fields a proposal and a stored journey share: id, title, why and failures. */
function sharedProblems(entry: Record<string, unknown>): string[] {
  const { id, title, why, failures } = entry;
  const problems = [...idProblems(id), ...journeyTextProblems('title', title, JOURNEY_CAPS.title), ...journeyTextProblems('why', why, JOURNEY_CAPS.why)];
  if (!Array.isArray(failures)) return [...problems, 'failures is not a list'];
  const list: readonly unknown[] = failures;
  if (list.length < 1 || list.length > FAILURES_MAX) problems.push(`failures has ${list.length} entries; it needs 1 to ${FAILURES_MAX}`);
  list.forEach((f, k) => problems.push(...journeyTextProblems(`failure ${k + 1}`, f, JOURNEY_CAPS.failure)));
  return problems;
}

/** How a problem names journey `index` (from 0): by its id when the id is well formed and holds no secret, else by position. */
function entryName(entry: unknown, index: number): string {
  const id = isPlain(entry) ? entry.id : undefined;
  return typeof id === 'string' && !idProblems(id).length && !scanSecrets(id).length ? `journey ${index + 1} (${id})` : `journey ${index + 1}`;
}

/** The journeys of a proposal file's value: the list itself, or the `journeys` list of an object; null for anything else. */
function proposalEntries(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (isPlain(value) && Array.isArray(value.journeys)) return value.journeys;
  return null;
}

/**
 * Checks a proposed list, as `journeys propose --file` parsed it: a JSON list of journeys, or an object whose `journeys`
 * is one, each `{ id, title, why, failures[, first] }`. Gives the journeys, or every problem named by journey, field and
 * rule, never by the text that broke it.
 * Requires: value is what JSON.parse gave, or anything else.
 * Ensures: ok only for 1 to 30 journeys with unique ids, every field within its rules and at most one first; never throws.
 */
export function checkProposal(value: unknown): { ok: true; journeys: ProposedJourney[] } | { ok: false; problems: string[] } {
  const entries = proposalEntries(value);
  if (entries === null) return { ok: false, problems: ['the file holds neither a list of journeys nor an object with a journeys list'] };
  if (entries.length < 1 || entries.length > JOURNEYS_MAX) return { ok: false, problems: [`the list has ${entries.length} journeys; it needs 1 to ${JOURNEYS_MAX}`] };
  const problems: string[] = [];
  const journeys: ProposedJourney[] = [];
  const seen = new Map<string, number>();
  entries.forEach((entry, index) => {
    const name = entryName(entry, index);
    if (!isPlain(entry)) { problems.push(`${name}: not an object`); return; }
    const own = [...Object.keys(entry).filter((k) => !PROPOSAL_KEYS.includes(k)).map(() => 'a field that is not id, title, why, failures or first'), ...sharedProblems(entry)];
    const { id, title, why, failures, first = false } = entry;
    if (typeof first !== 'boolean') own.push('first is neither true nor false');
    const earlier = typeof id === 'string' ? seen.get(id) : undefined;
    if (earlier !== undefined) own.push(`the id is already journey ${earlier}`);
    if (typeof id === 'string' && earlier === undefined) seen.set(id, index + 1);
    if (own.length) { problems.push(...[...new Set(own)].map((p) => `${name}: ${p}`)); return; }
    if (typeof id === 'string' && typeof title === 'string' && typeof why === 'string' && Array.isArray(failures) && typeof first === 'boolean') {
      journeys.push({ id, title, why, failures: failures.filter((f): f is string => typeof f === 'string'), first });
    }
  });
  if (journeys.filter((j) => j.first).length > 1) problems.push('more than one journey is marked first; mark at most one, the hardest');
  return problems.length ? { ok: false, problems } : { ok: true, journeys };
}

const isDate = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
/** Which side a stored answer says was wrong, or null for anything else. */
const wrongOf = (v: unknown): JourneyAnswer['wrong'] | null => (v === 'test' ? 'test' : v === 'app' ? 'app' : null);

/** Whether v is a commit as git names one: 40 or 64 lower-case hex digits. */
const isCommit = (v: unknown): v is string => typeof v === 'string' && (v.length === 40 || v.length === 64) && /^[0-9a-f]+$/.test(v);
/** Whether v is a date as toISOString writes it. */
const isIsoDate = (v: unknown): v is string => isDate(v) && new Date(v).toISOString() === v;
const BREAK_KEYS: readonly (keyof JourneyBreak)[] = ['at', 'commit', 'outcome', 'reason'];

/** The stored break when `value` is one: exactly its keys, an ISO date, a commit, an outcome, and a reason that is null exactly when the outcome is caught or survived; null otherwise. */
function asBreak(value: unknown): JourneyBreak | null {
  if (!isPlain(value) || Object.keys(value).length !== BREAK_KEYS.length || !BREAK_KEYS.every((k) => Object.hasOwn(value, k))) return null;
  const { at, commit, outcome, reason } = value;
  const o = BREAK_OUTCOMES.find((x) => x === outcome);
  const r = reason === null ? null : BREAK_REASONS.find((x) => x === reason);
  if (!isIsoDate(at) || !isCommit(commit) || o === undefined || r === undefined) return null;
  if ((o === 'cannot-tell') !== (r !== null)) return null;
  return { at, commit, outcome: o, reason: r };
}

/** The problems of one stored journey's own fields beyond those a proposal has. */
function storedProblems(entry: Record<string, unknown>): string[] {
  const { status, first, test, question, answer, broke } = entry;
  const problems = sharedProblems(entry);
  if (!STATUSES.some((s) => s === status)) problems.push('status is not one of proposed, accepted, dropped, building, passing, disputed');
  if (typeof first !== 'boolean') problems.push('first is neither true nor false');
  if (test !== null) problems.push(...journeyTextProblems('test', test, JOURNEY_CAPS.path));
  if (status === 'passing' && test === null) problems.push('a passing journey names no test');
  if (question !== null) problems.push(...journeyTextProblems('question', question, JOURNEY_CAPS.reason + 60));
  if (status === 'disputed' && question === null) problems.push('a disputed journey holds no question');
  if (answer !== null && (!isPlain(answer) || wrongOf(answer.wrong) === null || !isDate(answer.at) || (answer.note !== null && journeyTextProblems('note', answer.note, JOURNEY_CAPS.note).length))) problems.push('answer is neither null nor a person\'s answer');
  if (broke !== null && asBreak(broke) === null) problems.push('broke is neither null nor a break with at, commit, outcome and reason');
  if (broke !== null && status !== 'passing') problems.push('a journey that is not passing holds a break');
  const unknown = Object.keys(entry).filter((k) => !JOURNEY_KEYS.some((j) => j === k));
  if (unknown.length) problems.push('a field the journey list does not have');
  return problems;
}

/** The stored journey when its fields pass storedProblems; null otherwise. */
function asJourney(entry: Record<string, unknown>): Journey | null {
  const { id, title, why, failures, status, first, test, question, answer, broke } = entry;
  const s = STATUSES.find((x) => x === status);
  if (typeof id !== 'string' || typeof title !== 'string' || typeof why !== 'string' || !Array.isArray(failures) || s === undefined || typeof first !== 'boolean') return null;
  const wrong = isPlain(answer) ? wrongOf(answer.wrong) : null;
  const a = isPlain(answer) && wrong !== null && isDate(answer.at) ? { wrong, note: typeof answer.note === 'string' ? answer.note : null, at: answer.at } : null;
  return { id, title, why, failures: failures.filter((f): f is string => typeof f === 'string'), status: s, first, test: typeof test === 'string' ? test : null, question: typeof question === 'string' ? question : null, answer: a, broke: asBreak(broke) };
}

const RUN_KEYS: readonly (keyof JourneyRun)[] = ['at', 'commit', 'passed', 'ms', 'dirty'];

/** The stored run when `value` is one: exactly its keys, a date as toISOString writes it, a 40- or 64-digit lower-case hex commit, booleans and a whole number of milliseconds; null otherwise. */
function asRun(value: unknown): JourneyRun | null {
  if (!isPlain(value) || Object.keys(value).length !== RUN_KEYS.length || !RUN_KEYS.every((k) => Object.hasOwn(value, k))) return null;
  const { at, commit, passed, ms, dirty } = value;
  if (!isIsoDate(at) || !isCommit(commit)) return null;
  if (typeof passed !== 'boolean' || typeof dirty !== 'boolean' || typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) return null;
  return { at, commit, passed, ms, dirty };
}

/** The version problem of a stored list, or null for version 1, 2 or 3. */
function versionProblem(version: unknown): string | null {
  if (version === 1 || version === 2 || version === JOURNEYS_VERSION) return null;
  if (typeof version === 'number' && Number.isSafeInteger(version) && version > JOURNEYS_VERSION) return `version ${version} was written by a newer factory; this one reads versions 1 to ${JOURNEYS_VERSION}`;
  return `version is not 1, 2 or ${JOURNEYS_VERSION}`;
}

/**
 * Reads journeys.json's text: the list, null (no file) when text is null, or the first problem found, the whole file
 * refused. A problem never quotes the file. A version 1 file, written before runs were kept, reads with no run; a
 * version 1 or 2 file, written before breaks were kept, reads with no break on any journey.
 * Requires: text is the file's text, or null when there is no file.
 * Ensures: ok only for version 1 (no run key), 2 (a run key, null or a valid run) or 3 (as 2, and a broke key on each journey, null or a valid break on a passing journey) with a valid checked stamp, at most 30 valid journeys, unique ids, at most one first and at most one building or disputed; never throws.
 */
export function readJourneys(text: unknown): JourneysRead {
  const refuse = (problem: string): JourneysRead => ({ ok: false, problem });
  try {
    if (text === null) return { ok: true, list: null };
    if (typeof text !== 'string') return refuse('the file is not text');
    let store: unknown;
    try { store = JSON.parse(text); } catch { return refuse('not valid JSON'); }
    if (!isPlain(store)) return refuse('the top level is not an object');
    const { version, checked, journeys } = store;
    const wrong = versionProblem(version);
    if (wrong !== null) return refuse(wrong);
    if (version === 1 && Object.hasOwn(store, 'run')) return refuse('a version 1 file holds no run');
    if (version !== 1 && !Object.hasOwn(store, 'run')) return refuse('run is missing; it is null or the last run');
    const run = version !== 1 && store.run !== null ? asRun(store.run) : null;
    if (version !== 1 && store.run !== null && run === null) return refuse('run is neither null nor a run with at, commit, passed, ms and dirty');
    if (checked !== null && !(isPlain(checked) && isDate(checked.at))) return refuse('checked is neither null nor { at } with a date');
    if (!Array.isArray(journeys)) return refuse('journeys is not a list');
    const entries: readonly unknown[] = journeys;
    if (entries.length > JOURNEYS_MAX) return refuse(`there are ${entries.length} journeys; at most ${JOURNEYS_MAX}`);
    const list: Journey[] = [];
    for (const [index, entry] of entries.entries()) {
      const name = entryName(entry, index);
      if (!isPlain(entry)) return refuse(`${name}: not an object`);
      const hasBreak = Object.hasOwn(entry, 'broke');
      if (version !== JOURNEYS_VERSION && hasBreak) return refuse(`${name}: a version 1 or 2 file holds no break`);
      if (version === JOURNEYS_VERSION && !hasBreak) return refuse(`${name}: broke is missing; it is null or the last break`);
      const full = hasBreak ? entry : { ...entry, broke: null };
      const [problem] = storedProblems(full);
      if (problem !== undefined) return refuse(`${name}: ${problem}`);
      const journey = asJourney(full);
      if (journey === null) return refuse(`${name}: cannot be read`);
      if (list.some((j) => j.id === journey.id)) return refuse(`${name}: the id is listed twice`);
      list.push(journey);
    }
    if (list.filter((j) => j.first).length > 1) return refuse('more than one journey is marked first');
    if (list.filter((j) => j.status === 'building' || j.status === 'disputed').length > 1) return refuse('more than one journey is building or disputed');
    if (checked === null && list.some((j) => j.status !== 'proposed' && j.status !== 'passing')) return refuse('the list is not checked, yet a journey is past proposed');
    if (checked !== null && list.some((j) => j.status === 'proposed')) return refuse('the list is checked, yet a journey is still proposed');
    return { ok: true, list: { checked: isPlain(checked) && typeof checked.at === 'string' ? { at: checked.at } : null, journeys: list, run } };
  } catch {
    return refuse('the file cannot be read');
  }
}

/**
 * journeys.json's text for a list: 2-space JSON and a trailing newline, the version (3) first, each journey with only
 * the keys of the format in a fixed order (its last break, null when there is none, last), and the last run (null when
 * there is none) at the end.
 * Requires: list is a JourneyList.
 * Ensures: readJourneys of the result gives the list back; never throws.
 */
export function journeysText(list: JourneyList): string {
  const breakOf = (b: JourneyBreak | null) => (b === null ? null : Object.fromEntries(BREAK_KEYS.map((k) => [k, b[k]])));
  const journeys = list.journeys.map((j) => Object.fromEntries(JOURNEY_KEYS.map((k) => [k, k === 'broke' ? breakOf(j.broke) : j[k]])));
  const run = list.run === null ? null : Object.fromEntries(RUN_KEYS.map((k) => [k, list.run?.[k]]));
  return `${JSON.stringify({ version: JOURNEYS_VERSION, checked: list.checked, journeys, run }, null, 2)}\n`;
}
