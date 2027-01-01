#!/usr/bin/env node
// Runs the same checks the gate runs, in any directory. The builder uses this before handing off.
//   node factory/bin/checks.mjs [--fast] [dir]
// In a git checkout whose tree is clean before and after the run, and whose HEAD did not move, it records the results
// against HEAD (recordCheckRun), so the gate can reuse a passing run of the same commit instead of running it again.
// The services the config declares (`services.run`, #713) are up around the checks, as at the gate (withServices).
// --fast (#718) runs only the checks marked `"fast": true`, for the builder after each task. A fast run is never
// recorded and leaves any earlier record alone: the record is the whole list's run, and the gate still runs every check.
// A check marked fast that took more than `fastCheckMs` is named after the results, in both modes; it never fails the run.
import { resolve } from 'node:path';
import { loadConfig } from '../lib/env.mts';
import { recordCheckRun, resolveChecks, runChecks, tail, treeState } from '../lib/checks.mts';
import {
  decideSlowFastChecks,
  fastChecks,
  fastChecksConfigProblems,
  servicesVerdict,
} from '../lib/core.mts';
import { dig } from '../lib/core/values.mts';
import { servicesDirAt, withServices } from '../lib/services.mts';

const args = process.argv.slice(2);
const unknown = args.filter((a) => a.startsWith('-') && a !== '--fast');
if (unknown.length) {
  console.log(`ERROR: unknown option ${unknown.join(', ')}. Usage: node factory/bin/checks.mjs [--fast] [dir]`);
  process.exit(2);
}
const fast = args.includes('--fast');
const dir = resolve(args.find((a) => !a.startsWith('-')) || process.cwd());
// The config's `checks` list; a config without one has the checks detected.
const cfg = loadConfig();
const problems = fastChecksConfigProblems(cfg);
if (problems.length) {
  console.log(`ERROR: ${problems.join(' ')}`);
  process.exit(1);
}
const configured = dig(cfg, 'checks');
const listed = { checks: Array.isArray(configured) ? configured : null };
let chosen;
try {
  chosen = fast ? fastChecks(resolveChecks(dir, listed)) : resolveChecks(dir, listed);
} catch (e) {
  console.log(`ERROR: ${String(dig(e, 'message'))}`);
  process.exit(1);
}
if (fast && !chosen.length) {
  console.log('No check is marked fast: add `"fast": true` to the quick entries of `checks` in factory/factory.config.json. Nothing was run.');
  process.exit(0);
}
if (fast) console.log(`The fast set: ${chosen.length} check${chosen.length === 1 ? '' : 's'} marked fast. The gate runs every check.\n`);
const before = fast ? null : treeState(dir);
const where = servicesDirAt(dir);
const checks = chosen;
let services;
try {
  services = withServices(cfg, { cwd: dir, logDir: where }, () => runChecks(dir, listed, { checks }));
} catch (e) {
  console.log(`ERROR: ${String(dig(e, 'message'))}`);
  process.exit(1);
}
const verdict = servicesVerdict(services.run, { branchIgnored: false, where });
if (verdict?.section) console.log(`${verdict.section}\n`);
if (!services.ran) {
  console.log(`FAIL  ${verdict?.reason ?? 'a service was not ready'}`);
  process.exit(1);
}
const { results, pass, none } = services.value;
if (none) console.log('WARNING: no checks configured or detected. Add `checks` to factory/factory.config.json.');
for (const r of results) {
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.cmd}  (${Math.round(r.ms / 1000)}s)`);
  if (!r.pass) console.log(`${tail(r.out, 80)}\n`);
}
for (const slow of decideSlowFastChecks(results, cfg).slow) console.log(`SLOW  ${slow.line}`);
if (fast) {
  console.log('Not recorded: a fast run. The gate reuses only a run of every check; run `node factory/bin/checks.mjs` once before handing back.');
  process.exit(pass ? 0 : 1);
}
const recorded = recordCheckRun(dir, before, treeState(dir), results);
if (recorded) console.log(`Recorded for commit ${recorded.slice(0, 12)}: the gate reuses each passing check while HEAD stays this commit and the tree stays clean.`);
else if (before) console.log('Not recorded: the tree had uncommitted changes, or HEAD moved during the run. Commit everything and run the checks again so the gate can reuse them.');
process.exit(pass ? 0 : 1);
