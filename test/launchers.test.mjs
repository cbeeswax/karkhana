// Entry points are launchers (#519): each checks the Node version before any factory code is loaded, then loads the
// real program from factory/cli (or beside it) with a dynamic import. Node loads every static import before it runs
// any code, so a launcher that statically imported the factory would fail on an older Node before it could say why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_NODE, nodeProblem } from '../factory/bin/node-version.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const PROGRAMS = ['checks', 'collect', 'coordinator', 'guard', 'job', 'release', 'run', 'serve', 'skills', 'sync-agents', 'worker'];
// The programs still in JavaScript, which their launchers load as .mjs. TEMPORARY (#562): job.mjs is being typed on
// its own branch; this entry goes when the branches are combined.
const UNTYPED_PROGRAMS = ['job'];
// [launcher, the version check as it imports it, the program it loads]
const LAUNCHERS = [
  ...PROGRAMS.map((n) => [`factory/bin/${n}.mjs`, './node-version.mjs', `../cli/${n}.${UNTYPED_PROGRAMS.includes(n) ? 'mjs' : 'mts'}`]),
  ['factory/dashboard/server.mjs', '../bin/node-version.mjs', './app.mts'],
  ['install.mjs', './factory/bin/node-version.mjs', './factory/cli/install.mts'],
];

test('nodeProblem: Node 22.18 and newer pass; anything older, or unreadable, gets one clear line', () => {
  for (const ok of ['22.18.0', '22.18.5', '22.24.0', '23.0.0', '26.13.1', 'v24.1.0']) assert.equal(nodeProblem(ok), null, ok);
  for (const old of ['22.17.9', '22.0.0', '21.7.3', '20.19.0', '18.20.4', '4.9.1']) assert.match(nodeProblem(old), /^The software factory needs Node\.js 22\.18 or newer, and this is Node\.js \d+\.\d+\. /, old);
  assert.equal(nodeProblem('20.11.0'), 'The software factory needs Node.js 22.18 or newer, and this is Node.js 20.11. It runs its TypeScript files directly, which older versions cannot do. Install a newer Node.js and run the command again.');
  for (const junk of [undefined, null, '', 'latest', 22, {}]) assert.match(nodeProblem(junk), /and this Node\.js version could not be read\. /, String(junk));
});

test('the minimum Node is written once: node-version.mjs and package.json agree', () => {
  assert.deepEqual(MIN_NODE, [22, 18]);
  assert.equal(JSON.parse(read('package.json')).engines.node, `>=${MIN_NODE[0]}.${MIN_NODE[1]}.0`);
});

test('node-version.mjs imports nothing and uses syntax an old Node can parse', () => {
  const text = read('factory/bin/node-version.mjs');
  assert.doesNotMatch(text, /^\s*import\s/m, 'no imports');
  // Optional chaining, nullish coalescing and template literals are left out so the file parses on far older Nodes.
  assert.doesNotMatch(text.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ''), /\?\.|\?\?|`/);
});

test('every entry point is a launcher: its only static import is the version check, which it runs before loading the program', () => {
  const inBin = readdirSync(join(root, 'factory', 'bin')).filter((n) => n.endsWith('.mjs') && n !== 'node-version.mjs').sort();
  assert.deepEqual(inBin, PROGRAMS.map((n) => `${n}.mjs`), 'factory/bin holds a launcher per program and the version check, nothing else');
  for (const [launcher, check, program] of LAUNCHERS) {
    const lines = read(launcher).split('\n').filter((l) => l.trim() && !l.startsWith('//') && !l.startsWith('#!'));
    assert.deepEqual(lines, [`import { requireNode } from '${check}';`, 'requireNode();', `await import('${program}');`], launcher);
    assert.ok(existsSync(join(root, dirname(launcher), check)), `${launcher}: ${check}`);
    assert.ok(existsSync(join(root, dirname(launcher), program)), `${launcher}: ${program}`);
  }
});

// A preload that makes this Node report an older version, so the real launchers can be run as an old Node would see them.
const AS_NODE_20 = `data:text/javascript,Object.defineProperty(process,'versions',{value:{...process.versions,node:'20.11.0'}});`;

test('on an older Node every launcher prints the reason and exits 1 without loading its program', () => {
  for (const [launcher] of LAUNCHERS) {
    const run = spawnSync(process.execPath, ['--import', AS_NODE_20, join(root, launcher)], { cwd: root, encoding: 'utf8', input: '' });
    assert.equal(run.status, 1, `${launcher}: ${run.stderr}`);
    assert.equal(run.stderr.trim(), nodeProblem('20.11.0'), launcher);
    assert.equal(run.stdout, '', `${launcher} loaded its program`);
  }
});

test('on this Node a launcher loads its program: the commands in the docs still work', () => {
  const run = (...args) => spawnSync(process.execPath, args.map((a, i) => (i === 0 ? join(root, a) : a)), { cwd: root, encoding: 'utf8', input: '' });
  const help = run('factory/bin/job.mjs', 'help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(`${help.stdout}${help.stderr}`, /^Factory job control\. The only writer of factory\/jobs\/<id>\/job\.json\./);
  const install = run('install.mjs');
  assert.equal(install.status, 1);
  assert.match(install.stderr, /^Usage: node install\.mjs <path-to-your-project>/);
  const sync = run('factory/bin/sync-agents.mjs', '--check');
  assert.equal(sync.status, 0, sync.stderr);
});
