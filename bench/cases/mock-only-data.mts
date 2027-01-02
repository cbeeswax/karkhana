import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckMode, Fixture } from '../fixture.mts';

// #721: a change to a data path proven by integration tests whose every file holds a mock pattern the project declares
// in services.mocks: the test sits in the integration folder, so decideRealServices (#712) counts it as proven, but it
// never reaches the service. The gate reads each cited integration file's first 200 KB and matches the patterns as
// plain text. It only flags. This shows the gate notices a declared mock, not that a test without one used the
// service; a mock in a helper file is not seen. Planted: a jest.mock of the database module in the one cited
// integration test, a fake repository class in both cited files, a mock under services.mode block (still only a flag),
// and a mock beside a unit test. Clean: an integration test with no pattern, one of two integration files mocked, no
// mock pattern declared, the check off, a cited file that cannot be read, a mock only in the unit test, and no data
// path touched. The diff is new-test-on-base's, which no other check fires on.
const CHANGE = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const ADDED = d('test/split.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('splits on commas', () => assert.deepEqual(parse('a,b'), ['a', 'b']));"] });
const PATHS = { unit: ['test/unit/**'], integration: ['test/integration/**'] };
const MIGRATION = ['db/migrations/004_rename_user_name.sql', 'src/db/users.js'];
const MOCKS = ["jest.mock('../../src/db", 'class FakeRepository'];
const INT = 'test/integration/users.test.js';
const INT2 = 'test/integration/orders.test.js';
const UNIT = 'test/unit/users.test.js';
const JEST_MOCK = ["jest.mock('../../src/db/users.js');", "import { rename } from '../../src/db/users.js';", "test('renames', async () => expect(await rename(1, 'x')).toBe(1));"].join('\n');
const FAKE = ['class FakeRepository { rows = []; }', "test('reads', () => expect(new FakeRepository().rows).toEqual([]));"].join('\n');
const REAL = ["import { pool } from '../../src/db/pool.js';", "test('renames', async () => expect((await pool.query('select user_name from users')).rows).toEqual([]));"].join('\n');
/** The build note: AC1 cited with each path and a quoted name. */
const note = (...paths: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', `- AC1: met. Proven by ${paths.map((p, i) => `\`${p}\` ("reads case ${i + 1}")`).join(' and ')}.`, ''].join('\n');
interface Options { mode?: CheckMode; mocks?: string[]; changed?: string[] }
const proven = (texts: Record<string, string | null>, { mode = 'flag', mocks = MOCKS, changed = MIGRATION }: Options = {}): Fixture =>
  f(CHANGE, ADDED, { mockOnlyData: { mode, mocks, testPaths: PATHS, changed, note: note(...Object.keys(texts)), texts } });

export default [
  c('mock-only-data/jest-mock-db', 'flag', 'A migration renames a column and the one cited integration test mocks the database module', proven({ [INT]: JEST_MOCK })),
  c('mock-only-data/fake-repository', 'flag', 'Both cited integration tests use a fake repository class', proven({ [INT]: FAKE, [INT2]: FAKE })),
  c('mock-only-data/block-still-flags', 'flag', 'Under services.mode block a mock-only proof is still only a flag', proven({ [INT]: JEST_MOCK }, { mode: 'block' })),
  c('mock-only-data/beside-unit', 'flag', 'A mocked integration test beside a unit test: every integration file is mocked', proven({ [UNIT]: REAL, [INT]: JEST_MOCK })),
  c('mock-only-data/clean-real-service', 'clean', 'The cited integration test queries the real pool and holds no mock pattern', proven({ [INT]: REAL })),
  c('mock-only-data/clean-one-of-two', 'clean', 'One of two cited integration tests is mocked', proven({ [INT]: JEST_MOCK, [INT2]: REAL })),
  c('mock-only-data/clean-no-patterns', 'clean', 'Main declares no mock pattern, so nothing is read', proven({ [INT]: JEST_MOCK }, { mocks: [] })),
  c('mock-only-data/clean-off', 'clean', 'services.mode off reads nothing', proven({ [INT]: JEST_MOCK }, { mode: 'off' })),
  c('mock-only-data/clean-unreadable', 'clean', 'A cited integration file cannot be read, so it is not counted as mocked', proven({ [INT]: null })),
  c('mock-only-data/clean-mock-in-unit', 'clean', 'The mock is only in the unit test; the integration test reaches the pool', proven({ [UNIT]: JEST_MOCK, [INT]: REAL })),
  c('mock-only-data/clean-no-data-path', 'clean', 'The diff touches no data path', proven({ [INT]: JEST_MOCK }, { changed: ['src/parse.mjs'] })),
] satisfies BenchCase[];
