// The mermaid oracle (test/tools/mermaid-oracle.mjs), offline: npm and mermaid are replaced by stubs, and the cache lives in
// throwaway folders. The one run against real mermaid is by hand (spec AC26).
import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LAYOUT, PINS, USAGE, cacheDir, classify, crashLine, diagramsFrom, ensureInstalled, findNpmCli, firstLine, isMain, npmCandidates,
  npmRunner, ownershipProblem, readyVersions, runMain, runOracle,
} from './tools/mermaid-oracle.mjs';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

const [LF, CR] = [String.fromCharCode(10), String.fromCharCode(13)];
const toolUrl = new URL('./tools/mermaid-oracle.mjs', import.meta.url);
const toolPath = fileURLToPath(toolUrl);
const POSIX = { skip: process.platform === 'win32' && 'symbolic links and modes need POSIX' };

const PROBES_MD = [
  '# Probes', '', '```mermaid', 'flowchart TD', '  A[x ~~~ y] --> B', '', '  B --> C', '```', '',
  '```js', 'const x = 1;', '```', '', '~~~mermaid', 'bad', '~~~',
].join(LF) + LF;

const VERSIONS = { mermaid: '11.17.2', parser: '1.2.1', jsdom: '26.1.0' };
const HEADER = `mermaid 11.17.2 (@mermaid-js/parser 1.2.1, jsdom 26.1.0, Node ${process.version})`;
const STAMP = 'v1-mermaid-11.17.2-parser-1.2.1-jsdom-26.1.0';
const INSTALLING = (dir: string) =>
  `mermaid-oracle: installing mermaid 11.17.2, @mermaid-js/parser 1.2.1 and jsdom 26.1.0 (about 160 MB, first use only) into ${dir}`;
const STALE = (dir: string) => `mermaid-oracle: the cache at ${dir} is incomplete or out of date; installing it again.`;
const NO_NPM = ' There is no answer without npm and network access: put the probes in one question for a human.';

/** One call the fake installer recorded: its arguments, its folder and the package.json it found there. */
interface NpmCall {
  args: string[];
  cwd: string;
  pkg: unknown;
}

/** The `npm(args, cwd)` seam; the fake one also lists its calls. */
type Npm = ((args: string[], cwd: string) => void) & { calls?: NpmCall[] };
type FakeNpm = ((args: string[], cwd: string) => void) & { calls: NpmCall[] };

/** What mermaid's parse gives, or the stub's. */
type Parse = (text: string) => Promise<unknown>;

/** JSON text that must hold an object, parsed. */
function plain(text: string): Record<string, unknown> {
  const v: unknown = JSON.parse(text);
  assert.ok(isPlain(v), 'a JSON object');
  return v;
}

/** The problem line of an ensureInstalled result, which must have one. */
function problemOf(result: unknown): string {
  const problem = dig(result, 'problem');
  assert.ok(typeof problem === 'string', 'a problem line');
  return problem;
}

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'mermaid-oracle-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** What the fake installer writes: the three package.json files and mermaid's entry file. */
function writeInstall(dir: string, { mermaid = '11.17.2', entry = true }: { mermaid?: string; entry?: boolean } = {}): void {
  put(join(dir, 'node_modules', 'mermaid', 'package.json'), JSON.stringify({ version: mermaid }));
  put(join(dir, 'node_modules', '@mermaid-js', 'parser', 'package.json'), JSON.stringify({ version: '1.2.1' }));
  put(join(dir, 'node_modules', 'jsdom', 'package.json'), JSON.stringify({ version: '26.1.0' }));
  if (entry) put(join(dir, 'node_modules', 'mermaid', 'dist', 'mermaid.core.mjs'), '');
}

/** The fake installer: records each call with the package.json it found, runs `during`, then writes the install. */
function fakeNpm(options: { mermaid?: string; entry?: boolean; during?: () => void } = {}): FakeNpm {
  const calls: NpmCall[] = [];
  const npm = (args: string[], cwd: string) => {
    calls.push({ args, cwd, pkg: JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) });
    options.during?.();
    writeInstall(cwd, options);
  };
  return Object.assign(npm, { calls });
}

async function stubParse(text: string): Promise<{ diagramType: string }> {
  if (text.startsWith('flowchart')) return { diagramType: 'flowchart-v2' };
  if (text.startsWith('boom')) throw new TypeError('DOMPurify.addHook is not a function');
  throw Object.assign(new Error(`Parse error on line 1:${LF}bad${LF}^${LF}Expecting NEWLINE`), { hash: {} });
}

/** The stub io: out and err collect lines, stdin throws unless given (so a test proves it is not read), load records its calls. */
function harness(t: TestContext, { stdin = () => { throw new Error('stdin was read'); }, parse = stubParse, npm = fakeNpm(), load, cacheRoot }: {
  stdin?: () => unknown; parse?: Parse; npm?: Npm; load?: (dir: string) => Promise<{ parse: Parse }>; cacheRoot?: string;
} = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const loads: string[] = [];
  const io = {
    stdin,
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
    cacheRoot: cacheRoot ?? tempDir(t),
    npm,
    load: load ?? (async (dir: string) => (loads.push(dir), { parse })),
  };
  return { io, out, err, npm, loads };
}

const staging = (parent: string) => readdirSync(parent).filter((name) => name.startsWith(`${STAMP}-staging-`));
const thrower = (value: unknown) => async (text: string) => (text.startsWith('boom') ? Promise.reject(value) : stubParse(text));

test('mermaid-oracle: firstLine quotes one line of a message, with no final full stop (AC27)', () => {
  const rows = [
    [new Error(`Command failed.${LF}x`), 'Command failed'],
    [`a${CR}b`, 'a'],
    [`a${CR}${LF}b`, 'a'],
    ['', '(no message)'],
    [new Error(''), '(no message)'],
    [{ message: 42 }, '[object Object]'],
    [null, 'null'],
    [[null], '(no message)'],
    [Object.create(null), '(no message)'],
    ['end..', 'end.'],
    ['  x  ', '  x'],
  ];
  for (const [value, expected] of rows) assert.equal(firstLine(value), expected, String(expected));
});

test('mermaid-oracle: PINS, LAYOUT and cacheDir name one folder per pin set (AC8)', () => {
  assert.deepEqual(PINS, { mermaid: '11.17.2', '@mermaid-js/parser': '1.2.1', jsdom: '26.1.0' });
  assert.equal(LAYOUT, 1);
  assert.equal(cacheDir('root'), join('root', 'software-factory-mermaid-oracle', STAMP));
});

test('mermaid-oracle: diagramsFrom takes arguments, else mermaid fences, else all of stdin (AC2)', () => {
  assert.deepEqual(diagramsFrom({ args: ['a', ''], stdin: 'flowchart TD' }), {
    diagrams: [{ label: 'arg 1', text: 'a' }, { label: 'arg 2', text: '' }],
  });
  for (const stdin of [null, `  ${LF}`, 42]) assert.deepEqual(diagramsFrom({ args: [], stdin }), { problem: 'no diagram given.' }, String(stdin));
  const probes = {
    diagrams: [
      { label: 'line 3', text: ['flowchart TD', '  A[x ~~~ y] --> B', '', '  B --> C'].join(LF) },
      { label: 'line 14', text: 'bad' },
    ],
  };
  assert.deepEqual(diagramsFrom({ args: [], stdin: PROBES_MD }), probes);
  assert.deepEqual(diagramsFrom({ args: [], stdin: PROBES_MD.replaceAll(LF, CR + LF) }), probes, 'CRLF');
  assert.deepEqual(diagramsFrom({ args: [], stdin: ['```js', 'const x = 1;', '```', ''].join(LF) }), {
    problem: 'stdin holds code fences but none is a mermaid fence.',
  });
  const bom = String.fromCharCode(0xfeff);
  assert.deepEqual(diagramsFrom({ args: [], stdin: `${bom}flowchart TD${LF}A --> B` }), {
    diagrams: [{ label: 'stdin', text: `flowchart TD${LF}A --> B` }],
  });
});

test('mermaid-oracle: classify tells a parse error from an oracle fault by its shape (AC5)', () => {
  class MermaidParseError extends Error {}
  class UnknownDiagramError extends Error {}
  assert.equal(classify(Object.assign(new Error('x'), { hash: {} })), 'fails');
  assert.equal(classify(new MermaidParseError('x')), 'fails');
  assert.equal(classify(new UnknownDiagramError('x')), 'fails');
  assert.equal(classify(new TypeError('DOMPurify.addHook is not a function')), 'error');
  assert.equal(classify(Object.assign(new Error('x'), { hash: undefined })), 'error');
  for (const value of [null, undefined, 'Parse error', [null]]) assert.equal(classify(value), 'error', String(value));
});

test('mermaid-oracle: --help or -h alone prints the usage and runs nothing (AC1)', async (t) => {
  for (const flag of ['--help', '-h']) {
    const h = harness(t);
    assert.equal(await runOracle([flag], h.io), 0);
    assert.deepEqual([h.out, h.err, h.npm.calls?.length, h.loads.length], [USAGE, [], 0, 0], flag);
  }
});

test('mermaid-oracle: no diagram, or stdin that cannot be read, is exit 2 with the usage (AC3)', async (t) => {
  const empty = harness(t, { stdin: () => `  ${LF}` });
  assert.equal(await runOracle([], empty.io), 2);
  assert.deepEqual([empty.out, empty.err], [[], ['mermaid-oracle: could not run: no diagram given.', ...USAGE]]);
  const busy = harness(t, { stdin: () => { throw new Error(`EAGAIN: resource busy${LF}more`); } });
  assert.equal(await runOracle([], busy.io), 2);
  assert.deepEqual(busy.err, ['mermaid-oracle: could not run: could not read stdin: EAGAIN: resource busy.', ...USAGE]);
  assert.deepEqual([busy.out, busy.npm.calls?.length, busy.loads.length], [[], 0, 0]);
  assert.equal(await runOracle(['flowchart TD'], harness(t).io), 0, 'stdin is not read when arguments are given');
});

test('mermaid-oracle: --file reads the diagrams from a UTF-8 file, never from stdin (AC30)', async (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'probes.md');
  writeFileSync(file, PROBES_MD);
  const h = harness(t);
  assert.equal(await runOracle(['--file', file], h.io), 1);
  assert.deepEqual(h.out, [HEADER, 'line 3: parses (flowchart-v2)', 'line 14: fails', '    Parse error on line 1:', '    bad', '    ^', '    Expecting NEWLINE', '2 diagrams: 1 parses, 1 fails, 0 errors']);

  const missing = join(dir, 'missing.md');
  let readError: unknown;
  try {
    readFileSync(missing, 'utf8');
  } catch (err) {
    readError = err;
  }
  const gone = harness(t);
  assert.equal(await runOracle(['--file', missing], gone.io), 2);
  assert.deepEqual(gone.err, [`mermaid-oracle: could not run: could not read ${missing}: ${firstLine(readError)}.`, ...USAGE]);
  assert.deepEqual([gone.out, gone.npm.calls?.length, gone.loads.length], [[], 0, 0]);

  const seen: string[] = [];
  const recording = async (text: string) => (seen.push(text), stubParse(text));
  assert.equal(await runOracle(['--file'], harness(t, { parse: recording }).io), 1);
  assert.deepEqual(seen, ['--file'], '--file alone is one diagram');
  const three = harness(t);
  await runOracle(['--file', 'a', 'b'], three.io);
  assert.equal(three.out.at(-1), '3 diagrams: 0 parses, 3 fails, 0 errors');

  const label = `A[caf${String.fromCharCode(0xe9)}] --> B`;
  writeFileSync(file, ['```mermaid', 'flowchart TD', label, '```', ''].join(LF));
  seen.length = 0;
  assert.equal(await runOracle(['--file', file], harness(t, { parse: recording }).io), 0);
  assert.deepEqual(seen, [`flowchart TD${LF}${label}`]);
});

test('mermaid-oracle: stdin probes give one result line each, error lines indented, and the summary last (AC4)', async (t) => {
  const h = harness(t, { stdin: () => PROBES_MD });
  assert.equal(await runOracle([], h.io), 1);
  assert.deepEqual(h.out, [HEADER, 'line 3: parses (flowchart-v2)', 'line 14: fails', '    Parse error on line 1:', '    bad', '    ^', '    Expecting NEWLINE', '2 diagrams: 1 parses, 1 fails, 0 errors']);
  assert.deepEqual(h.err, [INSTALLING(cacheDir(h.io.cacheRoot))], 'progress goes to stderr only');

  const message = (value: unknown) => async () => Promise.reject(Object.assign(new Error('x'), { hash: {}, message: value }));
  for (const value of [42, '']) {
    const silent = harness(t, { parse: message(value) });
    assert.equal(await runOracle(['bad'], silent.io), 1);
    assert.deepEqual(silent.out.slice(1, 3), ['arg 1: fails', '    (mermaid gave no message)'], JSON.stringify(value));
  }
  const long = Array.from({ length: 12 }, (_, i) => `l${i}   `).join(`${CR}${LF}${LF}`);
  const capped = harness(t, { parse: message(long) });
  await runOracle(['bad'], capped.io);
  assert.deepEqual(capped.out.slice(2, -1), Array.from({ length: 10 }, (_, i) => `    l${i}`), 'trimmed, empty lines dropped, ten kept');

  const bare = harness(t, { parse: async () => undefined });
  assert.equal(await runOracle(['flowchart TD'], bare.io), 0);
  assert.deepEqual(bare.out, [HEADER, 'arg 1: parses', '1 diagram: 1 parses, 0 fails, 0 errors']);
});

test('mermaid-oracle: a throw that is not a parse error is an error, exit 2, never a fail (AC6)', async (t) => {
  const h = harness(t);
  assert.equal(await runOracle(['flowchart TD', 'boom'], h.io), 2);
  assert.deepEqual(h.out, [
    HEADER,
    'arg 1: parses (flowchart-v2)',
    'arg 2: error: mermaid threw TypeError: DOMPurify.addHook is not a function. This is not a parse result.',
    '2 diagrams: 1 parses, 0 fails, 1 error',
  ]);
  const both = harness(t);
  assert.equal(await runOracle(['bad', 'boom'], both.io), 2, 'an error outranks a fail');
  assert.equal(both.out.at(-1), '2 diagrams: 0 parses, 1 fails, 1 error');
  const one = harness(t);
  assert.equal(await runOracle(['flowchart LR'], one.io), 0);
  assert.equal(one.out.at(-1), '1 diagram: 1 parses, 0 fails, 0 errors');

  const rows: [unknown, string][] = [
    [null, 'arg 2: error: mermaid threw object: null. This is not a parse result.'],
    ['x', 'arg 2: error: mermaid threw string: x. This is not a parse result.'],
    [Object.assign(new Error('y'), { name: '' }), 'arg 2: error: mermaid threw object: y. This is not a parse result.'],
    [new TypeError('x.'), 'arg 2: error: mermaid threw TypeError: x. This is not a parse result.'],
  ];
  for (const [value, line] of rows) {
    const row = harness(t, { parse: thrower(value) });
    assert.equal(await runOracle(['flowchart TD', 'boom'], row.io), 2, line);
    assert.equal(row.out[2], line);
  }
});

test('mermaid-oracle: arguments reach parse byte for byte and in order, --help among them included (AC7)', async (t) => {
  const seen: string[] = [];
  const recording = async (text: string) => (seen.push(text), stubParse(text));
  const escaped = `flowchart TD${String.fromCharCode(92)}nA --> B`;
  await runOracle([escaped], harness(t, { parse: recording }).io);
  assert.deepEqual(seen, [escaped]);
  seen.length = 0;
  assert.equal(await runOracle(['--help', 'flowchart TD'], harness(t, { parse: recording }).io), 1);
  assert.deepEqual(seen, ['--help', 'flowchart TD']);
});

test('mermaid-oracle: a mermaid that will not load is exit 2 with the folder to delete (AC18)', async (t) => {
  const load = async () => Promise.reject(new Error(`Cannot find module jsdom${LF}Require stack`));
  const h = harness(t, { load });
  assert.equal(await runOracle(['flowchart TD'], h.io), 2);
  const dir = cacheDir(h.io.cacheRoot);
  assert.equal(h.err.at(-1), `mermaid-oracle: could not run: mermaid would not load from ${dir}: Cannot find module jsdom. Delete that folder and run again.`);
  assert.deepEqual(h.out, []);
});

test('mermaid-oracle: runMain turns a crash into exit 2 and one line (AC28)', async () => {
  const run = async (fn: () => Promise<0 | 1 | 2>) => {
    const err: string[] = [];
    const code = await runMain([], { err: (line: string) => err.push(line) }, fn);
    return [code, err];
  };
  assert.deepEqual(await run(() => { throw new Error(`boom${LF}stack`); }), [2, ['mermaid-oracle: could not run: oracle crashed: boom.']]);
  assert.deepEqual(await run(() => Promise.reject(new RangeError('deep'))), [2, ['mermaid-oracle: could not run: oracle crashed: deep.']]);
  assert.deepEqual(await run(async () => 1), [1, []]);
  assert.equal(crashLine(null), 'mermaid-oracle: could not run: oracle crashed: null.');
  assert.equal(crashLine([null]), 'mermaid-oracle: could not run: oracle crashed: (no message).');
});

test('mermaid-oracle: isMain compares real paths and is false on any error (AC29)', () => {
  assert.equal(isMain(toolPath, toolUrl.href), true);
  assert.equal(isMain(fileURLToPath(new URL('./docs-check.mts', import.meta.url)), toolUrl.href), false);
  assert.equal(isMain(undefined, toolUrl.href), false);
  assert.equal(isMain(join(dirname(toolPath), 'no-such-file.mjs'), toolUrl.href), false);
  assert.equal(isMain(null, toolUrl.href), false);
});

test('mermaid-oracle: a first install goes through a staging folder and leaves a ready marker (AC9)', (t) => {
  const root = tempDir(t);
  const dir = cacheDir(root);
  const npm = fakeNpm();
  const log: string[] = [];
  assert.deepEqual(ensureInstalled({ dir, npm, log: (line: string) => log.push(line) }), { ok: true, versions: VERSIONS });
  assert.equal(npm.calls.length, 1);
  const [call] = npm.calls;
  assert.ok(call);
  const { args, cwd, pkg } = call;
  assert.deepEqual(args, ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1']);
  assert.equal(dirname(cwd), join(root, 'software-factory-mermaid-oracle'));
  assert.ok(cwd.slice(dirname(cwd).length + 1).startsWith(`${STAMP}-staging-`), cwd);
  assert.deepEqual(pkg, { private: true, dependencies: PINS, overrides: { '@mermaid-js/parser': '1.2.1' } });
  assert.deepEqual(log, [INSTALLING(dir)]);
  const marker = plain(readFileSync(join(dir, 'oracle-ready.json'), 'utf8'));
  assert.deepEqual([marker.layout, marker.pins, marker.versions, typeof marker.installedAt], [1, PINS, VERSIONS, 'string']);
  assert.deepEqual(staging(dirname(dir)), []);
});

test('mermaid-oracle: a ready cache is used as it is (AC10)', (t) => {
  const dir = cacheDir(tempDir(t));
  assert.equal(readyVersions(dir), null, 'no folder');
  ensureInstalled({ dir, npm: fakeNpm(), log: () => {} });
  const npm = fakeNpm();
  const log: string[] = [];
  assert.deepEqual(ensureInstalled({ dir, npm, log: (line: string) => log.push(line) }), { ok: true, versions: VERSIONS });
  assert.deepEqual([npm.calls.length, log], [0, []]);
  assert.deepEqual(readyVersions(dir), VERSIONS);
});

test('mermaid-oracle: a cache that fails the ready check is installed again, once (AC11)', (t) => {
  const marker = (dir: string) => join(dir, 'oracle-ready.json');
  const editMarker = (fn: (m: Record<string, unknown>) => void) => (dir: string) => {
    const m = plain(readFileSync(marker(dir), 'utf8'));
    fn(m);
    writeFileSync(marker(dir), JSON.stringify(m));
  };
  const edits: Record<string, (dir: string) => void> = {
    'marker deleted': (dir) => unlinkSync(marker(dir)),
    'marker not json': (dir) => writeFileSync(marker(dir), 'not json'),
    'layout 0': editMarker((m) => { m.layout = 0; }),
    'pins.jsdom 27.0.0': editMarker((m) => { const pins = m.pins; assert.ok(isPlain(pins)); pins.jsdom = '27.0.0'; }),
    'mermaid 11.18.0 installed': (dir) => writeInstall(dir, { mermaid: '11.18.0' }),
    'entry deleted': (dir) => unlinkSync(join(dir, 'node_modules', 'mermaid', 'dist', 'mermaid.core.mjs')),
    'marker is a folder': (dir) => {
      unlinkSync(marker(dir));
      mkdirSync(marker(dir));
    },
  };
  for (const [name, edit] of Object.entries(edits)) {
    const dir = cacheDir(tempDir(t));
    ensureInstalled({ dir, npm: fakeNpm(), log: () => {} });
    edit(dir);
    assert.equal(readyVersions(dir), null, name);
    const npm = fakeNpm();
    const log: string[] = [];
    assert.deepEqual(ensureInstalled({ dir, npm, log: (line: string) => log.push(line) }), { ok: true, versions: VERSIONS }, name);
    assert.deepEqual([npm.calls.length, log], [1, [STALE(dir), INSTALLING(dir)]], name);
  }
});

test('mermaid-oracle: a failed npm is exit 2 with no answer, and leaves no folder (AC12)', async (t) => {
  const failing = () => { throw new Error(`Command failed.${LF}npm ERR! network`); };
  const problem = `npm install failed: Command failed.${NO_NPM}`;
  const dir = cacheDir(tempDir(t));
  assert.deepEqual(ensureInstalled({ dir, npm: failing, log: () => {} }), { ok: false, problem });
  assert.deepEqual([existsSync(dir), staging(dirname(dir))], [false, []]);

  const h = harness(t, { npm: failing });
  assert.equal(await runOracle(['flowchart TD'], h.io), 2);
  assert.deepEqual(h.err, [INSTALLING(cacheDir(h.io.cacheRoot)), `mermaid-oracle: could not run: ${problem}`]);
  assert.deepEqual([h.out, h.loads.length], [[], 0]);
});

test('mermaid-oracle: an install with the wrong versions or no entry file is refused (AC13)', (t) => {
  const rows: [{ mermaid?: string; entry?: boolean }, string][] = [
    [{ mermaid: '11.18.0' }, 'npm installed mermaid 11.18.0, not the pinned 11.17.2.'],
    [{ entry: false }, 'npm installed no node_modules/mermaid/dist/mermaid.core.mjs.'],
    [{ mermaid: '11.18.0', entry: false }, 'npm installed mermaid 11.18.0, not the pinned 11.17.2.'],
  ];
  for (const [options, problem] of rows) {
    const dir = cacheDir(tempDir(t));
    assert.deepEqual(ensureInstalled({ dir, npm: fakeNpm(options), log: () => {} }), { ok: false, problem });
    assert.deepEqual([existsSync(dir), staging(dirname(dir))], [false, []]);
  }
  const dir = cacheDir(tempDir(t));
  const noParser = (args: string[], cwd: string) => {
    writeInstall(cwd);
    rmSync(join(cwd, 'node_modules', '@mermaid-js'), { recursive: true });
  };
  assert.deepEqual(ensureInstalled({ dir, npm: noParser, log: () => {} }), { ok: false, problem: 'npm installed @mermaid-js/parser none, not the pinned 1.2.1.' });
});

test('mermaid-oracle: a failed rename is retried on lock errors, and another installer finishing counts (AC14)', (t) => {
  const error = (code: string) => Object.assign(new Error(`${code}: rename`), { code });
  const counted = (fn: (...args: string[]) => void) => {
    const seam = (...args: string[]) => (seam.calls++, fn(...args));
    seam.calls = 0;
    return seam;
  };

  const twoDir = cacheDir(tempDir(t));
  const other = () => {
    writeInstall(twoDir);
    writeFileSync(join(twoDir, 'oracle-ready.json'), JSON.stringify({ layout: 1, pins: PINS, versions: VERSIONS, installedAt: 'other' }));
  };
  assert.deepEqual(ensureInstalled({ dir: twoDir, npm: fakeNpm({ during: other }), log: () => {} }), { ok: true, versions: VERSIONS });
  assert.deepEqual(staging(dirname(twoDir)), []);
  assert.equal(plain(readFileSync(join(twoDir, 'oracle-ready.json'), 'utf8')).installedAt, 'other');

  const permDir = cacheDir(tempDir(t));
  const perm = counted(() => { throw error('EPERM'); });
  // The rename and sleep seams are typed from the tool's untyped defaults (sleep must return what Atomics.wait does), so
  // the calls that replace them go through untyped.
  const sleeps: number[] = [];
  const result = untyped(ensureInstalled, { dir: permDir, npm: fakeNpm(), log: () => {}, rename: perm, sleep: (ms: number) => sleeps.push(ms) });
  assert.deepEqual(result, { ok: false, problem: `could not move the new install into ${permDir}: EPERM: rename.` });
  assert.deepEqual([perm.calls, sleeps], [6, [200, 200, 200, 200, 200]]);
  assert.deepEqual(staging(dirname(permDir)), []);

  const xdevDir = cacheDir(tempDir(t));
  const xdev = counted(() => { throw error('EXDEV'); });
  const xdevSleeps: number[] = [];
  const crossed = untyped(ensureInstalled, { dir: xdevDir, npm: fakeNpm(), log: () => {}, rename: xdev, sleep: (ms: number) => xdevSleeps.push(ms) });
  assert.equal(dig(crossed, 'ok'), false);
  assert.match(problemOf(crossed), /EXDEV: rename/);
  assert.deepEqual([xdev.calls, xdevSleeps.length], [1, 0]);

  const busyDir = cacheDir(tempDir(t));
  const busy = counted((from: string, to: string) => {
    if (busy.calls <= 2) throw error('EBUSY');
    renameSync(from, to);
  });
  const busySleeps: number[] = [];
  assert.deepEqual(untyped(ensureInstalled, { dir: busyDir, npm: fakeNpm(), log: () => {}, rename: busy, sleep: (ms: number) => busySleeps.push(ms) }), { ok: true, versions: VERSIONS });
  assert.deepEqual([busy.calls, busySleeps.length], [3, 2]);
  assert.deepEqual(readyVersions(busyDir), VERSIONS);
});

test('mermaid-oracle: staging folders over an hour old are removed before an install, fresh ones kept (AC15)', (t) => {
  const dir = cacheDir(tempDir(t));
  const parent = dirname(dir);
  const old = join(parent, `${STAMP}-staging-old`);
  const fresh = join(parent, `${STAMP}-staging-fresh`);
  mkdirSync(old, { recursive: true });
  mkdirSync(fresh);
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(old, twoHoursAgo, twoHoursAgo);
  assert.equal(ensureInstalled({ dir, npm: fakeNpm(), log: () => {} }).ok, true);
  assert.deepEqual([existsSync(old), existsSync(fresh)], [false, true]);
});

test('mermaid-oracle: ownershipProblem refuses a cache parent another user could change (AC16)', (t) => {
  const dir = tempDir(t);
  assert.equal(ownershipProblem(dir, undefined), null, 'Windows has no uid');
  const problem = ownershipProblem(dir, lstatSync(dir).uid + 1);
  assert.ok(problem?.startsWith(`${dir} is not a private folder of this user`), `${problem}`);
  assert.ok(problem?.endsWith('Nothing was run from it. Remove it, or point TMPDIR at a private folder.'), `${problem}`);
});

test('mermaid-oracle: ownershipProblem on POSIX modes and links, and ensureInstalled stops on it (AC16)', POSIX, (t) => {
  const uid = process.getuid?.();
  const open = join(tempDir(t), 'open');
  mkdirSync(open);
  chmodSync(open, 0o777);
  assert.match(ownershipProblem(open, uid) ?? '', /is not a private folder of this user/);
  const link = join(tempDir(t), 'link');
  symlinkSync(tempDir(t), link);
  assert.match(ownershipProblem(link, uid) ?? '', /is not a private folder of this user/);
  const own = join(tempDir(t), 'own');
  mkdirSync(own);
  chmodSync(own, 0o700);
  assert.equal(ownershipProblem(own, uid), null);

  const dir = cacheDir(tempDir(t));
  mkdirSync(dirname(dir));
  chmodSync(dirname(dir), 0o777);
  const npm = fakeNpm();
  const result = ensureInstalled({ dir, npm, log: () => {} });
  assert.equal(result.ok, false);
  assert.match(problemOf(result), /is not a private folder of this user/);
  assert.equal(npm.calls.length, 0);
});

test('mermaid-oracle: a cache parent that cannot be created is exit 2 (AC31)', async (t) => {
  const file = join(tempDir(t), 'a-file');
  writeFileSync(file, '');
  const parent = join(file, 'software-factory-mermaid-oracle');
  const npm = fakeNpm();
  const result = ensureInstalled({ dir: cacheDir(file), npm, log: () => {} });
  assert.equal(result.ok, false);
  const problem = problemOf(result);
  assert.ok(problem.startsWith(`could not create ${parent}: `), problem);
  assert.ok(problem.endsWith('.') && !problem.endsWith('..'), problem);
  assert.equal(npm.calls.length, 0);

  const h = harness(t, { cacheRoot: file });
  assert.equal(await runOracle(['flowchart TD'], h.io), 2);
  assert.deepEqual(h.err, [`mermaid-oracle: could not run: ${problem}`]);
});

test('mermaid-oracle: npm is found as npm-cli.js and run with this Node, or named as missing (AC17)', (t) => {
  const tmp = tempDir(t);
  const execPath = join(tmp, 'node.exe');
  const second = join(tmp, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const third = join(tmp, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const own = join(tmp, 'own', 'npm-cli.js');
  const pnpm = join(tmp, 'pnpm', 'pnpm.cjs');
  assert.deepEqual(npmCandidates({ execPath, env: { npm_execpath: own } }), [own, second, third]);
  assert.deepEqual(npmCandidates({ execPath, env: {} }), [second, third]);
  const only = (...paths: string[]) => (path: string) => paths.includes(path);
  assert.equal(findNpmCli({ execPath, env: { npm_execpath: own }, exists: () => true }), own);
  assert.equal(findNpmCli({ execPath, env: { npm_execpath: pnpm }, exists: () => true }), second);
  assert.equal(findNpmCli({ execPath, env: {}, exists: only(second) }), second);
  assert.equal(findNpmCli({ execPath, env: {}, exists: only(third) }), third);
  assert.equal(findNpmCli({ execPath, env: {}, exists: () => false }), null);

  const npm = npmRunner({ execPath, env: {}, exists: () => false });
  const result = ensureInstalled({ dir: cacheDir(tmp), npm, log: () => {} });
  const problem = `npm install failed: npm's CLI script was not found at ${second}, ${third}. Set npm_execpath to the full path of npm-cli.js.${NO_NPM}`;
  assert.deepEqual(result, { ok: false, problem });
});

/** Runs the tool as a subprocess with its temp folder pointed at `tmp`, and returns { status, stdout, stderr }. */
function runTool(tmp: string, args: string[], options: { input?: string } = {}): { status: unknown; stdout: string; stderr: string } {
  const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  try {
    const stdout = execFileSync(process.execPath, [...args], { env, encoding: 'utf8', stdio: 'pipe', ...options });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    const [stdout, stderr] = [dig(err, 'stdout'), dig(err, 'stderr')];
    return { status: dig(err, 'status'), stdout: typeof stdout === 'string' ? stdout : '', stderr: typeof stderr === 'string' ? stderr : '' };
  }
}

test('mermaid-oracle: as a command, --help exits 0 and empty stdin exits 2, both without installing (AC1, AC3)', (t) => {
  const tmp = tempDir(t);
  const help = runTool(tmp, [toolPath, '--help']);
  assert.deepEqual([help.status, help.stdout], [0, USAGE.join(LF) + LF]);
  const empty = runTool(tmp, [toolPath], { input: '' });
  assert.equal(empty.status, 2);
  assert.ok(empty.stderr.startsWith('mermaid-oracle: could not run: no diagram given.'), empty.stderr);
  assert.equal(empty.stdout, '');
  assert.deepEqual(readdirSync(tmp), [], 'nothing was installed');
});

test('mermaid-oracle: run through a symbolic link, it still runs (AC29)', POSIX, (t) => {
  const tmp = tempDir(t);
  const link = join(tmp, 'oracle-link.mjs');
  symlinkSync(toolPath, link);
  const help = runTool(tmp, [link, '--help']);
  assert.deepEqual([help.status, help.stdout], [0, USAGE.join(LF) + LF]);
});
