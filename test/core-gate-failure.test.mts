// Tests of the gate failure signature and stall brake, in factory/lib/core/gate/failure.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  DEFAULT_CONFIG,
  decideGateFailure,
  failureSignature,
  renderStall,
} from '../factory/lib/core.mts';
import {
  check,
  sig,
} from './core-shared.mts';
import type { GateFailureDecision } from '../factory/lib/core/gate/index.mts';

test('failureSignature keeps a finding whose blocking is truthy', () => {
  assert.deepEqual(failureSignature({ findings: [{ set: 'main', rule: 'r', blocking: 1 }] }).parts, ['scan main r']);
  assert.deepEqual(failureSignature({ findings: [{ set: 'main', rule: 'r', blocking: 0 }] }).parts, []);
});

test('failureSignature names the new-tests check when it failed the gate, with its files (#695)', () => {
  assert.deepEqual(failureSignature({ newTests: { rule: 'passes-on-base', files: ['test/a.test.js', 'test/b.test.js'] } }).parts, ['new-tests passes-on-base: test/a.test.js test/b.test.js']);
  assert.deepEqual(failureSignature({ newTests: null }).parts, []);
  assert.deepEqual(failureSignature({ newTests: { rule: 3 } }).parts, []);
});

const emptyFp = createHash('sha256').update('').digest('hex').slice(0, 12);

test('failureSignature never throws and gives no signature without a part', () => {
  const none = { signature: '', parts: [] };
  for (const facts of [undefined, null, {}, { dirty: ' M a.txt' }, { checks: 5 }, { findings: 'x', evidence: {}, prProblems: 'p' }, { checks: [null, 1, 'x'], evidence: [null], findings: [7] }]) {
    assert.deepEqual(failureSignature(facts), none, JSON.stringify(facts));
  }
  const nullOut = failureSignature({ checks: [{ set: 'main', cmd: 'x', code: 1, pass: false, out: null }] });
  assert.deepEqual(nullOut.parts, [`check main \`x\` exit 1: output ${emptyFp}`]);
  assert.match(nullOut.signature, /^[0-9a-f]{16}$/);
  assert.equal(nullOut.signature, createHash('sha256').update(nullOut.parts.join('\n')).digest('hex').slice(0, 16));
  assert.deepEqual(failureSignature({ checks: [{ set: 'main', cmd: 5, code: 1, pass: false, out: null }] }), none);
  const [exitPart] = failureSignature({ checks: [{ set: 'main', cmd: 'x', code: null, pass: false, out: 'boom' }] }).parts;
  assert.ok(exitPart !== undefined);
  assert.match(exitPart, /exit \?/);
  const posix = failureSignature({ roots: ['/home/u/repo'], evidence: [{ rule: 'cited-file-missing', message: 'AC2 cites `/home/u/repo/jobs/x/a.md`, which is not a committed file' }] });
  const [posixPart] = posix.parts;
  assert.ok(posixPart !== undefined);
  assert.match(posixPart, /<root>\/jobs\/x\/a\.md/);
  assert.ok(!posix.parts[0]?.includes('/home/u/repo'));
});

test('failureSignature gives one part per fact that made the gate fail', () => {
  const parts = (facts: unknown): string[] => failureSignature(facts).parts;
  assert.deepEqual(parts({ dirty: [' M a.txt', '', '?? b.txt'] }), ['dirty:  M a.txt', 'dirty: ?? b.txt']);
  assert.deepEqual(parts({ noCommits: true }), ['no-commits']);
  assert.deepEqual(parts({ conflict: { base: 'abc', files: ['a.txt', 'b.txt'] } }), ['conflict abc: a.txt', 'conflict abc: b.txt']);
  assert.deepEqual(parts({ conflict: { base: 'abc', files: [] } }), ['conflict abc']);
  assert.deepEqual(parts({ prProblems: ['pr.md is missing'] }), ['pr: pr.md is missing']);
  assert.deepEqual(parts({ evidence: [{ rule: 'no-evidence', message: 'AC1 has none' }] }), ['evidence no-evidence: AC1 has none']);
  const findings = [{ set: 'main', rule: 'debug', file: 'a.js', line: 3, blocking: true }, { set: 'job', rule: 'secret', blocking: true }, { set: 'main', rule: 'todo', file: 'b.js', blocking: false }];
  assert.deepEqual(parts({ findings }), ['scan job secret', 'scan main debug a.js']);
  assert.deepEqual(parts({ jobConfigError: 'bad json' }), ['job-config: bad json']);
  assert.deepEqual(parts({ jobConfigError: '' }), []);
  assert.deepEqual(parts({ checks: [check('x', { pass: true }), check('', { cmd: 'lint', ms: 9, name: 'lint' })] }), [`check main \`lint\` exit 1: output ${emptyFp}`]);
});

test('failureSignature fingerprints other output without positions, roots, timings, ids, colour or order', () => {
  const lint = (root: string, [p1, p2, p3]: [string, string, string], { time = '2026-01-02T03:04:05Z', took = '12ms', id = 'a1b2c3d4e5', eol = '\n', drop = false }: { time?: string; took?: string; id?: string; eol?: string; drop?: boolean } = {}): string => [
    `${root}/src/x.js:${p1}`, '  3:5  error  Unexpected var  no-var', `${root}/src/y.js:${p2}`, '  10:1  error  Missing semicolon  semi',
    ...(drop ? [] : [`${root}/src/z.js:${p3}`, '  1:1  error  Unused x  no-unused-vars']), `finished at ${time} in ${took} (commit ${id})`,
  ].join(eol);
  const run1 = { roots: ['C:\\work\\a'], checks: [check(lint('C:/work/a', ['3:5', '10:1', '1:1']), { cmd: 'npx eslint .' })] };
  const reordered = lint('c:/WORK/b', ['4:6', '11:2', '2:2'], { time: '2026-02-03 04:05:06', took: '1.5 s', id: 'ffee0011aa', eol: '\r\n' })
    .split('\r\n').map((l) => l.replace(/^ {2}\d+:\d+/, '  7:9')).reverse().map((l, i) => (i === 0 ? `\x1b[31m${l}\x1b[0m` : l)).join('\r\n');
  const run2 = { roots: ['C:/work/b'], checks: [check(reordered, { cmd: 'npx eslint .' })] };
  assert.equal(sig(run1), sig(run2), 'same lint errors');
  assert.notEqual(sig(run1), sig({ ...run1, checks: [check(lint('C:/work/a', ['3:5', '10:1', '1:1'], { drop: true }), { cmd: 'npx eslint .' })] }), 'one error fixed');
  assert.notEqual(sig({ checks: [check('3 problems')] }), sig({ checks: [check('2 problems')] }), 'count changed');
  const base = sig({ checks: [check('boom')] });
  for (const over of [{ cmd: 'npm run lint' }, { code: 2 }, { set: 'job' }]) assert.notEqual(sig({ checks: [check('boom', over)] }), base, JSON.stringify(over));
  const e302 = ['x.py:3:1: E302 expected 2 blank lines', 'x.py:9:1: E302 expected 2 blank lines'];
  assert.notEqual(sig({ checks: [check(e302.join('\n'))] }), sig({ checks: [check(e302[0])] }), 'two identical messages differ from one');
  assert.equal(sig({ checks: [check(e302.join('\n'))] }), sig({ checks: [check([...e302].reverse().join('\n'))] }), 'order');
  assert.notEqual(sig({ checks: [check('expected 1048576 bytes, got 1048577')] }), sig({ checks: [check('expected 1048576 bytes, got 1048578')] }), 'other numbers kept');
});

test('failureSignature reads findings by rule and file, and a conflict by base and files', () => {
  const finding = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ set: 'main', rule: 'debug', file: 'a.js', line: 3, blocking: true, ...over });
  const one = sig({ findings: [finding()] });
  assert.equal(sig({ findings: [finding({ line: 40 })] }), one);
  assert.notEqual(sig({ findings: [finding({ file: 'b.js' })] }), one);
  assert.notEqual(sig({ findings: [finding({ rule: 'todo' })] }), one);
  assert.equal(sig({ findings: [finding(), finding({ rule: 'todo', blocking: false })] }), one);
  assert.notEqual(sig({ findings: [finding(), finding({ line: 9 })] }), one);
  const conflict = (base: string): string => sig({ conflict: { base, files: ['a.txt'] } });
  assert.equal(conflict('abc'), conflict('abc'));
  assert.notEqual(conflict('abc'), conflict('def'));
});

test('decideGateFailure stops a repeat of the last failure, then the cap, else retries', () => {
  const d = (failures: number, previous: unknown, signature: unknown): GateFailureDecision => decideGateFailure({ failures, previous, signature }, DEFAULT_CONFIG);
  const retry = { next: 'build', rule: 'retry' };
  const stall = { next: 'human', rule: 'stall' };
  assert.deepEqual(d(1, [], 'a'), retry);
  assert.deepEqual(d(2, ['a', 'b'], 'b'), stall);
  assert.deepEqual(d(2, ['b', 'a'], 'b'), retry);
  assert.deepEqual(d(2, [''], ''), retry);
  assert.deepEqual(d(1, undefined, 'b'), retry);
  assert.deepEqual(d(1, 'b', 'b'), retry);
  assert.deepEqual(d(5, ['a'], 'b'), retry);
  assert.deepEqual(d(6, ['a'], 'b'), { next: 'human', rule: 'cap' });
  assert.deepEqual(d(6, ['b'], 'b'), stall);
});

test('renderStall names the first three parts of the failure', () => {
  const fp = `check main \`node check.js\` exit 1: output ${'a'.repeat(12)}`;
  assert.equal(renderStall([fp], 'gate-1.md'), 'The gate failed the same way twice in a row, so the build is not converging: check main `node check.js` exit 1, same output. See gate-1.md.');
  assert.equal(renderStall(['a', 'b', 'c', 'd', 'e'], 'gate-2.md'), 'The gate failed the same way twice in a row, so the build is not converging: a; b; c; and 2 more. See gate-2.md.');
  const cmd = 'x'.repeat(250);
  const long = `check main \`${cmd}\` exit 1, same output`;
  const reason = renderStall([`check main \`${cmd}\` exit 1: output ${'b'.repeat(12)}`], 'gate-1.md');
  const summary = reason.slice('The gate failed the same way twice in a row, so the build is not converging: '.length, -'. See gate-1.md.'.length);
  assert.equal(summary, `${long.slice(0, 199)}…`);
  assert.equal(summary.length, 200);
});

test('failureSignature adds one part per attribution sha (#105 AC9)', () => {
  assert.deepEqual(failureSignature({ attribution: ['abc'] }).parts, ['attribution abc']);
  assert.deepEqual(failureSignature({ attribution: ['abc', 5, 'def'] }).parts, ['attribution abc', 'attribution def']);
  assert.deepEqual(failureSignature({ attribution: 'abc' }).parts, []);
  assert.equal(failureSignature({ attribution: ['b', 'a'] }).signature, failureSignature({ attribution: ['a', 'b'] }).signature);
  assert.notEqual(failureSignature({ attribution: ['a'] }).signature, failureSignature({ attribution: ['b'] }).signature);
});
