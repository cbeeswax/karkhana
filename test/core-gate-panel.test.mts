// Tests of the review panel decision, in factory/lib/core/gate/panel.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  afterReviews,
  decidePanel,
} from '../factory/lib/core.mts';
import {
  cfg,
  panel,
  passed,
  reopened,
  resolved,
  udiff,
} from './core-shared.mts';
import { dig } from '../factory/lib/core/values.mts';
import type { PanelDecision } from '../factory/lib/core/gate/index.mts';

test('panel: a resolution inside the conflict blocks gets the conflict-only reviewer, anything beyond brings the full panel back', () => {
  assert.deepEqual(panel(), { reviewers: ['code'], rule: 'conflict-only', reason: 'only the base conflict was resolved', beyond: [] });
  const outside = panel({ resolution: resolved({ diff: udiff('a.txt', '@@ -2,5 +2 @@', '@@ -8 +4 @@') }) });
  assert.deepEqual([outside.rule, outside.reviewers, outside.beyond, outside.reason], ['full', ['code', 'qa'], ['a.txt:8'], 'the resolution changes lines outside the conflict']);
  const other = panel({ resolution: resolved({ files: ['a.txt', 'c.txt'], diff: `${udiff('a.txt', '@@ -2,5 +2 @@')}\n${udiff('c.txt', '@@ -1 +1 @@')}` }) });
  assert.deepEqual([other.rule, other.beyond], ['full', ['c.txt']]);
  assert.deepEqual(panel({ resolution: resolved({ files: ['a.txt', 'gone.txt'] }) }).beyond, ['gone.txt'], 'a deleted file shows only in the file list');
  assert.deepEqual(panel({ resolution: resolved({ files: ['a.txt'], diff: '' }) }).beyond, ['a.txt'], 'a conflicted file with blocks but no hunks was deleted or changed mode');
  const plain = { 'a.txt': 'one\ntwo\n' };
  assert.equal(panel({ resolution: resolved({ texts: plain, wholeFile: ['a.txt'] }) }).rule, 'conflict-only', 'a binary or modify/delete file git reported is all conflict');
  assert.deepEqual(panel({ resolution: resolved({ texts: plain }) }).beyond, ['a.txt'], 'a conflicted file without markers that git did not report as binary or modify/delete');
  const unread = 'the resolution could not be read';
  assert.deepEqual([panel({ resolution: resolved({ texts: {} }) }).rule, panel({ resolution: resolved({ texts: {} }) }).reason], ['full', unread], 'a conflicted file whose text could not be read');
  assert.equal(panel({ resolution: resolved({ texts: {}, wholeFile: ['a.txt'] }) }).reason, unread, 'even one git reported as binary or modify/delete');
  const checks = { ...reopened, rule: 'base-checks' };
  assert.equal(panel({ reopened: checks, resolution: { conflicted: [], files: [], diff: '', texts: {} } }).rule, 'conflict-only', 'a base-checks round that changed nothing');
  const fix = panel({ reopened: checks, resolution: { conflicted: [], files: ['b.txt'], diff: udiff('b.txt', '@@ -1 +1 @@'), texts: {} } });
  assert.deepEqual([fix.rule, fix.beyond], ['full', ['b.txt']]);
  const insertion = (after: number): PanelDecision => panel({ resolution: resolved({ diff: udiff('a.txt', `@@ -${after},0 +3 @@`) }) });
  for (const after of [2, 3, 5]) assert.equal(insertion(after).rule, 'conflict-only', `an insertion after line ${after}, between the markers`);
  assert.deepEqual([insertion(1).rule, insertion(1).beyond], ['full', ['a.txt:1']], 'an insertion just before the opening marker');
  assert.deepEqual([insertion(6).rule, insertion(6).beyond], ['full', ['a.txt:6']], 'an insertion just after the closing marker');
  assert.deepEqual(insertion(7).beyond, ['a.txt:7']);
  assert.deepEqual(insertion(0).beyond, ['a.txt:0'], 'an insertion at the top of the file');
  assert.deepEqual(panel({ resolution: resolved({ diff: udiff('a.txt', '@@ -5,3 +5 @@') }) }).beyond, ['a.txt:5'], 'a hunk that straddles the block end');
  const many = Array.from({ length: 30 }, (_, i) => `f${i}.txt`);
  assert.equal(panel({ resolution: resolved({ files: ['a.txt', ...many] }) }).beyond.length, 20);
});

test('afterReviews: a round reads its own panel', () => {
  const reviewers = [{ name: 'code' }, { name: 'qa' }];
  const panels = { 2: { reviewers: ['code'], rule: 'conflict-only' } };
  const v = (verdict: string): { verdict: string } => ({ verdict });
  assert.deepEqual(dig(afterReviews({ round: 2, reviewers, panels, verdicts: { 2: {} } }, cfg), 'pending'), ['code']);
  assert.equal(dig(afterReviews({ round: 2, reviewers, panels, verdicts: { 2: { code: v('pass') } } }, cfg), 'stage'), 'approve');
  const failed = afterReviews({ round: 2, reviewers, panels, verdicts: { 2: { code: v('fail') } } }, cfg);
  assert.deepEqual([dig(failed, 'stage'), dig(failed, 'round'), dig(failed, 'failed')], ['build', 3, ['code']]);
  const next = decidePanel({ reopened: { ...reopened, round: 2 }, previous: {}, resolution: resolved() }, { round: 3, reviewers }, cfg);
  assert.deepEqual([next.rule, next.reviewers], ['full', ['code', 'qa']], 'the round after a failed conflict-only review gets the full panel');
});

test('panel: a reopened round whose reviewer was added at the gate gets the full panel', () => {
  const job = { round: 2, reviewers: [{ name: 'code' }, { name: 'qa' }, { name: 'security' }] };
  const d = decidePanel({ reopened, previous: passed, resolution: resolved() }, job, cfg);
  assert.deepEqual([d.rule, d.reviewers], ['full', ['code', 'qa', 'security']]);
  assert.match(d.reason, /security/);
});
