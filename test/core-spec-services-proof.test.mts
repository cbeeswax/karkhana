// Tests of factory/lib/core/spec/services-proof.mts: for a job whose data change check applies (#712), whether its cited
// integration tests ran with main's declared services up (#713), and a proof whose every cited integration test file
// holds a `services.mocks` pattern (#721).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  SERVICES_PROOF_LIMITS,
  decideRealServices,
  decideServicesProof,
  serviceMocksProblems,
  servicesConfigProblems,
  servicesProofFiles,
  servicesProofLine,
  withServicesProof,
} from '../factory/lib/core.mts';

const PATHS = { unit: ['test/unit/**'], integration: ['test/integration/**'], model: ['test/model/**'] };
const DB = { name: 'db', start: 'node db.js', ready: 'node ready.js' };
const CACHE = { name: 'cache', start: 'node cache.js', ready: 'node ready.js' };
const cfgOf = (services: object = {}) => ({ ...DEFAULT_CONFIG, journeyTests: ['e2e/**'], testPlan: { ...DEFAULT_CONFIG.testPlan, paths: PATHS }, services: { ...DEFAULT_CONFIG.services, run: [DB], ...services } });
const note = (...paths: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', `- AC1: met. Proven by ${paths.map((p, i) => `\`${p}\` ("case ${i + 1}")`).join(' and ')}.`, ''].join('\n');
const MIGRATION = ['db/migrations/004_rename.sql'];
const INT = 'test/integration/users.test.js';
const INT2 = 'test/integration/orders.test.js';
const UNIT = 'test/unit/users.test.js';
const runOf = (...ready: string[]) => ({ leftovers: [], ready: ready.map((name) => ({ name, readyMs: 10 })), failed: null, skipped: [], stopped: [] });
const MOCK = "jest.mock('../../src/db')";

/** The data change verdict and the services check over it, for a note citing `paths` under `services`. */
function decide(paths: string[], { services = {}, run = runOf('db'), checksPassed = true, texts = {}, merging = false, changed = MIGRATION }: { services?: object; run?: unknown; checksPassed?: boolean; texts?: object; merging?: boolean; changed?: string[] } = {}) {
  const cfg = cfgOf(services);
  const dataChange = decideRealServices({ changed, note: note(...paths), merging }, cfg);
  const input = { dataChange, note: note(...paths), run, checksPassed, texts, merging };
  return { dataChange, input, cfg, proof: decideServicesProof(input, cfg) };
}

test('each verdict and what it rests on', () => {
  // [name, cited paths, options, verdict]
  const rows: [string, string[], Parameters<typeof decide>[1], string][] = [
    ['every declared service ready and the checks passed', [INT], {}, 'with-services'],
    ['two services, both ready', [INT], { services: { run: [DB, CACHE] }, run: runOf('db', 'cache') }, 'with-services'],
    ['a model test counts as integration or higher', ['test/model/users.test.js'], {}, 'with-services'],
    ['a journey test counts as integration or higher', ['e2e/users.spec.js'], {}, 'with-services'],
    ['main declares no services.run', [INT], { services: { run: [] }, run: runOf() }, 'no-services'],
    ['no services and only unit tests cited', [UNIT], { services: { run: [] } }, 'no-services'],
    ['a declared service is not among the ready ones', [INT], { services: { run: [DB, CACHE] }, run: runOf('db') }, 'services-not-up'],
    ['a service failed', [INT], { run: { ...runOf(), failed: { name: 'db' } } }, 'services-not-up'],
    ['the checks ran inside no services run', [INT], { run: null }, 'services-not-up'],
    ['the run list cannot be read', [INT], { services: { run: [{ name: 'db' }] } }, 'services-not-up'],
    ['only unit tests cited (unit-only)', [UNIT], {}, 'cannot-tell'],
    ['a cited test of no declared layer (cannot tell at the data change check)', ['src/users.test.js'], {}, 'cannot-tell'],
    ['the checks did not all pass', [INT], { checksPassed: false }, 'cannot-tell'],
  ];
  for (const [name, paths, opts, verdict] of rows) {
    const { proof } = decide(paths, opts);
    assert.equal(proof.record?.verdict, verdict, name);
    assert.equal(proof.lines.length, 1, name);
    assert.ok(proof.lines[0]?.startsWith('Services: '), name);
    assert.deepEqual(proof.sloppy, [], name);
  }
  const up = decide([INT]).proof.lines[0] ?? '';
  assert.match(up, /every service in `services\.run` up \(db\)/);
  assert.match(up, /not that a test used them/);
  assert.match(decide([INT], { services: { run: [DB, CACHE] }, run: runOf('db') }).proof.lines[0] ?? '', /but cache did not get ready/);
});

test('nothing to record: no data path, services.mode off, at merge time, and an unreadable input', () => {
  assert.deepEqual(decide([INT], { changed: ['src/parse.js'] }).proof, { record: null, lines: [], sloppy: [] });
  assert.deepEqual(decide([INT], { services: { mode: 'off', mocks: ['jest.mock'] }, texts: { [INT]: MOCK } }).proof, { record: null, lines: [], sloppy: [] });
  // Under block the data change check runs at merge time; the services check still skips it.
  const merging = decide([INT], { services: { mode: 'block', mocks: ['jest.mock'] }, merging: true, texts: { [INT]: MOCK } });
  assert.equal(merging.dataChange.verdict, 'proven');
  assert.deepEqual(merging.proof, { record: null, lines: [], sloppy: [] });
  assert.deepEqual(servicesProofFiles(merging.input, merging.cfg), []);
  for (const input of [null, 'x', {}, { dataChange: { verdict: 'not-applicable', record: null } }, { dataChange: { verdict: 'proven', record: null } }]) {
    assert.deepEqual(decideServicesProof(input, cfgOf()), { record: null, lines: [], sloppy: [] }, JSON.stringify(input));
  }
  assert.deepEqual(decideServicesProof({ get dataChange(): unknown { throw new Error('boom'); } }, cfgOf()), { record: null, lines: [], sloppy: [] });
});

test('mock patterns: plain substrings of each cited integration file; every one mocked is flagged once, with a count', () => {
  const services = { mocks: ['jest.mock(', 'new MockDb'] };
  const both = decide([INT, INT2, UNIT], { services, texts: { [INT]: MOCK, [INT2]: 'const db = new MockDb();' } });
  assert.deepEqual(both.proof.record, { verdict: 'with-services', mocked: 2, files: 2 });
  assert.equal(both.proof.lines.length, 2);
  assert.match(both.proof.lines[1] ?? '', /^Mock only: every cited integration test file \(test\/integration\/users\.test\.js, test\/integration\/orders\.test\.js\) holds a mock pattern/);
  assert.match(both.proof.lines[1] ?? '', /not blocking under any services\.mode/);
  assert.deepEqual(both.proof.sloppy, [{ kind: 'gate-data-mock-only', detail: '2 mocked test files' }]);
  // The files read are the cited integration ones, not the unit test.
  assert.deepEqual(servicesProofFiles(both.input, both.cfg), [INT, INT2]);
  const one = decide([INT], { services, texts: { [INT]: MOCK } });
  assert.deepEqual(one.proof.sloppy, [{ kind: 'gate-data-mock-only', detail: '1 mocked test file' }]);
  for (const s of [...both.proof.sloppy, ...one.proof.sloppy]) assert.match(s.detail ?? '', /^[A-Za-z0-9 ._,:-]{1,80}$/);
  // Mock only is told apart from the services verdict: no services declared, still flagged.
  assert.deepEqual(decide([INT], { services: { ...services, run: [] }, texts: { [INT]: MOCK } }).proof.record, { verdict: 'no-services', mocked: 1, files: 1 });
  // One file of two mocked: counted, not flagged.
  const half = decide([INT, INT2], { services, texts: { [INT]: MOCK, [INT2]: 'await db.query("select 1")' } });
  assert.deepEqual([half.proof.record, half.proof.sloppy, half.proof.lines.length], [{ verdict: 'with-services', mocked: 1, files: 2 }, [], 1]);
  // An unreadable file is not mocked; a missing text counts as unreadable.
  assert.deepEqual(decide([INT, INT2], { services, texts: { [INT]: MOCK, [INT2]: null } }).proof.sloppy, []);
  assert.deepEqual(decide([INT, INT2], { services, texts: { [INT]: MOCK } }).proof.sloppy, []);
  // A pattern is matched as plain text, never as a regular expression.
  assert.deepEqual(decide([INT], { services: { mocks: ['.*'] }, texts: { [INT]: 'anything' } }).proof.record?.mocked, 0);
  assert.deepEqual(decide([INT], { services: { mocks: ['.*'] }, texts: { [INT]: 'a .* b' } }).proof.record?.mocked, 1);
  // No patterns: nothing is read and nothing is mocked.
  const plain = decide([INT], { texts: { [INT]: MOCK } });
  assert.deepEqual([plain.proof.record?.mocked, servicesProofFiles(plain.input, plain.cfg)], [0, []]);
  // No cited integration file: nothing can be mock only.
  assert.deepEqual(decide([UNIT], { services, texts: { [UNIT]: MOCK } }).proof.sloppy, []);
  // Only the first 20 well-formed patterns count.
  const many = [...Array.from({ length: 20 }, (_, i) => `pattern-${i}`), 'jest.mock('];
  assert.equal(decide([INT], { services: { mocks: many }, texts: { [INT]: MOCK } }).proof.record?.mocked, 0);
});

test('withServicesProof adds the lines under Data changes, the record entry and the sloppy work, and never changes pass or reason', () => {
  const blocked = decide([UNIT], { services: { mode: 'block' } });
  assert.equal(blocked.dataChange.pass, false);
  const merged = withServicesProof(blocked.dataChange, blocked.proof);
  assert.deepEqual([merged.pass, merged.reason], [blocked.dataChange.pass, blocked.dataChange.reason]);
  assert.ok(merged.section?.startsWith(blocked.dataChange.section ?? 'x'));
  assert.ok(merged.section?.endsWith(blocked.proof.lines.join('\n')));
  assert.deepEqual(merged.record, { ...blocked.dataChange.record, services: { verdict: 'cannot-tell', mocked: 0, files: 0 } });
  const mocked = decide([INT], { services: { mocks: ['jest.mock('] }, texts: { [INT]: MOCK } });
  const withMock = withServicesProof(mocked.dataChange, mocked.proof);
  assert.equal(withMock.pass, true);
  assert.deepEqual(withMock.sloppy, [{ kind: 'gate-data-mock-only', detail: '1 mocked test file' }]);
  // Flagged unit-only and mock-only sloppy work keep their order.
  const flagged = decide([UNIT], {});
  assert.deepEqual(withServicesProof(flagged.dataChange, flagged.proof).sloppy.map((s) => s.kind), ['gate-data-change-unit-only']);
  const none = decide([INT], { changed: ['src/parse.js'] });
  assert.equal(withServicesProof(none.dataChange, none.proof), none.dataChange);
});

test('servicesProofLine reads the last gate record', () => {
  const gate = (services: unknown) => ({ dataChange: { mode: 'flag', verdict: 'proven', paths: [], services } });
  assert.equal(servicesProofLine(gate({ verdict: 'with-services', mocked: 0, files: 2 })), 'data services: with-services, 2 cited integration test files');
  assert.equal(servicesProofLine(gate({ verdict: 'no-services', mocked: 1, files: 1 })), 'data services: no-services, 1 cited integration test file, 1 mocked (mock only)');
  assert.equal(servicesProofLine(gate({ verdict: 'with-services', mocked: 1, files: 3 })), 'data services: with-services, 3 cited integration test files, 1 mocked');
  for (const bad of [undefined, null, {}, { dataChange: null }, gate(undefined), gate({ verdict: 'up', mocked: 0, files: 0 }), gate({ verdict: 'cannot-tell', mocked: -1, files: 0 }), gate({ verdict: 'cannot-tell', mocked: 0 })]) {
    assert.equal(servicesProofLine(bad), null, JSON.stringify(bad));
  }
});

test('services.mocks: at most 20 plain strings of 1 to 80 characters, checked with the rest of services', () => {
  assert.deepEqual(SERVICES_PROOF_LIMITS, { bytes: 200 * 1024, mocks: 20, mockChars: 80 });
  for (const ok of [undefined, [], ['jest.mock('], Array.from({ length: 20 }, () => 'x'.repeat(80))]) assert.deepEqual(serviceMocksProblems(ok), [], JSON.stringify(ok));
  assert.deepEqual(serviceMocksProblems('jest.mock'), ['services.mocks must be a list of at most 20 plain strings that mark a mock of a service, each 1 to 80 characters.']);
  assert.deepEqual(serviceMocksProblems(Array.from({ length: 21 }, () => 'x')), ['services.mocks lists 21 patterns: at most 20.']);
  assert.deepEqual(serviceMocksProblems(['', 'x'.repeat(81), 'a\nb', 42]), ['services.mocks holds 4 entries that are not a plain string of 1 to 80 characters on one line.']);
  assert.deepEqual(serviceMocksProblems(['']), ['services.mocks holds 1 entry that is not a plain string of 1 to 80 characters on one line.']);
  assert.deepEqual(servicesConfigProblems({ services: { mocks: ['jest.mock('] } }), []);
  assert.deepEqual(servicesConfigProblems({ services: { mocks: [''] } }), ['services.mocks holds 1 entry that is not a plain string of 1 to 80 characters on one line.']);
});
