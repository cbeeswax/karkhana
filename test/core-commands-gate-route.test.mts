// Tests of the commands area (factory/lib/core/commands/gate-route.mts, #588): what a passing gate decides about the
// job's routing, without a repository: the re-route and its return to design, the review panel and its ranges, and
// the rework scope the next round is judged on.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  REROUTE_LESSONS,
  appendSection,
  decideGateReroute,
  decidePanelRecord,
  decidePanelStart,
  decideReworkScope,
  decideReworkStart,
  decideSendBack,
  detectedSloppy,
  gateRerouteComment,
  mergeTreeConflicts,
  panelResolutionHead,
  rerouteWithLessons,
  reworkSloppy,
} from '../factory/lib/core.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { CommandJob } from '../factory/lib/core/commands/index.mts';

const HEAD = 'a'.repeat(40);
const SEEN = 'c'.repeat(40);
const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const AT = '2026-12-22T10:00:00.000Z';
const cfg = DEFAULT_CONFIG;
const sonnet = (name: string) => ({ name, model: 'sonnet' });

/** A low-risk chore in gate, round 1, on logic, reviewed by code and qa, gated at HEAD; any field changed. */
function job(more: Record<string, unknown> = {}): CommandJob & { baseRef: string; reviewers: { name: string; model: string }[] } {
  return {
    id: 'j-1', type: 'chore', risk: 'low', stage: 'gate', branch: 'factory/j-1', round: 1, specRound: 1, baseRef: 'main', surfaces: ['logic'], reviewers: [sonnet('code'), sonnet('qa')],
    plan: { stages: ['build', 'gate', 'review (code, qa)', 'approve'] }, lastGate: { head: HEAD, stats: { files: 1, added: 1, removed: 0 } }, ...more,
  };
}

/** `fn(j)`, checked not to change the job it was given. */
function unchanged<J extends CommandJob, T>(j: J, fn: (j: J) => T): T {
  const before = structuredClone(j);
  const out = fn(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
}

/** `v` with plain prototypes: the panel's maps are made with no prototype. */
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

const reroute = (j: CommandJob, files: string[], hasLessonSet = true, c: Config = cfg) => unchanged(j, (x) => decideGateReroute(x, { files, hasLessonSet, now: NOW, cfg: c }));

test('appendSection puts a section after the gate file\'s text, trimmed (#588)', () => {
  assert.equal(appendSection('# Gate\n\nbody\n\n\n', '## Re-route\n\nx'), '# Gate\n\nbody\n\n## Re-route\n\nx');
});

test('decideGateReroute adds nothing for a diff on the job\'s own surfaces (#588)', () => {
  assert.deepEqual(reroute(job(), ['a.txt']), {
    added: { surfaces: [], reviewers: [], leftLane: false }, changes: {}, reviewers: null, stages: null,
    section: '## Re-route\n\nNothing added: the diff touches no surface this job lacks.', redesign: null, extendLessons: false,
  });
});

test('decideGateReroute records a new surface, and grows the lesson set only for a job with one (#588)', () => {
  const r = reroute(job({ reroutes: [{ round: 0 }] }), ['notes.md']);
  assert.deepEqual(r.changes, { surfaces: ['logic', 'docs'], reroutes: [{ round: 0 }, { round: 1, at: AT, gated: HEAD, surfaces: [{ name: 'docs', paths: ['notes.md'] }], reviewers: [] }] });
  assert.deepEqual(Object.keys(r.changes), ['surfaces', 'reroutes'], 'the key order job.json keeps');
  assert.deepEqual([r.reviewers, r.stages, r.redesign, r.extendLessons], [null, null, null, true]);
  assert.equal(r.section, '## Re-route\n\nSurface added: docs (notes.md).\nNo reviewer added: no reviewer is routed from docs.');
  assert.equal(reroute(job(), ['notes.md'], false).extendLessons, false);
  // The entry keeps at most twenty paths of a surface.
  const many = Array.from({ length: 25 }, (_, i) => `doc${i}.md`);
  const entry = reroute(job(), many).changes.reroutes?.at(-1);
  assert.equal(entry && typeof entry === 'object' && 'surfaces' in entry && Array.isArray(entry.surfaces) && entry.surfaces[0].paths.length, 20);
});

test('decideGateReroute adds the reviewers a surface brings, with the plan\'s stages when there is a plan (#588)', () => {
  const r = reroute(job(), ['package.json']);
  assert.deepEqual(r.reviewers, [sonnet('code'), sonnet('qa'), sonnet('security')]);
  assert.deepEqual(r.stages, ['build', 'gate', 'review (code, qa, security)', 'approve']);
  assert.equal(r.section, '## Re-route\n\nSurface added: deps (package.json).\nReviewer added: security, because of deps.');
  assert.equal(reroute(job({ plan: null }), ['package.json']).stages, null);
});

test('decideGateReroute records the size rule\'s simplification reviewer, with no surface and no lessons (#588)', () => {
  const sized: Config = { ...cfg, routing: { ...cfg.routing, simplification: { minLines: 5 } } };
  const r = reroute(job({ lastGate: { head: HEAD, stats: { added: 4, removed: 2 } } }), ['six.txt'], true, sized);
  assert.deepEqual(r.changes, { reroutes: [{ round: 1, at: AT, gated: HEAD, surfaces: [], reviewers: [{ ...sonnet('simplification'), because: ['size'] }], size: { lines: 6, minLines: 5 } }] });
  assert.equal(r.extendLessons, false, 'no surface was added');
  // Without gate stats the size rule has no line count.
  assert.deepEqual(reroute(job({ lastGate: { head: HEAD } }), ['six.txt'], true, sized).changes, {});
});

test('decideGateReroute sends a build on a surface the plan did not cover back to design (#588)', () => {
  const r = reroute(job(), ['0001_init.sql']);
  assert.deepEqual(r.redesign, ['data']);
  const entry = r.changes.reroutes?.at(-1);
  assert.deepEqual(entry && typeof entry === 'object' && Object.keys(entry), ['round', 'at', 'gated', 'surfaces', 'reviewers', 'redesign']);
  assert.ok(r.section.endsWith('Sent back to design: the plan did not cover data (0001_init.sql). The design, the spec and a human plan review come before the job builds again; the code built so far stays on the branch.'), r.section);
});

test('rerouteWithLessons gives the last entry its lessons or why there are none (#588)', () => {
  const list = [{ round: 1 }, { round: 2, at: AT }];
  assert.deepEqual(rerouteWithLessons(list, { lessons: ['L1'] }), [{ round: 1 }, { round: 2, at: AT, lessons: ['L1'] }]);
  assert.deepEqual(list, [{ round: 1 }, { round: 2, at: AT }], 'the list given is not changed');
  assert.deepEqual(rerouteWithLessons(list, { lessonsProblem: REROUTE_LESSONS.notList }), [{ round: 1 }, { round: 2, at: AT, lessonsProblem: REROUTE_LESSONS.notList }]);
  assert.deepEqual(rerouteWithLessons([1, 'x'], { lessons: [] }), [1, 'x']);
  assert.deepEqual(rerouteWithLessons(undefined, { lessons: [] }), []);
  assert.equal(REROUTE_LESSONS.failed('EACCES'), 'The job\'s lesson set was not extended: EACCES.');
  assert.equal(REROUTE_LESSONS.unreadable, 'factory/memory/lessons.json cannot be read, so the job\'s lesson set was not extended.');
});

test('decideSendBack makes the plan review due, moves the spec round on only after a spec check, and clears the counters (#588)', () => {
  const back = (j: CommandJob, grillExists: boolean, c: Config = cfg) => unchanged(j, (x) => decideSendBack(x, { names: ['data', 'deps'], grillExists, cfg: c }));
  assert.deepEqual(back(job({ specRound: 2 }), true), {
    changes: { planReview: true, planApproved: false },
    plan: { design: true, specCheck: Boolean(cfg.specReview) },
    counters: { specRound: 3, gateFailures: 0, gateSignatures: [] },
    note: 're-route: data, deps',
  });
  assert.equal(back(job({ specRound: 2 }), false).counters.specRound, 2);
  assert.deepEqual(back(job({ plan: { specCheck: true } }), false, { ...cfg, specReview: false }).plan, { design: true, specCheck: true });
  assert.deepEqual(back(job({ plan: {} }), false, { ...cfg, specReview: false }).plan, { design: true, specCheck: false });
  assert.equal(back(job({ plan: null }), false).plan, null);
});

test('gateRerouteComment says why the job went back to design, who now reviews it, and the pipeline (#588)', () => {
  const data = { name: 'data' as const, paths: ['0001_init.sql'] };
  const base = { leftLane: false };
  assert.equal(gateRerouteComment(job(), { ...base, surfaces: [data], reviewers: [{ ...sonnet('security'), because: ['data'] }], redesign: { rule: 'surprise-surface', surfaces: [data] } }),
    'the plan did not cover data (0001_init.sql), so the job goes back to design and spec, and a human reviews the plan before it builds again, and the build touches data (0001_init.sql), so security now review it, from round 1. Pipeline: build → gate → review (code, qa) → approve.');
  assert.equal(gateRerouteComment(job({ plan: null }), { ...base, surfaces: [], reviewers: [{ ...sonnet('simplification'), because: ['size'] }], size: { lines: 9, minLines: 5 } }),
    'the diff has 9 changed lines, so simplification now reviews it, from round 1. Pipeline: .');
  // A path's line breaks do not break the comment.
  assert.equal(gateRerouteComment(job({ plan: { stages: 'x' } }), { ...base, surfaces: [{ name: 'docs', paths: ['a\nb.md'] }], reviewers: [{ ...sonnet('docs'), because: ['docs'] }] }),
    'the build touches docs (a b.md), so docs now review it, from round 1. Pipeline: .');
});

test('panelResolutionHead reads the reviewed head of a round reopened with one (#588)', () => {
  assert.equal(panelResolutionHead(job({ round: 2, reopened: { round: 2, reviewedHead: SEEN } })), SEEN);
  assert.equal(panelResolutionHead(job({ round: 2, reopened: { round: 1, reviewedHead: SEEN } })), null);
  assert.equal(panelResolutionHead(job({ round: 2, reopened: { round: 2, reviewedHead: '' } })), null);
  assert.equal(panelResolutionHead(job({ round: 2, reopened: { round: 2, reviewedHead: 7 } })), null);
  assert.equal(panelResolutionHead(job()), null);
});

test('mergeTreeConflicts reads the tree, the conflicted paths once each, and the whole-file conflicts (#588)', () => {
  const out = ['tree1', 'a.txt', 'a.txt', 'b.bin', 'c.txt', '', '1', 'a.txt', 'Auto-merging', 'msg', '1', 'b.bin', 'CONFLICT (binary)', 'msg', '1', 'c.txt', 'CONFLICT (modify/delete)', 'msg', ''].join('\0');
  assert.deepEqual(mergeTreeConflicts(out), { tree: 'tree1', conflicted: ['a.txt', 'b.bin', 'c.txt'], wholeFile: ['b.bin', 'c.txt'] });
  assert.deepEqual(mergeTreeConflicts('tree2\0x'), { tree: 'tree2', conflicted: ['x'], wholeFile: [] });
  assert.deepEqual(mergeTreeConflicts(''), { tree: '', conflicted: [], wholeFile: [] });
});

/** A job in round 2 whose round 1 code verdict failed and qa passed, both at SEEN. */
const round2 = (more: Record<string, unknown> = {}) => job({ round: 2, verdicts: { 1: { code: { verdict: 'fail', commit: SEEN }, qa: { verdict: 'pass', commit: SEEN } } }, ...more });

test('decidePanelStart names the panel and asks git about each reviewed commit once, never the gated one (#588)', () => {
  const s = unchanged(round2(), (j) => decidePanelStart(j, { resolution: null, cfg }));
  assert.deepEqual(plain(s), { panel: { reviewers: ['code', 'qa'], rule: 'full', reason: 'a normal round', beyond: [] }, gated: HEAD, last: { code: { round: 1, commit: SEEN }, qa: { round: 1, commit: SEEN } }, commits: [SEEN] });
  assert.deepEqual(decidePanelStart(round2({ lastGate: { head: 'short' } }), { resolution: null, cfg }).commits, [], 'no ranges without a full gated sha');
  assert.deepEqual(decidePanelStart(round2({ verdicts: { 1: { code: { verdict: 'fail', commit: HEAD }, qa: { verdict: 'pass', commit: 'bad' } } } }), { resolution: null, cfg }).commits, []);
  assert.deepEqual(decidePanelStart(job(), { resolution: null, cfg }).commits, [], 'round 1 has no verdicts');
});

test('decidePanelRecord records the panel with its ranges and writes the review panel section (#588)', () => {
  const j = round2({ panels: { 1: { reviewers: ['code', 'qa'] } } });
  const start = decidePanelStart(j, { resolution: null, cfg });
  const delta = unchanged(j, (x) => decidePanelRecord(x, start, [{ commit: SEEN, ancestor: true, merges: 0 }]));
  const range = { from: SEEN, to: HEAD, rule: 'delta' };
  assert.deepEqual(plain(delta.panels), { 1: { reviewers: ['code', 'qa'] }, 2: { ...start.panel, ranges: { code: range, qa: range } } });
  assert.equal(delta.section, `## Review panel\n\nRule: full. Reviewers: code, qa. Reason: a normal round.\nBeyond the conflict: none.\nRange for code: ${SEEN}..${HEAD} (delta since round 1).\nRange for qa: ${SEEN}..${HEAD} (delta since round 1).`);
  const unread = decidePanelRecord(round2(), start, [{ commit: SEEN, ancestor: null, merges: null }]);
  assert.ok(unread.section.endsWith('Range for code: whole diff, main...HEAD (unreadable).\nRange for qa: whole diff, main...HEAD (unreadable).'), unread.section);
  assert.deepEqual(Object.keys(unread.panels), ['2']);
});

test('decideReworkStart probes the history only after a failed verdict at a full sha and a full gated head (#588)', () => {
  const r = unchanged(round2(), (j) => decideReworkStart(j));
  assert.deepEqual(r.probe, { failed: ['code'], commit: SEEN, head: HEAD });
  assert.equal(r.head, HEAD);
  assert.equal(decideReworkStart(round2({ lastGate: {} })).probe, null);
  assert.equal(decideReworkStart(round2({ lastGate: { head: 'short' } })).probe, null);
  assert.equal(decideReworkStart(round2({ verdicts: { 1: { code: { verdict: 'pass', commit: SEEN } } } })).probe, null);
  assert.equal(decideReworkStart(round2({ verdicts: { 1: { code: { verdict: 'fail', commit: 'short' } } } })).probe, null);
  assert.deepEqual(decideReworkStart(job()), { previous: undefined, head: HEAD, probe: null });
});

test('reworkSloppy is the rework-scope detector over decideReworkScope (#588)', () => {
  for (const facts of [null, {}, { round: 2, failed: ['code'], cited: ['a.txt'], touched: [] }]) assert.deepEqual(reworkSloppy(facts), detectedSloppy('rework-scope', decideReworkScope(facts)));
});
