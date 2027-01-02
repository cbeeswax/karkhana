// Tests of the commands area (factory/lib/core/commands/spec.mts, #588): what the design-done, spec-done and
// acceptance-done commands decide, phase by phase, and where an accepted spec goes, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  acceptanceFolder,
  decideAcceptanceDone,
  decideAcceptanceDoneStart,
  decideAcceptanceRecord,
  decideDesignDone,
  decideSpecAccepted,
  decideSpecDoneChecks,
  decideSpecDoneFollowUp,
  decideSpecDoneRead,
  decideSpecDoneStart,
  decideToBuild,
  specProbesFile,
} from '../factory/lib/core.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { CommandJob, SpecDoneAccept, SpecDoneChecksInput } from '../factory/lib/core/commands/index.mts';

const cfg: Config = DEFAULT_CONFIG;
// The gate can run acceptance tests only with a regression command.
const AC_CFG: Config = { ...DEFAULT_CONFIG, regression: { cmd: 'node --test {files}', paths: null } };

// A spec that passes every check under the default config: one criterion, its Self-check row and a none-row Decision tables section.
const CRITERIA = '\n## Acceptance criteria\n- [ ] AC1: the file exists.\n\n## Self-check\n\n| Criterion | Traced through | Excludes |\n|---|---|---|\n| AC1 | `a.txt` | none |\n\n## Decision tables\n\n| Table | Throws | Overlap |\n|---|---|---|\n| none | the tests classify nothing | does not apply |\n';
const SPEC = `# Spec\n${CRITERIA}`;
const ESTIMATED = `${SPEC}\n## Size estimate\n- Added: 12\n- Removed: 3\n`;
// Criteria without the Self-check row (lesson L39) and without a Decision tables section (L41).
const BARE = '# Spec\n\n## Acceptance criteria\n- [ ] AC1: the file exists.\n';
// GRILL_1 cited by two criteria and never written out: the Fixtures check asks the worktree about it.
const CITED = `${SPEC}\n## More criteria\n`.replace('- [ ] AC1: the file exists.\n', '- [ ] AC1: `GRILL_1` passes.\n- [ ] AC2: `GRILL_1` again.\n').replace('| AC1 | `a.txt` | none |', '| AC1 | `a.txt` | none |\n| AC2 | `a.txt` | none |');

/** A job in spec, spec round `specRound`, with any field changed. */
function job(more: Record<string, unknown> = {}): CommandJob {
  return { id: 'j-1', stage: 'spec', branch: 'factory/j-1', round: 1, specRound: 2, type: 'feature', risk: 'low', history: [], ...more };
}

/** `decide(j)`, checked not to change the job it was given. */
function pure<T>(j: CommandJob, decide: (j: CommandJob) => T): T {
  const before = structuredClone(j);
  const d = decide(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return d;
}

const checksInput = (more: Partial<SpecDoneChecksInput> = {}): SpecDoneChecksInput => ({ spec: SPEC, files: [], sources: [], knownGaps: null, definedFixtures: [], baseCore: null, testFiles: [], cfg, ...more });

/** decideSpecDoneChecks on `j`, asserted to accept. */
function accepted(j: CommandJob, more: Partial<SpecDoneChecksInput> = {}): SpecDoneAccept {
  const d = pure(j, (x) => decideSpecDoneChecks(x, checksInput(more)));
  assert.equal(d.kind, 'accept', d.kind === 'refuse-probes' ? d.message : '');
  return d.kind === 'accept' ? d : assert.fail('accepted');
}

test('decideDesignDone refuses the wrong stage before a missing design.md, and otherwise moves the job to spec (#588)', () => {
  assert.deepEqual(decideDesignDone({ stageRefusal: 'not in design', exists: false, dir: '/jobs/j-1' }), { kind: 'refuse', message: 'not in design' });
  assert.deepEqual(decideDesignDone({ stageRefusal: null, exists: false, dir: '/jobs/j-1' }), { kind: 'refuse', message: 'design.md is missing from /jobs/j-1. The design agent must write it.' });
  assert.deepEqual(decideDesignDone({ stageRefusal: null, exists: true, dir: '/jobs/j-1' }), { kind: 'move', to: 'spec', message: 'Design written.' });
});

test('decideSpecDoneStart refuses the wrong stage, then a missing spec.md as sloppy work, and otherwise reads spec.md (#588)', () => {
  assert.deepEqual(decideSpecDoneStart({ stageRefusal: 'not in spec', exists: false, dir: '/d' }), { kind: 'refuse', message: 'not in spec' });
  assert.deepEqual(decideSpecDoneStart({ stageRefusal: null, exists: false, dir: '/d' }), { kind: 'refuse-sloppy', found: [{ kind: 'spec-missing' }], message: 'spec.md is missing from /d. The spec agent must write it.' });
  assert.deepEqual(decideSpecDoneStart({ stageRefusal: null, exists: true, dir: '/d' }), { kind: 'read', file: 'spec.md' });
});

test('decideSpecDoneRead refuses a spec without criteria as sloppy work, and lists the fixtures and test files to read (#588)', () => {
  const none = decideSpecDoneRead('# Spec\n\nNo criteria here.\n');
  assert.equal(none.kind, 'refuse-sloppy');
  assert.ok(none.kind === 'refuse-sloppy' && none.found.length === 1 && none.message.length > 0);
  assert.deepEqual(decideSpecDoneRead(SPEC), { kind: 'gather', fixtures: [], testPaths: [] });
  const cited = decideSpecDoneRead(`${CITED}Tests go in \`test/a.test.mjs\`.\n`);
  assert.deepEqual(cited, { kind: 'gather', fixtures: ['GRILL_1'], testPaths: ['test/a.test.mjs'] });
});

test('decideSpecDoneChecks accepts a clean spec: no estimate read, no sloppy work, the pack written, the spec check next by default (#588)', () => {
  const d = accepted(job());
  assert.equal(d.estimate, null);
  assert.equal(d.overBudget, null);
  assert.equal(d.sizeLine, 'No size estimate read: no ## Size estimate section.');
  assert.equal(d.context.kind, 'write');
  assert.ok(d.context.kind === 'write' && d.context.file.name === 'context.md' && d.context.file.content.startsWith('#'));
  assert.equal(d.route, 'grill', 'cfg.specReview is on by default');
});

test('decideSpecDoneChecks records the estimate with the spec round, and routes by the plan before the config (#588)', () => {
  const d = accepted(job({ specRound: 3 }), { spec: ESTIMATED });
  assert.deepEqual(d.estimate, { added: 12, removed: 3, specRound: 3 });
  assert.deepEqual(Object.keys(d.estimate ?? {}), ['added', 'removed', 'specRound'], 'the key order job.json is saved in');
  assert.equal(d.sizeLine, 'Size estimate: +12 -3.');
  const table: readonly [Record<string, unknown>, boolean, 'grill' | 'accept'][] = [
    [{ plan: { specCheck: true } }, false, 'grill'],
    [{ plan: { specCheck: false } }, true, 'accept'],
    [{ plan: {} }, true, 'accept'],
    [{}, true, 'grill'],
    [{}, false, 'accept'],
  ];
  for (const [more, specReview, route] of table) {
    assert.equal(accepted(job(more), { cfg: { ...DEFAULT_CONFIG, specReview } }).route, route, JSON.stringify({ more, specReview }));
  }
});

test('decideSpecDoneChecks records a spec over budget but under the ceiling once, and names its largest sections (#588)', () => {
  const small: Config = { ...DEFAULT_CONFIG, specSize: { budget: 100, ceiling: 100000 } };
  const d = accepted(job(), { cfg: small });
  const bytes = Buffer.byteLength(SPEC);
  assert.deepEqual(d.overBudget, [{ kind: 'spec-over-budget', detail: `${bytes} bytes, spec round 2` }]);
  assert.match(d.sizeLine, new RegExp(`^No size estimate read: no ## Size estimate section\\.\\nspec\\.md is ${bytes} bytes, over the 100-byte budget \\(specSize\\.budget\\), recorded as sloppy work\\. Largest sections: Decision tables \\d+, Self-check \\d+, Acceptance criteria \\d+\\.$`));
});

test('decideSpecDoneChecks removes the context pack when none is built, saying why (#588)', () => {
  const off: Config = { ...DEFAULT_CONFIG, contextPack: { ...DEFAULT_CONFIG.contextPack, maxBytes: 0 } };
  assert.deepEqual(accepted(job(), { cfg: off }).context, { kind: 'remove', note: ' context.md not written: contextPack.maxBytes is 0.' });
});

test('decideSpecDoneChecks refuses every failing check at once, in the table order, with its probes file (#588)', () => {
  const d = pure(job(), (j) => decideSpecDoneChecks(j, checksInput({ spec: BARE })));
  assert.equal(d.kind, 'refuse-probes');
  if (d.kind !== 'refuse-probes') return;
  assert.equal(d.probes.name, 'probes-2.md');
  assert.deepEqual(d.found, [{ kind: 'spec-checks-refused', detail: 'L39, L41' }]);
  assert.match(d.message, /^spec\.md does not pass the Self-check check \(lesson L39\) and the Decision tables check \(lesson L41\)\. Fix these, listed in probes-2\.md:\n- /);
  assert.match(d.probes.content, /^# Self-check, spec round 2: FAIL\n\nApplies to: every spec with acceptance criteria\.\n\n## Problems\n\n- /);
  assert.match(d.probes.content, /\n# Decision tables, spec round 2: FAIL\n/);
  // One failing check is named alone; a check with a key and no lesson is listed by its key.
  const bug = pure(job({ type: 'bug' }), (j) => decideSpecDoneChecks(j, checksInput()));
  assert.equal(bug.kind, 'refuse-probes');
  if (bug.kind !== 'refuse-probes') return;
  assert.deepEqual(bug.found, [{ kind: 'spec-checks-refused', detail: 'root-cause' }]);
  assert.match(bug.message, /^spec\.md does not pass the Root cause check\. Fix these, listed in probes-2\.md:\n- /);
  // Three or more are listed with commas.
  const three = decideSpecDoneChecks(job({ type: 'bug' }), checksInput({ spec: BARE }));
  assert.ok(three.kind === 'refuse-probes' && three.message.startsWith('spec.md does not pass the Self-check check (lesson L39), the Decision tables check (lesson L41) and the Root cause check.'));
});

test('decideSpecDoneChecks asks the worktree about a cited fixture: defined passes, undefined is refused (#588)', () => {
  assert.equal(accepted(job(), { spec: CITED, definedFixtures: ['GRILL_1'] }).kind, 'accept');
  const d = decideSpecDoneChecks(job(), checksInput({ spec: CITED }));
  assert.ok(d.kind === 'refuse-probes' && d.found[0]?.detail === 'L104', d.kind === 'refuse-probes' ? d.message : 'accepted');
});

test('decideSpecDoneChecks refuses a spec over the ceiling by its spec-size key (#588)', () => {
  const tiny: Config = { ...DEFAULT_CONFIG, specSize: { budget: 50, ceiling: 60 } };
  const d = decideSpecDoneChecks(job(), checksInput({ cfg: tiny }));
  assert.ok(d.kind === 'refuse-probes' && d.found[0]?.detail === 'spec-size' && d.message.startsWith('spec.md does not pass the Spec size check. '));
});

test('decideSpecDoneChecks prints and records a source cited without a name, never refusing; off reads nothing (#728)', () => {
  const spec = `${SPEC}\nDo it as the article says.\n`;
  const d = accepted(job(), { spec });
  assert.deepEqual(d.sourceFlags, [{ kind: 'spec-unnamed-source', detail: '1 citation, spec round 2' }]);
  assert.match(d.sourcesLine, /^Sources: 1 citation names no source \(specSources\.mode flag\), recorded as sloppy work\. .*\n- line \d+: "the article"$/);
  assert.deepEqual([accepted(job()).sourceFlags, accepted(job()).sourcesLine], [null, '']);
  const off = accepted(job(), { spec, cfg: { ...DEFAULT_CONFIG, specSources: { mode: 'off' } } });
  assert.deepEqual([off.sourceFlags, off.sourcesLine], [null, '']);
});

/** The Test plan fields of an accepted spec. */
const pick = (d: SpecDoneAccept) => ({ testPlanFlags: d.testPlanFlags, testPlanLine: d.testPlanLine, testPlan: d.testPlan });

test('decideSpecDoneChecks and the Test plan table under each testPlan.mode (#704)', () => {
  const withPlan = (...rows: string[]): string => `${SPEC}\n## Test plan\n\n| Criterion | Layer | Why |\n|---|---|---|\n${rows.join('\n')}\n`;
  const mode = (m: 'off' | 'flag' | 'block'): Config => ({ ...DEFAULT_CONFIG, testPlan: { ...DEFAULT_CONFIG.testPlan, mode: m } });
  // A clean table: accepted in every mode, nothing printed or recorded as sloppy work, the layers kept with the spec round.
  for (const m of ['flag', 'block'] as const) {
    const d = accepted(job(), { spec: withPlan('| AC1 | integration | it reads the real file |'), cfg: mode(m) });
    assert.deepEqual([d.testPlanFlags, d.testPlanLine, d.testPlan], [null, '', { mode: m, form: 'table', layers: { AC1: ['integration'] }, problems: [], specRound: 2 }], m);
  }
  // No Test plan section under flag (the default): printed, kept on the job, never sloppy work, so no retro is owed for it.
  const none = accepted(job());
  assert.equal(none.testPlanFlags, null);
  assert.match(none.testPlanLine, /^Test plan: 1 problem \(testPlan\.mode flag\):\n- Add a "## Test plan" section: /);
  assert.deepEqual(none.testPlan, { mode: 'flag', form: 'none', layers: {}, problems: ['test-plan-missing'], specRound: 2 });
  assert.equal(none.sizeLine, 'No size estimate read: no ## Size estimate section.', 'the size line is unchanged');
  // A table problem under flag: accepted, printed, and recorded once as sloppy work.
  const manual = accepted(job(), { spec: withPlan('| AC1 | manual | by eye |') });
  assert.deepEqual(manual.testPlanFlags, [{ kind: 'spec-test-plan-flagged', detail: 'test-plan-manual-only, spec round 2' }]);
  assert.match(manual.testPlanLine, /^Test plan: 1 problem \(testPlan\.mode flag\), recorded as sloppy work:\n- AC1 is proven only by a manual check\./);
  // Under block the same problems refuse the spec, as a check named by its key.
  for (const spec of [SPEC, withPlan('| AC1 | manual | by eye |')]) {
    const d = decideSpecDoneChecks(job(), checksInput({ spec, cfg: mode('block') }));
    assert.ok(d.kind === 'refuse-probes' && d.found[0]?.detail === 'test-plan-layers' && d.message.startsWith('spec.md does not pass the Test plan layers check. '), d.kind);
    assert.ok(d.kind === 'refuse-probes' && d.probes.content.startsWith('# Test plan layers, spec round 2: FAIL\n\nApplies to: every spec with acceptance criteria, when testPlan.mode is block.'));
  }
  // Off reads nothing; lesson L88's refusal for a criterion the plan leaves out stands in every mode.
  assert.deepEqual(Object.values(pick(accepted(job(), { cfg: mode('off') }))), [null, '', null]);
  for (const m of ['off', 'flag', 'block'] as const) {
    const d = decideSpecDoneChecks(job(), checksInput({ spec: `${SPEC}\n## Test plan\n\nNothing yet.\n`, cfg: mode(m) }));
    assert.ok(d.kind === 'refuse-probes' && d.found[0]?.detail === 'L88', `${m}: ${d.kind === 'refuse-probes' ? d.message : 'accepted'}`);
  }
});

test('specProbesFile names the anchors that fired and the helper that reached one, or what a check applies to (#588)', () => {
  const probe = { rule: 'r', message: 'm' };
  const via = [{ anchor: 'afterGrill', calls: ['routeGrill'], path: 'src/a.mts' }];
  const file = specProbesFile(job({ specRound: 0 }), [
    { title: 'Boundary probes', anchors: ['afterGrill', 'other'], via, problems: [probe] },
    { title: 'Boundary probes', anchors: [], problems: [probe] },
    { title: 'Self-check', scope: 'every spec', problems: [probe, probe] },
  ]);
  assert.equal(file.name, 'probes-1.md', 'round 0 counts as round 1');
  assert.equal(file.content, [
    '# Boundary probes, spec round 1: FAIL\n\nAnchors that fired: afterGrill (uses routeGrill, which the Plan names; src/a.mts), other.\n\n## Problems\n\n- m\n\nThe format is under "Boundary probes" in `.claude/agents/factory-spec.md`.\n',
    '# Boundary probes, spec round 1: FAIL\n\nAnchors that fired: none (the spec has a Boundary probes section, so it is checked).\n\n## Problems\n\n- m\n\nThe format is under "Boundary probes" in `.claude/agents/factory-spec.md`.\n',
    '# Self-check, spec round 1: FAIL\n\nApplies to: every spec.\n\n## Problems\n\n- m\n- m\n\nThe format is under "Self-check" in `.claude/agents/factory-spec.md`.\n',
  ].join('\n'));
});

test('decideSpecDoneFollowUp says what became of context.md, and sends the spec to the spec check or accepts it (#588)', () => {
  const table = [
    [{ kind: 'written' }, ''],
    [{ kind: 'not-built', note: ' context.md not written: x.' }, ' context.md not written: x.'],
    [{ kind: 'write-failed', code: 'EACCES' }, ' context.md not written: it could not be written (EACCES).'],
  ] as const;
  for (const [context, note] of table) {
    assert.deepEqual(decideSpecDoneFollowUp({ route: 'grill', sizeLine: 'S.', context }), { kind: 'grill', to: 'grill', message: `Spec written. It goes to the spec check next.${note}\nS.` });
    assert.deepEqual(decideSpecDoneFollowUp({ route: 'accept', sizeLine: 'S.', context }), { kind: 'accept', headline: `Spec written.${note}`, sizeLine: 'S.' });
  }
});

test('decideSpecAccepted blocks for a plan review when one is ahead, else goes on to the build; the size line only when non-empty (#588)', () => {
  const plain = pure(job(), (j) => decideSpecAccepted(j, { headline: 'H.', sizeLine: 'S.', cfg }));
  assert.deepEqual(plain, { kind: 'build', message: 'H.\nS.' });
  assert.deepEqual(decideSpecAccepted(job(), { headline: 'H.', sizeLine: '', cfg }), { kind: 'build', message: 'H.' });
  assert.deepEqual(decideSpecAccepted(job(), { headline: 'H.', sizeLine: undefined, cfg }), { kind: 'build', message: 'H.' });
  assert.equal(decideSpecAccepted(job({ planReview: true, planApproved: true }), { headline: 'H.', cfg }).kind, 'build', 'an approved plan needs no review');
  assert.equal(decideSpecAccepted(job(), { headline: 'H.', cfg: { ...cfg, planReview: 'always' } }).kind, 'plan-review', 'the config can ask for one');
  const review = pure(job({ planReview: true }), (j) => decideSpecAccepted(j, { headline: 'H.', sizeLine: 'S.', cfg }));
  assert.equal(review.kind, 'plan-review');
  assert.ok(review.kind === 'plan-review' && review.waitingFor === 'plan' && review.reason.startsWith('Plan review') && review.message === 'H. Waiting for a human to approve the plan.\nS.');
});

test('decideToBuild goes to the acceptance stage only when the plan says acceptance: true (#588)', () => {
  assert.equal(decideToBuild(job({ plan: { acceptance: true } })), 'acceptance');
  for (const plan of [undefined, null, {}, { acceptance: 'true' }, { acceptance: false }]) assert.equal(decideToBuild(job({ plan })), 'build', JSON.stringify(plan));
});

test('decideAcceptanceDoneStart refuses the wrong stage, else reads the folder (#588)', () => {
  assert.deepEqual(decideAcceptanceDoneStart({ stageRefusal: 'no' }), { kind: 'refuse', message: 'no' });
  assert.deepEqual(decideAcceptanceDoneStart({ stageRefusal: null }), { kind: 'read' });
});

test('acceptanceFolder sorts the regular files and lists anything else as a problem, in walk order (#588)', () => {
  assert.deepEqual(acceptanceFolder([
    { path: 'test/b.test.mjs', kind: 'file' },
    { path: 'z-link', kind: 'other' },
    { path: 'test/a.test.mjs', kind: 'file' },
    { path: 'a-sock', kind: 'other' },
  ]), { files: ['test/a.test.mjs', 'test/b.test.mjs'], problems: ['`z-link` is not a regular file: write plain files only.', '`a-sock` is not a regular file: write plain files only.'] });
  assert.deepEqual(acceptanceFolder([]), { files: [], problems: [] });
});

test('decideAcceptanceDone lists the folder problems, the rule problems and taken files in one refusal, else hashes the files (#588)', () => {
  const files = ['test/acceptance-a.test.mjs'];
  assert.deepEqual(decideAcceptanceDone({ files, problems: [], taken: [], dir: '/d/acceptance', cfg: AC_CFG }), { kind: 'hash', files });
  const refused = decideAcceptanceDone({ files, problems: ['P.'], taken: files, dir: '/d/acceptance', cfg: AC_CFG });
  assert.deepEqual(refused, { kind: 'refuse', message: 'The acceptance tests in /d/acceptance cannot be accepted:\n- P.\n- `test/acceptance-a.test.mjs` already exists in the worktree: an acceptance test goes in a new file, so the gate never replaces one of the project\'s own.' });
  assert.deepEqual(decideAcceptanceDone({ files: [], problems: [], taken: [], dir: '/d/acceptance', cfg: AC_CFG }), { kind: 'refuse', message: 'The acceptance tests in /d/acceptance cannot be accepted:\n- The acceptance folder holds no test file: write one test per acceptance criterion.' });
  assert.deepEqual(decideAcceptanceDone({ files, problems: [], taken: [], dir: '/d', cfg }), { kind: 'refuse', message: 'The acceptance tests in /d cannot be accepted:\n- `regression.cmd` is not set or cannot be read, so the gate has no command to run acceptance tests with.' });
});

test('decideAcceptanceRecord records the spec round, files and hashes in that order, and moves the job to build (#588)', () => {
  const one = pure(job({ specRound: 4 }), (j) => decideAcceptanceRecord(j, { files: ['a'], hashes: { a: 'h' } }));
  assert.deepEqual(one, { acceptance: { specRound: 4, files: ['a'], hashes: { a: 'h' } }, to: 'build', note: '1 acceptance test file written', message: 'Acceptance tests written: a.' });
  assert.deepEqual(Object.keys(one.acceptance), ['specRound', 'files', 'hashes']);
  const two = decideAcceptanceRecord(job(), { files: ['a', 'b'], hashes: { a: 'h', b: 'i' } });
  assert.equal(two.note, '2 acceptance test files written');
  assert.equal(two.message, 'Acceptance tests written: a, b.');
});
