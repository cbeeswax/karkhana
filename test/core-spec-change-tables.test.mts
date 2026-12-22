// Tests of the Tests that change and Docs that change checks, in factory/lib/core/spec/change-tables.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  missingDocImpact,
  missingTestImpact,
  ruleAnchors,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { Probe } from '../factory/lib/core/spec/index.mts';
import {
  BACKSLASH,
  D0,
  DA,
  DL_HEADER,
  DL_HEADING,
  DL_PLAN,
  DL_R13,
  DL_R14,
  DL_SEPARATOR,
  D_LINES,
  dWith,
  docImpact,
  md,
  rules,
} from './core-shared.mts';
import { TICKS, defined, first, nth } from './core-spec-fixtures.mts';
import type { Lines } from './core-spec-fixtures.mts';

// ---------------------------------------------------------------- Tests that change (lesson L91, job 256)
// Fixture T of job 256's spec, one array entry per line; labels name the criterion or the Boundary probes row.

const T_LINES: Lines<14> = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: the list grows.',
  '',
  '## Plan',
  '1. Append `missingX` to `probes.anchors`.',
  '',
  '## Tests that change',
  '',
  '| Name | Where | Change |',
  '|---|---|---|',
  '| `probes.anchors` | `test/core.test.mjs` | READERS ends with `missingX` |',
  '| `CHECK_KINDS` | none | `grep -rn CHECK_KINDS test bench/cases` |',
];
// Where T's Plan, section heading, header, separator and rows sit in T_LINES (lines 6, 7, 9, 11, 12, 13 and 14).
const [TI_PLAN, TI_PLAN_LINE, TI_HEADING, TI_HEADER, TI_SEPARATOR, TI_R13, TI_R14] = [5, 6, 8, 10, 11, 12, 13] as const;
const TI_T = md(...T_LINES);
/** T after `change` edits a copy of its lines in place. */
const tWith = (change: (lines: Lines<14>) => void): string => { const lines: Lines<14> = [...T_LINES]; change(lines); return md(...lines); };
const tiRow = (name: string, where: string, change: string): string => `| ${name} | ${where} | ${change} |`;
const r13 = (name: string, where: string, change: string): string => tWith((l) => { l[TI_R13] = tiRow(name, where, change); });
const r14 = (where: string, change: string): string => tWith((l) => { l[TI_R14] = tiRow('`CHECK_KINDS`', where, change); });
const R13_NAME = '`probes.anchors`';
const R13_WHERE = '`test/core.test.mjs`';
const R13_CHANGE = 'READERS ends with `missingX`';
const TI_NO_SECTION = tWith((l) => l.splice(TI_HEADING));
const testImpact = (spec: unknown, cfg?: unknown): string[] => rules(missingTestImpact(spec, cfg));
const TI_NBSP = String.fromCharCode(0xa0);
const TI_SEE = 'See "Tests that change" in .claude/agents/factory-spec.md.';
const tiPrefix = (names: string): string => `Lesson L91: the Plan changes ${names}, whose whole value or order tests pin. `;
const TI_MISSING = 'Add a "## Tests that change" section: a table with the header | Name | Where | Change |, then |---|---|---|, and for each name the Plan changes, one row per test or bench line that asserts on it (a file in a code span, then its new expected value), or one row with Where none and the search you ran in a code span. See "Tests that change" in .claude/agents/factory-spec.md.';
const tiRowMissing = (name: string): string => `Plan changes ${name} but ## Tests that change lists no assertion on it; grep test/ and bench/cases/ for deepEqual and fixtures on ${name} and give each line its new value. ${TI_SEE}`;
const tiTable = (reason: string): string => `The "## Tests that change" section needs a table with the header | Name | Where | Change |, then a three-cell separator such as |---|---|---|, but ${reason}. ${TI_SEE}`;
const tiUnreadable = (line: string): string => `The Tests that change row ${line} cannot be read: it needs exactly three cells, a Name cell with a code span naming what changes, a Where cell holding a file in a code span or the word none, and a Change cell holding the new expected value, or on a none row the search you ran in a code span. Escape a pipe inside a cell as ${BACKSLASH}|. ${TI_SEE}`;

test('Tests that change: the result, and inputs and configs that owe nothing (AC1)', () => {
  assert.deepEqual(missingTestImpact(TI_T), { anchors: ['probes.anchors'], problems: [] });
  for (const input of [null, undefined, 42, {}, [null], '', tWith((l) => l.splice(TI_PLAN, 3))]) {
    assert.deepEqual(missingTestImpact(input), { anchors: [], problems: [] }, String(input));
  }
  const configs = [null, {}, { probes: {} }, { probes: { testAnchors: [] } }, { probes: { testAnchors: 'probes.anchors' } }, { probes: { testAnchors: [7, null, ''] } }];
  for (const cfg of configs) assert.deepEqual(missingTestImpact(TI_NO_SECTION, cfg), { anchors: [], problems: [] }, JSON.stringify(cfg));
  assert.deepEqual(missingTestImpact(TI_NO_SECTION, { probes: { testAnchors: [7, null, '', 'probes.anchors'] } }).anchors, ['probes.anchors']);
});

test('Tests that change: the names the first Plan section names, in list order (AC2)', () => {
  const anchors = (spec: unknown, cfg?: unknown): string[] => missingTestImpact(spec, cfg).anchors;
  const plan = (...lines: string[]): string => md('# Spec', '', '## Plan', ...lines);
  assert.deepEqual(anchors(TI_NO_SECTION, { probes: { testAnchors: ['probes.anchors', 'probes.anchors'] } }), ['probes.anchors'], 'a name listed twice');
  assert.deepEqual(anchors(md('## Plan (ordered)', '1. `probes.anchors`')), [], 'a Plan heading with more words');
  assert.deepEqual(anchors(md('## Plan', '1. Append `missingX`.', '', '## Plan', '1. `probes.anchors`')), [], 'a second Plan section');
  assert.deepEqual(anchors(md('## Acceptance criteria', '- [ ] AC1: `probes.anchors` grows.', '', '## Plan', '1. x.')), [], 'a criterion');
  assert.deepEqual(anchors(md('## Plan', '1. x.', '', '## Out of scope', '', '- `probes.anchors`')), [], 'Out of scope');
  assert.deepEqual(anchors(plan('1. x.', '### Step two', '2. `probes.anchors`')), ['probes.anchors'], 'a level three heading does not end the Plan');
  assert.deepEqual(anchors(plan(TICKS, 'x', '', '## Out of scope', '', '- probes.anchors')), ['probes.anchors'], 'an unclosed fence runs to the end');
  assert.deepEqual(anchors(plan('1. `probes.anchorsList` and `xparseGrill`')), [], 'whole names only');
  const routing = { probes: { testAnchors: ['routing'] } };
  assert.deepEqual(anchors(plan('1. Change the routing table.'), routing), [], 'a lower-case name in prose');
  assert.deepEqual(anchors(plan('1. Change `routing`.'), routing), ['routing'], 'a lower-case name in a span');
  assert.deepEqual(anchors(plan('<!-- `probes.anchors` -->')), ['probes.anchors'], 'an HTML comment is read');
});

test('Tests that change: only the Plan, in list order, where specAnchors disagrees (AC2, lesson L52)', () => {
  const alternative = (spec: unknown): string[] => ruleAnchors({ spec }, { probes: { anchors: DEFAULT_CONFIG.probes.testAnchors } }).spec;
  const criterion = md('## Acceptance criteria', '- [ ] AC1: `probes.anchors` grows.', '## Plan', '1. Append `missingX`.');
  const order = md('## Plan', '1. `parseGrill` then', '2. `probes.anchors`');
  assert.deepEqual([missingTestImpact(criterion).anchors, alternative(criterion), missingTestImpact(order).anchors, alternative(order)],
    [[], ['probes.anchors'], ['probes.anchors', 'parseGrill'], ['parseGrill', 'probes.anchors']]);
});

test('Tests that change: no section gives the section problem and one row problem per name (AC3)', () => {
  assert.deepEqual(missingTestImpact(TI_NO_SECTION), { anchors: ['probes.anchors'], problems: [
    { rule: 'tests-change-missing', message: tiPrefix('probes.anchors') + TI_MISSING },
    { rule: 'tests-change-row-missing', message: tiRowMissing('probes.anchors') },
  ] });
  assert.equal(first(missingTestImpact(TI_NO_SECTION).problems).message, 'Lesson L91: the Plan changes probes.anchors, whose whole value or order tests pin. Add a "## Tests that change" section: a table with the header | Name | Where | Change |, then |---|---|---|, and for each name the Plan changes, one row per test or bench line that asserts on it (a file in a code span, then its new expected value), or one row with Where none and the search you ran in a code span. See "Tests that change" in .claude/agents/factory-spec.md.');
  assert.equal(nth(missingTestImpact(TI_NO_SECTION).problems, 1).message, 'Plan changes probes.anchors but ## Tests that change lists no assertion on it; grep test/ and bench/cases/ for deepEqual and fixtures on probes.anchors and give each line its new value. See "Tests that change" in .claude/agents/factory-spec.md.');
});

test('Tests that change: a section whose table cannot be read gives its reason (AC4)', () => {
  const table = (spec: unknown): Probe[] => missingTestImpact(spec).problems;
  const expect = (reason: string): Probe[] => [{ rule: 'tests-change-table-unreadable', message: tiPrefix('probes.anchors') + tiTable(reason) }, { rule: 'tests-change-row-missing', message: tiRowMissing('probes.anchors') }];
  assert.deepEqual(table(tWith((l) => l.splice(TI_HEADER))), expect('it has no table outside a code block or HTML comment'));
  assert.deepEqual(table(tWith((l) => { l[TI_HEADER] = '| Name | File | Change |'; })), expect('its first table line is | Name | File | Change |'));
  assert.deepEqual(table(tWith((l) => l.splice(TI_SEPARATOR, 1))), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(tWith((l) => { l[TI_SEPARATOR] = '|---|---|'; })), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(tWith((l) => { l[TI_HEADER] = '| name | where | change |'; })), []);
  assert.deepEqual(table(tWith((l) => l.splice(TI_HEADER, 0, 'Each row was found by grep.', ''))), []);
});

test('Tests that change: every row is read in table order by the decision table (AC5)', () => {
  const cases: [string, string, string[]][] = [
    ['not 3 cells', r13(R13_NAME, R13_WHERE, `${R13_CHANGE} | extra`), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['no qualifying Name span', r13('probes.anchors', R13_WHERE, R13_CHANGE), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['none row with a search', r13(R13_NAME, 'none', '`grep -rn probes.anchors test`'), []],
    ['none row without a search', r13(R13_NAME, 'none', 'searched'), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['file row with prose', r13(R13_NAME, R13_WHERE, 'the list gains one name'), []],
    ['file row, empty Change', r13(R13_NAME, R13_WHERE, ''), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['file row, dash Change', r13(R13_NAME, R13_WHERE, '-'), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['file row, TBD. Change', r13(R13_NAME, R13_WHERE, 'TBD.'), ['tests-change-row-unreadable', 'tests-change-row-missing']],
    ['no qualifying Where span', r13(R13_NAME, 'the tests', R13_CHANGE), ['tests-change-row-unreadable', 'tests-change-row-missing']],
  ];
  for (const [label, spec, want] of cases) assert.deepEqual(testImpact(spec), want, label);
  for (const where of ['**None.**', '`none`', `none${TI_NBSP}`, 'n_o_n_e']) assert.deepEqual(testImpact(r14(where, '`grep -rn x test`')), [], where);
  const searched = tiRow('`CHECK_KINDS`', 'none', 'searched');
  assert.deepEqual(missingTestImpact(r14('none', 'searched')).problems, [{ rule: 'tests-change-row-unreadable', message: tiPrefix('probes.anchors') + tiUnreadable(searched) }]);
  assert.ok(first(missingTestImpact(r14('none', 'searched')).problems).message.includes(`as ${BACKSLASH}|. See`), 'the message names the escape as backslash and pipe');
});

test('Tests that change: a name is covered by a readable row whose Name span names it (AC6)', () => {
  assert.deepEqual(testImpact(tWith((l) => l.splice(TI_R13, 1))), ['tests-change-row-missing']);
  assert.deepEqual(testImpact(tWith((l) => l.splice(TI_R13, 0, l[TI_R13]))), []);
  const both = tWith((l) => { l[TI_PLAN_LINE] = '1. Append `missingX` to `probes.anchors` and `parseGrill`.'; });
  assert.deepEqual(missingTestImpact(both).problems, [{ rule: 'tests-change-row-missing', message: tiPrefix('probes.anchors, parseGrill') + tiRowMissing('parseGrill') }]);
  const covered = tWith((l) => { l[TI_PLAN_LINE] = '1. Append `missingX` to `probes.anchors` and `parseGrill`.'; l[TI_R13] = tiRow('`probes.anchors`, `parseGrill`', R13_WHERE, R13_CHANGE); });
  assert.deepEqual(missingTestImpact(covered), { anchors: ['probes.anchors', 'parseGrill'], problems: [] });
  assert.deepEqual(testImpact(r13('`DEFAULT_CONFIG.probes.anchors`', R13_WHERE, R13_CHANGE)), []);
  assert.deepEqual(testImpact(r13('`probes.anchorsList`', R13_WHERE, R13_CHANGE)), ['tests-change-row-missing']);
  assert.deepEqual(testImpact(r13(R13_NAME, 'none', '`grep -rn probes.anchors test bench/cases`')), []);
});

test('Tests that change: problem order and the L91 prefix on the first problem (AC7)', () => {
  const two = missingTestImpact(md('## Plan', '1. `parseGrill` then', '2. `probes.anchors`'));
  assert.deepEqual(rules(two), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing']);
  assert.ok(first(two.problems).message.startsWith('Lesson L91: the Plan changes probes.anchors, parseGrill,'), first(two.problems).message);
  assert.deepEqual(two.problems.slice(1).map((p) => p.message), [tiRowMissing('probes.anchors'), tiRowMissing('parseGrill')]);
  const empty = missingTestImpact(r13(R13_NAME, R13_WHERE, ''));
  assert.deepEqual(rules(empty), ['tests-change-row-unreadable', 'tests-change-row-missing']);
  assert.ok(first(empty.problems).message.startsWith('Lesson L91: the Plan changes probes.anchors, whose whole value or order tests pin. The Tests that change row'), first(empty.problems).message);
  const mixed = missingTestImpact(tWith((l) => l.splice(TI_R13, 2, tiRow('`a`', 'none', 'x'), tiRow('`b`', 'x', 'y'))));
  assert.deepEqual(mixed.problems.map((p) => [p.rule, p.message.match(/\| `[ab]`/)?.[0] ?? null]),
    [['tests-change-row-unreadable', '| `a`'], ['tests-change-row-unreadable', '| `b`'], ['tests-change-row-missing', null]]);
});

test('Tests that change: missingTestImpact runs in linear time (AC8)', () => {
  const runs = (size: number): string => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return s; };
  const grow = (lines: string[], size: number, row: string): void => { while (lines.join('\n').length < size) lines.push(...Array(100).fill(row)); };
  const section = T_LINES.slice(TI_HEADING);
  const shapes: Record<string, (size: number) => string> = {
    'unclosed backtick runs in the Plan': (size) => md('## Plan', `\`probes.anchors\` ${runs(size)}`, '', ...section),
    'repeated rows': (size) => tWith((l) => grow(l, size, l[TI_R13])),
    'near-miss names': (size) => md('## Plan', `${'probes.anchorsX '.repeat(size / 16)}\`probes.anchors\``, '', ...section),
    'unclosed comment above the heading': (size) => tWith((l) => { l.splice(TI_HEADING, 0, '<!--'); l.push('a'.repeat(size)); }),
    'one long row of a| pairs': (size) => tWith((l) => { l[TI_R13] = `|${'a|'.repeat(size / 2)}`; }),
    'every row unreadable': (size) => { const l = [...T_LINES.slice(0, TI_R13)]; for (let i = 0; l.join('\n').length < size; i++) l.push(`| \`n${i}\` | \`f\` |  |`); return md(...l); },
    'unclosed backtick runs in a Change cell': (size) => r13(R13_NAME, R13_WHERE, runs(size)),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Tests that change: ${label}`, (size) => { const spec = make(size); return () => missingTestImpact(spec); });
});

// Job 256's Boundary probes table: [Probe, input, the rules missingTestImpact gives, anchors when not probes.anchors, cfg].
const BOTH_FIRED = ['probes.anchors', 'CHECK_KINDS'];
const ROW_LOST = ['tests-change-row-unreadable', 'tests-change-row-missing'];
const TABLE_LOST = ['tests-change-table-unreadable', 'tests-change-row-missing'];
const ROUTING = { probes: { testAnchors: ['routing'] } };
const TESTS_CHANGE_PROBES: [string, string, string[], string[]?, unknown?][] = [
  ['S1 missing', TI_NO_SECTION, ['tests-change-missing', 'tests-change-row-missing']],
  ['S1 twice', md(TI_T, '', '## Tests that change', '', T_LINES[TI_HEADER], T_LINES[TI_SEPARATOR]), []],
  ['S1 stray (colon)', tWith((l) => { l[TI_HEADING] = '## Tests that change:'; }), ['tests-change-missing', 'tests-change-row-missing']],
  ['S1 stray (upper case)', tWith((l) => { l[TI_HEADING] = '## TESTS THAT CHANGE'; }), []],
  ['S1 stray (level three)', tWith((l) => { l[TI_HEADING] = '### Tests that change'; }), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing'], BOTH_FIRED],
  ['S1 stray (in a fence)', tWith((l) => { l.splice(TI_HEADING, 0, TICKS); l.push(TICKS); }), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing'], BOTH_FIRED],
  ['S1 stray (in a comment)', tWith((l) => { l.splice(TI_HEADING, 0, '<!--'); l.push('-->'); }), ['tests-change-missing', 'tests-change-row-missing']],
  ['S1 stray (above the Plan)', tWith((l) => l.splice(TI_PLAN, 0, ...l.splice(TI_HEADING), '')), []],
  ['S2 missing', tWith((l) => l.splice(TI_HEADER, 1)), TABLE_LOST],
  ['S2 twice', tWith((l) => l.splice(TI_R13, 0, l[TI_HEADER])), ['tests-change-row-unreadable']],
  ['S2 stray (lower case)', tWith((l) => { l[TI_HEADER] = l[TI_HEADER].toLowerCase(); }), []],
  ['S2 stray (File)', tWith((l) => { l[TI_HEADER] = '| Name | File | Change |'; }), TABLE_LOST],
  ['S2 stray (prose before)', tWith((l) => l.splice(TI_HEADER, 0, 'Each row was found by grep.', '')), []],
  ['S3 missing', tWith((l) => l.splice(TI_SEPARATOR, 1)), TABLE_LOST],
  ['S3 twice', tWith((l) => l.splice(TI_SEPARATOR, 0, l[TI_SEPARATOR])), ['tests-change-row-unreadable']],
  ['S3 stray (alignment colons)', tWith((l) => { l[TI_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', tWith((l) => { l[TI_SEPARATOR] = '|---|---|'; }), TABLE_LOST],
  ['S4 missing', tWith((l) => l.splice(TI_R13, 1)), ['tests-change-row-missing']],
  ['S4 twice', tWith((l) => l.splice(TI_R13, 0, l[TI_R13])), []],
  ['S4 stray (fourth cell)', tWith((l) => { l[TI_R13] += ' extra |'; }), ROW_LOST],
  ['S4 stray (blank line)', tWith((l) => l.splice(TI_R13, 0, '')), ['tests-change-row-missing']],
  ['S4 stray (indented)', tWith((l) => { l[TI_R13] = `  ${l[TI_R13]}`; }), ['tests-change-row-missing']],
  ['S4 stray (unescaped pipe)', r13(R13_NAME, R13_WHERE, '`a|b`'), ROW_LOST],
  ['S4 stray (escaped pipe)', r13(R13_NAME, R13_WHERE, `\`a${BACKSLASH}|b\``), []],
  ['name bare', r13('probes.anchors', R13_WHERE, R13_CHANGE), ROW_LOST],
  ['name qualified', r13('`DEFAULT_CONFIG.probes.anchors`', R13_WHERE, R13_CHANGE), []],
  ['name longer', r13('`probes.anchorsList`', R13_WHERE, R13_CHANGE), ['tests-change-row-missing']],
  ['name tbd', r13('`TBD`', R13_WHERE, R13_CHANGE), ROW_LOST],
  ['name bold', r13(`**${R13_NAME}**`, R13_WHERE, R13_CHANGE), []],
  ['name invisible', r13(`\`probes.${String.fromCharCode(0x200b)}anchors\``, R13_WHERE, R13_CHANGE), []],
  ['name second', tWith((l) => { l[TI_PLAN_LINE] += ' Then `parseGrill`.'; }), ['tests-change-row-missing'], ['probes.anchors', 'parseGrill']],
  ['name both', tWith((l) => { l[TI_PLAN_LINE] += ' Then `parseGrill`.'; l[TI_R13] = tiRow('`probes.anchors`, `parseGrill`', R13_WHERE, R13_CHANGE); }), [], ['probes.anchors', 'parseGrill']],
  ['name criteria', md('## Acceptance criteria', '- [ ] AC1: `probes.anchors` grows.', '', '## Plan', '1. Append `missingX`.'), [], []],
  ['name outside', md('## Plan', '1. Append `missingX`.', '', '## Out of scope', '', '- `probes.anchors`'), [], []],
  ['name heading', md('## Plan (ordered)', '1. Append to `probes.anchors`.'), [], []],
  ['name later', md('## Plan', '1. Append `missingX`.', '', '## Plan', '1. Append to `probes.anchors`.'), [], []],
  ['name fence', md('## Plan', `${TICKS}js`, 'probes.anchors.push(x)', TICKS), ['tests-change-missing', 'tests-change-row-missing']],
  ['name comment', md('## Plan', '<!-- probes.anchors -->'), ['tests-change-missing', 'tests-change-row-missing']],
  ['name unclosed', md('## Plan', TICKS, 'x', '', '## Out of scope', '', '- probes.anchors'), ['tests-change-missing', 'tests-change-row-missing']],
  ['name order', md('## Plan', '1. `parseGrill` then', '2. `probes.anchors`'), ['tests-change-missing', 'tests-change-row-missing', 'tests-change-row-missing'], ['probes.anchors', 'parseGrill']],
  ['name lower', md('## Plan', '1. Change the routing table.'), [], [], ROUTING],
  ['name lowerspan', md('## Plan', '1. Change `routing`.'), ['tests-change-missing', 'tests-change-row-missing'], ['routing'], ROUTING],
  ['name off', TI_NO_SECTION, [], [], { probes: { testAnchors: [] } }],
  ['file line', r13(R13_NAME, '`test/core.test.mjs:5323`', R13_CHANGE), []],
  ['file bare', r13(R13_NAME, 'test/core.test.mjs', R13_CHANGE), ROW_LOST],
  ['file placeholder', r13(R13_NAME, '`<file>`', R13_CHANGE), ROW_LOST],
  ['value empty', r13(R13_NAME, R13_WHERE, ''), ROW_LOST],
  ['value dash', r13(R13_NAME, R13_WHERE, '-'), ROW_LOST],
  ['value tbd', r13(R13_NAME, R13_WHERE, 'TBD.'), ROW_LOST],
  ['value prose', r13(R13_NAME, R13_WHERE, 'the list gains one name'), []],
  ['S5 missing', tWith((l) => l.splice(TI_R14, 1)), []],
  ['S5 twice', tWith((l) => l.push(l[TI_R14])), []],
  ['S5 stray', r14('none found', '`grep -rn CHECK_KINDS test bench/cases`'), ['tests-change-row-unreadable']],
  ['other bold', r14('**None.**', '`grep -rn CHECK_KINDS test bench/cases`'), []],
  ['other span', r14('`none`', '`grep -rn CHECK_KINDS test bench/cases`'), []],
  ['other nbsp', r14(`none${TI_NBSP}`, '`grep -rn CHECK_KINDS test bench/cases`'), []],
  ['other anchor', r13(R13_NAME, 'none', '`grep -rn probes.anchors test bench/cases`'), []],
  ['search prose', r14('none', 'searched the tests'), ['tests-change-row-unreadable']],
  ['search tbd', r14('none', '`TBD`'), ['tests-change-row-unreadable']],
  ['search placeholder', r14('none', '`<search>`'), ['tests-change-row-unreadable']],
];

test('Tests that change: every row of the Boundary probes table', () => {
  for (const [label, input, expected, anchors = ['probes.anchors'], cfg] of TESTS_CHANGE_PROBES) {
    const r = missingTestImpact(input, cfg);
    assert.deepEqual([rules(r), r.anchors], [expected, anchors], label);
  }
});

const DOC_D = md(...D_LINES);
const dRow = (name: string, where: string, text: string): string => `| ${name} | ${where} | ${text} |`;
const D_NAME = '`spec-done`';
const D_SEARCH = '`grep -rn "spec-done" README.md docs .claude`';
const D_FILE = '`.claude/skills/factory/SKILL.md`';
const D_TEXT = 'step 4 names the new check';
const d13 = (name: string, where: string, text: string): string => dWith((l) => { l[DL_R13] = dRow(name, where, text); });
const d14 = (name: string, where: string, text: string): string => dWith((l) => { l[DL_R14] = dRow(name, where, text); });
const D_SEE = 'See "Docs that change" in .claude/agents/factory-spec.md.';
const dPrefix = (names: string): string => `Lesson L51: the Plan names ${names}, whose behaviour the documentation describes line by line. `;
const D_MISSING = `Add a "## Docs that change" section: a table with the header | Name | Where | New text |, then |---|---|---|, one row with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes, and one row per documentation line that changes (its file in a code span, then the line's new text). ${D_SEE}`;
const dTable = (reason: string): string => `The "## Docs that change" section needs a table with the header | Name | Where | New text |, then a three-cell separator such as |---|---|---|, but ${reason}. ${D_SEE}`;
const dUnreadable = (line: string): string => `The Docs that change row ${line} cannot be read: it needs exactly three cells, a Name cell with a code span naming the command, key or behaviour whose description changes, a Where cell holding the word search or a file in a code span, and a New text cell holding, on a search row, the search you ran in a code span, or else the line's new text or why it keeps its text. Escape a pipe inside a cell as ${BACKSLASH}|. ${D_SEE}`;
const D_SEARCH_MISSING = `The "## Docs that change" table has no readable search row. Add one with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes. ${D_SEE}`;
const D_ROW_LOST = ['docs-change-row-unreadable', 'docs-change-search-missing'];
const D_TWO_NAMES = md('# Spec', '', '## Plan', '1. Change `decideFastLane`.', '2. Change `job.mjs`.');
const D_GOAL = md('# Spec', '', '## Goal', 'Run `job.mjs spec-done` less often.', '', '## Acceptance criteria', '- [ ] AC1: `job.mjs spec-done` passes.', '', '## Plan', '1. Change `quote` in `src/export.js`.');

test('Docs that change: the result, and inputs and configs that owe nothing (AC1)', () => {
  assert.deepEqual(missingDocImpact(DOC_D, DA), { anchors: ['job.mjs'], problems: [] });
  for (const input of [null, [null], undefined, 42, {}, '', dWith((l) => l.splice(DL_PLAN, 3))]) {
    assert.deepEqual(missingDocImpact(input, DA), { anchors: [], problems: [] }, String(input));
  }
  const configs = [null, [null], undefined, [], 42, 'job.mjs', true, {}, { probes: null }, { probes: [] }, { probes: {} }, { probes: { docAnchors: [] } },
    { probes: { docAnchors: 'job.mjs' } }, { probes: { docAnchors: [7, null, ''] } }];
  for (const cfg of configs) assert.deepEqual(missingDocImpact(D0, cfg), { anchors: [], problems: [] }, JSON.stringify(cfg));
  assert.deepEqual(missingDocImpact(D0), { anchors: [], problems: [] }, 'cfg left out');
  const listed = missingDocImpact(D0, { probes: { docAnchors: [7, null, '', 'job.mjs'] } });
  assert.deepEqual([listed.anchors, rules(listed)], [['job.mjs'], ['docs-change-missing']]);
});

test('Docs that change: the names the first Plan section names, in list order (AC2)', () => {
  const anchors = (spec: unknown, cfg: unknown = DA): string[] => missingDocImpact(spec, cfg).anchors;
  const plan = (...lines: string[]): string => md('# Spec', '', '## Plan', ...lines);
  assert.deepEqual(anchors(plan('1. Change `myjob.mjs` and `job.mjsx`.')), [], 'whole names only');
  assert.deepEqual(anchors(plan('1. Change factory/bin/job.mjs.')), ['job.mjs'], 'prose counts for a name that is not lower-case only');
  assert.deepEqual(anchors(plan(TICKS, 'node factory/bin/job.mjs spec-done 7', TICKS)), ['job.mjs'], 'a fence line');
  assert.deepEqual(anchors(D_TWO_NAMES), ['job.mjs', 'decideFastLane'], 'list order');
  assert.deepEqual(anchors(D0, { probes: { docAnchors: ['job.mjs', 'job.mjs'] } }), ['job.mjs'], 'a name listed twice');
  const gate = { probes: { docAnchors: ['gate'] } };
  assert.deepEqual(anchors(plan('1. The gate runs.'), gate), [], 'a lower-case name in prose');
  assert.deepEqual(anchors(plan('1. The `gate` runs.'), gate), ['gate'], 'a lower-case name in a span');
});

test('Docs that change: only the Plan, where the whole-spec scope disagrees (AC2, lesson L52)', () => {
  assert.deepEqual([missingDocImpact(D_GOAL, DA), ruleAnchors({ spec: D_GOAL }, { probes: { anchors: DA.probes.docAnchors } }).spec],
    [{ anchors: [], problems: [] }, ['job.mjs']]);
});

test('Docs that change: no section gives one problem (AC3)', () => {
  assert.deepEqual(missingDocImpact(D0, DA), { anchors: ['job.mjs'], problems: [{ rule: 'docs-change-missing', message: dPrefix('job.mjs') + D_MISSING }] });
  assert.equal(first(missingDocImpact(D0, DA).problems).message, 'Lesson L51: the Plan names job.mjs, whose behaviour the documentation describes line by line. Add a "## Docs that change" section: a table with the header | Name | Where | New text |, then |---|---|---|, one row with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes, and one row per documentation line that changes (its file in a code span, then the line\'s new text). See "Docs that change" in .claude/agents/factory-spec.md.');
});

test('Docs that change: a section whose table cannot be read gives its reason (AC4)', () => {
  const table = (spec: unknown): Probe[] => missingDocImpact(spec, DA).problems;
  const expect = (reason: string): Probe[] => [{ rule: 'docs-change-table-unreadable', message: dPrefix('job.mjs') + dTable(reason) }];
  assert.deepEqual(table(dWith((l) => l.splice(DL_HEADER))), expect('it has no table outside a code block or HTML comment'));
  assert.deepEqual(table(dWith((l) => { l[DL_HEADER] = '| Name | Where | Change |'; })), expect('its first table line is | Name | Where | Change |'));
  assert.deepEqual(table(dWith((l) => l.splice(DL_HEADER, 1))), expect('its first table line is |---|---|---|'));
  assert.deepEqual(table(dWith((l) => l.splice(DL_SEPARATOR, 1))), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(dWith((l) => { l[DL_SEPARATOR] = '|---|---|'; })), expect('the line under its header is not a three-cell separator'));
  assert.deepEqual(table(dWith((l) => { l[DL_HEADER] = '| name | where | new text |'; })), []);
  assert.deepEqual(table(dWith((l) => l.splice(DL_HEADER, 0, 'Each row was found by grep.', ''))), []);
});

test('Docs that change: every row is read in table order by the decision table (AC5)', () => {
  const cases: [string, string, string[]][] = [
    ['not 3 cells', d13(D_NAME, 'search', `${D_SEARCH} | extra`), D_ROW_LOST],
    ['no qualifying Name span', d13('spec-done', 'search', D_SEARCH), D_ROW_LOST],
    ['readable search row', d13(D_NAME, 'search', D_SEARCH), []],
    ['search row without a span', d13(D_NAME, 'search', 'searched the docs'), D_ROW_LOST],
    ['line row with prose', d14(D_NAME, D_FILE, 'the list gains one check'), []],
    ['line row, empty New text', d14(D_NAME, D_FILE, ''), ['docs-change-row-unreadable']],
    ['line row, dash New text', d14(D_NAME, D_FILE, '-'), ['docs-change-row-unreadable']],
    ['line row, TBD. New text', d14(D_NAME, D_FILE, 'TBD.'), ['docs-change-row-unreadable']],
    ['line row, no qualifying Where span', d14(D_NAME, 'the skill', D_TEXT), ['docs-change-row-unreadable']],
  ];
  for (const [label, spec, want] of cases) assert.deepEqual(docImpact(spec), want, label);
  for (const where of ['**Search.**', '`search`', 'Search', `search${String.fromCharCode(0xa0)}`, 's_e_a_r_c_h']) assert.deepEqual(docImpact(d13(D_NAME, where, D_SEARCH)), [], where);
  for (const where of ['searched', 'none']) assert.deepEqual(docImpact(d13(D_NAME, where, D_SEARCH)), D_ROW_LOST, where);
  assert.deepEqual(missingDocImpact(d14(D_NAME, D_FILE, ''), DA).problems, [{ rule: 'docs-change-row-unreadable', message: dPrefix('job.mjs') + dUnreadable(dRow(D_NAME, D_FILE, '')) }]);
  assert.ok(first(missingDocImpact(d14(D_NAME, D_FILE, ''), DA).problems).message.includes(`as ${BACKSLASH}|. See`), 'the message names the escape as backslash and pipe');
  assert.deepEqual(docImpact(d13('`toCsv`', 'search', D_SEARCH)), [], 'a row need not name a fired anchor');
});

test('Docs that change: the search row is owed even when lines change, unlike the L91 shape (AC6, lesson L52)', () => {
  const tests = (lines: readonly string[]): string => { const l = [...lines]; l[DL_HEADING] = '## Tests that change'; l[DL_HEADER] = '| Name | Where | Change |'; return md(...l); };
  const without13 = [...D_LINES];
  without13.splice(DL_R13, 1);
  const noneOnly = D_LINES.slice(0, DL_R14);
  noneOnly[DL_R13] = dRow(D_NAME, 'none', D_SEARCH);
  const l91 = { probes: { testAnchors: ['spec-done'] } };
  assert.deepEqual([docImpact(md(...without13)), missingTestImpact(tests(without13), l91), docImpact(md(...noneOnly)), missingTestImpact(tests(noneOnly), l91)],
    [['docs-change-search-missing'], { anchors: ['spec-done'], problems: [] }, D_ROW_LOST, { anchors: ['spec-done'], problems: [] }]);
  assert.deepEqual(missingDocImpact(md(...without13), DA).problems, [{ rule: 'docs-change-search-missing', message: dPrefix('job.mjs') + D_SEARCH_MISSING }]);
});

test('Docs that change: problem order and the L51 prefix on the first problem (AC7)', () => {
  const two = missingDocImpact(D_TWO_NAMES, DA);
  assert.deepEqual(rules(two), ['docs-change-missing']);
  assert.ok(first(two.problems).message.startsWith('Lesson L51: the Plan names job.mjs, decideFastLane, whose'), first(two.problems).message);
  const prose = missingDocImpact(d13(D_NAME, 'search', 'searched the docs'), DA);
  assert.deepEqual(rules(prose), D_ROW_LOST);
  assert.ok(first(prose.problems).message.startsWith('Lesson L51: the Plan names job.mjs, whose behaviour the documentation describes line by line. The Docs that change row | '), first(prose.problems).message);
  assert.equal(nth(prose.problems, 1).message, D_SEARCH_MISSING);
  const mixed = missingDocImpact(dWith((l) => l.splice(DL_R13, 2, dRow('`a`', D_FILE, ''), dRow('`b`', 'x', 'y'))), DA);
  assert.deepEqual(mixed.problems.map((p) => [p.rule, p.message.match(/\| `[ab]`/)?.[0] ?? null]),
    [['docs-change-row-unreadable', '| `a`'], ['docs-change-row-unreadable', '| `b`'], ['docs-change-search-missing', null]]);
});

test('Docs that change: missingDocImpact runs in linear time (AC8)', () => {
  const runs = (size: number): string => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return s; };
  const section = D_LINES.slice(DL_HEADING);
  const shapes: Record<string, (size: number) => string> = {
    '(a) unclosed backtick runs in the Plan': (size) => md('## Plan', `\`job.mjs\` ${runs(size)}`, '', ...section),
    '(b) repeated search rows': (size) => dWith((l) => { while (l.join('\n').length < size) l.push(...Array(100).fill(l[DL_R13])); }),
    '(c) near-miss names': (size) => md('## Plan', `${'xjob.mjs '.repeat(size / 9)}\`job.mjs\``, '', ...section),
    '(d) unclosed comment above the heading': (size) => dWith((l) => { l.splice(DL_HEADING, 0, '<!--'); l.push('a'.repeat(size)); }),
    '(e) one long row of a| pairs': (size) => dWith((l) => { l[DL_R13] = `|${'a|'.repeat(size / 2)}`; }),
    '(f) every row unreadable': (size) => { const l = D_LINES.slice(0, DL_R13); for (let i = 0; l.join('\n').length < size; i++) l.push(`| \`n${i}\` | \`f\` |  |`); return md(...l); },
    '(g) unclosed backtick runs in a New text cell': (size) => d13(D_NAME, 'search', runs(size)),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Docs that change: ${label}`, (size) => { const spec = make(size); return () => missingDocImpact(spec, DA); });
});

// Job 215's Boundary probes table: [Probe, input, the rules missingDocImpact gives, anchors when not job.mjs, cfg].
const GATE = { probes: { docAnchors: ['gate'] } };
const DOCS_CHANGE_PROBES: [string, string, string[], string[]?, unknown?][] = [
  ['S1 missing', D0, ['docs-change-missing']],
  ['S1 twice', md(DOC_D, '', '## Docs that change', '', defined(D_LINES[DL_HEADER]), defined(D_LINES[DL_SEPARATOR])), []],
  ['S1 stray (colon)', dWith((l) => { l[DL_HEADING] = '## Docs that change:'; }), ['docs-change-missing']],
  ['S1 stray (upper case)', dWith((l) => { l[DL_HEADING] = '## DOCS THAT CHANGE'; }), []],
  ['S1 stray (level three)', dWith((l) => { l[DL_HEADING] = '### Docs that change'; }), ['docs-change-missing']],
  ['S1 stray (in a fence)', dWith((l) => { l.splice(DL_HEADING, 0, TICKS); l.push(TICKS); }), ['docs-change-missing']],
  ['S1 stray (in a comment)', dWith((l) => { l.splice(DL_HEADING, 0, '<!--'); l.push('-->'); }), ['docs-change-missing']],
  ['S1 stray (above the criteria)', dWith((l) => l.splice(2, 0, ...l.splice(DL_HEADING), '')), []],
  ['S2 missing', dWith((l) => l.splice(DL_HEADER, 1)), ['docs-change-table-unreadable']],
  ['S2 twice', dWith((l) => l.splice(DL_R13, 0, defined(l[DL_HEADER]))), ['docs-change-row-unreadable']],
  ['S2 stray (lower case)', dWith((l) => { l[DL_HEADER] = defined(l[DL_HEADER]).toLowerCase(); }), []],
  ['S2 stray (Change)', dWith((l) => { l[DL_HEADER] = '| Name | Where | Change |'; }), ['docs-change-table-unreadable']],
  ['S2 stray (prose before)', dWith((l) => l.splice(DL_HEADER, 0, 'Each row was found by grep.', '')), []],
  ['S3 missing', dWith((l) => l.splice(DL_SEPARATOR, 1)), ['docs-change-table-unreadable']],
  ['S3 twice', dWith((l) => l.splice(DL_SEPARATOR, 0, defined(l[DL_SEPARATOR]))), ['docs-change-row-unreadable']],
  ['S3 stray (alignment colons)', dWith((l) => { l[DL_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', dWith((l) => { l[DL_SEPARATOR] = '|---|---|'; }), ['docs-change-table-unreadable']],
  ['S4 missing', dWith((l) => l.splice(DL_R13, 1)), ['docs-change-search-missing']],
  ['S4 twice', dWith((l) => l.splice(DL_R13, 0, defined(l[DL_R13]))), []],
  ['S4 stray (fourth cell)', dWith((l) => { l[DL_R13] += ' extra |'; }), D_ROW_LOST],
  ['S4 stray (blank line)', dWith((l) => l.splice(DL_R13, 0, '')), ['docs-change-search-missing']],
  ['S4 stray (indented)', dWith((l) => { l[DL_R13] = `  ${l[DL_R13]}`; }), ['docs-change-search-missing']],
  ['S4 stray (unescaped pipe)', d13(D_NAME, 'search', '`a|b`'), D_ROW_LOST],
  ['S4 stray (escaped pipe)', d13(D_NAME, 'search', `\`a${BACKSLASH}|b\``), []],
  ['S4 stray (bold Search.)', d13(D_NAME, '**Search.**', D_SEARCH), []],
  ['S4 stray (search in a span)', d13(D_NAME, '`search`', D_SEARCH), []],
  ['S4 stray (Search)', d13(D_NAME, 'Search', D_SEARCH), []],
  ['S4 stray (no-break space)', d13(D_NAME, `search${String.fromCharCode(0xa0)}`, D_SEARCH), []],
  ['S4 stray (s_e_a_r_c_h)', d13(D_NAME, 's_e_a_r_c_h', D_SEARCH), []],
  ['S4 stray (searched)', d13(D_NAME, 'searched', D_SEARCH), D_ROW_LOST],
  ['S4 stray (none)', d13(D_NAME, 'none', D_SEARCH), D_ROW_LOST],
  ['name bare', d13('spec-done', 'search', D_SEARCH), D_ROW_LOST],
  ['name tbd', d13('`TBD`', 'search', D_SEARCH), D_ROW_LOST],
  ['name bold', d13(`**${D_NAME}**`, 'search', D_SEARCH), []],
  ['name invisible', d13(`\`spec${String.fromCharCode(0x200b)}-done\``, 'search', D_SEARCH), []],
  ['name other', d13('`toCsv`', 'search', D_SEARCH), []],
  ['search prose', d13(D_NAME, 'search', 'searched the docs'), D_ROW_LOST],
  ['search tbd', d13(D_NAME, 'search', '`TBD`'), D_ROW_LOST],
  ['search placeholder', d13(D_NAME, 'search', '`<search>`'), D_ROW_LOST],
  ['search empty', d13(D_NAME, 'search', ''), D_ROW_LOST],
  ['S5 missing', dWith((l) => l.splice(DL_R14, 1)), []],
  ['S5 twice', dWith((l) => l.push(defined(l[DL_R14]))), []],
  ['S5 stray', dWith((l) => { l[DL_R14] += ' extra |'; }), ['docs-change-row-unreadable']],
  ['subject bare', d14('spec-done', D_FILE, D_TEXT), ['docs-change-row-unreadable']],
  ['subject placeholder', d14('`<subject>`', D_FILE, D_TEXT), ['docs-change-row-unreadable']],
  ['file line', d14(D_NAME, '`.claude/skills/factory/SKILL.md:115`', D_TEXT), []],
  ['file bare', d14(D_NAME, '.claude/skills/factory/SKILL.md', D_TEXT), ['docs-change-row-unreadable']],
  ['file placeholder', d14(D_NAME, '`<file>`', D_TEXT), ['docs-change-row-unreadable']],
  ['text empty', d14(D_NAME, D_FILE, ''), ['docs-change-row-unreadable']],
  ['text dash', d14(D_NAME, D_FILE, '-'), ['docs-change-row-unreadable']],
  ['text tbd', d14(D_NAME, D_FILE, 'TBD.'), ['docs-change-row-unreadable']],
  ['text keeps', d14(D_NAME, D_FILE, 'keeps its text: it names no check'), []],
  ['name goal', D_GOAL, [], []],
  ['name outside', md('## Plan', '1. Change `quote`.', '', '## Out of scope', '', '- `job.mjs`'), [], []],
  ['name heading', md('## Plan (ordered)', '1. Change `job.mjs`.'), [], []],
  ['name later', md('## Plan', '1. Change `quote`.', '', '## Plan', '1. Change `job.mjs`.'), [], []],
  ['name fence', md('## Plan', TICKS, 'node factory/bin/job.mjs spec-done 7', TICKS), ['docs-change-missing']],
  ['name prose', md('## Plan', '1. Change factory/bin/job.mjs.'), ['docs-change-missing']],
  ['name near', md('## Plan', '1. Change `myjob.mjs` and `job.mjsx`.'), [], []],
  ['name order', D_TWO_NAMES, ['docs-change-missing'], ['job.mjs', 'decideFastLane']],
  ['name comment', md('## Plan', '1. <!-- `job.mjs` -->'), ['docs-change-missing']],
  ['name unclosed', md('## Plan', TICKS, 'x', '', '## Out of scope', '', '- `job.mjs`'), ['docs-change-missing']],
  ['name lower', md('## Plan', '1. The gate runs.'), [], [], GATE],
  ['name lowerspan', md('## Plan', '1. The `gate` runs.'), ['docs-change-missing'], ['gate'], GATE],
  ['name off', D0, [], [], DEFAULT_CONFIG],
  ['name unfired', md('## Plan', '1. Change `quote`.', '', '## Docs that change', '', '| Name | File | New text |', '|---|---|---|'), [], []],
];

test('Docs that change: every row of the Boundary probes table', () => {
  for (const [label, input, expected, anchors = ['job.mjs'], cfg = DA] of DOCS_CHANGE_PROBES) {
    const r = missingDocImpact(input, cfg);
    assert.deepEqual([rules(r), r.anchors], [expected, anchors], label);
  }
});
