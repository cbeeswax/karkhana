// End-to-end tests of the job program: the headless runner, in factory/lib/runner/, run by factory/cli/run.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OUTAGE_MAX_WAITS,
  RUNNER_COMMANDS,
  failureKey,
  failureText,
  outsideLine,
  runnerChoice,
  runnerLockState,
  spawnErrorDetail,
  withFailure,
} from '../factory/lib/core.mts';
import { openAdapter } from '../factory/lib/adapters.mts';
import type { AgentRequest, HarnessAdapter } from '../factory/lib/adapters.mts';
import type { AdapterName } from '../factory/lib/core/config-types.mts';
import { alive } from '../factory/lib/env.mts';
import { runFactory as runFactoryTyped } from '../factory/lib/runner/index.mts';
import type { RunOptions, RunResult } from '../factory/lib/runner/index.mts';
import { untyped } from './untyped.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import {
  BUILD_NOTE,
  CRITERIA,
  PR_DESCRIPTION,
  review,
  tline,
} from './job-fixtures.mts';
import {
  JOB,
  createJob,
  makeRepo,
  present,
  transcripts,
} from './job-harness.mts';
import type { Rec, Repo } from './job-harness.mts';

// ---------------------------------------------------------------- the headless orchestrator (#120)

const RUN_FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const RUN_FAKE = join(RUN_FIXTURES, 'fake-cli.mjs');
const RUN_WRAPPER = join(RUN_FIXTURES, 'job-wrapper.mjs');
const RUN_REPO = { approval: { auditRate: 0, autoMerge: false } };
const RUN_PLAN = {
  'factory-intake': [{ files: { '{jobDir}/intake.md': '# Intake\n' }, final: 'Read the issue.\nRESULT: decision=accept type=chore risk=low pain=low surfaces=docs reason="small note"' }],
  'factory-spec': [{ files: { '{jobDir}/spec.md': '<SPEC>' }, final: 'RESULT: spec-written' }],
  'factory-builder': [{ files: { '{worktree}/notes/demo.md': '# Demo\n', '{jobDir}/pr.md': '<PR>', '{jobDir}/build-{round}.md': '<BUILD>' }, commit: true, final: 'RESULT: built' }],
  'factory-reviewer-code': [{ files: { '{jobDir}/review-{round}-code.md': '<REVIEW>' }, final: 'RESULT: verdict=pass summary="fine"' }],
  'factory-approver': [{ files: { '{jobDir}/decision.md': '# Decision\n' }, final: 'RESULT: decision=escalate reason="a person merges"' }],
};
const RUN_SWAPS = { '<SPEC>': `# Spec\n${CRITERIA}`, '<PR>': PR_DESCRIPTION, '<BUILD>': BUILD_NOTE, '<REVIEW>': review('pass', 'Looks right.') };

/** An adapter as HarnessAdapter has it, except that its name may be a test's CLI, such as 'fake-cli'. */
type FakeAdapter = Omit<HarnessAdapter, 'name'> & { name: string };
/** runFactory's options with a test's adapter, and a test's openAdapter. */
type FakeRunOptions = Omit<RunOptions, 'adapter' | 'openAdapter'> & {
  adapter: FakeAdapter;
  openAdapter?: (name: AdapterName, options: { command: string | null }) => FakeAdapter;
};
const isRunResult = (x: unknown): x is RunResult => isPlain(x)
  && Array.isArray(x.ended) && x.ended.every((e) => isPlain(e) && typeof e.job === 'string' && (e.reason === null || typeof e.reason === 'string'))
  && Array.isArray(x.blocked) && x.blocked.every((b) => isPlain(b) && typeof b.job === 'string' && typeof b.reason === 'string')
  && (x.stopped === null || (isPlain(x.stopped) && typeof x.stopped.reason === 'string' && (x.stopped.detail === null || typeof x.stopped.detail === 'string')))
  && (x.log === null || typeof x.log === 'string');
/**
 * runFactory with a test's adapter. Its types take only an adapter named for one of the CLIs (AdapterName); the
 * runner only writes the name into its log and the usage records, where these tests read 'fake-cli'.
 */
async function runFactory(options: FakeRunOptions): Promise<RunResult> {
  const res = await untyped(runFactoryTyped, options);
  assert.ok(isRunResult(res), `runFactory resolves with { ended, blocked, stopped, log }: ${JSON.stringify(res)}`);
  return res;
}

/** The test's adapter: the Claude Code adapter's readers, with the fake CLI as its process. */
function runFakeAdapter(planFile: string, found?: string[]): FakeAdapter {
  const claude = openAdapter('claude-code', { command: null });
  return {
    name: 'fake-cli',
    invocation: (req: AgentRequest) => ({ file: process.execPath, args: [RUN_FAKE, '--plan', planFile, '--agent', req.agent, '--model', req.model, '--session-id', req.sessionId], stdin: req.prompt }),
    version: () => ({ file: process.execPath, args: [RUN_FAKE, '--plan', planFile, '--version'] }),
    readOutcome: claude.readOutcome,
    readVersion: claude.readVersion,
    transcripts: () => (Array.isArray(found) ? found : []),
  };
}

/**
 * A temp folder holding `plan.json` (RUN_PLAN with `change` merged over it, placeholders replaced), with readers for
 * what the fake CLI, the wrapper and the run log leave there.
 */
function runSetup(r: Repo, change: Rec = {}, wrapper: Rec | null = null) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-run-'));
  const plan = join(dir, 'plan.json');
  let text = JSON.stringify({ ...RUN_PLAN, ...change });
  for (const [from, to] of Object.entries(RUN_SWAPS)) text = text.replaceAll(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1));
  writeFileSync(plan, text);
  if (wrapper) writeFileSync(join(dir, 'wrapper.json'), JSON.stringify(wrapper));
  const lines = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    dir,
    plan,
    calls: () => lines('calls.jsonl'),
    wrapped: () => lines('wrapper.jsonl'),
    log: (res: RunResult) => readFileSync(join(r.root, present(res.log, 'the run log')), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }),
  };
}

/** runFactory's options for a test: the fake adapter, the default runner settings and a decoy FACTORY_ROOT. */
type RunSetup = ReturnType<typeof runSetup>;
function runOpts(r: Repo, s: RunSetup, extra: Partial<FakeRunOptions> = {}): FakeRunOptions {
  const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_NO_GH: '1', FACTORY_ROOT: join(s.dir, 'decoy-root'), FAKE_WRAPPER_DIR: s.dir };
  delete env.NODE_TEST_CONTEXT;
  return { root: r.root, jobScript: JOB, runner: runnerChoice({}).runner, adapter: runFakeAdapter(s.plan), env, ...extra };
}
const runWrapped = (r: Repo, s: RunSetup, extra: Partial<FakeRunOptions> = {}) => runOpts(r, s, { jobScript: RUN_WRAPPER, ...extra });
const runRoots = (r: Repo) => [r.root, tmpdir(), homedir()];
const runLock = (r: Repo) => join(r.root, '.factory', 'runner.lock');
const runGone = async (pidFile: string) => {
  const pid = Number(readFileSync(pidFile, 'utf8'));
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch (e) { if (dig(e, 'code') === 'ESRCH') return true; }
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
};
const runWaitFor = async (file: string) => { while (!existsSync(file)) await new Promise((done) => setTimeout(done, 20)); };

test('headless run: one job from intake to the merge question with no chat window (#120 AC21, AC37)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r);
  try {
    const { id } = createJob(r, '--title', 'Runner demo', '--body', 'Add a note', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    const job = r.state(id);
    assert.deepEqual({ ...res, log: null }, { ended: [{ job: id, stage: 'needs-human', waitingFor: 'approval', reason: outsideLine(job.blockedReason, runRoots(r)) }], blocked: [], stopped: null, log: null });
    assert.match(present(res.log), /^\.factory\/runs\/.+\.jsonl$/);
    assert.deepEqual([job.stage, job.waitingFor], ['needs-human', 'approval']);
    const usage = job.usage.map((u) => [u.stage, u.tokens, u.model, present(u.identity).cli, present(u.identity).agent]);
    assert.deepEqual(usage, [['intake', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-intake'], ['spec', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-spec'], ['build', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-builder'], ['review', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-reviewer-code']]);
    const [first, ...rest] = s.calls().filter((c) => !c.argv.includes('--version'));
    assert.equal(first.stdin, `Job ${id}. Job dir: ${join(r.root, 'factory', 'jobs', id)}. Worktree: ${job.worktree}. Round: 1. Spec round: 1. Follow your agent instructions.`);
    assert.deepEqual(first.argv.slice(first.argv.indexOf('--agent'), first.argv.indexOf('--agent') + 4), ['--agent', 'factory-intake', '--model', 'fable']);
    assert.equal(rest.length, 3);
    const real = (p: string) => realpathSync(p);
    for (const c of s.calls()) assert.deepEqual([real(c.cwd), real(c.factoryRoot)], [real(r.root), real(r.root)]);
    assert.ok(!existsSync(join(s.dir, 'decoy-root')));
    const log = s.log(res);
    const commands = log.filter((e) => e.event === 'command');
    assert.ok(commands.length > 0);
    for (const e of commands) assert.ok(RUNNER_COMMANDS.includes(e.argv[0]) && !['approve-human', 'feedback', 'reject', 'answer'].includes(e.argv[0]), e.argv[0]);
    assert.ok(!readFileSync(join(r.root, present(res.log)), 'utf8').includes('Follow your agent instructions'));
    assert.ok(!existsSync(runLock(r)));
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a refused follow-up is retried fresh with the refusal (#120 AC22)', async () => {
  const r = makeRepo(RUN_REPO);
  const original = present(RUN_PLAN['factory-intake'][0]);
  const s = runSetup(r, { 'factory-intake': [{ final: original.final }, { ...original, needPrompt: 'intake.md is missing' }], 'factory-spec': [{ final: 'RESULT: blocked reason="stop here"' }] });
  try {
    const { id } = createJob(r, '--title', 'Refused', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.equal(res.stopped, null);
    const intake = s.calls().filter((c) => c.argv.includes('factory-intake'));
    assert.equal(intake.length, 2);
    const session = (c: { argv: string[] }) => c.argv[c.argv.indexOf('--session-id') + 1];
    assert.notEqual(session(intake[0]), session(intake[1]));
    const refusal = intake[1].stdin.slice(intake[1].stdin.indexOf('What went wrong:\n') + 'What went wrong:\n'.length);
    assert.equal(intake[1].stdin, withFailure(intake[0].stdin, refusal));
    assert.ok(refusal.startsWith(`ERROR: intake.md is missing from ${join(r.root, 'factory', 'jobs', id)}`), refusal);
    assert.notEqual(r.state(id).stage, 'intake');
    const retries = s.log(res).filter((e) => e.event === 'retry');
    assert.equal(retries.length, 1);
    assert.deepEqual([retries[0].who, retries[0].failures], ['factory-intake', 1]);
    assert.ok(retries[0].detail.startsWith('the job script refused intake: ERROR: intake.md is missing from <root>'), retries[0].detail);
    assert.equal(retries[0].detail, outsideLine(failureText({ kind: 'refused', command: 'intake', error: refusal.split(/\r?\n/)[0], code: 1 }), runRoots(r)));
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: two failures, a blocked result and no JSON block the job (#120 AC23)', async () => {
  const r = makeRepo(RUN_REPO);
  const cases = [
    [[{ final: `Thinking about ${r.root}\ndone` }], 'factory-intake failed twice: no usable RESULT: line (the last line is not a RESULT: line)', 2],
    [[{ final: 'RESULT: blocked reason="the issue asks for two products"' }], 'the issue asks for two products', 1],
    [[{ stdout: 'not json', stderr: 'first\nsecond' }], 'factory-intake failed twice: the CLI printed no JSON result', 2],
  ] satisfies [Rec[], string, number][];
  try {
    for (const [attempts, reason, runs] of cases) {
      const s = runSetup(r, { 'factory-intake': attempts });
      try {
        const { id } = createJob(r, '--title', `Blocked ${runs}`, '--no-setup');
        const res = await runFactory(runOpts(r, s, { only: id }));
        assert.deepEqual([res.blocked, res.ended, res.stopped], [[{ job: id, reason }], [], null], reason);
        assert.deepEqual([r.state(id).stage, r.state(id).blockedReason], ['needs-human', reason]);
        const calls = s.calls().filter((c) => c.argv.includes('factory-intake'));
        assert.equal(calls.length, runs);
        if (runs === 2 && reason.includes('RESULT')) assert.ok(present(calls[1]).stdin.endsWith('What went wrong:\nno usable RESULT: line (the last line is not a RESULT: line)'));
        const blocks = s.log(res).filter((e) => e.event === 'command' && e.argv[0] === 'block');
        assert.equal(blocks.length, 1);
        if (runs === 1) assert.equal(blocks[0].argv[2], '--reason=the issue asks for two products');
        assert.equal(s.log(res).filter((e) => e.event === 'retry').length, runs - 1);
      } finally { s.cleanup(); }
    }
  } finally { r.cleanup(); }
});

test('headless run: a run past its timeout is killed with its process tree (#120 AC24)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ hang: true }] });
  try {
    const { id } = createJob(r, '--title', 'Hangs', '--no-setup');
    // 6 seconds: on a loaded machine 1.2 s ended the fake agent before it had started the grandchild whose pid is read below (#690).
    const runner = { ...runnerChoice({}).runner, timeoutMinutes: { default: 45, build: 120, intake: 0.1 } };
    const res = await runFactory(runOpts(r, s, { only: id, runner }));
    assert.deepEqual(res.blocked, [{ job: id, reason: 'factory-intake failed twice: timed out after 0.1 minutes' }]);
    assert.ok(await runGone(join(s.dir, 'grandchild.pid')), 'the timed-out tree is gone');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a CLI that cannot run stops the run without touching jobs (#120 AC25)', async () => {
  const r = makeRepo(RUN_REPO);
  try {
    const { id } = createJob(r, '--title', 'No CLI', '--no-setup');
    const jobJson = join(r.root, 'factory', 'jobs', id, 'job.json');
    const before = readFileSync(jobJson, 'utf8');
    const roots = runRoots(r);
    const run = async (change: Rec, extra?: Partial<FakeRunOptions>, adapt = (a: FakeAdapter): FakeAdapter => a) => {
      const s = runSetup(r, change);
      try {
        const opts = runOpts(r, s, { only: id, ...extra });
        const res = await runFactory({ ...opts, adapter: adapt(opts.adapter) });
        assert.ok(!existsSync(runLock(r)));
        return { res, s, calls: s.calls(), log: s.log(res) };
      } finally { s.cleanup(); }
    };
    const a = await run({}, {}, (adapter) => ({ ...adapter, version: () => ({ file: 'factory-no-such-cli-xyz', args: [] }) }));
    assert.deepEqual(a.res.stopped, { reason: 'cli-error', detail: spawnErrorDetail('factory-no-such-cli-xyz', 'ENOENT', process.platform) });
    assert.deepEqual(a.log.filter((e) => e.event === 'command'), []);
    const b = await run({ version: { exit: 4 } });
    assert.equal(present(b.res.stopped).reason, 'cli-error');
    assert.ok(present(present(b.res.stopped).detail).endsWith('version command exited 4'), present(present(b.res.stopped).detail));
    assert.equal(readFileSync(jobJson, 'utf8'), before);
    const c = await run({ 'factory-intake': [{ exit: 3, stderr: `not signed in: ${r.root}/cfg` }] });
    assert.deepEqual([c.res.stopped, c.res.blocked], [{ reason: 'cli-error', detail: 'not signed in: <root>/cfg' }, []]);
    assert.equal(readFileSync(jobJson, 'utf8'), before, 'the job is still at intake with its blockedReason unchanged');
    assert.ok(!c.log.some((e) => e.event === 'command' && e.argv[0] === 'block'));
    const s = runSetup(r, { version: { hang: true } });
    try {
      const before2 = readFileSync(jobJson, 'utf8');
      const res = await runFactory(runOpts(r, s, { only: id, versionTimeoutMs: 5000 }));
      assert.deepEqual(res.stopped, { reason: 'cli-error', detail: outsideLine(`the CLI "${process.execPath}" version command timed out`, roots) });
      assert.equal(readFileSync(jobJson, 'utf8'), before2);
      assert.deepEqual(s.calls().filter((x) => !x.argv.includes('--version')), []);
      assert.ok(await runGone(join(s.dir, 'grandchild.pid')));
    } finally { s.cleanup(); }
  } finally { r.cleanup(); }
});

test('headless run: one live headless run per checkout, and queue reports it (#120 AC26)', async () => {
  const r = makeRepo(RUN_REPO);
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const s = runSetup(r, { 'factory-intake': [{ ...RUN_PLAN['factory-intake'][0], copyLock: true, final: 'RESULT: blocked reason="enough"' }] });
  try {
    const { id } = createJob(r, '--title', 'Locked', '--no-setup');
    mkdirSync(join(r.root, '.factory'), { recursive: true });
    const held = JSON.stringify({ pid: sleeper.pid, at: '2026-12-13T10:00:00.000Z', children: [] });
    writeFileSync(runLock(r), held);
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.deepEqual(res, { ended: [], blocked: [], stopped: { reason: 'lock-held', detail: `Another headless run (pid ${sleeper.pid}, since 2026-12-13T10:00:00.000Z) holds .factory/runner.lock.` }, log: null });
    assert.equal(readFileSync(runLock(r), 'utf8'), held);
    assert.deepEqual(s.calls(), []);
    assert.deepEqual(JSON.parse(r.job('queue').out).runner, { pid: sleeper.pid, since: '2026-12-13T10:00:00.000Z' });
    writeFileSync(runLock(r), JSON.stringify({ pid: 2 ** 30, at: 'x', children: [sleeper.pid] }));
    assert.equal(present((await runFactory(runOpts(r, s, { only: id }))).stopped).detail, `Agents of an earlier headless run are still running: ${sleeper.pid}. Stop them or wait, then run again.`);
    writeFileSync(runLock(r), '{');
    const ran = await runFactory(runOpts(r, s, { only: id }));
    assert.equal(ran.stopped, null);
    const seen = readFileSync(join(s.dir, 'lock-seen.json'), 'utf8');
    const agentPid = s.calls().find((c) => c.argv.includes('factory-intake')).pid;
    assert.deepEqual(runnerLockState(seen, (pid: number) => pid === process.pid || alive(pid)), { state: 'held', pid: process.pid, since: JSON.parse(seen).at, children: [agentPid] });
    assert.ok(!existsSync(runLock(r)));
    assert.ok(!Object.hasOwn(JSON.parse(r.job('queue').out), 'runner'));
  } finally { sleeper.kill(); s.cleanup(); r.cleanup(); }
});

test('headless run: a lock that cannot be rewritten does not stop the run (#120 AC26)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ ...RUN_PLAN['factory-intake'][0], blockLock: true, final: 'RESULT: blocked reason="enough"' }] });
  try {
    const { id } = createJob(r, '--title', 'Lock in use', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.deepEqual([res.stopped, res.blocked], [null, [{ job: id, reason: 'enough' }]]);
    const log = s.log(res);
    assert.equal(log.at(-1).event, 'run-end');
    const skips = log.filter((e) => e.event === 'skip' && e.who === 'lock');
    assert.ok(skips.length > 0);
    for (const e of skips) assert.match(e.why, /^could not rewrite \.factory\/runner\.lock \([A-Z]+\)$/);
    assert.deepEqual(readdirSync(join(r.root, '.factory')).filter((f) => f.endsWith('.tmp')), []);
  } finally { rmSync(runLock(r), { recursive: true, force: true }); s.cleanup(); r.cleanup(); }
});

test('headless run: a stop waits for running job script calls, and force does not (#120 AC27)', async () => {
  const r = makeRepo(RUN_REPO);
  try {
    const hung = runSetup(r, { 'factory-intake': [{ hang: true }] });
    try {
      const { id } = createJob(r, '--title', 'Aborted', '--no-setup');
      const signal = new AbortController();
      const done = runFactory(runOpts(r, hung, { only: id, signal: signal.signal }));
      await runWaitFor(join(hung.dir, 'grandchild.pid'));
      signal.abort();
      assert.deepEqual((await done).stopped, { reason: 'aborted', detail: null });
      assert.ok(await runGone(join(hung.dir, 'grandchild.pid')));
      assert.deepEqual([r.state(id).stage, existsSync(runLock(r))], ['intake', false]);
    } finally { hung.cleanup(); }
    for (const forced of [false, true]) {
      // The forced call sleeps long enough for a slow kill on a loaded machine to land first (#702).
      const sleepMs = forced ? 8000 : 1500;
      const s = runSetup(r, {}, { usage: { started: 'usage-started', sleepMs, done: 'usage-done' } });
      try {
        const { id } = createJob(r, '--title', `Stopped ${forced}`, '--no-setup');
        const [signal, force] = [new AbortController(), new AbortController()];
        const done = runFactory(runWrapped(r, s, { only: id, signal: signal.signal, force: force.signal }));
        await runWaitFor(join(s.dir, 'usage-started'));
        signal.abort();
        if (forced) force.abort();
        const res = await done;
        assert.equal(present(res.stopped).reason, 'aborted');
        assert.ok(!existsSync(runLock(r)));
        if (forced) {
          await new Promise((wait) => setTimeout(wait, sleepMs + 1500));
          assert.ok(!existsSync(join(s.dir, 'usage-done')), 'force kills the running usage call');
        } else {
          assert.ok(existsSync(join(s.dir, 'usage-done')), 'a stop waits for the running usage call');
          assert.equal(s.wrapped().at(-1)[0], 'usage');
          assert.equal(r.state(id).stage, 'intake');
        }
      } finally { s.cleanup(); }
    }
  } finally { r.cleanup(); }
});

test('headless run: the run log blanks roots and keeps a tail of a failed run (#120 AC28)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: `${'x'.repeat(5000)}\n${r.root}` }] });
  try {
    const { id } = createJob(r, '--title', 'Tails', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    const ends = s.log(res).filter((e) => e.event === 'agent-end');
    assert.equal(ends.length, 2);
    for (const e of ends) assert.ok([...e.tail].length === 2000 && e.tail.endsWith('<root>'), e.tail.slice(-20));
    const text = readFileSync(join(r.root, present(res.log)), 'utf8');
    for (const form of [r.root, r.root.replaceAll('\\', '/'), JSON.stringify(r.root).slice(1, -1)]) assert.ok(!text.includes(form), form);
    assert.ok(s.log(res).every((e) => typeof e.at === 'string' && typeof e.event === 'string'));
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a rate limit or outage waits and reruns the same agent, without counting a failure (#127)', async () => {
  const r = makeRepo(RUN_REPO);
  const outage = (stderr: string) => ({ exit: 1, stderr });
  const s = runSetup(r, {
    'factory-intake': [outage('API Error: 429 rate limit reached'), outage('API Error: 529 Overloaded'), RUN_PLAN['factory-intake'][0]],
    'factory-spec': [{ final: 'RESULT: blocked reason="stop here"' }],
  });
  try {
    const { id } = createJob(r, '--title', 'Outage', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id, outageUnitMs: 5 }));
    assert.deepEqual([res.stopped, res.blocked], [null, [{ job: id, reason: 'stop here' }]]);
    const intake = s.calls().filter((c) => c.argv.includes('factory-intake'));
    assert.equal(intake.length, 3, 'two waits, then the agent ran');
    assert.equal(intake[2].stdin, intake[0].stdin, 'the rerun is the same prompt, with no failure added');
    const log = s.log(res);
    assert.deepEqual(log.filter((e) => e.event === 'backoff').map((e) => [e.who, e.waits, e.ms]), [['factory-intake', 1, 5], ['factory-intake', 2, 10]]);
    assert.equal(log.filter((e) => e.event === 'retry').length, 0, 'an outage is not the agent\'s failure');
    const state = JSON.parse(readFileSync(join(r.root, '.factory', 'runner-state.json'), 'utf8'));
    assert.equal(state.outage, 0, 'a run that went through clears the outage count');
    assert.deepEqual(state.lastRun.stopped, null);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: an outage past its waits stops the run, and queue says why (#127)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ exit: 1, stderr: 'Error: connect ECONNREFUSED' }] });
  try {
    const { id } = createJob(r, '--title', 'Long outage', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id, outageUnitMs: 1 }));
    assert.deepEqual(res.stopped, { reason: 'outage', detail: `the service stayed unavailable through ${OUTAGE_MAX_WAITS} waits: Error: connect ECONNREFUSED` });
    assert.equal(s.calls().filter((c) => c.argv.includes('factory-intake')).length, OUTAGE_MAX_WAITS + 1);
    assert.deepEqual(res.blocked, [], 'no job is blocked for the service\'s outage');
    assert.equal(r.state(id).stage, 'intake');
    const q = JSON.parse(r.job('queue').out);
    assert.deepEqual(q.lastHeadlessRun.stopped, res.stopped);
    assert.equal(JSON.parse(readFileSync(join(r.root, '.factory', 'runner-state.json'), 'utf8')).outage, 0, 'the next run starts its waits afresh');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a worker limited by stage or model stops the job at the step it may not take, and its steps name it (#140)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: 'RESULT: blocked reason="stop here"' }] });
  try {
    const { id } = createJob(r, '--title', 'Permitted', '--no-setup');
    let opts = runOpts(r, s, { only: id });
    let res = await runFactory({ ...opts, env: { ...opts.env, FACTORY_ALLOWED_STAGES: 'review,approve' } });
    assert.deepEqual(res.ended, [{ job: id, stage: 'intake', waitingFor: 'worker', reason: 'this worker may not run the intake stage' }]);
    res = await runFactory({ ...opts, env: { ...opts.env, FACTORY_ALLOWED_MODELS: 'some-other-model' } });
    assert.match(present(present(res.ended[0]).reason), /^this worker may not use the model \S+$/);
    assert.equal(s.calls().filter((c) => c.argv.includes('factory-intake')).length, 0, 'no agent ran');
    assert.equal(r.state(id).stage, 'intake', 'the job waits for a worker that may take it');
    opts = runOpts(r, s, { only: id });
    res = await runFactory({ ...opts, env: { ...opts.env, FACTORY_WORKER: 'worker-b', FACTORY_ALLOWED_STAGES: 'intake' } });
    assert.deepEqual(res.blocked, [{ job: id, reason: 'stop here' }]);
    assert.equal(present(r.state(id).history.at(-1)).by, 'worker-b', 'the job record names the worker that moved it');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: an adapter that asks for a prompt file gets one, removed after the run (#125)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: 'RESULT: blocked reason="read the file"' }] });
  try {
    const { id } = createJob(r, '--title', 'Prompt file', '--no-setup');
    const opts = runOpts(r, s, { only: id });
    const fake = opts.adapter;
    // The fake CLI as a CLI that reads no stdin: the prompt goes in a file, as the grok adapter asks.
    const adapter = { ...fake, invocation: (req: AgentRequest) => { const inv = fake.invocation(req); return { ...inv, args: [...inv.args, '--prompt-file', '{promptFile}'], stdin: undefined, promptFile: `FILE:${req.prompt}` }; } };
    const res = await runFactory({ ...opts, adapter });
    assert.deepEqual(res.blocked, [{ job: id, reason: 'read the file' }]);
    const call = s.calls().find((c) => c.argv.includes('factory-intake'));
    assert.ok(call.stdin.startsWith(`FILE:Job ${id}.`), call.stdin);
    const path = call.argv[call.argv.indexOf('--prompt-file') + 1];
    assert.ok(path.startsWith(join(r.root, '.factory', 'runs', 'prompt-')), path);
    assert.ok(!existsSync(path), 'the prompt file is removed when the run ends');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: an adapter that cannot read its agent file stops the run (#121 to #125)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r);
  try {
    const { id } = createJob(r, '--title', 'No agent file', '--no-setup');
    const opts = runOpts(r, s, { only: id });
    const adapter = { ...opts.adapter, invocation: () => ({ file: process.execPath, args: [], problem: 'cannot read the agent file for factory-intake (ENOENT)' }) };
    const res = await runFactory({ ...opts, adapter });
    assert.deepEqual([res.stopped, res.blocked], [{ reason: 'cli-error', detail: 'cannot read the agent file for factory-intake (ENOENT)' }, []]);
    assert.equal(r.state(id).stage, 'intake');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a stage on another CLI runs there with its own model, and the job records it (#126)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-spec': [{ final: 'RESULT: blocked reason="enough"' }] });
  try {
    const { id } = createJob(r, '--title', 'Two CLIs', '--no-setup');
    const opts = runOpts(r, s, { only: id });
    const runner = { ...runnerChoice({}).runner, stages: { intake: { adapter: 'codex' as const, model: 'gpt-6.2-sol' } } };
    const opened: [string, string | null][] = [];
    // The second CLI is the same fake under another name; the job's usage must carry that name and model.
    const openAdapter = (name: AdapterName, o: { command: string | null }) => { opened.push([name, o.command]); return { ...runFakeAdapter(s.plan), name: `fake-${name}` }; };
    const res = await runFactory({ ...opts, runner, openAdapter });
    assert.deepEqual(res.blocked, [{ job: id, reason: 'enough' }]);
    assert.deepEqual(opened, [['codex', null]]);
    const intake = s.calls().find((c) => c.argv.includes('factory-intake'));
    assert.equal(intake.argv[intake.argv.indexOf('--model') + 1], 'gpt-6.2-sol');
    const spec = s.calls().find((c) => c.argv.includes('factory-spec'));
    assert.equal(spec.argv[spec.argv.indexOf('--model') + 1], 'opus', 'a stage without an entry keeps its slot');
    assert.equal(s.calls().filter((c) => c.argv.includes('--version')).length, 2, 'both CLIs answered their version');
    const starts = s.log(res).filter((e) => e.event === 'agent-start').map((e) => [e.who, e.cli, e.model]);
    assert.deepEqual(starts, [['factory-intake', 'fake-codex', 'gpt-6.2-sol'], ['factory-spec', 'fake-cli', 'opus']]);
    assert.deepEqual(r.state(id).usage.map((u) => [u.stage, present(u.identity).cli]), [['intake', 'fake-codex'], ['spec', 'fake-cli']]);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a restarted run keeps its failure counts (#127)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: 'no result line' }] });
  try {
    const { id } = createJob(r, '--title', 'Restarted', '--no-setup');
    const { step } = JSON.parse(r.job('next', id, '--json').out);
    // An earlier run, since killed, had already counted one failure of this task.
    mkdirSync(join(r.root, '.factory'), { recursive: true });
    const failures = { [failureKey(id, step, 'factory-intake')]: { n: 1, at: new Date().toISOString() } };
    writeFileSync(join(r.root, '.factory', 'runner-state.json'), JSON.stringify({ failures, outage: 0, lastRun: null }));
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.equal(s.calls().filter((c) => c.argv.includes('factory-intake')).length, 1, 'no fresh tries after the restart');
    assert.deepEqual(res.blocked.map((b) => b.job), [id]);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: run.mjs refuses bad settings and arguments, and the issue path (#120 AC29)', async () => {
  const r = makeRepo({ ...RUN_REPO, runner: { permissionMode: 'bypassPermissions' } });
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const RUN = resolve(dirname(JOB), 'run.mjs');
  const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: r.root, FACTORY_NO_GH: '1' };
  delete env.NODE_TEST_CONTEXT;
  const run = (...args: string[]) => spawnSync(process.execPath, [RUN, ...args], { cwd: r.root, encoding: 'utf8', env });
  const usage = 'Usage: node factory/bin/run.mjs [--watch | <job id> | <issue number>]';
  const s = runSetup(r);
  try {
    const refused = run();
    assert.equal(refused.status, 1);
    assert.ok(refused.stderr.includes('ERROR: runner.permissionMode cannot be bypassPermissions'), refused.stderr);
    for (const args of [['--bogus'], ['a', 'b'], ['--watch', '12']]) {
      const out = run(...args);
      assert.deepEqual([out.status, out.stdout.includes(usage) || out.stderr.includes(usage)], [2, true], args.join(' '));
    }
    const help = run('--help');
    assert.deepEqual([help.status, help.stdout.trim()], [0, usage]);
    writeFileSync(join(r.root, 'factory', 'factory.config.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(r.root, 'factory', 'factory.config.json'), 'utf8')), runner: {} }));
    mkdirSync(join(r.root, '.factory'), { recursive: true });
    writeFileSync(runLock(r), JSON.stringify({ pid: sleeper.pid, at: 'then', children: [] }));
    const locked = run();
    assert.equal(locked.status, 2);
    assert.ok(locked.stderr.includes('Stopped: lock-held: Another headless run (pid'), locked.stderr);
    rmSync(runLock(r));
    const res = await runFactory(runOpts(r, s, { issue: 7 }));
    assert.equal(present(res.stopped).reason, 'job-script');
    assert.ok(present(present(res.stopped).detail).startsWith('ERROR: '), present(present(res.stopped).detail));
    assert.deepEqual([res.ended, existsSync(runLock(r))], [[], false]);
    const pkg = JSON.parse(readFileSync(resolve(dirname(JOB), '../../package.json'), 'utf8'));
    assert.equal(pkg.scripts.factory, 'node factory/bin/run.mjs');
  } finally { sleeper.kill(); s.cleanup(); r.cleanup(); }
});

test('headless run: the other stops and branches (#120 AC36)', async () => {
  const r = makeRepo(RUN_REPO);
  const oneRun = async (title: string | null, plan: Rec, wrapper: Rec | null, extra: Partial<FakeRunOptions> = {}, adapt = (a: FakeAdapter): FakeAdapter => a) => {
    const s = runSetup(r, plan, wrapper);
    const { id } = title ? createJob(r, '--title', title, '--no-setup') : { id: null };
    const swap = JSON.parse(JSON.stringify(wrapper ?? {}).replaceAll('<ID>', String(id)));
    writeFileSync(join(s.dir, 'wrapper.json'), JSON.stringify(swap));
    const opts = runWrapped(r, s, { ...(id && { only: id }), ...extra });
    const res = await runFactory({ ...opts, adapter: adapt(opts.adapter) });
    assert.ok(!existsSync(runLock(r)), String(title));
    const out = { id, res, log: s.log(res), wrapped: s.wrapped(), calls: s.calls() };
    s.cleanup();
    return out;
  };
  try {
    const blocked = { 'factory-intake': [{ final: 'RESULT: blocked reason="x"' }] };
    let o = await oneRun('Block fails', blocked, { block: { exit: 1, stderr: 'ERROR: no' } });
    assert.deepEqual(o.res.stopped, { reason: 'block-failed', detail: 'ERROR: no' });

    const task = (name: string) => ({ agent: `factory-reviewer-${name}`, model: 'sonnet', reviewer: name, range: null, usageStage: 'review', prompt: 'P', followUp: { command: 'verdict', args: ['<ID>', name], result: 'review' } });
    const review = JSON.stringify({ id: '<ID>', stage: 'intake', round: 1, step: { job: '<ID>', stage: 'review', round: 1, specRound: 1, jobDir: 'j', worktree: 'w', kind: 'agents', parallel: true, tasks: [task('code'), task('qa')], continueRun: null, freshReason: null } });
    const both = { 'factory-reviewer-code': [{ final: 'RESULT: blocked reason="x"' }], 'factory-reviewer-qa': [{ final: 'RESULT: blocked reason="x"' }] };
    o = await oneRun('Two blocks', both, { next: { exit: 0, stdout: review, times: 1 } });
    assert.deepEqual([o.res.stopped, o.res.ended, o.res.blocked], [null, [], [{ job: o.id, reason: 'x' }]]);
    assert.deepEqual([r.state(present(o.id)).stage, r.state(present(o.id)).blockedReason], ['needs-human', 'x']);
    assert.equal(o.wrapped.filter((a) => a[0] === 'block').length, 1);
    const skips = o.log.filter((e) => e.event === 'skip');
    assert.equal(skips.length, 1);
    assert.ok(['factory-reviewer-code', 'factory-reviewer-qa'].includes(skips[0].who));

    o = await oneRun('Next fails', {}, { next: { exit: 1, stderr: 'ERROR: broken' } });
    assert.deepEqual([o.res.stopped, o.calls.filter((c) => !c.argv.includes('--version'))], [{ reason: 'job-script', detail: 'ERROR: broken' }, []]);
    o = await oneRun('Next garbled', {}, { next: { exit: 0, stdout: 'not json' } });
    assert.deepEqual([o.res.stopped, o.calls.filter((c) => !c.argv.includes('--version'))], [{ reason: 'job-script', detail: 'next printed no JSON' }, []]);

    const human = JSON.stringify({ id: '<ID>', stage: 'approve', round: 1, step: { job: '<ID>', stage: 'approve', round: 1, specRound: 1, jobDir: 'j', worktree: 'w', kind: 'command', command: { name: 'approve-human', args: ['<ID>'] }, why: 'interrupted', hostChecks: null } });
    o = await oneRun('Refused', {}, { next: { exit: 0, stdout: human } });
    assert.deepEqual(o.res.stopped, { reason: 'refused-command', detail: 'the runner may not run approve-human' });
    assert.ok(!o.wrapped.some((a) => a[0] === 'approve-human'));

    o = await oneRun('Boom', {}, null, {}, (a) => ({ ...a, invocation: () => { throw new Error('boom'); } }));
    assert.deepEqual([o.res.stopped, r.state(present(o.id)).stage], [{ reason: 'internal', detail: 'boom' }, 'intake']);

    o = await oneRun('Usage fails', blocked, { usage: { exit: 1 } });
    assert.equal(o.res.stopped, null);
    assert.ok(o.log.some((e) => e.event === 'command' && e.argv[0] === 'usage' && e.code === 1));
    assert.notEqual(r.state(present(o.id)).stage, 'intake');

    const t = transcripts();
    try {
      const file = t.write('s1/subagents/agent-r1.jsonl', [tline('m1', { model: 'claude-sonnet-5-5' })]);
      o = await oneRun('Transcript', blocked, null, {}, (a) => ({ ...a, transcripts: () => [file] }));
      const intake = r.state(present(o.id)).usage.filter((u) => u.stage === 'intake');
      assert.deepEqual(intake.map((u) => u.source), ['transcript']);
    } finally { t.cleanup(); }
  } finally { r.cleanup(); }
});

test('headless run: a refused startNow entry is skipped once (#120 AC36)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, {}, { queue: { addStartNow: 'node x approve-human 1' } });
  try {
    const res = await runFactory(runWrapped(r, s));
    assert.deepEqual([res.stopped, res.ended, res.blocked], [null, [], []]);
    const log = s.log(res);
    assert.equal(log.filter((e) => e.event === 'skip').length, 1);
    assert.equal(log.filter((e) => e.event === 'command' && e.argv[0] === 'queue').length, 2);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: the whole queue, two jobs at once (#120 AC39)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r);
  writeFileSync(s.plan, JSON.stringify({ 'factory-intake': [{ files: { '{jobDir}/intake.md': '# Intake\n' }, final: 'RESULT: decision=reject reason="dup"' }] }));
  try {
    const a = createJob(r, '--title', 'First', '--no-setup').id;
    const b = createJob(r, '--title', 'Second', '--no-setup').id;
    const res = await runFactory(runOpts(r, s));
    const [x, y] = [a, b].sort();
    assert.deepEqual([res.stopped, res.blocked], [null, []]);
    assert.deepEqual([...res.ended].sort((p, q) => p.job.localeCompare(q.job)), [x, y].map((job) => ({ job, stage: 'rejected', waitingFor: null, reason: null })));
    assert.deepEqual([r.state(a).stage, r.state(b).stage], ['rejected', 'rejected']);
    const log = s.log(res);
    for (const id of [a, b]) assert.equal(log.filter((e) => e.event === 'agent-start' && e.job === id && e.who === 'factory-intake').length, 1);
    assert.ok(log.filter((e) => e.event === 'command' && e.argv[0] === 'queue').length >= 2);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a failed gate sends the job back to the builder, restarted without a retry (#120 AC42)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-builder': [{ files: { '{jobDir}/pr.md': '<PR>', '{jobDir}/build-{round}.md': '<BUILD>' }, final: 'RESULT: built' }, RUN_PLAN['factory-builder'][0]] });
  try {
    const { id } = createJob(r, '--title', 'Gate twice', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.deepEqual([res.stopped, res.blocked, res.ended.map((e) => [e.stage, e.waitingFor])], [null, [], [['needs-human', 'approval']]]);
    const log = s.log(res);
    assert.equal(log.filter((e) => e.event === 'agent-start' && e.who === 'factory-builder').length, 2);
    assert.equal(log.filter((e) => e.event === 'retry').length, 0);
    const builds = s.calls().filter((c) => c.argv.includes('factory-builder'));
    assert.equal(builds[1].stdin, builds[0].stdin);
    assert.ok(!builds[0].stdin.includes('Your last run failed'));
    assert.ok(r.state(id).history.some((h) => h.stage === 'build' && h.note === 'gate failed (1)'));
  } finally { s.cleanup(); r.cleanup(); }
});
