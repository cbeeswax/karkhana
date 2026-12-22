// Fixture GF of the gardener's spec (#113), shared by its core tests and its collector tests.

export const LF = String.fromCharCode(10);
/** Each line ending in one line feed, the last included. */
export const lines = (...l: string[]): string => l.map((x) => x + LF).join('');

// The tracked tree, in the order listed: [path, text], or [path, bytes] for the one file that is not text.
export const GF: [string, string | Uint8Array][] = [
  ['src/main.mjs', lines('#!/usr/bin/env node', "import { helper } from './lib.mjs';", "import './twin.mjs';", 'console.log(helper());')],
  ['src/lib.mjs', lines('export function helper() {', '  return inner();', '}', 'function inner() {', '  return 1;', '}', 'export function unusedBig() {', '  const x = 1;', '  return x;', '}', 'export const unusedSmall = 2;', 'export function testedOnly() {', '  return 3;', '}')],
  ['src/orphan.mjs', lines('export const nothing = 1;', 'export const alsoNothing = 2;')],
  ['src/named.mjs', lines('export const lonely = 1;')],
  ['src/twin.mjs', lines('export const unusedSmall = 5;')],
  ['test/lib.test.mjs', lines("import { testedOnly } from '../src/lib.mjs';", 'testedOnly();')],
  ['bench/cases/k.mjs', lines('export const kept = 1;')],
  ['README.md', lines('Run src/named.mjs by hand. See unusedBig.')],
  ['docs/logo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff])],
];

const CANNOT_SEE = [
  '## What the scan cannot see',
  '',
  '- Access by a computed name, such as `obj[name]` or `import(variable)`.',
  "- Files loaded by listing a folder, or by a framework's or tool's naming convention.",
  "- Imports through a path alias or a package name, when no other file uses any of the file's names.",
  '- Use by another project, a deployed config, or a command typed outside the repository.',
  '',
  '## What to do',
  '',
  "Delete what is listed above, and anything only it uses. Change nothing else: behaviour must stay the same and the existing tests must pass unchanged. If it is used in a way the scan cannot see, close this ticket without merging: it will not be filed again while the same names, or the same file, are unused. To stop a path being proposed, add it to the gardener's `keep` list.",
];

/** The body of GF's dead file `src/orphan.mjs`, with `count` code and markup files searched (7 in GF). */
export const orphanBody = (count = 7): string => [
  '## What to delete', '', '- `src/orphan.mjs` (2 lines)', '',
  '## Evidence', '', `Nothing imports it, it does not start with a \`#!\` line, no other tracked file names it, and no other file uses any of its names. Code and markup files searched, tests included: ${count}.`, '',
  ...CANNOT_SEE,
].join(LF);

/** The body of a names proposal: `names` as `[{ name, line }]`, `mentions` the lines of its Also named in list. */
export const namesBody = (path: string, names: readonly { name: string; line: number }[], count: number, mentions: readonly string[] = []): string => [
  '## What to delete', '', `In \`${path}\`:`, '', ...names.map((n) => `- \`${n.name}\` (line ${n.line})`), '',
  '## Evidence', '', `No tracked code or markup file uses these names outside a line that declares them. Code and markup files searched, tests included: ${count}.`, '',
  ...(mentions.length ? ['## Also named in', '', 'Update these in the same change:', '', ...mentions, ''] : []),
  ...CANNOT_SEE,
].join(LF);
