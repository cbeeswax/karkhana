// Tests of the commands area (factory/lib/core/commands/gate.mts, #588): what the gate command decides around its
// run, phase by phase, without a repository: whether it runs, what the run is told after a base merge, what is
// recorded from the run, and what a pass does after its re-route.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideGateOutcome,
  decideGatePassed,
  decideGateRunOptions,
  decideGateStart,
  detectedSloppy,
  renderResolvedConflicts,
} from '../factory/lib/core.mts';
import type { CommandJob, GateMerged, GateRunFacts, GateRunRecord } from '../factory/lib/core/commands/index.mts';
import type { RenderedFile } from '../factory/lib/core/gate/index.mts';
import type { RerouteAdded } from '../factory/lib/core/routing/index.mts';

const HEAD = 'a'.repeat(40);
const TIP = 'b'.repeat(40);

/** A job in gate, round 2, with a plan and the verdicts of round 1; any field changed. */
function job(more: Record<string, unknown> = {}): CommandJob & { baseRef: string } {
  return { id: 'j-1', stage: 'gate', branch: 'factory/j-1', round: 2, specRound: 1, baseRef: 'main', worktree: '/wt/j-1', verdicts: { 1: { code: { verdict: 'fail' } } }, plan: { stages: ['build', 'gate', 'review (code)'] }, ...more };
}

/** `fn(j)`, checked not to change the job it was given. */
function unchanged<J extends CommandJob, T>(j: J, fn: (j: J) => T): T {
  const before = structuredClone(j);
  const out = fn(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
}

const IMPORT: RenderedFile = { path: 'app.mjs', kind: 'core-import-list', how: 'text', text: 'x', blocks: [{ start: 3, end: 8, statement: 1, ours: ['beta'], theirs: ['charlie'], resolved: ['beta', 'charlie'] }] };
const SCORECARD: RenderedFile = { path: 'bench/scorecard.json', kind: 'bench-scorecard', how: 'regenerate', conflicted: true };
const HEADLINE: RenderedFile = { path: 'README.md', kind: 'readme-headline', how: 'headline', blocks: [{ start: 3, end: 9, ours: 'o', base: null, theirs: 't' }], rewritten: [{ line: 3, was: 'old' }], headline: 'new' };
const merged = (more: Partial<GateMerged> = {}): GateMerged => ({ merged: true, target: TIP, resolved: null, regenerated: false, ...more });
const NOT_MERGED: GateMerged = { merged: false, target: TIP, resolved: null, regenerated: false };

test('decideGateStart refuses out of build or gate first, then a missing worktree, and names the gate file by round (#588)', () => {
  const start = (j: CommandJob, stageRefusal: string | null, worktreeExists: boolean) => unchanged(j, (x) => decideGateStart(x, { stageRefusal, worktreeExists }));
  assert.deepEqual(start(job(), 'Job j-1 is in "spec"', false), { kind: 'refuse', message: 'Job j-1 is in "spec"' });
  assert.deepEqual(start(job(), null, false), { kind: 'refuse', message: 'Worktree is missing: /wt/j-1' });
  assert.deepEqual(start(job({ worktree: null }), null, true), { kind: 'refuse', message: 'Worktree is missing: null' });
  assert.deepEqual(start(job(), null, true), { kind: 'gate', file: 'gate-2.md' });
});

test('decideGateRunOptions tells the run nothing without a merge, and the merge and the resolved conflicts with one (#588)', () => {
  assert.deepEqual(unchanged(job(), (j) => decideGateRunOptions(j, NOT_MERGED)), {});
  const intro = 'The base moved: the factory merged main at bbbbbbb into the branch before the gate.\n\n';
  assert.deepEqual(decideGateRunOptions(job(), merged()), { intro, base: TIP, sections: [] });
  assert.deepEqual(decideGateRunOptions(job(), merged({ resolved: [IMPORT] })), {
    intro: `${intro}Its conflicts lay only in lists the factory resolves itself, so the gate resolved them; they are listed under "Base conflicts the gate resolved".\n\n`,
    base: TIP,
    sections: [renderResolvedConflicts([IMPORT])],
  });
  const regen = decideGateRunOptions(job({ baseRef: 'trunk' }), merged({ resolved: [HEADLINE, SCORECARD], regenerated: true }));
  assert.equal(regen.intro, 'The base moved: the factory merged trunk at bbbbbbb into the branch before the gate.\n\nIts conflicts lay only in lists and generated files the factory resolves itself, so the gate resolved them, regenerating the bench files with `node bench/run.mts` on the merged code; they are listed under "Base conflicts the gate resolved".\n\n');
  assert.deepEqual(regen.sections, [renderResolvedConflicts([HEADLINE, SCORECARD])]);
});

const RECORD: GateRunRecord = { round: 2, stats: { files: 1, added: 1, removed: 0 }, none: false, checks: [], skipped: [], base: TIP, head: HEAD, attribution: { checked: 1, exempt: 0, failed: 0 } };
const run = (more: Partial<GateRunFacts> = {}): GateRunFacts => ({ pass: true, problems: [], record: RECORD, specProblem: null, failure: { evidence: [] }, runClaims: [], citations: [], ...more });

test('decideGateOutcome keeps the record, adding the merge and the resolved files after a base merge (#588)', () => {
  const plain = unchanged(job(), (j) => decideGateOutcome(j, NOT_MERGED, run()));
  assert.deepEqual(plain, { lastGate: RECORD, runClaims: [], citations: [], then: { kind: 'pass' } });
  assert.notEqual(plain.lastGate, RECORD, 'a copy, not the run\'s record');
  assert.deepEqual(decideGateOutcome(job(), merged(), run()).lastGate, { ...RECORD, merged: { base: TIP, commit: HEAD } });
  const resolved = decideGateOutcome(job(), merged({ resolved: [IMPORT, SCORECARD, HEADLINE], regenerated: true }), run()).lastGate;
  assert.deepEqual(resolved.merged, { base: TIP, commit: HEAD, resolved: [
    { path: 'app.mjs', kind: 'core-import-list', blocks: [{ start: 3, end: 8, resolved: ['beta', 'charlie'] }] },
    { path: 'bench/scorecard.json', kind: 'bench-scorecard', regenerated: true, conflicted: true },
    { path: 'README.md', kind: 'readme-headline', blocks: [{ start: 3, end: 9 }], rewritten: [3], headline: 'new' },
  ] });
  assert.deepEqual(Object.keys(resolved), ['round', 'stats', 'none', 'checks', 'skipped', 'base', 'head', 'attribution', 'merged'], 'merged comes last, as job.json keeps it');
});

test('decideGateOutcome records the build note\'s run claims and citations as the sloppy-work detectors read them (#588)', () => {
  const claims = [{ kind: 'tests', file: 'test/a.test.js' }];
  const contradicted = [{ path: 'a.js', line: 1 }];
  const out = decideGateOutcome(job(), NOT_MERGED, run({ runClaims: claims, citations: contradicted }));
  assert.deepEqual(out.runClaims, detectedSloppy('run-claims', { document: 'build-note', claims }));
  assert.deepEqual(out.citations, detectedSloppy('citations', { document: 'build-note', contradicted }));
});

test('decideGateOutcome sends a missing spec to a person, and any other failure back as the builder\'s mistake (#588)', () => {
  const spec = decideGateOutcome(job(), NOT_MERGED, run({ pass: false, problems: ['spec.md is missing'], specProblem: { rule: 'spec-missing', message: 'spec.md is missing from the job folder.' } }));
  assert.deepEqual(spec.then, {
    kind: 'spec',
    mistake: { stage: 'spec', kind: 'gate-spec', detail: 'spec.md is missing from the job folder.' },
    reason: 'spec.md is missing from the job folder. Send it back: feedback j-1 "<guidance>" --to spec.',
    message: 'Gate stopped: spec-missing.',
  });
  const evidence = [{ rule: 'no-evidence', criterion: 'AC1' }, { rule: 'not-a-sloppy-kind' }];
  const fail = decideGateOutcome(job(), NOT_MERGED, run({ pass: false, problems: ['Checks failed\nmore detail', 'Slop found'], failure: { evidence } }));
  assert.deepEqual(fail.then, { kind: 'fail', mistake: { stage: 'build', kind: 'gate-failure', detail: 'Checks failed | Slop found' }, sloppy: [{ kind: 'no-evidence', detail: 'AC1' }] });
});

const reviewer = (name: string, because: string[]) => ({ name, model: 'sonnet', because });
const added = (more: Partial<RerouteAdded> = {}): RerouteAdded => ({ surfaces: [], reviewers: [], leftLane: false, ...more });

test('decideGatePassed moves to review with empty verdicts for the round, commenting only when a reviewer was added (#588)', () => {
  const plain = unchanged(job(), (j) => decideGatePassed(j, NOT_MERGED, added()));
  assert.deepEqual(plain, { kind: 'review', changes: { verdicts: { 1: { code: { verdict: 'fail' } }, 2: {} }, gateSignatures: [] }, comment: null, message: 'Gate PASSED.' });
  const more = added({ surfaces: [{ name: 'deps', paths: ['package.json'] }], reviewers: [reviewer('security', ['deps'])] });
  const r = decideGatePassed(job(), NOT_MERGED, more);
  assert.equal(r.message, 'Gate PASSED. Re-routed: added security.');
  assert.equal(r.comment, 'the build touches deps (package.json), so security now review it, from round 2. Pipeline: build → gate → review (code).');
});

test('decideGatePassed says which base conflicts the gate resolved itself (#588)', () => {
  const msg = (m: GateMerged) => decideGatePassed(job(), m, added()).message;
  assert.equal(msg(merged()), 'Gate PASSED.');
  assert.equal(msg(merged({ resolved: [IMPORT, IMPORT] })), 'Gate PASSED. Resolved base conflicts in 2 import list(s) itself.');
  assert.equal(msg(merged({ resolved: [HEADLINE, SCORECARD], regenerated: true })), 'Gate PASSED. Resolved base conflicts itself: regenerated README.md, bench/scorecard.json.');
  assert.equal(msg(merged({ resolved: [IMPORT, SCORECARD], regenerated: true })), 'Gate PASSED. Resolved base conflicts itself: 1 import list(s); regenerated bench/scorecard.json.');
});

test('decideGatePassed sends a build that touched an unplanned surface back to design, with the comment (#588)', () => {
  const data = [{ name: 'data' as const, paths: ['0001_init.sql'] }];
  const r = unchanged(job(), (j) => decideGatePassed(j, merged({ resolved: [IMPORT] }), added({ surfaces: data, reviewers: [reviewer('security', ['data'])], redesign: { rule: 'surprise-surface', surfaces: data } })));
  assert.deepEqual(r, {
    kind: 'redesign',
    comment: 'the plan did not cover data (0001_init.sql), so the job goes back to design and spec, and a human reviews the plan before it builds again, and the build touches data (0001_init.sql), so security now review it, from round 2. Pipeline: build → gate → review (code).',
    message: 'Gate PASSED, but the build touched data, which the plan did not cover: sent back to design. Resolved base conflicts in 1 import list(s) itself. Re-routed: added security.',
  });
});
