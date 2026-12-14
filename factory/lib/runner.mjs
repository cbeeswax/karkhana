// The headless orchestrator: drives every job the way the /factory skill does, with no chat session. It reads each
// job's next step from `job.mjs next --json`, starts every agent as a fresh CLI process through a CLI adapter, records
// its usage, runs the follow-up job.mjs command, and stops when every job is merged, rejected, split or waiting for a
// person. The decisions it follows are pure functions in core.mjs (core/next.mjs); this file only runs processes.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, linkSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OUTAGE_MAX_WAITS,
  afterCommand,
  allowedRunnerCommand,
  cliStartProblem,
  decideAgentRetry,
  failureKey,
  failureText,
  followUpArgs,
  outageWaitMs,
  outsideLine,
  outsideTail,
  parseResultLine,
  permissionsFromEnv,
  readRunnerState,
  runnerLockState,
  spawnErrorDetail,
  stageRun,
  startArgs,
  stepHoldsTask,
  stepRefusal,
  transientCliError,
  usageArgs,
  withFailure,
} from './core.mjs';
import {
  alive,
  readRunnerLock,
  readRunnerStateText,
} from './env.mjs';

const SELF = 'node factory/bin/job.mjs';
const OUTPUT_CAP = 16 * 1024 * 1024;
const MERGE_WAIT_MS = 60_000;
const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Ends `pid` and every process it started, at once. Failures are ignored: the tree may already be gone. */
function killTree(pid) {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch { /* already gone */ }
}

/** One JSON object from a command's stdout, or null. */
function jsonObject(text) {
  try { const v = JSON.parse(text); return isPlain(v) ? v : null; } catch { return null; }
}

/** The first line of `text` that starts with ERROR:, or null. */
const errorLine = (text) => text.split(/\r?\n/).find((l) => l.startsWith('ERROR:')) ?? null;

/** What a job.mjs call that exited non-zero says: its ERROR: line, else its first non-blank stderr line, else its exit. */
const scriptDetail = (name, r) => errorLine(r.stderr) ?? r.stderr.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? `${name} exited ${r.code}`;

/**
 * Runs the whole queue, or one job (`only`) or one issue (`issue`), and resolves with `{ ended, blocked, stopped, log }`.
 * `options`: `{ root, jobScript, runner, adapter, only, issue, env, signal, force, versionTimeoutMs, outageUnitMs }`;
 * `signal` stops the run gently (running job.mjs calls end on their own), `force` at once. `outageUnitMs` is the unit
 * of the waits after a rate limit or outage (a minute; tests shorten it).
 */
export async function runFactory(options) {
  const { root, jobScript, runner, adapter, signal, force, versionTimeoutMs = 60_000, outageUnitMs = 60_000 } = options;
  const roots = [root, tmpdir(), homedir()];
  const env = { ...options.env, FACTORY_ROOT: root };
  // The stages and models a coordinator's worker may take (FACTORY_ALLOWED_STAGES, FACTORY_ALLOWED_MODELS); null is any.
  const permits = permissionsFromEnv(options.env);
  const lockFile = join(root, '.factory', 'runner.lock');
  const ended = [];
  const blocked = [];
  let stopped = null;
  let halted = false;
  const children = new Map(); // pid -> 'cli' | 'job'
  const running = new Set(); // job.mjs calls in flight
  const wakers = new Set();

  // ------------------------------------------------ the lock: one live headless run per checkout
  const tmpLock = `${lockFile}.${process.pid}.tmp`;
  const lockText = () => JSON.stringify({ pid: process.pid, at: startedAt, children: [...children.keys()] });
  /** Takes the lock: true when this run now holds it, false when it is already there. */
  const takeLock = () => {
    writeFileSync(tmpLock, lockText());
    try { linkSync(tmpLock, lockFile); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } finally { unlinkSync(tmpLock); }
  };
  let released = false;
  /**
   * Rewrites the lock's children list, which only the orphan check reads. It never throws: on Windows the rename fails
   * while another process (a queue call, a virus scanner) has the lock open, and the next start or end rewrites it.
   */
  const rewriteLock = () => {
    if (released) return;
    try {
      writeFileSync(tmpLock, lockText());
      renameSync(tmpLock, lockFile);
    } catch (e) {
      try { unlinkSync(tmpLock); } catch { /* never written */ }
      log('skip', { who: 'lock', why: `could not rewrite .factory/runner.lock (${typeof e?.code === 'string' ? e.code : 'unknown'})` });
    }
  };
  const startedAt = new Date().toISOString();
  mkdirSync(join(root, '.factory', 'runs'), { recursive: true });
  for (let tries = 0; !takeLock(); tries++) {
    const held = runnerLockState(readRunnerLock(root), alive);
    const detail = held.state === 'held' ? `Another headless run (pid ${held.pid}, since ${held.since}) holds .factory/runner.lock.`
      : held.state === 'orphans' ? `Agents of an earlier headless run are still running: ${held.children.join(', ')}. Stop them or wait, then run again.` : null;
    if (detail || tries > 0) return { ended, blocked, stopped: { reason: 'lock-held', detail: detail ?? 'Could not take .factory/runner.lock.' }, log: null };
    try { unlinkSync(lockFile); } catch { /* another run removed it */ }
  }

  // ------------------------------------------------ the run log: one JSON object per line, never a prompt
  const logName = `${startedAt.replace(/[:.]/g, '-')}-${process.pid}.jsonl`;
  const logFd = openSync(join(root, '.factory', 'runs', logName), 'wx');
  const log = (event, fields = {}) => writeSync(logFd, `${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`);
  const line = (v) => outsideLine(v, roots);
  log('run-start', { pid: process.pid, cli: adapter.name });

  // ------------------------------------------------ durable state: failure counts, the outage count, the last run
  // Kept in .factory/runner-state.json so a run restarted after a crash, a reboot or a stop does not hand a task fresh
  // tries, and so `job.mjs queue` can say why the last run stopped.
  const stateFile = join(root, '.factory', 'runner-state.json');
  const state = readRunnerState(readRunnerStateText(root), Date.now());
  /** Writes the state through a temporary file and a rename. A failure is logged, never thrown: the run goes on. */
  const saveState = () => {
    const tmp = `${stateFile}.${process.pid}.tmp`;
    try {
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
      renameSync(tmp, stateFile);
    } catch (e) {
      try { unlinkSync(tmp); } catch { /* never written */ }
      log('skip', { who: 'state', why: `could not write .factory/runner-state.json (${typeof e?.code === 'string' ? e.code : 'unknown'})` });
    }
  };

  // ------------------------------------------------ stops
  const wakeAll = () => { for (const w of wakers) w(); wakers.clear(); };
  const killAll = (kinds) => { for (const [pid, kind] of children) if (kinds.includes(kind)) killTree(pid); };
  const stop = (reason, detail) => {
    if (!stopped) stopped = { reason, detail: detail === null ? null : line(detail) };
    halted = true;
    killAll(['cli']);
    wakeAll();
  };
  const onAbort = () => stop('aborted', null);
  const onForce = () => { stop('aborted', null); killAll(['cli', 'job']); };
  signal?.addEventListener('abort', onAbort);
  force?.addEventListener('abort', onForce);
  if (signal?.aborted) onAbort();
  if (force?.aborted) onForce();
  const sleep = (ms) => new Promise((done) => { const t = setTimeout(done, ms); wakers.add(() => { clearTimeout(t); done(); }); });

  // ------------------------------------------------ processes
  /** Spawns one process with an argument array and no shell; resolves with what it did, never rejects. */
  const runProcess = ({ file, args, stdin, timeoutMs, kind }) => new Promise((resolve) => {
    const startMs = Date.now();
    let child;
    try {
      child = spawn(file, args, { cwd: root, env, shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ error: e.code ?? e.message });
      return;
    }
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (d) => { if (out[name].length < OUTPUT_CAP) out[name] += d; });
    let timedOut = false;
    let done = false;
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs) : null;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (children.delete(child.pid)) rewriteLock();
      resolve({ ...result, ...out, timedOut, ms: Date.now() - startMs });
    };
    child.on('error', (e) => finish({ error: e.code ?? e.message }));
    child.on('close', (code, sig) => finish({ code, signal: sig }));
    if (child.pid !== undefined) {
      children.set(child.pid, kind);
      rewriteLock();
    }
    if (stdin !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdin);
    }
  });

  // job.mjs calls other than gate and merge run one at a time, first in, first out; a stop drops the waiting ones.
  let queue = Promise.resolve();
  /** Runs `job.mjs <argv>`; resolves with `{ code, stdout, stderr }`, or null once the run is stopping. */
  const jobCall = (argv, job = null) => {
    if (!allowedRunnerCommand(argv)) {
      stop('refused-command', `the runner may not run ${argv[0]}`);
      return Promise.resolve(null);
    }
    const call = async () => {
      if (halted) return null;
      const p = runProcess({ file: process.execPath, args: [jobScript, ...argv], kind: 'job' });
      running.add(p);
      const r = await p;
      running.delete(p);
      if (r.error !== undefined) throw new Error(`could not start the job script (${r.error})`);
      log('command', { ...(job && { job }), argv: argv.map(line), code: r.code, ms: r.ms });
      return halted ? null : r;
    };
    if (argv[0] === 'gate' || argv[0] === 'merge') return call();
    const result = queue.then(call);
    queue = result.catch(() => {});
    return result;
  };

  /** `queue` or `next` read as one JSON object, or null after a job-script stop. */
  const readJson = async (argv, job) => {
    const r = await jobCall(argv, job);
    if (!r) return null;
    if (r.code !== 0) return stop('job-script', scriptDetail(argv[0], r)), null;
    const v = jsonObject(r.stdout);
    return v ?? (stop('job-script', `${argv[0]} printed no JSON`), null);
  };
  const readStep = async (id) => {
    const v = await readJson(['next', id, '--json'], id);
    if (v && !isPlain(v.step)) return stop('job-script', 'next printed no JSON'), null;
    if (v) log('step', { job: id, stage: line(v.step.stage), kind: line(v.step.kind) });
    return v && v.step;
  };

  // ------------------------------------------------ the CLI
  let cliVersion = null; // the default CLI's, for the run log

  // ------------------------------------------------ the CLIs: the run's own, and any runner.stages names (#126)
  const cliKey = (run) => JSON.stringify([run.adapter, run.command]);
  const clis = new Map([[cliKey(runner), { adapter, version: null }]]);
  /** Opens the CLI of each stage runner.stages moves to another one; false (and the run stopped) when it cannot. */
  const openStageClis = () => {
    for (const stage of Object.keys(runner.stages ?? {})) {
      const run = stageRun(runner, null, stage);
      if (clis.has(cliKey(run))) continue;
      if (typeof options.openAdapter !== 'function') return stop('internal', `runner.stages.${stage} names another CLI, but the run was given no way to open one`), false;
      clis.set(cliKey(run), { adapter: options.openAdapter(run.adapter, { command: run.command }), version: null });
    }
    return true;
  };
  /**
   * Starts the CLI an adapter's invocation names. An invocation with a `problem` (an agent file it cannot read) stops
   * the run. One with `promptFile` gets that text in a file under .factory/runs for the run, its path in place of the
   * `{promptFile}` argument, for a CLI that reads no stdin; the file is removed when the process ends.
   */
  const startCli = async (inv, timeoutMs) => {
    if (typeof inv.problem === 'string') return stop('cli-error', inv.problem), null;
    const problem = cliStartProblem(inv.file, process.platform);
    if (problem) return stop('cli-error', problem), null;
    if (typeof inv.promptFile !== 'string') return runProcess({ file: inv.file, args: inv.args, stdin: inv.stdin, timeoutMs, kind: 'cli' });
    const path = join(root, '.factory', 'runs', `prompt-${process.pid}-${randomUUID()}.md`);
    writeFileSync(path, inv.promptFile);
    try {
      return await runProcess({ file: inv.file, args: inv.args.map((a) => (a === '{promptFile}' ? path : a)), stdin: inv.stdin, timeoutMs, kind: 'cli' });
    } finally {
      try { unlinkSync(path); } catch { /* already gone */ }
    }
  };

  // ------------------------------------------------ workers: one per job
  /** Counts one failure of `who` in the step, durably, and says what to do: 'retry' or 'block'. */
  const fail = (job, step, who) => {
    const key = failureKey(job, step, who);
    const n = (state.failures[key]?.n ?? 0) + 1;
    state.failures[key] = { n, at: new Date().toISOString() };
    saveState();
    return { n, decision: decideAgentRetry(n) };
  };

  // One outage hits every job at once, so all workers share one wait instead of each counting its own.
  let pause = null;
  /**
   * Waits out a rate limit or an outage the CLI reported: 'again' to rerun the agent, 'halted' when the run is
   * stopping, 'used-up' once OUTAGE_MAX_WAITS waits in a row have passed (the count starts again for the next run).
   */
  const waitOutage = async (job, who, detail) => {
    if (!pause) {
      state.outage += 1;
      const ms = outageWaitMs(state.outage, outageUnitMs);
      if (ms === null) state.outage = 0;
      saveState();
      if (ms === null) return 'used-up';
      log('backoff', { job, who, waits: state.outage, ms, detail: line(detail) });
      pause = sleep(ms).finally(() => { pause = null; });
    }
    await pause;
    return halted ? 'halted' : 'again';
  };

  async function worker(id) {
    let blockTaken = false;
    let modelRefused = null;
    /** Ends this job's run at a step this worker may not take: the job stays where it is for a worker that may. */
    const refuse = (jobId, stage, reason) => {
      log('refused', { job: jobId, stage: line(stage), why: line(reason) });
      ended.push({ job: jobId, stage, waitingFor: 'worker', reason: line(reason) });
    };
    /** Blocks the job once per worker; a later block decision is skipped and logged. */
    const block = async (reason, who) => {
      if (blockTaken) return void log('skip', { job: id, who, why: 'the job is already blocked' });
      blockTaken = true;
      const r = await jobCall(['block', id, `--reason=${reason}`], id);
      if (!r) return;
      if (r.code !== 0) return void stop('block-failed', scriptDetail('block', r));
      blocked.push({ job: id, reason });
      log('block', { job: id, who, reason });
    };
    const blockFor = (who, failure) => block(line(`${who} failed twice: ${failureText(failure)}`), who);

    /** One task of an agents step, run until it ends: fresh runs, retries and restarts included. */
    async function runTask(step, task) {
      let current = { ...task, stage: step.stage, round: step.round, specRound: step.specRound };
      let prompt = task.prompt;
      while (!halted) {
        const minutes = Object.hasOwn(runner.timeoutMinutes, current.usageStage) ? runner.timeoutMinutes[current.usageStage] : runner.timeoutMinutes.default;
        const session = randomUUID();
        // The stage's own CLI and model when runner.stages names them (#126), else the run's CLI and the slot's model.
        const run = stageRun(runner, current.model, current.usageStage);
        const { adapter, version: cliVersion } = clis.get(cliKey(run));
        const noModel = stepRefusal(permits, { stage: current.stage, model: run.model });
        if (noModel) { modelRefused = noModel; return; }
        const inv = adapter.invocation({ agent: current.agent, agentFile: join(root, '.claude', 'agents', `${current.agent}.md`), model: run.model, prompt, sessionId: session, permissionMode: runner.permissionMode, maxBudgetUsd: runner.maxBudgetUsd });
        log('agent-start', { job: id, who: current.agent, cli: adapter.name, model: line(run.model), session });
        const proc = await startCli(inv, minutes * 60_000);
        if (!proc || halted) return;
        if (proc.error !== undefined) return void stop('cli-error', spawnErrorDetail(inv.file, proc.error, process.platform));
        const outcome = proc.timedOut ? { status: 'timeout', finalText: null, models: null, sessionId: null, detail: null } : adapter.readOutcome(proc, inv);
        for (const argv of usageArgs(current, outcome, adapter.transcripts(outcome, env), { job: id, cli: adapter.name, cliVersion, ms: proc.ms })) {
          if (!await jobCall(argv, id)) return;
        }
        let failure = null;
        let follow = null;
        if (outcome.status === 'timeout') failure = { kind: 'timeout', minutes };
        else if (outcome.status !== 'ok' && outcome.status !== 'cli-error') failure = { kind: 'agent-error', detail: outcome.detail };
        else if (outcome.status === 'ok') {
          const parsed = parseResultLine(outcome.finalText);
          const f = parsed.ok ? followUpArgs(current, parsed, roots) : null;
          if (!parsed.ok) failure = { kind: 'no-result', problem: parsed.problem };
          else if (f.problem) failure = { kind: 'bad-result', problem: f.problem };
          else follow = f;
        }
        const tail = outcome.status !== 'ok' || failure ? { tail: outsideTail(outcome.finalText ?? proc.stderr, roots) } : {};
        log('agent-end', { job: id, who: current.agent, status: outcome.status, ms: proc.ms, detail: outcome.detail === null ? null : line(outcome.detail), ...tail });
        if (outcome.status === 'cli-error' && transientCliError(outcome.detail)) {
          // The service, not the agent, failed: wait and run the same agent again, without counting a failure.
          const after = await waitOutage(id, current.agent, outcome.detail);
          if (after === 'again') continue;
          if (after === 'used-up') stop('outage', `the service stayed unavailable through ${OUTAGE_MAX_WAITS} waits: ${outcome.detail}`);
          return;
        }
        if (outcome.status === 'cli-error') return void stop('cli-error', outcome.detail);
        if (outcome.status === 'ok' && state.outage) {
          state.outage = 0;
          saveState();
        }
        if (follow?.blocked !== undefined) return void await block(line(follow.blocked), current.agent);
        let retryText = null;
        if (follow) {
          const r = await jobCall(follow.argv, id);
          if (!r) return;
          const now = await readStep(id);
          if (!now || !stepHoldsTask(now, current)) return;
          if (r.code === 0) {
            // A follow-up that succeeds is never a failure: a failed gate sent the job back to this agent, so it starts again.
            const again = now.tasks.find((t) => t.agent === current.agent && t.usageStage === current.usageStage);
            current = { ...again, stage: now.stage, round: now.round, specRound: now.specRound };
            prompt = again.prompt;
            continue;
          }
          failure = { kind: 'refused', command: follow.argv[0], error: errorLine(r.stderr) ?? errorLine(r.stdout), code: r.code };
          // The retry carries what the job script said, from its first ERROR: line on.
          const said = errorLine(r.stderr) === null ? r.stdout : r.stderr;
          const at = said.search(/^ERROR:/m);
          retryText = at === -1 ? null : said.slice(at);
        } else {
          const now = await readStep(id);
          if (!now || !stepHoldsTask(now, current)) return;
        }
        const { n, decision } = fail(id, current, current.agent);
        if (decision === 'block') return void await blockFor(current.agent, failure);
        log('retry', { job: id, who: current.agent, failures: n, detail: line(failureText(failure)) });
        prompt = withFailure(current.prompt, retryText ?? failureText(failure));
      }
    }

    let step = await readStep(id);
    while (step && !halted) {
      if (step.kind === 'human' || step.kind === 'done') {
        const human = step.kind === 'human';
        ended.push({ job: id, stage: step.stage, waitingFor: human ? step.waitingFor ?? null : null, reason: human && typeof step.reason === 'string' ? line(step.reason) : null });
        return;
      }
      // A coordinator's worker may be limited to some stages (E6.6): the job stops here for a worker that may go on.
      const refused = stepRefusal(permits, { stage: step.stage });
      if (refused) return void refuse(id, step.stage, refused);
      if (step.kind === 'command') {
        const name = step.command?.name;
        const r = await jobCall([name, ...(step.command.args ?? [])], id);
        if (!r) return;
        const next = await readStep(id);
        if (!next) return;
        const what = afterCommand(step, next, r.code, `${r.stdout}${r.stderr}`);
        if (what === 'wait') {
          log('skip', { job: id, who: name, why: 'another merge run is already waiting' });
          await sleep(MERGE_WAIT_MS);
          step = await readStep(id);
          continue;
        }
        if (what === 'fail') {
          const failure = r.code === 0 ? { kind: 'same-step', command: name } : { kind: 'refused', command: name, error: errorLine(r.stderr) ?? errorLine(r.stdout), code: r.code };
          const { n, decision } = fail(id, step, name);
          if (decision === 'block') return void await blockFor(name, failure);
          log('retry', { job: id, who: name, failures: n, detail: line(failureText(failure)) });
        }
        step = next;
        continue;
      }
      const tasks = Array.isArray(step.tasks) ? step.tasks : [];
      if (!tasks.length) {
        const who = `the ${step.stage} step`;
        const { n, decision } = fail(id, step, who);
        if (decision === 'block') return void await blockFor(who, { kind: 'no-tasks' });
        log('retry', { job: id, who, failures: n, detail: failureText({ kind: 'no-tasks' }) });
      } else await Promise.all(tasks.map((t) => runTask(step, t)));
      if (blockTaken) return;
      if (modelRefused) return void refuse(id, step.stage, modelRefused);
      step = await readStep(id);
    }
  }

  // ------------------------------------------------ the run
  const live = new Set();
  const startWorker = (id) => {
    const p = worker(id).catch((e) => stop('internal', e?.message ?? String(e))).finally(() => live.delete(p));
    live.add(p);
  };
  try {
    // Every CLI the run may start answers its version command first, so a missing one stops the run before any job.
    if (!halted) openStageClis();
    for (const cli of clis.values()) {
      if (halted) break;
      const inv = cli.adapter.version();
      const proc = await startCli(inv, versionTimeoutMs);
      if (!proc || halted) break;
      if (proc.error !== undefined) stop('cli-error', spawnErrorDetail(inv.file, proc.error, process.platform));
      else if (proc.timedOut) stop('cli-error', `the CLI "${inv.file}" version command timed out`);
      else if (proc.code !== 0) stop('cli-error', `the CLI "${inv.file}" version command exited ${proc.code}`);
      else cli.version = cli.adapter.readVersion(proc.stdout);
    }
    cliVersion = clis.get(cliKey(runner)).version;
    let only = options.only ?? null;
    if (!halted && options.issue !== undefined && options.issue !== null) {
      const r = await jobCall(['create', String(options.issue)]);
      if (r && r.code !== 0) stop('job-script', scriptDetail('create', r));
      else if (r) {
        const id = /^\[([^\]\s]+)\] stage=/m.exec(r.stdout)?.[1];
        if (id) only = id;
        else stop('job-script', 'create printed no job id');
      }
    }
    if (halted) { /* stopped before any job */ } else if (only !== null) startWorker(only);
    else {
      const seen = new Set();
      const tried = new Set();
      for (;;) {
        const q = await readJson(['queue']);
        if (!q) break;
        let fresh = false;
        for (const entry of Array.isArray(q.running) ? q.running : []) {
          if (isPlain(entry) && typeof entry.id === 'string' && !seen.has(entry.id)) { seen.add(entry.id); fresh = true; startWorker(entry.id); }
        }
        const entry = (Array.isArray(q.startNow) ? q.startNow : []).find((e) => !tried.has(e));
        if (entry !== undefined) {
          tried.add(entry);
          const argv = startArgs(entry, SELF);
          if (!argv) log('skip', { who: 'queue', entry: line(String(entry)), why: 'not a create command the runner reads' });
          else {
            const r = await jobCall(argv);
            if (r && r.code !== 0) stop('job-script', scriptDetail('create', r));
          }
          if (halted) break;
          continue;
        }
        if (!live.size && !fresh) break;
        await Promise.race(live);
        if (halted) break;
      }
    }
    await Promise.all(live);
  } catch (e) {
    stop('internal', e?.message ?? String(e));
    await Promise.all(live);
  } finally {
    await Promise.all(running);
    signal?.removeEventListener('abort', onAbort);
    force?.removeEventListener('abort', onForce);
    if (stopped) log('stop', stopped);
    state.lastRun = { at: new Date().toISOString(), stopped };
    saveState();
    log('run-end', { cliVersion, ended: ended.length, blocked: blocked.length });
    released = true;
    closeSync(logFd);
    // A lock left behind names this run's pid, which the next run finds dead and removes.
    if (runnerLockState(readRunnerLock(root), (pid) => pid === process.pid).state === 'held') {
      try { unlinkSync(lockFile); } catch { /* left for the next run */ }
    }
  }
  return { ended, blocked, stopped, log: `.factory/runs/${logName}` };
}
