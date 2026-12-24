// Tests of missingProbesBeyond, in factory/lib/core/spec/probes-beyond.mts (split from core-context.test.mts, #580; moved with it out of the context area, #530).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  missingBoundaryProbes,
  missingProbesBeyond,
} from '../factory/lib/core.mts';
import {
  BEYOND,
  CORE,
  NEW_ROW,
  gd,
  probesSpec,
  rules,
} from './core-shared.mts';
import { itemAt } from './core-context-fixtures.mts';

test('missingProbesBeyond: one new, readable row passes; copies, fences, blanks and repeats do not', () => {
  const spec = probesSpec();
  const beyond = (text: string, s: string = spec, diff = '') => missingProbesBeyond({ spec: s, text, file: 'build-1.md', diff }).map((p) => p.rule);
  const MISSING = ['probes-beyond-missing'];
  assert.deepEqual(beyond(`# Build\n\n${BEYOND(NEW_ROW)}`), []);
  for (const [label, text] of [
    ['S6 missing', '# Build\n'], ['S6 twice', BEYOND('| a | input 0 | hold |') + BEYOND(NEW_ROW)], ['S6 stray', BEYOND(NEW_ROW).replace('spec', 'spec:')],
    ['input copied', BEYOND('| run=0 | `INPUT`   3 | hold |')], ['input fenced', `- AC1: met.\n  \`\`\`\n${BEYOND(NEW_ROW)}  \`\`\`\n`],
    ['input beyond blank', BEYOND('| a |  | hold |')], ['input beyond backticks', BEYOND('| a | `` | hold |')], ['expected ok', BEYOND('| a | new | ok |')],
    ['zero-width input', BEYOND('| a | ​ | hold |')], ['copy with a zero-width space', BEYOND('| a | input​ 3 | hold |')],
  ] as const) assert.deepEqual(beyond(text), MISSING, label);
  assert.match(itemAt(missingProbesBeyond({ spec, text: '', file: 'grill-2.md' }), 0).message, /grill-2\.md needs a "## Probes beyond the spec"/);
  assert.deepEqual(beyond('', '# Spec\n'), [], 'quiet spec, no diff');
  assert.deepEqual(beyond('', '# Spec\n', gd(CORE, ['+decideApproval();'])), MISSING, 'the diff fires');
  assert.deepEqual(beyond('', '## Boundary probes\n'), MISSING, 'a section with no anchor');
});

test('missingProbesBeyond: a new row has a letter or digit and differs from every spec Input under probeKey (#51)', () => {
  const beyond = (text: string, spec: string = probesSpec()) => missingProbesBeyond({ spec, text, file: 'build-1.md' }).map((p) => p.rule);
  const row = (input: string, expected = 'hold') => `| p | ${input} | ${expected} |`;
  const MISSING = ['probes-beyond-missing'];
  const notNew = ['TBD', 'tbd.', '**tbd**', '-', '<input>', '`<input>`', '<input>.', '**input 3**', 'input _3_', '~~input 3~~', '\uff49\uff4e\uff50\uff55\uff54 \uff13', 'in\u200bput 3', 'in\u034fput 3'];
  for (const input of notNew) assert.deepEqual(beyond(BEYOND(row(input))), MISSING, input);
  // Accepted residuals (Known limits): code cannot judge meaning, nor undo escapes and entities.
  for (const input of ['7', 'Input A.', 'N/A', 'none', 'TBD!', 'input 3.', 'a new input', '\\*\\*tbd\\*\\*', '&#116;bd', 'inp\\-ut 3']) assert.deepEqual(beyond(BEYOND(row(input))), [], input);
  const table = BEYOND(NEW_ROW);
  for (const [label, text, want] of [
    ['S6 twice', BEYOND(NEW_ROW, NEW_ROW), []],
    ['S6 stray', BEYOND('| a | new |'), MISSING],
    ['tags any', BEYOND('| anything | a new input | hold |'), []],
    ['verdict any', BEYOND(row('a new input', 'Hold (note)')), []],
    ['verdict stray', BEYOND(row('a new input', 'ok')), MISSING],
    ['input script hidden', `<script>\n${table}</script>\n`, []],
    ['input fence hides comment', `    \`\`\`\n<!--\n    \`\`\`\n${table}-->\n`, []],
    ['input commented', `<!--\n${table}-->\n`, MISSING],
    ['input comment unclosed', `<!--\n${table}`, MISSING],
    ['input outer comment', `## Claims checked\nc.\n<!--\n\n${table}-->\n`, MISSING],
    ['input comment one line', table.replace('| Probe |', '<!-- note -->\n| Probe |'), []],
    ['input comment fenced', `\`\`\`\n<!--\n\`\`\`\n${table}`, []],
    ['input comment in code', BEYOND('| a | `<!--` | hold |', NEW_ROW), []],
  ] as const) assert.deepEqual(beyond(text), want, label);
  const hidden = probesSpec().replace('| Probe |', '<!--\n| Probe |');
  assert.ok(rules(missingBoundaryProbes(`${hidden}\n-->\n`)).includes('probe-table-empty'), 'input spec commented');
  assert.ok(rules(missingBoundaryProbes(hidden)).includes('probe-table-empty'), 'input spec comment unclosed');
  assert.deepEqual(rules(missingBoundaryProbes(probesSpec().replace('| Probe |', '<!-- note -->\n| Probe |'))), [], 'a one-line comment above the spec table');
});
