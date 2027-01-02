// End-to-end tests of the job program: size estimates, the growth of merged jobs and the size budget, in factory/cli/job/spec.mts, approve.mts and status.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_CONFIG,
  growthRules,
  growthStats,
  matchesAny,
  mergeConfig,
  repoSizeFrom,
} from '../factory/lib/core.mts';
import { FX_SPEC } from './context-pack-fixtures.mts';
import { dig } from '../factory/lib/core/values.mts';
import { repeatGrill } from './job-fixtures.mts';
import {
  editJob,
  jobText,
  list,
  makeHost,
  makeRepo,
  packJob,
  passAllReviews,
  present,
  specDone,
  spendJob,
  str,
  toApprove,
  toBuild,
} from './job-harness.mts';
import type { CommandResult, Rec, Repo } from './job-harness.mts';

const outLines = (res: CommandResult) => res.out.split(/\r?\n/);
const sizedSpec = (added: number | string) => `${FX_SPEC.replace(/\n*$/, '\n')}\n## Size estimate\n- Added: ${added}\n- Removed: 3\n`;
// The line `status <id>` prints directly after its time: line.
function afterTime(r: Repo, id: string) {
  const res = r.job('status', id);
  assert.equal(res.code, 0, res.out);
  const lines = outLines(res);
  const at = lines.findIndex((l) => l.startsWith('time:'));
  assert.ok(at > 0, res.out);
  return lines[at + 1];
}

test('spec-done stores the size estimate, or null and why, on the line after its first; a refusal keeps the last one (#110 AC16)', () => {
  const r = makeRepo();
  try {
    const x = packJob(r, 'Unsized');
    const outX = r.job('spec-done', x);
    assert.equal(outX.code, 0, outX.out);
    assert.deepEqual(outLines(outX).slice(0, 2), ['Spec written. It goes to the spec check next.', 'No size estimate read: no ## Size estimate section.']);
    assert.equal(r.state(x).estimate, null);

    const y = packJob(r, 'Sized', sizedSpec(12));
    const outY = r.job('spec-done', y);
    assert.equal(outY.code, 0, outY.out);
    assert.deepEqual(outLines(outY).slice(0, 2), ['Spec written. It goes to the spec check next.', 'Size estimate: +12 -3.']);
    assert.deepEqual(r.state(y).estimate, { added: 12, removed: 3, specRound: 1 });
    r.jobFile(y, 'grill-1.md', repeatGrill('no'));
    assert.equal(r.job('grill', y, '--result', 'revise').code, 0);
    assert.deepEqual([r.state(y).stage, r.state(y).specRound], ['spec', 2]);

    r.jobFile(y, 'spec.md', '# Spec\n\nNo criteria yet.\n\n## Size estimate\n- Added: 99\n- Removed: 9\n');
    assert.equal(r.job('spec-done', y).code, 1);
    assert.deepEqual(r.state(y).estimate, { added: 12, removed: 3, specRound: 1 }, 'a refused spec stores no estimate');
    r.jobFile(y, 'spec.md', sizedSpec(20));
    const again = r.job('spec-done', y);
    assert.equal(again.code, 0, again.out);
    assert.equal(outLines(again)[1], 'Size estimate: +20 -3.');
    assert.deepEqual(r.state(y).estimate, { added: 20, removed: 3, specRound: 2 });
  } finally { r.cleanup(); }
});

test('spec-done prints the size line after the plan-review sentence when a plan review is ahead (#110 AC16)', () => {
  const r = makeRepo({ specReview: false });
  try {
    const id = toBuild(r, 'Plan first', undefined, 'feature');
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), planReview: 'always' }));
    const res = r.job('spec-done', id);
    assert.equal(res.code, 0, res.out);
    const [first, second] = outLines(res);
    assert.ok(first !== undefined && second !== undefined, res.out);
    assert.ok(first.endsWith('Waiting for a human to approve the plan.'), first);
    assert.equal(second, 'No size estimate read: no ## Size estimate section.');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.estimate], ['needs-human', 'plan', null]);
  } finally { r.cleanup(); }
});

test("a local merge records the merged tree's size, and status prints the growth line after time: (#110 AC17, AC19)", () => {
  const r = makeRepo();
  try {
    const fresh = toBuild(r, 'Fresh');
    assert.equal(afterTime(r, fresh), 'growth: no gate count yet, no size estimate');
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const s = r.state(id);
    assert.equal(s.stage, 'merged');
    const head = present(s.lastGate).head;
    assert.deepEqual(Object.keys(present(s.repoSize)), ['commit', 'files', 'lines', 'binary', 'at']);
    assert.equal(present(s.repoSize).commit, head);
    const cfg = mergeConfig(DEFAULT_CONFIG, JSON.parse(readFileSync(join(r.root, 'factory', 'factory.config.json'), 'utf8')));
    const empty = execFileSync('git', ['hash-object', '-t', 'tree', '--stdin'], { cwd: r.root, input: '', encoding: 'utf8' }).trim();
    const numstat = execFileSync('git', ['diff', '--numstat', '-z', '--no-renames', empty, head], { cwd: r.root, encoding: 'utf8' });
    const { files, lines, binary } = present(s.repoSize);
    assert.deepEqual({ files, lines, binary }, repoSizeFrom(numstat, cfg));
    const tracked = r.g('ls-tree', '-r', '-z', '--name-only', head).split('\0').filter(Boolean);
    assert.equal(files, tracked.filter((p) => !matchesAny(p, list(dig(cfg, 'slop', 'generated')).map(str))).length);
    const mergedAt = present(s.history.findLast((h) => h.stage === 'merged')).at;
    assert.ok(Date.parse(present(s.repoSize).at) <= Date.parse(present(mergedAt)), `${present(s.repoSize).at} ${mergedAt}`);

    const { added, removed } = present(s.lastGate).stats;
    const net = added - removed;
    const before = jobText(r, id, 'job.json');
    assert.equal(afterTime(r, id), `growth: +${added} -${removed} (net ${net >= 0 ? '+' : ''}${net}), no size estimate`);
    assert.equal(jobText(r, id, 'job.json'), before, 'status writes no job.json');
    assert.deepEqual(JSON.parse(r.job('status', id, '--json').out), r.state(id));
  } finally { r.cleanup(); }
});

test('a merge whose size cannot be measured is still recorded, without a size (#110 AC18)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    const zeros = '0'.repeat(40);
    editJob(r, id, (s) => { present(s.lastGate).head = zeros; });
    h.host({ view: { state: 'MERGED', headRefOid: zeros } });
    // The approver's merge escalates: with the head unknown to git, the job's changed files cannot be listed.
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Escalated to a human/);
    const res = r.job('approve-human', id);
    assert.match(res.out, /Merged \(/);
    const s = r.state(id);
    assert.equal(s.stage, 'merged');
    assert.equal(Object.hasOwn(s, 'repoSize'), false);
  } finally { r.cleanup(); }
});

// ga and gd of GR_JOBS in test/core.test.mjs, as job records: ga is over its estimate by default rules only.
const growthRecord = (id: string, at: string, estimate: Rec, stats: Rec) => ({ ...spendJob(id, null, [], { history: [{ stage: 'build', at: '2026-09-01T00:00:00.000Z' }, { stage: 'merged', at }], estimate, lastGate: { stats } }),
  title: id, risk: 'low', surfaces: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: at });

test('stats reports growth after gapsPerSpecRound, with the growth rules of the config (#110 AC20)', () => {
  const r = makeRepo();
  try {
    for (const job of [growthRecord('ga', '2026-10-05T10:00:00.000Z', { added: 100, removed: 0, specRound: 1 }, { files: 3, added: 400, removed: 350 }),
      growthRecord('gd', '2026-12-03T00:00:00.000Z', { added: 0, removed: 0, specRound: 1 }, { files: 1, added: 150, removed: 0 })]) {
      mkdirSync(join(r.root, 'factory', 'jobs', job.id), { recursive: true });
      r.jobFile(job.id, 'job.json', `${JSON.stringify(job, null, 2)}\n`);
    }
    const records = [r.record('ga'), r.record('gd')];
    const stats = JSON.parse(r.job('stats').out);
    const keys = Object.keys(stats);
    assert.deepEqual(keys.slice(keys.indexOf('gapsPerSpecRound'), keys.indexOf('gapsPerSpecRound') + 3), ['gapsPerSpecRound', 'growth', 'lessons']);
    assert.deepEqual(keys.slice(-9), ['overspend', 'inputTokens', 'context', 'corrections', 'reviewerYield', 'lessonCarry', 'reviewComments', 'checks', 'testLayers']);
    assert.deepEqual(stats.growth, growthStats(records, growthRules(undefined)));
    assert.deepEqual(stats.growth.over.map((o: Rec) => o.id), ['gd', 'ga']);
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), growth: { overFactor: 5, minExcess: 0 } }));
    const ruled = JSON.parse(r.job('stats').out).growth;
    assert.deepEqual(ruled, growthStats(records, { overFactor: 5, minExcess: 0 }));
    assert.deepEqual(ruled.over.map((o) => o.id), ['gd']);
  } finally { r.cleanup(); }
});

test('size budget (#510): over growth.budget a growing job goes to a human at approval; under it the approver decides', () => {
  for (const [budget, over] of [[1, true], [1000000, false]]) {
    const r = makeRepo({ growth: { budget } });
    try {
      const id = toBuild(r, 'Grow the repository');
      specDone(r, id);
      r.commit(id, 'a.txt', 'a\n');
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      passAllReviews(r, id);
      const s = r.state(id);
      if (over) {
        assert.equal(s.stage, 'needs-human');
        assert.equal(present(s.approval).decidedBy, 'code');
        assert.equal(present(present(s.approval).escalations).length, 1, JSON.stringify(present(s.approval).escalations));
        assert.match(str(present(present(s.approval).escalations)[0]), /^The merge brings the repository to \d+ lines, over growth\.budget \(1\); this job adds 1 net\. Approve it and raise growth\.budget with the reason, or send it back for a smaller change$/);
      } else {
        assert.equal(s.stage, 'approve');
        r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
        assert.equal(r.state(id).stage, 'merged');
      }
    } finally { r.cleanup(); }
  }
});
