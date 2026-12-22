// One full suite run per job (#399): the gate reuses a passing run that the builder's checks.mjs recorded on the same
// commit with a clean tree, and runs every other check itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  renderCheck,
  reusableCheckRun,
} from '../factory/lib/core.mts';
import { readCheckRun, recordCheckRun, treeState } from '../factory/lib/checks.mts';
import { dig } from '../factory/lib/core/values.mts';
import type { TestContext } from 'node:test';

const HEAD = 'a'.repeat(40);
const CMD = 'npm test';
const PASSED = { cmd: CMD, pass: true, code: 0, ms: 1200, out: 'ok' };
const record = (over: Record<string, unknown> = {}, result: Record<string, unknown> = PASSED) => ({ head: HEAD, clean: true, results: [result], ...over });

test('reusableCheckRun reuses a passing run of the same command on the same commit with a clean tree', () => {
  assert.deepEqual(reusableCheckRun({ record: record(), head: HEAD, check: { name: 'test', cmd: CMD } }), { ...PASSED, reused: true });
  // A 64-character hash (SHA-256 repositories) is a full hash too.
  const h256 = 'b'.repeat(64);
  assert.equal(reusableCheckRun({ record: record({ head: h256 }), head: h256, check: { cmd: CMD } })?.reused, true);
});

test('reusableCheckRun runs the check again for any other record', () => {
  const check = { cmd: CMD };
  const cases: [string, { record?: unknown; head?: unknown; check?: unknown }][] = [
    ['another commit', { record: record({ head: 'c'.repeat(40) }), head: HEAD, check }],
    ['a short hash', { record: record({ head: 'aaaaaaa' }), head: 'aaaaaaa', check }],
    ['a dirty tree', { record: record({ clean: false }), head: HEAD, check }],
    ['no clean flag', { record: { head: HEAD, results: [PASSED] }, head: HEAD, check }],
    ['another command', { record: record(), head: HEAD, check: { cmd: 'npm run lint' } }],
    ['a failed run', { record: record({}, { ...PASSED, pass: false, code: 1 }), head: HEAD, check }],
    ['pass with a non-zero exit', { record: record({}, { ...PASSED, code: 2 }), head: HEAD, check }],
    ['no time', { record: record({}, { ...PASSED, ms: undefined }), head: HEAD, check }],
    ['no output', { record: record({}, { ...PASSED, out: null }), head: HEAD, check }],
    ['no results', { record: record({ results: 'x' }), head: HEAD, check }],
    ['no record', { record: null, head: HEAD, check }],
    ['no head', { record: record(), head: undefined, check }],
    ['no check', { record: record(), head: HEAD, check: null }],
  ];
  for (const [name, input] of cases) assert.equal(reusableCheckRun(input), null, name);
  assert.equal(reusableCheckRun(), null);
});

test('the gate file says when a check was reused', () => {
  const line = renderCheck({ ...PASSED, reused: true });
  assert.ok(line.startsWith("- PASS `npm test` (1s). Exit code 0. Reused the builder's `node factory/bin/checks.mjs` run on this commit."), line);
  assert.ok(!renderCheck(PASSED).includes('Reused'));
});

const git = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repo(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-reuse-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(['init', '-q'], dir);
  git(['config', 'user.email', 'test@example.invalid'], dir);
  git(['config', 'user.name', 'test'], dir);
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(['add', '.'], dir);
  git(['commit', '-qm', 'first'], dir);
  return dir;
}

test('checks.mjs records a run only when the tree stayed clean and HEAD did not move, never in the working tree', (t) => {
  const dir = repo(t);
  const clean = treeState(dir);
  assert.deepEqual(clean, { head: git(['rev-parse', 'HEAD'], dir), clean: true });
  // A run as checks.mjs hands it over, with the name and set it does not store.
  const ran = [{ ...PASSED, name: 'test', set: 'main' }];
  assert.equal(recordCheckRun(dir, clean, treeState(dir), ran), clean.head);
  const stored = readCheckRun(dir);
  assert.equal(dig(stored, 'head'), clean.head);
  assert.deepEqual(dig(stored, 'results'), [PASSED]);
  assert.equal(git(['status', '--porcelain'], dir), '', 'the record lives in the git folder, so the tree stays clean');
  assert.equal(reusableCheckRun({ record: stored, head: clean.head, check: { cmd: CMD } })?.reused, true);

  // A dirty tree, before or after, records nothing and removes the earlier record.
  writeFileSync(join(dir, 'b.txt'), 'b\n');
  const dirty = treeState(dir);
  assert.equal(dirty?.clean, false);
  assert.equal(recordCheckRun(dir, dirty, dirty, [PASSED]), null);
  assert.equal(readCheckRun(dir), null);
  assert.equal(recordCheckRun(dir, clean, dirty, [PASSED]), null);

  // A commit during the run records nothing.
  git(['add', '.'], dir);
  git(['commit', '-qm', 'second'], dir);
  assert.equal(recordCheckRun(dir, clean, treeState(dir), [PASSED]), null);
  assert.equal(readCheckRun(dir), null);
});

test('outside a git checkout nothing is recorded and nothing is read', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'check-reuse-plain-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(treeState(dir), null);
  assert.equal(recordCheckRun(dir, null, null, [PASSED]), null);
  assert.equal(readCheckRun(dir), null);
});

test('checks.mjs, run on a clean checkout, records its run for the gate', (t) => {
  const dir = repo(t);
  writeFileSync(join(dir, '.gitignore'), 'factory/\n');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node -e 0' } }));
  git(['add', '.'], dir);
  git(['commit', '-qm', 'scripts'], dir);
  const script = fileURLToPath(new URL('../factory/bin/checks.mjs', import.meta.url));
  // An empty config dir so loadConfig falls back to detected checks: `npm run test` from package.json.
  const r = spawnSync(process.execPath, [script, dir], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const head = git(['rev-parse', 'HEAD'], dir);
  assert.match(r.stdout, new RegExp(`Recorded for commit ${head.slice(0, 12)}`));
  const stored = readCheckRun(dir);
  assert.equal(dig(stored, 'head'), head);
  const results = dig(stored, 'results');
  assert.ok(Array.isArray(results) && results.length >= 1 && results.every((x) => dig(x, 'pass')), JSON.stringify(results));
});
