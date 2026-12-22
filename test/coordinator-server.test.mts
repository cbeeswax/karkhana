// The coordinator as a server (factory/cli/coordinator.mts): what it answers over HTTP. Its decisions are tested in
// test/coordinator.test.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';
import { dig } from '../factory/lib/core/values.mts';

const COORDINATOR = join(dirname(fileURLToPath(import.meta.url)), '..', 'factory', 'bin', 'coordinator.mjs');
const TOKEN = ['coordinator', 'token', 'for', 'tests'].join('-');

/** Starts a coordinator over a fake tracker in a scratch folder; gives its url and a `stop` that also removes the folder. */
async function startCoordinator(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'coordinator-'));
  mkdirSync(join(root, 'factory'), { recursive: true });
  mkdirSync(join(root, '.factory'), { recursive: true });
  writeFileSync(join(root, 'factory', 'factory.config.json'), JSON.stringify({ tracker: { type: 'fake' } }));
  writeFileSync(join(root, '.factory', 'fake-tracker.json'), JSON.stringify({ next: 100, tickets: [], calls: [] }));
  const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: root, FACTORY_COORDINATOR_TOKEN: TOKEN };
  delete env.NODE_TEST_CONTEXT;
  const proc = spawn(process.execPath, [COORDINATOR, '--port', '0'], { cwd: root, env });
  let out = '';
  proc.stdout.on('data', (c) => { out += c; });
  proc.stderr.on('data', (c) => { out += c; });
  const exited = new Promise((done) => proc.on('exit', done));
  t.after(async () => { if (proc.exitCode === null) proc.kill('SIGKILL'); await exited; rmSync(root, { recursive: true, force: true }); });
  const started = /Factory coordinator: (http:\/\/\S+),/;
  for (let i = 0; i < 300 && !started.test(out) && proc.exitCode === null; i++) await new Promise((d) => setTimeout(d, 100));
  assert.match(out, started, out);
  const url = started.exec(out)?.[1];
  assert.ok(url, out);
  return { url, proc, output: () => out };
}

const post = (url: string, path: string, body: string) => fetch(`${url}${path}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'x-factory-worker': 'w1', 'content-type': 'application/json' }, body });

test('a body that is JSON but not an object is answered, and the coordinator keeps running (#563)', async (t) => {
  const { url, proc, output } = await startCoordinator(t);
  for (const body of ['null', '5', '"text"', '[]']) {
    for (const path of ['/heartbeat', '/release']) {
      const answer = await post(url, path, body);
      assert.equal(answer.status, 409, `${path} ${body}: ${output()}`);
      assert.equal(typeof dig(await answer.json(), 'error'), 'string');
    }
  }
  assert.equal((await post(url, '/lease', 'null')).status, 200, 'a lease request reads nothing from its body');
  assert.equal(proc.exitCode, null, output());
  const status = await fetch(`${url}/status`, { headers: { authorization: `Bearer ${TOKEN}`, 'x-factory-worker': 'w1' } });
  assert.equal(status.status, 200);
});
