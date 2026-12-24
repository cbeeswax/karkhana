// Tests of the commands area (factory/lib/core/commands/grill.mts, #588): what the grill command decides, phase by
// phase, and what accepting the spec check's recommended answers does, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_ANSWER_NOTE,
  DEFAULT_CONFIG,
  decideAcceptRecommendations,
  decideGrillAutoAnswer,
  decideGrillCheck,
  decideGrillDesignCopy,
  decideGrillFollowUp,
  decideGrillLessons,
  decideGrillOutcome,
  decideGrillSettled,
  decideGrillStart,
  earlierGrillItems,
  parseGrill,
} from '../factory/lib/core.mts';
import type { CommandJob, GrillCheckInput, GrillChecked, GrillOutcomeInput, GrillRecord, GrillRoute, GrillStartInput } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const cfg = DEFAULT_CONFIG;
const FILE = 'grill-1.md';

const SECTIONS = '## Sections checked\n| Section | Checked | Raised |\n|---|---|---|\n| ## Acceptance criteria | AC1 | none |\n\n';
const GAP = '- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Repeats:** no\n  **Needs a human:** no\n';
/** A readable spec check file with one gap (`gap` replaces it). */
const grillText = (gap = GAP, sections = SECTIONS) => `# Spec check, round 1: REVISE\n\n## Verdict\nOne gap.\n\n${sections}## Questions for a human\nNone.\n\n## Gaps the spec writer should close\n${gap}`;
const TEXT = grillText();
const HUMAN = grillText(GAP.replace('**Needs a human:** no', '**Needs a human:** yes, scope'));
const BUILDER = grillText(GAP.replace('**Needs a human:** no', '**Needs a human:** no\n  **Builder can close:** yes'));
const SPEC = '# Spec\n\n## Acceptance criteria\n- [ ] AC1: the file exists.\n';
// A spec whose Plan names a skip rule (lesson L10) with no Boundary probes section: the backstop fails it.
const UNPROBED = '# Spec\n\n## Plan\nChange `afterGrill`.\n\n## Acceptance criteria\n- [ ] AC1: the file exists.\n';

/** A job in grill, spec round `specRound`, with any field changed. */
function job(more: Record<string, unknown> = {}): CommandJob {
  return { id: 'j-1', stage: 'grill', branch: 'factory/j-1', round: 1, specRound: 1, type: 'feature', risk: 'low', history: [], ...more };
}

/** `decide(j)`, checked not to change the job it was given. */
function pure<T>(j: CommandJob, decide: (j: CommandJob) => T): T {
  const before = structuredClone(j);
  const d = decide(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return d;
}

const startInput = (more: Partial<GrillStartInput> = {}): GrillStartInput => ({ stageRefusal: null, result: 'revise', grillExists: true, specExists: true, dir: '/jobs/j-1', ...more });

test('decideGrillStart refuses the wrong stage, a bad --result and a missing file, in that order (#588)', () => {
  assert.deepEqual(pure(job(), (j) => decideGrillStart(j, startInput({ stageRefusal: 'not in grill', result: 'nope', grillExists: false }))), { kind: 'refuse', message: 'not in grill' });
  for (const result of [undefined, true, 'nope', 'CLEAR'] as const) {
    assert.deepEqual(decideGrillStart(job(), startInput({ result, grillExists: false })), { kind: 'refuse', message: '--result must be clear, revise or ask' });
  }
  const missing = decideGrillStart(job({ specRound: 3 }), startInput({ grillExists: false, specExists: false }));
  assert.deepEqual(missing, { kind: 'refuse-sloppy', found: [{ kind: 'grill-missing', detail: 'spec round 3' }], message: 'grill-3.md is missing from /jobs/j-1. The spec check agent must write it.' });
  assert.deepEqual(decideGrillStart(job(), startInput({ specExists: false })), { kind: 'refuse', message: 'spec.md is missing from /jobs/j-1. The spec check has nothing to check.' });
  for (const result of ['clear', 'revise', 'ask']) {
    assert.deepEqual(decideGrillStart(job({ specRound: 2 }), startInput({ result })), { kind: 'read', result, file: 'grill-2.md' });
  }
});

test('decideGrillLessons refuses a lesson set that cannot be read, and lessons that are not a list (#588)', () => {
  assert.deepEqual(decideGrillLessons({ ok: false, problem: 'broken set' }), { kind: 'refuse', message: 'broken set' });
  for (const lessons of [null, {}, 'x']) {
    assert.deepEqual(decideGrillLessons({ ok: true, lessons }), { kind: 'refuse', message: 'factory/memory/lessons.json is not a list of lessons, so the lessons waiting for a check cannot be read.' });
  }
  assert.deepEqual(decideGrillLessons({ ok: true, lessons: [] }), { kind: 'lessons', lessons: [] });
});

/** `text` with its heading naming `result`, as the file must (#636). */
const headed = (text: string, result: string): string => text.replace(/^(# Spec check, round \d+: )[A-Z]+/, (_, start: string) => `${start}${result.toUpperCase()}`);
/** A clear spec check file: no item under either heading. */
const CLEAR = headed(grillText('None.\n'), 'clear');
const checkInput = (j: CommandJob, more: Partial<GrillCheckInput> = {}): GrillCheckInput => {
  const result = more.result ?? 'revise';
  // A test's own text is given the heading of the result it records; with none, a clear result gets a file with no item.
  const text = more.text === undefined ? (result === 'clear' ? CLEAR : headed(TEXT, result)) : typeof more.text === 'string' ? headed(more.text, result) : more.text;
  return { file: FILE, spec: SPEC, lessons: [], earlier: earlierGrillItems(j, {}), noteIds: [], cfg, ...more, result, text };
};

/** decideGrillCheck's accepted file; fails on a refusal. */
function checked(j: CommandJob, more: Partial<GrillCheckInput> = {}): GrillChecked {
  const d = pure(j, (x) => decideGrillCheck(x, checkInput(x, more)));
  assert.equal(d.kind, 'record', JSON.stringify(d));
  if (d.kind !== 'record') throw new Error('refused');
  return d;
}

test('decideGrillCheck accepts a readable file: the spec snapshot, the open items, and the settled rounds for revise and ask only (#588)', () => {
  const settled = [{ round: 1, how: 'accepted' }, { round: 2, how: 'answered' }, { round: 1, how: 'accepted' }, { round: 0 }, { round: 1.5 }, { round: '2' }, { round: 4 }, { round: 3 }, null, 'x'];
  const j = job({ specRound: 4, settledSpecRounds: settled });
  const d = checked(j);
  assert.deepEqual(d.snapshot, { name: 'spec-4.md', content: SPEC });
  assert.deepEqual(d.open, []);
  assert.deepEqual(d.grill, parseGrill(TEXT));
  assert.deepEqual(d.settled, [1, 2, 3], 'each settled round below specRound, once, in the order listed');
  assert.deepEqual(checked(j, { result: 'ask' }).settled, [1, 2, 3]);
  assert.equal(checked(j, { result: 'clear' }).settled, null, 'a clear check counts no restated items');
  assert.deepEqual(checked(job({ settledSpecRounds: 'x' })).settled, []);
  assert.deepEqual(checked(job()).settled, [], 'no settled rounds: none read');
});

test('decideGrillCheck refuses a file missing its Sections checked table, for clear too, as sloppy work (#588)', () => {
  for (const result of ['clear', 'revise'] as const) {
    const d = decideGrillCheck(job(), checkInput(job(), { result, text: grillText(GAP, '') }));
    assert.equal(d.kind, 'refuse-sloppy');
    if (d.kind !== 'refuse-sloppy') return;
    assert.match(d.message, /Sections checked/);
    assert.ok(d.found.length > 0);
    assert.ok(!d.message.includes('is not in the format'), 'a readable file has no format problem');
  }
});

test('decideGrillCheck refuses an unreadable revise or ask file with the rewrite lines; a clear file is not read for format (#588)', () => {
  const text = `${TEXT}\n## Claims checked\nAccepted limit, not a gap: old jobs keep their files.\n`;
  for (const result of ['revise', 'ask'] as const) {
    const d = decideGrillCheck(job(), checkInput(job(), { result, text }));
    assert.equal(d.kind, 'refuse-sloppy');
    if (d.kind !== 'refuse-sloppy') return;
    assert.match(d.message, /^grill-1\.md is not in the format the factory reads \(see "Output" in \.claude\/agents\/factory-grill\.md\)\. Rewrite it; it has:\n- /);
  }
  // The same stray lines in a clear file, which lists no item, are not read.
  assert.equal(checked(job(), { result: 'clear', text: text.replace(GAP, 'None.\n') }).kind, 'record');
});

test('decideGrillDesignCopy copies design.md only when it was read (#588)', () => {
  assert.deepEqual(decideGrillDesignCopy(job({ specRound: 2 }), '# Design\n'), { name: 'design-2.md', content: '# Design\n' });
  assert.deepEqual(decideGrillDesignCopy(job(), ''), { name: 'design-1.md', content: '' });
  assert.equal(decideGrillDesignCopy(job(), null), null);
  assert.equal(decideGrillDesignCopy(job(), false), null);
});

test('decideGrillSettled records nothing for an item no settled round closed, and an empty list is still a list (#588)', () => {
  const j = job({ specRound: 2, settledSpecRounds: [{ round: 1, how: 'accepted' }] });
  assert.deepEqual(pure(j, (x) => decideGrillSettled(x, { text: TEXT, spec: SPEC, open: [], earlier: { 1: null }, specs: { 1: null } })), []);
  // The same gap, closed and accepted in round 1, is raised again in round 2.
  const hits = decideGrillSettled(j, { text: TEXT.replace('round 1', 'round 2'), spec: SPEC, open: [], earlier: { 1: TEXT }, specs: { 1: SPEC } });
  assert.deepEqual(hits.map((h) => h.kind), ['grill-reasked']);
});

const outcomeInput = (d: GrillChecked, more: Partial<GrillOutcomeInput> = {}): GrillOutcomeInput =>
  ({ result: 'revise', file: FILE, grill: d.grill, spec: SPEC, open: d.open, sources: [], files: null, summary: undefined, cfg, now: NOW, ...more });

/** decideGrillOutcome on `text`, checked not to change the job. */
function outcome(j: CommandJob, more: Partial<GrillOutcomeInput> = {}, text = more.result === 'clear' ? CLEAR : TEXT): GrillRecord {
  const d = checked(j, { text, ...(more.result ? { result: more.result } : {}) });
  return pure(j, (x) => decideGrillOutcome(x, outcomeInput(d, more)));
}

test('decideGrillOutcome: a clear spec records its round and is accepted, with no mistake and no stall record (#588)', () => {
  const d = outcome(job({ specCheckRounds: [{ round: 0 }] }), { result: 'clear' });
  assert.deepEqual(d, {
    remove: 'builder-gaps.md',
    specCheckRounds: [{ round: 0 }, { round: 1, result: 'clear', questions: 0, gaps: 0, reopened: 0, at: '2026-12-22T10:00:00.000Z' }],
    specSignatures: null, probes: null, mistake: null, route: { kind: 'accept' },
  });
  assert.deepEqual(Object.keys(d), ['remove', 'specCheckRounds', 'specSignatures', 'probes', 'mistake', 'route'], 'the order the command applies them in');
});

test('decideGrillOutcome: a clear spec whose Boundary probes fail gets a probes file, and another spec round, then a stop (#588)', () => {
  const d = outcome(job(), { result: 'clear', spec: UNPROBED });
  assert.ok(d.probes && d.probes.problems.length > 0);
  assert.equal(d.mistake, null);
  assert.deepEqual(d.route, { kind: 'spec', specRound: 2 });
  const last = outcome(job({ specRound: 2 }), { result: 'clear', spec: UNPROBED });
  assert.equal(last.route.kind, 'stop');
  assert.ok(last.probes);
  // The same failing probes on revise make no probes file: only a clear check writes one.
  assert.equal(outcome(job(), { result: 'revise', spec: UNPROBED }).probes, null);
});

test('decideGrillOutcome: revise and ask are mistakes charged to the spec, with --summary or the file as the detail (#588)', () => {
  assert.deepEqual(outcome(job(), { result: 'revise' }).mistake, { stage: 'spec', kind: 'spec-gap', detail: FILE });
  assert.deepEqual(outcome(job(), { result: 'ask', summary: 'two questions' }).mistake, { stage: 'spec', kind: 'spec-open-question', detail: 'two questions' });
  assert.deepEqual(outcome(job(), { result: 'revise', summary: true }).mistake?.detail, FILE, 'a bare --summary');
  assert.deepEqual(outcome(job(), { result: 'revise', summary: '' }).mistake?.detail, FILE);
});

test('decideGrillOutcome routes revise to another spec round, then to the factory\'s own answer or a stop for a person (#588)', () => {
  const first = outcome(job({ specSignatures: 'x' }), { result: 'revise' });
  assert.deepEqual(first.route, { kind: 'spec', specRound: 2 });
  assert.deepEqual(first.specSignatures?.length, 1, 'a value that is not a list holds nothing');
  assert.deepEqual(first.specCheckRounds, [{ round: 1, result: 'revise', questions: 0, gaps: 1, reopened: 0, at: '2026-12-22T10:00:00.000Z' }]);
  assert.deepEqual(outcome(job({ specRound: 2 }), { result: 'revise' }).route, { kind: 'auto-answer', waived: undefined });
  assert.deepEqual(outcome(job(), { result: 'ask' }).route, { kind: 'auto-answer', waived: undefined });
  const held = outcome(job(), { result: 'ask' }, HUMAN).route;
  assert.equal(held.kind, 'stop');
  if (held.kind === 'stop') { assert.equal(held.exhausted, false); assert.ok(held.held.length > 0); }
  const exhausted = outcome(job({ specRound: 2 }), { result: 'revise' }, HUMAN).route;
  assert.equal(exhausted.kind === 'stop' && exhausted.exhausted, true);
});

test('decideGrillOutcome: gaps only the builder can close go on with no spec round (#399, #588)', () => {
  assert.deepEqual(outcome(job(), { result: 'revise' }, BUILDER).route, { kind: 'builder-gaps' });
});

test('decideGrillOutcome: the same spec check twice stalls before any other route (#588)', () => {
  const first = outcome(job(), { result: 'revise' });
  const again = outcome(job({ specRound: 2, specSignatures: first.specSignatures }), { result: 'revise' });
  assert.equal(again.route.kind, 'stall');
  if (again.route.kind === 'stall') { assert.ok(again.route.rules.length > 0); assert.match(again.route.reason, /grill-2\.md/); }
  assert.equal(again.specSignatures?.length, 2);
});

const followUp = (route: GrillRoute, probeFile: string | null = null, j: CommandJob = job({ specRound: 2 })) =>
  pure(j, (x) => decideGrillFollowUp(x, { route, file: 'grill-2.md', probeFile, grill: parseGrill(BUILDER) }));

test('decideGrillFollowUp: a stall blocks for answers, naming the probes file when there is one (#588)', () => {
  const route: GrillRoute = { kind: 'stall', rules: ['repeated'], reason: 'Not converging.' };
  assert.deepEqual(followUp(route), {
    kind: 'stall', sloppy: [{ kind: 'spec-repeated', detail: 'spec round 2' }], waitingFor: 'answers',
    reason: 'Not converging. Answer the questions in grill-2.md, approve to accept its recommended answers, or give feedback.',
    message: 'Spec check found the same problems again: not converging. See grill-2.md.',
  });
  const probed = followUp(route, 'probes-2.md');
  assert.equal(probed.kind === 'stall' && probed.reason, 'Not converging. Fix spec.md as probes-2.md lists, then approve or give feedback.');
  assert.equal(probed.kind === 'stall' && probed.message, 'Spec check found the same problems again: not converging. See probes-2.md.');
});

test('decideGrillFollowUp: the factory\'s answer and the builder\'s gaps (#588)', () => {
  assert.deepEqual(followUp({ kind: 'auto-answer', waived: ['x'] }), { kind: 'auto-answer', waived: ['x'] });
  const gaps = followUp({ kind: 'builder-gaps' });
  assert.equal(gaps.kind, 'builder-gaps');
  if (gaps.kind !== 'builder-gaps') return;
  assert.equal(gaps.file.name, 'builder-gaps.md');
  assert.match(gaps.file.content, /^# Gaps the builder closes\n/);
  assert.equal(gaps.headline, 'Spec check found only gaps the builder can close: see builder-gaps.md. No further spec round.');
  assert.equal(gaps.comment, 'the spec check found only gaps the builder can close while building, so the job goes on without another spec round. They are in builder-gaps.md in the job folder.');
});

test('decideGrillFollowUp: another spec round points at the probes file, else the spec check file (#588)', () => {
  assert.deepEqual(followUp({ kind: 'spec', specRound: 3 }), { kind: 'spec', specRound: 3, note: 'spec has gaps: see grill-2.md', message: 'The spec has gaps the spec writer can close. It must address grill-2.md.' });
  assert.deepEqual(followUp({ kind: 'spec', specRound: 3 }, 'probes-2.md'), { kind: 'spec', specRound: 3, note: 'spec has gaps: see probes-2.md', message: 'The spec has gaps the spec writer can close. It must address probes-2.md.' });
});

test('decideGrillFollowUp: a probes file blocks before a stop or an accept; a stop says why the factory did not answer (#588)', () => {
  const probes = {
    kind: 'block', waitingFor: 'answers',
    reason: "The spec's Boundary probes still fail after 2 attempts. Fix spec.md as probes-2.md lists, then approve or give feedback.",
    comment: "the spec's Boundary probes section still has problems (lesson L10). See probes-2.md in the job folder.",
    message: "The spec's Boundary probes still fail. See probes-2.md.",
  };
  assert.deepEqual(followUp({ kind: 'stop', exhausted: true, held: ['a'] }, 'probes-2.md'), probes);
  assert.deepEqual(followUp({ kind: 'accept' }, 'probes-2.md'), probes);
  const why = '\nThe factory did not answer them itself because:\n- a\n- b';
  assert.deepEqual(followUp({ kind: 'stop', exhausted: true, held: ['a', 'b'] }), {
    kind: 'block', waitingFor: 'answers',
    reason: 'The spec still has gaps after 2 attempts. Answer the questions in grill-2.md, or approve to accept its recommended answers.',
    comment: `the spec has open questions for a human. See grill-2.md in the job folder.${why}`,
    message: `Spec check found questions for a human.${why}`,
  });
  const open = followUp({ kind: 'stop', exhausted: false, held: [] });
  assert.equal(open.kind === 'block' && open.reason, 'The spec has open questions only a person can answer. Answer the questions in grill-2.md, or approve to accept its recommended answers.');
  assert.equal(open.kind === 'block' && open.message, 'Spec check found questions for a human.\nThe factory did not answer them itself because:\n');
  assert.deepEqual(followUp({ kind: 'accept' }), { kind: 'accept', headline: 'Spec check passed.' });
});

test('decideGrillAutoAnswer names the feedback file, and the waived reasons only when there are some (#588)', () => {
  assert.deepEqual(decideGrillAutoAnswer({ file: 'grill-2.md', feedbackNumber: 3, waived: undefined }), {
    comment: "accepted the spec check's recommended answers in grill-2.md itself; no item needed a human. Plan review and approval still apply.",
    message: "The factory accepted the spec check's recommended answers (no item needed a human). The spec writer will fold them in from feedback-3.md.",
  });
  const waived = decideGrillAutoAnswer({ file: 'grill-2.md', feedbackNumber: 3, waived: ['names `factory/x`'] });
  assert.match(waived.comment, /\n1 protected-path reason\(s\) were not held, .* They are listed in grill-2\.md and feedback-3\.md\.$/);
  assert.match(waived.message, /feedback-3\.md\.\nNot held for these, .*:\n- names `factory\/x`$/);
});

test('decideAcceptRecommendations: a human clears the stall brake; the factory lists what it waived and keeps it (#588)', () => {
  const j = job({ specRound: 2, specSignatures: [{ round: 1 }] });
  assert.deepEqual(pure(j, (x) => decideAcceptRecommendations(x, { by: 'human', feedbackNumber: 4 })), {
    feedback: { name: 'feedback-4.md', content: '# Human feedback 4\n\nThe human accepted every recommended answer in grill-2.md. Write them into the spec as decisions.' },
    settle: 'accepted', specRound: 3, specSignatures: [], cleared: { blockedReason: null, waitingFor: null }, note: 'human accepted the recommended answers',
  });
  const factory = pure(j, (x) => decideAcceptRecommendations(x, { by: 'factory', feedbackNumber: 1 }));
  assert.deepEqual(factory, {
    feedback: { name: 'feedback-1.md', content: '# Factory feedback 1\n\nThe factory accepted every recommended answer in grill-2.md, because no item needed a human. Write them into the spec as decisions.' },
    settle: 'accepted', specRound: 3, specSignatures: null, cleared: { blockedReason: null, waitingFor: null }, note: AUTO_ANSWER_NOTE,
  });
  assert.deepEqual(Object.keys(factory), ['feedback', 'settle', 'specRound', 'specSignatures', 'cleared', 'note'], 'the order they are applied in');
  const waived = decideAcceptRecommendations(j, { by: 'factory', waived: ['x'], feedbackNumber: 1 });
  assert.match(waived.feedback.content, /\n\nThese recommendations name protected paths\. .*:\n- x\n\nName each change to these paths in the spec's "Decisions that are hard to reverse" table\.$/);
  assert.equal(decideAcceptRecommendations(j, { by: 'someone', waived: null, feedbackNumber: 1 }).note, AUTO_ANSWER_NOTE, 'anyone but a human is the factory');
});

test('decideGrillCheck refuses a clear result over a file that lists an item, as sloppy work named result (#636)', () => {
  const d = decideGrillCheck(job(), checkInput(job(), { result: 'clear', text: TEXT }));
  assert.equal(d.kind, 'refuse-sloppy');
  if (d.kind !== 'refuse-sloppy') return;
  assert.match(d.message, /^grill-1\.md is recorded as clear, but it lists 1 item under /);
  assert.deepEqual(d.found, [{ kind: 'grill-refused', detail: 'result' }]);
  // The same file recorded as revise is accepted, and a clear file with no item is too.
  assert.equal(checked(job(), { result: 'revise', text: TEXT }).kind, 'record');
  assert.equal(checked(job(), { result: 'clear' }).kind, 'record');
});
