// Part of factory/lib/core.mts, split by area: the gate area, whose index.mts lists its public names. Callers import from core.mts, not from here.
//
// Flaky check tickets (#658): a check the gate found flaky (#649) is filed once as a tracker ticket, so someone fixes
// the test and the next job does not meet it again. Like the lesson tickets, each ticket carries a Factory-Source line
// whose key the tracker is searched by before anything is filed. Filing is a side effect of the gate and never
// changes its result, so no kernel module imports this one.
import { LINE_BREAKERS, sha256 } from '../base.mts';
import { isPlain } from '../values.mts';
import type { Config } from '../config-types.mts';

/** How many failing test names a ticket's title shows, and how many characters of the command. */
const TITLE_NAMES = 3;
const TITLE_CMD = 60;

/** A tracker ticket for one flaky check: the key its Factory-Source line carries, its title and its body. */
export interface FlakyTicket {
  key: string;
  cmd: string;
  title: string;
  body: string;
}

/** What decideFlakyTickets reads: the gate record just made, the job's earlier gate records, the job's id and whether a tracker is on. */
export interface FlakyTicketInput {
  record?: unknown;
  earlier?: unknown;
  jobId?: unknown;
  trackerEnabled: boolean;
  cfg: Config;
}

/** What to file: nothing (no new flaky check), nothing because no tracker is on (with how many wait), or each ticket with its labels. */
export type FlakyTicketPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'off'; readonly count: number }
  | { readonly kind: 'file'; readonly tickets: readonly FlakyTicket[]; readonly labels: readonly string[] };

const listOf = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const names = (v: unknown): string[] => listOf(v).filter((n): n is string => typeof n === 'string');
const oneLine = (s: string): string => s.replace(LINE_BREAKERS, ' ');
const fence = (text: string): string => '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));

/**
 * The stable key of a flaky check's ticket: `flaky:` and the first 16 hex digits of the SHA-256 of the command and its
 * failing test names (sorted, so their order does not matter). The set, the commit and the job are not in it, so the
 * same check failing the same tests is one ticket whichever job meets it.
 */
export function flakyTicketKey(cmd: string, failing: readonly string[] | null): string {
  const tests = failing === null ? ['(unread)'] : [...new Set(failing)].sort();
  return `flaky:${sha256([cmd, ...tests].join('\u0000')).slice(0, 16)}`;
}

/**
 * The ticket for one flaky check (`{ cmd, set, failing }`, as the gate record keeps it) met on commit `head` by job
 * `jobId`, or null when the entry cannot be read. The body names the command, the commit, the job and the failing
 * tests, and ends with its Factory-Source line. Never throws.
 */
export function flakyTicket(check: unknown, head: unknown, jobId: unknown): FlakyTicket | null {
  if (!isPlain(check) || typeof check.cmd !== 'string' || check.cmd === '') return null;
  const { cmd } = check;
  const failing = Array.isArray(check.failing) && check.failing.length ? names(check.failing).map(oneLine) : null;
  const key = flakyTicketKey(cmd, failing);
  const short = [...oneLine(cmd)];
  const shown = failing ? `: ${failing.slice(0, TITLE_NAMES).join(', ')}${failing.length > TITLE_NAMES ? ', ...' : ''}` : '';
  const title = `Flaky check \`${short.slice(0, TITLE_CMD).join('')}${short.length > TITLE_CMD ? '...' : ''}\`${shown}`;
  const commit = typeof head === 'string' ? oneLine(head) : 'unknown';
  const job = typeof jobId === 'string' ? oneLine(jobId) : 'unknown';
  const f = fence(cmd);
  const body = [
    'A check both failed and passed on the same commit, so a test in it is flaky. Until it is fixed, every job whose gate meets it goes to a human for approval.',
    '',
    '**The check**',
    '',
    f, cmd, f,
    '',
    `**Commit:** ${commit}`,
    `**Job:** \`${job}\``,
    '',
    failing ? '**Failing tests in its failed run**' : '**Failing tests:** the failed run\'s output did not name them.',
    ...(failing ? ['', ...failing.map((n) => `- ${n}`)] : []),
    '',
    '**Done when** the check passes on every run of one commit: fix the test or the code it tests, or make it deterministic.',
    '',
    '---',
    'Filed automatically by the software factory from a gate\'s flaky checks.',
    `Factory-Source: ${key}`,
  ].join('\n');
  return { key, cmd, title, body };
}

/**
 * Decides which flaky checks of a gate `record` (`{ head, flaky }`) to file: each one this gate did not carry forward
 * from an `earlier` gate record on the same commit (whose `flaky` already named its command and set), once per key.
 * With none, `none`; with the tracker off, `off` and how many would be filed; otherwise each ticket, with the labels
 * a lesson ticket gets (collect.label, and the factory's label too with collect.autoQueue). Never throws.
 */
export function decideFlakyTickets(input: FlakyTicketInput): FlakyTicketPlan {
  const { record, earlier, jobId, cfg } = input;
  if (!isPlain(record)) return { kind: 'none' };
  const carried = new Set<string>();
  for (const g of listOf(earlier)) {
    if (!isPlain(g) || g.head !== record.head) continue;
    for (const f of listOf(g.flaky)) if (isPlain(f) && typeof f.cmd === 'string') carried.add(`${String(f.set)}\u0000${f.cmd}`);
  }
  const tickets: FlakyTicket[] = [];
  for (const f of listOf(record.flaky)) {
    if (!isPlain(f) || carried.has(`${String(f.set)}\u0000${String(f.cmd)}`)) continue;
    const t = flakyTicket(f, record.head, jobId);
    if (t && !tickets.some((x) => x.key === t.key)) tickets.push(t);
  }
  if (!tickets.length) return { kind: 'none' };
  if (!input.trackerEnabled) return { kind: 'off', count: tickets.length };
  return { kind: 'file', tickets, labels: [cfg.collect.label, ...(cfg.collect.autoQueue === true ? [cfg.label] : [])] };
}

/** The line a flaky check's ticket says once filed, once found already open, or when it could not be filed (`why`: the failure's first line). */
export const flakyTicketFiled = (t: FlakyTicket, ref: string): string => `Filed ticket ${ref} for the flaky check \`${oneLine(t.cmd)}\`.`;
export const flakyTicketFound = (t: FlakyTicket, ref: string): string => `The flaky check \`${oneLine(t.cmd)}\` already has an open ticket, ${ref} (found by its Factory-Source line).`;
export const flakyTicketFailed = (t: FlakyTicket, why: string): string => `Could not file a ticket for the flaky check \`${oneLine(t.cmd)}\`: ${why}. The gate's result does not change.`;
