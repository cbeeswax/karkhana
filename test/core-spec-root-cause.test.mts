// Tests of the Root cause check, in factory/lib/core/spec/root-cause.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { missingRootCause } from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import { md } from './core-shared.mts';
import { TICKS } from './core-spec-fixtures.mts';
import type { Lines } from './core-spec-fixtures.mts';

// ---------------------------------------------------------------- Root cause (#108)

// Fixture R of job 108, one entry per line, the last one empty so the text ends with a line feed. Line n is RC_R[n - 1].
const RC_R: Lines<16> = [
  '# Spec: Fix the CSV export',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] AC1: A field that holds a comma is exported in double quotes.',
  '',
  '## Root cause',
  '',
  "- Reproduction: `toCsv([[1, 'a,b']])` returns `1,a,b`, three fields where the row has two.",
  '- Cause: `toCsv` in `src/export.js` joins the fields of a row with a comma and never quotes a field.',
  '- Why the fix removes it: the new `quote` wraps a field that holds a comma in double quotes before the join.',
  '',
  '## Plan',
  '',
  '1. Add `quote` to `src/export.js` and call it from `toCsv`.',
  '',
];
// Fixture R with its lines edited by `edit`, which gets a copy of the array.
const rcEdit = (edit: (lines: Lines<16>) => void): string => { const lines: Lines<16> = [...RC_R]; edit(lines); return md(...lines); };
const RC_TEXT = md(...RC_R);
const [RC_NBSP, RC_ZWSP, RC_CR, RC_LF, RC_TAB, RC_ELLIPSIS] = [String.fromCharCode(0xa0), String.fromCharCode(0x200b), String.fromCharCode(13), String.fromCharCode(10), String.fromCharCode(9), String.fromCharCode(0x2026)];
const RC_WHY = 'A bug spec names the cause of the bug and why the planned change removes it, not only the symptom.';
const RC_SHAPE = 'The section holds three column-0 list items, each once and each saying something: "- Reproduction: <how the bug was reproduced>", "- Cause: <why it happens, in the code>" and "- Why the fix removes it: <why the planned change removes that cause>".';
const RC_FORMAT = 'See "Root cause" in .claude/agents/factory-spec.md.';
const RC_MISSING = `${RC_WHY} Add a "## Root cause" section. ${RC_SHAPE} ${RC_FORMAT}`;
const rcPartMissing = (label: string): string => `The "## Root cause" section has no "- ${label}:" item. ${RC_SHAPE} ${RC_FORMAT}`;
const rcPartTwice = (label: string, n: number): string => `The "## Root cause" section has ${n} "- ${label}:" items; give it exactly one. ${RC_FORMAT}`;
const rcPartEmpty = (label: string): string => `The "- ${label}:" item of the "## Root cause" section says nothing: write what it asks for, not an empty text, a bare <placeholder> or one of TBD, TODO, n/a, none, unknown, same or see above. ${RC_FORMAT}`;
const [RC_M, RC_PM, RC_PT, RC_PE] = ['root-cause-missing', 'root-cause-part-missing', 'root-cause-part-twice', 'root-cause-part-empty'];
const rcRules = (spec: unknown, type: unknown = 'bug'): string[] => missingRootCause(spec, type).problems.map((p) => p.rule);
const RC_ONLY_MISSING = { problems: [{ rule: RC_M, message: RC_MISSING }] };
// Lines 10 and 11 of R after their labels, for edits that change only the label.
const RC_CAUSE_REST = RC_R[9].slice('- Cause:'.length);
const RC_WHY_REST = RC_R[10].slice('- Why the fix removes it:'.length);
const rcCause = (...lines: string[]): string => rcEdit((l) => l.splice(9, 1, ...lines));
const rcWhy = (...lines: string[]): string => rcEdit((l) => l.splice(10, 1, ...lines));
// A second section, appended or prepended in AC5.
const RC_SECOND = ['## Root cause', '', '- Cause: TBD', ''];
const RC_TRAPS = ['get', 'set', 'has', 'deleteProperty', 'ownKeys', 'getOwnPropertyDescriptor', 'defineProperty', 'getPrototypeOf', 'setPrototypeOf', 'isExtensible', 'preventExtensions', 'apply', 'construct'];
const rcHostile = () => new Proxy({}, Object.fromEntries(RC_TRAPS.map((trap) => [trap, () => { throw new Error(trap); }])));

test('Root cause: any type but bug gives no problems and reads nothing (AC1)', () => {
  for (const type of ['feature', 'refactor', 'chore', 'docs', 'spike', 'Bug', ' bug', null, undefined, 42, ['bug'], Symbol()]) {
    assert.deepEqual(missingRootCause('', type), { problems: [] }, String(type));
  }
  assert.deepEqual(missingRootCause({ get length() { throw new Error('read'); } }, 'feature'), { problems: [] });
  const hostile = rcHostile();
  assert.deepEqual(missingRootCause(hostile, hostile), { problems: [] });
});

test('Root cause: a spec that is not a string is a missing section, and never throws (AC2)', () => {
  const throwing = { toString() { throw new Error('toString'); }, get length() { throw new Error('length'); }, get normalize() { throw new Error('normalize'); }, get split() { throw new Error('split'); } };
  for (const spec of [null, undefined, 42, 10n, Symbol(), throwing, rcHostile()]) {
    for (const input of [spec, [spec]]) {
      const result = missingRootCause(input, 'bug');
      assert.deepEqual(result, RC_ONLY_MISSING, typeof spec);
      assert.deepEqual(Object.keys(result), ['problems']);
    }
  }
  assert.deepEqual(missingRootCause(RC_TEXT, null), { problems: [] });
  assert.deepEqual(missingRootCause(RC_TEXT, [null]), { problems: [] });
  const [a, b] = [missingRootCause(null, 'bug'), missingRootCause(null, 'bug')];
  assert.notEqual(a, b);
  assert.notEqual(a.problems, b.problems);
});

test('Root cause: fixture R passes with line feeds or CRLF, and lone carriage returns make one line (AC3)', () => {
  assert.deepEqual(missingRootCause(RC_TEXT, 'bug'), { problems: [] });
  assert.deepEqual(missingRootCause(RC_TEXT.split(RC_LF).join(RC_CR + RC_LF), 'bug'), { problems: [] });
  assert.deepEqual(missingRootCause(RC_TEXT.split(RC_LF).join(RC_CR), 'bug'), RC_ONLY_MISSING);
});

test('Root cause: the heading is the sectionLines heading outside a code block or comment (AC4)', () => {
  const line7 = (text: string): string => rcEdit((l) => { l[6] = text; });
  for (const spec of ['', rcEdit((l) => l.splice(6, 1)), line7('## Root cause:'), line7('### Root cause'), line7('##  Root cause'), rcEdit((l) => l.splice(6, 1, `${TICKS}markdown`, l[6], TICKS)), line7('<!-- ## Root cause -->')]) {
    assert.deepEqual(missingRootCause(spec, 'bug'), RC_ONLY_MISSING, JSON.stringify(spec.split(RC_LF)[6]));
  }
  assert.deepEqual(rcRules(line7('## root cause')), []);
  assert.deepEqual(rcRules(line7('## Root cause  ')), []);
});

test('Root cause: the section ends only at a # or ## heading outside a code block, and the first one is read (AC5)', () => {
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(9, 0, '### Steps'))), []);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(10, 0, 'Next', '==='))), []);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(11, 0, '', 'Notes', '-----', '', '- Cause: again')), 'bug').problems, [{ rule: RC_PT, message: `${RC_WHY} ${rcPartTwice('Cause', 2)}` }]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(10, 0, '# Other')), 'bug').problems, [{ rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Why the fix removes it')}` }]);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(15, 0, ...RC_SECOND))), []);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(6, 0, ...RC_SECOND)), 'bug').problems, [
    { rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Reproduction')}` },
    { rule: RC_PE, message: rcPartEmpty('Cause') },
    { rule: RC_PM, message: rcPartMissing('Why the fix removes it') },
  ]);
});

test('Root cause: what makes a label line (AC6)', () => {
  const passing = [`- **Cause:**${RC_CAUSE_REST}`, `- **Cause**:${RC_CAUSE_REST}`, `* CAUSE:${RC_CAUSE_REST}`, `-${RC_NBSP}Cause:${RC_CAUSE_REST}`, `-${RC_TAB}Cause:${RC_CAUSE_REST}`, `- Ca${RC_ZWSP}use:${RC_CAUSE_REST}`];
  for (const line of passing) assert.deepEqual(rcRules(rcCause(line)), [], JSON.stringify(line));
  const causeMissing = { problems: [{ rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Cause')}` }] };
  const failing = [[`- Causes:${RC_CAUSE_REST}`], [`- Cause :${RC_CAUSE_REST}`], [`1. Cause:${RC_CAUSE_REST}`], [`- [ ] Cause:${RC_CAUSE_REST}`], [`+ Cause:${RC_CAUSE_REST}`], [`- _Cause_:${RC_CAUSE_REST}`],
    [`  ${RC_R[9]}`], [TICKS, RC_R[9], TICKS], [`<!-- ${RC_R[9]} -->`], [`${RC_R[9]} <!-- note -->`]];
  for (const lines of failing) assert.deepEqual(missingRootCause(rcCause(...lines), 'bug'), causeMissing, JSON.stringify(lines));
  const whyMissing = { problems: [{ rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Why the fix removes it')}` }] };
  for (const line of [`- Why  the fix removes it:${RC_WHY_REST}`, `- Why the${RC_TAB}fix removes it:${RC_WHY_REST}`, '- Why the fix removes it - the new quote']) {
    assert.deepEqual(missingRootCause(rcWhy(line), 'bug'), whyMissing, JSON.stringify(line));
  }
});

test('Root cause: what an item reads as its text (AC7)', () => {
  const joins = '`toCsv` joins fields with a comma.';
  const cases: [string[], string[]][] = [
    [['- Cause:', `  ${joins}`], []],
    [['- Cause:', joins], []],
    [['- Cause:', `- ${joins}`], [RC_PE]],
    [['- Cause:', `${TICKS}js`, "rows.map((r) => r.join(','))", TICKS], []],
    [['- Cause:', `${TICKS}text`, TICKS], [RC_PE]],
    [['- Cause:', '1) step'], []],
    [['- Cause:', '<!--', 'hidden', '-->'], [RC_PE]],
    [['- Cause:', '<!--', TICKS, 'hidden', TICKS, '-->'], []],
  ];
  for (const [lines, expected] of cases) assert.deepEqual(rcRules(rcCause(...lines)), expected, JSON.stringify(lines));
  assert.deepEqual(missingRootCause(rcCause('- Cause:', `- ${joins}`), 'bug').problems, [{ rule: RC_PE, message: `${RC_WHY} ${rcPartEmpty('Cause')}` }]);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(8, 0, 'We reproduced it twice.'))), []);
  assert.deepEqual(rcRules(rcEdit((l) => l.splice(9, 0, `${TICKS}sh`))), [RC_PM, RC_PM]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(9, 0, `${TICKS}sh`)), 'bug').problems.map((p) => p.message), [`${RC_WHY} ${rcPartMissing('Cause')}`, rcPartMissing('Why the fix removes it')]);
});

test('Root cause: an item that says nothing, and one that says anything (AC8)', () => {
  const empty = ['- Cause:', '- Cause: TBD', '- Cause: **N/A.**', '- Cause: see above', '- Cause: <cause>', `- Cause: ... ${'`'.repeat(2)} -`, `- Cause: ${RC_ELLIPSIS}`];
  for (const line of empty) assert.deepEqual(missingRootCause(rcCause(line), 'bug').problems, [{ rule: RC_PE, message: `${RC_WHY} ${rcPartEmpty('Cause')}` }], JSON.stringify(line));
  for (const line of ['- Cause: the bug', '- Cause: TBD!']) assert.deepEqual(rcRules(rcCause(line)), [], line);
  assert.deepEqual(rcRules(rcEdit((l) => { l[8] = '- Reproduction: x'; })), []);
  assert.deepEqual(rcRules(rcWhy('- Why the fix removes it: 1')), []);
});

test('Root cause: one problem per label in label order, twice before empty, WHY on the first (AC9)', () => {
  assert.deepEqual(missingRootCause(rcCause('- Cause: TBD', '- Cause: TBD'), 'bug').problems, [{ rule: RC_PT, message: `${RC_WHY} ${rcPartTwice('Cause', 2)}` }]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(8, 2)), 'bug').problems, [
    { rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Reproduction')}` },
    { rule: RC_PM, message: rcPartMissing('Cause') },
  ]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(8, 3)), 'bug').problems, [
    { rule: RC_PM, message: `${RC_WHY} ${rcPartMissing('Reproduction')}` },
    { rule: RC_PM, message: rcPartMissing('Cause') },
    { rule: RC_PM, message: rcPartMissing('Why the fix removes it') },
  ]);
  assert.deepEqual(missingRootCause(rcEdit((l) => l.splice(9, 0, '- Reproduction: again')), 'bug'), { problems: [{ rule: 'root-cause-part-twice', message: 'A bug spec names the cause of the bug and why the planned change removes it, not only the symptom. The "## Root cause" section has 2 "- Reproduction:" items; give it exactly one. See "Root cause" in .claude/agents/factory-spec.md.' }] });
});

test('Root cause: missingRootCause runs in linear time (AC10)', () => {
  const head = md('## Root cause', '', '');
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const shapes: Record<string, (size: number) => string> = {
    '(a) repeated Cause items': (size) => head + fill(md('- Cause: x', ''), size),
    '(b) one item with many indented lines': (size) => head + md('- Cause:', '') + fill(md('  x', ''), size),
    '(c) unclosed comment above the heading': (size) => md('<!--', '') + head + fill(md('- Cause: x', ''), size),
    '(d) backtick runs on one Cause line': (size) => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return `${head}- Cause: ${s}`; },
    '(e) a bullet then stars': (size) => `${head}- ${'*'.repeat(size)}`,
    '(f) near-miss headings': (size) => fill(md('## Root caus', ''), size),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Root cause: ${label}`, (size) => { const spec = make(size); return () => missingRootCause(spec, 'bug'); });
});

// Job 108's Boundary probes table: [Probe, input, the rules missingRootCause gives, type when not bug].
const ROOT_CAUSE_PROBES: [string, string, string[], unknown?][] = [
  ['S1 missing', rcEdit((l) => l.splice(6, 1)), [RC_M]],
  ['S1 twice (appended)', rcEdit((l) => l.splice(15, 0, ...RC_SECOND)), []],
  ['S1 twice (prepended)', rcEdit((l) => l.splice(6, 0, ...RC_SECOND)), [RC_PM, RC_PE, RC_PM]],
  ['S1 stray (colon)', rcEdit((l) => { l[6] = '## Root cause:'; }), [RC_M]],
  ['S1 stray (level three)', rcEdit((l) => { l[6] = '### Root cause'; }), [RC_M]],
  ['S1 stray (fenced)', rcEdit((l) => l.splice(6, 1, `${TICKS}markdown`, l[6], TICKS)), [RC_M]],
  ['S1 stray (comment)', rcEdit((l) => { l[6] = '<!-- ## Root cause -->'; }), [RC_M]],
  ['S1 stray (lower case)', rcEdit((l) => { l[6] = '## root cause'; }), []],
  ['S1 stray (lone CR)', RC_TEXT.split(RC_LF).join(RC_CR), [RC_M]],
  ['cause setext', rcEdit((l) => l.splice(10, 0, 'Next', '===')), []],
  ['cause comment fence', rcCause('- Cause:', '<!--', TICKS, 'hidden', TICKS, '-->'), []],
  ['S3 twice (setext)', rcEdit((l) => l.splice(11, 0, '', 'Notes', '-----', '', '- Cause: again')), [RC_PT]],
  ['cause unclosed fence', rcEdit((l) => l.splice(9, 0, `${TICKS}sh`)), [RC_PM, RC_PM]],
  ['S2 missing', rcEdit((l) => l.splice(8, 1)), [RC_PM]],
  ['S2 twice', rcEdit((l) => l.splice(9, 0, '- Reproduction: again')), [RC_PT]],
  ['S2 stray (indented)', rcEdit((l) => { l[8] = `  ${l[8]}`; }), [RC_PM]],
  ['repro any', rcEdit((l) => { l[8] = '- Reproduction: x'; }), []],
  ['repro placeholder', rcEdit((l) => { l[8] = '- Reproduction: TBD'; }), [RC_PE]],
  ['S3 missing', rcEdit((l) => l.splice(9, 1)), [RC_PM]],
  ['S3 twice', rcCause(RC_R[9], RC_R[9]), [RC_PT]],
  ['S3 stray (Causes)', rcCause(`- Causes:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (numbered)', rcCause(`1. Cause:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (checkbox)', rcCause(`- [ ] Cause:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (plus)', rcCause(`+ Cause:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (underscore)', rcCause(`- _Cause_:${RC_CAUSE_REST}`), [RC_PM]],
  ['S3 stray (inline comment)', rcCause(`${RC_R[9]} <!-- note -->`), [RC_PM]],
  ['cause any', rcCause('- Cause: the bug'), []],
  ['cause filler', rcCause('- Cause: TBD!'), []],
  ['cause empty', rcCause('- Cause:'), [RC_PE]],
  ['cause ellipsis', rcCause(`- Cause: ${RC_ELLIPSIS}`), [RC_PE]],
  ['cause empty fence', rcCause('- Cause:', `${TICKS}text`, TICKS), [RC_PE]],
  ['S3 twice, cause placeholder', rcCause('- Cause: TBD', '- Cause: TBD'), [RC_PT]],
  ['cause bold', rcCause(`- **Cause:**${RC_CAUSE_REST}`), []],
  ['cause star', rcCause(`* CAUSE:${RC_CAUSE_REST}`), []],
  ['cause tab bullet', rcCause(`-${RC_TAB}Cause:${RC_CAUSE_REST}`), []],
  ['cause continued', rcCause('- Cause:', '  `toCsv` joins fields with a comma.'), []],
  ['cause paren continuation', rcCause('- Cause:', '1) step'), []],
  ['cause list item', rcCause('- Cause:', '- `toCsv` joins fields with a comma.'), [RC_PE]],
  ['S4 missing', rcEdit((l) => l.splice(10, 1)), [RC_PM]],
  ['S4 twice', rcWhy(RC_R[10], RC_R[10]), [RC_PT]],
  ['S4 stray (no colon)', rcWhy('- Why the fix removes it - the new quote'), [RC_PM]],
  ['S4 stray (tab between words)', rcWhy(`- Why the${RC_TAB}fix removes it:${RC_WHY_REST}`), [RC_PM]],
  ['why any', rcWhy('- Why the fix removes it: 1'), []],
  ['why empty', rcWhy('- Why the fix removes it:'), [RC_PE]],
  ['S1 missing (feature)', rcEdit((l) => l.splice(6, 1)), [], 'feature'],
  ['S1 missing (type null)', rcEdit((l) => l.splice(6, 1)), [], null],
];

test('Root cause: every Boundary probes row of job 108', () => {
  for (const [label, input, expected, type = 'bug'] of ROOT_CAUSE_PROBES) assert.deepEqual(rcRules(input, type), expected, label);
});

test('Root cause: the spec and grill agents carry the format and the judgement (AC17, AC18)', () => {
  const read = (name: string): string => readFileSync(new URL(`../.claude/agents/${name}`, import.meta.url), 'utf8').split(RC_CR + RC_LF).join(RC_LF);
  const spec = read('factory-spec.md');
  const outside = spec.slice(0, spec.indexOf(`${RC_LF}## Output${RC_LF}`));
  assert.ok(outside.split(RC_LF).includes('## Root cause'), 'a ## Root cause heading outside the template');
  for (const phrase of ['- Reproduction:', '- Cause:', '- Why the fix removes it:', '- [ ] Cause:', '##  Root cause', '`TBD`, `TODO`, `n/a`, `none`, `unknown`, `same` or `see above`', 'An empty code block says nothing', 'Code checks the shape only.']) {
    assert.ok(spec.includes(phrase), phrase);
  }
  const grill = read('factory-grill.md');
  for (const phrase of ['section against the code: follow or rerun its Reproduction', 'so this judgement is yours alone', 'in every round that reads it (round 1, a round told to read the whole spec, or a round whose brief lists the section as changed or touched)']) {
    assert.ok(grill.includes(phrase), phrase);
  }
});
