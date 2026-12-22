// Part of the job program (factory/cli/job.mts): spec rounds: the earlier spec check items, the round 2+ scope, and settling a round (#582).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AUTO_ANSWER_NOTE,
  countedSpecRounds,
  decideSpecScope,
  earlierGrillItems,
  waivedNote,
} from '../../lib/core.mts';
import {
  jobDir,
  jobFiles,
  writeJobFile,
} from '../../lib/env.mts';
import { cfg } from './session.mts';
import { jobText } from './jobs.mts';
import { transition } from './transition.mts';
import type { EarlierGrillItems, SpecScope } from '../../lib/core/grill/index.mts';
import type { JobRecord } from './jobs.mts';

/**
 * The earlier spec check items every rendered brief lists: grill-<r>.md of each round that still counts, read here
 * (null when it cannot be read: missing, a directory, no permission) and parsed by earlierGrillItems. Never throws.
 */
export function earlierFor(job: JobRecord): EarlierGrillItems {
  const texts: Record<number, string | null> = {};
  for (const round of countedSpecRounds(job)) {
    try {
      texts[round] = readFileSync(join(jobDir(job.id), `grill-${round}.md`), 'utf8');
    } catch {
      texts[round] = null;
    }
  }
  return earlierGrillItems(job, texts);
}

/** Appends to job.settledSpecRounds that spec round job.specRound's spec check was settled `how` ('accepted' or 'answered'). */
export function settleSpecRound(job: JobRecord, how: string): void {
  const earlier = Array.isArray(job.settledSpecRounds) ? job.settledSpecRounds : [];
  job.settledSpecRounds = [...earlier, { round: job.specRound, how, at: new Date().toISOString() }];
}

/**
 * The round 2+ spec check's scope for the brief: the spec and the design now and as the previous round checked them,
 * read here and decided by decideSpecScope. Null outside stage grill or before spec round 2. Never throws.
 */
export function scopeFor(job: JobRecord): SpecScope | null {
  if (job.stage !== 'grill' || !(job.specRound >= 2)) return null;
  const since = job.specRound - 1;
  return decideSpecScope({
    job, previous: jobText(job, `spec-${since}.md`), current: jobText(job, 'spec.md'),
    designBefore: jobText(job, `design-${since}.md`), designNow: jobText(job, 'design.md'),
  }, cfg);
}

/**
 * The spec check's recommended answers are accepted, by a human (`by` is 'human') or by the factory
 * itself ('factory'): the spec writer gets them as feedback-<n>.md, with the protected-path reasons the factory
 * `waived` listed for the spec's decisions table. Returns n.
 */
export function acceptRecommendations(job: JobRecord, by: string, waived?: readonly string[] | null): number {
  const n = jobFiles(job.id).filter((f) => f.startsWith('feedback-')).length + 1;
  const grill = 'grill-' + job.specRound + '.md';
  writeJobFile(job, 'feedback-' + n + '.md', by === 'human'
    ? '# Human feedback ' + n + '\n\nThe human accepted every recommended answer in ' + grill + '. Write them into the spec as decisions.'
    : '# Factory feedback ' + n + '\n\nThe factory accepted every recommended answer in ' + grill + ', because no item needed a human. Write them into the spec as decisions.'
      + waivedNote(waived, grill, 'feedback-' + n + '.md').feedback);
  settleSpecRound(job, 'accepted');
  job.specRound += 1;
  // A person who accepts the answers has seen the loop, so the stall brake starts over; the factory's own answer never clears it.
  if (by === 'human') job.specSignatures = [];
  job.blockedReason = null;
  job.waitingFor = null;
  transition(job, 'spec', by === 'human' ? 'human accepted the recommended answers' : AUTO_ANSWER_NOTE);
  return n;
}
