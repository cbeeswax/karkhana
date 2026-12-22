// Tests of unbackedRunClaims, in factory/lib/core/spec/run-claims.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RUNNER_WORDS,
  RUN_EVIDENCE,
  unbackedRunClaims,
} from '../factory/lib/core.mts';
import {
  RUN_CHECKS,
  claimsIn,
} from './core-shared.mts';

const CMD1 = [{ line: 1, kind: 'command' }];
const TESTS1 = [{ line: 1, kind: 'tests' }];
// Each row: [text, checks, expected]. A row's label is its text.
const runClaimRows = (rows: [unknown, unknown, unknown][]): void => {
  for (const [text, checks, want] of rows) assert.deepEqual(claimsIn(text, checks), want, JSON.stringify([text, checks]));
};

test('unbackedRunClaims: odd arguments give [] and never throw (#243 AC1)', () => {
  for (const arg of [null, undefined, [null], 'x', 7]) assert.deepEqual(unbackedRunClaims(arg), [], String(arg));
  const text = 'Ran `node x.js`.';
  for (const document of ['spec', 'Review', undefined]) assert.deepEqual(unbackedRunClaims({ document, text, checks: [] }), [], String(document));
  for (const t of [null, 7, undefined]) assert.deepEqual(unbackedRunClaims({ document: 'build-note', text: t, checks: [] }), [], String(t));
  for (const checks of [null, undefined, {}, 'npm test']) assert.deepEqual(unbackedRunClaims({ document: 'build-note', text, checks }), [], String(checks));
  const throwing = { document: 'build-note', checks: [], get text() { throw new Error('boom'); } };
  assert.deepEqual(unbackedRunClaims(throwing), []);
  assert.deepEqual(claimsIn('Ran `npm test`.', []), CMD1, 'a gate with no checks backs nothing');
  for (const item of [null, 7, { cmd: '  ' }, { name: 'test' }, { name: 'test', cmd: 7 }]) {
    assert.deepEqual(claimsIn('Ran `npm test`.', [item]), CMD1, JSON.stringify(item));
  }
  assert.deepEqual(claimsIn('Ran `npm test`.', [null, { name: 'test', cmd: 'npm test' }]), []);
  assert.deepEqual(claimsIn('Ran `npm run test`.', [{ name: 7, cmd: 'node --test' }]), CMD1, 'a name that is not a string counts for nothing');
});

test('unbackedRunClaims: [{ line, kind }] in line order, one per line, after BOM and CRLF (#243 AC2)', () => {
  assert.deepEqual(claimsIn('Ran `node a.js`.\n\nThe tests passed.\n\nRan `node b.js`.', []),
    [{ line: 1, kind: 'command' }, { line: 3, kind: 'tests' }, { line: 5, kind: 'command' }]);
  assert.deepEqual(claimsIn('\uFEFFx\r\n\r\nRan `node a.js` and ran `node b.js`.', []), [{ line: 3, kind: 'command' }]);
  assert.deepEqual(claimsIn('x\ry\n\nRan `node a.js`.', []), [{ line: 3, kind: 'command' }], 'a lone CR does not start a line');
  assert.deepEqual(claimsIn('Nothing ran here.'), []);
});

test('unbackedRunClaims: tokens, spans and sentences (#243 AC3)', () => {
  runClaimRows([
    ['Ran ``node x.js``.', [], CMD1],
    ['Ran `node x.js', [], []],
    ['RAN `node x.js`.', [], CMD1],
    ['(Ran) `node x.js`.', [], CMD1],
    ['It ran! `node x.js` is the entry.', [], []],
    ['It ran? `node x.js` is the entry.', [], []],
  ]);
});

test('unbackedRunClaims: which spans are commands, and which the gate backs (#243 AC4)', () => {
  assert.deepEqual([...RUNNER_WORDS], ['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'python', 'python3', 'pytest', 'go', 'cargo', 'make', 'bash', 'sh', 'dotnet', 'mvn', 'gradle', 'jest', 'vitest']);
  assert.ok(Object.isFrozen(RUNNER_WORDS));
  runClaimRows([
    ['Ran ``.', [], []],
    ['Ran `poetry run x`.', [{ name: 'lint', cmd: 'poetry run lint' }], CMD1],
    ['Ran `git diff`.', RUN_CHECKS, []],
    ['Ran `checkReview`.', [], []],
    ['Ran `factory/lib/core.mts`.', [], []],
    ['Ran `claude plugin validate`.', [], []],
    ['Ran `NPM test`.', [], []],
    ['Ran `npm test`.', [{ name: 'test', cmd: ' npm  test ' }], []],
    ['Ran `npm run test extra`.', RUN_CHECKS, CMD1],
    ['Ran `pnpm test`.', RUN_CHECKS, []],
    ['Ran `pnpm run test`.', RUN_CHECKS, []],
    ['Ran `yarn run test`.', RUN_CHECKS, []],
    ['Ran `npm run lint`.', [{ name: 'lint', cmd: 'eslint .' }], []],
    ['Ran `node factory/bin/checks.mjs`.', [], CMD1],
  ]);
});

test('unbackedRunClaims: a command span makes a claim near a run or outcome verb (#243 AC5)', () => {
  runClaimRows([
    ['Ran `node x.js`.', RUN_CHECKS, CMD1],
    ['I executed the new `node x.js` script.', RUN_CHECKS, CMD1],
    ['Ran it once more `node x.js`.', RUN_CHECKS, CMD1],
    ['`node x.js` now passes.', RUN_CHECKS, CMD1],
    ['`node x.js` was run.', RUN_CHECKS, CMD1],
    ['`node x.js` were run.', RUN_CHECKS, CMD1],
    ['It was run: `node x.js`.', RUN_CHECKS, CMD1],
    ['Reran `node x.js`.', RUN_CHECKS, CMD1],
    ['Re-ran `node x.js`.', RUN_CHECKS, CMD1],
    ['Ran `npm test` and `node x.js`.', RUN_CHECKS, CMD1],
    ['Ran ``node x.js``.', RUN_CHECKS, CMD1],
    ['Run `node x.js` to check.', RUN_CHECKS, []],
    ['Ran it once more today `node x.js`.', RUN_CHECKS, []],
    ['It ran. `node x.js` is the entry point.', RUN_CHECKS, []],
    ['`node x.js` then quickly passes.', RUN_CHECKS, []],
    ['`node x.js` is run.', RUN_CHECKS, []],
  ]);
});

test('unbackedRunClaims: a tests claim needs a test noun and no command span on the line (#243 AC6)', () => {
  runClaimRows([
    ['I ran the full test suite.', [], TESTS1],
    ['The tests passed.', [], TESTS1],
    ['The suite fails on Windows.', [], TESTS1],
    ['The tests were run.', [], TESTS1],
    ['I added a test that fails before the fix.', [], []],
    ['The tests should pass.', [], []],
    ['If the tests fail, the gate stops.', [], []],
    ['The tests passed and `node x.js` passed.', [], CMD1],
    ['The tests passed and `npm test` passed.', [], CMD1],
    ['The tests passed; see `src/a.js`.', [], TESTS1],
    ['The tests passed.', RUN_CHECKS, []],
    ['The tests passed.', [{ name: 'test', cmd: 7 }], TESTS1],
  ]);
});

test('unbackedRunClaims: negators and non-assertive words before the verb, in its sentence (#243 AC7)', () => {
  runClaimRows([
    ['I never ran `node x.js`.', [], []],
    ["I didn't run the tests, and never executed `node x.js`.", [], []],
    ['I didn’t see `node x.js` fail.', [], []],
    ['Not shown: `node x.js` passed.', [], []],
    ['I did not re-run the suite.', [], []],
    ['`node x.js` would fail without the fix.', [], []],
    ['`npm run lint` must pass.', [], []],
    ['If `node x.js` fails, the gate stops.', [], []],
    ['The branch commits `BROKEN`, so `node check.js` would fail.', [], []],
    ['I cannot say `node x.js` passed.', [], []],
    ...['unless', 'whether', 'should', 'will', 'could', 'can', 'may', 'might', 'shall'].map((w): [unknown, unknown, unknown] => [`${w} \`node x.js\` passes.`, [], []]),
    ['I ran `node x.js`, no failures.', [], CMD1],
    ['I never ran `npm audit`. I ran `node x.js`.', [], CMD1],
    ['No change; ran `node x.js`.', [], CMD1],
    ['I ran `node x.js` and it will pass.', [], CMD1],
    ['I went back to the shell and ran `node x.js`.', [], CMD1],
  ]);
});

test('unbackedRunClaims: the gate backs a check it ran, whatever its outcome (#243 AC8)', () => {
  runClaimRows([
    ['Ran `npm test` and it passed.', [{ name: 'test', cmd: 'npm test', pass: false, code: 1, tests: null }], []],
    ['Ran `npm   test`.', RUN_CHECKS, []],
    ['Ran `npm run test`.', RUN_CHECKS, []],
    ['Ran `yarn test`.', RUN_CHECKS, []],
    ['Ran `node factory/bin/checks.mjs --all`.', RUN_CHECKS, []],
    ['Ran `npm run lint`.', RUN_CHECKS, CMD1],
    ['Ran `node --test test/core.test.mjs` and it passes.', RUN_CHECKS, CMD1],
    ['Ran `npm test`.', [], CMD1],
  ]);
});

test('unbackedRunClaims: units, and the fenced output that belongs to one (#243 AC9)', () => {
  runClaimRows([
    ['- AC1: met. Ran `node x.js`.\n  It printed:\n\n```\nok\n```', [], []],
    ['Ran `node x.js`.\n```\nok', [], []],
    ['Ran `node x.js`.\n\n## Next\n\n```\nok\n```', [], [{ line: 1, kind: 'command' }]],
    ['Ran `node x.js`.\n<!-- x -->\n```\nok\n```', [], [{ line: 1, kind: 'command' }]],
    ['Ran `node x.js`.\n\n- x\n```\nok\n```', [], [{ line: 1, kind: 'command' }]],
    ['- Ran `node x.js`.\n- exit code 0', [], [{ line: 1, kind: 'command' }]],
    ['| a | Ran `node x.js` |\n| b | exit code 0 |', [], [{ line: 1, kind: 'command' }]],
    ['| a | Ran `node x.js` |\n```\nok\n```', [], []],
    ['RESULT: x\nRan `node x.js`.\n\n```\nok\n```', [], []],
  ]);
  const indented = '# Review: PASS\n\n## What I checked\nRan `node x.js`.\n    ```\n    ok\n    ```\n';
  assert.deepEqual(claimsIn(indented, [], 'review'), [{ line: 4, kind: 'command' }], 'a review fence opens only at up to three spaces');
  assert.deepEqual(claimsIn(indented, []), [], 'a build-note fence opens at any indentation');
});

test('unbackedRunClaims: the unit\'s own evidence backs every claim in it, decided once per unit (#243 AC10)', () => {
  assert.equal(RUN_EVIDENCE.length, 5);
  assert.ok(Object.isFrozen(RUN_EVIDENCE));
  runClaimRows([
    ['Ran `node x.js`: exit code 0.', [], []],
    ['`node x.js` exited 1.', [], []],
    ['Ran `node x.js`: 12 passed.', [], []],
    ['Ran `node x.js` (tests: 12).', [], []],
    ['Ran `node x.js`, 12 of 12.', [], []],
    ['Ran `node x.js`, 12/12.', [], []],
    ['Ran `node x.js`; it printed `ok`.', [], []],
    ['Ran `node x.js`; it printed "ok".', [], []],
    ['- AC1: ran `node x.js`.\n  Exit code 0.', [], []],
    ['| AC1 | ran `node x.js` | exit code 0 |', [], []],
    ['Ran `node x.js`.\nRan `node y.js`.\nexit code 0', [], []],
    ['Ran `node x.js`.\n\nExit code 0.', [], [{ line: 1, kind: 'command' }]],
    ['Ran `node x.js`.\r\n\r\nExit code 0.', [], [{ line: 1, kind: 'command' }]],
    ['The tests passed: 12 passed.', [], []],
  ]);
});

test('unbackedRunClaims: fenced, commented, heading and RESULT lines are never claims (#243 AC11)', () => {
  runClaimRows([
    ['<!-- Ran `node x.js`. -->', [], []],
    ['<!--\nRan `node x.js`.\n-->', [], []],
    ['<!--\nx\n--> Ran `node x.js`.', [], []],
    ['```\nRan `node x.js`.\n```', [], []],
    ['RESULT: done summary="ran `node x.js`"', [], []],
    ['## Ran `node x.js`', [], []],
    ['Ran `node x.js`. `<!--` is code', [], CMD1],
    ['--> Ran `node x.js`.', [], CMD1],
    ['<!-- a --> b\nRan `node x.js`.', [], [{ line: 2, kind: 'command' }]],
    ['<!-- a\n```\n-->\n```\nRan `node x.js`.', [], []],
  ]);
});

test('unbackedRunClaims: a review is read only in its first What I checked section (#243 AC12)', () => {
  const review = '# Review, round 1: PASS\n\nRan `node a.js`.\n\n## What I checked\nRan `node b.js`.\n\n## Findings\nRan `node c.js`.\n';
  assert.deepEqual(claimsIn(review, [], 'review'), [{ line: 6, kind: 'command' }]);
  assert.deepEqual(claimsIn(review, []), [{ line: 3, kind: 'command' }, { line: 6, kind: 'command' }, { line: 9, kind: 'command' }], 'a build note reads every line');
  assert.deepEqual(claimsIn('## What I checked\nThe gate record shows `npm test` passed with exit code 0. I never ran the suite again.\n', RUN_CHECKS, 'review'), []);
  assert.deepEqual(claimsIn('# Review: PASS\n\nRan `node a.js`.\n', [], 'review'), []);
  assert.deepEqual(claimsIn('## What I checked', [], 'review'), []);
});

test('unbackedRunClaims: every row of the spec\'s Boundary probes table (#243)', () => {
  const lint = [{ name: 'lint', cmd: 'npm run lint' }];
  runClaimRows([
    ['Nothing ran here.', RUN_CHECKS, []],
    ['Ran `npm test` and it passed.\nRan `npm test` and it passed.', RUN_CHECKS, []],
    ['Ran `npm test` and `node extra.js` and it passed.', RUN_CHECKS, CMD1],
    ['`node x.js` would fail without the fix.', [], []],
    ['If `node x.js` fails, the gate stops.', [], []],
    ['Ran `npm run lint` and it passed.', lint, []],
    ['Ran `npm   test` and it passed.', RUN_CHECKS, []],
    ['Ran `npm test`.', [{ name: 'test', cmd: ' npm  test ' }], []],
    ['Ran `npm test` and it passed.', [{ name: 'test', cmd: 'node --test' }], []],
    ['Ran `npm run test extra`.', RUN_CHECKS, CMD1],
    ['Ran `node factory/bin/checks.mjs` and it passed.', RUN_CHECKS, []],
    ['Ran `NPM test`.', [], []],
    ['Ran ``node x.js``.', [], CMD1],
    ['Ran `node x.js` and it passed.', RUN_CHECKS, CMD1],
    ['Read the diff.', [], []],
    ['Ran `node probe.js`: exit code 0.\nRan `node probe.js`: exit code 0.', [], []],
    ['Ran `node probe.js`: exit code 0.\n\nRan `node other.js`.', [], [{ line: 3, kind: 'command' }]],
    ['Ran `node x.js`.\nRan `node y.js`.\nexit code 0', [], []],
    ['Ran `node x.js`.\r\n\r\nExit code 0.', [], CMD1],
    ['Ran `node x.js`.\n```\nok', [], []],
    ['Ran `node factory/bin/x.mjs --flag`: exit code 1.', [], []],
    ['Ran `node probe.js`: exit code 0.', [], []],
    ['Ran `node probe.js`: exit code 9007199254740991.', [], []],
    ['Read the diff.', RUN_CHECKS, []],
    ['The tests passed.\nThe tests passed.', RUN_CHECKS, []],
    ['The tests passed and `node x.js` passed.', RUN_CHECKS, CMD1],
    ['The tests passed.', [], TESTS1],
    ['The tests passed.', [{ name: 'test', cmd: 7 }], TESTS1],
    ['I never ran `npm audit`.\nI never ran `npm audit`.', RUN_CHECKS, []],
    ['I never ran `npm audit`. I ran `node x.js`.', RUN_CHECKS, CMD1],
    ['No change; ran `node x.js`.', RUN_CHECKS, CMD1],
    ['I never ran `npm audit --production`.', RUN_CHECKS, []],
  ]);
});
