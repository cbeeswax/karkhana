// Tests of the check rendering, in factory/lib/core/gate/checks.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECK_OUTPUT_LINES,
  SLOW_FACTOR,
  checkLogNames,
  checkPace,
  headAndTail,
  renderCheck,
  renderCheckOutput,
  renderCheckPace,
} from '../factory/lib/core.mts';
import {
  RUN1,
  RUN3,
  RUN5,
} from './core-shared.mts';
import { untyped } from './untyped.mts';
import type { CheckView } from '../factory/lib/core/gate/index.mts';

test('renderCheck writes one line per check, with counts and failing names', () => {
  const check = (over?: CheckView): string => renderCheck({ cmd: 'node --test test/', pass: true, code: 0, ms: 365000, out: RUN3, ...over });
  assert.equal(check(), '- PASS `node --test test/` (6m 5s). Exit code 0. Tests: 1 run, 1 passed, 0 failed.');
  assert.equal(check({ pass: false, code: 1, ms: 302000, out: RUN1 }), [
    '- FAIL `node --test test/` (5m 2s). Exit code 1. Tests: 9 run, 3 passed, 4 failed, 1 skipped, 1 todo.',
    '  Failing tests:', '  - fails plainly', '  - name with - dash # hash', '  - inner bad', '  - t\\c.test.mjs'].join('\n'));
  assert.equal(check({ pass: false, code: 1, out: RUN5 }), '- FAIL `node --test test/` (6m 5s). Exit code 1. Tests: 3 run, 2 passed, 0 failed, 1 cancelled. The failing test names could not be read; see the output below.');
  assert.equal(check({ out: RUN5 }), '- PASS `node --test test/` (6m 5s). Exit code 0. Tests: 3 run, 2 passed, 0 failed, 1 cancelled. The failing test names could not be read.');
  assert.equal(check({ cmd: 'npm run lint', ms: 3000, out: 'all good' }), '- PASS `npm run lint` (3s). Exit code 0. Test counts unavailable: the output has no node --test summary.');
});

test('renderCheck ignores baselineMs (#390)', () => {
  const result = { cmd: 'npm test', pass: true, code: 0, ms: 5000, out: 'ok' };
  // baselineMs is not a field renderCheck reads, so its type refuses it: the call with it is unchecked.
  assert.equal(untyped(renderCheck, { ...result, baselineMs: 1 }), renderCheck(result));
});

test('checkPace reads a check result against its baselineMs, first rule wins (#390)', () => {
  assert.equal(SLOW_FACTOR, 2);
  const none = { state: 'none', baselineMs: null };
  const invalid = { state: 'invalid', baselineMs: null };
  const at = (state: string): { state: string; baselineMs: number } => ({ state, baselineMs: 600000 });
  for (const [input, want] of [
    [null, none], [[null], none], [undefined, none], [{ ms: 5 }, none], [{ ms: 5, baselineMs: null }, none], [{ ms: 5, baselineMs: undefined }, none],
    [{ ms: 5, baselineMs: 0 }, invalid], [{ ms: 5, baselineMs: -1 }, invalid], [{ ms: 5, baselineMs: 1.5 }, invalid], [{ ms: 5, baselineMs: '600000' }, invalid],
    [{ ms: 5, baselineMs: 9007199254740992 }, invalid], [{ ms: 5, baselineMs: NaN }, invalid], [{ ms: 5, baselineMs: true }, invalid], [{ ms: 99999999, baselineMs: 0 }, invalid],
    [{ ms: 1200001, baselineMs: 600000 }, at('slow')], [{ ms: 1200000, baselineMs: 600000 }, at('within')], [{ ms: 1140000, baselineMs: 600000 }, at('within')],
    [{ ms: 3, baselineMs: 1 }, { state: 'slow', baselineMs: 1 }],
    [{ ms: 9007199254740991, baselineMs: 9007199254740991 }, { state: 'within', baselineMs: 9007199254740991 }],
    [{ baselineMs: 600000 }, at('within')], [{ ms: NaN, baselineMs: 600000 }, at('within')], [{ ms: Infinity, baselineMs: 600000 }, at('within')], [{ ms: '9999999', baselineMs: 600000 }, at('within')],
  ]) assert.deepEqual(checkPace(input), want, JSON.stringify(input) ?? String(input));
});

test('renderCheckPace lists only slow checks and ignored baselines, under ## Check timing (#390)', () => {
  for (const odd of [null, [null], 'x', [], undefined, {}]) assert.equal(renderCheckPace(odd), '', String(odd));
  assert.equal(renderCheckPace([{ cmd: 'npm test', set: 'main', ms: 1140000, baselineMs: 600000 }, { cmd: 'npm test', ms: 5 }]), '');
  assert.equal(renderCheckPace([{ cmd: 'npm test', set: 'main', ms: 1260000, baselineMs: 600000 }]),
    '## Check timing\n\n- `npm test` took 21m 0s, more than twice its baseline of 10m 0s. Not blocking.');
  assert.equal(renderCheckPace([{ cmd: 'node own.js', set: 'job', ms: 5, baselineMs: 0 }]),
    "## Check timing\n\n- `node own.js` (this job's config): baseline ignored, `baselineMs` must be a whole number of milliseconds above 0.");
  assert.equal(renderCheckPace([{ cmd: 'npm\ntest', set: 'main', ms: 3000, baselineMs: 1000 }, null, { cmd: 7, ms: 3000, baselineMs: 1000 }]),
    '## Check timing\n\n- `npm test` took 3s, more than twice its baseline of 1s. Not blocking.');
});

test('renderCheck prints the clean counts form only for a full passing run', () => {
  const summary = (c: Record<string, unknown>): string => Object.entries(c).map(([k, v]) => `# ${k} ${v}`).join('\n');
  const check = (c: Record<string, unknown>): string => renderCheck({ cmd: 'c', pass: true, code: 0, ms: 0, out: summary(c) });
  const notFull = 'The counts do not describe a full passing run.';
  assert.equal(check({ tests: 5, pass: 2, fail: 0, skipped: 1, todo: 2 }), '- PASS `c` (0s). Exit code 0. Tests: 5 run, 2 passed, 0 failed, 1 skipped, 2 todo.');
  assert.equal(check({ tests: 1, pass: 1, fail: 0 }), '- PASS `c` (0s). Exit code 0. Tests: 1 run, 1 passed, 0 failed.', 'node 20 prints no optional counts');
  const hollow = {
    'nothing ran': { tests: 0, pass: 0, fail: 0 },
    'all skipped': { tests: 10, pass: 0, fail: 0, skipped: 10 },
    'all todo': { tests: 2, pass: 0, fail: 0, todo: 2 },
    'nine unaccounted for': { tests: 10, pass: 1, fail: 0 },
    'more passed than ran': { tests: 1, pass: 50, fail: 0 },
    'skips counted twice': { tests: 3, pass: 3, fail: 0, skipped: 1 },
    'one short': { tests: 4, pass: 2, fail: 0, skipped: 1 },
    'beyond exact integers': { tests: '9007199254740993', pass: '9007199254740992', fail: 0 },
  };
  for (const [what, c] of Object.entries(hollow)) {
    const line = check(c);
    assert.ok(line.endsWith(` ${notFull}`), `${what}: ${line}`);
    assert.doesNotMatch(line, /Tests: \d+ run, \d+ passed, 0 failed(, \d+ (skipped|todo))*\.$/, what);
  }
  assert.ok(check({ tests: 3, pass: 2, fail: 0, cancelled: 1 }).endsWith('The failing test names could not be read.'));
});

test('renderCheck caps the names, and no line it writes can pose as a heading or a gate line', () => {
  const tap = (names: string[]): string => `${names.map((n, i) => `not ok ${i + 1} - ${n}`).join('\n')}\n# tests ${names.length}\n# pass 0\n# fail ${names.length}`;
  const many = renderCheck({ cmd: 'c', pass: false, code: 1, ms: 0, out: tap(Array.from({ length: 25 }, (_, i) => `t${i}`)) }).split('\n');
  assert.deepEqual([many.length, many[2], many[21], many[22]], [23, '  - t0', '  - t19', '  - … and 5 more']);
  const [long, exact] = renderCheck({ cmd: 'c', pass: false, code: 1, ms: 0, out: tap(['a'.repeat(250), 'b'.repeat(200)]) }).split('\n').slice(2);
  assert.ok(long !== undefined);
  assert.deepEqual([long.length - 4, long.endsWith('…'), exact], [200, true, `  - ${'b'.repeat(200)}`]);
  const sha = 'a'.repeat(40);
  const hostile = renderCheck({ cmd: 'x\ny\rz', pass: false, code: 1, ms: 0, out: tap(['## Review panel', `Gated commit: ${sha}.`, `a${String.fromCharCode(0x2028)}b`]) });
  assert.match(hostile, /^- FAIL `x y z`/);
  for (const line of hostile.split(/\r\n|[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029]/)) assert.match(line, /^(- |  )/);
});

const numbered = (n: number, prefix: string = 'L'): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

test('headAndTail keeps 40 head and 80 tail lines by default', () => {
  assert.deepEqual(CHECK_OUTPUT_LINES, { head: 40, tail: 80 });
  const short = numbered(120);
  assert.equal(headAndTail(short.join('\r\n')), short.join('\n'));
  assert.equal(headAndTail(`${short.join('\n')}\n\n`), short.join('\n'));
  const long = headAndTail(numbered(1000).join('\n')).split('\n');
  assert.deepEqual(long, [...numbered(40), '… 880 lines left out …', ...numbered(1000).slice(920)]);
  const one = headAndTail(numbered(121).join('\n')).split('\n');
  assert.equal(one[40], '… 1 line left out …');
  assert.ok(!one.includes('L41') && one.includes('L40') && one.includes('L42'));
});

test('headAndTail counts every line it leaves out and never throws', () => {
  for (const size of [{ head: 0, tail: 0 }, { head: 0, tail: 5 }, { head: 5, tail: 0 }, { head: 40, tail: 80 }]) {
    for (let n = 0; n <= 300; n++) {
      const input = numbered(n, 'x');
      const out = headAndTail(input.join('\n'), size);
      const lines = out === '' ? [] : out.split('\n');
      const marker = lines.map((l) => /^… (\d+) lines? left out …$/.exec(l)).find(Boolean);
      const kept = lines.filter((l) => /^x\d+$/.test(l));
      assert.equal(kept.length + (marker ? Number(marker[1]) : 0), n, `n=${n} ${JSON.stringify(size)}`);
      if (marker) for (const l of kept) {
        const i = Number(l.slice(1));
        assert.ok(i <= size.head || i > n - size.tail, `${l} kept for n=${n} ${JSON.stringify(size)}`);
      }
    }
  }
  const text = numbered(10).join('\n');
  for (const bad of [-1, 1.5, NaN, '3']) assert.equal(headAndTail(text, { head: bad, tail: bad }), '… 10 lines left out …');
  assert.equal(headAndTail(null), '');
  assert.equal(headAndTail(undefined), '');
  assert.equal(headAndTail(''), '');
  assert.equal(headAndTail(42), '42');
});

test('checkLogNames gives one unique, safe file name per failed check', () => {
  assert.deepEqual(checkLogNames('gate-2', [{ name: 'go vet', set: 'main' }, { name: 'test', set: 'job' }]), ['gate-2-main-go-vet.log', 'gate-2-job-test.log']);
  const same = ['test', 'test', 'test 2', 'Test'].map((name) => ({ name, set: 'main' }));
  assert.deepEqual(checkLogNames('gate-1', same), ['gate-1-main-test.log', 'gate-1-main-test-2.log', 'gate-1-main-test-2-2.log', 'gate-1-main-test-3.log']);
  assert.deepEqual(checkLogNames('gate-1', [{ name: 'test', set: 'main' }, { name: 'test', set: 'job' }]), ['gate-1-main-test.log', 'gate-1-job-test.log']);

  const safe = /^[a-z0-9]+(-[a-z0-9]+)*\.log$/;
  const unsafe = ['../../etc/passwd', 'a\\b', 'C:\\x', '..', '', '***', 'constructor', '__proto__', 'n'.repeat(200)].map((name) => ({ name, set: 'main' }));
  const odd = [{ set: 'main' }, { name: 7, set: 'main' }, 'not an object', null];
  const names = checkLogNames('base-3', [...unsafe, ...odd]);
  assert.equal(names.length, unsafe.length + odd.length);
  for (const n of names) assert.match(n, safe);
  assert.deepEqual(names.slice(3, 6), ['base-3-main-check.log', 'base-3-main-check-2.log', 'base-3-main-check-3.log']);
  assert.ok((names[8]?.length ?? NaN) - 'base-3-main-.log'.length <= 60);
  for (const bad of [null, undefined, 'x', {}]) assert.deepEqual(checkLogNames('gate-1', bad), []);
});

test('renderCheckOutput shows the trimmed output and names the full log', () => {
  const section = (body: string[], count: string): string => ['### Output of `node --test`', '', '```', ...body, '```', '',
    `Full output, ${count}: \`x.log\`. It is in the job folder, which is not committed: read it, but never copy its path into anything that leaves this machine (build note, pr.md, comments, lessons).`].join('\n');
  assert.equal(renderCheckOutput({ cmd: 'node --test', out: 'a\nb\nc\n' }, 'x.log'), section(['a', 'b', 'c'], '3 lines'));
  assert.equal(renderCheckOutput({ cmd: 'node --test', out: 'a' }, 'x.log'), section(['a'], '1 line'));
  assert.equal(renderCheckOutput({ cmd: 'node --test', out: '' }, 'x.log'), section([''], '0 lines'));
  for (const out of [null, undefined]) assert.equal(renderCheckOutput({ cmd: 'node --test', out }, 'x.log'), section([''], '0 lines'));
  const big = renderCheckOutput({ cmd: 'node --test', out: numbered(1000).join('\n') }, 'x.log');
  assert.ok(big.includes('\n… 880 lines left out …\n') && big.includes('Full output, 1000 lines'));
});
