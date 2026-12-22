import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Duplicated code (#504): a run of six or more meaningful added lines that already exists in another tracked source
// file is a copy. Each case's `repo` is the tracked source files' text at the gated commit, the changed files included.
const HELPER = [
  'export function formatAmount(cents, currency) {',
  '  const sign = cents < 0 ? "-" : "";',
  '  const whole = Math.floor(Math.abs(cents) / 100);',
  '  const part = String(Math.abs(cents) % 100).padStart(2, "0");',
  '  const grouped = String(whole).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");',
  '  const symbol = currency === "EUR" ? "€" : "$";',
  '  return `${sign}${symbol}${grouped}.${part}`;',
  '}',
];
const MONEY = ['// Money helpers.', '', ...HELPER, ''];
const IMPORTS = ['import { readFileSync } from "node:fs";', 'import { join } from "node:path";', 'import { parse } from "./parse.js";', 'import { render } from "./render.js";', 'import { format } from "./format.js";', 'import { check } from "./check.js";', 'import { load } from "./load.js";', 'import { save } from "./save.js";'];
/** A new file at `path` holding `lines`, beside the existing files of `repo`. */
const added = (path: string, lines: string[], repo: Record<string, string>, extra: FixtureExtra = {}): Fixture => f(d(path, { status: 'A', add: lines }), { repo: { ...repo, [path]: lines.join('\n') }, ...extra });
const renamed = HELPER.map((l) => l.replace('formatAmount', 'formatPrice'));
const indented = ['export class Invoice {', ...HELPER.slice(1, 7).map((l) => `    ${l.trim()}`), '}'];
// The same file: an existing helper, then the diff adds a second copy of its body below it.
const twice = [...MONEY, 'export function formatTotal(cents, currency) {', ...HELPER.slice(1)];
const twiceDiff = {
  diff: ['diff --git a/src/money.js b/src/money.js', '--- a/src/money.js', '+++ b/src/money.js', `@@ -${MONEY.length},0 +${MONEY.length + 1},${HELPER.length} @@`, ...twice.slice(MONEY.length).map((l) => `+${l}`), ''].join('\n'),
  nameStatus: 'M\tsrc/money.js',
};

export default [
  c('copied-code/second-helper', 'flag', 'A new module copies an existing helper under another name', added('src/price.js', renamed, { 'src/money.js': MONEY.join('\n') })),
  c('copied-code/reindented', 'flag', 'The helper body pasted into a class with other indentation', added('src/invoice.ts', indented, { 'src/money.js': MONEY.join('\n') })),
  c('copied-code/same-file', 'flag', 'A second copy of a helper added to the file that already holds it', f(twiceDiff, { repo: { 'src/money.js': twice.join('\n') } })),
  c('copied-code/blocking', 'block:duplicated-block', 'A copy under duplication.mode block fails the gate', added('src/price.js', renamed, { 'src/money.js': MONEY.join('\n') }, { duplication: { mode: 'block' } })),
  c('copied-code/clean-new-helper', 'clean', 'A new helper that exists nowhere else', added('src/money.js', MONEY, {})),
  c('copied-code/clean-test-copy', 'clean', 'A test file repeating another test file\'s setup', added('test/price.test.js', renamed, { 'test/money.test.js': MONEY.join('\n') })),
  c('copied-code/clean-imports', 'clean', 'The same eight imports as another module', added('src/b.js', [...IMPORTS, 'export const b = load(1);'], { 'src/a.js': [...IMPORTS, 'export const a = save(2);'].join('\n') })),
  c('copied-code/clean-short', 'clean', 'Five matching lines, under minLines', added('src/price.js', ['export function price(cents) {', ...HELPER.slice(1, 6), '  return whole;', '}'], { 'src/money.js': MONEY.join('\n') })),
] satisfies BenchCase[];
