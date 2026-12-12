// Runs the real installer against throwaway git repositories and checks the config it writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../factory/lib/core.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const installer = join(root, 'install.mjs');
const configPath = (dir) => join(dir, 'factory', 'factory.config.json');

function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-install-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const install = (dir) => execFileSync(process.execPath, [installer, dir, '--no-labels', '--no-hook', '--no-skills'], { stdio: 'pipe' });

test('a new install gets the default lesson cap, not the cap this repository sets for itself', () => {
  const own = JSON.parse(readFileSync(configPath(root), 'utf8'));
  assert.equal(own.memory.maxLessonsInBrief, 40);
  withRepo((dir) => {
    install(dir);
    const cfg = JSON.parse(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.memory.maxLessonsInBrief, DEFAULT_CONFIG.memory.maxLessonsInBrief);
    assert.equal(cfg.memory.promoteAfter, own.memory.promoteAfter);
    assert.deepEqual([cfg.checks, cfg.slop.ignorePaths], [[], []]);
  });
});

test('a new install leaves the Never throws check off, though this repository opts in (lesson L78)', () => {
  const own = JSON.parse(readFileSync(configPath(root), 'utf8'));
  assert.equal(own.probes.throwClaims.length, 7);
  withRepo((dir) => {
    install(dir);
    const cfg = JSON.parse(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.probes, undefined);
  });
});

test('a new install leaves the Docs that change check off, though this repository opts in (lesson L51)', () => {
  const own = JSON.parse(readFileSync(configPath(root), 'utf8'));
  assert.deepEqual(own.probes.docAnchors, ['job.mjs', 'decideLoopStall', 'decideFastLane']);
  withRepo((dir) => {
    install(dir);
    const cfg = JSON.parse(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.probes, undefined);
  });
});

test('a new install leaves the Known gaps check off, though this repository opts in (lesson L119)', () => {
  const own = JSON.parse(readFileSync(configPath(root), 'utf8'));
  assert.equal(own.probes.knownGaps, 'factory/DESIGN.md');
  withRepo((dir) => {
    install(dir);
    const cfg = JSON.parse(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.probes, undefined);
  });
});

test('a new install leaves the regression check off, though this repository sets its command (#109 AC1)', () => {
  const own = JSON.parse(readFileSync(configPath(root), 'utf8'));
  assert.deepEqual(own.regression, { cmd: 'node scripts/regression-test.mjs {files}', paths: ['test/*.test.mjs'] });
  withRepo((dir) => {
    install(dir);
    const cfg = JSON.parse(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.regression, undefined);
  });
});

test('an existing config is left byte for byte as it was', () => {
  withRepo((dir) => {
    mkdirSync(join(dir, 'factory'), { recursive: true });
    const before = `${JSON.stringify({ checks: ['npm test'], memory: { maxLessonsInBrief: 40 } }, null, 2)}\n`;
    writeFileSync(configPath(dir), before);
    install(dir);
    assert.equal(readFileSync(configPath(dir), 'utf8'), before);
  });
});

test('the mermaid oracle, a tool of this repository only, is not installed into a project', () => {
  withRepo((dir) => {
    install(dir);
    assert.equal(existsSync(join(dir, 'test', 'tools', 'mermaid-oracle.mjs')), false);
    assert.equal(existsSync(join(dir, 'test')), false);
  });
});

test('the agent eval set, a tool of this repository only, is not installed into a project', () => {
  withRepo((dir) => {
    install(dir);
    assert.equal(existsSync(join(dir, 'evals')), false);
  });
});

test('a new install gets no gardener source, though this repository scans itself (#113)', () => {
  const own = JSON.parse(readFileSync(configPath(root), 'utf8'));
  assert.deepEqual(own.collect.sources, [{ type: 'inbox', dir: 'factory/inbox' }, { type: 'gardener', keep: ['bench/cases/**'] }]);
  withRepo((dir) => {
    install(dir);
    const cfg = JSON.parse(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual(cfg.collect.sources, [{ type: 'inbox', dir: 'factory/inbox' }]);
  });
});
