// The services a project declares in main's config (`services.run`, #713), started before its checks and stopped after
// them. The gate and the builder's checks.mjs both go through withServices, so they behave the same.
//
// The gate is synchronous, so a service is started with spawn and never waited on: a small node wrapper runs the start
// command through the shell, as a check runs, with its output going to a log file by descriptor, never to this
// process's pipes, and writes the command's exit code to a file when it ends. Outside Windows the wrapper is its own
// process group, so the whole group can be ended. Readiness is the ready command, run with a time limit every half
// second. A pid file per place (services.json) names what is running, so the next run can end what a killed run left.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  SERVICE_RUN_LIMITS,
  serviceRunPlan,
} from './core.mts';
import type { ServiceNotReady, ServiceSpec, ServiceStopped, ServicesRun } from './core/spec/index.mts';
import { isPlain } from './core/values.mts';
import {
  alive,
  checkEnv,
  gitTry,
  shWithin,
} from './env.mts';
import { killTree } from './runner/process.mts';

/** The pid file, in the place's log folder: the services started and not yet stopped. */
export const SERVICES_FILE = 'services.json';

/** Where the services run: the folder their commands run in, and the folder for their logs and the pid file. */
export interface ServicesPlace {
  cwd: string;
  logDir: string;
}

/** What withServices gives: the run, and the work's value when every service got ready and the work ran. */
export type ServicesOutcome<T> = { run: ServicesRun; ran: true; value: T } | { run: ServicesRun; ran: false };

/** One service this run started. */
interface Started {
  spec: ServiceSpec;
  pid: number | undefined;
  statusFile: string;
  startedAt: number;
}

// The wrapper: runs the command through the shell with this wrapper's output (the log file), and writes its exit code.
const WRAPPER = [
  "const { spawn } = require('node:child_process');",
  "const { writeFileSync } = require('node:fs');",
  'const [statusFile, cmd] = process.argv.slice(1);',
  "const child = spawn(cmd, { shell: true, stdio: 'inherit', windowsHide: true });",
  'const done = (code) => { try { writeFileSync(statusFile, String(code)); } catch {} process.exit(0); };',
  "child.on('exit', (code) => done(code === null ? 1 : code));",
  "child.on('error', () => done(1));",
].join('\n');

const sleep = (ms: number): void => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const logName = (name: string): string => `service-${name}.log`;
const statusName = (name: string): string => `service-${name}.exit`;

/**
 * The command line of process `pid` as the system reports it, or '' when it cannot be read (the process is gone, the
 * tool is missing, or it took too long). Windows asks CIM through PowerShell; elsewhere `ps`.
 */
function commandLineOf(pid: number): string {
  try {
    const r = process.platform === 'win32'
      ? spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf8', timeout: 30000, windowsHide: true })
      : spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 30000 });
    return r.status === 0 && typeof r.stdout === 'string' ? r.stdout : '';
  } catch { return ''; }
}

/**
 * Whether process `pid` is the wrapper this module started for service `name`: its command line names that service's
 * status file, which is an argument of every wrapper. A pid the system gave to another process since does not.
 */
const isOurWrapper = (pid: number, name: string): boolean => commandLineOf(pid).includes(statusName(name));

/** The start command's exit code from its status file, or null while it runs (or when the file cannot be read). */
function exitCode(statusFile: string): number | null {
  try {
    const n = Number(readFileSync(statusFile, 'utf8').trim());
    return Number.isInteger(n) ? n : null;
  } catch { return null; }
}

/** A log's text, or '' when it cannot be read. */
function readLog(file: string): string {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}

/** The pid file's entries that name a service and a whole pid; [] when there is none or it cannot be read. */
function readPidFile(logDir: string): { name: string; pid: number }[] {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(join(logDir, SERVICES_FILE), 'utf8')); } catch { return []; }
  const list: readonly unknown[] = Array.isArray(raw) ? raw : [];
  return list.flatMap((e) => (isPlain(e) && typeof e.name === 'string' && typeof e.pid === 'number' && Number.isSafeInteger(e.pid) && e.pid > 0 ? [{ name: e.name, pid: e.pid }] : []));
}

function writePidFile(logDir: string, started: readonly Started[]): void {
  const entries = started.flatMap((s) => (s.pid === undefined ? [] : [{ name: s.spec.name, pid: s.pid, startedAt: new Date(s.startedAt).toISOString() }]));
  writeFileSync(join(logDir, SERVICES_FILE), `${JSON.stringify(entries, null, 2)}\n`);
}

/**
 * Ends what an earlier run left in the place's pid file: for each entry whose process is still alive and is the wrapper
 * this module started for that service (isOurWrapper), the stop command of the declared service of that name when it
 * has one, then its process tree. Removes the pid file. Returns the names of the services it ended. A live pid that is
 * not that wrapper (the system gave the number to another process, or its command line cannot be read) is left alone.
 */
function endLeftovers(place: ServicesPlace, specs: readonly ServiceSpec[]): string[] {
  const ended: string[] = [];
  for (const { name, pid } of readPidFile(place.logDir)) {
    if (!alive(pid) || !isOurWrapper(pid, name)) continue;
    const stop = specs.find((s) => s.name === name)?.stop;
    if (stop) shWithin(stop, place.cwd, SERVICE_RUN_LIMITS.stopMs);
    killTree(pid);
    ended.push(name);
  }
  rmSync(join(place.logDir, SERVICES_FILE), { force: true });
  return ended;
}

/** Starts one service: the wrapper, detached outside Windows, its output to a fresh log file. Never waits on it. */
function startOne(spec: ServiceSpec, place: ServicesPlace): Started {
  const statusFile = join(place.logDir, statusName(spec.name));
  rmSync(statusFile, { force: true });
  const fd = openSync(join(place.logDir, logName(spec.name)), 'w');
  const startedAt = Date.now();
  try {
    const child = spawn(process.execPath, ['-e', WRAPPER, statusFile, spec.start], { cwd: place.cwd, env: checkEnv(), stdio: ['ignore', fd, fd], detached: process.platform !== 'win32', windowsHide: true });
    child.on('error', () => { /* reported through the status file's absence and the time limit */ });
    child.unref();
    return { spec, pid: child.pid, statusFile, startedAt };
  } finally {
    closeSync(fd);
  }
}

/** Polls the ready command until it exits 0, the time runs out, or the start command exits non-zero first. */
function waitReady(s: Started, place: ServicesPlace): { ok: true; ms: number } | { ok: false; failed: ServiceNotReady } {
  const { spec } = s;
  const deadline = s.startedAt + spec.readyTimeoutMs;
  const failed = (why: ServiceNotReady['why'], code: number | null): { ok: false; failed: ServiceNotReady } => ({
    ok: false,
    failed: { name: spec.name, why, code, ms: Date.now() - s.startedAt, limitMs: spec.readyTimeoutMs, log: readLog(join(place.logDir, logName(spec.name))), logName: logName(spec.name) },
  });
  for (;;) {
    const before = exitCode(s.statusFile);
    if (before !== null && before !== 0) return failed('exited', before);
    if (s.pid === undefined) return failed('exited', null);
    const left = deadline - Date.now();
    if (left <= 0) return failed('timeout', null);
    const r = shWithin(spec.ready, place.cwd, Math.max(SERVICE_RUN_LIMITS.readyMinMs, Math.min(left, SERVICE_RUN_LIMITS.stopMs)));
    if (r.code === 0) return { ok: true, ms: Date.now() - s.startedAt };
    sleep(Math.min(SERVICE_RUN_LIMITS.pollMs, deadline - Date.now()));
  }
}

/**
 * Stops one service: its stop command with a time limit, when it has one, then a short wait for the start command to
 * end, then its process tree in any case (killTree), which reaches what a start command left behind outside Windows.
 * Never throws.
 */
function stopOne(s: Started, place: ServicesPlace): ServiceStopped {
  let stopped: ServiceStopped = { name: s.spec.name, code: null, timedOut: false };
  try {
    if (s.spec.stop) {
      const r = shWithin(s.spec.stop, place.cwd, SERVICE_RUN_LIMITS.stopMs);
      stopped = { name: s.spec.name, code: r.code, timedOut: r.timedOut };
      const until = Date.now() + SERVICE_RUN_LIMITS.stopGraceMs;
      while (exitCode(s.statusFile) === null && Date.now() < until) sleep(100);
    }
  } catch { /* the tree is ended below */ }
  killTree(s.pid);
  return stopped;
}

/**
 * Runs `work` with the services main's config declares up: ends what an earlier run left in the place's pid file,
 * starts each service in list order and waits until its ready command passes, runs `work`, and stops them in reverse.
 * `work` is given the run as it stands then: every declared service is in `run.ready` (#721).
 * Requires: cfg is main's config (the services come from it only); place.logDir is a folder outside the worktree (the
 * job folder, or the checkout's git folder), created when missing; place.cwd is where the commands run.
 * Ensures: with no service declared, only the leftover check runs and `work` runs. A service that is not ready in its
 * readyTimeoutMs, or whose start command exits non-zero first, stops every service already started (itself too),
 * leaves the rest unstarted, and `work` does not run (`ran: false`, `run.failed` says why with its log). Every started
 * service is stopped, also when `work` throws: its stop command with a time limit when it has one, then its process
 * tree. The pid file lists the started services while they run and is removed after. The services' commands get the
 * same environment as the checks (checkEnv), and their output goes to `service-<name>.log` in logDir.
 * Throws: when cfg's `services.run` has a problem (serviceRunProblems), before anything starts, and whatever `work` throws.
 */
export function withServices<T>(cfg: unknown, place: ServicesPlace, work: (run: Readonly<ServicesRun>) => T): ServicesOutcome<T> {
  const plan = serviceRunPlan(cfg);
  if (plan.problems.length) throw new Error(plan.problems.join(' '));
  const run: ServicesRun = { leftovers: endLeftovers(place, plan.start), ready: [], failed: null, skipped: [], stopped: [] };
  if (!plan.start.length) return { run, ran: true, value: work(run) };
  mkdirSync(place.logDir, { recursive: true });
  const started: Started[] = [];
  // The finally block fills run.stopped before the caller receives `run`.
  try {
    for (const [i, spec] of plan.start.entries()) {
      const s = startOne(spec, place);
      started.push(s);
      writePidFile(place.logDir, started);
      const r = waitReady(s, place);
      if (!r.ok) {
        run.failed = r.failed;
        run.skipped = plan.start.slice(i + 1).map((x) => x.name);
        return { run, ran: false };
      }
      run.ready.push({ name: spec.name, readyMs: r.ms });
    }
    return { run, ran: true, value: work(run) };
  } finally {
    for (const s of [...started].reverse()) run.stopped.push(stopOne(s, place));
    rmSync(join(place.logDir, SERVICES_FILE), { force: true });
  }
}

/**
 * The folder checks.mjs keeps the services' logs and pid file in for the checkout at `dir`: `factory-services` in its
 * own git folder, never the working tree (the run would not be recorded on a dirty tree); outside a git checkout, a
 * folder of that name in the system temp folder.
 * Requires: dir is a folder. Ensures: an absolute path; nothing is created. Never throws.
 */
export function servicesDirAt(dir: string): string {
  const r = gitTry(['rev-parse', '--git-path', 'factory-services'], dir);
  if (!r.ok || !r.out) return join(tmpdir(), 'factory-services');
  return isAbsolute(r.out) ? r.out : join(dir, r.out);
}
