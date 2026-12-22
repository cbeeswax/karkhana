// Shared fixtures for the core tests: the headless orchestrator: the next step as data (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  nextStep,
} from '../../factory/lib/core.mts';
import type { NextBatch, NextContext, NextFacts, NextSplit, NextStep } from '../../factory/lib/core/next/index.mts';
import type { Job } from '../../factory/lib/core/types.mts';
import { isPlain } from '../../factory/lib/core/values.mts';
import { untyped } from '../untyped.mts';

// ---------------------------------------------------------------- the headless orchestrator: the next step as data (#120)

export const NXA = '1'.repeat(40);
export const NXB = '2'.repeat(40);
// The same value back, as a JSON round trip gives it, with <A> and <B> swapped for NXA and NXB.
export const nxSwap = <T,>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll('<A>', NXA).replaceAll('<B>', NXB));
export const NXBASE = {"id":"L7-demo","title":"Demo","issue":null,"stage":"intake","round":2,"specRound":1,"worktree":"/w/L7-demo","reviewers":[{"name":"code","model":"sonnet"},{"name":"qa","model":"sonnet"},{"name":"security","model":"opus"}],"verdicts":{},"panels":{},"history":[{"stage":"intake","at":"2026-12-13T10:00:00.000Z"}],"usage":[],"learn":null,"mistakes":[],"sloppyWork":[],"waitingFor":null,"blockedReason":null} satisfies Job;
export const NXFACTS = (batch: NxBatch | null, localSplit: NextSplit | null): NextFacts => ({ config: DEFAULT_CONFIG, jobDir: '/j/L7-demo', now: Date.parse('2026-12-13T12:00:00.000Z'), batch, localSplit });
export const NXCTX: NextContext = { self: 'node factory/bin/job.mjs', jobsDir: '/j' };
/** The retro batch an NXCASES row gives nextStep: retroBatch's answer, with the cap it was measured against. */
export type NxBatch = NextBatch & { cap: number };
/**
 * One row of NXCASES: its name, the fields laid over NXBASE, the retro batch and the local split. The fields are
 * partial records, not a Job: NX12's hostCheck holds only the blockers nextStep reads.
 */
export type NxCase = [name: string, fields: Record<string, unknown>, batch: NxBatch | null, localSplit: NextSplit | null];
export const NXCASES: NxCase[] = nxSwap([
["NX1 intake",{},null,null],
["NX2 decompose",{"stage":"decompose"},null,null],
["NX3 design",{"stage":"design"},null,null],
["NX4 spec fresh",{"stage":"spec"},null,null],
["NX5 spec continue",{"stage":"spec","history":[{"stage":"spec","at":"2026-12-13T11:00:00.000Z"},{"stage":"grill","at":"2026-12-13T11:30:00.000Z"},{"stage":"spec","at":"2026-12-13T11:59:00.000Z"}],"usage":[{"source":"transcript","stage":"spec","slice":{"agent":"a1b2c3","session":"s9","lastAt":"2026-12-13T11:58:00.000Z","lastContext":52000}}]},null,null],
["NX6 build idle",{"stage":"build","history":[{"stage":"build","at":"2026-12-13T11:00:00.000Z"},{"stage":"gate","at":"2026-12-13T11:52:00.000Z"},{"stage":"build","at":"2026-12-13T11:55:00.000Z"}],"usage":[{"source":"transcript","stage":"build","slice":{"agent":"b4","session":"s9","lastAt":"2026-12-13T11:50:00.000Z","lastContext":52000}}]},null,null],
["NX7 grill",{"stage":"grill"},null,null],
["NX8 gate interrupted",{"stage":"gate"},null,null],
["NX9 gate head-moved",{"stage":"gate","reopened":{"round":2,"rule":"head-moved"}},null,null],
["NX10 review",{"stage":"review","verdicts":{"2":{"code":{"verdict":"pass"}}},"panels":{"2":{"reviewers":["code","qa","security"],"ranges":{"qa":{"rule":"delta","from":"<A>","to":"<B>"}}}}},null,null],
["NX11 approve",{"stage":"approve"},null,null],
["NX12 approve checks",{"stage":"approve","waitingFor":"checks","checksWait":{"by":"factory","since":"2026-12-13T11:40:00.000Z"},"hostCheck":{"blockers":["ci / test"]}},null,null],
["NX13 needs-human",{"stage":"needs-human","waitingFor":"plan","blockedReason":"Plan review: hard to reverse"},null,null],
["NX14 merged",{"stage":"merged"},null,null],
["NX15 merged retro waits",{"stage":"merged","learn":"pending","mistakes":[{"stage":"gate","what":"x"}]},{"ids":["L7-demo"],"pending":3,"size":10,"cap":15,"due":false},null],
["NX16 merged retro due one",{"stage":"merged","learn":"pending","mistakes":[{"stage":"gate","what":"x"}]},{"ids":["L7-demo"],"pending":1,"size":1,"cap":15,"due":true},null],
["NX17 merged retro due batch",{"stage":"merged","learn":"pending","mistakes":[{"stage":"gate","what":"x"}]},{"ids":["L5-a","L7-demo"],"pending":2,"size":2,"cap":15,"due":true},null],
["NX18 split tracking",{"stage":"split","tickets":[{"key":"api"},{"key":"ui"}]},null,{"open":true,"summary":"0 of 2 merged; waiting on L8-api (build); 1 not started"}],
["NX19 split settled retro",{"stage":"split","tickets":[{"key":"api"},{"key":"ui"}],"learn":"pending"},{"ids":["L7-demo"],"pending":3,"size":10,"cap":15,"due":false},{"open":false,"summary":"2 of 2 merged"}]
]);
/** The kinds of step nextStep gives (NextStep's `kind`). */
const STEP_KINDS: readonly unknown[] = ['agents', 'command', 'human', 'done'];
/** Is `x` a step as nextStep gives one? Told by its kind, which every step has. */
const isNextStep = (x: unknown): x is NextStep => isPlain(x) && STEP_KINDS.includes(x.kind);
export const NXPROMPT = 'Job L7-demo. Job dir: /j/L7-demo. Worktree: /w/L7-demo. Round: 2. Spec round: 1. Follow your agent instructions.';
/** nextStep for case `name` of NXCASES, with `change` merged over its fields. */
export const nxStep = (name: string, change: Record<string, unknown> = {}): NextStep => {
  const found = NXCASES.find((c) => c[0] === name);
  assert.ok(found, `NXCASES has a case named ${name}`);
  const [, fields, batch, local] = found;
  // Untyped: the fields are partial records (NX12's hostCheck holds only its blockers), which Job's type refuses.
  const step = untyped(nextStep, { ...NXBASE, ...fields, ...change }, NXFACTS(batch, local));
  assert.ok(isNextStep(step), `nextStep gives a step for ${name}`);
  return step;
};
export const NXHEAD: string[] = ['job', 'stage', 'round', 'specRound', 'jobDir', 'worktree', 'kind'];
export const RUN_LF = String.fromCharCode(10);
export const names = (rs: readonly { name: string }[]): string[] => rs.map((r) => r.name);
