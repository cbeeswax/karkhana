// Tests of factory/lib/core/plan.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  acceptedPlan,
  decideDesignTriggers,
  decideTicketIntake,
  decideTrackerChildIntake,
  designTriggerText,
  jobFiles,
  mergeConfig,
  planJob,
  renderBrief,
  renderBriefs,
  renderPrescopedIntake,
} from '../factory/lib/core.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Classification, DesignTrigger, PlanInput } from '../factory/lib/core/plan.mts';
import { assertLinear } from './hostile-inputs.mts';
import { untyped } from './untyped.mts';
import {
  AC_CFG,
  B,
  CLS,
  CLS_MSG,
  FP,
  LANE,
  LF,
  MAX,
  NO_CLASSIFICATION,
  P,
  PARENT,
  PLAN,
  PLAN_FAILED,
  RATED,
  RECUR_AT,
  RECUR_BUG,
  RECUR_JOBS,
  TKT,
  at,
  block,
  cfg,
  entry,
  facts,
  fires,
  fpOf,
  invalid,
  j,
  name,
  on,
  probe,
  rated,
  skipped,
  split,
  ticket,
  without,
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
/** Does an intake decision skip intake? */
const skips = <T extends { skip: boolean }>(d: T): d is Extract<T, { skip: true }> => d.skip;
/** An intake decision, checked to skip intake, so its stage and fields can be read. */
function skipping<T extends { skip: boolean }>(d: T): Extract<T, { skip: true }> {
  assert.ok(skips(d), 'the decision skips intake');
  return d;
}

test('planJob: the kind of job decides the stages', () => {
  const plan = (j: PlanInput) => planJob({ surfaces: [], pain: 'low', ...j }, cfg);
  assert.equal(plan({ type: 'feature', risk: 'low' }).design, false);
  assert.equal(plan({ type: 'feature', risk: 'medium' }).design, true);
  assert.equal(plan({ type: 'feature', risk: 'low', pain: 'high' }).design, true);
  assert.equal(plan({ type: 'bug', risk: 'high' }).design, false);
  assert.equal(plan({ type: 'bug', risk: 'low' }).specCheck, true);
  assert.equal(plan({ type: 'docs', risk: 'low' }).specCheck, false);
  assert.equal(plan({ type: 'spike', risk: 'low' }).autoMerge, false);
  assert.match(plan({ type: 'refactor', risk: 'low' }).approach, /Behaviour must not change/);
  assert.deepEqual(plan({ type: 'feature', risk: 'medium' }).stages.slice(0, 4), ['intake', 'design', 'spec', 'spec check']);
});

test('acceptedPlan gives the fields and first stage an accepted intake assigns (AC4)', () => {
  const accepted = acceptedPlan(CLS, DEFAULT_CONFIG);
  assert.deepEqual(accepted, {
    stage: 'design',
    fields: {
      type: 'feature', risk: 'medium', pain: 'low', surfaces: ['logic', 'api'],
      reviewers: [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }, { name: 'security', model: 'sonnet' }],
      planReview: false,
      plan: {
        design: true, specCheck: true, autoMerge: true,
        approach: DEFAULT_CONFIG.playbooks.feature.approach, skills: DEFAULT_CONFIG.playbooks.feature.skills,
        stages: ['intake', 'design', 'spec', 'spec check', 'build', 'gate', 'review (code, qa, security)', 'approve'],
      },
    },
  });
  assert.deepEqual(Object.keys(accepted.fields), ['type', 'risk', 'pain', 'surfaces', 'reviewers', 'planReview', 'plan']);
  assert.deepEqual(Object.keys(accepted.fields.plan), ['design', 'specCheck', 'autoMerge', 'approach', 'skills', 'stages']);
  assert.notEqual(accepted.fields.surfaces, CLS.surfaces);
  assert.equal(acceptedPlan({ type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] }).stage, 'spec');
});

test('decideTicketIntake plans a pre-scoped ticket without the intake stage (AC6)', () => {
  const { fields } = acceptedPlan(CLS, DEFAULT_CONFIG);
  const decided = decideTicketIntake(TKT, DEFAULT_CONFIG);
  assert.deepEqual(decided, {
    skip: true,
    stage: 'design',
    fields: { ...fields, plan: { ...fields.plan, stages: ['design', 'spec', 'spec check', 'build', 'gate', 'review (code, qa, security)', 'approve'] }, classifiedBy: 'decompose' },
  });
  assert.deepEqual(Object.keys(decided.fields), ['type', 'risk', 'pain', 'surfaces', 'reviewers', 'planReview', 'plan', 'classifiedBy']);
  assert.equal(planJob(CLS).stages[0], 'intake');
  assert.equal(decided.fields.plan.stages[0], 'design');
});

test('decideTicketIntake runs intake for a ticket without a classification (AC8)', () => {
  for (const ticket of [{ ...TKT, classification: undefined }, { key: 'api' }, { key: 'api', type: 'bug', risk: 'low', pain: 'low', surfaces: [] }, Object.create({ classification: CLS }), null, [null], 'api', undefined]) {
    assert.deepEqual(decideTicketIntake(ticket), NO_CLASSIFICATION, String(ticket));
  }
});

test('decideTicketIntake runs intake for an invalid classification, with validateTickets\' messages (AC9)', () => {
  assert.deepEqual(decideTicketIntake({ classification: null }), invalid(CLS_MSG.notObject));
  assert.deepEqual(decideTicketIntake({ classification: [null] }), invalid(CLS_MSG.notObject));
  assert.deepEqual(decideTicketIntake({ classification: { type: 'feature', risk: 'medium', surfaces: [] } }), invalid('"classification" is missing "pain".'));
});

test('decideTicketIntake runs intake when no plan can be made, and an invalid classification wins (AC10)', () => {
  assert.deepEqual(untyped(decideTicketIntake, TKT, null), PLAN_FAILED);
  assert.deepEqual(untyped(decideTicketIntake, TKT, { routing: null }), PLAN_FAILED);
  assert.deepEqual(untyped(decideTicketIntake, { classification: { ...CLS, risk: 'severe' } }, null), invalid(CLS_MSG.risk));
});

test('renderPrescopedIntake writes an intake.md that says no intake agent ran (AC11)', () => {
  const LF = String.fromCharCode(10);
  const text = renderPrescopedIntake({ title: `Billing${LF}API`, key: 'api', parentId: 'L1-rebuild-billing', parentTitle: 'Rebuild billing', classification: CLS });
  assert.equal(text, [
    '# Intake: Billing API',
    '',
    '**Decision:** accept (pre-scoped: no intake agent ran)',
    '**Type:** feature',
    '**Risk:** medium',
    '**Pain:** low',
    '**Surfaces:** logic, api',
    '',
    '## Summary',
    'This job is ticket "api" of job L1-rebuild-billing (Rebuild billing). Its type, risk, pain and surfaces came from that job\'s decompose ticket, recorded in the parent\'s job.json. No intake agent checked this request against the code: treat issue.md as the request, not as verified findings, and check its claims yourself.',
    '',
    '## Scope',
    '- In: what issue.md describes.',
    '- Out: what issue.md lists as out of scope, and the other tickets of job L1-rebuild-billing.',
    '',
    '## Risks and open questions',
    'The decompose agent rated this ticket and no intake agent reviewed the rating. If the work is riskier than rated, or touches surfaces it does not list, say so in your own output: the gate adds reviewers for surfaces the diff touches, but nothing raises the risk.',
    '',
  ].join(LF));
  const empty = renderPrescopedIntake({ title: 'Billing API', key: 'api', parentId: 'L1-rebuild-billing', parentTitle: 'Rebuild billing', classification: { ...CLS, surfaces: [] } });
  assert.ok(empty.split(LF).includes('**Surfaces:** nothing flagged'));
  const blank = renderPrescopedIntake({ title: null, key: undefined, parentId: `  L1${LF}${LF}x  `, parentTitle: 'Rebuild billing', classification: CLS });
  assert.ok(blank.startsWith(`# Intake:${LF}`), 'null is the empty text');
  assert.ok(blank.includes('ticket "" of job L1 x (Rebuild billing)'), 'undefined is the empty text, and white space collapses');
  assert.deepEqual(jobFiles({ intake: text, issue: 'Edit factory/lib/core.mts.' }), ['factory/lib/core.mts']);
});

test('probes beyond the spec: decideTicketIntake holds on keys, values and objects JSON or a hand edit could bring', () => {
  const call = (classification: unknown) => decideTicketIntake({ key: 'api', classification });
  const circular: { self?: unknown } = {};
  circular.self = circular;
  const boom = () => { throw new Error('boom'); };
  const rows: [string, unknown, unknown][] = [
    ['a __proto__ key from JSON.parse', decideTicketIntake(JSON.parse('{"classification":{"type":"feature","risk":"medium","pain":"low","surfaces":[],"__proto__":{"risk":"low"}}}')), invalid(CLS_MSG.unknownKeys('"__proto__"'))],
    ['a surface with a zero-width space', call({ ...CLS, surfaces: [`logic${String.fromCharCode(0x200b)}`] }), invalid(CLS_MSG.unknownSurfaces(JSON.stringify(`logic${String.fromCharCode(0x200b)}`)))],
    ['a surface JSON cannot write', call({ ...CLS, surfaces: [circular] }), invalid(CLS_MSG.unknownSurfaces('object'))],
    ['a getter that throws', call({ ...CLS, get risk() { return boom(); } }), PLAN_FAILED],
    ['a ticket whose every lookup throws', decideTicketIntake(new Proxy({}, { has: boom, getOwnPropertyDescriptor: boom })), PLAN_FAILED],
  ];
  for (const [probe, actual, expected] of rows) assert.deepEqual(actual, expected, probe);
  assert.equal(call(Object.freeze({ ...CLS })).skip, true, 'a frozen classification is read, not changed');
});
const DOCS_RATED: Classification = { type: 'docs', risk: 'low', pain: 'low', surfaces: ['docs'] };
// A tracker-split parent with one filed child: issue 101, ticket api, rated.
const ONE = { id: '7-add-a', title: 'Add a', issue: 7, stage: 'split', children: { api: 101 }, childClassifications: { api: RATED } };
const NO_PARENT = { skip: false, rule: 'no-parent' };
const LOOKUP_FAILED = { skip: false, rule: 'lookup-failed', problems: ['The split jobs could not be read, so the issue goes through intake.'] };
const ambiguous = (claims: string) => ({ skip: false, rule: 'ambiguous-parent', problems: [`Issue #101 is recorded as a child by more than one split: ${claims}.`] });
const alreadyRan = (job: string) => ({ skip: false, rule: 'already-run', problems: [`Issue #101 already ran as job ${job}, so it goes through intake again.`] });
const unrated = (key: string) => ({ skip: false, rule: 'no-classification', problems: [`Job 7-add-a recorded no classification for ticket "${key}".`] });

test('decideTrackerChildIntake: a recorded child skips intake (AC1)', () => {
  const api = decideTrackerChildIntake(101, [PARENT]);
  assert.deepEqual(api, skipped(PARENT, 'api', RATED));
  assert.equal(api.stage, 'spec');
  assert.deepEqual(api.parent, { id: '7-add-a', title: 'Add a', issue: 7 });
  assert.equal(api.key, 'api');
  assert.deepEqual(api.fields, skipping(decideTicketIntake({ classification: RATED }, DEFAULT_CONFIG)).fields);
  assert.equal(api.fields.classifiedBy, 'decompose');
  assert.deepEqual(api.fields.plan.stages, ['spec', 'spec check', 'build', 'gate', 'review (code, qa)', 'approve']);
  const docs = decideTrackerChildIntake(102, [PARENT]);
  assert.deepEqual(docs, skipped(PARENT, 'docs', PARENT.childClassifications.docs));
  assert.equal(docs.stage, 'design');
  assert.deepEqual(Object.keys(api), ['skip', 'stage', 'fields', 'parent', 'key', 'classification']);
});

test('decideTrackerChildIntake round-trips a recorded rating with the caller\'s config (AC2)', () => {
  const cfg: Config = { ...DEFAULT_CONFIG, planReview: 'always' };
  const P: unknown = JSON.parse(JSON.stringify(PARENT));
  const d = decideTrackerChildIntake(101, [P], cfg);
  assert.equal(d.skip, true);
  assert.deepEqual(d.classification, RATED);
  assert.deepEqual(d.fields, skipping(decideTicketIntake({ classification: RATED }, cfg)).fields);
  assert.equal(d.fields.planReview, true);
  assert.equal(skipping(decideTrackerChildIntake(101, [P])).fields.planReview, false);
  const lane = skipping(decideTrackerChildIntake(101, [{ ...ONE, childClassifications: { api: DOCS_RATED } }]));
  assert.equal(lane.stage, 'spec');
  assert.equal(lane.fields.plan.specCheck, false);
  assert.equal(lane.fields.plan.design, false);
  assert.deepEqual(lane.fields.reviewers.map((r) => r.name), ['code']);
});

test('decideTrackerChildIntake: no parent means intake, silently (AC3)', () => {
  const inherited = Object.assign(Object.create({ children: { api: 101 } }), { id: '7-add-a', title: 'Add a', issue: 7, stage: 'split', childClassifications: { api: RATED } });
  const cases = [
    decideTrackerChildIntake(55, [PARENT]),
    decideTrackerChildIntake(101, []),
    decideTrackerChildIntake(101, [{ ...PARENT, stage: 'decompose' }]),
    decideTrackerChildIntake(101, [{ ...PARENT, children: { api: '101' } }]),
    decideTrackerChildIntake('101', [PARENT]),
    decideTrackerChildIntake(0, [{ ...ONE, children: { api: 0 } }]),
    decideTrackerChildIntake(-101, [{ ...ONE, children: { api: -101 } }]),
    decideTrackerChildIntake(101.5, [{ ...ONE, children: { api: 101.5 } }]),
    decideTrackerChildIntake(MAX + 1, [{ ...ONE, children: { api: MAX + 1 } }]),
    decideTrackerChildIntake(101, [{ ...ONE, issue: 101 }]),
    decideTrackerChildIntake(101, [{ ...ONE, children: '101' }]),
    decideTrackerChildIntake(101, 'x'),
    untyped(decideTrackerChildIntake, 101),
    decideTrackerChildIntake(101, [inherited]),
  ];
  cases.forEach((actual, i) => assert.deepEqual(actual, NO_PARENT, `case ${i}`));
  // A coercing match would have found ticket api and skipped.
  assert.equal(Number({ ...PARENT, children: { api: '101' } }.children.api) === 101, true);
});

test('decideTrackerChildIntake: two claims mean intake, ahead of already-run and no-classification (AC4)', () => {
  const B = { ...ONE, id: '9-add-b', issue: 9 };
  assert.deepEqual(decideTrackerChildIntake(101, [ONE, B]), ambiguous('job 7-add-a ticket "api", job 9-add-b ticket "api"'));
  assert.deepEqual(
    decideTrackerChildIntake(101, [{ ...ONE, children: { api: 101, web: 101 }, childClassifications: { api: RATED, web: RATED } }]),
    ambiguous('job 7-add-a ticket "api", job 7-add-a ticket "web"'),
  );
  const three = [ONE, B, { ...ONE, id: '8-add-c', issue: 8, childClassifications: {} }, { id: '101-billing-api', issue: 101, stage: 'merged' }];
  assert.deepEqual(decideTrackerChildIntake(101, three), ambiguous('job 7-add-a ticket "api", job 9-add-b ticket "api", job 8-add-c ticket "api"'));
});

test('decideTrackerChildIntake: a child that already ran goes through intake (AC5)', () => {
  assert.deepEqual(decideTrackerChildIntake(101, [ONE, { id: '101-billing-api', issue: 101, stage: 'rejected' }]), alreadyRan('101-billing-api (stage rejected)'));
  const two = [{ id: '101-billing-api', issue: 101, stage: 'merged' }, ONE, { id: '101-billing-api-r2', issue: 101, stage: 'rejected' }];
  assert.deepEqual(decideTrackerChildIntake(101, two), alreadyRan('101-billing-api (stage merged)'));
  assert.deepEqual(decideTrackerChildIntake(101, [ONE, { id: '55-other', issue: 55, stage: 'build' }]), skipped(ONE, 'api', RATED));
});

test('decideTrackerChildIntake: no recorded rating means intake (AC6)', () => {
  assert.deepEqual(decideTrackerChildIntake(103, [PARENT]), unrated('ui'));
  const values = [null, [RATED], 'x', { api: undefined }, { web: RATED }, Object.create({ api: RATED })];
  assert.deepEqual(decideTrackerChildIntake(101, [without(ONE, 'childClassifications')]), unrated('api'));
  for (const childClassifications of values) {
    assert.deepEqual(decideTrackerChildIntake(101, [{ ...ONE, childClassifications }]), unrated('api'), String(childClassifications));
  }
  assert.deepEqual(decideTrackerChildIntake(101, [{ ...ONE, children: { constructor: 101 }, childClassifications: {} }]), unrated('constructor'));
});

test('decideTrackerChildIntake: an unusable recorded rating means intake, with decideTicketIntake\'s messages (AC7)', () => {
  const rated = (api: unknown) => [{ ...ONE, childClassifications: { api } }];
  const notObject = invalid('"classification" must be an object with type, risk, pain and surfaces, or be left out.');
  assert.deepEqual(decideTrackerChildIntake(101, rated(null)), notObject);
  assert.deepEqual(decideTrackerChildIntake(101, rated([null])), notObject);
  assert.deepEqual(decideTrackerChildIntake(101, rated({ ...RATED, risk: 'severe' })), invalid('"classification.risk" must be one of: low, medium, high.'));
  assert.deepEqual(untyped(decideTrackerChildIntake, 101, [ONE], null), PLAN_FAILED);
});

test('decideTrackerChildIntake: odd inputs never make it throw (AC8)', () => {
  for (const actual of [untyped(decideTrackerChildIntake, null), untyped(decideTrackerChildIntake, [null]), decideTrackerChildIntake(101, null), decideTrackerChildIntake(101, [null])]) {
    assert.deepEqual(actual, NO_PARENT);
  }
  assert.deepEqual(decideTrackerChildIntake(101, [null, 'x', [ONE], ONE]), skipped(ONE, 'api', RATED));
  const throwingChildren = { id: '7-add-a', title: 'Add a', issue: 7, stage: 'split', get children() { throw new Error('x'); } };
  assert.deepEqual(decideTrackerChildIntake(101, [throwingChildren]), LOOKUP_FAILED);
  const throwingRating = { ...ONE, childClassifications: { get api() { throw new Error('x'); } } };
  assert.deepEqual(decideTrackerChildIntake(101, [throwingRating]), LOOKUP_FAILED);
  assert.deepEqual(decideTrackerChildIntake(101, [{ ...ONE, get title() { throw new Error('x'); } }]), LOOKUP_FAILED);
  const throwingRisk = { ...ONE, childClassifications: { api: { type: 'bug', pain: 'low', surfaces: ['logic'], get risk() { throw new Error('x'); } } } };
  assert.deepEqual(decideTrackerChildIntake(101, [throwingRisk]), PLAN_FAILED);
});

test('renderPrescopedIntake names a tracker child and warns its issue may have been edited (AC9)', () => {
  const LF = String.fromCharCode(10);
  const facts = { title: 'Billing API', key: 'api', parentId: '7-add-a', parentTitle: 'Add a', parentIssue: 7, issue: 101, classification: RATED };
  const summary = 'This job is issue #101, ticket "api" of job 7-add-a (Add a), filed from issue #7. Its type, risk, pain and surfaces came from that job\'s decompose ticket, recorded in the parent\'s job.json. No intake agent checked this request against the code: treat issue.md as the request, not as verified findings, and check its claims yourself. issue.md is the issue as it reads on the tracker now, and it may have been edited after the ticket was rated: if it asks for more than the rating covers, say so in your own output.';
  const block = (line: string) => [
    '# Intake: Billing API',
    '',
    '**Decision:** accept (pre-scoped: no intake agent ran)',
    '**Type:** bug',
    '**Risk:** low',
    '**Pain:** low',
    '**Surfaces:** logic',
    '',
    '## Summary',
    line,
    '',
    '## Scope',
    '- In: what issue.md describes.',
    '- Out: what issue.md lists as out of scope, and the other tickets of job 7-add-a.',
    '',
    '## Risks and open questions',
    'The decompose agent rated this ticket and no intake agent reviewed the rating. If the work is riskier than rated, or touches surfaces it does not list, say so in your own output: the gate adds reviewers for surfaces the diff touches, but nothing raises the risk.',
    '',
  ].join(LF);
  assert.equal(renderPrescopedIntake(facts), block(summary));
  const noParentIssue = block(summary.replace(', filed from issue #7.', '.'));
  assert.ok(noParentIssue.includes('This job is issue #101, ticket "api" of job 7-add-a (Add a). Its type'));
  for (const parentIssue of [null, undefined, '']) assert.equal(renderPrescopedIntake({ ...facts, parentIssue }), noParentIssue, String(parentIssue));
  assert.equal(renderPrescopedIntake(without(facts, 'parentIssue')), noParentIssue);
  assert.ok(renderPrescopedIntake({ ...facts, parentIssue: 0 }).includes('(Add a), filed from issue #0. Its type'));
  const local = { title: 'Billing API', key: 'api', parentId: 'L1-rebuild-billing', parentTitle: 'Rebuild billing', classification: RATED };
  for (const issue of [null, undefined, '']) assert.equal(renderPrescopedIntake({ ...local, issue, parentIssue: 7 }), renderPrescopedIntake(local), String(issue));
});

test('boundary probes: decideTrackerChildIntake skips intake only for one recorded, rated, unrun child (AC22)', () => {
  const call = (jobs: unknown) => decideTrackerChildIntake(101, jobs);
  const PLAN = PLAN_FAILED;
  const inherited = Object.assign(Object.create({ children: { api: 101 } }), { id: '7-add-a', title: 'Add a', issue: 7, stage: 'split', childClassifications: { api: RATED } });
  const withTickets = { ...ONE, tickets: [] };
  const rows: [string, unknown, unknown][] = [
    ['S1 missing: []', call([]), NO_PARENT],
    ['S1 missing: no jobs', untyped(decideTrackerChildIntake, 101), NO_PARENT],
    ['S1 missing: null issue', untyped(decideTrackerChildIntake, null), NO_PARENT],
    ['S1 missing: no childClassifications', call([without(ONE, 'childClassifications')]), unrated('api')],
    ['S1 missing: childClassifications null', call([{ ...ONE, childClassifications: null }]), unrated('api')],
    ['S1 twice: two jobs', call([ONE, { ...ONE, id: '9-add-b', issue: 9 }]), ambiguous('job 7-add-a ticket "api", job 9-add-b ticket "api"')],
    ['S1 twice: one job listed twice', call([ONE, ONE]), ambiguous('job 7-add-a ticket "api", job 7-add-a ticket "api"')],
    ['S1 twice: two keys', call([{ ...ONE, children: { api: 101, web: 101 }, childClassifications: { api: RATED, web: RATED } }]), ambiguous('job 7-add-a ticket "api", job 7-add-a ticket "web"')],
    ['S1 stray: already merged', call([ONE, { id: '101-billing-api', issue: 101, stage: 'merged' }]), alreadyRan('101-billing-api (stage merged)')],
    ['S1 stray: another issue ran', call([ONE, { id: '55-other', issue: 55, stage: 'build' }]), skipped(ONE, 'api', RATED)],
    ['S1 stray: parent at decompose', call([{ ...ONE, stage: 'decompose' }]), NO_PARENT],
    ['S1 stray: tickets field', call([{ ...ONE, tickets: [] }]), skipped(withTickets, 'api', RATED)],
    ['S1 stray: non-plain entries', call([null, 'x', [ONE], ONE]), skipped(ONE, 'api', RATED)],
    ['S1 stray: [null] issue', untyped(decideTrackerChildIntake, [null]), NO_PARENT],
    ['S1 stray: [null] jobs', call([null]), NO_PARENT],
    ['S1 stray: children a string', call([{ ...ONE, children: '101' }]), NO_PARENT],
    ['S1 stray: inherited children', call([inherited]), NO_PARENT],
    ['S1 stray: children getter throws', call([{ id: '7-add-a', title: 'Add a', issue: 7, stage: 'split', get children() { throw new Error('x'); } }]), LOOKUP_FAILED],
    ['S1 stray: title getter throws', call([{ ...ONE, get title() { throw new Error('x'); } }]), LOOKUP_FAILED],
    ['S1 stray: stage SPLIT', call([{ ...ONE, stage: 'SPLIT' }]), NO_PARENT],
    ['S1 stray: child NaN', call([{ ...ONE, children: { api: NaN } }]), NO_PARENT],
    ['S1 stray: children a Map', call([{ ...ONE, children: new Map([['api', 101]]) }]), NO_PARENT],
    ['S1 stray: null-prototype children', call([{ ...ONE, children: Object.assign(Object.create(null), { api: 101 }) }]), skipped(ONE, 'api', RATED)],
    ['S1 stray: second job merged', call([ONE, { ...ONE, id: '9-add-b', issue: 9, stage: 'merged' }]), skipped(ONE, 'api', RATED)],
    ['S1 stray: no playbooks', untyped(decideTrackerChildIntake, 101, [ONE], { ...DEFAULT_CONFIG, playbooks: {} }), PLAN],
    ['S1 stray: null config', untyped(decideTrackerChildIntake, 101, [ONE], null), PLAN],
    ['S1 stray: rating undefined', call([{ ...ONE, childClassifications: { api: undefined } }]), unrated('api')],
    ['issue any', decideTrackerChildIntake(102, [{ ...ONE, children: { api: 102 } }]), skipped(ONE, 'api', RATED)],
    ['issue string', decideTrackerChildIntake('101', [ONE]), NO_PARENT],
    ['issue fraction', decideTrackerChildIntake(101.5, [{ ...ONE, children: { api: 101.5 } }]), NO_PARENT],
    ['issue negative', decideTrackerChildIntake(-101, [{ ...ONE, children: { api: -101 } }]), NO_PARENT],
    ['issue=0', decideTrackerChildIntake(0, [{ ...ONE, children: { api: 0 } }]), NO_PARENT],
    ['issue=max', decideTrackerChildIntake(MAX, [{ ...ONE, children: { api: MAX } }]), skipped(ONE, 'api', RATED)],
    ['issue=max+1', decideTrackerChildIntake(MAX + 1, [{ ...ONE, children: { api: MAX + 1 } }]), NO_PARENT],
    ['id any', call([{ ...ONE, id: 'L9-x' }]), skipped({ ...ONE, id: 'L9-x' }, 'api', RATED)],
    ['key any', call([{ ...ONE, children: { constructor: 101 }, childClassifications: { constructor: RATED } }]), skipped(ONE, 'constructor', RATED)],
    ['key inherited name', call([{ ...ONE, children: { constructor: 101 }, childClassifications: {} }]), unrated('constructor')],
    ['rating any', call([{ ...ONE, childClassifications: { api: DOCS_RATED } }]), skipped(ONE, 'api', DOCS_RATED)],
    ['rating invalid: risk', call([{ ...ONE, childClassifications: { api: { ...RATED, risk: 'severe' } } }]), invalid('"classification.risk" must be one of: low, medium, high.')],
    ['rating invalid: extra key', call([{ ...ONE, childClassifications: { api: { ...RATED, extra: 1 } } }]), invalid('"classification" has unknown key(s): "extra". It takes only type, risk, pain and surfaces.')],
    ['rating invalid: surface twice', call([{ ...ONE, childClassifications: { api: { ...RATED, surfaces: ['logic', 'logic'] } } }]), invalid('"classification.surfaces" lists "logic" more than once.')],
    ['rating null', call([{ ...ONE, childClassifications: { api: null } }]), invalid(CLS_MSG.notObject)],
    ['rating list', call([{ ...ONE, childClassifications: [RATED] }]), unrated('api')],
    ['rated any', call([{ ...ONE, children: { web: 101 }, childClassifications: { web: RATED } }]), skipped(ONE, 'web', RATED)],
    ['rated same', call([ONE]), skipped(ONE, 'api', RATED)],
    ['rated other', call([{ ...ONE, childClassifications: { web: RATED } }]), unrated('api')],
    ['parent any', call([{ ...ONE, issue: 8 }]), skipped({ ...ONE, issue: 8 }, 'api', RATED)],
    ['parent null', call([{ ...ONE, issue: null }]), skipped({ ...ONE, issue: null }, 'api', RATED)],
    ['parent=0', call([{ ...ONE, issue: 0 }]), skipped({ ...ONE, issue: 0 }, 'api', RATED)],
    ['parent=max', call([{ ...ONE, issue: MAX }]), skipped({ ...ONE, issue: MAX }, 'api', RATED)],
    ['R3 edge', call([{ ...ONE, issue: 102 }]), skipped({ ...ONE, issue: 102 }, 'api', RATED)],
    ['R3 past', call([{ ...ONE, issue: 101 }]), NO_PARENT],
    ['child any', call([ONE]), skipped(ONE, 'api', RATED)],
    ['child=0', call([{ ...ONE, children: { api: 0 } }]), NO_PARENT],
    ['child=max', decideTrackerChildIntake(MAX, [{ ...ONE, children: { api: MAX } }]), skipped(ONE, 'api', RATED)],
    ['R1 edge', call([ONE]), skipped(ONE, 'api', RATED)],
    ['R1 past', call([{ ...ONE, children: { api: 102 } }]), NO_PARENT],
    ['R1 past: string', call([{ ...ONE, children: { api: '101' } }]), NO_PARENT],
  ];
  for (const [probe, actual, expected] of rows) assert.deepEqual(actual, expected, probe);
  assert.equal(skipping(call([{ ...ONE, childClassifications: { api: DOCS_RATED } }])).stage, 'spec', 'rating any: fast lane');
});

test('probes beyond the spec: decideTrackerChildIntake holds on proxies, JSON keys and numbers a hand edit could bring', () => {
  const call = (jobs: unknown, issue: unknown = 101) => decideTrackerChildIntake(issue, jobs);
  const boom = () => { throw new Error('boom'); };
  const rows: [string, unknown, unknown][] = [
    ['a jobs array whose every lookup throws', call(new Proxy([ONE], { get: boom })), LOOKUP_FAILED],
    ['a __proto__ child key from JSON.parse', call([JSON.parse('{"id":"7-add-a","title":"Add a","issue":7,"stage":"split","children":{"__proto__":101},"childClassifications":{"__proto__":{"type":"bug","risk":"low","pain":"low","surfaces":["logic"]}}}')]), skipped(ONE, '__proto__', RATED)],
    ['issue as a BigInt', call([{ ...ONE, children: { api: 101 } }], 101n), NO_PARENT],
    ['issue as a Number object', call([ONE], Object(101)), NO_PARENT],
    ['a rating frozen by the caller', call([{ ...ONE, childClassifications: Object.freeze({ api: Object.freeze({ ...RATED }) }) }]), skipped(ONE, 'api', RATED)],
    ['a sparse jobs array', call(Object.assign([], { 1: ONE })), skipped(ONE, 'api', RATED)],
  ];
  for (const [probe, actual, expected] of rows) assert.deepEqual(actual, expected, probe);
});
const FP_STAGES = ['intake', 'spec', 'spec check', 'build', 'gate', 'review (code)', 'approve'];
const FP_PLAN_KEYS = ['design', 'specCheck', 'autoMerge', 'approach', 'skills', 'stages'];

test('front page: planJob gives a docs job naming a front-page file the spec check, even in the fast lane (AC3)', () => {
  const p = planJob({ ...FP, files: ['README.md'] });
  assert.deepEqual([p.specCheck, p.frontPage], [true, ['README.md']]);
  assert.deepEqual([p.lane, p.design, p.planReview], [true, false, false]);
  assert.deepEqual(p.reviewers, [{ name: 'code', model: 'sonnet' }]);
  assert.deepEqual(p.stages, FP_STAGES);
  assert.equal(Object.keys(p).at(-1), 'frontPage');
  assert.deepEqual(fpOf(FP), [false, []]);
  assert.deepEqual(planJob(FP).stages, ['intake', 'spec', 'build', 'gate', 'review (code)', 'approve']);
  assert.deepEqual(fpOf({ ...FP, files: ['docs/guide.md'] }), [false, []]);
  assert.deepEqual(fpOf({ ...FP, files: ['docs/README.md'] }), [false, []], 'root-anchored, not a file name anywhere');
  assert.deepEqual(fpOf({ ...FP, risk: 'medium', files: ['README.md'] }), [true, ['README.md']]);
  assert.deepEqual(planJob({ ...FP, risk: 'medium', files: ['README.md'] }).stages, ['intake', 'spec', 'spec check', 'build', 'gate', 'review (code, security)', 'approve']);
  assert.deepEqual(fpOf({ ...FP, risk: 'medium' }), [false, []]);
  const always = merged(DEFAULT_CONFIG, { planReview: 'always' });
  assert.deepEqual(planJob({ ...FP, files: ['README.md'] }, always).stages, ['intake', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code)', 'approve']);
  assert.deepEqual(fpOf({ ...FP, type: 'chore', files: ['README.md'] }), [false, []]);
  assert.deepEqual(fpOf({ type: 'feature', risk: 'medium', pain: 'low', surfaces: ['docs'], files: ['README.md'] }), [true, []]);
  assert.deepEqual(fpOf({ ...FP, files: ['README.md'] }, { ...DEFAULT_CONFIG, specReview: false }), [false, []]);
});

test('front page: acceptedPlan stores frontPage after stages only when the rule fired (AC4)', () => {
  const docs = DEFAULT_CONFIG.playbooks.docs;
  assert.deepEqual(acceptedPlan(FP, DEFAULT_CONFIG, ['README.md']), {
    stage: 'spec',
    fields: {
      type: 'docs', risk: 'low', pain: 'low', surfaces: ['docs'], reviewers: [{ name: 'code', model: 'sonnet' }], planReview: false,
      plan: { design: false, specCheck: true, autoMerge: true, approach: docs.approach, skills: docs.skills, stages: FP_STAGES, frontPage: ['README.md'] },
    },
  });
  assert.deepEqual(Object.keys(acceptedPlan(FP, DEFAULT_CONFIG, ['README.md']).fields.plan), [...FP_PLAN_KEYS, 'frontPage']);
  for (const plan of [acceptedPlan(FP), untyped(acceptedPlan, FP, DEFAULT_CONFIG, null), acceptedPlan(FP, DEFAULT_CONFIG, ['docs/guide.md'])].map((a) => dig(a, 'fields', 'plan'))) {
    assert.ok(isPlain(plan));
    assert.equal(plan.specCheck, false);
    assert.deepEqual(Object.keys(plan), FP_PLAN_KEYS);
  }
});

test('front page: a pre-scoped ticket reads its files from its body (AC5)', () => {
  const ticket = { key: 'readme', title: 'Refresh the front page', body: 'Rewrite the opening of `README.md`.', dependsOn: [], classification: FP };
  const got = decideTicketIntake(ticket);
  assert.equal(got.skip, true);
  assert.equal(got.stage, 'spec');
  assert.deepEqual(got.fields.plan.stages, FP_STAGES.slice(1));
  assert.deepEqual(got.fields.plan.frontPage, ['README.md']);
  assert.equal(got.fields.classifiedBy, 'decompose');
  const { body, ...noBody } = ticket;
  const tickets: Record<string, unknown>[] = [{ ...ticket, body: 'Rewrite `docs/guide.md`.' }, { ...ticket, body: 7 }, noBody];
  for (const t of tickets) {
    const plan = skipping(decideTicketIntake(t)).fields.plan;
    assert.equal(plan.specCheck, false, JSON.stringify(t.body));
    assert.equal(Object.hasOwn(plan, 'frontPage'), false, JSON.stringify(t.body));
  }
});

test('planJob: a fast-lane job has no design stage, no spec check and one reviewer (AC7)', () => {
  const p = planJob(LANE, cfg);
  assert.deepEqual([p.lane, p.design, p.specCheck, p.reviewers.map((r) => r.name)], [true, false, false, ['code']]);
  assert.deepEqual(p.stages, ['intake', 'spec', 'build', 'gate', 'review (code)', 'approve']);
  assert.deepEqual(planJob(LANE, merged(cfg, { planReview: 'always' })).stages, ['intake', 'spec', 'human plan review', 'build', 'gate', 'review (code)', 'approve']);
  const forced = planJob(LANE, merged(cfg, { playbooks: { chore: { design: true, specCheck: true } } }));
  assert.deepEqual([forced.design, forced.specCheck], [false, false]);
  const medium = planJob({ ...LANE, risk: 'medium' }, cfg);
  assert.deepEqual([medium.lane, medium.reviewers.map((r) => r.name)], [false, ['code', 'qa', 'security']]);
  const accepted = acceptedPlan(LANE, cfg);
  assert.equal(accepted.stage, 'spec');
  assert.deepEqual(accepted.fields.reviewers, [{ name: 'code', model: 'sonnet' }]);
  assert.deepEqual(Object.keys(accepted.fields.plan), ['design', 'specCheck', 'autoMerge', 'approach', 'skills', 'stages']);
  const ticket = skipping(decideTicketIntake({ classification: LANE }, cfg));
  assert.deepEqual([ticket.skip, ticket.stage, ticket.fields.plan.stages], [true, 'spec', ['spec', 'build', 'gate', 'review (code)', 'approve']]);
});

test('recurring bugs: an escalated recurrence adds the design stage and the plan review, in the fast lane and under never (#112 AC8)', () => {
  const low: Classification = { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] };
  const today = planJob(low);
  assert.deepEqual(today.stages, ['intake', 'spec', 'spec check', 'build', 'gate', 'review (code, qa)', 'approve']);
  const up = planJob({ ...low, recurrence: { escalated: true } });
  assert.deepEqual(up.stages, ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa)', 'approve']);
  assert.deepEqual([up.design, up.planReview, up.specCheck, up.lane], [true, true, true, false]);
  assert.deepEqual(Object.keys(up), Object.keys(today));
  for (const recurrence of [{ escalated: false }, null, { escalated: 'true' }, [null]]) assert.deepEqual(planJob({ ...low, recurrence }), today);
  const lane = merged(DEFAULT_CONFIG, { fastLane: { types: ['bug'] } });
  const docs: Classification = { ...low, surfaces: ['docs'] };
  const fast = planJob({ ...docs, recurrence: { escalated: true } }, lane);
  assert.deepEqual([fast.lane, fast.specCheck, fast.reviewers.map((r) => r.name)], [true, false, ['code']]);
  assert.deepEqual(fast.stages, ['intake', 'design', 'spec', 'human plan review', 'build', 'gate', 'review (code)', 'approve']);
  assert.deepEqual(planJob(docs, lane).stages, ['intake', 'spec', 'build', 'gate', 'review (code)', 'approve']);
  assert.equal(planJob({ ...low, recurrence: { escalated: true } }, merged(DEFAULT_CONFIG, { planReview: 'never' })).planReview, true);
});

test('recurring bugs: a pre-scoped ticket and a tracker child pass the history on (#112 AC10)', () => {
  const blank = skipping(decideTicketIntake({ classification: RECUR_BUG, body: 'Fix it.' }, DEFAULT_CONFIG, { self: { id: null, issue: null, sourceKey: null }, jobs: RECUR_JOBS, at: RECUR_AT }));
  assert.ok(blank.fields.recurrence);
  assert.deepEqual([blank.fields.recurrence.status, blank.fields.recurrence.count], ['checked', 0]);
  const keyed = skipping(decideTicketIntake({ classification: RECUR_BUG, body: 'Fix it.' }, DEFAULT_CONFIG, { self: { id: null, issue: null, sourceKey: 'sentry:42' }, jobs: RECUR_JOBS, at: RECUR_AT }));
  assert.ok(keyed.fields.recurrence);
  assert.deepEqual([keyed.fields.recurrence.count, keyed.fields.recurrence.escalated, keyed.stage], [2, true, 'design']);
  assert.ok(!keyed.fields.plan.stages.includes('intake'));
  const parent = { id: 'p', title: 'Parent', issue: 29, stage: 'split', children: { api: 30 }, childClassifications: { api: RECUR_BUG } };
  const jobs = [parent, ...RECUR_JOBS];
  const child = skipping(decideTrackerChildIntake(30, jobs, DEFAULT_CONFIG, { self: { id: null, issue: 30, sourceKey: 'sentry:42' }, jobs, at: RECUR_AT }));
  assert.ok(child.fields.recurrence);
  assert.deepEqual([child.skip, child.fields.recurrence.count, child.fields.recurrence.escalated, child.stage], [true, 2, true, 'design']);
  assert.ok(!child.fields.plan.stages.includes('intake'));
  assert.equal(Object.hasOwn(skipping(decideTrackerChildIntake(30, jobs)).fields, 'recurrence'), false);
  assert.equal(Object.hasOwn(skipping(decideTicketIntake({ classification: RECUR_BUG })).fields, 'recurrence'), false);
});

// ---------------------------------------------------------------- design triggers (#115)

const TRIG_LOW: Classification = { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'] };
const TRIG_SC: DesignTrigger = { kind: 'keyword', match: 'schema change', by: 'issue' };
const TRIG_DATA: DesignTrigger = { kind: 'surface', match: 'data', by: 'classification' };
const TRIG_NONE = { fired: false, triggers: [] };
const trigOf = (input: unknown, cfg: unknown = DEFAULT_CONFIG) => decideDesignTriggers(input, cfg).triggers;
const trigCfg = (over: unknown): Config => merged(DEFAULT_CONFIG, over);
const trigKw = (keyword: string, text: string) => trigOf({ text }, trigCfg({ designTriggers: { surfaces: [], keywords: [keyword] } })).length > 0;
const TRIG_STAGES = ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa)', 'approve'];
const TRIG_PLAIN = ['intake', 'spec', 'spec check', 'build', 'gate', 'review (code, qa)', 'approve'];

test('design triggers: each list is read on its own and falls back to its default on any bad entry (AC2)', () => {
  const kwAt = (match: string): DesignTrigger => ({ kind: 'keyword', match, by: 'issue' });
  const rows: [unknown, unknown, DesignTrigger[]][] = [
    [{ designTriggers: { keywords: [] } }, { surfaces: ['data'], text: 'Add a schema change' }, [TRIG_DATA]],
    [{ designTriggers: { keywords: ['schema change', 7] } }, { text: 'Alter table orders' }, [kwAt('alter table')]],
    [{ designTriggers: { keywords: ['--'] } }, { text: 'Alter table orders' }, [kwAt('alter table')]],
    [{ designTriggers: { keywords: ['schema change.'] } }, { text: 'a schema change' }, [kwAt('schema change.')]],
    [{ designTriggers: 'x' }, { text: 'Alter table orders' }, [kwAt('alter table')]],
    [{ designTriggers: { surfaces: ['data', 'Data', 'x'] } }, { surfaces: ['auth'] }, [{ kind: 'surface', match: 'auth', by: 'classification' }]],
    [{ designTriggers: { surfaces: ['x'] } }, { surfaces: ['data'] }, [TRIG_DATA]],
    [{ designTriggers: { surfaces: [''] } }, { surfaces: ['auth'] }, [{ kind: 'surface', match: 'auth', by: 'classification' }]],
    [{ designTriggers: { surfaces: ['pii'] } }, { surfaces: ['pii', 'data'] }, [{ kind: 'surface', match: 'pii', by: 'classification' }]],
    [{ designTriggers: { paths: null } }, { files: ['config/routes.rb'] }, []],
    [{ designTriggers: { paths: ['config/routes.rb'] } }, { files: ['config/routes.rb'] }, [{ kind: 'path', match: 'config/routes.rb', by: 'config/routes.rb' }]],
  ];
  for (const [over, input, triggers] of rows) assert.deepEqual(trigOf(input, trigCfg(over)), triggers, JSON.stringify(over));
  const migration = { fired: true, triggers: [{ kind: 'surface', match: 'data', by: 'db/migrations/a.sql' }] };
  assert.deepEqual(decideDesignTriggers({ files: ['db/migrations/a.sql'] }, null), migration);
  assert.deepEqual(decideDesignTriggers({ files: ['db/migrations/a.sql'] }, {}), migration);
});

test('design triggers: paths, then surfaces, then keywords, each configured string once (AC3)', () => {
  const input = { surfaces: ['logic'], files: ['db/migrations/001.sql', 'src/auth/login.js'], text: 'Add column status. A schema change.' };
  assert.deepEqual(decideDesignTriggers(input), {
    fired: true,
    triggers: [{ kind: 'surface', match: 'data', by: 'db/migrations/001.sql' }, { kind: 'surface', match: 'auth', by: 'src/auth/login.js' }, TRIG_SC, { kind: 'keyword', match: 'add column', by: 'issue' }],
  });
  assert.deepEqual(trigOf({ surfaces: ['data'], files: ['db/migrations/001.sql'] }), [TRIG_DATA]);
  assert.deepEqual(decideDesignTriggers({}), TRIG_NONE);
  assert.deepEqual(trigOf({ surfaces: ['auth', 'data'] }), [TRIG_DATA, { kind: 'surface', match: 'auth', by: 'classification' }], 'config order, not input order');
  const kws = (keywords: string[]) => trigOf({ text: 'a schema change, a schema change' }, trigCfg({ designTriggers: { keywords } }));
  assert.deepEqual(kws(['schema change', 'schema change']), [TRIG_SC]);
  assert.deepEqual(kws(['schema change', 'Schema Change']), [TRIG_SC, { kind: 'keyword', match: 'Schema Change', by: 'issue' }]);
});

test('design triggers: a keyword matches whole words in a row, case and punctuation ignored (AC4)', () => {
  const ch = String.fromCharCode;
  for (const keyword of ['schema change.', '(schema change)', ' schema  change ']) {
    assert.deepEqual(trigOf({ text: 'a schema change' }, trigCfg({ designTriggers: { surfaces: [], keywords: [keyword] } })), [{ kind: 'keyword', match: keyword, by: 'issue' }], keyword);
  }
  const fires = ['Schema-Change', 'SCHEMA  CHANGE', `schema${ch(10)}change`, `schema${ch(13)}change`, `schema${ch(0xa0)}change`, 'schema_change', '`schema` `change`', 'schema change.'];
  for (const text of fires) assert.equal(trigKw('schema change', text), true, JSON.stringify(text));
  for (const text of ['schemachange', 'the schema changelog', "schema's change", 'schemas change', '']) assert.equal(trigKw('schema change', text), false, JSON.stringify(text));
  assert.equal(trigKw('schema changes', 'schema change'), false);
  assert.deepEqual(trigOf({ text: 'a schema change' }, trigCfg({ designTriggers: { keywords: ['Schema-Change'] } })), [{ kind: 'keyword', match: 'Schema-Change', by: 'issue' }]);
});

test('design triggers: a path glob matches case-insensitively, backslashes read as slashes (AC5)', () => {
  const cfg = trigCfg({ designTriggers: { paths: ['config/routes.rb', '**/openapi.yaml'] } });
  assert.deepEqual(trigOf({ files: ['CONFIG/routes.rb', 'api/openapi.yaml'] }, cfg).slice(0, 2), [
    { kind: 'path', match: 'config/routes.rb', by: 'CONFIG/routes.rb' },
    { kind: 'path', match: '**/openapi.yaml', by: 'api/openapi.yaml' },
  ]);
  const windows = `config${String.fromCharCode(92)}routes.rb`;
  assert.deepEqual(trigOf({ files: [windows] }, cfg), [{ kind: 'path', match: 'config/routes.rb', by: windows }]);
});

test('design triggers: decideDesignTriggers never throws (AC6)', () => {
  assert.deepEqual(decideDesignTriggers(null), TRIG_NONE);
  assert.deepEqual(decideDesignTriggers([null]), TRIG_NONE);
  assert.deepEqual(decideDesignTriggers({ surfaces: [null], files: [null], text: null }, null), TRIG_NONE);
  const data = { fired: true, triggers: [TRIG_DATA] };
  assert.deepEqual(decideDesignTriggers({ surfaces: ['data'] }, [null]), data);
  assert.deepEqual(decideDesignTriggers({ surfaces: ['data'], text: Symbol('x') }), data);
  assert.deepEqual(decideDesignTriggers({ surfaces: ['data'], text: 10n }), data);
  assert.deepEqual(decideDesignTriggers({ surfaces: ['data'], get text() { throw new Error('x'); } }), TRIG_NONE);
  assert.deepEqual(decideDesignTriggers({ surfaces: ['data'] }, { ...DEFAULT_CONFIG, get designTriggers() { throw new Error('x'); } }), TRIG_NONE);
});

test('design triggers: planJob adds the design stage and a plan review when one fires (AC7)', () => {
  const rows: [PlanInput, Config, [boolean, boolean], string[]][] = [
    [{ ...TRIG_LOW, text: 'Add a schema change' }, DEFAULT_CONFIG, [true, true], TRIG_STAGES],
    [{ ...TRIG_LOW, type: 'bug', files: ['db/migrate/20260101_add_index.rb'] }, DEFAULT_CONFIG, [true, true], TRIG_STAGES],
    [{ type: 'chore', risk: 'low', pain: 'low', surfaces: ['docs'], text: 'Rename column email' }, DEFAULT_CONFIG, [true, true], ['intake', 'design', 'spec', 'human plan review', 'build', 'gate', 'review (code)', 'approve']],
    [{ ...TRIG_LOW, text: 'Add a schema change' }, { ...DEFAULT_CONFIG, planReview: 'never' }, [true, false], TRIG_STAGES.filter((s) => s !== 'human plan review')],
    [{ ...TRIG_LOW, text: 'Add a schema change' }, trigCfg({ designTriggers: { keywords: [] } }), [false, false], TRIG_PLAIN],
    [{ ...TRIG_LOW, text: 'Update the schema changelog' }, DEFAULT_CONFIG, [false, false], TRIG_PLAIN],
  ];
  for (const [input, cfg, decided, stages] of rows) {
    const p = planJob(input, cfg);
    assert.deepEqual([p.design, p.planReview], decided, JSON.stringify(input));
    assert.deepEqual(p.stages, stages, JSON.stringify(input));
    assert.equal(p.designTriggers.length > 0, decided[0], JSON.stringify(input));
    assert.equal(Object.keys(p).at(-1), 'frontPage');
    assert.equal(Object.keys(p).at(-2), 'designTriggers');
  }
  const choreRow = rows[2];
  assert.ok(choreRow);
  const chore = planJob(choreRow[0]);
  assert.deepEqual([chore.lane, chore.specCheck, chore.reviewers.map((r) => r.name)], [true, false, ['code']]);
  // Nothing but design, planReview, stages and designTriggers moves when a trigger fires.
  const fired = planJob({ ...TRIG_LOW, text: 'Add a schema change' });
  const quiet = planJob(TRIG_LOW);
  for (const key of ['lane', 'specCheck', 'reviewers', 'autoMerge', 'frontPage'] as const) assert.deepEqual(fired[key], quiet[key], key);
  assert.deepEqual(quiet.designTriggers, []);
});

test('design triggers: acceptedPlan stores the record after frontPage, only when one fired (AC8)', () => {
  const pb = DEFAULT_CONFIG.playbooks.feature;
  assert.deepEqual(acceptedPlan(TRIG_LOW, DEFAULT_CONFIG, [], 'Add a schema change'), {
    stage: 'design',
    fields: {
      type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'],
      reviewers: [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }], planReview: true,
      plan: { design: true, specCheck: true, autoMerge: true, approach: pb.approach, skills: pb.skills, stages: TRIG_STAGES, designTriggers: [TRIG_SC] },
    },
  });
  const docs = acceptedPlan(FP, DEFAULT_CONFIG, ['README.md', 'db/migrations/001.sql']);
  assert.deepEqual(Object.keys(docs.fields.plan), [...FP_PLAN_KEYS, 'frontPage', 'designTriggers']);
  assert.equal(docs.stage, 'design');
  assert.deepEqual(Object.keys(acceptedPlan(TRIG_LOW, DEFAULT_CONFIG, [], 'Rename the orders page').fields.plan), FP_PLAN_KEYS);
  // Round trip (lesson L96), with the caller's config.
  const never: Config = { ...DEFAULT_CONFIG, planReview: 'never' };
  const trips: [Classification, Config, string[], string][] = [[TRIG_LOW, DEFAULT_CONFIG, [], 'Add a schema change'], [FP, DEFAULT_CONFIG, ['README.md', 'db/migrations/001.sql'], ''], [TRIG_LOW, never, [], 'Add a schema change']];
  for (const [cls, cfg, files, text] of trips) {
    const { fields } = acceptedPlan(cls, cfg, files, text);
    assert.deepEqual(dig(JSON.parse(JSON.stringify(fields)), 'plan', 'designTriggers'), planJob({ ...cls, files, text }, cfg).designTriggers);
  }
  // A re-plan replaces the plan whole, so a stale record never survives.
  const job: { plan: object } = { plan: acceptedPlan(TRIG_LOW, DEFAULT_CONFIG, [], 'Add a schema change').fields.plan };
  Object.assign(job, acceptedPlan(TRIG_LOW, DEFAULT_CONFIG, [], '').fields);
  assert.equal(Object.hasOwn(job.plan, 'designTriggers'), false);
});

test('design triggers: a ticket fires on its title and body; a tracker child on its rated surfaces only (AC9)', () => {
  const ticket = { key: 'api', title: 'Add a schema change', body: 'Orders need a status.', dependsOn: [], classification: TRIG_LOW };
  const d = skipping(decideTicketIntake(ticket));
  assert.deepEqual([d.skip, d.stage, d.fields.planReview, d.fields.plan.designTriggers, d.fields.plan.stages], [true, 'design', true, [TRIG_SC], TRIG_STAGES.slice(1)]);
  assert.deepEqual(skipping(decideTicketIntake({ ...ticket, title: 7, body: 'Add column x' })).fields.plan.designTriggers, [{ kind: 'keyword', match: 'add column', by: 'issue' }]);
  assert.deepEqual(skipping(decideTicketIntake({ ...ticket, title: 'Plan the schema', body: 'change log' })).fields.plan.designTriggers, [TRIG_SC]);
  const split = (surfaces: string[]) => [{ id: 'p', stage: 'split', issue: 1, children: { api: 5 }, childClassifications: { api: { ...TRIG_LOW, surfaces } } }];
  assert.deepEqual(skipping(decideTrackerChildIntake(5, split(['data']))).fields.plan.designTriggers, [TRIG_DATA]);
  assert.equal(Object.hasOwn(skipping(decideTrackerChildIntake(5, split(['logic']))).fields.plan, 'designTriggers'), false);
});

test('design triggers: designTriggerText renders readable entries on one line, and the brief names them (AC10)', () => {
  const list = [{ kind: 'path', match: 'config/routes.rb', by: 'config/routes.rb' }, ...trigOf({ surfaces: ['logic'], files: ['db/migrations/001.sql', 'src/auth/login.js'], text: 'Add column status. A schema change.' })];
  assert.equal(designTriggerText(list), 'path config/routes.rb (config/routes.rb), surface data (db/migrations/001.sql), surface auth (src/auth/login.js), keyword "schema change", keyword "add column"');
  assert.equal(designTriggerText([TRIG_DATA]), 'surface data (classification)');
  assert.equal(designTriggerText([TRIG_DATA, { ...TRIG_DATA }]), 'surface data (classification), surface data (classification)');
  assert.equal(designTriggerText(null), '');
  assert.equal(designTriggerText([null]), '');
  assert.equal(designTriggerText([{ get kind() { throw new Error('x'); } }]), '');
  assert.equal(designTriggerText([{ kind: 'regex', match: 'x', by: 'y' }, TRIG_SC]), 'keyword "schema change"');
  assert.equal(designTriggerText([{ kind: 'surface', match: 'data' }, { kind: 'path', match: '', by: 'a' }]), '');
  const job = { title: 'Orders', ...acceptedPlan(TRIG_LOW, DEFAULT_CONFIG, [], 'Add a schema change').fields };
  const briefs = renderBriefs(job, []);
  for (const [name, text] of Object.entries(briefs)) {
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l.startsWith('- **Pipeline:**'));
    assert.equal(lines[at + 1], '- **Design forced by:** keyword "schema change"', name);
  }
  // No record, an empty one or an unreadable one: every brief is what it was.
  const quiet = { title: 'Orders', ...acceptedPlan(TRIG_LOW, DEFAULT_CONFIG, [], '').fields };
  const before = renderBriefs(quiet, []);
  for (const designTriggers of [[], [null], 'keyword']) {
    assert.deepEqual(renderBriefs({ ...quiet, plan: { ...quiet.plan, designTriggers } }, []), before, JSON.stringify(designTriggers));
  }
  const brief = before['brief.md'];
  assert.ok(typeof brief === 'string');
  assert.ok(!brief.includes('Design forced by'));
});

test('design triggers: a line feed inside a keyword never breaks a line (AC12, lesson L86)', () => {
  const keyword = 'schema' + String.fromCharCode(10) + 'change';
  const cfg = trigCfg({ designTriggers: { keywords: [keyword] } });
  const triggers = trigOf({ text: 'a schema change' }, cfg);
  assert.deepEqual(triggers, [{ kind: 'keyword', match: keyword, by: 'issue' }]);
  assert.equal(designTriggerText(triggers), 'keyword "schema change"');
  const job = { title: 'Orders', ...acceptedPlan(TRIG_LOW, cfg, [], 'a schema change').fields };
  const line = renderBrief(job, [], cfg).split('\n').find((l) => l.startsWith('- **Design forced by:**'));
  assert.equal(line, '- **Design forced by:** keyword "schema change"');
});

test('design triggers: decideDesignTriggers is linear in the issue text (AC18, lesson L108)', () => {
  const shapes = { 'near misses': (n: number) => 'schema '.repeat(Math.ceil(n / 7)), 'one long word': (n: number) => 'x'.repeat(n), 'only separators': (n: number) => String.fromCharCode(0xa0).repeat(n) };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`design triggers: ${label}`, (n) => { const input = { text: make(n) }; return () => decideDesignTriggers(input, DEFAULT_CONFIG); });
});

test('design triggers: boundary probes on planJob (Boundary probes)', () => {
  const PASS: [boolean, boolean, DesignTrigger[]] = [false, false, []];
  const hold = (entry: DesignTrigger): [boolean, boolean, DesignTrigger[]] => [true, true, [entry]];
  const kw = TRIG_SC;
  const file = (by: string): DesignTrigger => ({ kind: 'surface', match: 'data', by });
  const rows: [PlanInput, [boolean, boolean, DesignTrigger[]]][] = [
    [{ text: 'Rename the orders page' }, PASS],
    [{ text: 'schema change, then another schema change' }, hold(kw)],
    [{ text: 'schemachange' }, PASS],
    [{ text: 'the schema changelog' }, PASS],
    [{ text: 'Plan: SCHEMA-Change' }, hold(kw)],
    [{ text: 'a schema change.' }, hold(kw)],
    [{ files: ['src/orders.js'] }, PASS],
    [{ files: ['db/migrations/a.sql', 'db/migrations/b.sql'] }, hold(file('db/migrations/a.sql'))],
    [{ files: ['db/migrations.md'] }, PASS],
    [{ files: ['migrations/a.rb'] }, hold(file('migrations/a.rb'))],
    [{ files: ['db/migrations/nested/a.rb'] }, hold(file('db/migrations/nested/a.rb'))],
    [{ surfaces: ['logic'] }, PASS],
    [{ surfaces: ['data', 'data'] }, hold(TRIG_DATA)],
    [{ surfaces: ['Data'] }, PASS],
    [{ surfaces: ['auth'] }, hold({ kind: 'surface', match: 'auth', by: 'classification' })],
    [{ surfaces: ['pii'] }, PASS],
  ];
  for (const [change, expected] of rows) {
    const p = planJob({ ...TRIG_LOW, files: [], text: '', ...change }, DEFAULT_CONFIG);
    assert.deepEqual([p.design, p.planReview, p.designTriggers], expected, JSON.stringify(change));
  }
});

test('acceptedPlan: a low-yield reviewer leaves the plan, its review stage and is stored as reviewerYield', () => {
  const rating: Classification = { type: 'refactor', risk: 'medium', pain: 'low', surfaces: ['logic'] };
  const full = acceptedPlan(rating, DEFAULT_CONFIG, [], '', null).fields;
  assert.ok(full.reviewers.some((r) => r.name === 'qa'));
  assert.equal(Object.hasOwn(full, 'reviewerYield'), false);
  const history = { self: { id: 'Y3-job' }, jobs: yHistory('qa', 50, 0), at: '2026-12-20T00:00:00Z' };
  const { fields } = acceptedPlan(rating, DEFAULT_CONFIG, [], '', history);
  assert.deepEqual(fields.reviewers.map((r) => r.name), full.reviewers.map((r) => r.name).filter((n) => n !== 'qa'));
  assert.ok(!fields.plan.stages.some((s) => s.startsWith('review (') && s.includes('qa')));
  assert.deepEqual(fields.reviewerYield, { skipped: [{ name: 'qa', runs: 50, fails: 0 }], audited: [] });
  assert.equal(Object.keys(fields).at(-1), 'reviewerYield');
});

test('planJob and acceptedPlan: the acceptance tests stage sits between the accepted spec and the build, stored only when on (#488)', () => {
  const on = planJob({ type: 'feature', risk: 'high', pain: 'low', surfaces: [] }, AC_CFG);
  assert.equal(on.acceptance, true);
  assert.deepEqual(on.stages.slice(on.stages.indexOf('acceptance tests') - 1, on.stages.indexOf('acceptance tests') + 2), [on.planReview ? 'human plan review' : 'spec check', 'acceptance tests', 'build']);
  assert.equal(planJob({ type: 'feature', risk: 'high', pain: 'low', surfaces: [] }, DEFAULT_CONFIG).stages.includes('acceptance tests'), false);
  const accepted = acceptedPlan({ type: 'feature', risk: 'high', pain: 'low', surfaces: [] }, AC_CFG);
  assert.equal(accepted.fields.plan.acceptance, true);
  assert.equal(Object.hasOwn(acceptedPlan({ type: 'feature', risk: 'low', pain: 'low', surfaces: [] }, AC_CFG).fields.plan, 'acceptance'), false);
});

test('design triggers: the shared-state surface gives a low-risk job the design stage by default, and a project list without it does not (#724)', () => {
  const cls: Classification = { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic', 'shared-state'] };
  const accepted = acceptedPlan(cls, DEFAULT_CONFIG);
  assert.equal(accepted.stage, 'design');
  assert.deepEqual(accepted.fields.plan.designTriggers, [{ kind: 'surface', match: 'shared-state', by: 'classification' }]);
  assert.equal(accepted.fields.planReview, true);
  const without: Config = { ...DEFAULT_CONFIG, designTriggers: { ...DEFAULT_CONFIG.designTriggers, surfaces: ['data'] } };
  assert.equal(acceptedPlan(cls, without).stage, 'spec');
  assert.deepEqual(acceptedPlan({ ...cls, surfaces: ['logic'] }, DEFAULT_CONFIG).stage, 'spec');
});
