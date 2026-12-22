// Part of the job program (factory/cli/job.mts): the tracker tickets of lessons waiting for a check, and saving the memory (#582).
import {
  changePromotion,
  isTicketId,
  lessonsToFile,
  promotionOf,
  promotionTicket,
  renderLessons,
  ticketRef,
} from '../../lib/core.mts';
import { saveLessons } from '../../lib/env.mts';
import { attempt } from '../../lib/hosts.mts';
import { dig } from '../../lib/core/values.mts';
import { cfg, say, tracker } from './session.mts';
import { hasOrigin } from './git.mts';
import { firstLine, hostText } from './host-text.mts';
import type { TicketId } from '../../lib/core/tickets.mts';
import type { PromotionTicket } from '../../lib/core/memory/index.mts';

export const saveMemory = (lessons: readonly unknown[]): void => saveLessons(lessons, renderLessons(lessons, cfg));

/** A waiting lesson's ticket as it leaves the machine: local roots blanked through hostText in the text and draft before the title is cut, then in the whole. */
function trackerTicket(lesson: unknown): PromotionTicket {
  const blank = (s: unknown): string => hostText(null, s);
  const t = promotionTicket(lesson, cfg, blank);
  // Only a lesson waiting for a check is filed or edited, and such a lesson has a ticket.
  if (!t) throw new Error('the lesson is not waiting for a check');
  return { ...t, title: blank(t.title), body: blank(t.body) };
}

/** The tracker issue for a ticket: the one its Factory-Source line finds, else one filed now. Throws when either fails. */
function ticketIssue(ticket: PromotionTicket, labels: readonly string[]): { issue: TicketId; found: boolean } {
  const search = attempt(() => tracker.findBySource(ticket.key, 'all'));
  if (!search.ok) throw new Error(search.err || 'the search failed');
  const found = search.value;
  if (found) {
    if (!isTicketId(found.id)) throw new Error('the search returned an issue without a ticket id');
    return { issue: found.id, found: true };
  }
  for (const l of labels) tracker.ensureLabel(l);
  const made = attempt(() => tracker.create({ title: ticket.title, labels: [...labels], body: hostText(null, ticket.body) }));
  if (!made.ok) throw new Error(made.err || 'issue create failed');
  const issue = made.value.id;
  if (!isTicketId(issue)) throw new Error(`issue create printed no issue number (${String(made.value.url).split('/').pop()})`);
  return { issue, found: false };
}

/**
 * Files one tracker ticket for each lesson waiting for a check that has none, saving each number as soon as it is
 * known so an interruption never files twice. Silent with the tracker off or no origin. Never throws; a failure is one line.
 */
export function fileLessonTickets(lessons: readonly unknown[]): void {
  if (!lessonsToFile(lessons, cfg).length || !tracker.enabled || !hasOrigin()) return;
  const labels = [cfg.collect.label, ...(cfg.collect.autoQueue === true ? [cfg.label] : [])];
  let current: readonly unknown[] = lessons;
  for (const lesson of lessonsToFile(lessons, cfg)) {
    try {
      const { issue, found } = ticketIssue(trackerTicket(lesson), labels);
      current = changePromotion(current, lesson.id, { filed: { issue } }, cfg).lessons;
      saveMemory(current);
      say(found ? `Lesson ${lesson.id}'s ticket is ${ticketRef(issue)} (found by its Factory-Source line).` : `Filed ticket ${ticketRef(issue)} for lesson ${lesson.id}.`);
    } catch (e) {
      say(`Could not file a ticket for lesson ${lesson.id}: ${firstLine(e)}. It is tried again on the next lesson command or learned.`);
    }
  }
}

/** The lesson's filed ticket shows its current draft and count. A failure is one line; it never throws. */
export function updateLessonTicket(lesson: unknown): void {
  const issue = promotionOf(lesson, cfg)?.issue;
  if (!issue || !tracker.enabled || !hasOrigin()) return;
  const failed = (why: unknown): void => say(`Could not update ticket ${ticketRef(issue)} for lesson ${dig(lesson, 'id')}: ${firstLine(why)}.`);
  try {
    const t = trackerTicket(lesson);
    const r = attempt(() => tracker.edit(issue, { title: t.title, body: hostText(null, t.body) }));
    if (!r.ok) failed(r.err);
  } catch (e) {
    failed(e);
  }
}
