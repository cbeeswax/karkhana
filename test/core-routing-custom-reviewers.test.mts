// Tests of custom reviewers, in factory/lib/core/routing/custom-reviewers.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_REVIEWERS,
  CUSTOM_REVIEWER_AGENT,
  DEFAULT_CONFIG,
  customGuidelinePath,
  customReviewerName,
  customReviewerPath,
  customReviewerProblems,
  customReviewers,
  renderNextStep,
  reviewerAgent,
  route,
} from '../factory/lib/core.mts';
import { merged } from './core-routing-fixtures.mts';
import {
  NXCTX,
  names,
  nxStep,
} from './core-shared.mts';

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
    'routing.custom.x.surfaces must be a list of: ui, api, data, pii, auth, infra, deps, perf, docs, logic, shared-state.',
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
