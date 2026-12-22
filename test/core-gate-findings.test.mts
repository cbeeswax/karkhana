// Tests of the gate findings, in factory/lib/core/gate/findings.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  failureSignature,
  isBlocking,
  isFlag,
  renderFindings,
  slopFinding,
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

const FLAGS_INTRO = ['## Flags for reviewers', '', 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless.', ''];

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
