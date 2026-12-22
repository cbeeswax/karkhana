// Tests of the Decision tables check, in factory/lib/core/spec/decision-tables.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { missingDecisionTables } from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { Probe } from '../factory/lib/core/spec/index.mts';
import {
  md,
  rules,
} from './core-shared.mts';
import { TICKS, defined } from './core-spec-fixtures.mts';
import type { Lines } from './core-spec-fixtures.mts';

// ---- Decision tables (lesson L41, job 216)

// Fixture G of job 216's spec, as lines; dtWith edits a copy (null drops a line) and ends it with one line break.
/** A line of G as a test writes it: null drops it. */
type DtLines = Lines<11, string | null>;
const DT_LINES: Lines<11> = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: a.txt exists.',
  '- [ ] AC2: b.txt exists.',
  '',
  '## Decision tables',
  '',
  '| Table | Throws | Overlap |',
  '|---|---|---|',
  '| `classifyPath` | AC1 | does not apply: one class per path |',
];
const [DT_AC1, DT_AC2, DT_HEADING, DT_HEADER, DT_SEPARATOR, DT_ROW] = [3, 4, 6, 8, 9, 10] as const;
const dtWith = (edit: (lines: DtLines) => void): string => { const l: DtLines = [...DT_LINES]; edit(l); return md(...l.filter((x) => x !== null), ''); };
const DT_G = dtWith(() => {});
const dtRow = (table: string, throws: string, overlap: string): string => `| ${table} | ${throws} | ${overlap} |`;
const dtThrows = (cell: string): string => dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', cell, 'does not apply: one class per path'); });
const dtOverlap = (cell: string): string => dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', 'AC1', cell); });
const dtCells = (throws: string, overlap: string): string => dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', throws, overlap); });
const DT_NONE_ROW = dtRow('none', 'nothing is classified', 'does not apply');
const dtNone = (table: string, throws: string = 'nothing is classified', overlap: string = 'does not apply'): string => dtWith((l) => { l[DT_ROW] = dtRow(table, throws, overlap); });
const DT_SECTION_ONLY = md(...DT_LINES.slice(DT_HEADING), '');
const [DT_BS, DT_TAB, DT_CR, DT_ZWSP, DT_NBSP] = [92, 9, 13, 0x200b, 0xa0].map((c) => String.fromCharCode(c));
const DT_PREFIX = 'Lesson L41: a spec that classifies inputs says what happens when the classifying call throws and which row wins when two apply.';
const DT_FORMAT = 'See "Decision tables" in .claude/agents/factory-spec.md.';
const DT_MISSING = `${DT_PREFIX} Add a "## Decision tables" section: a table with the header | Table | Throws | Overlap |, then |---|---|---|, and one row per decision table or classifier in the spec, citing in Throws the acceptance criterion that pins what happens when the classifying call throws and in Overlap the one that pins which row wins when two apply, or writing does not apply and the reason. A spec that classifies nothing has the one row | none | <why nothing is classified> | does not apply |. ${DT_FORMAT}`;
const dtUnreadableTable = (reason: string): string => `${DT_PREFIX} The "## Decision tables" section needs a table with the header | Table | Throws | Overlap |, then a three-cell separator such as |---|---|---|, but ${reason}. ${DT_FORMAT}`;
const DT_EMPTY = `The "## Decision tables" table has no rows. Add one row per decision table or classifier, or the one row | none | <why nothing is classified> | does not apply |. ${DT_FORMAT}`;
const dtRowUnreadable = (line: string): string => `The Decision tables row ${line} cannot be read: it needs exactly three cells and a Table cell naming the decision table or classifier, and a none row must be the table's only row. Escape a pipe inside a cell as ${DT_BS}|. ${DT_FORMAT}`;
const dtThrowsUnanswered = (line: string): string => `The Decision tables row ${line} does not answer Throws: cite the acceptance criterion of this spec that pins what happens when the classifying call throws, or write does not apply and the reason; on a none row, give the reason nothing is classified. ${DT_FORMAT}`;
const dtOverlapUnanswered = (line: string): string => `The Decision tables row ${line} does not answer Overlap: cite the acceptance criterion of this spec that pins which row or message wins when two apply to one input, or write does not apply and the reason. ${DT_FORMAT}`;

test('Decision tables: missingDecisionTables reads fixture G and returns early on anything else (AC1)', () => {
  assert.deepEqual(missingDecisionTables(DT_G), { criteria: ['AC1', 'AC2'], problems: [] });
  const throwing = { toString() { throw new Error('no'); } };
  for (const input of [null, [null], undefined, 42, {}, '', throwing, DT_SECTION_ONLY]) {
    assert.deepEqual(missingDecisionTables(input), { criteria: [], problems: [] }, typeof input === 'string' ? JSON.stringify(input.slice(0, 20)) : String(input?.constructor?.name ?? input));
  }
  assert.deepEqual(missingDecisionTables(String.fromCharCode(0xd800) + DT_G), missingDecisionTables(DT_G), 'a lone high surrogate first');
});

test('Decision tables: a spec with criteria and no section gets the one missing problem (AC2)', () => {
  const none = dtWith((l) => { l.splice(DT_HEADING, 5); });
  assert.deepEqual(missingDecisionTables(none), { criteria: ['AC1', 'AC2'], problems: [{ rule: 'decision-tables-missing', message: DT_MISSING }] });
});

test('Decision tables: an unreadable table names the reason sectionTable gives (AC3)', () => {
  const only = (spec: unknown): Probe[] => missingDecisionTables(spec).problems;
  assert.deepEqual(only(dtWith((l) => { l[DT_HEADER] = '| Table | Throws | Precedence |'; })), [{ rule: 'decision-tables-table-unreadable', message: dtUnreadableTable('its first table line is | Table | Throws | Precedence |') }]);
  assert.deepEqual(only(dtWith((l) => { l.splice(DT_HEADER, 3); })), [{ rule: 'decision-tables-table-unreadable', message: dtUnreadableTable('it has no table outside a code block or HTML comment') }]);
  assert.deepEqual(only(dtWith((l) => { l[DT_SEPARATOR] = null; })), [{ rule: 'decision-tables-table-unreadable', message: dtUnreadableTable('the line under its header is not a three-cell separator') }]);
});

test('Decision tables: stages are exclusive and rows are read in table order (AC4)', () => {
  const tbdFirst = dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', 'TBD', 'does not apply: one class per path'); l.splice(DT_ROW, 0, dtRow('`TBD`', 'x', 'y')); });
  assert.deepEqual(rules(missingDecisionTables(tbdFirst)), ['decision-tables-row-unreadable', 'decision-tables-throws-unanswered']);
  assert.deepEqual(rules(missingDecisionTables(dtWith((l) => l.push('| none | - | - |')))), ['decision-tables-row-unreadable']);
  assert.deepEqual(rules(missingDecisionTables(dtCells('TBD', 'AC9'))), ['decision-tables-throws-unanswered', 'decision-tables-overlap-unanswered']);
});

test('Decision tables: what answers a Throws or Overlap cell (AC5)', () => {
  const answers = (cell: string): boolean => missingDecisionTables(dtThrows(cell)).problems.length === 0;
  const passing = ['AC1', 'ac1', '**AC1**', 'AC9, AC2', 'AC1.', 'AC1-x', 'Does Not Apply: pure', 'does not apply: 1', '`does not apply`: pure', `does not app${DT_ZWSP}ly: pure`, `does${DT_NBSP}not apply: pure`];
  const failing = ['AC9', 'AC1a', 'AC1_x', 'see ac1x', 'TBD', '', 'does not apply', 'does not apply.', 'does not apply -', 'does not applying x', 'it does not apply: pure', 'n/a: pure', 'not applicable: pure',
    `does${DT_TAB}not${DT_TAB}apply: pure`, `does not${DT_CR}apply: pure`, `see${DT_TAB}AC1`, `AC1${DT_TAB}x`];
  for (const cell of passing) assert.equal(answers(cell), true, JSON.stringify(cell));
  for (const cell of failing) assert.equal(answers(cell), false, JSON.stringify(cell));
  const noneRow = (throws: string): string[] => rules(missingDecisionTables(dtNone('none', throws)));
  assert.deepEqual([noneRow('does not apply'), noneRow('-'), noneRow('')], [[], ['decision-tables-throws-unanswered'], ['decision-tables-throws-unanswered']]);
});

test('Decision tables: the prefix goes on the first message only, and every message ends with the format (AC6)', () => {
  const line = '| `classifyPath` | TBD | AC9 |';
  assert.deepEqual(missingDecisionTables(dtCells('TBD', 'AC9')).problems, [
    { rule: 'decision-tables-throws-unanswered', message: `${DT_PREFIX} ${dtThrowsUnanswered(line)}` },
    { rule: 'decision-tables-overlap-unanswered', message: dtOverlapUnanswered(line) },
  ]);
  assert.deepEqual(missingDecisionTables(dtWith((l) => { l[DT_ROW] = null; })).problems, [{ rule: 'decision-tables-empty', message: `${DT_PREFIX} ${DT_EMPTY}` }]);
  const twoBad = dtWith((l) => l.push('| none | a | b |', '| none | c | d |'));
  assert.deepEqual(missingDecisionTables(twoBad).problems, [
    { rule: 'decision-tables-row-unreadable', message: `${DT_PREFIX} ${dtRowUnreadable('| none | a | b |')}` },
    { rule: 'decision-tables-row-unreadable', message: dtRowUnreadable('| none | c | d |') },
  ]);
});

test('Decision tables: a cited criterion is a whole token equal to an id of this spec (AC7)', () => {
  assert.deepEqual(rules(missingDecisionTables(dtThrows('AC9'))), ['decision-tables-throws-unanswered'], 'an id-shaped test would pass it');
  assert.deepEqual(rules(missingDecisionTables(dtThrows('AC1a: x'))), ['decision-tables-throws-unanswered'], 'a substring test would pass it');
});

test('Decision tables: missingDecisionTables runs in linear time (AC8)', () => {
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const shapes: Record<string, (size: number) => string> = {
    '(a) repeated rows': (size) => dtWith((l) => { while (l.join('\n').length < size) l.push(...Array(100).fill(l[DT_ROW])); }),
    '(b) n rows citing unknown ids': (size) => {
      const n = Math.floor(size / 40);
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      return md('## Acceptance criteria', ...ids.map((i) => `- [ ] AC${i}: x.`), '## Decision tables', DT_LINES[DT_HEADER], DT_LINES[DT_SEPARATOR], ...ids.map((i) => dtRow('x', `AC${n + i}`, `AC${n + i}`)));
    },
    '(c) does not apply then hyphens': (size) => dtThrows(`does not apply${'-'.repeat(size)}`),
    '(d) one long row of a| pairs': (size) => dtWith((l) => { l[DT_ROW] = `|${'a|'.repeat(size / 2)}`; }),
    '(e) unclosed comment above the heading': (size) => dtWith((l) => { l.splice(DT_HEADING, 0, '<!--'); while (l.join('\n').length < size) l.push(...Array(100).fill(l[DT_ROW + 1])); }),
    '(f) many tokens, none a criterion': (size) => dtThrows(fill('ac1x ', size)),
    '(g) unclosed backtick runs': (size) => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return dtThrows(s); },
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Decision tables: ${label}`, (size) => { const spec = make(size); return () => missingDecisionTables(spec); });
});

// Job 216's Boundary probes table: [Probe, input, the rules missingDecisionTables gives, criteria when not AC1 and AC2].
const DT_RU = 'decision-tables-row-unreadable';
const DT_TU = 'decision-tables-throws-unanswered';
const DT_OU = 'decision-tables-overlap-unanswered';
const DT_MS = 'decision-tables-missing';
const DT_TB = 'decision-tables-table-unreadable';
const DECISION_TABLE_PROBES: [string, string, string[], string[]?][] = [
  ['S1 missing', dtWith((l) => l.splice(DT_HEADING, 5)), [DT_MS]],
  ['S1 twice (pass)', dtWith((l) => l.push('', '## Decision tables', '', '| Table | Throws |')), []],
  ['S1 twice (hold)', dtWith((l) => l.splice(DT_HEADING, 0, '## Decision tables', '', '| Table | Throws |', '')), [DT_TB]],
  ['S1 stray (colon)', dtWith((l) => { l[DT_HEADING] = '## Decision tables:'; }), [DT_MS]],
  ['S1 stray (upper case)', dtWith((l) => { l[DT_HEADING] = '## DECISION TABLES'; }), []],
  ['S1 stray (in a fence)', dtWith((l) => { l.splice(DT_HEADING, 0, TICKS); l.push(TICKS); }), [DT_MS]],
  ['S1 stray (unclosed fence above)', dtWith((l) => l.splice(DT_HEADING, 0, TICKS)), [DT_MS]],
  ['S1 stray (level three)', dtWith((l) => { l[DT_HEADING] = '### Decision tables'; }), [DT_MS]],
  ['S1 stray (HTML comment)', dtWith((l) => { l.splice(DT_HEADING, 0, '<!--'); l.push('-->'); }), [DT_MS]],
  ['S1 stray (another heading)', dtWith((l) => { l[DT_HEADING] = '## Decisions that are hard to reverse'; }), [DT_MS]],
  ['S1 stray (CRLF)', DT_G.replace(/\n/g, '\r\n'), []],
  ['S1 stray (closing hashes)', dtWith((l) => { l[DT_HEADING] = '## Decision tables ##'; }), [DT_MS]],
  ['S1 stray (indented)', dtWith((l) => { l[DT_HEADING] = ' ## Decision tables'; }), [DT_MS]],
  ['S1 stray (setext)', dtWith((l) => { l[DT_HEADING] = 'Decision tables'; l.splice(DT_HEADING + 1, 0, '---'); }), [DT_MS]],
  ['S1 stray (above the criteria)', md(...DT_LINES.slice(0, 2), ...DT_LINES.slice(DT_HEADING), '', ...DT_LINES.slice(2, DT_HEADING - 1), ''), []],
  ['S2 missing', dtWith((l) => { l[DT_HEADER] = null; }), [DT_TB]],
  ['S2 twice', dtWith((l) => l.splice(DT_ROW, 0, DT_LINES[DT_HEADER])), [DT_TU, DT_OU]],
  ['S2 stray (Precedence)', dtWith((l) => { l[DT_HEADER] = '| Table | Throws | Precedence |'; }), [DT_TB]],
  ['S2 stray (fourth cell)', dtWith((l) => { l[DT_HEADER] = '| Table | Throws | Overlap | Notes |'; }), [DT_TB]],
  ['S2 stray (lower case)', dtWith((l) => { l[DT_HEADER] = '| table | throws | overlap |'; }), []],
  ['S2 stray (prose first)', dtWith((l) => l.splice(DT_HEADER, 0, 'One classifier.', '')), []],
  ['S3 missing', dtWith((l) => { l[DT_SEPARATOR] = null; }), [DT_TB]],
  ['S3 twice', dtWith((l) => l.splice(DT_ROW, 0, DT_LINES[DT_SEPARATOR])), [DT_RU]],
  ['S3 stray (alignment)', dtWith((l) => { l[DT_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', dtWith((l) => { l[DT_SEPARATOR] = '|---|---|'; }), [DT_TB]],
  ['S4 missing', dtWith((l) => { l[DT_ROW] = null; }), ['decision-tables-empty']],
  ['S4 twice', dtWith((l) => l.push(DT_LINES[DT_ROW])), []],
  ['S4 stray (fourth cell)', dtWith((l) => { l[DT_ROW] += ' extra |'; }), [DT_RU]],
  ['S4 stray (blank line first)', dtWith((l) => l.splice(DT_ROW, 0, '')), ['decision-tables-empty']],
  ['S4 stray (indented)', dtWith((l) => { l[DT_ROW] = `  ${l[DT_ROW]}`; }), ['decision-tables-empty']],
  ['S4 stray (bare pipe in a span)', dtThrows('AC1 `a|b`'), [DT_RU]],
  ['S4 stray (escaped pipe in a span)', dtThrows(`AC1 \`a${DT_BS}|b\``), []],
  ['S4 stray (single pipe)', dtWith((l) => { l[DT_ROW] = '|'; }), [DT_RU]],
  ['S4 stray (no trailing pipe)', dtWith((l) => { l[DT_ROW] = defined(l[DT_ROW]).slice(0, -2); }), []],
  ['table tbd', dtNone('`TBD`', 'AC1', 'AC2'), [DT_RU]],
  ['table empty', dtNone('', 'AC1', 'AC2'), [DT_RU]],
  ['table words', dtNone('the path classes', 'AC1', 'AC2'), []],
  ['table template', dtNone('<the table or classifier>', '<the criterion that pins a throwing call, or does not apply and why>', '<the criterion that pins which row wins, or does not apply and why>'), [DT_RU]],
  ['table none prefix', dtNone('none: nothing'), [DT_TU, DT_OU]],
  ['table none', dtNone('none'), []],
  ['table none bold', dtNone('**none.**'), []],
  ['table none code', dtNone('`none`'), []],
  ['table none beside', dtWith((l) => l.push(DT_NONE_ROW)), [DT_RU]],
  ['table none twice', dtWith((l) => { l[DT_ROW] = dtRow('none', 'a', 'b'); l.push(dtRow('none', 'c', 'd')); }), [DT_RU, DT_RU]],
  ['table none dash', dtNone('none', '-'), [DT_TU]],
  ['table none empty', dtNone('none', 'nothing is classified', ''), [DT_OU]],
  ['table none bad beside', dtWith((l) => l.push(dtRow('none', '-', '-'))), [DT_RU]],
  ['table unreadable first', dtWith((l) => { l[DT_ROW] = dtRow('`classifyPath`', 'TBD', 'does not apply: one class per path'); l.splice(DT_ROW, 0, dtRow('`TBD`', 'x', 'y')); }), [DT_RU, DT_TU]],
  ['throws second id', dtThrows('AC2'), []],
  ['throws lower', dtThrows('ac1'), []],
  ['throws bold', dtThrows('**AC1**'), []],
  ['throws list', dtThrows('AC9, AC2'), []],
  ['throws fullstop', dtThrows('AC1.'), []],
  ['throws hyphen', dtThrows('AC1-x'), []],
  ['throws unknown', dtThrows('AC9'), [DT_TU]],
  ['throws suffix', dtThrows('AC1a: x'), [DT_TU]],
  ['throws underscore', dtThrows('AC1_x'), [DT_TU]],
  ['throws joined', dtThrows('see ac1x'), [DT_TU]],
  ['throws tbd', dtThrows('TBD'), [DT_TU]],
  ['throws empty', dtThrows(''), [DT_TU]],
  ['throws opt-out bare', dtThrows('does not apply'), [DT_TU]],
  ['throws opt-out stop', dtThrows('does not apply.'), [DT_TU]],
  ['throws opt-out dash', dtThrows('does not apply -'), [DT_TU]],
  ['throws opt-out case', dtThrows('Does Not Apply: pure'), []],
  ['throws opt-out digit', dtThrows('does not apply: 1'), []],
  ['throws opt-out code', dtThrows('`does not apply`: pure'), []],
  ['throws opt-out joined', dtThrows('does not applying x'), [DT_TU]],
  ['throws opt-out late', dtThrows('it does not apply: pure'), [DT_TU]],
  ['throws opt-out na', dtThrows('n/a: pure'), [DT_TU]],
  ['throws opt-out other', dtThrows('not applicable: pure'), [DT_TU]],
  ['throws invisible', dtThrows(`does not app${DT_ZWSP}ly: pure`), []],
  ['throws nbsp', dtThrows(`does${DT_NBSP}not apply: pure`), []],
  ['throws cr', dtThrows(`does not apply${DT_CR}: x`), []],
  ['throws cr joins', dtThrows(`does not${DT_CR}apply: pure`), [DT_TU]],
  ['throws tab', dtThrows(`does${DT_TAB}not${DT_TAB}apply: pure`), [DT_TU]],
  ['throws tab cite', dtThrows(`see${DT_TAB}AC1`), [DT_TU]],
  ['throws tab after id', dtThrows(`AC1${DT_TAB}x`), [DT_TU]],
  ['throws emoji reason', dtThrows(`does not apply: ${String.fromCodePoint(0x1f600)}`), [DT_TU]],
  ['throws criteria bold id', dtWith((l) => { l[DT_AC1] = '- [ ] **AC1**: a.txt exists.'; }), []],
  ['overlap cited', dtOverlap('AC1'), []],
  ['overlap unknown', dtOverlap('AC9'), [DT_OU]],
  ['overlap both', dtCells('TBD', 'AC9'), [DT_TU, DT_OU]],
  ['overlap after opt-out', dtCells('does not apply', 'AC9'), [DT_TU, DT_OU]],
  ['table suffix id', dtWith((l) => { l[DT_AC2] = '- [ ] AC16a: b.txt exists.'; l[DT_ROW] = dtRow('`classifyPath`', 'AC16a', 'does not apply: one class per path'); }), [], ['AC1', 'AC16A']],
  ['table no criteria', DT_SECTION_ONLY, [], []],
];

test('Decision tables: every Boundary probes row of job 216 (AC4, AC5)', () => {
  for (const [label, input, expected, criteria = ['AC1', 'AC2']] of DECISION_TABLE_PROBES) {
    const result = missingDecisionTables(input);
    assert.deepEqual([rules(result), result.criteria], [expected, criteria], label);
  }
});
