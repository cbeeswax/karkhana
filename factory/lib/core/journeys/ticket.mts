// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { journeyGlobs } from '../paths.mts';
import { JOURNEYS_NAME } from './list.mts';
import { journeysCommand } from './config.mts';
import { decideJourneysNext } from './steps.mts';
import type { Journey, JourneyList } from './list.mts';
import type { JourneyRefusal } from './steps.mts';

// ---------------------------------------------------------------- the building journey's ticket (#722)

// `journeys brief`: the ticket that builds the building journey's test as an ordinary job. The body holds the testing
// article's criteria for a journey test and is built only from the journey's stored fields, which readJourneys and
// checkProposal already checked (one line each, within its cap, no secret, no personal data), and from the config's
// journeyTests patterns, which `journeys pass` prints the same way, and from `journeys.command`, which the config check
// holds to one line of at most 300 characters.

/** The source the ticket's criteria come from. */
const SOURCE = 'Addy Osmani, "Testing for coding agents", 2026-12-20, https://addyo.substack.com/p/testing-for-coding-agents';

/** The ticket for the building journey: its title, its Markdown body, and the lines `journeys brief` prints. */
export interface JourneyTicket {
  readonly kind: 'ticket';
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly lines: string[];
}

/** The acceptance criterion on where the test file goes: the journeyTests patterns, or that a person must add one. */
function placeCriterion(globs: readonly string[]): string {
  if (!globs.length) return 'The test file is placed in one folder chosen for journey tests. No `journeyTests` pattern is set yet, so a person must add one for that folder to `factory/factory.config.json`; the job does not edit that file.';
  return `The test file is placed where a \`journeyTests\` pattern matches it: ${globs.map((g) => `\`${g}\``).join(', ')}.`;
}

/** The acceptance criterion on how the test runs: with the configured journey command, or the project's existing test command. */
function runCriterion(command: string): string {
  return command ? `The test runs with the project's journey command, \`${command}\`, with no manual step.` : 'The test runs with the project\'s existing test command, with no manual step.';
}

/** The paragraph on a person's answer to an earlier dispute, or none. */
function answerLines(journey: Journey): string[] {
  const a = journey.answer;
  if (!a) return [];
  const said = a.wrong === 'test'
    ? 'A person answered an earlier dispute: the test was wrong, not the application. Write the test again so it checks what the application should do.'
    : 'A person answered an earlier dispute: the application was wrong, not the test. Keep the test and fix the application so the test passes; this is the one change to the application\'s behaviour that criterion 8 allows.';
  return ['## A person\'s answer', '', said, ...(a.note === null ? [] : ['', `Their note: ${a.note}`]), ''];
}

/**
 * The ticket that builds one journey's test as an ordinary job: the title `Journey test: <title>` and a Markdown body
 * with what to write and why, the ways it can fail, the testing article's acceptance criteria (the test file placed
 * where a journeyTests pattern of cfg matches it, or a person adds one, and run by cfg's journey command when one is
 * set), what to do when the test fails, a person's
 * answer to an earlier dispute when one is recorded, and the trace to the article and the journey list.
 * Requires: journey is a stored journey, as readJourneys gives it; cfg is the factory config.
 * Ensures: the same text for the same input; only the journey's stored fields, the config's patterns and its journey command are quoted; never throws.
 */
export function journeyTicket(journey: Journey, cfg: unknown): { readonly title: string; readonly body: string } {
  const criteria = [
    'The test walks the journey from start to end as a user would, and asserts the outcome at more than one point, not only at the end.',
    'Each way it can fail listed above would make the test fail.',
    'The test creates (seeds) the data it needs, and does not depend on data another test left behind.',
    'The test waits for a condition, never for a fixed time.',
    'The test finds elements by role, label or test id, not by page structure.',
    runCriterion(journeysCommand(cfg)),
    placeCriterion(journeyGlobs(cfg)),
    'The change adds the test and what it needs to run (framework setup, seed helpers), and does not change the application\'s behaviour to make the test pass.',
  ];
  const body = [
    `Write one end-to-end journey test for the critical journey "${journey.title}".`,
    '',
    `Why it matters: ${journey.why}`,
    '',
    '## Ways it can fail',
    '',
    'Cover each of these with an assertion:',
    '',
    ...journey.failures.map((f) => `- ${f}`),
    '',
    '## Acceptance criteria',
    '',
    ...criteria.map((c, i) => `${i + 1}. ${c}`),
    '',
    '## When the test fails',
    '',
    'If the new test fails and the application looks wrong, do not change the application and do not weaken the test: stop the job as blocked with a one-line reason. Whether the test is wrong or the application goes to a person.',
    '',
    ...answerLines(journey),
    `Trace: ${SOURCE}; journey ${journey.id} in ${JOURNEYS_NAME}.`,
  ].join('\n');
  return { title: `Journey test: ${journey.title}`, body };
}

/**
 * `brief`: the ticket for the one building journey, as the lines to print: `TITLE:`, `BODY:` and the body, then a
 * `NEXT:` line that says to start a job from it with `create --title --body`, then (after `journeys run` when cfg sets a
 * journey command) `journeys pass` when it merges or
 * `journeys dispute` when it blocks because the new test fails. Read-only. Refused with no list, before a person
 * checked it, while a journey is disputed, and when no journey is building.
 * Requires: list is the stored list or null; cfg is the factory config; self names the job program.
 * Ensures: a ticket only for the building journey, its first line `TITLE:` and its last `NEXT:`; never quotes typed text; never throws.
 */
export function decideJourneysBrief(list: JourneyList | null, cfg: unknown, self: string): JourneyRefusal | JourneyTicket {
  const next = decideJourneysNext(list, self);
  if (next.kind === 'refuse') return next;
  if (next.kind === 'wait') return { kind: 'refuse', rule: 'waits-for-person', message: `Journey ${next.id} is disputed and waits for a person to answer; there is no ticket to build until then: ${self} journeys answer ${next.id} --wrong test|app [--note "<one line>"].` };
  const journey = next.kind === 'building' ? list?.journeys.find((j) => j.id === next.id) : undefined;
  if (!journey) return { kind: 'refuse', rule: 'not-building', message: `No journey is building, so there is no ticket; run ${self} journeys next, then ${self} journeys start <id> for the journey it names.` };
  const { title, body } = journeyTicket(journey, cfg);
  const id = journey.id;
  const nextLine = `NEXT: start a job from this ticket and run it like any other job: ${self} create --title "<the TITLE text>" --body "<the BODY text>". When that job merges: ${journeysCommand(cfg) ? `${self} journeys run, then ` : ''}${self} journeys pass ${id} --test <path of the new test>. If it blocks because the new test fails and the application looks wrong: ${self} journeys dispute ${id} --reason "<one line>".`;
  return { kind: 'ticket', id, title, body, lines: [`TITLE: ${title}`, 'BODY:', ...body.split('\n'), nextLine] };
}
