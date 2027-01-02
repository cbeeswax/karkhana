// End-to-end tests of the job program: review ranges and the gate's re-route of a job whose diff the classification missed, in factory/cli/job/gate-reroute.mts and gate-panel.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FORMAT_LESSON,
  review,
} from './job-fixtures.mts';
import {
  editJob,
  jobText,
  makeHost,
  makeRepo,
  passAllReviews,
  present,
  setPath,
  specDone,
  toBuild,
  worktreeHead,
  worktreeOf,
} from './job-harness.mts';

test('review range: a returning reviewer reads the delta since its last verdict, a reviewer new to the job the whole diff', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add a', ['--risk', 'medium', '--surfaces', 'logic']);
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'security']);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const A = present(r.state(id).lastGate).head;
    r.jobFile(id, 'review-1-code.md', review('fail', 'a.txt needs a second line'));
    r.job('verdict', id, 'code', 'fail', '--summary', 'needs work');
    r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
    r.job('verdict', id, 'qa', 'pass', '--summary', 'ok');
    assert.equal(r.job('block', id, '--reason', 'stop before security reports').code, 0);
    assert.equal(r.job('feedback', id, 'fix', 'the', 'code', 'finding').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 2]);

    r.commit(id, 'a.txt', 'a\nb\n', 'second line');
    const gate = r.job('gate', id).out;
    assert.match(gate, /Gate PASSED/);
    const s = r.state(id);
    const B = present(s.lastGate).head;
    assert.equal(B, worktreeHead(r, id));
    assert.deepEqual([present(present(s.verdicts['1']).code).commit, present(present(s.verdicts['1']).qa).commit], [A, A]);
    assert.ok(gate.includes(`"factory-reviewer-code" (model ${present(s.reviewers[0]).model}, range ${A}..${B})`), gate);
    assert.ok(gate.includes(`"factory-reviewer-qa" (model ${present(s.reviewers[1]).model}, range ${A}..${B})`), gate);
    assert.match(gate, /"factory-reviewer-security" \(model [^)]+, whole diff\)\. /);
    const gate2 = jobText(r, id, 'gate-2.md');
    assert.ok(gate2.includes(`\nRange for code: ${A}..${B} (delta since round 1).\n`), gate2);
    assert.ok(gate2.includes('\nRange for security: whole diff, main...HEAD (first-review).'), gate2);
    assert.deepEqual(present(present(s.panels)['2']).reviewers, ['code', 'qa', 'security']);

    passAllReviews(r, id);
    assert.equal(present(present(r.state(id).verdicts['2']).code).commit, B);
  } finally { r.cleanup(); }
});

test('re-route: the gate adds the surfaces and reviewers the diff touches, and earlier rounds stay complete (#56)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Write notes');
    specDone(r, id);
    const stages = present(r.state(id).plan).stages;
    r.commit(id, 'notes.md', 'notes\n');
    r.commit(id, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    let s = r.state(id);
    assert.deepEqual([s.surfaces, s.reroutes, s.reviewers.map((x) => x.name), present(s.plan).stages], [['logic'], undefined, ['code', 'qa'], stages]);
    assert.doesNotMatch(jobText(r, id, 'gate-1.md'), /## Re-route/);

    const wt = worktreeOf(s);
    execFileSync('git', ['rm', '-q', 'BROKEN'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', 'fix', '--trailer', 'Factory-Job: ' + id, '--trailer', 'Factory-Stage: build'], { cwd: wt });
    const frozen = readFileSync(setPath(r, id), 'utf8');
    const gate1 = r.job('gate', id).out;
    assert.match(gate1, /Gate PASSED\./);
    assert.doesNotMatch(gate1, /Re-routed/);
    s = r.state(id);
    assert.equal(readFileSync(setPath(r, id), 'utf8'), frozen, 'an empty memory adds no lessons: the set stays as it was (#280 AC19)');
    assert.ok(jobText(r, id, 'gate-1.md').includes('\n## Re-route\n\nSurface added: docs (notes.md).\nNo reviewer added: no reviewer is routed from docs.\n\n## Review panel\n'));
    assert.deepEqual([s.surfaces, s.reviewers.map((x) => x.name), present(s.plan).stages], [['logic', 'docs'], ['code', 'qa'], stages]);
    assert.deepEqual(present(s.reroutes).map(({ at, ...rest }) => rest), [{ round: 1, gated: present(s.lastGate).head, surfaces: [{ name: 'docs', paths: ['notes.md'] }], reviewers: [] }]);
    const gate1File = jobText(r, id, 'gate-1.md');

    r.jobFile(id, 'review-1-code.md', review('fail', 'say more'));
    r.job('verdict', id, 'code', 'fail', '--summary', 'needs work');
    r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
    r.job('verdict', id, 'qa', 'pass', '--summary', 'ok');
    assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 2]);

    r.commit(id, 'package.json', '{"name":"demo"}\n');
    const gate2 = r.job('gate', id).out;
    assert.ok(gate2.includes('Gate PASSED. Re-routed: added security.'), gate2);
    assert.match(gate2, /"factory-reviewer-security" \(model [^)]+, whole diff\)/);
    s = r.state(id);
    const text = jobText(r, id, 'gate-2.md');
    assert.ok(text.includes('\n## Re-route\n\nSurface added: deps (package.json).\nReviewer added: security, because of deps.\n\n## Review panel\n'), text);
    assert.ok(text.includes('Reviewers: code, qa, security.'), text);
    assert.ok(text.includes('\nRange for security: whole diff, main...HEAD (first-review).'), text);
    assert.deepEqual([s.surfaces, s.reviewers.map((x) => x.name)], [['logic', 'docs', 'deps'], ['code', 'qa', 'security']]);
    const model = present(s.reviewers[2]).model;
    assert.deepEqual(present(s.reroutes)[1], { round: 2, at: present(present(s.reroutes)[1]).at, gated: present(s.lastGate).head, surfaces: [{ name: 'deps', paths: ['package.json'] }], reviewers: [{ name: 'security', model, because: ['deps'] }] });
    assert.ok(present(s.plan).stages.includes('review (code, qa, security)'));
    const brief = jobText(r, id, 'brief.md');
    assert.ok(brief.includes('**Touches:** logic, docs, deps'), brief);
    assert.ok(brief.includes('review (code, qa, security)'), brief);

    assert.deepEqual(present(present(s.panels)['1']).reviewers, ['code', 'qa'], 'the earlier round keeps its panel');
    assert.deepEqual(Object.keys(present(s.verdicts['1'])).sort(), ['code', 'qa']);
    assert.equal(jobText(r, id, 'gate-1.md'), gate1File);
  } finally { r.cleanup(); }
});

test('re-route: a diff of routing.simplification.minLines changed lines brings the simplification reviewer (#111)', () => {
  const r = makeRepo({ routing: { simplification: { minLines: 5 } } });
  const h = makeHost(r);
  const sizeLine = 'Reviewer added: simplification, because the diff has 6 changed lines (at least routing.simplification.minLines, 5).';
  const sixLines = (line: (i: number) => string) => Array.from({ length: 6 }, (_, i) => `${line(i)}\n`).join('');
  // Builds a job (from issue `issue`, or a title without one), commits `file` and gates it; returns its gate output, its
  // gate-1.md, its state and the issue comments the gate posted, the trace entry (#726) left out.
  const gated = (issue: string | number, file: string, text: string) => {
    if (typeof issue === 'number') h.host({ issue: { number: issue, title: `Add ${issue}` } });
    const id = toBuild(r, issue);
    specDone(r, id);
    r.commit(id, file, text);
    const before = h.log().length;
    const out = r.job('gate', id).out;
    const comments = h.log().slice(before).split('\n').filter((l) => l.startsWith(`issue comment ${issue} --body `)).filter((l) => !l.includes('): **Trace: '));
    return { out, gate: jobText(r, id, 'gate-1.md'), s: r.state(id), comments };
  };
  const reroute = (lines: string[]) => `\n## Re-route\n\n${lines.join('\n')}\n\n## Review panel\n`;
  try {
    // AC10: a surface reason and the size reason together.
    const pkg = ['{', '  "name": "demo",', '  "version": "1.0.0",', '  "private": true,', '  "license": "MIT"', '}'].map((l) => `${l}\n`).join('');
    let g = gated(7, 'package.json', pkg);
    assert.equal(present(g.s.lastGate).stats.added + present(g.s.lastGate).stats.removed, 6);
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added security, simplification.'), g.out);
    assert.match(g.out, /"factory-reviewer-simplification" \(model sonnet, whole diff\)/);
    assert.ok(g.gate.includes(reroute(['Surface added: deps (package.json).', 'Reviewer added: security, because of deps.', sizeLine])), g.gate);
    assert.ok(g.gate.includes('Reviewers: code, qa, security, simplification.'), g.gate);
    const { at, ...entry } = present(present(g.s.reroutes)[0]);
    assert.ok(at);
    assert.deepEqual(entry, {
      round: 1, gated: present(g.s.lastGate).head, surfaces: [{ name: 'deps', paths: ['package.json'] }],
      reviewers: [{ name: 'security', model: 'sonnet', because: ['deps'] }, { name: 'simplification', model: 'sonnet', because: ['size'] }],
      size: { lines: 6, minLines: 5 },
    });
    assert.ok(present(g.s.plan).stages.includes('review (code, qa, security, simplification)'), present(g.s.plan).stages.join(' | '));
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the build touches deps (package.json), so security now review it, and the diff has 6 changed lines, so simplification now reviews it, from round 1. Pipeline: '), g.comments[0]);

    // AC11: the size reason alone.
    g = gated(8, 'a.js', sixLines((i) => `const v${i} = ${i};`));
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added simplification.'), g.out);
    assert.ok(g.gate.includes(reroute([sizeLine])), g.gate);
    assert.deepEqual(g.s.surfaces, ['logic']);
    assert.deepEqual(Object.keys(present(present(g.s.reroutes)[0])), ['round', 'at', 'gated', 'surfaces', 'reviewers', 'size']);
    assert.deepEqual(present(present(g.s.reroutes)[0]).surfaces, []);
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the diff has 6 changed lines, so simplification now reviews it, from round 1. Pipeline: '), g.comments[0]);
    assert.ok(!present(g.comments[0]).includes('the build touches'), g.comments[0]);

    // AC12: under the threshold, nothing is added.
    g = gated('Small change', 'b.js', 'const v0 = 0;\nconst v1 = 1;\n');
    assert.doesNotMatch(g.out, /Re-routed/);
    assert.ok(g.gate.includes(reroute(['Nothing added: the diff touches no surface this job lacks.'])), g.gate);
    assert.equal(g.s.reroutes, undefined);
    assert.deepEqual(g.s.reviewers.map((x) => x.name), ['code', 'qa']);

    // AC11a: a surface reason alone, under the threshold, keeps today's text.
    g = gated(9, 'package.json', '{"name":"demo"}\n');
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added security.'), g.out);
    assert.ok(g.gate.includes(reroute(['Surface added: deps (package.json).', 'Reviewer added: security, because of deps.'])), g.gate);
    assert.equal(Object.hasOwn(present(present(g.s.reroutes)[0]), 'size'), false);
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the build touches deps (package.json), so security now review it, from round 1. Pipeline: '), g.comments[0]);
    assert.ok(!present(g.comments[0]).includes('changed lines'), g.comments[0]);

    // AC11b: a surface that routes no reviewer, plus the size reason.
    g = gated(10, 'notes.md', sixLines((i) => `note ${i}`));
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added simplification.'), g.out);
    assert.ok(g.gate.includes(reroute(['Surface added: docs (notes.md).', 'No reviewer is routed from docs.', sizeLine])), g.gate);
    assert.deepEqual(present(present(g.s.reroutes)[0]).surfaces, [{ name: 'docs', paths: ['notes.md'] }]);
    assert.deepEqual(present(present(g.s.reroutes)[0]).size, { lines: 6, minLines: 5 });
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the diff has 6 changed lines, so simplification now reviews it, from round 1. Pipeline: '), g.comments[0]);
    assert.ok(!present(g.comments[0]).includes('the build touches'), g.comments[0]);
  } finally { r.cleanup(); }
});

// The return to design (#116): a gate pass whose diff adds a surface in routing.redesign.surfaces the job lacked.
const RETURN_STAGES = ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa, security, privacy)', 'approve'];
const RETURN_REASON = (names: string) => `Plan review: the gate sent this job back to design because the build touched ${names}, which the plan did not cover.`
  + ' Read design.md and spec.md and approve them, or give feedback, before the job builds again; the code built so far stays on the branch.';
const SENT_BACK = (list: string) => `Sent back to design: the plan did not cover ${list}. The design, the spec and a human plan review come before the job builds again; the code built so far stays on the branch.`;
const INIT_SQL = 'CREATE TABLE t (id int);\n';

test('re-route: a migration the plan lacked sends the job back to design, and the next gate goes to review (#116)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ issue: { number: 7, title: 'Add 7' } });
    const id = toBuild(r, 7);
    assert.equal(r.job('lesson', 'add', '--agents', 'design', '--surfaces', 'data', '--text', FORMAT_LESSON).code, 0);
    specDone(r, id);
    assert.equal(r.state(id).stage, 'build');
    r.commit(id, '0001_init.sql', INIT_SQL);
    const before = h.log().length;
    const gate = r.job('gate', id);
    // AC8: the report, the state and the history.
    assert.equal(gate.code, 0, gate.out);
    assert.ok(gate.out.includes('Gate PASSED, but the build touched data, which the plan did not cover: sent back to design. Re-routed: added security, privacy.'), gate.out);
    assert.ok(gate.out.includes('stage=design round=1'), gate.out);
    assert.ok(gate.out.includes('NEXT: delegate to agent "factory-design"'), gate.out);
    assert.ok(!gate.out.includes('Gate PASSED.'), gate.out);
    let s = r.state(id);
    assert.deepEqual(
      [s.stage, s.prevStage, s.round, s.specRound, s.planReview, s.planApproved, present(s.plan).design, present(s.plan).specCheck, s.gateFailures, s.gateSignatures, s.surfaces],
      ['design', 'gate', 1, 1, true, false, true, true, 0, [], ['logic', 'data']]);
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'grill-1.md')), false);
    assert.deepEqual(s.reviewers.map((x) => x.name), ['code', 'qa', 'security', 'privacy']);
    assert.deepEqual(present(s.plan).stages, RETURN_STAGES);
    assert.equal(Object.hasOwn(s.verdicts, '1'), false);
    assert.equal(s.panels?.['1'], undefined);
    assert.deepEqual([present(s.history.at(-1)).stage, present(s.history.at(-1)).note], ['design', 're-route: data']);
    // AC9: the gate file, the re-route entry, the comment and the brief.
    const gateFile = jobText(r, id, 'gate-1.md').replace(/\r\n/g, '\n');
    assert.ok(gateFile.includes(['', '## Re-route', '', 'Surface added: data (0001_init.sql).', 'Reviewer added: security, because of data.',
      'Reviewer added: privacy, because of data.', SENT_BACK('data (0001_init.sql)')].join('\n')), gateFile);
    assert.ok(!gateFile.includes('## Review panel'), gateFile);
    assert.deepEqual(Object.keys(present(present(s.reroutes)[0])), ['round', 'at', 'gated', 'surfaces', 'reviewers', 'redesign', 'lessons']);
    const { at, ...entry } = present(present(s.reroutes)[0]);
    assert.ok(at);
    assert.deepEqual(entry, {
      round: 1, gated: present(s.lastGate).head, surfaces: [{ name: 'data', paths: ['0001_init.sql'] }],
      reviewers: [{ name: 'security', model: 'sonnet', because: ['data'] }, { name: 'privacy', model: 'sonnet', because: ['data'] }], redesign: ['data'], lessons: ['L1'],
    });
    const comments = h.log().slice(before).split('\n').filter((l) => l.startsWith('issue comment 7 --body ')).filter((l) => !l.includes('): **Trace: '));
    assert.equal(comments.length, 1, comments.join('\n'));
    assert.ok(present(comments[0]).includes('the plan did not cover data (0001_init.sql), so the job goes back to design and spec, and a human reviews the plan before it builds again, '
      + 'and the build touches data (0001_init.sql), so security, privacy now review it, from round 1. Pipeline: intake → design → spec → spec check → human plan review → build → gate → review (code, qa, security, privacy) → approve.'), comments[0]);
    assert.ok(jobText(r, id, 'brief.md').includes('- **Pipeline:** intake → design → spec → spec check → human plan review → build → gate → review (code, qa, security, privacy) → approve'));

    // AC10: design, spec, the spec check and the plan review come before the rebuild; the next gate goes to review.
    r.jobFile(id, 'design.md', '# Design\n');
    assert.equal(r.job('design-done', id).code, 0);
    assert.equal(r.state(id).stage, 'spec');
    specDone(r, id);
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', RETURN_REASON('data')]);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).planApproved], ['build', true]);
    r.commit(id, 'b.js', 'export const b = 1;\n');
    const again = r.job('gate', id).out;
    assert.ok(again.includes('Gate PASSED.'), again);
    assert.ok(!again.includes('sent back to design'), again);
    s = r.state(id);
    assert.deepEqual([s.stage, s.round, present(s.reroutes).length], ['review', 1, 1]);
    const rewritten = jobText(r, id, 'gate-1.md').replace(/\r\n/g, '\n');
    assert.ok(rewritten.includes('## Re-route\n\nNothing added: the diff touches no surface this job lacks.'), rewritten);
    assert.ok(rewritten.includes('Reviewers: code, qa, security, privacy.'), rewritten);
  } finally { r.cleanup(); }
});

test('re-route: an approved plan is sent back too, and the spec round moves on (#116)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add a report', ['--risk', 'medium', '--pain', 'high', '--surfaces', 'logic'], 'feature');
    specDone(r, id);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', 'Plan review: read spec.md and approve it, or give feedback, before any code is written.']);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).planApproved], ['build', true]);
    r.commit(id, 'schema.prisma', 'model Report { id Int @id }\n');
    const grill1 = readFileSync(join(r.root, 'factory', 'jobs', id, 'grill-1.md'));
    const spec1 = readFileSync(join(r.root, 'factory', 'jobs', id, 'spec-1.md'));
    const out = r.job('gate', id).out;
    assert.ok(out.includes('Gate PASSED, but the build touched data, which the plan did not cover: sent back to design. Re-routed: added privacy.'), out);
    s = r.state(id);
    assert.deepEqual([s.stage, s.specRound, s.planApproved, s.planReview], ['design', 2, false, true]);
    assert.deepEqual(present(s.plan).stages, ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa, security, architecture, privacy)', 'approve']);
    assert.equal(r.job('design-done', id).code, 0);
    specDone(r, id);
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', RETURN_REASON('data')]);
    assert.deepEqual(readFileSync(join(r.root, 'factory', 'jobs', id, 'grill-1.md')), grill1);
    assert.deepEqual(readFileSync(join(r.root, 'factory', 'jobs', id, 'spec-1.md')), spec1);
    assert.ok(existsSync(join(r.root, 'factory', 'jobs', id, 'spec-2.md')));
  } finally { r.cleanup(); }
});

test('re-route: nothing is sent back when the rule is off or the surface was foreseen, and a job without a plan is still held (#116)', () => {
  const off = makeRepo({ routing: { redesign: { surfaces: [] } } });
  try {
    const id = toBuild(off, 'Add a table');
    specDone(off, id);
    off.commit(id, '0001_init.sql', INIT_SQL);
    const out = off.job('gate', id).out;
    assert.ok(out.includes('Gate PASSED. Re-routed: added security, privacy.'), out);
    const s = off.state(id);
    assert.deepEqual([s.stage, Object.hasOwn(present(present(s.reroutes)[0]), 'redesign'), s.planReview], ['review', false, false]);
  } finally { off.cleanup(); }
  const r = makeRepo();
  try {
    const foreseen = toBuild(r, 'Add a table', ['--risk', 'low', '--surfaces', 'logic,data']);
    specDone(r, foreseen);
    // Planning for data fires the design trigger (#115), so the plan review comes before the build.
    assert.deepEqual([r.state(foreseen).stage, r.state(foreseen).waitingFor], ['needs-human', 'plan']);
    assert.equal(r.job('approve-human', foreseen).code, 0);
    r.commit(foreseen, '0001_init.sql', INIT_SQL);
    r.job('gate', foreseen);
    const s = r.state(foreseen);
    assert.deepEqual([s.stage, s.reroutes], ['review', undefined]);
    assert.ok(jobText(r, foreseen, 'gate-1.md').replace(/\r\n/g, '\n').includes('## Re-route\n\nNothing added: the diff touches no surface this job lacks.'));

    const planless = toBuild(r, 'Add another table');
    specDone(r, planless);
    editJob(r, planless, (job) => { job.plan = null; });
    r.commit(planless, '0001_init.sql', INIT_SQL);
    r.job('gate', planless);
    const p = r.state(planless);
    assert.deepEqual([p.stage, p.planReview, p.planApproved, p.plan], ['design', true, false, null]);
  } finally { r.cleanup(); }
});

test('re-route: a return that adds no reviewer still reports and comments it (#116)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ issue: { number: 8, title: 'Add 8' } });
    const id = toBuild(r, 8, ['--risk', 'medium', '--surfaces', 'logic,pii']);
    specDone(r, id);
    r.commit(id, '0001_init.sql', INIT_SQL);
    const before = h.log().length;
    const out = r.job('gate', id).out;
    assert.ok(out.includes('Gate PASSED, but the build touched data, which the plan did not cover: sent back to design.'), out);
    assert.ok(!out.includes('Re-routed'), out);
    const s = r.state(id);
    assert.deepEqual([s.stage, present(present(s.reroutes)[0]).reviewers, present(present(s.reroutes)[0]).redesign], ['design', [], ['data']]);
    const comments = h.log().slice(before).split('\n').filter((l) => l.startsWith('issue comment 8 --body ')).filter((l) => !l.includes('): **Trace: '));
    assert.equal(comments.length, 1, comments.join('\n'));
    assert.ok(present(comments[0]).includes('the plan did not cover data (0001_init.sql), so the job goes back to design and spec, and a human reviews the plan before it builds again, from round 1. '
      + 'Pipeline: intake → design → spec → spec check → human plan review → build → gate → review (code, qa, security, privacy) → approve.'), comments[0]);
  } finally { r.cleanup(); }
});

test('fast lane: a docs-only chore skips the spec check, and the gate brings qa back when it touches CLAUDE.md (#276)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Fix a typo', ['--risk', 'low', '--surfaces', 'docs']);
    specDone(r, id);
    let s = r.state(id);
    assert.equal(s.stage, 'build', 'no spec check ran');
    assert.deepEqual([s.reviewers.map((x) => x.name), present(s.plan).stages], [['code'], ['intake', 'spec', 'build', 'gate', 'review (code)', 'approve']]);

    r.commit(id, 'CLAUDE.md', 'Always run the tests.\n');
    const gate = r.job('gate', id).out;
    assert.ok(gate.includes('Gate PASSED. Re-routed: added qa.'), gate);
    const text = jobText(r, id, 'gate-1.md');
    const section = ['Surface added: logic (CLAUDE.md).', 'The job leaves the fast lane: CLAUDE.md are not trivial docs.', 'Reviewer added: qa, because of logic.'];
    assert.ok(text.includes(`\n## Re-route\n\n${section.join('\n')}\n\n## Review panel\n`), text);
    s = r.state(id);
    assert.deepEqual([s.surfaces, s.reviewers.map((x) => x.name)], [['docs', 'logic'], ['code', 'qa']]);
    assert.ok(present(s.plan).stages.includes('review (code, qa)'), present(s.plan).stages.join(' | '));
  } finally { r.cleanup(); }
});
