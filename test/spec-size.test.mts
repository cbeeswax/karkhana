// The spec size budget (#471): every later stage reads spec.md whole, so its size is paid again by the spec check, the
// builder and each reviewer. Over budget is recorded; over the ceiling is refused (factory/lib/core/spec/spec-size.mts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  specSize,
  specSizeConfigProblems,
  specSizeLimits,
} from '../factory/lib/core.mts';

const LF = String.fromCharCode(10);
const spec = (criteria: string, plan = 'Edit src/a.js.') => ['# Spec: A', '', '## Acceptance criteria', '', criteria, '', '## Plan', '', plan, ''].join(LF);

test('specSizeLimits reads the config, falls back to 32000 and 64000, and never lets the ceiling fall below the budget', () => {
  assert.deepEqual(DEFAULT_CONFIG.specSize, { budget: 32000, ceiling: 64000 });
  for (const cfg of [undefined, null, [], 'x', {}, { specSize: null }, { specSize: { budget: 0, ceiling: -1 } }, { specSize: { budget: 1.5, ceiling: '9' } }]) assert.deepEqual(specSizeLimits(cfg), { budget: 32000, ceiling: 64000 }, JSON.stringify(cfg));
  assert.deepEqual(specSizeLimits({ specSize: { budget: 100 } }), { budget: 100, ceiling: 64000 });
  assert.deepEqual(specSizeLimits({ specSize: { budget: 90000 } }), { budget: 90000, ceiling: 90000 });
});

test('specSizeConfigProblems names a bad budget or ceiling, and a ceiling below the budget', () => {
  for (const cfg of [undefined, null, {}, { specSize: {} }, { specSize: { budget: 1 } }, { specSize: { budget: 10, ceiling: 10 } }]) assert.deepEqual(specSizeConfigProblems(cfg), [], JSON.stringify(cfg));
  assert.deepEqual(specSizeConfigProblems({ specSize: 5 }), ['specSize must be an object with budget and ceiling in bytes.']);
  assert.deepEqual(specSizeConfigProblems({ specSize: { budget: 0, ceiling: 'a\nb' } }), [
    'specSize.budget must be a positive whole number of bytes (it is 0).',
    'specSize.ceiling must be a positive whole number of bytes (it is "a\\nb").',
  ]);
  assert.deepEqual(specSizeConfigProblems({ specSize: { budget: 10, ceiling: 9 } }), ['specSize.ceiling (9) must not be below specSize.budget (10).']);
});

test('specSize counts UTF-8 bytes, ranks the sections, and refuses only past the ceiling', () => {
  const cfg = { specSize: { budget: 100, ceiling: 200 } };
  const small = specSize(spec('- [ ] AC1: Adds.'), cfg);
  assert.deepEqual([small.bytes, small.over, small.problems], [Buffer.byteLength(spec('- [ ] AC1: Adds.')), false, []]);
  assert.deepEqual(small.sections.map((s) => s.title), ['Acceptance criteria', 'Plan', '(top)']);

  const mid = specSize(spec(`- [ ] AC1: ${'é'.repeat(50)}`), cfg);
  assert.equal(mid.bytes > 100 && mid.bytes <= 200, true, 'é is two bytes');
  assert.deepEqual([mid.over, mid.problems], [true, []]);

  const big = specSize(spec('- [ ] AC1: x', 'p'.repeat(300)), cfg);
  assert.equal(big.sections[0]?.title, 'Plan');
  assert.deepEqual(big.problems.map((p) => p.rule), ['spec-over-ceiling']);
  assert.match(String(big.problems[0]?.message), /^spec\.md is \d+ bytes, over the 200-byte ceiling \(specSize\.ceiling; the budget is 100\)\..*Largest sections: Plan \d+, Acceptance criteria \d+, \(top\) \d+\.$/);

  const fencedHeading = specSize(['## A', '```', '## not a heading', '```', ''].join(LF), cfg);
  assert.deepEqual(fencedHeading.sections.map((s) => s.title), ['A']);
  for (const v of [null, 5, {}, []]) assert.deepEqual(specSize(v, cfg), { bytes: 0, budget: 100, ceiling: 200, over: false, sections: [], problems: [] });
});
