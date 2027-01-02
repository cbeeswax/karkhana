// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: what the trace entry on a job's
// ticket (#726) keeps out of the ticket: a secret, a home folder, a mention or ticket link, and text past its cap.
import type { Job } from '../../factory/lib/core/types.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  traceEntry,
  traceEvent,
} from '../../factory/lib/core.mts';

const HOME = /(?:[A-Za-z]:)?[\\/]+(?:Users|home)[\\/]+[^\\/\s"'`<>|]+/i;

/**
 * The signals for a fixture's `traceEntry`: the entry traceEntry writes for a job whose history ends in `from` then
 * `to` (with `note`) and whose fields `job` gives, compared with the free text it was given (the note, the blocked
 * reason and the approval reason). One count each: `trace-secret-withheld` when the secrets scan made it drop its free
 * text, `trace-home-blanked` when the given text names a home folder and the entry does not, `trace-mention-quoted`
 * and `trace-ticket-quoted` when a mention or `#<n>` of the given text stands only inside a code span, and `trace-cut`
 * when the entry says it cut a text.
 * Requires: fixture is a bench fixture.
 * Ensures: [] for a fixture without `traceEntry`, and for an entry that changed nothing it was given; never changes the fixture.
 */
export function traceEntrySignals(fixture: Fixture): Signal[] {
  const t = fixture.traceEntry;
  if (!t) return [];
  const job: Job = { id: 'bench-1', issue: 1, round: 1, specRound: 1, ...t.job, history: [{ stage: 'intake' }, { stage: t.from }, { stage: t.to, ...(t.note ? { note: t.note } : {}) }], traced: 2 };
  const event = traceEvent(job);
  if (event.kind !== 'event') return [];
  const entry = traceEntry(job, event, { files: t.files ?? [], lessons: [], roots: t.roots ?? [], planReviewAhead: false });
  const given = [t.note, job.blockedReason, job.approval?.reason].filter((s): s is string => typeof s === 'string').join('\n');
  const rules: string[] = [];
  if (entry.withheld) rules.push('trace-secret-withheld');
  if (HOME.test(given) && !HOME.test(entry.text)) rules.push('trace-home-blanked');
  const bare = (re: RegExp): boolean => entry.text.split('`').filter((_, i) => i % 2 === 0).some((part) => re.test(part));
  if (!entry.withheld && /@[A-Za-z0-9_-]+/.test(given) && !bare(/@[A-Za-z0-9_-]+/)) rules.push('trace-mention-quoted');
  if (!entry.withheld && /#\d+/.test(given) && !bare(/(?<!ticket )#\d+/)) rules.push('trace-ticket-quoted');
  if (entry.text.includes('(cut)')) rules.push('trace-cut');
  return rules.map((rule): Signal => ({ probe: 'trace', outcome: 'count', rule }));
}
