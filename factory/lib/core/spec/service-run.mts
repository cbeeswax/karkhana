// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// Services around the checks (#713): an integration test needs its database, queue or cache running. Main's config
// declares them in `services.run`, each a start command, a ready command polled until it exits 0, and an optional stop
// command. Nothing starts unless declared. This module holds the pure part: reading and checking the list, the order
// (start in list order, stop in reverse), the gate file's "Services" section and the reason a service that never got
// ready fails the run. The starting, polling and stopping are in factory/lib/services.mts. Not in the kernel: the CLI
// calls it, and the gate run takes only its verdict.
import { LINE_BREAKERS } from '../base.mts';
import { DEFAULT_CONFIG, mergeConfig } from '../config/index.mts';
import { isPlain } from '../values.mts';

/** The gate file's section head for the services. */
export const SERVICES_HEAD = '## Services';

/** The bounds of `services.run` and of one run of it. */
export const SERVICE_RUN_LIMITS = Object.freeze({
  services: 8,
  nameChars: 40,
  readyDefaultMs: 60000,
  readyMinMs: 1000,
  readyMaxMs: 600000,
  pollMs: 500,
  stopMs: 30000,
  stopGraceMs: 3000,
  logLines: 20,
  lineChars: 200,
});

const SERVICE_KEYS: readonly string[] = ['name', 'start', 'ready', 'stop', 'readyTimeoutMs'];
const NAME = new RegExp(`^[A-Za-z0-9_-]{1,${SERVICE_RUN_LIMITS.nameChars}}$`);
const KEY_MAX = 60;

/** One declared service, read from main's config. */
export interface ServiceSpec {
  name: string;
  start: string;
  ready: string;
  stop: string | null;
  readyTimeoutMs: number;
}

/** What to start, in that order, the order to stop them in, and what is wrong with the list. */
export interface ServicePlan {
  start: ServiceSpec[];
  stopOrder: string[];
  problems: string[];
}

/** A service whose ready command passed, and how long after its start. */
export interface ServiceReady {
  name: string;
  readyMs: number;
}

/** A service that did not get ready: its time ran out, or its start command exited non-zero first. */
export interface ServiceNotReady {
  name: string;
  why: 'timeout' | 'exited';
  /** The start command's exit code when it exited, else null. */
  code: number | null;
  ms: number;
  limitMs: number;
  /** The log's text, as read after the failure. */
  log: string;
  logName: string;
}

/** How one service was stopped: its stop command's exit code (null when it has none), and whether that ran out of time. */
export interface ServiceStopped {
  name: string;
  code: number | null;
  timedOut: boolean;
}

/** One run of the services around a piece of work. */
export interface ServicesRun {
  /** The services a leftover pid file named whose process was still alive, ended before this run started any. */
  leftovers: string[];
  ready: ServiceReady[];
  failed: ServiceNotReady | null;
  /** The services not started because an earlier one was not ready. */
  skipped: string[];
  stopped: ServiceStopped[];
}

/** The verdict in the shape the gate run adds to the gate file (decideGateMutation). */
export interface ServicesVerdict {
  pass: boolean;
  reason: string | null;
  section: string | null;
  record: null;
}

const oneLine = (v: unknown): string => String(v).replace(LINE_BREAKERS, ' ');
const keyName = (k: string): string => { const one = oneLine(k); return one.length > KEY_MAX ? `${one.slice(0, KEY_MAX)}...` : one; };
const filled = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * What is wrong with `services.run`, as sentences.
 * Requires: nothing; any value is read.
 * Ensures: [] when `run` is undefined or a list of at most eight entries, each an object with only the keys name, start,
 * ready, stop and readyTimeoutMs; name one to 40 letters, digits, dashes or underscores and unique; start and ready
 * non-empty text; stop, when given, non-empty text; readyTimeoutMs, when given, a whole number from 1,000 to 600,000.
 * Each problem names the entry by its position. Never throws.
 */
export function serviceRunProblems(run: unknown): string[] {
  if (run === undefined) return [];
  if (!Array.isArray(run)) return ['services.run must be a list of services, each { name, start, ready, stop, readyTimeoutMs }.'];
  const L = SERVICE_RUN_LIMITS;
  const list: readonly unknown[] = run;
  const problems: string[] = [];
  if (list.length > L.services) problems.push(`services.run lists ${list.length} services: at most ${L.services}.`);
  const seen = new Set<string>();
  for (const [i, s] of list.entries()) {
    const at = `services.run[${i}]`;
    if (!isPlain(s)) { problems.push(`${at} must be an object with name, start and ready.`); continue; }
    for (const k of Object.keys(s).filter((key) => !SERVICE_KEYS.includes(key))) problems.push(`${at}.${keyName(k)} is not a setting: use ${SERVICE_KEYS.join(', ')}.`);
    if (typeof s.name !== 'string' || !NAME.test(s.name)) problems.push(`${at}.name must be 1 to ${L.nameChars} letters, digits, dashes or underscores.`);
    else if (seen.has(s.name)) problems.push(`${at}.name ${s.name} is used twice: each service needs its own name.`);
    else seen.add(s.name);
    if (!filled(s.start)) problems.push(`${at}.start must be a command, a non-empty string.`);
    if (!filled(s.ready)) problems.push(`${at}.ready must be a command that exits 0 once the service answers, a non-empty string.`);
    if (s.stop !== undefined && !filled(s.stop)) problems.push(`${at}.stop must be a command, a non-empty string, or left out.`);
    const t = s.readyTimeoutMs;
    if (t !== undefined && !(typeof t === 'number' && Number.isSafeInteger(t) && t >= L.readyMinMs && t <= L.readyMaxMs)) problems.push(`${at}.readyTimeoutMs must be a whole number of milliseconds from ${L.readyMinMs} to ${L.readyMaxMs}.`);
  }
  return problems;
}

/**
 * The services to start and stop, read from cfg.services.run (main's config).
 * Requires: nothing; any value is read.
 * Ensures: with no problem (serviceRunProblems), `start` is every entry in list order, with stop null when not given
 * and readyTimeoutMs 60,000 when not given, and `stopOrder` their names in reverse. With a problem, start and
 * stopOrder are empty and `problems` lists it: nothing starts from a list that is wrong. Never throws.
 */
export function serviceRunPlan(cfg: unknown): ServicePlan {
  try {
    const run = isPlain(cfg) && isPlain(cfg.services) ? cfg.services.run : undefined;
    const problems = serviceRunProblems(run);
    if (problems.length || !Array.isArray(run)) return { start: [], stopOrder: [], problems };
    const list: readonly unknown[] = run;
    const start = list.filter(isPlain).map((s): ServiceSpec => ({
      name: String(s.name),
      start: String(s.start),
      ready: String(s.ready),
      stop: filled(s.stop) ? s.stop : null,
      readyTimeoutMs: typeof s.readyTimeoutMs === 'number' ? s.readyTimeoutMs : SERVICE_RUN_LIMITS.readyDefaultMs,
    }));
    return { start, stopOrder: start.map((s) => s.name).reverse(), problems: [] };
  } catch {
    return { start: [], stopOrder: [], problems: ['services.run could not be read.'] };
  }
}

/**
 * Whether the job's branch sets `services` to something other than main's: the gate ignores it and says so.
 * Requires: mainCfg is main's merged config; branchRaw is the branch's parsed factory.config.json, or null.
 * Ensures: true only when branchRaw is an object with its own `services` key whose value, merged over the defaults as
 * main's is, differs from main's `services`. Never throws (false when either cannot be read).
 */
export function branchServicesIgnored(mainCfg: unknown, branchRaw: unknown): boolean {
  try {
    if (!isPlain(branchRaw) || !Object.hasOwn(branchRaw, 'services')) return false;
    const main = isPlain(mainCfg) ? mainCfg.services : undefined;
    return JSON.stringify(mergeConfig(DEFAULT_CONFIG.services, branchRaw.services)) !== JSON.stringify(main);
  } catch {
    return false;
  }
}

/**
 * The last lines of a service's log, each on one line and bounded in length.
 * Requires: nothing; any value is read as text.
 * Ensures: at most 20 lines, the last non-blank ones in order; control characters become spaces; a line over 200
 * characters is cut there and ends in "...". Never throws.
 */
export function serviceLogTail(log: unknown): string[] {
  const lines = String(log ?? '').split(/\r?\n/).map((l) => oneLine(l).trimEnd());
  while (lines.length && lines.at(-1) === '') lines.pop();
  const max = SERVICE_RUN_LIMITS.lineChars;
  return lines.slice(-SERVICE_RUN_LIMITS.logLines).map((l) => (l.length > max ? `${l.slice(0, max)}...` : l));
}

const whyText = (f: ServiceNotReady): string => (f.why === 'exited'
  ? `exited with code ${f.code ?? 'unknown'} after ${f.ms} ms, before its ready command passed`
  : `did not become ready within ${f.limitMs} ms`);

/**
 * The reason a run fails when a service did not get ready: its name, why, and the last lines of its log.
 * Requires: failed is the run's failed service; where says where its log is, in words (such as "the job folder").
 * Ensures: one sentence naming the service, why it failed and that no check ran, then the log's file name and its
 * last lines (serviceLogTail), each on its own line indented by four spaces, or that the log is empty. Never throws.
 */
export function serviceFailureReason(failed: ServiceNotReady, where: string): string {
  const head = `Services (not ready): ${oneLine(failed.name)} ${whyText(failed)}, so no check ran.`;
  const tail = serviceLogTail(failed.log);
  if (!tail.length) return `${head} Its log (${oneLine(failed.logName)} in ${where}) is empty.`;
  return [`${head} The last ${tail.length === 1 ? 'line' : `${tail.length} lines`} of its log (${oneLine(failed.logName)} in ${where}):`, ...tail.map((l) => `    ${l}`)].join('\n');
}

const stopText = (s: ServiceStopped | undefined): string => {
  if (!s) return '';
  if (s.code === null) return '; no stop command, its process tree was ended';
  const how = s.timedOut ? `its stop command ran out of time (${SERVICE_RUN_LIMITS.stopMs} ms)` : `its stop command exited ${s.code}`;
  return `; ${how}, then its process tree was ended`;
};

/**
 * The gate file's "Services" section and the run's verdict.
 * Requires: run is one run of the services (withServices); branchIgnored says whether the branch sets `services`
 * differently (branchServicesIgnored); where says where the logs are, in words.
 * Ensures: null when no service was declared, none was left over and branchIgnored is false. Otherwise the section
 * lists, in start order, each service: ready after how many ms, not ready and why, or not started; and how it was
 * stopped. It names the leftovers ended first and, when branchIgnored, that the branch's setting is ignored. `pass` is
 * false only when a service was not ready, and then `reason` is serviceFailureReason. Never throws.
 */
export function servicesVerdict(run: ServicesRun, { branchIgnored, where }: { branchIgnored: boolean; where: string }): ServicesVerdict | null {
  const declared = run.ready.length + (run.failed ? 1 : 0) + run.skipped.length;
  if (!declared && !run.leftovers.length && !branchIgnored) return null;
  const stops = new Map(run.stopped.map((s) => [s.name, s]));
  const lines: string[] = [];
  if (declared) lines.push("Started from main's config (`services.run`) before the checks, in list order, and stopped after them in reverse order.", '');
  for (const r of run.ready) lines.push(`- ${oneLine(r.name)}: ready after ${r.readyMs} ms${stopText(stops.get(r.name))}.`);
  if (run.failed) lines.push(`- ${oneLine(run.failed.name)}: not ready: it ${whyText(run.failed)}${stopText(stops.get(run.failed.name))}.`);
  const blocker = run.failed ? oneLine(run.failed.name) : 'an earlier service';
  for (const name of run.skipped) lines.push(`- ${oneLine(name)}: not started, because ${blocker} was not ready.`);
  const notes: string[] = [];
  if (run.leftovers.length) notes.push(`Left over from an earlier run and ended first: ${run.leftovers.map(oneLine).join(', ')}.`);
  if (branchIgnored) notes.push("The branch's factory/factory.config.json sets `services` differently from main's. That is ignored: services come from main's config only.");
  if (notes.length) { if (lines.length) lines.push(''); lines.push(...notes); }
  const section = [SERVICES_HEAD, '', ...lines].join('\n');
  return { pass: run.failed === null, reason: run.failed ? serviceFailureReason(run.failed, where) : null, section, record: null };
}
