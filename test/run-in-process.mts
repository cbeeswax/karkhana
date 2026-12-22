// Runs a node script in a fresh worker thread of the test process, so a job test pays for a worker, not a node launch.
// This one file is both sides: imported, it gives the parent's runInProcess; loaded as a worker's entry, it runs the script.
import { MessageChannel, MessagePort, Worker, isMainThread, receiveMessageOnPort, workerData } from 'node:worker_threads';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isPlain } from '../factory/lib/core/values.mts';

/** What one run reports: its exit code and each stream, decoded as UTF-8. */
export interface InProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Where the script runs, the env it sees as `process.env`, and how long to wait for its report. */
export interface InProcessOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

/** The worker's report as it arrives on the port: the shape the worker side posts, or null for anything else. */
function readReport(message: unknown): InProcessResult | null {
  if (!isPlain(message)) return null;
  const { code, stdout, stderr } = message;
  return typeof code === 'number' && typeof stdout === 'string' && typeof stderr === 'string' ? { code, stdout, stderr } : null;
}

/**
 * Runs `node <script> ...args` in a fresh worker thread of this process and waits for it synchronously. Returns what
 * spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' }) returns for those fields:
 * { code, stdout, stderr }, the exit code as a number and each stream decoded as UTF-8 once, after the script ended.
 *
 * Each call gets its own module cache, its own copy of `env` as `process.env`, its own `process.argv` and its own exit,
 * and the test process's cwd is moved to `cwd` for the call and moved back after it. What only a separate process
 * shows is out of its reach: node's own crash text (a crash gives code 1 and the error's stack), signals, the worker's
 * stack and memory limits in place of the main thread's, `process.pid` (the test process's, so a lock naming it reads
 * as stale), and values node takes from the process's own environment rather than the worker's env copy
 * (os.homedir(), which follows the process's HOME and USERPROFILE; environment names read in another letter case on
 * Windows, since the worker's env is a case-sensitive plain object; NODE_OPTIONS). Child processes the script starts
 * and let write straight to the inherited stdout or stderr write to the test process's streams, not to the result.
 *
 * Throws, and never returns a made-up result, when `cwd` does not exist (ENOENT, before any worker starts) or when
 * the worker does not report within `timeoutMs` (600000 when absent); the worker is then terminated.
 */
export function runInProcess(script: string, args: readonly unknown[], options: InProcessOptions): InProcessResult {
  const { cwd, env, timeoutMs = 600_000 } = options;
  const before = process.cwd();
  process.chdir(cwd);
  const { port1, port2 } = new MessageChannel();
  const flag = new Int32Array(new SharedArrayBuffer(4));
  // spawnSync passes each argument as String(arg), so an undefined one arrives as 'undefined'.
  const argv = args.map(String);
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL(import.meta.url), {
      execArgv: [],
      env: { ...env },
      stdout: false,
      stderr: false,
      workerData: { runInProcess: true, script, args: argv, port: port2, flag },
      transferList: [port2],
    });
    Atomics.wait(flag, 0, 0, timeoutMs);
    const report = receiveMessageOnPort(port1);
    if (report === undefined) {
      const command = [basename(script), ...argv.slice(0, 1)].join(' ');
      throw new Error(`${command} did not report from its worker within ${timeoutMs} ms`);
    }
    const result = readReport(report.message);
    if (result === null) throw new Error(`${basename(script)} reported something other than { code, stdout, stderr } from its worker`);
    return result;
  } finally {
    worker?.terminate();
    port1.close();
    process.chdir(before);
  }
}

/** What the parent hands its worker: the script, its arguments as strings, the port to report on and the flag to raise. */
interface WorkerJob {
  script: string;
  args: string[];
  port: MessagePort;
  flag: Int32Array;
}

/** The worker side: capture both streams, report the exit code once, then load the script as `node <script>` would. */
function runScript({ script, args, port, flag }: WorkerJob): void {
  const chunks: Record<'stdout' | 'stderr', Buffer[]> = { stdout: [], stderr: [] };
  for (const name of ['stdout', 'stderr'] as const) {
    process[name].write = (chunk: string | Uint8Array, encoding?: BufferEncoding | ((err?: Error | null) => void), callback?: (err?: Error | null) => void): boolean => {
      const done = typeof encoding === 'function' ? encoding : callback;
      chunks[name].push(typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8') : Buffer.from(chunk));
      if (typeof done === 'function') done();
      return true;
    };
  }
  let reported = false;
  process.on('exit', (code) => {
    if (reported) return;
    reported = true;
    const text = (name: 'stdout' | 'stderr'): string => Buffer.concat(chunks[name]).toString('utf8');
    port.postMessage({ code, stdout: text('stdout'), stderr: text('stderr') });
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  });
  const crash = (err: unknown): void => {
    process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
    process.exit(1);
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  process.argv = [process.execPath, script, ...args];
  import(pathToFileURL(script).href).catch(crash);
}

/** The parent's workerData, read as a job for runScript, or null when this worker was not started by runInProcess. */
function workerJob(data: unknown): WorkerJob | null {
  if (!isPlain(data) || data.runInProcess !== true) return null;
  const { script, args, port, flag } = data;
  if (typeof script !== 'string' || !Array.isArray(args) || !(port instanceof MessagePort) || !(flag instanceof Int32Array)) return null;
  return { script, args: args.map(String), port, flag };
}

const job = isMainThread ? null : workerJob(workerData);
if (job) runScript(job);
