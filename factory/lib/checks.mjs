// The deterministic checks a build must pass before any reviewer agent spends tokens on it.
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  MAX_REPORT_BYTES,
  MAX_REPORT_FILES,
  readTestResults,
  resultsSetting,
} from './core.mjs';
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

// File times can be rounded down by up to two seconds (FAT, some network shares), so a file this much older than the
// run's start still counts as written by it.
const MTIME_SLACK_MS = 2000;

/**
 * The JUnit XML files a check's `results` setting names, as readTestResults takes them: `{ configured, reports, stale,
 * problem }`. A path is a file, or a folder whose own .xml files are read (not its subfolders). Only regular files
 * modified since `started` are read; older ones are counted as `stale`, and links and missing paths are skipped.
 */
export function readReports(dir, value, started) {
  if (value === undefined || value === null) return { configured: false };
  const setting = resultsSetting(value);
  if (setting.error) return { configured: true, problem: 'config-invalid' };
  const files = [];
  for (const p of setting.paths) {
    const full = join(dir, p);
    let st;
    try { st = lstatSync(full); } catch { continue; }
    if (st.isFile()) files.push({ path: p, full, st });
    else if (st.isDirectory()) {
      let names = [];
      try { names = readdirSync(full).filter((n) => n.toLowerCase().endsWith('.xml')).sort(); } catch { continue; }
      for (const n of names) {
        try {
          const s = lstatSync(join(full, n));
          if (s.isFile()) files.push({ path: `${p.replace(/\/$/, '')}/${n}`, full: join(full, n), st: s });
        } catch { /* gone between the listing and the stat: not a report of this run */ }
      }
    }
  }
  const fresh = files.filter((f) => f.st.mtimeMs >= started - MTIME_SLACK_MS);
  if (fresh.length > MAX_REPORT_FILES) return { configured: true, problem: 'too-many' };
  if (fresh.reduce((n, f) => n + f.st.size, 0) > MAX_REPORT_BYTES) return { configured: true, problem: 'too-large' };
  const reports = [];
  for (const f of fresh) {
    try { reports.push({ path: f.path, text: readFileSync(f.full, 'utf8') }); } catch { /* unreadable: left out, as if not written */ }
  }
  return { configured: true, reports, stale: files.length - fresh.length };
}

/**
 * Runs main's checks, or with `set: 'job'` the given checks a job's own config adds. Each result names its set, and
 * carries `perTest`, the per-test results read from its output or from the report files its `results` setting names,
 * and `resultsConfigured`, whether it has that setting.
 */
export function runChecks(dir, cfg, { set = 'main', checks = resolveChecks(dir, cfg) } = {}) {
  const results = checks.map((c) => {
    const started = Date.now();
    const r = sh(c.cmd, dir);
    const reports = readReports(dir, c.results, started);
    const perTest = readTestResults({ out: r.out, ...reports });
    return { name: c.name, cmd: c.cmd, set, pass: r.code === 0, code: r.code, ms: r.ms, out: r.out, perTest, resultsConfigured: reports.configured, ...(Object.hasOwn(c, 'baselineMs') && { baselineMs: c.baselineMs }) };
  });
  return { results, pass: results.every((r) => r.pass), none: checks.length === 0 };
}

export function tail(text, lines = 120) {
  const all = String(text || '').trimEnd().split(/\r?\n/);
  return (all.length > lines ? ['… (truncated)', ...all.slice(-lines)] : all).join('\n');
}
