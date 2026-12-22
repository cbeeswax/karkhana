// Tests of factory/lib/core/base.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LINE_BREAKERS,
  hostChoice,
  sampled,
} from '../factory/lib/core.mts';


test('sampling is stable and close to the rate', () => {
  assert.equal(sampled('job-1', 0), false);
  assert.equal(sampled('job-1', 0.5), sampled('job-1', 0.5));
  const hits = Array.from({ length: 1000 }, (_, i) => sampled(`job-${i}`, 0.1)).filter(Boolean).length;
  assert.ok(hits > 60 && hits < 140, `sampled ${hits} of 1000`);
});

test('hostChoice shows a type that holds a line breaker on one line (#129 AC4)', () => {
  const separator = `git${String.fromCharCode(0x2028)}hub`;
  assert.deepEqual(hostChoice({ tracker: { type: separator } }).problems, ['tracker.type must be one of: github, fake, jira, gitlab, azure (it is "git hub").']);
  const feed = `git${String.fromCharCode(10)}hub`;
  const [problem] = hostChoice({ tracker: { type: feed } }).problems;
  assert.ok(problem !== undefined);
  assert.ok(problem.includes(`git${String.fromCharCode(92)}nhub`), problem);
  assert.equal(problem.search(LINE_BREAKERS), -1, problem);
});
