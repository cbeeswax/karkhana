// The three-cell tables the spec check files hold (factory/lib/core/tables.mts): the helpers that moved there out of
// spec-checks and context (#551), each read on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEW_PROBE, TABLE_SEPARATOR, commentedLines, probeKey, sectionTable, sectionTableRows, tableCells } from '../factory/lib/core/tables.mts';
import { fenced } from '../factory/lib/core/markdown.mts';
import type { CommentableLine } from '../factory/lib/core/tables.mts';

test('tableCells and TABLE_SEPARATOR: a row\'s cells, an escaped pipe kept, and a three-cell separator', () => {
  assert.deepEqual(tableCells('| a | b \\| c | d |'), ['a', 'b | c', 'd']);
  assert.deepEqual(tableCells('| a | b'), ['a', 'b']);
  assert.deepEqual(tableCells('no pipes'), []);
  assert.deepEqual(tableCells('|'), []);
  for (const l of ['|---|---|---|', '| :-- | :-: | --: |', '|-|-|-']) assert.ok(TABLE_SEPARATOR.test(l), l);
  for (const l of ['|---|---|', '| a | b | c |', '']) assert.ok(!TABLE_SEPARATOR.test(l), l);
});

test('commentedLines: lines an HTML comment covers, markers in code ignored, the same array back', () => {
  const lines: CommentableLine[] = fenced('a\n<!-- x\ny\n--> z\n`<!--` w\n```\n<!--\n```\nend');
  const out = commentedLines(lines);
  assert.equal(out, lines);
  assert.deepEqual(out.map((l) => l.commented), [false, true, true, true, false, false, false, false, false]);
  assert.deepEqual(commentedLines([]), []);
});

test('probeKey and NEW_PROBE: a probe Input as compared, and whether it is a new one', () => {
  assert.equal(probeKey('  **A\u200b**  `x`  B '), 'a x b');
  assert.equal(probeKey('x\ty'), 'xy', 'a tab is a control character, so it goes before spaces are collapsed');
  assert.equal(probeKey('ＡＢ'), 'ab', 'NFKC');
  for (const k of ['a', '1', 'tbd x']) assert.ok(NEW_PROBE.test(k), k);
  for (const k of ['', '<input>', 'tbd', 'tbd.', '...', '<x>.']) assert.ok(!NEW_PROBE.test(k), k);
});

test('sectionTable and sectionTableRows: the first table of a section, rows grouped by their first cell', () => {
  const text = '# T\n## Sections checked\n\n| Section | Status | Note |\n|---|---|---|\n| A | ok | 1 |\n| **a** | gap | 2 |\n| B | ok | 3 |\n\n| C | x | y |\n';
  const t = sectionTable(text, 'Sections checked', 'section|status|note');
  assert.equal(t.state, 'ok');
  assert.equal(t.line, null);
  assert.deepEqual([...t.rows], [
    ['a', [{ cells: ['A', 'ok', '1'], line: '| A | ok | 1 |', at: 0 }, { cells: ['**a**', 'gap', '2'], line: '| **a** | gap | 2 |', at: 1 }]],
    ['b', [{ cells: ['B', 'ok', '3'], line: '| B | ok | 3 |', at: 2 }]],
  ]);
  assert.deepEqual(sectionTableRows(text, 'Sections checked', 'section|status|note'), t.rows);
  assert.equal(sectionTable('# T\n', 'Sections checked', 'a|b|c').state, 'no-section');
  assert.equal(sectionTable('## Sections checked\ntext\n', 'Sections checked', 'a|b|c').state, 'no-table');
  assert.deepEqual(sectionTable('## Sections checked\n| X | Y | Z |\n', 'Sections checked', 'a|b|c'), { state: 'header', line: '| X | Y | Z |', rows: new Map() });
  assert.equal(sectionTable('## Sections checked\n| A | B | C |\n| x |\n', 'Sections checked', 'a|b|c').state, 'separator');
  assert.equal(sectionTable('<!--\n## Sections checked\n-->\n', 'Sections checked', 'a|b|c').state, 'no-section', 'a commented heading is not read');
});
