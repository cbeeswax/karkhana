// Tests of factory/lib/core/text/trace.mts (#726): the trace entry a stage event leaves on the job's ticket, when a
// command ended one, and the tracker.trace setting.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  TRACE_ENTRY_MAX,
  TRACE_MODES,
  scanSecrets,
  traceConfigProblems,
  traceEntry,
  traceEvent,
  traceMode,
  traceQuote,
} from '../factory/lib/core.mts';
import type { HistoryEntry, Job } from '../factory/lib/core/types.mts';

const h = (stage: string, note?: string): HistoryEntry => ({ stage, at: '2027-01-01T10:00:00.000Z', ...(note ? { note } : {}) });
const NO_ROOTS: unknown[] = [];
const SOURCES = { files: ['intake.md', 'spec.md', 'design.md', 'grill-1.md', 'build-1.md', 'gate-1.md', 'review-1-code.md', 'review-1-qa.md', 'decision.md', 'feedback-2.md', 'feedback-10.md'], lessons: ['L3', 'L7'], roots: NO_ROOTS, planReviewAhead: false };
const base: Job = { id: '7-add-a', issue: 7, type: 'feature', risk: 'medium', round: 1, specRound: 1, usage: [], plan: { stages: ['intake', 'spec', 'build'] } };

/** The entry for a job whose history ends in `from` then `to`, traced up to just before the move. */
function entryFor(from: string, to: string, job: Partial<Job> = {}, note?: string, sources = SOURCES) {
  const history = [h('intake'), h(from), h(to, note)];
  const full: Job = { ...base, ...job, history, traced: 2 };
  const event = traceEvent(full);
  assert.equal(event.kind, 'event');
  if (event.kind !== 'event') throw new Error('no event');
  return traceEntry(full, event, sources);
}

test('traceEvent: an entry only for a command that added history since the last entry; a job with no mark starts being traced (#726)', () => {
  assert.deepEqual(traceEvent({ history: [h('intake'), h('spec')] }), { kind: 'none', mark: 2 }, 'no mark yet: start tracing, post nothing');
  assert.deepEqual(traceEvent({ history: [h('intake')], traced: 0 }), { kind: 'none', mark: 1 }, 'a job just created ended no stage');
  assert.deepEqual(traceEvent({ history: [h('intake'), h('spec')], traced: 2 }), { kind: 'none', mark: 2 }, 'a re-run that added nothing posts nothing');
  assert.deepEqual(traceEvent({ history: [h('intake'), h('spec', 'fine')], traced: 1 }), { kind: 'event', mark: 2, from: 'intake', to: 'spec', note: 'fine' });
  assert.deepEqual(traceEvent({ history: [h('intake'), h('spec'), h('build'), h('gate'), h('review')], traced: 3 }), { kind: 'event', mark: 5, from: 'gate', to: 'review', note: null }, 'the gate moved twice: the entry is for the gate');
  assert.deepEqual(traceEvent({ history: [h('intake'), h('spec')], traced: 1.5 }), { kind: 'none', mark: 2 }, 'a mark that is not a whole number starts over');
  assert.deepEqual(traceEvent({}), { kind: 'none', mark: 0 });
});

test('traceEntry: the heading, who, decision and sources of each stage (#726)', () => {
  const intake = entryFor('intake', 'spec', { usage: [{ stage: 'intake', model: 'sonnet', identity: { agent: 'factory-intake', cli: 'claude-code', cliVersion: '2.1.0', briefHash: null } }] }, 'small and clear');
  assert.equal(intake.text, [
    '**Trace: intake**',
    'Who: factory-intake (sonnet).',
    'Decision: Accepted as a feature, risk medium; pipeline intake → spec → build. Reason: "small and clear".',
    'Sources: ticket #7; lessons L3, L7; files `intake.md`.',
  ].join('\n'));
  assert.equal(intake.withheld, false);
  assert.match(entryFor('design', 'spec').text, /^\*\*Trace: design\*\*\nWho: not recorded\.\nDecision: Design written; moved to spec\.\nSources: ticket #7; lessons L3, L7; files `design\.md`\.$/);
  assert.match(entryFor('spec', 'grill').text, /Trace: spec, round 1\*\*[\s\S]*Decision: Spec round 1 written; sent to the spec check\./);
  assert.match(entryFor('spec', 'build', {}, undefined, { ...SOURCES, planReviewAhead: true }).text, /Spec round 1 accepted; moved to build\. A person must approve the plan before any code is written\./);
  assert.match(entryFor('grill', 'spec', { specRound: 2 }, 'spec has gaps: see grill-1.md').text, /Trace: grill, round 1\*\*[\s\S]*sent the spec back for another round: "spec has gaps: see grill-1\.md"[\s\S]*files `grill-1\.md`/);
  const gate = { lastGate: { round: 1, stats: { files: 3, added: 10, removed: 2 }, checks: [{ cmd: 'npm test', pass: false }, { cmd: 'npm run lint', pass: true }] } };
  assert.match(entryFor('gate', 'build', gate, 'gate failed (1)').text, /Who: the gate \(code checks, no agent\)\.\nDecision: Gate failed 1 of 2 checks: `npm test`\. The change touches 3 files\. Moved to build\.\nSources: [^\n]*files `build-1\.md`, `gate-1\.md`\.$/);
  assert.match(entryFor('gate', 'review', { lastGate: { round: 1, checks: [{ cmd: 'npm test', pass: true }] } }).text, /Decision: Gate passed 1 of 1 check\. Moved to review\./);
  const review = entryFor('review', 'build', {
    round: 2, verdicts: { 1: { code: { verdict: 'pass', summary: 'fine' }, qa: { verdict: 'fail', summary: 'CSV breaks on commas' } } },
    usage: [{ stage: 'review', model: 'sonnet', identity: { agent: 'factory-reviewer-code' } }, { stage: 'review', model: 'opus', identity: { agent: 'factory-reviewer-qa' } }],
  });
  assert.match(review.text, /^\*\*Trace: review, round 1\*\*\nWho: factory-reviewer-code \(sonnet\), factory-reviewer-qa \(opus\)\.\nDecision: Review round 1: code pass \("fine"\); qa fail \("CSV breaks on commas"\)\. Moved to build\.\nSources: [^\n]*files `review-1-code\.md`, `review-1-qa\.md`\.$/);
  const approved = entryFor('approve', 'merged', { approval: { recommendation: 'merge', decidedBy: 'approver', reason: 'small, all passed' }, mergedBy: 'factory', record: { link: 'https://github.com/o/r/tree/factory-records/jobs/7-add-a' } });
  assert.match(approved.text, /Decision: Approval: merge decided by approver, reason "small, all passed"\. Merged \(merged by factory\)\.\nSources: [^\n]*files `decision\.md`\.\nRecord: https:\/\/github\.com\/o\/r\/tree\/factory-records\/jobs\/7-add-a$/);
  assert.match(entryFor('build', 'needs-human', { blockedReason: 'Over the job budget', waitingFor: 'budget' }).text, /Decision: Stopped for a person: "Over the job budget"\. A spending limit decided\./);
  assert.match(entryFor('needs-human', 'build', {}, 'human feedback 10').text, /Who: a person\.\nDecision: A person decided: moved to build: "human feedback 10"\.\nSources: [^\n]*files `feedback-10\.md`\.$/);
  assert.match(entryFor('spec', 'rejected', {}, 'not wanted').text, /Decision: Rejected: "not wanted"\./);
  assert.doesNotMatch(entryFor('design', 'spec').text, /Record:/, 'no record line before a record is published');
});

test('traceQuote: one line, capped, and no mention, ticket link or closing keyword can work (#726)', () => {
  assert.equal(traceQuote('ask @alice\nthen Closes #12 and fixes o/r#3'), "ask `@alice` then Closes `#12` and fixes `o/r#3`");
  assert.equal(traceQuote('use `rm -rf`'), "use 'rm -rf'", 'a backtick cannot open a code span of its own');
  const long = traceQuote('x'.repeat(400));
  assert.equal(long, `${'x'.repeat(300)} (cut)`);
  assert.equal(traceQuote('a b', 1), 'a (cut)');
  assert.equal(traceQuote(null), '');
});

test('traceEntry: capped at TRACE_ENTRY_MAX, home folders and local roots blanked, secrets withheld (#726)', () => {
  const many = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`reviewer-${i}`, { verdict: 'fail', summary: 'y'.repeat(200) }]));
  const long = entryFor('review', 'build', { verdicts: { 1: many }, record: { link: `https://example.com/${'z'.repeat(2000)}` } });
  assert.ok(long.text.length <= TRACE_ENTRY_MAX, String(long.text.length));
  assert.ok(long.text.endsWith(' (cut)'));
  const home = ['C:', 'Users', 'someone', 'repo'].join('\\');
  const blanked = entryFor('intake', 'spec', {}, `read ${home}\\notes.txt and /home/dev/x and /tmp/work/y`, { ...SOURCES, roots: ['/tmp/work'] });
  assert.match(blanked.text, /read <home>\\repo\\notes\.txt and <home>\/x and <root>\/y/);
  const token = ['gh', 'p_', 'A'.repeat(36)].join('');
  const leaked = entryFor('intake', 'spec', {}, `the key is ${token}`);
  assert.equal(leaked.withheld, true);
  assert.deepEqual(scanSecrets(leaked.text), []);
  assert.equal(leaked.text, ['**Trace: intake**', 'Who: not recorded.', 'Files: `intake.md`.', 'Some details were withheld: the secrets scan flagged them.'].join('\n'));
});

test('traceEntry: blankHomes keeps relative home and users folders visible (#730)', () => {
  const relative = entryFor('intake', 'spec', {}, 'edited src/home/page.ts and src/users/a.ts and repo/Users/b.ts, saw /home/dev/x');
  assert.match(relative.text, /edited src\/home\/page\.ts and src\/users\/a\.ts and repo\/Users\/b\.ts, saw <home>\/x/);
});

test('tracker.trace: off or stages, stages by default, anything else a config problem (#726)', () => {
  assert.deepEqual(TRACE_MODES, ['off', 'stages']);
  assert.equal(DEFAULT_CONFIG.tracker.trace, 'stages');
  assert.deepEqual([traceMode({}), traceMode({ tracker: { trace: 'off' } }), traceMode({ tracker: { trace: 'stages' } }), traceMode({ tracker: { trace: 'all' } })], ['stages', 'off', 'stages', 'stages']);
  assert.deepEqual(traceConfigProblems({}), []);
  assert.deepEqual(traceConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(traceConfigProblems({ tracker: { trace: 'off' } }), []);
  assert.deepEqual(traceConfigProblems({ tracker: { trace: true } }), ['tracker.trace must be one of: off, stages (it is true).']);
});
