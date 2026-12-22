// Tests of factory/lib/core/recurrence.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  acceptedPlan,
  decideRecurrence,
  filesRecord,
  mergeConfig,
  recurrenceRules,
  sourceKeyOf,
} from '../factory/lib/core.mts';
import {
  RECUR_AT,
  RECUR_BUG,
  RECUR_EMPTY,
  RECUR_JOBS,
  RECUR_RECORD,
  RECUR_UNREADABLE,
  at,
  cfg,
  j,
  recurSection,
  recurThrowing,
  split,
} from './core-shared.mts';
import type { Config, Surface } from '../factory/lib/core/config-types.mts';
import type { Classification } from '../factory/lib/core/plan.mts';
import type { Recurrence } from '../factory/lib/core/recurrence.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

const RECUR_SUBJECT = { id: 'new', type: 'bug', issue: 7, sourceKey: 'sentry:42', files: ['src/save.js', 'factory/lib/core.mts'] };
const recurRevoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
// Records as the spec's lists write them: title 'x', one history entry at the record's stage, one day apart from 2026-01-02.
const recurDay = (i: number): string => new Date(Date.UTC(2026, 0, 2 + i)).toISOString();
const recurRecords = (list: Record<string, unknown>[]) => list.map(({ stage = 'merged', ...r }, i) => ({ title: 'x', stage, history: [{ stage, at: recurDay(i) }], createdAt: recurDay(i), ...r }));
const recurIds = (list: readonly { id: string }[]): string[] => list.map((e) => e.id);
/** mergeConfig returns unknown; these tests pass its result as a config, so it is checked to be a whole one first. */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
const mergedConfig = (base: Config, over: unknown): Config => {
  const m = mergeConfig(base, over);
  assert.ok(isConfig(m), 'mergeConfig gives a whole config');
  return m;
};
const recurCfg = (recurrence: unknown): Config => mergedConfig(DEFAULT_CONFIG, { recurrence });
/** decideRecurrence for a subject it reads: its record, checked not null before the test reads its fields. */
const recurOf = (...args: Parameters<typeof decideRecurrence>): Recurrence => {
  const r = decideRecurrence(...args);
  assert.ok(r);
  return r;
};

test('recurring bugs: sourceKeyOf reads the last qualifying Factory-Source line (#112 AC1, AC2)', () => {
  const a200 = 'a'.repeat(200);
  const rows = [
    ['Crash on save', null],
    ['Body text.\n\n---\nFactory-Source: sentry:42', 'sentry:42'],
    ['Factory-Source: sentry:1\nFactory-Source: sentry:42', 'sentry:42'],
    [`Factory-Source: sentry:42\nFactory-Source: ${a200}a`, 'sentry:42'],
    ['Factory-Source: sentry:42\n---\nPart of job p (x), ticket "a".', 'sentry:42'],
    ['Factory-Source:sentry:42', 'sentry:42'],
    ['Factory-Source: sentry:42  \t', 'sentry:42'],
    ['factory-source: sentry:42', null],
    ['  Factory-Source: sentry:42', null],
    ['> Factory-Source: sentry:42', null],
    ['Factory-Source:    ', null],
    [`Factory-Source: ${a200}`, a200],
    [`Factory-Source: ${a200}a`, null],
    ['Factory-Source: a\rb', 'a'],
    ['Factory-Source: a b', null],
    ['Factory-Source: sentry:42', ' sentry:42'],
    ['Factory-Source: constructor', 'constructor'],
    ['Factory-Source: a\r\nFactory-Source: b\r\n', 'b'],
  ];
  for (const [text, want] of rows) assert.equal(sourceKeyOf(text), want, JSON.stringify(text));
  for (const bad of [null, [null], 42, Symbol('x'), undefined, {}]) assert.equal(sourceKeyOf(bad), null);
});

test('recurring bugs: decideRecurrence links by issue and key, transitively, and counts merged fixes only (#112 AC3)', () => {
  assert.deepEqual(decideRecurrence(RECUR_SUBJECT, RECUR_JOBS, DEFAULT_CONFIG, RECUR_AT), RECUR_RECORD);
  const copy = recurOf(RECUR_SUBJECT, [...RECUR_JOBS, { ...RECUR_JOBS[0], title: 'copy' }], DEFAULT_CONFIG, RECUR_AT);
  assert.deepEqual([copy.count, recurIds(copy.fixes), copy.fixes[0]?.title], [2, ['e1', 'e2'], 'Crash on save']);
  assert.equal(recurOf(RECUR_SUBJECT, RECUR_JOBS).at, null, 'no at argument gives a null at');
  assert.equal(recurOf(RECUR_SUBJECT, RECUR_JOBS, DEFAULT_CONFIG, 5).at, null);
  // A string issue and a key with a trailing space are no issue and no key.
  const loose = recurOf({ ...RECUR_SUBJECT, issue: '7', sourceKey: 'sentry:42 ' }, RECUR_JOBS, DEFAULT_CONFIG, RECUR_AT);
  assert.deepEqual([loose.count, loose.attempts], [0, []]);
});

test('recurring bugs: a linked split links its children, by issue or by parent, and only a split does (#112 AC27)', () => {
  const subject = { id: 'new', type: 'bug', issue: 7, sourceKey: null, files: [] };
  const tracker = recurRecords([{ id: 's', issue: 7, stage: 'split', children: { a: 31, b: 32 } }, { id: 'c1', issue: 31 }, { id: 'c2', issue: 31 }]);
  const t = recurOf(subject, tracker);
  assert.deepEqual([t.count, t.escalated, recurIds(t.attempts), t.attempts[0]?.link], [2, true, ['s'], ['issue']]);
  assert.deepEqual(t.fixes.map((e) => [e.id, e.link]), [['c1', ['issue', 'parent']], ['c2', ['issue', 'parent']]]);
  const local = (stage: string) => recurRecords([{ id: 'p', issue: 7, stage }, { id: 't1', issue: null, parent: 'p' }, { id: 't2', issue: null, parent: 'p' }]);
  const l = recurOf(subject, local('split'));
  assert.deepEqual([l.count, l.escalated, l.fixes.map((e) => [e.id, e.link])], [2, true, [['t1', ['parent']], ['t2', ['parent']]]]);
  const rejected = recurOf(subject, local('rejected'));
  assert.deepEqual([rejected.count, recurIds(rejected.attempts), rejected.fixes], [0, ['p'], []]);
  const loose = recurRecords([{ id: 's', issue: 7, stage: 'split', children: { a: '31', b: 0 } }, { id: 'c1', issue: 31 }, { id: 'c2', issue: 31 }]);
  assert.equal(recurOf(subject, loose).count, 0);
  // AC10's tracker child: the subject is the split's child, which does not link the split.
  const parent = { id: 'p', title: 'x', issue: 29, stage: 'split', children: { api: 30 }, history: [{ stage: 'split', at: recurDay(0) }] };
  const child = recurOf({ ...subject, issue: 30 }, [parent]);
  assert.deepEqual([child.count, child.attempts], [0, []]);
});

test('recurring bugs: files shared with merged jobs list related jobs, never counted, minus common files (#112 AC4)', () => {
  assert.deepEqual(recurOf(RECUR_SUBJECT, RECUR_JOBS, recurCfg({ commonFileJobs: 3 }), RECUR_AT).related, []);
  const six = [1, 2, 3, 4, 5, 6].map((k) => ({ id: `r${k}`, title: 'x', issue: null, sourceKey: null, stage: 'merged', changedPaths: ['src/save.js'], history: [{ stage: 'merged', at: `2026-01-0${k}T00:00:00.000Z` }] }));
  const subject = { id: 'new', type: 'bug', issue: null, sourceKey: null, files: ['src/save.js'] };
  const wide = recurOf(subject, six, recurCfg({ commonFileJobs: 10 }));
  assert.deepEqual([recurIds(wide.related), wide.count, wide.escalated], [['r6', 'r5', 'r4', 'r3', 'r2'], 0, false]);
  assert.deepEqual(wide.related[0], { id: 'r6', title: 'x', type: null, issue: null, pr: null, prUrl: null, outcome: 'merged', at: '2026-01-06T00:00:00.000Z', link: ['files'], paths: ['src/save.js'] });
  assert.deepEqual(recurOf(subject, six).related, []);
  // Compared lower-cased, in the subject's spelling.
  const upper = recurOf({ ...subject, files: ['SRC/Save.js'] }, six.slice(0, 2));
  assert.deepEqual(upper.related.map((e) => e.paths), [['SRC/Save.js'], ['SRC/Save.js']]);
  // e1 and e2 share src/save.js but are listed only as fixes.
  assert.deepEqual(recurIds(RECUR_RECORD.related), ['e4']);
  const jobs = RECUR_JOBS.map((j) => (j.id === 'e4' ? { ...j, changedPaths: [5, null, 'src/save.js'] } : j));
  assert.deepEqual(recurOf(RECUR_SUBJECT, jobs, DEFAULT_CONFIG, RECUR_AT).related, RECUR_RECORD.related);
});

test('recurring bugs: count is the merged fixes, and escalation needs escalateAt above 0 (#112 AC5)', () => {
  const subject = { id: 'new', type: 'bug', issue: 7, sourceKey: null, files: [] };
  const run = (stages: string[], cfg: Config = DEFAULT_CONFIG) => recurOf(subject, recurRecords(stages.map((stage, i) => ({ id: `j${i}`, issue: 7, stage }))), cfg);
  const pick = (r: Recurrence) => [r.count, r.escalated, r.attempts.length];
  assert.deepEqual(pick(run(['merged', 'merged'])), [2, true, 0]);
  assert.deepEqual(pick(run(['merged'])), [1, false, 0]);
  assert.deepEqual(pick(run(['merged', 'rejected', 'rejected'])), [1, false, 2]);
  assert.deepEqual(pick(run(['merged', 'merged'], recurCfg({ escalateAt: 0 }))), [2, false, 0]);
  assert.deepEqual(pick(run(['merged'], recurCfg({ escalateAt: 1 }))), [1, true, 0]);
});

test('recurring bugs: decideRecurrence guards every read and never throws (#112 AC6)', () => {
  for (const subject of [null, [null], Symbol('x'), { ...RECUR_SUBJECT, type: 'feature' }, recurThrowing(RECUR_SUBJECT, 'type'), recurThrowing(RECUR_SUBJECT, 'files'), recurRevoked()]) {
    assert.equal(decideRecurrence(subject, RECUR_JOBS, DEFAULT_CONFIG, RECUR_AT), null);
  }
  const trapped = new Proxy([1, 2], { get() { throw new Error('trap'); } });
  for (const jobs of [null, 'x', 42, {}, trapped, recurRevoked()]) assert.deepEqual(decideRecurrence(RECUR_SUBJECT, jobs, DEFAULT_CONFIG, RECUR_AT), RECUR_UNREADABLE);
  assert.deepEqual(decideRecurrence(RECUR_SUBJECT, [null], DEFAULT_CONFIG, RECUR_AT), RECUR_EMPTY);
  for (const cfg of [null, recurThrowing(DEFAULT_CONFIG, 'recurrence'), recurRevoked()]) assert.deepEqual(decideRecurrence(RECUR_SUBJECT, RECUR_JOBS, cfg, RECUR_AT), RECUR_RECORD);
  const [firstJob] = RECUR_JOBS;
  assert.ok(firstJob);
  const noIssue = recurOf(RECUR_SUBJECT, [recurThrowing(firstJob, 'issue'), ...RECUR_JOBS.slice(1)], DEFAULT_CONFIG, RECUR_AT);
  assert.deepEqual([noIssue.count, recurIds(noIssue.fixes)], [1, ['e2']]);
  const revoked = recurOf(RECUR_SUBJECT, [recurRevoked(), ...RECUR_JOBS.slice(1)], DEFAULT_CONFIG, RECUR_AT);
  assert.deepEqual([revoked.status, revoked.count, recurIds(revoked.fixes), recurIds(revoked.attempts)], ['checked', 1, ['e2'], ['e3']]);
});

test('recurring bugs: recurrenceRules reads usable values and the config key sits after playbooks (#112 AC7, AC11)', () => {
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.deepEqual(DEFAULT_CONFIG.recurrence, { escalateAt: 2, commonFileJobs: 5 });
  assert.equal(keys[keys.indexOf('playbooks') + 1], 'recurrence');
  assert.deepEqual(keys.slice(-2), ['growth', 'runner']);
  const defaults = { escalateAt: 2, commonFileJobs: 5 };
  for (const raw of [null, [null], undefined, Symbol('x'), recurRevoked(), { escalateAt: -1, commonFileJobs: 2.5 }, recurThrowing({ commonFileJobs: 5 }, 'escalateAt')]) assert.deepEqual(recurrenceRules(raw), defaults);
  assert.deepEqual(recurrenceRules({ escalateAt: 0, commonFileJobs: 0 }), { escalateAt: 0, commonFileJobs: 5 });
  assert.deepEqual(recurrenceRules({ escalateAt: 3, commonFileJobs: 1 }), { escalateAt: 3, commonFileJobs: 1 });
  assert.deepEqual(recurrenceRules({ escalateAt: 2 ** 53, commonFileJobs: '3' }), defaults);
  assert.deepEqual(Object.keys(DEFAULT_CONFIG.playbooks.bug.skills), ['design', 'spec', 'builder']);
  assert.deepEqual(DEFAULT_CONFIG.playbooks.bug.skills.design, ['diagnosing-bugs', 'codebase-design']);
});

test('recurring bugs: acceptedPlan reads the history with the caller config and stores the recurrence after plan (#112 AC9)', () => {
  const history = { self: { id: 'new', issue: 7, sourceKey: 'sentry:42' }, jobs: RECUR_JOBS, at: RECUR_AT };
  const cfg = recurCfg({ escalateAt: 3, commonFileJobs: 3 });
  const held = acceptedPlan(RECUR_BUG, cfg, RECUR_SUBJECT.files, '', history);
  assert.deepEqual([held.stage, held.fields.planReview], ['spec', false]);
  assert.deepEqual(held.fields.recurrence, decideRecurrence(RECUR_SUBJECT, RECUR_JOBS, cfg, RECUR_AT));
  assert.deepEqual([held.fields.recurrence?.count, held.fields.recurrence?.escalated, held.fields.recurrence?.related], [2, false, []]);
  const up = acceptedPlan(RECUR_BUG, DEFAULT_CONFIG, RECUR_SUBJECT.files, '', history);
  assert.deepEqual([up.stage, up.fields.planReview], ['design', true]);
  assert.deepEqual(up.fields.recurrence, RECUR_RECORD);
  assert.deepEqual(Object.keys(up.fields).slice(-2), ['plan', 'recurrence']);
  const noSelf = acceptedPlan(RECUR_BUG, DEFAULT_CONFIG, RECUR_SUBJECT.files, '', { jobs: RECUR_JOBS, at: RECUR_AT }).fields.recurrence;
  assert.ok(noSelf);
  assert.deepEqual([noSelf.count, noSelf.escalated, recurIds(noSelf.related)], [0, false, ['e4', 'e2', 'e1']]);
  assert.deepEqual(noSelf.related[2]?.paths, ['src/save.js', 'factory/lib/core.mts']);
  const feature: Classification = { ...RECUR_BUG, type: 'feature' };
  const cases: [Classification, unknown][] = [[feature, history], [RECUR_BUG, null], [RECUR_BUG, undefined], [RECUR_BUG, [null]], [RECUR_BUG, 'x']];
  for (const [c, h] of cases) {
    const plan = acceptedPlan(c, DEFAULT_CONFIG, RECUR_SUBJECT.files, '', h);
    assert.deepEqual(plan, acceptedPlan(c, DEFAULT_CONFIG, RECUR_SUBJECT.files));
    assert.equal(Object.hasOwn(plan.fields, 'recurrence'), false);
  }
});

test('recurring bugs: titles, pull request urls and paths are bounded before they are stored or shown (#112 privacy review)', () => {
  const long = 'T'.repeat(250);
  const wide = 'p'.repeat(301);
  const withUser = ['https://u:p', 'host.invalid/o/r/pull/40'].join('@');
  const e1Url = RECUR_JOBS[0]?.pr?.url;
  assert.ok(typeof e1Url === 'string');
  const urls: [string, string | null][] = [['http://host.invalid/o/r/pull/40', null], [withUser, null], ['https://host.invalid/a b', null], [`https://${'a'.repeat(293)}`, null], [`https://${'a'.repeat(292)}`, `https://${'a'.repeat(292)}`], [e1Url, e1Url]];
  for (const [url, want] of urls) {
    const jobs = RECUR_JOBS.map((j) => (j.id === 'e1' ? { ...j, title: long, pr: { ...j.pr, url }, changedPaths: [wide, 'src/save.js'] } : j));
    const e1 = recurOf(RECUR_SUBJECT, jobs, DEFAULT_CONFIG, RECUR_AT).fixes[0];
    assert.ok(e1);
    assert.deepEqual([e1.title, e1.prUrl, e1.paths], ['T'.repeat(200), want, ['src/save.js']], url);
  }
  // A title cut inside a surrogate pair does not keep half of it.
  const pair = recurOf(RECUR_SUBJECT, RECUR_JOBS.map((j) => (j.id === 'e1' ? { ...j, title: `${'T'.repeat(199)}😀` } : j)), DEFAULT_CONFIG, RECUR_AT);
  assert.ok(pair.fixes[0]?.title.isWellFormed());
  // A subject file over the bound is not compared, so it is never shown as a shared file.
  assert.deepEqual(recurOf({ ...RECUR_SUBJECT, files: [wide] }, RECUR_JOBS.map((j) => (j.id === 'e4' ? { ...j, changedPaths: [wide] } : j)), DEFAULT_CONFIG, RECUR_AT).related, []);
  // A stored record read for the brief is bounded the same way, and shows at most 20 paths.
  const stored = { ...RECUR_RECORD.fixes[0], title: long, prUrl: withUser, paths: [wide, ...Array.from({ length: 25 }, (_, i) => `f${i}.js`)] };
  const line = recurSection({ ...RECUR_RECORD, fixes: [stored], attempts: [], related: [] }).split('\n').find((l) => l.startsWith('- '));
  assert.equal(line, `- \`e1\`: merged 2026-01-05, issue #7, PR #40, linked by the same issue. Title: \`${'T'.repeat(200)}\`. Changed: ${Array.from({ length: 20 }, (_, i) => `\`f${i}.js\``).join(', ')}.`);
});

test('recurring bugs: a merge records at most 300 changed paths (#112 AC16)', () => {
  const files = Array.from({ length: 301 }, (_, i) => `f${i}.js`);
  const rec = filesRecord(files);
  assert.deepEqual([rec.filesChanged, rec.changedPaths.length, rec.changedPaths.at(-1)], [301, 300, 'f299.js']);
  assert.deepEqual(filesRecord(['hello.txt']), { filesChanged: 1, changedPaths: ['hello.txt'] });
});

test('recurring bugs: the boundary probes of escalation through acceptedPlan (#112 Boundary probes)', () => {
  const base = (jobs: unknown, { cfg = DEFAULT_CONFIG, issue = 7, sourceKey = null, files = [], surfaces = ['logic'] }: { cfg?: Config; issue?: number | null; sourceKey?: string | null; files?: string[]; surfaces?: Surface[] } = {}) => {
    const f = acceptedPlan({ ...RECUR_BUG, surfaces }, cfg, files, '', { self: { id: 'new', issue, sourceKey }, jobs, at: RECUR_AT }).fields;
    return [f.recurrence?.count, f.recurrence?.escalated, f.plan.design, f.planReview];
  };
  const pass = (n: number) => [n, false, false, false];
  const hold = (n: number) => [n, true, true, true];
  const recs = (list: Record<string, unknown>[]) => recurRecords(list.map((r, i) => ({ id: `p${i + 1}`, sourceKey: null, ...r })));
  const merged = (n: number, issue: number | null = 7) => recs(Array.from({ length: n }, () => ({ issue })));
  // S1: the issue number.
  assert.deepEqual(base(merged(2, null)), pass(0));
  const sharing = recs([{ issue: null, changedPaths: ['src/save.js'] }, { issue: null, changedPaths: ['src/save.js'] }]);
  assert.deepEqual(base(sharing, { files: ['src/save.js'] }), pass(0));
  assert.equal(acceptedPlan(RECUR_BUG, DEFAULT_CONFIG, ['src/save.js'], '', { self: { id: 'new', issue: 7, sourceKey: null }, jobs: sharing, at: RECUR_AT }).fields.recurrence?.related.length, 2);
  assert.deepEqual(base(merged(2)), hold(2));
  const split = recurRecords([{ id: 's', issue: 7, stage: 'split', children: { a: 31 } }, { id: 'p1', issue: 31 }, { id: 'p2', issue: 31 }]);
  assert.deepEqual(base(split), hold(2));
  assert.deepEqual(base(merged(2), { cfg: mergedConfig(DEFAULT_CONFIG, { fastLane: { types: ['bug'] } }), surfaces: ['docs'] }), hold(2));
  assert.deepEqual(base(recs([{ issue: '7' }, { issue: 7 }])), pass(1));
  assert.deepEqual(base(recs([{ issue: 7, stage: 'rejected' }, { issue: 7 }])), pass(1));
  const once = recs([{ issue: 7 }]);
  assert.deepEqual(base([once[0], once[0]]), pass(1));
  assert.deepEqual(base(merged(2, 123456), { issue: 123456 }), hold(2));
  assert.deepEqual(base(merged(2, 0), { issue: 0 }), pass(0));
  assert.deepEqual(base(merged(2, 2 ** 53 - 1), { issue: 2 ** 53 - 1 }), hold(2));
  assert.deepEqual(base(merged(2, 2 ** 53), { issue: 2 ** 53 }), pass(0));
  // S2: the subject's key comes from the issue text; the two records carry issue null and the key sentry:42 unless named.
  const keyed = (text: string, key = 'sentry:42') => base(recs([{ issue: null, sourceKey: key }, { issue: null, sourceKey: key }]), { issue: null, sourceKey: sourceKeyOf(text) });
  assert.deepEqual(keyed('Crash on save'), pass(0));
  assert.deepEqual(keyed('Factory-Source: sentry:1\nFactory-Source: sentry:42'), hold(2));
  assert.deepEqual(keyed('Factory-Source: sentry:42\nFactory-Source: sentry:1'), pass(0));
  for (const text of ['factory-source: sentry:42', '  Factory-Source: sentry:42', '> Factory-Source: sentry:42']) assert.deepEqual(keyed(text), pass(0), text);
  assert.deepEqual(keyed('Factory-Source:sentry:42'), hold(2));
  assert.deepEqual(keyed('Factory-Source: sentry:42  \t'), hold(2));
  assert.deepEqual(keyed('Factory-Source: constructor', 'constructor'), hold(2));
  assert.deepEqual(keyed(`Factory-Source: ${'a'.repeat(200)}`, 'a'.repeat(200)), hold(2));
  assert.deepEqual(keyed(`Factory-Source: ${'a'.repeat(201)}`, 'a'.repeat(201)), pass(0));
  // S3: the config's escalateAt against the merged fixes.
  const at = (recurrence: unknown, n: number) => base(merged(n), { cfg: recurrence === undefined ? DEFAULT_CONFIG : recurCfg(recurrence) });
  assert.deepEqual(at(undefined, 2), hold(2));
  // A config whose recurrence getter throws is what the Config type refuses, so this call goes through untyped.
  assert.deepEqual(untyped(base, merged(2), { cfg: recurThrowing(DEFAULT_CONFIG, 'recurrence') }), hold(2));
  assert.deepEqual(base(merged(1), { cfg: mergedConfig(recurCfg({ escalateAt: 3 }), { recurrence: { escalateAt: 1 } }) }), hold(1));
  for (const recurrence of [{ escalateAt: '1' }, { escalateat: 1 }, { escalateAt: true }]) assert.deepEqual(at(recurrence, 1), pass(1), JSON.stringify(recurrence));
  assert.deepEqual(at({ escalateAt: 3 }, 3), hold(3));
  assert.deepEqual(at({ escalateAt: 2 }, 4), hold(4));
  assert.deepEqual(at({ escalateAt: 0 }, 2), pass(2));
  assert.deepEqual(at({ escalateAt: 2 ** 53 - 1 }, 2), pass(2));
  assert.deepEqual(at({ escalateAt: 2 ** 53 }, 2), hold(2));
  assert.deepEqual(at({ escalateAt: 2 }, 0), pass(0));
  assert.deepEqual(at({ escalateAt: 2 }, 500), hold(500));
  // R1 and R2: the edges of fixes >= escalate and escalate > 0.
  assert.deepEqual(at({ escalateAt: 2 }, 2), hold(2));
  assert.deepEqual(at({ escalateAt: 2 }, 1), pass(1));
  assert.deepEqual(at({ escalateAt: 1 }, 1), hold(1));
});
