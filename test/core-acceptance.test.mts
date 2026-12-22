// Tests of factory/lib/core/acceptance.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCEPTANCE_MAX_FILES,
  ACCEPTANCE_MODES,
  ACCEPTANCE_TYPES,
  DEFAULT_CONFIG,
  acceptanceConfigProblems,
  acceptanceDisputes,
  acceptanceFileProblems,
  acceptancePlan,
  acceptanceWanted,
  decideAcceptance,
} from '../factory/lib/core.mts';
import {
  AC_CFG,
  note,
  ok,
} from './core-shared.mts';
import { dig } from '../factory/lib/core/values.mts';


test('acceptanceConfigProblems and acceptanceWanted: on only when well formed, for a feature, bug or refactor at or above minRisk', () => {
  assert.deepEqual(acceptanceConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(acceptanceConfigProblems({}), []);
  assert.deepEqual(acceptanceConfigProblems({ acceptance: 'on' }), ['acceptance must be an object with mode and minRisk.']);
  assert.deepEqual(acceptanceConfigProblems({ acceptance: { mode: 'loud', minRisk: 'huge', max: 3 } }), [
    'acceptance.max is not a setting: use mode, minRisk.', 'acceptance.mode must be one of: off, flag, block.', 'acceptance.minRisk must be one of: low, medium, high.']);
  assert.deepEqual(ACCEPTANCE_TYPES, ['feature', 'bug', 'refactor']);
  assert.deepEqual(ACCEPTANCE_MODES, ['off', 'flag', 'block']);
  assert.equal(acceptanceWanted({ type: 'feature', risk: 'high' }, AC_CFG), true);
  assert.equal(acceptanceWanted({ type: 'refactor', risk: 'high' }, AC_CFG), true);
  assert.equal(acceptanceWanted({ type: 'feature', risk: 'medium' }, AC_CFG), false);
  assert.equal(acceptanceWanted({ type: 'bug', risk: 'medium' }, { ...AC_CFG, acceptance: { mode: 'block', minRisk: 'medium' } }), true);
  assert.equal(acceptanceWanted({ type: 'docs', risk: 'high' }, AC_CFG), false);
  assert.equal(acceptanceWanted({ type: 'feature', risk: 'high' }, DEFAULT_CONFIG), false, 'off by default');
  assert.equal(acceptanceWanted({ type: 'feature', risk: 'high' }, { ...AC_CFG, acceptance: { mode: 'flag', minRisk: 'x' } }), false);
  for (const junk of [null, 'x', {}]) assert.equal(acceptanceWanted(junk, AC_CFG), false);
  assert.equal(acceptanceWanted({ type: 'feature', risk: 'high' }, null), false);
});

test('acceptanceFileProblems: 1 to 20 new test files by the project pattern, with paths a shell can carry, and a command to run them', () => {
  assert.deepEqual(acceptanceFileProblems(['test/a.acceptance.test.js', 'test/b.test.js'], AC_CFG), []);
  assert.deepEqual(acceptanceFileProblems([], AC_CFG), ['The acceptance folder holds no test file: write one test per acceptance criterion.']);
  assert.equal(acceptanceFileProblems(Array.from({ length: ACCEPTANCE_MAX_FILES + 1 }, (_, i) => `test/t${i}.test.js`), AC_CFG)[0], 'The acceptance folder holds 21 files, more than 20: group the criteria\'s tests into fewer files.');
  assert.deepEqual(acceptanceFileProblems(['test/a.test.js'], DEFAULT_CONFIG), ['`regression.cmd` is not set or cannot be read, so the gate has no command to run acceptance tests with.']);
  assert.deepEqual(acceptanceFileProblems(['test/a.test.js', 'src/notes.txt'], AC_CFG), ['`src/notes.txt` is not a test file by `regression.paths` (or `slop.testPaths`), or is a generated file: the gate would not run it.']);
  assert.deepEqual(acceptanceFileProblems(['test/a b.test.js'], AC_CFG), ['`test/a b.test.js` cannot be passed to a shell command safely: use letters, digits, `.`, `_` and `-` in each part of the path.']);
  assert.equal(acceptanceFileProblems(null, AC_CFG).length, 1);
});

test('acceptancePlan: one run per file with a {files} command, one suite run without, and the rule when it cannot run', () => {
  const files = ['test/a.test.js', 'test/b.test.js'];
  assert.deepEqual(acceptancePlan(files, AC_CFG), { rule: 'run', mode: 'flag', runs: [{ files: ['test/a.test.js'], cmd: 'node --test test/a.test.js' }, { files: ['test/b.test.js'], cmd: 'node --test test/b.test.js' }] });
  assert.deepEqual(acceptancePlan(files, { ...AC_CFG, regression: { cmd: 'npm test' } }), { rule: 'run', mode: 'flag', runs: [{ files, cmd: 'npm test' }] });
  assert.equal(acceptancePlan(files, DEFAULT_CONFIG).rule, 'off');
  assert.equal(acceptancePlan([], AC_CFG).rule, 'off');
  assert.equal(acceptancePlan(files, { ...AC_CFG, acceptance: { mode: 'flag' } }).rule, 'config-invalid');
  assert.deepEqual(acceptancePlan(files, { ...AC_CFG, regression: { cmd: null } }), { rule: 'not-configured', mode: 'flag', runs: [] });
  assert.equal(acceptancePlan(['docs/a.md'], AC_CFG).rule, 'no-test');
});

test('acceptanceDisputes: the inline-code path of each list item under ## Acceptance disputes, to the next heading', () => {
  const note = '# Build, round 1\n\n## Acceptance disputes\n- `test/b.test.js`: AC2 says nothing about order.\n* `test/a.test.js` (AC1)\nnot an item `test/c.test.js`\n- `test/b.test.js` again\n### still in\n- `test/d.test.js`: AC4\n## Self-review\n- `test/e.test.js`\n';
  assert.deepEqual(acceptanceDisputes(note), ['test/a.test.js', 'test/b.test.js', 'test/d.test.js']);
  assert.deepEqual(acceptanceDisputes(note.replaceAll('\n', '\r\n')), ['test/a.test.js', 'test/b.test.js', 'test/d.test.js']);
  for (const junk of [null, 42, '', '## Self-review\n- `x`\n']) assert.deepEqual(acceptanceDisputes(junk), []);
});

test('decideAcceptance: a failing test flags or blocks by mode, a disputed one goes to the reviewers, a changed file is named', () => {
  const plan = acceptancePlan(['test/a.test.js', 'test/b.test.js'], AC_CFG);
  const ok = { 'test/a.test.js': 'ok', 'test/b.test.js': 'ok' };
  const pass = decideAcceptance({ plan, results: [{ code: 0 }, { code: 0 }], files: ok });
  assert.deepEqual([pass.pass, pass.failed, pass.reason, pass.record], [true, [], null, { rule: 'run', mode: 'flag', runs: 2, failed: 0, disputed: 0, changed: 0 }]);
  assert.equal(pass.section, '## Acceptance tests\n\nAll 2 acceptance test runs pass.\n\n| Files | Result |\n|---|---|\n| `test/a.test.js` | pass |\n| `test/b.test.js` | pass |');
  const flagged = decideAcceptance({ plan, results: [{ code: 1 }, { code: 0 }], files: ok });
  assert.deepEqual([flagged.pass, flagged.failed, flagged.reason], [true, ['test/a.test.js'], null]);
  assert.ok(flagged.section !== null);
  assert.ok(flagged.section.includes('`test/a.test.js` fails: the build does not do what the spec\'s criteria say') && flagged.section.includes('Reviewers: treat each as a failed acceptance criterion.'), flagged.section);
  const blocked = decideAcceptance({ plan: { ...plan, mode: 'block' }, results: [{ code: 1 }, { error: 'not laid over' }], files: ok });
  assert.deepEqual([blocked.pass, blocked.failed, blocked.reason], [false, ['test/a.test.js', 'test/b.test.js'], 'Acceptance tests: 2 files written from the spec fail on this build (listed under "Acceptance tests").']);
  assert.ok(blocked.section !== null);
  assert.ok(blocked.section.endsWith('| `test/a.test.js` | fail |\n| `test/b.test.js` | did not run |'), blocked.section);
  // A disputed failure never blocks; the reviewers judge it.
  const disputed = decideAcceptance({ plan: { ...plan, mode: 'block' }, results: [{ code: 1 }, { code: 0 }], disputed: ['test/a.test.js'], files: ok });
  assert.deepEqual([disputed.pass, disputed.failed, disputed.disputed, dig(disputed.record, 'disputed')], [true, [], ['test/a.test.js'], 1]);
  assert.ok(disputed.section !== null);
  assert.ok(disputed.section.includes('| `test/a.test.js` | fail, disputed in the build note |'), disputed.section);
  // A file changed after it was accepted blocks under block even when every run passes.
  const changed = decideAcceptance({ plan: { ...plan, mode: 'block' }, results: [{ code: 0 }, { code: 0 }], files: { 'test/a.test.js': 'changed', 'test/b.test.js': 'ok' } });
  assert.deepEqual([changed.pass, changed.reason, dig(changed.record, 'changed')], [false, 'Acceptance tests: 1 changed after it was accepted (listed under "Acceptance tests").', 1]);
  // A missing result never passes.
  assert.deepEqual(decideAcceptance({ plan, results: [], files: ok }).failed, ['test/a.test.js', 'test/b.test.js']);
  assert.deepEqual(decideAcceptance({ plan: { rule: 'off' } }), { pass: true, rule: 'off', failed: [], disputed: [], reason: null, section: null, record: null });
  for (const junk of [null, {}, { plan: 'x' }]) assert.equal(decideAcceptance(junk).section, null);
  assert.deepEqual(decideAcceptance({ plan: { rule: 'not-configured' } }), { pass: true, rule: 'not-configured', failed: [], disputed: [], reason: null, section: '## Acceptance tests\n\nAcceptance tests not run: `regression.cmd` is not set, so there is no command to run them with.', record: { rule: 'not-configured' } });
});
