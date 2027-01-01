#!/usr/bin/env node
// Runs the same checks the gate runs, in any directory. The builder uses this before handing off.
//   node factory/bin/checks.mjs [dir]
// In a git checkout whose tree is clean before and after the run, and whose HEAD did not move, it records the results
// against HEAD (recordCheckRun), so the gate can reuse a passing run of the same commit instead of running it again.
// The services the config declares (`services.run`, #713) are up around the checks, as at the gate (withServices).
import { resolve } from 'node:path';
import { loadConfig } from '../lib/env.mts';
import { recordCheckRun, runChecks, tail, treeState } from '../lib/checks.mts';
import { servicesVerdict } from '../lib/core.mts';
import { dig } from '../lib/core/values.mts';
import { servicesDirAt, withServices } from '../lib/services.mts';

const dir = resolve(process.argv[2] || process.cwd());
const before = treeState(dir);
// The config's `checks` list; a config without one has the checks detected.
const cfg = loadConfig();
const checks = dig(cfg, 'checks');
const where = servicesDirAt(dir);
let services;
try {
  services = withServices(cfg, { cwd: dir, logDir: where }, () => runChecks(dir, { checks: Array.isArray(checks) ? checks : null }));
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
const recorded = recordCheckRun(dir, before, treeState(dir), results);
if (recorded) console.log(`Recorded for commit ${recorded.slice(0, 12)}: the gate reuses each passing check while HEAD stays this commit and the tree stays clean.`);
else if (before) console.log('Not recorded: the tree had uncommitted changes, or HEAD moved during the run. Commit everything and run the checks again so the gate can reuse them.');
process.exit(pass ? 0 : 1);
