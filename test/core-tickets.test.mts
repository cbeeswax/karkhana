// Tests of factory/lib/core/tickets.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  STAGES,
  countsAsRunning,
  decideTicketIntake,
  filedChild,
  jobFiles,
  localSplitStatus,
  nextLocalId,
  parseDependencies,
  parseTrackerCommand,
  pathsIn,
  planStarts,
  sharedPaths,
  validateTickets,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  BILLING,
  CLS,
  CLS_MSG,
  LONG_K,
  PARENT,
  TKT,
  billing,
  byKey,
  kid,
  name,
  ticket,
} from './core-shared.mts';
import type { LocalTicket } from './core-shared.mts';
import type { SplitStatus } from '../factory/lib/core/tickets.mts';
import { dig } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

/** localSplitStatus for a split it reads: its status, checked not null before the test reads it. */
const splitOf = (...args: Parameters<typeof localSplitStatus>): SplitStatus => {
  const s = localSplitStatus(...args);
  assert.ok(s);
  return s;
};


test('dependencies are read from ticket text', () => {
  assert.deepEqual(parseDependencies('Part of #3.\nDepends on #12, #13 and #14'), [12, 13, 14]);
  assert.deepEqual(parseDependencies('blocked by #7\n\nDepends on: #9'), [7, 9]);
  assert.deepEqual(parseDependencies('Fixes #5, see also #6. Nothing depends on this.'), []);
  assert.deepEqual(parseDependencies(''), []);
});

test('ticket comments addressed to the factory are understood, and others are ignored', () => {
  assert.deepEqual(parseTrackerCommand('/factory approve'), { action: 'approve', text: '' });
  assert.deepEqual(parseTrackerCommand('  /Factory LGTM '), { action: 'approve', text: '' });
  assert.deepEqual(parseTrackerCommand('/factory reject out of scope for now'), { action: 'reject', text: 'out of scope for now' });
  assert.deepEqual(parseTrackerCommand('/factory 1: option B. 2: keep the old name'), { action: 'feedback', text: '1: option B. 2: keep the old name' });
  assert.deepEqual(parseTrackerCommand('/factory approve but rename the flag'), { action: 'feedback', text: 'approve but rename the flag' });
  assert.equal(parseTrackerCommand('looks good to me, approve'), null);
  assert.equal(parseTrackerCommand('/factory'), null);
  assert.equal(parseTrackerCommand('**Factory** (job x): needs a human'), null, 'the factory never answers itself');
});

test('a proposed split is validated and ordered by dependency', () => {
  const body = 'Build the thing described here, done when the listed checks pass.';
  const t = (key: string, dependsOn: string[] = []) => ({ key, title: `Build ${key}`, body, dependsOn });
  assert.deepEqual(validateTickets([t('ui', ['api']), t('api', ['schema']), t('schema')]), { problems: [], order: ['schema', 'api', 'ui'] });
  assert.match(validateTickets([t('only')]).problems.join(' '), /at least two tickets/);
  assert.match(validateTickets([t('a', ['b']), t('b', ['a'])]).problems.join(' '), /in a circle/);
  assert.match(validateTickets([t('a', ['ghost']), t('b')]).problems.join(' '), /not one of the tickets/);
  assert.match(validateTickets([t('a'), t('a')]).problems.join(' '), /used twice/);
  assert.match(validateTickets([{ ...t('a'), body: 'todo' }, t('b')]).problems.join(' '), /how to tell it is done/);
  assert.match(validateTickets({}).problems.join(' '), /must be a JSON array/);
});

test('filedChild: a ticket counts as filed only by an own positive safe integer, and it never throws (#293 AC1)', () => {
  const revocable = Proxy.revocable({}, {});
  revocable.revoke();
  const rows = [
    ['empty, inherited constructor', {}, 'constructor', null],
    ['empty, inherited toString', {}, 'toString', null],
    ['own constructor', { constructor: 101 }, 'constructor', 101],
    ['own api', { api: 101 }, 'api', 101],
    ['missing ui', { api: 101 }, 'ui', null],
    ['largest safe integer', { api: Number.MAX_SAFE_INTEGER }, 'api', 9007199254740991],
    ['2 ** 53', { api: 2 ** 53 }, 'api', null],
    ['string number', { api: '101' }, 'api', null],
    ['zero', { api: 0 }, 'api', null],
    ['null value', { api: null }, 'api', null],
    ['negative', { api: -3 }, 'api', null],
    ['fraction', { api: 1.5 }, 'api', null],
    ['true', { api: true }, 'api', null],
    ['own __proto__', JSON.parse('{"__proto__": 5}'), '__proto__', 5],
    ['null children', null, 'api', null],
    ['[null] children', [null], 'api', null],
    ['array children', [101], '0', null],
    ['string children', 'x', 'api', null],
    ['undefined children', undefined, 'api', null],
    ['null key', { api: 101 }, null, null],
    ['[null] key', { api: 101 }, [null], null],
    ['number key', { api: 101 }, 7, null],
    ['throwing getter', { get api() { throw new Error('boom'); } }, 'api', null],
    ['throwing own-property trap', new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('boom'); } }), 'api', null],
    ['revoked proxy', revocable.proxy, 'api', null],
    ['null-prototype object', Object.assign(Object.create(null), { api: 101 }), 'api', 101],
  ];
  for (const [name, children, key, expected] of rows) assert.equal(filedChild(children, key), expected, name);
});
const clsProblems = (classification: unknown) => dig(decideTicketIntake({ key: 'api', classification }), 'problems');

test('validateTickets names each invalid classification with the ticket number (AC2)', () => {
  const tickets = [
    { ...TKT, classification: { type: 'feature', risk: 'medium', surfaces: ['logic'] } },
    { ...TKT, key: 'ui', classification: { type: 'Feature', risk: 'severe', pain: 'medium', surfaces: 'logic,api', surface: 'ui' } },
  ];
  assert.deepEqual(validateTickets(tickets), {
    problems: [
      'Ticket 1: "classification" is missing "pain".',
      'Ticket 2: "classification" has unknown key(s): "surface". It takes only type, risk, pain and surfaces.',
      'Ticket 2: "classification.type" must be one of: feature, bug, refactor, docs, chore, spike.',
      'Ticket 2: "classification.risk" must be one of: low, medium, high.',
      'Ticket 2: "classification.pain" must be one of: low, high.',
      'Ticket 2: "classification.surfaces" must be a list (empty if none) drawn from: ui, api, data, pii, auth, infra, deps, perf, docs, logic, shared-state.',
    ],
    order: [],
  });
});

test('validateTickets: a classification that is not an object, lists unknown or repeated surfaces, or is long (AC3)', () => {
  const problems = (classification: unknown) => validateTickets([{ ...TKT, classification }, { ...TKT, key: 'ui' }]).problems;
  assert.deepEqual(problems(null), ['Ticket 1: "classification" must be an object with type, risk, pain and surfaces, or be left out.']);
  assert.deepEqual(problems([CLS]), ['Ticket 1: "classification" must be an object with type, risk, pain and surfaces, or be left out.']);
  assert.deepEqual(problems({ ...CLS, surfaces: ['Logic', 7, 'logic', 'logic', 'Logic'] }), [
    'Ticket 1: "classification.surfaces" has unknown surface(s): "Logic", 7. Allowed: ui, api, data, pii, auth, infra, deps, perf, docs, logic, shared-state.',
    'Ticket 1: "classification.surfaces" lists "logic" more than once.',
  ]);
  assert.deepEqual(problems({ ...CLS, surfaces: ['x'.repeat(60)] }), [`Ticket 1: ${CLS_MSG.unknownSurfaces(`"${'x'.repeat(39)}...`)}`]);
  assert.deepEqual(problems({ ...CLS, surfaces: [] }), []);
});

test('long and repeated written texts are cut to 40 characters and named once (AC26)', () => {
  const cases: [unknown, string[]][] = [
    [{ ...CLS, ['k'.repeat(60)]: 1 }, [CLS_MSG.unknownKeys(LONG_K)]],
    [{ ...CLS, ['k'.repeat(60)]: 1, ['k'.repeat(61)]: 2 }, [CLS_MSG.unknownKeys(LONG_K)]],
    [{ ...CLS, surfaces: [{}, {}] }, ['"classification.surfaces" has unknown surface(s): {}. Allowed: ui, api, data, pii, auth, infra, deps, perf, docs, logic, shared-state.']],
    [{ ...CLS, surfaces: ['y'.repeat(60), 'y'.repeat(61)] }, [CLS_MSG.unknownSurfaces(`"${'y'.repeat(39)}...`)]],
  ];
  for (const [classification, expected] of cases) {
    assert.deepEqual(clsProblems(classification), expected);
    assert.deepEqual(validateTickets([{ ...TKT, classification }, { ...TKT, key: 'ui' }]).problems, expected.map((p) => `Ticket 1: ${p}`));
  }
});

test('localSplitStatus: a tracker parent with recorded ratings is not a local split (AC10)', () => {
  assert.equal(localSplitStatus(PARENT, []), null);
});

test('localSplitStatus: null for anything that is not a split with local tickets (AC1)', () => {
  assert.equal(localSplitStatus({ ...billing(), stage: 'decompose' }, []), null);
  assert.equal(localSplitStatus({ id: '8-c', stage: 'split', children: { a: 56, b: 57 } }, []), null);
  // Tickets as a string is what the Job type refuses, so this call goes through untyped.
  assert.equal(untyped(localSplitStatus, { ...billing(), tickets: 'api,ui' }, []), null);
});

test('localSplitStatus: with no children, tickets without open dependencies are ready (AC2)', () => {
  const s = splitOf(billing(), []);
  const t = byKey(s);
  assert.deepEqual(['api', 'ui', 'docs', 'export'].map((k) => t[k]?.state), ['ready', 'waiting', 'ready', 'waiting']);
  assert.deepEqual([t.ui?.waitingOn, t.export?.waitingOn, t.api?.waitingOn], [['api'], ['ui', 'docs'], []]);
  assert.deepEqual(s.ready, ['api', 'docs']);
  assert.equal(s.open, true);
  assert.equal(s.summary, '0 of 4 merged; 4 not started');
  assert.ok(s.tickets.every((x) => x.child === null && x.droppedBecause === null));
  const [first] = s.tickets;
  assert.ok(first);
  assert.deepEqual(Object.keys(first), ['key', 'title', 'state', 'child', 'waitingOn', 'droppedBecause']);
});

test('localSplitStatus: a rejected ticket drops its dependents, and the split closes (AC4)', () => {
  const s = splitOf(billing(), [kid('api', 'rejected'), kid('docs', 'merged')]);
  const t = byKey(s);
  assert.deepEqual([t.ui?.state, t.ui?.droppedBecause, t.export?.state, t.export?.droppedBecause], ['dropped', 'api', 'dropped', 'ui']);
  assert.deepEqual([s.ready, s.open], [[], false]);
  assert.equal(s.summary, '1 of 4 merged; rejected: api; dropped: ui, export');
  assert.equal(byKey(splitOf(billing(), [kid('api', 'rejected'), kid('ui', 'build')])).ui?.state, 'running', 'a ticket with a child takes the child state');
});

test('localSplitStatus: a nested split counts as running, merged or rejected, and a cycle does not loop (AC5)', () => {
  const nested = (tickets: LocalTicket[] | undefined, kids: [string, string][] = []) => [kid('api', 'split', { id: 'L7-api', tickets }), ...kids.map(([key, stage]) => ({ id: `L10-${key}`, parent: 'L7-api', ticket: key, stage, createdAt: '2026-01-02T00:00:00.000Z' }))];
  const open = splitOf(billing(), nested([ticket('x'), ticket('y')], [['x', 'merged']]));
  assert.equal(byKey(open).api?.state, 'running');
  assert.match(open.summary, /waiting on L7-api \(split\)/);
  assert.equal(byKey(splitOf(billing(), nested([ticket('x'), ticket('y')], [['x', 'merged'], ['y', 'merged']]))).api?.state, 'merged');
  assert.equal(byKey(splitOf(billing(), nested([ticket('x'), ticket('y', ['x'])], [['x', 'rejected']]))).api?.state, 'rejected');
  assert.equal(byKey(splitOf(billing(), nested([ticket('x'), ticket('y')], [['x', 'merged'], ['y', 'rejected']]))).api?.state, 'rejected');
  assert.equal(byKey(splitOf(billing(), nested(undefined))).api?.state, 'rejected');
  const a = { ...billing([ticket('api')]), parent: 'L7-api', ticket: 'x', createdAt: '2026-01-01T00:00:00.000Z' };
  const b = kid('api', 'split', { id: 'L7-api', tickets: [ticket('x')] });
  assert.equal(byKey(splitOf(a, [a, b])).api?.state, 'running', 'the inner one reads running');
});

test('localSplitStatus: the latest claimant is the child, and stray claims change nothing (AC6)', () => {
  const older = { ...kid('api', 'rejected'), id: 'L8-api' };
  const newer = { ...kid('api', 'build'), id: 'L7-api', createdAt: '2026-02-01T00:00:00.000Z' };
  assert.equal(byKey(splitOf(billing(), [newer, older])).api?.child, 'L7-api');
  const tie = { ...older, id: 'L9-api', stage: 'build' };
  assert.equal(byKey(splitOf(billing(), [tie, older])).api?.child, 'L9-api');
  const stray = [kid('nope', 'build'), { ...kid('api', 'build'), parent: 'L5-other' }];
  assert.deepEqual(localSplitStatus(billing(), stray), localSplitStatus(billing(), []));
});

test('localSplitStatus: an unknown or later dependency is not merged, and a key named constructor is safe (AC7)', () => {
  assert.equal(byKey(splitOf(billing([ticket('a', ['ghost']), ticket('b')]), [])).a?.state, 'waiting');
  assert.equal(byKey(splitOf(billing([ticket('a', ['b']), ticket('b')]), [])).a?.state, 'waiting');
  const proto = billing([ticket('constructor'), ticket('ui', ['constructor'])]);
  const t = byKey(splitOf(proto, []));
  const ctor: string = 'constructor';
  assert.deepEqual([t[ctor]?.state, t.ui?.state, t.ui?.waitingOn], ['ready', 'waiting', ['constructor']]);
  assert.equal(byKey(splitOf(proto, [kid('constructor', 'merged')])).ui?.state, 'ready');
});

test('nextLocalId: one past the highest L<n> among the job directories (AC8)', () => {
  assert.equal(nextLocalId([], 'x'), 'L1-x');
  assert.equal(nextLocalId(['L1-a', 'L5-b', '8-c', 'L5-b-r2'], 'x'), 'L6-x');
  assert.equal(nextLocalId(['L05-a'], 'x'), 'L6-x');
  assert.equal(nextLocalId(['l3-a', 'L7', 'L-a', 'La-b', '.L9-a', 'L99999999999999999999-a'], 'x'), 'L1-x');
});

test('countsAsRunning matches the running count hardcoded in the dashboard (AC9)', () => {
  const notRunning = ['merged', 'rejected', 'split', 'needs-human'];
  assert.match(readFileSync(new URL('../factory/dashboard/index.html', import.meta.url), 'utf8'), /\['merged', 'rejected', 'split', 'needs-human'\]\.includes\(j\.stage\)/);
  for (const stage of STAGES) assert.equal(countsAsRunning({ stage }), !notRunning.includes(stage), stage);
  assert.equal(countsAsRunning({ ...billing(), stage: 'split' }), false);
});

test('planStarts: ready tickets before issues, capped at the free slots (AC10)', () => {
  const readyTickets = [{ parent: BILLING, key: 'api', title: 'A' }, { parent: BILLING, key: 'docs', title: 'D' }];
  const pendingIssues = [{ number: 61, title: 'x' }, { number: 62, title: 'y' }];
  const all = [{ parent: BILLING, key: 'api' }, { parent: BILLING, key: 'docs' }, { number: 61 }, { number: 62 }];
  assert.deepEqual(planStarts({ readyTickets, pendingIssues, slots: 3 }), { starts: all.slice(0, 3), heldBack: [] });
  assert.deepEqual(planStarts({ readyTickets, pendingIssues, slots: 0 }), { starts: [], heldBack: [] });
  assert.deepEqual(planStarts({ readyTickets, pendingIssues, slots: -1 }), { starts: [], heldBack: [] });
  assert.deepEqual(planStarts({ readyTickets, pendingIssues, slots: 10 }), { starts: all, heldBack: [] });
});

test('pathsIn: names a repository-relative file however it is written (#192 AC1)', () => {
  const backslash = String.fromCharCode(92);
  const cases: [string, string[]][] = [
    ['factory/lib/core.mts', ['factory/lib/core.mts']],
    ['see `factory/lib/core.mts:2963`.', ['factory/lib/core.mts']],
    [['factory', 'lib', 'core.mts'].join(backslash), ['factory/lib/core.mts']],
    ['./README.md', ['README.md']],
    ['**bench/SCORECARD.md**', ['bench/SCORECARD.md']],
    ['README.md.', ['README.md']],
    ['.claude/skills/factory/SKILL.md', ['.claude/skills/factory/SKILL.md']],
    ['ab.mjs:12:5', ['ab.mjs']],
    ['ab.abcdefghij', ['ab.abcdefghij']],
    ['[link](docs/a.md)', ['docs/a.md']],
    ['.github/workflows/test.yml', ['.github/workflows/test.yml']],
    ['node factory/bin/job.mjs queue', ['factory/bin/job.mjs']],
  ];
  for (const [text, want] of cases) assert.deepEqual(pathsIn(text), want, text);
});

test('pathsIn: URLs, prose, versions, directories and bare dotfiles are not paths; dotted names are (#192 AC2)', () => {
  const backslash = String.fromCharCode(92);
  const none = ['https://github.com/o/r/issues/1', 'and/or', '15/45', '1.2', 'v1.2.3', 'e.g.', 'i.e.', '/factory',
    ['C:', 'Users', 'x', 'y.md'].join(backslash), '../lib/core.mts', 'factory/jobs/', 'Makefile', 'bin/tool', '*.md',
    '.agent.md', '.env', '...job', 'a//b.md', 'ab.abcdefghijk', 'p.tickets', '2.0.1-beta'];
  for (const text of none) assert.deepEqual(pathsIn(text), [], text);
  for (const text of ['Node.js', 'example.com', 'commands.queue', 'probes.anchors']) assert.deepEqual(pathsIn(text), [text], text);
});

test('pathsIn: first spelling, case-insensitive duplicates dropped; anything but a string names nothing (#192 AC3)', () => {
  assert.deepEqual(pathsIn('a/B.md then a/b.md and x/y.md, then a/B.md'), ['a/B.md', 'x/y.md']);
  for (const text of [null, undefined, 42, '']) assert.deepEqual(pathsIn(text), [], String(text));
});

test('pathsIn grows linearly on long runs of dots, slashes and suffixes (#192 AC4)', () => {
  const runs = {
    dots: (size: number) => '.'.repeat(size),
    slashes: (size: number) => '/'.repeat(size),
    segments: (size: number) => 'a/'.repeat(size / 2),
    'line suffixes': (size: number) => `x.md${':1'.repeat(size / 2)}`,
    'leading ./': (size: number) => './'.repeat(size / 2),
  };
  for (const [name, input] of Object.entries(runs)) {
    assertLinear(`pathsIn on ${name}`, (size: number) => { const text = input(size); return () => pathsIn(text); });
  }
});

test('jobFiles: the intake\'s "Where it lands" section when it has one, otherwise the issue (#192 AC5)', () => {
  const issue = 'Something in factory/lib/core.mts.';
  const intake = (section: string, after = '') => `# Intake\n\n## Summary\nSee README.md.\n\n## Where it lands\n${section}\n${after}`;
  assert.deepEqual(jobFiles({ intake: intake('- `factory/bin/job.mjs`'), issue }), ['factory/bin/job.mjs']);
  assert.deepEqual(jobFiles({ intake: null, issue }), ['factory/lib/core.mts']);
  assert.deepEqual(jobFiles({ intake: '# Intake\n', issue }), ['factory/lib/core.mts']);
  assert.deepEqual(jobFiles({ intake: intake('Only the queue command, in prose.'), issue }), []);
  assert.deepEqual(jobFiles({ intake: intake('- `factory/bin/job.mjs`', '## Risks\n- `test/job.test.mjs`\n'), issue }), ['factory/bin/job.mjs']);
  assert.deepEqual(jobFiles({ intake: undefined, issue: 'x/y.md' }), ['x/y.md']);
  assert.deepEqual(jobFiles({}), []);
  assert.deepEqual(jobFiles({ intake: null, issue: null }), []);
  assert.deepEqual(jobFiles({ intake: 42, issue }), ['factory/lib/core.mts']);
  // The heading counts only outside a fence and at level two; ### sub-headings and fenced lines inside it are read.
  assert.deepEqual(jobFiles({ intake: '# Intake\n```\n## Where it lands\n- a/b.md\n```\n', issue }), ['factory/lib/core.mts']);
  assert.deepEqual(jobFiles({ intake: '# Intake\n### Where it lands\n- a/b.md\n', issue }), ['factory/lib/core.mts']);
  assert.deepEqual(jobFiles({ intake: '## where it lands  \n### Code\n```\nc/d.md\n```\n# Next\ne/f.md\n', issue }), ['c/d.md']);
});

test('sharedPaths: the paths both name, case-insensitively, in the first one\'s order and spelling (#192 AC6)', () => {
  assert.deepEqual(sharedPaths(['a/X.md', 'b.md', 'c/d.js'], ['c/d.js', 'A/x.md']), ['a/X.md', 'c/d.js']);
  assert.deepEqual(sharedPaths([], ['a.md']), []);
  assert.deepEqual(sharedPaths(['a.md'], []), []);
});

test('planStarts: with no files it plans as before, and with no free slot it examines no candidate (#192 AC7)', () => {
  const trap = { get files(): string[] { throw new Error('examined'); }, number: 9 };
  assert.deepEqual(planStarts({ readyTickets: [], pendingIssues: [trap], slots: 0, running: [{ id: 'R', files: ['a.md'] }] }), { starts: [], heldBack: [] });
  assert.deepEqual(planStarts({ readyTickets: [], pendingIssues: [trap], slots: -1 }), { starts: [], heldBack: [] });
});

test('planStarts: holds a ticket that names a running job\'s file and starts the next one (#192 AC8)', () => {
  const plan = planStarts({
    slots: 1,
    running: [{ id: 'L1-core-work', files: ['factory/lib/core.mts'] }],
    readyTickets: [{ parent: 'P', key: 'core', title: 'Core change', files: ['factory/lib/core.mts'] }, { parent: 'P', key: 'guide', title: 'Guide', files: ['docs/guide.md'] }],
    pendingIssues: [{ number: 61, title: 'x', files: [] }],
  });
  assert.deepEqual(plan, {
    starts: [{ parent: 'P', key: 'guide' }],
    heldBack: [{ parent: 'P', key: 'core', title: 'Core change', waitsOn: [{ job: 'L1-core-work', paths: ['factory/lib/core.mts'] }] }],
  });
});

test('planStarts: a start chosen earlier in the plan holds a later candidate; one naming no file is never held (#192 AC9)', () => {
  const plan = planStarts({ readyTickets: [], slots: 3, pendingIssues: [{ number: 201, files: ['a/x.md'] }, { number: 202, files: ['a/X.md', 'b.md'] }, { number: 203 }] });
  assert.deepEqual(plan, { starts: [{ number: 201 }, { number: 203 }], heldBack: [{ number: 202, waitsOn: [{ startingNow: { number: 201 }, paths: ['a/X.md'] }] }] });
});

test('planStarts: waitsOn lists running jobs in order, then chosen starts; jobs without files hold nothing (#192 AC10)', () => {
  const plan = planStarts({
    readyTickets: [],
    slots: 2,
    running: [{ id: 'R1', files: ['x.md'] }, { id: 'R2', files: ['y.md'] }, { id: 'R3' }, { id: 'R4', files: [] }],
    pendingIssues: [{ number: 1, files: ['z.md'] }, { number: 2, files: ['y.md', 'x.md', 'z.md'] }],
  });
  assert.deepEqual(plan, {
    starts: [{ number: 1 }],
    heldBack: [{ number: 2, waitsOn: [{ job: 'R1', paths: ['x.md'] }, { job: 'R2', paths: ['y.md'] }, { startingNow: { number: 1 }, paths: ['z.md'] }] }],
  });
});
