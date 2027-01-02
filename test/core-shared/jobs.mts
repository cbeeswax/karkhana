// Shared fixtures for the core tests: jobs and their history: usage, resuming, tickets and splits, stalls, sloppy rates, recurring bugs and reviewer yield (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideTicketIntake,
  renderBrief,
  sloppyRates,
} from '../../factory/lib/core.mts';
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Classification, IntakeFallback, TrackerChildSkip } from '../../factory/lib/core/plan.mts';
import type { Rates } from '../../factory/lib/core/pricing.mts';
import type { Recurrence } from '../../factory/lib/core/recurrence.mts';
import type { ResumeDecision, ResumeFallback, SloppyEntry, SloppyRate, SloppyRates } from '../../factory/lib/core/spend/index.mts';
import type { SplitStatus, SplitTicket, TicketState } from '../../factory/lib/core/tickets.mts';
import type { Job } from '../../factory/lib/core/types.mts';
import { briefJob, briefLesson } from './briefs.mts';

export const RATES: Rates = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 };
export const split = (o: Record<string, unknown>): Record<string, unknown> => ({ source: 'transcript', stage: 'build', model: 'claude-opus-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, ...o });

// ---------------------------------------------------------------- resuming a run, and the cost of each pass

export const T = (min: number): string => new Date(Date.UTC(2026, 11, 1, 10, 0) + min * 60000).toISOString();
export const fallback = (reason: ResumeFallback): ResumeDecision => ({ resume: false, reason });

// ---------------------------------------------------------------- pre-scoped tickets (a local split's child may skip intake)

export const CLS: Classification = { type: 'feature', risk: 'medium', pain: 'low', surfaces: ['logic', 'api'] };
export const TKT: SplitTicket & { body: string; classification: Classification } = { key: 'api', title: 'Billing API', body: 'Build this piece; it is done when its acceptance checks pass.', dependsOn: [], classification: CLS };
export const ALLOWED_SURFACES = 'ui, api, data, pii, auth, infra, deps, perf, docs, logic, shared-state';
export const CLS_MSG: { notObject: string; unknownKeys: (names: string) => string; missing: (key: string) => string; type: string; risk: string; pain: string; notList: string; unknownSurfaces: (names: string) => string; twice: (s: string) => string } = {
  notObject: '"classification" must be an object with type, risk, pain and surfaces, or be left out.',
  unknownKeys: (names) => `"classification" has unknown key(s): ${names}. It takes only type, risk, pain and surfaces.`,
  missing: (key) => `"classification" is missing "${key}".`,
  type: '"classification.type" must be one of: feature, bug, refactor, docs, chore, spike.',
  risk: '"classification.risk" must be one of: low, medium, high.',
  pain: '"classification.pain" must be one of: low, high.',
  notList: `"classification.surfaces" must be a list (empty if none) drawn from: ${ALLOWED_SURFACES}.`,
  unknownSurfaces: (names) => `"classification.surfaces" has unknown surface(s): ${names}. Allowed: ${ALLOWED_SURFACES}.`,
  twice: (s) => `"classification.surfaces" lists "${s}" more than once.`,
};
export const LONG_K = `"${'k'.repeat(39)}...`;
export const PLAN_FAILED: IntakeFallback = { skip: false, rule: 'plan-failed', problems: ['No plan could be made from this classification with the current config.'] };
export const NO_CLASSIFICATION: IntakeFallback = { skip: false, rule: 'no-classification' };
export const invalid = (...problems: string[]): IntakeFallback => ({ skip: false, rule: 'invalid-classification', problems });

// ---------------------------------------------------------------- tracker split children (#277)

export const RATED: Classification = { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] };
// The parent of the job tests: three filed children, ui not rated.
/** A tracker split's parent job: the children it filed by ticket key, and the classifications it recorded for them. */
export type SplitParent = Job & { id: string; title: string; issue: number; stage: string; children: { api: number; docs: number; ui: number }; childClassifications: { api: Classification; docs: Classification } };
export const PARENT: SplitParent = {
  id: '7-add-a', title: 'Add a', issue: 7, stage: 'split',
  children: { api: 101, docs: 102, ui: 103 },
  childClassifications: { api: RATED, docs: { type: 'feature', risk: 'medium', pain: 'high', surfaces: ['docs'] } },
};
/** What decideTrackerChildIntake returns when it skips intake for ticket `key` of `parent`. */
export function skipped(parent: Pick<Job, 'id' | 'title' | 'issue'>, key: string, rating: Classification, cfg: Config = DEFAULT_CONFIG): TrackerChildSkip {
  const d = decideTicketIntake({ classification: rating }, cfg);
  assert.ok(d.skip, `decideTicketIntake skips intake for ${JSON.stringify(rating)}`);
  return { skip: true, stage: d.stage, fields: d.fields, parent: { id: parent.id, title: parent.title, issue: parent.issue }, key, classification: rating };
}
export const without = (obj: object, name: string): Record<string, unknown> => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== name));

// ---------------------------------------------------------------- local splits

export const BILLING = 'L6-billing';
/** A ticket of a local split, as the split fixtures write it. */
export interface LocalTicket {
  key: string;
  title: string;
  body: string;
  dependsOn: string[];
}
export const ticket = (key: string, dependsOn: string[] = []): LocalTicket => ({ key, title: `Ticket ${key}`, body: 'b', dependsOn });
export const billing = (tickets: LocalTicket[] = [ticket('api'), ticket('ui', ['api']), ticket('docs'), ticket('export', ['ui', 'docs'])]): { id: string; stage: string; tickets: LocalTicket[] } => ({ id: BILLING, stage: 'split', tickets });
export const kid = (key: string, stage: string, extra: Job = {}): Job => ({ id: `L9-${key}`, parent: BILLING, ticket: key, stage, createdAt: '2026-01-01T00:00:00.000Z', ...extra });
export const byKey = (status: SplitStatus): Record<string, TicketState> => Object.fromEntries(status.tickets.map((t) => [t.key, t]));

// stalledJobs (#91). A job is built from [stage, minutes before NOW] pairs; its stage is its last entry's.
/** The last entry of a list that must not be empty. */
const lastOf = <T,>(list: readonly T[]): T => {
  const last = list.at(-1);
  assert.ok(last !== undefined, 'the list is not empty');
  return last;
};
export const STALL_NOW = Date.parse('2026-06-01T12:00:00Z');
export const MIN = 60_000;
export const entry = (stage: string, ago: number): { stage: string; at: string } => ({ stage, at: new Date(STALL_NOW - ago * MIN).toISOString() });
/** A [stage, minutes before STALL_NOW] pair of visitJob. */
export type Visit = readonly [stage: string, ago: number];
export const visitJob = (id: string, pairs: readonly Visit[], extra: Job = {}): Job => ({ id, stage: lastOf(pairs)[0], round: 1, history: pairs.map(([stage, ago]) => entry(stage, ago)), ...extra });
// A running job whose only entry is `stage`, 1000 min old: no closed visit, so the baseline is untouched.
export const probe = (stage: string = 'build'): Job => visitJob('probe', [[stage, 1000]]);

// The three numbers of each stage sloppyRates reports, and its byKind.
export const counts = (o: number = 0, v: number = 0, rate: number = 0): SloppyRate => ({ occurrences: o, visits: v, rate });
export const rated = (jobs: unknown): SloppyRates => {
  const r = sloppyRates(jobs);
  for (const s of Object.values(r.byStage)) for (const n of Object.values(s)) assert.ok(Number.isFinite(n), JSON.stringify(r));
  return r;
};
/** A job.sloppyWork entry as job.json holds it: a SloppyEntry whose kind may be one this factory does not know. */
export type StoredSloppy = Omit<SloppyEntry, 'kind'> & { kind: string };
export const stall = (more: Partial<StoredSloppy> = {}): StoredSloppy => ({ kind: 'gate-stall', stage: 'build', round: 1, at: 'T', ...more });
export const visits = (...stages: string[]): { stage: string; at: string }[] => stages.map((stage) => ({ stage, at: 'T' }));

// ---------------------------------------------------------------- recurring bugs (#112)

export const RECUR_AT = '2026-04-01T00:00:00.000Z';
export const RECUR_JOBS: Job[] = [
  { id: 'e1', title: 'Crash on save', type: 'bug', issue: 7, stage: 'merged', pr: { url: 'https://example.invalid/o/r/pull/40', number: 40 },
    changedPaths: ['src/save.js', 'factory/lib/core.mts'], createdAt: '2026-01-01T00:00:00.000Z',
    history: [{ stage: 'intake', at: '2026-01-01T00:00:00.000Z' }, { stage: 'merged', at: '2026-01-05T10:00:00.000Z' }] },
  { id: 'e2', title: 'Crash on save again', type: 'bug', issue: 9, sourceKey: 'sentry:42', stage: 'merged', pr: { url: 'https://example.invalid/o/r/pull/41', number: 41 },
    changedPaths: ['src/save.js'], createdAt: '2026-01-20T00:00:00.000Z', history: [{ stage: 'merged', at: '2026-02-01T10:00:00.000Z' }] },
  { id: 'e3', title: 'Save fix attempt', type: 'bug', issue: 9, sourceKey: null, stage: 'rejected', pr: null,
    createdAt: '2026-01-22T00:00:00.000Z', history: [{ stage: 'rejected', at: '2026-01-25T00:00:00.000Z' }] },
  { id: 'e4', title: 'Faster load', type: 'feature', issue: 12, sourceKey: null, stage: 'merged', pr: { url: 'https://example.invalid/o/r/pull/50', number: 50 },
    changedPaths: ['src/save.js', 'docs/a.md'], createdAt: '2026-02-20T00:00:00.000Z', history: [{ stage: 'merged', at: '2026-03-01T00:00:00.000Z' }] },
  { id: 'e5', title: 'Crash on save, in flight', type: 'bug', issue: 7, sourceKey: null, stage: 'build', pr: null,
    createdAt: '2026-03-10T00:00:00.000Z', history: [{ stage: 'build', at: '2026-03-11T00:00:00.000Z' }] },
  { id: 'new', title: 'Crash on save, third time', type: null, issue: 7, sourceKey: 'sentry:42', stage: 'intake', pr: null,
    createdAt: '2026-04-01T00:00:00.000Z', history: [{ stage: 'intake', at: '2026-04-01T00:00:00.000Z' }] },
];
export const RECUR_RECORD: Recurrence = {
  at: '2026-04-01T00:00:00.000Z', status: 'checked', count: 2, escalated: true,
  fixes: [
    { id: 'e1', title: 'Crash on save', type: 'bug', issue: 7, pr: 40, prUrl: 'https://example.invalid/o/r/pull/40', outcome: 'merged', at: '2026-01-05T10:00:00.000Z', link: ['issue'], paths: ['src/save.js', 'factory/lib/core.mts'] },
    { id: 'e2', title: 'Crash on save again', type: 'bug', issue: 9, pr: 41, prUrl: 'https://example.invalid/o/r/pull/41', outcome: 'merged', at: '2026-02-01T10:00:00.000Z', link: ['issue', 'source'], paths: ['src/save.js'] },
  ],
  attempts: [
    { id: 'e3', title: 'Save fix attempt', type: 'bug', issue: 9, pr: null, prUrl: null, outcome: 'rejected', at: '2026-01-25T00:00:00.000Z', link: ['issue'], paths: null },
  ],
  related: [
    { id: 'e4', title: 'Faster load', type: 'feature', issue: 12, pr: 50, prUrl: 'https://example.invalid/o/r/pull/50', outcome: 'merged', at: '2026-03-01T00:00:00.000Z', link: ['files'], paths: ['src/save.js'] },
  ],
};
export const RECUR_UNREADABLE: Recurrence = { at: RECUR_AT, status: 'unreadable', count: 0, escalated: false, fixes: [], attempts: [], related: [] };
export const RECUR_EMPTY: Recurrence = { at: RECUR_AT, status: 'checked', count: 0, escalated: false, fixes: [], attempts: [], related: [] };
export const RECUR_BUG: Classification = { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] };
export const recurThrowing = (base: object, key: string): Record<string, unknown> => Object.defineProperty({ ...base }, key, { get() { throw new Error(`no ${key}`); }, enumerable: true });
// The brief's section for a record, cut out between its heading and the lessons; '' when it has none.
export const recurSection = (recurrence: unknown, role: string | null = null): string => {
  const text = renderBrief({ ...briefJob, recurrence }, [briefLesson], DEFAULT_CONFIG, [], role, null, null, true, true);
  const from = text.indexOf('## Earlier fixes of this bug');
  return from < 0 ? '' : text.slice(from, text.indexOf('## Lessons from earlier jobs'));
};

// ---------------------------------------------------------------- reviewer yield (#485)

export const yHistory = (name: string, runs: number, fails: number): Job[] => Array.from({ length: runs }, (_, i) => ({ verdicts: { 1: { [name]: { verdict: i < fails ? 'fail' : 'pass' } } } }));
