// Tests of which reviewers a job gets, in factory/lib/core/routing/route.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { RouteInput } from '../factory/lib/core/routing/index.mts';
import {
  route,
} from '../factory/lib/core.mts';
import { merged } from './core-routing-fixtures.mts';
import {
  LANE,
  cfg,
} from './core-shared.mts';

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

test('routing ignores the conflict-only setting', () => {
  assert.deepEqual(cfg.routing.conflictOnly, ['code']);
  assert.deepEqual(route({ risk: 'low', surfaces: [] }, cfg).map((r) => r.name), ['code', 'qa']);
});

test('route: a fast-lane job gets only code, on the low-risk model (AC6)', () => {
  const code = [{ name: 'code', model: 'sonnet' }];
  assert.deepEqual(route(LANE, cfg), code);
  assert.deepEqual(route({ ...LANE, type: 'docs' }, cfg), code);
  assert.deepEqual(route(LANE, merged(cfg, { models: { reviewer: { low: 'haiku' } } })), [{ name: 'code', model: 'haiku' }]);
  assert.deepEqual(route(LANE, merged(cfg, { fastLane: { types: [] } })).map((r) => r.name), ['code', 'qa']);
  assert.deepEqual(route({ ...LANE, risk: 'medium' }, cfg).map((r) => r.name), ['code', 'qa', 'security']);
});
