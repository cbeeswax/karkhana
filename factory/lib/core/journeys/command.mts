// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { JOURNEYS_NAME } from './list.mts';
import type { JourneyRefusal } from './steps.mts';

// ---------------------------------------------------------------- the journeys command line (#722)

/** A flag's value as the job program reads it: the text after it, or true when bare. */
type FlagInput = string | true;

/** The journeys step a command line asks for, with its words and flags read. */
export type JourneysStep =
  | { readonly kind: 'propose'; readonly file: string; readonly again: boolean }
  | { readonly kind: 'show' }
  | { readonly kind: 'check'; readonly drops: string[]; readonly first: string | undefined }
  | { readonly kind: 'next' }
  | { readonly kind: 'start'; readonly id: string }
  | { readonly kind: 'brief' }
  | { readonly kind: 'run' }
  | { readonly kind: 'break'; readonly id: string | undefined }
  | { readonly kind: 'pass'; readonly id: string; readonly test: string }
  | { readonly kind: 'dispute'; readonly id: string; readonly reason: string }
  | { readonly kind: 'answer'; readonly id: string; readonly wrong: string; readonly note: string | undefined };

export const JOURNEYS_USAGE = 'Usage: journeys propose --file <json file> [--again] | show | check [--drop <id>]... [--first <id>] | next | start <id> | brief | run | break [<id>] | pass <id> --test <path> | dispute <id> --reason "<one line>" | answer <id> --wrong test|app [--note "<one line>"]';

// Per step: how many words after it (an id, none, or an id that may be left out), the flags it takes, and which of them
// are bare (take no value).
const STEPS: Readonly<Record<string, { readonly words: 0 | 1 | 'optional'; readonly flags: readonly string[]; readonly bare?: readonly string[]; readonly repeat?: readonly string[] }>> = {
  propose: { words: 0, flags: ['file', 'again'], bare: ['again'] },
  show: { words: 0, flags: [] },
  check: { words: 0, flags: ['drop', 'first'], repeat: ['drop'] },
  next: { words: 0, flags: [] },
  start: { words: 1, flags: [] },
  brief: { words: 0, flags: [] },
  run: { words: 0, flags: [] },
  break: { words: 'optional', flags: [] },
  pass: { words: 1, flags: ['test'] },
  dispute: { words: 1, flags: ['reason'] },
  answer: { words: 1, flags: ['wrong', 'note'] },
};
const REQUIRED: Readonly<Record<string, string>> = { propose: 'file', pass: 'test', dispute: 'reason', answer: 'wrong' };

const usage = (message: string): JourneyRefusal => ({ kind: 'refuse', rule: 'usage', message });
/** The usage sentence for a step given the wrong number of words. */
const wordsMessage = (step: string, words: 0 | 1 | 'optional'): string =>
  `journeys ${step} ${words === 'optional' ? 'takes at most one journey id' : words ? 'needs one journey id' : 'takes no journey id'}. ${JOURNEYS_USAGE}`;

/**
 * Reads a `journeys` command line: the step, its id and its flags, or a usage refusal for an unknown step, a wrong
 * number of words, a flag the step does not take, a flag without its value, a flag given twice that may be given once,
 * or a missing required flag. A refusal never quotes what was typed.
 * Requires: words are the words after `journeys`; repeated is every flag in command-line order.
 * Ensures: a step only when every word and flag fits it; never throws.
 */
export function decideJourneysLine(words: readonly string[], repeated: readonly (readonly [string, FlagInput])[]): JourneyRefusal | JourneysStep {
  const [step = '', ...rest] = words;
  const rule = Object.hasOwn(STEPS, step) ? STEPS[step] : undefined;
  if (!rule) return usage(JOURNEYS_USAGE);
  if (rule.words === 'optional' ? rest.length > 1 : rest.length !== rule.words) return usage(wordsMessage(step, rule.words));
  const stray = repeated.find(([flag]) => !rule.flags.includes(flag));
  if (stray) return usage(rule.flags.length ? `journeys ${step} takes only ${rule.flags.map((f) => `--${f}`).join(', ')}.` : `journeys ${step} takes no option.`);
  const bare = rule.bare ?? [];
  const valueless = repeated.find(([flag, value]) => !bare.includes(flag) && value === true);
  if (valueless) return usage(`--${valueless[0]} needs a value.`);
  const valued = repeated.find(([flag, value]) => bare.includes(flag) && value !== true);
  if (valued) return usage(`--${valued[0]} takes no value.`);
  const twice = rule.flags.find((f) => !(rule.repeat ?? []).includes(f) && repeated.filter(([flag]) => flag === f).length > 1);
  if (twice) return usage(`--${twice} may be given once.`);
  const need = REQUIRED[step];
  const text = (flag: string): string | undefined => { const hit = repeated.find(([f]) => f === flag)?.[1]; return typeof hit === 'string' ? hit : undefined; };
  if (need !== undefined && text(need) === undefined) return usage(`journeys ${step} needs --${need}.`);
  const id = rest[0] ?? '';
  switch (step) {
    case 'propose': return { kind: 'propose', file: text('file') ?? '', again: repeated.some(([f]) => f === 'again') };
    case 'check': return { kind: 'check', drops: repeated.flatMap(([f, v]) => (f === 'drop' && typeof v === 'string' ? [v] : [])), first: text('first') };
    case 'start': return { kind: 'start', id };
    case 'pass': return { kind: 'pass', id, test: text('test') ?? '' };
    case 'dispute': return { kind: 'dispute', id, reason: text('reason') ?? '' };
    case 'answer': return { kind: 'answer', id, wrong: text('wrong') ?? '', note: text('note') };
    case 'next': return { kind: 'next' };
    case 'brief': return { kind: 'brief' };
    case 'run': return { kind: 'run' };
    case 'break': return { kind: 'break', id: rest[0] };
    default: return { kind: 'show' };
  }
}

/**
 * The sentence a journeys command stops with when journeys.json cannot be read: by the read error's code, or by
 * readJourneys' problem with how to repair the file. Never quotes the file.
 * Requires: why is the read error's code or readJourneys' problem.
 * Ensures: one sentence that says nothing was changed; never throws.
 */
export function journeysUnreadable(why: { readonly code: string } | { readonly problem: string }): string {
  if ('code' in why) return `${JOURNEYS_NAME} cannot be read (${why.code}). Nothing was changed.`;
  return `${JOURNEYS_NAME} cannot be read: ${why.problem}. Nothing was changed. Fix the file by hand, or restore it with git checkout ${JOURNEYS_NAME}.`;
}

/**
 * The sentence a journeys command stops with when journeys.json could not be written.
 * Requires: code is the write error's code.
 * Ensures: one sentence that says the list was not changed; never throws.
 */
export function journeysWriteFailure(code: string): string {
  return `Could not write ${JOURNEYS_NAME} (${code}); the list was not changed.`;
}

/**
 * The sentence `journeys propose` stops with when its file cannot be used: not readable (by the error's code) or not
 * JSON. Never quotes the file or its path.
 * Requires: why is the read error's code, or 'json' when the text did not parse.
 * Ensures: one sentence that says nothing was stored; never throws.
 */
export function proposalUnreadable(why: { readonly code: string } | 'json'): string {
  return why === 'json' ? 'The proposal file is not valid JSON; nothing was stored.' : `The proposal file cannot be read (${why.code}); nothing was stored.`;
}
