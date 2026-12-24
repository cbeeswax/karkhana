// Part of the job program (factory/cli/job.mts): the tracker tickets of flaky checks a gate found (#658). Which
// tickets to file and every line said about them is decided in factory/lib/core/gate/flaky-ticket.mts; this asks the
// tracker and says each answer. Filing is a side effect of the gate: it never changes the gate's result, and a failure
// is one line of output, never a failed command.
import {
  decideFlakyTickets,
  decideTicketCreated,
  decideTicketSearch,
  flakyTicketFailed,
  flakyTicketFiled,
  flakyTicketFound,
  ticketRef,
} from '../../lib/core.mts';
import { attempt } from '../../lib/hosts.mts';
import { cfg, say, tracker } from './session.mts';
import { firstLine, hostText } from './host-text.mts';
import type { FlakyTicket } from '../../lib/core/gate/index.mts';
import type { JobRecord } from './jobs.mts';

/** Files `ticket` unless one holding its Factory-Source line is open; says which. Throws when the tracker fails. */
function fileOne(job: JobRecord, ticket: FlakyTicket, labels: readonly string[]): string {
  const search = decideTicketSearch(attempt(() => tracker.findBySource(ticket.key, 'open')));
  if (search.kind === 'throw') throw new Error(search.message);
  if (search.kind === 'found') return flakyTicketFound(ticket, ticketRef(search.issue));
  for (const l of labels) tracker.ensureLabel(l);
  const made = decideTicketCreated(attempt(() => tracker.create({ title: hostText(job, ticket.title), labels: [...labels], body: hostText(job, ticket.body) })));
  if (made.kind === 'throw') throw new Error(made.message);
  return flakyTicketFiled(ticket, ticketRef(made.issue));
}

/**
 * Files one tracker ticket for each flaky check of the gate record `record` that the job's earlier gate records
 * (`earlier`) did not already name on the same commit, unless an open ticket holds its key. Silent when there is none
 * or the tracker is off (the gate file says so). Never throws: each failure is one line.
 */
export function fileFlakyTickets(job: JobRecord, record: unknown, earlier: unknown): void {
  // decideFlakyTickets never throws.
  const plan = decideFlakyTickets({ record, earlier, jobId: job.id, trackerEnabled: tracker.enabled, cfg });
  if (plan.kind !== 'file') return;
  for (const ticket of plan.tickets) {
    try {
      say(fileOne(job, ticket, plan.labels));
    } catch (e) {
      say(flakyTicketFailed(ticket, firstLine(e)));
    }
  }
}
