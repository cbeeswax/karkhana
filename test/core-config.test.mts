// Tests of the config area (factory/lib/core/config/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  ADAPTER_NAMES,
  BRIEF_ROLES,
  BUILD_NOTE_SLOPPY_KINDS,
  CODE_HOST_TYPES,
  DEFAULT_CONFIG,
  LESSON_AGENTS,
  LINE_BREAKERS,
  SLOPPY_WORK_KINDS,
  STAGES,
  SURFACES,
  TERMINAL,
  TRACKER_TYPES,
  acceptedPlan,
  decideTicketIntake,
  fastChecksConfigProblems,
  hostChoice,
  localSplitStatus,
  mergeConfig,
  planJob,
  renderBrief,
  route,
  runnerChoice,
  validateTickets,
} from '../factory/lib/core.mts';
import {
  AC_CHANGED,
  ALLOWED_SURFACES,
  CASE_CUR,
  CLS,
  CLS_MSG,
  COE,
  CUR_MIX,
  D0,
  DA,
  DATA_BACK,
  DIR,
  DUP_CUR,
  DUP_PREV,
  FILES51,
  FORGED,
  FP,
  FULL_STAGES,
  GRILL_ROWS,
  H,
  LONG_K,
  MIGRATION,
  NAME,
  NOTE_KINDS,
  NO_CLASSIFICATION,
  NV,
  NXHEAD,
  NXPROMPT,
  ORDER_EARLIER,
  ORDER_LESSONS,
  PLAN_AC2,
  PLAN_FAILED,
  PREV_MIX,
  RECUR_RECORD,
  REP_CUR,
  REP_PREV,
  REQUIRED_ANCHORS,
  ROLE_LABEL,
  RUN_LF,
  SCOPE_BASE,
  SCOPE_CUR,
  SCOPE_EDGE,
  SCOPE_JOB,
  SCOPE_PAST,
  SCOPE_PREV,
  SUB_CUR,
  SUB_PREV,
  T,
  TKT,
  addedNames,
  answer,
  at,
  atEndOfNotes,
  bareJob,
  between,
  billing,
  block,
  briefJob,
  briefLesson,
  byKey,
  cfg,
  changeOf,
  changedOf,
  coreSource,
  detailOf,
  diffOf,
  docImpact,
  fires,
  flagDetail,
  fpOf,
  fullWidth,
  grillHeld,
  headingsOutsideFences,
  invalid,
  kid,
  kind,
  laneReroute,
  listProblems,
  name,
  names,
  note,
  nxStep,
  on,
  orderBrief,
  panel,
  panelJob,
  passes,
  probe,
  recurSection,
  redesignOf,
  reopened,
  reroute,
  roleLesson,
  rulesOf,
  scopeOf,
  sizeFindings,
  sizeLines,
  sized,
  slopRules,
  sonnet,
  surfaceNames,
  thresholdCfg,
  trace,
  trigSource,
  withNotes,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { PanelDecision } from '../factory/lib/core/gate/index.mts';
import type { SpecScope } from '../factory/lib/core/grill/index.mts';
import type { SectionChange, TouchedSection } from '../factory/lib/core/spec/index.mts';
import type { AgentStep, ReviewStep } from '../factory/lib/core/next/index.mts';
import type { Classification, TicketIntake, TicketIntakeSkip } from '../factory/lib/core/plan.mts';
import type { SplitStatus } from '../factory/lib/core/tickets.mts';
import type { Job } from '../factory/lib/core/types.mts';
import { isPlain, lookup } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

/** Is `x` a whole config: an object with every key DEFAULT_CONFIG has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** mergeConfig's result, checked to be a whole config: mergeConfig returns unknown, and the tests read it as a Config. */
const configOf = (base: Config, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};

test('mergeConfig overrides deeply and replaces arrays', () => {
  const c = configOf(cfg, { concurrency: 5, approval: { escalatePaths: ['x/**'] } });
  assert.equal(c.concurrency, 5);
  assert.deepEqual(c.approval.escalatePaths, ['x/**']);
  assert.equal(c.approval.mergeMethod, 'squash');
});

/** The backticked skill names in an agent file's "## Skills" section. */
function skillsNamedIn(text: string): string[] {
  const section = /## Skills\r?\n([\s\S]*?)(?=\r?\n## |$)/.exec(text);
  if (!section) return [];
  return [...(section[1] ?? '').matchAll(/`([a-z][a-z0-9-]+)`/g)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));
}

test('skills: every skill an agent or a playbook names is installed by the factory, or declared optional', () => {
  // The factory's own skills (each a folder under .claude/skills, copied by install.mjs) count as installed too (#446).
  const ownSkills = readdirSync(new URL('../.claude/skills/', import.meta.url), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  assert.ok(ownSkills.includes('function-contracts'), 'the function-contracts skill is one of the factory\'s own');
  const provided = new Set([...cfg.skills.sources.flatMap((s) => s.skills), ...cfg.skills.optional, ...ownSkills]);
  assert.ok(!provided.has('no-such-skill'), 'a name that is no skill still counts as unknown');
  const notSkills = new Set(['agent-skills']);
  const agentsDir = new URL('../.claude/agents/', import.meta.url);
  const named: [where: string, skill: string][] = [];
  for (const file of readdirSync(agentsDir).filter((f) => f.startsWith('factory-'))) {
    for (const skill of skillsNamedIn(readFileSync(new URL(file, agentsDir), 'utf8'))) named.push([file, skill]);
  }
  for (const [kind, playbook] of Object.entries(cfg.playbooks)) {
    for (const skill of Object.values(playbook.skills || {}).flat()) named.push([`playbook ${kind}`, skill]);
  }
  assert.ok(named.length > 40, 'the agents and playbooks should name their skills');
  const unknown = named.filter(([, skill]) => !provided.has(skill) && !notSkills.has(skill)).map(([where, skill]) => `${skill} (${where})`);
  assert.deepEqual(unknown, [], 'add these to skills.sources or skills.optional in factory/lib/core.mts');
});

test('skills: both published sets are sources, and the code-quality skills are among them', () => {
  const bySource = Object.fromEntries(cfg.skills.sources.map((s) => [s.source, s.skills]));
  for (const skill of ['test-driven-development', 'code-review-and-quality', 'code-simplification', 'constraint-driven-development', 'incremental-implementation']) {
    assert.ok(bySource['addyosmani/agent-skills']?.includes(skill), skill);
  }
  for (const skill of ['tdd', 'codebase-design', 'domain-modeling', 'diagnosing-bugs', 'code-review', 'grilling']) {
    assert.ok(bySource['mattpocock/skills']?.includes(skill), skill);
  }
  const all = cfg.skills.sources.flatMap((s) => s.skills);
  assert.equal(new Set(all).size, all.length, 'no skill is listed under two sources');
});

test('panel: anything but a reopened round that every reviewer passed, with readable facts, gets the full panel', () => {
  const full = (d: PanelDecision, reason: string): void => assert.deepEqual(d, { reviewers: ['code', 'qa'], rule: 'full', reason, beyond: [] });
  full(panel({ reopened: null }), 'a normal round');
  full(panel({ reopened: undefined }), 'a normal round');
  full(panel({ reopened: { ...reopened, round: 1 } }), 'a normal round');
  full(panel({ reopened: { ...reopened, rule: 'branch-changed' } }), 'a normal round');
  const unpassed = panel({ previous: { code: { verdict: 'pass' }, qa: { verdict: 'fail' } } });
  assert.deepEqual([unpassed.rule, unpassed.reviewers], ['full', ['code', 'qa']]);
  assert.match(unpassed.reason, /qa/);
  assert.equal(panel({ previous: { code: { verdict: 'pass' } } }).rule, 'full');
  full(panel({ resolution: null }), 'the resolution could not be read');
  const noCode = panel({}, panelJob, configOf(cfg, { routing: { conflictOnly: ['security'] } }));
  assert.deepEqual([noCode.rule, noCode.reviewers, noCode.beyond], ['full', ['code', 'qa'], []]);
  assert.doesNotMatch(noCode.reason, /\n/);
});

test('gate-bypass: CI and script paths match case-insensitively and unquoted; other, ignored and generated paths pass', () => {
  const push = `git push ${NV}`;
  fires('gate-bypass', [['.GitHub/Workflows/ci.yml', `${COE}: true`], ['makefile', push], ['src/GNUmakefile', push]]);
  const quoted = '"b/.github/workflows/caf\\303\\251.yml"';
  const diff = [`diff --git ${quoted.replace('b/', 'a/')} ${quoted}`, `--- ${quoted.replace('b/', 'a/')}`, `+++ ${quoted}`, '@@ -1,1 +1,1 @@', `+${COE}: true`].join('\n');
  assert.deepEqual(slopRules(diff), ['gate-bypass']);
  passes(on(['src/workflows/a.yml', '.github/ci.yml', 'package.json.bak'], [`${COE}: true`, push]));
  assert.deepEqual(slopRules(diffOf('ci/release.sh', [push]), configOf(cfg, { slop: { ignorePaths: ['ci/**'] } })), []);
  assert.deepEqual(slopRules(diffOf('dist/release.sh', [push])), []);
});

test('default slop.testPaths include Vitest and tsd type-test files', () => {
  assert.deepEqual(cfg.slop.testPaths, ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/tests/**', '**/__tests__/**', '**/test_*.py', '**/*_test.go', '**/*.test-d.*', '**/*.spec-d.*']);
});
/** cfg with slop.`key` deleted and `extra` laid over slop: a config damaged as a hand-edited file may be. */
const slopWithout = (key: string, extra: Record<string, unknown> = {}): Config => {
  const copy: Record<string, unknown> = { ...cfg.slop, ...extra };
  delete copy[key];
  const c = { ...cfg, slop: copy };
  assert.ok(isConfig(c), 'the copy keeps every config key');
  return c;
};

test('scanDiff: the Boundary probes rows S3 and S4 for diff-too-large (#232)', () => {
  const pass = (size: string[]): [string[], boolean] => [size, false];
  const none = pass([]);
  const flag = pass(['flag false']);
  const hold: [string[], boolean] = [['block true'], true];
  const merged = (slop: unknown): Config => configOf(cfg, { slop });
  const modeOnly = 'diff --git a/src/run.sh b/src/run.sh\nold mode 100644\nnew mode 100755';
  const rows: [probe: string, diff: string, c: Config, expected: [string[], boolean]][] = [
    ['S3 missing', sized(1601), slopWithout('diffCeiling'), hold],
    ['S3 twice', sized(950), configOf(cfg, JSON.parse('{"slop":{"diffCeiling":900,"diffCeiling":1000}}')), flag],
    ['S3 stray', sized(900), merged({ diffCeilng: 10 }), flag],
    ['target any', sized(601), merged({ maxDiffLines: 300 }), hold],
    ['target=0', sized(1), merged({ maxDiffLines: 0 }), hold],
    ['target=max', sized(1), merged({ maxDiffLines: Number.MAX_SAFE_INTEGER }), none],
    ['target=max+1', sized(1), merged({ maxDiffLines: 2 ** 53 }), none],
    ['target text', sized(900), merged({ maxDiffLines: '800' }), flag],
    ['target with line break', sized(801), merged({ maxDiffLines: '800\n' }), flag],
    ['target absent', sized(5000), slopWithout('maxDiffLines'), none],
    ['target null', sized(1), merged({ maxDiffLines: null }), hold],
    ['target array', sized(1000), merged({ maxDiffLines: ['900'] }), flag],
    ['target negative', '', merged({ maxDiffLines: -1 }), hold],
    ['target huge', sized(100_000), merged({ maxDiffLines: 1e308 }), none],
    ['limit any', sized(1001), merged({ diffCeiling: 1000 }), hold],
    ['limit=0', sized(1), merged({ diffCeiling: 0 }), hold],
    ['limit=max', sized(5000), merged({ diffCeiling: Number.MAX_SAFE_INTEGER }), flag],
    ['limit=max+1', sized(1601), merged({ diffCeiling: 2 ** 53 }), hold],
    ['limit text', sized(1601), merged({ diffCeiling: '5000' }), hold],
    ['limit object', sized(1601), merged({ diffCeiling: {} }), hold],
    ['limit negative', sized(1601), merged({ diffCeiling: -1 }), hold],
    ['limit fraction', sized(1601), merged({ diffCeiling: 1600.5 }), hold],
    ['limit null', sized(1600), merged({ diffCeiling: null }), flag],
    ['limit with target absent', sized(1001), slopWithout('maxDiffLines', { diffCeiling: 1000 }), hold],
    ['limit and target text', sized(1601), merged({ maxDiffLines: '800', diffCeiling: '1600' }), hold],
    ['limit below target', sized(600), merged({ diffCeiling: 500 }), hold],
    ['limit below target small', sized(400), merged({ diffCeiling: 500 }), none],
    ['limit equal target', sized(801), merged({ diffCeiling: 800 }), hold],
    ['S4 missing', '', cfg, none],
    ['S4 twice', [sized(450, 'src/a.js'), sized(450, 'src/b.js')].join('\n'), cfg, flag],
    ['S4 stray', [sized(2000, 'package-lock.json'), sized(10, 'src/a.js')].join('\n'), cfg, none],
    ['changed any', sized(900), cfg, flag],
    ['changed removed', changeOf('src/huge.js', sizeLines(1601)), cfg, hold],
    ['changed ignored path', sized(1601), merged({ ignorePaths: ['src/**'] }), hold],
    ['changed in warn mode', sized(1601), merged({ mode: 'warn' }), [['block false'], false]],
    ['changed=0', modeOnly, cfg, none],
    ['changed=max', sized(100_000), cfg, hold],
    ['R1 edge', sized(800), cfg, none],
    ['R1 past', sized(801), cfg, flag],
    ['R2 edge', sized(1600), cfg, flag],
    ['R2 past', sized(1601), cfg, hold],
    ['beyond: ceiling true in main', sized(1601), merged({ diffCeiling: true }), hold],
    ['beyond: ceiling array in main', sized(1601), merged({ diffCeiling: [5000] }), hold],
    ['beyond: target Infinity text', sized(5000), merged({ maxDiffLines: 'Infinity' }), none],
    ['beyond: one removed and one added line at the target', changeOf('src/huge.js', sizeLines(400), sizeLines(401)), cfg, flag],
  ];
  for (const [probe, diff, c, expected] of rows) {
    const { r, size } = sizeFindings(diff, c);
    assert.deepEqual([size.map((f) => `${f.severity} ${f.blocking}`), r.blocking], expected, probe);
  }
  assert.equal(sizeFindings(sized(900), merged({ maxDiffLines: '800' })).size[0]?.detail, flagDetail(900));
  assert.equal(sizeFindings(sized(1000), merged({ maxDiffLines: ['900'] })).size[0]?.detail, flagDetail(1000, 900, 1800));
});
const ALL_MISSING = ['type', 'risk', 'pain', 'surfaces'].map(CLS_MSG.missing);

/** What decideTicketIntake returns for a classification it accepts: acceptedPlan's fields, the plan without intake. */
function prescoped(classification: Classification, stage: 'design' | 'spec', cfg: Config = DEFAULT_CONFIG): TicketIntakeSkip {
  const { fields } = acceptedPlan(classification, cfg);
  return { skip: true, stage, fields: { ...fields, plan: { ...fields.plan, stages: fields.plan.stages.slice(1) }, classifiedBy: 'decompose' } };
}

test('validateTickets: a key that is not text is refused, so a filed ticket is always found again (#596)', () => {
  for (const key of [5, true, ['api'], { a: 1 }]) {
    const { problems } = validateTickets([{ ...TKT, key }, { ...TKT, key: 'ui', title: 'Billing page' }]);
    assert.deepEqual(problems, ['Ticket 1: "key" must be a short lowercase name such as "api" or "settings-page".'], JSON.stringify(key));
  }
  assert.deepEqual(validateTickets([{ ...TKT, key: '5' }, { ...TKT, key: 'ui', title: 'Billing page' }]).problems, [], 'digits as text are a key');
});

test('a ticket may carry a classification, and validateTickets accepts one or none (AC1)', () => {
  assert.equal(SURFACES.join(', '), ALLOWED_SURFACES);
  assert.deepEqual(validateTickets([TKT, { ...TKT, key: 'ui', title: 'Billing page', classification: undefined }]), { problems: [], order: ['api', 'ui'] });
  assert.deepEqual(validateTickets([TKT, { key: 'ui', title: 'Billing page', body: TKT.body, dependsOn: ['api'] }]), { problems: [], order: ['api', 'ui'] });
});

test('decideTicketIntake round-trips a classification through JSON with the caller\'s config (AC7)', () => {
  const cfg: Config = { ...DEFAULT_CONFIG, planReview: 'always' };
  const classifications: Classification[] = [CLS, { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] }, { type: 'spike', risk: 'high', pain: 'high', surfaces: [] }, { type: 'docs', risk: 'low', pain: 'low', surfaces: [...SURFACES] }];
  const stages = classifications.map((c) => {
    const d = decideTicketIntake({ classification: JSON.parse(JSON.stringify(c)) }, cfg);
    assert.equal(d.skip, true);
    assert.deepEqual({ type: d.fields.type, risk: d.fields.risk, pain: d.fields.pain, surfaces: d.fields.surfaces }, c);
    assert.equal(d.fields.planReview, true);
    assert.ok(d.fields.plan.stages.includes('human plan review'));
    assert.equal(d.stage, planJob(c, cfg).design ? 'design' : 'spec');
    return d.stage;
  });
  assert.deepEqual(stages, ['design', 'spec', 'spec', 'design']);
  assert.equal(skipOf(decideTicketIntake({ classification: classifications[1] }, DEFAULT_CONFIG)).fields.planReview, false);
});

/** A ticket intake decision, checked to skip intake. */
function skipOf(d: TicketIntake): TicketIntakeSkip {
  assert.ok(d.skip, 'decideTicketIntake skips intake');
  return d;
}

test('boundary probes: decideTicketIntake skips intake only for a complete, valid classification (AC25)', () => {
  const call = (classification: unknown, cfg: Config = DEFAULT_CONFIG): TicketIntake => decideTicketIntake({ key: 'api', classification }, cfg);
  const twice: unknown = JSON.parse(`{"key":"api","classification":${JSON.stringify({ ...CLS, risk: 'high' })},"classification":${JSON.stringify(CLS)}}`);
  const rows: [probe: string, actual: unknown, expected: TicketIntake][] = [
    ['S1 missing: no classification key', decideTicketIntake({ key: 'api' }), NO_CLASSIFICATION],
    ['S1 missing: classification undefined', call(undefined), NO_CLASSIFICATION],
    ['S1 missing: classification null', call(null), invalid(CLS_MSG.notObject)],
    ['S1 missing: no pain', call({ type: 'feature', risk: 'medium', surfaces: ['logic'] }), invalid('"classification" is missing "pain".')],
    ['S1 missing: {}', call({}), invalid(...ALL_MISSING)],
    ['S1 missing: null ticket', decideTicketIntake(null), NO_CLASSIFICATION],
    ['S1 twice: classification given twice in JSON', decideTicketIntake(twice), prescoped(CLS, 'design')],
    ['S1 twice: a surface twice', call({ ...CLS, surfaces: ['logic', 'logic'] }), invalid('"classification.surfaces" lists "logic" more than once.')],
    ['S1 stray: extra key', call({ ...CLS, surface: 'ui' }), invalid(CLS_MSG.unknownKeys('"surface"'))],
    ['S1 stray: array', call([CLS]), invalid(CLS_MSG.notObject)],
    ['S1 stray: string', call(JSON.stringify(CLS)), invalid(CLS_MSG.notObject)],
    ['S1 stray: flat fields', decideTicketIntake({ key: 'api', type: 'bug', risk: 'low', pain: 'low', surfaces: [] }), NO_CLASSIFICATION],
    ['S1 stray: inherited fields', call(Object.create(CLS)), invalid(...ALL_MISSING)],
    // Untyped: a null config, which Config refuses.
    ['S1 stray: null config', untyped(call, CLS, null), PLAN_FAILED],
    ['S1 stray: [null] ticket', decideTicketIntake([null]), NO_CLASSIFICATION],
    ['type any: bug', call({ ...CLS, type: 'bug' }), prescoped({ ...CLS, type: 'bug' }, 'spec')],
    ['type any: refactor', call({ ...CLS, type: 'refactor' }), prescoped({ ...CLS, type: 'refactor' }, 'design')],
    ['type Feature', call({ ...CLS, type: 'Feature' }), invalid(CLS_MSG.type)],
    ['type padded', call({ ...CLS, type: 'feature ' }), invalid(CLS_MSG.type)],
    ['type inherited name', call({ ...CLS, type: 'toString' }), invalid(CLS_MSG.type)],
    ['type null', call({ ...CLS, type: null }), invalid(CLS_MSG.type)],
    ['risk any: low', call({ ...CLS, risk: 'low' }), prescoped({ ...CLS, risk: 'low' }, 'spec')],
    ['risk high', call({ ...CLS, risk: 'high' }), prescoped({ ...CLS, risk: 'high' }, 'design')],
    ['risk HIGH', call({ ...CLS, risk: 'HIGH' }), invalid(CLS_MSG.risk)],
    ['risk unknown', call({ ...CLS, risk: 'critical' }), invalid(CLS_MSG.risk)],
    ['pain any: high', call({ ...CLS, pain: 'high' }), prescoped({ ...CLS, pain: 'high' }, 'design')],
    ['pain medium', call({ ...CLS, pain: 'medium' }), invalid(CLS_MSG.pain)],
    ['pain empty', call({ ...CLS, pain: '' }), invalid(CLS_MSG.pain)],
    ['listed any: ui', call({ ...CLS, surfaces: ['ui'] }), prescoped({ ...CLS, surfaces: ['ui'] }, 'design')],
    ['listed string', call({ ...CLS, surfaces: 'logic,api' }), invalid(CLS_MSG.notList)],
    ['listed unknown', call({ ...CLS, surfaces: ['Logic'] }), invalid(CLS_MSG.unknownSurfaces('"Logic"'))],
    ['listed inherited name', call({ ...CLS, surfaces: ['constructor'] }), invalid(CLS_MSG.unknownSurfaces('"constructor"'))],
    ['listed=0', call({ ...CLS, surfaces: [] }), prescoped({ ...CLS, surfaces: [] }, 'design')],
    ['listed=max', call({ ...CLS, surfaces: [...SURFACES] }), prescoped({ ...CLS, surfaces: [...SURFACES] }, 'design')],
    ['listed null', call({ ...CLS, surfaces: [null] }), invalid('"classification.surfaces" has unknown surface(s): null. Allowed: ui, api, data, pii, auth, infra, deps, perf, docs, logic, shared-state.')],
    ['listed nested', call({ ...CLS, surfaces: [['logic']] }), invalid(CLS_MSG.unknownSurfaces('["logic"]'))],
    ['listed twin objects', call({ ...CLS, surfaces: [{}, {}] }), invalid(CLS_MSG.unknownSurfaces('{}'))],
    ['risk undefined', call({ ...CLS, risk: undefined }), invalid('"classification" is missing "risk".')],
    ['pain HIGH', call({ ...CLS, pain: 'HIGH' }), invalid(CLS_MSG.pain)],
    ['type flat ignored', decideTicketIntake({ key: 'api', type: 'spike', classification: CLS }), prescoped(CLS, 'design')],
    ['S1 stray: a 60-character key', call({ ...CLS, ['k'.repeat(60)]: 1 }), invalid(CLS_MSG.unknownKeys(LONG_K))],
    // Untyped: a config with no playbooks, which Config refuses.
    ['S1 stray: no playbooks', untyped(call, CLS, { ...DEFAULT_CONFIG, playbooks: {} }), PLAN_FAILED],
    ['listed=max+1', call({ ...CLS, surfaces: [...SURFACES, 'logic'] }), invalid('"classification.surfaces" lists "logic" more than once.')],
  ];
  for (const [probe, actual, expected] of rows) assert.deepEqual(actual, expected, probe);
  assert.equal(skipOf(decideTicketIntake(twice)).fields.risk, 'medium', 'JSON.parse keeps the last classification');
});
const REQUIRED_TRACE_ANCHORS = [
  'tryMerge',
  'doMerge',
  'openPr',
  'commands.verdict',
  'commands.merge',
  'commands.queue',
  'commands.split',
  'commands.gate',
  'verdictCommand',
  'mergeCommand',
  'queueCommand',
  'splitCommand',
  'gateCommand',
  'runGate',
  'blockJob',
  'comment(',
  'resolveGateConflict',
  'regenerateBench',
  'restoreGateWrites',
];
const REQUIRED_TEST_ANCHORS = [
  'probes.anchors',
  'probes.traceAnchors',
  'probes.testAnchors',
  'parseGrill',
  'checkReview',
  'SLOPPY_WORK_KINDS',
  'CHECK_KINDS',
];

test('probes.anchors holds every required name once (AC7)', () => {
  assert.deepEqual(listProblems(DEFAULT_CONFIG.probes.anchors, REQUIRED_ANCHORS), { missing: [], duplicates: [] });
});

test('probes.traceAnchors holds every required name once (AC7)', () => {
  assert.deepEqual(listProblems(DEFAULT_CONFIG.probes.traceAnchors, REQUIRED_TRACE_ANCHORS), { missing: [], duplicates: [] });
});

// One name per line, so two jobs that add different names touch different lines and git merges them.
test('import lists and probes arrays have one name per line (AC10)', () => {
  const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const files = ['factory/bin', 'factory/cli', 'factory/cli/job', 'factory/lib', 'factory/lib/runner', 'factory/dashboard', 'test', 'test/core-shared', 'bench', 'bench/adapter', 'evals']
    .flatMap((dir) => readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true })
      .filter((e) => e.isFile() && /\.m[jt]s$/.test(e.name)).map((e) => `${dir}/${e.name}`))
    .concat('install.mjs');
  const checked: string[] = [];
  for (const file of files) {
    for (const [, body = '', specifier = ''] of read(file).matchAll(/^import \{([^}]*)\} from '((?:\.{1,2}\/)+(?:[\w-]+\/)*(?:core|env)\.m[jt]s)';$/gm)) {
      const names = body.split(',').map((n) => n.trim()).filter(Boolean);
      if (names.length < 2) continue;
      checked.push(`${file} ${specifier}`);
      assert.equal(body, '\n' + names.map((n) => '  ' + n + ',\n').join(''), `${file}: one name per line in the import from ${specifier}`);
      assert.deepEqual(names, [...names].sort(), `${file}: the import from ${specifier} is sorted`);
    }
  }
  const required = [
    'test/core-context-atlas-render.test.mts ../factory/lib/core.mts',
    'test/core-context-atlas.test.mts ../factory/lib/core.mts',
    'test/core-context-job-notes.test.mts ../factory/lib/core.mts',
    'test/core-context-notes.test.mts ../factory/lib/core.mts',
    'test/core-context-pack.test.mts ../factory/lib/core.mts',
    'test/core-context-prose.test.mts ../factory/lib/core.mts',
    'test/core-gate-attribution.test.mts ../factory/lib/core.mts',
    'test/core-gate-base-conflict.test.mts ../factory/lib/core.mts',
    'test/core-gate-checks.test.mts ../factory/lib/core.mts',
    'test/core-gate-failure.test.mts ../factory/lib/core.mts',
    'test/core-gate-findings.test.mts ../factory/lib/core.mts',
    'test/core-gate-fixtures.mts ../factory/lib/core.mts',
    'test/core-gate-panel.test.mts ../factory/lib/core.mts',
    'test/core-gate-regression-verdict.test.mts ../factory/lib/core.mts',
    'test/core-gate-review-ranges.test.mts ../factory/lib/core.mts',
    'test/core-gate-scan-dependencies.test.mts ../factory/lib/core.mts',
    'test/core-gate-scan-flags.test.mts ../factory/lib/core.mts',
    'test/core-gate-scan.test.mts ../factory/lib/core.mts',
    'test/core-gate-slop-rules.test.mts ../factory/lib/core.mts',
    'test/core-routing-custom-reviewers.test.mts ../factory/lib/core.mts',
    'test/core-routing-fast-lane.test.mts ../factory/lib/core.mts',
    'test/core-routing-fixtures.mts ../factory/lib/core.mts',
    'test/core-routing-job-rules.test.mts ../factory/lib/core.mts',
    'test/core-routing-reroute.test.mts ../factory/lib/core.mts',
    'test/core-routing-reviewer-yield.test.mts ../factory/lib/core.mts',
    'test/core-routing-skills.test.mts ../factory/lib/core.mts',
    'test/core-routing-spec-check.test.mts ../factory/lib/core.mts',
    'test/core-routing-spec-substance.test.mts ../factory/lib/core.mts',
    'test/core-shared/base.mts ../../factory/lib/core.mts',
    'test/core-shared/context.mts ../../factory/lib/core.mts',
    'test/core-shared/gate.mts ../../factory/lib/core.mts',
    'test/core-shared/grill.mts ../../factory/lib/core.mts',
    'test/core-shared/jobs.mts ../../factory/lib/core.mts',
    'test/core-shared/next.mts ../../factory/lib/core.mts',
    'test/core-shared/routing.mts ../../factory/lib/core.mts',
    'test/core-shared/specs.mts ../../factory/lib/core.mts',
    'test/core-spec-anchors.test.mts ../factory/lib/core.mts',
    'test/core-spec-boundary-probes.test.mts ../factory/lib/core.mts',
    'test/core-spec-change-tables.test.mts ../factory/lib/core.mts',
    'test/core-spec-cited-layers.test.mts ../factory/lib/core.mts',
    'test/core-spec-fixtures.mts ../factory/lib/core.mts',
    'test/core-spec-io-trace.test.mts ../factory/lib/core.mts',
    'test/core-spec-known-gaps.test.mts ../factory/lib/core.mts',
    'test/core-spec-null-safety.test.mts ../factory/lib/core.mts',
    'test/core-spec-plan-callers.test.mts ../factory/lib/core.mts',
    'test/core-spec-probes-beyond.test.mts ../factory/lib/core.mts',
    'test/core-spec-property-libs.test.mts ../factory/lib/core.mts',
    'test/core-spec-real-services.test.mts ../factory/lib/core.mts',
    'test/core-spec-review-citations.test.mts ../factory/lib/core.mts',
    'test/core-spec-run-claims.test.mts ../factory/lib/core.mts',
    'test/core-spec-section-diff.test.mts ../factory/lib/core.mts',
    'test/core-spec-self-check.test.mts ../factory/lib/core.mts',
    'test/core-spec-small-rules.test.mts ../factory/lib/core.mts',
    'test/core-spec-test-layers.test.mts ../factory/lib/core.mts',
    'test/core-spend-growth.test.mts ../factory/lib/core.mts',
    'test/core-spend-input-tokens.test.mts ../factory/lib/core.mts',
    'test/core-spend-overspend.test.mts ../factory/lib/core.mts',
    'test/core-spend-resume.test.mts ../factory/lib/core.mts',
    'test/core-spend-sloppy-work.test.mts ../factory/lib/core.mts',
    'test/core-spend-spec-rounds.test.mts ../factory/lib/core.mts',
    'test/core-spend-stalls.test.mts ../factory/lib/core.mts',
    'test/core-spend-stats.test.mts ../factory/lib/core.mts',
    'test/core-spend-timeline.test.mts ../factory/lib/core.mts',
    'test/core-spend-usage.test.mts ../factory/lib/core.mts',
    'bench/adapter/brief.mts ../../factory/lib/core.mts',
    'bench/adapter/cited-layers.mts ../../factory/lib/core.mts',
    'bench/adapter/config.mts ../../factory/lib/core.mts',
    'bench/adapter/evaluate.mts ../../factory/lib/core.mts',
    'bench/adapter/lessons.mts ../../factory/lib/core.mts',
    'bench/adapter/real-services.mts ../../factory/lib/core.mts',
    'bench/adapter/scan.mts ../../factory/lib/core.mts',
    'factory/lib/runner/run.mts ../core.mts',
    'factory/lib/runner/run.mts ../env.mts',
    'evals/eval.mts ../factory/lib/core.mts',
    'factory/cli/collect.mts ../lib/env.mts',
    'factory/cli/job/approve.mts ../../lib/core.mts',
    'factory/cli/job/atlas.mts ../../lib/core.mts',
    'factory/cli/job/atlas.mts ../../lib/env.mts',
    'factory/cli/job/briefs.mts ../../lib/core.mts',
    'factory/cli/job/briefs.mts ../../lib/env.mts',
    'factory/cli/job/claims.mts ../../lib/core.mts',
    'factory/cli/job/context-files.mts ../../lib/core.mts',
    'factory/cli/job/context-files.mts ../../lib/env.mts',
    'factory/cli/job/create.mts ../../lib/core.mts',
    'factory/cli/job/create.mts ../../lib/env.mts',
    'factory/cli/job/feedback.mts ../../lib/env.mts',
    'factory/cli/job/gate-base.mts ../../lib/core.mts',
    'factory/cli/job/gate-base.mts ../../lib/env.mts',
    'factory/cli/job/gate-panel.mts ../../lib/core.mts',
    'factory/cli/job/gate-panel.mts ../../lib/env.mts',
    'factory/cli/job/gate-reroute.mts ../../lib/core.mts',
    'factory/cli/job/gate-reroute.mts ../../lib/env.mts',
    'factory/cli/job/gate-run.mts ../../lib/core.mts',
    'factory/cli/job/gate-run.mts ../../lib/env.mts',
    'factory/cli/job/gate.mts ../../lib/core.mts',
    'factory/cli/job/gate.mts ../../lib/env.mts',
    'factory/cli/job/git.mts ../../lib/env.mts',
    'factory/cli/job/grill.mts ../../lib/core.mts',
    'factory/cli/job/grill.mts ../../lib/env.mts',
    'factory/cli/job/host-merge.mts ../../lib/core.mts',
    'factory/cli/job/host-merge.mts ../../lib/env.mts',
    'factory/cli/job/host-text.mts ../../lib/core.mts',
    'factory/cli/job/jobs.mts ../../lib/env.mts',
    'factory/cli/job/learn.mts ../../lib/core.mts',
    'factory/cli/job/learn.mts ../../lib/env.mts',
    'factory/cli/job/lesson-sets.mts ../../lib/core.mts',
    'factory/cli/job/lesson-sets.mts ../../lib/env.mts',
    'factory/cli/job/lesson-tickets.mts ../../lib/core.mts',
    'factory/cli/job/lesson.mts ../../lib/core.mts',
    'factory/cli/job/next.mts ../../lib/core.mts',
    'factory/cli/job/next.mts ../../lib/env.mts',
    'factory/cli/job/note.mts ../../lib/core.mts',
    'factory/cli/job/note.mts ../../lib/env.mts',
    'factory/cli/job/planner.mts ../../lib/core.mts',
    'factory/cli/job/planner.mts ../../lib/env.mts',
    'factory/cli/job/prose.mts ../../lib/core.mts',
    'factory/cli/job/prose.mts ../../lib/env.mts',
    'factory/cli/job/queue.mts ../../lib/core.mts',
    'factory/cli/job/queue.mts ../../lib/env.mts',
    'factory/cli/job/records.mts ../../lib/core.mts',
    'factory/cli/job/records.mts ../../lib/env.mts',
    'factory/cli/job/review.mts ../../lib/core.mts',
    'factory/cli/job/review.mts ../../lib/env.mts',
    'factory/cli/job/session.mts ../../lib/core.mts',
    'factory/cli/job/session.mts ../../lib/env.mts',
    'factory/cli/job/shared-jobs.mts ../../lib/core.mts',
    'factory/cli/job/shared-jobs.mts ../../lib/env.mts',
    'factory/cli/job/spec-rounds.mts ../../lib/core.mts',
    'factory/cli/job/spec-rounds.mts ../../lib/env.mts',
    'factory/cli/job/spec.mts ../../lib/core.mts',
    'factory/cli/job/spec.mts ../../lib/env.mts',
    'factory/cli/job/status.mts ../../lib/core.mts',
    'factory/cli/job/status.mts ../../lib/env.mts',
    'factory/cli/job/team.mts ../../lib/core.mts',
    'factory/cli/job/team.mts ../../lib/env.mts',
    'factory/cli/job/test-checks.mts ../../lib/core.mts',
    'factory/cli/job/test-checks.mts ../../lib/env.mts',
    'factory/cli/job/transition.mts ../../lib/core.mts',
    'factory/cli/job/usage.mts ../../lib/core.mts',
    'factory/cli/job/usage.mts ../../lib/env.mts',
    'factory/cli/skills.mts ../lib/core.mts',
    'factory/cli/skills.mts ../lib/env.mts',
    'factory/dashboard/app.mts ../lib/core.mts',
    'factory/dashboard/app.mts ../lib/env.mts',
    'factory/lib/env.mts ./core.mts',
    'test/bench.test.mts ../factory/lib/core.mts',
    'test/core-acceptance.test.mts ../factory/lib/core.mts',
    'test/core-base.test.mts ../factory/lib/core.mts',
    'test/core-budget.test.mts ../factory/lib/core.mts',
    'test/core-citations.test.mts ../factory/lib/core.mts',
    'test/core-config.test.mts ../factory/lib/core.mts',
    'test/core-coordinator.test.mts ../factory/lib/core.mts',
    'test/core-corrections.test.mts ../factory/lib/core.mts',
    'test/core-dashboard.test.mts ../factory/lib/core.mts',
    'test/core-evals.test.mts ../factory/lib/core.mts',
    'test/core-grill-file.test.mts ../factory/lib/core.mts',
    'test/core-grill.test.mts ../factory/lib/core.mts',
    'test/core-history.test.mts ../factory/lib/core.mts',
    'test/core-host.test.mts ../factory/lib/core.mts',
    'test/core-manifests.test.mts ../factory/lib/core.mts',
    'test/core-memory.test.mts ../factory/lib/core.mts',
    'test/core-mutation.test.mts ../factory/lib/core.mts',
    'test/core-new-tests.test.mts ../factory/lib/core.mts',
    'test/core-next.test.mts ../factory/lib/core.mts',
    'test/core-paths.test.mts ../factory/lib/core.mts',
    'test/core-plan-review.test.mts ../factory/lib/core.mts',
    'test/core-plan.test.mts ../factory/lib/core.mts',
    'test/core-presets.test.mts ../factory/lib/core.mts',
    'test/core-pricing.test.mts ../factory/lib/core.mts',
    'test/core-records.test.mts ../factory/lib/core.mts',
    'test/core-recurrence.test.mts ../factory/lib/core.mts',
    'test/core-release.test.mts ../factory/lib/core.mts',
    'test/core-review-loop.test.mts ../factory/lib/core.mts',
    'test/core-review.test.mts ../factory/lib/core.mts',
    'test/core-secrets.test.mts ../factory/lib/core.mts',
    'test/core-serve.test.mts ../factory/lib/core.mts',
    'test/core-team.test.mts ../factory/lib/core.mts',
    'test/core-test-output.test.mts ../factory/lib/core.mts',
    'test/core-text.test.mts ../factory/lib/core.mts',
    'test/core-tickets.test.mts ../factory/lib/core.mts',
    'test/dashboard.test.mts ../factory/lib/core.mts',
    'test/job-approve.test.mts ../factory/lib/core.mts',
    'test/job-atlas.test.mts ../factory/lib/core.mts',
    'test/job-create.test.mts ../factory/lib/core.mts',
    'test/job-growth.test.mts ../factory/lib/core.mts',
    'test/job-harness.mts ../factory/lib/core.mts',
    'test/job-lesson-sets.test.mts ../factory/lib/core.mts',
    'test/job-pipeline.test.mts ../factory/lib/core.mts',
    'test/job-planner.test.mts ../factory/lib/core.mts',
    'test/job-prose.test.mts ../factory/lib/core.mts',
    'test/job-runner.test.mts ../factory/lib/core.mts',
    'test/job-spec-rounds.test.mts ../factory/lib/core.mts',
    'test/job-test-checks.test.mts ../factory/lib/env.mts',
  ];
  assert.deepEqual(listProblems(checked, required).missing, [], 'every multi-name core.mts and env.mts import was checked');

  const core = coreSource();
  for (const key of ['anchors', 'traceAnchors', 'testAnchors'] as const) {
    const block = core.match(new RegExp(String.raw`^ {4}${key}: \[\n((?: {6}'[^'\n]+',\n)+) {4}\],$`, 'm'));
    assert.ok(block, `factory/lib/core.mts: probes.${key} has one quoted name per line`);
    assert.deepEqual([...(block[1] ?? '').matchAll(/'([^'\n]+)'/g)].map((m) => m[1]), DEFAULT_CONFIG.probes[key], `factory/lib/core.mts: probes.${key}`);
  }
});

test('I/O trace: the default list, and a project that overrides probes.anchors keeps it (AC1)', () => {
  const trace = DEFAULT_CONFIG.probes.traceAnchors;
  assert.deepEqual(cfg.probes.anchors.filter((a) => trace.includes(a)), [], 'probes.anchors gains none of them');
  assert.deepEqual(configOf(cfg, { probes: { anchors: [] } }).probes.traceAnchors, trace);
});

test('probes.testAnchors holds every required name once (#256)', () => {
  assert.deepEqual(listProblems(DEFAULT_CONFIG.probes.testAnchors, REQUIRED_TEST_ANCHORS), { missing: [], duplicates: [] });
});

test('Tests that change: probes.testAnchors is its own key, merged as arrays are (AC9)', () => {
  assert.deepEqual(DEFAULT_CONFIG.probes.testAnchors, REQUIRED_TEST_ANCHORS);
  assert.deepEqual(configOf(DEFAULT_CONFIG, { probes: { anchors: [] } }).probes.testAnchors, REQUIRED_TEST_ANCHORS);
  assert.deepEqual(configOf(DEFAULT_CONFIG, { probes: { traceAnchors: [] } }).probes.testAnchors, REQUIRED_TEST_ANCHORS);
  const own = configOf(DEFAULT_CONFIG, { probes: { testAnchors: ['x'] } }).probes;
  assert.deepEqual([own.anchors, own.traceAnchors, own.testAnchors], [DEFAULT_CONFIG.probes.anchors, DEFAULT_CONFIG.probes.traceAnchors, ['x']]);
});

test('Docs that change: probes.docAnchors is off by default, its own key, merged as arrays are (AC9)', () => {
  assert.deepEqual(DEFAULT_CONFIG.probes.docAnchors, []);
  assert.deepEqual(Object.keys(DEFAULT_CONFIG.probes), ['anchors', 'traceAnchors', 'testAnchors', 'throwClaims', 'docAnchors', 'knownGaps', 'tools']);
  for (const key of ['anchors', 'testAnchors', 'throwClaims']) assert.deepEqual(configOf(DEFAULT_CONFIG, { probes: { [key]: [] } }).probes.docAnchors, [], key);
  const own = configOf(DEFAULT_CONFIG, { probes: { docAnchors: ['x'] } }).probes;
  assert.deepEqual([own.anchors, own.traceAnchors, own.testAnchors, own.throwClaims, own.docAnchors],
    [DEFAULT_CONFIG.probes.anchors, DEFAULT_CONFIG.probes.traceAnchors, DEFAULT_CONFIG.probes.testAnchors, DEFAULT_CONFIG.probes.throwClaims, ['x']]);
  const repo = configOf(DEFAULT_CONFIG, JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8')));
  assert.deepEqual(repo.probes.docAnchors, DA.probes.docAnchors, 'this repository opts in');
  assert.deepEqual(docImpact(D0, repo), ['docs-change-missing']);
});
const INBOX = [...FILES51, 'factory/inbox/README.md'];
const DESIGN_ONLY = ['src/app.js', 'factory/DESIGN.md'];

test('afterGrill: every grill row of job 51\'s Boundary probes table (#43)', () => {
  for (const [label, text, want, files = FILES51, c] of GRILL_ROWS) {
    const held = grillHeld(text, files, c ? configOf(cfg, c) : cfg);
    if (want === 'pass') assert.deepEqual(held, [], label);
    else assert.ok(held.includes(want), `${label}: ${JSON.stringify(held)}`);
  }
});

// Job 213: a file named without its folder holds only when every tracked file of that exact name is protected.
const PEM = configOf(DEFAULT_CONFIG, { approval: { escalatePaths: ['**/*.pem'] } });
/** One PROBE213 row: a held list to give, or 'throws' for a file list with an entry that is not a string. */
type Probe213 = [label: string, text: string, files: readonly string[] | null, want: string[], c?: Config] | [label: string, text: string, files: readonly unknown[], want: 'throws', c?: Config];
// [label, answer, files, the held list it must give (or 'throws'), cfg]
const PROBE213: Probe213[] = [
  ['S1 missing', 'a.', INBOX, []],
  ['S1 twice', 'update `README.md`, then README.md again.', INBOX, []],
  ['S1 stray', 'edit `core.mts`.', INBOX, [NAME('core.mts')]],
  ['name any', 'update `README.md`.', INBOX, []],
  ['name other case', 'record it in `design.md`.', DESIGN_ONLY, []],
  ['name exact case', 'record it in `DESIGN.md`.', DESIGN_ONLY, [NAME('DESIGN.md')]],
  ['name upper', 'edit CORE.MJS', FILES51, []],
  ['name dotless', 'edit CODEOWNERS', FILES51, [NAME('CODEOWNERS')]],
  ['name dotless lower', 'edit codeowners', FILES51, []],
  ['name every copy protected', 'update `README.md`.', ['src/app.js', 'factory/inbox/README.md', '.github/README.md'], [NAME('README.md')]],
  ['name fixture copy', 'edit `config.json`.', ['factory/config.json', 'test/fixtures/config.json'], []],
  ['name only protected copy', 'edit `config.json`.', ['factory/config.json'], [NAME('config.json')]],
  ['name no list', 'edit `core.mts`.', null, []],
  ['name capital before', 'edit Xcore.mts', FILES51, []],
  ['name capital after', 'edit core.mtsX', FILES51, []],
  ['name capital extension', 'edit core.mts.Bak', FILES51, []],
  ['name full stop', 'edit core.mts.', FILES51, [NAME('core.mts')]],
  ['name upper dir', 'FACTORY/LIB/CORE.MJS', FILES51, [DIR]],
  ['name mixed dir', 'Factory/notes.md', FILES51, [DIR]],
  ['name marks', 'edit `run_count.mjs`.', [...FILES51, 'factory/run_count.mjs'], [NAME('run_count.mjs')]],
  ['name marks collision', 'edit `runcount.mjs`.', [...FILES51, 'factory/run_count.mjs', 'src/runcount.mjs'], [NAME('run_count.mjs')]],
  ['name marks only', 'edit `__`.', ['factory/__'], []],
  ['name inherited key', 'edit `constructor`.', [...FILES51, 'factory/constructor'], [NAME('constructor')]],
  ['name inherited unprotected', 'edit `constructor`.', [...FILES51, 'factory/constructor', 'constructor'], []],
  ['name full width lower', fullWidth(0xff43, 0xff4f, 0xff52, 0xff45), FILES51, [NAME('core.mts')]],
  ['name full width upper', fullWidth(0xff23, 0xff2f, 0xff32, 0xff25), FILES51, []],
  ['name pem upper path', 'edit KEYS/X.PEM', ['keys/x.pem'], [], PEM],
  ['name pem exact path', 'edit keys/x.pem', ['keys/x.pem'], [NAME('x.pem'), 'gap 1 names a protected path: keys/x.pem'], PEM],
  ['name pem bare', 'edit x.pem', ['keys/x.pem'], [NAME('x.pem')], PEM],
  ['name non-string entry', 'edit a.', ['factory/a', 7], 'throws'],
  // The criteria's cases the table does not hold.
  ['AC3 every copy protected', 'edit `core.mts`.', FILES51, [NAME('core.mts')]],
  ['AC9 marks unprotected neighbour', '`runcount.mjs`', [...FILES51, 'factory/run_count.mjs', 'src/runcount.mjs'], [NAME('run_count.mjs')]],
];

test('afterGrill: every row of job 213\'s Boundary probes table', () => {
  for (const row of PROBE213) {
    if (row[3] === 'throws') {
      const [label, text, files, , c = DEFAULT_CONFIG] = row;
      // Untyped: a file list with a number in it, which grillHeld's types refuse.
      assert.throws(() => untyped(grillHeld, answer(text), files, c), TypeError, label);
    } else {
      const [label, text, files, want, c = DEFAULT_CONFIG] = row;
      assert.deepEqual(grillHeld(answer(text), files, c), want, label);
    }
  }
});

test('front page: boundary probes S1 and S2 (planJob)', () => {
  const T: [boolean, string[]] = [true, ['README.md']];
  const H: [boolean, string[]] = [false, []];
  const cfg = (frontPage: unknown): Record<string, unknown> => ({ ...DEFAULT_CONFIG, frontPage });
  // Untyped below: a files list or a frontPage list of the wrong type, which PlanInput and Config refuse.
  const rows: [name: string, got: unknown, want: [boolean, string[]]][] = [
    ['S1 missing', fpOf(FP), H],
    ['S1 twice', fpOf({ ...FP, files: ['README.md', 'README.md'] }), T],
    ['S1 stray', fpOf({ ...FP, files: ['docs/guide.md', 'README.md', 'CHANGELOG.md'] }), T],
    ['type chore', fpOf({ ...FP, type: 'chore', files: ['README.md'] }), H],
    ['type spike', fpOf({ ...FP, type: 'spike', files: ['README.md'] }), H],
    ['type feature', fpOf({ ...FP, type: 'feature', risk: 'medium', files: ['README.md'] }), [true, []]],
    ['type upper case', fpOf({ ...FP, type: 'DOCS', files: ['README.md'] }), [true, []]],
    ['risk medium', fpOf({ ...FP, risk: 'medium', files: ['README.md'] }), T],
    ['risk high', fpOf({ ...FP, risk: 'high', files: ['README.md'] }), T],
    ['pain high', fpOf({ ...FP, pain: 'high', files: ['README.md'] }), T],
    ['surfaces logic', fpOf({ ...FP, surfaces: ['docs', 'logic'], files: ['README.md'] }), T],
    ['surfaces empty', fpOf({ ...FP, surfaces: [], files: ['README.md'] }), T],
    ['path readme lower case', fpOf({ ...FP, files: ['readme.md'] }), [true, ['readme.md']]],
    ['path readme upper case', fpOf({ ...FP, files: ['README.MD'] }), [true, ['README.MD']]],
    ['path both spellings', fpOf({ ...FP, files: ['README.md', 'readme.md'] }), [true, ['README.md', 'readme.md']]],
    ['path nested readme', fpOf({ ...FP, files: ['docs/README.md'] }), H],
    ['path guide only', fpOf({ ...FP, files: ['docs/guide.md'] }), H],
    ['path dot slash', fpOf({ ...FP, files: ['./README.md'] }), H],
    ['path trailing space', fpOf({ ...FP, files: ['README.md '] }), H],
    ['path no extension', fpOf({ ...FP, files: ['README'] }), H],
    ['path other extension', fpOf({ ...FP, files: ['README.rst'] }), H],
    ['path not a string', fpOf({ ...FP, files: [null, 'README.md'] }), T],
    ['path list not an array', untyped(fpOf, { ...FP, files: 'README.md' }), H],
    ['path list null', untyped(fpOf, { ...FP, files: null }), H],
    ['path spec review off', fpOf({ ...FP, files: ['README.md'] }, { ...DEFAULT_CONFIG, specReview: false }), H],
    ['S2 missing', untyped(fpOf, { ...FP, files: ['README.md'] }, cfg(undefined)), T],
    ['S2 twice', fpOf({ ...FP, files: ['README.md'] }, { ...DEFAULT_CONFIG, frontPage: ['README.md', 'README.md'] }), T],
    ['S2 stray', untyped(fpOf, { ...FP, files: ['docs/index.md'] }, cfg(['docs/index.md', 7])), H],
    ['glob docs index', fpOf({ ...FP, files: ['docs/index.md'] }, { ...DEFAULT_CONFIG, frontPage: ['docs/index.md'] }), [true, ['docs/index.md']]],
    ['glob empty list', fpOf({ ...FP, files: ['README.md'] }, { ...DEFAULT_CONFIG, frontPage: [] }), H],
    ['glob not a list', untyped(fpOf, { ...FP, files: ['docs/index.md'] }, cfg('docs/index.md')), H],
    ['glob empty string', fpOf({ ...FP, files: ['README.md'] }, { ...DEFAULT_CONFIG, frontPage: [''] }), T],
    ['glob null', untyped(fpOf, { ...FP, files: ['README.md'] }, cfg(null)), T],
    ['glob wildcard', fpOf({ ...FP, files: ['docs/a/b.md'] }, { ...DEFAULT_CONFIG, frontPage: ['docs/**'] }), [true, ['docs/a/b.md']]],
  ];
  for (const [name, got, want] of rows) assert.deepEqual(got, want, name);
});

test('role brief: the roles are the lesson agents but all and approver', () => {
  assert.deepEqual(BRIEF_ROLES, ['intake', 'design', 'spec', 'grill', 'builder', 'reviewers']);
  assert.ok(BRIEF_ROLES.every((r) => LESSON_AGENTS.includes(r)));
});

test('role brief: it names its reader and keeps the facts, the approach and the charter', () => {
  const charter = ['PRODUCT.md'];
  const withContracts = renderBrief(briefJob, [briefLesson], cfg, charter);
  for (const role of BRIEF_ROLES) {
    // Only the spec, builder and reviewers briefs carry the function contracts section (#446 AC16).
    const full = ['intake', 'design', 'grill'].includes(role) ? withContracts.replace(/## Function contracts\n\n[^\n]*\n\n/, '') : withContracts;
    const mine = renderBrief(briefJob, [briefLesson], cfg, charter, role);
    assert.deepEqual(mine.split('\n').slice(0, 6), [...full.split('\n').slice(0, 4), `This copy is for the ${lookup(ROLE_LABEL, role)}: only that stage's skills and the lessons for it and for everyone. The full brief is \`brief.md\`.`, '']);
    assert.equal(between(mine, '- **Kind of job:**', '## Lessons'), between(full, '- **Kind of job:**', '## Lessons'));
    assert.equal(between(mine, '## Product charter', '## Lessons'), between(full, '## Product charter', '## Lessons'));
    const bare = renderBrief(bareJob, [], cfg, [], role);
    assert.ok(bare.includes('This job has not been through intake yet.'));
    assert.doesNotMatch(bare, /Kind of job/);
  }
});

test('role brief: a lesson for all reaches every brief, one for grill only the grill brief', () => {
  const lessons = [roleLesson('L1', ['all']), roleLesson('L2', ['grill'])];
  assert.match(renderBrief(briefJob, lessons, cfg), /Lesson L1 text/);
  for (const role of BRIEF_ROLES) {
    const brief = renderBrief(briefJob, lessons, cfg, [], role);
    assert.match(brief, /Lesson L1 text/);
    assert.equal(/Lesson L2 text/.test(brief), role === 'grill', role);
  }
});

test('role brief: any reader outside BRIEF_ROLES is refused', () => {
  for (const role of ['approver', 'all', '', 'Builder', 'reviewer', '__proto__', true]) {
    // Untyped: true for a role, which renderBrief's types refuse.
    assert.throws(() => untyped(renderBrief, briefJob, [], cfg, [], role), (e) => e instanceof Error && e.message.includes(String(role)) && e.message.includes(BRIEF_ROLES.join(', ')), String(role));
  }
  assert.equal(renderBrief(briefJob, [], cfg, [], undefined), renderBrief(briefJob, [], cfg));
});

test('surfacesFromPaths: a project list replaces one surface and keeps the others', () => {
  const c = configOf(cfg, { surfacePaths: { deps: ['**/manifest.txt'] } });
  assert.deepEqual(surfaceNames(['package.json'], c), []);
  assert.deepEqual(surfaceNames(['manifest.txt', 'README.md'], c), ['deps', 'docs']);
  assert.deepEqual(c.surfacePaths.ui, cfg.surfacePaths.ui);
});

test('decideReroute: a reviewer that only a config change since intake brings is never added', () => {
  const drift = configOf(cfg, { routing: { always: ['code', 'qa', 'lint'] } });
  const docs = reroute(['README.md'], {}, drift);
  assert.deepEqual([docs.added.surfaces.map((s) => s.name), docs.added.reviewers, docs.stages], [['docs'], [], null]);
  assert.deepEqual(addedNames(reroute(['package.json'], {}, drift)), ['security']);
  const none = reroute(['src/core.js'], {}, drift);
  assert.deepEqual([none.added, none.stages], [{ surfaces: [], reviewers: [], leftLane: false }, null]);
});
const withQa = { reviewers: [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }] };

test('decideReroute: jobs outside the lane route as today, and the net stays add-only (AC13)', () => {
  const feature = reroute(['docs/build.js']);
  assert.deepEqual(feature.added, { surfaces: [{ name: 'docs', paths: ['docs/build.js'] }], reviewers: [], leftLane: false });
  const left = { surfaces: [{ name: 'logic', paths: ['CLAUDE.md'] }], reviewers: [], leftLane: true };
  const planned = laneReroute(['CLAUDE.md'], withQa);
  assert.deepEqual([planned.added, planned.reviewers], [left, withQa.reviewers]);
  const off = configOf(cfg, { fastLane: { types: [] } });
  assert.deepEqual(laneReroute(['CLAUDE.md'], withQa, off).added, { surfaces: [], reviewers: [], leftLane: false });
  const noExclude = configOf(cfg, { fastLane: { exclude: [] } });
  assert.deepEqual(laneReroute(['CLAUDE.md'], {}, noExclude).added, { surfaces: [], reviewers: [], leftLane: false });
  assert.deepEqual(laneReroute(['CLAUDE.md']).added, { surfaces: [{ name: 'logic', paths: ['CLAUDE.md'] }], reviewers: [{ name: 'qa', model: 'sonnet', because: ['logic'] }], leftLane: true });
});

test('simplification: the routing.simplification config key and its default (#111 AC1)', () => {
  assert.deepEqual(DEFAULT_CONFIG.routing.simplification, { minLines: 600 });
  assert.deepEqual(configOf(DEFAULT_CONFIG, { routing: { always: ['code', 'qa'] } }).routing.simplification, { minLines: 600 });
  assert.equal(configOf(DEFAULT_CONFIG, { routing: { simplification: null } }).routing.simplification, null);
  assert.equal(configOf(DEFAULT_CONFIG, { routing: { simplification: { minLines: 200 } } }).routing.simplification?.minLines, 200);
});

test('simplification: intake never routes the simplification reviewer (#111 AC8)', () => {
  const lists = [[], ...SURFACES.map((s) => [s]), [...SURFACES]];
  for (const type of Object.keys(DEFAULT_CONFIG.playbooks)) {
    for (const risk of ['low', 'medium', 'high']) {
      for (const pain of ['low', 'high']) {
        for (const surfaces of lists) {
          assert.ok(!route({ type, risk, pain, surfaces }, cfg).some((r) => r.name === 'simplification'), JSON.stringify({ type, risk, pain, surfaces }));
        }
      }
    }
  }
});

test('decideReroute: a return adds the design, spec check and plan review stages the plan lacks (#116 AC5)', () => {
  const short = { plan: { stages: ['intake', 'spec', 'build', 'gate', 'review (code, qa)', 'approve'] } };
  assert.deepEqual(reroute([MIGRATION], short).stages, FULL_STAGES);
  assert.deepEqual(reroute([MIGRATION], short, configOf(cfg, { specReview: false })).stages,
    ['intake', 'design', 'spec', 'human plan review', 'build', 'gate', 'review (code, qa, security, privacy)', 'approve']);
  const all = reroute([MIGRATION], { reviewers: [sonnet('code'), sonnet('qa'), sonnet('security'), sonnet('privacy')] });
  assert.deepEqual(all.added.reviewers, []);
  assert.notEqual(redesignOf(all), null);
  assert.deepEqual(all.stages, ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa)', 'approve']);
  assert.deepEqual(reroute([MIGRATION], { plan: { stages: ['gate', 'review (code, qa)'] } }).stages, ['gate', 'review (code, qa, security, privacy)']);
  const done = ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa)', 'approve'];
  assert.deepEqual(reroute([MIGRATION], { plan: { stages: done } }).stages, FULL_STAGES);
  const none = reroute([MIGRATION], { plan: undefined });
  assert.deepEqual([none.stages, redesignOf(none)], [null, DATA_BACK]);
});

test('localSplitStatus: a child gives its ticket a state, and the summary names who is being waited on (AC3)', () => {
  const s = splitOf([kid('api', 'merged'), { ...kid('ui', 'build'), id: 'L8-ui' }]);
  const t = byKey(s);
  // docs has not merged, so by the waitingOn rule export waits on it too; AC3's ['ui'] holds once docs merges.
  assert.deepEqual([t.ui?.state, t.ui?.child, t.export?.state, t.export?.waitingOn], ['running', 'L8-ui', 'waiting', ['ui', 'docs']]);
  assert.deepEqual(byKey(splitOf([kid('api', 'merged'), kid('docs', 'merged'), { ...kid('ui', 'build'), id: 'L8-ui' }])).export?.waitingOn, ['ui']);
  assert.equal(s.summary, '1 of 4 merged; waiting on L8-ui (build); 2 not started');
  for (const stage of STAGES.filter((x) => !['merged', 'rejected', 'needs-human', 'split'].includes(x))) {
    assert.equal(byKey(splitOf([kid('api', stage)])).api?.state, 'running', stage);
  }
  const held = splitOf([kid('api', 'needs-human')]);
  assert.equal(byKey(held).api?.state, 'needs-human');
  assert.match(held.summary, /waiting on L9-api \(needs-human\)/);
  assert.equal(held.open, true);
});

/** localSplitStatus of the billing split with these children, checked to be a status. */
function splitOf(jobs: readonly Job[]): SplitStatus {
  const s = localSplitStatus(billing(), jobs);
  assert.ok(s, 'localSplitStatus gives a status for the billing split');
  return s;
}

/** A decideSpecScope result, checked to be a scope. */
function sure(scope: SpecScope | null): SpecScope {
  assert.ok(scope, 'decideSpecScope gives a scope');
  return scope;
}

// ---------------------------------------------------------------- sloppy work (#240)

const SLOPPY_TABLE = [
  ['spec-repeated', 'spec', 'an earlier spec check item is still not closed'],
  ['spec-unchanged', 'spec', 'spec.md unchanged after a failed spec check'],
  ['spec-same-failure', 'spec', 'Boundary probes failed the same way again'],
  ['spec-reworded', 'spec', 'spec.md only reworded after a failed spec check'],
  ['spec-checks-refused', 'spec', 'spec-done refused the spec for a check it failed'],
  ['spec-over-budget', 'spec', 'spec.md is over the size budget'],
  ['spec-test-plan-flagged', 'spec', 'the Test plan table has problems, accepted under flag'],
  ['spec-unnamed-source', 'spec', 'the spec cites a source without naming it'],
  ['rework-repeated', 'build', 'review finding marked not fixed'],
  ['rework-unchanged', 'build', 'review saw the same commit as the last failed round'],
  ['gate-stall', 'build', 'gate failed the same way twice'],
  ['gate-test-layer-below-plan', 'build', 'a cited test is below the layer the plan names'],
  ['gate-data-change-unit-only', 'build', 'a data change is proven only by unit tests'],
  ['gate-data-mock-only', 'build', 'a data change is proven only by tests that mock the service'],
  ['gate-property-not-seen', 'build', 'a planned property test imports no property-testing library'],
  ['gate-journey-fixed-wait', 'build', 'a new journey test sleeps for a fixed time'],
  ['gate-journey-structural-selector', 'build', 'a new journey test finds elements by CSS or XPath only'],
  ['gate-journey-single-assertion', 'build', 'a new journey test asserts at fewer than two points'],
  ['gate-state-model-missing', 'build', 'the state model test is missing or not in the job'],
  ['build-note-missing', 'build', 'build note missing'],
  ['criteria-section-missing', 'build', 'build note has no acceptance criteria section'],
  ['criterion-unaccounted', 'build', 'criterion has no item in the build note'],
  ['cited-file-missing', 'build', 'build note cites a file that is not committed'],
  ['no-evidence', 'build', 'criterion has no evidence'],
  ['unknown-criterion', 'build', 'build note names a criterion the spec does not have'],
  ['probes-beyond-missing', 'build', 'build note has no new hostile probe'],
  ['spec-missing', 'spec', 'spec-done found no spec.md'],
  ['spec-no-criteria', 'spec', 'spec.md has no numbered acceptance criteria'],
  ['grill-missing', 'grill', 'spec check file missing'],
  ['grill-refused', 'grill', 'grill refused the spec check file'],
  ['review-missing', 'review', 'review file missing'],
  ['review-refused', 'review', 'verdict refused the review file'],
  ['run-claim-unbacked', 'build', 'build note claims a run the gate record does not show'],
  ['review-run-claim-unbacked', 'review', 'review claims a run the gate record does not show'],
  ['citation-contradicted', 'build', 'build note cites a change or test the commit does not have'],
  ['review-citation-contradicted', 'review', 'review cites a file or line the gated commit does not have'],
  ['rework-untouched', 'build', 'rework touched no file the failed findings cited'],
  ['grill-reasked', 'grill', 'spec check raised again an item an earlier round settled'],
  ['design-state-model-missing', 'design', 'the design has no complete State model'],
];

test('SLOPPY_WORK_KINDS: thirty-eight frozen kinds, each charged to a stage a transition can write (AC1)', () => {
  assert.deepEqual(Object.entries(SLOPPY_WORK_KINDS).map(([kind, row]) => [kind, row.stage, row.label]), SLOPPY_TABLE);
  assert.ok(Object.isFrozen(SLOPPY_WORK_KINDS));
  const breaker = new RegExp(LINE_BREAKERS.source);
  for (const [kind, row] of Object.entries(SLOPPY_WORK_KINDS)) {
    assert.ok(Object.isFrozen(row), kind);
    assert.deepEqual(Object.keys(row), ['stage', 'label'], kind);
    assert.ok(STAGES.includes(row.stage) && !TERMINAL.includes(row.stage) && !['needs-human', 'intake'].includes(row.stage), kind);
    assert.ok(typeof row.label === 'string' && row.label.length >= 1 && row.label.length <= 60, kind);
    assert.ok(!breaker.test(row.label) && !row.label.includes(String.fromCharCode(92)), kind);
  }
  assert.deepEqual(BUILD_NOTE_SLOPPY_KINDS, NOTE_KINDS);
  assert.ok(Object.isFrozen(BUILD_NOTE_SLOPPY_KINDS));
  for (const kind of BUILD_NOTE_SLOPPY_KINDS) assert.equal(Object.hasOwn(SLOPPY_WORK_KINDS, kind) && SLOPPY_WORK_KINDS[kind].stage, 'build', kind);
});
test('testPlan: the gate check flags by default and declares no test paths; a project that sets one key keeps the others (#709)', () => {
  assert.deepEqual(DEFAULT_CONFIG.testPlan, { mode: 'flag', gate: 'flag', paths: {} });
  assert.deepEqual(mergeConfig(DEFAULT_CONFIG, { testPlan: { gate: 'block' } }), { ...DEFAULT_CONFIG, testPlan: { mode: 'flag', gate: 'block', paths: {} } });
  const paths = { integration: ['test/integration/**'] };
  assert.deepEqual(mergeConfig(DEFAULT_CONFIG, { testPlan: { mode: 'off', paths } }), { ...DEFAULT_CONFIG, testPlan: { mode: 'off', gate: 'flag', paths } });
});

test('services: the data change check flags by default, adds no path, starts no service and declares no mock pattern; a project that sets one key keeps the others (#712, #713, #721)', () => {
  assert.deepEqual(DEFAULT_CONFIG.services, { mode: 'flag', paths: [], run: [], mocks: [] });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('testPlan') + 1], 'services');
  assert.deepEqual(mergeConfig(DEFAULT_CONFIG, { services: { mode: 'block' } }), { ...DEFAULT_CONFIG, services: { mode: 'block', paths: [], run: [], mocks: [] } });
  assert.deepEqual(mergeConfig(DEFAULT_CONFIG, { services: { paths: ['src/db/**'] } }), { ...DEFAULT_CONFIG, services: { mode: 'flag', paths: ['src/db/**'], run: [], mocks: [] } });
});

test('journeys: no journey command by default, 30 minutes to run one and no break on purpose, just after journeyTrust; a project that sets the command keeps the rest (#722, #723)', () => {
  assert.deepEqual(DEFAULT_CONFIG.journeys, { command: '', timeoutMs: 1800000, breaks: 'off', break: '', restore: '' });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('journeyTrust') + 1], 'journeys');
  assert.deepEqual(mergeConfig(DEFAULT_CONFIG, { journeys: { command: 'npx playwright test' } }), { ...DEFAULT_CONFIG, journeys: { command: 'npx playwright test', timeoutMs: 1800000, breaks: 'off', break: '', restore: '' } });
});

test('fast checks: fastCheckMs is 60000 by default, just before checks, and a checks entry may carry fast (#718)', () => {
  assert.equal(DEFAULT_CONFIG.fastCheckMs, 60000);
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('fastCheckMs') + 1], 'checks');
  assert.deepEqual(fastChecksConfigProblems(DEFAULT_CONFIG), []);
  const checks = [{ name: 'unit', cmd: 'npm run unit', fast: true }, { name: 'test', cmd: 'npm test' }];
  const merged = configOf(DEFAULT_CONFIG, { fastCheckMs: 20000, checks });
  assert.deepEqual([merged.fastCheckMs, merged.checks], [20000, checks]);
  assert.deepEqual(fastChecksConfigProblems(merged), []);
  assert.deepEqual(fastChecksConfigProblems(configOf(DEFAULT_CONFIG, { fastCheckMs: 0, checks: [{ cmd: 'x', fast: 'yes' }] })), [
    'fastCheckMs must be a whole number of milliseconds from 1 to 3600000 (it is 0).',
    'checks[0].fast must be true or false (it is "yes").',
  ]);
});

const NEW_EVERYWHERE = SCOPE_PREV.split('\n').map((l) => (l.trim() ? `${l} (new)` : l)).join('\n');
const FILLER = Array.from({ length: 100_000 }, (_, i) => `Filler ${i}.\n`).join('');

test('decideSpecScope: grill.fullReadAbove is a number from 0 to 1, 0.4 by default (#254 AC9)', () => {
  assert.deepEqual(DEFAULT_CONFIG.grill, { fullReadAbove: 0.4 });
  for (const value of ['0.4', NaN, Infinity, -0.1, 1.5, null]) {
    const scope = sure(scopeOf({}, thresholdCfg(value)));
    assert.deepEqual([rulesOf(scope), scope.threshold], [['config'], null], String(value));
  }
  for (const cfg of [{}, { ...DEFAULT_CONFIG, grill: {}, fullReadAbove: 0.4 }]) assert.deepEqual(rulesOf(sure(scopeOf({}, cfg))), ['config']);
  const all = sure(scopeOf({ current: NEW_EVERYWHERE }, thresholdCfg(1)));
  assert.deepEqual([all.read, all.fraction], ['sections', { unmatched: 10, larger: 10 }]);
  const lines = { '## Goal': 2, '## Acceptance criteria': 3, '## Plan': 2, '## Notes': 2 };
  assert.deepEqual(all.changed, [
    changedOf('(before the first heading)', 'changed', 1, 1),
    ...Object.entries(lines).map(([k, n]) => changedOf(`${k} (new)`, 'added', n, 0)),
    ...Object.entries(lines).map(([k, n]) => changedOf(k, 'removed', 0, n)),
  ]);
  assert.equal(sure(scopeOf({}, thresholdCfg(0.5))).threshold, 0.5);
});

test('brief order: each brief lists its sections in the stable-first order, and each role keeps its own set (#281 AC1)', () => {
  // The plan's skills reach a brief only through "## Project skills and agents", for a project that has them (#673).
  const [approach, charter, contracts, lessons, waiting, earlier, scope] = [
    '## How to approach this kind of job', '## Product charter', '## Function contracts', '## Lessons from earlier jobs',
    '## Lessons waiting for a check', '## Earlier spec check items', '## Spec changes since round 1',
  ];
  const expected: Record<string, string[]> = {
    null: [approach, charter, contracts, lessons, waiting, earlier, scope],
    intake: [approach, charter, lessons],
    design: [approach, charter, lessons],
    spec: [approach, charter, contracts, lessons, waiting],
    grill: [approach, charter, lessons, waiting, earlier, scope],
    builder: [approach, charter, contracts, lessons],
    reviewers: [approach, charter, contracts, lessons],
  };
  assert.deepEqual(Object.keys(expected).slice(1), BRIEF_ROLES);
  for (const role of [null, ...BRIEF_ROLES]) {
    assert.deepEqual(headingsOutsideFences(orderBrief(ORDER_LESSONS, role, ORDER_EARLIER, SCOPE_BASE)), expected[String(role)], String(role));
  }
});

test('decideSpecScope: Boundary probes (#254)', () => {
  const [pass, hold] = ['sections', 'full'];
  const fence = '```';
  const IS_0 = '`grill.fullReadAbove` is 0, so the whole spec is always read.';
  const at = (time: string): string => `2026-01-01T${time}:00.000Z`;
  const job = (more: Record<string, unknown>): { job: Record<string, unknown> } => ({ job: { ...SCOPE_JOB, ...more } });
  const grillAt = (index: number, when: string): { job: Record<string, unknown> } => job({ history: SCOPE_JOB.history.map((h, i) => (i === index ? { ...h, at: when } : h)) });
  const rows: ScopeRow[] = [
    ['S1 missing', { previous: '# Spec: Fixture\nLine one.\nLine two.\nLine three.\n', current: '# Spec: Fixture\nLine one.\nLine two.\nLine 3.\n' }, pass, { fraction: { unmatched: 1, larger: 4 }, changed: [changedOf('(before the first heading)', 'changed', 1, 1)], touched: [] }],
    ['S1 twice', { current: `${SCOPE_CUR}\n## Goal\nAgain.\n` }, hold, { rules: ['duplicate-heading'], fraction: null }],
    ['S1 stray', { current: atEndOfNotes(SCOPE_CUR, `${fence}\n## Goal\n${fence}\n`) }, pass, { changed: [AC_CHANGED, changedOf('## Notes', 'changed', 3, 0)], fraction: { unmatched: 4, larger: 13 }, touched: [PLAN_AC2] }],
    ['renamed', { current: SCOPE_CUR.replace('## Notes', '## Remarks') }, pass, { changed: [AC_CHANGED, changedOf('## Remarks', 'added', 2, 0), changedOf('## Notes', 'removed', 0, 2)], fraction: { unmatched: 2, larger: 10 }, touched: [PLAN_AC2] }],
    ['closing run', { current: SCOPE_CUR.replace('## Plan', '## Plan ##') }, pass, { changed: [AC_CHANGED], fraction: { unmatched: 2, larger: 10 } }],
    ['unclosed', { current: `${SCOPE_CUR}\n${fence}\nopen\n` }, hold, { rules: ['unclosed-fence'] }],
    ['moved', { current: SCOPE_PREV.replace('## Plan\n1. Build it (AC1, AC2).\n\n', '').concat('\n## Plan\n1. Build it (AC1, AC2).\n') }, hold, { rules: ['unchanged'], fraction: { unmatched: 0, larger: 10 } }],
    ['near id', { previous: withNotes(SCOPE_PREV, 'Mentions AC20 only.'), current: withNotes(SCOPE_CUR, 'Mentions AC20 only.') }, pass, { touched: [PLAN_AC2] }],
    ['lower-case id', { previous: withNotes(SCOPE_PREV, 'Mentions ac2 only.'), current: withNotes(SCOPE_CUR, 'Mentions ac2 only.') }, pass, { touched: [PLAN_AC2, { key: '## Notes', by: ['ac2'] }] }],
    ['mixed runs', { previous: PREV_MIX, current: CUR_MIX }, pass, { fraction: { unmatched: 1, larger: 10 }, touched: [PLAN_AC2, { key: '## Notes', by: ['aa', 'bb', 'cc', 'ee', 'ac2'] }] }],
    ['renamed parent', { previous: atEndOfNotes(SCOPE_PREV, '\n### Sub\nOne.\n'), current: atEndOfNotes(SCOPE_CUR, '\n### Sub\nOne.\n').replace('## Notes', '## Remarks') }, pass, {
      changed: [AC_CHANGED, changedOf('## Remarks', 'added', 2, 0), changedOf('## Remarks > ### Sub', 'added', 2, 0), changedOf('## Notes', 'removed', 0, 2), changedOf('## Notes > ### Sub', 'removed', 0, 2)],
      fraction: { unmatched: 2, larger: 12 }, touched: [PLAN_AC2],
    }],
    ['setext', { current: atEndOfNotes(SCOPE_CUR, 'Extra\n---\n') }, pass, { changed: [AC_CHANGED, changedOf('## Notes', 'changed', 2, 0)], fraction: { unmatched: 3, larger: 12 } }],
    ['CRLF', { previous: SCOPE_PREV.replace(/\n/g, '\r\n') }, pass, { base: true }],
    ['S2 missing, S5 missing, S6 missing', {}, pass, { base: true }],
    ['S2 twice', { current: SCOPE_CUR.replace('Make the widget.\n', 'Make the widget.\n\n### Case\nTwo.\n').replace('only.\n', 'only.\n\n### Case\nOne.\n') }, pass, {
      changed: [changedOf('## Goal > ### Case', 'added', 2, 0), AC_CHANGED, changedOf('## Notes > ### Case', 'added', 2, 0)], fraction: { unmatched: 5, larger: 14 },
    }],
    ['S2 stray', { current: atEndOfNotes(SCOPE_CUR, '#### Deep\nOne.\n') }, pass, { changed: [AC_CHANGED, changedOf('## Notes', 'changed', 2, 0)], fraction: { unmatched: 3, larger: 12 } }],
    ['subheading twice', { current: atEndOfNotes(SCOPE_CUR, '\n### Case\nA.\n\n### Case\nB.\n') }, hold, { rules: ['duplicate-heading'] }],
    ['S3 missing', { previous: null }, hold, { rules: ['no-snapshot'], fraction: null }],
    ['S3 twice', { current: SCOPE_PREV }, hold, { rules: ['unchanged'], fraction: { unmatched: 0, larger: 10 } }],
    ['S3 stray', { previous: false }, hold, { rules: ['unreadable'], detail: ['unreadable', 'The factory could not read `spec-1.md`.'] }],
    ['current null', { current: null }, hold, { rules: ['unreadable'], detail: ['unreadable', 'The factory could not read `spec.md`.'] }],
    ['since=0', job({ specRound: 1 }), null],
    ['stage spec', job({ stage: 'spec' }), null],
    ['since=max', job({ specRound: Number.MAX_SAFE_INTEGER }), pass, { round: Number.MAX_SAFE_INTEGER, since: Number.MAX_SAFE_INTEGER - 1 }],
    ['since=max+1', job({ specRound: 2 ** 53 }), null],
    ['round string', job({ specRound: '2' }), null],
    ['unmatched=0', { current: SCOPE_PREV.replace('- [ ] AC1: the widget exists.\n- [ ] AC2: the widget is blue.', '- [ ] AC2: the widget is blue.\n- [ ] AC1: the widget exists.') }, pass, { changed: [changedOf('## Acceptance criteria', 'changed', 0, 0)], fraction: { unmatched: 0, larger: 10 }, touched: [] }],
    ['unmatched=max', { current: NEW_EVERYWHERE, cfg: thresholdCfg(1) }, pass, { fraction: { unmatched: 10, larger: 10 }, changedCount: 9 }],
    ['larger=0', { previous: '', current: '' }, hold, { rules: ['empty-spec'] }],
    ['larger=max', { previous: atEndOfNotes(SCOPE_PREV, FILLER), current: atEndOfNotes(SCOPE_CUR, FILLER) }, pass, { changed: [AC_CHANGED], fraction: { unmatched: 1, larger: 100_010 }, touched: [PLAN_AC2] }],
    ['R1 edge', { current: SCOPE_EDGE }, pass, { fraction: { unmatched: 4, larger: 10 }, touched: [{ key: '## Plan', by: ['ac1', 'ac2'] }] }],
    ['R1 past', { current: SCOPE_PAST }, hold, { rules: ['over-threshold'] }],
    ['S4 missing', { cfg: {} }, hold, { rules: ['config'], threshold: null }],
    ['S4 twice', { cfg: thresholdCfg(0.5) }, pass, { threshold: 0.5 }],
    ['S4 stray', { cfg: { ...DEFAULT_CONFIG, grill: {}, fullReadAbove: 0.4 } }, hold, { rules: ['config'] }],
    ['threshold=0', { cfg: thresholdCfg(0) }, hold, { rules: ['over-threshold'], detail: ['over-threshold', IS_0] }],
    ['threshold=max+1', { cfg: thresholdCfg(1.5) }, hold, { rules: ['config'] }],
    ['threshold string', { cfg: thresholdCfg('0.4') }, hold, { rules: ['config'] }],
    ['threshold -0', { cfg: thresholdCfg(-0) }, hold, { rules: ['over-threshold'], detail: ['over-threshold', IS_0] }],
    ['threshold 1 unchanged', { current: SCOPE_PREV, cfg: thresholdCfg(1) }, hold, { rules: ['unchanged'], fraction: { unmatched: 0, larger: 10 } }],
    ['S5 twice', { designBefore: '# Design\nX.\n', designNow: '# Design\nX.\n' }, pass],
    ['S5 stray', { designNow: '# Design\n' }, hold, { rules: ['design-changed'], detail: ['design-changed', '`design.md` has no copy from round 1 to compare (the round may predate design copies), so it counts as changed.'] }],
    ['design whitespace', { designBefore: '# Design\nX.\n', designNow: '# Design\n\n  X.  \n' }, pass],
    ['design removed', { designBefore: '# Design\nX.\n', designNow: null }, hold, { rules: ['design-changed'], detail: ['design-changed', '`design.md` was removed since round 1.'] }],
    ['design false', { designNow: false }, hold, { rules: ['unreadable'], detail: ['unreadable', 'The factory could not read `design.md`.'] }],
    ['S6 twice', job({ mistakes: [...SCOPE_JOB.mistakes, { kind: 'human-answer', at: at('00:10') }, { kind: 'human-answer', at: at('00:20') }] }), pass],
    ['S6 stray', job({ mistakes: [{ kind: 'human-answer', at: 'not a date' }] }), hold, { rules: ['human-feedback'], detail: ['human-feedback', "The factory could not tell whether a human gave feedback since round 1's spec check began."] }],
    ['at start', job({ mistakes: [{ kind: 'human-correction', at: at('01:00') }] }), hold, { rules: ['human-feedback'] }],
    ['acceptance text', job({ mistakes: [{ kind: 'human-answer', at: at('02:30'), detail: 'The human accepted every recommended answer in grill-1.md.' }] }), hold, { rules: ['human-feedback'] }],
    ['one grill visit', job({ history: [SCOPE_JOB.history[4]] }), hold, { rules: ['human-feedback'] }],
    ['mistakes null', job({ mistakes: null }), hold, { rules: ['human-feedback'] }],
    ['first grill never', grillAt(2, 'never'), hold, { rules: ['human-feedback'] }],
    ['last grill never', grillAt(4, 'never'), pass, { base: true }],
    ['string mistake', job({ mistakes: [...SCOPE_JOB.mistakes, 'human-answer'] }), pass, { base: true }],
    ['repeated line', { previous: REP_PREV, current: REP_CUR }, pass, { changed: [changedOf('## Notes', 'changed', 2, 0)], fraction: { unmatched: 2, larger: 12 }, touched: [{ key: '## Acceptance criteria', by: ['ac1'] }, { key: '## Plan', by: ['ac1'] }] }],
    ['added subsection', { previous: SUB_PREV, current: SUB_CUR }, pass, { changed: [changedOf('## AC7 cases > ### Sub', 'added', 2, 0)], fraction: { unmatched: 2, larger: 7 }, touched: [] }],
    ['forged', { current: FORGED }, pass, { changed: [AC_CHANGED, changedOf('## (before the first heading)', 'added', 2, 0)], fraction: { unmatched: 3, larger: 12 }, touched: [PLAN_AC2] }],
    ['dup', { previous: DUP_PREV, current: DUP_CUR }, hold, { rules: ['duplicate-heading'], fraction: null }],
    ['case', { current: CASE_CUR }, hold, { rules: ['duplicate-heading'], fraction: null }],
    ['previous empty', { previous: '' }, hold, { rules: ['empty-spec'], fraction: null }],
    ['previous blank', { previous: '\n\n\n' }, hold, { rules: ['empty-spec'], fraction: null }],
  ];
  for (const [name, { cfg, ...change }, expected, note = {}] of rows) {
    const scope = scopeOf(change, cfg ?? DEFAULT_CONFIG);
    assert.equal(scope?.read ?? null, expected, name);
    if (expected === null) continue;
    assert.ok(scope, name);
    if (note.base) assert.deepEqual(scope, SCOPE_BASE, name);
    if (expected === pass) assert.deepEqual(rulesOf(scope), [], name);
    else assert.deepEqual([rulesOf(scope), scope.changed, scope.touched], [note.rules, [], []], name);
    for (const key of ['fraction', 'changed', 'touched', 'threshold', 'round', 'since'] as const) if (key in note) assert.deepEqual(scope[key], note[key], `${name}: ${key}`);
    if ('changedCount' in note) assert.equal(scope.changed.length, note.changedCount, name);
    if (note.detail) assert.equal(detailOf(scope, note.detail[0]), note.detail[1], name);
  }
});

/** What a decideSpecScope probe row expects besides the read: each key it names is compared. */
interface ScopeNote {
  base?: boolean;
  rules?: string[];
  fraction?: SpecScope['fraction'];
  changed?: SectionChange[];
  touched?: TouchedSection[];
  threshold?: number | null;
  round?: number;
  since?: number;
  changedCount?: number;
  detail?: [rule: string, detail: string];
}
/** One decideSpecScope probe row: its name, the fields laid over SCOPE_INPUT (cfg is the config), the read it gives (null for no scope) and the note. */
type ScopeRow = [name: string, change: Record<string, unknown>, expected: string | null, note?: ScopeNote];

test('the scope decision and its readers are anchors, right after listedEarlierItems (#254 AC16)', () => {
  const { anchors } = DEFAULT_CONFIG.probes;
  const at = anchors.indexOf('listedEarlierItems');
  assert.deepEqual(anchors.slice(at + 1, at + 5), ['decideSpecScope', 'specSectionDiff', 'touchedSections', 'fullReadAbove']);
});

test('the run-claim readers are anchors, straight before specCriteria (#243 AC16)', () => {
  const { anchors } = DEFAULT_CONFIG.probes;
  const at = anchors.indexOf('specCriteria');
  assert.deepEqual(anchors.slice(at - 3, at), ['unbackedRunClaims', 'RUNNER_WORDS', 'RUN_EVIDENCE']);
});

test('specSubstance is an anchor, directly after decideLoopStall (#246 AC16)', () => {
  const { anchors } = DEFAULT_CONFIG.probes;
  assert.equal(anchors[anchors.indexOf('decideLoopStall') + 1], 'specSubstance');
  assert.equal(anchors.filter((a) => a === 'specSubstance').length, 1);
});

test('research notes: DEFAULT_CONFIG.notes sits after atlas (#320 AC22)', () => {
  assert.deepEqual(DEFAULT_CONFIG.notes, { freshDays: 90, maxBytes: 8000 });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('atlas') + 1], 'notes');
});

const RECUR_BRIEF_SECTION = [
  '## Earlier fixes of this bug', '',
  'This bug has been fixed 2 times before and came back. The earlier fixes did not hold. Find out why each one did not hold, from its pull request and the files it changed, before you design or build a new one.', '',
  '- `e1`: merged 2026-01-05, issue #7, PR #40 `https://example.invalid/o/r/pull/40`, linked by the same issue. Title: `Crash on save`. Changed: `src/save.js`, `factory/lib/core.mts`.',
  '- `e2`: merged 2026-02-01, issue #9, PR #41 `https://example.invalid/o/r/pull/41`, linked by the same issue and the same Factory-Source key. Title: `Crash on save again`. Changed: `src/save.js`.',
  '- `e3`: rejected 2026-01-25, issue #9, linked by the same issue. Title: `Save fix attempt`. Its changed files were not recorded.', '',
  '### Earlier jobs that changed the same files (not counted as this bug)', '',
  '- `e4`: merged 2026-03-01, issue #12, PR #50 `https://example.invalid/o/r/pull/50`, linked by shared files. Title: `Faster load`. Shared files: `src/save.js`.', '',
  '',
].join('\n');

test('recurring bugs: every brief lists the earlier fixes after the atlas and notes pointers (#112 AC12)', () => {
  for (const role of [null, ...BRIEF_ROLES]) assert.equal(recurSection(RECUR_RECORD, role), RECUR_BRIEF_SECTION, role ?? undefined);
  const text = renderBrief({ ...briefJob, recurrence: RECUR_RECORD }, [briefLesson], DEFAULT_CONFIG, [], null, null, null, true, true);
  assert.ok(text.indexOf('## Repo atlas') < text.indexOf('## Research notes'));
  assert.ok(text.indexOf('## Research notes') < text.indexOf('## Earlier fixes of this bug'));
  const odd = { id: 'x`y', outcome: 'other', at: 'soon', link: ['files', 'constructor', 'issue'], paths: [], title: 'a\nb', pr: 3, prUrl: 5 };
  const bare = recurSection({ ...RECUR_RECORD, fixes: [odd], attempts: [], related: [] });
  assert.ok(bare.includes('- ``x`y``:, PR #3, linked by shared files and the same issue. Title: `a b`. Changed: none.\n'), bare);
});

test('design triggers: the default lists, the key order and the comment (AC1)', () => {
  assert.deepEqual(DEFAULT_CONFIG.designTriggers, {
    paths: [],
    surfaces: ['data', 'auth', 'shared-state'],
    keywords: ['schema change', 'schema changes', 'schema migration', 'schema migrations', 'database schema', 'database migration',
      'database migrations', 'alter table', 'drop table', 'drop column', 'add column', 'rename column'],
  });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('frontPage') + 1], 'designTriggers');
  assert.ok(trigSource().includes('A job whose classification, expected files or issue text hits one of these gets the design stage and a human plan review, whatever its type, risk, pain or lane (decideDesignTriggers). [] turns that trigger off; a list with any invalid entry falls back to its default.'));
});

// ---------------------------------------------------------------- the tracker and code host a config chooses (#129)

test('the tracker and code host types and their defaults (#129 AC1)', () => {
  assert.deepEqual(TRACKER_TYPES, ['github', 'fake', 'jira', 'gitlab', 'azure']);
  assert.deepEqual(CODE_HOST_TYPES, ['github', 'gitlab', 'azure']);
  assert.deepEqual(DEFAULT_CONFIG.tracker, { commandPrefix: '/factory', trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'], type: 'github', trace: 'stages' });
  assert.deepEqual(DEFAULT_CONFIG.codeHost, { type: 'github' });
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('tracker') + 1], 'codeHost');
  assert.equal(keys[keys.indexOf('codeHost') + 1], 'approval');
  assert.deepEqual(keys.slice(-2), ['growth', 'runner']);
});

test('hostChoice reads each type, defaults an absent one to github and names a refused one (#129 AC2)', () => {
  const both: ReturnType<typeof hostChoice> = { tracker: 'github', codeHost: 'github', problems: [] };
  const badTracker = (shown: string): ReturnType<typeof hostChoice> => ({ tracker: null, codeHost: 'github', problems: [`tracker.type must be one of: github, fake, jira, gitlab, azure (it is ${shown}).`] });
  const rows: [cfg: unknown, expected: ReturnType<typeof hostChoice>][] = [
    [DEFAULT_CONFIG, both],
    [{}, both],
    [{ tracker: null, codeHost: 'github' }, both],
    [{ tracker: {} }, both],
    [{ tracker: { type: 'fake' } }, { tracker: 'fake', codeHost: 'github', problems: [] }],
    [{ tracker: { type: 'linear' } }, badTracker('"linear"')],
    [{ tracker: { type: 'GitHub' } }, badTracker('"GitHub"')],
    [{ tracker: { type: 'constructor' } }, badTracker('"constructor"')],
    [{ tracker: { type: null } }, badTracker('null')],
    [{ codeHost: { type: 5 } }, { tracker: 'github', codeHost: null, problems: ['codeHost.type must be one of: github, gitlab, azure (it is 5).'] }],
    [{ codeHost: { type: 'fake' } }, { tracker: 'github', codeHost: null, problems: ['codeHost.type must be one of: github, gitlab, azure (it is "fake").'] }],
    [{ tracker: { type: ['github'] }, codeHost: { type: 'bitbucket' } }, { tracker: null, codeHost: null, problems: ['tracker.type must be one of: github, fake, jira, gitlab, azure (it is ["github"]).', 'codeHost.type must be one of: github, gitlab, azure (it is "bitbucket").'] }],
  ];
  for (const [cfg, expected] of rows) assert.deepEqual(hostChoice(cfg), expected, JSON.stringify(cfg));
});

test('hostChoice never throws and reads a value that is not a plain object as github (#129 AC3)', () => {
  const both = { tracker: 'github', codeHost: 'github', problems: [] };
  for (const cfg of [null, [null], 'github', undefined, { tracker: [null] }, 0, true, [], { codeHost: 'gitlab' }]) {
    assert.deepEqual(hostChoice(cfg), both, JSON.stringify(cfg));
  }
});

test('nextStep: an agent step per stage, with the follow-up and the resume decision (#120 AC1)', () => {
  const s1 = nxStep('NX1 intake');
  assert.deepEqual(s1, { job: 'L7-demo', stage: 'intake', round: 2, specRound: 1, jobDir: '/j/L7-demo', worktree: '/w/L7-demo', kind: 'agents', parallel: false, tasks: [{ agent: 'factory-intake', model: 'fable', reviewer: null, range: null, usageStage: 'intake', prompt: NXPROMPT, followUp: { command: 'intake', args: ['L7-demo'], result: 'intake' } }], continueRun: null, freshReason: null });
  const agentRows: [name: string, agent: string, model: string, command: string, stage: string][] = [
    ['NX2 decompose', 'factory-decompose', DEFAULT_CONFIG.models.decompose, 'split', 'decompose'],
    ['NX3 design', 'factory-design', DEFAULT_CONFIG.models.design, 'design-done', 'design'],
    ['NX4 spec fresh', 'factory-spec', DEFAULT_CONFIG.models.spec, 'spec-done', 'spec'],
    ['NX7 grill', 'factory-grill', DEFAULT_CONFIG.models.grill, 'grill', 'grill'],
    ['NX6 build idle', 'factory-builder', DEFAULT_CONFIG.models.builder, 'gate', 'build'],
    ['NX11 approve', 'factory-approver', DEFAULT_CONFIG.models.approver, 'approve', 'approve'],
  ];
  for (const [name, agent, model, command, stage] of agentRows) {
    const s = agentStep(name);
    assert.deepEqual(Object.keys(s), [...NXHEAD, 'parallel', 'tasks', 'continueRun', 'freshReason'], name);
    assert.deepEqual(s.tasks, [{ agent, model, reviewer: null, range: null, usageStage: stage, prompt: NXPROMPT, followUp: { command, args: ['L7-demo'], result: stage } }], name);
  }
  assert.deepEqual([agentStep('NX4 spec fresh').freshReason, agentStep('NX6 build idle').freshReason, agentStep('NX7 grill').freshReason], ['no-run', 'idle', null]);
  assert.deepEqual([agentStep('NX5 spec continue').continueRun, agentStep('NX5 spec continue').freshReason], [{ agentRun: 'a1b2c3', idleMinutes: 2, contextTokens: 52000 }, null]);
});

/** nxStep for case `name`, checked to be an agents step. */
function agentStep(name: string): AgentStep | ReviewStep {
  const s = nxStep(name);
  assert.ok(s.kind === 'agents', `${name} gives an agents step`);
  return s;
}

test('runnerChoice: every invalid field falls back to its own default with one problem (#120 AC15)', () => {
  assert.deepEqual(DEFAULT_CONFIG.runner, { adapter: 'claude-code', command: null, permissionMode: 'auto', timeoutMinutes: { default: 45, build: 120 }, maxBudgetUsd: null, stages: {}, reviewerFamily: 'any' });
  assert.equal(Object.keys(DEFAULT_CONFIG).at(-1), 'runner');
  assert.deepEqual(ADAPTER_NAMES, ['claude-code', 'codex', 'copilot', 'gemini', 'grok', 'kiro']);
  const choice = (runner: unknown): ReturnType<typeof runnerChoice> => runnerChoice(mergeConfig(DEFAULT_CONFIG, { runner }));
  const runnerRows: [runner: unknown, problem: string | null][] = [
    [undefined, null], [{}, null], [{ foo: 1 }, null],
    ['x', 'runner must be an object (it is "x").'],
    [null, 'runner must be an object (it is null).'],
    [[], 'runner must be an object (it is []).'],
    [{ adapter: 'cursor' }, 'runner.adapter must be one of: claude-code, codex, copilot, gemini, grok, kiro (it is "cursor").'],
    [{ adapter: 7 }, 'runner.adapter must be one of: claude-code, codex, copilot, gemini, grok, kiro (it is 7).'],
    [{ command: 7 }, 'runner.command must be null or a non-empty string without control characters (it is 7).'],
    [{ permissionMode: 7 }, 'runner.permissionMode must be one of: auto, acceptEdits, dontAsk (it is 7).'],
    [{ timeoutMinutes: 'x' }, 'runner.timeoutMinutes must be an object of minutes by stage (it is "x").'],
    [{ timeoutMinutes: null }, 'runner.timeoutMinutes must be an object of minutes by stage (it is null).'],
    [{ timeoutMinutes: { build: 'x' } }, 'runner.timeoutMinutes.build must be a number of minutes above 0 and at most 1440 (it is "x").'],
    [{ timeoutMinutes: { intake: 1441 } }, 'runner.timeoutMinutes.intake must be a number of minutes above 0 and at most 1440 (it is 1441).'],
    [{ maxBudgetUsd: 0 }, 'runner.maxBudgetUsd must be null or a number above 0 (it is 0).'],
    [{ maxBudgetUsd: 'x' }, 'runner.maxBudgetUsd must be null or a number above 0 (it is "x").'],
    [{ command: '' }, 'runner.command must be null or a non-empty string without control characters (it is "").'],
    [{ command: 'a' + RUN_LF + 'b' }, 'runner.command must be null or a non-empty string without control characters (it is "a' + String.fromCharCode(92) + 'nb").'],
    [{ permissionMode: 'bypassPermissions' }, 'runner.permissionMode cannot be bypassPermissions: an unattended agent must not skip every permission check. Use auto, acceptEdits or dontAsk.'],
    [{ permissionMode: 'plan' }, 'runner.permissionMode must be one of: auto, acceptEdits, dontAsk (it is "plan").'],
    [{ timeoutMinutes: { default: 0 } }, 'runner.timeoutMinutes.default must be a number of minutes above 0 and at most 1440 (it is 0).'],
    [{ timeoutMinutes: { constructor: 5 } }, 'runner.timeoutMinutes has an unknown key "constructor"; use default or a stage: intake, decompose, design, spec, grill, acceptance, build, review, approve.'],
    [{ maxBudgetUsd: -1 }, 'runner.maxBudgetUsd must be null or a number above 0 (it is -1).'],
  ];
  for (const [runner, problem] of runnerRows) {
    const r = choice(runner);
    assert.deepEqual(r.problems, problem === null ? [] : [problem], JSON.stringify(runner));
    assert.deepEqual(r.runner, DEFAULT_CONFIG.runner, JSON.stringify(runner));
  }
  assert.deepEqual(choice({ adapter: 'cursor', permissionMode: 'plan', timeoutMinutes: { build: 'x', review: 30 }, maxBudgetUsd: 2 }), {
    runner: { adapter: 'claude-code', command: null, permissionMode: 'auto', timeoutMinutes: { default: 45, build: 120, review: 30 }, maxBudgetUsd: 2, stages: {}, reviewerFamily: 'any' },
    problems: ['runner.adapter must be one of: claude-code, codex, copilot, gemini, grok, kiro (it is "cursor").', 'runner.permissionMode must be one of: auto, acceptEdits, dontAsk (it is "plan").', 'runner.timeoutMinutes.build must be a number of minutes above 0 and at most 1440 (it is "x").'],
  });
  assert.deepEqual(choice({ command: '/opt/claude', permissionMode: 'dontAsk', timeoutMinutes: { intake: 0.02 } }).runner, { ...DEFAULT_CONFIG.runner, command: '/opt/claude', permissionMode: 'dontAsk', timeoutMinutes: { default: 45, build: 120, intake: 0.02 } });
});
