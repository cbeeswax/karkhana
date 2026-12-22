// Shared fixtures for the core tests: routing: the front page, rerouting, the fast lane, the return to design and acceptance tests (split from core-shared.mts, #580).
import {
  DEFAULT_CONFIG,
  decideReroute,
  planJob,
  surfacesFromPaths,
} from '../../factory/lib/core.mts';
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Classification, PlanInput } from '../../factory/lib/core/plan.mts';
import type { AddedSurface, FastLane, FastLaneRule, Reroute, RerouteAdded, Reviewer } from '../../factory/lib/core/routing/index.mts';
import type { Job } from '../../factory/lib/core/types.mts';
import { cfg } from './base.mts';

// ---------------------------------------------------------------- front page (#224)

export const FP: Classification = { type: 'docs', risk: 'low', pain: 'low', surfaces: ['docs'] };
 // job 207's classification: the fast lane
export const fpOf = (input: PlanInput, c: Config = DEFAULT_CONFIG): [specCheck: boolean, frontPage: string[]] => { const p = planJob(input, c); return [p.specCheck, p.frontPage]; };

// The lines after the one `## Inputs` heading, up to the next level-1 or level-2 heading. Fences are not read.
export function inputsSection(text: unknown, file: string): string {
  const lines = String(text).replaceAll('\r\n', '\n').split('\n');
  const headings = lines.flatMap((line, i) => (line === '## Inputs' ? [i] : []));
  if (headings.length !== 1 || headings[0] === undefined) throw new Error(`${file}: expected exactly one "## Inputs" line, found ${headings.length}`);
  const rest = lines.slice(headings[0] + 1);
  const end = rest.findIndex((line) => line.startsWith('# ') || line.startsWith('## '));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

export const surfaceNames = (files: unknown, c: unknown = cfg): string[] => surfacesFromPaths(files, c).map((s) => s.surface);

export const rerouteJob = (over: Job = {}): Job => ({
  type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'],
  reviewers: [{ name: 'code', model: 'sonnet' }, { name: 'qa', model: 'sonnet' }],
  plan: { stages: ['intake', 'design', 'spec', 'spec check', 'build', 'gate', 'review (code, qa)', 'approve'] }, ...over,
});
export const reroute = (files: unknown = ['package.json'], over: Job = {}, c: Config = cfg): Reroute => decideReroute({ job: rerouteJob(over), files }, c);
export const addedNames = (d: Reroute): string[] => d.added.reviewers.map((r) => r.name);

// ---------------------------------------------------------------- the fast lane (#276)

export const LANE: Classification = { type: 'chore', risk: 'low', pain: 'low', surfaces: ['docs'] };
export const LANE_JOB = {
  type: 'chore', risk: 'low', pain: 'low', surfaces: ['docs'],
  reviewers: [{ name: 'code', model: 'sonnet' }],
  plan: { stages: ['intake', 'spec', 'build', 'gate', 'review (code)', 'approve'] },
} satisfies Job;
export const out = (rule: Exclude<FastLaneRule, 'fast-lane' | 'path'>): FastLane => ({ lane: false, rule });
export const broken = (...paths: string[]): FastLane => ({ lane: false, rule: 'path', paths });

export const laneReroute = (files: unknown, over: Job = {}, c: Config = cfg): Reroute => decideReroute({ job: { ...LANE_JOB, ...over }, files }, c);

// ---------------------------------------------------------------- the return to design (#116)

export const MIGRATION = 'db/migrations/0042_add_index.sql';
export const redesignOf = (d: Reroute): RerouteAdded['redesign'] | null => (Object.hasOwn(d.added, 'redesign') ? d.added.redesign : null);
export const sonnet = (name: string): Reviewer => ({ name, model: 'sonnet' });
export const backFor = (...surfaces: AddedSurface[]): NonNullable<RerouteAdded['redesign']> => ({ rule: 'surprise-surface', surfaces });
export const DATA_BACK: NonNullable<RerouteAdded['redesign']> = backFor({ name: 'data', paths: [MIGRATION] });
export const FULL_STAGES: string[] = ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa, security, privacy)', 'approve'];

// ---------------------------------------------------------------- acceptance tests (#488)

export const AC_CFG: Config = { ...DEFAULT_CONFIG, regression: { cmd: 'node --test {files}', paths: null }, acceptance: { mode: 'flag', minRisk: 'high' } };
