// Tests of factory/lib/services.mts: the services main's config declares are started before a piece of work and
// stopped after it (#713). The service is a small node script written to a temp folder; "ready" is a file it writes
// after a delay, and the ready command is a node script that checks the file exists. No container, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SERVICES_FILE, withServices } from '../factory/lib/services.mts';
import { killTree } from '../factory/lib/runner/process.mts';
import { servicesVerdict } from '../factory/lib/core.mts';
import { dig } from '../factory/lib/core/values.mts';

const FAKE = `const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const [dir, mode = 'ok', delay = '300'] = process.argv.slice(2);
fs.writeFileSync(path.join(dir, 'service.pid'), String(process.pid));
console.log('fake service starting in mode ' + mode);
if (mode === 'exit') { console.log('cannot bind the port'); process.exit(3); }
if (mode === 'child') {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'child.pid'), String(c.pid));
}
if (mode === 'never') setInterval(() => console.log('still starting'), 200);
else setTimeout(() => fs.writeFileSync(path.join(dir, 'ready'), 'yes'), Number(delay));
setInterval(() => {}, 1000);
`;
const READY = "process.exit(require('node:fs').existsSync(process.argv[2]) ? 0 : 1);\n";
// Stops the service by its pid file, or with "ignore" only leaves a mark and exits 0.
const STOP = `const fs = require('node:fs');
const path = require('node:path');
const [dir, mode] = process.argv.slice(2);
fs.writeFileSync(path.join(dir, 'stop-ran'), 'yes');
if (mode !== 'ignore') process.kill(Number(fs.readFileSync(path.join(dir, 'service.pid'), 'utf8')));
`;

const q = (s: string): string => `"${s}"`;
const NODE = q(process.execPath);

/** A temp folder with the three scripts, a log folder, and the commands for one service. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'factory-services-'));
  const scripts: [string, string][] = [['fake.js', FAKE], ['ready.js', READY], ['stop.js', STOP]];
  for (const [name, text] of scripts) writeFileSync(join(root, name), text);
  const logDir = join(root, 'logs');
  const pids: number[] = [];
  const service = (name: string, mode = 'ok', extra: Record<string, unknown> = {}) => {
    const dir = mkdtempSync(join(root, `${name}-`));
    return {
      dir,
      spec: { name, start: `${NODE} ${q(join(root, 'fake.js'))} ${q(dir)} ${mode} 300`, ready: `${NODE} ${q(join(root, 'ready.js'))} ${q(join(dir, 'ready'))}`, readyTimeoutMs: 60000, ...extra },
      stopCmd: (how = 'kill') => `${NODE} ${q(join(root, 'stop.js'))} ${q(dir)} ${how}`,
      pid: (file = 'service.pid') => { const p = Number(readFileSync(join(dir, file), 'utf8')); pids.push(p); return p; },
    };
  };
  const cleanup = () => {
    for (const p of pids) killTree(p);
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  };
  return { root, logDir, place: { cwd: root, logDir }, service, pids, cleanup };
}

const cfgOf = (...run: object[]) => ({ services: { mode: 'flag', paths: [], run } });

const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return dig(e, 'code') === 'EPERM'; } };
const sleep = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
/** Waits, up to a long limit for a loaded machine, until `pid` is gone. */
function gone(pid: number, limitMs = 20000): boolean {
  const until = Date.now() + limitMs;
  while (Date.now() < until) { if (!isAlive(pid)) return true; sleep(100); }
  return !isAlive(pid);
}

test('a service that gets ready is up while the work runs, then stopped by its stop command: process and pid file gone', () => {
  const f = fixture();
  try {
    const db = f.service('db');
    let seen: unknown = null;
    const out = withServices(cfgOf({ ...db.spec, stop: db.stopCmd() }), f.place, () => {
      seen = { ready: existsSync(join(db.dir, 'ready')), pidFile: JSON.parse(readFileSync(join(f.logDir, SERVICES_FILE), 'utf8')).map((e: unknown) => dig(e, 'name')) };
      return 42;
    });
    assert.deepEqual(seen, { ready: true, pidFile: ['db'] });
    assert.ok(out.ran && out.value === 42);
    assert.deepEqual(out.run.ready.map((r) => r.name), ['db']);
    assert.deepEqual(out.run.stopped, [{ name: 'db', code: 0, timedOut: false }]);
    assert.equal(out.run.failed, null);
    assert.ok(existsSync(join(db.dir, 'stop-ran')), 'the stop command ran');
    assert.ok(gone(db.pid()), 'the service process is gone');
    assert.equal(existsSync(join(f.logDir, SERVICES_FILE)), false, 'the pid file is removed');
    assert.match(readFileSync(join(f.logDir, 'service-db.log'), 'utf8'), /fake service starting in mode ok/);
  } finally { f.cleanup(); }
});

test('a service never ready in its time: the work does not run, the one before it is stopped, the one after is not started, the log tail is in the reason', () => {
  const f = fixture();
  try {
    const first = f.service('first');
    const slow = f.service('slow', 'never', { readyTimeoutMs: 2000 });
    const last = f.service('last');
    let worked = false;
    const out = withServices(cfgOf(first.spec, slow.spec, last.spec), f.place, () => { worked = true; });
    assert.equal(worked, false);
    assert.equal(out.ran, false);
    assert.deepEqual(out.run.ready.map((r) => r.name), ['first']);
    assert.deepEqual([out.run.failed?.name, out.run.failed?.why, out.run.failed?.limitMs], ['slow', 'timeout', 2000]);
    assert.deepEqual(out.run.skipped, ['last']);
    assert.deepEqual(out.run.stopped.map((s) => s.name), ['slow', 'first'], 'stopped in reverse order');
    assert.match(out.run.failed?.log ?? '', /still starting/);
    const reason = servicesVerdict(out.run, { branchIgnored: false, where: 'the job folder' })?.reason ?? '';
    assert.match(reason, /^Services \(not ready\): slow did not become ready within 2000 ms, so no check ran\. The last \d+ lines of its log \(service-slow\.log in the job folder\):\n    /);
    assert.match(reason, /\n    still starting$/);
    assert.ok(gone(first.pid()) && gone(slow.pid()), 'both started services are gone');
    assert.equal(existsSync(join(last.dir, 'service.pid')), false, 'the last service never started');
    assert.equal(existsSync(join(f.logDir, SERVICES_FILE)), false);
  } finally { f.cleanup(); }
});

test('a start command that exits non-zero fails fast, well before its time runs out', () => {
  const f = fixture();
  try {
    const db = f.service('db', 'exit', { readyTimeoutMs: 600000 });
    const started = Date.now();
    const out = withServices(cfgOf(db.spec), f.place, () => 1);
    assert.equal(out.ran, false);
    assert.deepEqual([out.run.failed?.why, out.run.failed?.code], ['exited', 3]);
    assert.ok(Date.now() - started < 120000, 'it did not wait for the ten-minute limit');
    assert.match(out.run.failed?.log ?? '', /cannot bind the port/);
  } finally { f.cleanup(); }
});

test('a service that starts a child process, with no stop command: its whole tree is ended', () => {
  const f = fixture();
  try {
    const db = f.service('db', 'child');
    const out = withServices(cfgOf(db.spec), f.place, () => 'done');
    assert.ok(out.ran);
    assert.deepEqual(out.run.stopped, [{ name: 'db', code: null, timedOut: false }]);
    assert.ok(gone(db.pid()), 'the service is gone');
    assert.ok(gone(db.pid('child.pid')), 'its child is gone');
  } finally { f.cleanup(); }
});

test('a service that ignores its stop command is ended anyway', () => {
  const f = fixture();
  try {
    const db = f.service('db');
    const out = withServices(cfgOf({ ...db.spec, stop: db.stopCmd('ignore') }), f.place, () => 'done');
    assert.ok(out.ran);
    assert.deepEqual(out.run.stopped, [{ name: 'db', code: 0, timedOut: false }]);
    assert.ok(existsSync(join(db.dir, 'stop-ran')));
    assert.ok(gone(db.pid()), 'the service is gone');
  } finally { f.cleanup(); }
});

test('a service left alive in an earlier run\'s pid file is ended at the next start, and named; another process with a listed pid is left alone', () => {
  const f = fixture();
  try {
    // A stand-in for the wrapper an earlier run started: its command line names the service's status file, as every wrapper's does.
    const sleeper = (...args: string[]): number => {
      const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', ...args], { detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true });
      c.unref();
      assert.ok(c.pid !== undefined && isAlive(c.pid));
      f.pids.push(c.pid);
      return c.pid;
    };
    const pid = sleeper(join(f.root, 'leftover-logs', 'service-db.exit'));
    // A process that is not a wrapper, as when the system gave a leftover's pid to another program.
    const other = sleeper();
    const logDir = join(f.root, 'leftover-logs');
    const place = { cwd: f.root, logDir };
    const out0 = withServices(cfgOf(), place, () => 0);
    assert.deepEqual(out0.run.leftovers, [], 'no pid file, nothing left over');
    // The pid file an earlier, killed run left.
    mkdirSync(logDir, { recursive: true });
    writeFileSync(join(logDir, SERVICES_FILE), JSON.stringify([{ name: 'db', pid, startedAt: new Date().toISOString() }, { name: 'cache', pid: other, startedAt: new Date().toISOString() }]));
    const out = withServices(cfgOf(), place, () => 'done');
    assert.ok(out.ran && out.value === 'done');
    assert.deepEqual(out.run.leftovers, ['db']);
    assert.ok(gone(pid), 'the leftover process is gone');
    assert.ok(isAlive(other), 'a live pid that is not the service wrapper is left alone');
    assert.equal(existsSync(join(logDir, SERVICES_FILE)), false);
  } finally { f.cleanup(); }
});

test('the stop runs when the work throws, and the error reaches the caller', () => {
  const f = fixture();
  try {
    const db = f.service('db');
    assert.throws(() => withServices(cfgOf(db.spec), f.place, () => { throw new Error('a check threw'); }), /a check threw/);
    assert.ok(gone(db.pid()), 'the service is gone');
    assert.equal(existsSync(join(f.logDir, SERVICES_FILE)), false);
  } finally { f.cleanup(); }
});

test('a services.run with a problem starts nothing and throws before the work', () => {
  const f = fixture();
  try {
    let worked = false;
    assert.throws(() => withServices(cfgOf({ name: 'db', start: '' }), f.place, () => { worked = true; }), /services\.run\[0\]\.start must be a command/);
    assert.equal(worked, false);
    assert.equal(existsSync(f.logDir), false, 'nothing was started or written');
  } finally { f.cleanup(); }
});
