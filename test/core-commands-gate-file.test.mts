// Tests of the commands area (factory/lib/core/commands/gate-file.mts, #588): the last phases of the gate run, without
// a repository: the gate file, the gate record and the evidence record once every check has run, and what the run
// gives back to the gate command and the base check.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  checkBuildNote,
  contradictedCitations,
  decideAttribution,
  decideCitedLayers,
  decideGateChecks,
  decideGateFile,
  decideGateMutation,
  decideGateRules,
  decideGateRunResult,
  decideGateScans,
  decideRealServices,
  rateCheck,
  readTestResults,
  unbackedRunClaims,
} from '../factory/lib/core.mts';
import { dig } from '../factory/lib/core/values.mts';
import { PR_DESCRIPTION } from './job-fixtures.mts';
import type { GateCheckRun, GateCommandJob, GateDraft, GateFileInput, GateNote, GateScanInput, GateView } from '../factory/lib/core/commands/index.mts';
import type { Attribution } from '../factory/lib/core/gate/index.mts';

const cfg = DEFAULT_CONFIG;
const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const job = (more: Record<string, unknown> = {}): GateCommandJob => ({ id: 'j-1', stage: 'gate', branch: 'factory/j-1', round: 2, specRound: 1, baseRef: 'main', ...more });

const VIEW: GateView = { diff: 'diff --git a/a.txt b/a.txt\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/a.txt\n@@ -0,0 +1 @@\n+a\n', nameStatus: 'A\ta.txt\n', tracked: ['a.txt', 'test/a.test.js'] };
const SPEC = '# Spec\n\n## Acceptance criteria\n- [ ] AC1: the file exists.\n';
const NOTE_TEXT = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Verified by hand: the test reads the committed file back.\n';
// A build note that also quotes a test: its file is read for the citation check.
const CITED_TEXT = `${NOTE_TEXT}- AC2: met. Proven by \`test/a.test.js\` ("reads it").\n`;
const NOTE: GateNote = { note: 'build-2.md', noteText: NOTE_TEXT, spec: SPEC, specProblem: null, evidence: checkBuildNote({ spec: SPEC, note: NOTE_TEXT, files: ['a.txt', 'test/a.test.js'], round: 2, diff: '' }, cfg) };
const SCAN_INPUT: GateScanInput = {
  first: [], dirty: '', dirtyTail: '', ahead: 1, mergeTreeCode: 0, view: VIEW, specText: SPEC, manifests: {}, branch: { cfg: null, error: null },
  mainChecks: [{ name: 'check', cmd: 'node check.js' }], pr: PR_DESCRIPTION, dir: '/jobs/j-1', note: NOTE, contractSources: {}, contractTests: {}, strictFiles: {}, duplication: null, cfg,
};
const SCANS = decideGateScans(job(), SCAN_INPUT);
const run = (code = 0, more: Partial<GateCheckRun> = {}): GateCheckRun => {
  const out = 'ℹ tests 2\nℹ pass 2\nℹ fail 0\n';
  return { name: 'check', cmd: 'node check.js', set: 'main', pass: code === 0, code, ms: 9, out, perTest: readTestResults({ out }), resultsConfigured: false, ...more };
};
const ranWith = (r: GateCheckRun) => decideGateChecks(SCANS.draft, { mainChecks: SCAN_INPUT.mainChecks, ownChecks: [], results: [r], builderRun: null, gated: HEAD, stem: 'gate-2' });
const ATTRIBUTED: Attribution = decideAttribution({ jobId: 'j-1', commits: [] });

/** The gate file input for a run whose checks ran `r` (or did not run), any field changed. */
function fileInput(r: GateCheckRun | null = run(), more: Partial<GateFileInput> = {}): GateFileInput {
  const ran = r && ranWith(r);
  return {
    title: 'Gate', intro: '', baseSha: BASE, gated: HEAD, scans: SCANS, ran, regression: null,
    rules: decideGateRules(SCANS.draft, { scans: SCANS, ran, note: NOTE, cfg }), acceptance: null, mutation: null, attribution: ATTRIBUTED, note: NOTE, view: VIEW, ...more,
  };
}
const gateFile = (draft: GateDraft, input: GateFileInput, j = job()) => {
  const before = structuredClone(j);
  const out = decideGateFile(j, draft, input);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
};

test('decideGateFile writes a passing gate file: the head naming the base and the gated commit, then every section (#588)', () => {
  const g = gateFile({ problems: [], sections: ['## Checks\n\n- PASS'] }, fileInput(run(), { intro: 'The base moved.\n\n' }));
  assert.equal(g.pass, true);
  const head = `# Gate, round 2: PASS\n\nThe base moved.\n\nChecked against main at bbbbbbb.\n\nGated commit: ${HEAD}.\n\nDiff: 1 files, +1 -0.`;
  assert.ok(g.file.startsWith(`${head}\n\n## Checks\n\n- PASS\n\n## Commit attribution`), g.file);
  assert.ok(!g.file.includes('## Must fix'));
  assert.deepEqual([g.problems, g.unattributed], [[], []]);
});

test('decideGateFile fails on an unattributed commit, listing it last under Must fix (#588)', () => {
  const loose = { ...ATTRIBUTED, pass: false, checked: 1, missing: [{ sha: 'c'.repeat(40), subject: 'loose' }] };
  const g = gateFile({ problems: ['Checks failed.'], sections: [] }, fileInput(run(), { attribution: loose, title: 'Base check' }));
  assert.equal(g.pass, false);
  assert.deepEqual(g.problems, ['Checks failed.', "Commits on factory/j-1 do not carry this job's Factory-Job and Factory-Stage trailers (listed under \"Commit attribution\"). Add them as the builder instructions say: `git commit --amend` or `git rebase --exec` with `--trailer`, over your own commits only."]);
  assert.ok(g.file.startsWith('# Base check, round 2: FAIL\n\nChecked against main'), g.file);
  assert.ok(g.file.includes(`## Must fix\n\n- Checks failed.\n- Commits on factory/j-1`));
  assert.deepEqual(g.record.attribution, { checked: 1, exempt: 0, failed: 1 });
  assert.deepEqual(g.unattributed.map((c) => c.subject), ['loose']);
});

test('decideGateFile records the checks with their test counts, per-test results and reuse, in job.json\'s key order (#588)', () => {
  const g = gateFile({ problems: [], sections: [] }, fileInput(run(0, { reused: true })));
  assert.deepEqual(Object.keys(g.record), ['round', 'stats', 'none', 'checks', 'skipped', 'base', 'head', 'attribution']);
  const [check] = g.record.checks;
  assert.deepEqual(check && Object.keys(check), ['name', 'cmd', 'set', 'pass', 'code', 'ms', 'tests', ...(run().perTest.tests ? ['perTest'] : []), 'reused']);
  assert.deepEqual([dig(check, 'tests', 'pass'), dig(check, 'reused')], [2, true]);
  const plain = gateFile({ problems: [], sections: [] }, fileInput(run(0, { out: 'nothing to read' })));
  assert.deepEqual(plain.record.checks, [{ name: 'check', cmd: 'node check.js', set: 'main', pass: true, code: 0, ms: 9, tests: null }]);
  const paced = gateFile({ problems: [], sections: [] }, fileInput(run(0, { out: '', ms: 500, baselineMs: 100 })));
  assert.deepEqual(paced.record.checks[0], { name: 'check', cmd: 'node check.js', set: 'main', pass: true, code: 0, ms: 500, tests: null, baselineMs: 100, slow: true });
  const none = gateFile({ problems: [], sections: [] }, fileInput(null));
  assert.deepEqual([none.record.checks, none.record.skipped, none.record.none], [[], [], false]);
});

test('decideGateFile keeps the new-tests record apart from the checks, and a blocking one joins the failure facts with its files (#695)', () => {
  const newTests = { pass: false, rule: 'passes-on-base', reason: 'r', section: 's', record: { rule: 'passes-on-base', listed: 1 }, files: ['test/a.test.js'] };
  const input = fileInput(run(), { newTests });
  const g = gateFile({ problems: ['r'], sections: ['s'] }, input);
  assert.deepEqual(g.record.newTests, { rule: 'passes-on-base', listed: 1 });
  const r = decideGateRunResult({ ...input, gate: g, roots: [], dirtyLines: [], ahead: 1, mergeTreeCode: 0, pr: null, blobs: null });
  assert.deepEqual(r.failure.newTests, { rule: 'passes-on-base', files: ['test/a.test.js'] });
  const flagged = fileInput(run(), { newTests: { ...newTests, pass: true } });
  assert.equal(decideGateRunResult({ ...flagged, gate: gateFile({ problems: [], sections: [] }, flagged), roots: [], dirtyLines: [], ahead: 1, mergeTreeCode: 0, pr: null, blobs: null }).failure.newTests, null);
  assert.equal(Object.hasOwn(gateFile({ problems: [], sections: [] }, fileInput(run())).record, 'newTests'), false);
});

test('decideGateFile writes the Test layers section and keeps its verdicts in the record; under block a criterion below its plan fails the gate (#709)', () => {
  const layersCfg = (gate: string) => ({ ...cfg, testPlan: { mode: 'flag', gate, paths: { unit: ['test/unit/**'] } } });
  const facts = { record: { mode: 'flag', form: 'table', layers: { AC1: ['integration'] }, problems: [], specRound: 1 }, note: '# Build\n\n## Acceptance criteria\n- AC1: met. Proven by `test/unit/a.test.js` ("adds").\n' };
  const flagged = decideCitedLayers(facts, layersCfg('flag'));
  const g = gateFile(decideGateMutation({ problems: [], sections: [] }, flagged), fileInput(run(), { testLayers: flagged }));
  assert.equal(g.pass, true);
  assert.ok(g.file.includes('\n\n## Test layers\n\nEach cited test\'s layer is read from its path'), g.file);
  assert.ok(g.file.includes('\n| AC1 | integration | "adds" in test/unit/a.test.js (unit) | below-plan |\n'), g.file);
  assert.deepEqual(g.record.testLayers, { mode: 'flag', rule: 'judged', matches: 0, below: 1, cannotTell: 0, verdicts: { AC1: 'below-plan' } });
  const blocked = decideCitedLayers(facts, layersCfg('block'));
  const b = gateFile(decideGateMutation({ problems: [], sections: [] }, blocked), fileInput(run(), { testLayers: blocked }));
  assert.equal(b.pass, false);
  assert.ok(b.file.includes('## Must fix\n\n- Test layers (below-plan): AC1 is proven only by tests of a layer'), b.file);
  assert.equal(dig(b.record, 'testLayers', 'mode'), 'block');
  assert.equal(Object.hasOwn(gateFile({ problems: [], sections: [] }, fileInput(run())).record, 'testLayers'), false);
  const off = decideCitedLayers(facts, layersCfg('off'));
  assert.equal(Object.hasOwn(gateFile({ problems: [], sections: [] }, fileInput(run(), { testLayers: off })).record, 'testLayers'), false);
});

test('decideGateFile writes the Data changes section and keeps its record; under block a data change proven only by unit tests fails the gate (#712)', () => {
  const servicesCfg = (mode: string) => ({ ...cfg, testPlan: { ...cfg.testPlan, paths: { unit: ['test/unit/**'] } }, services: { mode, paths: [] } });
  const facts = { changed: ['db/migrations/004_rename.sql', 'src/users.js'], note: '# Build\n\n## Acceptance criteria\n- AC1: met. Proven by `test/unit/users.test.js` ("renames").\n' };
  const flagged = decideRealServices(facts, servicesCfg('flag'));
  const g = gateFile(decideGateMutation({ problems: [], sections: [] }, flagged), fileInput(run(), { dataChange: flagged }));
  assert.equal(g.pass, true);
  assert.ok(g.file.includes('\n\n## Data changes\n\nThe diff changes data paths (db/migrations/004_rename.sql), and every test the build note cites is in a path declared as another layer: test/unit/users.test.js (unit).'), g.file);
  assert.ok(g.file.includes('\nWarning, not blocking (services.mode: flag).'), g.file);
  assert.deepEqual(g.record.dataChange, { mode: 'flag', verdict: 'unit-only', paths: ['db/migrations/004_rename.sql'] });
  const blocked = decideRealServices(facts, servicesCfg('block'));
  const b = gateFile(decideGateMutation({ problems: [], sections: [] }, blocked), fileInput(run(), { dataChange: blocked }));
  assert.equal(b.pass, false);
  assert.ok(b.file.includes('## Must fix\n\n- Data changes (unit-only): db/migrations/004_rename.sql changed, and no cited test is in a path declared as integration, journey or model'), b.file);
  assert.equal(dig(b.record, 'dataChange', 'mode'), 'block');
  assert.equal(Object.hasOwn(gateFile({ problems: [], sections: [] }, fileInput(run())).record, 'dataChange'), false);
  const untouched = decideRealServices({ ...facts, changed: ['src/users.js'] }, servicesCfg('block'));
  assert.equal(Object.hasOwn(gateFile({ problems: [], sections: [] }, fileInput(run(), { dataChange: untouched })).record, 'dataChange'), false);
});

test('decideGateFile keeps the regression, mutation, acceptance and criterion records only when there is one, in that order (#588)', () => {
  const regression = { decision: { pass: true, rule: 'reproduced' as const, reason: null, section: 's' }, sections: ['s'], record: { rule: 'reproduced' }, files: ['test/a.test.js'] };
  const verdict = (record: unknown) => ({ pass: true, reason: null, section: null, record });
  const g = gateFile({ problems: [], sections: [] }, fileInput(run(), { regression, mutation: verdict({ rule: 'run' }), acceptance: verdict({ rule: 'run', mode: 'flag' }) }));
  assert.deepEqual(Object.keys(g.record).slice(-3), ['regression', 'mutation', 'acceptance']);
  assert.deepEqual([g.record.regression, g.record.mutation, g.record.acceptance], [{ rule: 'reproduced' }, { rule: 'run' }, { rule: 'run', mode: 'flag' }]);
  const empty = gateFile({ problems: [], sections: [] }, fileInput(run(), { regression: { ...regression, record: null }, mutation: verdict(null), acceptance: verdict(null) }));
  assert.equal(['regression', 'mutation', 'acceptance', 'criterionTests'].some((k) => Object.hasOwn(empty.record, k)), false);
  const cited = '# Build\n\n## Acceptance criteria\n- AC1: met. Proven by `test/a.test.js` ("adds").\n';
  const note = { ...NOTE, noteText: cited };
  const ran = ranWith(run(0, { out: 'TAP version 13\nok 1 - adds\n1..1\n' }));
  const rules = decideGateRules(SCANS.draft, { scans: SCANS, ran, note, cfg });
  const withRows = gateFile({ problems: [], sections: [] }, { ...fileInput(), ran, rules, note });
  assert.deepEqual(withRows.record.criterionTests, { mode: rules.criteria?.mode, readable: rules.criteria?.readable, statuses: Object.fromEntries((rules.criteria?.rows ?? []).map((r) => [r.id, r.status])) });
});

test('decideGateFile names a check that failed in the earlier gate and passes now on the same commit, without changing the result (#649)', () => {
  const failing = ['fails plainly'];
  const earlier = { gates: [{ head: HEAD, checks: [{ cmd: 'node check.js', set: 'main', pass: false, code: 1, failing }] }], builderRun: null };
  const g = gateFile({ problems: [], sections: [] }, fileInput(run(), { earlier }));
  assert.equal(g.pass, true, 'a flaky check does not fail the gate');
  assert.deepEqual(g.record.flaky, [{ cmd: 'node check.js', set: 'main', failing }]);
  assert.equal(Object.keys(g.record).at(-1), 'flaky');
  assert.ok(g.file.includes('## Flaky checks\n\n'), g.file);
  assert.ok(g.file.includes('- `node check.js`. Failing tests in its failed run:\n  - fails plainly\n\n## Commit attribution'), g.file);
  // A failing gate still fails, and names the flaky check too.
  const failed = gateFile({ problems: ['Checks failed.'], sections: [] }, fileInput(run(), { earlier }));
  assert.equal(failed.pass, false);
  assert.equal(Array.isArray(failed.record.flaky), true);
  // An earlier gate on another commit, or none, gives no list and no section.
  for (const other of [{ gates: [{ ...earlier.gates[0], head: BASE }], builderRun: null }, undefined]) {
    const clean = gateFile({ problems: [], sections: [] }, fileInput(run(), other === undefined ? {} : { earlier: other }));
    assert.equal(Object.hasOwn(clean.record, 'flaky'), false);
    assert.ok(!clean.file.includes('## Flaky checks'));
  }
});

test('decideGateFile keeps each check\'s rating in the record only when the caller rates, and says no ticket is filed with the tracker off (#658)', () => {
  const rated = gateFile({ problems: [], sections: [] }, fileInput(run(1, { out: 'boom' }), { rate: rateCheck }));
  assert.equal(rated.pass, true, 'a rating never changes the result');
  assert.deepEqual(dig(rated.record.checks[0], 'rating'), { speed: 'fast', failure: 'unreadable' });
  assert.equal(Object.keys(rated.record.checks[0] ?? {}).at(-1), 'rating');
  const unrated = gateFile({ problems: [], sections: [] }, fileInput(run(1, { out: 'boom' })));
  assert.equal(unrated.record.checks[0] && Object.hasOwn(unrated.record.checks[0], 'rating'), false);
  const earlier = { gates: [{ head: HEAD, checks: [{ cmd: 'node check.js', set: 'main', pass: false, code: 1 }] }], builderRun: null };
  const off = gateFile({ problems: [], sections: [] }, fileInput(run(), { earlier, trackerOff: true }));
  assert.ok(off.file.includes('could not be read.\n\nNo tracker is configured, so no ticket is filed for a flaky check.\n\n## Commit attribution'), off.file);
  assert.ok(!gateFile({ problems: [], sections: [] }, fileInput(run(), { earlier })).file.includes('No tracker is configured'));
});

test('decideGateFile keeps a failed check\'s failing test names in the record, for the next gate on the same commit (#649)', () => {
  const out = 'TAP version 13\nnot ok 1 - adds\n1..1\n# tests 1\n# pass 0\n# fail 1\n';
  const g = gateFile({ problems: [], sections: [] }, fileInput(run(1, { out })));
  assert.deepEqual(dig(g.record.checks[0], 'failing'), ['adds']);
  const passing = gateFile({ problems: [], sections: [] }, fileInput(run(0)));
  assert.equal(passing.record.checks[0] && Object.hasOwn(passing.record.checks[0], 'failing'), false);
});

test('decideGateFile writes the round\'s evidence record, and names the cited files only after checks that ran (#588)', () => {
  const g = gateFile({ problems: [], sections: [] }, fileInput(run(), { note: { ...NOTE, noteText: CITED_TEXT } }));
  assert.equal(g.evidence.name, 'evidence-2.json');
  const proof = JSON.parse(g.evidence.content);
  assert.deepEqual([proof.round, proof.head, proof.base], [2, HEAD, BASE]);
  assert.ok(g.evidence.content.endsWith('}\n'));
  assert.deepEqual(g.citationPaths, ['test/a.test.js']);
  assert.equal(gateFile({ problems: [], sections: [] }, fileInput(null)).citationPaths, null);
});

test('decideGateRunResult judges the run claims and citations, and gives the failure facts in the stall brake\'s key order (#588)', () => {
  const input = fileInput(run(1), { note: { ...NOTE, noteText: CITED_TEXT } });
  const gate = decideGateFile(job(), { problems: ['x'], sections: [] }, input);
  const blobs = { 'test/a.test.js': "test('adds', () => {});\n" };
  const r = decideGateRunResult({ ...input, gate, roots: ['/wt', '/root'], dirtyLines: ['?? a', '?? b'], ahead: 0, mergeTreeCode: 1, pr: null, blobs });
  assert.deepEqual([r.pass, r.problems, r.record, r.specProblem, r.files], [false, gate.problems, gate.record, null, ['a.txt']]);
  assert.deepEqual(r.runClaims, unbackedRunClaims({ document: 'build-note', text: CITED_TEXT, checks: gate.record.checks }));
  assert.deepEqual(r.citations, contradictedCitations({ document: 'build-note', text: CITED_TEXT, files: ['a.txt', 'test/a.test.js'], changed: ['a.txt'], blobs }));
  assert.deepEqual(Object.keys(r.failure), ['roots', 'dirty', 'noCommits', 'conflict', 'prProblems', 'evidence', 'findings', 'jobConfigError', 'checks', 'attribution', 'regression', 'newTests']);
  assert.deepEqual(r.failure, {
    roots: ['/wt', '/root'], dirty: ['?? a', '?? b'], noCommits: true, conflict: { base: BASE, files: [] }, prProblems: ['pr.md is missing'], evidence: [...NOTE.evidence.problems],
    findings: [...SCANS.scan.findings.map((f) => ({ ...f, set: 'main' })), ...SCANS.contracts.findings.map((f) => ({ ...f, set: 'main' })), ...SCANS.strictness.findings.map((f) => ({ ...f, set: 'main' }))],
    jobConfigError: null, checks: [run(1)], attribution: [], regression: null, newTests: null,
  });
});

test('decideGateRunResult judges no run claims and no citations for a run that stopped before its checks (#588)', () => {
  const input = fileInput(null, { regression: { decision: { pass: false, rule: 'no-test', reason: 'r', section: 's' }, sections: [], record: {}, files: [] } });
  const gate = decideGateFile(job(), { problems: [], sections: [] }, input);
  const r = decideGateRunResult({ ...input, gate, roots: [], dirtyLines: [], ahead: 1, mergeTreeCode: 0, pr: PR_DESCRIPTION, blobs: null });
  assert.deepEqual(r.runClaims, unbackedRunClaims({ document: 'build-note', text: NOTE_TEXT, checks: null }));
  assert.deepEqual(r.citations, []);
  assert.deepEqual([r.failure.dirty, r.failure.noCommits, r.failure.conflict, r.failure.prProblems, r.failure.checks, r.failure.regression], [[], false, null, [], [], { rule: 'no-test', files: [] }]);
});
