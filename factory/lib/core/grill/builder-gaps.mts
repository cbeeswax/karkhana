// Part of factory/lib/core.mts: the grill area (#578), whose public names grill/index.mts lists.
// builder-gaps.md: the gaps of a spec check that the builder closes while building.
// Callers import from core.mts, not from here.
import { isPlain } from '../values.mts';
import { fenced, letters } from '../markdown.mts';
import { probe } from '../spec/index.mts';
import type { Probe } from '../spec/index.mts';

/**
 * builder-gaps.md (#399): the gaps of spec check round `round` that the builder closes while building, each with its id
 * (G<round>.<n>) and the item's text as the spec check wrote it. Pure; never throws.
 */
export function renderBuilderGaps(grill: unknown, round: unknown): string {
  const all: readonly unknown[] = isPlain(grill) && Array.isArray(grill.items) ? grill.items : [];
  const items = all.filter((it): it is Record<string, unknown> => isPlain(it) && it.section === 'gap');
  const lines = [
    '# Gaps the builder closes',
    '',
    `The spec check (grill-${round}.md) found only gaps that change no interface, data shape or decision, so the job went to build instead of another spec round. Close each one while you build, as its recommendation says. In your build note, name each gap's id and say how you closed it, or why you recorded it as a known gap instead.`,
  ];
  for (const it of items) lines.push('', `## G${round}.${it.n}`, '', String(it.quote ?? '').trim());
  return `${lines.join('\n')}\n`;
}

const GAP_HEADING = /^## (G\d+\.\d+)[ \t]*$/;
// A list item that opens with a gap id, bare or in ** or backticks, then a colon or space: the id and what follows it.
const GAP_ANSWER = /^[ \t]*[-*] [*`]{0,2}(G\d+\.\d+)[*`]{0,2}[:. ](.*)$/;
const ANSWER_LETTERS = 10;

/** The gap ids builder-gaps.md hands to the builder: its "## G<round>.<n>" headings outside a code block, in order, each once. */
export function builderGapIds(gaps: unknown): string[] {
  const ids: string[] = [];
  for (const { line, inFence } of fenced(typeof gaps === 'string' ? gaps : '')) {
    const id = inFence ? undefined : GAP_HEADING.exec(line)?.[1];
    if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * What fails the gate because the build note does not answer a gap the spec check handed to the builder (#638): one
 * problem per id in builder-gaps.md with no list item in the note that opens with the id and says, in at least ten
 * letters, how it was closed. Whether the code closes the gap is not checked. [] when `gaps` is not text (the job has
 * no builder-gaps.md) or names no gap. Pure; never throws; takes its argument whole.
 * arg: { gaps, note, file }
 */
export function unansweredBuilderGaps(arg: unknown): Probe[] {
  try {
    if (!isPlain(arg)) return [];
    const ids = builderGapIds(arg.gaps);
    if (!ids.length) return [];
    const file = typeof arg.file === 'string' ? arg.file : 'the build note';
    const answered = new Set<string>();
    for (const { line, inFence } of fenced(typeof arg.note === 'string' ? arg.note : '')) {
      const found = inFence ? null : GAP_ANSWER.exec(line);
      if (found?.[1] !== undefined && letters(found[2] ?? '') >= ANSWER_LETTERS) answered.add(found[1]);
    }
    return ids.filter((id) => !answered.has(id)).map((id) => probe('builder-gap-unanswered',
      `${file} does not answer ${id}, a gap builder-gaps.md handed to the builder. Add a list item that opens with the id and says how you closed it, or why it is recorded as a known gap, such as "- ${id}: closed. The empty list returns null in src/app.js."`));
  } catch {
    return [];
  }
}
