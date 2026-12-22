// End-to-end tests of the job program: the test harness: each repository a fresh copy, and the in-process runner that runs job.mjs, in test/job-harness.mts and test/run-in-process.mts, over factory/cli/job.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lf } from './context-pack-fixtures.mts';
import { runInProcess } from './run-in-process.mts';
import type { InProcessOptions, InProcessResult } from './run-in-process.mts';
import { untyped } from './untyped.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import {
  JOB,
  commandEnv,
  makeRepo,
  present,
  templates,
  useProcessRoute,
} from './job-harness.mts';

test('test harness: each repository is a fresh copy', () => {
  const r1 = makeRepo();
  let r2;
  try {
    r2 = makeRepo();
    assert.notEqual(r1.root, r2.root);
    for (const template of templates.values()) {
      assert.ok(!r1.root.startsWith(template) && !r2.root.startsWith(template), 'a repository is never inside its template');
    }
    assert.equal(r2.g('status', '--porcelain'), '', 'a fresh copy has a clean status');
    assert.equal(r2.g('config', 'maintenance.auto').trim(), 'false', 'a commit in a template or a copy starts no background maintenance');
    const start = r2.g('rev-parse', 'main').trim();
    r1.g('commit', '--allow-empty', '-q', '-m', 'x');
    assert.notEqual(r1.g('rev-parse', 'main').trim(), start);
    assert.equal(r2.g('rev-parse', 'main').trim(), start, "a commit in one repository leaves the other's main where it was");
  } finally {
    r1.cleanup();
    r2?.cleanup();
  }
});

test('in-process runner: job.mjs gives the same exit code, stdout and stderr in a worker as in a process (#390)', () => {
  const r = makeRepo();
  try {
    const env = commandEnv(r.root, r.env);
    const both = (args: string[]): InProcessResult => {
      const worker = runInProcess(JOB, args, { cwd: r.root, env });
      const child = spawnSync(process.execPath, [JOB, ...args], { cwd: r.root, env, encoding: 'utf8' });
      assert.deepEqual(worker, { code: child.status, stdout: child.stdout, stderr: child.stderr }, args.join(' '));
      return worker;
    };
    const help = both(['help']);
    assert.equal(help.code, 0);
    assert.equal(help.stderr, '');
    assert.equal(help.stdout.split(/\r?\n/)[0], 'Factory job control. The only writer of factory/jobs/<id>/job.json.');
    assert.deepEqual(both(['no-such-command']), { code: 1, stdout: '', stderr: lf('ERROR: Unknown command "no-such-command". Run: node factory/bin/job.mjs help') });
    assert.deepEqual(both(['next', 'no-such-job', '--json']), { code: 1, stdout: '', stderr: lf('ERROR: No job matches "no-such-job". Run: node factory/bin/job.mjs list') });
  } finally { r.cleanup(); }
});

test('in-process runner: exit codes, output, a crash, isolation, cwd and a hang (#390)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-rip-'));
  try {
    const fixtures = {
      'exitcode.mjs': "console.log('a'); process.exitCode = 3;",
      'exit4.mjs': "process.stdout.write('x'); console.error('e'); process.exit(4); console.log('never');",
      'throwit.mjs': "process.exitCode = 3; throw new Error('boom-uncaught');",
      'reject.mjs': "Promise.reject(new Error('boom-rejected'));",
      'utf.mjs': 'process.stdout.write(Buffer.from([0xc3])); process.stdout.write(Buffer.from([0xa9]));',
      'state.mjs': `console.log(JSON.stringify(process.argv.slice(2))); console.log(process.argv[1] === ${JSON.stringify(join(dir, 'state.mjs'))}); globalThis.n = (globalThis.n ?? 0) + 1; console.log(globalThis.n); console.log(process.env.RIP_IN); process.env.RIP_MARK = 'x';`,
      'cwd.mjs': 'console.log(process.cwd());',
      'hang.mjs': 'setInterval(() => {}, 1000);',
    };
    for (const [name, text] of Object.entries(fixtures)) writeFileSync(join(dir, name), text);
    const env = commandEnv(dir, {});
    const inWorker = (name: string, args: unknown[] = [], options: Partial<InProcessOptions> = {}): InProcessResult => runInProcess(join(dir, name), args, { cwd: dir, env, ...options });
    // spawnSync's types take only strings; the test hands it what it hands the worker, as it is.
    const inProcess = (name: string, args: unknown[] = []): { code: number | null; stdout: string; stderr: string } => {
      const child = untyped(spawnSync, process.execPath, [join(dir, name), ...args], { cwd: dir, env, encoding: 'utf8' });
      const { status, stdout, stderr } = isPlain(child) ? child : {};
      assert.ok((typeof status === 'number' || status === null) && typeof stdout === 'string' && typeof stderr === 'string', 'spawnSync gives a status and two strings');
      return { code: status, stdout, stderr };
    };

    for (const [name, want] of [
      ['exitcode.mjs', { code: 3, stdout: 'a\n', stderr: '' }],
      ['exit4.mjs', { code: 4, stdout: 'x', stderr: 'e\n' }],
      ['utf.mjs', { code: 0, stdout: 'é', stderr: '' }],
    ] satisfies [string, InProcessResult][]) {
      assert.deepEqual(inWorker(name), want, name);
      assert.deepEqual(inProcess(name), want, name);
    }

    for (const [name, message] of [['throwit.mjs', 'boom-uncaught'], ['reject.mjs', 'boom-rejected']]) {
      for (const [route, got] of [['worker', inWorker(present(name))], ['process', inProcess(present(name))]] satisfies [string, { code: number | null; stdout: string; stderr: string }][]) {
        assert.equal(got.code, 1, `${name} on the ${route} route`);
        assert.equal(got.stdout, '', `${name} on the ${route} route`);
        assert.ok(got.stderr.includes(present(message)), `${name} on the ${route} route: ${got.stderr}`);
      }
    }

    const stateEnv = { ...env, RIP_IN: 'given' };
    const given = structuredClone(stateEnv);
    const state = ['a', '--b', 'c d'];
    for (let call = 0; call < 2; call++) {
      assert.deepEqual(inWorker('state.mjs', state, { env: stateEnv }), { code: 0, stdout: '["a","--b","c d"]\ntrue\n1\ngiven\n', stderr: '' }, `call ${call + 1}`);
    }
    assert.equal(process.env.RIP_MARK, undefined);
    assert.deepEqual(stateEnv, given);
    // An argument that is not a string reaches the script as String(arg) on both routes, as `toBuild(r)`'s title does.
    assert.deepEqual(inWorker('state.mjs', [undefined, 5]), inProcess('state.mjs', [undefined, 5]));

    const cwdBefore = process.cwd();
    const printed = inWorker('cwd.mjs');
    assert.deepEqual(printed, inProcess('cwd.mjs'));
    assert.equal(printed.code, 0);
    assert.match(printed.stdout, /^[^\n]+\n$/);
    assert.equal(realpathSync(printed.stdout.slice(0, -1)), realpathSync(dir));
    assert.equal(process.cwd(), cwdBefore);
    assert.throws(() => inWorker('cwd.mjs', [], { cwd: join(dir, 'missing') }), (err) => dig(err, 'code') === 'ENOENT');
    assert.equal(process.cwd(), cwdBefore);

    const started = Date.now();
    assert.throws(() => inWorker('hang.mjs', [], { timeoutMs: 500 }), { name: 'Error', message: 'hang.mjs did not report from its worker within 500 ms' });
    assert.ok(Date.now() - started < 10_000, `the hang returned after ${Date.now() - started} ms`);
    assert.deepEqual(inWorker('exitcode.mjs'), { code: 3, stdout: 'a\n', stderr: '' });
    assert.throws(() => inWorker('hang.mjs', ['x'], { timeoutMs: 500 }), { name: 'Error', message: 'hang.mjs x did not report from its worker within 500 ms' });
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('in-process runner: the route a value and an env pick, and the env of a command (#390)', () => {
  for (const [value, env, want] of [
    ['1', {}, true],
    [undefined, {}, false],
    ['', {}, false],
    ['0', {}, false],
    ['true', {}, false],
    [' 1', {}, false],
    [undefined, { FACTORY_NO_GH: '1', GIT_CEILING_DIRECTORIES: 'x' }, false],
    [undefined, { HOME: 'x' }, true],
    [undefined, { UserProfile: 'x' }, true],
    ['0', { NODE_OPTIONS: '' }, true],
  ] satisfies [string | undefined, NodeJS.ProcessEnv, boolean][]) assert.equal(useProcessRoute(value, env), want, `${JSON.stringify(value)} ${JSON.stringify(env)}`);

  const saved = process.env.NODE_TEST_CONTEXT;
  process.env.NODE_TEST_CONTEXT = saved ?? 'child-v8';
  try {
    const before = { ...process.env };
    const env = commandEnv('/r', { FACTORY_NO_GH: '1', FACTORY_ROOT: '/other' });
    assert.equal(env.FACTORY_ROOT, '/other');
    assert.equal(env.FACTORY_NO_GH, '1');
    assert.equal(Object.hasOwn(env, 'NODE_TEST_CONTEXT'), false);
    assert.equal(commandEnv('/r', {}).FACTORY_ROOT, '/r');
    assert.deepEqual({ ...process.env }, before);
  } finally {
    if (saved === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = saved;
  }
});
