// Tests of factory/lib/core/mutation.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideMutants,
  mutantsOf,
  mutatedLine,
  mutationConfigProblems,
  mutationPlan,
} from '../factory/lib/core.mts';
import {
  at,
  cfg,
} from './core-shared.mts';
import type { Mutant } from '../factory/lib/core/mutation.mts';


// ---------------------------------------------------------------- the mutation check (#487)

const muDiff = (...files: [path: string, lines: string[], isNew?: boolean][]): string => files.map(([path, lines, isNew = false]) => [`diff --git a/${path} b/${path}`, ...(isNew ? ['new file mode 100644', '--- /dev/null'] : [`--- a/${path}`]), `+++ b/${path}`, `@@ -${isNew ? '0,0' : '1,1'} +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n')).join('\n') + '\n';
const muShow = (ms: Mutant[]): string[] => ms.map((m) => `${m.file}:${m.line} ${mutatedLine(m)}`);
const MU_CFG = { ...DEFAULT_CONFIG, regression: { cmd: 'node --test {files}', paths: null }, mutation: { mode: 'flag', minRisk: 'medium', max: 5 } };

test('mutantsOf: one rewrite per added code line, first in operator order; comments, strings, tests, generated and unknown languages left alone', () => {
  const diff = muDiff(
    ['src/a.js', ['const ok = (x) => x >= 0 && x !== null;', '// if (a === b) {', ' * a === b', 'const s = "a === b" + `c && d`;', "const t = 'it\\'s' === v;", 'const f = untrue || x.true;', 'let flag = true; // x == y', 'const g = (a) => a;']],
    ['src/b.py', ['    return a and b  # x == y', '    ok = True', '    # if a == b']],
    ['test/a.test.js', ['assert.ok(a === b);']],
    ['dist/out.js', ['x === y']],
    ['README.md', ['a === b']],
    ['src/c.ex', ['a == b']],
  );
  const cfg = { ...DEFAULT_CONFIG, slop: { ...DEFAULT_CONFIG.slop, generated: ['dist/**'] } };
  assert.deepEqual(muShow(mutantsOf(diff, cfg, 20)), [
    'src/a.js:1 const ok = (x) => x >= 0 && x === null;',
    'src/b.py:1     return a or b  # x == y',
    "src/a.js:5 const t = 'it\\'s' !== v;",
    'src/b.py:2     ok = False',
    'src/a.js:6 const f = untrue && x.true;',
    'src/a.js:7 let flag = false; // x == y',
  ]);
  // Taken a file at a time, up to max.
  assert.deepEqual(muShow(mutantsOf(diff, cfg, 3)), muShow(mutantsOf(diff, cfg, 20)).slice(0, 3));
  // `=>`, `->`, generics and unspaced operators are not comparisons.
  assert.deepEqual(mutantsOf(muDiff(['src/d.ts', ['const f = (a: Array<string>) => a;', 'x->y;', 'if (a<b) {}']]), cfg, 5), []);
  for (const junk of [null, 3, '', 'not a diff']) assert.deepEqual(mutantsOf(junk, cfg), []);
  assert.deepEqual(mutantsOf(diff, cfg, 0), []);
});

test('mutationConfigProblems: the default and a missing key are fine; each bad field is named', () => {
  assert.deepEqual([mutationConfigProblems(DEFAULT_CONFIG), mutationConfigProblems({})], [[], []]);
  assert.equal(DEFAULT_CONFIG.mutation.mode, 'off');
  const bad = mutationConfigProblems({ mutation: { mode: 'on', minRisk: 'huge', max: 21, extra: 1 } });
  assert.equal(bad.length, 4, bad.join('\n'));
  for (const key of ['extra', 'mode', 'minRisk', 'max']) assert.ok(bad.some((p) => p.includes(`mutation.${key}`)), key);
  assert.equal(mutationConfigProblems({ mutation: [] }).length, 1);
});

test('mutationPlan: runs only when on, at risk, with a {files} command, a test file and a mutant; otherwise says why', () => {
  const diff = muDiff(['src/a.js', ['export const ok = (x) => x > 0;']]);
  const nameStatus = 'M\tsrc/a.js\nA\ttest/a.test.js\n';
  const at = (over: Record<string, unknown> = {}, cfg: unknown = MU_CFG) => mutationPlan({ risk: 'medium', diff, nameStatus, ...over }, cfg);
  const run = at();
  assert.deepEqual([run.rule, run.mode, run.cmd, run.files, muShow(run.mutants)], ['run', 'flag', 'node --test test/a.test.js', ['test/a.test.js'], ['src/a.js:1 export const ok = (x) => x >= 0;']]);
  assert.equal(at({}, DEFAULT_CONFIG).rule, 'off');
  assert.equal(at({}, { ...MU_CFG, mutation: { ...MU_CFG.mutation, max: 0 } }).rule, 'config-invalid');
  assert.equal(at({ risk: 'low' }).rule, 'below-risk');
  assert.equal(at({ risk: 'bogus' }).rule, 'below-risk');
  assert.equal(at({}, { ...MU_CFG, regression: { cmd: null } }).rule, 'not-configured');
  assert.equal(at({}, { ...MU_CFG, regression: { cmd: 'npm test' } }).rule, 'suite-only');
  assert.equal(at({ nameStatus: 'M\tsrc/a.js\n' }).rule, 'no-test');
  assert.equal(at({ diff: muDiff(['src/a.js', ['export const id = (x) => x;']]) }).rule, 'no-mutants');
  assert.equal(mutationPlan(null, MU_CFG).rule, 'below-risk');
});

test('decideMutants: survivors flag or block by mode, a failing baseline proves nothing, and each rule renders one section', () => {
  const plan = mutationPlan({ risk: 'high', diff: muDiff(['src/a.js', ['const a = x > 0;', 'const b = y === 1;']]), nameStatus: 'A\ttest/a.test.js\n' }, MU_CFG);
  const flagged = decideMutants({ plan, baseline: 0, results: [{ outcome: 'survived' }, { outcome: 'killed' }] });
  assert.deepEqual([flagged.pass, flagged.rule, flagged.survived.map((m) => m.line), flagged.reason, flagged.record], [true, 'run', [1], null, { rule: 'run', mode: 'flag', killed: 1, survived: 1, stale: 0 }]);
  assert.ok(flagged.section !== null);
  assert.ok(flagged.section.startsWith('## Mutants\n\n1 of 2 mutants survived: the test files (`test/a.test.js`) still pass with this change to the code.'), flagged.section);
  assert.ok(flagged.section.endsWith('| `src/a.js:1` | `>` to `>=` | survived: no test failed |\n| `src/a.js:2` | `===` to `!==` | killed |'), flagged.section);
  const blocked = decideMutants({ plan: { ...plan, mode: 'block' }, baseline: 0, results: [{ outcome: 'survived' }, { outcome: 'survived' }] });
  assert.deepEqual([blocked.pass, blocked.reason], [false, 'Mutation check: 2 mutants of the added code survived the test files (listed under "Mutants").']);
  assert.ok(blocked.section !== null);
  assert.ok(!blocked.section.includes('Reviewers:'));
  // A missing or unknown result is stale, never a survivor.
  assert.deepEqual(decideMutants({ plan, baseline: 0, results: [{ outcome: 'maybe' }] }).record, { rule: 'run', mode: 'flag', killed: 0, survived: 0, stale: 2 });
  assert.deepEqual(decideMutants({ plan, baseline: 1, results: [] }).record, { rule: 'baseline-failed' });
  assert.equal(decideMutants({ plan, baseline: null }).rule, 'baseline-failed');
  const caught = decideMutants({ plan, baseline: 0, results: [{ outcome: 'killed' }, { outcome: 'killed' }] });
  assert.ok(caught.section !== null);
  assert.ok(caught.section.startsWith('## Mutants\n\nAll 2 mutants were caught by the test files.'));
  assert.deepEqual(decideMutants({ plan: { rule: 'off' } }), { pass: true, rule: 'off', survived: [], reason: null, section: null, record: null });
  for (const junk of [null, {}, { plan: 'x' }]) assert.equal(decideMutants(junk).section, null);
  assert.equal(decideMutants({ plan: { rule: 'no-test' } }).section, '## Mutants\n\nMutation check not run: the branch adds or changes no test file for the mutants to be run against.');
});
