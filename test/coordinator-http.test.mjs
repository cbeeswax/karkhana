// The coordinator's HTTP handlers refuse non-object JSON bodies without taking the server down (#563).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const COORDINATOR = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/coordinator.mjs');

test('coordinator: non-object JSON bodies to /heartbeat and /release get 409 and leave the server running (#563)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-coordinator-http-'));
  const token = ['coordinator', 'token', 'for', 'tests'].join('-');
  let proc;
  try {
    mkdirSync(join(root, 'factory'), { recursive: true });
    writeFileSync(join(root, 'factory', 'factory.config.json'), JSON.stringify({ tracker: { type: 'fake' } }));
    mkdirSync(join(root, '.factory'), { recursive: true });
    writeFileSync(join(root, '.factory', 'fake-tracker.json'), JSON.stringify({ next: 100, tickets: [], calls: [] }));
    const env = { ...process.env, FACTORY_ROOT: root, FACTORY_NO_GH: '1', FACTORY_COORDINATOR_TOKEN: token };
    delete env.NODE_TEST_CONTEXT;
    proc = spawn(process.execPath, [COORDINATOR, '--port', '0'], { cwd: root, env });
    let out = '';
    proc.stdout.on('data', (chunk) => { out += chunk; });
    proc.stderr.on('data', (chunk) => { out += chunk; });
    for (let i = 0; i < 200 && !/Factory coordinator: (http:\/\/\S+),/.test(out); i++) await new Promise((done) => setTimeout(done, 50));
    const match = /Factory coordinator: (http:\/\/\S+),/.exec(out);
    assert.ok(match, `coordinator did not start: ${out}`);
    const url = match[1];
    const headers = { authorization: `Bearer ${token}`, 'x-factory-worker': 'test', 'content-type': 'application/json' };
    for (const path of ['/heartbeat', '/release']) {
      for (const body of [null, 42, 'text', []]) {
        const res = await fetch(`${url}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
        assert.equal(res.status, 409, `${path} with ${JSON.stringify(body)}`);
        assert.match((await res.json()).error, /JSON object/);
      }
    }
    const status = await fetch(`${url}/status`, { headers: { authorization: `Bearer ${token}`, 'x-factory-worker': 'test' } });
    assert.equal(status.status, 200, 'the coordinator is still answering');
    assert.deepEqual((await status.json()).queue, []);
  } finally {
    if (proc && proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    if (proc) await new Promise((done) => (proc.exitCode !== null || proc.signalCode !== null ? done() : proc.on('exit', done)));
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});