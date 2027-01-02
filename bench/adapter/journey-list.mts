// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the journey list's steps (#722),
// replayed through the pure decisions `job.mjs journeys` applies, with no file and no command run.
import type { JourneyList, JourneyRefusal, JourneySave } from '../../factory/lib/core/journeys/index.mts';
import type { Fixture } from '../fixture.mts';
import type { Signal } from './evaluate.mts';
import {
  decideJourneysAnswer,
  decideJourneysBrief,
  decideJourneysCheck,
  decideJourneysDispute,
  decideJourneysLine,
  decideJourneysNext,
  decideJourneysPass,
  decideJourneysPropose,
  decideJourneysRun,
  decideJourneysStart,
  journeyTestPath,
  recordJourneysRun,
} from '../../factory/lib/core.mts';

const SELF = 'node factory/bin/job.mjs';
const NOW = '2027-01-01T00:00:00.000Z';
const HEAD = 'a'.repeat(40);

/** A journeys command line as the job program's parseArgs reads it: the words, and every flag in order (true when bare). */
function argsOf(argv: readonly string[]): { words: string[]; flags: [string, string | true][] } {
  const words: string[] = [];
  const flags: [string, string | true][] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    const next = argv[i + 1];
    if (!a.startsWith('--')) words.push(a);
    else if (next !== undefined && !next.startsWith('--')) { flags.push([a.slice(2), next]); i++; } else flags.push([a.slice(2), true]);
  }
  return { words, flags };
}

/**
 * The signals for a fixture's `journeyList`: its steps (each a `journeys` command line; `propose` takes the fixture's
 * proposal in place of a file) replayed in order from no list, as the command would apply them; each `run` that is not
 * refused stores the fixture's next run result; `next`, `brief` and `show` change nothing. The first refusal gives one `block` signal, `journey-<rule>`, and ends the replay; a dispute
 * that is saved gives one `human` signal, `journey-disputed`, the question that waits for a person. A clean replay
 * gives none.
 * Requires: fixture is a bench fixture.
 * Ensures: [] for a fixture without `journeyList`; never changes the fixture.
 */
export function journeyListSignals(fixture: Fixture): Signal[] {
  const j = fixture.journeyList;
  if (!j) return [];
  const cfg = { journeyTests: j.journeyTests ?? [], journeys: { command: j.command ?? '' } };
  const present = new Set(j.files ?? []);
  const head = j.head ?? HEAD;
  const runs = [...(j.runs ?? [])];
  let list: JourneyList | null = null;
  const signals: Signal[] = [];
  for (const argv of j.steps) {
    const { words, flags } = argsOf(argv);
    const step = decideJourneysLine(words, flags);
    let decision: JourneyRefusal | JourneySave | null = null;
    if (step.kind === 'refuse') decision = step;
    else if (step.kind === 'propose') decision = decideJourneysPropose(list, j.proposal, { again: step.again, self: SELF });
    else if (step.kind === 'check') decision = decideJourneysCheck(list, { drops: step.drops, first: step.first, now: NOW, self: SELF });
    else if (step.kind === 'start') decision = decideJourneysStart(list, step.id, SELF);
    else if (step.kind === 'pass') decision = decideJourneysPass(list, { id: step.id, test: step.test, cfg, self: SELF }, { present: present.has(journeyTestPath(step.test) ?? ''), head });
    else if (step.kind === 'dispute') decision = decideJourneysDispute(list, { id: step.id, reason: step.reason, self: SELF });
    else if (step.kind === 'answer') decision = decideJourneysAnswer(list, { id: step.id, wrong: step.wrong, note: step.note, now: NOW, self: SELF });
    else if (step.kind === 'run') {
      const plan = decideJourneysRun(list, cfg, SELF);
      const result = runs.shift() ?? { passed: true, commit: head };
      decision = plan.kind === 'refuse' ? plan : recordJourneysRun(list, { at: NOW, commit: result.commit, passed: result.passed, ms: 1000, dirty: result.dirty ?? false }, SELF);
    } else if (step.kind === 'next') { const next = decideJourneysNext(list, SELF); if (next.kind === 'refuse') decision = next; }
    else if (step.kind === 'brief') { const ticket = decideJourneysBrief(list, cfg, SELF); if (ticket.kind === 'refuse') decision = ticket; }
    if (decision === null) continue;
    if (decision.kind === 'refuse') { signals.push({ probe: 'journeys', outcome: 'block', rule: `journey-${decision.rule}` }); break; }
    list = decision.list;
    if (step.kind === 'dispute') signals.push({ probe: 'journeys', outcome: 'human', rule: 'journey-disputed' });
  }
  return signals;
}
