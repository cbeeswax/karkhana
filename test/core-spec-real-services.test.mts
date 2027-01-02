// Tests of factory/lib/core/spec/real-services.mts: the gate flags a change to a data path whose cited tests are all of a
// declared layer other than integration, journey or model, reading a test's layer from its path only (#712).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DATA_CHANGE_HEAD,
  DEFAULT_CONFIG,
  decideRealServices,
  servicesConfigProblems,
  servicesMode,
} from '../factory/lib/core.mts';

// Main's config: unit, property, integration and model tests by folder, and journey tests under e2e/.
const PATHS = { unit: ['test/unit/**'], property: ['test/property/**'], integration: ['test/integration/**'], model: ['test/model/**'] };
const JOURNEY = ['e2e/**'];
const cfgOf = (services: object = {}, paths: object = PATHS, journeyTests: string[] = JOURNEY) => ({ ...DEFAULT_CONFIG, journeyTests, testPlan: { ...DEFAULT_CONFIG.testPlan, paths }, services: { ...DEFAULT_CONFIG.services, ...services } });
/** A build note whose Acceptance criteria section holds these items. */
const note = (...items: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', ...items, ''].join('\n');
/** One criterion's item citing each path with a quoted test name. */
const item = (id: string, ...paths: string[]): string => `- ${id}: met. Proven by ${paths.map((p, i) => `\`${p}\` ("${id} test ${i + 1}")`).join(' and ')}.`;
const HAND = '- AC1: met. Verified by hand: ran the migration and read the rows back.';
const MIGRATION = 'db/migrations/004_rename_user_name.sql';
const decide = (changed: unknown, text: unknown, services: object = {}, input: object = {}) => decideRealServices({ changed, note: text, ...input }, cfgOf(services));

// [name, the changed paths, the build note, the services setting, the verdict]
const VERDICTS: [string, string[], string, object, string][] = [
  ['a migration with a unit test cited', [MIGRATION], note(item('AC1', 'test/unit/users.test.js')), {}, 'unit-only'],
  ['a migration with two unit tests over two criteria', [MIGRATION], note(item('AC1', 'test/unit/a.test.js'), item('AC2', 'test/unit/b.test.js')), {}, 'unit-only'],
  ['a migration with a property test cited (not a real-service layer)', [MIGRATION], note(item('AC1', 'test/property/users.test.js')), {}, 'unit-only'],
  ['a schema file with a unit test cited', ['prisma/schema.prisma'], note(item('AC1', 'test/unit/events.test.js')), {}, 'unit-only'],
  ['a .sql query with a unit test cited', ['src/queries/orders.sql'], note(item('AC1', 'test/unit/orders.test.js')), {}, 'unit-only'],
  ['a declared services.paths file with a unit test cited', ['src/db/orders.js'], note(item('AC1', 'test/unit/orders.test.js')), { paths: ['src/db/**'] }, 'unit-only'],
  ['a data path in another case', ['DB/Migrations/005.SQL'], note(item('AC1', 'test/unit/users.test.js')), {}, 'unit-only'],
  ['a migration with an integration test cited', [MIGRATION], note(item('AC1', 'test/integration/users.test.js')), {}, 'proven'],
  ['a migration with a journey cited', [MIGRATION], note(item('AC1', 'e2e/users.spec.js')), {}, 'proven'],
  ['a migration with a model test cited', [MIGRATION], note(item('AC1', 'test/model/users.test.js')), {}, 'proven'],
  ['cited tests pooled over criteria: AC2 cites an integration test', [MIGRATION], note(item('AC1', 'test/unit/a.test.js'), item('AC2', 'test/integration/b.test.js')), {}, 'proven'],
  ['an integration test beside an undeclared one', [MIGRATION], note(item('AC1', 'test/integration/a.test.js', 'src/a.test.js')), {}, 'proven'],
  ['a cited test whose layer is not declared', [MIGRATION], note(item('AC1', 'test/users.test.js')), {}, 'cannot-tell'],
  ['a unit test beside an undeclared one', [MIGRATION], note(item('AC1', 'test/unit/a.test.js', 'src/a.test.js')), {}, 'cannot-tell'],
  ['no cited test', [MIGRATION], note(HAND), {}, 'cannot-tell'],
  ['no data path touched', ['src/users.js'], note(item('AC1', 'test/unit/users.test.js')), {}, 'not-applicable'],
  ['a services.paths file when the project declares none', ['src/db/orders.js'], note(item('AC1', 'test/unit/orders.test.js')), {}, 'not-applicable'],
  ['the only data-pattern file is a declared integration test', ['test/integration/migrations/users.sql'], note(item('AC1', 'test/unit/users.test.js')), {}, 'not-applicable'],
];

test('decideRealServices gives the job the verdict its data paths and cited layers call for', () => {
  for (const [name, changed, text, services, verdict] of VERDICTS) assert.equal(decide(changed, text, services).verdict, verdict, name);
  assert.deepEqual(decide(['src/users.js', MIGRATION, 'migrations/1.sql', MIGRATION], note(item('AC1', 'test/unit/a.test.js'))).paths, [MIGRATION, 'migrations/1.sql'], 'each data path once, in diff order');
  assert.equal(decide([MIGRATION], note(item('AC1', 'test/unit/a.test.js')), {}, { merging: false }).verdict, 'unit-only', 'merging false is the gate round');
});

test('decideRealServices under flag: unit-only is a warning, recorded once as sloppy work', () => {
  const d = decide([MIGRATION, 'src/users.js'], note(item('AC1', 'test/unit/users.test.js'), item('AC2', 'test/unit/users.test.js')));
  assert.deepEqual([d.pass, d.mode, d.verdict, d.reason], [true, 'flag', 'unit-only', null]);
  assert.deepEqual(d.record, { mode: 'flag', verdict: 'unit-only', paths: [MIGRATION] });
  assert.deepEqual(d.sloppy, [{ kind: 'gate-data-change-unit-only', detail: '1 data path' }]);
  assert.equal(d.section, [
    DATA_CHANGE_HEAD,
    '',
    `The diff changes data paths (${MIGRATION}), and every test the build note cites is in a path declared as another layer: test/unit/users.test.js (unit). The gate reads paths, not test bodies: "unit only" means no cited test is in a path declared as integration, journey or model.`,
    '',
    'Warning, not blocking (services.mode: flag). Reviewers: judge whether a test runs against the real service.',
    'Cite an integration test that runs against the real service, or say in the build note why none can be written.',
  ].join('\n'));
  assert.equal(DATA_CHANGE_HEAD, '## Data changes');
});

test('decideRealServices under block: only unit-only fails the gate, with a Must fix line', () => {
  const block = { mode: 'block' };
  const d = decide([MIGRATION], note(item('AC1', 'test/unit/users.test.js')), block);
  assert.equal(d.pass, false);
  assert.deepEqual(d.sloppy, [], 'a blocked gate records no sloppy work for it');
  assert.equal(d.reason, `Data changes (unit-only): ${MIGRATION} changed, and no cited test is in a path declared as integration, journey or model (listed under "Data changes"). Cite an integration test that runs against the real service, or say in the build note why none can be written.`);
  assert.ok(d.section?.includes('\nThis blocks the gate (services.mode: block).\n'), d.section ?? '');
  assert.deepEqual(d.record, { mode: 'block', verdict: 'unit-only', paths: [MIGRATION] });
  for (const [name, text] of [['proven', note(item('AC1', 'test/integration/a.test.js'))], ['cannot tell', note(item('AC1', 'src/a.test.js'))], ['no cited test', note(HAND)]] as const) {
    const other = decide([MIGRATION], text, block);
    assert.deepEqual([other.pass, other.reason, other.sloppy], [true, null, []], name);
  }
  assert.equal(decide([MIGRATION], note(item('AC1', 'test/unit/a.test.js')), block, { merging: true }).pass, false, 'the base check at merge time runs it under block');
});

test('decideRealServices: cannot-tell and proven are one short section, never blocking and never sloppy', () => {
  const none = decide([MIGRATION], note(HAND), { mode: 'block' });
  assert.equal(none.section, `${DATA_CHANGE_HEAD}\n\nCould not tell whether a test runs against the real service: the diff changes data paths (${MIGRATION}), but the build note quotes no test. Not blocking.`);
  assert.deepEqual([none.pass, none.sloppy, none.record], [true, [], { mode: 'block', verdict: 'cannot-tell', paths: [MIGRATION] }]);
  const undeclared = decide([MIGRATION], note(item('AC1', 'test/unit/a.test.js', 'test/users.test.js')));
  assert.equal(undeclared.section, `${DATA_CHANGE_HEAD}\n\nCould not tell whether a test runs against the real service: the diff changes data paths (${MIGRATION}), but no layer is declared for test/users.test.js (testPlan.paths, journeyTests). Not blocking.`);
  assert.deepEqual([undeclared.verdict, undeclared.sloppy], ['cannot-tell', []]);
  const bare = decideRealServices({ changed: [MIGRATION], note: note(item('AC1', 'test/unit/a.test.js')) }, cfgOf({}, {}, []));
  assert.deepEqual([bare.verdict, bare.pass, bare.sloppy], ['cannot-tell', true, []], 'a project that declares no test paths is never unit-only');
  const proven = decide([MIGRATION], note(item('AC1', 'test/integration/users.test.js')));
  assert.equal(proven.section, `${DATA_CHANGE_HEAD}\n\nPASS: the diff changes data paths (${MIGRATION}), and the build note cites a test in a path declared as integration, journey or model (test/integration/users.test.js). The gate reads paths, not test bodies.`);
  assert.deepEqual([proven.pass, proven.sloppy, proven.record], [true, [], { mode: 'flag', verdict: 'proven', paths: [MIGRATION] }]);
});

test('decideRealServices names at most five data paths in text and keeps at most ten in the record', () => {
  const seven = Array.from({ length: 7 }, (_, i) => `db/migrations/m${i}.sql`);
  const d = decide(seven, note(item('AC1', 'test/unit/a.test.js')), { mode: 'block' });
  const shown = 'db/migrations/m0.sql, db/migrations/m1.sql, db/migrations/m2.sql, db/migrations/m3.sql, db/migrations/m4.sql, and 2 more';
  assert.ok(d.reason?.startsWith(`Data changes (unit-only): ${shown} changed,`), d.reason ?? '');
  assert.ok(!d.reason?.includes('m5.sql'), d.reason ?? '');
  assert.deepEqual(d.record?.paths, seven);
  assert.equal(d.paths.length, 7);
  assert.deepEqual(decide(seven, note(item('AC1', 'test/unit/a.test.js'))).sloppy, [{ kind: 'gate-data-change-unit-only', detail: '7 data paths' }]);
  const twelve = Array.from({ length: 12 }, (_, i) => `db/migrations/m${i}.sql`);
  const big = decide(twelve, note(item('AC1', 'test/unit/a.test.js')));
  assert.deepEqual(big.record?.paths, twelve.slice(0, 10));
  assert.equal(big.paths.length, 12);
  const many = decide([MIGRATION], note(`- AC1: met. Proven by ${Array.from({ length: 7 }, (_, i) => `\`test/unit/t${i}.test.js\` ("case ${i}")`).join(' and ')}.`));
  assert.ok(many.section?.includes('test/unit/t4.test.js (unit), and 2 more.'), many.section ?? '');
});

test('decideRealServices shows nothing when off, under flag at merge time, with no data path, or on junk, and never throws', () => {
  const text = note(item('AC1', 'test/unit/a.test.js'));
  const nothing = (d: ReturnType<typeof decideRealServices>, name: string) => assert.deepEqual([d.pass, d.verdict, d.reason, d.section, d.record, d.paths, d.sloppy], [true, 'not-applicable', null, null, null, [], []], name);
  nothing(decide([MIGRATION], text, { mode: 'off' }), 'off');
  nothing(decide([MIGRATION], text, {}, { merging: true }), 'flag at merge time');
  nothing(decide(['src/users.js', 'README.md'], text), 'no data path');
  nothing(decide([], text), 'no changed path');
  for (const changed of [null, undefined, 42, MIGRATION, { 0: MIGRATION }, [null, 7, '']]) nothing(decide(changed, text), String(JSON.stringify(changed)));
  for (const input of [null, undefined, [null], 'x', 42]) nothing(decideRealServices(input, cfgOf()), String(input));
  nothing(decideRealServices({ changed: [MIGRATION], note: text }, { get services(): unknown { throw new Error('boom'); } }), 'a throwing config');
  for (const n of [null, 42, '', '# Build\n']) assert.equal(decide([MIGRATION], n).verdict, 'cannot-tell', `an unreadable note cites no test: ${String(n)}`);
  for (const c of [null, 42, {}, { services: 'x' }]) assert.equal(decideRealServices({ changed: [MIGRATION], note: text }, c).verdict, 'not-applicable', String(JSON.stringify(c)));
});

test('servicesMode: flag by default, services.mode when it is a mode, the default otherwise', () => {
  assert.deepEqual(DEFAULT_CONFIG.services, { mode: 'flag', paths: [], run: [], mocks: [] });
  assert.deepEqual(['off', 'flag', 'block'].map((mode) => servicesMode({ services: { mode } })), ['off', 'flag', 'block']);
  for (const c of [null, {}, { services: { mode: 'loud' } }, { services: 'block' }, { get services(): unknown { throw new Error('boom'); } }]) assert.equal(servicesMode(c), 'flag');
});

test('servicesConfigProblems checks services.mode, services.paths and services.run and names an unknown setting', () => {
  for (const c of [{}, DEFAULT_CONFIG, { services: { mode: 'block', paths: ['src/db/**'] } }, { services: { paths: ['src/db/**'] } }, { services: {} }, { services: { run: [] } }]) assert.deepEqual(servicesConfigProblems(c), [], JSON.stringify(c));
  assert.deepEqual(servicesConfigProblems({ services: 'flag' }), ['services must be an object with mode, paths, run and mocks.']);
  assert.deepEqual(servicesConfigProblems({ services: null }), ['services must be an object with mode, paths, run and mocks.']);
  assert.deepEqual(servicesConfigProblems({ services: { mode: 'loud', env: [], paths: 'src/**' } }), [
    'services.env is not a setting: use mode, paths, run, mocks.',
    'services.mode must be one of: off, flag, block.',
    'services.paths must be a list of path patterns, each a non-empty string.',
  ]);
  for (const paths of [[''], ['src/**', 42], {}, null]) assert.deepEqual(servicesConfigProblems({ services: { paths } }), ['services.paths must be a list of path patterns, each a non-empty string.'], JSON.stringify(paths));
  assert.deepEqual(servicesConfigProblems({ get services(): unknown { throw new Error('boom'); } }), ['services could not be read.']);
  assert.deepEqual(servicesConfigProblems(null), []);
});
