#!/usr/bin/env node
// Runs the benchmark, writes bench/SCORECARD.md and bench/scorecard.json, and holds them to bench/floor.json.
//   node bench/run.mts [--check] [--verbose] [--advance-replay]
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, compareToFloor, mergeBase, readCommitted, renderFloor, replayHistory, runBench, staleProblems } from './bench.mts';

const flags = new Set(process.argv.slice(2));
const committed = readCommitted(ROOT);
function fail(...lines: string[]): never {
  for (const l of lines) console.log(l);
  process.exit(1);
}
if (committed.floor === null) fail('bench/floor.json is missing or does not hold a floor.');
let { floor } = committed;

if (flags.has('--advance-replay')) {
  const sha = mergeBase(ROOT);
  if (!sha) fail('Cannot advance the replay: no base branch resolves (tried the configured base, main, origin/main).');
  const replay = replayHistory({ root: ROOT, through: sha });
  if ('skipped' in replay) fail(`Cannot advance the replay: ${replay.skipped}. Nothing changed.`);
  console.log(`Replay advanced ${(floor.replayThrough ?? '').slice(0, 7)}..${sha.slice(0, 7)}: findings ${committed.replay?.findings ?? floor.replayFindingsMax} -> ${replay.findings}`);
  floor = { ...floor, replayThrough: sha, replayFindingsMax: replay.findings };
  writeFileSync(join(ROOT, 'bench', 'floor.json'), renderFloor(floor));
}

const run = await runBench({ root: ROOT, through: floor.replayThrough, committedReplay: committed.replay });
if (run.problems.length || !('scorecard' in run)) fail(...run.problems);
if (run.skipped) console.log(`Replay skipped: ${run.skipped}; keeping the committed replay numbers.`);
if (flags.has('--verbose')) {
  for (const e of run.evaluated) console.log(`${e.id}  ${e.score}  ${e.error || e.signals.map((s) => `${s.probe}:${s.outcome}:${s.rule}`).join(' ')}`);
}
const check = flags.has('--check');
if (!check) {
  console.log(run.markdown);
  writeFileSync(join(ROOT, 'bench', 'SCORECARD.md'), run.markdown);
  writeFileSync(join(ROOT, 'bench', 'scorecard.json'), run.json);
}
const problems = [...(check ? staleProblems(committed, run) : []), ...compareToFloor(run.scorecard, floor)];
if (problems.length) fail(...problems);
