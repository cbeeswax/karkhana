// Shared fixtures for the core tests: the lessons, jobs and roles the briefs are rendered from, and lesson promotion and archiving (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Lesson, Promotion } from '../../factory/lib/core/memory/index.mts';
import type { Job } from '../../factory/lib/core/types.mts';
import { cfg } from './base.mts';

// ---------------------------------------------------------------- product charter

/** A lesson as the brief fixtures write it: a stored Lesson without its jobs and createdAt, which renderBrief does not read. */
export type BriefLesson = Omit<Lesson, 'jobs' | 'createdAt'>;
export const briefLesson: BriefLesson = { id: 'L1', text: 'Read the base first.', agents: ['builder'], types: [], surfaces: [], seen: 2, updatedAt: '2026-01-01T00:00:00.000Z' };
export const briefJob = { title: 'Add export', type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'], plan: { stages: ['build', 'gate'], approach: 'Build it small.', skills: { builder: ['tdd'] } } } satisfies Job;
export const bareJob = { title: 'Add export', type: 'feature', surfaces: [] } satisfies Job;

// Role briefs (#11): each stage reads only its own skills and the lessons for it and for everyone.
export const roleLesson = (id: string, agents: string[], seen: number = 1): BriefLesson => ({ id, text: `Lesson ${id} text.`, agents, types: [], surfaces: [], seen, updatedAt: '2026-01-01T00:00:00.000Z' });
/** A stage that gets its own copy of the brief, as renderBrief's `role` names it. */
export type BriefRole = 'intake' | 'design' | 'spec' | 'grill' | 'builder' | 'reviewers';
export const ROLE_LABEL: Record<BriefRole, string> = { intake: 'Intake', design: 'Design', spec: 'Spec writer', grill: 'Spec check', builder: 'Builder', reviewers: 'Reviewers' };
export const between = (text: string, from: string, to: string): string => {
  const after = text.split(from)[1];
  assert.ok(after !== undefined, `the text has ${JSON.stringify(from)}`);
  return after.split(to)[0] ?? '';
};

// Recurring lessons wait for a check (#152): the promotion record, the ticket, the briefs and the grill's lesson table.
export const PROMO_NOW = '2026-05-05T00:00:00.000Z';
export const promoLesson = (over: Partial<Lesson> = {}): Lesson => ({ id: 'L7', text: 'Lesson L7 text.', agents: ['builder'], types: [], surfaces: [], jobs: ['j1'], seen: 3, createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-01-03T00:00:00.000Z', ...over });
export const DERIVED: Promotion = { state: 'waiting', kind: 'slop-rule', draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: '2026-01-03T00:00:00.000Z' };
export const withPromoteAfter = (n: number): Config => ({ ...cfg, memory: { ...cfg.memory, promoteAfter: n } });
export const unreadUnder = (label: string): string => `content the factory does not read under "${label}"`;
export const ZWSP = String.fromCharCode(0x200b);

// ---------------------------------------------------------------- archived lessons (#237)

export const RT0 = '2026-01-01T00:00:00.000Z';
export const RL = (extra: Partial<Lesson> = {}): Lesson => ({ id: 'L1', text: 'Retire me: a lesson about a step the spec writer gets wrong.', agents: ['spec'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: RT0, updatedAt: RT0, ...extra });
export const throwing = <T extends object>(object: T, key: PropertyKey): T => Object.defineProperty(object, key, { get() { throw new Error('x'); } });
