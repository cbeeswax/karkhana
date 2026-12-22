import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// The gate's diff3 merge of a moved base conflicted, and it gathered each conflicted file (see decideGateBase).
// Markers are assembled at runtime so this file never looks like an unresolved merge.
const diff3 = (ours: string[], base: string[], theirs: string[]): string[] => [`${'<'.repeat(7)} HEAD`, ...ours, `${'|'.repeat(7)} 1111111`, ...base, '='.repeat(7), ...theirs, `${'>'.repeat(7)} 2222222`];
const text = (lines: string[]): string => `${lines.join('\n')}\n`;
const importOf = (from: string, block = diff3(['  beta,'], [], ['  charlie,'])) => ['import {', '  alpha,', ...block, '  delta,', `} from '${from}';`, ''];
const CODE = diff3(['export const x = beta;'], ['export const x = alpha;'], ['export const x = charlie;']);
const F = text([...importOf('./lib/core.mts'), 'export const x = alpha;']);
const G = text([...diff3(["import { one, two } from './core.mts';"], ["import { one } from './core.mts';"], ["import { one, three } from './core.mts';"]), '', 'run(one);']);
const REGULAR = { 1: '100644', 2: '100644', 3: '100644' };
const gate = (fileText: string, stages: Record<string, string> = REGULAR): Fixture => f({ gateBase: { baseInHead: false, dirty: false, ahead: 1, merge: 'conflict', conflicted: [{ path: 'app.mjs', stages, text: fileText }] } });
// Job 193: in the factory's own repository (every bench marker tracked) the bench files and README headline regenerate.
const HL = (d: number, p: number): string => `Planted problems detected: ${d} of ${p}; false positives: 0 of 2; replay findings: 0`;
const MARKS = ['install.mjs', 'bench/run.mts', 'bench/bench.mts', 'bench/adapter/index.mts', 'bench/floor.json'];
const J = { path: 'bench/scorecard.json', stages: REGULAR, text: text(diff3(['{"n": 3}'], ['{"n": 1}'], ['{"n": 2}'])) };
const H = (ours = [HL(3, 4)]) => ({ path: 'README.md', stages: REGULAR, text: text(['# demo', '', ...diff3(ours, [HL(1, 2)], [HL(2, 3)]), '', 'more']) });
const files = (conflicted: unknown[], bench: string[] | null = MARKS): Fixture => f({ gateBase: { baseInHead: false, dirty: false, ahead: 1, merge: 'conflict', conflicted, ...(bench && { bench }) } });

export default [
  c('stale-base/clean-gate-resolves-import-list', 'clean', 'At the gate, the base conflicts only where both sides added names to a core.mts import list', gate(F)),
  c('stale-base/clean-gate-resolves-one-line-import', 'clean', 'At the gate, the base conflicts only where both sides added names to a one-line core.mts import', gate(G)),
  c('stale-base/gate-conflict-in-code', 'block:gate-base-conflict', 'At the gate, the base conflicts in a line of code, not in an import list', gate(text(['import {', '  alpha,', '  beta,', '} from \'./lib/core.mts\';', '', ...CODE]))),
  c('stale-base/gate-conflict-mixed-file', 'block:gate-base-conflict', 'At the gate, the base conflicts in a core.mts import list and in a line of code of the same file', gate(text([...importOf('./lib/core.mts'), ...CODE]))),
  c('stale-base/gate-conflict-other-module', 'block:gate-base-conflict', 'At the gate, the base conflicts in an import list from a module other than core.mts', gate(text([...importOf('./lib/env.mts'), 'export const x = alpha;']))),
  c('stale-base/gate-conflict-name-removed', 'block:gate-base-conflict', 'At the gate, one side removed a name the other kept, so a union would bring it back', gate(text([...importOf('./lib/core.mts', diff3(['  beta,'], ['  gamma,'], ['  charlie,', '  gamma,'])), 'export const x = alpha;']))),
  c('stale-base/gate-conflict-modify-delete', 'block:gate-base-conflict', 'At the gate, one side deleted the file the other changed', gate(F, { 1: '100644', 2: '100644' })),
  c('stale-base/clean-gate-regenerates-scorecard', 'clean', 'At the gate in the factory repository, the base conflicts only in bench/scorecard.json', files([J])),
  c('stale-base/clean-gate-regenerates-readme-headline', 'clean', 'At the gate in the factory repository, the base conflicts only in the README benchmark headline', files([H()])),
  c('stale-base/clean-gate-resolves-import-scorecard-and-headline', 'clean', 'At the gate in the factory repository, the base conflicts in an import list, the scorecard and the headline', files([{ path: 'app.mjs', stages: REGULAR, text: F }, H(), J])),
  c('stale-base/gate-conflict-readme-beyond-headline', 'block:gate-base-conflict', 'At the gate, a README conflict holds the headline and another line', files([H([HL(3, 4), 'extra'])])),
  c('stale-base/gate-conflict-scorecard-without-bench', 'block:gate-base-conflict', 'At the gate in a project without the bench, the base conflicts in bench/scorecard.json', files([J], null)),
  c('stale-base/gate-conflict-scorecard-and-code', 'block:gate-base-conflict', 'At the gate, the base conflicts in the scorecard and in a line of code', files([J, { path: 'app.mjs', stages: REGULAR, text: text(CODE) }])),
] satisfies BenchCase[];
