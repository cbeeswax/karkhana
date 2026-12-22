// The dashboard server, run as a real process on a free port over a throwaway FACTORY_ROOT (#106 AC11, AC12).
import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  formatConfig,
  growthRules,
  growthStats,
  jobTimeline,
} from '../factory/lib/core.mts';
import { dig, isObject } from '../factory/lib/core/values.mts';
import { TL1 } from './timeline-fixtures.mts';

const SERVER = fileURLToPath(new URL('../factory/dashboard/server.mjs', import.meta.url));

/** `v` as a list, after asserting it is one. */
function list(v: unknown): unknown[] {
  assert.ok(Array.isArray(v), 'a list');
  return v;
}

// Starts the server with port argument 0 and resolves with the port its startup line names.
function startServer(t: TestContext, root: string): Promise<number> {
  const child = spawn(process.execPath, [SERVER, '0'], { env: { ...process.env, FACTORY_ROOT: root }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    const timer = setTimeout(() => reject(new Error(`no startup line within 10 seconds: ${out}${err}`)), 10_000);
    child.stderr.on('data', (d: Buffer) => { err += d; });
    child.stdout.on('data', (d: Buffer) => {
      out += d;
      const m = out.match(/^Factory dashboard: http:\/\/127\.0\.0\.1:([0-9]+)$/m);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited with ${code}: ${err}`)); });
  });
}

test('the dashboard serves one job\'s timeline at /api/timeline and leaves /api/state as it was (#106 AC11, AC12)', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-dashboard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'factory', 'jobs', TL1.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'job.json'), JSON.stringify(TL1));
  writeFileSync(join(dir, 'issue.md'), '# Issue\n');
  writeFileSync(join(dir, 'spec.md'), '# Spec\n');

  const port = await startServer(t, root);
  const get = async (path: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
  };

  const ok = await get('/api/timeline?job=7-demo');
  assert.deepEqual([ok.status, ok.type], [200, 'application/json']);
  assert.deepEqual(JSON.parse(ok.body), JSON.parse(JSON.stringify(jobTimeline(TL1, ['issue.md', 'spec.md'], DEFAULT_CONFIG.pricing))));
  for (const path of ['/api/timeline', '/api/timeline?job=', '/api/timeline?job=nope', '/api/timeline?job=..%2F7-demo']) {
    assert.deepEqual(await get(path), { status: 404, type: 'text/plain', body: 'Not found' }, path);
  }
  const state = await get('/api/state');
  assert.equal(state.status, 200);
  const body: unknown = JSON.parse(state.body);
  const jobs = list(dig(body, 'jobs'));
  assert.equal(jobs.length, 1);
  assert.ok(jobs.every((j) => !(isObject(j) && Object.hasOwn(j, 'timeline'))), 'no job in /api/state gains a timeline');
  const growth = dig(body, 'stats', 'growth');
  assert.deepEqual(growth, growthStats([TL1], growthRules(undefined)), 'stats.growth comes from the config\'s growth rules (#110 AC21)');
  assert.deepEqual(growth, { merged: 1, measured: 0, estimated: 0, added: 0, removed: 0, net: 0, netPerJob: null, over: [], repo: { first: null, last: null },
    byMonth: [{ month: '2026-12', merged: 1, measured: 0, net: 0, netPerJob: null, repoLines: null, repoDelta: null, outsideNet: null }], undated: 0, dropped: 0 });
});

test('the dashboard saves settings to the config file only from this machine, only as JSON, and only over the version it read', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'factory-dashboard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'factory', 'jobs'), { recursive: true });
  const file = join(root, 'factory', 'factory.config.json');
  writeFileSync(file, '{"concurrency": 2, "approval": {"autoMerge": false}}\n');

  const port = await startServer(t, root);
  const base = `http://127.0.0.1:${port}`;
  const read = async (): Promise<unknown> => (await fetch(`${base}/api/config`)).json();
  const post = async (body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: unknown }> => {
    const res = await fetch(`${base}/api/config`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };

  const first = await read();
  assert.equal(dig(first, 'writable'), true);
  assert.deepEqual(dig(first, 'problems'), []);
  const version = dig(first, 'version');
  const setting = (cfg: unknown, path: string): unknown => list(dig(cfg, 'settings')).find((s) => dig(s, 'path') === path);
  assert.deepEqual([dig(setting(first, 'concurrency'), 'value'), dig(setting(first, 'concurrency'), 'own'), dig(setting(first, 'maxRounds'), 'own')], [2, true, false]);

  assert.equal((await post({ version, changes: { concurrency: 4 } }, { Origin: 'http://evil.test' })).status, 403);
  assert.equal((await post('concurrency=4', { 'Content-Type': 'application/x-www-form-urlencoded' })).status, 403);
  assert.equal((await post({ version: 'stale', changes: { concurrency: 4 } })).status, 409);
  assert.deepEqual(await post({ version, changes: { concurrency: 99 } }), { status: 422, body: { problems: ['Jobs at once must be from 1 to 20.'] } });
  assert.deepEqual(await post({ version, raw: '{"concurency": 1}' }), { status: 422, body: { problems: ['Unknown setting "concurency".'] } });
  assert.equal((await post({ version, raw: '{' })).status, 422);
  assert.equal(readFileSync(file, 'utf8'), '{"concurrency": 2, "approval": {"autoMerge": false}}\n', 'no refused request wrote the file');

  const saved = await post({ version, changes: { concurrency: 4, 'approval.autoMerge': true, 'budget.instance.day': 50 } });
  assert.equal(saved.status, 200);
  const want = { concurrency: 4, approval: { autoMerge: true }, budget: { instance: { day: 50 } } };
  assert.equal(readFileSync(file, 'utf8'), formatConfig(want));
  assert.equal(dig(setting(saved.body, 'concurrency'), 'value'), 4);
  assert.equal((await post({ version, changes: { concurrency: 5 } })).status, 409, 'the old version no longer saves');
  const state: unknown = JSON.parse(await (await fetch(`${base}/api/state`)).text());
  assert.deepEqual([dig(state, 'concurrency'), dig(state, 'summary', 'budget', 'day', 'cap')], [4, 50], 'the server reads the saved config at once');
});
