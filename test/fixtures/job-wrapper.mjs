// A stand-in for factory/bin/job.mjs in the headless orchestrator's tests. It appends its argv to wrapper.jsonl in
// FAKE_WRAPPER_DIR, then runs the real job.mjs with the same arguments (output passed through, its exit code returned),
// except where wrapper.json there has a rule for the command:
//   { exit, stdout, stderr, times }   print and exit without the real command (for the first `times` calls, default all)
//   { started, sleepMs, done }        write file `started`, sleep, write file `done`, then run the real command
//   { addStartNow }                   run the real queue and add this entry to its startNow list
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const JOB = fileURLToPath(new URL('../../factory/bin/job.mjs', import.meta.url));
const dir = process.env.FAKE_WRAPPER_DIR;
const argv = process.argv.slice(2);
const log = join(dir, 'wrapper.jsonl');
const earlier = (() => { try { return readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } })();
appendFileSync(log, `${JSON.stringify(argv)}\n`);
const rules = JSON.parse(readFileSync(join(dir, 'wrapper.json'), 'utf8'));
const rule = Object.hasOwn(rules, argv[0]) ? rules[argv[0]] : {};
const calls = earlier.filter((a) => a[0] === argv[0]).length;

if (rule.exit !== undefined && (rule.times === undefined || calls < rule.times)) {
  process.stdout.write(rule.stdout ?? '');
  process.stderr.write(rule.stderr ?? '');
  process.exitCode = rule.exit;
} else {
  if (rule.started) writeFileSync(join(dir, rule.started), '');
  if (rule.sleepMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, rule.sleepMs);
  if (rule.done) writeFileSync(join(dir, rule.done), '');
  const real = spawnSync(process.execPath, [JOB, ...argv], { encoding: 'utf8', maxBuffer: 1 << 26 });
  let out = real.stdout;
  if (rule.addStartNow) {
    const q = JSON.parse(out);
    q.startNow.push(rule.addStartNow);
    out = JSON.stringify(q);
  }
  process.stdout.write(out);
  process.stderr.write(real.stderr);
  process.exitCode = real.status ?? 1;
}
