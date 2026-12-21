// Runs the real collector with a gardener source (#113) against a throwaway git repository holding fixture GF, with a
// Node script standing in for gh (FACTORY_GH).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GF, LF, lines, orphanBody } from './gardener-fixtures.mjs';

const collector = fileURLToPath(new URL('../factory/bin/collect.mjs', import.meta.url));
const OPEN_SEARCH = 'issue list --state open --search "Factory-Source: gardener:" in:body';
const ORPHAN = 'gardener:file:0fd2c63958ed';
const LIB = 'gardener:names:568af3984848';
const KEYS = [ORPHAN, LIB, 'gardener:names:ae4b47c7da0c', 'gardener:names:166c84c7b511'];
const TITLES = ['Delete unused file: src/orphan.mjs', 'Delete unused names in src/lib.mjs: unusedBig, unusedSmall', 'Delete unused names in src/named.mjs: lonely', 'Delete unused names in src/twin.mjs: unusedSmall'];
const id = () => 'AKIA' + 'ABCDEFGHIJKLMNOP';
const id2 = () => 'AKIA' + 'ABCDEFGHIJKLMNOQ';

// The tracker: logs each call's arguments as one line, answers searches from the state file's issues, stores what it files.
function trackerStub() {
  const fs = require('fs');
  const file = process.env.GARDENER_GH_STATE;
  const args = process.argv.slice(2);
  fs.appendFileSync(`${file}.log`, `${args.join(' ')}\n`);
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const call = args.slice(0, 2).join(' ');
  if (call === 'issue list') {
    if (st.failList) { process.stderr.write('search refused'); process.exit(1); }
    const state = args[args.indexOf('--state') + 1];
    const k = args[args.indexOf('--search') + 1].match(/^"Factory-Source: (.*)" in:body$/)[1];
    const hit = (st.issues ?? []).find((i) => i.body.includes(`Factory-Source: ${k}`) && (state === 'all' || i.state === state.toUpperCase()));
    console.log(JSON.stringify(hit ? [{ number: hit.number, state: hit.state }] : []));
  }
  if (call === 'issue create') {
    const issues = st.issues ?? [];
    const number = 101 + issues.length;
    fs.writeFileSync(file, JSON.stringify({ ...st, issues: [...issues, { number, state: 'OPEN', body: fs.readFileSync(0, 'utf8') }] }));
    console.log(`https://example.invalid/o/r/issues/${number}`);
  }
}

/** A throwaway repository holding GF after `edit` (all added, not committed), its untracked config, and the stub tracker. */
function withRepo(fn, edit = () => {}, collect = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-collect-'));
  try {
    const tree = new Map(GF);
    edit(tree);
    for (const [path, text] of tree) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    g('init', '-q');
    g('add', '--', ...tree.keys());
    mkdirSync(join(dir, 'factory'), { recursive: true });
    writeFileSync(join(dir, 'factory', 'factory.config.json'), JSON.stringify({ collect: { label: 'factory:triage', maxPerRun: 5, sources: [{ type: 'gardener', keep: ['bench/cases/**'] }], ...collect } }));
    const stub = join(dir, '.gh-stub.cjs');
    const state = join(dir, '.gh-state.json');
    writeFileSync(stub, `(${trackerStub})();\n`);
    const tracker = (st = {}) => { writeFileSync(state, JSON.stringify(st)); writeFileSync(`${state}.log`, ''); };
    tracker();
    const env = { ...process.env, FACTORY_ROOT: dir, FACTORY_GH: stub, GARDENER_GH_STATE: state };
    delete env.FACTORY_NO_GH;
    const collectRun = (...args) => {
      const r = spawnSync(process.execPath, [collector, ...args], { cwd: dir, env, encoding: 'utf8' });
      return { code: r.status, out: JSON.parse(r.stdout), stdout: r.stdout };
    };
    const log = () => readFileSync(`${state}.log`, 'utf8').split(LF).filter(Boolean);
    const issues = () => JSON.parse(readFileSync(state, 'utf8')).issues ?? [];
    fn({ run: collectRun, tracker, log, issues, status: () => g('status', '--porcelain') });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
const filed = (body, key) => `${body}\n\n---\nFiled automatically by the software factory collector.\nFactory-Source: ${key}`;

test('a dry run lists every proposal in order without asking the tracker or changing a file (AC19)', () => {
  withRepo(({ run, tracker, log, status }) => {
    const before = status();
    const expected = KEYS.map((key, i) => ({ key, title: TITLES[i], dryRun: true }));
    const r = run('--dry-run');
    assert.deepEqual([r.code, r.out.created, r.out.errors, log(), status()], [0, expected, [], [], before]);
    tracker({ issues: [{ number: 9, state: 'OPEN', body: 'Factory-Source: gardener:names:000000000000' }] });
    const open = run('--dry-run');
    assert.deepEqual([open.code, open.out.created, log()], [0, expected, []]);
  });
  withRepo(({ run }) => assert.deepEqual(run('--dry-run').out.created.map((c) => c.key), KEYS.slice(0, 2)), undefined, { maxPerRun: 2 });
});

test('a real run files one proposal, and nothing while it is open (AC20)', () => {
  withRepo(({ run, log, issues }) => {
    const r = run();
    assert.deepEqual([r.code, r.out.created.length, r.out.created[0].key], [0, 1, ORPHAN]);
    const calls = log();
    assert.equal(calls.length, 5);
    const starts = [OPEN_SEARCH, `issue list --state all --search "Factory-Source: ${ORPHAN}" in:body`, `issue list --state all --search "Factory-Source: ${ORPHAN}" in:body`,
      'label create factory:triage', 'issue create --title Delete unused file: src/orphan.mjs --label factory:triage --body-file -'];
    calls.forEach((c, i) => assert.ok(c.startsWith(starts[i]), `${c} starts with ${starts[i]}`));
    assert.equal(issues()[0].body, filed(orphanBody(7), ORPHAN));
    const again = run();
    assert.deepEqual([again.code, again.out.created, log().length], [0, [], 6]);
    assert.ok(log()[5].startsWith(OPEN_SEARCH));
  });
});

test('an open gardener ticket holds every proposal back (AC21)', () => {
  withRepo(({ run, tracker, log }) => {
    tracker({ issues: [{ number: 9, state: 'OPEN', body: 'Factory-Source: gardener:names:000000000000' }] });
    const r = run();
    assert.deepEqual([r.code, r.out.created, log().length], [0, [], 1]);
    assert.ok(log()[0].startsWith(OPEN_SEARCH));
  });
});

test('a closed proposal is passed over and never reopened (AC22)', () => {
  withRepo(({ run, tracker, log }) => {
    tracker({ issues: [{ number: 9, state: 'CLOSED', body: `Factory-Source: ${ORPHAN}` }] });
    const r = run();
    assert.deepEqual([r.code, r.out.created.map((c) => [c.key, c.title])], [0, [[LIB, TITLES[1]]]]);
    assert.ok(!log().some((c) => c.startsWith('issue reopen')));
    tracker({ issues: KEYS.map((k, i) => ({ number: 9 + i, state: 'CLOSED', body: `Factory-Source: ${k}` })) });
    const none = run();
    assert.deepEqual([none.code, none.out.created, none.out.reopened], [0, [], []]);
    assert.ok(!log().some((c) => c.startsWith('issue reopen') || c.startsWith('issue create')));
  });
});

test('nothing dead makes no tracker call (AC23)', () => {
  const clean = (t) => {
    for (const p of ['src/orphan.mjs', 'src/named.mjs', 'src/twin.mjs']) t.delete(p);
    t.set('src/main.mjs', lines('#!/usr/bin/env node', "import { helper } from './lib.mjs';", 'console.log(helper());'));
    t.set('src/lib.mjs', lines('export function helper() {', '  return inner();', '}', 'function inner() {', '  return 1;', '}', 'export function testedOnly() {', '  return 3;', '}'));
  };
  withRepo(({ run, log }) => {
    const r = run();
    assert.deepEqual([r.code, r.out.created, r.out.errors, log()], [0, [], [], []]);
  }, clean);
});

test('a withheld proposal is an error naming what to fix, while the others are filed (AC24)', () => {
  const idFile = (make) => (t) => t.set(`src/${make()}.mjs`, lines('export const z = 1;'));
  const inLib = (t) => t.set('src/lib.mjs', t.get('src/lib.mjs') + lines(`export const ${id()} = 1;`));
  const fix = "Add the path to the gardener's keep list, or remove the secret.";
  const rows = [
    [idFile(id), 8, `The gardener withheld 1 proposal whose text matched the secrets scan. 1 path holds the match and is not shown. ${fix}`],
    [(t) => { idFile(id)(t); idFile(id2)(t); }, 9, `The gardener withheld 2 proposals whose text matched the secrets scan. 2 paths hold the match and are not shown. ${fix}`],
    [inLib, 7, `The gardener withheld 1 proposal whose text matched the secrets scan. Paths: src/lib.mjs. ${fix}`],
    [(t) => { idFile(id)(t); inLib(t); }, 8, `The gardener withheld 2 proposals whose text matched the secrets scan. Paths: src/lib.mjs. 1 path holds the match and is not shown. ${fix}`],
  ];
  for (const [edit, count, error] of rows) {
    withRepo(({ run, issues }) => {
      const r = run();
      assert.deepEqual([r.code, r.out.errors, r.out.created.map((c) => c.key)], [1, [{ source: 'gardener', error }], [ORPHAN]], error);
      assert.equal(issues()[0].body, filed(orphanBody(count), ORPHAN));
      assert.ok(!r.stdout.includes(id()) && !r.stdout.includes(id2()));
    }, edit);
  }
  withRepo(({ run }) => {
    const r = run('--dry-run');
    assert.deepEqual([r.code, r.out.errors, r.out.created.length], [1, [{ source: 'gardener', error: rows[0][2] }], 4]);
  }, rows[0][0]);
});

test('a failing tracker search is an error and files nothing (AC25)', () => {
  withRepo(({ run, tracker, log }) => {
    tracker({ failList: true });
    const r = run();
    assert.deepEqual([r.code, r.out.created, r.out.errors.length, r.out.errors[0].source], [1, [], 1, 'gardener']);
    assert.ok(r.out.errors[0].error.startsWith('Could not search existing issues:'));
    assert.ok(!log().some((c) => c.startsWith('issue create')));
  });
});

test('a source type named __proto__, constructor or toString is an unknown source type (#541)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-collect-'));
  try {
    const keys = ['__proto__', 'constructor', 'toString'];
    mkdirSync(join(dir, 'factory'), { recursive: true });
    writeFileSync(join(dir, 'factory', 'factory.config.json'), JSON.stringify({ collect: { sources: keys.map((type) => ({ type })) } }));
    const r = spawnSync(process.execPath, [collector, '--dry-run'], { cwd: dir, env: { ...process.env, FACTORY_ROOT: dir, FACTORY_NO_GH: '1' }, encoding: 'utf8' });
    const out = JSON.parse(r.stdout);
    assert.deepEqual([r.status, out.created, out.errors], [1, [], keys.map((type) => ({ source: type, error: `Unknown source type "${type}"` }))]);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
