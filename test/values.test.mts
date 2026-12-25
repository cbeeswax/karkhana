// Reading values the factory did not make (factory/lib/core/values.mts), and the host adapters that read them (#521).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  azurePullView,
  azureText,
  gitlabPullView,
} from '../factory/lib/core.mts';
import { ascendingUnique, at, byCodeUnit, countable, dig, filled, isCount, isWhole, lookup, oneLineText, own, ownField, readTime, readable, stringList, timeOf, under, wholeIn } from '../factory/lib/core/values.mts';

test('wholeIn and isWhole: whole numbers only, and wholeIn keeps both ends', () => {
  for (const v of [1, 720, 5]) assert.equal(wholeIn(v, 1, 720), true, String(v));
  for (const v of [0, 721, 1.5, '5', null, undefined, NaN, Infinity, [5], true]) assert.equal(wholeIn(v, 1, 720), false, String(v));
  for (const v of [0, -3, 2 ** 40]) assert.equal(isWhole(v), true, String(v));
  for (const v of [0.5, '1', null, undefined, NaN, Infinity, {}, [1]]) assert.equal(isWhole(v), false, String(v));
});

test('dig: the value at a path, undefined as soon as a step is not a plain object', () => {
  const e = { configuration: { type: { displayName: 'Build' }, isBlocking: true }, list: [{ a: 1 }] };
  assert.equal(dig(e, 'configuration', 'type', 'displayName'), 'Build');
  assert.equal(dig(e, 'configuration', 'isBlocking'), true);
  assert.equal(dig(e), e);
  for (const path of [['missing'], ['configuration', 'type', 'displayName', 'length'], ['list', '0'], ['configuration', 'missing', 'x']]) assert.equal(dig(e, ...path), undefined, path.join('.'));
  for (const v of [null, undefined, 'text', 7, [1]]) assert.equal(dig(v, 'length'), undefined, String(v));
});

test('lookup: a table\'s own entry for a string key, and nothing for any other key', () => {
  const table = { opened: 'OPEN', closed: 'CLOSED' };
  assert.equal(lookup(table, 'opened'), 'OPEN');
  for (const key of ['missing', 'toString', 'constructor', '__proto__', 'hasOwnProperty', ['opened'], 0, null, undefined, {}]) assert.equal(lookup(table, key), undefined, String(key));
});

test('a name every object inherits is never read as a table entry: HTML entities and host states', () => {
  // Before #521 these tables were read with table[key], so `constructor` and `toString` found Object's own members.
  assert.equal(azureText('<p>a &amp; b &constructor; &lt;</p>'), 'a & b &constructor; <');
  assert.equal(azureText('<p>&toString; &valueOf; &nbsp;x</p>'), '&toString; &valueOf;  x');
  for (const state of ['toString', 'constructor', 'hasOwnProperty', ['opened'], 5, null]) {
    assert.equal(gitlabPullView({ state, detailed_merge_status: 'mergeable' })?.state, '', `gitlab ${String(state)}`);
    assert.equal(azurePullView({ status: state, mergeStatus: 'succeeded' }, [])?.state, '', `azure ${String(state)}`);
  }
  assert.equal(gitlabPullView({ state: 'opened' })?.state, 'OPEN');
  assert.equal(azurePullView({ status: 'active' }, [])?.state, 'OPEN');
  assert.equal(gitlabPullView({ state: 'opened', detailed_merge_status: 'constructor' })?.reviewDecision, '');
});

test('own: an entry is made once, under any name, and never reaches what every object inherits', () => {
  const buckets: Record<string, { n: number }> = {};
  let made = 0;
  const init = () => { made++; return { n: 0 }; };
  own(buckets, 'build', init).n += 2;
  own(buckets, 'build', init).n += 3;
  assert.deepEqual([buckets.build, made], [{ n: 5 }, 1]);
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const entry = own(buckets, key, init);
    assert.deepEqual(entry, { n: 0 }, key);
    assert.equal(Object.hasOwn(buckets, key), true, key);
    assert.equal(own(buckets, key, init), entry, `${key} is found again`);
  }
  assert.equal(Object.getPrototypeOf(buckets), Object.prototype, '__proto__ is a key here, not the prototype');
  assert.deepEqual(Object.keys(buckets), ['build', 'constructor', 'toString', '__proto__', 'hasOwnProperty'], 'entries are enumerable, in the order made');
});

test('the small readers: counts, caps, lists, times and places', () => {
  assert.deepEqual([readable(1, 3), readable(1.5, 3), readable('1', 3), readable(1, null)], [true, false, false, false]);
  assert.deepEqual([under(2, 3), under(3, 3), under('2', 3), under(2, undefined), under(2, 2.5)], [true, false, false, false, false]);
  assert.deepEqual([1, 0, -1, 1.5, '1', null, 2 ** 53].map(countable), [true, false, false, false, false, false, false]);
  assert.deepEqual([0, 1, -1, 0.5, '0', undefined].map(isCount), [true, true, false, false, false, false]);
  assert.deepEqual(['x', '', 0, null, ['x']].map(filled), [true, false, false, false, false]);
  assert.deepEqual(stringList(['a', '', 3, null, 'b', ['c']]), ['a', 'b']);
  for (const v of [null, undefined, 'a', { 0: 'a' }, 7]) assert.deepEqual(stringList(v), [], String(v));
  assert.equal(timeOf('2026-12-21T00:00:00Z'), Date.UTC(2026, 11, 21));
  for (const v of ['not a time', 1766275200000, null, undefined, {}]) assert.ok(Number.isNaN(timeOf(v)), String(v));
  assert.deepEqual(at('a/b.mjs', 0), { path: 'a/b.mjs', line: 1 });
  assert.deepEqual(['b', 'a', 'B', 'ä', 'a'].sort(byCodeUnit), ['B', 'a', 'a', 'b', 'ä']);
});

test('readTime, ascendingUnique and ownField: a recorded time, a sorted set of numbers, an own entry (#545)', () => {
  assert.equal(readTime('2026-12-21T00:00:00Z'), Date.UTC(2026, 11, 21));
  for (const v of ['not a time', 1766275200000, ['2026-12-21'], null, undefined, {}]) assert.equal(readTime(v), null, String(v));
  assert.deepEqual(ascendingUnique([3, 1, 3, 10, 2, 1]), [1, 2, 3, 10], 'compared as numbers: 10 comes after 3');
  assert.deepEqual(ascendingUnique([]), []);
  const holder = { reviewer: { a: 1 } };
  assert.deepEqual(ownField(holder, 'reviewer'), { a: 1 });
  for (const key of ['toString', 'constructor', '__proto__', 'missing']) assert.equal(ownField(holder, key), undefined, key);
  for (const h of [null, undefined, 'reviewer', ['reviewer'], 7]) assert.equal(ownField(h, '0'), undefined, String(h));
});

test('oneLineText: a string from a host that fits on one line, up to a length, or null (#684)', () => {
  assert.equal(oneLineText('src/a b.ts', 300), 'src/a b.ts');
  assert.equal(oneLineText('x'.repeat(300), 300), 'x'.repeat(300));
  for (const odd of ['x'.repeat(301), '', 'a\nb', 'a\u2028b', 'a\u0085b', 'a`b', 'a\u007fb', 7, null, ['a']]) assert.equal(oneLineText(odd, 300), null, JSON.stringify(odd));
});
