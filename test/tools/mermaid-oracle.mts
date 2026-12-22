// Asks mermaid itself whether each diagram parses, so an agent can cite the real parser instead of a reading of its grammar
// (lesson L68). A developer tool of the factory's own repository: install.mjs copies nothing from test/, and its name does not
// end in .test.mts, so `npm test` never runs it. On first use it installs pinned mermaid and jsdom under os.tmpdir().
// Exit 0: every diagram parses. 1: at least one fails. 2: no trustworthy answer, which is never a parse result.
import { execFileSync } from 'node:child_process';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mermaidBlocks } from '../docs-check.mts';
import { isObject } from '../../factory/lib/core/values.mts';

export const PINS = { mermaid: '11.17.2', '@mermaid-js/parser': '1.2.1', jsdom: '26.1.0' };
/** Bump when the install procedure changes: it is part of the cache folder's name. */
export const LAYOUT = 1;

export const USAGE = [
  'Usage: node test/tools/mermaid-oracle.mts --file <file.md>',
  '       node test/tools/mermaid-oracle.mts [diagram ...]',
  '       node test/tools/mermaid-oracle.mts < file.md',
  'Each mermaid fence in the file or on stdin is one diagram, or all of it when it holds no fence. Otherwise each argument is one diagram.',
  `Prints whether mermaid ${PINS.mermaid} parses each diagram. Exit 0: all parse. 1: at least one fails. 2: no answer, which is not a parse result.`,
];

const PREFIX = 'mermaid-oracle: could not run: ';
const LINE_BREAK = /\r\n|\r|\n/;
const FENCE_OPENER = /^ {0,3}(?:`{3,}|~{3,})/m;
const PARSE_ERRORS = new Set(['MermaidParseError', 'UnknownDiagramError']);
const CACHE_PARENT = 'software-factory-mermaid-oracle';
const MARKER = 'oracle-ready.json';
const ENTRY = ['node_modules', 'mermaid', 'dist', 'mermaid.core.mjs'];
// The versions reported, keyed by their short name, each with the package it is read from.
const PACKAGES = { mermaid: 'mermaid', parser: '@mermaid-js/parser', jsdom: 'jsdom' } as const;
const NPM_ARGS = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1'];
const NPM_TIMEOUT_MS = 300_000;
const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRIES = 5;
const RENAME_WAIT_MS = 200;
const STALE_STAGING_MS = 60 * 60 * 1000;

/** The versions installed, by their short name; 'none' for a package that is missing or unreadable. */
export interface Versions {
  mermaid: string;
  parser: string;
  jsdom: string;
}

/** What an install gives: the versions it holds, or the one line that says why there is no answer. */
export type InstallResult = { ok: true; versions: Versions } | { ok: false; problem: string };

/** One diagram to probe and the label its result lines carry. */
export interface Diagram {
  label: string;
  text: string;
}

/** The diagrams to probe, or the problem that leaves none. */
export type DiagramInput = { diagrams: Diagram[] } | { problem: string };

/** The `npm(args, cwd)` seam: runs npm with `args` in `cwd`, and throws when it fails. */
export type Npm = (args: string[], cwd: string) => void;

/** The `load(dir)` seam: mermaid's parse, from the install in `dir`. Parse returns or resolves on success and throws or rejects on failure. */
export type Load = (dir: string) => Promise<{ parse: (text: string) => unknown }>;

/** Where a line of output goes. */
export type Sink = (line: string) => void;

/** What the command reads from and writes to. `stdin()` gives the text on stdin, or anything else when there is none. */
export interface OracleIo {
  stdin: () => unknown;
  out: Sink;
  err: Sink;
  cacheRoot?: string;
  npm: Npm;
  load: Load;
}

type Outcome = 'parses' | 'fails' | 'error';

const failed = (problem: string): InstallResult => ({ ok: false, problem });

/** `value[key]` as JavaScript reads it (inherited and getter properties included) for an object or a function; else undefined. */
function field(value: unknown, key: string): unknown {
  return value !== null && (typeof value === 'object' || typeof value === 'function') ? Reflect.get(value, key) : undefined;
}

/**
 * The first line of a message from another program or a thrown value: `value.message` when it is a string, else `String(value)`
 * ('' when that throws), cut at the first line break, trailing white space and one trailing full stop removed. Never empty.
 */
export function firstLine(value: unknown): string {
  let text: string;
  try {
    const message = isObject(value) ? value.message : undefined;
    text = typeof message === 'string' ? message : String(value);
  } catch {
    text = '';
  }
  return (text.split(LINE_BREAK)[0] ?? '').trimEnd().replace(/\.$/, '') || '(no message)';
}

/** `<root>/software-factory-mermaid-oracle/v<LAYOUT>-mermaid-<pin>-parser-<pin>-jsdom-<pin>`. */
export function cacheDir(root: string = tmpdir()): string {
  return join(root, CACHE_PARENT, `v${LAYOUT}-mermaid-${PINS.mermaid}-parser-${PINS['@mermaid-js/parser']}-jsdom-${PINS.jsdom}`);
}

/** The diagrams to probe, each { label, text }, or { problem } when there are none. Each argument is one diagram; else stdin's mermaid fences, or all of stdin. */
export function diagramsFrom({ args, stdin }: { args: readonly string[]; stdin: unknown }): DiagramInput {
  if (args.length) return { diagrams: args.map((text, i) => ({ label: `arg ${i + 1}`, text })) };
  if (typeof stdin !== 'string') return { problem: 'no diagram given.' };
  const text = stdin.charCodeAt(0) === 0xfeff ? stdin.slice(1) : stdin;
  if (!text.trim()) return { problem: 'no diagram given.' };
  const blocks = mermaidBlocks(text);
  if (blocks.length) return { diagrams: blocks.map(({ line, body }) => ({ label: `line ${line}`, text: body.join('\n') })) };
  if (FENCE_OPENER.test(text)) return { problem: 'stdin holds code fences but none is a mermaid fence.' };
  return { diagrams: [{ label: 'stdin', text }] };
}

/** 'fails' for a parse error, recognised by shape (a jison `hash`, or a langium or type-detection error class); 'error' for anything else. */
export function classify(err: unknown): 'fails' | 'error' {
  try {
    if (!isObject(err)) return 'error';
    const ctor = err.constructor;
    const name = ctor === null || ctor === undefined ? undefined : field(Object(ctor), 'name');
    return err.hash !== undefined || (typeof name === 'string' && PARSE_ERRORS.has(name)) ? 'fails' : 'error';
  } catch {
    return 'error';
  }
}

function versionOf(dir: string, pkg: string): string {
  try {
    const version = field(JSON.parse(readFileSync(join(dir, 'node_modules', ...pkg.split('/'), 'package.json'), 'utf8')), 'version');
    return typeof version === 'string' ? version : 'none';
  } catch {
    return 'none';
  }
}

const installedVersions = (dir: string): Versions => ({
  mermaid: versionOf(dir, PACKAGES.mermaid),
  parser: versionOf(dir, PACKAGES.parser),
  jsdom: versionOf(dir, PACKAGES.jsdom),
});

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/** What is wrong with the install in `dir`, checked in the order mermaid, parser, jsdom, entry file; null when nothing is. */
function installProblem(dir: string): string | null {
  const versions = installedVersions(dir);
  for (const key of ['mermaid', 'parser', 'jsdom'] as const) {
    const pkg = PACKAGES[key];
    if (versions[key] !== PINS[pkg]) return `npm installed ${pkg} ${versions[key]}, not the pinned ${PINS[pkg]}.`;
  }
  return isFile(join(dir, ...ENTRY)) ? null : `npm installed no ${ENTRY.join('/')}.`;
}

const sameValues = (a: unknown, b: Readonly<Record<string, string>>): boolean => isObject(a) && Object.keys(b).every((key) => a[key] === b[key]);

/** The installed versions when `dir` holds a ready marker of this layout and these pins over a complete install of them; else null. */
export function readyVersions(dir: string): Versions | null {
  try {
    const marker: unknown = JSON.parse(readFileSync(join(dir, MARKER), 'utf8'));
    const ready = isObject(marker) && marker.layout === LAYOUT && sameValues(marker.pins, PINS) && !installProblem(dir);
    return ready ? installedVersions(dir) : null;
  } catch {
    return null;
  }
}

/** Why `parent` is not safe to run code from: a link, not a folder, another owner, or writable by others. Null on Windows (`uid` undefined). */
export function ownershipProblem(parent: string, uid: number | undefined): string | null {
  if (uid === undefined) return null;
  let why: string;
  try {
    const stat = lstatSync(parent);
    if (stat.isSymbolicLink()) why = 'it is a symbolic link';
    else if (!stat.isDirectory()) why = 'it is not a folder';
    else if (stat.uid !== uid) why = `it belongs to user ${stat.uid}`;
    else if (stat.mode & 0o022) why = 'other users can write to it';
    else return null;
  } catch (err) {
    why = `it could not be read: ${firstLine(err)}`;
  }
  return `${parent} is not a private folder of this user: ${why}. Nothing was run from it. Remove it, or point TMPDIR at a private folder.`;
}

function removeQuietly(path: string): unknown {
  try {
    rmSync(path, { recursive: true, force: true });
    return null;
  } catch (err) {
    return err;
  }
}

/** Removes this pin set's staging folders left by installs killed more than an hour ago; one that cannot be removed is skipped. */
function removeStaleStaging(parent: string, prefix: string): void {
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return;
  }
  for (const name of names.filter((n) => n.startsWith(prefix))) {
    const path = join(parent, name);
    try {
      if (Date.now() - lstatSync(path).mtimeMs > STALE_STAGING_MS) removeQuietly(path);
    } catch {
      // Gone already, or unreadable: either way it is not ours to clean up.
    }
  }
}

const sleepSync = (ms: number): unknown => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Renames `staging` to `dir`, retrying lock errors; a ready `dir` left by another installer counts as success. */
function moveIntoPlace(staging: string, dir: string, versions: Versions, rename: (from: string, to: string) => void, sleep: (ms: number) => unknown): InstallResult {
  for (let attempt = 0; ; attempt++) {
    try {
      rename(staging, dir);
      return { ok: true, versions };
    } catch (err) {
      const other = readyVersions(dir);
      if (other) return { ok: true, versions: other };
      const code = field(err, 'code');
      if (typeof code !== 'string' || !RENAME_RETRY_CODES.has(code) || attempt === RENAME_RETRIES) return failed(`could not move the new install into ${dir}: ${firstLine(err)}.`);
      sleep(RENAME_WAIT_MS);
    }
  }
}

/** Installs into `staging` with `npm`, checks the result and writes the ready marker. */
function installInto(staging: string, npm: Npm): InstallResult {
  const overrides = { '@mermaid-js/parser': PINS['@mermaid-js/parser'] };
  try {
    writeFileSync(join(staging, 'package.json'), `${JSON.stringify({ private: true, dependencies: PINS, overrides }, null, 2)}\n`);
    npm(NPM_ARGS, staging);
  } catch (err) {
    return failed(`npm install failed: ${firstLine(err)}. There is no answer without npm and network access: put the probes in one question for a human.`);
  }
  const problem = installProblem(staging);
  if (problem) return failed(problem);
  const versions = installedVersions(staging);
  const marker = { layout: LAYOUT, pins: PINS, versions, installedAt: new Date().toISOString() };
  try {
    writeFileSync(join(staging, MARKER), `${JSON.stringify(marker, null, 2)}\n`);
  } catch (err) {
    return failed(`could not write ${MARKER} in ${staging}: ${firstLine(err)}.`);
  }
  return { ok: true, versions };
}

/** Makes sure `dir` holds a verified install, else installs one in a staging folder renamed into place. Returns every failure as { ok: false, problem }. */
export function ensureInstalled({ dir, npm, log, rename = renameSync, sleep = sleepSync }: {
  dir: string; npm: Npm; log: Sink; rename?: (from: string, to: string) => void; sleep?: (ms: number) => unknown;
}): InstallResult {
  const parent = dirname(dir);
  try {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
  } catch (err) {
    return failed(`could not create ${parent}: ${firstLine(err)}.`);
  }
  const unsafe = ownershipProblem(parent, process.getuid?.());
  if (unsafe) return failed(unsafe);
  const ready = readyVersions(dir);
  if (ready) return { ok: true, versions: ready };
  if (lstatSync(dir, { throwIfNoEntry: false })) {
    log(`mermaid-oracle: the cache at ${dir} is incomplete or out of date; installing it again.`);
    const err = removeQuietly(dir);
    if (err) return failed(`could not remove the old cache at ${dir}: ${firstLine(err)}.`);
  }
  const prefix = `${basename(dir)}-staging-`;
  removeStaleStaging(parent, prefix);
  log(`mermaid-oracle: installing mermaid ${PINS.mermaid}, @mermaid-js/parser ${PINS['@mermaid-js/parser']} and jsdom ${PINS.jsdom} (about 160 MB, first use only) into ${dir}`);
  let staging: string;
  try {
    staging = mkdtempSync(join(parent, prefix));
  } catch (err) {
    return failed(`could not create a staging folder in ${parent}: ${firstLine(err)}.`);
  }
  const installed = installInto(staging, npm);
  const result = installed.ok ? moveIntoPlace(staging, dir, installed.versions, rename, sleep) : installed;
  removeQuietly(staging);
  return result;
}

/** The environment npm's CLI script is looked up from: Node's own path and the environment variables. */
interface NpmPlace {
  execPath: string;
  env?: Readonly<Record<string, string | undefined>> | undefined;
}

/** Where npm's CLI script may be, in the order tried: npm_execpath when it names npm-cli.js, then the Windows and POSIX layouts. */
export function npmCandidates({ execPath, env }: NpmPlace): string[] {
  const own = env?.npm_execpath;
  const nodeDir = dirname(execPath);
  return [
    ...(typeof own === 'string' && basename(own) === 'npm-cli.js' ? [own] : []),
    join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
}

/** The first candidate that exists, or null. */
export function findNpmCli({ execPath, env, exists }: NpmPlace & { exists: (path: string) => boolean }): string | null {
  return npmCandidates({ execPath, env }).find((path) => exists(path)) ?? null;
}

/** The `npm(args, cwd)` seam: npm's CLI script run by this Node, never by a shell or as npm or npm.cmd (both fail on Windows); its output goes to stderr. */
export function npmRunner({ execPath = process.execPath, env = process.env, exists = existsSync }: {
  execPath?: string; env?: Readonly<Record<string, string | undefined>>; exists?: (path: string) => boolean;
} = {}): Npm {
  return (args, cwd) => {
    const cli = findNpmCli({ execPath, env, exists });
    if (!cli) {
      const tried = npmCandidates({ execPath, env }).join(', ');
      throw new Error(`npm's CLI script was not found at ${tried}. Set npm_execpath to the full path of npm-cli.js.`);
    }
    execFileSync(process.execPath, [cli, ...args], { cwd, stdio: ['ignore', 2, 2], timeout: NPM_TIMEOUT_MS, windowsHide: true });
  };
}

/** The `load(dir)` seam: mermaid from the install in `dir`, with the jsdom globals it needs to parse at all. */
async function load(dir: string): Promise<{ parse: (text: string) => unknown }> {
  const jsdom: unknown = createRequire(join(dir, 'package.json'))('jsdom');
  const JSDOM = field(jsdom, 'JSDOM');
  if (typeof JSDOM !== 'function') throw new TypeError('JSDOM is not a constructor');
  const dom: unknown = Reflect.construct(JSDOM, ['']);
  const window = field(dom, 'window');
  Object.assign(globalThis, { window });
  Object.assign(globalThis, { document: field(window, 'document') });
  if (globalThis.navigator === undefined) Object.assign(globalThis, { navigator: field(window, 'navigator') });
  const entry: unknown = await import(pathToFileURL(join(dir, ...ENTRY)).href);
  const mermaid = field(entry, 'default');
  return {
    parse: (text: string): unknown => {
      const parse = field(mermaid, 'parse');
      if (typeof parse !== 'function') throw new TypeError('mermaid.parse is not a function');
      return Reflect.apply(parse, mermaid, [text]);
    },
  };
}

function thrownName(value: unknown): string {
  const name = field(value, 'name');
  return typeof name === 'string' && name ? name : typeof value;
}

/** The outcome of one diagram, 'parses', 'fails' or 'error', with the stdout lines that report it. */
async function probe(parse: (text: string) => unknown, label: string, text: string): Promise<{ outcome: Outcome; lines: string[] }> {
  try {
    const result = await parse(text);
    const type = isObject(result) ? result.diagramType : undefined;
    return { outcome: 'parses', lines: [typeof type === 'string' && type ? `${label}: parses (${type})` : `${label}: parses`] };
  } catch (err) {
    const errorLine = `${label}: error: mermaid threw ${thrownName(err)}: ${firstLine(err)}. This is not a parse result.`;
    if (classify(err) === 'error') return { outcome: 'error', lines: [errorLine] };
    const message = field(err, 'message');
    const lines = typeof message === 'string' ? message.split(LINE_BREAK).map((l) => l.trimEnd()).filter(Boolean).slice(0, 10) : [];
    return { outcome: 'fails', lines: [`${label}: fails`, ...(lines.length ? lines : ['(mermaid gave no message)']).map((l) => `    ${l}`)] };
  }
}

/** The diagrams `argv` names: `--file <path>`, the arguments themselves, or stdin when there are none. */
function readDiagrams(argv: readonly string[], io: Pick<OracleIo, 'stdin'>): DiagramInput {
  const [flag, file] = argv;
  if (argv.length === 2 && flag === '--file' && file !== undefined) {
    try {
      return diagramsFrom({ args: [], stdin: readFileSync(file, 'utf8') });
    } catch (err) {
      return { problem: `could not read ${file}: ${firstLine(err)}.` };
    }
  }
  if (argv.length) return diagramsFrom({ args: argv, stdin: null });
  try {
    return diagramsFrom({ args: [], stdin: io.stdin() });
  } catch (err) {
    return { problem: `could not read stdin: ${firstLine(err)}.` };
  }
}

const plural = (n: number, word: string, many: string): string => `${n} ${n === 1 ? word : many}`;

/** The whole command. io = { stdin, out, err, cacheRoot, npm, load }. Returns the exit code and never calls process.exit. */
export async function runOracle(argv: readonly string[], io: OracleIo): Promise<0 | 1 | 2> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    USAGE.forEach((line) => io.out(line));
    return 0;
  }
  const input = readDiagrams(argv, io);
  if ('problem' in input) {
    [PREFIX + input.problem, ...USAGE].forEach((line) => io.err(line));
    return 2;
  }
  const dir = cacheDir(io.cacheRoot);
  const install = ensureInstalled({ dir, npm: io.npm, log: io.err });
  if (!install.ok) {
    io.err(PREFIX + install.problem);
    return 2;
  }
  let parse: (text: string) => unknown;
  try {
    ({ parse } = await io.load(dir));
  } catch (err) {
    io.err(`${PREFIX}mermaid would not load from ${dir}: ${firstLine(err)}. Delete that folder and run again.`);
    return 2;
  }
  const { mermaid, parser, jsdom } = install.versions;
  io.out(`mermaid ${mermaid} (@mermaid-js/parser ${parser}, jsdom ${jsdom}, Node ${process.version})`);
  const counts: Record<Outcome, number> = { parses: 0, fails: 0, error: 0 };
  for (const { label, text } of input.diagrams) {
    const { outcome, lines } = await probe(parse, label, text);
    counts[outcome]++;
    lines.forEach((line) => io.out(line));
  }
  const total = plural(input.diagrams.length, 'diagram', 'diagrams');
  io.out(`${total}: ${counts.parses} parses, ${counts.fails} fails, ${plural(counts.error, 'error', 'errors')}`);
  return counts.error ? 2 : counts.fails ? 1 : 0;
}

export const crashLine = (value: unknown): string => `${PREFIX}oracle crashed: ${firstLine(value)}.`;

/** Runs `run(argv, io)` and returns its exit code; a throw or rejection is reported on `io.err` as a crash, exit 2. */
export async function runMain<I extends { err: Sink }>(argv: string[], io: I, run: (argv: string[], io: I) => Promise<number>): Promise<number> {
  try {
    return await run(argv, io);
  } catch (err) {
    io.err(crashLine(err));
    return 2;
  }
}

/** True when `argv1` is this module, compared through realpath as Node resolves the entry script; false on any error. */
export function isMain(argv1: unknown, moduleUrl: string): boolean {
  try {
    return typeof argv1 === 'string' && realpathSync.native(argv1) === realpathSync.native(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

function readStdin(): string | null {
  if (process.stdin.isTTY) return null;
  try {
    return readFileSync(0, 'utf8');
  } catch (err) {
    if (field(err, 'code') === 'EOF') return '';
    throw err;
  }
}

function main(): void {
  let crashed = false;
  const crash = (value: unknown): void => {
    crashed = true;
    console.error(crashLine(value));
    process.exitCode = 2;
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  const io: OracleIo = { stdin: readStdin, out: (line) => console.log(line), err: (line) => console.error(line), cacheRoot: tmpdir(), npm: npmRunner(), load };
  runMain(process.argv.slice(2), io, runOracle).then((code) => {
    process.exitCode = crashed ? 2 : code;
  });
}

if (isMain(process.argv[1], import.meta.url)) main();
