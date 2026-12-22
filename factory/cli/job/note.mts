// Part of the job program (factory/cli/job.mts): the note command: research notes (#320) (#582).
import {
  addNote,
  findNotes,
  noteFreshness,
  notesText,
  removeNote,
  renderNote,
  renderNoteList,
  updateNote,
} from '../../lib/core.mts';
import {
  errorCode,
  saveNotes,
  withNotesLock,
} from '../../lib/env.mts';
import { lookup } from '../../lib/core/values.mts';
import { SELF, cfg, fail, say } from './session.mts';
import { loadJob } from './jobs.mts';
import { readNoteStore } from './context-files.mts';
import type { NoteChange, ResearchNote } from '../../lib/core/context/index.mts';
import type { Args, FlagValue } from './args.mts';

const NOTE_USAGE = `Usage: note add --topic <topic> --fact "<fact>" --source "<url|command|path>" [--fresh-days <1-3650>] [--job <job>]
       note update <id> [--fact "..."] [--source "..."] [--fresh-days <1-3650|default>]   (at least one)
       note verify <id>   |   note remove <id>   |   note list   |   note show <id|topic>`;
// The flags each note action takes; an action not listed here is not one.
const NOTE_FLAGS: Record<string, string[]> = { add: ['topic', 'fact', 'source', 'fresh-days', 'job'], update: ['fact', 'source', 'fresh-days'], verify: [], remove: [], list: [], show: [] };

/**
 * Reads the store, applies change(notes) (a core operation returning { notes, note }) and saves the result, all under
 * the notes lock. Every refusal is thrown, never passed to fail, whose exit would skip the lock's release.
 */
function changeNoteStore(change: (notes: ResearchNote[]) => NoteChange): ResearchNote {
  return withNotesLock(() => {
    const result = change(readNoteStore());
    try { saveNotes(notesText(result.notes)); } catch (e) { throw new Error(`Could not write factory/memory/notes.json (${errorCode(e)}); the store was not changed.`); }
    return result.note;
  });
}

/** --fresh-days as core reads it: null for default, a number for digits, else the text, which core refuses. */
const freshDaysFlag = (v: FlagValue): number | FlagValue | null => (v === 'default' ? null : /^[0-9]+$/.test(String(v)) ? Number(v) : v);

/** `note`: research notes, facts from outside sources kept with their source and when they were last verified (#320). */
export const noteCommand: (args: Args) => void = ({ _, flags }) => {
  const [action = '', ...words] = _;
  const allowed = lookup(NOTE_FLAGS, action);
  if (!allowed) fail(NOTE_USAGE);
  if (words.length !== (action === 'add' || action === 'list' ? 0 : 1)) fail(NOTE_USAGE);
  const given = Object.keys(flags);
  const stray = given.find((f) => !allowed.includes(f));
  if (stray) fail(`note ${action} does not take --${stray}.`);
  const bare = given.find((f) => flags[f] === true);
  if (bare) fail(`--${bare} needs a value.`);
  if (action === 'update' && !given.length) fail(NOTE_USAGE);
  const job = flags.job === undefined ? undefined : loadJob(flags.job).id;
  const now = new Date().toISOString();
  const [ref] = words;
  const until = (note: ResearchNote): string => String(noteFreshness(note, now, cfg).staleAt).slice(0, 10);
  if (action === 'list') return say(renderNoteList(readNoteStore(), now, cfg));
  if (action === 'show') {
    const found = findNotes(readNoteStore(), ref, now, cfg);
    if (!found.length) fail(`No research note matches "${ref}". Run: ${SELF} note list`);
    return say(found.map((n) => renderNote(n, now, cfg)).join('\n\n'));
  }
  if (action === 'remove') {
    const note = changeNoteStore((notes) => removeNote(notes, ref));
    return say(`Removed note ${note.id}. It stays in git history if factory/memory/notes.json was committed with it.`);
  }
  if (action === 'add') {
    const input = { topic: flags.topic, fact: flags.fact, source: flags.source, freshDays: flags['fresh-days'] === undefined ? undefined : freshDaysFlag(flags['fresh-days']), job };
    const note = changeNoteStore((notes) => addNote(notes, input, now, cfg));
    return say(`Added note ${note.id} (fresh until ${until(note)}).`);
  }
  const changes: Record<string, unknown> = {};
  if (flags.fact !== undefined) changes.fact = flags.fact;
  if (flags.source !== undefined) changes.source = flags.source;
  if (flags['fresh-days'] !== undefined) changes.freshDays = freshDaysFlag(flags['fresh-days']);
  const note = changeNoteStore((notes) => updateNote(notes, ref, changes, now, cfg));
  return say(`${action === 'verify' ? 'Verified' : 'Updated'} note ${note.id} (fresh until ${until(note)}).`);
};
