// Tests of the I/O trace check, in factory/lib/core/spec/io-trace.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ioTraceSteps,
  missingIoTrace,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import { FX_SPEC } from './context-pack-fixtures.mts';
import {
  PLAN,
  TRACE_SPEC,
  listProblems,
  md,
  pack,
  packSection,
  rules,
  src,
  trace,
} from './core-shared.mts';
import { NO_SECTION, TICKS, defined, first, nth } from './core-spec-fixtures.mts';

// ---------------------------------------------------------------- I/O trace (lesson L14, job 89)
// Labels name the rows of job 89's Boundary probes table, or the criterion.

// A spec whose Plan names tryMerge, with these lines under its "## I/O trace" heading.
const withTrace = (...lines: string[]): string => md('# Spec', '', '## I/O trace', ...lines, '', PLAN, '');
const NOT_NUMBERED = ['trace-not-numbered', 'trace-anchor-missing'];
const UNTRACED = ['trace-anchor-missing'];
const ENDS = (heading: readonly string[]): string => md('## I/O trace', 'Prose only.', ...heading, '1. Add a check to tryMerge.');

const TRACE_ROWS: [string, string, string[]][] = [
  ['S1 missing', md('# Spec', PLAN), NO_SECTION],
  ['S1 twice', withTrace('Prose only.', '## I/O trace', '1. tryMerge reads job.json'), NOT_NUMBERED],
  ['S1 stray colon', md('## I/O trace:', '1. tryMerge reads job.json', PLAN), NO_SECTION],
  ['S2 missing', withTrace('Prose naming tryMerge.'), NOT_NUMBERED],
  ['S2 twice', withTrace('1. tryMerge pushes', '2. tryMerge cleans up'), []],
  ['S2 stray lead-in after', withTrace('1. tryMerge pushes the branch', 'A lead-in sentence.'), []],
  ['step=0', withTrace('0. tryMerge pushes'), []],
  ['step=max', withTrace('999999999. tryMerge pushes'), []],
  ['step=max+1', withTrace('1000000000. tryMerge pushes'), NOT_NUMBERED],
  ['text any', md('## I/O trace', "1) calls tryMerge, which throws to doMerge's caller", '', '## Plan', '1. Change `tryMerge` and `doMerge`.'), []],
  ['text in fence', withTrace('1. merge step', `   ${TICKS}`, '   tryMerge', `   ${TICKS}`), UNTRACED],
  ['text in deep fence', withTrace('1. merge step', `    ${TICKS}`, '    tryMerge', `    ${TICKS}`), UNTRACED],
  ['text after fence', withTrace('1. merge step', `   ${TICKS}`, '   code', TICKS, '   tryMerge pushes'), []],
  ['text after tab', withTrace('1.\ttryMerge pushes'), []],
  ['step ten', withTrace('10. tryMerge pushes'), []],
  ['step indented 4', withTrace('    1. tryMerge pushes'), NOT_NUMBERED],
  ['S1 stray case', md('## I/O Trace', '1. tryMerge pushes', PLAN), []],
  ['S1 stray two spaces', md('##  I/O trace', '1. tryMerge pushes', PLAN), NO_SECTION],
  ['S1 stray setext', md('I/O trace', '---', '1. tryMerge pushes', PLAN), NO_SECTION],
  ['text wrong anchor', md('## Goal', 'Change blockJob.', '## I/O trace', '1. tryMerge pushes', PLAN), UNTRACED],
  ['text in comment', withTrace('1. tryMerge <!-- pushes -->'), NOT_NUMBERED],
  ['text longer name', withTrace('1. tryMerged pushes'), UNTRACED],
  ['text nested', withTrace('1. merge', '   - tryMerge pushes'), []],
  ['text lazy', withTrace('1. merge', 'tryMerge pushes'), UNTRACED],
  ['text nbsp', withTrace(`1.${String.fromCharCode(0xa0)}tryMerge pushes`), NOT_NUMBERED],
  ['text crlf', withTrace('1. tryMerge pushes').replace(/\n/g, '\r\n'), []],
  ['S1 stray tab', md('##\tI/O trace', '1. tryMerge pushes', PLAN), NO_SECTION],
  ['S1 stray zero-width', md(`## I/O${String.fromCharCode(0x200b)} trace`, '1. tryMerge pushes', PLAN), []],
  ['S2 stray quote', withTrace('> 1. tryMerge pushes'), NOT_NUMBERED],
  ['text bracket form', md('## I/O trace', "1. commands['verdict'] runs", '', '## Plan', '1. Change `commands.verdict`.'), UNTRACED],
  ['S2 stray level 3', withTrace('### Steps', '1. tryMerge pushes'), []],
  ['S2 stray level 1', withTrace('# Other', '1. tryMerge pushes'), NOT_NUMBERED],
  ['text empty item', withTrace('1.', '   tryMerge pushes'), NOT_NUMBERED],
  ['text setext', withTrace('1. merge', '---', '   tryMerge'), UNTRACED],
  ['S1 stray commented heading', ENDS(['## Plan <!-- draft -->']), NOT_NUMBERED],
  ['S1 stray level 1 commented', ENDS(['# Next <!-- c -->']), NOT_NUMBERED],
  ['S1 stray heading in comment', md('## I/O trace', '<!--', '## Plan', '-->', '1. tryMerge pushes'), NOT_NUMBERED],
  ['S2 stray comment between', withTrace('1. tryMerge pushes', '<!-- note -->', '2. more'), []],
  ['text exempt after', md('## I/O trace', '1. tryMerge pushes', '## Out of scope', '- blockJob'), UNTRACED],
  ['S1 stray indented heading', ENDS([' ## Plan']), NOT_NUMBERED],
  ['S1 stray tab heading', ENDS(['##\tPlan']), NOT_NUMBERED],
  ['S1 stray bare hashes', ENDS(['##']), NOT_NUMBERED],
  ['S1 stray setext heading', ENDS(['Plan', '====']), NOT_NUMBERED],
  ['S2 stray thematic break', md('## I/O trace', '1. tryMerge pushes', '---', '2. blockJob fails'), UNTRACED],
  ['text fence opener', md('## I/O trace', `1. ${TICKS}`, '   tryMerge pushes', `   ${TICKS}`), NOT_NUMBERED],
  ['S2 stray table', withTrace('| 1. tryMerge |'), NOT_NUMBERED],
  ['text lazy then indented', withTrace('1. merge', 'lazy', '   tryMerge pushes'), UNTRACED],
  ['text blank then indented', withTrace('1. merge', '', '   tryMerge pushes'), []],
  ['S2 stray details', withTrace('<details>', '', '1. tryMerge pushes', '', '</details>'), []],
];

test('I/O trace: every row of job 89\'s Boundary probes table', () => {
  for (const [label, spec, want] of TRACE_ROWS) assert.deepEqual(trace(spec), want, label);
  const blockJob = first(missingIoTrace(defined(TRACE_ROWS.find(([l]) => l === 'text wrong anchor'))[1]).problems).message;
  assert.match(blockJob, /names `blockJob`/);
});

test('listProblems: missing, repeated, extra and empty lists, compared as exact strings (AC8)', () => {
  const none = { missing: [], duplicates: [] };
  assert.deepEqual(listProblems(['autoAnswerHeld', 'b'], ['afterGrill', 'autoAnswerHeld', 'b']), { missing: ['afterGrill'], duplicates: [] });
  assert.deepEqual(listProblems(['a', 'decideApproval', 'decideApproval'], ['a', 'decideApproval']), { missing: [], duplicates: ['decideApproval'] });
  assert.deepEqual(listProblems(['autoMerge', 'x', 'autoMerge', 'autoMerge'], ['autoMerge']), { missing: [], duplicates: ['autoMerge'] });
  assert.deepEqual(listProblems(['b', 'a', 'a', 'b'], ['a', 'b']), { missing: [], duplicates: ['b', 'a'] }, 'first-occurrence order');
  assert.deepEqual(listProblems(['a', 'decideSomethingNew', 'specCriteria'], ['a', 'specCriteria']), none);
  assert.deepEqual(listProblems([], ['a', 'b', 'c']), { missing: ['a', 'b', 'c'], duplicates: [] });
  const odd = ['function route(', 'path:factory.config.json', 'REVIEW_CONTRACT.md'];
  assert.deepEqual(listProblems(odd, odd), none);
  assert.deepEqual(listProblems(['function route', 'path:factory', 'REVIEW_CONTRACTxmd'], odd), { missing: odd, duplicates: [] });
  assert.deepEqual(listProblems(['afterGrill '], ['afterGrill']), { missing: ['afterGrill'], duplicates: [] });
});

test('I/O trace: no section, a traced spec, and a missing step (AC2 to AC4)', () => {
  const r = missingIoTrace(md('# Spec', '## Plan', 'Change `tryMerge`.'));
  assert.deepEqual([r.anchors, rules(r)], [['tryMerge'], NO_SECTION]);
  assert.ok(first(r.problems).message.startsWith('Lesson L14: the spec names tryMerge, which are steps of the job.mjs merge and gate flow. Add a "## I/O trace" section'));
  assert.match(nth(r.problems, 1).message, /^No numbered step of the "## I\/O trace" section names `tryMerge`\. Add one/);
  assert.deepEqual(missingIoTrace(withTrace('1. `tryMerge` reads job.json')), { anchors: ['tryMerge'], problems: [] });
  for (const step of ['1) tryMerge', '0. tryMerge', '123456789. tryMerge', '   1. tryMerge', '1. merge\n   - tryMerge pushes']) assert.deepEqual(trace(withTrace(step)), [], step);
  const both = missingIoTrace(md('## I/O trace', '1. tryMerge pushes', '', '## Plan', '1. Change `tryMerge` and `blockJob`.'));
  assert.deepEqual([both.anchors, rules(both)], [['tryMerge', 'blockJob'], UNTRACED]);
  assert.match(first(both.problems).message, /^Lesson L14: the spec names tryMerge, blockJob, which .*names `blockJob`\./);
});

test('I/O trace: Out of scope and Assumptions count, whole names and no anchor at all', () => {
  const parked = missingIoTrace(md('## Plan', 'x', '## Out of scope', '- tryMerge', '## Assumptions', '- `tryMerge`'));
  assert.deepEqual([parked.anchors, rules(parked)], [['tryMerge'], NO_SECTION]);
  assert.deepEqual(missingIoTrace(md('## Plan', TICKS, 'x', '## Out of scope', '- tryMerge')).anchors, ['tryMerge'], 'an unclosed fence loses the exemption');
  const fired = (text: string): string[] => missingIoTrace(md('## Plan', text)).anchors;
  assert.deepEqual([fired('call comment(job, ...)'), fired('then job.comment(job)')], [['comment('], ['comment(']]);
  for (const text of ['commentary', 'comments', 'recomment(job)', 'commands.verdicts', 'xtryMerge', 'tryMerged']) assert.deepEqual(fired(text), [], text);
  for (const spec of [md('## Plan', 'Export CSV.'), md('## I/O trace', '', '## Plan', 'x'), md('## I/O trace', 'Prose.', '- a bullet')]) {
    assert.deepEqual(missingIoTrace(spec), { anchors: [], problems: [] }, spec);
  }
});

test('I/O trace: a section with no numbered step, steps that do not count, and headings that are not the section (AC7 to AC9a)', () => {
  for (const lines of [['Prose naming tryMerge.'], ['- tryMerge'], ['1.tryMerge'], ['1. tryMerge <!-- c -->'], [`1. ${TICKS}`, '   tryMerge pushes', `   ${TICKS}`]]) {
    assert.deepEqual(trace(withTrace(...lines)), NOT_NUMBERED, lines.join(' / '));
  }
  for (const lines of [['Calls tryMerge.', '1. merge'], ['1. merge', `   ${TICKS}`, '   tryMerge', `   ${TICKS}`], ['1. merge', `    ${TICKS}`, '    tryMerge', `    ${TICKS}`],
    ['1. merge', '   <!-- tryMerge -->'], ['1. merge', 'tryMerge pushes'], ['1. merge', '## I/O trace', '1. tryMerge pushes']]) {
    assert.deepEqual(trace(withTrace(...lines)), UNTRACED, lines.join(' / '));
  }
  assert.deepEqual(trace(withTrace('1. merge step', `   ${TICKS}`, '   code', TICKS, '   tryMerge pushes')), []);
  for (const heading of ['### I/O trace', '## I/O trace:']) assert.deepEqual(trace(md(heading, '1. tryMerge pushes', PLAN)), NO_SECTION, heading);
  assert.deepEqual(trace(md(TICKS, '## I/O trace', TICKS, '1. tryMerge pushes', PLAN)), NO_SECTION, 'in a fence');
  assert.deepEqual(trace(md('<!--', '## I/O trace', '-->', '1. tryMerge pushes', PLAN)), NO_SECTION, 'in a comment');
  assert.deepEqual(trace(md('## i/o TRACE   ', '1. tryMerge pushes', PLAN)), []);
  for (const heading of [['## Plan <!-- draft -->'], ['# Next <!-- c -->'], [' ## Plan'], ['##\tPlan'], ['##'], ['Plan', '====']]) {
    assert.deepEqual(trace(ENDS(heading)), NOT_NUMBERED, heading.join(' / '));
  }
});

test('I/O trace: never throws, reads only string lists of anchors, and drops invisible characters (AC11)', () => {
  const empty = { anchors: [], problems: [] };
  for (const t of [null, undefined, 42, { tryMerge: 1 }, ['tryMerge']]) assert.deepEqual(missingIoTrace(t), empty, String(t));
  const spec = md('## Plan', 'Change `tryMerge`.');
  for (const traceAnchors of [undefined, 'tryMerge', [], [7, null, '']]) {
    assert.deepEqual(missingIoTrace(spec, { probes: { traceAnchors } }), empty, String(traceAnchors));
  }
  assert.deepEqual(missingIoTrace(spec, null), empty);
  assert.deepEqual(missingIoTrace(spec, { probes: { traceAnchors: [7, '', 'tryMerge'] } }).anchors, ['tryMerge']);
  assert.deepEqual(missingIoTrace(md('## Plan', `Change try${String.fromCharCode(0x200b)}Merge.`)).anchors, ['tryMerge']);
  const specOf = (lines: number): string => withTrace(...Array.from({ length: lines }, (_, i) => `${i}. tryMerge ${'x'.repeat(50)}`), TICKS, '<!--');
  assert.deepEqual(trace(specOf(20_000)), []);
  assertLinear('linear in the spec length', (lines) => { const spec = specOf(lines); return () => trace(spec); }, { small: 2_500, big: 20_000 });
});

test('context pack: the I/O trace lists each step and where the names it holds live (AC6)', () => {
  const step = TRACE_SPEC('7. Reads `pushStep` first.');
  assert.equal(packSection(defined(pack(step).text), 'I/O trace'), '### Step 7 (spec.md:9)\n\nReads `pushStep` first.\n\n- `pushStep`: not found');
  const P_SRC = src('src/p.mjs', '// p', '', 'export function pushStep() {}');
  assert.equal(packSection(defined(pack(step, [P_SRC]).text), 'I/O trace'), '### Step 7 (spec.md:9)\n\nReads `pushStep` first.\n\n- `pushStep`: src/p.mjs:3');
  const many = TRACE_SPEC('1. Reads `dup`, `src/x.mjs` and `src/y.mjs`.', '   Then `dup` again and `cfg.k`.', '2) Writes.');
  const dups = ['a', 'b', 'c', 'd', 'e'].map((p) => src(`src/${p}.mjs`, 'export const dup = 1;'));
  assert.equal(packSection(defined(pack(many, dups, ['src/x.mjs']).text), 'I/O trace'), ['### Step 1 (spec.md:9)', '', 'Reads `dup`, `src/x.mjs` and `src/y.mjs`.', '',
    '- `dup`: src/a.mjs:1, src/b.mjs:1, src/c.mjs:1, and 2 more', '- `src/x.mjs`: tracked file', '- `src/y.mjs`: not found', '- `cfg.k`: not found', '',
    '### Step 2 (spec.md:11)', '', 'Writes.'].join('\n'));
  assert.equal(packSection(defined(pack(TRACE_SPEC('Reads `pushStep`.')).text), 'I/O trace'), "The spec's I/O trace has no numbered step.");
  assert.equal(packSection(defined(pack(FX_SPEC).text), 'I/O trace'), 'The spec has no I/O trace.');
  assert.deepEqual(ioTraceSteps(step), [{ number: '7', line: 8, lines: ['7. Reads `pushStep` first.', ''] }]);
  assert.equal(ioTraceSteps(FX_SPEC), null);
  assert.equal(ioTraceSteps(null), null);
});

test('context pack: the Boundary probes rows give the steps both the pack and the I/O trace check read (AC7)', () => {
  const NONE = "The spec's I/O trace has no numbered step.";
  const ROWS: [string[], string[] | null][] = [
    [['7. Reads `pushStep` first.'], ['Step 7 (spec.md:9)']],
    [[''], null],
    [['1. Reads `pushStep`.', '2. Reads `pushStep` again.'], ['Step 1 (spec.md:9)', 'Step 2 (spec.md:10)']],
    [['    1. Reads `pushStep`.'], null],
    [['0. Reads `pushStep`.'], ['Step 0 (spec.md:9)']],
    [['999999999. Reads `pushStep`.'], ['Step 999999999 (spec.md:9)']],
    [['1000000000. Reads `pushStep`.'], null],
    [['3.'], null],
    [['3. ```js'], null],
    [['   4. Reads `pushStep`.'], ['Step 4 (spec.md:9)']],
    [['5.Reads `pushStep`.'], null],
    [['7) Reads `pushStep` first.'], ['Step 7 (spec.md:9)']],
    [['Reads `pushStep`.'], null],
    [['1) Reads `pushStep`.', '2) Reads `pushStep` again.'], ['Step 1 (spec.md:9)', 'Step 2 (spec.md:10)']],
    [['    1) Reads `pushStep`.'], null],
    [['0) Reads `pushStep`.'], ['Step 0 (spec.md:9)']],
    [['999999999) Reads `pushStep`.'], ['Step 999999999 (spec.md:9)']],
    [['1000000000) Reads `pushStep`.'], null],
    [['3)'], null],
    [['3) ~~~'], null],
  ];
  for (const [rows, steps] of ROWS) {
    const spec = TRACE_SPEC(...rows);
    const body = packSection(defined(pack(spec).text), 'I/O trace');
    if (steps) assert.deepEqual([...body.matchAll(/^### (Step .*)$/gm)].map((m) => m[1]), steps, JSON.stringify(rows));
    else assert.equal(body, NONE, JSON.stringify(rows));
    assert.deepEqual(rules(missingIoTrace(spec, { probes: { traceAnchors: ['pushStep'] } })), steps ? [] : ['trace-not-numbered', 'trace-anchor-missing'], JSON.stringify(rows));
  }
});
