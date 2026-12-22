// Fixtures and helpers that more than one core-*.test file uses, split out of core.test.mjs (#566). They live in
// test/core-shared/, one file per area (#580); this file re-exports their public names, so the tests import from here.
export { cfg, noAudit, withoutRecord } from './core-shared/base.mts';
export * from './core-shared/sources.mts';
export * from './core-shared/gate.mts';
export * from './core-shared/jobs.mts';
export * from './core-shared/specs.mts';
export * from './core-shared/test-output.mts';
export * from './core-shared/anchors.mts';
export * from './core-shared/grill.mts';
export * from './core-shared/briefs.mts';
export * from './core-shared/routing.mts';
export * from './core-shared/host-sinks.mts';
export * from './core-shared/context.mts';
export * from './core-shared/next.mts';
