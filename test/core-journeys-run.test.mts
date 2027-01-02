// One command runs the journey suite (#722 part B2): the journeys config, `journeys run`'s decisions and record, the
// stored run in journeys.json (version 2, a version 1 file still read), and `journeys pass` resting on the last run, in
// factory/lib/core/journeys/config.mts and run.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideJourneysLine,
  decideJourneysPass,
  decideJourneysRun,
  journeyRunRefusal,
  journeysCommand,
  journeysConfigProblems,
  journeysRunLines,
  journeysShowLines,
  journeysText,
  journeysTimeoutMs,
  readJourneys,
  recordJourneysRun,
} from '../factory/lib/core.mts';
import type { Journey, JourneyList, JourneyRun } from '../factory/lib/core/journeys/index.mts';

const SELF = 'node factory/bin/job.mjs';
const NOW = '2027-01-01T00:00:00.000Z';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const COMMAND = 'npx playwright test';
const CFG = { journeyTests: ['e2e/**'], journeys: { command: COMMAND } };
const journey = (id: string, extra: Partial<Journey> = {}): Journey => ({ id, title: `Journey ${id}`, why: 'It wakes someone at night.', failures: ['it breaks'], status: 'accepted', first: false, test: null, question: null, answer: null, broke: null, ...extra });
const run = (extra: Partial<JourneyRun> = {}): JourneyRun => ({ at: NOW, commit: HEAD, passed: true, ms: 4200, dirty: false, ...extra });
const building = (r: JourneyRun | null = null): JourneyList => ({ checked: { at: NOW }, journeys: [journey('pay', { status: 'building', first: true }), journey('cart')], run: r });
const pass = (list: JourneyList, cfg: unknown = CFG, head: string | null = HEAD) => decideJourneysPass(list, { id: 'pay', test: 'e2e/pay.spec.ts', cfg, self: SELF }, { present: true, head });
const refused = (d: { kind: string }): [string, string] => ('rule' in d && 'message' in d && typeof d.rule === 'string' && typeof d.message === 'string' ? [d.rule, d.message] : ['', '']);

test('journeys config: no command by default, 30 minutes; one line of at most 300 characters; a bad block is named without quoting it', () => {
  assert.deepEqual(DEFAULT_CONFIG.journeys, { command: '', timeoutMs: 1800000, breaks: 'off', break: '', restore: '' });
  assert.deepEqual(journeysConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(journeysConfigProblems({}), []);
  assert.equal(journeysCommand(DEFAULT_CONFIG), '');
  assert.equal(journeysCommand({ journeys: { command: `  ${COMMAND} ` } }), COMMAND);
  assert.equal(journeysTimeoutMs(DEFAULT_CONFIG), 1800000);
  assert.equal(journeysTimeoutMs({ journeys: { timeoutMs: 5000 } }), 5000);
  assert.deepEqual(journeysConfigProblems({ journeys: 'npx playwright test' }), ['journeys must be an object such as { "command": "npx playwright test" }.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: 7 } }), ['journeys.command must be text: the one shell command that runs the journey tests, or "" for none.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: 'a'.repeat(301) } }), ['journeys.command is 301 characters; the cap is 300.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: 'a'.repeat(300) } }), []);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: 'npm test\nrm -rf x' } }), ['journeys.command must be one line with no control character.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: 'npm\ttest' } }), ['journeys.command must be one line with no control character.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { timeoutMs: 10 } }), ['journeys.timeoutMs must be a whole number of milliseconds from 1000 to 86400000.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { cmd: 'x' } }), ['journeys takes only command, timeoutMs, breaks, break and restore.']);
  // A command the check refuses is never run.
  assert.equal(journeysCommand({ journeys: { command: 'npm test\nx' } }), '');
});

test('run: refused with no list, before a person checked it and with no command; allowed while a journey builds or is disputed', () => {
  assert.deepEqual(refused(decideJourneysRun(null, CFG, SELF)), ['no-list', `There is no journey list yet; propose one first: ${SELF} journeys propose --file <json file>.`]);
  const unchecked: JourneyList = { checked: null, journeys: [journey('pay', { status: 'proposed' })], run: null };
  assert.deepEqual(refused(decideJourneysRun(unchecked, CFG, SELF)), ['unchecked', `No journey is built before a person checks the list: ${SELF} journeys check [--drop <id>]... [--first <id>].`]);
  assert.deepEqual(refused(decideJourneysRun(building(), {}, SELF)), ['no-command', 'No journey command is configured, so there is nothing to run; add the one command that runs the journey tests to factory/factory.config.json: "journeys": { "command": "<the command>" }.']);
  assert.deepEqual(decideJourneysRun(building(), CFG, SELF), { kind: 'run', command: COMMAND });
  const disputed: JourneyList = { ...building(), journeys: [journey('pay', { status: 'disputed', question: 'Is the test wrong or the app? x' })] };
  assert.deepEqual(decideJourneysRun(disputed, CFG, SELF), { kind: 'run', command: COMMAND });
  assert.deepEqual(decideJourneysLine(['run'], []), { kind: 'run' });
  assert.deepEqual(refused(decideJourneysLine(['run', 'pay'], [])), ['usage', `journeys run takes no journey id. ${'Usage: journeys propose --file <json file> [--again] | show | check [--drop <id>]... [--first <id>] | next | start <id> | brief | run | break [<id>] | pass <id> --test <path> | dispute <id> --reason "<one line>" | answer <id> --wrong test|app [--note "<one line>"]'}`]);
});

test('recordJourneysRun keeps only the last run and changes nothing else; its lines say what passed and what to do next', () => {
  const before = building(run({ passed: false, commit: OTHER }));
  const d = recordJourneysRun(before, run(), SELF);
  assert.equal(d.kind, 'save');
  if (d.kind !== 'save') return;
  assert.deepEqual(d.list, { ...before, run: run() });
  assert.equal(d.message, `Journey suite passed in 4.2 s on ${HEAD.slice(0, 12)}.\nNEXT: ${SELF} journeys pass pay --test <path of its test>.`);
  assert.deepEqual(refused(recordJourneysRun(null, run(), SELF))[0], 'no-list');
  assert.deepEqual(journeysRunLines(building(), run({ passed: false }), SELF), [`Journey suite failed in 4.2 s on ${HEAD.slice(0, 12)}; its output is above.`, `NEXT: fix journey pay's test and run the suite again (${SELF} journeys run); if the test is right and the application looks wrong: ${SELF} journeys dispute pay --reason "<one line>".`]);
  assert.deepEqual(journeysRunLines(building(), run({ dirty: true }), SELF), [`Journey suite passed in 4.2 s on ${HEAD.slice(0, 12)}.`, 'The working tree had uncommitted changes to tracked files, so journeys pass will not rest on this run.', `NEXT: commit the changes, then run it again: ${SELF} journeys run.`]);
  const done: JourneyList = { checked: { at: NOW }, journeys: [journey('pay', { status: 'passing', test: 'e2e/pay.spec.ts' })], run: null };
  assert.deepEqual(journeysRunLines(done, run(), SELF)[1], 'NEXT: Every accepted journey passes (1 journey); nothing is left to build.');
  assert.deepEqual(journeysRunLines(done, run({ passed: false }), SELF)[1], 'NEXT: a journey test fails; find it in the output above, and fix the application or open a job for it.');
});

test('journeys.json version 3 keeps the run; a version 1 file reads with none; a run is checked strictly', () => {
  const list = building(run());
  const text = journeysText(list);
  assert.deepEqual(Object.keys(JSON.parse(text)), ['version', 'checked', 'journeys', 'run']);
  assert.equal(JSON.parse(text).version, 3);
  assert.deepEqual(readJourneys(text), { ok: true, list });
  // Versions 1 and 2 were written before breaks were kept: no broke key on a journey.
  const v1 = { version: 1, checked: list.checked, journeys: list.journeys.map(({ broke: _, ...j }) => j) };
  assert.deepEqual(readJourneys(JSON.stringify(v1)), { ok: true, list: { ...list, run: null } });
  assert.deepEqual(readJourneys(JSON.stringify({ ...v1, run: null })), { ok: false, problem: 'a version 1 file holds no run' });
  const v2 = (r: unknown) => readJourneys(JSON.stringify({ ...v1, version: 2, run: r }));
  assert.deepEqual(readJourneys(JSON.stringify({ ...v1, version: 2 })), { ok: false, problem: 'run is missing; it is null or the last run' });
  assert.equal(v2(null).ok, true);
  assert.equal(v2(run({ commit: 'c'.repeat(64) })).ok, true);
  assert.equal(v2(run({ ms: 0 })).ok, true);
  const bad = 'run is neither null nor a run with at, commit, passed, ms and dirty';
  for (const r of [run({ at: '2027-01-01' }), run({ at: 'soon' }), run({ commit: 'A'.repeat(40) }), run({ commit: 'a'.repeat(39) }), run({ commit: 'g'.repeat(40) }), { ...run(), passed: 'yes' }, run({ ms: -1 }), run({ ms: 1.5 }), { ...run(), dirty: null }, { ...run(), extra: 1 }, { at: NOW, commit: HEAD, passed: true, ms: 1 }, [], 'x']) {
    assert.deepEqual(v2(r), { ok: false, problem: bad }, JSON.stringify(r));
  }
});

test('pass with a journey command rests on the last run: missing, on another commit, on uncommitted changes, failed; each gives the line to run', () => {
  const again = `${SELF} journeys run`;
  assert.deepEqual(refused(pass(building())), ['run-missing', `A journey passes only on a passing run of the journey suite, and none is recorded; run it first: ${again}.`]);
  assert.deepEqual(refused(pass(building(run({ commit: OTHER })))), ['run-stale', `The last run of the journey suite was on commit ${OTHER.slice(0, 12)}, not the current one; run it again: ${again}.`]);
  assert.deepEqual(refused(pass(building(run()), CFG, null))[0], 'run-stale');
  assert.deepEqual(refused(pass(building(run({ dirty: true })))), ['run-dirty', `The last run of the journey suite was on uncommitted changes; commit and run again: ${again}.`]);
  assert.deepEqual(refused(pass(building(run({ passed: false })))), ['run-failed', `The last run of the journey suite failed; fix it and run it again: ${again}.`]);
  assert.equal(journeyRunRefusal(run(), HEAD, SELF), null);
  const d = pass(building(run()));
  assert.equal(d.kind, 'save');
  assert.equal(d.message, `Journey pay passes with e2e/pay.spec.ts. Build journey cart now: Journey cart. Run: ${SELF} journeys start cart.`);
  if (d.kind === 'save') assert.deepEqual(d.list.run, run(), 'the run is kept');
});

test('pass with no journey command works as before and says no run was checked; show prints the last run on one line', () => {
  const d = pass(building(), { journeyTests: ['e2e/**'] }, null);
  assert.equal(d.kind, 'save');
  assert.equal(d.message, `Journey pay passes with e2e/pay.spec.ts. No journey command is configured, so no run of the suite was checked. Build journey cart now: Journey cart. Run: ${SELF} journeys start cart.`);
  const lines = journeysShowLines(building(run({ passed: false, dirty: true })), SELF);
  assert.equal(lines.at(-2), `Last run of the journey suite: failed on ${NOW}, commit ${HEAD.slice(0, 12)}, on uncommitted changes.`);
  assert.ok(!journeysShowLines(building(), SELF).some((l) => l.startsWith('Last run')));
});
