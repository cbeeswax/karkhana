import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAtlas,
  jobAtlas,
  refreshAtlas,
} from '../factory/lib/core.mts';
import type { Atlas } from '../factory/lib/core/context/index.mts';
import { compilePattern } from '../factory/lib/linear-match.mts';
import { HOSTILE_TAILS, assertLinear, growthMessage, hostileTails, linearGrowth } from './hostile-inputs.mts';
import type { Growth, MakeWork } from './hostile-inputs.mts';

test('hostileTails(100_000) is the HOSTILE_TAILS literal from before job 180, and the tails scale with size', () => {
  const cjk = Array.from({ length: 100_000 }, (_, i) => String.fromCharCode(0x4e00 + (i % 5000))).join('');
  const allBmp = Array.from({ length: 100_000 }, (_, i) => String.fromCharCode(0x80 + (i % 0xff80))).join('');
  const before = [`${' '.repeat(100_000)}x`, '('.repeat(100_000), 'a'.repeat(100_000), `${'a'.repeat(100_000)}!`,
    'é'.repeat(100_000), 'éü'.repeat(50_000), cjk, allBmp];
  assert.deepEqual(hostileTails(100_000), before);
  assert.deepEqual(HOSTILE_TAILS, before);
  assert.deepEqual(hostileTails(12_500).map((t) => t.length), [12_501, 12_500, 12_500, 12_501, 12_500, 12_500, 12_500, 12_500]);
});

// A scripted clock: each call to time returns the next value and logs it, so the decision logic runs without a clock.
// A value past the end reads as NaN, which Math.min gives for undefined too.
const scripted = (values: readonly number[], log: string[] = []): { log: string[]; time: () => number } => {
  let next = 0;
  return { log, time: () => { log.push('time'); return values[next++] ?? NaN; } };
};
const grow = (values: readonly number[]): Growth & { calls: number } => {
  const clock = scripted(values);
  return { ...linearGrowth(() => () => {}, { time: clock.time }), calls: clock.log.length };
};

test('linearGrowth passes at the first large run within limit * k times the floored small time', () => {
  assert.deepEqual(grow([2, 3, 4, 40]), { ok: true, k: 8, small: 2, big: 40, ratio: 20, attempts: 1, calls: 4 });
  assert.equal(grow([0.01, 0.01, 0.01, 20]).ok, true, 'the floor makes base 1');
  assert.equal(grow([1, 1, 1, 24]).ok, true, 'the bound is inclusive');
});

test('linearGrowth retries a miss up to five attempts, and stops at the second reading of k * k / 2 times base or more (#529)', () => {
  const attempt = [1, 1, 1, 30, 30, 30];
  const five = Array.from({ length: 5 }, () => attempt).flat();
  assert.deepEqual(grow(five), { ok: false, k: 8, small: 1, big: 30, ratio: 30, attempts: 5, calls: 30 });
  // Really quadratic work reads k * k / 2 or more every time: the second such reading ends it.
  for (const large of [32, 64]) {
    const bad = [1, 1, 1, large, large, large];
    const r = grow([...bad, ...bad, ...bad]);
    assert.deepEqual([r.ok, r.attempts, r.calls], [false, 2, 12], `large ${large}`);
  }
  const second = grow([...attempt, 1, 1, 1, 10]);
  assert.deepEqual([second.ok, second.attempts], [true, 2]);
});

test('linearGrowth: one reading inflated by a busy machine does not end the retries (#529)', () => {
  // The full suite runs test files in parallel, and a long measurement is interrupted more than a short one: on
  // Node 22.18 linear code read 43 and 46 times its small time once, then would have passed.
  const inflated = [1, 1, 1, 44, 46, 45];
  const afterOne = grow([...inflated, 1, 1, 1, 10]);
  assert.deepEqual([afterOne.ok, afterOne.attempts, afterOne.ratio], [true, 2, 10]);
  const miss = [1, 1, 1, 30, 30, 30];
  const between = grow([...inflated, ...miss, 1, 1, 1, 20]);
  assert.deepEqual([between.ok, between.attempts], [true, 3], 'a plain miss between does not count as a second reading');
  const twice = grow([...inflated, ...miss, ...inflated, 1, 1, 1, 10]);
  assert.deepEqual([twice.ok, twice.attempts], [false, 3], 'two such readings end it, wherever they fall');
});

test('linearGrowth builds both sizes per attempt, small first, and warms the small thunk up before timing', () => {
  const clock = scripted([1, 1, 1, 30, 30, 30, 1, 1, 1, 10]);
  const make = (size: number): (() => number) => {
    clock.log.push(`make ${size}`);
    return () => clock.log.push(`run ${size}`);
  };
  linearGrowth(make, { time: clock.time });
  const attempt = ['make 12500', 'make 100000', 'run 12500', 'time', 'time', 'time'];
  assert.deepEqual(clock.log, [...attempt, 'time', 'time', 'time', ...attempt, 'time']);
});

test('growthMessage names the case, both best times, the ratio and the limit', () => {
  assert.equal(growthMessage('p on tail 3', { small: 2, big: 60, ratio: 30, k: 8 }), 'p on tail 3: small 2 ms, large 60 ms, ratio 30, limit 24');
  assert.equal(growthMessage('p', { small: 2, big: 60, ratio: 30, k: 8, attempts: 5 }), 'p: small 2 ms, large 60 ms, ratio 30, limit 24, after 5 attempts');
  assert.equal(growthMessage('p', { small: 2, big: 160, ratio: 80, k: 8, attempts: 1 }), 'p: small 2 ms, large 160 ms, ratio 80, limit 24, after 1 attempt');
});

// Real-clock fixtures: deliberately quadratic work must fail the check, linear and constant work must pass it.
const QUADRATIC = { small: 3_500, big: 28_000 };
const nestedLoop = (s: string): number => {
  let same = 0;
  for (let i = 0; i < s.length; i++) for (let j = i; j < s.length; j++) if (s.charCodeAt(i) === s.charCodeAt(j)) same++;
  return same;
};

test('a quadratic native regex fails the growth check', () => {
  const r = linearGrowth((size) => { const s = 'a'.repeat(size); return () => /a*b/.test(s); }, QUADRATIC);
  assert.equal(r.ok, false, growthMessage('/a*b/', r));
});

test('a quadratic pure-JavaScript scan fails the growth check', () => {
  const r = linearGrowth((size) => { const s = 'a'.repeat(size); return () => nestedLoop(s); }, QUADRATIC);
  assert.equal(r.ok, false, growthMessage('nested loop', r));
});

test('the linear matcher passes the growth check', () => {
  const m = compilePattern('(a|aa|aaa|b)*c');
  const r = linearGrowth((size) => { const s = 'a'.repeat(size); return () => m.test(s); });
  assert.ok(r.ok, growthMessage('(a|aa|aaa|b)*c', r));
});

test('constant-time work passes the growth check', () => {
  const r = linearGrowth(() => () => {});
  assert.ok(r.ok, growthMessage('constant', r));
});

/** One source of a tracked tree: its path and its bytes. */
interface Source {
  path: string;
  bytes: Uint8Array;
}

/** A tracked tree as buildAtlas reads it: the paths and their sources. */
interface Tree {
  files: string[];
  sources: Source[];
}

test('repo atlas: buildAtlas runs in linear time on hostile sources (#319 AC14)', () => {
  const LF = String.fromCharCode(10);
  const source = (path: string, text: string): Source => ({ path, bytes: new TextEncoder().encode(text) });
  const atlasOf = (...sources: Source[]) => () => buildAtlas({ files: sources.map((s) => s.path), sources }, undefined);
  const lines = (n: number, line: (i: number) => string): string => Array.from({ length: n }, (_, i) => line(i)).join(LF);
  const exports = (size: number): Source => source('src/a.mjs', lines(Math.floor(size / 24), (i) => `export const a${i} = 1;`));
  const shapes: Record<string, MakeWork> = {
    '(1) one line of quote, dot, slash': (size) => atlasOf(source('src/a.mjs', "'./".repeat(Math.floor(size / 3)))),
    '(2) a block comment never closed': (size) => atlasOf(source('src/a.mjs', `/*${LF}${lines(Math.floor(size / 3), () => ' *')}`)),
    '(3) an export list never closed': (size) => atlasOf(source('src/a.mjs', `export {${LF}${lines(Math.floor(size / 3), () => 'a,')}`)),
    '(4) a caller of every name': (size) => {
      const a = exports(size);
      const names = Array.from({ length: Math.floor(size / 24) }, (_, i) => `a${i}`).join(' + ');
      return atlasOf(a, source('src/b.mjs', `import * as m from './a.mjs'; ${names};`));
    },
    '(5) one line of $': (size) => atlasOf(source('src/a.mjs', '$'.repeat(size))),
    '(6) export lists opened on every line': (size) => atlasOf(source('src/a.mjs', lines(Math.floor(size / 9), () => 'export {'))),
    '(7) one specifier repeated': (size) => atlasOf(exports(size), source('src/b.mjs', "import './a.mjs'; ".repeat(Math.floor(size / 18)))),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`buildAtlas: ${label}`, make);
});

test('repo atlas: refreshAtlas runs in linear time on hostile sources (#321 AC10)', () => {
  const LF = String.fromCharCode(10);
  const source = (path: string, text: string): Source => ({ path, bytes: new TextEncoder().encode(text) });
  const tree = (...sources: Source[]): Tree => ({ files: sources.map((s) => s.path), sources });
  /** Times only the refresh: `previous` is built from `before` first. */
  const refreshOf = (before: Tree, after: Tree, edit = (a: Atlas | null): Atlas | null => a) => {
    const previous = edit(buildAtlas(before, undefined).atlas);
    return () => refreshAtlas(previous, after, undefined);
  };
  const names = (size: number): string[] => Array.from({ length: Math.floor(size / 24) }, (_, i) => `a${i}`);
  const z = source('src/a.mjs', 'export const z = 1;');
  const shapes: Record<string, MakeWork> = {
    '(1) every name gained and used by one candidate': (size) => {
      const b = source('src/b.mjs', `import './a.mjs'; ${names(size).join(' + ')}`);
      const a = source('src/a.mjs', names(size).map((n) => `export const ${n} = 1;`).join(LF));
      return refreshOf(tree(z, b), tree(a, b));
    },
    '(2) one gained name and one long run': (size) => {
      const b = source('src/b.mjs', '$'.repeat(size));
      return refreshOf(tree(z, b), tree(source('src/a.mjs', `export const z = 1;${LF}export const y = 2;`), b));
    },
    '(3) one long scrub': (size) => {
      const a = tree(source('src/a.mjs', 'export const a = 1;'));
      const callers = Array.from({ length: Math.floor(size / 12) }, (_, i) => `src/c${String(i).padStart(8, '0')}.mjs`);
      return refreshOf(a, a, (atlas) => {
        const first = atlas?.entries[0]?.names?.[0];
        assert.ok(first, 'the atlas of src/a.mjs has its name a');
        first.callers = callers;
        return atlas;
      });
    },
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`refreshAtlas: ${label}`, make);
});

test('repo atlas delivery: jobAtlas runs in linear time (#322 AC10)', () => {
  const hash = (c: string): string => c.repeat(64);
  const entry = (path: string) => ({ path, sha256: hash('a'), bytes: 10, purpose: null, names: [{ name: 'x', line: 1, exported: true, callers: [] }] });
  const shapes: Record<string, MakeWork> = {
    '(1) many entries, every other one changed': (size) => {
      const paths = Array.from({ length: Math.floor(size / 50) }, (_, i) => `src/m${i}.mjs`);
      const stored = { version: 1, entries: paths.map(entry) };
      const current = paths.map((path, i) => ({ path, sha256: hash(i % 2 ? 'b' : 'a') }));
      return () => jobAtlas(stored, current);
    },
    '(2) one long path': (size) => {
      const path = 'src/' + 'a'.repeat(size) + '.mjs';
      const stored = { version: 1, entries: [entry(path)] };
      const current = [{ path, sha256: hash('a') }];
      return () => jobAtlas(stored, current);
    },
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`jobAtlas: ${label}`, make);
});
