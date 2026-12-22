// Part of the job program (factory/cli/job.mts): the backlog planner and the plan command (#385) (#582).
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import {
  LINE_BREAKERS,
  decidePick,
  decidePlanner,
  pickState,
  planCandidates,
  plannerChoice,
  readPlanRun,
  readRanking,
  renderBacklog,
  renderPickComment,
  renderPlan,
  renderPlannerHandoff,
  ticketRef,
} from '../../lib/core.mts';
import {
  ROOT,
  errorCode,
} from '../../lib/env.mts';
import { HostError } from '../../lib/hosts.mts';
import { dig, lookup } from '../../lib/core/values.mts';
import { SELF, cfg, fail, say, tracker } from './session.mts';
import { listJobs } from './jobs.mts';
import { comment, hostText, localRoots } from './host-text.mts';
import { NEXT_CTX } from './next.mts';
import { startJob } from './create.mts';
import type { Dirent, Stats } from 'node:fs';
import type { OpenTicket } from '../../lib/hosts.mts';
import type { PickDecision, PickState, PlanCandidates, PlanRun, PlannerConfig } from '../../lib/core/planner.mts';
import type { Args } from './args.mts';
import type { ListedJob } from './jobs.mts';

// ---------------------------------------------------------------- the backlog planner (#385)

// Planning runs live in .factory/plans/P<n>/ (uncommitted): plan.json (written only here), backlog.md, the agent's
// ranking.json and plan.md. plan.lock keeps two plan commands apart, and a run's apply.lock two plan apply commands.
const PLANS_DIR = join(ROOT, '.factory', 'plans');
const RUN_NAME = /^P[1-9][0-9]{0,5}$/;
const PLAN_USAGE = 'Usage: plan  |  plan apply <run, such as P1> [--no-setup]';
const RANKING_MAX_BYTES = 262144;
const runDir = (id: string): string => join(PLANS_DIR, id);
const shownPath = (path: string): string => relative(ROOT, path).replaceAll('\\', '/');
const readTextOrNull = (file: string): string | null => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const unreadableRun = (id: string): string => `Planning run ${id} has no readable plan.json; it is skipped.`;
const plannerHandoff = (id: string): string => renderPlannerHandoff({ run: id, dir: `.factory/plans/${id}`, model: cfg.models.planner }, NEXT_CTX);

/** The planning runs as planRuns reads them. */
interface PlanRuns {
  open: (PlanRun & { id: string }) | null;
  last: (PlanRun & { id: string }) | null;
  unreadable: string[];
  applying: string[];
  next: string;
}

/** A tracker error the planner prints or stores: one line, local folders blanked, at most 300 code units. */
function trackerError(e: unknown): string {
  const text = e instanceof HostError ? e.err : dig(e, 'message') ?? e;
  return hostText(null, String(text).replace(LINE_BREAKERS, ' ')).slice(0, 300);
}

/**
 * The planning runs: `{ open, last, unreadable, applying, next }`: the open run, the highest-numbered closed run, the ids
 * whose plan.json cannot be read, the ids whose folder holds apply.lock, and the next id. A missing .factory/plans, or one
 * that is not a folder, holds no runs; any other read error is thrown.
 */
function planRuns(): PlanRuns {
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(PLANS_DIR, { withFileTypes: true });
  } catch (e) {
    const code = dig(e, 'code');
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw e;
  }
  const ids = entries.filter((d) => d.isDirectory() && RUN_NAME.test(d.name)).map((d) => d.name).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const runs: PlanRuns = { open: null, last: null, unreadable: [], applying: [], next: `P${ids.length ? Number(String(ids.at(-1)).slice(1)) + 1 : 1}` };
  for (const id of ids) {
    if (existsSync(join(runDir(id), 'apply.lock'))) runs.applying.push(id);
    const run = readPlanRun(readTextOrNull(join(runDir(id), 'plan.json')));
    if (!run) runs.unreadable.push(id);
    else if (run.state === 'open') runs.open ??= { ...run, id };
    else runs.last = { ...run, id };
  }
  return runs;
}

/** The open run `id`'s record; throws when it cannot be read or is already closed. */
function openRun(id: string): PlanRun {
  const run = readPlanRun(readTextOrNull(join(runDir(id), 'plan.json')));
  if (!run) throw new Error(`Planning run ${id} has no readable plan.json.`);
  if (run.state !== 'open') throw new Error(`Planning run ${id} is already closed (${run.state}).`);
  return run;
}

function writePlanRun(dir: string, record: PlanRun): void {
  const tmp = join(dir, `plan.json.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(tmp, join(dir, 'plan.json'));
}

/** The agent's ranking.json in `dir`: `{ text }` to give readRanking (null when missing), or `{ problem }`. */
function readRankingFile(dir: string): { text: string | null } | { problem: string } {
  const file = join(dir, 'ranking.json');
  let st: Stats;
  try {
    st = statSync(file);
  } catch (e) {
    return dig(e, 'code') === 'ENOENT' ? { text: null } : { problem: 'ranking.json cannot be read.' };
  }
  if (!st.isFile() || st.size > RANKING_MAX_BYTES) return { problem: `ranking.json is larger than ${RANKING_MAX_BYTES} bytes or not a regular file.` };
  try {
    return { text: readFileSync(file, 'utf8') };
  } catch {
    return { problem: 'ranking.json cannot be read.' };
  }
}

/**
 * Creates the lock file `path` (its folder first) and returns the function that removes it, or null when the lock is
 * already there. Any other failure ends the command with no lock left. An exit handler removes the lock if a fail
 * inside the command exits before its finally runs; a command killed by a signal leaves it for a person to delete.
 */
function holdLock(path: string): (() => void) | null {
  const cannot = (e: unknown): never => fail(`Could not create ${shownPath(path)} (${errorCode(e)}).`);
  try { mkdirSync(dirname(path), { recursive: true }); } catch (e) { cannot(e); }
  try {
    writeFileSync(path, `${process.pid}\n`, { flag: 'wx' });
  } catch (e) {
    if (dig(e, 'code') === 'EEXIST') return null;
    cannot(e);
  }
  const drop = () => rmSync(path, { force: true });
  process.once('exit', drop);
  return () => { process.removeListener('exit', drop); drop(); };
}

/** The planner's facts for an idle check: the candidates and the current pick, from one openTickets read. */
function plannerFacts(planner: PlannerConfig, jobs: readonly ListedJob[], tickets: readonly OpenTicket[]): { pick: PickState | null; candidates: PlanCandidates } {
  return { pick: pickState({ jobs, tickets, label: cfg.label }), candidates: planCandidates({ tickets, jobs, planner, label: cfg.label }) };
}

/** queue's `planner` key and `plannerProblems`. The open issues are read only when the queue is idle and no run is open; queue never fails on a planner read. */
export function plannerQueue(choice: { planner: PlannerConfig; problems: string[] }, jobs: readonly ListedJob[], idle: boolean): { key: unknown; problems: string[] } {
  if (!choice.planner.enabled) return { key: null, problems: choice.problems };
  let runs: PlanRuns;
  try {
    runs = planRuns();
  } catch (e) {
    return { key: null, problems: [`.factory/plans cannot be read (${errorCode(e)}).`, ...choice.problems] };
  }
  const problems = [...runs.unreadable.map(unreadableRun), ...choice.problems];
  const facts = { planner: choice.planner, trackerOn: tracker.enabled, idle, forced: false, run: runs.open?.id ?? null, last: runs.last };
  let d = decidePlanner(facts);
  let pick: PickState | null = null;
  if (d.action === 'offer') {
    let tickets: OpenTicket[];
    try {
      tickets = tracker.openTickets();
    } catch (e) {
      return { key: { warning: `Could not read open issues: ${trackerError(e)}` }, problems };
    }
    const read = plannerFacts(choice.planner, jobs, tickets);
    pick = read.pick;
    d = decidePlanner({ ...facts, pick, key: read.candidates.key });
  }
  // decidePlanner says run-open only with an open run, pick-open only with a pick, and unchanged only with a last run.
  const { open, last } = runs;
  const shown = pick;
  const keys: Record<string, () => unknown> = {
    'run-open': () => (open ? { run: open.id, next: plannerHandoff(open.id) } : null),
    'pick-open': () => (shown ? { pick: { job: shown.job, issue: shown.issue, summary: shown.summary } } : null),
    unchanged: () => (last ? { unchanged: last.id } : null),
    'none-eligible': () => ({ eligible: 0 }),
    offer: () => ({ offer: `${SELF} plan` }),
  };
  const make = lookup(keys, d.action);
  return { key: make ? make() : null, problems };
}

export const planCommand: (args: Args) => void = ({ _, flags }) => {
  if (_[0] === 'apply') {
    const run = _[1];
    if (_.length !== 2 || run === undefined || !RUN_NAME.test(run)) fail(PLAN_USAGE);
    return applyPlan(run, flags);
  }
  if (_.length) fail(PLAN_USAGE);
  return startPlan();
};

/** plan: opens a planning run (backlog.md and plan.json in a new run folder), or shows the open one, or says why not. */
function startPlan(): void {
  const choice = plannerChoice(cfg);
  let runs: PlanRuns | null = null;
  if (choice.planner.enabled) {
    try { runs = planRuns(); } catch (e) { fail(`Could not read .factory/plans (${errorCode(e)}).`); }
  }
  for (const line of [...(runs?.unreadable ?? []).map(unreadableRun), ...choice.problems]) say(`Planner problem: ${line}`);
  const off = decidePlanner({ planner: choice.planner, trackerOn: tracker.enabled, forced: true });
  if (off.action === 'off') return say(`Nothing to plan: ${off.why}.`);
  const lock = join(PLANS_DIR, 'plan.lock');
  const release = holdLock(lock);
  if (!release) fail(`Planning run ${runs?.next} is being created by another command (${shownPath(lock)}). If none is running, delete that file and run plan again.`);
  try {
    runs = planRuns();
    const applying = runs.applying[0];
    if (applying) throw new Error(`Planning run ${applying} is being applied by another command (.factory/plans/${applying}/apply.lock). If none is running, delete that file and run plan again.`);
    if (runs.open) return say(`Planning run ${runs.open.id} is open.\n${plannerHandoff(runs.open.id)}`);
    let tickets: OpenTicket[];
    try { tickets = tracker.openTickets(); } catch (e) { throw new Error(`Could not read open issues: ${trackerError(e)}`); }
    const jobs = listJobs();
    const { pick, candidates } = plannerFacts(choice.planner, jobs, tickets);
    const d = decidePlanner({ planner: choice.planner, trackerOn: true, idle: true, forced: true, run: null, pick, last: runs.last, key: candidates.key });
    if (d.action !== 'offer') return say(`Nothing to plan: ${d.why}.`);
    const id = runs.next;
    const roadmapIssue = choice.planner.roadmap;
    const road = roadmapIssue === null ? undefined : tickets.find((t) => t.id === roadmapIssue);
    const roadmap = roadmapIssue === null ? null : road ? { issue: roadmapIssue, title: road.title, body: road.body } : { issue: roadmapIssue, missing: true };
    // The run folder appears whole: built under a temporary name, then renamed.
    const tmp = join(PLANS_DIR, `${id}.tmp`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp);
    writePlanRun(tmp, {
      version: 1, id, createdAt: new Date().toISOString(), state: 'open', key: candidates.key,
      candidates: candidates.eligible.map(({ issue, tier }) => ({ issue, tier })), appliedAt: null, pick: null, job: null, why: null,
    });
    writeFileSync(join(tmp, 'backlog.md'), renderBacklog({ run: id, eligible: candidates.eligible, ineligible: candidates.ineligible, roadmap, priorityLabels: choice.planner.priorityLabels, maxBytes: choice.planner.maxBytes }));
    try {
      renameSync(tmp, runDir(id));
    } catch {
      rmSync(tmp, { recursive: true, force: true });
      throw new Error(`Planning run ${id} already exists. Run plan again.`);
    }
    return say(`Planning run ${id} started with ${candidates.eligible.length} candidates.\n${plannerHandoff(id)}`);
  } finally {
    release();
  }
}

/**
 * plan apply <run>: code picks from the agent's ranking among the run's candidates that are still eligible, closes the
 * run, creates the pick's job (waiting for a person unless planner.autoPick), comments on the issue and labels it.
 */
function applyPlan(id: string, flags: Args['flags']): PlanRun | undefined {
  openRun(id);
  const choice = plannerChoice(cfg);
  const { autoPick } = choice.planner;
  if (!choice.planner.enabled) fail(`The planner is off (planner.enabled is false); planning run ${id} stays open.`);
  if (!tracker.enabled) fail(`The tracker is off; planning run ${id} stays open.`);
  const dir = runDir(id);
  const lock = join(dir, 'apply.lock');
  const release = holdLock(lock);
  if (!release) fail(`Planning run ${id} is being applied by another command (${shownPath(lock)}). If none is running, delete that file and run plan apply again.`);
  try {
    const run = openRun(id);
    const close = (decision: PickDecision, problems: readonly string[], over: Partial<PlanRun> = {}): PlanRun => {
      writeFileSync(join(dir, 'plan.md'), renderPlan({ run: id, decision, problems }));
      rmSync(join(dir, 'backlog.md'), { force: true });
      const closed: PlanRun = { ...run, state: decision.pick ? 'picked' : 'none', appliedAt: new Date().toISOString(), pick: decision.pick?.issue ?? null, job: null, why: decision.why, ...over };
      writePlanRun(dir, closed);
      if (!decision.pick) say(`Planning run ${id} closed with no pick: ${decision.why}.`);
      return closed;
    };
    let tickets: OpenTicket[];
    try {
      tickets = tracker.openTickets();
    } catch (e) {
      // The candidates cannot be read again, so this run never counts as the same candidates for the brake.
      return close({ pick: null, order: [], why: `could not read open issues: ${trackerError(e)}` }, [], { key: null });
    }
    const file = readRankingFile(dir);
    const { ranking, problems } = 'problem' in file ? { ranking: [], problems: [file.problem] } : readRanking(file.text, localRoots());
    const inRun = new Set(run.candidates.map((c) => c.issue));
    const eligible = planCandidates({ tickets, jobs: listJobs(), planner: choice.planner, label: cfg.label }).eligible.filter((e) => inRun.has(e.issue));
    const decision = decidePick({ eligible, ranking });
    const closed = close(decision, problems);
    if (!decision.pick) return undefined;
    const { issue } = decision.pick;
    say(`Planning run ${id} picked ${ticketRef(issue)}.${decision.why ? ` Code's rule: ${decision.why}.` : ''}`);
    const t = tickets.find((x) => x.id === issue);
    // decidePick picks only among the eligible tickets, read from these open issues.
    if (t === undefined) throw new TypeError(`The pick ${ticketRef(issue)} is not among the open issues.`);
    const url = t.url ?? null;
    const job = startJob({
      issue, url, title: typeof t.title === 'string' ? t.title : undefined, issueText: `# ${t.title}\n\n${url ? `${url}\n\n` : ''}${t.body || '(no description)'}`,
      setup: !flags['no-setup'], planned: null, extra: { pick: { plan: id, at: new Date().toISOString(), autoPick } },
      wait: autoPick ? null : { waitingFor: 'pick', reason: `Picked by planning run ${id}. Approve to start it, or reject to drop it.` },
    });
    writePlanRun(dir, { ...closed, job: job.id });
    comment(job, renderPickComment({ run: id, pick: decision.pick, total: decision.order.length, autoPick, why: decision.why, prefix: cfg.tracker.commandPrefix }));
    tracker.addLabel(issue, cfg.label);
    return undefined;
  } finally {
    release();
  }
}
