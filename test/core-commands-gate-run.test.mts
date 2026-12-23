// Tests of the commands area (factory/lib/core/commands/gate-run.mts, #588): the first phases of the gate run, without
// a repository: which files it reads, what the scans before the checks find and whether the checks run, what follows
// the checks, and what the acceptance and mutation verdicts add.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  checkBuildNote,
  decideAttribution,
  decideGateAcceptance,
  decideGateChecks,
  decideGateMutation,
  decideGateReads,
  decideGateRules,
  decideGateScans,
  gateCheckSets,
  readTestResults,
  renderEvidence,
  scanDiff,
  unattributedCommits,
} from '../factory/lib/core.mts';
import { PR_DESCRIPTION } from './job-fixtures.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { GateCheckRun, GateCommandJob, GateDraft, GateNote, GateScanInput, GateView } from '../factory/lib/core/commands/index.mts';

const cfg = DEFAULT_CONFIG;
const job = (more: Record<string, unknown> = {}): GateCommandJob => ({ id: 'j-1', stage: 'gate', branch: 'factory/j-1', round: 1, specRound: 1, baseRef: 'main', ...more });

/** A git diff that adds `path` with `text`. */
function added(path: string, text: string): string {
  const lines = text.replace(/\n$/, '').split('\n');
  return `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
}
/** The view of a branch that adds each of `files`. */
const viewOf = (files: Record<string, string>, tracked: string[] = Object.keys(files)): GateView =>
  ({ diff: Object.entries(files).map(([p, t]) => added(p, t)).join(''), nameStatus: Object.keys(files).map((p) => `A\t${p}\n`).join(''), tracked });

const SPEC = '# Spec\n\n## Acceptance criteria\n- [ ] AC1: the file exists.\n';
const PROVED = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Verified by hand: the test reads the committed file back.\n';
/** The build note check of `noteText` against SPEC. */
const noteOf = (noteText: string | null = PROVED, spec: string | null = SPEC): GateNote => ({
  note: 'build-1.md', noteText, spec, specProblem: spec === null ? { rule: 'spec-missing', message: 'spec.md is missing from the job folder.' } : null,
  evidence: checkBuildNote({ spec: spec ?? '', note: noteText ?? '', files: ['a.txt'], round: 1, diff: '' }, cfg),
});
const MEAN = (name: string) => [`function ${name}(input) {`, '  const a = input.trim();', '  const b = a.split(",");', '  const c = b.map(Number);', '  const d = c.filter(Number.isFinite);', '  const e = d.reduce((x, y) => x + y, 0);', '  return e / d.length;', '}', `module.exports = { ${name} };`, ''].join('\n');
const SUM = 'export function sum(a, b) {\n  return a + b;\n}\n';

/** The scan input for a clean branch that adds a.txt, any field changed. */
function scanInput(more: Partial<GateScanInput> = {}): GateScanInput {
  return {
    first: [], dirty: '', dirtyTail: '', ahead: 1, mergeTreeCode: 0, view: viewOf({ 'a.txt': 'a\n' }), specText: SPEC, manifests: {}, branch: { cfg: null, error: null },
    mainChecks: [{ name: 'check', cmd: 'node check.js' }], pr: PR_DESCRIPTION, dir: '/jobs/j-1', note: noteOf(), contractSources: {}, contractTests: {}, strictFiles: {}, duplication: null, cfg, ...more,
  };
}
const scans = (more: Partial<GateScanInput> = {}, j = job()) => {
  const before = structuredClone(j);
  const out = decideGateScans(j, scanInput(more));
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
};

test('decideGateReads names the changed manifests, the contract and strictness inputs, and the duplication sources only for a clean tree (#588)', () => {
  const view = viewOf({ 'package.json': '{}\n', 'src/sum.mjs': SUM, 'tsconfig.json': '{}\n', 'mean.js': MEAN('mean') }, ['package.json', 'src/sum.mjs', 'tsconfig.json', 'mean.js', 'stats.js', 'README.md']);
  const flagged: Config = { ...cfg, duplication: { ...cfg.duplication, mode: 'flag' } };
  const reads = decideGateReads(view, { dirty: '', cfg: flagged });
  assert.deepEqual(reads.manifests, ['package.json']);
  assert.ok(reads.contractSources.includes('src/sum.mjs'), String(reads.contractSources));
  assert.deepEqual(reads.strictSettings, ['tsconfig.json']);
  assert.ok(reads.duplication?.includes('stats.js') && !reads.duplication.includes('README.md'), String(reads.duplication));
  assert.equal(decideGateReads(view, { dirty: ' M a.txt', cfg: flagged }).duplication, null, 'a dirty tree reads no duplication sources');
  assert.equal(decideGateReads(viewOf({ 'notes.md': 'x\n' }), { dirty: '', cfg: flagged }).duplication, null, 'a diff with no added source reads none');
});

test('decideGateScans finds nothing in a clean, proved build and lets the checks run (#588)', () => {
  const s = scans({ first: ['## Base conflicts the gate resolved\n\nx'] });
  assert.equal(s.next, 'checks');
  assert.deepEqual(s.draft.problems, []);
  assert.deepEqual(s.draft.sections.slice(0, 2), ['## Base conflicts the gate resolved\n\nx', renderEvidence(noteOf().evidence, 1)]);
  assert.match(String(s.draft.sections[2]), /^## Function contracts\n\nMode `public`: 0 public declarations/);
  assert.equal(s.draft.sections.length, 3);
  assert.deepEqual([s.prProblems, s.own], [[], { checks: [], findings: [], error: null }]);
  assert.deepEqual(s.scan, scanDiff(scanInput().view.diff, scanInput().view.nameStatus, cfg, { tracked: ['a.txt'], manifests: {}, testsThatChange: [] }));
});

test('decideGateScans finds a dirty tree, no commits and a conflict with the base, in that order (#588)', () => {
  const s = scans({ dirty: '?? stray.txt', dirtyTail: '?? stray.txt', ahead: 0, mergeTreeCode: 1 });
  assert.deepEqual(s.draft.problems, [
    'Uncommitted changes in the worktree. Commit everything:\n```\n?? stray.txt\n```',
    'No commits on factory/j-1. Nothing was built.',
    'The branch conflicts with main. Merge main into the branch and resolve the conflicts.',
  ]);
  assert.equal(s.next, 'no-checks');
  assert.deepEqual(scans({ mergeTreeCode: null }).draft.problems, [], 'no merge-tree answer is no conflict');
});

test('decideGateScans blocks on the slop scan, and lists the branch\'s own slop findings main\'s scan did not report (#588)', () => {
  const skip = scans({ view: viewOf({ 'a.test.js': 'it.skip("todo", () => {});\n' }) });
  assert.deepEqual(skip.draft.problems, ['The slop and secrets scan found blocking problems (listed below). Fix the cause; do not suppress checks, skip tests, or commit credentials.']);
  assert.ok(skip.draft.sections.some((x) => x.includes('`skipped-test`')), skip.draft.sections.join('\n'));
  const own = scans({ branch: { cfg: { slop: { maxDiffLines: 1, diffCeiling: 1 } }, error: null }, view: viewOf({ 'a.txt': 'a\nb\nc\n' }) });
  assert.deepEqual(own.own.findings.map((f) => f.rule), ['diff-too-large']);
  assert.deepEqual(own.draft.problems, [], 'the branch\'s own rules are judged after the checks');
  assert.ok(own.draft.sections.some((x) => x.startsWith("## Slop and secrets scan (this job's config)")), own.draft.sections.join('\n'));
  assert.equal(scans({ branch: { cfg: null, error: 'not valid JSON' } }).own.error, 'not valid JSON');
  assert.deepEqual(scans({ branch: { cfg: { checks: [{ name: 'own', cmd: 'node own.js' }] }, error: null } }).own.checks, [{ name: 'own', cmd: 'node own.js' }]);
});

test('decideGateScans blocks on a missing or malformed pr.md, listing its problems (#588)', () => {
  const missing = scans({ pr: null });
  assert.deepEqual(missing.prProblems, ['pr.md is missing from /jobs/j-1.']);
  assert.deepEqual(missing.draft.problems, ['The pull request description (pr.md in the job folder) is missing or not in the required format. Fix what is listed below.']);
  assert.ok(String(missing.draft.sections[0]).startsWith('## Pull request description\n\nRequired headings, in this order: '), String(missing.draft.sections[0]));
  assert.ok(String(missing.draft.sections[0]).endsWith('\n\n- pr.md is missing from /jobs/j-1.'));
  assert.ok(scans({ pr: '# nothing' }).prProblems.length > 1);
});

test('decideGateScans names a missing spec over the build note, and an unproved criterion otherwise (#588)', () => {
  assert.deepEqual(scans({ note: noteOf(PROVED, null) }).draft.problems, ['spec.md is missing from the job folder.']);
  const unproved = scans({ note: noteOf('# Build, round 1\n\n## Acceptance criteria\n- AC1: met.\n') });
  assert.deepEqual(unproved.draft.problems, ['The build note (build-1.md in /jobs/j-1) does not prove every acceptance criterion. Fix what is listed under "Acceptance criteria evidence".']);
});

test('decideGateScans blocks on an uncontracted export, strict settings off and copied code (#588)', () => {
  const contract = scans({ view: viewOf({ 'src/sum.mjs': SUM }), contractSources: { 'src/sum.mjs': SUM } });
  assert.match(String(contract.draft.problems[0]), /^Exported functions or classes were added or changed without a valid contract block/);
  assert.ok(contract.draft.sections.some((x) => x.startsWith('## Function contracts')));
  assert.deepEqual(contract.contracts.findings.map((f) => f.rule), ['contract-missing']);
  const strict = scans({ view: viewOf({ 'tsconfig.json': '{ "compilerOptions": {} }\n', 'a.ts': 'export const a: number = 1;\n' }), strictFiles: { 'tsconfig.json': '{ "compilerOptions": {} }\n' } });
  assert.match(String(strict.draft.problems.at(-1)), /^The changed TypeScript, C# or Python code is compiled or type-checked with safety checks off/);
  const files = { 'stats.js': MEAN('average'), 'mean.js': MEAN('mean') };
  const dup = (mode: 'flag' | 'block') => scans({ view: viewOf({ 'mean.js': MEAN('mean') }), duplication: files, cfg: { ...cfg, duplication: { ...cfg.duplication, mode, minLines: 6 } } });
  assert.match(String(dup('block').draft.problems.at(-1)), /^The diff copies code that already exists in the repository/);
  assert.deepEqual(dup('flag').draft.problems, []);
  assert.ok(dup('flag').draft.sections.some((x) => x.startsWith('## Duplicated code')));
  assert.ok(!scans({ view: viewOf({ 'mean.js': MEAN('mean') }), duplication: null }).draft.sections.some((x) => x.startsWith('## Duplicated code')), 'not read, not judged');
});

const run = (cmd: string, code = 0, set = 'main', out = ''): GateCheckRun => ({ name: 'check', cmd, set, pass: code === 0, code, ms: 1, out, perTest: readTestResults({ out }), resultsConfigured: false });
const ranChecks = (results: GateCheckRun[], ownChecks: { name: string; cmd: string }[] = []) =>
  decideGateChecks({ problems: [], sections: [] }, { mainChecks: [{ name: 'check', cmd: 'node check.js' }], ownChecks, results, builderRun: null, gated: 'a'.repeat(40), stem: 'gate-1' });

test('gateCheckSets reads the checks that ran, or empty passing sets when none ran (#588)', () => {
  assert.deepEqual(gateCheckSets(null), { main: { results: [], pass: true, none: false }, own: { results: [], pass: true } });
  const ran = ranChecks([run('node check.js', 1)]);
  assert.deepEqual(gateCheckSets(ran), { main: ran.checks, own: ran.ownChecks });
});

const DRAFT: GateDraft = { problems: ['earlier'], sections: ['## Checks'] };

test('decideGateRules judges the criterion tests only after checks that ran, blocking under evidence: block (#588)', () => {
  const tapNote = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `test/split.test.js` ("splits fairly").\n';
  const note = noteOf(tapNote);
  const s = scans({ note });
  const none = decideGateRules(DRAFT, { scans: s, ran: null, note, cfg });
  assert.deepEqual(none, { draft: DRAFT, criteria: null, criteriaBlocking: [], next: 'no-acceptance' });
  const ran = ranChecks([run('node check.js', 0, 'main', 'TAP version 13\nok 1 - splits evenly\n1..1\n')]);
  const blocked = decideGateRules(DRAFT, { scans: s, ran, note, cfg: { ...cfg, evidence: 'block' } });
  assert.equal(blocked.next, 'acceptance');
  assert.ok(blocked.criteriaBlocking.length > 0);
  assert.deepEqual(blocked.draft.problems, ['earlier', 'An acceptance criterion is proved by a test that did not run and pass in the gate\'s checks, or by a test file with no test name quoted (listed under "Acceptance criteria tests"). Make each quoted test run and pass, and quote each test\'s name exactly as its file writes it.']);
  assert.equal(blocked.draft.sections.length, 2);
  const flagged = decideGateRules(DRAFT, { scans: s, ran, note, cfg: { ...cfg, evidence: 'flag' } });
  assert.deepEqual([flagged.draft.problems, flagged.criteriaBlocking], [['earlier'], []]);
});

test('decideGateRules fails the job\'s own rules where main\'s pass, or too, naming each reason (#588)', () => {
  const note = noteOf();
  const own = [{ name: 'own', cmd: 'node own.js' }];
  const broken = scans({ branch: { cfg: { checks: own, slop: { maxDiffLines: 1, diffCeiling: 1 } }, error: null }, view: viewOf({ 'a.txt': 'a\nb\nc\n' }) });
  const ran = ranChecks([run('node check.js'), run('node own.js', 3, 'job')], own);
  assert.equal(decideGateRules(DRAFT, { scans: broken, ran, note, cfg }).draft.problems.at(-1),
    "The job's own rules (factory/factory.config.json on the branch) fail where main's pass: check `node own.js` failed with exit code 3; its slop and secrets scan blocks (listed below).");
  const both = ranChecks([run('node check.js', 1), run('node own.js', 3, 'job')], own);
  assert.match(String(decideGateRules(DRAFT, { scans: broken, ran: both, note, cfg }).draft.problems.at(-1)), /^The job's own rules \(factory\/factory\.config\.json on the branch\) fail too: /);
  const invalid = scans({ branch: { cfg: null, error: 'not valid JSON: x' } });
  assert.equal(decideGateRules(DRAFT, { scans: invalid, ran: null, note, cfg }).draft.problems.at(-1),
    "The job's own rules (factory/factory.config.json on the branch) fail where main's pass: job-config-invalid: not valid JSON: x.");
  assert.deepEqual(decideGateRules(DRAFT, { scans: scans(), ran: ranChecks([run('node check.js')]), note, cfg }).draft.problems, ['earlier']);
});

test('decideGateAcceptance adds the verdict\'s section and logs, its reason when it fails, and runs the mutants only on a clean draft after checks (#588)', () => {
  const clean: GateDraft = { problems: [], sections: ['## Checks'] };
  assert.deepEqual(decideGateAcceptance(clean, { ran: true, acceptance: null }), { draft: clean, next: 'mutation' });
  assert.deepEqual(decideGateAcceptance(clean, { ran: false, acceptance: null }).next, 'no-mutation');
  const failed = decideGateAcceptance(clean, { ran: true, acceptance: { pass: false, reason: 'Acceptance tests: 1 fails.', section: '## Acceptance tests\n\nx', record: {}, logs: ['### Output'] } });
  assert.deepEqual(failed, { draft: { problems: ['Acceptance tests: 1 fails.'], sections: ['## Checks', '## Acceptance tests\n\nx', '### Output'] }, next: 'no-mutation' });
  assert.deepEqual(decideGateAcceptance(DRAFT, { ran: true, acceptance: { pass: true, reason: null, section: null, record: null, logs: [] } }), { draft: DRAFT, next: 'no-mutation' });
  assert.deepEqual(clean, { problems: [], sections: ['## Checks'] }, 'the draft given is not changed');
});

test('decideGateMutation adds the verdict\'s section and its reason when it fails (#588)', () => {
  assert.deepEqual(decideGateMutation(DRAFT, null), DRAFT);
  assert.deepEqual(decideGateMutation(DRAFT, { pass: true, reason: null, section: '## Mutants\n\ncaught', record: {} }), { problems: ['earlier'], sections: ['## Checks', '## Mutants\n\ncaught'] });
  assert.deepEqual(decideGateMutation(DRAFT, { pass: false, reason: null, section: null, record: {} }), { problems: ['earlier', ''], sections: ['## Checks'] });
});

test('unattributedCommits lists the missing, foreign and bad-stage commits, in that order (#588)', () => {
  const a = decideAttribution({ jobId: 'j-1', commits: [] });
  assert.deepEqual(unattributedCommits(a), []);
  const c = (sha: string) => ({ sha, subject: sha });
  assert.deepEqual(unattributedCommits({ ...a, missing: [c('m')], foreign: [{ ...c('f'), jobs: ['j-2'] }], badStage: [{ ...c('b'), stages: ['x'] }], exempt: [c('e')] }).map((x) => x.sha), ['m', 'f', 'b']);
});
