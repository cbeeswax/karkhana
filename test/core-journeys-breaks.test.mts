// Each passing journey broken on purpose once (#723): the journeys.breaks config, `journeys break`'s refusals and plan,
// what one break found, the record of the last break on each journey (journeys.json version 3, versions 1 and 2 read
// with none), and the lines it prints, in factory/lib/core/journeys/breaks.mts, config.mts and list.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BREAK_ENV,
  breakOutcome,
  decideJourneysBreak,
  decideJourneysLine,
  decideJourneysPass,
  decideJourneysPropose,
  journeysBreakConfig,
  journeysBreakLines,
  journeysConfigProblems,
  journeysShowLines,
  journeysText,
  readJourneys,
  recordJourneyBreaks,
} from '../factory/lib/core.mts';
import type { BreakFacts, BreakRunFacts, Journey, JourneyBreak, JourneyBreakResult, JourneyList, JourneyRun } from '../factory/lib/core/journeys/index.mts';

const SELF = 'node factory/bin/job.mjs';
const NOW = '2027-01-02T00:00:00.000Z';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const COMMAND = 'node suite.js';
const ENV_CFG = { journeyTests: ['e2e/**'], journeys: { command: COMMAND, breaks: 'env' } };
const COMMANDS_CFG = { journeyTests: ['e2e/**'], journeys: { command: COMMAND, breaks: 'commands', break: ' node break.js ', restore: 'node restore.js' } };
const journey = (id: string, extra: Partial<Journey> = {}): Journey => ({ id, title: `Journey ${id}`, why: 'It wakes someone at night.', failures: ['it breaks'], status: 'passing', first: false, test: `e2e/${id}.spec.ts`, question: null, answer: null, broke: null, ...extra });
const run = (extra: Partial<JourneyRun> = {}): JourneyRun => ({ at: NOW, commit: HEAD, passed: true, ms: 1000, dirty: false, ...extra });
const broke = (extra: Partial<JourneyBreak> = {}): JourneyBreak => ({ at: NOW, commit: HEAD, outcome: 'caught', reason: null, ...extra });
const passing = (extra: Partial<JourneyList> = {}): JourneyList => ({ checked: { at: NOW }, journeys: [journey('pay', { first: true }), journey('cart'), journey('search', { status: 'accepted', test: null })], run: run(), ...extra });
const CLEAN: BreakFacts = { head: HEAD, dirty: false };
const decide = (list: JourneyList | null, cfg: unknown = ENV_CFG, id?: string, facts: BreakFacts = CLEAN) => decideJourneysBreak(list, { id, cfg, self: SELF }, facts);
const refused = (d: { kind: string }): [string, string] => ('rule' in d && 'message' in d && typeof d.rule === 'string' && typeof d.message === 'string' ? [d.rule, d.message] : ['', '']);
const result = (id: string, extra: Partial<JourneyBreak> = {}): JourneyBreakResult => ({ id, test: `e2e/${id}.spec.ts`, broke: broke(extra) });

test('journeys.breaks config: off by default; env needs the command; commands needs break and restore; a break or restore outside commands is a problem; never quoted', () => {
  assert.deepEqual(journeysConfigProblems(ENV_CFG), []);
  assert.deepEqual(journeysConfigProblems(COMMANDS_CFG), []);
  assert.deepEqual(journeysConfigProblems({ journeys: { breaks: 'off' } }), []);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: COMMAND, breaks: 'always' } }), ['journeys.breaks must be off, env or commands.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { breaks: 'env' } }), ['journeys.breaks needs journeys.command, the suite a break runs.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: COMMAND, breaks: 'commands', break: 'node break.js' } }), ['journeys.breaks is commands, so journeys.break and journeys.restore must both be set: the command that disables a journey\'s feature and the one that puts it back.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: COMMAND, breaks: 'commands', break: ' ', restore: 'node restore.js' } })[0]?.startsWith('journeys.breaks is commands'), true);
  const never = 'journeys.break and journeys.restore run only when journeys.breaks is commands; set breaks to commands, or remove them.';
  assert.deepEqual(journeysConfigProblems({ journeys: { command: COMMAND, breaks: 'env', restore: 'node restore.js' } }), [never]);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: COMMAND, break: 'node break.js' } }), [never]);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: COMMAND, breaks: 'env', break: '', restore: '' } }), []);
  const secret = 'rm -rf secretdir';
  const shapes = journeysConfigProblems({ journeys: { command: COMMAND, breaks: 'commands', break: `${secret}\nx`, restore: 7 } });
  assert.deepEqual(shapes, ['journeys.break must be one line with no control character.', 'journeys.restore must be text: the shell command that puts the feature back, or "" for none.', 'journeys.breaks is commands, so journeys.break and journeys.restore must both be set: the command that disables a journey\'s feature and the one that puts it back.']);
  assert.deepEqual(journeysConfigProblems({ journeys: { command: COMMAND, breaks: 'commands', break: 'a'.repeat(301), restore: 'x' } }), ['journeys.break is 301 characters; the cap is 300.']);
  assert.ok(!shapes.join(' ').includes('secretdir'));
  assert.deepEqual(journeysBreakConfig({}), { mode: 'off', breakCommand: '', restoreCommand: '' });
  assert.deepEqual(journeysBreakConfig(ENV_CFG), { mode: 'env', breakCommand: '', restoreCommand: '' });
  assert.deepEqual(journeysBreakConfig(COMMANDS_CFG), { mode: 'commands', breakCommand: 'node break.js', restoreCommand: 'node restore.js' });
  // A block with any problem breaks nothing.
  assert.deepEqual(journeysBreakConfig({ journeys: { breaks: 'env' } }).mode, 'off');
});

test('the break step takes zero or one journey id and no option', () => {
  assert.deepEqual(decideJourneysLine(['break'], []), { kind: 'break', id: undefined });
  assert.deepEqual(decideJourneysLine(['break', 'pay'], []), { kind: 'break', id: 'pay' });
  const [rule, message] = refused(decideJourneysLine(['break', 'pay', 'cart'], []));
  assert.equal(rule, 'usage');
  assert.ok(message.startsWith('journeys break takes at most one journey id. Usage: '), message);
  assert.deepEqual(refused(decideJourneysLine(['break'], [['all', true]])), ['usage', 'journeys break takes no option.']);
});

test('break: every refusal, each one plain sentence with the line to run or add', () => {
  assert.deepEqual(refused(decide(null)), ['no-list', `There is no journey list yet; propose one first: ${SELF} journeys propose --file <json file>.`]);
  assert.deepEqual(refused(decide({ ...passing(), checked: null, journeys: [journey('pay', { status: 'proposed', test: null })] })), ['unchecked', `No journey is built before a person checks the list: ${SELF} journeys check [--drop <id>]... [--first <id>].`]);
  assert.deepEqual(refused(decide(passing(), { journeys: { command: COMMAND } })), ['breaks-off', `Breaking journeys on purpose is off; say how the suite disables a journey's feature in factory/factory.config.json: "journeys": { "breaks": "env" } when the suite reads ${BREAK_ENV.id} itself, or "breaks": "commands" with a "break" command that disables the feature and a "restore" command that puts it back.`]);
  assert.deepEqual(refused(decide(passing(), { journeys: { breaks: 'env', command: '' } }))[0], 'breaks-off', 'a block with a problem is off');
  assert.deepEqual(refused(decide(passing(), { journeys: { breaks: 'env', command: 'x\ny' } }))[0], 'breaks-off');
  assert.deepEqual(refused(decide(passing(), ENV_CFG, 'nope')), ['unknown-journey', 'The list has no journey nope.']);
  assert.deepEqual(refused(decide(passing(), ENV_CFG, 'Bad Id')), ['unknown-journey', 'The list has no journey the id given.']);
  assert.deepEqual(refused(decide(passing(), ENV_CFG, 'search')), ['not-passing', 'Journey search is accepted, not passing; only a passing journey with a test is broken on purpose.']);
  const none: JourneyList = { ...passing(), journeys: [journey('pay', { status: 'building', test: null }), journey('cart', { status: 'accepted', test: null })] };
  assert.deepEqual(refused(decide(none)), ['nothing-passing', `No journey passes with a test yet, so there is nothing to break. Journey pay is building; finish it first: its ticket is ${SELF} journeys brief; then ${SELF} journeys pass pay --test <path>, or ${SELF} journeys dispute pay --reason "<one line>".`]);
  const need = 'A break needs a passing run of the journey suite on the current commit with a clean tree, so a failure means the break and nothing else';
  const again = `Run it first: ${SELF} journeys run.`;
  assert.deepEqual(refused(decide(passing({ run: null }))), ['run-missing', `${need}; none is recorded. ${again}`]);
  assert.deepEqual(refused(decide(passing({ run: run({ commit: OTHER }) }))), ['run-stale', `${need}; the last run was on commit ${OTHER.slice(0, 12)}, not the current one. ${again}`]);
  assert.deepEqual(refused(decide(passing(), ENV_CFG, undefined, { head: null, dirty: false }))[0], 'run-stale');
  assert.deepEqual(refused(decide(passing({ run: run({ dirty: true }) }))), ['run-dirty', `${need}; the last run was on uncommitted changes. ${again}`]);
  assert.deepEqual(refused(decide(passing({ run: run({ passed: false }) }))), ['run-failed', `${need}; the last run failed. ${again}`]);
  assert.deepEqual(refused(decide(passing(), ENV_CFG, undefined, { head: HEAD, dirty: true })), ['tree-dirty', 'The main checkout has uncommitted changes to tracked files, perhaps a break that was never put back; commit or discard them first (git status lists them), then break again.']);
});

test('break: the plan in env and commands modes, every passing journey in list order or the one named; a dispute does not stop it', () => {
  assert.deepEqual(decide(passing()), { kind: 'break', mode: 'env', commit: HEAD, journeys: [{ id: 'pay', test: 'e2e/pay.spec.ts' }, { id: 'cart', test: 'e2e/cart.spec.ts' }], command: COMMAND, breakCommand: '', restoreCommand: '' });
  assert.deepEqual(decide(passing(), COMMANDS_CFG, 'cart'), { kind: 'break', mode: 'commands', commit: HEAD, journeys: [{ id: 'cart', test: 'e2e/cart.spec.ts' }], command: COMMAND, breakCommand: 'node break.js', restoreCommand: 'node restore.js' });
  const disputed: JourneyList = { ...passing(), journeys: [journey('pay'), journey('cart', { status: 'disputed', test: null, question: 'Is the test wrong or the app? x' })] };
  const plan = decide(disputed);
  assert.equal(plan.kind, 'break');
  if (plan.kind === 'break') assert.deepEqual(plan.journeys, [{ id: 'pay', test: 'e2e/pay.spec.ts' }]);
  assert.deepEqual(BREAK_ENV, { id: 'FACTORY_BREAK_JOURNEY', test: 'FACTORY_BREAK_JOURNEY_TEST' });
});

test('breakOutcome: the suite failing is caught, passing survived; a failed break, a timeout, services or a failed restore cannot tell, and only a restore stops', () => {
  const facts = (extra: Partial<BreakRunFacts> = {}): BreakRunFacts => ({ breakCode: null, suite: { code: 1, timedOut: false }, restoreCode: null, clean: true, ...extra });
  const rows: [string, BreakRunFacts, string, string | null, boolean][] = [
    ['env: suite fails', facts(), 'caught', null, false],
    ['env: suite passes', facts({ suite: { code: 0, timedOut: false } }), 'survived', null, false],
    ['env: timeout', facts({ suite: { code: 124, timedOut: true } }), 'cannot-tell', 'timeout', false],
    ['env: services', facts({ suite: 'services' }), 'cannot-tell', 'services', false],
    ['env: tree changed by the suite', facts({ clean: false }), 'cannot-tell', 'restore-failed', true],
    ['commands: caught', facts({ breakCode: 0, restoreCode: 0 }), 'caught', null, false],
    ['commands: survived', facts({ breakCode: 0, suite: { code: 0, timedOut: false }, restoreCode: 0 }), 'survived', null, false],
    ['commands: break failed', facts({ breakCode: 2, suite: 'skipped', restoreCode: 0 }), 'cannot-tell', 'break-failed', false],
    ['commands: break ran out of time', facts({ breakCode: 124, suite: 'skipped', restoreCode: 0 }), 'cannot-tell', 'break-failed', false],
    ['commands: restore failed', facts({ breakCode: 0, restoreCode: 1 }), 'cannot-tell', 'restore-failed', true],
    ['commands: restore left the tree changed', facts({ breakCode: 0, restoreCode: 0, clean: false }), 'cannot-tell', 'restore-failed', true],
    ['commands: break and restore failed', facts({ breakCode: 1, suite: 'skipped', restoreCode: 1 }), 'cannot-tell', 'restore-failed', true],
  ];
  for (const [probe, f, outcome, reason, stop] of rows) assert.deepEqual(breakOutcome(f), { outcome, reason, stop }, probe);
});

test('recordJourneyBreaks keeps only the last break per journey, skips a journey gone or no longer passing with the same test, and changes nothing else', () => {
  const before = passing({ journeys: [journey('pay', { broke: broke({ outcome: 'survived' }) }), journey('cart'), journey('gone-soon')] });
  const reread: JourneyList = { ...before, journeys: [before.journeys[0] ?? journey('pay'), journey('cart', { test: 'e2e/cart2.spec.ts' })] };
  const d = recordJourneyBreaks(reread, [result('pay'), result('cart'), result('gone-soon', { outcome: 'survived' })], { stopped: false, self: SELF });
  assert.equal(d.kind, 'save');
  if (d.kind !== 'save') return;
  assert.deepEqual(d.list, { ...reread, journeys: [journey('pay', { broke: broke() }), journey('cart', { test: 'e2e/cart2.spec.ts' })] });
  const lines = d.message.split('\n');
  assert.deepEqual(lines.slice(3, 5), ['Journey cart is gone from the list or no longer passing with the same test, so its break was not recorded.', 'Journey gone-soon is gone from the list or no longer passing with the same test, so its break was not recorded.']);
  const twice = recordJourneyBreaks(passing(), [result('pay', { outcome: 'survived' }), result('pay', { at: '2027-01-03T00:00:00.000Z' })], { stopped: false, self: SELF });
  if (twice.kind === 'save') assert.deepEqual(twice.list.journeys[0]?.broke, broke({ at: '2027-01-03T00:00:00.000Z' }));
  assert.deepEqual(refused(recordJourneyBreaks(null, [], { stopped: false, self: SELF }))[0], 'no-list');
});

test('a pass resets broke; propose --again keeps a kept passing journey\'s break with its test', () => {
  const building: JourneyList = { ...passing(), journeys: [journey('pay', { status: 'building', test: null })] };
  const d = decideJourneysPass(building, { id: 'pay', test: 'e2e/pay.spec.ts', cfg: { journeyTests: ['e2e/**'] }, self: SELF }, { present: true, head: HEAD });
  if (d.kind === 'save') assert.equal(d.list.journeys[0]?.broke, null); else assert.fail(d.message);
  const kept = passing({ journeys: [journey('pay', { broke: broke({ outcome: 'survived' }) })] });
  const again = decideJourneysPropose(kept, [{ id: 'pay', title: 'Pay', why: 'Money.', failures: ['x'] }, { id: 'new', title: 'New', why: 'Why.', failures: ['y'] }], { again: true, self: SELF });
  if (again.kind === 'save') assert.deepEqual(again.list.journeys.map((j) => j.broke), [broke({ outcome: 'survived' }), null]); else assert.fail(again.message);
});

test('journeys.json version 3 keeps each journey\'s last break; versions 1 and 2 read with none; a break is checked strictly', () => {
  const list = passing({ journeys: [journey('pay', { broke: broke() }), journey('cart', { broke: broke({ outcome: 'cannot-tell', reason: 'timeout', commit: 'c'.repeat(64) }) })] });
  const text = journeysText(list);
  assert.equal(JSON.parse(text).version, 3);
  assert.deepEqual(Object.keys(JSON.parse(text).journeys[0].broke), ['at', 'commit', 'outcome', 'reason']);
  assert.deepEqual(readJourneys(text), { ok: true, list });
  const bare = passing().journeys.map(({ broke: _, ...j }) => j);
  const v1 = readJourneys(JSON.stringify({ version: 1, checked: { at: NOW }, journeys: bare }));
  assert.deepEqual(v1.ok && v1.list?.journeys.map((j) => j.broke), [null, null, null]);
  const v2 = readJourneys(JSON.stringify({ version: 2, checked: { at: NOW }, journeys: bare, run: null }));
  assert.deepEqual(v2.ok && v2.list?.journeys.map((j) => j.broke), [null, null, null]);
  assert.deepEqual(readJourneys(JSON.stringify({ version: 2, checked: { at: NOW }, journeys: passing().journeys, run: null })), { ok: false, problem: 'journey 1 (pay): a version 1 or 2 file holds no break' });
  assert.deepEqual(readJourneys(JSON.stringify({ version: 3, checked: { at: NOW }, journeys: bare, run: null })), { ok: false, problem: 'journey 1 (pay): broke is missing; it is null or the last break' });
  const v3 = (b: unknown, extra: Record<string, unknown> = {}) => readJourneys(JSON.stringify({ version: 3, checked: { at: NOW }, journeys: [{ ...journey('pay'), ...extra, broke: b }], run: null }));
  const bad = { ok: false, problem: 'journey 1 (pay): broke is neither null nor a break with at, commit, outcome and reason' };
  for (const b of [broke({ at: '2027-01-02' }), broke({ commit: 'A'.repeat(40) }), broke({ commit: 'a'.repeat(39) }), { ...broke(), outcome: 'missed' }, { ...broke(), reason: 'timeout' }, { ...broke(), outcome: 'cannot-tell', reason: null }, { ...broke(), outcome: 'cannot-tell', reason: 'bored' }, { ...broke(), extra: 1 }, { at: NOW, commit: HEAD, outcome: 'caught' }, 'caught', []]) {
    assert.deepEqual(v3(b), bad, JSON.stringify(b));
  }
  for (const b of [broke(), broke({ outcome: 'survived' }), broke({ outcome: 'cannot-tell', reason: 'restore-failed' })]) assert.equal(v3(b).ok, true, JSON.stringify(b));
  assert.deepEqual(v3(broke(), { status: 'accepted', test: null }), { ok: false, problem: 'journey 1 (pay): a journey that is not passing holds a break' });
});

test('the lines: caught, still passes, cannot tell, the summary and NEXT; a stop is loud; show names a passing journey\'s last break', () => {
  const list = passing();
  const lines = (results: JourneyBreakResult[], stopped = false, skipped: string[] = []) => journeysBreakLines(list, results, { skipped, stopped, self: SELF });
  assert.deepEqual(lines([result('pay'), result('cart')]), [
    'pay: caught (the suite failed with the feature disabled)',
    'cart: caught (the suite failed with the feature disabled)',
    'Journeys broken on purpose: 2 caught, 0 still pass, 0 cannot tell.',
    'NEXT: Build journey search now: Journey search. Run: node factory/bin/job.mjs journeys start search.',
  ]);
  assert.deepEqual(lines([result('pay'), result('cart', { outcome: 'survived' })]).slice(1), [
    'cart: STILL PASSES with its feature disabled; its test does not check the feature',
    'Journeys broken on purpose: 1 caught, 1 still pass, 0 cannot tell.',
    `NEXT: journey cart still passes with the feature disabled; start a job that strengthens each one's test so it fails when its feature is disabled: ${SELF} create --title "Journey test: <its title> does not fail when its feature is disabled" --body "<the journey, its test path, and how the break disables the feature>".`,
  ]);
  assert.ok(lines([result('pay', { outcome: 'survived' }), result('cart', { outcome: 'survived' })]).at(-1)?.startsWith('NEXT: journeys pay, cart still pass with the feature disabled; '));
  const reasons = lines(['break-failed', 'timeout', 'services'].map((reason, k) => result(['pay', 'cart', 'x'][k] ?? 'x', { outcome: 'cannot-tell', reason: reason === 'timeout' ? 'timeout' : reason === 'services' ? 'services' : 'break-failed' })));
  assert.deepEqual(reasons, [
    'pay: cannot tell (the break command failed, so the suite did not run; its output is above)',
    'cart: cannot tell (the suite ran past journeys.timeoutMs and was stopped)',
    'x: cannot tell (a service was not ready, so the suite did not run)',
    'Journeys broken on purpose: 0 caught, 0 still pass, 3 cannot tell.',
    `NEXT: fix what kept the break from telling (above), then break that journey again: ${SELF} journeys break <id>.`,
  ]);
  assert.deepEqual(lines([result('pay', { outcome: 'survived' }), result('cart', { outcome: 'cannot-tell', reason: 'restore-failed' })], true), [
    'pay: STILL PASSES with its feature disabled; its test does not check the feature',
    'cart: cannot tell (tracked files were left changed, or the restore command failed; its output is above)',
    'STOPPED: the main checkout may still hold the break of journey cart, because tracked files were left changed or the restore failed. Look with git status and put it back by hand; no other journey was broken.',
    'Journeys broken on purpose: 0 caught, 1 still pass, 1 cannot tell.',
    `NEXT: put the main checkout back by hand (git status lists what changed), then break again: ${SELF} journeys break.`,
  ]);
  const shown = journeysShowLines(passing({ journeys: [journey('pay', { broke: broke() }), journey('cart', { broke: broke({ outcome: 'survived' }) }), journey('x', { broke: broke({ outcome: 'cannot-tell', reason: 'services' }) }), journey('y')] }), SELF);
  assert.deepEqual(shown.filter((l) => l.startsWith('  - ')), [
    '  - pay: Journey pay (test e2e/pay.spec.ts; broken on purpose: caught)',
    '  - cart: Journey cart (test e2e/cart.spec.ts; still passes when broken)',
    '  - x: Journey x (test e2e/x.spec.ts; break: cannot tell)',
    '  - y: Journey y (test e2e/y.spec.ts)',
  ]);
});
