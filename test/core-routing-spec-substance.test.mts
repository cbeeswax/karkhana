// Tests of the spec's substance hash, in factory/lib/core/routing/spec-substance.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { SpecRecord } from '../factory/lib/core/routing/index.mts';
import {
  DEFAULT_CONFIG,
  afterGrill,
  specSubstance,
} from '../factory/lib/core.mts';
import { assertLinear, hostileTails } from './hostile-inputs.mts';
import {
  CR,
  LF,
  NBSP,
  SPEC_BASE,
  SPEC_REWORDED,
  S_AC1,
  S_AC2,
  S_AC2_MORE,
  S_AC3,
  S_DEC_EMPTY,
  S_DEC_FILE,
  S_FENCE,
  S_GOAL,
  S_PLAN,
  S_PROBES_HEAD,
  S_ROW_LIST,
  S_ROW_S1,
  S_STEP1,
  S_STEP2,
  TAB,
  ZWSP,
  edited,
  firstRecord,
  specOf,
} from './core-shared.mts';

const SPEC_NESTED = edited(SPEC_BASE, `${S_AC2_MORE}${LF}`, [S_AC2_MORE, '  - one.', '  - two.', ''].join(LF));
const SPEC_TABLES = edited(SPEC_BASE, `${S_ROW_LIST}${LF}`, [S_ROW_LIST, '', S_PROBES_HEAD, '|---|---|---|', '| extra any | `first([1])` | pass |', ''].join(LF));
const SPEC_B = specOf(['# Spec', '', '## Goal', 'Return the first row.', '', '## Acceptance criteria', '- [ ] AC1: an empty list gives null.', '- [ ] AC2: a list of one gives its row.']);
const SPEC_P = `${SPEC_B}${LF}${specOf(['## Plan', '1. Write the test.', '2. Write the code.'])}`;
const stallRules = (input: unknown, base: string = SPEC_BASE) =>
  afterGrill({ specRound: 2, specSignatures: [firstRecord(base)] }, 'revise', DEFAULT_CONFIG, null, [], null, input, []).stall?.rules ?? [];

/** SPEC_BASE with AC1's line replaced. */
const withAc1 = (line: string, spec: string = SPEC_BASE) => edited(spec, S_AC1, line);
/** SPEC_BASE with this line added to the Goal paragraph. */
const withGoalLine = (line: string) => edited(SPEC_BASE, S_GOAL, `${S_GOAL}${LF}${line}`);
const goal = (to: string) => edited(SPEC_BASE, S_GOAL, to);
const goalWord = (from: string, to: string) => goal(S_GOAL.replace(from, to));

test('specSubstance: a 16-hex hash, and null for anything it cannot read; it never throws (#246 AC1)', () => {
  const substance = specSubstance(SPEC_BASE);
  assert.ok(substance !== null);
  assert.match(substance, /^[0-9a-f]{16}$/);
  const throwing = { toString() { throw new Error('no'); } };
  const unclosed = SPEC_BASE.slice(0, SPEC_BASE.lastIndexOf('~~~'));
  assert.ok(!unclosed.trimEnd().endsWith('~~~') && unclosed.includes('~~~sh'), 'the closing fence line is gone');
  const unreadable = [null, undefined, 7, {}, [null], new String(SPEC_BASE), throwing, '', specOf(['', '', '']),
    unclosed, `${SPEC_BASE}## Goal${LF}`, `${SPEC_BASE}## GOAL!${LF}Later.${LF}`];
  for (const [i, input] of unreadable.entries()) {
    let got: unknown;
    assert.doesNotThrow(() => { got = specSubstance(input); }, `input ${i}`);
    assert.equal(got, null, `input ${i}`);
  }
});

test('specSubstance: the canonical form is pinned (#246 AC2)', () => {
  const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
  assert.equal(specSubstance(`# T${LF}`), hash(['substance-v1', [[['#0'], [['t', ['w', 't']]]]]]));
  const goalKey = ['##', [['w', 'goal']]];
  assert.equal(specSubstance(`## Goal${LF}Do it.${LF}`), hash(['substance-v1', [[goalKey, [['t', ['w', 'do'], ['w', 'it']]]]]]));
  const ac = ['##', [['w', 'acceptance'], ['w', 'criteria']]];
  assert.equal(specSubstance(specOf(['## Acceptance criteria', '- [ ] AC1: x', '  - y'])),
    hash(['substance-v1', [[ac, [['g', ['t', ['w', 'x']], ['t', ['w', 'y']]]]]]]));
  const bp = ['##', [['w', 'boundary'], ['w', 'probes']]];
  assert.equal(specSubstance(specOf(['## Boundary probes', '| b |', '|---|', '| z |', '| a |'])),
    hash(['substance-v1', [[bp, [['g', ['t', ['w', 'b']], ['t', ['w', 'a']], ['t', ['w', 'z']]]]]]]));
});

test('specSubstance: a pure rewording, a BOM, other line endings and trailing spaces leave it equal (#246 AC3)', () => {
  const base = specSubstance(SPEC_BASE);
  assert.equal(specSubstance(SPEC_REWORDED), base);
  const same = [`${String.fromCharCode(0xfeff)}${SPEC_BASE}`, SPEC_BASE.split(LF).join(CR + LF), SPEC_BASE.split(LF).join(CR),
    SPEC_BASE.split(LF).join(`  ${LF}`)];
  for (const id of ['**AC1**: ', '**AC1:** ', 'AC1. ', 'AC1 - ', 'AC1 ']) same.push(withAc1(S_AC1.replace('AC1: ', id)));
  for (const s of same) assert.equal(specSubstance(s), base, JSON.stringify(s.slice(0, 400)));
});

test('specSubstance: a real change gives another value (#246 AC4)', () => {
  const differ = (a: string, b: string, label: string) => assert.notEqual(specSubstance(a), specSubstance(b), label);
  const goalPairs: [string, string][] = [['null', '"null"'], ['null', '`null`'], ['`null`', '`NULL`'], ['exit >= 2', 'exit > 2'], ['`0`', '`0.0`'],
    ['src/Foo.mjs', 'src/foo.mjs'], ['./x.mjs', '../x.mjs'], ['.gitignore', 'gitignore'], ["'null'", "'NULL'"], ['-v', '-V'],
    ['_id', 'id'], ['see AC2', 'see AC3'], ['it must run', 'it must not run'], ['a before b', 'b before a'], ['It returns [] here.', 'It returns here.']];
  for (const [a, b] of goalPairs) differ(goal(a), goal(b), `Goal: ${a} | ${b}`);
  const criterionPairs: [string, string][] = [['-1 for an empty list.', '1 for an empty list.'], ['.gitignore is read.', 'gitignore is read.'],
    ['.5 is the ratio.', '5 is the ratio.'], ['*args is spread.', 'args is spread.']];
  for (const [a, b] of criterionPairs) differ(withAc1(`- [ ] AC1: ${a}`), withAc1(`- [ ] AC1: ${b}`), `AC1: ${a} | ${b}`);
  differ(withAc1('- [ ] AC1 **kwargs is passed.'), withAc1('- [ ] AC1 kwargs is passed.'), 'AC1 **kwargs');
  // A separator not followed by a space, a tab, `*` or the end of the line is kept (the spec's Assumptions).
  differ(withAc1('- [ ] AC1:x is read.'), withAc1('- [ ] AC1: x is read.'), 'AC1:x');
  differ(withAc1('- [ ] AC1 -- x is read.'), withAc1('- [ ] AC1 - x is read.'), 'AC1 --');
  // The structural changes are rows of the Boundary probes table (AC10); one of each kind is repeated here.
  differ(SPEC_BASE, edited(SPEC_BASE, `${S_AC3}${LF}`, ''), 'a criterion removed');
  differ(SPEC_BASE, edited(SPEC_BASE, `${S_AC3}${LF}`, `${S_AC3}${LF}- [ ] AC4: it is fast.${LF}`), 'a criterion added');
  differ(SPEC_BASE, edited(SPEC_BASE, 'first([0])` | pass', 'first([0])` | hold'), 'a probe row cell');
  differ(SPEC_P, edited(SPEC_P, ['1. Write the test.', '2. Write the code.'].join(LF), ['1. Write the code.', '2. Write the test.'].join(LF)), 'Plan steps swapped');
  differ(SPEC_BASE, edited(SPEC_BASE, 'node --test', 'node --test --watch'), 'inside a fence');
  differ(SPEC_NESTED, edited(edited(SPEC_NESTED, `  - two.${LF}`, ''), `${S_AC1}${LF}`, `${S_AC1}${LF}  - two.${LF}`), 'a sub-bullet moved');
  const moved = edited(edited(SPEC_TABLES, `${S_ROW_LIST}${LF}`, ''), '| extra any | `first([1])` | pass |', `| extra any | \`first([1])\` | pass |${LF}${S_ROW_LIST}`);
  differ(SPEC_TABLES, moved, 'a row moved to another table');
});

test('specSubstance and specHash disagree on the rewording, and agree on line endings (#246 AC5)', () => {
  const records = (a: string, b: string): [SpecRecord, SpecRecord] => {
    const x = firstRecord(a);
    const y = firstRecord(b);
    assert.ok(x && y, 'both rounds have a record');
    return [x, y];
  };
  const [base, reworded] = records(SPEC_BASE, SPEC_REWORDED);
  assert.notEqual(base.checked, reworded.checked);
  assert.equal(base.substance, reworded.substance);
  assert.deepEqual(stallRules(SPEC_REWORDED), ['reworded']);
  const crlf = SPEC_BASE.split(LF).join(CR + LF);
  const [, ended] = records(SPEC_BASE, crlf);
  assert.deepEqual([ended.checked, ended.substance], [base.checked, base.substance]);
  assert.deepEqual(stallRules(crlf), ['unchanged']);
  const hidden = goalWord('first', `fi${ZWSP}rst`);
  const [, zero] = records(SPEC_BASE, hidden);
  assert.ok(zero.checked !== base.checked && zero.substance !== base.substance);
  assert.deepEqual(stallRules(hidden), []);
});

// The spec's Boundary probes table (#246 AC10): [probe, input, expected, round 2 text, round 1 text]. `reworded` and
// `unchanged` are the one rule that fires; `pass` fires none; `null` fires none and the round 2 text has no substance.
const FROM_MINUS = withAc1('- [ ] AC1: -1 for an empty list.');
const FROM_DOT = withAc1('- [ ] AC1: .gitignore is read.');
const FROM_KWARGS = withAc1('- [ ] AC1 **kwargs is passed.');
const FROM_TIGHT = withAc1('- [ ] AC1:**kwargs is passed.');
const FROM_V = edited(SPEC_BASE, S_STEP1, S_STEP1.replace('.mjs`.', '.mjs` with -v.'));
const fromGoal = (line: string, from: string, to: string): [string, string] => { const x = withGoalLine(line); return [edited(x, line, line.replace(from, to)), x]; };
const cells = (...list: string[]) => `|${list.map((c) => `${TAB}  ${c}${TAB}  `).join('|')}|`;
const PLAN_TEXT = S_PLAN.join(LF) + LF;
const FENCE_TEXT = S_FENCE.join(LF);
const SUBSTANCE_PROBES: [probe: string, input: string, expected: string, text: string, from?: string][] = [
  ['S1 missing', "AC3's line removed", 'pass', edited(SPEC_BASE, `${S_AC3}${LF}`, '')],
  ['S1 twice', "AC1's line written twice", 'pass', withAc1(`${S_AC1}${LF}${S_AC1}`)],
  ['S1 stray', "AC1's checkbox ticked", 'reworded', withAc1(S_AC1.replace('[ ]', '[x]'))],
  ['S1 stray', "AC1's line begun `* AC1 - `", 'reworded', withAc1(S_AC1.replace('- [ ] AC1: ', '* AC1 - '))],
  ['S1 stray', "AC1's id in bold, `**AC1**:`", 'reworded', withAc1(S_AC1.replace('AC1:', '**AC1**:'))],
  ['S1 stray', "AC1's id written `**AC1:**`", 'reworded', withAc1(S_AC1.replace('AC1:', '**AC1:**'))],
  ['S1 stray', "AC1's line indented by one space", 'pass', withAc1(` ${S_AC1}`)],
  ['S1 stray', "AC2's continuation joined onto its first line", 'reworded', edited(SPEC_BASE, `${S_AC2}${LF}${S_AC2_MORE}`, `${S_AC2} ${S_AC2_MORE.trim()}`)],
  ['S1 stray', 'a blank line before the indented continuation', 'reworded', edited(SPEC_BASE, `${S_AC2}${LF}`, `${S_AC2}${LF}${LF}`)],
  ['S1 stray', 'a blank line before the continuation, not indented', 'pass', edited(SPEC_BASE, `${S_AC2}${LF}${S_AC2_MORE}`, `${S_AC2}${LF}${LF}${S_AC2_MORE.trim()}`)],
  ['S1 stray', '`  - two.` moved to after AC1', 'pass', edited(edited(SPEC_NESTED, `  - two.${LF}`, ''), `${S_AC1}${LF}`, `${S_AC1}${LF}  - two.${LF}`), SPEC_NESTED],
  ['S1 stray', 'the two sub-bullets swapped', 'pass', edited(SPEC_NESTED, `  - one.${LF}  - two.`, `  - two.${LF}  - one.`), SPEC_NESTED],
  ['S1 stray', "AC1's line moved to after `  - two.`", 'reworded', edited(edited(SPEC_NESTED, `${S_AC1}${LF}`, ''), `  - two.${LF}`, `  - two.${LF}${S_AC1}${LF}`), SPEC_NESTED],
  ['criterion any', '`returns 3,` to `returns 4,`', 'pass', edited(SPEC_BASE, 'returns 3,', 'returns 4,')],
  ['criterion any', '`-1` written `1`', 'pass', edited(FROM_MINUS, 'AC1: -1', 'AC1: 1'), FROM_MINUS],
  ['criterion any', '`.gitignore` written `gitignore`', 'pass', edited(FROM_DOT, 'AC1: .gitignore', 'AC1: gitignore'), FROM_DOT],
  ['criterion any', '`AC1 **kwargs` written `AC1 kwargs`', 'pass', edited(FROM_KWARGS, '**kwargs', 'kwargs'), FROM_KWARGS],
  ['criterion any', '`AC1:**kwargs` written `AC1: kwargs`', 'pass', edited(FROM_TIGHT, 'AC1:**kwargs', 'AC1: kwargs'), FROM_TIGHT],
  ['criterion any', "AC1's `null` to `NULL`", 'pass', withAc1(S_AC1.replace('`null`', '`NULL`'))],
  ['criterion any', 'both of AC3\'s "null" to "NULL"', 'pass', edited(SPEC_BASE, S_AC3, S_AC3.replaceAll('"null"', '"NULL"'))],
  ['criterion any', 'AC3\'s first "null" to `null`', 'pass', edited(SPEC_BASE, S_AC3, S_AC3.replace('"null"', '`null`'))],
  ['criterion any', '`returns 3,` to `returns 3.0,`', 'pass', edited(SPEC_BASE, 'returns 3,', 'returns 3.0,')],
  ['criterion any', '`returns 3,` to `Returns 3.`', 'reworded', edited(SPEC_BASE, 'returns 3,', 'Returns 3.')],
  ['criterion any', 'AC2\'s `src/First.mjs` to `src/first.mjs`', 'pass', edited(SPEC_BASE, S_AC2, S_AC2.replace('src/First.mjs', 'src/first.mjs'))],
  ['criterion any', '`It never reads past` to `It does not read past`', 'pass', edited(SPEC_BASE, 'It never reads past', 'It does not read past')],
  ['criterion any', 'continuation to `It never reads the first row past.`', 'pass', edited(SPEC_BASE, S_AC2_MORE, '  It never reads the first row past.')],
  ['criterion any', 'a code span broken after `[3,`', 'reworded', edited(SPEC_BASE, S_AC2, S_AC2.replace('[3, ', `[3,${LF}  `))],
  ['criterion any', 'the whole of SPEC_REWORDED', 'reworded', SPEC_REWORDED],
  ['id any', "AC1's and AC2's lines swapped, ids kept", 'reworded',
    edited(SPEC_BASE, `${S_AC1}${LF}${S_AC2}${LF}${S_AC2_MORE}`, `${S_AC2.replace('AC2', 'AC1')}${LF}${S_AC2_MORE}${LF}${S_AC1.replace('AC1', 'AC2')}`)],
  ['id any', 'AC2 renumbered AC5 in its criterion', 'reworded', edited(SPEC_BASE, S_AC2, S_AC2.replace('AC2', 'AC5'))],
  ['id any', 'AC2 renumbered AC5 in its criterion and Plan step 1', 'pass', edited(edited(SPEC_BASE, S_AC2, S_AC2.replace('AC2', 'AC5')), S_STEP1, S_STEP1.replace('AC2', 'AC5'))],
  ['id any', 'AC1 written AC1a', 'reworded', withAc1(S_AC1.replace('AC1', 'AC1a'))],
  ['id=0', 'AC1 renumbered AC0', 'reworded', withAc1(S_AC1.replace('AC1', 'AC0'))],
  ['id=max', 'AC1 renumbered AC999999999', 'reworded', withAc1(S_AC1.replace('AC1', 'AC999999999'))],
  ['S2 missing', 'the `list any` row removed', 'pass', edited(SPEC_BASE, `${S_ROW_LIST}${LF}`, '')],
  ['S2 twice', 'the `list any` row twice', 'pass', edited(SPEC_BASE, S_ROW_LIST, `${S_ROW_LIST}${LF}${S_ROW_LIST}`)],
  ['S2 stray', 'the two probe rows swapped', 'reworded', edited(SPEC_BASE, `${S_ROW_S1}${LF}${S_ROW_LIST}`, `${S_ROW_LIST}${LF}${S_ROW_S1}`)],
  ['S2 stray', 'the `list any` row without its closing pipe', 'reworded', edited(SPEC_BASE, S_ROW_LIST, S_ROW_LIST.slice(0, -2))],
  ['S2 stray', 'a tab and two spaces on each side of every cell', 'reworded', edited(SPEC_BASE, S_ROW_LIST, cells('list any', '`first([0])`', 'pass'))],
  ['S2 stray', 'an empty fourth cell', 'pass', edited(SPEC_BASE, S_ROW_LIST, `${S_ROW_LIST} |`)],
  ['S2 stray', 'the probe separator written `:--`', 'reworded', edited(SPEC_BASE, `${S_PROBES_HEAD}${LF}|---|---|---|`, `${S_PROBES_HEAD}${LF}|:--|:--|:--|`)],
  ['S2 stray', 'the `list any` row indented by two spaces', 'reworded', edited(SPEC_BASE, S_ROW_LIST, `  ${S_ROW_LIST}`)],
  ['S2 stray', 'the `list any` row moved into the second table', 'pass',
    edited(edited(SPEC_TABLES, `${S_ROW_LIST}${LF}`, ''), '| extra any | `first([1])` | pass |', `| extra any | \`first([1])\` | pass |${LF}${S_ROW_LIST}`), SPEC_TABLES],
  ['S2 stray', 'the `extra any` and `S1 missing` rows swap tables', 'pass',
    edited(edited(SPEC_TABLES, S_ROW_S1, 'EXTRA'), '| extra any | `first([1])` | pass |', S_ROW_S1).replace('EXTRA', '| extra any | `first([1])` | pass |'), SPEC_TABLES],
  ['tag any', '`S1 missing` written `s1 missing`', 'pass', edited(SPEC_BASE, '| S1 missing', '| s1 missing')],
  ['tag any', '`list any` written `List any`', 'reworded', edited(SPEC_BASE, '| list any', '| List any')],
  ['tag any', '`any` moved to the Input cell', 'pass', edited(SPEC_BASE, '| list any | `first([0])`', '| list | any `first([0])`')],
  ['probe_input any', '`first([0])` to `first([ 0 ])`', 'pass', edited(SPEC_BASE, '`first([0])`', '`first([ 0 ])`')],
  ['probe_input any', '`first([0])` to `first([0.0])`', 'pass', edited(SPEC_BASE, '`first([0])`', '`first([0.0])`')],
  ['expected any', '`pass` written `Pass`', 'reworded', edited(SPEC_BASE, '| pass |', '| Pass |')],
  ['expected any', '`pass` changed to `hold`', 'pass', edited(SPEC_BASE, '`first([0])` | pass |', '`first([0])` | hold |')],
  ['S3 missing', 'the `Missing file` row removed', 'pass', edited(SPEC_BASE, `${S_DEC_FILE}${LF}`, '')],
  ['S3 twice', 'the `Missing file` row twice', 'pass', edited(SPEC_BASE, S_DEC_FILE, `${S_DEC_FILE}${LF}${S_DEC_FILE}`)],
  ['S3 stray', 'the two decision rows swapped', 'reworded', edited(SPEC_BASE, `${S_DEC_EMPTY}${LF}${S_DEC_FILE}`, `${S_DEC_FILE}${LF}${S_DEC_EMPTY}`)],
  ['S3 stray', 'the decision header in lower case', 'reworded', edited(SPEC_BASE, '| Decision | Chosen | Rejected |', '| decision | chosen | rejected |')],
  ['S3 stray', 'a row of single hyphens after `Missing file`', 'pass', edited(SPEC_BASE, S_DEC_FILE, `${S_DEC_FILE}${LF}| - | - | - |`)],
  ['decision any', '`Empty list` written `empty list.`', 'reworded', edited(SPEC_BASE, '| Empty list |', '| empty list. |')],
  ['chosen any', '`null` to `undefined`', 'pass', edited(SPEC_BASE, S_DEC_EMPTY, S_DEC_EMPTY.replace('`null`', '`undefined`'))],
  ['chosen any', '`exit 2` to `exit >= 2`', 'pass', edited(SPEC_BASE, '| exit 2 |', '| exit >= 2 |')],
  ['rejected any', '`exit 1` to `exit 1.0`', 'pass', edited(SPEC_BASE, '| exit 1 |', '| exit 1.0 |')],
  ['rejected any', '`throw` written `Throw!`', 'reworded', edited(SPEC_BASE, '| throw |', '| Throw! |')],
  ['S4 missing', 'the `## Assumptions` heading removed', 'pass', edited(SPEC_BASE, `## Assumptions${LF}`, '')],
  ['S4 twice', 'a second, empty `## Goal` appended', 'null', `${SPEC_BASE}## Goal${LF}`],
  ['S4 stray', '`## Goal:`', 'reworded', edited(SPEC_BASE, `## Goal${LF}`, `## Goal:${LF}`)],
  ['S4 stray', '`### Goal`', 'pass', edited(SPEC_BASE, `## Goal${LF}`, `### Goal${LF}`)],
  ['S4 stray', '`##Goal`', 'pass', edited(SPEC_BASE, `## Goal${LF}`, `##Goal${LF}`)],
  ['S4 stray', '`## Goal ##`', 'reworded', edited(SPEC_BASE, `## Goal${LF}`, `## Goal ##${LF}`)],
  ['heading any', 'the `## Plan` section moved above `## Goal`', 'reworded', edited(edited(SPEC_BASE, PLAN_TEXT, ''), `## Goal${LF}`, `${PLAN_TEXT}## Goal${LF}`)],
  ['heading any', '`## Acceptance Criteria`', 'reworded', edited(SPEC_BASE, '## Acceptance criteria', '## Acceptance Criteria')],
  ['heading any', '`## Criteria`', 'pass', edited(SPEC_BASE, '## Acceptance criteria', '## Criteria')],
  ['heading any', 'a section `## GOAL!` appended', 'null', `${SPEC_BASE}## GOAL!${LF}Later.${LF}`],
  ['S5 missing', 'the `~~~sh` line removed', 'null', edited(SPEC_BASE, `~~~sh${LF}`, '')],
  ['S5 twice', 'the fence written twice', 'pass', edited(SPEC_BASE, FENCE_TEXT, `${FENCE_TEXT}${LF}${LF}${FENCE_TEXT}`)],
  ['S5 stray', '`~~~ sh`', 'pass', edited(SPEC_BASE, '~~~sh', '~~~ sh')],
  ['S5 stray', '`node  --test`', 'pass', edited(SPEC_BASE, 'node --test', 'node  --test')],
  ['S5 stray', 'two trailing spaces after `node --test`', 'unchanged', edited(SPEC_BASE, 'node --test', 'node --test  ')],
  ['S5 stray', 'the fence indented by four spaces', 'pass', edited(SPEC_BASE, FENCE_TEXT, S_FENCE.map((l) => `    ${l}`).join(LF))],
  ['info any', '`~~~SH`', 'pass', edited(SPEC_BASE, '~~~sh', '~~~SH')],
  ['S6 missing', 'Plan step 2 removed', 'pass', edited(SPEC_BASE, `${S_STEP2}${LF}`, '')],
  ['S6 twice', 'Plan step 1 twice', 'pass', edited(SPEC_BASE, S_STEP1, `${S_STEP1}${LF}${S_STEP1}`)],
  ['S6 stray', 'the Plan step texts swapped', 'pass', edited(SPEC_BASE, `${S_STEP1}${LF}${S_STEP2}`, `1. ${S_STEP2.slice(3)}${LF}2. ${S_STEP1.slice(3)}`)],
  ['S6 stray', 'Plan steps numbered `1)` and `2)`', 'reworded', edited(SPEC_BASE, `${S_STEP1}${LF}${S_STEP2}`, `1)${S_STEP1.slice(2)}${LF}2)${S_STEP2.slice(2)}`)],
  ['S6 stray', 'Plan steps as `-` bullets', 'reworded', edited(SPEC_BASE, `${S_STEP1}${LF}${S_STEP2}`, `-${S_STEP1.slice(2)}${LF}-${S_STEP2.slice(2)}`)],
  ['action any', 'Plan step 2 gains `then run it.`', 'pass', edited(SPEC_BASE, S_STEP2, S_STEP2.replace('.mjs`.', '.mjs`, then run it.'))],
  ['action any', 'Plan step 1 without its full stop', 'reworded', edited(SPEC_BASE, S_STEP1, S_STEP1.slice(0, -1))],
  ['action any', '`-v` written `-V`', 'pass', edited(FROM_V, 'with -v.', 'with -V.'), FROM_V],
  ['step=0', 'Plan step 2 numbered `0.`', 'reworded', edited(SPEC_BASE, S_STEP2, `0.${S_STEP2.slice(2)}`)],
  ['step=max', 'Plan step 2 numbered `999999999.`', 'reworded', edited(SPEC_BASE, S_STEP2, `999999999.${S_STEP2.slice(2)}`)],
  ['step=max+1', 'Plan step 2 numbered `1000000000.`', 'pass', edited(SPEC_BASE, S_STEP2, `1000000000.${S_STEP2.slice(2)}`)],
  ['S7 missing', 'the Goal paragraph removed', 'pass', edited(SPEC_BASE, `${S_GOAL}${LF}`, '')],
  ['S7 twice', 'the Goal paragraph twice', 'pass', goal(`${S_GOAL}${LF}${LF}${S_GOAL}`)],
  ['S7 stray', 'the Goal wrapped after `list,`', 'reworded', goalWord('list, ', `list,${LF}`)],
  ['S7 stray', 'the Goal split after `list,` by a blank line', 'pass', goalWord('list, ', `list,${LF}${LF}`)],
  ['S7 stray', 'a lone CR between `row` and `of`', 'reworded', goalWord('row of', `row${CR}of`)],
  ['goal any', '`null` written `NULL`', 'reworded', goalWord('null', 'NULL')],
  ['goal any', '`null` written `` `null` ``', 'pass', goalWord('null', '`null`')],
  ['goal any', '`null` written `"null"`', 'pass', goalWord('null', '"null"')],
  ['goal any', '`it is empty` to `it is not empty`', 'pass', goalWord('it is empty', 'it is not empty')],
  ['goal any', '`first` written `**first**`', 'reworded', goalWord('first', '**first**')],
  ['goal any', '`first` written `_first_`', 'reworded', goalWord('first', '_first_')],
  ['goal any', 'the clause in parentheses', 'reworded', goalWord('list, or null when it is empty.', 'list (or null when it is empty).')],
  ['goal any', 'the comma after `list` removed', 'reworded', goalWord('list,', 'list')],
  ['goal any', 'a no-break space between `first` and `row`', 'reworded', goalWord('first row', `first${NBSP}row`)],
  ['goal any', 'a zero-width space inside `first`', 'pass', goalWord('first', `fi${ZWSP}rst`)],
  ['goal any', '`first row` written `first-row`', 'pass', goalWord('first row', 'first-row')],
  ['goal any', 'a lone backtick before `first`', 'pass', goalWord('first', '`first')],
  ['goal any', 'a lone double quote before `first`', 'pass', goalWord('first', '"first')],
  ['goal any', '`./src/x.mjs` written `../src/x.mjs`', 'pass', ...fromGoal('Read ./src/x.mjs first.', './src', '../src')],
  ['goal any', '`.gitignore` written `gitignore`', 'pass', ...fromGoal('Edit .gitignore now.', '.gitignore', 'gitignore')],
  ['goal any', "`'null'` written `'NULL'`", 'pass', ...fromGoal("It never returns 'null' here.", "'null'", "'NULL'")],
  ['goal any', '`[]` removed', 'pass', ...fromGoal('It returns [] here.', '[] ', '')],
  ['goal any', '`_._` removed', 'pass', ...fromGoal('Use _._ here.', '_._ ', '')],
  ['goal any', '`_id` written `id`', 'pass', ...fromGoal('Set _id first.', '_id', 'id')],
  ['goal any', 'the whole spec with CR LF endings', 'unchanged', SPEC_BASE.split(LF).join(CR + LF)],
  ['goal any', 'CR LF endings and `RETURN`', 'reworded', goalWord('Return', 'RETURN').split(LF).join(CR + LF)],
  ['goal any', 'SPEC_BASE itself', 'unchanged', SPEC_BASE],
];

test("specSubstance holds every row of the job's Boundary probes table (#246 AC10)", () => {
  const want: Record<string, string[]> = { reworded: ['reworded'], unchanged: ['unchanged'], pass: [], null: [] };
  for (const [probe, input, expected, text, from = SPEC_BASE] of SUBSTANCE_PROBES) {
    const label = `${probe}: ${input}`;
    if (input !== 'SPEC_BASE itself') assert.notEqual(text, from, `${label}: the edit changed nothing`);
    assert.deepEqual(stallRules(text, from), want[expected], label);
    assert.equal(specSubstance(text) === null, expected === 'null', `${label}: null only where the row says so`);
  }
  assert.ok(SUBSTANCE_PROBES.length >= 105, `${SUBSTANCE_PROBES.length} rows`);
});

test('specSubstance runs in linear time on hostile specs (#246 AC11)', () => {
  const inGoal = (make: (n: number) => string) => (n: number) => { const text = goal(make(n)); return () => specSubstance(text); };
  const runs = (n: number) => { const out: string[] = []; for (let k = 1, size = 0; size < n; k++) { out.push(`${'`'.repeat(k)}x`); size += k + 1; } return out.join(''); };
  assertLinear('backtick runs of growing length', inGoal(runs));
  assertLinear('double quotes', inGoal((n) => '"'.repeat(n)));
  for (const [i] of hostileTails(2).entries()) assertLinear(`hostile tail ${i}`, inGoal((n) => { const tail = hostileTails(n)[i]; assert.ok(tail !== undefined); return tail; }));
  assertLinear('stars, x, underscores', inGoal((n) => `${'*'.repeat(n)}x${'_'.repeat(n)}`));
  const big = (make: (n: number) => string) => (n: number) => { const text = make(n); return () => specSubstance(text); };
  assertLinear('a probe row of pipes', big((n) => edited(SPEC_BASE, S_ROW_LIST, '|'.repeat(n))));
  assertLinear('many probe rows', big((n) => edited(SPEC_BASE, S_ROW_LIST, Array.from({ length: n / 20 }, (_, i) => `| p${i} | x | pass |`).join(LF))));
  assertLinear('many criteria with sub-bullets', big((n) => edited(SPEC_BASE, `${S_AC3}${LF}`, Array.from({ length: n / 40 }, (_, i) => `- [ ] AC${i + 4}: x.${LF}  - y${i}.${LF}`).join(''))));
  assertLinear('a heading of hashes', big((n) => edited(SPEC_BASE, `## Plan${LF}`, `## ${'#'.repeat(n)}${LF}`)));
  assertLinear('lines in a fence', big((n) => edited(SPEC_BASE, 'node --test', Array.from({ length: n / 10 }, () => 'node --test').join(LF))));
  assertLinear('an item with blank-separated indented lines', big((n) => edited(SPEC_BASE, S_STEP2, `${S_STEP2}${Array.from({ length: n / 10 }, () => `${LF}${LF}  more.`).join('')}`)));
});
