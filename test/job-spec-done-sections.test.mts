// End-to-end tests of the job program: spec-done's section checks (Tests that change, Never throws, Docs that change, Decision tables, Known gaps, Root cause, Tool probes) and its sloppy-work records, in factory/cli/job/spec.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DEFAULT_CONFIG } from '../factory/lib/core.mts';
import {
  BARE_CRITERIA,
  BUILD_NOTE,
  CLEAR_GRILL,
  CRITERIA,
  PROBES_BEYOND,
  READABLE_GRILL,
  ROOT_CAUSE,
  SELF_CHECK,
  UNTRACED_CRITERIA,
} from './job-fixtures.mts';
import {
  jobText,
  makeRepo,
  present,
  refusals,
  sloppyOf,
  specDone,
  toBuild,
  unrecorded,
  worktreeOf,
} from './job-harness.mts';
import type { Repo, RepoConfig } from './job-harness.mts';

const UNDECIDED_CRITERIA = `${BARE_CRITERIA}${SELF_CHECK}`;

// The two messages missingTestImpact gives a spec whose Plan names probes.anchors and that has no Tests that change section.
const TESTS_CHANGE_MISSING = 'Lesson L91: the Plan changes probes.anchors, whose whole value or order tests pin. Add a "## Tests that change" section: a table with the header | Name | Where | Change |, then |---|---|---|, and for each name the Plan changes, one row per test or bench line that asserts on it (a file in a code span, then its new expected value), or one row with Where none and the search you ran in a code span. See "Tests that change" in .claude/agents/factory-spec.md.';
const TESTS_CHANGE_ROW_MISSING = 'Plan changes probes.anchors but ## Tests that change lists no assertion on it; grep test/ and bench/cases/ for deepEqual and fixtures on probes.anchors and give each line its new value. See "Tests that change" in .claude/agents/factory-spec.md.';

test('Tests that change: spec-done refuses a Plan naming probes.anchors without the section, writes probes-1.md, and a listed spec moves on (#256 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Untested change', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const plan = ['# Spec', '', '## Plan', 'Append a name to `probes.anchors`.', ''];
    r.jobFile(id, 'spec.md', `${plan.join('\n')}${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L91']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Tests that change check (lesson L91). Fix these, listed in probes-1.md:\n- ${TESTS_CHANGE_MISSING}\n- ${TESTS_CHANGE_ROW_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Tests that change, spec round 1: FAIL', '', 'Anchors that fired: probes.anchors.', '', '## Problems', '',
      `- ${TESTS_CHANGE_MISSING}`, `- ${TESTS_CHANGE_ROW_MISSING}`, '', 'The format is under "Tests that change" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    const section = ['', '## Tests that change', '', '| Name | Where | Change |', '|---|---|---|', '| `probes.anchors` | none | `grep -rn probes.anchors test` |', ''];
    r.jobFile(id, 'spec.md', `${[...plan, ...section].join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L91']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Tests that change: spec-done names all four failed checks in one sentence and one probes file (#256 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Four failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const trace = DEFAULT_CONFIG.probes.traceAnchors[0];
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`${trace}\` and \`afterGrill\`, and list it in \`probes.anchors\`.\n${UNTRACED_CRITERIA}`);
    const four = r.job('spec-done', id);
    assert.equal(four.code, 1);
    assert.ok(four.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14), the Self-check check (lesson L39) and the Tests that change check (lesson L91). Fix these, listed in probes-1.md:'), four.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39, L91']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Boundary probes, spec round 1: FAIL', '# I/O trace, spec round 1: FAIL', '# Self-check, spec round 1: FAIL', '# Tests that change, spec round 1: FAIL']);
    assert.equal(present(blocks[3]).split('\n').filter(Boolean)[1], 'Anchors that fired: probes.anchors.');
    assert.ok(present(blocks[2]).endsWith('`.claude/agents/factory-spec.md`.\n'), 'blocks are joined by a blank line');
  } finally { r.cleanup(); }
});

// The two messages missingNullSafety gives a spec that says parseRow never throws and calls it nowhere in its criteria.
const NULL_CALL_MISSING = 'Lesson L78: the spec says each of parseRow never throws. No code span or code block line of the acceptance criteria holds `parseRow(` with null after it. Add `parseRow(null)`, or null inside the argument it takes whole, to a criterion with the result it gives. See "Never throws" in .claude/agents/factory-spec.md.';
const NULL_ARRAY_CALL_MISSING = 'No code span or code block line of the acceptance criteria holds `parseRow(` with [null] after it. Add `parseRow([null])`, or [null] inside the argument it takes whole, to a criterion with the result it gives. See "Never throws" in .claude/agents/factory-spec.md.';
const NEVER_THROWS_PLAN = ['# Spec', '', '## Plan', '1. Add `parseRow(line)`; it never throws.'];
// The check is off by default (human feedback on job 239); a project opts in through probes.throwClaims, as this repository does.
const NEVER_THROWS_ON = { probes: { throwClaims: ['never throw', 'does not throw', "doesn't throw", 'must not throw', 'cannot throw', 'nothing throws', 'without throwing'] } };

test('Never throws: spec-done refuses a claim with no null and [null] calls, writes probes-1.md, and a spec with both moves on (#239 AC12)', () => {
  const r = makeRepo(NEVER_THROWS_ON);
  try {
    const id = toBuild(r, 'Null-unsafe claim', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `${NEVER_THROWS_PLAN.join('\n')}${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L78']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Never throws check (lesson L78). Fix these, listed in probes-1.md:\n- ${NULL_CALL_MISSING}\n- ${NULL_ARRAY_CALL_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Never throws, spec round 1: FAIL', '', 'Anchors that fired: parseRow.', '', '## Problems', '',
      `- ${NULL_CALL_MISSING}`, `- ${NULL_ARRAY_CALL_MISSING}`, '', 'The format is under "Never throws" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    const fixed = [...NEVER_THROWS_PLAN, '', '## Acceptance criteria', '- [ ] AC1: `parseRow(null)` and `parseRow([null])` give [].', '',
      '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `a.txt` | none |',
      '', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |'];
    r.jobFile(id, 'spec.md', fixed.join('\n'));
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L78']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Never throws: spec-done names the Self-check and Never throws checks in one sentence and one probes file (#239 AC13)', () => {
  const r = makeRepo(NEVER_THROWS_ON);
  try {
    const id = toBuild(r, 'Two failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${NEVER_THROWS_PLAN.join('\n')}${UNTRACED_CRITERIA}`);
    const two = r.job('spec-done', id);
    assert.equal(two.code, 1);
    assert.ok(two.out.includes('spec.md does not pass the Self-check check (lesson L39) and the Never throws check (lesson L78). Fix these, listed in probes-1.md:'), two.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L39, L78']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Self-check, spec round 1: FAIL', '# Never throws, spec round 1: FAIL']);
    assert.equal(present(blocks[1]).split('\n').filter(Boolean)[1], 'Anchors that fired: parseRow.');
  } finally { r.cleanup(); }
});

test('Never throws: a project that does not opt in moves on with the same claim (#239, human feedback 2)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Claim with the check off', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${NEVER_THROWS_PLAN.join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), []);
  } finally { r.cleanup(); }
});

// The message missingDocImpact gives a spec whose Plan names job.mjs and that has no Docs that change section.
const DOCS_CHANGE_MISSING = 'Lesson L51: the Plan names job.mjs, whose behaviour the documentation describes line by line. Add a "## Docs that change" section: a table with the header | Name | Where | New text |, then |---|---|---|, one row with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes, and one row per documentation line that changes (its file in a code span, then the line\'s new text). See "Docs that change" in .claude/agents/factory-spec.md.';
const DOCS_PLAN = ['# Spec', '', '## Plan', 'Change a refusal in `factory/bin/job.mjs`.'];
// The check is off by default; a project opts in through probes.docAnchors, as this repository does.
const DOCS_ON = { probes: { docAnchors: ['job.mjs', 'decideLoopStall', 'decideFastLane'] } };

test('Docs that change: spec-done refuses a Plan naming job.mjs without the section, writes probes-1.md, and a spec with a search row moves on (#215 AC11)', () => {
  const r = makeRepo(DOCS_ON);
  try {
    const id = toBuild(r, 'Undocumented change', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `${DOCS_PLAN.join('\n')}${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L51']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Docs that change check (lesson L51). Fix these, listed in probes-1.md:\n- ${DOCS_CHANGE_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Docs that change, spec round 1: FAIL', '', 'Anchors that fired: job.mjs.', '', '## Problems', '',
      `- ${DOCS_CHANGE_MISSING}`, '', 'The format is under "Docs that change" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    const section = ['', '## Docs that change', '', '| Name | Where | New text |', '|---|---|---|', '| `spec-done` | search | `grep -rn spec-done README.md docs` |'];
    r.jobFile(id, 'spec.md', `${[...DOCS_PLAN, ...section].join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L51']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Docs that change: spec-done names all five failed checks in one sentence and one probes file (#215 AC12)', () => {
  const r = makeRepo(DOCS_ON);
  try {
    const id = toBuild(r, 'Five failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const trace = DEFAULT_CONFIG.probes.traceAnchors[0];
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`${trace}\` and \`afterGrill\` in \`job.mjs\`, and list it in \`probes.anchors\`.\n${UNTRACED_CRITERIA}`);
    const five = r.job('spec-done', id);
    assert.equal(five.code, 1);
    assert.ok(five.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14), the Self-check check (lesson L39), the Tests that change check (lesson L91) and the Docs that change check (lesson L51). Fix these, listed in probes-1.md:'), five.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39, L91, L51']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Boundary probes, spec round 1: FAIL', '# I/O trace, spec round 1: FAIL', '# Self-check, spec round 1: FAIL', '# Tests that change, spec round 1: FAIL', '# Docs that change, spec round 1: FAIL']);
    assert.equal(present(blocks[4]).split('\n').filter(Boolean)[1], 'Anchors that fired: job.mjs.');
  } finally { r.cleanup(); }
});

test('Docs that change: a project that does not opt in moves on with the same Plan (#215 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Plan with the check off', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${DOCS_PLAN.join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), []);
  } finally { r.cleanup(); }
});

// The message missingDecisionTables gives a spec with criteria and no Decision tables section.
const DECISION_TABLES_MISSING = 'Lesson L41: a spec that classifies inputs says what happens when the classifying call throws and which row wins when two apply. Add a "## Decision tables" section: a table with the header | Table | Throws | Overlap |, then |---|---|---|, and one row per decision table or classifier in the spec, citing in Throws the acceptance criterion that pins what happens when the classifying call throws and in Overlap the one that pins which row wins when two apply, or writing does not apply and the reason. A spec that classifies nothing has the one row | none | <why nothing is classified> | does not apply |. See "Decision tables" in .claude/agents/factory-spec.md.';

test('Decision tables: spec-done refuses a spec without the section, writes probes-1.md, and a spec with it moves on (#216 AC10)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Undecided spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `# Spec\n${UNDECIDED_CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L41']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Decision tables check (lesson L41). Fix these, listed in probes-1.md:\n- ${DECISION_TABLES_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Decision tables, spec round 1: FAIL', '', 'Applies to: every spec with acceptance criteria.', '', '## Problems', '',
      `- ${DECISION_TABLES_MISSING}`, '', 'The format is under "Decision tables" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L41']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Decision tables: spec-done names all six failed checks in one sentence and one probes file, Decision tables last (#216 AC11)', () => {
  const r = makeRepo(NEVER_THROWS_ON);
  try {
    const id = toBuild(r, 'Six failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const trace = DEFAULT_CONFIG.probes.traceAnchors[0];
    const plan = [...NEVER_THROWS_PLAN.slice(0, 3), `1. Add \`parseRow(line)\`; it never throws. Call it from \`${trace}\` and \`afterGrill\`, and list it in \`probes.anchors\`.`];
    r.jobFile(id, 'spec.md', `${plan.join('\n')}${BARE_CRITERIA}`);
    const six = r.job('spec-done', id);
    assert.equal(six.code, 1);
    assert.ok(six.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14), the Self-check check (lesson L39), the Tests that change check (lesson L91), the Never throws check (lesson L78) and the Decision tables check (lesson L41). Fix these, listed in probes-1.md:'), six.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39, L91, L78, L41']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['Boundary probes', 'I/O trace', 'Self-check', 'Tests that change', 'Never throws', 'Decision tables'].map((t) => `# ${t}, spec round 1: FAIL`));
    assert.equal(present(blocks[5]).split('\n').filter(Boolean)[1], 'Applies to: every spec with acceptance criteria.');
  } finally { r.cleanup(); }
});

// The Known gaps check (lesson L119): this repository's config turns it on, and DG is the design document's text.
const KNOWN_GAPS_ON = { probes: { knownGaps: 'factory/DESIGN.md' } };
const KNOWN_GAPS_DG = '# Design\n\n## Known gaps\n\n- **Exports are not streamed.** A large export is built in memory.\n';
const KNOWN_GAPS_SPEC = `# Spec\n${CRITERIA}\n## Out of scope\n\n- Streaming large exports.\n`;
const KNOWN_GAPS_UNCOVERED = 'Lesson L119: each limit a spec accepts gets a bullet under "## Known gaps" in factory/DESIGN.md, quoted in an acceptance criterion, or says why it is no gap. The Out of scope item "Streaming large exports." records a limit with no Known gaps bullet. Cite an acceptance criterion that names factory/DESIGN.md, says Known gaps and quotes the bullet\'s text in a code span of at least 20 letters, or write no gap: and the reason in at least 20 letters. See "Known gaps" in .claude/agents/factory-spec.md.';
const writeDesign = (r: Repo, id: string, make = (file: string): void => writeFileSync(file, KNOWN_GAPS_DG)) => {
  const file = join(worktreeOf(r.state(id)), 'factory', 'DESIGN.md');
  mkdirSync(dirname(file), { recursive: true });
  make(file);
};

test('Known gaps: spec-done refuses an uncovered item, writes probes-1.md, and a no gap: reason moves on (#337 AC13)', () => {
  const r = makeRepo(KNOWN_GAPS_ON);
  try {
    const id = toBuild(r, 'Unrecorded gap', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    writeDesign(r, id);
    r.jobFile(id, 'spec.md', KNOWN_GAPS_SPEC);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L119']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Known gaps check (lesson L119). Fix these, listed in probes-1.md:\n- ${KNOWN_GAPS_UNCOVERED}`), refused.out);
    assert.deepEqual(readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\r?\n/), [
      '# Known gaps, spec round 1: FAIL', '', 'Applies to: every spec, when probes.knownGaps names a file with a ## Known gaps heading.', '', '## Problems', '',
      `- ${KNOWN_GAPS_UNCOVERED}`, '', 'The format is under "Known gaps" in `.claude/agents/factory-spec.md`.', '',
    ]);
    r.jobFile(id, 'spec.md', KNOWN_GAPS_SPEC.replace('- Streaming large exports.', '- Streaming large exports. no gap: the tests write one small file and stop.'));
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L119']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Known gaps: spec-done stays silent without a readable document or with the key unset (#337 AC14)', () => {
  const cases = [
    ['no file', KNOWN_GAPS_ON, () => {}],
    ['a directory', KNOWN_GAPS_ON, (r, id) => writeDesign(r, id, (file) => { mkdirSync(file); })],
    ['the key unset', {}, (r, id) => writeDesign(r, id)],
  ] satisfies [string, RepoConfig, (r: Repo, id: string) => void][];
  for (const [label, config, setup] of cases) {
    const r = makeRepo(config);
    try {
      const id = toBuild(r, `Silent ${label}`, undefined, 'feature');
      const dir = join(r.root, 'factory', 'jobs', id);
      setup(r, id);
      r.jobFile(id, 'spec.md', KNOWN_GAPS_SPEC);
      assert.equal(r.job('spec-done', id).code, 0, label);
      assert.equal(r.state(id).stage, 'grill', label);
      assert.deepEqual(refusals(dir), [], label);
    } finally { r.cleanup(); }
  }
});

// The message missingRootCause gives a bug spec with no Root cause section.
const RC_MISSING = 'A bug spec names the cause of the bug and why the planned change removes it, not only the symptom. Add a "## Root cause" section. The section holds three column-0 list items, each once and each saying something: "- Reproduction: <how the bug was reproduced>", "- Cause: <why it happens, in the code>" and "- Why the fix removes it: <why the planned change removes that cause>". See "Root cause" in .claude/agents/factory-spec.md.';

test('Root cause: spec-done refuses a bug spec without the section, writes probes-1.md, and a spec with it moves on (#108 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Rootless bug', undefined, 'bug');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'root-cause']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Root cause check. Fix these, listed in probes-1.md:\n- ${RC_MISSING}`), refused.out);
    assert.ok(!refused.out.includes('(lesson'), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Root cause, spec round 1: FAIL', '', 'Applies to: bug jobs.', '', '## Problems', '',
      `- ${RC_MISSING}`, '', 'The format is under "Root cause" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${ROOT_CAUSE}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'root-cause']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Root cause: spec-done does not ask a feature or chore spec for the section (#108 AC13)', () => {
  const r = makeRepo();
  try {
    for (const type of ['feature', 'chore']) {
      const id = toBuild(r, `No root cause, ${type}`, undefined, type);
      assert.equal(r.job('spec-done', id).code, 0, type);
      if (type === 'feature') assert.equal(r.state(id).stage, 'grill');
    }
  } finally { r.cleanup(); }
});

test('Root cause: spec-done names a check with a lesson and one without in one sentence (#108 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Undecided rootless bug', undefined, 'bug');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `# Spec\n${UNDECIDED_CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1);
    assert.ok(refused.out.includes('spec.md does not pass the Decision tables check (lesson L41) and the Root cause check. Fix these, listed in probes-1.md:'), refused.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L41, root-cause']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Decision tables, spec round 1: FAIL', '# Root cause, spec round 1: FAIL']);
    assert.equal(present(blocks[1]).split('\n').filter(Boolean)[1], 'Applies to: bug jobs.');
  } finally { r.cleanup(); }
});

test('spec-done still refuses when its sloppy-work record cannot be saved, and leaves job.json as it was', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unsaved record', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    mkdirSync(join(dir, 'job.json.tmp'));
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nChange \`afterGrill\`.\n${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /spec\.md does not pass the Boundary probes check \(lesson L10\)\. Fix these, listed in probes-1\.md:\n- Lesson L10[^\n]*\nThe sloppy-work record could not be saved \([A-Za-z]+\)\./);
    assert.equal(readFileSync(join(dir, 'job.json'), 'utf8'), before);
  } finally { r.cleanup(); }
});

test('spec-done records a missing spec.md as the spec writer\'s sloppy work, and a later spec passes (#241 AC8)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Missing spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const spec = jobText(r, id, 'spec.md');
    rmSync(join(dir, 'spec.md'));
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, refused.out.trim(), r.state(id).stage], [1, `ERROR: spec.md is missing from ${dir}. The spec agent must write it.`, 'spec']);
    assert.deepEqual(unrecorded(dir), unrecorded(before), 'nothing changes but the record');
    assert.deepEqual(sloppyOf(r, id), [['spec-missing', 'spec', 1, undefined]]);
    r.jobFile(id, 'spec.md', spec);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.deepEqual(sloppyOf(r, id), [['spec-missing', 'spec', 1, undefined]], 'a passing spec-done adds nothing');
  } finally { r.cleanup(); }
});

test('a refusal that is the caller\'s mistake records no sloppy work (#241 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Caller mistakes', undefined, 'feature');
    const refuses = (args: string[], message: RegExp) => {
      const before = r.state(id).sloppyWork;
      const out = r.job(...args);
      assert.deepEqual([out.code, r.state(id).sloppyWork], [1, before], `${args.join(' ')}: ${out.out}`);
      assert.match(out.out, message, args.join(' '));
    };
    refuses(['verdict', id, 'code', 'pass'], /is in "spec", but this command needs: review/);
    assert.equal(r.job('spec-done', id).code, 0);
    refuses(['grill', id, '--result', 'maybe'], /--result must be clear, revise or ask/);
    refuses(['grill', id], /--result must be clear, revise or ask/);
    refuses(['verdict', id, 'code', 'pass'], /is in "grill", but this command needs: review/);
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    assert.equal(r.state(id).stage, 'review');
    refuses(['verdict', id, 'nobody', 'pass'], /"nobody" is not a reviewer on this job/);
    refuses(['verdict', id, 'code', 'maybe'], /Verdict must be pass or fail/);
    assert.deepEqual(r.state(id).sloppyWork, []);
  } finally { r.cleanup(); }
});

test('verdict still refuses a missing review file when its sloppy-work record cannot be saved (#241 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unsaved verdict record');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    mkdirSync(join(dir, 'job.json.tmp'));
    const refused = r.job('verdict', id, 'code', 'pass');
    assert.equal(refused.code, 1);
    const lines = refused.out.trim().split(/\r?\n/);
    assert.deepEqual(lines.slice(0, -1), [`ERROR: review-1-code.md is missing from ${dir}. The reviewer must write its findings there first.`]);
    assert.match(present(lines.at(-1)), /^The sloppy-work record could not be saved \([A-Za-z]+\)\.$/);
    assert.equal(readFileSync(join(dir, 'job.json'), 'utf8'), before);
  } finally { r.cleanup(); }
});

test('Boundary probes: a diff that edits a skip rule fails the gate until the build note adds a probe', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r);
    specDone(r, id);
    r.commit(id, 'rules.js', 'export function decideApproval() { return true; }\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /## Acceptance criteria evidence[\s\S]*Rule anchors \(lesson L10\): decideApproval from the diff\. The spec has no Boundary probes section\.\n\n- build-1\.md needs a "## Probes beyond the spec"/);
    r.jobFile(id, 'build-1.md', `${BUILD_NOTE}\n${PROBES_BEYOND}`);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- claims about another tool (lesson L68, #449)

test('Tool probes: spec-done refuses a claim about how a tool treats an input until a probe row records the command and its output (#449)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Keep diagram semicolons');
    const spec = readFileSync(join(r.root, 'factory', 'jobs', id, 'spec.md'), 'utf8');
    r.jobFile(id, 'spec.md', `${spec}\n## Assumptions\n- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.\n`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /the Tool probes check \(lesson L68\)/, refused.out);
    assert.ok(jobText(r, id, 'probes-1.md').includes('# Tool probes, spec round 1: FAIL'));
    r.jobFile(id, 'spec.md', `${spec}\n## Tool probes\n| Tool | Command | Output |\n|---|---|---|\n| mermaid | \`node test/tools/mermaid-oracle.mjs --file p.md\` | \`1 diagram: 1 parses, 0 fails, 0 errors\` |\n\n## Assumptions\n- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.\n`);
    const done = r.job('spec-done', id);
    assert.equal(done.code, 0, done.out);
  } finally { r.cleanup(); }
});

test('Tool probes: grill refuses a spec check that lets a no-answer probe row pass unasked, until it asks a person or cites what answers it (#508)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Keep diagram semicolons', undefined, 'feature');
    const spec = readFileSync(join(r.root, 'factory', 'jobs', id, 'spec.md'), 'utf8');
    r.jobFile(id, 'spec.md', `${spec}\n## Tool probes\n| Tool | Command | Output |\n|---|---|---|\n| mermaid | \`node test/tools/mermaid-oracle.mjs --file p.md\` | no answer: the oracle could not download mermaid |\n\n## Assumptions\n- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.\n`);
    assert.equal(r.job('spec-done', id).code, 0, 'spec-done accepts a no-answer row');
    const dir = join(r.root, 'factory', 'jobs', id);
    for (const result of ['clear', 'revise']) {
      // A clear file may list no item (#636), so the clear call gets one without the gap.
      r.jobFile(id, 'grill-1.md', result === 'clear' ? CLEAR_GRILL : READABLE_GRILL);
      const out = r.job('grill', id, '--result', result);
      assert.deepEqual([out.code, r.state(id).stage], [1, 'grill'], result);
      assert.ok(out.out.includes('the "## Tool probes" row of spec.md for mermaid says no answer, and grill-1.md neither asks a person about it nor names what answers it.'), out.out);
    }
    assert.deepEqual(refusals(dir), [['grill-refused', 'tool probes'], ['grill-refused', 'tool probes']]);
    r.jobFile(id, 'grill-1.md', READABLE_GRILL.replace('The claim about `src/app.js` holds.', 'mermaid accepts the semicolon: https://mermaid.js.org/syntax/flowchart.html says so.'));
    const done = r.job('grill', id, '--result', 'revise');
    assert.equal(done.code, 0, done.out);
  } finally { r.cleanup(); }
});
