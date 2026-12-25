// Part of factory/lib/core.mts: the text area (#578), whose public names text/index.mts lists.
// The brief's "## Test strength" section (#674): how far the project's checks can verify this job (rateTestStrength),
// and what that asks of the spec writer, the builder and the approver. Pure functions, no I/O. Callers import from
// core.mts, not from here.
import { isPlain } from '../values.mts';
import type { TestStrength } from '../types.mts';

/** The briefs that carry the section: the full brief (null, which the approver reads), the spec's and the builder's. */
export const STRENGTH_ROLES: readonly (string | null)[] = [null, 'spec', 'builder'];

const MEANING: Record<TestStrength['level'], string> = {
  strong: "The project's checks can be trusted to verify this job.",
  fair: "The project's checks verify this job only in part.",
  weak: "The project's checks cannot be trusted to verify this job.",
};

/** What a weak rating asks of each reader, by brief role (null: the full brief, which the approver reads). */
const WEAK_ASKS: Record<string, string> = {
  spec: 'Keep the change small, and plan the tests before the code: each acceptance criterion names the test that proves it.',
  builder: 'Make the smallest change that meets the spec, and write the tests first, then the code.',
  full: 'Spec writer and builder: a smaller change, tests first. Approver: name this rating and its reasons in your decision, under "For the human" when you escalate.',
};

const FAIR_ASK = 'Where a reason above means a check cannot verify part of this change, say so: the builder in the build note, the approver in the decision.';

/** `v` read as a TestStrength, or null when it is not one: a level of the three and a list of string reasons. */
function readStrength(v: unknown): TestStrength | null {
  if (!isPlain(v) || (v.level !== 'strong' && v.level !== 'fair' && v.level !== 'weak') || !Array.isArray(v.reasons)) return null;
  const reasons: readonly unknown[] = v.reasons;
  return { level: v.level, reasons: reasons.filter((r): r is string => typeof r === 'string') };
}

/**
 * The brief's "## Test strength" section for `role` (#674): the level and what it means, each reason as a bullet, and
 * what the level asks of the reader (on weak: a smaller change and tests first; the approver names it under "For the
 * human"; on fair: say where a check cannot verify the change; on strong: nothing more).
 * Requires: `strength` is rateTestStrength's result, or anything else for none; `role` is null (the full brief) or a
 * brief role.
 * Ensures: [] when `strength` is not a well-formed rating or `role` is not in STRENGTH_ROLES; otherwise lines that end
 * with a blank line, the same for the same input.
 * Throws: never.
 */
export function testStrengthLines(strength: unknown, role: string | null): string[] {
  const s = readStrength(strength);
  if (s === null || !STRENGTH_ROLES.includes(role)) return [];
  const lines = ['## Test strength', '', `**${s.level}.** ${MEANING[s.level]}`, ''];
  if (s.reasons.length) lines.push(...s.reasons.map((r) => `- ${r}`), '');
  if (s.level === 'weak') lines.push(WEAK_ASKS[role ?? 'full'] ?? '', '');
  if (s.level === 'fair') lines.push(FAIR_ASK, '');
  return lines;
}

