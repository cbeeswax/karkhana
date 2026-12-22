// Tests of what the diff adds at the gate, in factory/lib/core/routing/reroute.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddedSurface } from '../factory/lib/core/routing/index.mts';
import { untyped } from './untyped.mts';
import { dig } from '../factory/lib/core/values.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Job } from '../factory/lib/core/types.mts';
import {
  DEFAULT_CONFIG,
  decideReroute,
  renderReroute,
  route,
} from '../factory/lib/core.mts';
import { isConfig, merged } from './core-routing-fixtures.mts';
import {
  DATA_BACK,
  FULL_STAGES,
  LANE_JOB,
  MIGRATION,
  addedNames,
  backFor,
  cfg,
  laneReroute,
  redesignOf,
  reroute,
  rerouteJob,
  sonnet,
} from './core-shared.mts';

/** `x`, checked to hold every key of a config. */
const whole = (x: unknown): Config => {
  assert.ok(isConfig(x), 'a whole config');
  return x;
};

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
