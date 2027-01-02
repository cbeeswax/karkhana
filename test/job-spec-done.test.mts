// End-to-end tests of the job program: spec-done: the project profile, spec size, Boundary probes, I/O trace, plan callers, Self-check and the context pack, in factory/cli/job/spec.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { FX_PACK, FX_SPEC, FX_SRC } from './context-pack-fixtures.mts';
import {
  CLEAR_GRILL,
  CRITERIA,
  PROBED_SPEC,
  PROBES_BEYOND,
  READABLE_GRILL,
  SECTIONS_CHECKED,
  UNREADABLE_CLAIM,
  UNREADABLE_GRILL,
  UNTRACED_CRITERIA,
} from './job-fixtures.mts';
import {
  firstLine,
  makeRepo,
  packJob,
  present,
  refusals,
  reviseSpec,
  specRound1,
  stage,
  str,
  toBuild,
  unrecorded,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

test('project profile (#470): a job gets profile.md once, from its base, and every brief points to it; maxBytes 0 writes none', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Profile a job');
    const dir = join(r.root, 'factory', 'jobs', id);
    const profile = readFileSync(join(dir, 'profile.md'), 'utf8');
    assert.match(profile, /^# Project profile\n/);
    assert.match(profile, /## Checks the gate runs\n/);
    assert.match(profile, /## Commit subjects\n\n/);
    for (const name of readdirSync(dir).filter((n) => /^brief(?:-[a-z]+)?\.md$/.test(n))) assert.match(readFileSync(join(dir, name), 'utf8'), /\n## Project profile\n\n`profile\.md` in this folder/, name);
    writeFileSync(join(dir, 'profile.md'), 'kept\n');
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(readFileSync(join(dir, 'profile.md'), 'utf8'), 'kept\n', 'written once: a later brief does not rewrite it');
  } finally { r.cleanup(); }
  const off = makeRepo({ profile: { maxBytes: 0 } });
  try {
    const id = toBuild(off, 'No profile');
    const dir = join(off.root, 'factory', 'jobs', id);
    assert.equal(existsSync(join(dir, 'profile.md')), false);
    assert.doesNotMatch(readFileSync(join(dir, 'brief.md'), 'utf8'), /## Project profile/);
  } finally { off.cleanup(); }
});

test('spec size (#471): spec-done refuses a spec over specSize.ceiling with its largest sections, and accepts one over budget as sloppy work', () => {
  const base = `# Spec\n\n## Plan\nEdit \`src/a.js\`.\n${CRITERIA}`;
  const budget = Buffer.byteLength(base) + 500;
  const r = makeRepo({ specSize: { budget, ceiling: budget + 2000 } });
  try {
    const id = toBuild(r, 'Size a spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${base}\n## Notes\n\n${'n'.repeat(3000)}\n`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /the Spec size check/);
    assert.match(refused.out, new RegExp(`over the ${budget + 2000}-byte ceiling \\(specSize\\.ceiling; the budget is ${budget}\\)\\..*Largest sections: Notes \\d+`));
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'spec-size']]);
    assert.equal(r.state(id).stage, 'spec');

    r.jobFile(id, 'spec.md', `${base}\n## Notes\n\n${'n'.repeat(1000)}\n`);
    const accepted = r.job('spec-done', id);
    assert.equal(accepted.code, 0, accepted.out);
    assert.match(accepted.out, new RegExp(`spec\\.md is \\d+ bytes, over the ${budget}-byte budget \\(specSize\\.budget\\), recorded as sloppy work\\. Largest sections: Notes \\d+`));
    const [, over] = refusals(dir);
    assert.equal(present(over)[0], 'spec-over-budget');
    assert.match(str(present(over)[1]), /^\d+ bytes, spec round 1$/);
    assert.notEqual(r.state(id).stage, 'spec');
  } finally { r.cleanup(); }
});

test('spec size (#471): a spec under budget is accepted with no size line and nothing recorded', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Size a small spec', undefined, 'feature');
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nEdit \`src/a.js\`.\n${CRITERIA}`);
    const out = r.job('spec-done', id);
    assert.equal(out.code, 0, out.out);
    assert.doesNotMatch(out.out, /byte budget/);
    assert.equal((r.state(id).sloppyWork ?? []).some((e) => e.kind === 'spec-over-budget'), false);
  } finally { r.cleanup(); }
});

test('unnamed sources (#728): spec-done prints a source cited by a bare phrase, still accepts the spec, and records it once; off prints nothing', () => {
  const spec = `# Spec\n\n## Goal\n\nDo what the article says.\n\nThe RFC 9110 rules apply.\n\n## Plan\n\nDo it as the paper and the study suggest.\n\nEdit \`src/a.js\` as the paper says.\n${CRITERIA}`;
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Cite a source', undefined, 'feature');
    r.jobFile(id, 'spec.md', spec);
    const out = r.job('spec-done', id);
    assert.equal(out.code, 0, out.out);
    assert.ok(out.out.includes('Sources: 3 citations name no source (specSources.mode flag), recorded as sloppy work. Name each source with its title and a link, issue number or file path in the same paragraph:\n- line 5: "the article"\n- line 11: "the paper"\n- line 11: "the study"'), out.out);
    assert.notEqual(r.state(id).stage, 'spec', 'a flag, never a refusal');
    const found = (r.state(id).sloppyWork ?? []).filter((e) => e.kind === 'spec-unnamed-source');
    assert.deepEqual(found.map((e) => e.detail), ['3 citations, spec round 1']);
  } finally { r.cleanup(); }
  const off = makeRepo({ specSources: { mode: 'off' } });
  try {
    const id = toBuild(off, 'Cite a source quietly', undefined, 'feature');
    off.jobFile(id, 'spec.md', spec);
    const out = off.job('spec-done', id);
    assert.equal(out.code, 0, out.out);
    assert.doesNotMatch(out.out, /Sources:/);
    assert.equal((off.state(id).sloppyWork ?? []).some((e) => e.kind === 'spec-unnamed-source'), false);
  } finally { off.cleanup(); }
});

test('Boundary probes: spec-done refuses until the probes pass, grill needs a new probe, and a clear spec that broke goes back', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change a skip rule', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nChange \`afterGrill\`.\n${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10']]);
    assert.match(refused.out, /Lesson L10: the spec names afterGrill.*"## Boundary probes"/);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /Anchors that fired: afterGrill\.\n\n## Problems\n\n- Lesson L10[^\n]*\n\nThe format is under "Boundary probes" in `\.claude\/agents\/factory-spec\.md`/);
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    for (const result of ['clear', 'revise', 'ask']) {
      r.jobFile(id, 'grill-1.md', `# Spec check\n\nchecked\n\n${SECTIONS_CHECKED}`);
      const g = r.job('grill', id, '--result', result);
      assert.deepEqual([g.code, r.state(id).stage], [1, 'grill'], result);
      assert.match(g.out, /grill-1\.md needs a "## Probes beyond the spec"/);
    }
    const four = [['spec-checks-refused', 'L10'], ['grill-refused', 'probes beyond'], ['grill-refused', 'probes beyond, format'], ['grill-refused', 'probes beyond, format']];
    assert.deepEqual(refusals(dir), four);
    r.jobFile(id, 'grill-1.md', `# Spec check\n\n${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    rmSync(join(dir, 'spec.md'));
    assert.match(r.job('grill', id, '--result', 'clear').out, /spec\.md is missing/);
    assert.deepEqual(refusals(dir), four, 'grill finding no spec.md records nothing');
    const broken = PROBED_SPEC.replace('| n=0 | 0 rows | hold |\n', '');
    r.jobFile(id, 'spec.md', broken);
    assert.match(r.job('grill', id, '--result', 'clear').out, /must address probes-1\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, present(r.state(id).history.at(-1)).note], ['spec', 2, 'spec has gaps: see probes-1.md']);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /covers `n=0`/);
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'spec.md', PROBED_SPEC.replace('| n=max | 9999 rows | pass |\n', ''));
    r.jobFile(id, 'grill-2.md', `${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    assert.match(r.job('grill', id, '--result', 'clear').out, /Boundary probes still fail\. See probes-2\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);
    assert.match(present(r.state(id).blockedReason), /probes-2\.md/);
    assert.doesNotMatch(present(r.state(id).blockedReason), /grill-2\.md|Answer the questions/);
  } finally { r.cleanup(); }
});

test('spec check: grill refuses a revise or ask file the factory cannot read, and accepts it as clear', () => {
  const r = makeRepo();
  try {
    const header = 'grill-1.md is not in the format the factory reads (see "Output" in .claude/agents/factory-grill.md). Rewrite it; it has:';
    const problem = `- the spec check file has content the factory does not read under "## Claims checked": "${UNREADABLE_CLAIM}"`;
    const id = toBuild(r, 'Unreadable spec check', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'grill-1.md', UNREADABLE_GRILL);
    for (const result of ['revise', 'ask']) {
      const g = r.job('grill', id, '--result', result);
      assert.deepEqual([g.code, unrecorded(dir)], [1, unrecorded(before)], `${result}: refused, no state change but the record`);
      assert.ok(g.out.includes(`ERROR: ${header}\n${problem}\n`), `${result}: ${g.out}`);
      assert.deepEqual(g.out.split('\n').filter((l) => l.startsWith('- ')), [problem], `${result}: one problem`);
      for (const root of [r.root, tmpdir(), homedir()]) assert.ok(!g.out.includes(root), `${result}: no local root`);
    }
    const twoFormat = [['grill-refused', 'format'], ['grill-refused', 'format']];
    assert.deepEqual(refusals(dir), twoFormat);
    // The same unreadable Claims checked line, in a file with no item, as a clear file must be (#636).
    r.jobFile(id, 'grill-1.md', CLEAR_GRILL.replace('The claim about `src/app.js` holds.', UNREADABLE_CLAIM));
    assert.match(r.job('grill', id, '--result', 'clear').out, /Spec check passed/, 'a clear file is not read');
    assert.deepEqual(refusals(dir), twoFormat, 'an accepted grill adds nothing');

    const ok = toBuild(r, 'Readable spec check', undefined, 'feature');
    assert.equal(r.job('spec-done', ok).code, 0);
    r.jobFile(ok, 'grill-1.md', READABLE_GRILL);
    const g = r.job('grill', ok, '--result', 'revise');
    assert.equal(g.code, 0, g.out);
    assert.match(g.out, /gaps the spec writer can close/);
    assert.deepEqual([r.state(ok).stage, r.state(ok).specRound], ['spec', 2]);

    const probed = toBuild(r, 'Readable spec check with probes', undefined, 'feature');
    r.jobFile(probed, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', probed).code, 0);
    r.jobFile(probed, 'grill-1.md', READABLE_GRILL);
    assert.equal(r.job('grill', probed, '--result', 'revise').code, 0, 'the Probes beyond row first([]) is new to PROBED_SPEC');

    const both = toBuild(r, 'Unreadable spec check without probes', undefined, 'feature');
    r.jobFile(both, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', both).code, 0);
    const bothDir = join(r.root, 'factory', 'jobs', both);
    const bothBefore = readFileSync(join(bothDir, 'job.json'), 'utf8');
    r.jobFile(both, 'grill-1.md', UNREADABLE_GRILL.slice(0, UNREADABLE_GRILL.indexOf('## Probes beyond the spec')));
    const refused = r.job('grill', both, '--result', 'revise');
    assert.deepEqual([refused.code, unrecorded(bothDir)], [1, unrecorded(bothBefore)], 'refused, no state change but the record');
    assert.deepEqual(refusals(bothDir), [['grill-refused', 'probes beyond, format']]);
    assert.match(refused.out, new RegExp(`^ERROR: grill-1\\.md needs a "## Probes beyond the spec"[^\\n]*\\n${header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n- [^\\n]+\\n$`));
  } finally { r.cleanup(); }
});

test('I/O trace: spec-done refuses a spec naming tryMerge without a trace, then with both checks failing, then passes', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change the merge flow', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const TRACE = '\n## I/O trace\n\n1. `tryMerge` pushes the branch.\n';
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\`.\n${CRITERIA}`);
    const traceOnly = r.job('spec-done', id);
    assert.deepEqual([traceOnly.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L14']]);
    assert.match(traceOnly.out, /spec\.md does not pass the I\/O trace check \(lesson L14\)\. Fix these, listed in probes-1\.md:\n- Lesson L14: the spec names tryMerge[^\n]*"## I\/O trace" section[^\n]*\n- No numbered step [^\n]*`tryMerge`/);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /^# I\/O trace, spec round 1: FAIL\n\nAnchors that fired: tryMerge\.\n\n## Problems\n\n- Lesson L14[^\n]*\n- No numbered step[^\n]*\n\nThe format is under "I\/O trace" in `\.claude\/agents\/factory-spec\.md`\.\n$/);
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\` and \`afterGrill\`.\n${CRITERIA}`);
    const both = r.job('spec-done', id);
    assert.deepEqual([both.code, unrecorded(dir)], [1, unrecorded(before)]);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L14'], ['spec-checks-refused', 'L10, L14']]);
    assert.match(both.out, /does not pass the Boundary probes check \(lesson L10\) and the I\/O trace check \(lesson L14\)\. Fix these, listed in probes-1\.md:\n- Lesson L10[^\n]*\n- Lesson L14[^\n]*\n- No numbered step/);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /^# Boundary probes, spec round 1: FAIL\n[\s\S]*\n\n# I\/O trace, spec round 1: FAIL\n\nAnchors that fired: tryMerge\./);
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\` and \`afterGrill\`.\n${TRACE}${CRITERIA}`);
    const probesOnly = r.job('spec-done', id);
    assert.match(probesOnly.out, /spec\.md does not pass the Boundary probes check \(lesson L10\)\. Fix these/);
    assert.doesNotMatch(probesOnly.out + readFileSync(join(dir, 'probes-1.md'), 'utf8'), /I\/O trace|L14/);
    const three = [['spec-checks-refused', 'L14'], ['spec-checks-refused', 'L10, L14'], ['spec-checks-refused', 'L10']];
    assert.deepEqual(refusals(dir), three);
    r.jobFile(id, 'spec.md', PROBED_SPEC.replace('Change `afterGrill`.', `Change \`afterGrill\` and \`tryMerge\`.\n${TRACE}`));
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), three, 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

// Plan callers (#221): a helper in a file the Plan names fires the rule anchors in that file that use it.
const joinLines = (...lines: string[]) => lines.join('\n');
const JOB_SRC = joinLines("const skipHelper = (job) => job.risk === 'low';", '', 'export function afterGrill(job) {', '  return skipHelper(job);', '}', '');
const JOB_TEST = joinLines('const skipHelper = (job) => true;', '', 'export function decideApproval(job) {', '  return skipHelper(job);', '}', '');
const JOB_SPEC = `# Spec\n\n## Plan\nChange \`skipHelper\` in \`src/rules.mjs\`, \`src/link.mjs\` and \`test/rules.test.mjs\`.\n${CRITERIA}`;
const CALLER_FIRED = 'Anchors that fired: afterGrill (uses skipHelper, which the Plan names; src/rules.mjs).';

test('Plan callers: spec-done reads the tracked sources, skipping test paths, links and deleted files, and names the helper (#221 AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change a skip helper', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const wt = stage(r, id, { 'src/rules.mjs': JOB_SRC, 'test/rules.test.mjs': JOB_TEST, 'src/gone.mjs': JOB_SRC });
    let linked = true;
    try { symlinkSync('rules.mjs', join(wt, 'src', 'link.mjs')); } catch { linked = false; } // Windows without the symlink privilege
    if (linked) execFileSync('git', ['add', '-A'], { cwd: wt });
    rmSync(join(wt, 'src', 'gone.mjs'));
    r.jobFile(id, 'spec.md', JOB_SPEC);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1, refused.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10']]);
    assert.ok(refused.out.includes('- Lesson L10: the spec\'s Plan names skipHelper, which afterGrill uses in src/rules.mjs; these decide whether a job skips a human, a review or a stage. Add a "## Boundary probes" section'), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8').split('\n').filter(Boolean)[1], CALLER_FIRED);
    const listed = execFileSync('git', ['ls-files'], { cwd: wt, encoding: 'utf8' });
    if (linked) assert.ok(listed.indexOf('src/link.mjs') < listed.indexOf('src/rules.mjs'), 'the link is listed first');
    rmSync(wt, { recursive: true, force: true, maxRetries: 5 });
    const passed = r.job('spec-done', id);
    assert.deepEqual([passed.code, r.state(id).stage], [0, 'grill'], passed.out);
  } finally { r.cleanup(); }
});

test('Plan callers: the I/O trace check counts a name under Assumptions but not a helper the Plan names (#221 AC17)', () => {
  const r = makeRepo({ probes: { traceAnchors: ['pushStep'] } });
  try {
    const SRC_T = joinLines('function pushHelper(job) {', '  return job.branch;', '}', '', 'export function pushStep(job) {', '  return pushHelper(job);', '}', '');
    const SPEC_T = `# Spec: push faster\n\n## Plan\n\n1. Change \`pushHelper\` in \`src/flow.mjs\`.\n${CRITERIA}`;
    const id = toBuild(r, 'Change a push helper', undefined, 'feature');
    stage(r, id, { 'src/flow.mjs': SRC_T });
    r.jobFile(id, 'spec.md', SPEC_T);
    const passed = r.job('spec-done', id);
    assert.deepEqual([passed.code, r.state(id).stage], [0, 'grill'], passed.out);
    assert.ok(!existsSync(join(r.root, 'factory', 'jobs', id, 'probes-1.md')), 'no probes file');
    const parked = toBuild(r, 'Park a push step', undefined, 'feature');
    stage(r, parked, { 'src/flow.mjs': SRC_T });
    r.jobFile(parked, 'spec.md', `${SPEC_T}\n## Assumptions\n\n- \`pushStep\` is unchanged.\n`);
    const refused = r.job('spec-done', parked);
    assert.equal(refused.code, 1, refused.out);
    assert.ok(refused.out.includes('spec.md does not pass the I/O trace check (lesson L14).'), refused.out);
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', parked, 'probes-1.md'), 'utf8').startsWith('# I/O trace, spec round 1: FAIL\n\nAnchors that fired: pushStep.\n'));
  } finally { r.cleanup(); }
});

test('Plan callers: the grill backstop reads the worktree too, and sends a clear spec back (#221 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change a skip helper later', undefined, 'feature');
    r.jobFile(id, 'spec.md', JOB_SPEC);
    assert.deepEqual([r.job('spec-done', id).code, r.state(id).stage], [0, 'grill']);
    stage(r, id, { 'src/rules.mjs': JOB_SRC });
    r.jobFile(id, 'grill-1.md', `# Spec check\n\n${SECTIONS_CHECKED}`);
    assert.match(r.job('grill', id, '--result', 'clear').out, /must address probes-1\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', id, 'probes-1.md'), 'utf8').includes(CALLER_FIRED));
  } finally { r.cleanup(); }
});

// The self-check-missing message missingSelfCheck gives a spec whose only criterion is AC1.
const SELF_CHECK_MISSING = 'Add a "## Self-check" section: a table with the header | Criterion | Traced through | Excludes |, then |---|---|---|, and one row for each acceptance criterion (AC1) that names, in a code span, what its fixture and expected values were traced through (lesson L39). See "Self-check" in .claude/agents/factory-spec.md.';

test('Self-check: spec-done refuses a spec without the section, writes probes-1.md, and a traced spec moves on (#214 AC15, AC17)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Untraced spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `# Spec\n${UNTRACED_CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L39']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Self-check check (lesson L39). Fix these, listed in probes-1.md:\n- ${SELF_CHECK_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Self-check, spec round 1: FAIL', '', 'Applies to: every spec with acceptance criteria.', '', '## Problems', '',
      `- ${SELF_CHECK_MISSING}`, '', 'The format is under "Self-check" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L39']], 'a passing spec-done records nothing');

    const none = toBuild(r, 'No criteria', undefined, 'feature');
    const noneDir = join(r.root, 'factory', 'jobs', none);
    r.jobFile(none, 'spec.md', '# Spec\n\n## Plan\nChange `afterGrill`.\n');
    const noCriteria = r.job('spec-done', none);
    assert.deepEqual([noCriteria.code, r.state(none).stage], [1, 'spec']);
    assert.deepEqual(refusals(noneDir), [['spec-no-criteria', undefined]], 'refused only for having no criteria');
    assert.ok(!existsSync(join(noneDir, 'probes-1.md')), 'that refusal writes no probes file');
  } finally { r.cleanup(); }
});

const packFile = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'context.md');

test('Context pack: spec-done writes context.md from the accepted spec and the worktree before the spec check (#282 AC17)', () => {
  const r = makeRepo();
  try {
    const id = packJob(r, 'Pack a feature');
    const before = r.state(id).sloppyWork;
    const out = r.job('spec-done', id);
    assert.deepEqual([out.code, r.state(id).stage], [0, 'grill'], out.out);
    assert.equal(readFileSync(packFile(r, id), 'utf8'), FX_PACK);
    assert.equal(firstLine(out.out), 'Spec written. It goes to the spec check next.');
    assert.deepEqual(r.state(id).sloppyWork, before);
  } finally { r.cleanup(); }
});

test('Context pack: a job without a spec check gets context.md too (#282 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Pack a chore');
    stage(r, id, { 'src/flow.mjs': FX_SRC });
    r.jobFile(id, 'spec.md', FX_SPEC);
    const out = r.job('spec-done', id);
    assert.deepEqual([out.code, r.state(id).stage], [0, 'build'], out.out);
    assert.ok(readFileSync(packFile(r, id), 'utf8').startsWith('# Context pack\n'));
  } finally { r.cleanup(); }
});

test('Context pack: every accepted spec-done rebuilds context.md and a refused one leaves it alone (#282 AC19)', () => {
  const r = makeRepo();
  try {
    const x = packJob(r, 'Pack round one');
    specRound1(r, x);
    const a = readFileSync(packFile(r, x), 'utf8');
    r.jobFile(x, 'spec.md', '# Spec\n\nNo criteria.\n');
    assert.equal(r.job('spec-done', x).code, 1);
    assert.equal(readFileSync(packFile(r, x), 'utf8'), a);
    r.jobFile(x, 'spec.md', FX_SPEC);
    const accepted = r.job('spec-done', x);
    assert.equal(accepted.code, 0, accepted.out);
    assert.equal(readFileSync(packFile(r, x), 'utf8'), a);

    const y = packJob(r, 'Pack round two');
    specRound1(r, y);
    r.jobFile(y, 'spec.md', FX_SPEC.replace('`greet`', '`main`'));
    assert.equal(r.job('spec-done', y).code, 0);
    const b = readFileSync(packFile(r, y), 'utf8');
    assert.ok(b.includes('### `main` (src/flow.mjs:6)') && !b.includes('### `greet`'), b);

    const refused = packJob(r, 'Pack refused', '# Spec\n\nNo criteria.\n');
    assert.equal(r.job('spec-done', refused).code, 1);
    assert.ok(!existsSync(packFile(r, refused)));
  } finally { r.cleanup(); }
});

test('Context pack: a likely secret, a cap of 0 or a failed write leaves no context.md and the spec still goes on (#282 AC20, AC21)', () => {
  const r = makeRepo();
  const off = makeRepo({ contextPack: { maxBytes: 0 } });
  try {
    const key = 'AKIA' + 'ABCDEFGHIJKLMNOP';
    const id = packJob(r, 'Pack a secret');
    specRound1(r, id);
    assert.ok(existsSync(packFile(r, id)));
    stage(r, id, { 'src/flow.mjs': FX_SRC.replace("  return 'hi ' + name;", `  return '${key}';`) });
    reviseSpec(r, id);
    const before = r.state(id).sloppyWork;
    const out = r.job('spec-done', id);
    assert.deepEqual([out.code, r.state(id).stage], [0, 'grill'], out.out);
    assert.equal(firstLine(out.out), 'Spec written. It goes to the spec check next. context.md not written: the secrets scan found aws-access-key at src/flow.mjs:3.');
    assert.ok(!existsSync(packFile(r, id)));
    assert.ok(!out.out.includes(key));
    const dir = join(r.root, 'factory', 'jobs', id);
    for (const name of readdirSync(dir)) assert.ok(!readFileSync(join(dir, name), 'utf8').includes(key), name);
    assert.deepEqual(r.state(id).sloppyWork, before);

    const quiet = packJob(off, 'Pack turned off');
    writeFileSync(packFile(off, quiet), 'stale\n');
    const offOut = off.job('spec-done', quiet);
    assert.equal(offOut.code, 0, offOut.out);
    assert.ok(firstLine(offOut.out).endsWith(' context.md not written: contextPack.maxBytes is 0.'), offOut.out);
    assert.ok(!existsSync(packFile(off, quiet)));

    const blocked = packJob(r, 'Pack cannot be written');
    mkdirSync(packFile(r, blocked));
    const blockedBefore = r.state(blocked).sloppyWork;
    const blockedOut = r.job('spec-done', blocked);
    assert.deepEqual([blockedOut.code, r.state(blocked).stage], [0, 'grill'], blockedOut.out);
    assert.match(present(firstLine(blockedOut.out)), /^Spec written\. It goes to the spec check next\. context\.md not written: it could not be written \((?:[A-Z]+|unknown)\)\.$/);
    assert.ok(statSync(packFile(r, blocked)).isDirectory());
    assert.deepEqual(r.state(blocked).sloppyWork, blockedBefore);
  } finally { r.cleanup(); off.cleanup(); }
});

test('Self-check: spec-done names two or three failed checks in one sentence and one probes file (#214 AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Three failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\` and \`afterGrill\`.\n${UNTRACED_CRITERIA}`);
    const three = r.job('spec-done', id);
    assert.equal(three.code, 1);
    assert.ok(three.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14) and the Self-check check (lesson L39). Fix these, listed in probes-1.md:'), three.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Boundary probes, spec round 1: FAIL', '# I/O trace, spec round 1: FAIL', '# Self-check, spec round 1: FAIL']);
    assert.ok(present(blocks[2]).startsWith('# Self-check, spec round 1: FAIL\n\nApplies to: every spec with acceptance criteria.\n'), blocks[2]);
    assert.ok(present(blocks[1]).endsWith('`.claude/agents/factory-spec.md`.\n'), 'blocks are joined by a blank line');

    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nChange \`afterGrill\`.\n${UNTRACED_CRITERIA}`);
    const two = r.job('spec-done', id);
    assert.ok(two.out.includes('spec.md does not pass the Boundary probes check (lesson L10) and the Self-check check (lesson L39). Fix these, listed in probes-1.md:'), two.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39'], ['spec-checks-refused', 'L10, L39']]);
  } finally { r.cleanup(); }
});
