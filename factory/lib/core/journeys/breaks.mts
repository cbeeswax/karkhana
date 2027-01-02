// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { journeyRunRefusal, journeysBreakConfig, journeysCommand, shortCommit } from './config.mts';
import { decideJourneysNext, shownId } from './steps.mts';
import type { Journey, JourneyBreak, JourneyBreakOutcome, JourneyBreakReason, JourneyList } from './list.mts';
import type { JourneyRefusal, JourneySave } from './steps.mts';

// ---------------------------------------------------------------- break each journey on purpose once (#723)

// `journeys break [<id>]`: for each passing journey (or the one named), disable the feature it covers in the way main's
// config states (`journeys.breaks`: `env` sets FACTORY_BREAK_JOURNEY and FACTORY_BREAK_JOURNEY_TEST for the suite;
// `commands` also runs `journeys.break` before the suite and `journeys.restore` after it), run the journey suite once,
// and record on the journey whether the suite failed (`caught`), passed anyway (`survived`) or cannot tell. A journey
// that still passes with its feature disabled has a test that does not check the feature. Advisory: nothing in the gate,
// routing or approval reads it. Source: Addy Osmani, "Testing for coding agents", 2026-12-20: break the feature on
// purpose and see the test fail.

/** The variables a break sets for the break, suite and restore commands: the journey's id and its test's path. */
export const BREAK_ENV = { id: 'FACTORY_BREAK_JOURNEY', test: 'FACTORY_BREAK_JOURNEY_TEST' } as const;

/** What `journeys break` does when it is not refused: break these journeys in order, on this commit, with these commands. */
export interface JourneysBreakPlan {
  readonly kind: 'break';
  readonly mode: 'env' | 'commands';
  readonly commit: string;
  readonly journeys: readonly { readonly id: string; readonly test: string }[];
  readonly command: string;
  readonly breakCommand: string;
  readonly restoreCommand: string;
}

/** What the command found before any break: HEAD of the main checkout (null outside git), and whether tracked files have uncommitted changes, the journey list left out. */
export interface BreakFacts {
  readonly head: string | null;
  readonly dirty: boolean;
}

/** What one break ran and found: the break command's exit code (null in env mode), the suite's exit and whether it ran out of time (`services` when a service was not ready, `skipped` after a failed break), the restore command's exit code (null in env mode), and whether tracked files were clean after it. */
export interface BreakRunFacts {
  readonly breakCode: number | null;
  readonly suite: { readonly code: number; readonly timedOut: boolean } | 'services' | 'skipped';
  readonly restoreCode: number | null;
  readonly clean: boolean;
}

/** One journey's break as the command measured it: the journey, the test it had, and the break to record. */
export interface JourneyBreakResult {
  readonly id: string;
  readonly test: string;
  readonly broke: JourneyBreak;
}

const refuse = (rule: JourneyRefusal['rule'], message: string): JourneyRefusal => ({ kind: 'refuse', rule, message });
const NO_LIST = (self: string): JourneyRefusal => refuse('no-list', `There is no journey list yet; propose one first: ${self} journeys propose --file <json file>.`);
const CONFIG = 'factory/factory.config.json';

/** The clause that says why the last run does not let a break through. */
function runClause(rule: string, run: JourneyList['run']): string {
  if (rule === 'run-missing' || run === null) return 'none is recorded';
  if (rule === 'run-stale') return `the last run was on commit ${shortCommit(run.commit)}, not the current one`;
  if (rule === 'run-dirty') return 'the last run was on uncommitted changes';
  return 'the last run failed';
}

/** The journeys a break without an id breaks: every passing journey with a test, in list order. */
const passingWithTest = (list: JourneyList): { id: string; test: string }[] =>
  list.journeys.flatMap((j) => (j.status === 'passing' && j.test !== null ? [{ id: j.id, test: j.test }] : []));

/**
 * `break [<id>]`, before anything runs: refused with no list; before a person checked it; when `journeys.breaks` is off
 * (with the lines to add); with no `journeys.command`; for an id that is unknown or not passing; with no passing journey;
 * unless the last run of the suite passed on HEAD with a clean tree (the rule journeyRunRefusal names), so a failure
 * means the break and nothing else; and when tracked files have uncommitted changes now. A disputed journey does not
 * stop it: a break changes no status. Else the plan: the journeys to break, in list order, and the commands.
 * Requires: list is the stored list or null; id is the id typed or undefined; cfg is main's config; facts are the main checkout's; self names the job program.
 * Ensures: a plan only with a configured mode and command, at least one passing journey with a test, a passing clean run on facts.head and a clean tree; never throws.
 */
export function decideJourneysBreak(list: JourneyList | null, input: { readonly id: string | undefined; readonly cfg: unknown; readonly self: string }, facts: BreakFacts): JourneyRefusal | JourneysBreakPlan {
  const { id, cfg, self } = input;
  if (!list) return NO_LIST(self);
  const next = decideJourneysNext(list, self);
  if (next.kind === 'refuse') return next;
  const breaks = journeysBreakConfig(cfg);
  const command = journeysCommand(cfg);
  if (breaks.mode === 'off') return refuse('breaks-off', `Breaking journeys on purpose is off; say how the suite disables a journey's feature in ${CONFIG}: "journeys": { "breaks": "env" } when the suite reads ${BREAK_ENV.id} itself, or "breaks": "commands" with a "break" command that disables the feature and a "restore" command that puts it back.`);
  if (!command) return refuse('no-command', `No journey command is configured, so there is no suite to run under a break; add the one command that runs the journey tests to ${CONFIG}: "journeys": { "command": "<the command>" }.`);
  let journeys = passingWithTest(list);
  if (id !== undefined) {
    const journey: Journey | undefined = list.journeys.find((j) => j.id === id);
    if (!journey) return refuse('unknown-journey', `The list has no journey ${shownId(id)}.`);
    if (journey.status !== 'passing' || journey.test === null) return refuse('not-passing', `Journey ${id} is ${journey.status}, not passing; only a passing journey with a test is broken on purpose.`);
    journeys = [{ id, test: journey.test }];
  }
  if (!journeys.length) return refuse('nothing-passing', `No journey passes with a test yet, so there is nothing to break. ${next.message}`);
  const stale = journeyRunRefusal(list.run, facts.head, self);
  if (stale) return refuse(stale.rule, `A break needs a passing run of the journey suite on the current commit with a clean tree, so a failure means the break and nothing else; ${runClause(stale.rule, list.run)}. Run it first: ${self} journeys run.`);
  if (facts.dirty || facts.head === null) return refuse('tree-dirty', 'The main checkout has uncommitted changes to tracked files, perhaps a break that was never put back; commit or discard them first (git status lists them), then break again.');
  return { kind: 'break', mode: breaks.mode, commit: facts.head, journeys, command, breakCommand: breaks.breakCommand, restoreCommand: breaks.restoreCommand };
}

/**
 * What one break found: `cannot-tell` with `restore-failed` when the restore failed or tracked files are not clean after
 * it (then the command stops: no other journey is broken); `break-failed` when the break command failed; `services` when
 * a service was not ready; `timeout` when the suite ran out of time; else `caught` when the suite failed and `survived`
 * when it passed.
 * Requires: facts are what one break ran and found.
 * Ensures: reason is null exactly when the outcome is caught or survived; stop only for restore-failed; never throws.
 */
export function breakOutcome(facts: BreakRunFacts): { readonly outcome: JourneyBreakOutcome; readonly reason: JourneyBreakReason | null; readonly stop: boolean } {
  const cannot = (reason: JourneyBreakReason) => ({ outcome: 'cannot-tell', reason, stop: reason === 'restore-failed' } as const);
  if ((facts.restoreCode !== null && facts.restoreCode !== 0) || !facts.clean) return cannot('restore-failed');
  if (facts.breakCode !== null && facts.breakCode !== 0) return cannot('break-failed');
  if (facts.suite === 'services') return cannot('services');
  if (facts.suite === 'skipped') return cannot('break-failed');
  if (facts.suite.timedOut) return cannot('timeout');
  return facts.suite.code !== 0 ? { outcome: 'caught', reason: null, stop: false } : { outcome: 'survived', reason: null, stop: false };
}

const REASONS: Readonly<Record<JourneyBreakReason, string>> = {
  'break-failed': 'the break command failed, so the suite did not run; its output is above',
  timeout: 'the suite ran past journeys.timeoutMs and was stopped',
  services: 'a service was not ready, so the suite did not run',
  'restore-failed': 'tracked files were left changed, or the restore command failed; its output is above',
};

/** The result line of one break. */
function resultLine(r: JourneyBreakResult): string {
  if (r.broke.outcome === 'caught') return `${r.id}: caught (the suite failed with the feature disabled)`;
  if (r.broke.outcome === 'survived') return `${r.id}: STILL PASSES with its feature disabled; its test does not check the feature`;
  return `${r.id}: cannot tell (${r.broke.reason === null ? 'no reason was recorded' : REASONS[r.broke.reason]})`;
}

/**
 * The lines `journeys break` prints at the end: one per journey broken, one per break not recorded (`skipped`), a loud
 * sentence when it stopped because a restore failed, the summary `Journeys broken on purpose: N caught, M still pass, K
 * cannot tell.`, and a `NEXT:` line: put the checkout back after a stop; a job that strengthens each journey that still
 * passes; break again after a cannot tell; else what `next` says.
 * Requires: list is the list after the breaks were stored; results are in the order broken; skipped are ids of results not recorded; self names the job program.
 * Ensures: the last line starts with `NEXT:`; never quotes a command or its output; never throws.
 */
export function journeysBreakLines(list: JourneyList, results: readonly JourneyBreakResult[], facts: { readonly skipped: readonly string[]; readonly stopped: boolean; readonly self: string }): string[] {
  const { skipped, stopped, self } = facts;
  const count = (o: JourneyBreakOutcome): number => results.filter((r) => r.broke.outcome === o).length;
  const lines = results.map(resultLine);
  for (const id of skipped) lines.push(`Journey ${id} is gone from the list or no longer passing with the same test, so its break was not recorded.`);
  const last = results.at(-1);
  if (stopped && last) lines.push(`STOPPED: the main checkout may still hold the break of journey ${last.id}, because tracked files were left changed or the restore failed. Look with git status and put it back by hand; no other journey was broken.`);
  lines.push(`Journeys broken on purpose: ${count('caught')} caught, ${count('survived')} still pass, ${count('cannot-tell')} cannot tell.`);
  const survived = results.filter((r) => r.broke.outcome === 'survived').map((r) => r.id);
  if (stopped) lines.push(`NEXT: put the main checkout back by hand (git status lists what changed), then break again: ${self} journeys break.`);
  else if (survived.length) lines.push(`NEXT: ${survived.length === 1 ? `journey ${survived[0]} still passes` : `journeys ${survived.join(', ')} still pass`} with the feature disabled; start a job that strengthens each one's test so it fails when its feature is disabled: ${self} create --title "Journey test: <its title> does not fail when its feature is disabled" --body "<the journey, its test path, and how the break disables the feature>".`);
  else if (count('cannot-tell')) lines.push(`NEXT: fix what kept the break from telling (above), then break that journey again: ${self} journeys break <id>.`);
  else lines.push(`NEXT: ${decideJourneysNext(list, self).message}`);
  return lines;
}

/**
 * Stores the breaks, under the lock after every run, on the list read again then: each result becomes its journey's
 * `broke`, replacing an earlier one, when the journey is still passing with the same test; any other result is skipped
 * and said so. Nothing else changes. Refused when the list is gone.
 * Requires: list is the stored list read under the lock, or null; results are in the order broken; stopped says a restore failed; self names the job program.
 * Ensures: a save differs from list only in the `broke` of journeys still passing with the test they were broken with, and its message is journeysBreakLines joined by line breaks; never throws.
 */
export function recordJourneyBreaks(list: JourneyList | null, results: readonly JourneyBreakResult[], facts: { readonly stopped: boolean; readonly self: string }): JourneyRefusal | JourneySave {
  if (!list) return NO_LIST(facts.self);
  const kept = (r: JourneyBreakResult): boolean => list.journeys.some((j) => j.id === r.id && j.status === 'passing' && j.test === r.test);
  const last = new Map(results.filter(kept).map((r) => [r.id, r.broke]));
  const saved: JourneyList = { ...list, journeys: list.journeys.map((j) => ({ ...j, broke: last.get(j.id) ?? j.broke })) };
  const skipped = results.filter((r) => !kept(r)).map((r) => r.id);
  return { kind: 'save', list: saved, message: journeysBreakLines(saved, results, { skipped, stopped: facts.stopped, self: facts.self }).join('\n') };
}
