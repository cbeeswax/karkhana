// Part of the job program (factory/cli/job.mts): the journeys command: the list of a project's critical journeys, a
// person's check of it, one journey built at a time, and the ticket that builds it as a job (#722). Every decision is a pure function in
// factory/lib/core/journeys/; this file reads and writes factory/memory/journeys.json and prints.
import { join, resolve } from 'node:path';
import {
  decideJourneysAnswer,
  decideJourneysBrief,
  decideJourneysCheck,
  decideJourneysDispute,
  decideJourneysLine,
  decideJourneysNext,
  decideJourneysPass,
  decideJourneysPropose,
  decideJourneysStart,
  journeyTestPath,
  journeysShowLines,
  journeysText,
  journeysUnreadable,
  journeysWriteFailure,
  proposalUnreadable,
  readJourneys,
} from '../../lib/core.mts';
import {
  JOURNEYS_FILE,
  ROOT,
  errorCode,
  readJourneysFile,
  saveJourneys,
  withFileLock,
} from '../../lib/env.mts';
import { isRegularFile, readTextFile } from '../../lib/job-files.mts';
import { SELF, cfg, fail, say } from './session.mts';
import type { JourneyList, JourneyRefusal, JourneySave } from '../../lib/core/journeys/index.mts';
import type { Args } from './args.mts';

/** The stored list (null when there is none), or the sentence the command stops with when the file cannot be read. */
function readList(): { ok: true; list: JourneyList | null } | { ok: false; message: string } {
  let text: string | null;
  try { text = readJourneysFile(); } catch (e) { return { ok: false, message: journeysUnreadable({ code: errorCode(e) }) }; }
  const read = readJourneys(text);
  return read.ok ? read : { ok: false, message: journeysUnreadable({ problem: read.problem }) };
}

/** The parsed proposal file at `file` (relative to the working folder), or the sentence propose stops with. */
function readProposal(file: string): { ok: true; value: unknown } | { ok: false; message: string } {
  const read = readTextFile(resolve(process.cwd(), file));
  if (!read.ok) return { ok: false, message: proposalUnreadable({ code: typeof read.code === 'string' && read.code ? read.code : 'unknown' }) };
  try { return { ok: true, value: JSON.parse(read.text) }; } catch { return { ok: false, message: proposalUnreadable('json') }; }
}

/**
 * Reads the list under its lock, applies decide(list), and saves what it decides. Every stop is thrown, never passed to
 * fail, whose exit would skip the lock's release. Returns what to say after the lock.
 */
function changeList(decide: (list: JourneyList | null) => JourneyRefusal | JourneySave): string {
  return withFileLock(JOURNEYS_FILE, 'journeys', () => {
    const read = readList();
    if (!read.ok) throw new Error(read.message);
    const decision = decide(read.list);
    if (decision.kind === 'refuse') throw new Error(decision.message);
    try { saveJourneys(journeysText(decision.list)); } catch (e) { throw new Error(journeysWriteFailure(errorCode(e))); }
    return decision.message;
  });
}

/** `journeys`: the journey list (#722). `check` and `answer` are a person's steps, never the orchestrator's. Touches no job state. */
export const journeysCommand: (args: Args) => void = ({ _, repeated = [] }) => {
  const step = decideJourneysLine(_, repeated);
  if (step.kind === 'refuse') fail(step.message);
  if (step.kind === 'show' || step.kind === 'next' || step.kind === 'brief') {
    const read = readList();
    if (!read.ok) fail(read.message);
    if (step.kind === 'show') { for (const line of journeysShowLines(read.list, SELF)) say(line); return; }
    if (step.kind === 'brief') {
      const ticket = decideJourneysBrief(read.list, cfg, SELF);
      if (ticket.kind === 'refuse') fail(ticket.message);
      for (const line of ticket.lines) say(line);
      return;
    }
    const next = decideJourneysNext(read.list, SELF);
    if (next.kind === 'refuse') fail(next.message);
    say(next.message);
    return;
  }
  const now = new Date().toISOString();
  if (step.kind === 'propose') {
    const proposal = readProposal(step.file);
    if (!proposal.ok) fail(proposal.message);
    return say(changeList((list) => decideJourneysPropose(list, proposal.value, { again: step.again, self: SELF })));
  }
  if (step.kind === 'check') return say(changeList((list) => decideJourneysCheck(list, { drops: step.drops, first: step.first, now, self: SELF })));
  if (step.kind === 'start') return say(changeList((list) => decideJourneysStart(list, step.id, SELF)));
  if (step.kind === 'dispute') return say(changeList((list) => decideJourneysDispute(list, { id: step.id, reason: step.reason, self: SELF })));
  if (step.kind === 'answer') return say(changeList((list) => decideJourneysAnswer(list, { id: step.id, wrong: step.wrong, note: step.note, now, self: SELF })));
  // pass: the file is looked at only when the path is a repository path.
  const path = journeyTestPath(step.test);
  const present = path !== null && isRegularFile(join(ROOT, path));
  say(changeList((list) => decideJourneysPass(list, { id: step.id, test: step.test, cfg, self: SELF }, { present })));
};
