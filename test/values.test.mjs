// Reading values the factory did not make (factory/lib/core/values.mts), and the host adapters that read them (#521).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  azurePullView,
  azureText,
  gitlabPullView,
} from '../factory/lib/core.mjs';
import { dig, isWhole, lookup, wholeIn } from '../factory/lib/core/values.mts';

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
    assert.equal(gitlabPullView({ state, detailed_merge_status: 'mergeable' }).state, '', `gitlab ${String(state)}`);
    assert.equal(azurePullView({ status: state, mergeStatus: 'succeeded' }, []).state, '', `azure ${String(state)}`);
  }
  assert.equal(gitlabPullView({ state: 'opened' }).state, 'OPEN');
  assert.equal(azurePullView({ status: 'active' }, []).state, 'OPEN');
  assert.equal(gitlabPullView({ state: 'opened', detailed_merge_status: 'constructor' }).reviewDecision, '');
});
