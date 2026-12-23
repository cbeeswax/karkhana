// The job stage machine, checked in every order (#620, #530 part 4): the table of allowed moves in
// factory/lib/core/config/stage-moves.mts, walked by a plain exhaustive search from a new job's two starting points.
// The rules: a finished job never moves again; every stage can be reached; an unfinished job can always still merge or
// be rejected; and no path reaches merged without the build, the gate, the reviews and the approval. A broken table is
// caught by the same search.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  FEEDBACK_RESUME,
  STAGES,
  STAGE_MOVES,
  TERMINAL,
  stageMoveRefusal,
} from '../factory/lib/core.mts';
import type { StageMoves } from '../factory/lib/core/config/stage-moves.mts';

/** Where a job is: its stage and the stage it left last, as transition() keeps them. */
interface At {
  readonly stage: string;
  readonly prev: string | null;
}

const key = (at: At): string => `${at.stage}<${at.prev ?? ''}`;
/** A new job starts in intake, or waits for a person to approve the pick. */
const STARTS: readonly At[] = [{ stage: 'intake', prev: null }, { stage: 'needs-human', prev: 'intake' }];

/** Every place a job can be moved to from `at` under `table`, leaving out moves into a stage of `without`. */
function next(at: At, table: StageMoves, without: readonly string[]): At[] {
  return STAGES
    .filter((to) => !without.includes(to) && stageMoveRefusal(at.stage, to, at.prev, table) === null)
    .map((to) => ({ stage: to, prev: to === at.stage ? at.prev : at.stage }));
}

/** Every place reachable from `starts`, by key. */
function reach(starts: readonly At[], table: StageMoves = STAGE_MOVES, without: readonly string[] = []): Map<string, At> {
  const seen = new Map<string, At>();
  const queue = starts.filter((s) => !without.includes(s.stage));
  for (const s of queue) seen.set(key(s), s);
  for (let at = queue.shift(); at; at = queue.shift()) {
    for (const to of next(at, table, without)) {
      if (seen.has(key(to))) continue;
      seen.set(key(to), to);
      queue.push(to);
    }
  }
  return seen;
}

const stagesOf = (places: Map<string, At>): Set<string> => new Set([...places.values()].map((p) => p.stage));

/** The rules a table breaks, as sentences; none for a sound table. */
function broken(table: StageMoves): string[] {
  const problems: string[] = [];
  const all = reach(STARTS, table);
  for (const at of all.values()) {
    const out = next(at, table, []);
    if (TERMINAL.some((t) => t === at.stage) && out.length) problems.push(`a ${at.stage} job can move to ${out[0]?.stage}`);
    if (TERMINAL.some((t) => t === at.stage)) continue;
    const ahead = stagesOf(reach([at], table));
    if (!ahead.has('rejected')) problems.push(`a job in ${key(at)} cannot be rejected`);
    if (!ahead.has('merged')) problems.push(`a job in ${key(at)} can never merge`);
  }
  const reached = stagesOf(all);
  for (const stage of STAGES) if (!reached.has(stage)) problems.push(`${stage} cannot be reached`);
  for (const needed of ['build', 'gate', 'review', 'approve']) {
    if (stagesOf(reach(STARTS, table, [needed])).has('merged')) problems.push(`a job can merge without ${needed}`);
  }
  return [...new Set(problems)];
}

test('stage moves: the table names only stages, lists none twice, and has a row for every stage', () => {
  assert.deepEqual(Object.keys(STAGE_MOVES).sort(), [...STAGES].sort());
  for (const [from, moves] of Object.entries(STAGE_MOVES)) {
    for (const to of moves) assert.ok(STAGES.some((s) => s === to), `${from} lists ${to}, which is not a stage`);
    assert.equal(new Set(moves).size, moves.length, `${from} lists a stage twice`);
  }
  for (const stage of FEEDBACK_RESUME) assert.ok(STAGES.some((s) => s === stage));
});

test('stage moves: walked in every order, the table keeps every rule', () => {
  const all = reach(STARTS);
  assert.deepEqual(broken(STAGE_MOVES), []);
  // The search is not empty: every stage, and needs-human once for each stage a job can be stopped in.
  assert.equal(stagesOf(all).size, STAGES.length);
  assert.ok(all.size > STAGES.length, `only ${all.size} places walked`);
});

test('stage moves: merged follows approve, or a stop that was made in approve', () => {
  for (const from of STAGES) {
    for (const prev of [null, ...STAGES]) {
      const allowed = stageMoveRefusal(from, 'merged', prev) === null;
      assert.equal(allowed, from === 'approve' || (from === 'needs-human' && prev === 'approve'), `${from} (left ${prev}) to merged`);
    }
  }
});

test('stage moves: a stopped job resumes into the stage it left, a stage after it, or one feedback can name', () => {
  assert.equal(stageMoveRefusal('needs-human', 'review', 'review'), null);
  assert.equal(stageMoveRefusal('needs-human', 'approve', 'review'), null);
  assert.equal(stageMoveRefusal('needs-human', 'build', null), null);
  assert.equal(stageMoveRefusal('needs-human', 'needs-human', null), null);
  assert.equal(stageMoveRefusal('needs-human', 'rejected', 'grill'), null);
  for (const prev of ['merged', 'rejected', 'split', 'needs-human', 'no-such-stage', null]) {
    assert.notEqual(stageMoveRefusal('needs-human', 'merged', prev), null, `left ${prev}`);
    assert.notEqual(stageMoveRefusal('needs-human', 'review', prev), null, `left ${prev}`);
  }
});

test('stage moves: a refusal names both stages and what the job could move to; an unknown stage can only stop or be rejected', () => {
  assert.equal(stageMoveRefusal('merged', 'build', null), 'A job cannot move from "merged" to "build": a merged job is finished.');
  assert.equal(stageMoveRefusal('build', 'review', null), 'A job cannot move from "build" to "review". From "build" it can move to: gate, needs-human, rejected.');
  assert.equal(
    stageMoveRefusal('needs-human', 'merged', 'spec'),
    'A job cannot move from "needs-human" to "merged". Stopped in "spec", it can move to: needs-human, rejected, intake, design, spec, acceptance, build, grill.',
  );
  assert.equal(stageMoveRefusal('build', 'shipping', null), 'A job cannot move from "build" to "shipping". From "build" it can move to: gate, needs-human, rejected.');
  assert.equal(stageMoveRefusal('limbo', 'rejected', null), null);
  assert.equal(stageMoveRefusal('limbo', 'needs-human', null), null);
  assert.notEqual(stageMoveRefusal('limbo', 'build', null), null);
});

test('stage moves: every move seen in the histories of 173 real jobs is allowed', () => {
  const seen = [
    'approve>approve', 'approve>build', 'approve>merged', 'approve>needs-human', 'build>gate', 'decompose>rejected', 'decompose>split',
    'design>rejected', 'design>spec', 'gate>build', 'gate>review', 'grill>build', 'grill>needs-human', 'grill>rejected', 'grill>spec',
    'intake>decompose', 'intake>design', 'intake>needs-human', 'intake>rejected', 'intake>spec', 'review>approve', 'review>build',
    'spec>build', 'spec>grill', 'spec>needs-human', 'spec>rejected',
  ];
  for (const move of seen) {
    const [from = '', to = ''] = move.split('>');
    assert.equal(stageMoveRefusal(from, to, null), null, move);
  }
  const resumed = ['approve>approve', 'approve>build', 'approve>merged', 'grill>spec', 'grill>build', 'intake>intake', 'spec>build', 'review>build', 'gate>build', 'build>build', 'approve>rejected', 'approve>needs-human'];
  for (const move of resumed) {
    const [prev = '', to = ''] = move.split('>');
    assert.equal(stageMoveRefusal('needs-human', to, prev), null, `needs-human (left ${prev}) to ${to}`);
  }
});

test('stage moves: a broken table is caught by the same search', () => {
  const withMove = (from: string, to: string): StageMoves => ({ ...STAGE_MOVES, [from]: [...(Object.entries(STAGE_MOVES).find(([k]) => k === from)?.[1] ?? []), to] });
  const withoutMove = (from: string, to: string): StageMoves => ({ ...STAGE_MOVES, [from]: (Object.entries(STAGE_MOVES).find(([k]) => k === from)?.[1] ?? []).filter((s) => s !== to) });
  const cases: [string, StageMoves, RegExp][] = [
    ['the build skips the gate', withMove('build', 'review'), /a job can merge without gate/],
    ['the gate skips the reviews', withMove('gate', 'approve'), /a job can merge without review/],
    ['the reviews merge by themselves', withMove('review', 'merged'), /a job can merge without approve/],
    ['the spec merges', withMove('spec', 'merged'), /a job can merge without build/],
    ['the gate leads nowhere', withoutMove('gate', 'review'), /review cannot be reached/],
    ['approve cannot merge', withoutMove('approve', 'merged'), /can never merge/],
  ];
  for (const [name, table, expected] of cases) assert.match(broken(table).join('\n'), expected, name);
  // A finished stage is closed by the rule itself, whatever its row says.
  assert.notEqual(stageMoveRefusal('merged', 'build', null, withMove('merged', 'build')), null);
  assert.deepEqual(broken(withMove('split', 'rejected')), []);
});

test('stage moves: every stage a job command names in transition() is a stage of the table', () => {
  const dir = new URL('../factory/cli/job/', import.meta.url);
  const named: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.mts'))) {
    for (const m of readFileSync(new URL(file, dir), 'utf8').matchAll(/\btransition\(job, '([^']+)'/g)) if (m[1] !== undefined) named.push(m[1]);
  }
  assert.ok(named.length >= 15, `only ${named.length} literal stages found`);
  for (const stage of named) assert.ok(STAGES.some((s) => s === stage), `${stage} is not a stage`);
});
