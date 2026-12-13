#!/usr/bin/env node
// The headless orchestrator: `node factory/bin/run.mjs [<job id> | <issue number>]` runs the factory's queue, one job
// or one issue with no chat session, starting each agent as a fresh CLI process (runFactory in factory/lib/runner.mjs).
// Ctrl+C once stops it after the job script commands already running have ended; again, a second or more later, at once.
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  runExitCode,
  runnerChoice,
  signalAction,
} from '../lib/core.mjs';
import {
  ROOT,
  loadConfig,
} from '../lib/env.mjs';
import { openAdapter } from '../lib/adapters.mjs';
import { runFactory } from '../lib/runner.mjs';

const USAGE = 'Usage: node factory/bin/run.mjs [<job id> | <issue number>]';
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(USAGE);
  process.exit(0);
}
if (args.length > 1 || args.some((a) => a.startsWith('-'))) {
  console.error(USAGE);
  process.exit(2);
}
const { runner, problems } = runnerChoice(loadConfig());
if (problems.length) {
  for (const p of problems) console.error(`ERROR: ${p}`);
  process.exit(1);
}
const target = args[0];
const signal = new AbortController();
const force = new AbortController();
let firstAt = null;
const onSignal = () => {
  const action = signalAction(firstAt, performance.now());
  if (action === 'stop') {
    firstAt = performance.now();
    signal.abort();
  } else if (action === 'force') force.abort();
};
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

const result = await runFactory({
  root: ROOT,
  jobScript: fileURLToPath(new URL('./job.mjs', import.meta.url)),
  runner,
  adapter: openAdapter(runner.adapter, { command: runner.command }),
  ...(target === undefined ? {} : /^[1-9][0-9]*$/.test(target) ? { issue: Number(target) } : { only: target }),
  env: process.env,
  signal: signal.signal,
  force: force.signal,
});
console.log(JSON.stringify(result, null, 2));
if (result.stopped) console.error(`Stopped: ${result.stopped.reason}${result.stopped.detail === null ? '' : `: ${result.stopped.detail}`}`);
process.exitCode = runExitCode(result.stopped);
