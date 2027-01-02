// The agent eval set's runner (#158) against throwaway git repositories, and the committed cases and results.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_CONFIG,
  mergeConfig,
  renderEvalResults,
  summarizeEvalRun,
} from '../factory/lib/core.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import * as fx from './eval-fixtures.mts';

const here = fileURLToPath(new URL('..', import.meta.url));
const COPIED = ['evals/eval.mts', 'factory/lib/core.mts', ...readdirSync(new URL('../factory/lib/core/', import.meta.url), { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.mts')).map((f) => `factory/lib/core/${f}`), 'factory/lib/linear-match.mts', 'factory/factory.config.json', 'factory/REVIEW_CONTRACT.md', '.claude/agents/factory-grill.md', '.claude/agents/factory-reviewer-qa.md'];
const lesson = (id: string, text: string, at: string) => ({ id, text, agents: ['grill'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: at, updatedAt: at });
const LESSONS = `${JSON.stringify([lesson('L1', 'Old lesson about null rows.', '2026-11-01T00:00:00.000Z'), lesson('L2', 'New lesson about sorted lists.', '2026-12-05T00:00:00.000Z')], null, 2)}\n`;
const TRANSCRIPT = [
  '{"type":"assistant","timestamp":"2026-12-01T00:00:00.000Z","message":{"id":"msg-1","model":"m-test","usage":{"input_tokens":3,"output_tokens":2,"cache_read_input_tokens":1,"cache_creation_input_tokens":0}}}',
  '{"type":"user","timestamp":"2026-12-01T00:00:01.000Z","message":{"role":"user","content":"ok"}}', '',
].join('\n');
const GATE = ['# Gate, round 1: PASS', '', `Gated commit: ${'a'.repeat(40)}.`, 'Checked against origin/main at 1234567.', 'Range for qa: whole diff, origin/main...HEAD (first-review).', ''].join('\n');

/** JSON text that must hold an object, parsed. */
function plain(text: string): Record<string, unknown> {
  const v: unknown = JSON.parse(text);
  assert.ok(isPlain(v), 'a JSON object');
  return v;
}

/** `v` as a list, after asserting it is one. */
function list(v: unknown): unknown[] {
  assert.ok(Array.isArray(v), 'a list');
  return v;
}

const git = (dir: string, ...args: string[]): string => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const write = (dir: string, path: string, text: string | Buffer) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
const writeCase = (dir: string, id: string, files: Record<string, string>, change: (c: Record<string, unknown>) => void = () => {}) => {
  const c = plain(files['case.json'] ?? '');
  change(c);
  for (const [path, text] of Object.entries({ ...files, 'case.json': JSON.stringify({ ...c, id }, null, 2) })) write(dir, `evals/cases/${id}/${path}`, text);
};

/** A throwaway repository: B on main, X on side (job.mjs lines 100 to 120 changed), C on main adding the two cases (and grill-bad when asked). */
function makeRepo({ bad = false }: { bad?: boolean } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'factory-evals-')));
  git(dir, 'init', '-q');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'config', 'core.autocrlf', 'false');
  for (const p of COPIED) write(dir, p, readFileSync(join(here, p)));
  write(dir, '.gitignore', '.factory/\n');
  const lines = Array.from({ length: 130 }, (_, i) => `line ${i + 1}`);
  write(dir, 'factory/bin/job.mjs', `${lines.join('\n')}\n`);
  write(dir, 'factory/memory/lessons.json', LESSONS);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'B');
  const B = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'checkout', '-q', '-b', 'side');
  write(dir, 'factory/bin/job.mjs', `${lines.map((l, i) => (i >= 99 && i < 120 ? `changed ${i + 1}` : l)).join('\n')}\n`);
  git(dir, 'commit', '-q', '-am', 'X');
  const X = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'checkout', '-q', 'main');
  writeCase(dir, 'grill-tiny', fx.FILES_G, (c) => { c.base = B; });
  if (bad) writeCase(dir, 'grill-bad', fx.FILES_G, (c) => { c.base = '0'.repeat(40); });
  const patch = git(dir, 'diff', '--binary', B, X);
  writeCase(dir, 'qa-tiny', { ...fx.FILES_R, 'change.patch': `${patch}\n`, 'inputs/gate-1.md': GATE }, (c) => { c.base = B; c.tree = git(dir, 'rev-parse', `${X}^{tree}`); });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'C');
  return { dir, B, X, C: git(dir, 'rev-parse', 'HEAD') };
}

const runner = (dir: string) => (...args: string[]) => {
  const r = spawnSync(process.execPath, [join(dir, 'evals', 'eval.mts'), ...args], { cwd: dir, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr, lines: r.stdout.split(/\r?\n/).filter(Boolean) };
};
const runJson = (dir: string, run: string) => plain(readFileSync(join(dir, '.factory', 'evals', run, 'run.json'), 'utf8'));
const attemptDir = (dir: string, run: string, a: string) => join(dir, '.factory', 'evals', run, a);
const worktrees = (dir: string) => git(dir, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).replace(/\\/g, '/'));

test('eval runner: check, start, record, finish, compare and clean on the main path (#158 AC25 to AC31)', () => {
  const { dir, B, C } = makeRepo();
  const ev = runner(dir);
  try {
    assert.deepEqual([ev('check').code, ev('check').lines.at(-1)], [0, '2 case(s) checked, no problems.']);
    assert.deepEqual([ev('check', 'grill-tiny', 'grill-tiny').code, ev('check', 'grill-tiny', 'grill-tiny').lines], [0, ['1 case(s) checked, no problems.']]);
    assert.deepEqual(ev('check', 'nope').lines, ['nope: missing-case: no folder evals/cases/nope.']);
    const refusals: [string[], string][] = [
      [['Bad_Name'], 'Run name Bad_Name must match EVAL_ID: lower-case letters, digits and "-", 3 to 48 characters.'], [[], 'Run name undefined must match EVAL_ID: lower-case letters, digits and "-", 3 to 48 characters.'],
      [['r-x', '--attempts', '0'], '--attempts must be a whole number from 1 to 10.'], [['r-x', '--attempts', '11'], '--attempts must be a whole number from 1 to 10.'],
      [['r-x', '--model', 'a b'], '--model must be a model name of letters, digits, ".", "_", ":" and "-".'], [['r-x', '--model'], '--model must be a model name of letters, digits, ".", "_", ":" and "-".'],
      [['r-x', '--lessons', 'maybe'], '--lessons must be on or off.'], [['r-x', '--lessons'], '--lessons must be on or off.'],
      [['r-x', '--cases', 'nope'], 'nope: missing-case: no folder evals/cases/nope.'], [['r-x', '--agent', 'factory-reviewer-security'], 'No case targets agent factory-reviewer-security.'],
    ];
    for (const [args, line] of refusals) assert.deepEqual([ev('start', ...args).code, ev('start', ...args).lines], [1, [line]], line);
    write(dir, 'factory/memory/lessons.json', '{');
    assert.deepEqual(ev('start', 'r-x').lines, ['factory/memory/lessons.json cannot be read.']);
    write(dir, 'factory/memory/lessons.json', LESSONS);
    assert.equal(existsSync(join(dir, '.factory', 'evals')), false);

    const started = ev('start', 'r-one', '--attempts', '2');
    const cfg = mergeConfig(DEFAULT_CONFIG, JSON.parse(readFileSync(join(dir, 'factory', 'factory.config.json'), 'utf8')));
    const next = (id: string, k: number, agent: string, model: unknown, range = '') => {
      const A = `.factory/evals/r-one/${id}.${k}`;
      return `NEXT: delegate to agent ${agent} (model ${model}) with the prompt "Job eval-r-one-${id}-${k}. Job dir: ${A}/job. Worktree: ${A}/worktree (both relative to the repository root). Round: 1. Spec round: 1.${range} Follow your agent instructions." then: node evals/eval.mts record r-one ${id}.${k} --transcript <that agent run's transcript file> --cli <cli> --cli-version <version>`;
    };
    assert.deepEqual([started.code, started.lines], [0, [1, 2].map((k) => next('grill-tiny', k, 'factory-grill', dig(cfg, 'models', 'grill')))
      .concat([1, 2].map((k) => next('qa-tiny', k, 'factory-reviewer-qa', dig(cfg, 'models', 'reviewer', 'medium'), ' Review range: whole diff.')))]);
    const run = runJson(dir, 'r-one');
    assert.deepEqual([run.head, run.dirty, list(run.attempts).map((a) => `${dig(a, 'case')}.${dig(a, 'k')}:${dig(a, 'prepared')}`)], [C, false, ['grill-tiny.1:true', 'grill-tiny.2:true', 'qa-tiny.1:true', 'qa-tiny.2:true']]);
    const qaJob = join(attemptDir(dir, 'r-one', 'qa-tiny.1'), 'job');
    const C1 = git(join(attemptDir(dir, 'r-one', 'qa-tiny.1'), 'worktree'), 'rev-parse', 'HEAD');
    assert.deepEqual(readFileSync(join(qaJob, 'gate-1.md'), 'utf8').split('\n').slice(2, 5), [`Gated commit: ${C1}.`, `Checked against ${B} at ${B.slice(0, 7)}.`, `Range for qa: whole diff, ${B}...HEAD (first-review).`]);
    assert.deepEqual(JSON.parse(readFileSync(join(qaJob, 'job.json'), 'utf8')), { id: 'eval-r-one-qa-tiny-1', baseRef: B, round: 1, specRound: 1 });
    for (const f of ['issue.md', 'intake.md', 'spec.md', 'build-1.md', 'brief-reviewers.md']) assert.ok(existsSync(join(qaJob, f)), f);
    const brief = readFileSync(join(attemptDir(dir, 'r-one', 'grill-tiny.1'), 'job', 'brief-grill.md'), 'utf8');
    assert.ok(brief.includes('Old lesson about null rows.') && !brief.includes('New lesson about sorted lists.'));
    assert.deepEqual(ev('start', 'r-one').lines, ['Run r-one already exists; to discard it, run node evals/eval.mts clean r-one.']);
    assert.equal(Object.hasOwn(run, 'lessons'), false, 'a run with lessons stores nothing extra');
    // --lessons off (#489): the same briefs without the lessons, and the run says so.
    assert.equal(ev('start', 'r-bare', '--cases', 'grill-tiny', '--lessons', 'off').code, 0);
    assert.equal(runJson(dir, 'r-bare').lessons, 'off');
    const bare = readFileSync(join(attemptDir(dir, 'r-bare', 'grill-tiny.1'), 'job', 'brief-grill.md'), 'utf8');
    assert.ok(!bare.includes('Old lesson about null rows.'), bare);
    assert.equal(ev('clean', 'r-bare').code, 0);

    assert.deepEqual([ev('record', 'nope', 'grill-tiny.1').lines, ev('record', 'r-one', 'grill-tiny.9').lines], [['No run nope under .factory/evals.'], ['Run r-one has no attempt grill-tiny.9.']]);
    assert.deepEqual(ev('record', 'r-one', 'grill-tiny.2').lines, ['grill-tiny.2: unreadable; caught 0 of 2; 0 finding(s); verdict none (wrong).']);
    rmSync(join(attemptDir(dir, 'r-one', 'grill-tiny.2'), 'score.json'));
    writeFileSync(join(attemptDir(dir, 'r-one', 'grill-tiny.1'), 'job', 'grill-1.md'), fx.GRILL_OUT);
    const score = () => plain(readFileSync(join(attemptDir(dir, 'r-one', 'grill-tiny.1'), 'score.json'), 'utf8'));
    ev('record', 'r-one', 'grill-tiny.1', '--model', 'm b', '--tokens', '42');
    assert.equal(dig(score(), 'identity', 'model'), 'unknown');
    ev('record', 'r-one', 'grill-tiny.1', '--model', 'm1', '--tokens', '42');
    assert.deepEqual([dig(score(), 'tokens', 'total'), dig(score(), 'identity', 'model')], [42, 'm1']);
    write(dir, '.factory/transcript.jsonl', TRANSCRIPT);
    const recorded = ev('record', 'r-one', 'grill-tiny.1', '--transcript', join(dir, '.factory', 'transcript.jsonl'), '--cli', 'claude-code', '--cli-version', '2.0.0');
    assert.deepEqual(recorded.lines, ['grill-tiny.1: scored; caught 2 of 2; 2 finding(s); verdict revise (right).']);
    assert.deepEqual([score().tokens, dig(score(), 'identity', 'model'), dig(score(), 'identity', 'cli')], [{ input: 3, output: 2, cacheRead: 1, cacheWrite: 0, total: 6 }, 'm-test', 'claude-code']);

    assert.equal(ev('finish', 'r-one').code, 0);
    const done = plain(readFileSync(join(dir, 'evals', 'runs', 'r-one.json'), 'utf8'));
    assert.deepEqual(list(done.attempts).map((a) => dig(a, 'status')), ['scored', 'not-run', 'not-run', 'not-run']);
    assert.deepEqual(done.totals, summarizeEvalRun({ cases: done.cases, attempts: done.attempts }));
    assert.equal(readFileSync(join(dir, 'evals', 'RESULTS.md'), 'utf8'), renderEvalResults([done]));
    const finished = 'Run r-one is already finished: evals/runs/r-one.json exists.';
    assert.deepEqual([ev('finish', 'r-one').lines, ev('finish', 'nope').lines, ev('start', 'r-one').lines], [[finished], ['No run nope under .factory/evals.'], [finished]]);
    assert.ok(ev('compare', 'r-one', 'r-one').lines.includes('Comparable: the same cases with the same contents, and at least 2 attempts per case in each run.'));
    assert.deepEqual([ev('compare', 'r-one', 'nope').code, ev('compare', 'r-one', 'nope').lines], [1, ['No run nope: evals/runs/nope.json does not exist.']]);
    assert.equal(ev('clean', 'r-one').code, 0);
    assert.ok(!worktrees(dir).some((w) => w.includes('/r-one/')));
    assert.deepEqual([ev('clean', 'nope').code, ev('clean', 'nope').lines], [1, ['No run nope under .factory/evals.']]);
    write(dir, 'evals/runs/junk.json', '{');
    ev('render');
    assert.ok(readFileSync(join(dir, 'evals', 'RESULTS.md'), 'utf8').endsWith('Skipped 1 unreadable run file(s).\n'));
    for (const args of [['frobnicate'], [], ['compare', 'r-one']]) assert.deepEqual([ev(...args).code, ev(...args).lines], [1, ['Usage: node evals/eval.mts check|start|record|finish|render|compare|clean|models ...']]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('eval runner: the other start, record and finish branches (#158 AC26 to AC31)', () => {
  const { dir } = makeRepo({ bad: true });
  const ev = runner(dir);
  const edit = (run: string, change: (r: Record<string, unknown>) => void) => { const r = runJson(dir, run); change(r); writeFileSync(join(dir, '.factory', 'evals', run, 'run.json'), JSON.stringify(r)); };
  try {
    const bad = ev('start', 'r-bad', '--cases', 'grill-bad');
    assert.deepEqual([bad.code, bad.lines[0]?.startsWith('grill-bad: base-missing: '), existsSync(join(dir, '.factory', 'evals', 'r-bad'))], [1, true, false]);
    assert.equal(ev('start', 'r-two', '--cases', 'grill-tiny,grill-tiny').lines.filter((l) => l.startsWith('NEXT:')).length, 1);
    const order = ev('start', 'r-ord', '--cases', 'qa-tiny,grill-tiny').lines;
    assert.ok(order[0]?.includes(' record r-ord grill-tiny.1 ') && order[1]?.includes(' record r-ord qa-tiny.1 '));

    write(dir, join('.factory', 'evals', 'r-two', 'grill-tiny.1', 'score.json'), '{"status":"scored"}');
    edit('r-two', (r) => { const a = list(r.attempts)[0]; assert.ok(isPlain(a)); a.prepared = false; a.reason = 'worktree: gone'; });
    assert.deepEqual(ev('record', 'r-two', 'grill-tiny.1').lines, ['Attempt grill-tiny.1 was not prepared: worktree: gone']);
    ev('finish', 'r-two');
    assert.equal(dig(list(plain(readFileSync(join(dir, 'evals', 'runs', 'r-two.json'), 'utf8')).attempts)[0], 'status'), 'unprepared');
    write(dir, join('.factory', 'evals', 'r-ord', 'grill-tiny.1', 'score.json'), '{');
    assert.ok(ev('finish', 'r-ord').lines.includes('Warning: grill-tiny.1/score.json cannot be read; the attempt counts as not run.'));
    assert.equal(dig(list(plain(readFileSync(join(dir, 'evals', 'runs', 'r-ord.json'), 'utf8')).attempts)[0], 'status'), 'not-run');

    write(dir, 'notes.txt', 'x');
    ev('start', 'r-dirty', '--cases', 'grill-tiny');
    rmSync(join(dir, 'notes.txt'));
    write(dir, 'evals/runs/x.json', '{}');
    ev('start', 'r-tidy', '--cases', 'grill-tiny');
    assert.deepEqual([runJson(dir, 'r-dirty').dirty, runJson(dir, 'r-tidy').dirty], [true, false]);
    appendFileSync(join(dir, 'factory', 'memory', 'lessons.json'), ' ');
    assert.ok(ev('finish', 'r-dirty').lines.includes('Warning: factory/memory changed during the run; an agent may have recorded a lesson or a note. Check git status before you commit.'));
    write(dir, 'factory/memory/lessons.json', LESSONS);

    mkdirSync(join(dir, '.factory', 'evals', 'r-crash'));
    assert.deepEqual(ev('start', 'r-crash', '--cases', 'grill-tiny').lines, ['Run r-crash already exists; to discard it, run node evals/eval.mts clean r-crash.']);
    assert.equal(ev('clean', 'r-crash').code, 0);
    assert.equal(ev('start', 'r-crash', '--cases', 'grill-tiny').code, 0);

    const reason = 'overlay: ENOENT: no such file or directory, copyfile <path> -> <path>';
    renameSync(join(dir, 'factory', 'REVIEW_CONTRACT.md'), join(dir, 'contract.md'));
    assert.deepEqual([ev('start', 'r-gone', '--cases', 'qa-tiny').lines, dig(list(runJson(dir, 'r-gone').attempts)[0], 'reason')], [[`UNPREPARED: qa-tiny.1: ${reason}`], reason]);
    renameSync(join(dir, 'contract.md'), join(dir, 'factory', 'REVIEW_CONTRACT.md'));
    ev('start', 'r-keep', '--cases', 'grill-tiny,qa-tiny');
    assert.equal(ev('finish', 'r-keep', '--keep').code, 0);
    for (const a of ['grill-tiny.1', 'qa-tiny.1']) assert.ok(worktrees(dir).some((w) => w.endsWith(`r-keep/${a}/worktree`)), a);

    appendFileSync(join(dir, 'evals', 'cases', 'grill-tiny', 'inputs', 'spec.md'), 'x');
    assert.deepEqual(ev('record', 'r-tidy', 'grill-tiny.1').lines, ['Case grill-tiny changed since run r-tidy started; start a new run.']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('eval runner: check reports each problem with a case (#158 AC25)', () => {
  const { dir, B, X } = makeRepo();
  const ev = runner(dir);
  const files = (id: string) => Object.fromEntries(readdirSync(join(dir, 'evals', 'cases', id), { recursive: true, encoding: 'utf8' })
    .filter((p) => p.endsWith('.md') || p.endsWith('.json') || p.endsWith('.patch')).map((p) => [p.replace(/\\/g, '/'), readFileSync(join(dir, 'evals', 'cases', id, p), 'utf8')]));
  try {
    git(dir, 'checkout', '-q', 'side');
    write(dir, 'factory/REVIEW_CONTRACT.md', 'changed\n');
    git(dir, 'commit', '-q', '-am', 'Y');
    const Y = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'checkout', '-q', 'main');
    writeCase(dir, 'grill-late', files('grill-tiny'));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'D');
    const D = git(dir, 'rev-parse', 'HEAD');
    const grill = files('grill-tiny');
    const qa = files('qa-tiny');
    writeCase(dir, 'grill-late', grill, (c) => { c.base = D; });
    writeCase(dir, 'grill-zero', grill, (c) => { c.base = '0'.repeat(40); });
    writeCase(dir, 'grill-side', grill, (c) => { c.base = X; });
    writeCase(dir, 'grill-ff', grill);
    writeFileSync(join(dir, 'evals', 'cases', 'grill-ff', 'inputs', 'spec.md'), Buffer.from([0xff]));
    writeCase(dir, 'qa-junk', { ...qa, 'change.patch': 'not a patch\n' });
    writeCase(dir, 'qa-tree', qa, (c) => { c.tree = git(dir, 'rev-parse', `${B}^{tree}`); });
    writeCase(dir, 'qa-over', { ...qa, 'change.patch': `${git(dir, 'diff', '--binary', B, Y)}\n` }, (c) => { c.tree = git(dir, 'rev-parse', `${Y}^{tree}`); });
    const rows: [string, string][] = [['grill-zero', 'base-missing'], ['grill-side', 'base-not-ancestor'], ['grill-late', 'case-at-base'], ['grill-ff', 'unreadable-file'],
      ['qa-junk', 'patch-does-not-apply'], ['qa-tree', 'tree-differs'], ['qa-over', 'patch-touches-overlay']];
    for (const [id, rule] of rows) {
      const r = ev('check', id);
      assert.deepEqual([r.code, r.lines.map((l) => l.split(': ').slice(0, 2).join(': '))], [1, [`${id}: ${rule}`]], id);
    }
    write(dir, 'evals/cases/README.md', 'x');
    assert.ok(ev('check').lines.includes('README.md: not-a-case: evals/cases/README.md is not a folder.'));
    const shallow = join(dir, '.factory', 'shallow');
    git(dir, 'clone', '-q', '--depth', '1', pathToFileURL(dir).href, shallow);
    const s = runner(shallow)('check');
    assert.deepEqual([s.code, s.lines], [0, ['Git checks skipped: the clone is shallow.', '3 case(s) checked, no problems.']]);
    renameSync(join(dir, 'evals', 'cases'), join(dir, 'evals', 'gone'));
    assert.deepEqual([ev('check').code, ev('check').lines], [1, ['evals/cases cannot be read.']]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the committed eval cases pass check, and RESULTS.md and every run file match their renderer (#158 AC33)', () => {
  const r = spawnSync(process.execPath, [join(here, 'evals', 'eval.mts'), 'check'], { cwd: here, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
  const count = readdirSync(join(here, 'evals', 'cases'), { withFileTypes: true }).filter((e) => e.isDirectory()).length;
  const out = r.stdout.split(/\r?\n/);
  assert.ok([`${count} case(s) checked, no problems.`, 'Git checks skipped: the clone is shallow.'].some((l) => out.includes(l)), r.stdout);
  const names = existsSync(join(here, 'evals', 'runs')) ? readdirSync(join(here, 'evals', 'runs')).filter((n) => n.endsWith('.json')).sort() : [];
  const runs = names
    .map((n): unknown => JSON.parse(readFileSync(join(here, 'evals', 'runs', n), 'utf8')));
  for (const run of runs) assert.deepEqual(dig(run, 'totals'), summarizeEvalRun({ cases: dig(run, 'cases'), attempts: dig(run, 'attempts') }), `${dig(run, 'run')}`);
  assert.equal(readFileSync(join(here, 'evals', 'RESULTS.md'), 'utf8').replace(/\r\n/g, '\n'), renderEvalResults(runs));
});

test('the models report on this repository lists every slot and supports every configured model (#159 AC13)', () => {
  const r = spawnSync(process.execPath, [join(here, 'evals', 'eval.mts'), 'models'], { cwd: here, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
  const lines = r.stdout.split(/\r?\n/);
  assert.equal(lines[0], '## Model evidence');
  const rows = lines.slice(lines.indexOf('|---|---|---|---|') + 1).filter((l) => l.startsWith('| '));
  assert.equal(rows.length, 10);
  assert.ok(rows.some((l) => l.startsWith('| grill | ')));
  assert.ok(rows.every((l) => l.split(' | ')[2] !== 'unsupported'), r.stdout);
  assert.ok(lines.includes('Agents on no slot: factory-journeys, factory-planner, factory-scout.'), r.stdout);
});

test('eval runner: models reads the config, the run files, the agents and the cases, and writes nothing (#159 AC12, AC13)', () => {
  const { dir } = makeRepo();
  const config = join(dir, 'factory', 'factory.config.json');
  const models = (...extra: string[]) => {
    const r = spawnSync(process.execPath, [join(dir, 'evals', 'eval.mts'), 'models', ...extra], { cwd: dir, encoding: 'utf8' });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, lines: r.stdout.split(/\r?\n/).filter(Boolean) };
  };
  const row = (r: { lines: string[] }, slot: string) => r.lines.find((l) => l.startsWith(`| ${slot} | `));
  const status = (r: { lines: string[] }, slot: string) => row(r, slot)?.split(' | ')[2];
  const setEvidence = (evidence: unknown) => writeFileSync(config, JSON.stringify({ ...plain(readFileSync(config, 'utf8')), modelEvidence: evidence }, null, 2));
  const UNSUPPORTED = 'Model evidence does not support the configured models.';
  const UNTRIED = '| grill | opus | untried | no trial; eval cases for factory-grill |';
  const REVIEWERS = ['reviewer.low', 'reviewer.medium', 'reviewer.high'];
  try {
    setEvidence({ grill: { 'factory-grill': { baseline: 'trial-opus', candidate: 'trial-sonnet' } } });
    let r = models();
    assert.deepEqual([r.code, row(r, 'grill'), r.lines.at(-1)], [1, '| grill | opus | unsupported | factory-grill: trial-opus to trial-sonnet, not comparable: the baseline run is not readable; the candidate run is not readable |', UNSUPPORTED]);
    write(dir, 'evals/runs/trial-opus.json', JSON.stringify(fx.TRIAL_BASE));
    write(dir, 'evals/runs/trial-sonnet.json', '{');
    r = models();
    assert.deepEqual([r.code, row(r, 'grill')], [1, '| grill | opus | unsupported | factory-grill: trial-opus to trial-sonnet, not comparable: the candidate run is not readable |']);
    write(dir, 'evals/runs/trial-sonnet.json', JSON.stringify(fx.TRIAL_CAND));
    r = models();
    assert.deepEqual([r.code, status(r, 'grill'), r.lines.includes('Agents on no slot: none.')], [0, 'backed', true], r.stdout);
    setEvidence({ grill: null });
    r = models();
    assert.deepEqual([r.code, r.lines.includes('Problems in modelEvidence:'), r.lines.includes('- modelEvidence.grill must be an object'), row(r, 'grill'), r.lines.at(-1), r.stderr],
      [1, true, true, UNTRIED, UNSUPPORTED, '']);
    setEvidence({});
    rmSync(join(dir, '.claude', 'agents'), { recursive: true, force: true });
    r = models();
    assert.deepEqual([r.code, r.lines.includes('Agents on no slot: none.'), REVIEWERS.map((slot) => status(r, slot))], [0, true, ['no-eval', 'no-eval', 'no-eval']]);
    for (const text of ['{', '[]']) {
      writeFileSync(config, text);
      r = models();
      assert.deepEqual([r.code, row(r, 'grill')], [0, UNTRIED], text);
    }
    write(dir, 'evals/cases/grill-zzz/case.json', '{');
    r = models();
    assert.deepEqual([r.code, r.stderr, row(r, 'grill')], [0, '', UNTRIED]);
    const extra = models('extra');
    assert.deepEqual([extra.code, extra.stdout], [r.code, r.stdout]);
    rmSync(join(dir, 'evals', 'cases'), { recursive: true, force: true });
    r = models();
    const rows = r.lines.slice(r.lines.indexOf('|---|---|---|---|') + 1).filter((l) => l.startsWith('| '));
    assert.deepEqual([r.code, rows.length, rows.every((l) => l.split(' | ')[2] === 'no-eval')], [0, 10, true], r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
