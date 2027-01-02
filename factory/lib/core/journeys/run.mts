// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { journeysCommand, shortCommit } from './config.mts';
import { decideJourneysNext } from './steps.mts';
import type { JourneyRun } from './config.mts';
import type { JourneyList } from './list.mts';
import type { JourneyRefusal, JourneySave } from './steps.mts';

// ---------------------------------------------------------------- one command runs the journey suite (#722)

// `journeys run`: runs `journeys.command` in the main checkout with the declared services up, outside the list's lock,
// then stores the run as the list's `run` (only the last one is kept). A run changes no journey's status, so it is
// allowed while a journey is building or disputed. `journeys pass` rests on it (journeyRunRefusal). Source: Addy
// Osmani, "Testing for coding agents", 2026-12-20: make the hardest journey pass with one command.

/** What `journeys run` does when it is not refused: run this command. */
export interface JourneysRunPlan {
  readonly kind: 'run';
  readonly command: string;
}

const NO_LIST = (self: string): JourneyRefusal => ({ kind: 'refuse', rule: 'no-list', message: `There is no journey list yet; propose one first: ${self} journeys propose --file <json file>.` });

/**
 * `run`, before anything runs: refused with no list, before a person checked it (the sentence `next` gives), and when
 * main's config sets no `journeys.command` (with the line to add); else the command to run.
 * Requires: list is the stored list or null; cfg is main's config; self names the job program.
 * Ensures: a plan only for a checked list and a configured command; never throws.
 */
export function decideJourneysRun(list: JourneyList | null, cfg: unknown, self: string): JourneyRefusal | JourneysRunPlan {
  if (!list) return NO_LIST(self);
  const next = decideJourneysNext(list, self);
  if (next.kind === 'refuse') return next;
  const command = journeysCommand(cfg);
  if (!command) return { kind: 'refuse', rule: 'no-command', message: 'No journey command is configured, so there is nothing to run; add the one command that runs the journey tests to factory/factory.config.json: "journeys": { "command": "<the command>" }.' };
  return { kind: 'run', command };
}

/**
 * The lines `journeys run` prints after a run: `Journey suite passed in <n> s on <short sha>.` or `Journey suite failed
 * in <n> s on <short sha>; its output is above.`, a sentence when the tree had uncommitted changes, then a `NEXT:` line:
 * commit and run again after a dirty run; `journeys pass` for the building journey after a pass; after a failure with a
 * journey building, fix the test and run again or `journeys dispute`; otherwise what `next` says.
 * Requires: list is the list after the run was stored; run is that run; self names the job program.
 * Ensures: two or three lines, the last starting with `NEXT:`; never quotes the command's output; never throws.
 */
export function journeysRunLines(list: JourneyList, run: JourneyRun, self: string): string[] {
  const seconds = (run.ms / 1000).toFixed(1);
  const head = run.passed ? `Journey suite passed in ${seconds} s on ${shortCommit(run.commit)}.` : `Journey suite failed in ${seconds} s on ${shortCommit(run.commit)}; its output is above.`;
  const lines = [head];
  if (run.dirty) lines.push('The working tree had uncommitted changes to tracked files, so journeys pass will not rest on this run.');
  const building = list.journeys.find((j) => j.status === 'building');
  const next = decideJourneysNext(list, self);
  if (run.dirty) lines.push(`NEXT: commit the changes, then run it again: ${self} journeys run.`);
  else if (building && run.passed) lines.push(`NEXT: ${self} journeys pass ${building.id} --test <path of its test>.`);
  else if (building) lines.push(`NEXT: fix journey ${building.id}'s test and run the suite again (${self} journeys run); if the test is right and the application looks wrong: ${self} journeys dispute ${building.id} --reason "<one line>".`);
  else if (!run.passed) lines.push('NEXT: a journey test fails; find it in the output above, and fix the application or open a job for it.');
  else lines.push(`NEXT: ${next.message}`);
  return lines;
}

/**
 * Stores a finished run as the list's last run, under the lock after the run, on the list read again then; nothing
 * else changes. Refused when the list is gone.
 * Requires: list is the stored list read under the lock, or null; run is the finished run; self names the job program.
 * Ensures: a save differs from list only in `run`, and its message is journeysRunLines joined by line breaks; never throws.
 */
export function recordJourneysRun(list: JourneyList | null, run: JourneyRun, self: string): JourneyRefusal | JourneySave {
  if (!list) return NO_LIST(self);
  const saved: JourneyList = { ...list, run };
  return { kind: 'save', list: saved, message: journeysRunLines(saved, run, self).join('\n') };
}
