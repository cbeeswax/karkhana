// Tests of the Boundary probes check, in factory/lib/core/spec/boundary-probes.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  afterGrill,
  checkBuildNote,
  missingBoundaryProbes,
  missingProbesBeyond,
  parseBoundaryProbes,
  ruleAnchors,
} from '../factory/lib/core.mts';
import { untyped } from './untyped.mts';
import {
  R1,
  S1,
  S1_ROWS,
  cfg,
  probesSpec,
  rules,
} from './core-shared.mts';
import { defined, first, matchOf } from './core-spec-fixtures.mts';

/** Capture group 1 of `re` in `text`, failing the test when `re` does not match. */
const group1 = (text: string, re: RegExp): string => defined(matchOf(text, re)[1]);

const STRUCT = S1_ROWS.slice(0, 3);
const U = 'probe-declaration-unreadable';
const BOTH = ['run=0', 'run=max'];
const look = (line: string): string => probesSpec([S1, line]);
const textRun = (...rows: string[]): string => probesSpec(['- S1: `Tests: <run> run`'], [...STRUCT, ...rows]);
const uncovered = (spec: string): string[] => missingBoundaryProbes(spec).problems.filter((p) => p.rule === 'probe-uncovered').map((p) => group1(p.message, /`([^`]+)`/)).sort();
const DECL40 = ['- S1: `` - PASS `<cmd>` (<time>). Tests: <run:n> run, <passed:n> passed, 0 failed, <skipped:n> skipped. ``', '- R1: `passed + skipped = run`'];
const ROWS40 = ['| S1 missing | no check line | hold |', '| S1 twice | two check lines | hold |', '| S1 stray | `... 0 skipped. extra` | hold |'];
const FULL40 = probesSpec(DECL40, [...ROWS40, '| cmd any, time any | `node --test test/`, `6m 5s` | pass |',
  '| run=0, passed=0, skipped=0 | `Tests: 0 run, 0 passed, 0 failed, 0 skipped.` | hold |', '| passed=0, skipped=max | `Tests: 3 run, 0 passed, 0 failed, 3 skipped.` | hold (all skipped) |',
  '| run=max, passed=max | `Tests: 9999 run, 9999 passed, 0 failed, 0 skipped.` | pass |', '| R1 edge | `Tests: 3 run, 2 passed, 0 failed, 1 skipped.` | pass |',
  '| R1 past | `Tests: 4 run, 2 passed, 0 failed, 1 skipped.` | hold |']).replace('Change `afterGrill`.', 'Edit `factory/REVIEW_CONTRACT.md`.');

const PROBE_ROWS: [string, string, string | string[]][] = [
  ['S1 missing', '## Plan\nChange `afterGrill`.\n', 'probes-missing'],
  ['S1 twice', `${probesSpec()}\n## Boundary probes\n`, 'probes-twice'],
  ['S1 twice, case and spaces', `${probesSpec()}\n## boundary probes  \n- S2: \`x\`\n`, 'probes-twice'],
  ['S1 stray colon', probesSpec().replace('## Boundary probes', '## Boundary probes:'), 'probes-missing'],
  ['S1 stray level', probesSpec().replace('## Boundary probes', '### Boundary probes'), 'probes-missing'],
  ['S2 missing', probesSpec([]), 'probe-no-shape'],
  ['S2 twice', probesSpec([S1, S1]), 'probe-duplicate-id'],
  ['S2 stray', look('- S2: shape written without backticks'), U],
  ['S2 stray, sk any', look('- S 1: `x`'), U],
  ['S2 stray, sk any lower', look('- s1: `x`'), U],
  ...['+ S2:', '1) S2:', '- [ ] S2:', '- `S2`:', 'S2:', '> - S2:', '- (S2):', '-S2:', '- Shape S2:', '• S2:'].map((p): [string, string, string] => [`shape ${p}`, look(`${p} \`Tests: <run:n> run\``), U]),
  ['shape fenced beside readable', look('```\n- S2: `Tests: <n2:n> run`\n```'), U],
  ['shape after table', probesSpec([S1], S1_ROWS, '- S2: `late`'), ['S2 missing', 'S2 stray', 'S2 twice']],
  ['shape subheading', probesSpec([S1, '### Values', '- S2: `x`']), ['S2 missing', 'S2 stray', 'S2 twice']],
  ['rk worded', look('- Relation R1: `passed <= run`'), U],
  ['rk worded bold', look('- **Relation R1:** `passed <= run`'), U],
  ['rk worded comma', look('- The sum, R1: `passed <= run`'), U],
  ['shape worded no placeholder', look('- Shape S2: `## x`'), U],
  ['sk prose without colon', look('for S8 and S9, the trigger stays quiet; for S10, see below'), 'pass'],
  ['tags missing with value', probesSpec([S1], ['S1 missing, run=0', 'S1 twice', 'S1 stray', 'run=max', 'passed=0', 'passed=max']), ['run=0']],
  ['tags all on one row', probesSpec([S1], ['S1 missing, S1 twice, S1 stray, run=0, run=max', 'passed=0', 'passed=max']), ['S1 missing', 'S1 stray', 'S1 twice', 'run', ...BOTH]],
  ['tags edge and past', probesSpec([S1, R1], [...S1_ROWS, 'R1 edge, R1 past']), ['R1 edge', 'R1 past']],
  ['tags empty value', probesSpec([S1], [...S1_ROWS, 'run=']), 'probe-tag-unknown'],
  ['tags empty value spaced', probesSpec([S1], [...S1_ROWS, '`run= `']), 'probe-tag-unknown'],
  ['sk=0', probesSpec(['- S0: `x`'], ['S0 missing', 'S0 twice', 'S0 stray']), 'pass'],
  ['sk=max', probesSpec(['- S9999: `x`'], ['S9999 missing', 'S9999 twice', 'S9999 stray']), 'pass'],
  ['shape any', probesSpec(['- S1: `Tests: <run:n> run`'], [...STRUCT, ...BOTH, 'run any']), 'pass'],
  ...['<40-char sha>', '<n:int>', '<a:n:x>', '<>'].map((p): [string, string, string] => [`shape unreadable ${p}`, probesSpec([`- S1: \`${p}\``], STRUCT), 'placeholder-unreadable']),
  ['shape repeated', probesSpec(['- S1: `<n:n> run, <n:n> passed`'], [...STRUCT, 'n=0', 'n=max']), 'placeholder-repeated'],
  ['S3 missing', probesSpec(), 'pass'],
  ['S3 twice', probesSpec([S1, R1, R1], [...S1_ROWS, 'R1 edge', 'R1 past']), 'probe-duplicate-id'],
  ['S3 stray', look('- R1: passed + skipped = run'), U],
  ['rk=0', probesSpec([S1, '- R0: `passed <= run`'], [...S1_ROWS, 'R0 edge', 'R0 past']), 'pass'],
  ['rk=max', probesSpec([S1, '- R9999: `passed <= run`'], [...S1_ROWS, 'R9999 edge', 'R9999 past']), 'pass'],
  ['expr text', probesSpec(['- S1: `<cmd> ran <run:n>`', '- R1: `cmd = run`'], [...STRUCT, 'cmd any', ...BOTH, 'R1 edge', 'R1 past']), 'relation-not-numeric'],
  ['expr undeclared', probesSpec([S1, '- R1: `pased <= run`'], [...S1_ROWS, 'R1 edge', 'R1 past']), 'relation-unreadable'],
  ['expr no names', probesSpec([S1, '- R1: `1 + 1 = 2`'], [...S1_ROWS, 'R1 edge', 'R1 past']), 'relation-unreadable'],
  ['S4 missing', `## Boundary probes\n\n${S1}\n`, 'probe-table-empty'],
  ['S4 twice', probesSpec([S1], ['| Probe | Input | Expected |', ...S1_ROWS]), 'probe-tag-unknown'],
  ['S4 stray', probesSpec().replace('| Probe | Input | Expected |', '| Case | Input | Verdict |'), 'probe-table-header'],
  ['S4 stray, fourth column', probesSpec().replace('| Probe | Input | Expected |', '| Probe | Input | Expected | Note |'), 'probe-table-header'],
  ['S5 missing', probesSpec([S1], []), 'probe-table-empty'],
  ['S5 twice', probesSpec([S1], [...S1_ROWS, '| run=0 | input 3 | hold |']), 'pass'],
  ['S5 stray, two cells', probesSpec([S1], [...S1_ROWS, '| run=0 | x |']), 'probe-row-unreadable'],
  ['S5 stray, four cells', probesSpec([S1], [...S1_ROWS, '| run=0 | a | b | hold |']), 'probe-row-unreadable'],
  ['S5 stray, tags after blank', probesSpec([S1], S1_ROWS.slice(0, 5), '\n| passed=0 | x | hold |\n| passed=max | y | hold |'), ['passed', 'passed=0', 'passed=max']],
  ['tags typo', probesSpec([S1], [...S1_ROWS, 'rn=0']), 'probe-tag-unknown'],
  ['tags wrong kind', probesSpec([S1, R1], [...S1_ROWS, 'R1 edge', 'R1 past', 'R1 missing']), 'probe-tag-unknown'],
  ['tags wrong kind S', probesSpec([S1], [...S1_ROWS, 'S1 edge']), 'probe-tag-unknown'],
  ['tags spaced', probesSpec([S1], S1_ROWS.map((r) => (r === 'run=0' ? 'run = 0' : r))), ['run=0']],
  ['tags empty', probesSpec([S1], [...S1_ROWS, '|  | x | hold |']), 'probe-tag-unknown'],
  ['tags backticked', probesSpec([S1, R1], [...S1_ROWS, 'R1 edge', '`R1 past`']), 'pass'],
  ['tags case', probesSpec([S1], S1_ROWS.map((r) => (r === 'run=max' ? 'run=MAX' : r))), ['run=max']],
  ['input empty', probesSpec([S1], [...S1_ROWS, '| run=0 |  | hold |']), 'probe-row-input'],
  ['input escaped pipe', probesSpec([S1], [...S1_ROWS, '| run=0 | a \\| b | hold |']), 'pass'],
  ['verdict ok', probesSpec([S1], [...S1_ROWS, '| run=0 | x | ok |']), 'probe-row-expected'],
  ['verdict both', probesSpec([S1], [...S1_ROWS, '| run=0 | x | pass or hold |']), 'probe-row-expected'],
  ['verdict noted', probesSpec([S1], [...S1_ROWS, '| run=0 | x | hold (all skipped) |', '| run=max | y | Pass |']), 'pass'],
  ['S8 missing', '# Spec\n\n## Plan\nExport CSV.\n', 'pass'],
  ['S8 stray, longer name', '## Plan\n`afterGrillTwo`\n', 'pass'],
  ['S8 stray, out of scope', '## Plan\nx\n\n## Out of scope\n- `afterGrill`\n', 'probes-missing'],
  ['anchor qualified', '## Plan\n`cfg.routing.conflictOnly`\n', 'probes-missing'],
  ['anchor in fence', '## Plan\n```\nafterGrill(job)\n```\n', 'probes-missing'],
  ['anchor in heading', '## Changing afterGrill\n', 'probes-missing'],
  ['anchor prose word', '## Plan\nThe routing stays.\n', 'pass'],
  ['anchor after unclosed fence', '## Out of scope\n```\nx\n## Plan\nafterGrill\n', 'probes-missing'],
  ['anchor nested plan', '## Assumptions\n### Plan\n`afterGrill`\n', 'probes-missing'],
  ['newpath playbook flip', '# Spec\n\n## Plan\nFlip `design` for bugs.\n', 'pass'],
  ['shape second span', probesSpec(['- S1: the `Tests:` line, `Tests: <run:n> run, <passed:n> passed`'], STRUCT), U],
  ['shape numeric as text', textRun('run=74'), BOTH],
  ['shape numeric as text max only', textRun('run=max'), ['run=0']],
  ['shape numeric as text decimal', textRun('run=7.5'), BOTH],
  ['shape numeric as text spaced', textRun('run 74'), BOTH],
  ['shape numeric as text spaced max', textRun('run max'), BOTH],
  ['shape numeric as text max plus one', textRun('run=max+1'), BOTH],
  ['shape numeric as text upper max', textRun('run=MAX'), BOTH],
  ['shape numeric as text worded', textRun('run of 74'), BOTH],
  ['shape text any', textRun('run any'), 'pass'],
  ['rk after shape', probesSpec(['- S1: `Tests: <run:n> run, <passed:n> passed`, with R1: `passed = run`'], S1_ROWS), U],
  ['rk after rk', probesSpec([S1, '- R1: `passed < run`, R2: `run < passed`'], S1_ROWS), U],
  ['rk after shape no span', probesSpec(['- S1: `Tests: <run:n> run`; R1: run <= 9999'], STRUCT), U],
  ['shape double-backtick', FULL40, 'pass'],
  ['shape literal numbers', probesSpec(['- S1: `Tests: N run, M passed`'], STRUCT), 'pass'],
  ['rk before shape', look('- S1: see R1: `passed <= run`'), U],
  ['rk before shape prose', look('- S1: the check line; R1: `passed <= run`'), U],
  ['shape placeholder before span', probesSpec(['- S1: Tests: <run:n> run `## x`'], STRUCT), U],
  ['rk indented star', probesSpec([S1, '  * R1: `passed <= run`   '], [...S1_ROWS, 'R1 edge', 'R1 past']), 'pass'],
  // Grill-7's builder note: unbalanced bold still reads. That fails closed: the declaration only adds required rows.
  ['shape unbalanced bold', look('- **S2: `x`'), ['S2 missing', 'S2 stray', 'S2 twice']],
  ['shape unbalanced bold after', look('- S2:** `x`'), ['S2 missing', 'S2 stray', 'S2 twice']],
];

test('boundary probes: every row of job 48\'s table that missingBoundaryProbes decides', () => {
  for (const [label, spec, want] of PROBE_ROWS) {
    const { problems } = missingBoundaryProbes(spec);
    if (want === 'pass') assert.deepEqual(problems, [], label);
    else if (Array.isArray(want)) assert.deepEqual(uncovered(spec), want, label);
    else assert.ok(problems.some((p) => p.rule === want), `${label}: ${problems.map((p) => p.rule).join(', ')}`);
  }
});

test('boundary probes: no section or only a heading that does not read gives one probes-missing naming the anchors', () => {
  for (const spec of ['`afterGrill`\n`afterGrill`\nafterGrill and `autoMerge`\n', '`afterGrill` `autoMerge`\n### Boundary probes\n', '## Boundary probes:\n`afterGrill` `autoMerge`\n', '```\n## Boundary probes\n```\n`afterGrill` `autoMerge`\n']) {
    const r = missingBoundaryProbes(spec);
    assert.deepEqual([r.anchors, rules(r)], [['afterGrill', 'autoMerge'], ['probes-missing']], spec);
    assert.match(first(r.problems).message, /afterGrill, autoMerge.*"## Boundary probes"/);
  }
  assert.deepEqual(missingBoundaryProbes('# Spec\n\n## Plan\nExport CSV.\n'), { anchors: [], problems: [], via: [] });
  assert.deepEqual(rules(missingBoundaryProbes('## Boundary probes\n\nProse only.\n')), ['probe-no-shape', 'probe-table-empty'], 'a section is checked with no anchor');
});

test('boundary probes: the #40 rule passes in full, and as written misses exactly its zero, max, skipped and sum rows', () => {
  const variants = [FULL40, FULL40.replace(/\n/g, '\r\n'), `﻿${FULL40}`, FULL40.replace('| R1 edge |', '| `R1 edge` |'), FULL40.replace('no check line', 'no check \\| line')];
  for (const spec of variants) assert.deepEqual(missingBoundaryProbes(spec), { anchors: ['REVIEW_CONTRACT.md'], problems: [], via: [] });
  const asWritten = probesSpec(DECL40, [...ROWS40, '| cmd any | a | pass |', '| time any | b | pass |', '| run=74, passed=74 | c | pass |']);
  assert.deepEqual(uncovered(asWritten), ['R1 edge', 'R1 past', 'passed=0', 'passed=max', 'run=0', 'run=max', 'skipped', 'skipped=0', 'skipped=max']);
  assert.match(first(missingBoundaryProbes(asWritten).problems).message, /^Lesson L10: the spec names afterGrill/);
  const parsed = parseBoundaryProbes(FULL40);
  assert.ok(parsed);
  assert.deepEqual([parsed.sections, first(parsed.shapes).text.slice(0, 15), first(parsed.relations).names, parsed.rows.length], [1, '- PASS `<cmd>` ', ['passed', 'skipped', 'run'], 9]);
  assert.equal(parseBoundaryProbes('# Spec\n'), null);
});

test('boundary probes: placeholder names live in maps, and nothing throws on hostile input', () => {
  for (const name of ['constructor', 'valueof']) {
    assert.deepEqual(missingBoundaryProbes(probesSpec([`- S1: \`<${name}:n>\``], [...STRUCT, `${name}=0`, `${name}=max`])).problems, [], name);
    assert.deepEqual(uncovered(probesSpec([`- S1: \`<${name}:n>\``], STRUCT)), [name, `${name}=0`, `${name}=max`].sort(), name);
    assert.ok(rules(missingBoundaryProbes(probesSpec([S1], [...S1_ROWS, `${name}=0`]))).includes('probe-tag-unknown'), name);
  }
  // Decision 1's names are lower case from a letter, so toString and __proto__ are unreadable, never keys.
  for (const name of ['toString', '__proto__']) {
    assert.ok(rules(missingBoundaryProbes(probesSpec([`- S1: \`<${name}:n>\``], [...STRUCT, `${name}=0`]))).includes('placeholder-unreadable'), name);
  }
  const big = probesSpec([S1], Array.from({ length: 10000 }, (_, i) => `run=${i}`));
  for (const t of ['', null, undefined, '|', '## Boundary probes\n|', '## Boundary probes\n```\n- S1: `<x>`', big]) {
    ruleAnchors({ spec: t, diff: t });
    ruleAnchors(t);
    parseBoundaryProbes(t);
    missingProbesBeyond({ spec: t, text: t, file: 'f', diff: t });
    checkBuildNote({ spec: t, note: t, round: 1, diff: t });
    untyped(afterGrill, {}, 'clear', cfg, null, t);
    assert.ok(Array.isArray(missingBoundaryProbes(t).problems));
  }
  assert.deepEqual(rules(missingBoundaryProbes('## Boundary probes\n```\n- S1: `<x>`')), [U, 'probe-no-shape', 'probe-table-empty']);
});

test('parseBoundaryProbes: a count typed as text is a problem of its own (#51)', () => {
  const problems = (shape: string, rows: readonly string[] = STRUCT): string[] => rules(missingBoundaryProbes(probesSpec([`- S1: \`Tests: ${shape} run\``], rows)));
  for (const n of ['n', 'n2', 'count', 'num', 'total', 'run_count', 'line_n']) assert.deepEqual(problems(`<${n}>`, [...STRUCT, `${n} any`]), ['placeholder-count-as-text'], n);
  for (const p of ['<cmd>', '<account>', '<counts>', '<nn>', '<n_x>']) assert.deepEqual(problems(p, [...STRUCT, `${p.slice(1, -1)} any`]), [], p);
  assert.deepEqual(problems('<n:n>', [...STRUCT, 'n=0', 'n=max']), [], 'pname typed');
  assert.deepEqual(problems('none'), [], 'S7 missing');
  assert.ok(problems('<cmd> <cmd>', [...STRUCT, 'cmd any']).includes('placeholder-repeated'), 'S7 twice');
});
