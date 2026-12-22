// Tests of the routing area (factory/lib/core/routing/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddedSurface, RouteInput, RuleSet, SpecRecord, YieldSkips } from '../factory/lib/core/routing/index.mts';
import { untyped } from './untyped.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Finding, ScanResult } from '../factory/lib/core/gate/index.mts';
import type { Probe } from '../factory/lib/core/spec/index.mts';
import type { Job } from '../factory/lib/core/types.mts';
import {
  BUILTIN_REVIEWERS,
  CUSTOM_REVIEWER_AGENT,
  DEFAULT_CONFIG,
  afterGrill,
  combineRuleSets,
  customGuidelinePath,
  customReviewerName,
  customReviewerPath,
  customReviewerProblems,
  customReviewers,
  decideFastLane,
  decideReplacement,
  decideReroute,
  decideYieldSkips,
  installCommand,
  isBlocking,
  jobOnlyFindings,
  jobRules,
  mergeConfig,
  missingSkills,
  parseGrill,
  renderFindings,
  renderNextStep,
  renderReroute,
  reviewerAgent,
  reviewerYield,
  route,
  scanDiff,
  skippedCheckRows,
  slopFinding,
  specSubstance,
  surfacesFromPaths,
  waivedNote,
  yieldConfigProblems,
} from '../factory/lib/core.mts';
import { CLASS_SHAPE, HOSTILE_TAILS, assertLinear, hostileTails } from './hostile-inputs.mts';
import {
  A,
  AUTO,
  BOM,
  C,
  CR,
  DATA_BACK,
  F,
  FILES51,
  FORMAT_HOLDS,
  FORMAT_PASSES,
  FORMAT_PROBES,
  FULL_STAGES,
  G,
  GAPS,
  GRILL_ROWS,
  HEX,
  LANE,
  LANE_JOB,
  LF,
  LOOP_SPEC,
  MAX,
  MIGRATION,
  NBSP,
  NXCTX,
  P,
  PENDING,
  RED,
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
  TEMPLATE,
  ZWSP,
  addedNames,
  at,
  backFor,
  broken,
  cfg,
  check,
  crlf,
  diffOf,
  edited,
  firstRecord,
  flagDetail,
  formatOf,
  gapMarked,
  grillOn,
  j,
  laneReroute,
  loopGrill,
  marker,
  name,
  names,
  note,
  nxStep,
  ok,
  out,
  probe,
  redesignOf,
  reroute,
  rerouteJob,
  rules,
  sized,
  sonnet,
  spanned,
  specOf,
  surfaceNames,
  swapped,
  throwing,
  under,
  withRules,
  withoutRecord,
  yHistory,
} from './core-shared.mts';

/** Does `x` hold every key of DEFAULT_CONFIG? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** `base` with `over` laid on it by mergeConfig, checked to be a whole config. */
const merged = (base: Config, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};
/** `x`, checked to hold every key of a config. */
const whole = (x: unknown): Config => {
  assert.ok(isConfig(x), 'a whole config');
  return x;
};
/** The record afterGrill's outcome `x` carries, checked to be there. */
const recordOf = (x: unknown): Record<string, unknown> => {
  const r = dig(x, 'record');
  assert.ok(isPlain(r), 'the outcome has a record');
  return r;
};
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

test('routing: reviewers depend on risk and surfaces', () => {
  const names = (j: RouteInput) => route(j, cfg).map((r) => r.name);
  assert.deepEqual(names({ risk: 'low', surfaces: ['docs'] }), ['code', 'qa']);
  assert.deepEqual(names({ risk: 'low', surfaces: ['ui'] }), ['code', 'qa', 'ux', 'ui']);
  assert.deepEqual(names({ risk: 'medium', surfaces: ['logic'] }), ['code', 'qa', 'security']);
  assert.deepEqual(names({ risk: 'low', surfaces: ['auth'] }), ['code', 'qa', 'security']);
  assert.deepEqual(names({ risk: 'low', surfaces: ['pii'] }), ['code', 'qa', 'privacy']);
  assert.deepEqual(names({ risk: 'low', surfaces: ['data'] }), ['code', 'qa', 'security', 'privacy']);
  assert.deepEqual(names({ risk: 'high', surfaces: ['ui'] }), ['code', 'qa', 'security', 'ux', 'ui', 'doubt', 'architecture']);
  assert.equal(route({ risk: 'high', surfaces: [] }, cfg)[0]?.model, 'opus');
  assert.equal(route({ risk: 'low', surfaces: [] }, cfg)[0]?.model, 'sonnet');
});

test('routing: architecture and performance reviewers', () => {
  const names = (j: RouteInput) => route(j, cfg).map((r) => r.name);
  assert.deepEqual(names({ type: 'refactor', risk: 'low', surfaces: ['logic'] }), ['code', 'qa', 'architecture']);
  assert.deepEqual(names({ type: 'feature', risk: 'low', pain: 'high', surfaces: [] }), ['code', 'qa', 'architecture']);
  assert.deepEqual(names({ type: 'feature', risk: 'low', surfaces: ['perf'] }), ['code', 'qa', 'performance']);
  assert.deepEqual(names({ type: 'docs', risk: 'low', surfaces: ['docs'] }), ['code']);
});

test('afterGrill: clear, revise, ask, and the limit on automatic revisions', () => {
  const job = { risk: 'low', pain: 'low', specRound: 1 };
  assert.deepEqual(afterGrill(job, 'clear', cfg), { stage: 'build' });
  assert.deepEqual(afterGrill({ ...job, pain: 'high' }, 'clear', cfg), { stage: 'needs-human', waitingFor: 'plan' });
  assert.deepEqual(afterGrill({ ...job, pain: 'high', planApproved: true }, 'clear', cfg), { stage: 'build' });
  assert.deepEqual(withoutRecord(afterGrill(job, 'revise', cfg)), { stage: 'spec', specRound: 2 });
  assert.equal(afterGrill({ ...job, specRound: 2 }, 'revise', cfg).exhausted, true);
  assert.deepEqual(withoutRecord(afterGrill(job, 'ask', cfg)), { stage: 'needs-human', waitingFor: 'answers' });
});

test('afterGrill holds when a section is missing or repeated, or content sits under a heading it does not read', () => {
  const job = { risk: 'low', pain: 'low', specRound: 1, history: [] };
  const held = (text: string) => afterGrill(job, 'ask', cfg, parseGrill(text)).held;
  const unmarked = '1. **Delete prod data?** - Recommended: yes\n';
  const valid = `# Spec check, round 1: ASK\n\n## Verdict\nv.\n\n## Questions for a human\nNone.\n\n${GAPS.replace('`factory/DESIGN.md`', '`docs/DESIGN.md`')}\n## Claims checked\nc.\n`;
  assert.equal(held(valid), undefined, 'a file in the template shape is still answered');
  assert.deepEqual(held(valid.replace('## Questions for a human\nNone.', `## Questions\n${unmarked}`)), [
    'the spec check file has no "## Questions for a human" section',
    'the spec check file has content the factory does not read under "## Questions"',
  ], 'the approver\'s first reproduction: a misnamed heading over an unmarked question');
  assert.deepEqual(held(`${valid}\n## Open questions\n${unmarked}`), [
    'the spec check file has content the factory does not read under "## Open questions"',
  ], 'the approver\'s second reproduction: an extra section after a valid file');
  assert.deepEqual(held(valid.replace('## Questions for a human\nNone.\n', '')), ['the spec check file has no "## Questions for a human" section'], 'a missing section');
  assert.deepEqual(held(valid.replace('## Claims checked', '## Gaps the spec writer should close\nNone.\n\n## Claims checked')), ['the spec check file has 2 "## Gaps the spec writer should close" sections'], 'a repeated section');
  assert.deepEqual(held(`Should we delete prod data?\n\n${valid}`), ['the spec check file has content the factory does not read before its first heading', 'the spec check file has content the factory does not read under "# Spec check, round 1: ASK"']);
});

test('skills: finds what is missing and builds a safe install command', () => {
  const sources = [{ source: 'a/b', skills: ['one', 'two'] }, { source: 'c/d', skills: ['three'] }];
  assert.deepEqual(missingSkills(sources, ['one', 'three']), [{ source: 'a/b', skills: ['two'] }]);
  assert.deepEqual(missingSkills(sources, ['one', 'two', 'three']), []);
  assert.equal(installCommand('npx -y skills add', 'a/b', ['one', 'two']), 'npx -y skills add a/b --skill one two -a claude-code --copy -y');
  assert.throws(() => installCommand('npx -y skills add', 'a/b; rm -rf .', ['one']), /Unsafe skill source/);
  assert.throws(() => installCommand('npx -y skills add', 'a/b', ['one && evil']), /Unsafe skill name/);
});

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
  const KEYS = 'error checks[0] must have the keys name and cmd, and may have baselineMs and results';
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

test('routing ignores the conflict-only setting', () => {
  assert.deepEqual(cfg.routing.conflictOnly, ['code']);
  assert.deepEqual(route({ risk: 'low', surfaces: [] }, cfg).map((r) => r.name), ['code', 'qa']);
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
  const intro = 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless.';
  assert.deepEqual(renderFindings({ main: main.findings, job: moved.only }), [
    `## Flags for reviewers\n\n${intro}\n\n- \`diff-too-large\`: ${flagDetail(900)}\n- \`diff-too-large\`: ${flagDetail(900, 850, 1700)} (this job's config)`,
  ]);
  const untouched = jobSize({ slop: { testPaths: ['**/*.check.*'] } });
  const sizeOf = (findings: readonly Finding[]) => findings.filter((f) => f.rule === 'diff-too-large');
  assert.deepEqual(sizeOf(untouched.job.findings), sizeOf(main.findings));
  assert.deepEqual(untouched.only, []);
});

test('afterGrill sends a clear with probe problems back to spec, then to a human', () => {
  const j = { risk: 'low', pain: 'low' };
  const one = [{ rule: 'probe-uncovered', message: 'm1' }];
  const human = (held?: string[]) => ({ stage: 'needs-human', waitingFor: 'answers', exhausted: true, ...(held && { held }) });
  const max = (n: number | undefined) => ({ ...cfg, maxSpecRounds: n });
  const again = { stage: 'spec', specRound: 2 };
  const rounds: [string, Job, string, unknown, Probe[] | undefined, object][] = [
    ['S7 missing', { ...j, specRound: 1 }, 'clear', cfg, undefined, { stage: 'build' }],
    ['S7 twice', { ...j, specRound: 1 }, 'clear', cfg, [...one, { rule: 'probe-uncovered', message: 'm2' }], again],
    ['S7 stray', { ...j, specRound: 1 }, 'ask', cfg, one, { stage: 'needs-human', waitingFor: 'answers' }],
    ['revise ignores probes', { ...j, specRound: 2 }, 'revise', cfg, one, human()],
    ['problem empty', j, 'clear', cfg, [], { stage: 'build' }],
    ['round=0', j, 'clear', max(2), one, again],
    ['round=max', { ...j, specRound: 99 }, 'clear', max(2), one, human(['m1'])],
    ['maxrounds=0', { ...j, specRound: 1 }, 'clear', max(0), one, human(['m1'])],
    ['maxrounds=max', { ...j, specRound: 1 }, 'clear', max(99), one, again],
    ['maxrounds unset', { ...j, specRound: 1 }, 'clear', max(undefined), one, human(['m1'])],
    ['R1 edge', { ...j, specRound: 1 }, 'clear', max(2), one, again],
    ['R1 past', { ...j, specRound: 2 }, 'clear', max(2), [...one, { rule: 'probes-twice', message: 'm2' }], human(['m1', 'm2'])],
  ];
  for (const [label, job, result, c, probes, want] of rounds) {
    const got = untyped(afterGrill, job, result, c, null, probes);
    assert.ok(isPlain(got));
    assert.deepEqual(withoutRecord(got), want, label);
  }
});

test('parseGrill skips only a closing RESULT line that is the last non-blank line (#86)', () => {
  // Labels name the rows of job 86's Boundary probes table, or the criterion.
  const F = ['# Spec check, round 2: REVISE', '', '## Verdict', 'One gap.', '', '## Questions for a human', 'None.', '',
    '## Gaps the spec writer should close', '- **Gap:** g.', '  **Answer:** a.', '  **Repeats:** no', '  **Needs a human:** no', '',
    '## Claims checked', 'c.', '', '## Probes beyond the spec', '', '| Probe | Input | Expected |', '|---|---|---|', '| x | y | hold |', ''].join('\n');
  const C = F.slice(0, F.indexOf('\n## Probes beyond the spec'));
  const G = F.slice(0, F.indexOf('\n## Claims checked'));
  const R = 'RESULT: result=revise summary="one gap"';
  const P = 'under "## Probes beyond the spec"';
  const message = (label: string) => `the spec check file has content the factory does not read ${label}`;
  const job = { risk: 'low', pain: 'low', specRound: 2, history: [] };
  const auto = { stage: 'spec', specRound: 3, autoAnswered: true };
  const after = (text: string) => withoutRecord(afterGrill(job, 'revise', DEFAULT_CONFIG, parseGrill(text)));
  const unread = (text: string) => parseGrill(text).unread;
  const last = (line: string) => `${F}\n${line}\n`;
  const crlf = (text: string) => text.replace(/\n/g, '\r\n');
  const ch = String.fromCharCode;
  const [zws, tick] = [ch(0x200b), ch(96)];

  for (const [label, text] of [['AC1 value revise', last(R)], ['AC1 without final newline', `${F}\n${R}`], ['AC2 crlf', crlf(last(R))]] satisfies [string, string][]) {
    const g = parseGrill(text);
    assert.deepEqual([g.unread, g.stray, g.unclaimed, g.unclosedFence], [[], 0, 0, false], label);
    assert.deepEqual(after(text), auto, label);
  }
  assert.deepEqual(unread(`${F}\n${R}\n\n\n   \n\t\n`), [], 'AC3 trailing blank lines');
  for (const value of ['clear', 'ask']) assert.deepEqual(unread(last(R.replace('revise', value))), [], `AC4 value ${value}`);
  assert.deepEqual(after(F), auto, 'S1 missing');

  for (const [label, text] of [
    ['AC5 prose', `${F}\nMore prose.\n`], ['AC5 RESULT not last', `${F}\n${R}\n\nMore prose.\n`],
    ['AC6 trailing space', last(`${R} `)], ['AC6 trailing tab', last(`${R}\t`)], ['AC6 leading space', last(` ${R}`)],
    ['AC6 blocked', last('RESULT: result=blocked summary="x"')], ['AC6 capitalised', last('RESULT: result=Clear summary="x"')],
    ['AC6 empty value', last('RESULT: result= summary="x"')], ['AC6 unquoted', last('RESULT: result=clear summary=x')],
    ['AC6 summary absent', last('RESULT: result=clear')], ['AC6 trailing word', last('RESULT: result=clear summary="x" done')],
    ['AC6 lower case', last('result: result=clear summary="x"')], ['AC6 bold', last('**RESULT:** result=clear summary="x"')],
    ['AC6 list item', last(`- ${R}`)], ['AC6 block quote', last(`> ${R}`)], ['AC6 lone CR', `${F}\n${R}\r`],
    ['AC6 line separator', last(`RESULT: result=clear summary="a${ch(0x2028)}b"`)],
    ['AC7 twice', `${F}\n${R}\n${R}\n`], ['AC7 twice with a blank line', `${F}\n${R}\n\n${R}\n`],
  ] satisfies [string, string][]) assert.deepEqual(unread(text), [P], label);

  const closedFence = parseGrill(`${F}\n\`\`\`\n${R}\n\`\`\`\n`);
  assert.deepEqual([closedFence.unread, closedFence.unclosedFence], [[P], false], 'AC8 closed fence');
  const openFence = parseGrill(`${F}\n\`\`\`\n${R}\n`);
  assert.deepEqual([openFence.unread, openFence.unclosedFence], [[P], true], 'AC8 fence never closed');

  const bold = last('RESULT: result=clear summary="**Needs a human:** yes"');
  assert.deepEqual([unread(bold), parseGrill(bold).stray], [[P], 1], 'AC9 summary needs human label');
  assert.deepEqual(after(bold).held, [message(P), 'the spec check file has 1 "Needs a human:" marker(s) outside the questions and gaps it can read'], 'AC9');

  const why = 'RESULT: result=clear summary="why?"';
  assert.deepEqual(unread(`${C}\n${why}\n`), [], 'AC10 summary question mark under claims checked');
  assert.deepEqual(unread(`${C}\n${why}\nmore\n`), ['under "## Claims checked": "RESULT: result=clear summary="why?""'], 'AC10 not last');

  const gaps = parseGrill(`${G}\n${R}\n`);
  assert.deepEqual([gaps.unread, gaps.unclaimed], [[], 1], 'AC11 (a) file ends in the Gaps section');
  const only = parseGrill(`${R}\n`);
  assert.deepEqual([only.unread, only.sections], [[], { question: 0, gap: 0 }], 'AC11 (b) only line');
  assert.deepEqual(unread(`${R}\n${F}`), ['before its first heading', 'under "# Spec check, round 2: REVISE"'], 'AC11 (c) before the title');
  assert.deepEqual(unread(`${F}\n## Notes\n${R}\n`), ['under "## Notes"'], 'AC11 (d) off-template heading');

  assert.deepEqual(unread(last(ch(0xff32) + ch(0xff25) + R.slice(2))), [], 'AC12 value revise fullwidth');
  assert.deepEqual(unread(last(`RE${zws}${R.slice(2)}`)), [], 'AC12 value revise zero width');

  const job22 = ['# Spec check, round 2: REVISE', '', '## Verdict', 'All three gaps landed. One gap remains.', '', '## Questions for a human', 'None.', '',
    '## Gaps the spec writer should close', '- **Gap:** at `MAX_STEPS = 96` the timing tests have too little headroom.', '  **Answer:** set `MAX_STEPS = 64`.',
    '  **Evidence:** scratchpad `p22s/g5.mjs`.', '  **Repeats:** no', '  **Needs a human:** no', '', '## Claims checked', '- Step sizing landed as answered.', '',
    '## Probes beyond the spec', '| Probe | Input | Expected |', '|---|---|---|', '| one past the cap | pattern `(?:.*){21}y` | hold (pattern needs more than 64 steps) |', '',
    'RESULT: result=revise summary="one gap remains; lower MAX_STEPS to 64"', ''];
  for (const text of [job22.join('\n'), crlf(job22.join('\n'))]) {
    assert.deepEqual([unread(text), after(text)], [[], auto], 'AC13 summary job twenty-two round two');
  }
  const stray22 = [...job22.slice(0, -3), 'Stray prose.', ...job22.slice(-3)].join('\n');
  assert.deepEqual(after(stray22).held, [message(P)], 'AC13 stray prose');

  const plain = 'RESULT: result=ask summary="Needs a human: yes, scope"';
  for (const [label, text] of [
    ['AC19 (a) summary needs human plain', last(plain)], ['AC19 (a) crlf', crlf(last(plain))],
    ['AC19 (b) no colon', last('RESULT: result=ask summary="one item needs a human"')],
    ['AC19 (c) lower case', last('RESULT: result=clear summary="needs a human: yes"')],
    ['AC19 (d) upper case', last('RESULT: result=clear summary="NEEDS A HUMAN"')],
    ['AC19 (e) fullwidth', last(plain.replace('N', ch(0xff2e)))], ['AC19 (f) zero width', last(plain.replace('Needs', `Ne${zws}eds`))],
    ['AC19 (g) no-break space', last(`RESULT: result=ask summary="needs a${ch(0xa0)}human"`)],
  ] satisfies [string, string][]) {
    const g = parseGrill(text);
    assert.deepEqual([g.unread, g.stray, after(text).held], [[P], 0, [message(P)]], label);
  }
  const claimsLabel = 'under "## Claims checked": "RESULT: result=ask summary="Needs a human: yes, scope""';
  assert.deepEqual([unread(`${C}\n${plain}\n`), after(`${C}\n${plain}\n`).held], [[claimsLabel], [message(claimsLabel)]], 'AC19 (h) under claims checked');
  const spanned = `RESULT: result=clear summary="the ${tick}Needs a human:${tick} field is set"`;
  for (const [label, text] of [['AC19 (i) in code span', last(spanned)], ['AC19 (i) under claims checked', `${C}\n${spanned}\n`],
    ['AC19 (j) two spaces', last('RESULT: result=ask summary="needs  a human"')]] satisfies [string, string][]) {
    const g = parseGrill(text);
    assert.deepEqual([g.unread, g.stray, after(text)], [[], 0, auto], label);
  }
});

test('waivedNote: a count on the public issue, the reasons only in the local report and feedback (job 87)', () => {
  for (const w of [[], undefined]) assert.deepEqual(waivedNote(w, 'grill-2.md', 'feedback-1.md'), { comment: '', report: '', feedback: '' });
  const posix = TEMPLATE({ body: '  **Answer:** edit /home/me/repo/src/auth/x.js now.\n  **Repeats:** no\n  **Needs a human:** no\n' });
  const waived = ['gap 1 names a protected path: auth/', 'gap 1 names a protected path: home/me/repo/src/auth/x.js'];
  assert.deepEqual(grillOn(PENDING, posix, null), { ...AUTO, waived });
  const note = waivedNote(waived, 'grill-1.md', 'feedback-1.md');
  assert.equal(note.comment, '\n2 protected-path reason(s) were not held, because a human reviews the plan before the job builds. They are listed in grill-1.md and feedback-1.md.');
  const list = waived.map((h) => `- ${h}`).join('\n');
  assert.equal(note.report, `\nNot held for these, because a human reviews the plan before the job builds:\n${list}`);
  assert.equal(note.feedback, `\n\nThese recommendations name protected paths. The factory did not hold for them, because a human reviews the plan before the job builds:\n${list}\n\nName each change to these paths in the spec's "Decisions that are hard to reverse" table.`);
});

test('grillFormatProblems is never stricter than the hold before the auto-answer (#93, AC5)', () => {
  const job = { id: 'x', specRound: 2 };
  const within = (label: string, text: string, c: unknown, files: readonly string[] | null) => {
    const outcome = untyped(afterGrill, job, 'ask', c, parseGrill(text), [], files);
    assert.ok(isPlain(outcome));
    const holds = outcome.held ?? [];
    assert.ok(Array.isArray(holds));
    const held: unknown[] = holds;
    for (const m of formatOf(text)) assert.ok(held.includes(m), `${label}: ${m} not in ${JSON.stringify(held)}`);
  };
  for (const [label, text] of [...FORMAT_HOLDS, ...FORMAT_PASSES, ...FORMAT_PROBES]) within(label, text, DEFAULT_CONFIG, null);
  for (const [label, text, , files = FILES51, c] of GRILL_ROWS) within(label, text, c ?? DEFAULT_CONFIG, files);
});

// Re-routing at the gate (#56): the diff's paths map to surfaces, and the surfaces and reviewers intake missed are added.
const SURFACE_KEYS = ['deps', 'data', 'auth', 'infra', 'ui', 'docs'];

test('surfacesFromPaths: the default globs map paths to surfaces in SURFACES order', () => {
  assert.deepEqual(Object.keys(cfg.surfacePaths), SURFACE_KEYS);
  assert.ok(Object.values(cfg.surfacePaths).every((g) => Array.isArray(g) && g.length && g.every((x) => typeof x === 'string')));
  assert.equal(cfg.surfacePaths.deps?.length, 23);
  assert.deepEqual(cfg.surfacePaths.data, ['**/migrations/**', '**/migrate/**', '**/*.sql', '**/schema.prisma', '**/db/schema.*']);
  const files = ['README.md', 'src/app.css', 'Dockerfile', '.github/workflows/ci.yml', 'src/auth/session.js', 'db/migrations/0042.sql', 'a/b/package-lock.json', 'package.json', 'src/core.js'];
  assert.deepEqual(surfacesFromPaths(files), [
    { surface: 'ui', paths: ['src/app.css'] },
    { surface: 'data', paths: ['db/migrations/0042.sql'] },
    { surface: 'auth', paths: ['src/auth/session.js'] },
    { surface: 'infra', paths: ['Dockerfile', '.github/workflows/ci.yml'] },
    { surface: 'deps', paths: ['a/b/package-lock.json', 'package.json'] },
    { surface: 'docs', paths: ['README.md'] },
  ]);
  assert.deepEqual(surfacesFromPaths(['src/core.js']), []);
});

test('surfacesFromPaths: case and backslashes are ignored, a path can touch two surfaces', () => {
  assert.deepEqual(surfaceNames(['PACKAGE.JSON']), ['deps']);
  assert.deepEqual(surfaceNames(['src/Auth/Session.js']), ['auth']);
  assert.deepEqual(surfacesFromPaths(['src\\auth\\session.js']), [{ surface: 'auth', paths: ['src\\auth\\session.js'] }]);
  assert.deepEqual(surfaceNames(['src/auth/login.tsx']), ['ui', 'auth']);
});

test('surfacesFromPaths: bad input never throws and adds nothing it should not', () => {
  for (const files of ['package.json', null, undefined, 42, {}]) assert.deepEqual(surfacesFromPaths(files), [], String(files));
  assert.deepEqual(surfacesFromPaths(['', 42, null, 'package.json', 'package.json']), [{ surface: 'deps', paths: ['package.json'] }]);
  const deps = (surfacePaths: unknown) => surfaceNames(['package.json', 'x.js'], { ...cfg, surfacePaths });
  for (const sp of [undefined, null, ['**/package.json'], 'x']) assert.deepEqual(deps(sp), [], JSON.stringify(sp));
  assert.deepEqual(deps({ deps: '**/package.json' }), []);
  assert.deepEqual(deps({ deps: [42, null, '**/package.json'] }), ['deps']);
  assert.deepEqual(deps({ banana: ['**/package.json'] }), []);
  assert.deepEqual(deps(Object.create({ deps: ['**/package.json'] })), []);
  assert.deepEqual(surfaceNames(['x.js'], mergeConfig(cfg, JSON.parse('{"surfacePaths":{"__proto__":{"auth":["**/x.js"]}}}'))), []);
});
const security = (because: string[]) => ({ name: 'security', model: 'sonnet', because });

test('decideReroute: a manifest intake did not flag adds deps and the security reviewer', () => {
  const job = rerouteJob();
  const before = structuredClone(job);
  const d = decideReroute({ job, files: ['package.json'] });
  const { reviewers } = job;
  assert.ok(Array.isArray(reviewers));
  assert.deepEqual(d, {
    surfaces: ['logic', 'deps'],
    reviewers: [...reviewers, { name: 'security', model: route(job).at(0)?.model }],
    stages: ['intake', 'design', 'spec', 'spec check', 'build', 'gate', 'review (code, qa, security)', 'approve'],
    added: { surfaces: [{ name: 'deps', paths: ['package.json'] }], reviewers: [security(['deps'])], leftLane: false },
  });
  assert.deepEqual(job, before, 'the input job is not mutated');
});

test('decideReroute: nothing is added when intake already flagged the surface or the job has the reviewer', () => {
  const three = [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }, { name: 'security', model: 'sonnet' }];
  const flagged = reroute(['package.json'], { surfaces: ['logic', 'deps'], reviewers: three });
  assert.deepEqual([flagged.added, flagged.stages, flagged.surfaces], [{ surfaces: [], reviewers: [], leftLane: false }, null, ['logic', 'deps']]);
  const medium = reroute(['package.json'], { risk: 'medium', reviewers: three });
  assert.deepEqual([medium.added.surfaces.map((s) => s.name), medium.added.reviewers, medium.stages], [['deps'], [], null]);
  const docs = reroute(['README.md']);
  assert.deepEqual([docs.surfaces, docs.added.reviewers, docs.stages], [['logic', 'docs'], [], null]);
});

test('decideReroute: ui brings ux and ui, auth brings security, each with its reason', () => {
  const css = reroute(['src/app.css']);
  assert.deepEqual(css.added.reviewers, [{ name: 'ux', model: 'sonnet', because: ['ui'] }, { name: 'ui', model: 'sonnet', because: ['ui'] }]);
  const login = reroute(['src/auth/login.tsx']);
  assert.deepEqual(login.added.reviewers, [security(['auth']), { name: 'ux', model: 'sonnet', because: ['ui'] }, { name: 'ui', model: 'sonnet', because: ['ui'] }]);
  assert.deepEqual(login.surfaces, ['logic', 'ui', 'auth']);
  assert.deepEqual(reroute(['src/auth/s.js', 'package.json']).added.reviewers, [security(['auth', 'deps'])]);
});

test('decideReroute: the stored review stage is rewritten only when a reviewer is added and the stage exists', () => {
  assert.equal(reroute(['package.json'], { plan: undefined }).stages, null);
  assert.equal(reroute(['package.json'], { plan: { stages: ['build', 'gate'] } }).stages, null);
  const noStages = reroute(['package.json'], { plan: { stages: 'review (code, qa)' } });
  assert.deepEqual([noStages.stages, addedNames(noStages)], [null, ['security']]);
  assert.deepEqual(reroute(['package.json'], { plan: { stages: [42, 'review (code, qa)', 'review (x)'] } }).stages, [42, 'review (code, qa, security)', 'review (x)']);
});

test('decideReroute: never removes, never throws on bad job input', () => {
  const bad = [
    {}, { surfaces: [] }, { surfaces: ['logic', 'logic'] }, { surfaces: 'deps' }, { reviewers: [] }, { reviewers: 'security' },
    { reviewers: [{ name: 'code', model: 'opus' }, { name: 'qa' }, { name: 'code', model: 'sonnet' }] }, { reviewers: [null, { name: 'code' }, { name: 'qa' }] },
  ];
  for (const over of bad) {
    const job = rerouteJob(over);
    const d = decideReroute({ job, files: ['package.json', 'src/app.css'] });
    const surfaces = Array.isArray(job.surfaces) ? job.surfaces : [];
    const reviewers = Array.isArray(job.reviewers) ? job.reviewers : [];
    assert.deepEqual(d.surfaces.slice(0, surfaces.length), surfaces, JSON.stringify(over));
    assert.deepEqual(d.reviewers.slice(0, reviewers.length), reviewers, JSON.stringify(over));
    assert.deepEqual(addedNames(d), ['security', 'ux', 'ui'], JSON.stringify(over));
  }
  assert.deepEqual(decideReroute({}).added, { surfaces: [], reviewers: [], leftLane: false });
  assert.deepEqual(decideReroute().reviewers, []);
});

test('renderReroute: the exact lines of the gate file section', () => {
  assert.equal(renderReroute({ surfaces: [], reviewers: [] }), 'Nothing added: the diff touches no surface this job lacks.');
  assert.equal(renderReroute(undefined), 'Nothing added: the diff touches no surface this job lacks.');
  assert.equal(renderReroute(reroute(['README.md']).added), 'Surface added: docs (README.md).\nNo reviewer added: no reviewer is routed from docs.');
  const css = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => `${x}.css`);
  assert.equal(renderReroute(reroute(['package.json', 'package-lock.json', ...css]).added), [
    'Surface added: ui (a.css, b.css, c.css, d.css, e.css, and 2 more).',
    'Surface added: deps (package.json, package-lock.json).',
    'Reviewer added: security, because of deps.',
    'Reviewer added: ux, because of ui.',
    'Reviewer added: ui, because of ui.',
  ].join('\n'));
  assert.equal(renderReroute(reroute(['src/auth/s.js', 'package.json']).added).split('\n').at(-1), 'Reviewer added: security, because of auth, deps.');
  assert.equal(renderReroute(reroute(['README.md', 'x.rst']).added), 'Surface added: docs (README.md, x.rst).\nNo reviewer added: no reviewer is routed from docs.');
});
const IN_LANE = { lane: true, rule: 'fast-lane' };
const withLane = (fastLane: unknown) => ({ ...DEFAULT_CONFIG, fastLane });

test('decideFastLane: the rules apply in order and the first failing one names the result (AC1)', () => {
  assert.deepEqual(decideFastLane(LANE), IN_LANE);
  for (const input of [{ ...LANE, type: 'docs' }, { ...LANE, surfaces: [] }, { ...LANE, surfaces: ['docs', 'docs'] }, { type: 'chore', risk: 'low' }]) {
    assert.deepEqual(decideFastLane(input), IN_LANE, JSON.stringify(input));
  }
  const cases: [unknown, Parameters<typeof out>[0]][] = [
    [{ ...LANE, type: 'feature' }, 'type'], [{ ...LANE, type: 'DOCS' }, 'type'],
    [{ ...LANE, risk: 'medium' }, 'risk'], [{ ...LANE, risk: 'LOW' }, 'risk'],
    [{ ...LANE, pain: 'high' }, 'pain'], [{ ...LANE, pain: null }, 'pain'],
    [{ ...LANE, surfaces: ['docs', 'deps'] }, 'surface'], [{ ...LANE, surfaces: ['DOCS'] }, 'surface'],
    [{ type: 'chore', pain: 'low', surfaces: ['docs'] }, 'risk'],
    [{ type: 'feature', risk: 'high', pain: 'high', surfaces: ['ui'] }, 'type'],
    [{ risk: 'low' }, 'type'],
  ];
  for (const [input, rule] of cases) assert.deepEqual(decideFastLane(input), out(rule), JSON.stringify(input));
});

test('decideFastLane: never throws, and reads anything it cannot read as out of the lane (AC2)', () => {
  const bad = [null, [null], 'chore', undefined, { ...LANE, surfaces: 'docs' }, { ...LANE, surfaces: [null] }, { ...LANE, surfaces: null },
    { ...LANE, files: null }, { ...LANE, files: 'README.md' }];
  for (const input of bad) assert.deepEqual(decideFastLane(input), out('invalid'), JSON.stringify(input));
  const throwingSurfaces = { ...DEFAULT_CONFIG, get surfacePaths() { throw new Error('boom'); } };
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, throwingSurfaces), out('invalid'));
  assert.deepEqual(decideFastLane(LANE, null), out('off'));
  assert.deepEqual(decideFastLane(LANE, [null]), out('off'));
  const throwingLane = { ...DEFAULT_CONFIG, get fastLane() { throw new Error('boom'); } };
  assert.deepEqual(decideFastLane(LANE, throwingLane), out('invalid'));
});

test('decideFastLane: reads its config, and turns the lane off when it cannot (AC3)', () => {
  assert.deepEqual(DEFAULT_CONFIG.fastLane, {
    types: ['docs', 'chore'],
    paths: ['**/*.md', '**/*.mdx', '**/*.rst', '**/*.adoc'],
    exclude: ['.github/**', '**/.*/**', '**/agents/**', '**/commands/**', '**/skills/**', '**/prompts/**', '**/AGENTS.md', '**/AGENTS.override.md',
      '**/CLAUDE.md', '**/GEMINI.md', '**/SKILL.md', '**/*.agent.md', '**/*prompt.md', '**/*.instructions.md'],
  });
  const lane = DEFAULT_CONFIG.fastLane;
  const offs = [
    withLane(undefined), withLane(false), withLane([]),
    withLane({ ...lane, types: [] }), withLane({ ...lane, types: 'chore' }), withLane({ ...lane, paths: '**/*.md' }), withLane({ ...lane, exclude: null }),
    { ...DEFAULT_CONFIG, approval: { ...DEFAULT_CONFIG.approval, escalatePaths: 'factory/**' } },
  ];
  for (const c of offs) assert.deepEqual(decideFastLane(LANE, c), out('off'), JSON.stringify(c.fastLane));
  assert.deepEqual(decideFastLane(LANE, mergeConfig(DEFAULT_CONFIG, { fastLane: undefined })), IN_LANE);
  const noPaths = withLane({ ...lane, paths: [] });
  assert.deepEqual(decideFastLane(LANE, noPaths), IN_LANE);
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, noPaths), broken('README.md'));
  const docsOnly = merged(DEFAULT_CONFIG, { fastLane: { types: ['docs'] } });
  assert.deepEqual([decideFastLane(LANE, docsOnly), decideFastLane({ ...LANE, type: 'docs' }, docsOnly)], [out('type'), IN_LANE]);
  assert.deepEqual([docsOnly.fastLane.paths, docsOnly.fastLane.exclude], [lane.paths, lane.exclude]);
  assert.deepEqual(decideFastLane(LANE, withLane({ ...lane, types: [42, 'chore'] })), IN_LANE);
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, withLane({ ...lane, paths: [null, '**/*.md'] })), IN_LANE);
});

test('decideFastLane: the path rule, row by row (AC4)', () => {
  const at = (files: unknown, c?: unknown) => decideFastLane({ ...LANE, files }, c);
  assert.deepEqual(at(['src/b.js', 'README.md', 'src/a.js', 'src/b.js', 42, '']), broken('src/b.js', 'src/a.js'));
  assert.deepEqual(at([]), IN_LANE);
  assert.deepEqual(at(['README.md', 'README.md']), IN_LANE);
  for (const p of ['README.md', 'README.MD', 'docs/guide.md', 'a.mdx']) assert.deepEqual(at([p]), IN_LANE, p);
  const bs = String.fromCharCode(92);
  const notTrivial = [
    'notes.txt', 'docs/build.js', 'README.md ',
    'CLAUDE.md', 'CLAUDE.MD', 'x/prompts/a.md', 'x.agent.md', 'skill.md', '.github/x.md', '.CLAUDE/agents/x.md', 'skills/foo/references/x.md',
    'agents/reviewer.md', 'commands/ship.md', 'AGENTS.override.md', '.windsurf/rules/a.md', '.clinerules/a.md', 'system-prompt.md',
    'packages/web/.cursor/rules/a.md', 'apps/api/.claude/rules/x.md', '.junie/guidelines.md', '.changeset/x.md', 'docs/.vitepress/x.md',
    'docs/writing-a-prompt.md', ['.claude', 'agents', 'x.md'].join(bs),
    'factory/DESIGN.md', 'FACTORY/notes.md', 'src/auth/README.md',
    'DESIGN.md', 'Docs/ADR/1.md',
    'templates/a.md', 'components/README.md',
  ];
  for (const p of notTrivial) assert.deepEqual(at([p]), broken(p), p);
  assert.deepEqual(at(['README.md', 'CLAUDE.md', 'README.md']), broken('CLAUDE.md'));
  assert.deepEqual(at(['src/x.js', 'docs/x.md']), broken('src/x.js'));
  assert.deepEqual(at(['CLAUDE.md'], { ...DEFAULT_CONFIG, charter: [] }), broken('CLAUDE.md'));
  const noExclude = mergeConfig(DEFAULT_CONFIG, { fastLane: { exclude: [] } });
  assert.deepEqual(at(['CLAUDE.md'], noExclude), IN_LANE);
  assert.deepEqual(at(['.claude/agents/x.md'], noExclude), broken('.claude/agents/x.md'));
  assert.deepEqual(at(['factory/x.md'], noExclude), broken('factory/x.md'));
  assert.deepEqual(decideFastLane({ ...LANE, risk: 'medium', files: ['src/a.js'] }), out('risk'));
});

test('decideFastLane: grows linearly with a deep path (AC5)', () => {
  const shapes: [string, string][] = [['a/', 'x.js'], ['a/', 'x.md'], ['a/', 'prompts/x'], ['.a/', 'x.md']];
  for (const [segment, tail] of shapes) {
    assertLinear(`decideFastLane on ${segment}...${tail}`, (n) => { const files = [segment.repeat(n) + tail]; return () => decideFastLane({ ...LANE, files }); });
  }
});

test('decideFastLane: boundary probes', () => {
  const pass = [
    [{ ...LANE, surfaces: ['docs', 'docs'] }], [LANE], [{ ...LANE, type: 'docs' }], [{ type: 'chore', risk: 'low', surfaces: ['docs'] }], [{ ...LANE, surfaces: [] }],
    [{ ...LANE, files: [] }], [{ ...LANE, files: ['README.md', 'README.md'] }], [{ ...LANE, files: ['README.md'] }], [{ ...LANE, files: ['README.MD'] }],
    [{ ...LANE, files: ['docs/guide.md'] }], [{ ...LANE, files: [null, ''] }], [{ ...LANE, files: ['CHANGELOG.md', 'docs/session-notes.md'] }],
    [{ ...LANE, files: ['README.md'] }, withLane({ ...DEFAULT_CONFIG.fastLane, exclude: [42] })],
  ];
  for (const [input, c] of pass) assert.deepEqual(decideFastLane(input, c), IN_LANE, JSON.stringify(input));
  const hold = [
    [null, out('invalid')], [{ ...LANE, surfaces: ['docs', 'logic'] }, out('surface')], [{ ...LANE, type: 'feature' }, out('type')],
    [{ ...LANE, type: 'DOCS' }, out('type')], [{ ...LANE, risk: 'medium' }, out('risk')], [{ ...LANE, risk: 'LOW' }, out('risk')],
    [{ ...LANE, pain: 'high' }, out('pain')], [{ ...LANE, surfaces: ['deps'] }, out('surface')], [{ ...LANE, surfaces: 'docs' }, out('invalid')],
    [{ ...LANE, surfaces: ['DOCS'] }, out('surface')], [{ type: 'chore', pain: 'low', surfaces: ['docs'] }, out('risk')],
    [{ ...LANE, surfaces: ['docs', null] }, out('invalid')],
    [{ ...LANE, files: ['README.md', 'src/index.js'] }, broken('src/index.js')],
    [{ ...LANE, files: ['README.md', 'CLAUDE.md', 'README.md'] }, broken('CLAUDE.md')],
  ];
  for (const [input, expected] of hold) assert.deepEqual(decideFastLane(input), expected, JSON.stringify(input));
  const onePath = ['docs/build.js', 'CLAUDE.md', '.claude/agents/x.md', 'factory/DESIGN.md', 'DESIGN.md', 'templates/a.md', 'factory/factory.config.json',
    'skills/foo/references/x.md', 'agents/reviewer.md', 'AGENTS.override.md', 'system-prompt.md', '.CLAUDE/agents/x.md', 'FACTORY/notes.md', 'README.md ',
    'packages/web/.cursor/rules/a.md', 'apps/api/.claude/rules/x.md', '.junie/guidelines.md', 'docs/writing-a-prompt.md', 'docs/AUTH.md', '.github'];
  for (const p of onePath) assert.deepEqual(decideFastLane({ ...LANE, files: [p] }), broken(p), p);
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, withLane({ ...DEFAULT_CONFIG.fastLane, paths: [] })), broken('README.md'));
  assert.deepEqual(decideFastLane({ ...LANE, files: ['CLAUDE.md'] }, { ...DEFAULT_CONFIG, charter: [] }), broken('CLAUDE.md'));
});

test('decideFastLane: probes beyond the spec', () => {
  // A path that only looks like prose, names inherited from Object, a path that climbs out of docs, a ./ prefix, a repeated type.
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md/evil.js'] }), broken('README.md/evil.js'));
  assert.deepEqual(decideFastLane({ ...LANE, type: 'constructor' }), out('type'));
  assert.deepEqual(decideFastLane({ ...LANE, surfaces: ['toString'] }), out('surface'));
  assert.deepEqual(decideFastLane({ ...LANE, files: ['docs/../src/a.js'] }), broken('docs/../src/a.js'));
  assert.deepEqual(decideFastLane({ ...LANE, files: ['./README.md'] }), broken('./README.md'));
  assert.deepEqual(decideFastLane(LANE, withLane({ ...DEFAULT_CONFIG.fastLane, types: ['chore', 'chore'] })), IN_LANE);
});

test('route: a fast-lane job gets only code, on the low-risk model (AC6)', () => {
  const code = [{ name: 'code', model: 'sonnet' }];
  assert.deepEqual(route(LANE, cfg), code);
  assert.deepEqual(route({ ...LANE, type: 'docs' }, cfg), code);
  assert.deepEqual(route(LANE, merged(cfg, { models: { reviewer: { low: 'haiku' } } })), [{ name: 'code', model: 'haiku' }]);
  assert.deepEqual(route(LANE, merged(cfg, { fastLane: { types: [] } })).map((r) => r.name), ['code', 'qa']);
  assert.deepEqual(route({ ...LANE, risk: 'medium' }, cfg).map((r) => r.name), ['code', 'qa', 'security']);
});

test('decideReroute: a manifest takes a lane chore out of the lane and brings back qa (AC8)', () => {
  const job = structuredClone(LANE_JOB);
  const d = decideReroute({ job, files: ['package.json'] }, cfg);
  assert.deepEqual(d, {
    surfaces: ['docs', 'deps', 'logic'],
    reviewers: [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }, { name: 'security', model: 'sonnet' }],
    stages: ['intake', 'spec', 'build', 'gate', 'review (code, qa, security)', 'approve'],
    added: {
      surfaces: [{ name: 'deps', paths: ['package.json'] }, { name: 'logic', paths: ['package.json'] }],
      reviewers: [{ name: 'qa', model: 'sonnet', because: ['deps', 'logic'] }, security(['deps'])],
      leftLane: true,
    },
  });
  assert.deepEqual(job, LANE_JOB, 'the input job is not mutated');
  assert.deepEqual(addedNames(d), ['qa', 'security']);
});

test('decideReroute: a CI workflow takes a lane chore out of the lane (AC9)', () => {
  const d = laneReroute(['.github/workflows/ci.yml']);
  assert.deepEqual(d.surfaces, ['docs', 'infra', 'logic']);
  assert.deepEqual(d.added.surfaces, [{ name: 'infra', paths: ['.github/workflows/ci.yml'] }, { name: 'logic', paths: ['.github/workflows/ci.yml'] }]);
  assert.deepEqual(d.added.reviewers, [{ name: 'qa', model: 'sonnet', because: ['infra', 'logic'] }, security(['infra'])]);
  assert.equal(d.added.leftLane, true);
});

test('decideReroute: behaviour-bearing and non-docs paths take a lane chore out of the lane (AC10)', () => {
  for (const path of ['.claude/agents/x.md', 'CLAUDE.md', 'factory/factory.config.json', 'docs/build.js', 'src/index.js']) {
    assert.deepEqual(laneReroute([path]).added, { surfaces: [{ name: 'logic', paths: [path] }], reviewers: [{ name: 'qa', model: 'sonnet', because: ['logic'] }], leftLane: true }, path);
  }
});

test('decideReroute: a lane job whose diff is trivial stays in the lane (AC11)', () => {
  const stay = { surfaces: [], reviewers: [], leftLane: false };
  const d = laneReroute(['README.md', 'docs/guide.md']);
  assert.deepEqual(d, { surfaces: ['docs'], reviewers: [{ name: 'code', model: 'sonnet' }], stages: null, added: stay });
  assert.deepEqual(laneReroute([]).added, stay);
  assert.deepEqual(laneReroute(['README.md'], { surfaces: [] }).added, { surfaces: [{ name: 'docs', paths: ['README.md'] }], reviewers: [], leftLane: false });
  for (const files of [undefined, null]) assert.deepEqual(laneReroute(files).added, stay, String(files));
});

test('decideReroute: a docs lane job leaves the lane without gaining a reviewer (AC12)', () => {
  const d = laneReroute(['CLAUDE.md'], { type: 'docs' });
  assert.deepEqual([d.surfaces, d.reviewers, d.stages], [['docs', 'logic'], [{ name: 'code', model: 'sonnet' }], null]);
  assert.deepEqual(d.added, { surfaces: [{ name: 'logic', paths: ['CLAUDE.md'] }], reviewers: [], leftLane: true });
});

test('renderReroute: says when the job left the fast lane (AC14)', () => {
  assert.equal(renderReroute(laneReroute(['package.json']).added), [
    'Surface added: deps (package.json).',
    'Surface added: logic (package.json).',
    'The job leaves the fast lane: package.json are not trivial docs.',
    'Reviewer added: qa, because of deps, logic.',
    'Reviewer added: security, because of deps.',
  ].join('\n'));
  assert.equal(renderReroute(laneReroute(['CLAUDE.md'], { type: 'docs' }).added), [
    'Surface added: logic (CLAUDE.md).',
    'The job leaves the fast lane: CLAUDE.md are not trivial docs.',
    'No reviewer added: no reviewer is routed from logic.',
  ].join('\n'));
  assert.equal(renderReroute(laneReroute(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => `${x}.js`)).added), [
    'Surface added: logic (a.js, b.js, c.js, d.js, e.js, and 2 more).',
    'The job leaves the fast lane: a.js, b.js, c.js, d.js, e.js, and 2 more are not trivial docs.',
    'Reviewer added: qa, because of logic.',
  ].join('\n'));
  assert.equal(renderReroute({ surfaces: [{ name: 'logic', paths: ['x.js'] }], reviewers: [], leftLane: false }), 'Surface added: logic (x.js).\nNo reviewer added: no reviewer is routed from logic.');
  assert.equal(renderReroute({ surfaces: [{ name: 'deps', paths: ['p'] }], reviewers: [], leftLane: true }), 'Surface added: deps (p).\nNo reviewer added: no reviewer is routed from deps.');
});

// ---------------------------------------------------------------- the simplification reviewer (#111)

const simplifyAt = (minLines: unknown): Config => merged(cfg, { routing: { simplification: { minLines } } });
const SIMPLIFY = { name: 'simplification', model: 'sonnet', because: ['size'] };
const HAS_SIMPLIFY = [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }, { name: 'simplification', model: 'opus' }];
const SIZE_LINE = (n: number, min: number = 600) => `Reviewer added: simplification, because the diff has ${n} changed lines (at least routing.simplification.minLines, ${min}).`;

test('simplification: the size rule alone adds the reviewer last and records the size (#111 AC2)', () => {
  const job = rerouteJob();
  const before = structuredClone(job);
  assert.deepEqual(decideReroute({ job, files: ['src/a.js'], lines: 600 }, cfg), {
    surfaces: ['logic'],
    reviewers: [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }, { name: 'simplification', model: 'sonnet' }],
    stages: ['intake', 'design', 'spec', 'spec check', 'build', 'gate', 'review (code, qa, simplification)', 'approve'],
    added: { surfaces: [], reviewers: [SIMPLIFY], leftLane: false, size: { lines: 600, minLines: 600 } },
  });
  assert.deepEqual(job, before);
});

test('simplification: a surface reason and the size reason together (#111 AC3)', () => {
  const d = decideReroute({ job: rerouteJob(), files: ['package.json'], lines: 700 }, cfg);
  assert.deepEqual(d.added.surfaces, [{ name: 'deps', paths: ['package.json'] }]);
  assert.deepEqual(d.added.reviewers, [security(['deps']), SIMPLIFY]);
  assert.deepEqual(d.added.size, { lines: 700, minLines: 600 });
  assert.equal(d.stages?.[6], 'review (code, qa, security, simplification)');
  assert.deepEqual(d.reviewers.map((r) => dig(r, 'name')), ['code', 'qa', 'security', 'simplification']);
});

test('simplification: when the rule does not fire the result is what it was before (#111 AC4)', () => {
  const plain = decideReroute({ job: rerouteJob(), files: ['package.json'] }, cfg);
  const under = decideReroute({ job: rerouteJob(), files: ['package.json'], lines: 599 }, cfg);
  assert.deepEqual(under, plain);
  assert.equal(Object.hasOwn(under.added, 'size'), false);
  const none = decideReroute({ job: rerouteJob(), files: ['src/a.js'] }, cfg);
  for (const lines of ['700', [700], 600.5, -1, NaN, Infinity, 700n, 9007199254740992]) {
    assert.deepEqual(decideReroute({ job: rerouteJob(), files: ['src/a.js'], lines }, cfg), none, String(lines));
  }
  for (const over of [{ simplification: null }, { simplification: [600] }, { simplification: { minLines: null } }, { simplification: { minLines: '600' } },
    { simplification: { minLines: -1 } }, { simplification: { minLines: 9007199254740992 } }]) {
    const c = merged(cfg, { routing: over });
    assert.deepEqual(decideReroute({ job: rerouteJob(), files: ['src/a.js'], lines: 700 }, c), decideReroute({ job: rerouteJob(), files: ['src/a.js'] }, c), JSON.stringify(over));
  }
  const nulls = decideReroute({ job: rerouteJob({ reviewers: [null] }), files: ['src/a.js'], lines: 700 }, cfg);
  assert.deepEqual(nulls.added.reviewers, [SIMPLIFY]);
  assert.deepEqual(nulls.added.size, { lines: 700, minLines: 600 });
  const cased = decideReroute({ job: rerouteJob({ reviewers: [{ name: 'Simplification', model: 'sonnet' }] }), files: ['src/a.js'], lines: 700 }, cfg);
  assert.deepEqual(addedNames(cased), ['simplification']);
});

test('simplification: a job still in the fast lane never gets it, one leaving the lane does (#111 AC5)', () => {
  assert.deepEqual(decideReroute({ job: LANE_JOB, files: ['README.md'], lines: 700 }, cfg).added, { surfaces: [], reviewers: [], leftLane: false });
  const left = decideReroute({ job: LANE_JOB, files: ['src/index.js'], lines: 700 }, cfg);
  assert.deepEqual(left.added, {
    surfaces: [{ name: 'logic', paths: ['src/index.js'] }],
    reviewers: [{ name: 'qa', model: 'sonnet', because: ['logic'] }, SIMPLIFY],
    leftLane: true,
    size: { lines: 700, minLines: 600 },
  });
  assert.equal(left.stages?.[4], 'review (code, qa, simplification)');
});

test('simplification: add-only, a job that has the reviewer keeps it and gets no second one (#111 AC6)', () => {
  const job = rerouteJob({ reviewers: HAS_SIMPLIFY });
  const over = decideReroute({ job, files: ['src/a.js'], lines: 700 }, cfg);
  assert.deepEqual(over.added.reviewers, []);
  assert.equal(over.stages, null);
  assert.equal(Object.hasOwn(over.added, 'size'), false);
  assert.deepEqual(over.reviewers, HAS_SIMPLIFY);
  assert.deepEqual(decideReroute({ job, files: ['src/a.js'], lines: 0 }, cfg).reviewers, HAS_SIMPLIFY);
});

test('simplification: the reviewer model follows the job risk, never an inherited member (#111 AC7)', () => {
  const addedFor = (over: Job, c: Config = cfg) => decideReroute({ job: rerouteJob(over), files: ['src/a.js'], lines: 700 }, c).added.reviewers;
  assert.deepEqual(addedFor({ risk: 'high' }), [{ ...SIMPLIFY, model: 'opus' }]);
  assert.deepEqual(addedFor({ risk: 'constructor' }).at(-1)?.model, 'sonnet');
  assert.deepEqual(addedFor({}, merged(cfg, { models: { reviewer: { low: 'haiku' } } })).at(-1)?.model, 'haiku');
});

test('simplification: the gate file lines for the size reason (#111 AC9)', () => {
  const at = (job: Job, files: unknown, lines: unknown) => renderReroute(decideReroute({ job, files, lines }, cfg).added);
  assert.equal(at(rerouteJob(), ['src/a.js'], 600), SIZE_LINE(600));
  assert.equal(at(rerouteJob(), ['package.json'], 700), ['Surface added: deps (package.json).', 'Reviewer added: security, because of deps.', SIZE_LINE(700)].join('\n'));
  assert.equal(at(rerouteJob(), ['README.md'], 700), ['Surface added: docs (README.md).', 'No reviewer is routed from docs.', SIZE_LINE(700)].join('\n'));
  assert.equal(at(LANE_JOB, ['src/index.js'], 700), [
    'Surface added: logic (src/index.js).',
    'The job leaves the fast lane: src/index.js are not trivial docs.',
    'Reviewer added: qa, because of logic.',
    SIZE_LINE(700),
  ].join('\n'));
  assert.equal(renderReroute({ surfaces: [], reviewers: [], size: null }), 'Nothing added: the diff touches no surface this job lacks.');
  assert.equal(renderReroute(null), 'Nothing added: the diff touches no surface this job lacks.');
  assert.equal(renderReroute({ surfaces: [{ name: 'docs', paths: ['x.md'] }], reviewers: [], size: 'big' }), 'Surface added: docs (x.md).\nNo reviewer added: no reviewer is routed from docs.');
});

const LANE_STAYS = { job: LANE_JOB, files: ['README.md'] };
const LANE_LEAVES = { job: LANE_JOB, files: ['src/index.js'] };
// [probe, input to decideReroute, config, expected size when it passes or null when it holds]
const SIMPLIFY_PROBES: [string, Record<string, unknown>, Config, { lines: number; minLines: number } | null][] = [
  ['S1 missing', {}, simplifyAt(600), null],
  ['S1 twice', { lines: [700, 700] }, simplifyAt(600), null],
  ['S1 stray', { lines: 700, minLines: 1 }, simplifyAt(600), { lines: 700, minLines: 600 }],
  ['lines any 650', { lines: 650 }, simplifyAt(600), { lines: 650, minLines: 600 }],
  ['lines any string', { lines: '700' }, simplifyAt(600), null],
  ['lines any fraction', { lines: 600.5 }, simplifyAt(600), null],
  ['lines any negative', { lines: -1 }, simplifyAt(0), null],
  ['lines any NaN', { lines: NaN }, simplifyAt(600), null],
  ['lines any Infinity', { lines: Infinity }, simplifyAt(600), null],
  ['lines any BigInt', { lines: 700n }, simplifyAt(600), null],
  ['lines=0', { lines: 0 }, simplifyAt(600), null],
  ['lines=max', { lines: 9007199254740991 }, simplifyAt(600), { lines: 9007199254740991, minLines: 600 }],
  ['lines=max+1', { lines: 9007199254740992 }, simplifyAt(600), null],
  ['min any 200', { lines: 250 }, simplifyAt(200), { lines: 250, minLines: 200 }],
  ['min any null', { lines: 700 }, simplifyAt(null), null],
  ['min any string', { lines: 700 }, simplifyAt('600'), null],
  ['min any section null', { lines: 700 }, merged(cfg, { routing: { simplification: null } }), null],
  ['min any negative', { lines: 700 }, simplifyAt(-1), null],
  ['min any list', { lines: 700 }, merged(cfg, { routing: { simplification: [600] } }), null],
  ['min=0', { lines: 0 }, simplifyAt(0), { lines: 0, minLines: 0 }],
  ['min=max', { lines: 700 }, simplifyAt(9007199254740991), null],
  ['min=max+1', { lines: 9007199254740991 }, simplifyAt(9007199254740992), null],
  ['R1 edge', { lines: 600 }, simplifyAt(600), { lines: 600, minLines: 600 }],
  ['R1 past', { lines: 599 }, simplifyAt(600), null],
  ['lane stays', { ...LANE_STAYS, lines: 700 }, simplifyAt(600), null],
  ['lane leaves', { ...LANE_LEAVES, lines: 700 }, simplifyAt(600), { lines: 700, minLines: 600 }],
  ['names has it', { job: rerouteJob({ reviewers: HAS_SIMPLIFY }), lines: 700 }, simplifyAt(600), null],
  ['names a string', { job: rerouteJob({ reviewers: 'simplification' }), lines: 700 }, simplifyAt(600), { lines: 700, minLines: 600 }],
  ['names a null entry', { job: rerouteJob({ reviewers: [null] }), lines: 700 }, simplifyAt(600), { lines: 700, minLines: 600 }],
  ['names other case', { job: rerouteJob({ reviewers: [{ name: 'Simplification', model: 'sonnet' }] }), lines: 700 }, simplifyAt(600), { lines: 700, minLines: 600 }],
];

test('simplification: boundary probes of the size rule (#111 Boundary probes)', () => {
  for (const [probe, input, c, size] of SIMPLIFY_PROBES) {
    const d = decideReroute({ job: rerouteJob(), files: ['src/a.js'], ...input }, c);
    if (size) {
      assert.equal(addedNames(d).at(-1), 'simplification', probe);
      assert.deepEqual(d.added.size, size, probe);
    } else {
      assert.ok(!addedNames(d).includes('simplification'), probe);
      assert.equal(Object.hasOwn(d.added, 'size'), false, probe);
    }
  }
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
const redesignAt = (value: unknown): Config => merged(cfg, { routing: { redesign: value } });

test('decideReroute: a migration the plan lacked sets added.redesign and adds the return stages (#116 AC1, AC2)', () => {
  assert.deepEqual(DEFAULT_CONFIG.routing.redesign, { surfaces: ['data'] });
  const keys = Object.keys(DEFAULT_CONFIG.routing);
  assert.equal(keys.indexOf('redesign'), keys.indexOf('simplification') + 1);
  const job = rerouteJob();
  const before = structuredClone(job);
  const d = decideReroute({ job, files: [MIGRATION] }, cfg);
  assert.deepEqual(d, {
    surfaces: ['logic', 'data'],
    reviewers: [sonnet('code'), sonnet('qa'), sonnet('security'), sonnet('privacy')],
    stages: FULL_STAGES,
    added: {
      surfaces: [{ name: 'data', paths: [MIGRATION] }],
      reviewers: [{ name: 'security', model: 'sonnet', because: ['data'] }, { name: 'privacy', model: 'sonnet', because: ['data'] }],
      leftLane: false,
      redesign: DATA_BACK,
    },
  });
  assert.deepEqual(Object.keys(d.added), ['surfaces', 'reviewers', 'leftLane', 'redesign']);
  assert.deepEqual(Object.keys(decideReroute({ job, files: [MIGRATION], lines: 700 }, cfg).added), ['surfaces', 'reviewers', 'leftLane', 'size', 'redesign']);
  assert.deepEqual(job, before, 'the input job is not mutated');
});

test('decideReroute: the redesign rule reads only which added surfaces are listed (#116 AC3)', () => {
  const foreseen = reroute([MIGRATION], { surfaces: ['logic', 'data'] });
  assert.deepEqual([redesignOf(foreseen), foreseen.added, foreseen.stages], [null, { surfaces: [], reviewers: [], leftLane: false }, null]);
  const approved = reroute([MIGRATION], { planReview: true, planApproved: true, plan: { design: true, stages: dig(rerouteJob().plan, 'stages') } });
  assert.deepEqual(redesignOf(approved), DATA_BACK);
  const perSurface = decideReroute({ job: rerouteJob({ surfaces: ['logic', 'data'], reroutes: [{ round: 1, redesign: ['data'] }] }), files: ['src/auth/session.js'] },
    redesignAt({ surfaces: ['data', 'auth'] }));
  assert.deepEqual(redesignOf(perSurface), backFor({ name: 'auth', paths: ['src/auth/session.js'] }));
  for (const files of [['package.json'], ['src/auth/session.js'], ['src/app.css']]) {
    const d = reroute(files);
    assert.equal(redesignOf(d), null, files[0]);
    assert.deepEqual(d, reroute(files, {}, redesignAt({ surfaces: [] })), files[0]);
  }
  const d = reroute([MIGRATION]);
  assert.notEqual(d.added.redesign?.surfaces[0]?.paths, d.added.surfaces[0]?.paths, 'paths are a copy');
});

test('decideReroute: the listed set comes from routing.redesign.surfaces, in added.surfaces order (#116 AC4)', () => {
  const d = decideReroute({ job: rerouteJob(), files: [MIGRATION, 'src/auth/s.js'] }, redesignAt({ surfaces: ['auth', 'data'] }));
  assert.deepEqual(redesignOf(d), backFor({ name: 'data', paths: [MIGRATION] }, { name: 'auth', paths: ['src/auth/s.js'] }));
  const off = reroute([MIGRATION], {}, redesignAt({ surfaces: [] }));
  assert.deepEqual([redesignOf(off), off.stages], [null, ['intake', 'design', 'spec', 'spec check', 'build', 'gate', 'review (code, qa, security, privacy)', 'approve']]);
});

test('renderReroute: the Sent back to design line (#116 AC6)', () => {
  const SENT = ' The design, the spec and a human plan review come before the job builds again; the code built so far stays on the branch.';
  assert.equal(renderReroute(decideReroute({ job: rerouteJob(), files: [MIGRATION] }, cfg).added), [
    `Surface added: data (${MIGRATION}).`,
    'Reviewer added: security, because of data.',
    'Reviewer added: privacy, because of data.',
    `Sent back to design: the plan did not cover data (${MIGRATION}).${SENT}`,
  ].join('\n'));
  const two = decideReroute({ job: rerouteJob(), files: [MIGRATION, 'src/auth/s.js'] }, redesignAt({ surfaces: ['data', 'auth'] }));
  assert.deepEqual(renderReroute(two.added).split('\n'), [
    `Surface added: data (${MIGRATION}).`,
    'Surface added: auth (src/auth/s.js).',
    'Reviewer added: security, because of data, auth.',
    'Reviewer added: privacy, because of data.',
    `Sent back to design: the plan did not cover data (${MIGRATION}), auth (src/auth/s.js).${SENT}`,
  ]);
  const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => `db/migrations/${n}.sql`);
  const shown = 'db/migrations/1.sql, db/migrations/2.sql, db/migrations/3.sql, db/migrations/4.sql, db/migrations/5.sql, and 2 more';
  const many = renderReroute(reroute(seven).added).split('\n');
  assert.equal(many[0], `Surface added: data (${shown}).`);
  assert.equal(many.at(-1), `Sent back to design: the plan did not cover data (${shown}).${SENT}`);
  const broken = renderReroute(reroute(['db/migrations/a' + String.fromCharCode(10) + 'b.sql']).added).split('\n');
  assert.equal(broken[0], 'Surface added: data (db/migrations/a b.sql).');
  assert.equal(broken.at(-1), `Sent back to design: the plan did not cover data (db/migrations/a b.sql).${SENT}`);
  assert.equal(broken.length, 4);
  const back = backFor({ name: 'data', paths: ['x.sql'] });
  assert.equal(renderReroute({ surfaces: [], reviewers: [], leftLane: false, redesign: back }), 'Nothing added: the diff touches no surface this job lacks.');
  assert.equal(renderReroute({ surfaces: [{ name: 'data', paths: ['x.sql'] }], reviewers: [], redesign: { surfaces: [null, { name: 7, paths: [] }] } }),
    'Surface added: data (x.sql).\nNo reviewer added: no reviewer is routed from data.');
  for (const redesign of [undefined, null, [back], {}]) {
    assert.equal(renderReroute({ surfaces: [{ name: 'data', paths: ['x.sql'] }], reviewers: [], redesign }),
      'Surface added: data (x.sql).\nNo reviewer added: no reviewer is routed from data.', JSON.stringify(redesign));
  }
  assert.equal(renderReroute({ surfaces: [{ name: 'data', paths: ['x.sql'] }], reviewers: [], redesign: untyped(backFor, { name: 'data', paths: ['x.sql', 7, null] }) }).split('\n').at(-1),
    `Sent back to design: the plan did not cover data (x.sql).${SENT}`);
});

// [probe, decideReroute's input, config, the redesign surfaces when it holds or null when it passes]
const REDESIGN_PROBES: [string, Record<string, unknown>, Config, AddedSurface[] | null][] = [
  ['S1 missing', { files: undefined }, cfg, null],
  ['S1 twice', { files: [MIGRATION, MIGRATION] }, cfg, [{ name: 'data', paths: [MIGRATION] }]],
  ['S1 stray', { job: rerouteJob({ planReview: true, planApproved: true, reroutes: [{ round: 1, redesign: ['auth'] }] }) }, cfg, [{ name: 'data', paths: [MIGRATION] }]],
  ['have any foreseen', { job: rerouteJob({ surfaces: ['logic', 'data'] }) }, cfg, null],
  ['have any brake', { job: rerouteJob({ surfaces: ['data'], reroutes: [{ round: 1, redesign: ['data'] }] }), files: ['db/migrations/0043_more.sql'] }, cfg, null],
  ['have any DATA', { job: rerouteJob({ surfaces: ['logic', 'DATA'] }) }, cfg, [{ name: 'data', paths: [MIGRATION] }]],
  ['have any non-list', { job: rerouteJob({ surfaces: 'data' }) }, cfg, [{ name: 'data', paths: [MIGRATION] }]],
  ['paths any src', { files: ['src/a.js'] }, cfg, null],
  ['paths any deps', { files: ['package.json'] }, cfg, null],
  ['paths any auth', { files: ['src/auth/session.js'] }, cfg, null],
  ['paths any junk', { files: [null, 42, ''] }, cfg, null],
  ['paths any string', { files: MIGRATION }, cfg, null],
  ['paths any upper case', { files: ['DB/MIGRATIONS/1.SQL'] }, cfg, [{ name: 'data', paths: ['DB/MIGRATIONS/1.SQL'] }]],
  ['paths any data with auth', { files: [MIGRATION, 'src/auth/s.js'] }, cfg, [{ name: 'data', paths: [MIGRATION] }]],
  ['paths any schema.prisma', { files: ['schema.prisma'] }, cfg, [{ name: 'data', paths: ['schema.prisma'] }]],
  ['listed any empty', {}, redesignAt({ surfaces: [] }), null],
  ['listed any null', {}, redesignAt(null), null],
  ['listed any list', {}, redesignAt(['data']), null],
  ['listed any string', {}, redesignAt({ surfaces: 'data' }), null],
  ['listed any no surface', {}, redesignAt({ surfaces: ['Data', null, 7, 'migrations'] }), null],
  ['listed any no key', {}, whole({ ...cfg, routing: Object.fromEntries(Object.entries(cfg.routing).filter(([k]) => k !== 'redesign')) }), null],
  ['listed any repeated', {}, redesignAt({ surfaces: ['data', 'data'] }), [{ name: 'data', paths: [MIGRATION] }]],
  ['listed any two surfaces', { files: [MIGRATION, 'src/auth/s.js'] }, redesignAt({ surfaces: ['auth', 'data'] }),
    [{ name: 'data', paths: [MIGRATION] }, { name: 'auth', paths: ['src/auth/s.js'] }]],
  ['listed any per-surface return', { job: rerouteJob({ surfaces: ['logic', 'data'], reroutes: [{ round: 1, redesign: ['data'] }] }), files: ['src/auth/session.js'] },
    redesignAt({ surfaces: ['data', 'auth'] }), [{ name: 'auth', paths: ['src/auth/session.js'] }]],
  ['listed any logic lane', { job: LANE_JOB, files: ['src/index.js'] }, redesignAt({ surfaces: ['logic'] }), [{ name: 'logic', paths: ['src/index.js'] }]],
];

test("decideReroute: the redesign rule's boundary probes (#116)", () => {
  for (const [probe, input, c, held] of REDESIGN_PROBES) {
    const d = decideReroute({ job: rerouteJob(), files: [MIGRATION], ...input }, c);
    assert.deepEqual(redesignOf(d), held && backFor(...held), probe);
  }
});

test('decideReroute and renderReroute: the return to design, probes beyond the spec table (#116)', () => {
  const held = (c: Config, files: unknown = [MIGRATION], over: Job = {}) => redesignOf(decideReroute({ job: rerouteJob(over), files }, c));
  assert.deepEqual(held(redesignAt({ surfaces: ['constructor', 'data'] })), DATA_BACK, 'an inherited name in the list is ignored');
  assert.equal(held(redesignAt({ surfaces: ['__proto__', 'toString'] })), null);
  assert.equal(held(redesignAt({ surfaces: [' data', 'data '] })), null, 'names are compared exactly');
  assert.deepEqual(held(cfg, [MIGRATION], { plan: { stages: [null, 7, 'spec', 'build'] } }), DATA_BACK);
  assert.deepEqual(reroute([MIGRATION], { plan: { stages: [null, 7, 'spec', 'build'] } }).stages, [null, 7, 'design', 'spec', 'spec check', 'human plan review', 'build']);
  const sep = 'db/migrations/a' + String.fromCharCode(0x2028) + 'b' + String.fromCharCode(13) + 'c.sql';
  const text = renderReroute(reroute([sep]).added);
  assert.equal(text.split('\n').length, 4);
  assert.ok(!text.includes(String.fromCharCode(0x2028)) && !text.includes(String.fromCharCode(13)), text);
  assert.ok(text.endsWith('the plan did not cover data (db/migrations/a b c.sql). The design, the spec and a human plan review come before the job builds again; the code built so far stays on the branch.'), text);
});

test('afterGrill builds a record of every round but a clean clear, with a normalised spec hash (#151, AC7)', () => {
  const job = { risk: 'low', pain: 'low', specRound: 1, history: [] };
  assert.deepEqual(afterGrill(job, 'clear', cfg, loopGrill('clear', gapMarked('yes')), [], null, LOOP_SPEC), { stage: 'build' }, 'a clean clear has no record');
  const record = (spec: unknown, result = 'revise', probes: unknown = []) => recordOf(untyped(afterGrill, job, result, cfg, loopGrill(result, gapMarked('no')), probes, null, spec, ['G1.1']));
  const hash = createHash('sha256').update(LOOP_SPEC.trimEnd()).digest('hex').slice(0, 16);
  assert.deepEqual(record(LOOP_SPEC), { round: 1, checked: hash, substance: specSubstance(LOOP_SPEC), failure: '', repeated: ['G1.1'] });
  const bom = String.fromCharCode(0xfeff);
  const same = [LOOP_SPEC.replace(/\n/g, '\r\n'), LOOP_SPEC.replace(/\n/g, '\r'), LOOP_SPEC.replace(/\n/g, '  \n'), `${LOOP_SPEC}\n\n\n`, `${bom}${LOOP_SPEC}`, LOOP_SPEC.replace('thing.', `thing.${String.fromCharCode(0xa0)}`)];
  for (const s of same) assert.equal(record(s).checked, hash, JSON.stringify(s));
  for (const s of [`\n${LOOP_SPEC}`, LOOP_SPEC.replace('thing', 'thinG')]) assert.notEqual(record(s).checked, hash, JSON.stringify(s));
  assert.equal(record(null).checked, null);
  assert.equal(record(undefined).checked, null);
  assert.deepEqual(record(LOOP_SPEC, 'clear', [{ message: 'p' }]).repeated, [], 'a clear round repeats nothing');
  assert.equal(afterGrill(job, 'revise', cfg, null, [], null, LOOP_SPEC).record?.repeated.length, 0, 'no grill');
  assert.deepEqual(untyped(afterGrill, {}, 'clear', DEFAULT_CONFIG, null, 'x'), { stage: 'spec', specRound: 2, record: { round: 1, checked: null, substance: null, failure: '', repeated: [] } });
  assert.equal(recordOf(untyped(afterGrill, {}, 'clear', DEFAULT_CONFIG, null, [null, { message: 7 }])).failure, '');
  const probeHash = (probes: unknown) => {
    const failure = recordOf(untyped(afterGrill, {}, 'clear', DEFAULT_CONFIG, null, probes)).failure;
    assert.ok(typeof failure === 'string');
    return failure;
  };
  assert.equal(probeHash([{ message: 'b' }, null, { message: 'a' }]), probeHash([{ message: 'a' }, { message: 'b' }]));
  assert.match(probeHash([{ message: 'a' }]), /^[0-9a-f]{16}$/);
  assert.notEqual(probeHash([{ message: 'a' }]), probeHash([{ message: 'b' }]));
});

test('afterGrill takes the repeated ids from open, never from the Repeats: marker (#253 AC8)', () => {
  const base = { risk: 'low', pain: 'low', specRound: 1, history: [] };
  const repeated = (open: unknown, marker = 'no', result = 'revise', probes: unknown = []) => recordOf(untyped(afterGrill, base, result, cfg, loopGrill(result, gapMarked(marker)), probes, null, LOOP_SPEC, open)).repeated;
  assert.deepEqual(afterGrill(base, 'revise', cfg, loopGrill('revise', gapMarked('yes')), [], null, LOOP_SPEC).record?.repeated, [], 'no open: the marker is ignored');
  assert.deepEqual(repeated(['G1.1']), ['G1.1']);
  assert.deepEqual(repeated([null, '', 7, 'G1.1', 'Q1.1']), ['G1.1', 'Q1.1']);
  assert.deepEqual(repeated('G1.1'), []);
  assert.deepEqual(repeated(null), []);
  assert.deepEqual(repeated(['G1.1'], 'no', 'clear', [{ message: 'p' }]), [], 'a clear round repeats nothing');
});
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

// ---------------------------------------------------------------- custom reviewers and guidelines (#483)

const CUSTOM_CFG = merged(DEFAULT_CONFIG, { routing: { custom: {
  'api-style': { surfaces: ['api'] }, hipaa: { minRisk: 'high' }, 'house-rules': { always: true }, 'refactor-rules': { types: ['refactor'] },
} } });

test('custom reviewers: names are lower-case hyphenated words, at most 40 characters, and never a built-in one', () => {
  for (const ok of ['api-style', 'hipaa', 'a1', 'x', 'a-b-c', 'a'.repeat(40)]) assert.equal(customReviewerName(ok), true, ok);
  for (const bad of ['Api', 'api_style', '-api', 'api-', 'api--style', '1api', '', 'a'.repeat(41), 'custom', ...BUILTIN_REVIEWERS, null, 7, ['x']]) assert.equal(customReviewerName(bad), false, String(bad));
  assert.equal(customReviewerPath('api-style'), 'factory/custom/reviewers/api-style.md');
  assert.equal(customGuidelinePath('spec'), 'factory/custom/guidelines/spec.md');
});

test('customReviewerProblems: none for no custom reviewers or good ones; each fault named', () => {
  assert.deepEqual(customReviewerProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(customReviewerProblems(CUSTOM_CFG), []);
  assert.deepEqual(customReviewerProblems({}), []);
  const problems = (custom: unknown) => customReviewerProblems({ routing: { custom } });
  assert.deepEqual(problems([]), ['routing.custom must be an object from reviewer name to trigger.']);
  assert.match(problems({ Security: { always: true } })[0] ?? '', /^routing.custom: "Security" is not a custom reviewer name/);
  assert.match(problems({ security: { always: true } })[0] ?? '', /none of code, qa, security, .*custom\.$/);
  assert.deepEqual(problems({ x: 3 }), ['routing.custom.x must be an object with always, minRisk, surfaces or types.']);
  assert.deepEqual(problems({ x: {} }), ['routing.custom.x has no trigger, so it would never run: set always, minRisk, surfaces or types.']);
  assert.deepEqual(problems({ x: { always: false } }), ['routing.custom.x has no trigger, so it would never run: set always, minRisk, surfaces or types.']);
  assert.deepEqual(problems({ x: { paths: ['a'], always: 'yes', minRisk: 'huge', surfaces: ['api', 'moon'], types: 'bug' } }), [
    'routing.custom.x.paths is not a trigger: use always, minRisk, surfaces or types.',
    'routing.custom.x.always must be true or false.',
    'routing.custom.x.minRisk must be one of: low, medium, high.',
    'routing.custom.x.surfaces must be a list of: ui, api, data, pii, auth, infra, deps, perf, docs, logic.',
    'routing.custom.x.types must be a list of: feature, bug, refactor, docs, chore, spike.',
  ]);
  assert.deepEqual(customReviewerProblems({ get routing() { throw new Error('r'); } }), ['routing.custom could not be read.']);
});

test('route: a custom reviewer whose trigger fires follows the built-in ones, in config order; a faulty one never routes', () => {
  assert.deepEqual(names(route({ risk: 'medium', surfaces: ['api'], type: 'feature' }, CUSTOM_CFG)), ['code', 'qa', 'security', 'api-style', 'house-rules']);
  assert.deepEqual(names(route({ risk: 'high', surfaces: ['logic'], type: 'refactor', pain: 'low' }, CUSTOM_CFG)), ['code', 'qa', 'security', 'doubt', 'architecture', 'hipaa', 'house-rules', 'refactor-rules']);
  assert.deepEqual(names(route({ risk: 'medium', surfaces: ['logic'], type: 'feature' }, CUSTOM_CFG)), ['code', 'qa', 'security', 'house-rules']);
  // The fast lane keeps only code, custom reviewers included.
  assert.deepEqual(names(route({ risk: 'low', surfaces: ['docs'], type: 'docs' }, CUSTOM_CFG)), ['code']);
  const faulty = merged(DEFAULT_CONFIG, { routing: { custom: { Bad: { always: true }, empty: {}, good: { always: true } } } });
  assert.deepEqual(customReviewers(faulty).map(([n]) => n), ['good']);
  assert.deepEqual(names(route({ risk: 'medium', surfaces: ['logic'], type: 'feature' }, faulty)), ['code', 'qa', 'security', 'good']);
  assert.deepEqual(route({ risk: 'medium', surfaces: ['logic'], type: 'feature' }, CUSTOM_CFG).at(-1), { name: 'house-rules', model: 'sonnet' });
});

test('reviewerAgent and nextStep: a custom reviewer runs as factory-reviewer-custom, named in its prompt and its NEXT: entry', () => {
  assert.equal(reviewerAgent('qa'), 'factory-reviewer-qa');
  assert.equal(reviewerAgent('api-style'), CUSTOM_REVIEWER_AGENT);
  assert.equal(CUSTOM_REVIEWER_AGENT, 'factory-reviewer-custom');
  const reviewers = [{ name: 'code', model: 'sonnet' }, { name: 'api-style', model: 'sonnet' }];
  const s = nxStep('NX10 review', { reviewers, verdicts: {}, panels: { 2: { reviewers: ['code', 'api-style'], ranges: {} } } });
  assert.ok(s.kind === 'agents');
  assert.deepEqual(s.tasks.map((t) => [t.agent, t.reviewer]), [['factory-reviewer-code', 'code'], ['factory-reviewer-custom', 'api-style']]);
  assert.equal(s.tasks[0]?.prompt, 'Job L7-demo. Job dir: /j/L7-demo. Worktree: /w/L7-demo. Round: 2. Spec round: 1. Review range: whole diff. Follow your agent instructions.');
  assert.equal(s.tasks[1]?.prompt, 'Job L7-demo. Job dir: /j/L7-demo. Worktree: /w/L7-demo. Round: 2. Spec round: 1. Review range: whole diff. Custom reviewer: api-style. Follow your agent instructions.');
  assert.deepEqual(s.tasks[1]?.followUp, { command: 'verdict', args: ['L7-demo', 'api-style'], result: 'review' });
  assert.match(renderNextStep(s, NXCTX), /"factory-reviewer-code" \(model sonnet, whole diff\), "factory-reviewer-custom" as api-style \(model sonnet, whole diff\)\./);
});
const yReviewers = (...names: string[]) => names.map((name) => ({ name, model: 'sonnet' }));
const yNames = (d: YieldSkips) => d.skipped.map((s) => s.name);

test('reviewerYield: runs and fails per reviewer over every round of every job; junk skipped', () => {
  const jobs = [
    { verdicts: { 1: { qa: { verdict: 'fail' }, code: { verdict: 'pass' } }, 2: { qa: { verdict: 'pass' } } } },
    { verdicts: { 1: { qa: { verdict: 'pass' }, code: 'pass', x: { verdict: 3 } }, 2: null } },
    null, 7, { verdicts: [] }, {},
  ];
  assert.deepEqual(reviewerYield(jobs), { qa: { runs: 3, fails: 1 }, code: { runs: 1, fails: 0 } });
  for (const junk of [null, undefined, 'x', {}]) assert.deepEqual(reviewerYield(junk), {});
});

test('yieldConfigProblems: null and the default are fine; each bad field is named', () => {
  assert.deepEqual(yieldConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(yieldConfigProblems({ routing: { yield: null } }), []);
  assert.deepEqual(yieldConfigProblems({ routing: {} }), []);
  const bad = yieldConfigProblems({ routing: { yield: { minRuns: 0, maxFailRate: 2, maxRisk: 'huge', auditRate: -1, keep: 'qa', extra: 1 } } });
  assert.equal(bad.length, 6, bad.join('\n'));
  for (const key of ['extra', 'minRuns', 'maxFailRate', 'auditRate', 'maxRisk', 'keep']) assert.ok(bad.some((p) => p.includes(key)), key);
  assert.equal(yieldConfigProblems({ routing: { yield: 'on' } }).length, 1);
});

test('decideYieldSkips: leaves out a low-yield built-in reviewer, with its record, and only that one', () => {
  const jobs = [...yHistory('qa', 50, 0), ...yHistory('architecture', 50, 2), ...yHistory('code', 50, 0)];
  const d = decideYieldSkips({ id: 'Y3-job', risk: 'medium', reviewers: yReviewers('code', 'qa', 'architecture') }, jobs, DEFAULT_CONFIG);
  // code is in keep; architecture failed 4% of the time.
  assert.deepEqual(d, { skipped: [{ name: 'qa', runs: 50, fails: 0 }], audited: [] });
});

test('decideYieldSkips: every brake keeps the reviewer', () => {
  const jobs = yHistory('qa', 50, 0);
  const at = (over: { risk?: string; jobs?: unknown; cfg?: unknown } = {}) => yNames(decideYieldSkips({ id: 'Y3-job', risk: 'medium', reviewers: yReviewers('code', 'qa'), ...over }, over.jobs ?? jobs, over.cfg ?? DEFAULT_CONFIG));
  assert.deepEqual(at(), ['qa']);
  assert.deepEqual(at({ risk: 'high' }), [], 'above maxRisk');
  assert.deepEqual(at({ risk: 'bogus' }), [], 'unknown risk');
  assert.deepEqual(at({ jobs: yHistory('qa', 39, 0) }), [], 'too few runs');
  assert.deepEqual(at({ jobs: yHistory('qa', 100, 2) }), [], 'fail rate over 1%');
  assert.deepEqual(at({ cfg: { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, yield: null } } }), [], 'off');
  assert.deepEqual(at({ cfg: { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, yield: { ...DEFAULT_CONFIG.routing.yield, keep: ['qa'] } } } }), [], 'kept');
  assert.deepEqual(at({ cfg: { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, yield: { ...DEFAULT_CONFIG.routing.yield, minRuns: 'x' } } } }), [], 'faulty config');
  // The audit sample: Y1-job:qa is sampled at 0.25.
  assert.deepEqual(decideYieldSkips({ id: 'Y1-job', risk: 'low', reviewers: yReviewers('code', 'qa') }, jobs, DEFAULT_CONFIG), { skipped: [], audited: ['qa'] });
  // A custom reviewer with the same record stays.
  const custom = { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, custom: { 'api-style': { always: true } } } };
  assert.deepEqual(yNames(decideYieldSkips({ id: 'Y3-job', risk: 'low', reviewers: yReviewers('api-style') }, yHistory('api-style', 50, 0), custom)), []);
  // Never every reviewer: the first one stays.
  assert.deepEqual(yNames(decideYieldSkips({ id: 'Y3-job', risk: 'low', reviewers: yReviewers('qa', 'architecture') }, [...jobs, ...yHistory('architecture', 50, 0)], DEFAULT_CONFIG)), ['architecture']);
  for (const junk of [null, 'x', { reviewers: 'qa' }]) assert.deepEqual(untyped(decideYieldSkips, junk ?? {}, jobs, DEFAULT_CONFIG), { skipped: [], audited: [] });
});
