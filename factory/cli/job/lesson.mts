// Part of the job program (factory/cli/job.mts): the lesson command: the factory's memory of its own mistakes (#582).
import {
  LESSON_AGENTS,
  TYPES,
  addLesson,
  archivedDay,
  changePromotion,
  defersLessonTickets,
  editLesson,
  isArchived,
  lessonsToFile,
  markSeen,
  promotionOf,
  renderLessons,
  ticketRef,
  unarchiveLesson,
} from '../../lib/core.mts';
import {
  loadLessons,
  saveLessons,
} from '../../lib/env.mts';
import { dig, lookup } from '../../lib/core/values.mts';
import { cfg, fail, say, tracker } from './session.mts';
import { listOf, loadJob } from './jobs.mts';
import { hasOrigin } from './git.mts';
import { briefLessons } from './lesson-sets.mts';
import { fileLessonTickets, saveMemory, updateLessonTicket } from './lesson-tickets.mts';
import type { Args, FlagValue } from './args.mts';

const csv = (v: unknown): string[] => (v && v !== true ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);

const LESSON_USAGE = `Usage: lesson add --text "<what to do differently>" [--agents ${LESSON_AGENTS.join(',')}] [--types ${TYPES.join(',')}] [--surfaces <csv>] [--kind <k>] [--draft "<the check>"] [--job <job>]
       lesson edit <id> [--text "..."] [--agents <csv>] [--types <csv>] [--surfaces <csv>]
       lesson seen <id> [--job <job>] [--kind <k>] [--draft "<the check>"]   |   lesson remove <id>   |   lesson list
       lesson draft <id> [--kind <k>] [--draft "<the check>"]   |   lesson landed <id> --check "<what and where>" | --reopen   |   lesson file   |   lesson unarchive <id>`;

// The flags each lesson action reads a value from: given with no value, they are refused before anything is saved.
const LESSON_VALUE_FLAGS: Record<string, string[]> = { add: ['kind', 'draft'], seen: ['kind', 'draft'], draft: ['kind', 'draft'], landed: ['check'] };

/** `lesson edit`: only the flags given change, and --job is refused because an edit is not a sighting. */
function editLessonCommand(id: string | undefined, flags: Record<string, FlagValue>): void {
  if (!id) fail(LESSON_USAGE);
  if (Object.hasOwn(flags, 'job')) fail('lesson edit does not take --job: an edit is not a sighting (use lesson seen).');
  if (flags.text === true) fail('--text needs a value.');
  for (const key of ['agents', 'types', 'surfaces']) if (flags[key] === true) fail(`--${key} needs a value; give "" to clear it.`);
  const changes: Record<string, unknown> = {};
  if (Object.hasOwn(flags, 'text')) changes.text = flags.text;
  for (const key of ['agents', 'types', 'surfaces']) if (Object.hasOwn(flags, key)) changes[key] = csv(flags[key]);
  const r = editLesson(briefLessons(loadLessons()), id, changes);
  saveLessons(r.lessons, renderLessons(r.lessons, cfg));
  say(`Edited lesson ${id} (seen=${r.lesson.seen} kept).`);
}

/** `lesson unarchive`: a hand restore. --job is refused because bringing a lesson back is not a sighting. */
function unarchiveLessonCommand(id: string | undefined, flags: Record<string, FlagValue>): void {
  if (!id) fail(LESSON_USAGE);
  if (Object.hasOwn(flags, 'job')) fail('lesson unarchive does not take --job: bringing a lesson back is not a sighting (use lesson seen).');
  saveMemory(unarchiveLesson(loadLessons(), id, undefined, cfg).lessons);
  say(`Lesson ${id} is back in briefs of jobs planned from now on.`);
}

/** The `{ draft }` promotion change that --kind and --draft ask for, or null when neither is given. */
function draftChange(flags: Record<string, FlagValue>): { draft: Record<string, unknown> } | null {
  const draft: Record<string, unknown> = {};
  if (Object.hasOwn(flags, 'kind')) draft.kind = flags.kind;
  if (Object.hasOwn(flags, 'draft')) draft.text = flags.draft;
  return Object.keys(draft).length ? { draft } : null;
}

/** --kind and --draft on a sighting: refused, before anything is saved, unless the sighting left the lesson waiting. */
function sightingDraft(lessons: readonly unknown[], id: unknown, change: unknown): unknown[] {
  try {
    return changePromotion(lessons, id, change, cfg).lessons;
  } catch (e) {
    return fail(dig(e, 'baseState') ? `${dig(e, 'message')} Run it without --kind and --draft.` : String(dig(e, 'message')));
  }
}

/** What a sighting says: the plain count, or that the lesson now waits for a check, or that its landed check missed. */
function sightingLine(lesson: unknown): string {
  const p = promotionOf(lesson, cfg);
  const [id, seen] = [dig(lesson, 'id'), dig(lesson, 'seen')];
  if (p?.state === 'landed') return `Lesson ${id} has gone wrong ${seen} times, though its check landed (${p.check}). Say in the retro why the check did not catch it.`;
  const count = `Lesson ${id} has now gone wrong ${seen} times.`;
  return p ? `${count} Advice is not working: it now waits for a check (${p.kind}), and the spec check must answer it on every job whose brief carries it.` : count;
}

/** `lesson list`: the lessons not archived, then the archived ones under their own line, each in memory order. */
function lessonList(lessons: readonly unknown[]): string {
  if (!lessons.length) return 'No lessons yet.';
  const entry = (l: unknown, tail = ''): string => {
    const [types, surfaces] = [listOf(dig(l, 'types')), listOf(dig(l, 'surfaces'))];
    return `${dig(l, 'id')}  seen=${dig(l, 'seen')}  [${listOf(dig(l, 'agents')).join(',')}]${types.length ? ` types=${types.join(',')}` : ''}${surfaces.length ? ` surfaces=${surfaces.join(',')}` : ''}${promotionNote(l)}${tail}\n     ${dig(l, 'text')}`;
  };
  const archived = lessons.filter((l) => isArchived(l, cfg));
  const live = lessons.filter((l) => !archived.includes(l)).map((l) => entry(l));
  const gone = archived.length ? ['Archived (left out of new briefs):', ...archived.map((l) => entry(l, `  archived ${archivedDay(l)}`))] : [];
  return [...live, ...gone].join('\n');
}

function promotionNote(lesson: unknown): string {
  const p = promotionOf(lesson, cfg);
  if (!p) return '';
  if (p.state === 'landed') return `  landed: ${p.check}`;
  return `  waiting ${p.kind}${p.issue === null ? ', not filed' : ` ${ticketRef(p.issue)}`}`;
}

export const lessonCommand: (args: Args) => void = ({ _, flags }) => {
  const [action, id] = _;
  if (action === 'edit') return editLessonCommand(id, flags);
  if (action === 'unarchive') return unarchiveLessonCommand(id, flags);
  let lessons: readonly unknown[] = briefLessons(loadLessons());
  const job = flags.job && flags.job !== true ? loadJob(flags.job) : undefined;
  for (const flag of lookup(LESSON_VALUE_FLAGS, String(action)) ?? []) if (flags[flag] === true) fail(`--${flag} needs a value.`);
  const find = (lessonId: unknown): unknown => lessons.find((l) => dig(l, 'id') === lessonId);
  if (action === 'list') return say(lessonList(lessons));
  if (action === 'add' || action === 'seen') {
    const change = draftChange(flags);
    let lessonId = id;
    let duplicate = false;
    let unarchived = false;
    if (action === 'add') {
      const agents = csv(flags.agents);
      const r = addLesson(lessons, { text: flags.text, agents: agents.length ? agents : ['all'], types: csv(flags.types), surfaces: csv(flags.surfaces), job: job?.id }, undefined, cfg);
      ({ lessons, duplicate, unarchived } = r);
      lessonId = String(r.lesson.id);
    } else ({ lessons, unarchived } = markSeen(lessons, id, job?.id, undefined, cfg));
    if (change) lessons = sightingDraft(lessons, lessonId, change);
    saveMemory(lessons);
    const lesson = find(lessonId);
    if (action === 'seen') say(sightingLine(lesson));
    else if (!duplicate) say(`Added lesson ${lessonId}.`);
    else say([`That lesson already exists as ${lessonId}; counted it as happening again.`, ...(promotionOf(lesson, cfg) ? [sightingLine(lesson)] : [])].join('\n'));
    if (unarchived) say(`Lesson ${lessonId} was archived; this sighting brings it back into briefs of jobs planned from now on.`);
    // A job still waiting to be learned has its tickets filed and edited once, by its `learned`.
    if (defersLessonTickets(job)) {
      const owed = lessonsToFile(lessons, cfg).length > 0 || Boolean(change && promotionOf(lesson, cfg)?.issue);
      if (owed && tracker.enabled && hasOrigin()) say(`Ticket filing for lesson(s) waits for learned (job ${job?.id} is waiting to be learned).`);
      return;
    }
    if (change) updateLessonTicket(lesson);
    return fileLessonTickets(lessons);
  }
  if (action === 'draft') {
    const change = draftChange(flags);
    if (!id || !change) fail(LESSON_USAGE);
    lessons = changePromotion(lessons, id, change, cfg).lessons;
    saveMemory(lessons);
    say(`Lesson ${id}'s draft changed.`);
    updateLessonTicket(find(id));
    return fileLessonTickets(lessons);
  }
  if (action === 'landed') {
    const reopen = Object.hasOwn(flags, 'reopen');
    if (!id || reopen === Object.hasOwn(flags, 'check')) fail(LESSON_USAGE);
    lessons = changePromotion(lessons, id, reopen ? { reopen: true } : { landed: { check: flags.check } }, cfg).lessons;
    saveMemory(lessons);
    say(reopen ? `Lesson ${id} waits for a check again.` : `Lesson ${id}'s check landed: ${promotionOf(find(id), cfg)?.check}. Jobs planned from now on are no longer held to it; jobs planned while it waited still answer it.`);
    return fileLessonTickets(lessons);
  }
  if (action === 'file') {
    const due = lessonsToFile(lessons, cfg).length;
    if (!due) return say('Every lesson waiting for a check has a ticket.');
    if (!tracker.enabled || !hasOrigin()) return say(`GitHub is off or there is no origin: ${due} lesson(s) wait for a ticket. Their drafted tickets are in factory/LESSONS.md under "## Waiting for a check".`);
    return fileLessonTickets(lessons);
  }
  if (action === 'remove') {
    const gone = find(id);
    if (!gone) fail(`No lesson ${id}`);
    lessons = lessons.filter((l) => dig(l, 'id') !== id);
    saveMemory(lessons);
    const issue = promotionOf(gone, cfg)?.issue;
    return say(issue ? `Removed lesson ${id}. Its ticket ${ticketRef(issue)} stays open; close it if the check is no longer wanted.` : `Removed lesson ${id}.`);
  }
  fail(LESSON_USAGE);
};
