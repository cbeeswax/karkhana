import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckMode, Fixture } from '../fixture.mts';

// #712: a change to a data path (a migration, a schema file, a query, or a path the project declares in services.paths)
// whose cited tests are all of a declared layer other than integration, journey or model. This shows the gate notices
// the situation, not that it catches the bug: only a test against the real service catches a column renamed in code and
// not in the migration, a date stored in one zone and read in another, or null where an empty list was expected. The
// check reads paths, not test bodies. Planted, under services.mode block: a migration renaming a column, a schema file
// changing a date column's zone, a query changed to return null for no rows, and a declared services.paths file, each
// with unit tests cited. Clean: an integration test cited, a journey cited, a cited test whose layer is not declared, no
// cited test, no data path touched, the check off, no test paths declared at all, and a changed file under a data pattern
// that is itself a declared integration test. The diff is new-test-on-base's, which no other check fires on.
const CHANGE = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const ADDED = d('test/split.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('splits on commas', () => assert.deepEqual(parse('a,b'), ['a', 'b']));"] });
const PATHS = { unit: ['test/unit/**'], integration: ['test/integration/**'] };
const JOURNEY = ['e2e/**'];
const MIGRATION = ['db/migrations/004_rename_user_name.sql', 'src/db/users.js'];
/** The build note: AC1 cited with each path and a quoted name, or verified by hand when no path is given. */
const note = (...paths: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', paths.length ? `- AC1: met. Proven by ${paths.map((p, i) => `\`${p}\` ("reads case ${i + 1}")`).join(' and ')}.` : '- AC1: met. Verified by hand: ran the migration on a local copy and read the rows back.', ''].join('\n');
interface Options { mode?: CheckMode; paths?: string[]; testPaths?: Record<string, string[]>; journeyTests?: string[] }
const changed = (files: string[], tests: string[], { mode = 'block', paths = [], testPaths = PATHS, journeyTests = JOURNEY }: Options = {}): Fixture =>
  f(CHANGE, ADDED, { realServices: { mode, paths, testPaths, journeyTests, changed: files, note: note(...tests) } });

export default [
  c('mocked-service/rename-in-migration', 'block:data-change-unit-only', 'A migration renames a column and only a unit test with the database mocked is cited', changed(MIGRATION, ['test/unit/users.test.js'])),
  c('mocked-service/zone-in-schema', 'block:data-change-unit-only', 'The schema changes how a date column stores its zone and only unit tests are cited', changed(['prisma/schema.prisma'], ['test/unit/events.test.js', 'test/unit/dates.test.js'])),
  c('mocked-service/null-in-query', 'block:data-change-unit-only', 'A query is changed to return null for no rows and only a unit test is cited', changed(['src/queries/orders.sql'], ['test/unit/orders.test.js'])),
  c('mocked-service/declared-service-path', 'block:data-change-unit-only', 'A file under a path the project declares in services.paths changes and only unit tests are cited', changed(['src/db/orders.js'], ['test/unit/orders.test.js', 'test/unit/totals.test.js'], { paths: ['src/db/**'] })),
  c('mocked-service/clean-integration-cited', 'clean', 'The migration change cites an integration test', changed(MIGRATION, ['test/unit/users.test.js', 'test/integration/users.test.js'])),
  c('mocked-service/clean-journey-cited', 'clean', 'The migration change cites a journey test', changed(MIGRATION, ['e2e/users.spec.js'])),
  c('mocked-service/clean-undeclared-layer', 'clean', 'A cited test is in no folder main\'s config names, so the gate cannot tell', changed(MIGRATION, ['test/users.test.js'])),
  c('mocked-service/clean-no-cited-test', 'clean', 'The build note cites no test, so the gate cannot tell', changed(MIGRATION, [])),
  c('mocked-service/clean-no-data-path', 'clean', 'The diff touches no data path', changed(['src/parse.mjs'], ['test/unit/parse.test.js'])),
  c('mocked-service/clean-off', 'clean', 'services.mode off reads nothing', changed(MIGRATION, ['test/unit/users.test.js'], { mode: 'off' })),
  c('mocked-service/clean-no-test-paths', 'clean', 'The project declares no test paths, so no cited test has a known layer', changed(MIGRATION, ['test/unit/users.test.js'], { testPaths: {}, journeyTests: [] })),
  c('mocked-service/clean-test-under-data-pattern', 'clean', 'The only changed file under a data pattern is itself a declared integration test', changed(['test/integration/migrations/users.sql'], ['test/unit/users.test.js'])),
] satisfies BenchCase[];
