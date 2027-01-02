// Part of the job program (factory/cli/job.mts): the journeys command: the list of a project's critical journeys, a
// person's check of it, one journey built at a time, the ticket that builds it as a job, and the one command that runs
// the journey suite (#722). Every decision is a pure function in factory/lib/core/journeys/; this file reads and writes
// factory/memory/journeys.json, runs the configured journey command, and prints.
import { join, resolve } from 'node:path';
import {
  JOURNEYS_NAME,
  decideJourneysAnswer,
  decideJourneysBrief,
  decideJourneysCheck,
  decideJourneysDispute,
  decideJourneysLine,
  decideJourneysNext,
  decideJourneysPass,
  decideJourneysPropose,
  decideJourneysRun,
  decideJourneysStart,
  journeyTestPath,
  journeysShowLines,
  journeysText,
  journeysTimeoutMs,
  journeysUnreadable,
  journeysWriteFailure,
  proposalUnreadable,
  readJourneys,
  recordJourneysRun,
  servicesVerdict,
} from '../../lib/core.mts';
import {
  JOURNEYS_FILE,
  ROOT,
  errorCode,
  gitTry,
  readJourneysFile,
  saveJourneys,
  shWithinKept,
  withFileLock,
} from '../../lib/env.mts';
import { tail } from '../../lib/checks.mts';
import { isRegularFile, readTextFile } from '../../lib/job-files.mts';
import { servicesDirAt, withServices } from '../../lib/services.mts';
import { dig } from '../../lib/core/values.mts';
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

/** HEAD of the main checkout, or null outside git. */
function headOfMain(): string | null {
  const r = gitTry(['rev-parse', '--verify', 'HEAD'], ROOT);
  return r.ok && r.out ? r.out : null;
}

/** Whether the main checkout has uncommitted changes to tracked files, the journey list itself left out (a run writes it). */
function dirtyMain(): boolean {
  const r = gitTry(['status', '--porcelain', '--untracked-files=no', '--', '.', `:(exclude)${JOURNEYS_NAME}`], ROOT);
  return !r.ok || r.out !== '';
}

/**
 * `journeys run`: runs the configured journey command in the main checkout with main's services up, outside the lock,
 * as checks.mjs runs a check (a failing run's output last 80 lines printed), then stores the run under the lock. Exits
 * 1 after the run is stored when it failed.
 */
function runSuite(): void {
  const read = readList();
  if (!read.ok) fail(read.message);
  const plan = decideJourneysRun(read.list, cfg, SELF);
  if (plan.kind === 'refuse') fail(plan.message);
  const commit = headOfMain();
  if (commit === null) fail('The main checkout has no commit yet, so a run could not be tied to one; commit first, then run it again.');
  const dirty = dirtyMain();
  const at = new Date().toISOString();
  const started = Date.now();
  const where = servicesDirAt(ROOT);
  let services;
  try {
    services = withServices(cfg, { cwd: ROOT, logDir: where }, () => shWithinKept(plan.command, ROOT, journeysTimeoutMs(cfg)));
  } catch (e) {
    fail(String(dig(e, 'message')));
  }
  const verdict = servicesVerdict(services.run, { branchIgnored: false, where });
  if (verdict?.section) say(`${verdict.section}\n`);
  const result = services.ran ? services.value : null;
  if (!services.ran) say(`A service was not ready, so the journey command did not run: ${verdict?.reason ?? 'a service was not ready'}`);
  if (result && result.code !== 0) say(`${tail(result.out, 80)}\n`);
  if (result?.timedOut) say(`The journey command ran past journeys.timeoutMs (${journeysTimeoutMs(cfg)} ms) and was stopped.`);
  const passed = result !== null && result.code === 0;
  const ms = Date.now() - started;
  const message = changeList((list) => recordJourneysRun(list, { at, commit, passed, ms, dirty }, SELF));
  if (passed) say(message); else fail(message);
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
  if (step.kind === 'run') return runSuite();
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
  const head = headOfMain();
  say(changeList((list) => decideJourneysPass(list, { id: step.id, test: step.test, cfg, self: SELF }, { present, head })));
};
