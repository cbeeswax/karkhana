// Tests of the next area (factory/lib/core/next/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  DEFAULT_CONFIG,
  RUNNER_COMMANDS,
  afterCommand,
  allowedRunnerCommand,
  cliStartProblem,
  decideAgentRetry,
  failureText,
  followUpArgs,
  nextStep,
  outsideLine,
  outsideTail,
  parseResultLine,
  renderNextStep,
  runExitCode,
  runnerChoice,
  runnerLockState,
  sameStep,
  signalAction,
  spawnErrorDetail,
  startArgs,
  stepHoldsTask,
  usageArgs,
  withFailure,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  NXA,
  NXB,
  NXCASES,
  NXCTX,
  NXHEAD,
  NXPROMPT,
  RUN_LF,
  name,
  nxStep,
  nxSwap,
  ok,
} from './core-shared.mts';
import type { AgentStep, CommandStep, DoneStep, NextStep, ReviewStep } from '../factory/lib/core/next/index.mts';
import { dig, ownField } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

/** A step of one kind, checked before the test reads the fields only that kind has. */
const agentsOf = (s: NextStep): ReviewStep | AgentStep => {
  assert.ok(s.kind === 'agents', s.kind);
  return s;
};
const commandOf = (s: NextStep): CommandStep => {
  assert.ok(s.kind === 'command', s.kind);
  return s;
};
const doneOf = (s: NextStep): DoneStep => {
  assert.ok(s.kind === 'done', s.kind);
  return s;
};

const NXTEXT = nxSwap([
"NEXT: delegate to agent \"factory-intake\" (model fable). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2\n      then: node factory/bin/job.mjs intake L7-demo --decision <accept|reject|needs-info|split> --risk <low|medium|high> --type <feature|bug|refactor|docs|chore|spike> --pain <low|high> --surfaces <csv of ui,api,data,pii,auth,infra,deps,perf,docs,logic,shared-state> --reason \"<one line>\"",
"NEXT: delegate to agent \"factory-decompose\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2\n      then: node factory/bin/job.mjs split L7-demo",
"NEXT: delegate to agent \"factory-design\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2\n      then: node factory/bin/job.mjs design-done L7-demo",
"NEXT: delegate to agent \"factory-spec\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2 | Spec round: 1\n      then: node factory/bin/job.mjs spec-done L7-demo",
"NEXT: continue agent run a1b2c3 of \"factory-spec\" if your harness can, else delegate to agent \"factory-spec\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2 | Spec round: 1 (last run 2 min ago, context 52k tokens)\n      then: node factory/bin/job.mjs spec-done L7-demo",
"NEXT: delegate to agent \"factory-builder\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2 (fresh: the last run ended more than resume.maxIdleMinutes ago, so its cache has likely expired)\n      then: node factory/bin/job.mjs gate L7-demo",
"NEXT: delegate to agent \"factory-grill\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2 | Spec round: 1\n      then: node factory/bin/job.mjs grill L7-demo --result <clear|revise|ask> --summary \"<one line>\"",
"NEXT: node factory/bin/job.mjs gate L7-demo   (a previous gate run was interrupted)",
"NEXT: node factory/bin/job.mjs gate L7-demo   (the branch moved after review, so the new head is gated again)",
"NEXT: delegate to these reviewer agents, in parallel if your harness can: \"factory-reviewer-qa\" (model sonnet, range <A>..<B>), \"factory-reviewer-security\" (model opus, whole diff). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2\n      after each: node factory/bin/job.mjs verdict L7-demo <reviewer> <pass|fail> --summary \"<one line>\"",
"NEXT: delegate to agent \"factory-approver\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2\n      then: node factory/bin/job.mjs approve L7-demo --decision <merge|escalate> --reason \"<one line>\"",
"NEXT: node factory/bin/job.mjs merge L7-demo   (the host's checks are still running: ci / test; each run waits up to 8 minutes, until 2026-12-13T12:10:00.000Z at the latest)",
"WAITING ON HUMAN (plan): Plan review: hard to reverse\n      human says go:      node factory/bin/job.mjs approve-human L7-demo\n      human wants changes: node factory/bin/job.mjs feedback L7-demo \"<what they said>\"\n      human says drop it:  node factory/bin/job.mjs reject L7-demo --reason \"<why>\"",
"DONE: job is merged.",
"DONE: job is merged, and it made 1 mistake(s) along the way. It waits for a retro batch (3 of 10 pending; /factory learn runs one now).",
"DONE: job is merged, and it made 1 mistake(s) along the way.\n      NEXT: delegate to agent \"factory-retro\" (model opus). Job dir: /j/L7-demo | Worktree: /w/L7-demo | Round: 2\n      then: node factory/bin/job.mjs learned L7-demo",
"DONE: job is merged, and it made 1 mistake(s) along the way.\n      NEXT: delegate to agent \"factory-retro\" (model opus) for a batch of 2 jobs. Jobs dir: /j | Jobs: L5-a L7-demo\n      then: node factory/bin/job.mjs learned <each id after jobs= in the retro's RESULT line, separated by spaces>",
"TRACKING: split into 2 local jobs. 0 of 2 merged; waiting on L8-api (build); 1 not started. Children start through queue.",
"DONE: job is split, and it was picked for a routine retro. It waits for a retro batch (3 of 10 pending; /factory learn runs one now).\nDONE: split into 2 local jobs, all settled: 2 of 2 merged."
]);

test('nextStep: a review step lists the pending reviewers in parallel (#120 AC2)', () => {
  const s = agentsOf(nxStep('NX10 review'));
  assert.deepEqual([s.kind, s.parallel, s.tasks.map((t) => t.reviewer)], ['agents', true, ['qa', 'security']]);
  assert.deepEqual(s.tasks[0], { agent: 'factory-reviewer-qa', model: 'sonnet', reviewer: 'qa', range: `${NXA}..${NXB}`, usageStage: 'review', prompt: `Job L7-demo. Job dir: /j/L7-demo. Worktree: /w/L7-demo. Round: 2. Spec round: 1. Review range: ${NXA}..${NXB}. Follow your agent instructions.`, followUp: { command: 'verdict', args: ['L7-demo', 'qa'], result: 'review' } });
  assert.equal(s.tasks[1]?.range, null);
  assert.ok(s.tasks[1]?.prompt.endsWith('Round: 2. Spec round: 1. Review range: whole diff. Follow your agent instructions.'));
  const all = { 2: { code: { verdict: 'pass' }, qa: { verdict: 'pass' }, security: { verdict: 'fail' } } };
  assert.deepEqual(agentsOf(nxStep('NX10 review', { verdicts: all })).tasks, []);
});

test('nextStep: command, human and done steps (#120 AC3)', () => {
  const pick = (s: NextStep, keys: string[]) => Object.fromEntries(keys.map((k) => [k, ownField(s, k)]));
  const cmd = ['kind', 'command', 'why', 'hostChecks'];
  assert.deepEqual(pick(nxStep('NX8 gate interrupted'), cmd), { kind: 'command', command: { name: 'gate', args: ['L7-demo'] }, why: 'interrupted', hostChecks: null });
  assert.equal(commandOf(nxStep('NX9 gate head-moved')).why, 'head-moved');
  assert.deepEqual(pick(nxStep('NX12 approve checks'), cmd), { kind: 'command', command: { name: 'merge', args: ['L7-demo'] }, why: 'host-checks', hostChecks: { blockers: ['ci / test'], until: '2026-12-13T12:10:00.000Z' } });
  assert.equal(commandOf(nxStep('NX12 approve checks', { hostCheck: { blockers: ['ci', 7] } })).hostChecks?.blockers, null);
  assert.deepEqual(Object.keys(nxStep('NX13 needs-human')), [...NXHEAD, 'waitingFor', 'reason']);
  assert.deepEqual(pick(nxStep('NX13 needs-human'), ['kind', 'waitingFor', 'reason']), { kind: 'human', waitingFor: 'plan', reason: 'Plan review: hard to reverse' });
  assert.deepEqual(pick(nxStep('NX13 needs-human', { waitingFor: null, blockedReason: null }), ['waitingFor', 'reason']), { waitingFor: null, reason: null });
  assert.deepEqual(pick(nxStep('NX14 merged'), ['kind', 'retro', 'tracking']), { kind: 'done', retro: null, tracking: null });
  const retro = { due: true, pending: 1, size: 1, ids: ['L7-demo'], model: 'opus', because: 'it made 1 mistake(s) along the way' };
  assert.deepEqual(doneOf(nxStep('NX16 merged retro due one')).retro, retro);
  assert.deepEqual(doneOf(nxStep('NX15 merged retro waits')).retro, { ...retro, due: false, pending: 3, size: 10 });
  assert.equal(doneOf(nxStep('NX16 merged retro due one', { learn: null })).retro, null);
  assert.deepEqual(doneOf(nxStep('NX18 split tracking')).tracking, { open: true, count: 2, summary: '0 of 2 merged; waiting on L8-api (build); 1 not started' });
});

test('renderNextStep gives the NEXT: prose of every case byte for byte (#120 AC4)', () => {
  assert.equal(NXTEXT.length, NXCASES.length);
  NXCASES.forEach(([name], i) => assert.equal(renderNextStep(nxStep(name), NXCTX), NXTEXT[i], name));
});

// ---------------------------------------------------------------- the headless orchestrator: its pure rules (#120)

const RUN_NBSP = String.fromCharCode(160);
const RUN_NUL = String.fromCharCode(0);
const RUN_CR = String.fromCharCode(13);

test('parseResultLine reads only the last non-blank line, in the order of its checks (#120 AC8)', () => {
  const ok = (status: string | null, fields: Record<string, string>) => ({ ok: true, status, fields });
  const no = (problem: string) => ({ ok: false, problem });
  for (const [text, want] of [
    ['Done.' + RUN_LF + 'RESULT: built', ok('built', {})],
    ['RESULT: built' + RUN_LF + RUN_LF + '  ' + RUN_LF, ok('built', {})],
    ['RESULT: built' + RUN_CR, ok('built', {})],
    ['`RESULT: built`', ok('built', {})],
    ['RESULT: tickets=3', ok(null, { tickets: '3' })],
    ['RESULT:\tverdict=pass\tsummary="ok"', ok(null, { verdict: 'pass', summary: 'ok' })],
    ['RESULT: verdict=fail summary="says "no" twice"', ok(null, { verdict: 'fail', summary: 'says "no" twice' })],
    ['RESULT: blocked reason="spec contradicts itself"', ok('blocked', { reason: 'spec contradicts itself' })],
    ['RESULT: verdict=pass summary="see reason="x""', ok(null, { verdict: 'pass', summary: 'see reason="x"' })],
    [null, no('no final message')],
    ['', no('no final message')],
    [' ' + RUN_LF + ' ', no('no final message')],
    ['RESULT: built' + RUN_LF + 'Thanks!', no('the last line is not a RESULT: line')],
    ['RESULT:built', no('the last line is not a RESULT: line')],
    ['result: built', no('the last line is not a RESULT: line')],
    ['RESULT: ', no('the last line is not a RESULT: line')],
    ['RESULT: verdict=pass' + RUN_CR + 'summary="x"', no('the RESULT: line holds a control character')],
    ['RESULT: verdict=pass summary="x', no('summary has no closing quote')],
    ['RESULT: verdict=pass summary="x" extra', no('text follows the closing quote of summary')],
    ['RESULT: summary=""', no('summary is empty')],
    ['RESULT: built designed', no('more than one status word')],
    ['RESULT: constructor=x', no('unknown field constructor')],
    ['RESULT: verdict=pass verdict=fail', no('verdict is given twice')],
    ['RESULT: verdict= summary="x"', no('verdict has no value')],
    ['RESULT: verdict=pass' + RUN_NBSP + 'summary="x"', no('verdict is not one word')],
    ['RESULT: constructor=x' + RUN_CR + 'summary=""', no('the RESULT: line holds a control character')],
  ]) assert.deepEqual(parseResultLine(text), want, JSON.stringify(text));
  assert.equal(dig(parseResultLine(`RESULT: verdict=pass summary="${'a'.repeat(600)}"`), 'fields', 'summary'), 'a'.repeat(500));
  assertLinear('a long final text with no line break', (n) => { const t = 'a'.repeat(n); return () => parseResultLine(t); });
  assertLinear('a RESULT: line of space-equals pairs', (n) => { const t = 'RESULT:' + ' ='.repeat(n); return () => parseResultLine(t); });
});

test('followUpArgs turns a parsed result into the follow-up argv (#120 AC9)', () => {
  const tasks = Object.fromEntries((['intake', 'decompose', 'design', 'spec', 'grill', 'build', 'approve'] as const).map((stage) => [stage, agentsOf(nxStep({ intake: 'NX1 intake', decompose: 'NX2 decompose', design: 'NX3 design', spec: 'NX4 spec fresh', grill: 'NX7 grill', build: 'NX6 build idle', approve: 'NX11 approve' }[stage])).tasks[0]]));
  tasks.review = agentsOf(nxStep('NX10 review')).tasks[0];
  const p = (status: string | null, fields: Record<string, string>) => ({ ok: true, status, fields });
  const id = 'L7-demo';
  for (const [task, parsed, want, roots = []] of [
    ['intake', p(null, { decision: 'accept', type: 'chore', risk: 'low', pain: 'low', surfaces: 'docs,logic', reason: 'small' }), { argv: ['intake', id, '--decision=accept', '--risk=low', '--type=chore', '--pain=low', '--surfaces=docs,logic', '--reason=small'] }],
    ['intake', p(null, { decision: 'reject', reason: 'duplicate' }), { argv: ['intake', id, '--decision=reject', '--reason=duplicate'] }],
    ['intake', p(null, { decision: 'accept', type: 'chore', pain: 'low', surfaces: 'docs', reason: 'x' }), { problem: 'intake: risk is required for accept' }],
    ['intake', p(null, { decision: 'accept', type: 'chore', risk: 'low', pain: 'low', surfaces: 'docs,web', reason: 'x' }), { problem: 'intake: surfaces must be a comma-separated list of ui, api, data, pii, auth, infra, deps, perf, docs, logic, shared-state' }],
    ['intake', p(null, { decision: 'maybe', reason: 'x' }), { problem: 'intake: decision must be one of accept, reject, needs-info, split' }],
    ['decompose', p(null, { tickets: '3' }), { argv: ['split', id] }],
    ['decompose', p(null, { tickets: 'three' }), { problem: 'decompose: tickets must be a whole number' }],
    ['design', p('designed', {}), { argv: ['design-done', id] }],
    ['spec', p('spec-written', {}), { argv: ['spec-done', id] }],
    ['grill', p(null, { result: 'ask', summary: 'two questions' }), { argv: ['grill', id, '--result=ask', '--summary=two questions'] }],
    ['build', p('built', {}), { argv: ['gate', id] }],
    ['review', p(null, { verdict: 'fail', summary: '--force is wrong' }), { argv: ['verdict', id, 'qa', 'fail', '--summary=--force is wrong'] }],
    ['approve', p(null, { decision: 'merge', reason: 'clean' }), { argv: ['approve', id, '--decision=merge', '--reason=clean'] }],
    ['build', p('blocked', { reason: 'the spec contradicts itself' }), { blocked: 'the spec contradicts itself' }],
    ['build', p('blocked', {}), { problem: 'blocked needs a reason' }],
    ['build', p('spec-written', {}), { problem: 'build: expected RESULT: built' }],
    ['review', p(null, { verdict: 'pass', summary: 'x', reason: 'y' }), { problem: 'review: reason is not a field of this RESULT' }],
    ['approve', p(null, { decision: 'escalate', reason: 'see C:/r/x' }), { argv: ['approve', id, '--decision=escalate', '--reason=see <root>/x'] }, ['C:/r']],
    ['spec', { ok: false, problem: 'p' }, { problem: 'p' }],
  ] satisfies [string, unknown, unknown, string[]?][]) assert.deepEqual(followUpArgs(tasks[task], parsed, roots), want, `${task} ${JSON.stringify(parsed)}`);
});

test('the runner rules never throw for a JSON value and destructure no parameter (#120 AC10)', () => {
  // A table of rules with different parameters, each called with nulls and other JSON values: through untyped.
  const pinned: [(...args: never[]) => unknown, unknown[], unknown][] = [
    [parseResultLine, [null], { ok: false, problem: 'no final message' }],
    [followUpArgs, [null, null, null], { problem: 'no task' }],
    [allowedRunnerCommand, [null], false],
    [startArgs, [null, null], null],
    [runnerChoice, [null], { runner: DEFAULT_CONFIG.runner, problems: [] }],
    [runnerLockState, [null, null], { state: 'free' }],
    [afterCommand, [null, null, null, null], 'follow'],
    [failureText, [null], 'unknown failure'],
    [withFailure, [null, null], null],
    [cliStartProblem, [null, null], null],
    [spawnErrorDetail, [null, null, null], 'the CLI "" could not start (unknown error)'],
    [outsideLine, [null, null], ''],
    [outsideTail, [null, null], ''],
    [runExitCode, [null], 0],
    [signalAction, [null, null], 'stop'],
  ];
  for (const [fn, args, want] of pinned) {
    assert.deepEqual(untyped(fn, ...args), want, `${fn.name}(null)`);
    if (fn !== runExitCode) assert.deepEqual(untyped(fn, ...args.map(() => [null])), want, `${fn.name}([null])`);
  }
  assert.equal(runExitCode([null]), 1);
  for (const v of [null, true, 7, 'x', [], [null], {}, { kind: 'refused' }]) {
    for (const [fn, args] of pinned) assert.doesNotThrow(() => untyped(fn, ...args.map(() => v)), `${fn.name}(${JSON.stringify(v)})`);
  }
  const source = readdirSync(new URL('../factory/lib/core/next/', import.meta.url)).map((f) => readFileSync(new URL(`../factory/lib/core/next/${f}`, import.meta.url), 'utf8')).join('') + readFileSync(new URL('../factory/lib/core/config/runner-settings.mts', import.meta.url), 'utf8');
  // Plain parameter names, each with an optional type that is itself no object or list pattern.
  for (const [fn] of pinned) assert.match(source, new RegExp(`export function ${fn.name}\\((?:[a-z]+(?:: [a-z |]+)?(?:, )?)*\\)[^\\n]*\\{$`, 'im'), fn.name);
});

test('allowedRunnerCommand holds every boundary probe (#120 AC11)', () => {
  assert.deepEqual(RUNNER_COMMANDS, ['queue', 'next', 'create', 'usage', 'block', 'intake', 'split', 'design-done', 'spec-done', 'grill', 'acceptance-done', 'gate', 'verdict', 'approve', 'merge']);
  for (const name of RUNNER_COMMANDS) assert.equal(allowedRunnerCommand([name, 'L7-demo']), true, name);
  for (const input of [['gate', 'gate'], ['verdict', 'L7-demo', 'qa', 'pass', '--summary=ok'], ['queue'], ['queue', ''], ['next', 'L7-demo', 'x'.repeat(100000)]]) {
    assert.equal(allowedRunnerCommand(input), true, JSON.stringify(input).slice(0, 80));
  }
  for (const input of [[], ['approve-human', 'L7-demo'], ['feedback', 'L7-demo', 'x'], ['reject', 'L7-demo'], ['answer', 'L7-demo'], ['learned', 'L7-demo'],
    ['Gate', 'L7-demo'], [' gate', 'L7-demo'], ['constructor'], ['__proto__'], ['gate', 'a' + RUN_NUL + 'b'], ['gate', 7], [null], 'gate', ['approve-human'],
    ['gate-x', 'L7-demo'], ['gate' + RUN_NUL], ['merge ', 'L7-demo'], { 0: 'gate', length: 1 }, ['lesson', 'add'], ['note', 'add'], ['hasOwnProperty'],
    ['gate', null], new Array(2), ['gate', undefined], ['', 'L7-demo'], ['toString', 'L7-demo']]) {
    assert.equal(allowedRunnerCommand(input), false, JSON.stringify(input));
  }
});

test('startArgs reads only the two startNow shapes (#120 AC12)', () => {
  const self = 'node factory/bin/job.mjs';
  for (const [line, want] of [
    [`${self} create 12`, ['create', '12']],
    [`${self} create --parent L3-x --ticket api-2`, ['create', '--parent', 'L3-x', '--ticket', 'api-2']],
    [`${self} create 12; rm x`, null], [`${self} approve-human 12`, null], [`${self} create --parent a/b --ticket api`, null],
    [`${self} create --parent L3-x --ticket API`, null], ['job.mjs create 12', null], [`${self} create 012`, null],
    [`${self} create -1`, null], [`${self} create 12 `, null], [`${self} create  12`, null],
  ] satisfies [string, string[] | null][]) assert.deepEqual(startArgs(line, self), want, line);
  assert.equal(startArgs(`${self} create 12`, ''), null);
});

test('the retry rules: decideAgentRetry, stepHoldsTask, sameStep and withFailure (#120 AC13)', () => {
  assert.deepEqual([1, 2, 3].map(decideAgentRetry), ['retry', 'block', 'block']);
  const s1 = agentsOf(nxStep('NX1 intake'));
  const started = { ...s1.tasks[0], round: 2, specRound: 1 };
  assert.equal(stepHoldsTask(s1, started), true);
  assert.equal(stepHoldsTask(nxStep('NX10 review'), started), false);
  assert.equal(stepHoldsTask(nxStep('NX1 intake', { round: 3 }), started), false);
  assert.equal(sameStep(nxStep('NX8 gate interrupted'), nxStep('NX9 gate head-moved')), true);
  assert.equal(sameStep(nxStep('NX10 review'), nxStep('NX10 review', { verdicts: { 2: { code: { verdict: 'pass' }, qa: { verdict: 'pass' } } } })), false);
  assert.equal(sameStep(null, null), false);
  assert.equal(withFailure(NXPROMPT, 'ERROR: intake.md is missing'), NXPROMPT + '\n\nYour last run failed, so this is a fresh run. What went wrong:\nERROR: intake.md is missing');
  assert.equal(withFailure(NXPROMPT, 'y' + 'x'.repeat(4000)), NXPROMPT + '\n\nYour last run failed, so this is a fresh run. What went wrong:\n' + 'x'.repeat(4000));
  assert.ok(withFailure(NXPROMPT, 7)?.endsWith('What went wrong:\n'));
});

test('usageArgs records transcripts, else one token total per model (#120 AC14)', () => {
  const task = agentsOf(nxStep('NX1 intake')).tasks[0];
  const ctx = { job: 'L7-demo', cli: 'claude-code', cliVersion: '2.1.345', ms: 900 };
  const head = ['usage', 'L7-demo', '--stage=intake', '--agent=factory-intake', '--cli=claude-code', '--cli-version=2.1.345', '--ms=900'];
  const outcome = { models: [{ model: 'claude-sonnet-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 40 }] };
  assert.deepEqual(usageArgs(task, outcome, ['/t/a.jsonl', '/t/b.jsonl'], ctx), [[...head, '--transcript=/t/a.jsonl'], [...head, '--transcript=/t/b.jsonl']]);
  assert.deepEqual(usageArgs(task, outcome, [], { ...ctx, cliVersion: null }), [[...head.filter((a) => !a.startsWith('--cli-version')), '--tokens=100', '--model=claude-sonnet-5-5']]);
  assert.deepEqual(usageArgs(task, { models: null }, [], ctx), []);
});

test('runnerLockState reads the runner lock (#120 AC16)', () => {
  const alive = (pid: unknown) => pid === 11 || pid === 13;
  for (const [text, want] of [
    [null, { state: 'free' }], ['', { state: 'broken' }], ['[11]', { state: 'broken' }], ['{"pid":0}', { state: 'broken' }], ['{"pid":"11"}', { state: 'broken' }],
    ['{"pid":11,"at":"2026-12-13T10:00:00.000Z","children":[12]}', { state: 'held', pid: 11, since: '2026-12-13T10:00:00.000Z', children: [12] }],
    ['{"pid":11,"at":7,"children":13}', { state: 'held', pid: 11, since: null, children: [] }],
    ['{"pid":10,"at":"x","children":[12,13,-4,"13"]}', { state: 'orphans', pid: 10, children: [13] }],
    ['{"pid":10,"children":[12]}', { state: 'stale', pid: 10 }],
  ]) assert.deepEqual(runnerLockState(text, alive), want, String(text));
  assert.deepEqual(runnerLockState('{"pid":11}', () => { throw new Error('x'); }), { state: 'stale', pid: 11 });
  assert.deepEqual(runnerLockState('{"pid":11}', 'alive'), { state: 'stale', pid: 11 });
});

test('cliStartProblem and spawnErrorDetail word a CLI that cannot start, on both systems (#120 AC20)', () => {
  const shim = (f: string) => `the CLI "${f}" is a .cmd or .bat script, which runs only through a shell; set runner.command to the full path of the CLI's .exe`;
  assert.equal(cliStartProblem('C:/npm/claude.CMD', 'win32'), shim('C:/npm/claude.CMD'));
  assert.equal(cliStartProblem('C:/npm/x.bat', 'win32'), shim('C:/npm/x.bat'));
  for (const [file, platform] of [['claude', 'win32'], ['C:/bin/claude.exe', 'win32'], ['claude.cmd', 'linux']]) assert.equal(cliStartProblem(file, platform), null);
  assert.equal(spawnErrorDetail('claude', 'ENOENT', 'linux'), 'the CLI "claude" could not start (ENOENT)');
  assert.equal(spawnErrorDetail('claude', 'ENOENT', 'win32'), 'the CLI "claude" could not start (ENOENT); on Windows the CLI must be an .exe found on PATH or named in runner.command, not a .cmd or .bat');
  assert.equal(spawnErrorDetail('claude', 'EACCES', 'win32'), 'the CLI "claude" could not start (EACCES)');
});

test('outsideLine and outsideTail blank the roots before they cut (#120 AC28)', () => {
  assert.equal(outsideLine('a' + RUN_LF + 'C:/r/x', ['C:/r']), 'a <root>/x');
  assert.equal(outsideLine('y'.repeat(400), []), 'y'.repeat(300));
  assert.equal(outsideTail('x'.repeat(5000) + RUN_LF + 'C:/r', ['C:/r']), 'x'.repeat(1993) + RUN_LF + '<root>');
  assert.equal(outsideLine(`${'é'.repeat(299)}😀😀`, []), `${'é'.repeat(299)}😀`);
});

test('runExitCode and signalAction: the command\'s exit codes and what Ctrl+C does (#120 AC29)', () => {
  for (const [stopped, code] of [[null, 0], [{ reason: 'lock-held', detail: 'x' }, 2], [{ reason: 'aborted', detail: null }, 130], [[null], 1], ['aborted', 1], [{}, 1], [{ reason: 7 }, 1],
    ...['cli-error', 'job-script', 'refused-command', 'block-failed', 'internal'].map((reason) => [{ reason, detail: 'x' }, 1])]) {
    assert.equal(runExitCode(stopped), code, JSON.stringify(stopped));
  }
  for (const [firstAt, now, want] of [[null, 5000, 'stop'], [null, null, 'stop'], ['1000', 5000, 'stop'], [NaN, 5000, 'stop'], [1000, 1999, 'ignore'], [1000, 500, 'ignore'], [1000, 2000, 'force'], [1000, null, 'force'], [1000, Infinity, 'force']]) {
    assert.equal(signalAction(firstAt, now), want, `${firstAt}, ${now}`);
  }
});

test('failureText words each failure (#120 AC40)', () => {
  for (const [failure, want] of [
    [{ kind: 'no-result', problem: 'the last line is not a RESULT: line' }, 'no usable RESULT: line (the last line is not a RESULT: line)'],
    [{ kind: 'bad-result', problem: 'intake: risk is required for accept' }, 'intake: risk is required for accept'],
    [{ kind: 'refused', command: 'intake', error: 'ERROR: intake.md is missing', code: 1 }, 'the job script refused intake: ERROR: intake.md is missing'],
    [{ kind: 'refused', command: 'gate', error: null, code: 2 }, 'the job script refused gate (exit 2)'],
    [{ kind: 'refused', command: 7, error: null, code: '2' }, 'the job script refused ? (exit ?)'],
    [{ kind: 'same-step', command: 'gate' }, 'gate left the job at the same step'],
    [{ kind: 'timeout', minutes: 0.02 }, 'timed out after 0.02 minutes'],
    [{ kind: 'agent-error', detail: 'the CLI printed no JSON result' }, 'the CLI printed no JSON result'],
    [{ kind: 'no-tasks' }, 'the step lists no agent to run'],
    [{ kind: 'other' }, 'unknown failure'], [null, 'unknown failure'], [[null], 'unknown failure'], ['refused', 'unknown failure'],
  ]) assert.equal(failureText(failure), want, JSON.stringify(failure));
});

test('afterCommand: wait, follow or fail after a command step (#120 AC41)', () => {
  const [S8, S10, S12, S14] = ['NX8 gate interrupted', 'NX10 review', 'NX12 approve checks', 'NX14 merged'].map((name) => nxStep(name));
  assert.ok(S8 && S10 && S12 && S14);
  for (const [step, next, code, output, want] of [
    [S8, S8, 1, 'ERROR: x', 'fail'], [S8, S8, 0, '', 'fail'], [S8, S10, 1, '', 'follow'],
    [S12, S12, 0, "Another merge run is already waiting for this job's checks; nothing was done.", 'wait'],
    [S12, S12, 0, '', 'follow'], [S12, S12, 1, 'ERROR: y', 'fail'], [S12, S14, 0, '', 'follow'],
  ] satisfies [NextStep, NextStep, number, string, string][]) assert.equal(afterCommand(step, next, code, output), want, `${step.stage} ${next.stage} ${code} ${output}`);
});

test('nextStep: a job in the acceptance stage goes to factory-acceptance on the spec model, then acceptance-done (#488)', () => {
  const s = nextStep({ id: '7-x', stage: 'acceptance', round: 1, specRound: 2, worktree: '/w' }, { config: DEFAULT_CONFIG, jobDir: '/d', now: 0 });
  assert.equal(s.kind, 'agents');
  const [t] = agentsOf(s).tasks;
  assert.deepEqual([t.agent, t.model, t.usageStage, t.followUp], ['factory-acceptance', DEFAULT_CONFIG.models.spec, 'acceptance', { command: 'acceptance-done', args: ['7-x'], result: 'acceptance' }]);
  assert.deepEqual(followUpArgs(t, parseResultLine('done\nRESULT: tests-written'), []), { argv: ['acceptance-done', '7-x'] });
  assert.equal(dig(followUpArgs(t, parseResultLine('RESULT: built'), []), 'problem'), 'acceptance: expected RESULT: tests-written');
  assert.ok(renderNextStep(s, { self: 'node job.mjs', jobsDir: '/j' }).endsWith('then: node job.mjs acceptance-done 7-x'));
});
