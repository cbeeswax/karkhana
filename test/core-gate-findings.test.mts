// Tests of the gate findings, in factory/lib/core/gate/findings.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  failureSignature,
  isBlocking,
  isFlag,
  renderFindings,
  slopFinding,
  unansweredGateFlags,
} from '../factory/lib/core.mts';
import { untyped } from './untyped.mts';
import { dig } from '../factory/lib/core/values.mts';
import type { Finding } from '../factory/lib/core/gate/index.mts';

test('slopFinding decides blocking: a flag never blocks, a block blocks only in fail mode', () => {
  assert.deepEqual(slopFinding({ rule: 'r', file: 'a.js', line: 3, detail: 'd' }, 'fail'), { kind: 'slop', rule: 'r', file: 'a.js', line: 3, detail: 'd', severity: 'block', blocking: true });
  assert.deepEqual(Object.keys(slopFinding({ rule: 'r', file: 'a.js' }, 'fail')), ['kind', 'rule', 'file', 'severity', 'blocking']);
  for (const mode of ['fail', 'warn', undefined, 'other']) {
    assert.equal(slopFinding({ rule: 'r', severity: 'flag' }, mode).blocking, false, String(mode));
    // A blocking field is not part of the input slopFinding takes, so this call is unchecked.
    assert.equal(dig(untyped(slopFinding, { rule: 'r', severity: 'flag', blocking: true }, mode), 'blocking'), false, String(mode));
    assert.equal(slopFinding({ rule: 'r', severity: 'block' }, mode).blocking, mode === 'fail', String(mode));
  }
  assert.equal(slopFinding({ rule: 'r', severity: undefined }, 'fail').severity, 'block');
  for (const severity of [null, '', 'Flag', 'warn']) {
    assert.throws(() => slopFinding({ rule: 'my-rule', severity }, 'fail'), (e: unknown) => e instanceof Error && /unknown severity/.test(e.message) && e.message.includes('my-rule'), String(severity));
  }
});

const FLAGS_INTRO = ['## Flags for reviewers', '', 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless. Name the rule when you do.', ''];

test('renderFindings writes the scan sections, then the flags, leaving out empty ones', () => {
  for (const input of [{}, { main: [], job: [] }, undefined]) assert.deepEqual(renderFindings(input), []);
  const main = [
    slopFinding({ rule: 'lint-suppression', file: 'src/a.js', line: 3 }, 'fail'),
    slopFinding({ rule: 'oversized-new-file', file: 'src/b.js', detail: '612 lines (limit 500)' }, 'warn'),
    slopFinding({ rule: 'some-flag-rule', file: 'test/a.test.js', line: 12, detail: 'detail', severity: 'flag' }, 'fail'),
  ];
  const job: [Finding, Finding] = [
    slopFinding({ rule: 'diff-too-large', detail: '900 changed lines (limit 1). Split the work or cut scope.' }, 'fail'),
    slopFinding({ rule: 'some-flag-rule', file: 'test/b.test.js', severity: 'flag' }, 'warn'),
  ];
  assert.deepEqual(renderFindings({ main, job }), [
    '## Slop and secrets scan\n\n- BLOCKING `lint-suppression` in src/a.js:3\n- warning `oversized-new-file` in src/b.js: 612 lines (limit 500)',
    "## Slop and secrets scan (this job's config)\n\n- BLOCKING `diff-too-large`: 900 changed lines (limit 1). Split the work or cut scope.",
    [...FLAGS_INTRO, '- `some-flag-rule` in test/a.test.js:12: detail', "- `some-flag-rule` in test/b.test.js (this job's config)"].join('\n'),
  ]);
  assert.deepEqual(renderFindings({ job: [job[1]] }), [[...FLAGS_INTRO, "- `some-flag-rule` in test/b.test.js (this job's config)"].join('\n')]);
  // A finding without a severity is refused by Finding, so this call is unchecked.
  assert.deepEqual(untyped(renderFindings, { main: [{ kind: 'secret', rule: 's', file: 'a', line: 1, blocking: true }] }), ['## Slop and secrets scan\n\n- BLOCKING `s` in a:1']);
});

test('renderFindings files a finding under flags only when the gate does not count it as blocking', () => {
  // A blocking that is not a boolean is refused by Finding, so these calls are unchecked.
  const one = (blocking: unknown): unknown => untyped(renderFindings, { main: [{ kind: 'slop', rule: 'r', severity: 'flag', blocking }] });
  assert.deepEqual(one(true), ['## Slop and secrets scan\n\n- BLOCKING `r`']);
  assert.deepEqual(one(1), ['## Slop and secrets scan\n\n- BLOCKING `r`']);
  assert.deepEqual(one(0), [[...FLAGS_INTRO, '- `r`'].join('\n')]);
});

test('renderFindings keeps every row on one line', () => {
  const out = renderFindings({ main: [slopFinding({ rule: 'r', file: 'a.js', detail: 'x\r## Checks', severity: 'flag' }, 'fail')] });
  const lines = out.join('\n').split('\n');
  assert.ok(!lines.includes('## Checks'));
  assert.deepEqual(lines.at(-1), '- `r` in a.js: x ## Checks');
});

test('a scan of flags only never blocks, never renders as blocking and never feeds the stall brake', () => {
  for (const mode of ['fail', 'warn']) {
    const flags = [slopFinding({ rule: 'f', file: 'a.js', line: 1, severity: 'flag' }, mode), slopFinding({ rule: 'g', severity: 'flag' }, mode)];
    assert.equal(flags.some((f) => f.blocking), false);
    const text = renderFindings({ main: flags, job: flags }).join('\n');
    for (const term of ['BLOCKING', 'warning', '## Slop and secrets scan']) assert.ok(!text.includes(term), term);
    const facts = { findings: [...flags.map((f) => ({ ...f, set: 'main' })), ...flags.map((f) => ({ ...f, set: 'job' }))] };
    assert.deepEqual(failureSignature(facts), { signature: '', parts: [] });
  }
});

test('the flags section starts with the heading the review contract names', () => {
  const [section] = renderFindings({ main: [slopFinding({ rule: 'r', severity: 'flag' }, 'fail')] });
  assert.ok(section !== undefined);
  assert.ok(section.startsWith('## Flags for reviewers\n'));
});

test('isBlocking reads blocking by truthiness, and isFlag is a flag that does not block', () => {
  for (const blocking of [true, 1, 'x', {}]) assert.equal(isBlocking({ blocking }), true, String(blocking));
  for (const blocking of [false, 0, '', null, undefined, NaN]) assert.equal(isBlocking({ blocking }), false, String(blocking));
  for (const f of [undefined, null]) assert.equal(isBlocking(f), false);
  const cases: [unknown, boolean][] = [
    [{ severity: 'flag' }, true], [{ severity: 'flag', blocking: 0 }, true], [{ severity: 'flag', blocking: 1 }, false],
    [{ severity: 'flag', blocking: true }, false], [{ severity: 'Flag' }, false], [{ severity: 'block', blocking: false }, false], [null, false],
  ];
  for (const [f, expected] of cases) assert.equal(isFlag(f), expected, JSON.stringify(f));
});

const GATE = (...rows: string[]) => ['# Gate', '', '## Flags for reviewers', '', 'Not blocking.', '', ...rows, '', '## Checks', '- `not-a-flag` in a:1'].join('\n');

test('unansweredGateFlags names each flag rule no review names, each once, in order (#640)', () => {
  const gate = GATE('- `diff-too-large` in a.js:1: big', '- `todo-left` in b.js:2', '- `diff-too-large` in c.js:3', "- `own-rule` in d.js (this job's config)");
  assert.deepEqual(unansweredGateFlags({ gate, reviews: [] }), ['diff-too-large', 'todo-left', 'own-rule']);
  // One review naming a rule answers it; the suffix row's rule is read without the suffix.
  assert.deepEqual(unansweredGateFlags({ gate, reviews: ['I confirm `todo-left`.', 'own-rule is harmless'] }), ['diff-too-large']);
  assert.deepEqual(unansweredGateFlags({ gate, reviews: ['diff-too-large: fine. todo-left, own-rule.'] }), []);
  // Rows outside the section are not flags.
  assert.ok(!unansweredGateFlags({ gate, reviews: [] }).includes('not-a-flag'));
  // A rendered gate file reads back to its own rules.
  const rendered = renderFindings({ main: [slopFinding({ rule: 'a-rule', file: 'x.js', line: 1, severity: 'flag' }, 'fail')], job: [slopFinding({ rule: 'b-rule', severity: 'flag' }, 'fail')] }).join('\n\n');
  assert.deepEqual(unansweredGateFlags({ gate: rendered, reviews: [] }), ['a-rule', 'b-rule']);
});

test('unansweredGateFlags matches a rule only as a whole token (#640)', () => {
  const gate = GATE('- `diff-too-large` in a.js');
  for (const text of ['diff-too-large-x', 'xdiff-too-large', 'diff-too-large2', '9diff-too-large', 'diff-too-larg']) {
    assert.deepEqual(unansweredGateFlags({ gate, reviews: [text] }), ['diff-too-large'], text);
  }
  for (const text of ['diff-too-large', '(diff-too-large)', 'xdiff-too-large and diff-too-large.', '`diff-too-large`', 'a_diff-too-large_b']) {
    assert.deepEqual(unansweredGateFlags({ gate, reviews: [text] }), [], text);
  }
});

test('unansweredGateFlags ignores fenced rows, an empty section and a gate file without one (#640)', () => {
  assert.deepEqual(unansweredGateFlags({ gate: GATE('```', '- `fenced-rule` in a.js', '```', '- `real-rule` in b.js'), reviews: [] }), ['real-rule']);
  assert.deepEqual(unansweredGateFlags({ gate: GATE(), reviews: [] }), []);
  assert.deepEqual(unansweredGateFlags({ gate: '# Gate\n\n## Checks\n- `x` in a', reviews: [] }), []);
  assert.deepEqual(unansweredGateFlags({ gate: '```\n## Flags for reviewers\n- `x` in a\n```', reviews: [] }), []);
  // A row without a backticked name, or with an empty one, names no rule.
  assert.deepEqual(unansweredGateFlags({ gate: GATE('- plain row', '- `` empty', 'not a row `r`'), reviews: [] }), []);
});

test('unansweredGateFlags never throws, whatever it is given (#640)', () => {
  const gate = GATE('- `r` in a.js');
  const hostile = { get gate(): string { throw new Error('boom'); } };
  for (const arg of [undefined, null, 1, 'text', [], {}, { gate: 1 }, { gate: null, reviews: ['r'] }, hostile, { gate: ['x'] }]) {
    assert.deepEqual(unansweredGateFlags(arg), [], String(arg));
  }
  assert.deepEqual(unansweredGateFlags({ gate, reviews: 'r' }), ['r'], 'reviews that are not a list hold none');
  assert.deepEqual(unansweredGateFlags({ gate, reviews: [1, null, {}, ['r']] }), ['r'], 'non-string reviews are ignored');
  assert.deepEqual(unansweredGateFlags({ gate, reviews: [null, 'r'] }), []);
  const long = 'diff-too-large'.repeat(20000);
  assert.deepEqual(unansweredGateFlags({ gate: GATE('- `diff-too-large` in a'), reviews: [long] }), ['diff-too-large']);
});
