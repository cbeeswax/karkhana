// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { NOTE_CONTROL, codePoints } from '../context/notes.mts';
import { isPlain, wholeIn } from '../values.mts';

// ---------------------------------------------------------------- the journey suite's command (#722)

// `journeys.command` in main's config: the one shell command that runs the project's journey tests, run as a check's
// command is (through the shell, with the checks' environment), with the declared services up, and stopped after
// `journeys.timeoutMs`. `journeys run` runs it and stores the last run in journeys.json; `journeys pass` rests on it.

/** The cap in characters of `journeys.command`. */
export const JOURNEY_COMMAND_CAP = 300;
/** The default and the bounds of `journeys.timeoutMs`: 30 minutes, from 1 second to 24 hours. */
export const JOURNEY_TIMEOUT = { default: 1_800_000, min: 1000, max: 86_400_000 } as const;
const KEYS: readonly string[] = ['command', 'timeoutMs'];

/** The stored last run of the journey suite: when it started, on which commit, whether it passed, how long, and whether the tree had uncommitted changes to tracked files. */
export interface JourneyRun {
  at: string;
  commit: string;
  passed: boolean;
  ms: number;
  dirty: boolean;
}

/** The rule behind a refusal of `journeys pass` that the last run gives. */
export type JourneyRunRule = 'run-missing' | 'run-failed' | 'run-stale' | 'run-dirty';

/**
 * What is wrong with the `journeys` block of the config, for job.mjs's start-up check: it must be an object with only
 * `command` (text on one line, at most 300 characters, no control character; empty means none) and `timeoutMs` (a whole
 * number of milliseconds from 1,000 to 86,400,000). A problem never quotes the command.
 * Requires: nothing; any value is taken for cfg.
 * Ensures: [] for a config without `journeys` or with a valid block, else one plain sentence per problem; never throws.
 */
export function journeysConfigProblems(cfg: unknown): string[] {
  const block = isPlain(cfg) ? cfg.journeys : undefined;
  if (block === undefined) return [];
  if (!isPlain(block)) return ['journeys must be an object such as { "command": "npx playwright test" }.'];
  const problems: string[] = [];
  if (Object.keys(block).some((k) => !KEYS.includes(k))) problems.push('journeys takes only command and timeoutMs.');
  const { command, timeoutMs } = block;
  if (command !== undefined) {
    if (typeof command !== 'string') problems.push('journeys.command must be text: the one shell command that runs the journey tests, or "" for none.');
    else if (codePoints(command) > JOURNEY_COMMAND_CAP) problems.push(`journeys.command is ${codePoints(command)} characters; the cap is ${JOURNEY_COMMAND_CAP}.`);
    else if (NOTE_CONTROL.test(command)) problems.push('journeys.command must be one line with no control character.');
  }
  if (timeoutMs !== undefined && !wholeIn(timeoutMs, JOURNEY_TIMEOUT.min, JOURNEY_TIMEOUT.max)) problems.push(`journeys.timeoutMs must be a whole number of milliseconds from ${JOURNEY_TIMEOUT.min} to ${JOURNEY_TIMEOUT.max}.`);
  return problems;
}

/**
 * The journey command main's config sets: `journeys.command` trimmed, or '' when there is none or the block is not valid.
 * Requires: nothing; any value is taken for cfg.
 * Ensures: '' or a command that journeysConfigProblems accepts; never throws.
 */
export function journeysCommand(cfg: unknown): string {
  if (journeysConfigProblems(cfg).length) return '';
  const block = isPlain(cfg) ? cfg.journeys : undefined;
  const command = isPlain(block) ? block.command : undefined;
  return typeof command === 'string' ? command.trim() : '';
}

/**
 * The time limit of a journey run: `journeys.timeoutMs` when it is valid, else the default, 30 minutes.
 * Requires: nothing; any value is taken for cfg.
 * Ensures: a whole number within JOURNEY_TIMEOUT's bounds; never throws.
 */
export function journeysTimeoutMs(cfg: unknown): number {
  const block = isPlain(cfg) ? cfg.journeys : undefined;
  const value = isPlain(block) ? block.timeoutMs : undefined;
  return wholeIn(value, JOURNEY_TIMEOUT.min, JOURNEY_TIMEOUT.max) ? value : JOURNEY_TIMEOUT.default;
}

/** The first 12 characters of a commit, as checks.mjs names one. */
export const shortCommit = (commit: string): string => commit.slice(0, 12);

/**
 * Why the last run does not let `journeys pass` through, or null when it does: none stored, on another commit than
 * `head` (or no head), on uncommitted changes, or failed. Each sentence ends with the line to run.
 * Requires: run is the stored run or null; head is HEAD of the main checkout, or null outside git; self names the job program.
 * Ensures: null only for a passing run on head with a clean tree; never throws.
 */
export function journeyRunRefusal(run: JourneyRun | null, head: string | null, self: string): { readonly rule: JourneyRunRule; readonly message: string } | null {
  const again = `${self} journeys run`;
  if (run === null) return { rule: 'run-missing', message: `A journey passes only on a passing run of the journey suite, and none is recorded; run it first: ${again}.` };
  if (run.commit !== head) return { rule: 'run-stale', message: `The last run of the journey suite was on commit ${shortCommit(run.commit)}, not the current one; run it again: ${again}.` };
  if (run.dirty) return { rule: 'run-dirty', message: `The last run of the journey suite was on uncommitted changes; commit and run again: ${again}.` };
  if (!run.passed) return { rule: 'run-failed', message: `The last run of the journey suite failed; fix it and run it again: ${again}.` };
  return null;
}
