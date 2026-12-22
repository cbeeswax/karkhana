// Tests of the Self-check check and blankCode under it, in factory/lib/core/spec/self-check.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  missingIoTrace,
  missingSelfCheck,
  ruleAnchors,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { GrowthOptions } from './hostile-inputs.mts';
import {
  BT,
  CR_CHAR,
  LS_CHAR,
  PS_CHAR,
  blankCodeSequences,
  md,
  rules,
} from './core-shared.mts';
import { TICKS, first, matchOf } from './core-spec-fixtures.mts';
import type { Lines } from './core-spec-fixtures.mts';

/** What `re` matches in `text`, failing the test when it does not match. */
const match0 = (text: string, re: RegExp): string => matchOf(text, re)[0];

// ---------------------------------------------------------------- Self-check (lesson L39, job 214)
// Fixture F of job 214's spec, one array entry per line; labels name the criterion or the Boundary probes row.

const F_LINES: Lines<12> = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: a.txt exists.',
  '- [ ] AC2: b.txt exists.',
  '',
  '## Self-check',
  '',
  '| Criterion | Traced through | Excludes |',
  '|---|---|---|',
  '| AC1 | `writeA` in `src/a.js` | none |',
  '| AC2 | `writeB` (its loop gives a, then b) | files over 1 MB |',
];
// Where SC_F's Self-check heading, header, separator and rows sit in F_LINES.
const [SC_HEADING, SC_HEADER, SC_SEPARATOR, SC_ROW1, SC_ROW2] = [6, 8, 9, 10, 11] as const;
const SC_F = md(...F_LINES);
/** F after `change` edits a copy of its lines in place. */
const fWith = (change: (lines: Lines<12>) => void): string => { const lines: Lines<12> = [...F_LINES]; change(lines); return md(...lines); };
const scRow = (id: string, traced: string, excludes: string): string => `| ${id} | ${traced} | ${excludes} |`;
const ac1Traced = (traced: string): string => fWith((l) => { l[SC_ROW1] = scRow('AC1', traced, 'none'); });
const ac1Excludes = (excludes: string): string => fWith((l) => { l[SC_ROW1] = scRow('AC1', '`writeA` in `src/a.js`', excludes); });
const selfCheck = (spec: unknown): string[] => rules(missingSelfCheck(spec));
const SC_SEE = 'See "Self-check" in .claude/agents/factory-spec.md.';
const scUnreadable = (id: string, line: string): string => `The Self-check row for ${id} cannot be read: it needs exactly three cells, a Traced through cell with a code span naming the function, file, command, config key or spec rule its fixture and expected values were traced through, and an Excludes cell saying what a loop, filter or guard on that path skips, or none. Escape a pipe inside a cell as \\|. The row is: ${line}`;
const scTable = (reason: string): string => `The "## Self-check" section needs a table with the header | Criterion | Traced through | Excludes |, then a three-cell separator such as |---|---|---|, but ${reason}. ${SC_SEE}`;
const scMissingRow = (id: string): string => `${id} has no Self-check row; trace its fixture and expected values through the rules it cites before handing off (lesson L39).`;
const NO_SC = fWith((l) => l.splice(SC_HEADING));

test('Self-check: the result, criteria in specCriteria order and case, and inputs that owe no rows (AC1)', () => {
  assert.deepEqual(missingSelfCheck(SC_F), { criteria: ['AC1', 'AC2'], problems: [] });
  const onlySection = md('## Self-check', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC9 | `writeA` | none |');
  for (const input of [null, undefined, 42, {}, [null], '', onlySection]) {
    assert.deepEqual(missingSelfCheck(input), { criteria: [], problems: [] }, String(input));
  }
});

test('Self-check: no section outside a fence or comment is one problem naming every criterion (AC2)', () => {
  assert.deepEqual(missingSelfCheck(NO_SC), { criteria: ['AC1', 'AC2'], problems: [{ rule: 'self-check-missing',
    message: 'Add a "## Self-check" section: a table with the header | Criterion | Traced through | Excludes |, then |---|---|---|, and one row for each acceptance criterion (AC1, AC2) that names, in a code span, what its fixture and expected values were traced through (lesson L39). See "Self-check" in .claude/agents/factory-spec.md.' }] });
  const one = md('## Acceptance criteria', '- [ ] AC1: a.txt exists.');
  assert.match(first(missingSelfCheck(one).problems).message, /each acceptance criterion \(AC1\) that names/);
  const comment = fWith((l) => { l.splice(SC_HEADING, 0, '<!--'); l.push('-->'); });
  assert.deepEqual(selfCheck(comment), ['self-check-missing'], 'a heading inside an HTML comment');
  const invisible = fWith((l) => { l[SC_HEADING] = `## Self${String.fromCharCode(0x200b)}-check   `; });
  assert.deepEqual(selfCheck(invisible), [], 'invisible characters and trailing space');
});

test('Self-check: a section whose table cannot be read gives its reason (AC3)', () => {
  const noTable = fWith((l) => l.splice(SC_HEADER));
  assert.deepEqual(missingSelfCheck(noTable).problems, [{ rule: 'self-check-table-unreadable', message: scTable('it has no table outside a code block or HTML comment') }]);
  const noHeader = fWith((l) => l.splice(SC_HEADER, 1));
  assert.deepEqual(missingSelfCheck(noHeader).problems, [{ rule: 'self-check-table-unreadable', message: scTable('its first table line is |---|---|---|') }]);
  const noSeparator = fWith((l) => l.splice(SC_SEPARATOR, 1));
  assert.deepEqual(missingSelfCheck(noSeparator).problems, [{ rule: 'self-check-table-unreadable', message: scTable('the line under its header is not a three-cell separator') }]);
  const commented = fWith((l) => { l.splice(SC_HEADER, 0, '<!--'); l.push('-->'); });
  assert.deepEqual(missingSelfCheck(commented).problems, [{ rule: 'self-check-table-unreadable', message: scTable('it has no table outside a code block or HTML comment') }]);
});

test('Self-check: each criterion is classified by its rows, then unknown rows follow in table order (AC4)', () => {
  assert.deepEqual(selfCheck(fWith((l) => { l[SC_ROW2] = l[SC_ROW2].replace('AC2', 'AC1, AC2'); })), ['self-check-row-missing', 'self-check-row-unknown']);
  assert.deepEqual(selfCheck(fWith((l) => { l[SC_ROW1] = `  ${l[SC_ROW1]}`; })), ['self-check-row-missing', 'self-check-row-missing']);
  const noRows = missingSelfCheck(fWith((l) => l.splice(SC_ROW1)));
  assert.deepEqual(noRows.problems, [{ rule: 'self-check-row-missing', message: scMissingRow('AC1') }, { rule: 'self-check-row-missing', message: scMissingRow('AC2') }]);
  const mixed = fWith((l) => l.splice(SC_ROW1, 2, scRow('AC7', '`x`', 'none'), l[SC_ROW2], scRow('AC8', '`y`', 'none')));
  assert.deepEqual(missingSelfCheck(mixed).problems.map((p) => [p.rule, match0(p.message, /AC\d/)]),
    [['self-check-row-missing', 'AC1'], ['self-check-row-unknown', 'AC7'], ['self-check-row-unknown', 'AC8']]);
});

test('Self-check: the missing, repeated, unreadable and unknown row messages (AC5 to AC8)', () => {
  assert.deepEqual(missingSelfCheck(fWith((l) => l.splice(SC_ROW2, 1))).problems, [{ rule: 'self-check-row-missing',
    message: 'AC2 has no Self-check row; trace its fixture and expected values through the rules it cites before handing off (lesson L39).' }]);
  assert.deepEqual(missingSelfCheck(fWith((l) => l.push(l[SC_ROW2]))).problems, [{ rule: 'self-check-row-repeated',
    message: 'AC2 has 2 rows in the "## Self-check" table; give it exactly one.' }]);
  assert.deepEqual(selfCheck(fWith((l) => l.push(scRow('AC2', '`writeB`', '-')))), ['self-check-row-repeated'], 'repeated wins over unreadable');
  const dash = missingSelfCheck(ac1Excludes('-')).problems;
  assert.deepEqual(dash, [{ rule: 'self-check-row-unreadable', message: scUnreadable('AC1', '| AC1 | `writeA` in `src/a.js` | - |') }]);
  assert.ok(first(dash).message.includes(`as ${String.fromCharCode(92)}|. The row is`), 'the message names the escape as backslash and pipe');
  const ac3 = scRow('AC3', '`writeC`', 'none');
  assert.deepEqual(missingSelfCheck(fWith((l) => l.push(ac3))).problems, [{ rule: 'self-check-row-unknown',
    message: `The Self-check row ${ac3} names no acceptance criterion of this spec. Give each criterion its own row, with its id alone in the Criterion cell.` }]);
});

test('Self-check: probeKey matching and the code-span floor, where their near alternatives disagree (AC9)', () => {
  // An exact compare of **AC1** with AC1 finds no row; probeKey reads ac1 for both.
  assert.deepEqual(selfCheck(fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', '**AC1**'); })), []);
  // The words the code hold letters and are not TBD or a placeholder, so NEW_PROBE on the whole cell would pass them.
  assert.deepEqual(selfCheck(ac1Traced('the code')), ['self-check-row-unreadable']);
});

test('Self-check: names in the section fire no rule or trace anchor, unless a fence is left open (AC10)', () => {
  const traceName = DEFAULT_CONFIG.probes.traceAnchors[0];
  const spec = fWith((l) => { l[SC_ROW1] = scRow('AC1', '`afterGrill`', 'none'); l[SC_ROW2] = scRow('AC2', `\`${traceName}\``, 'none'); });
  assert.deepEqual(ruleAnchors({ spec }).spec, []);
  assert.deepEqual(missingIoTrace(spec), { anchors: [], problems: [] });
  assert.deepEqual(missingSelfCheck(spec).problems, []);
  assert.deepEqual(ruleAnchors({ spec: md(spec, '', '## Plan', '1. Change `afterGrill`.') }).spec, ['afterGrill']);
  const open = md(spec, '', TICKS);
  assert.deepEqual(ruleAnchors({ spec: open }).spec, ['afterGrill']);
  assert.deepEqual(missingIoTrace(open).anchors, [traceName]);
  assert.deepEqual(ruleAnchors({ spec: fWith((l) => { l[SC_HEADING] = '## SELF-CHECK'; l[SC_ROW1] = scRow('AC1', '`afterGrill`', 'none'); }) }).spec, [], 'any letter case');
});

test('Self-check: missingSelfCheck runs in linear time (AC13)', () => {
  const shapes: Record<string, (size: number) => string> = {
    'unclosed backtick runs': (size) => { let s = ''; for (let k = 1; s.length < size; k++) s += `${'`'.repeat(k)}a`; return ac1Traced(s); },
    'repeated rows': (size) => fWith((l) => { while (l.join('\n').length < size) l.push(...Array(100).fill(l[SC_ROW2])); }),
    'n missing and n unknown': (size) => {
      const n = Math.floor(size / 40);
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      return md('## Acceptance criteria', ...ids.map((i) => `- [ ] AC${i}: x.`), '## Self-check', '| Criterion | Traced through | Excludes |', '|---|---|---|', ...ids.map((i) => scRow(`AC${n + i}`, '`x`', 'none')));
    },
    'unclosed comment above the heading': (size) => fWith((l) => { l.splice(SC_HEADING, 0, '<!--'); while (l.join('\n').length < size) l.push(...Array(100).fill(l[SC_ROW2])); }),
    'one long row of a| pairs': (size) => fWith((l) => { l[SC_ROW1] = `|${'a|'.repeat(size / 2)}`; }),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Self-check: ${label}`, (size) => { const spec = make(size); return () => missingSelfCheck(spec); });
});

// Job 214's Boundary probes table: [Probe, input, the rules missingSelfCheck gives, criteria when not AC1 and AC2].
const SELF_CHECK_PROBES: [string, string, string[], string[]?][] = [
  ['S1 missing', NO_SC, ['self-check-missing']],
  ['S1 twice', md(SC_F, '', '## Self-check', '', F_LINES[SC_HEADER], F_LINES[SC_SEPARATOR], F_LINES[SC_ROW1]), []],
  ['S1 stray (colon)', fWith((l) => { l[SC_HEADING] = '## Self-check:'; }), ['self-check-missing']],
  ['S1 stray (upper case)', fWith((l) => { l[SC_HEADING] = '## SELF-CHECK'; }), []],
  ['S1 stray (in a fence)', fWith((l) => { l.splice(SC_HEADING, 0, TICKS); l.push(TICKS); }), ['self-check-missing']],
  ['S1 stray (unclosed fence above)', fWith((l) => l.splice(SC_HEADING, 0, TICKS)), ['self-check-missing']],
  ['S1 stray (level three)', fWith((l) => { l[SC_HEADING] = '### Self-check'; }), ['self-check-missing']],
  ['S2 missing', fWith((l) => l.splice(SC_HEADER, 1)), ['self-check-table-unreadable']],
  ['S2 twice', fWith((l) => l.splice(SC_ROW1, 0, l[SC_HEADER])), ['self-check-row-unknown']],
  ['S2 stray (Traced alone)', fWith((l) => { l[SC_HEADER] = '| Criterion | Traced | Excludes |'; }), ['self-check-table-unreadable']],
  ['S2 stray (lower case)', fWith((l) => { l[SC_HEADER] = l[SC_HEADER].toLowerCase(); }), []],
  ['S2 stray (in a comment)', fWith((l) => { l.splice(SC_HEADER, 0, '<!--'); l.push('-->'); }), ['self-check-table-unreadable']],
  ['S2 stray (prose before)', fWith((l) => l.splice(SC_HEADER, 0, 'Each row was traced by hand.')), []],
  ['S3 missing', fWith((l) => l.splice(SC_SEPARATOR, 1)), ['self-check-table-unreadable']],
  ['S3 twice', fWith((l) => l.splice(SC_SEPARATOR, 0, l[SC_SEPARATOR])), ['self-check-row-unknown']],
  ['S3 stray (alignment colons)', fWith((l) => { l[SC_SEPARATOR] = '|:---|---:|:---:|'; }), []],
  ['S3 stray (two cells)', fWith((l) => { l[SC_SEPARATOR] = '|---|---|'; }), ['self-check-table-unreadable']],
  ['S4 missing', fWith((l) => l.splice(SC_ROW2, 1)), ['self-check-row-missing']],
  ['S4 twice', fWith((l) => l.push(l[SC_ROW2])), ['self-check-row-repeated']],
  ['S4 stray (fourth cell)', fWith((l) => { l[SC_ROW2] += ' extra |'; }), ['self-check-row-unreadable']],
  ['S4 stray (AC3 row)', fWith((l) => l.push(scRow('AC3', '`writeC`', 'none'))), ['self-check-row-unknown']],
  ['S4 stray (AC1, AC2)', fWith((l) => { l[SC_ROW2] = l[SC_ROW2].replace('AC2', 'AC1, AC2'); }), ['self-check-row-missing', 'self-check-row-unknown']],
  ['S4 stray (blank line between rows)', fWith((l) => l.splice(SC_ROW2, 0, '')), ['self-check-row-missing']],
  ['S4 stray (unescaped pipe in a span)', ac1Traced('`a|b`'), ['self-check-row-unreadable']],
  ['S4 stray (escaped pipe in a span)', ac1Traced(`\`a${String.fromCharCode(92)}|b\``), []],
  ['S4 stray (empty Criterion cell)', fWith((l) => l.push(scRow('', '`writeC`', 'none'))), ['self-check-row-unknown']],
  ['S4 stray (indented row)', fWith((l) => { l[SC_ROW1] = `  ${l[SC_ROW1]}`; }), ['self-check-row-missing', 'self-check-row-missing']],
  ['id bold', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', '**AC1**'); }), []],
  ['id lower', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', 'ac1'); }), []],
  ['id suffix', fWith((l) => { l[4] = l[4].replace('AC2', 'AC16a'); l[SC_ROW2] = l[SC_ROW2].replace('AC2', 'AC16a'); }), [], ['AC1', 'AC16A']],
  ['id invisible', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', `AC${String.fromCharCode(0x200b)}1`); }), []],
  ['id fullstop', fWith((l) => { l[SC_ROW1] = l[SC_ROW1].replace('AC1', 'AC1.'); }), ['self-check-row-missing', 'self-check-row-unknown']],
  ['traced file', ac1Traced('`README.md`'), []],
  ['traced prose', ac1Traced('the code'), ['self-check-row-unreadable']],
  ['traced tbd', ac1Traced('`TBD`'), ['self-check-row-unreadable']],
  ['traced placeholder', ac1Traced('`<fn>`'), ['self-check-row-unreadable']],
  ['traced underscore', ac1Traced('`_`'), ['self-check-row-unreadable']],
  ['traced mixed', ac1Traced('`TBD` then `writeA`'), []],
  ['traced unclosed', ac1Traced('`writeA'), ['self-check-row-unreadable']],
  ['traced anchor', ac1Traced('`afterGrill`'), []],
  ['traced plan', md(ac1Traced('`afterGrill`'), '', '## Plan', '1. Change `afterGrill`.'), []],
  ['note empty', ac1Traced('`writeA`'), []],
  ['note words', SC_F, []],
  ['excludes bold', ac1Excludes('**none**'), []],
  ['excludes dash', ac1Excludes('-'), ['self-check-row-unreadable']],
  ['excludes empty', ac1Excludes(''), ['self-check-row-unreadable']],
  ['excludes tbd', ac1Excludes('TBD.'), ['self-check-row-unreadable']],
  ['excludes placeholder', ac1Excludes('<x>'), ['self-check-row-unreadable']],
];

test('Self-check: every row of the Boundary probes table', () => {
  for (const [label, input, expected, criteria = ['AC1', 'AC2']] of SELF_CHECK_PROBES) {
    const r = missingSelfCheck(input);
    assert.deepEqual([rules(r), r.criteria], [expected, criteria], label);
  }
  assert.deepEqual(ruleAnchors({ spec: ac1Traced('`afterGrill`') }).spec, [], 'traced anchor fires no rule anchor');
  assert.deepEqual(ruleAnchors({ spec: md(ac1Traced('`afterGrill`'), '', '## Plan', '1. Change `afterGrill`.') }).spec, ['afterGrill'], 'traced plan fires it');
});

// ---------------------------------------------------------------- blankCode (issue #272)
// blankCode is private; these tests reach it through missingSelfCheck (comment markers) and parseGrill (positions).

/** F with `p` as line 6, the blank line above its Self-check heading: an opener left live on it hides the heading. */
const scLine = (p: string): string => fWith((l) => { l[SC_HEADING - 1] = p; });
// The regex blankCode was before issue #272, kept as the oracle. The back-reference's backslash is built at runtime.
const OLD_BLANK_CODE = new RegExp(`(?<!\`)(\`+)(?!\`)(.*?[^\`])${String.fromCharCode(92)}1(?!\`)`, 'g');
const oldBlankCode = (line: string): string => line.replace(OLD_BLANK_CODE, (m) => ' '.repeat(m.length));
/** Whether the old blankCode leaves a comment opened on `line`: its last marker outside code is an opener. */
const oldOpens = (line: string): boolean => [...oldBlankCode(line).matchAll(/<!--|-->/g)].at(-1)?.[0] === '<!--';

test('blankCode treats comment markers as the old regex did, on every short line (AC1, #272)', () => {
  let opened = 0;
  for (const seq of blankCodeSequences()) {
    const line = `z ${seq}z`;
    const opens = oldOpens(line);
    if (opens) opened++;
    assert.deepEqual(rules(missingSelfCheck(scLine(line))), opens ? ['self-check-missing'] : [], JSON.stringify(line));
  }
  assert.equal(opened, 13_693);
});

// Job 272's Boundary probes table: [Probe, line 6 of F, the rules missingSelfCheck gives].
const BLANK_CODE_PROBES: [string, string, string[]][] = [
  ['S1 missing, S2 missing, S3 missing', '', []],
  ['S1 twice', '`<!--x` `<!--y`', []],
  ['S1 stray (no closing backtick)', '`<!--x', ['self-check-missing']],
  ['S1 stray (CR mid-body)', `\`<!--a${CR_CHAR}b\``, ['self-check-missing']],
  ['S1 stray (LS mid-body)', `\`<!--a${LS_CHAR}b\``, ['self-check-missing']],
  ['S1 stray (closed by two backticks)', '`<!--x``', ['self-check-missing']],
  ['S1 stray (opened by two backticks)', '``<!--x`', ['self-check-missing']],
  ['S1 stray (double run without partner)', '`` `<!--x`', []],
  ['S1 stray (opener after the span)', '`a` <!--', ['self-check-missing']],
  ['S1 stray (comment closes on its line)', '`a` <!-- -->', []],
  ['body any', '`<!-- -- a b`', []],
  ['body backticks', '`<!--a``b`', []],
  ['body far', `\`<!--a${CR_CHAR}\`\`b\``, ['self-check-missing']],
  ['S2 twice', '``<!--`x`` ``<!--`y``', []],
  ['S2 stray (closed by one backtick)', '``<!--`x`', ['self-check-missing']],
  ['S2 stray (closed by three backticks)', '``<!--`x```', ['self-check-missing']],
  ['inner any', '``<!--`a b``', []],
  ['S3 twice', `\`<!--${CR_CHAR}\` \`<!--${LS_CHAR}\``, []],
  ['S3 stray', `\`<!--${CR_CHAR}${CR_CHAR}\``, ['self-check-missing']],
  ['end cr', `\`<!--${CR_CHAR}\``, []],
  ['end ls', `\`<!--${LS_CHAR}\``, []],
  ['end ps', `\`<!--${PS_CHAR}\``, []],
];

test('blankCode: every row of the Boundary probes table (AC2, #272)', () => {
  for (const [label, line, expected] of BLANK_CODE_PROBES) assert.deepEqual(rules(missingSelfCheck(scLine(line))), expected, label);
});

test('blankCode runs in linear time on backtick runs (#272)', () => {
  const runs = (size: number, after: (run: string) => string): string => { let s = ''; for (let k = 1; s.length < size; k++) s += after(BT.repeat(k)); return s; };
  const shapes: Record<string, [(size: number) => string, GrowthOptions?]> = {
    'unclosed runs': [(size) => runs(size, (r) => `${r}a`), { big: 400_000 }],
    'unclosed runs, each followed by LS': [(size) => runs(size, (r) => `${r}a${LS_CHAR}`)],
    'CRs between two backticks': [(size) => `${BT}${CR_CHAR.repeat(size)}${BT}`],
    'closed spans': [(size) => '`a` '.repeat(size / 4)],
    'unclosed runs, each followed by CR': [(size) => runs(size, (r) => `${r}${CR_CHAR}a`)],
  };
  for (const [label, [make, options]] of Object.entries(shapes)) {
    assertLinear(`blankCode: ${label}`, (size) => { const spec = scLine(make(size)); return () => missingSelfCheck(spec); }, options);
  }
});
