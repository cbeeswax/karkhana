// Tests of factory/lib/core/spec/service-run.mts: the services main's config declares around the checks (#713), the
// list's problems, the plan's order, the gate file's "Services" section and the reason a service not ready fails the run.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  SERVICES_HEAD,
  SERVICE_RUN_LIMITS,
  branchServicesIgnored,
  serviceFailureReason,
  serviceLogTail,
  serviceRunPlan,
  serviceRunProblems,
  servicesConfigProblems,
  servicesVerdict,
} from '../factory/lib/core.mts';
import type { ServiceNotReady, ServicesRun } from '../factory/lib/core/spec/index.mts';

const DB = { name: 'db', start: 'docker compose up -d db', ready: 'pg_isready -h localhost', stop: 'docker compose stop db', readyTimeoutMs: 30000 };
const CACHE = { name: 'cache_2', start: 'redis-server', ready: 'redis-cli ping' };

// [name, services.run, the problems]
const PROBLEMS: [string, unknown, string[]][] = [
  ['left out', undefined, []],
  ['empty', [], []],
  ['two well-formed services', [DB, CACHE], []],
  ['not a list', { db: DB }, ['services.run must be a list of services, each { name, start, ready, stop, readyTimeoutMs }.']],
  ['an entry that is text', ['docker compose up'], ['services.run[0] must be an object with name, start and ready.']],
  ['an unknown key', [{ ...CACHE, env: { A: '1' } }], ['services.run[0].env is not a setting: use name, start, ready, stop, readyTimeoutMs.']],
  ['a name with a space', [{ ...CACHE, name: 'my db' }], ['services.run[0].name must be 1 to 40 letters, digits, dashes or underscores.']],
  ['a name with a path', [{ ...CACHE, name: '../x' }], ['services.run[0].name must be 1 to 40 letters, digits, dashes or underscores.']],
  ['a name too long', [{ ...CACHE, name: 'a'.repeat(41) }], ['services.run[0].name must be 1 to 40 letters, digits, dashes or underscores.']],
  ['a name used twice', [CACHE, CACHE], ['services.run[1].name cache_2 is used twice: each service needs its own name.']],
  ['no start', [{ name: 'db', ready: 'true' }], ['services.run[0].start must be a command, a non-empty string.']],
  ['a blank ready', [{ ...CACHE, ready: '  ' }], ['services.run[0].ready must be a command that exits 0 once the service answers, a non-empty string.']],
  ['an empty stop', [{ ...CACHE, stop: '' }], ['services.run[0].stop must be a command, a non-empty string, or left out.']],
  ['a timeout below the least', [{ ...CACHE, readyTimeoutMs: 999 }], ['services.run[0].readyTimeoutMs must be a whole number of milliseconds from 1000 to 600000.']],
  ['a timeout above the most', [{ ...CACHE, readyTimeoutMs: 600001 }], ['services.run[0].readyTimeoutMs must be a whole number of milliseconds from 1000 to 600000.']],
  ['a timeout that is not whole', [{ ...CACHE, readyTimeoutMs: 1500.5 }], ['services.run[0].readyTimeoutMs must be a whole number of milliseconds from 1000 to 600000.']],
  ['the bounds themselves', [{ ...CACHE, readyTimeoutMs: 1000 }, { ...DB, readyTimeoutMs: 600000 }], []],
  ['nine services', Array.from({ length: 9 }, (_, i) => ({ ...CACHE, name: `s${i}` })), ['services.run lists 9 services: at most 8.']],
];

test('services.run: each problem is named by its position, and a well-formed list has none', () => {
  for (const [name, run, problems] of PROBLEMS) assert.deepEqual(serviceRunProblems(run), problems, name);
  assert.equal(SERVICE_RUN_LIMITS.services, 8);
});

test('servicesConfigProblems takes run as a setting and adds its problems', () => {
  assert.deepEqual(servicesConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(servicesConfigProblems({ services: { mode: 'flag', paths: [], run: [DB] } }), []);
  assert.deepEqual(servicesConfigProblems({ services: { run: [{ name: 'db' }] } }), [
    'services.run[0].start must be a command, a non-empty string.',
    'services.run[0].ready must be a command that exits 0 once the service answers, a non-empty string.',
  ]);
  assert.deepEqual(DEFAULT_CONFIG.services.run, []);
});

test('the plan starts in list order and stops in reverse, with the defaults filled in; a list with a problem starts nothing', () => {
  const plan = serviceRunPlan({ services: { run: [DB, CACHE] } });
  assert.deepEqual(plan, {
    start: [
      { name: 'db', start: DB.start, ready: DB.ready, stop: DB.stop, readyTimeoutMs: 30000 },
      { name: 'cache_2', start: CACHE.start, ready: CACHE.ready, stop: null, readyTimeoutMs: 60000 },
    ],
    stopOrder: ['cache_2', 'db'],
    problems: [],
  });
  for (const cfg of [null, {}, DEFAULT_CONFIG, { services: 'x' }]) assert.deepEqual(serviceRunPlan(cfg), { start: [], stopOrder: [], problems: [] });
  const bad = serviceRunPlan({ services: { run: [DB, { ...CACHE, name: 'db' }] } });
  assert.deepEqual([bad.start, bad.stopOrder, bad.problems], [[], [], ['services.run[1].name db is used twice: each service needs its own name.']]);
  assert.deepEqual(serviceRunPlan({ get services(): unknown { throw new Error('boom'); } }).problems, ['services.run could not be read.']);
});

test("a branch's own services key is ignored when it differs from main's, and only then", () => {
  const main = { ...DEFAULT_CONFIG, services: { mode: 'flag', paths: [], run: [DB], mocks: [] } };
  assert.equal(branchServicesIgnored(main, null), false);
  assert.equal(branchServicesIgnored(main, { checks: [] }), false);
  assert.equal(branchServicesIgnored(main, { services: { run: [DB] } }), false, "the branch's copy of main's value");
  assert.equal(branchServicesIgnored(main, { services: { run: [DB, CACHE] } }), true);
  assert.equal(branchServicesIgnored(main, { services: { mode: 'off' } }), true);
  assert.equal(branchServicesIgnored(DEFAULT_CONFIG, { services: { run: [CACHE] } }), true, 'a branch that adds services to a main with none');
});

test('the log tail: the last 20 non-blank lines, each on one line and at most 200 characters', () => {
  const log = `${Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\r\n')}\n\n`;
  const tail = serviceLogTail(log);
  assert.equal(tail.length, 20);
  assert.deepEqual([tail[0], tail.at(-1)], ['line 11', 'line 30']);
  assert.deepEqual(serviceLogTail(`${'x'.repeat(250)}\ttab end`), [`${'x'.repeat(200)}...`]);
  assert.deepEqual(serviceLogTail('a\u0007b'), ['a b']);
  assert.deepEqual([serviceLogTail(''), serviceLogTail(null), serviceLogTail('\n\n')], [[], [], []]);
});

const notReady = (over: Partial<ServiceNotReady> = {}): ServiceNotReady => ({ name: 'db', why: 'timeout', code: null, ms: 60010, limitMs: 60000, log: 'starting\nwaiting for the port\n', logName: 'service-db.log', ...over });

test('the failure reason names the service, why, and the last lines of its log', () => {
  assert.equal(serviceFailureReason(notReady(), 'the job folder'), [
    'Services (not ready): db did not become ready within 60000 ms, so no check ran. The last 2 lines of its log (service-db.log in the job folder):',
    '    starting',
    '    waiting for the port',
  ].join('\n'));
  assert.equal(serviceFailureReason(notReady({ why: 'exited', code: 3, ms: 412, log: 'port in use' }), 'the job folder'), [
    'Services (not ready): db exited with code 3 after 412 ms, before its ready command passed, so no check ran. The last line of its log (service-db.log in the job folder):',
    '    port in use',
  ].join('\n'));
  assert.equal(serviceFailureReason(notReady({ log: '' }), 'the git folder'), 'Services (not ready): db did not become ready within 60000 ms, so no check ran. Its log (service-db.log in the git folder) is empty.');
});

const emptyRun = (): ServicesRun => ({ leftovers: [], ready: [], failed: null, skipped: [], stopped: [] });

test('the Services section: nothing when nothing was declared, left over or ignored', () => {
  assert.equal(servicesVerdict(emptyRun(), { branchIgnored: false, where: 'the job folder' }), null);
  assert.deepEqual(servicesVerdict(emptyRun(), { branchIgnored: true, where: 'the job folder' }), {
    pass: true, reason: null, record: null,
    section: `${SERVICES_HEAD}\n\nThe branch's factory/factory.config.json sets \`services\` differently from main's. That is ignored: services come from main's config only.`,
  });
});

test('the Services section lists each service in start order with its ready time and how it stopped', () => {
  const run: ServicesRun = {
    leftovers: ['db'],
    ready: [{ name: 'db', readyMs: 812 }, { name: 'cache', readyMs: 20 }, { name: 'queue', readyMs: 5 }],
    failed: null,
    skipped: [],
    stopped: [{ name: 'queue', code: 1, timedOut: false }, { name: 'cache', code: null, timedOut: false }, { name: 'db', code: 0, timedOut: false }],
  };
  assert.deepEqual(servicesVerdict(run, { branchIgnored: false, where: 'the job folder' }), {
    pass: true, reason: null, record: null,
    section: [
      '## Services',
      '',
      "Started from main's config (`services.run`) before the checks, in list order, and stopped after them in reverse order.",
      '',
      '- db: ready after 812 ms; its stop command exited 0, then its process tree was ended.',
      '- cache: ready after 20 ms; no stop command, its process tree was ended.',
      '- queue: ready after 5 ms; its stop command exited 1, then its process tree was ended.',
      '',
      'Left over from an earlier run and ended first: db.',
    ].join('\n'),
  });
});

test('a service not ready fails the verdict: the section says why and names those not started', () => {
  const run: ServicesRun = {
    leftovers: [],
    ready: [{ name: 'db', readyMs: 900 }],
    failed: notReady({ name: 'cache', why: 'exited', code: 2, ms: 300, log: 'no config', logName: 'service-cache.log' }),
    skipped: ['queue'],
    stopped: [{ name: 'cache', code: 124, timedOut: true }, { name: 'db', code: 0, timedOut: false }],
  };
  const v = servicesVerdict(run, { branchIgnored: true, where: 'the job folder' });
  assert.equal(v?.pass, false);
  assert.equal(v?.reason, 'Services (not ready): cache exited with code 2 after 300 ms, before its ready command passed, so no check ran. The last line of its log (service-cache.log in the job folder):\n    no config');
  assert.equal(v?.section, [
    '## Services',
    '',
    "Started from main's config (`services.run`) before the checks, in list order, and stopped after them in reverse order.",
    '',
    '- db: ready after 900 ms; its stop command exited 0, then its process tree was ended.',
    '- cache: not ready: it exited with code 2 after 300 ms, before its ready command passed; its stop command ran out of time (30000 ms), then its process tree was ended.',
    '- queue: not started, because cache was not ready.',
    '',
    "The branch's factory/factory.config.json sets `services` differently from main's. That is ignored: services come from main's config only.",
  ].join('\n'));
});
