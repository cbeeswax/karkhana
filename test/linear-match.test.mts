import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as linear from '../factory/lib/linear-match.mts';
import type { PatternLimits } from '../factory/lib/linear-match.mts';
import { CAP_SHAPES, CATASTROPHIC, CLASS_SHAPE, HOSTILE_TAILS, assertLinear, hostileTails } from './hostile-inputs.mts';
import { randomIndex, seededRandom } from './seeded-random.mts';

const { MAX_STEPS, MAX_PATTERN_LENGTH, PatternError, compilePattern } = linear;

test('linear-match has no imports and exports the caps, PatternError and compilePattern', () => {
  const source = readFileSync(new URL('../factory/lib/linear-match.mts', import.meta.url), 'utf8');
  assert.ok(!/^\s*import\b/m.test(source));
  assert.deepEqual(Object.keys(linear).sort(), ['MAX_PATTERN_LENGTH', 'MAX_STEPS', 'PatternError', 'compilePattern']);
  assert.equal(MAX_STEPS, 64);
  assert.equal(MAX_PATTERN_LENGTH, 500);
  const err = new PatternError('x');
  assert.ok(err instanceof Error);
  assert.equal(err.name, 'PatternError');
  const m = compilePattern('a');
  assert.equal(typeof m.test, 'function');
  assert.equal(m.steps, 2);
  assert.equal(compilePattern('#[0-9a-fA-F]{3,8}\\b').steps, 16);
});

const PATTERNS = ['(a+)+$', '(a|a)*$', '(\\s*)*x', '.*x', '(a|aa|aaa|b)*c', '#[0-9a-fA-F]{3,8}\\b', '(?<![\\w.$])fF\\(', '^a', 'a$',
  '^$x|b', '\\bab\\b', '\\Bb', 'b\\B', '\\b', '(?=a)a', '(?!a).', '(?<=a)b', '(?<!a)b', '(?<!.)a', '(?<=[^a])x', 'ab|cd|x', 'a{2}b?',
  'a{2,}b', 'a{1,3}?b', '[^ab]+x', 'x?y*f', '(?:ab)+c', 'a.?b', '.\\r', '[\\s]x', '\\S\\d', '\\W_', '\\.\\(\\)', '\\t|\\n', 'é.',
  '[a-c]{2}', '(?:)a', '(a*)*b'];

test('the matcher agrees with new RegExp on 3,000 random strings per pattern', () => {
  assert.equal(PATTERNS.length, 38);
  const alphabet = 'ab #x(.)fF0_\r\n é\t';
  const random = seededRandom(1);
  const strings = new Set<string>();
  for (const p of PATTERNS) {
    const [mine, native] = [compilePattern(p), new RegExp(p)];
    for (let k = 0; k < 3000; k++) {
      const s = Array.from({ length: randomIndex(random, 13) }, () => alphabet[randomIndex(random, alphabet.length)]).join('');
      strings.add(s);
      assert.equal(mine.test(s), native.test(s), `${p} on ${JSON.stringify(s)}`);
    }
  }
  assert.ok(strings.size > 60_000, `only ${strings.size} distinct strings were drawn`);
});

test('every one-character atom classifies all 65,536 code units as V8 does', () => {
  const atoms = new Set(['\\w', '[^￿]', '[!-é]']);
  for (const p of [...PATTERNS, CLASS_SHAPE]) for (const [atom] of p.matchAll(/\[\^?(?:\\.|[^\]\\])+\]|\\[^bB]|[^\\()|?*+{}^$[\]\d,]/g)) atoms.add(atom);
  assert.ok(atoms.size >= 60, `${atoms.size} atoms`);
  for (const atom of atoms) {
    const [mine, native] = [compilePattern(atom), new RegExp(`^${atom}$`)];
    for (let u = 0; u <= 0xffff; u++) {
      const c = String.fromCharCode(u);
      if (mine.test(c) !== native.test(c)) assert.fail(`${atom} on code unit ${u.toString(16)}`);
    }
  }
});

test('hand-picked cases equal new RegExp', () => {
  const cases: [string, string, boolean][] = [['(?<!a)b', 'b', true], ['(?<=a)b', 'b', false], ['\\bab\\b', 'ab', true], ['\\bab\\b', ' ab ', true],
    ['\\bab\\b', 'xab', false], ['.', '\n', false], ['.', '\r', false], ['.', ' ', false], ['.', ' ', false],
    ['.', '\t', true], ['a.b', 'a😀b', false]];
  for (const [p, s, expected] of cases) {
    assert.equal(new RegExp(p).test(s), expected, `native ${p}`);
    assert.equal(compilePattern(p).test(s), expected, `${p} on ${JSON.stringify(s)}`);
  }
});

const refusal = (p: string, opts?: PatternLimits): string => {
  try {
    compilePattern(p, opts);
  } catch (err) {
    assert.ok(err instanceof PatternError, `${p}: ${err}`);
    return err.message;
  }
  return assert.fail(`${p} compiled`);
};

test('patterns outside the subset throw PatternError naming where', () => {
  const refused = ['\\1', '(a)\\1', '\\k<x>', '\\x41', '\\u0041', '\\cA', '\\0', '\\p{L}', '\\q', '\\', 'a**', 'a{2}{3}', '(?<n>a)',
    '[]', '[^]', '[a[b]', '[\\b]', 'a{,3}', 'a{3,2}', '{', '}', ']', '(?=ab)', '(?=a)*', '\\b+', '^*', '(', ')', 'a|*', '[z-a]'];
  for (const p of refused) {
    const message = refusal(p);
    if (p === '[z-a]') assert.match(message, /^not a valid JavaScript regular expression/);
    else assert.match(message, / at index \d+$/, p);
  }
  assert.match(refusal('(a)\\1'), / at index 3$/);
  assert.equal(refusal('a'.repeat(501)), 'pattern is 501 characters long; at most 500');
  assert.equal(refusal('.{63}y'), 'pattern needs more than 64 steps');
  assert.equal(compilePattern(`[${'a'.repeat(498)}]`).steps, 2);
  assert.ok(refusal('('.repeat(100_000)));
});

// A repeat count of 1,000 is refused as a malformed quantifier, so 999 is the largest that reaches the step limit.
const REPEATS = { small: 125, big: 999 };
const atRepeat = (template: string) => (r: number | string): string => template.replaceAll('R', String(r));

test('two-level nested repeats are refused at the step limit, in time linear in the repeat count', () => {
  for (const template of ['(?:a{R}){R}', '(?:(?:){R}a){R}']) {
    const pattern = atRepeat(template);
    for (const r of [REPEATS.small, REPEATS.big]) assert.equal(refusal(pattern(r)), 'pattern needs more than 64 steps', pattern(r));
    assertLinear(template, (r) => () => refusal(pattern(r)), REPEATS);
  }
});

test('nested empty repeats are sized by arithmetic, never walked', () => {
  // Walked, this pattern's work would grow as r to the fourth power. That still finishes at r = 80, so a regression
  // fails the growth check there before the compile at 999 could hang.
  const pattern = atRepeat('(?:(?:(?:(?:){R}){R}){R}){R}x');
  for (const r of [10, 80]) assert.equal(compilePattern(pattern(r)).steps, 2, pattern(r));
  assertLinear(pattern('R'), (r) => () => compilePattern(pattern(r)), { small: 10, big: 80 });
  const m = compilePattern(pattern(999));
  assert.equal(m.steps, 2);
  assert.deepEqual([m.test('x'), m.test('')], [true, false]);
});

test('the step count is exact at the cap', () => {
  for (const p of CAP_SHAPES) assert.equal(compilePattern(p).steps, p === '(?:.*){20}y' ? 62 : 64, p);
  assert.equal(CLASS_SHAPE.length, 252);
  assert.ok(CLASS_SHAPE.startsWith('[^!][^"][^#]') && CLASS_SHAPE.endsWith('[^\\]][^^]y'));
  for (const p of ['.{63}y', '.{0,32}y', '(?:.*){21}y']) assert.equal(refusal(p), 'pattern needs more than 64 steps', p);
  assert.equal(compilePattern('.{63}y', { maxSteps: 65 }).steps, 65);
});

test('catastrophic patterns and cap shapes test every hostile tail in linear time', () => {
  const tails: Record<number, string[]> = { 12_500: hostileTails(12_500), 100_000: HOSTILE_TAILS };
  for (const p of [...CATASTROPHIC, ...CAP_SHAPES]) {
    const m = compilePattern(p);
    for (let k = 0; k < HOSTILE_TAILS.length; k++) assertLinear(`${p} on tail ${k}`, (size) => {
      const tail = tails[size]?.[k];
      assert.equal(typeof tail, 'string', `tail ${k} at size ${size}`);
      return () => m.test(tail);
    });
  }
});
