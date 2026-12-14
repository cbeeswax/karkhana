// The deterministic checks a build must pass before any reviewer agent spends tokens on it.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  gitTry,
  sh,
} from './env.mjs';

/** The file, inside the checkout's own git folder, where checks.mjs records its last run. Never in the working tree. */
export const CHECK_RUN_FILE = 'factory-checks.json';

function checkRunPath(dir) {
  const r = gitTry(['rev-parse', '--git-path', CHECK_RUN_FILE], dir);
  if (!r.ok || !r.out) return null;
  return isAbsolute(r.out) ? r.out : join(dir, r.out);
}

/** HEAD and whether the tree is clean (no change, staged or not, and no untracked file), or null outside a git checkout. */
export function treeState(dir) {
  const head = gitTry(['rev-parse', '--verify', 'HEAD'], dir);
  const status = gitTry(['status', '--porcelain'], dir);
  return head.ok && status.ok ? { head: head.out, clean: status.out === '' } : null;
}

/**
 * Records a checks run against HEAD for reusableCheckRun, when the tree was clean before and after it and HEAD did not
 * move; otherwise removes any earlier record, so none outlives the run that replaced it. Returns the recorded HEAD or
 * null. Never throws: a record that cannot be written only means the gate runs the checks itself.
 */
export function recordCheckRun(dir, before, after, results) {
  const file = checkRunPath(dir);
  if (!file) return null;
  try {
    if (!before || !after || !before.clean || !after.clean || before.head !== after.head) {
      rmSync(file, { force: true });
      return null;
    }
    const kept = results.map(({ cmd, pass, code, ms, out }) => ({ cmd, pass, code, ms, out }));
    writeFileSync(file, JSON.stringify({ head: after.head, clean: true, at: new Date().toISOString(), results: kept }));
    return after.head;
  } catch {
    return null;
  }
}

/** The record checks.mjs last wrote in this checkout, or null when there is none or it cannot be read. */
export function readCheckRun(dir) {
  const file = checkRunPath(dir);
  return file && existsSync(file) ? readJson(file) : null;
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

/** Commands that make a fresh worktree runnable (installing dependencies). */
export function detectSetup(dir) {
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) return ['pnpm install --frozen-lockfile'];
  if (existsSync(join(dir, 'yarn.lock'))) return ['yarn install --frozen-lockfile'];
  if (existsSync(join(dir, 'package-lock.json'))) return ['npm ci'];
  if (existsSync(join(dir, 'package.json'))) {
    const pkg = readJson(join(dir, 'package.json')) || {};
    const hasDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
    return hasDeps ? ['npm install'] : [];
  }
  return [];
}

/** Used only when factory.config.json has no `checks`. Configure them explicitly for anything real. */
export function detectChecks(dir) {
  const checks = [];
  const pkg = readJson(join(dir, 'package.json'));
  if (pkg) {
    const runner = existsSync(join(dir, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(dir, 'yarn.lock')) ? 'yarn' : 'npm';
    for (const name of ['lint', 'typecheck', 'test', 'build']) {
      if (pkg.scripts && pkg.scripts[name]) checks.push({ name, cmd: `${runner} run ${name}` });
    }
  }
  if (existsSync(join(dir, 'pyproject.toml')) || existsSync(join(dir, 'pytest.ini'))) checks.push({ name: 'pytest', cmd: 'python -m pytest -q' });
  if (existsSync(join(dir, 'go.mod'))) checks.push({ name: 'go vet', cmd: 'go vet ./...' }, { name: 'go test', cmd: 'go test ./...' });
  if (existsSync(join(dir, 'Cargo.toml'))) checks.push({ name: 'cargo test', cmd: 'cargo test' });
  return checks;
}

export function resolveChecks(dir, cfg) {
  return cfg.checks && cfg.checks.length ? cfg.checks : detectChecks(dir);
}

/** Runs main's checks, or with `set: 'job'` the given checks a job's own config adds. Each result names its set. */
export function runChecks(dir, cfg, { set = 'main', checks = resolveChecks(dir, cfg) } = {}) {
  const results = checks.map((c) => {
    const r = sh(c.cmd, dir);
    return { name: c.name, cmd: c.cmd, set, pass: r.code === 0, code: r.code, ms: r.ms, out: r.out, ...(Object.hasOwn(c, 'baselineMs') && { baselineMs: c.baselineMs }) };
  });
  return { results, pass: results.every((r) => r.pass), none: checks.length === 0 };
}

export function tail(text, lines = 120) {
  const all = String(text || '').trimEnd().split(/\r?\n/);
  return (all.length > lines ? ['… (truncated)', ...all.slice(-lines)] : all).join('\n');
}
