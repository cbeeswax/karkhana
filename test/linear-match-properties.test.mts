// Property tests for the linear-time matcher (#530 part 4): patterns are generated, never listed, so the matcher is
// compared with V8 on shapes nobody thought to write down. linear-match.test.mts holds the fixed patterns and the caps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as linear from '../factory/lib/linear-match.mts';
import { randomIndex, seededRandom } from './seeded-random.mts';

type Matcher = typeof linear;

const SOURCE = new URL('../factory/lib/linear-match.mts', import.meta.url);
const ONE = ['a', 'b', 'x', ' ', '_', '0', 'é', '.', '\\d', '\\w', '\\s', '\\D', '\\W', '\\S', '\\.', '\\(', '\\t', '\\n', '\\r',
  '[ab]', '[^a]', '[a-c]', '[\\s_]', '[^\\w ]', '[\\d-]', '[.]', '[^\\n]'];
const ASSERTIONS = ['^', '$', '\\b', '\\B'];
const LOOKS = ['?=', '?!', '?<=', '?<!'];
const QUANTIFIERS = ['*', '+', '?', '{2}', '{0}', '{1,}', '{0,2}', '{1,3}', '{2,2}', '*?', '+?', '??', '{1,2}?'];
const TEXT = [...'ab x_0é.(\t\n\r-c '];
const RAW = [...'ab\\^$.|?*+()[]{}dwsbB,1-<=!: '];
const RAW_TEXT = [...'ab d1,-<=!: \\{}'];

/** A random pattern inside the subset, built from the grammar the matcher documents. */
function grammarPattern(random: () => number, depth: number): string {
  const pick = (xs: readonly string[]): string => xs[randomIndex(random, xs.length)] ?? 'a';
  const r = random();
  if (depth <= 0 || r < 0.35) return pick(ONE);
  if (r < 0.45) return pick(ASSERTIONS);
  if (r < 0.52) return `(${pick(LOOKS)}${pick(ONE)})`;
  if (r < 0.70) return `${grammarPattern(random, depth - 1)}${grammarPattern(random, depth - 1)}`;
  if (r < 0.80) return `(${random() < 0.5 ? '?:' : ''}${grammarPattern(random, depth - 1)}|${random() < 0.2 ? '' : grammarPattern(random, depth - 1)})`;
  if (r < 0.95) return `(?:${grammarPattern(random, depth - 1)})${pick(QUANTIFIERS)}`;
  return `(${grammarPattern(random, depth - 1)})`;
}

const randomText = (random: () => number, from: readonly string[], max: number): string =>
  Array.from({ length: randomIndex(random, max) }, () => from[randomIndex(random, from.length)] ?? '').join('');

/**
 * The first way `matcher` breaks a property, or null when every property holds. The properties, for every pattern:
 * compilePattern returns or throws PatternError and nothing else; an accepted pattern answers as new RegExp does on
 * every text; and the step count is exact (the pattern compiles at maxSteps = steps and is refused one below).
 */
function firstBreak(matcher: Matcher, seed: number, grammarRuns: number, rawRuns: number): string | null {
  const random = seededRandom(seed);
  const check = (pattern: string, from: readonly string[], texts: number): string | null => {
    let mine;
    try {
      mine = matcher.compilePattern(pattern);
    } catch (err) {
      return err instanceof matcher.PatternError ? null : `${JSON.stringify(pattern)} threw ${String(err)}`;
    }
    const native = new RegExp(pattern);
    for (let k = 0; k < texts; k++) {
      const text = randomText(random, from, 9);
      if (mine.test(text) !== native.test(text)) return `${JSON.stringify(pattern)} on ${JSON.stringify(text)}: V8 says ${native.test(text)}`;
    }
    try {
      if (matcher.compilePattern(pattern, { maxSteps: mine.steps }).steps !== mine.steps) return `${JSON.stringify(pattern)}: steps changed with the cap`;
    } catch {
      return `${JSON.stringify(pattern)}: refused at its own step count ${mine.steps}`;
    }
    try {
      matcher.compilePattern(pattern, { maxSteps: mine.steps - 1 });
      return `${JSON.stringify(pattern)}: compiled one step below its step count ${mine.steps}`;
    } catch (err) {
      if (!(err instanceof matcher.PatternError)) return `${JSON.stringify(pattern)} threw ${String(err)}`;
    }
    return null;
  };
  for (let k = 0; k < grammarRuns; k++) {
    const broken = check(grammarPattern(random, 4), TEXT, 25);
    if (broken) return broken;
  }
  for (let k = 0; k < rawRuns; k++) {
    const broken = check(randomText(random, RAW, 9) || 'a', RAW_TEXT, 12);
    if (broken) return broken;
  }
  return null;
}

test('generated patterns: the matcher answers as V8 does, throws only PatternError, and counts its steps exactly', () => {
  for (const seed of [1, 7, 99]) assert.equal(firstBreak(linear, seed, 1500, 6000), null, `seed ${seed}`);
});

test('the generator reaches every construct of the subset and both outcomes', () => {
  const random = seededRandom(1);
  const patterns = Array.from({ length: 1500 }, () => grammarPattern(random, 4));
  for (const part of [...ONE, ...ASSERTIONS, ...LOOKS.map((l) => `(${l}`), ...QUANTIFIERS, '|', '(?:', '|)']) {
    assert.ok(patterns.some((p) => p.includes(part)), `no generated pattern holds ${part}`);
  }
  const raw = Array.from({ length: 6000 }, () => randomText(random, RAW, 9) || 'a');
  const accepted = raw.filter((p) => { try { linear.compilePattern(p); return true; } catch { return false; } }).length;
  assert.ok(accepted > 500 && raw.length - accepted > 500, `${accepted} of ${raw.length} raw patterns accepted`);
});

// Each entry breaks one rule of the matcher. The properties must notice every one: a property that passes on a broken
// matcher proves nothing.
const MUTANTS: [string, string, string][] = [
  ['a negative lookaround reads as a positive one', '!== (m.b[pc] === 1)', '!== (m.b[pc] === 2)'],
  ['a lookbehind looks ahead', 'const c = at(m.a[pc] === 1 ? pos - 1 : pos);', 'const c = at(pos);'],
  ['$ holds one character early', "k === '$' ? pos === n", "k === '$' ? pos === n - 1"],
  ['a word boundary is read one place to the right', '(isWord(pos - 1) !== isWord(pos))', '(isWord(pos) !== isWord(pos + 1))'],
  ['+ allows zero repeats', "[c === '+' ? 1 : 0, c === '?' ? 1 : Infinity]", "[0, c === '?' ? 1 : Infinity]"],
  ['{m,n} allows one repeat too many', 'Array.from({ length: node.max - node.min }', 'Array.from({ length: node.max - node.min + 1 }'],
  ['a match must start at the first character', 'if (nextLen >= 0) nextLen = add(next, nextLen, 0, pos + 1);', ''],
  ['marks are never cleared between positions', '    generation++;\n', ''],
  ['an unbounded repeat is sized one step short', 'max === Infinity ? b + 2', 'max === Infinity ? b + 1'],
  ['an alternation is sized without its jumps', '2 * (branches.length - 1))', '0)'],
];

const isMatcher = (value: unknown): value is Matcher =>
  typeof value === 'object' && value !== null && 'compilePattern' in value && 'PatternError' in value;

test('the properties catch every planted break in the matcher', async () => {
  const source = readFileSync(SOURCE, 'utf8').replaceAll('\r\n', '\n');
  const dir = mkdtempSync(join(tmpdir(), 'linear-mutants-'));
  try {
    for (const [index, [name, from, to]] of MUTANTS.entries()) {
      assert.equal(source.split(from).length, 2, `the text to break for "${name}" must appear exactly once`);
      const file = join(dir, `mutant-${index}.mts`);
      writeFileSync(file, source.replace(from, () => to));
      const mutant: unknown = await import(pathToFileURL(file).href);
      assert.ok(isMatcher(mutant), name);
      assert.notEqual(firstBreak(mutant, 1, 1500, 6000), null, `not caught: ${name}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
