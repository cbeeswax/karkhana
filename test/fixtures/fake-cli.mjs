// A fake agent CLI for the headless orchestrator's tests: it acts out a plan instead of running a model.
// node fake-cli.mjs --plan <plan.json> (--version | --agent <name> --model <m> --session-id <s>), the prompt on stdin.
// Every call is appended to calls.jsonl beside the plan first. An agent's n-th call acts on attempt n of its plan
// entry (the last repeats); the fields are applied in the order of the Fixtures table of job 120's spec.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(`--${name}`); return i === -1 ? null : argv[i + 1]; };
const planFile = flag('plan');
const here = dirname(planFile);
const plan = JSON.parse(readFileSync(planFile, 'utf8'));
const callsFile = join(here, 'calls.jsonl');
const earlier = existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
// A CLI that reads no stdin (grok) gets its prompt from --prompt-file, which the runner writes for the run.
const stdin = argv.includes('--version') ? '' : flag('prompt-file') ? readFileSync(flag('prompt-file'), 'utf8') : readFileSync(0, 'utf8');
appendFileSync(callsFile, `${JSON.stringify({ argv, stdin, cwd: process.cwd(), factoryRoot: process.env.FACTORY_ROOT ?? null, pid: process.pid })}\n`);

/** Starts a node process that never ends and records its pid, then never ends either. */
const hang = () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(join(here, 'grandchild.pid'), String(child.pid));
  setInterval(() => {}, 1000);
};

if (argv.includes('--version')) {
  const v = plan.version;
  if (!v) {
    process.stdout.write('fake 1.0.0\n');
  } else {
    if (v.stderr) process.stderr.write(v.stderr);
    if (v.hang) hang();
    else process.exitCode = v.exit ?? 0;
  }
} else {
  const agent = flag('agent');
  const attempts = plan[agent] ?? [{}];
  const n = earlier.filter((c) => c.argv[c.argv.indexOf('--agent') + 1] === agent).length;
  const a = attempts[Math.min(n, attempts.length - 1)];
  const read = (re) => re.exec(stdin)?.[1];
  const id = read(/^Job (\S+)\./);
  const worktree = read(/Worktree: (\S+)\./);
  const wanted = a.needPrompt === undefined || stdin.includes(a.needPrompt);
  if (wanted && a.copyLock) copyFileSync(join(process.cwd(), '.factory', 'runner.lock'), join(here, 'lock-seen.json'));
  if (wanted && a.blockLock) {
    // A folder in the lock's place makes every rewrite of it fail, on every system, as an open file does on Windows.
    const lock = join(process.cwd(), '.factory', 'runner.lock');
    rmSync(lock, { force: true });
    mkdirSync(lock);
    writeFileSync(join(lock, 'keep'), '');
  }
  if (wanted) {
    for (const [template, content] of Object.entries(a.files ?? {})) {
      const path = template.replace('{jobDir}', read(/Job dir: (\S+)\./)).replace('{worktree}', worktree).replace('{round}', read(/Round: (\d+)\./)).replace('{id}', id);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
  }
  if (wanted && a.commit) {
    execFileSync('git', ['add', '-A'], { cwd: worktree });
    execFileSync('git', ['commit', '-q', '-m', 'fake', '--trailer', `Factory-Job: ${id}`, '--trailer', 'Factory-Stage: build'], { cwd: worktree });
  }
  if (a.hang) hang();
  else {
    if (a.stderr) process.stderr.write(a.stderr);
    if (a.stdout !== undefined) process.stdout.write(a.stdout);
    else if (a.final !== undefined) {
      const usage = { 'claude-sonnet-5-5': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 } };
      process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: a.final, session_id: flag('session-id'), modelUsage: usage, ...a.json }));
    }
    process.exitCode = a.exit ?? 0;
  }
}
