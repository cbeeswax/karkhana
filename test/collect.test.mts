// Runs the real collector with a gardener source (#113) against a throwaway git repository holding fixture GF, with a
// Node script standing in for gh (FACTORY_GH).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import { GF, LF, lines, orphanBody } from './gardener-fixtures.mts';

const collector = fileURLToPath(new URL('../factory/bin/collect.mjs', import.meta.url));
const OPEN_SEARCH = 'issue list --state open --search "Factory-Source: gardener:" in:body';
const ORPHAN = 'gardener:file:0fd2c63958ed';
const LIB = 'gardener:names:568af3984848';
const KEYS = [ORPHAN, LIB, 'gardener:names:ae4b47c7da0c', 'gardener:names:166c84c7b511'];
const TITLES = ['Delete unused file: src/orphan.mjs', 'Delete unused names in src/lib.mjs: unusedBig, unusedSmall', 'Delete unused names in src/named.mjs: lonely', 'Delete unused names in src/twin.mjs: unusedSmall'];
const id = () => 'AKIA' + 'ABCDEFGHIJKLMNOP';
const id2 = () => 'AKIA' + 'ABCDEFGHIJKLMNOQ';

/** The tracked tree as a test edits it: path to text, or to bytes for the one file that is not text. */
type Files = Map<string, string | Uint8Array>;
/** A change a test makes to the tree. */
type Edit = (t: Files) => void;

/** What the collector prints: what it created and the errors, each entry an object, and what it reopened. */
interface CollectOut {
  created: Record<string, unknown>[];
  errors: Record<string, unknown>[];
  reopened: unknown;
}

/** The collector's printed JSON, read as CollectOut; fails the test when created or errors is not a list of objects. */
function readOut(stdout: string): CollectOut {
  const out: unknown = JSON.parse(stdout);
  const created: unknown = dig(out, 'created');
  const errors: unknown = dig(out, 'errors');
  if (!Array.isArray(created) || !created.every(isPlain) || !Array.isArray(errors) || !errors.every(isPlain)) assert.fail(`not the collector's output: ${stdout}`);
  return { created, errors, reopened: dig(out, 'reopened') };
}

/** What withRepo hands a test: the collector run, the stub tracker's state and log, and the repository's status. */
interface Repo {
  run: (...args: string[]) => { code: number | null; out: CollectOut; stdout: string };
  tracker: (st?: Record<string, unknown>) => void;
  log: () => string[];
  issues: () => unknown[];
  status: () => string;
}

/** The text at `path` in the tree; fails the test when it is bytes or missing. */
const textOf = (t: Files, path: string): string => {
  const text = t.get(path);
  if (typeof text !== 'string') assert.fail(`${path} is not text in the tree`);
  return text;
};

// The tracker: logs each call's arguments as one line, answers searches from the state file's issues, stores what it files.
function trackerStub() {
  const fs = require('fs');
  const file = process.env.GARDENER_GH_STATE;
  const args = process.argv.slice(2);
  fs.appendFileSync(`${file}.log`, `${args.join(' ')}\n`);
  // The state file this test writes: the stub runs on its own, so it cannot import the factory's readers.
  const st: { failList?: boolean; issues?: { number: number; state: string; body: string }[] } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const call = args.slice(0, 2).join(' ');
  if (call === 'issue list') {
    if (st.failList) { process.stderr.write('search refused'); process.exit(1); }
    const state = args[args.indexOf('--state') + 1];
    const search = args[args.indexOf('--search') + 1]?.match(/^"Factory-Source: (.*)" in:body$/);
    if (state === undefined || !search) throw new Error(`not a search the collector makes: ${args.join(' ')}`);
    const k = search[1];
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
function withRepo(fn: (repo: Repo) => void, edit: Edit = () => {}, collect: Record<string, unknown> = {}): void {
  const dir = mkdtempSync(join(tmpdir(), 'factory-collect-'));
  try {
    const tree: Files = new Map(GF);
    edit(tree);
    for (const [path, text] of tree) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const g = (...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    g('init', '-q');
    g('add', '--', ...tree.keys());
    mkdirSync(join(dir, 'factory'), { recursive: true });
    writeFileSync(join(dir, 'factory', 'factory.config.json'), JSON.stringify({ collect: { label: 'factory:triage', maxPerRun: 5, sources: [{ type: 'gardener', keep: ['bench/cases/**'] }], ...collect } }));
    const stub = join(dir, '.gh-stub.cjs');
    const state = join(dir, '.gh-state.json');
    writeFileSync(stub, `(${trackerStub})();\n`);
    const tracker = (st: Record<string, unknown> = {}) => { writeFileSync(state, JSON.stringify(st)); writeFileSync(`${state}.log`, ''); };
    tracker();
    const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: dir, FACTORY_GH: stub, GARDENER_GH_STATE: state };
    delete env.FACTORY_NO_GH;
    const collectRun = (...args: string[]) => {
      const r = spawnSync(process.execPath, [collector, ...args], { cwd: dir, env, encoding: 'utf8' });
      return { code: r.status, out: readOut(r.stdout), stdout: r.stdout };
    };
    const log = () => readFileSync(`${state}.log`, 'utf8').split(LF).filter(Boolean);
    const issues = (): unknown[] => {
      const list: unknown = dig(JSON.parse(readFileSync(state, 'utf8')), 'issues');
      return Array.isArray(list) ? list : [];
    };
    fn({ run: collectRun, tracker, log, issues, status: () => g('status', '--porcelain') });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
const filed = (body: string, key: string): string => `${body}\n\n---\nFiled automatically by the software factory collector.\nFactory-Source: ${key}`;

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
    assert.deepEqual([r.code, r.out.created.length, r.out.created[0]?.key], [0, 1, ORPHAN]);
    const calls = log();
    assert.equal(calls.length, 5);
    const starts = [OPEN_SEARCH, `issue list --state all --search "Factory-Source: ${ORPHAN}" in:body`, `issue list --state all --search "Factory-Source: ${ORPHAN}" in:body`,
      'label create factory:triage', 'issue create --title Delete unused file: src/orphan.mjs --label factory:triage --body-file -'];
    calls.forEach((c, i) => assert.ok(c.startsWith(String(starts[i])), `${c} starts with ${starts[i]}`));
    assert.equal(dig(issues()[0], 'body'), filed(orphanBody(7), ORPHAN));
    const again = run();
    assert.deepEqual([again.code, again.out.created, log().length], [0, [], 6]);
    assert.ok(log()[5]?.startsWith(OPEN_SEARCH));
  });
});

test('an open gardener ticket holds every proposal back (AC21)', () => {
  withRepo(({ run, tracker, log }) => {
    tracker({ issues: [{ number: 9, state: 'OPEN', body: 'Factory-Source: gardener:names:000000000000' }] });
    const r = run();
    assert.deepEqual([r.code, r.out.created, log().length], [0, [], 1]);
    assert.ok(log()[0]?.startsWith(OPEN_SEARCH));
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
  const clean = (t: Files) => {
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
  const idFile = (make: () => string) => (t: Files) => t.set(`src/${make()}.mjs`, lines('export const z = 1;'));
  const inLib = (t: Files) => t.set('src/lib.mjs', textOf(t, 'src/lib.mjs') + lines(`export const ${id()} = 1;`));
  const fix = "Add the path to the gardener's keep list, or remove the secret.";
  const rows: [Edit, number, string][] = [
    [idFile(id), 8, `The gardener withheld 1 proposal whose text matched the secrets scan. 1 path holds the match and is not shown. ${fix}`],
    [(t) => { idFile(id)(t); idFile(id2)(t); }, 9, `The gardener withheld 2 proposals whose text matched the secrets scan. 2 paths hold the match and are not shown. ${fix}`],
    [inLib, 7, `The gardener withheld 1 proposal whose text matched the secrets scan. Paths: src/lib.mjs. ${fix}`],
    [(t) => { idFile(id)(t); inLib(t); }, 8, `The gardener withheld 2 proposals whose text matched the secrets scan. Paths: src/lib.mjs. 1 path holds the match and is not shown. ${fix}`],
  ];
  for (const [edit, count, error] of rows) {
    withRepo(({ run, issues }) => {
      const r = run();
      assert.deepEqual([r.code, r.out.errors, r.out.created.map((c) => c.key)], [1, [{ source: 'gardener', error }], [ORPHAN]], error);
      assert.equal(dig(issues()[0], 'body'), filed(orphanBody(count), ORPHAN));
      assert.ok(!r.stdout.includes(id()) && !r.stdout.includes(id2()));
    }, edit);
  }
  const first = rows[0];
  assert.ok(first);
  withRepo(({ run }) => {
    const r = run('--dry-run');
    assert.deepEqual([r.code, r.out.errors, r.out.created.length], [1, [{ source: 'gardener', error: first[2] }], 4]);
  }, first[0]);
});

test('a failing tracker search is an error and files nothing (AC25)', () => {
  withRepo(({ run, tracker, log }) => {
    tracker({ failList: true });
    const r = run();
    assert.deepEqual([r.code, r.out.created, r.out.errors.length, r.out.errors[0]?.source], [1, [], 1, 'gardener']);
    const error = r.out.errors[0]?.error;
    assert.ok(typeof error === 'string' && error.startsWith('Could not search existing issues:'), String(error));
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
    const out = readOut(r.stdout);
    assert.deepEqual([r.status, out.created, out.errors], [1, [], keys.map((type) => ({ source: type, error: `Unknown source type "${type}"` }))]);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
