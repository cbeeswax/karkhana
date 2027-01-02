// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { journeyGlobs, matchesAny } from '../paths.mts';
import { scanSecrets } from '../secrets.mts';
import { JOURNEYS_NAME, JOURNEY_CAPS, checkProposal, isJourneyId, journeyTextProblems } from './list.mts';
import { journeyRunRefusal, journeysCommand, shortCommit } from './config.mts';
import type { Journey, JourneyAnswer, JourneyBreakOutcome, JourneyList, JourneyStatus } from './list.mts';

// ---------------------------------------------------------------- the journey list's steps (#722)

// Each step of `job.mjs journeys` as a pure decision: what it refuses, with a rule name the bench counts, or the list to
// save and the line to print. `check` and `answer` are a person's steps, never the orchestrator's, as approve-human is.

/** The rule behind a refusal of a journeys step. */
export type JourneyRule =
  | 'usage'
  | 'no-list'
  | 'invalid-proposal'
  | 'already-checked'
  | 'unchecked'
  | 'waits-for-person'
  | 'unknown-journey'
  | 'second-building'
  | 'out-of-order'
  | 'not-building'
  | 'not-disputed'
  | 'invalid-text'
  | 'bad-drop'
  | 'bad-first'
  | 'no-first'
  | 'nothing-kept'
  | 'test-path'
  | 'test-missing'
  | 'test-unlisted'
  | 'no-command'
  | 'run-missing'
  | 'run-failed'
  | 'run-stale'
  | 'run-dirty'
  | 'breaks-off'
  | 'not-passing'
  | 'nothing-passing'
  | 'tree-dirty';

/** A refused step: its rule and the one sentence the command stops with. */
export interface JourneyRefusal {
  readonly kind: 'refuse';
  readonly rule: JourneyRule;
  readonly message: string;
}

/** A step that changes the list: the list to save and what to print. */
export interface JourneySave {
  readonly kind: 'save';
  readonly list: JourneyList;
  readonly message: string;
}

/** What `next` names: the journey to build (`build`, or `building` when one already is), a wait for a person, or the end. */
export type JourneyNext =
  | { readonly kind: 'build'; readonly id: string; readonly message: string }
  | { readonly kind: 'building'; readonly id: string; readonly message: string }
  | { readonly kind: 'wait'; readonly id: string; readonly message: string }
  | { readonly kind: 'done'; readonly message: string };

const refuse = (rule: JourneyRule, message: string): JourneyRefusal => ({ kind: 'refuse', rule, message });
const NO_LIST = (self: string): JourneyRefusal => refuse('no-list', `There is no journey list yet; propose one first: ${self} journeys propose --file <json file>.`);
const CHECK_LINE = (self: string): string => `${self} journeys check [--drop <id>]... [--first <id>]`;
const ANSWER_LINE = (self: string, id: string): string => `${self} journeys answer ${id} --wrong test|app [--note "<one line>"]`;
const with_ = (list: JourneyList, id: string, change: (j: Journey) => Journey): JourneyList => ({ ...list, journeys: list.journeys.map((j) => (j.id === id ? change(j) : j)) });
const inStatus = (list: JourneyList, status: JourneyStatus): Journey | undefined => list.journeys.find((j) => j.status === status);
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The refusal while a dispute waits for a person: nothing but the answer may change. */
function disputeWaits(list: JourneyList, self: string): JourneyRefusal | null {
  const disputed = inStatus(list, 'disputed');
  return disputed ? refuse('waits-for-person', `Journey ${disputed.id} is disputed and waits for a person to answer; nothing else changes until then: ${ANSWER_LINE(self, disputed.id)}.`) : null;
}

/**
 * `propose`: stores a proposed list, every journey `proposed`, and clears `checked`. Refused with every problem when the
 * proposal breaks a rule, while a dispute waits, and once a person checked the list unless `again`, which keeps each
 * `passing` journey whose id is still proposed (its test, first mark and last break with it). The last run of the suite is kept.
 * Requires: list is the stored list or null; proposal is the parsed file; self names the job program.
 * Ensures: a save holds only proposed journeys and kept passing ones, checked null; never throws.
 */
export function decideJourneysPropose(list: JourneyList | null, proposal: unknown, facts: { readonly again: boolean; readonly self: string }): JourneyRefusal | JourneySave {
  if (list) {
    const waits = disputeWaits(list, facts.self);
    if (waits) return waits;
    if (list.checked && !facts.again) return refuse('already-checked', `A person already checked the journey list; to replace it, propose again with --again, which keeps the passing journeys still listed.`);
  }
  const checked = checkProposal(proposal);
  if (!checked.ok) return refuse('invalid-proposal', `The proposed list was not stored: ${checked.problems.join('; ')}.`);
  const kept = new Map((facts.again && list ? list.journeys : []).filter((j) => j.status === 'passing').map((j) => [j.id, j]));
  // The proposal's first mark wins; without one, a kept passing journey keeps its own.
  const marked = checked.journeys.some((p) => p.first);
  const journeys = checked.journeys.map((p): Journey => {
    const old = kept.get(p.id);
    return { id: p.id, title: p.title, why: p.why, failures: p.failures, status: old ? 'passing' : 'proposed', first: marked ? p.first : (old?.first ?? false), test: old?.test ?? null, question: null, answer: null, broke: old?.broke ?? null };
  });
  const still = journeys.filter((j) => j.status === 'passing').length;
  const keptNote = still ? ` (${plural(still, 'passing journey')} kept)` : '';
  return { kind: 'save', list: { checked: null, journeys, run: list?.run ?? null }, message: `Stored ${plural(journeys.length, 'proposed journey')} in ${JOURNEYS_NAME}${keptNote}. A person checks the list next, never the orchestrator: ${CHECK_LINE(facts.self)}.` };
}

/**
 * `check`, a person's step: every proposed journey becomes accepted except those dropped, one journey is marked first
 * (`first`, else the one the proposal marked, if kept), and `checked` is stamped `now`.
 * Requires: drops are ids; now is an ISO time; self names the job program.
 * Ensures: a save has no proposed journey, exactly one first among the kept ones, and checked set; never throws.
 */
export function decideJourneysCheck(list: JourneyList | null, input: { readonly drops: readonly string[]; readonly first: string | undefined; readonly now: string; readonly self: string }): JourneyRefusal | JourneySave {
  if (!list) return NO_LIST(input.self);
  if (list.checked) return refuse('already-checked', `A person already checked the journey list on ${list.checked.at}; to change it, propose again with --again.`);
  const proposed = new Set(list.journeys.filter((j) => j.status === 'proposed').map((j) => j.id));
  const badDrop = input.drops.find((id) => !proposed.has(id));
  if (badDrop !== undefined) return refuse('bad-drop', `--drop names ${shownId(badDrop)}, which is not a proposed journey.`);
  const kept = list.journeys.filter((j) => !input.drops.includes(j.id));
  if (!kept.length) return refuse('nothing-kept', 'The check would drop every journey; keep at least one.');
  if (input.first !== undefined && !kept.some((j) => j.id === input.first)) return refuse('bad-first', `--first names ${shownId(input.first)}, which is not a kept journey.`);
  const first = input.first ?? kept.find((j) => j.first)?.id;
  if (first === undefined) return refuse('no-first', 'Name the hardest journey, built first, with --first <id>.');
  const journeys = list.journeys.map((j): Journey => ({
    ...j,
    status: j.status !== 'proposed' ? j.status : input.drops.includes(j.id) ? 'dropped' : 'accepted',
    first: j.id === first,
  }));
  const accepted = journeys.filter((j) => j.status === 'accepted').length;
  return { kind: 'save', list: { ...list, checked: { at: input.now }, journeys }, message: `A person checked the journey list: ${accepted} accepted, ${new Set(input.drops).size} dropped; ${first} is built first. (journeys check is a person's step; the orchestrator never runs it.) Next: ${input.self} journeys next.` };
}

/**
 * How a refusal names an id given on the command line: the id when it is well formed and holds no secret, else "the id
 * given"; never the text typed otherwise.
 * Requires: id is the text typed.
 * Ensures: a journey id or "the id given"; never throws.
 */
export function shownId(id: string): string {
  return isJourneyId(id) && !scanSecrets(id).length ? id : 'the id given';
}

/**
 * `next`: the one journey to build now. Refused with no list and before a person checked it; while a journey is
 * disputed it names none and says the question waits for a person; a building journey is named again; else the first
 * journey, then the others in list order; `done` when none is left to build.
 * Requires: self names the job program.
 * Ensures: names at most one journey; never throws.
 */
export function decideJourneysNext(list: JourneyList | null, self: string): JourneyRefusal | JourneyNext {
  if (!list) return NO_LIST(self);
  if (!list.checked) return refuse('unchecked', `No journey is built before a person checks the list: ${CHECK_LINE(self)}.`);
  const disputed = inStatus(list, 'disputed');
  if (disputed) return { kind: 'wait', id: disputed.id, message: `No journey to build now: journey ${disputed.id}'s new test fails, and the question, is the test wrong or the app, waits for a person: ${ANSWER_LINE(self, disputed.id)}.` };
  const building = inStatus(list, 'building');
  if (building) return { kind: 'building', id: building.id, message: `Journey ${building.id} is building; finish it first: its ticket is ${self} journeys brief; then ${self} journeys pass ${building.id} --test <path>, or ${self} journeys dispute ${building.id} --reason "<one line>".` };
  const accepted = list.journeys.filter((j) => j.status === 'accepted');
  const pick = accepted.find((j) => j.first) ?? accepted[0];
  if (!pick) return { kind: 'done', message: `Every accepted journey passes (${plural(list.journeys.filter((j) => j.status === 'passing').length, 'journey')}); nothing is left to build.` };
  return { kind: 'build', id: pick.id, message: `Build journey ${pick.id} now${pick.first ? ', the hardest, first' : ''}: ${pick.title}. Run: ${self} journeys start ${pick.id}.` };
}

/** The journey named `id`, or the refusal for an id the list does not hold. */
function find(list: JourneyList, id: string): Journey | JourneyRefusal {
  return list.journeys.find((j) => j.id === id) ?? refuse('unknown-journey', `The list has no journey ${shownId(id)}.`);
}
const isRefusal = (x: object): x is JourneyRefusal => 'kind' in x && x.kind === 'refuse';

/**
 * `start`: marks the journey `next` names `building`, and no other: refused while another is building, for a journey
 * out of turn, and whenever `next` is refused or waits.
 * Requires: self names the job program.
 * Ensures: a save has exactly one building journey, the one next named; never throws.
 */
export function decideJourneysStart(list: JourneyList | null, id: string, self: string): JourneyRefusal | JourneySave {
  if (!list) return NO_LIST(self);
  const next = decideJourneysNext(list, self);
  if (next.kind === 'refuse') return next;
  const journey = find(list, id);
  if (isRefusal(journey)) return journey;
  if (next.kind === 'wait') return refuse('waits-for-person', `Journey ${next.id} is disputed and waits for a person to answer; nothing else changes until then: ${ANSWER_LINE(self, next.id)}.`);
  if (next.kind === 'building') return refuse(next.id === id ? 'out-of-order' : 'second-building', next.id === id ? `Journey ${id} is already building.` : `Journey ${next.id} is already building; pass or dispute it before starting ${id}.`);
  if (next.kind === 'done') return refuse('out-of-order', `Journey ${id} is ${journey.status}; nothing is left to build.`);
  if (next.id !== id) return refuse('out-of-order', `Journey ${id} is not the one to build now; next names ${next.id}.`);
  return { kind: 'save', list: with_(list, id, (j) => ({ ...j, status: 'building' })), message: `Journey ${id} is building. Next, its ticket: ${self} journeys brief; when the job built from it merges: ${self} journeys pass ${id} --test <path>.` };
}

/** The refusal unless `id` is the building journey. */
function building(list: JourneyList, id: string, self: string): Journey | JourneyRefusal {
  const waits = disputeWaits(list, self);
  if (waits) return waits;
  const journey = find(list, id);
  if (isRefusal(journey)) return journey;
  if (journey.status !== 'building') return refuse('not-building', `Journey ${id} is ${journey.status}, not building; only the building journey can pass or be disputed.`);
  return journey;
}

/** What the command found: whether the test path is a regular file in the checkout, and HEAD of the main checkout (null outside git). */
export interface TestFacts {
  readonly present: boolean;
  readonly head: string | null;
}

/**
 * A test path as the repository writes it: backslashes read as forward slashes, none leading, no drive, no `.` or `..`
 * segment, one clean line within the cap; null when it is none.
 * Requires: path is the --test text.
 * Ensures: a path relative to the repository root, or null; never throws.
 */
export function journeyTestPath(path: string): string | null {
  const p = path.replace(/\\/g, '/');
  if (journeyTextProblems('test', p, JOURNEY_CAPS.path).length || /^[A-Za-z]:/.test(p)) return null;
  return p.split('/').every((s) => s !== '' && s !== '.' && s !== '..') ? p : null;
}

/** The journeyTests line to add for `path`: the patterns there now and one for the test's folder (`<folder>/**`), or the path itself at the root. */
function patternLine(path: string, globs: readonly string[]): string {
  const cut = path.lastIndexOf('/');
  const pattern = cut > 0 ? `${path.slice(0, cut)}/**` : path;
  return `"journeyTests": ${JSON.stringify([...globs, pattern])}`;
}

/**
 * `pass`: the building journey's test passes. Refused for any other journey, for a path that is not a repository path
 * or not a file in the checkout, and for one that matches no `journeyTests` pattern (matchesAny, as the gate reads
 * them), with the line to add to factory/factory.config.json. With `journeys.command` set, refused unless the last run
 * of the suite passed, on HEAD, with a clean tree (journeyRunRefusal); with none, the message says no run was checked.
 * Records the test; the journey is `passing`, with no break recorded yet.
 * Requires: cfg is the factory config; facts say whether the path is a file in the checkout and name HEAD; self names the job program.
 * Ensures: a save changes only that journey, to passing with its test and broke null; never throws.
 */
export function decideJourneysPass(list: JourneyList | null, input: { readonly id: string; readonly test: string; readonly cfg: unknown; readonly self: string }, facts: TestFacts): JourneyRefusal | JourneySave {
  if (!list) return NO_LIST(input.self);
  const journey = building(list, input.id, input.self);
  if (isRefusal(journey)) return journey;
  const path = journeyTestPath(input.test);
  if (path === null) return refuse('test-path', '--test needs a path inside the repository, relative to its root, on one line and with no secret or personal data.');
  if (!facts.present) return refuse('test-missing', `${path} is not a file in the checkout; write the journey's test there first.`);
  const globs = journeyGlobs(input.cfg);
  if (!matchesAny(path, globs)) return refuse('test-unlisted', `${path} matches no journeyTests pattern, so the gate would not hold it as a journey test; add this line to factory/factory.config.json: ${patternLine(path, globs)}.`);
  const command = journeysCommand(input.cfg);
  const stale = command ? journeyRunRefusal(list.run, facts.head, input.self) : null;
  if (stale) return refuse(stale.rule, stale.message);
  const saved = with_(list, input.id, (j) => ({ ...j, status: 'passing', test: path, broke: null }));
  const next = decideJourneysNext(saved, input.self);
  const unchecked = command ? '' : ' No journey command is configured, so no run of the suite was checked.';
  return { kind: 'save', list: saved, message: `Journey ${input.id} passes with ${path}.${unchecked} ${next.message}` };
}

/**
 * `dispute`: the building journey's new test fails. The journey is `disputed`, its question is "is the test wrong or
 * the app?" with the reason, and nothing else may change until a person answers.
 * Requires: reason is the --reason text; self names the job program.
 * Ensures: a save changes only that journey, to disputed with its question; never throws.
 */
export function decideJourneysDispute(list: JourneyList | null, input: { readonly id: string; readonly reason: string; readonly self: string }): JourneyRefusal | JourneySave {
  if (!list) return NO_LIST(input.self);
  const journey = building(list, input.id, input.self);
  if (isRefusal(journey)) return journey;
  const problems = journeyTextProblems('reason', input.reason, JOURNEY_CAPS.reason);
  if (problems.length) return refuse('invalid-text', `The dispute was not recorded: ${problems.join('; ')}.`);
  const question = `Is the test wrong or the app? ${input.reason.trim()}`;
  return { kind: 'save', list: with_(list, input.id, (j) => ({ ...j, status: 'disputed', question, answer: null })), message: `Journey ${input.id} is disputed and waits for a person: is the test wrong or the app? Nothing else changes until a person answers: ${ANSWER_LINE(input.self, input.id)}.` };
}

/**
 * `answer`, a person's step: records which was wrong, the test or the app, with an optional note; the disputed journey
 * is `building` again.
 * Requires: wrong is the --wrong value; note is the --note text or undefined; now is an ISO time; self names the job program.
 * Ensures: a save changes only that journey, to building with the answer; never throws.
 */
export function decideJourneysAnswer(list: JourneyList | null, input: { readonly id: string; readonly wrong: string; readonly note: string | undefined; readonly now: string; readonly self: string }): JourneyRefusal | JourneySave {
  if (!list) return NO_LIST(input.self);
  const journey = find(list, input.id);
  if (isRefusal(journey)) return journey;
  if (journey.status !== 'disputed') return refuse('not-disputed', `Journey ${input.id} is ${journey.status}; only a disputed journey takes an answer.`);
  const wrong = input.wrong === 'test' ? 'test' : input.wrong === 'app' ? 'app' : null;
  if (wrong === null) return refuse('usage', '--wrong must be test or app.');
  const problems = input.note === undefined ? [] : journeyTextProblems('note', input.note, JOURNEY_CAPS.note);
  if (problems.length) return refuse('invalid-text', `The answer was not recorded: ${problems.join('; ')}.`);
  const answer: JourneyAnswer = { wrong, note: input.note === undefined ? null : input.note.trim(), at: input.now };
  const fix = wrong === 'test' ? 'fix the test' : 'fix the app, not the test';
  return { kind: 'save', list: with_(list, input.id, (j) => ({ ...j, status: 'building', answer })), message: `A person answered for journey ${input.id}: the ${wrong} is wrong. It is building again: ${fix}, from the ticket ${input.self} journeys brief, which now holds the answer; then ${input.self} journeys pass ${input.id} --test <path>. (journeys answer is a person's step; the orchestrator never runs it.)` };
}

const BROKE_SHOWN: Readonly<Record<JourneyBreakOutcome, string>> = { caught: 'broken on purpose: caught', survived: 'still passes when broken', 'cannot-tell': 'break: cannot tell' };
const SHOW_ORDER: readonly [JourneyStatus, string][] = [['disputed', 'Disputed'], ['building', 'Building'], ['accepted', 'Accepted'], ['proposed', 'Proposed'], ['passing', 'Passing'], ['dropped', 'Dropped']];

/**
 * `show`: the list by status (a passing journey's last break on purpose named when it has one), then the next step on
 * one `NEXT:` line. Read-only.
 * Requires: self names the job program.
 * Ensures: the last line starts with `NEXT:`; never throws.
 */
export function journeysShowLines(list: JourneyList | null, self: string): string[] {
  if (!list) return ['No journey list yet.', `NEXT: propose the list of critical journeys: ${self} journeys propose --file <json file>`];
  const lines = [list.checked ? `Journey list, checked by a person on ${list.checked.at}:` : 'Journey list, not checked by a person yet:'];
  for (const [status, heading] of SHOW_ORDER) {
    const group = list.journeys.filter((j) => j.status === status);
    if (!group.length) continue;
    lines.push(`${heading}:`);
    for (const j of group) {
      const extra = [j.first ? 'first' : '', j.test ? `test ${j.test}` : '', j.status === 'disputed' && j.question ? j.question : '', j.answer && j.status !== 'disputed' ? `a person said the ${j.answer.wrong} was wrong` : '', j.status === 'passing' && j.broke ? BROKE_SHOWN[j.broke.outcome] : ''].filter(Boolean);
      lines.push(`  - ${j.id}: ${j.title}${extra.length ? ` (${extra.join('; ')})` : ''}`);
    }
  }
  if (list.run) lines.push(`Last run of the journey suite: ${list.run.passed ? 'passed' : 'failed'} on ${list.run.at}, commit ${shortCommit(list.run.commit)}${list.run.dirty ? ', on uncommitted changes' : ''}.`);
  const next = decideJourneysNext(list, self);
  lines.push(`NEXT: ${list.checked ? next.message : `a person checks the list, never the orchestrator: ${CHECK_LINE(self)}`}`);
  return lines;
}
