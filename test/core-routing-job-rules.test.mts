// Tests of a job's own gate rules and replaced checks, in factory/lib/core/routing/job-rules.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { RuleSet } from '../factory/lib/core/routing/index.mts';
import { untyped } from './untyped.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import type { Finding, ScanResult } from '../factory/lib/core/gate/index.mts';
import {
  combineRuleSets,
  decideReplacement,
  isBlocking,
  jobOnlyFindings,
  jobRules,
  renderFindings,
  scanDiff,
  skippedCheckRows,
  slopFinding,
} from '../factory/lib/core.mts';
import { CLASS_SHAPE, HOSTILE_TAILS } from './hostile-inputs.mts';
import {
  HEX,
  RED,
  cfg,
  diffOf,
  flagDetail,
  sized,
  swapped,
  withRules,
} from './core-shared.mts';

/** Is `x` a scan result with its findings? */
const isScan = (x: unknown): x is ScanResult => isPlain(x) && Array.isArray(x.findings);
/** `x`, checked to be a scan result. */
const scanOf = (x: unknown): ScanResult => {
  assert.ok(isScan(x), 'a scan result');
  return x;
};
/** How jobRules' probes of job 22 scan: main's rules, the changed line and its path. */
interface JobFailsOpts {
  main?: unknown;
  line?: string;
  path?: string;
}

test('jobRules: the Boundary probes rows S5 and S6, and combineRuleSets: S8 (#32)', () => {
  const MAIN = [{ name: 'test', cmd: 'node --test test/' }];
  const rules = (raw: unknown, mainChecks: unknown = MAIN) => {
    const r = jobRules(cfg, raw, mainChecks);
    return r.error ? `error ${r.error.split(' ')[0]}` : `checks ${r.checks.map((c) => c.cmd).join('+') || '-'} slop ${r.slop ? r.slop.maxDiffLines : '-'}`;
  };
  const check = (over: object = {}) => ({ checks: [{ name: 'lint', cmd: 'node lint.js', ...over }] });
  const probes: [string, unknown, string, unknown?][] = [
    ['cname any, cmd any', check(), 'checks node lint.js slop -'], ['S5 missing', { label: 'x' }, 'checks - slop -'], ['S5 twice', { checks: [check().checks[0], check().checks[0]] }, 'checks node lint.js slop -'], ['S5 stray', check({ timeout: 5 }), 'error checks[0]'],
    ['cmd same as main', check({ name: 'test', cmd: 'node --test test/' }), 'checks - slop -'], ['cmd trailing space', check({ cmd: 'node --test test/ ' }), 'checks node --test test/  slop -'], ['cmd blank', check({ cmd: ' ' }), 'error checks[0].cmd'], ['cmd number', check({ cmd: 1 }), 'error checks[0].cmd'],
    ['cname blank', check({ name: '' }), 'error checks[0].name'], ['cmd checks object', { checks: {} }, 'error checks'], ['cname whole file array', [], 'error the'], ['cname no branch file', null, 'checks - slop -'],
    ['cname empty checks', { checks: [] }, 'checks - slop -'], ['cname constructor', check({ name: 'constructor', cmd: 'node c.js' }), 'checks node c.js slop -'], ['cmd detected main', check({ name: 't', cmd: 'npm run test' }), 'checks - slop -', [{ name: 'test', cmd: 'npm run test' }]], ['main checks unreadable', check(), 'checks node lint.js slop -', 'nope'],
    ['max_diff=0', { slop: { maxDiffLines: 0 } }, 'checks - slop 0'], ['max_diff=max', { slop: { maxDiffLines: Number.MAX_SAFE_INTEGER } }, `checks - slop ${Number.MAX_SAFE_INTEGER}`], ['max_diff=max+1', { slop: { maxDiffLines: 9007199254740992 } }, 'error slop.maxDiffLines'], ['max_diff fraction', { slop: { maxDiffLines: 800.5 } }, 'error slop.maxDiffLines'],
    ['max_diff negative', { slop: { maxDiffLines: -1 } }, 'error slop.maxDiffLines'], ['max_diff text', { slop: { maxDiffLines: '800' } }, 'error slop.maxDiffLines'], ['S6 missing', { checks: [] }, 'checks - slop -'], ['S6 twice', JSON.parse('{"slop":{"maxDiffLines":100,"maxDiffLines":900}}'), 'checks - slop 900'],
    ['S6 stray', { slop: { maxDiffLine: 100 } }, 'error slop.maxDiffLine'], ['max_diff same as main', { slop: cfg.slop }, 'checks - slop -'], ['max_diff mode off', { slop: { mode: 'off' } }, 'error slop.mode'], ['max_diff ignorePaths string', { slop: { ignorePaths: '**' } }, 'error slop.ignorePaths'],
  ];
  for (const [probe, raw, want, mainChecks] of probes) assert.equal(rules(raw, mainChecks), want, probe);
  assert.deepEqual(jobRules(cfg, { slop: { maxDiffLines: 5 } }, MAIN).slop, { ...cfg.slop, maxDiffLines: 5 }, 'over main, keeping its ignorePaths');
  const set = (over: RuleSet = {}): RuleSet => ({ scanBlocking: false, checksPass: true, error: null, ...over });
  const setRows: [string, { main?: RuleSet; job?: RuleSet }, ('main' | 'job')[]][] = [
    ['main_set any, job_set any', { main: set(), job: set() }, []], ['S8 missing', { main: set() }, []], ['S8 twice', { main: set({ scanBlocking: true }), job: set() }, ['main']], ['S8 stray', { main: set(), job: set({ error: 'checks[0]' }) }, ['job']],
    ['main_set fail', { main: set({ checksPass: false }), job: set() }, ['main']], ['job_set fail', { main: set(), job: set({ checksPass: false }) }, ['job']], ['main_set error', { main: set({ error: 'x' }), job: set() }, ['main']], ['main_set fail both', { main: set({ checksPass: false }), job: set({ scanBlocking: true }) }, ['main', 'job']],
  ];
  for (const [probe, sets, failed] of setRows) assert.deepEqual(combineRuleSets(sets), { pass: !failed.length, failed }, probe);
});

test('jobRules: the Boundary probes rows for baselineMs (#390)', () => {
  const MAIN = [{ name: 'test', cmd: 'npm test' }];
  const rules = (raw: string) => {
    const r = jobRules(cfg, JSON.parse(raw), MAIN);
    if (r.error) return `error ${r.error}`;
    const base = r.checks.map((c) => (Object.hasOwn(c, 'baselineMs') ? c.baselineMs : '-')).join('+') || '-';
    return `checks ${r.checks.map((c) => c.cmd).join('+') || '-'} base ${base}`;
  };
  const KEYS = 'error checks[0] must have the keys name and cmd, and may have baselineMs, results and fast';
  const BAD = (i: number) => `error checks[${i}].baselineMs must be a whole number of milliseconds above 0`;
  for (const [probe, raw, want] of [
    ['cname any, cmd any', '{"checks":[{"name":"lint","cmd":"node lint.js"}]}', 'checks node lint.js base -'],
    ['S1 missing', '{"checks":[]}', 'checks - base -'],
    ['S1 twice', '{"checks":[{"name":"lint","cmd":"node lint.js"},{"name":"lint","cmd":"node lint.js"}]}', 'checks node lint.js base -'],
    ['S1 stray', '{"checks":[{"name":"lint","cmd":"node lint.js","timeout":5}]}', KEYS],
    ['S2 missing', '{"checks":[{"name":"own","cmd":"node own.js"}]}', 'checks node own.js base -'],
    ['S2 twice', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":1000,"baselineMs":2000}]}', 'checks node lint.js base 2000'],
    ['S2 stray', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":1000,"timeout":5}]}', KEYS],
    ['bname any, bcmd any, base any', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":600000}]}', 'checks node lint.js base 600000'],
    ['base=0', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":0}]}', BAD(0)],
    ['base=max', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":9007199254740991}]}', 'checks node lint.js base 9007199254740991'],
    ['base=max+1', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":9007199254740992}]}', BAD(0)],
    ['base negative', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":-1}]}', BAD(0)],
    ['base fraction', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":1.5}]}', BAD(0)],
    ['base text', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":"600000"}]}', BAD(0)],
    ['base null', '{"checks":[{"name":"lint","cmd":"node lint.js","baselineMs":null}]}', BAD(0)],
    ['cname blank with bad base', '{"checks":[{"name":" ","cmd":"node lint.js","baselineMs":0}]}', 'error checks[0].name must be a non-blank string'],
    ['cmd same as main with base', '{"checks":[{"name":"test","cmd":"npm test","baselineMs":1}]}', 'checks - base -'],
    ['cmd same as main bad base', '{"checks":[{"name":"test","cmd":"npm test","baselineMs":0}]}', BAD(0)],
    ['cmd replacing with base', '{"checks":[{"name":"test","cmd":"node --test test/","baselineMs":1000}]}', 'checks node --test test/ base 1000'],
    ['cmd second entry bad base', '{"checks":[{"name":"lint","cmd":"node lint.js"},{"name":"own","cmd":"node own.js","baselineMs":0}]}', BAD(1)],
  ] satisfies [string, string, string][]) assert.equal(rules(raw), want, probe);
  assert.deepEqual(jobRules(cfg, { checks: [{ name: 'test', cmd: 'node --test test/', baselineMs: 1000 }] }, MAIN).checks,
    [{ name: 'test', cmd: 'node --test test/', baselineMs: 1000, replaces: { name: 'test', cmd: 'npm test' } }], 'a replacement keeps its baseline');
  assert.deepEqual(jobRules(cfg, { checks: [{ name: 'own', cmd: 'node own.js' }] }, MAIN).checks, [{ name: 'own', cmd: 'node own.js' }], 'no baselineMs key without one');
  // Main's own entry, as every branch carries it in its copy of the file, is main's to govern: its value is not checked here.
  for (const baselineMs of [0, null, 1.5]) {
    const main = [{ name: 'test', cmd: 'npm test', baselineMs }];
    assert.deepEqual(jobRules(cfg, { checks: main }, main), { checks: [], slop: null, error: null }, String(baselineMs));
    const changed = jobRules(cfg, { checks: [{ name: 'test', cmd: 'npm test', baselineMs: -1 }] }, main).error;
    assert.ok(changed !== null);
    assert.match(changed, /^checks\[0\]\.baselineMs /, 'a changed value is the branch\'s own');
  }
});

// The Boundary probes of job 226: which branch check jobRules marks as a replacement, then decideReplacement's rule.
const SWAP_MAIN = [{ name: 'test', cmd: 'node --test test/' }];
const SWAP_BRANCH = { checks: [{ name: 'test', cmd: 'npm test' }] };
/** One row of job 226's probes: main's checks, the branch file, the command's output or result, or a direct decideReplacement input. */
interface SwapRow {
  main?: unknown;
  branch?: unknown;
  out?: string;
  result?: unknown;
  direct?: unknown;
}
/** One row of job 226's probes: main's checks, the branch file, the command's output or result, or a direct decideReplacement input. */
interface SwapRow {
  main?: unknown;
  branch?: unknown;
  out?: string;
  result?: unknown;
  direct?: unknown;
}
const SWAP_LINES = ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', 'ℹ cancelled 0', 'ℹ skipped 0'];
const swapOut = (...lines: string[]) => lines.join('\n');

test('decideReplacement and jobRules replaces: the Boundary probes rows of job 226 hold', () => {
  const ESC = String.fromCharCode(27);
  const [NBSP, BOM, CYRILLIC_IE] = [0xa0, 0xfeff, 0x435].map((n) => String.fromCharCode(n));
  const MAX = '9007199254740991';
  const proven = 'replaced-proven';
  const unproven = 'replacement-unproven';
  const failed = 'replaced-failed';
  // Each row: [probe, { main, branch, out, result, direct }, marked branch cmd or null, rule or null].
  const rows: [string, SwapRow, string | null, string | null][] = [
    ['main_name any, main_cmd any, job_name any, job_cmd any', {}, 'npm test', proven],
    ['S1 missing', { main: [] }, null, null],
    ['S1 twice', { main: [...SWAP_MAIN, { name: 'test', cmd: 'node --test other/' }] }, null, null],
    ['S1 stray', { main: [{ name: 'test', cmd: 'node --test test/', timeout: 5 }] }, 'npm test', proven],
    ['main_name not a string', { main: [{ name: ['test'], cmd: 'node --test test/' }] }, null, null],
    ['main_name null entry', { main: [null, ...SWAP_MAIN] }, 'npm test', proven],
    ['main_name prototype key on both sides', { main: [{ name: '__proto__', cmd: 'x' }], branch: JSON.parse('{"checks":[{"name":"__proto__","cmd":"npm test"}]}') }, 'npm test', proven],
    ['main_cmd detected', { main: [{ name: 'test', cmd: 'npm run test' }], branch: swapped('node --test test/') }, 'node --test test/', proven],
    ['main_cmd unreadable with a failed result', { direct: { main: null, job: { name: 'test', cmd: 'npm test' }, result: { pass: false, code: 1 } } }, null, unproven],
    ['S2 missing', { branch: {} }, null, null],
    ['S2 twice', { branch: { checks: [{ name: 'test', cmd: 'npm test' }, { name: 'test', cmd: 'npm run test:all' }] } }, null, null],
    ['S2 stray', { branch: { checks: [{ name: 'test', cmd: 'npm test', replaces: 'test' }] } }, null, null],
    ['job_cmd same as main', { branch: swapped('node --test test/') }, null, null],
    ['job_cmd keeps main\'s command too', { branch: { checks: [{ name: 'test', cmd: 'npm test' }, { name: 'other', cmd: 'node --test test/' }] } }, null, null],
    ['job_cmd prints nothing', { branch: swapped('node -e 0'), out: '' }, 'node -e 0', unproven],
    ['job_cmd fails', { result: { pass: false, code: 1, out: '' } }, 'npm test', failed],
    ['job_cmd fails at the largest exit code', { result: { pass: false, code: 4294967295 } }, 'npm test', failed],
    ['job_cmd fails with a zero code', { result: { pass: false, code: 0 } }, 'npm test', failed],
    ['job_cmd not a string with a failed result', { direct: { main: SWAP_MAIN[0], job: { name: 'test', cmd: 1 }, result: { pass: false, code: 1 } } }, null, unproven],
    ['job_cmd result unreadable', { result: { pass: 'yes', code: 0, out: swapOut(...SWAP_LINES) } }, 'npm test', unproven],
    ['job_cmd result missing', { result: null }, 'npm test', unproven],
    ['job_cmd out not a string', { result: { pass: true, code: 0, out: 42 } }, 'npm test', unproven],
    ['job_cmd narrowed suite', { branch: swapped('node --test test/one.test.mjs'), out: swapOut('ℹ tests 1', 'ℹ pass 1', 'ℹ fail 0') }, 'node --test test/one.test.mjs', proven],
    ['job_name same as main_name', {}, 'npm test', proven],
    ['job_name differs by one letter', { branch: swapped('npm test', 'tests') }, null, null],
    ['job_name differs by case', { branch: swapped('npm test', 'Test') }, null, null],
    ['job_name look-alike letter', { branch: swapped('npm test', `t${CYRILLIC_IE}st`) }, null, null],
    ['job_name trailing space', { branch: swapped('npm test', 'test ') }, null, null],
  ];
  const summary = (probe: string, lines: string | string[], rule: string): [string, SwapRow, string, string] => [probe, { out: Array.isArray(lines) ? swapOut(...lines) : lines }, 'npm test', rule];
  rows.push(
    summary('S3 missing', ['ℹ pass 3', 'ℹ fail 0'], unproven),
    summary('S3 twice', ['ℹ tests 3', 'ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0'], unproven),
    summary('S3 stray', ['ℹ tests 3 total', 'ℹ pass 3', 'ℹ fail 0'], unproven),
    summary('tests trailing space', ['ℹ tests 3 ', 'ℹ pass 3', 'ℹ fail 0'], unproven),
    summary('tests no-break space', [`ℹ${NBSP}tests 3`, 'ℹ pass 3', 'ℹ fail 0'], unproven),
    summary('tests tap', ['# tests 3', '# pass 3', '# fail 0'], proven),
    summary('tests crlf endings', SWAP_LINES.join('\r\n'), proven),
    summary('tests lone CR endings', SWAP_LINES.join('\r'), unproven),
    summary('tests ansi colours', SWAP_LINES.map((l) => `${ESC}[34m${l}${ESC}[39m`), proven),
    summary('tests byte-order mark first', [`${BOM}ℹ tests 3`, 'ℹ pass 3', 'ℹ fail 0'], proven),
    summary('tests leading zeros', ['ℹ tests 03', 'ℹ pass 3', 'ℹ fail 0'], proven),
    summary('tests npm banner', ['> x@0.1.0 test', '> node scripts/test.mjs', 'ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0'], proven),
    summary('tests two complete blocks', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', 'x', 'ℹ tests 1', 'ℹ pass 1', 'ℹ fail 0'], unproven),
    summary('tests indented', ['  ℹ tests 3', '  ℹ pass 3', '  ℹ fail 0'], unproven),
    summary('tests decimal', ['ℹ tests 3.0', 'ℹ pass 3', 'ℹ fail 0'], unproven),
    summary('tests mixed prefixes', ['ℹ tests 3', '# pass 3', 'ℹ fail 0'], unproven),
    summary('tests=0', ['ℹ tests 0', 'ℹ pass 0', 'ℹ fail 0'], unproven),
    summary('tests=max', [`ℹ tests ${MAX}`, `ℹ pass ${MAX}`, 'ℹ fail 0'], proven),
    summary('tests=max+1', ['ℹ tests 9007199254740992', 'ℹ pass 9007199254740992', 'ℹ fail 0'], unproven),
    summary('S4 missing', ['ℹ tests 3', 'ℹ fail 0'], unproven),
    summary('S4 twice', ['ℹ tests 3', 'ℹ pass 3', 'ℹ pass 3', 'ℹ fail 0'], unproven),
    summary('S4 stray', ['ℹ tests 3', 'ℹ pass 3 ok', 'ℹ fail 0'], unproven),
    summary('passed with todo', ['ℹ tests 2', 'ℹ pass 1', 'ℹ fail 0', 'ℹ todo 1'], proven),
    summary('passed=0', ['ℹ tests 1', 'ℹ pass 0', 'ℹ fail 0', 'ℹ skipped 1'], unproven),
    summary('S5 missing', ['ℹ tests 3', 'ℹ pass 3'], unproven),
    summary('S5 twice', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', 'ℹ fail 0'], unproven),
    summary('S5 stray', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0 ok'], unproven),
    summary('failed stderr glued to the last line', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0warning: x'], unproven),
    summary('failed=0', SWAP_LINES, proven),
    summary('failed=max', ['ℹ tests 3', 'ℹ pass 3', `ℹ fail ${MAX}`], unproven),
    summary('S6 missing', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0'], proven),
    summary('S6 twice', ['ℹ tests 3', 'ℹ pass 2', 'ℹ fail 0', 'ℹ skipped 1', 'ℹ skipped 1'], unproven),
    summary('S6 stray', ['ℹ tests 3', 'ℹ pass 2', 'ℹ fail 0', 'ℹ skipped 1 x'], unproven),
    summary('skipped=0', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', 'ℹ skipped 0'], proven),
    summary('skipped=max', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', `ℹ skipped ${MAX}`], unproven),
    summary('S7 missing', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', 'ℹ skipped 0'], proven),
    summary('S7 twice', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', 'ℹ cancelled 0', 'ℹ cancelled 0'], unproven),
    summary('S7 stray', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', 'ℹ cancelled 1 x'], proven),
    summary('cancelled=max', ['ℹ tests 3', 'ℹ pass 3', 'ℹ fail 0', `ℹ cancelled ${MAX}`], unproven),
    summary('R1 edge', ['ℹ tests 3', 'ℹ pass 2', 'ℹ fail 0', 'ℹ skipped 1'], proven),
    summary('R1 past', ['ℹ tests 3', 'ℹ pass 2', 'ℹ fail 0', 'ℹ skipped 0'], unproven),
  );
  for (const [probe, row, marked, rule] of rows) {
    if (row.direct) {
      assert.equal(decideReplacement(row.direct).rule, rule, probe);
      continue;
    }
    const checks = jobRules(cfg, row.branch ?? SWAP_BRANCH, row.main ?? SWAP_MAIN).checks.filter((c) => Object.hasOwn(c, 'replaces'));
    assert.deepEqual(checks.map((c) => c.cmd), marked ? [marked] : [], `${probe}: marked`);
    if (!marked) continue;
    const result = Object.hasOwn(row, 'result') ? row.result : { pass: true, code: 0, out: row.out ?? swapOut(...SWAP_LINES) };
    assert.equal(decideReplacement({ main: checks[0]?.replaces, job: checks[0], result }).rule, rule, probe);
  }
});

test('jobRules marks only a replacement, with main\'s name and cmd only (AC1)', () => {
  const [rep] = jobRules(cfg, SWAP_BRANCH, [{ name: 'test', cmd: 'node --test test/', timeout: 5 }]).checks;
  assert.deepEqual(rep, { name: 'test', cmd: 'npm test', replaces: { name: 'test', cmd: 'node --test test/' } });
  const added = jobRules(cfg, { checks: [{ name: 'own', cmd: 'node -e 0' }, { name: 'test', cmd: 'npm test' }] }, [...SWAP_MAIN, 'x']).checks;
  assert.deepEqual(added.map((c) => Object.hasOwn(c, 'replaces')), [false, true]);
  assert.deepEqual(jobRules(cfg, SWAP_BRANCH, 'nope').checks, [{ name: 'test', cmd: 'npm test' }], 'main checks not a list');
  assert.deepEqual(jobRules(cfg, { checks: SWAP_BRANCH.checks, slop: { mode: 'off' } }, SWAP_MAIN).checks, [], 'an error marks nothing');
  assert.deepEqual(jobRules(cfg, { checks: [...SWAP_BRANCH.checks, ...SWAP_BRANCH.checks] }, SWAP_MAIN).checks, [{ name: 'test', cmd: 'npm test' }], 'deduped as today, and not a replacement');
});

test('decideReplacement never throws, and writes the exact reason and line (AC2, AC3)', () => {
  const main = SWAP_MAIN[0];
  const job = SWAP_BRANCH.checks[0];
  for (const input of [null, undefined, [null], {}, 'x', { main, job, result: null }, { main, job, result: { pass: 1 } }, { main, job, result: { pass: true, out: 7 } }]) {
    assert.equal(decideReplacement(input).rule, 'replacement-unproven', JSON.stringify(input));
    assert.equal(decideReplacement(input).skip, false);
  }
  assert.equal(decideReplacement({ main: null, job, result: { pass: false, code: 1 } }).rule, 'replacement-unproven');
  assert.equal(decideReplacement({ main, job: { name: 'test', cmd: 1 }, result: { pass: false, code: 1 } }).rule, 'replacement-unproven');
  const edge = decideReplacement({ main, job, result: { pass: true, code: 0, out: swapOut('ℹ tests 3', 'ℹ pass 2', 'ℹ fail 0', 'ℹ skipped 1') } });
  const provenReason = "this job's config replaced it with `npm test`, which passed a full node --test run (3 run, 2 passed, 1 skipped), so main's check did not run.";
  assert.deepEqual(edge, { skip: true, rule: 'replaced-proven', reason: provenReason, line: `- SKIPPED \`node --test test/\` (main's check "test"): ${provenReason}` });
  const todo = decideReplacement({ main, job, result: { pass: true, code: 0, out: swapOut('ℹ tests 2', 'ℹ pass 1', 'ℹ fail 0', 'ℹ todo 1') } });
  assert.match(todo.reason, /\(2 run, 1 passed, 1 todo\)/);
  const fail = decideReplacement({ main, job: { name: 'test', cmd: 'npm\ntest' }, result: { pass: false, code: 3 } });
  assert.equal(fail.reason, "this job's config replaced it with `npm test`, which failed with exit code 3; the gate fails on that, so main's check did not run.");
  assert.match(decideReplacement({ main, job, result: { pass: false, code: 1.5 } }).reason, /with exit code \?;/);
  assert.equal(decideReplacement({ main: null, job, result: { pass: true, code: 0, out: '' } }).line,
    "- RAN BOTH `?` (main's check \"?\"): this job's config replaced it with `npm test`, which did not show a full passing node --test run, so main's check ran too.");
});

test('skippedCheckRows: one pull request row per skipped check (AC14)', () => {
  assert.deepEqual(skippedCheckRows([{ cmd: 'node --test\ntest/', replacedBy: 'npm test' }, null]), ['| `node --test test/` | skipped: replaced by `npm test` | - |', '| `?` | skipped: replaced by `?` | - |']);
  for (const bad of [undefined, null, {}, 'x']) assert.deepEqual(skippedCheckRows(bad), []);
});

test('jobRules: the Boundary probes rows S1 and S2 for slop.diffCeiling (#232)', () => {
  const MAIN = [{ name: 'test', cmd: 'node --test test/' }];
  const shown = (raw: unknown) => {
    const r = jobRules(cfg, typeof raw === 'string' ? JSON.parse(raw) : raw, MAIN);
    return r.error ?? `slop ${r.slop === null ? '-' : r.slop.diffCeiling}`;
  };
  const bad = 'slop.diffCeiling has a value it cannot take';
  const rows: [string, unknown, string][] = [
    ['S1 missing', { checks: [] }, 'slop -'],
    ['S1 twice', '{"slop":{"diffCeiling":900,"diffCeiling":null}}', 'slop -'],
    ['S1 stray', { slop: { diffCeiling: null, diffceiling: 5 } }, 'slop.diffceiling is not a slop setting'],
    ['S2 missing', { slop: { maxDiffLines: 900 } }, 'slop null'],
    ['S2 twice', '{"slop":{"diffCeiling":900,"diffCeiling":1000}}', 'slop 1000'],
    ['S2 stray', { slop: { diffCeiling: 900, maxDiffLine: 5 } }, 'slop.maxDiffLine is not a slop setting'],
    ['ceiling any', { slop: { diffCeiling: 1600 } }, 'slop 1600'],
    ['ceiling=0', { slop: { diffCeiling: 0 } }, 'slop 0'],
    ['ceiling=max', { slop: { diffCeiling: Number.MAX_SAFE_INTEGER } }, 'slop 9007199254740991'],
    ['ceiling=max+1', { slop: { diffCeiling: 9007199254740992 } }, bad],
    ['ceiling fraction', { slop: { diffCeiling: 1600.5 } }, bad],
    ['ceiling negative', { slop: { diffCeiling: -1 } }, bad],
    ['ceiling text', { slop: { diffCeiling: '1600' } }, bad],
    ['ceiling true', { slop: { diffCeiling: true } }, bad],
    ['ceiling object', { slop: { diffCeiling: {} } }, bad],
    ['ceiling below target', { slop: { maxDiffLines: 900, diffCeiling: 100 } }, 'slop 100'],
    ['ceiling empty text', { slop: { diffCeiling: '' } }, bad],
    ['ceiling negative zero', '{"slop":{"diffCeiling":-0}}', 'slop 0'],
    ['ceiling restates main', { slop: { diffCeiling: null, maxDiffLines: 800 } }, 'slop -'],
    ['beyond: ceiling array', { slop: { diffCeiling: [900] } }, bad],
    ['beyond: ceiling NaN', { slop: { diffCeiling: NaN } }, bad],
    ['beyond: ceiling Infinity', { slop: { diffCeiling: Infinity } }, bad],
    ['beyond: ceiling exponent text', '{"slop":{"diffCeiling":1e3}}', 'slop 1000'],
  ];
  for (const [probe, raw, expected] of rows) assert.equal(shown(raw), expected, probe);
});

test('a branch config that moves the target adds a second size flag (#232)', () => {
  const MAIN = [{ name: 'test', cmd: 'node --test test/' }];
  const diff = sized(900);
  const main = scanDiff(diff, '', cfg);
  const jobSize = (raw: unknown) => {
    const own = jobRules(cfg, raw, MAIN);
    const job = untyped(scanDiff, diff, '', { ...cfg, slop: own.slop });
    assert.ok(isScan(job));
    return { job, only: jobOnlyFindings(main.findings, job.findings).filter((f) => f.rule === 'diff-too-large') };
  };
  assert.deepEqual(main.findings.filter((f) => f.rule === 'diff-too-large').map((f) => [f.severity, f.detail]), [['flag', flagDetail(900)]]);
  const moved = jobSize({ slop: { maxDiffLines: 850 } });
  assert.deepEqual(moved.only.map((f) => [f.severity, f.detail]), [['flag', flagDetail(900, 850, 1700)]]);
  const intro = 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless. Name the rule when you do.';
  assert.deepEqual(renderFindings({ main: main.findings, job: moved.only }), [
    `## Flags for reviewers\n\n${intro}\n\n- \`diff-too-large\`: ${flagDetail(900)}\n- \`diff-too-large\`: ${flagDetail(900, 850, 1700)} (this job's config)`,
  ]);
  const untouched = jobSize({ slop: { testPaths: ['**/*.check.*'] } });
  const sizeOf = (findings: readonly Finding[]) => findings.filter((f) => f.rule === 'diff-too-large');
  assert.deepEqual(sizeOf(untouched.job.findings), sizeOf(main.findings));
  assert.deepEqual(untouched.only, []);
});

test('jobOnlyFindings keeps the job findings main did not report, by whole-finding equality', () => {
  const at = { file: 'a.css', line: 1 };
  const mainFlag = slopFinding({ rule: 'no-hex', ...at, severity: 'flag' }, 'fail');
  const ownBlock = slopFinding({ rule: 'no-hex', ...at }, 'fail');
  assert.deepEqual(jobOnlyFindings([mainFlag], [ownBlock, mainFlag]), [ownBlock]);
  assert.deepEqual(jobOnlyFindings([], [mainFlag, ownBlock]), [mainFlag, ownBlock]);
});

test('jobRules takes any slop.rules list, and the Boundary probes rows of job 22 hold', () => {
  const MAIN = [{ name: 'test', cmd: 'node --test test/' }];
  assert.equal(jobRules(cfg, { slop: { rules: [] } }, MAIN).error, null);
  assert.deepEqual(jobRules(cfg, { slop: { rules: [HEX] } }, MAIN).slop?.rules, [HEX]);
  assert.equal(jobRules(cfg, { slop: { rules: [null, 'x'] } }, MAIN).error, null);
  for (const rules of ['x', {}, null]) assert.equal(jobRules(cfg, { slop: { rules } }, MAIN).error, 'slop.rules has a value it cannot take');
  // Whether the job's rule set fails at the gate, as commands.gate decides it. `raw` is the branch file, or its JSON text.
  const jobFails = (raw: unknown, { main = [], line = RED, path = 'src/ui/button.css' }: JobFailsOpts = {}) => {
    const mainCfg = withRules(main);
    const own = jobRules(mainCfg, typeof raw === 'string' ? JSON.parse(raw) : raw, MAIN);
    const diff = diffOf(path, [line]);
    const scan = scanDiff(diff, '', mainCfg);
    const findings = own.slop ? jobOnlyFindings(scan.findings, scanOf(untyped(scanDiff, diff, '', { ...mainCfg, slop: own.slop })).findings) : [];
    return combineRuleSets({ main: { scanBlocking: false }, job: { scanBlocking: findings.some(isBlocking), checksPass: true, error: own.error } }).failed.includes('job');
  };
  const A = { name: 'no-hex-colour', pattern: '#[0-9a-fA-F]{3,8}\\b', message: 'Use a design token', severity: 'flag' };
  const one = (over: Record<string, unknown> = {}, drop?: string) => { const e: Record<string, unknown> = { ...A, ...over }; if (drop) delete e[drop]; return { slop: { rules: [e] } }; };
  const many = (n: number) => ({ slop: { rules: Array.from({ length: n }, (_, i) => ({ ...A, name: `r-${i}` })) } });
  const both = (second: Record<string, unknown>) => ({ slop: { rules: [A, { ...A, paths: ['src/**/*.css'], ...second }] } });
  const pass: [string, unknown, JobFailsOpts?][] = [
    ['S1 missing', { checks: [] }], ['S1 missing rules', { slop: { maxDiffLines: 900 } }], ['S1 twice', `{"slop":{"rules":[]},"slop":{"rules":[${JSON.stringify(A)}]}}`],
    ['entries=0', { slop: { rules: [] } }, { main: [{ ...A, severity: 'block' }] }], ['entries=max', many(50)], ['S2 missing', { slop: { rules: [] } }],
    ['S2 twice', { slop: { rules: [{ ...A, name: 'no-hex-a' }, { ...A, name: 'no-hex-b' }] } }], ['name any', one()], ['name=max', one({ name: `a${'b'.repeat(63)}` })],
    ['pattern any', one()], ['pattern catastrophic', one({ pattern: '(a+)+$' }), { line: `${'a'.repeat(100_000)}!` }],
    ['pattern nested empty', one({ pattern: '(?:(?:(?:(?:){999}){999}){999}){999}x' })], ['pattern every BMP unit', one({ pattern: CLASS_SHAPE }), { line: HOSTILE_TAILS[7] }],
    ['pattern literal U+FFFF class', one({ pattern: '[^\uffff]y' })], ['pattern range across 0x80', one({ pattern: '[!-é]y' })],
    ['pattern=max', one({ pattern: `[${'a'.repeat(498)}]` })], ['message any', one()], ['severity any', one()],
    ['severity block warn', { slop: { mode: 'warn', rules: [{ ...A, severity: 'block' }] } }], ['S3 missing', one()],
    ['S3 twice', `{"slop":{"rules":[{"name":"n","pattern":"#f","paths":["x/**"],"paths":["src/**/*.css"],"message":"m","severity":"flag"}]}}`],
    ['glob any', one({ paths: ['src/**/*.css'] })], ['glob elsewhere', one({ paths: ['lib/**/*.css'] })], ['glob deep', one({ paths: ['**/**/**/*.css'] }), { path: `${'a/'.repeat(50_000)}x.css` }],
    ['beyond: name constructor', one({ name: 'constructor' })], ['beyond: slashes and flags read as literals', one({ pattern: '/#f/i' })], ['beyond: brace glob', one({ paths: ['src/**/*.{css,scss}'] })],
    ['glob star', one({ paths: ['*'] })], ['name2 any', both({ name: 'no-hex-css' })], ['pattern2 any', both({ name: 'b', pattern: 'color:' })],
    ['message2 any', both({ name: 'b', message: 'x' })], ['severity2 any', both({ name: 'b' })], ['severity2 block outside', both({ name: 'b', severity: 'block', paths: ['lib/**'] })],
  ];
  const hold: [string, unknown, JobFailsOpts?][] = [
    ['S1 stray text', { slop: { rules: 'no-hex-colour' } }], ['S1 stray object', { slop: { rules: { name: 'no-hex-colour' } } }], ['S1 stray null', { slop: { rules: null } }],
    ['S1 stray key', { slop: { rule: [A] } }], ['entries=max+1', many(51)], ['entry any', { slop: { rules: [null] } }], ['entry list', { slop: { rules: [[]] } }],
    ['entry text', { slop: { rules: ['no-hex-colour'] } }], ['S2 twice same name', { slop: { rules: [A, A] } }], ['S2 stray', one({ serverity: 'flag' })], ['S2 stray flags', one({ flags: 'i' })],
    ['S2 stray proto', `{"slop":{"rules":[{"__proto__":{},${JSON.stringify(A).slice(1)}]}}`],
    ...['No-Hex', '9-lives', 'no_hex', 'skipped-test', 'invalid-slop-rule', 'threshold-lowered', '', `a${'b'.repeat(64)}`, 7].map((name): [string, unknown] => [`name ${name}`, one({ name })]),
    ['pattern backreference', one({ pattern: '(a)\\1' })], ['pattern empty match', one({ pattern: 'a*' })], ['pattern steps', one({ pattern: '.{63}y' })],
    ['pattern empty repeat over cap', one({ pattern: '(?:(?:){999}a){999}' })], ['pattern empty alternatives', one({ pattern: '(?:|){999}' })],
    ['pattern star past cap', one({ pattern: '(?:.*){21}y' })], ['pattern=0', one({ pattern: '' })], ['pattern=max+1', one({ pattern: 'a'.repeat(501) })], ['pattern number', one({ pattern: 7 })],
    ['message blank', one({ message: '  ' })], ['message absent', one({}, 'message')], ['severity block', one({ severity: 'block' })],
    ['severity unknown', one({ severity: 'warn' })], ['severity case', one({ severity: 'Block' })], ['severity absent', one({}, 'severity')],
    ['S3 stray', one({ paths: 'src/**/*.css' })], ['S3 empty', one({ paths: [] })], ['glob blank', one({ paths: [' '] })], ['glob number', one({ paths: [7] })],
    ['beyond: lookbehind of two', one({ pattern: '(?<=ab)c' })], ['beyond: unicode escape', one({ pattern: '\\u0023' })], ['beyond: block on a prose path', one({ severity: 'block' }), { path: 'docs/colours.md' }],
    ['glob too long', one({ paths: ['a'.repeat(120)] })], ['name2 duplicate', both({})], ['severity2 block', both({ name: 'b', severity: 'block' })],
  ];
  for (const [probe, raw, opts] of pass) assert.equal(jobFails(raw, opts), false, probe);
  for (const [probe, raw, opts] of hold) assert.equal(jobFails(raw, opts), true, probe);
});

test('jobRules: a branch check may carry fast as true or false, which the gate does not keep; any other value fails (#718)', () => {
  const MAIN = [{ name: 'test', cmd: 'npm test' }];
  assert.deepEqual(jobRules(cfg, { checks: [{ name: 'own', cmd: 'node own.js', fast: true }] }, MAIN), { checks: [{ name: 'own', cmd: 'node own.js' }], slop: null, error: null });
  assert.deepEqual(jobRules(cfg, { checks: [{ name: 'own', cmd: 'node own.js', fast: false }] }, MAIN).checks, [{ name: 'own', cmd: 'node own.js' }]);
  // Main's check marked fast in the branch's copy before main has the mark: the same command, so nothing is added.
  assert.deepEqual(jobRules(cfg, { checks: [{ name: 'test', cmd: 'npm test', fast: true }] }, MAIN), { checks: [], slop: null, error: null });
  for (const fast of ['yes', 1, null]) assert.equal(jobRules(cfg, { checks: [{ name: 'own', cmd: 'node own.js', fast }] }, MAIN).error, 'checks[0].fast must be true or false', String(fast));
});
