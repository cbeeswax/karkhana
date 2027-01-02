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
const KEYS: readonly string[] = ['command', 'timeoutMs', 'breaks', 'break', 'restore'];
/** How `journeys break` disables a journey's feature (#723): not at all (`off`), by the two variables the suite reads (`env`), or by main's break and restore commands around the suite (`commands`). */
export type JourneyBreaks = 'off' | 'env' | 'commands';
const BREAKS: readonly JourneyBreaks[] = ['off', 'env', 'commands'];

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
 * `command` (text on one line, at most 300 characters, no control character; empty means none), `timeoutMs` (a whole
 * number of milliseconds from 1,000 to 86,400,000), `breaks` (off, env or commands), and `break` and `restore` (as
 * `command`; both set exactly when `breaks` is commands). A break needs `command`. A problem never quotes a command.
 * Requires: nothing; any value is taken for cfg.
 * Ensures: [] for a config without `journeys` or with a valid block, else one plain sentence per problem; never throws.
 */
export function journeysConfigProblems(cfg: unknown): string[] {
  const block = isPlain(cfg) ? cfg.journeys : undefined;
  if (block === undefined) return [];
  if (!isPlain(block)) return ['journeys must be an object such as { "command": "npx playwright test" }.'];
  const problems: string[] = [];
  if (Object.keys(block).some((k) => !KEYS.includes(k))) problems.push('journeys takes only command, timeoutMs, breaks, break and restore.');
  const { command, timeoutMs, breaks } = block;
  problems.push(...commandProblems('command', command, 'the one shell command that runs the journey tests'));
  problems.push(...commandProblems('break', block.break, 'the shell command that disables one journey\'s feature'));
  problems.push(...commandProblems('restore', block.restore, 'the shell command that puts the feature back'));
  const mode = BREAKS.find((b) => b === breaks);
  if (breaks !== undefined && mode === undefined) problems.push('journeys.breaks must be off, env or commands.');
  const set = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';
  if (mode === 'commands' && !(set(block.break) && set(block.restore))) problems.push('journeys.breaks is commands, so journeys.break and journeys.restore must both be set: the command that disables a journey\'s feature and the one that puts it back.');
  if (mode !== 'commands' && (set(block.break) || set(block.restore))) problems.push('journeys.break and journeys.restore run only when journeys.breaks is commands; set breaks to commands, or remove them.');
  if ((mode === 'env' || mode === 'commands') && !set(command)) problems.push('journeys.breaks needs journeys.command, the suite a break runs.');
  if (timeoutMs !== undefined && !wholeIn(timeoutMs, JOURNEY_TIMEOUT.min, JOURNEY_TIMEOUT.max)) problems.push(`journeys.timeoutMs must be a whole number of milliseconds from ${JOURNEY_TIMEOUT.min} to ${JOURNEY_TIMEOUT.max}.`);
  return problems;
}

/** The problems of one of the block's commands, `journeys.<key>`: text on one line, at most 300 characters, no control character; never quoted. */
function commandProblems(key: string, value: unknown, what: string): string[] {
  if (value === undefined) return [];
  if (typeof value !== 'string') return [`journeys.${key} must be text: ${what}, or "" for none.`];
  if (codePoints(value) > JOURNEY_COMMAND_CAP) return [`journeys.${key} is ${codePoints(value)} characters; the cap is ${JOURNEY_COMMAND_CAP}.`];
  if (NOTE_CONTROL.test(value)) return [`journeys.${key} must be one line with no control character.`];
  return [];
}

/**
 * How main's config breaks a journey on purpose (#723): `journeys.breaks` with the break and restore commands trimmed;
 * off, with no commands, when the block is not valid.
 * Requires: nothing; any value is taken for cfg.
 * Ensures: commands only in commands mode, and then both non-empty; never throws.
 */
export function journeysBreakConfig(cfg: unknown): { readonly mode: JourneyBreaks; readonly breakCommand: string; readonly restoreCommand: string } {
  const off = { mode: 'off', breakCommand: '', restoreCommand: '' } as const;
  if (journeysConfigProblems(cfg).length) return off;
  const block = isPlain(cfg) ? cfg.journeys : undefined;
  if (!isPlain(block)) return off;
  const mode = BREAKS.find((b) => b === block.breaks) ?? 'off';
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  return mode === 'commands' ? { mode, breakCommand: text(block.break), restoreCommand: text(block.restore) } : { mode, breakCommand: '', restoreCommand: '' };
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
