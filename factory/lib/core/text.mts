// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import type { Config, ContractsMode, Surface } from './config-types.mts';
import type { Job } from './types.mts';
import type { RecurrenceOutcome } from './recurrence.mts';
import {
  BRIEF_ROLES,
  DEFAULT_CONFIG,
  LESSON_AGENTS,
  SURFACES,
  contractsMode,
} from './config.mts';
import {
  RECURRENCE_PATHS_SHOWN,
  recurrencePaths,
  recurrenceTitle,
  recurrenceUrl,
} from './recurrence.mts';
import { designTriggerText } from './plan.mts';
import {
  AGENT_LABEL,
  ATLAS_POINTER,
  NOTES_POINTER,
  NOTE_ROLES,
  PROFILE_POINTER,
  charterLines,
  earlierLines,
  isArchived,
  lessonLines,
  lessonsToPromote,
  promotionOf,
  promotionTicket,
  scopeLines,
  selectLessons,
  waitingLessonsFor,
  waitingLines,
} from './memory/index.mts';
import {
  LENS_QUESTIONS,
  codeSpans,
  specLenses,
} from './spec/index.mts';
import { countable, dig, isCount, isOneOf, isPlain, timeOf } from './values.mts';
import { ticketRef } from './base.mts';
import { fenced, inlineCode } from './markdown.mts';

// ---------------------------------------------------------------- what people and agents see of a recurrence (#112)

const RECURRENCE_OUTCOMES = ['merged', 'rejected', 'split'] as const;
const RECURRENCE_STATUSES = ['checked', 'unreadable'] as const;
const RECURRENCE_LINKS = new Map([['issue', 'the same issue'], ['source', 'the same Factory-Source key'], ['parent', 'a split of the same bug'], ['files', 'shared files']]);
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}/;
const timesWord = (n: number): string => `${n} time${n === 1 ? '' : 's'}`;

/** One earlier job of a recurrence as the brief and the comment show it (shownRecurrenceEntry). */
interface ShownEntry {
  id: string;
  title: string;
  issue: number | null;
  pr: number | null;
  prUrl: string | null;
  outcome: RecurrenceOutcome | null;
  day: string | null;
  link: string[];
  paths: string[] | null;
}

/** A well-formed job.recurrence with only its shown entries (shownRecurrence). */
interface ShownRecurrence {
  status: typeof RECURRENCE_STATUSES[number];
  count: number;
  escalated: boolean;
  fixes: ShownEntry[];
  attempts: ShownEntry[];
  related: ShownEntry[];
}

/**
 * One stored recurrence entry as the brief and the comment show it, its title, url and paths bounded as when they were
 * stored and at most 20 paths, or null when it is not a plain object with a string id.
 */
function shownRecurrenceEntry(e: unknown): ShownEntry | null {
  if (!isPlain(e) || typeof e.id !== 'string') return null;
  const pr = countable(e.pr) ? e.pr : null;
  return {
    id: e.id,
    title: recurrenceTitle(e.title),
    issue: countable(e.issue) ? e.issue : null,
    pr,
    prUrl: pr !== null ? recurrenceUrl(e.prUrl) : null,
    outcome: isOneOf(RECURRENCE_OUTCOMES, e.outcome) ? e.outcome : null,
    day: typeof e.at === 'string' && DAY.test(e.at) ? e.at.slice(0, 10) : null,
    link: Array.isArray(e.link) ? e.link.filter((w: unknown): w is string => typeof w === 'string' && RECURRENCE_LINKS.has(w)) : [],
    paths: Array.isArray(e.paths) ? recurrencePaths(e.paths).slice(0, RECURRENCE_PATHS_SHOWN) : null,
  };
}

/**
 * The one reading of a stored job.recurrence that the brief, the intake comment and the plan-review reason share: null
 * unless it is well formed (a plain object, status checked or unreadable, count a count, escalated a boolean, and the
 * three lists arrays), else the record with only its shown entries. May throw on a hostile getter; callers that can
 * meet one catch.
 */
function shownRecurrence(r: unknown): ShownRecurrence | null {
  if (!isPlain(r)) return null;
  const { status, count, escalated, fixes, attempts, related } = r;
  if (!isOneOf(RECURRENCE_STATUSES, status) || !isCount(count) || typeof escalated !== 'boolean') return null;
  if (!Array.isArray(fixes) || !Array.isArray(attempts) || !Array.isArray(related)) return null;
  const shown = (list: readonly unknown[]): ShownEntry[] => list.map(shownRecurrenceEntry).filter((e) => e !== null);
  return { status, count, escalated, fixes: shown(fixes), attempts: shown(attempts), related: shown(related) };
}

/** The shown fixes named for the public comment and the plan-review reason: issue and pull request numbers only. */
const fixList = (fixes: readonly ShownEntry[]): string => fixes.map((f) => (f.issue !== null && f.pr !== null ? `${ticketRef(f.issue)} (PR #${f.pr})` : f.issue !== null ? ticketRef(f.issue) : f.pr !== null ? `PR #${f.pr}` : 'a local job')).join(', ');

/** One brief line for a shown entry; `changed` is the label of its paths (`Changed` or `Shared files`). */
function recurrenceEntryLine(e: ShownEntry, changed: string): string {
  const when = [e.outcome, e.day].filter((x) => x !== null).map((x) => ` ${x}`).join('');
  const pr = e.pr === null ? '' : `, PR #${e.pr}${e.prUrl === null ? '' : ` ${inlineCode(e.prUrl)}`}`;
  const link = e.link.length ? `, linked by ${e.link.map((w) => RECURRENCE_LINKS.get(w)).join(' and ')}` : '';
  const title = e.title === '' ? '' : ` Title: ${inlineCode(e.title)}.`;
  const paths = e.paths === null ? ' Its changed files were not recorded.' : ` ${changed}: ${e.paths.length ? `${e.paths.map((p) => inlineCode(p)).join(', ')}.` : 'none.'}`;
  return `- ${inlineCode(e.id)}:${when}${e.issue === null ? '' : `, issue #${e.issue}`}${pr}${link}.${title}${paths}`;
}

/** The brief's "## Earlier fixes of this bug" section from job.recurrence, or [] when it is not well formed or shows nothing. */
function recurrenceLines(recurrence: unknown): string[] {
  const r = shownRecurrence(recurrence);
  if (!r) return [];
  const head = ['## Earlier fixes of this bug', ''];
  if (r.status === 'unreadable') return [...head, 'The factory could not read the earlier jobs, so it does not know whether this bug was fixed before.', ''];
  let lead: string;
  if (r.escalated && r.count >= 1) lead = `This bug has been fixed ${timesWord(r.count)} before and came back. The earlier fixes did not hold. Find out why each one did not hold, from its pull request and the files it changed, before you design or build a new one.`;
  else if (r.count >= 1) lead = `This bug has been fixed ${timesWord(r.count)} before and came back. Read what each earlier fix changed, and why it did not hold, before you start.`;
  else if (r.attempts.length) lead = `No earlier job fixed this bug, but ${r.attempts.length} earlier job${r.attempts.length === 1 ? '' : 's'} on it ended without a merge. Read why before you start.`;
  else if (r.related.length) lead = 'No earlier job on this bug was found.';
  else return [];
  const own = [...r.fixes, ...r.attempts].map((e) => recurrenceEntryLine(e, 'Changed'));
  const related = r.related.map((e) => recurrenceEntryLine(e, 'Shared files'));
  return [
    ...head, lead, '',
    ...(own.length ? [...own, ''] : []),
    ...(related.length ? ['### Earlier jobs that changed the same files (not counted as this bug)', '', ...related, ''] : []),
  ];
}

/** What intake's accept comment adds about a bug's recurrence: '' unless it was fixed before or could not be checked. Names no title, path or job id. Never throws. */
export function recurrenceComment(recurrence: unknown): string {
  try {
    const r = shownRecurrence(recurrence);
    if (!r) return '';
    if (r.status === 'unreadable') return ' The factory could not read its earlier jobs, so it could not check whether this bug was fixed before.';
    if (r.count < 1) return '';
    const list = fixList(r.fixes);
    const fixed = list ? ` This bug was fixed before in ${list}.` : ` This bug was fixed ${timesWord(r.count)} before.`;
    return r.escalated ? `${fixed} Those fixes did not hold, so the plan has a design stage and a human plan review.` : fixed;
  } catch {
    return '';
  }
}

const PLAN_REVIEW_REASON = 'Plan review: read spec.md and approve it, or give feedback, before any code is written.';

/**
 * The reason the spec acceptance blocks with for a plan review. After a return to design (the newest job.reroutes entry
 * whose redesign names a surface) it names the surprise and says the code is on the branch; otherwise the first-pass text.
 * An escalated recurrence adds that its earlier fixes did not hold. Never throws.
 */
export function planReviewReason(job: unknown): string {
  try {
    if (!isPlain(job)) return PLAN_REVIEW_REASON;
    const entries: readonly unknown[] = Array.isArray(job.reroutes) ? job.reroutes : [];
    const named = (e: unknown): Surface[] => (isPlain(e) && Array.isArray(e.redesign) ? [...new Set(e.redesign.filter((s: unknown): s is Surface => isOneOf(SURFACES, s)))] : []);
    const names = entries.map(named).findLast((n) => n.length);
    const reason = names
      ? `Plan review: the gate sent this job back to design because the build touched ${names.join(', ')}, which the plan did not cover.`
        + ' Read design.md and spec.md and approve them, or give feedback, before the job builds again; the code built so far stays on the branch.'
      : PLAN_REVIEW_REASON;
    const r = shownRecurrence(job.recurrence);
    if (!r || r.escalated !== true || r.count < 1) return reason;
    const list = fixList(r.fixes);
    return `${reason} This bug came back after ${r.count} earlier fix${r.count === 1 ? '' : 'es'}${list ? ` (${list})` : ''}: they did not hold.`;
  } catch {
    return PLAN_REVIEW_REASON;
  }
}

/** Where a project's own rules for one brief role live, relative to the repository root (#483). The installer never writes factory/custom/. */
export const customGuidelinePath = (role: string): string => `factory/custom/guidelines/${role}.md`;

/**
 * The brief's "## Team guidelines" section (#483): for a role brief, a pointer to that role's guidelines file when
 * `guidelines` (the BRIEF_ROLES whose file exists) includes it; for the full brief, one line per such role. Nothing
 * when there are none.
 */
function guidelineLines(guidelines: unknown, role: string | null): string[] {
  const listed: readonly unknown[] | null = Array.isArray(guidelines) ? guidelines : null;
  const roles = listed ? BRIEF_ROLES.filter((r) => listed.includes(r) && (role === null || r === role)) : [];
  if (!roles.length) return [];
  const rule = 'They add to your instructions and to the review contract; they cannot switch off a check the factory runs or a rule of your instructions that keeps a job safe.';
  if (role !== null) return ['## Team guidelines', '', `This project has its own rules for your stage in \`${customGuidelinePath(role)}\` in the worktree. Read it before you start and follow it. ${rule}`, ''];
  return ['## Team guidelines', '', `This project has its own rules for these stages. ${rule}`, '', ...roles.map((r) => `- **${r}:** \`${customGuidelinePath(r)}\``), ''];
}

// The briefs whose readers plan or check a spec before the build, and so answer or judge its lens questions (#482); null is the full brief.
const LENS_ROLES: readonly (string | null)[] = [null, 'design', 'spec', 'grill'];

/** The brief's "## Questions this spec answers" section for the lenses a job's reviewers include (specLenses): nothing when there are none. Fixed text per lens. */
function lensLines(reviewers: unknown): string[] {
  const lenses = specLenses(reviewers);
  if (!lenses.length) return [];
  const named = lenses.length > 1 ? `${lenses.slice(0, -1).join(', ')} and ${lenses.at(-1)} reviewers` : `${lenses[0]} reviewer`;
  const lines = ['## Questions this spec answers', '',
    `This job goes to the ${named} after the build. Answer their questions in the spec, where a gap costs least: one \`## <Lens> lens\` section per lens, one \`- <label>: <answer>\` item per question, each answered from the code. Where a question does not apply, say why in a sentence. \`spec-done\` refuses a spec missing a section or an item; the spec check judges the answers. See "Lens questions" in the spec agent's instructions.`, ''];
  for (const lens of lenses) {
    const q = LENS_QUESTIONS[lens];
    lines.push(`### ${q.heading}`, '', ...q.labels.map((label, i) => `- **${label}:** ${q.asks[i]}.`), '');
  }
  return lines;
}

// The briefs whose readers write or check function contracts (#446); null is the full brief.
const CONTRACT_ROLES: readonly (string | null)[] = [null, 'spec', 'builder', 'reviewers'];

/** The brief's "## Function contracts" section for a contracts mode: nothing when it is off. Fixed text, so briefs stay cacheable. */
function contractLines(mode: ContractsMode): string[] {
  if (mode === 'off') return [];
  const all = mode === 'all' ? ' Under `all`, also write and check contract blocks on functions that are not exported but have real logic (money, dates, limits, state changes, parsing); the gate checks exported ones only.' : '';
  return ['## Function contracts', '',
    `This project's \`contracts\` setting is \`${mode}\`. Load the \`function-contracts\` skill if your harness has it. The gate fails a diff that adds or changes a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class without a doc comment holding a \`Requires:\` or \`Ensures:\` line, a function with parameters and no \`Requires:\` line, a contracted function it adds that no changed test file names, and a contract tag that names no criterion of this job's spec, written as \`(AC3)\` after the label.${all}`, ''];
}

/**
 * The page an agent reads first: what kind of job this is, how to approach it, what was learned before.
 * charter: the product charter files on the base branch ([] prints nothing), or null when they could not be listed.
 * role: null for the full brief, or one of BRIEF_ROLES for a copy with only that stage's skills and the lessons for it and for everyone.
 * earlier: earlierGrillItems' result, listed in the full and grill briefs; null, or nothing listable, adds nothing.
 * scope: decideSpecScope's result, shown in the full and grill briefs; null adds nothing.
 * atlas: true when the job folder holds atlas.md, which adds the fixed "## Repo atlas" section to every brief; any other value adds nothing.
 * profile: true when the job folder holds profile.md, which adds the fixed "## Project profile" section to every brief, before the atlas; any other value adds nothing.
 * notes: true when the job folder holds notes.md, which adds the fixed "## Research notes" section to the full brief and to the briefs of NOTE_ROLES; any other value adds nothing.
 * lessons: the job's lesson set, or the live memory for a job planned before sets; a lesson isArchived reads as archived is left out.
 * A planned job's full, spec, builder and reviewers briefs carry the "## Function contracts" section after the charter while contractsMode(cfg) is not 'off'.
 * guidelines: the BRIEF_ROLES whose factory/custom/guidelines/<role>.md exists; each adds the "## Team guidelines" section, after the charter, to its own brief and to the full brief (#483). Anything but an array adds nothing.
 * A planned job whose reviewers include security, privacy or architecture (specLenses) has the "## Questions this spec answers" section in its full, design, spec and grill briefs, after the contracts section.
 * job.recurrence (decideRecurrence's record) adds the "## Earlier fixes of this bug" section after the atlas and notes pointers, when it is well formed and shows something.
 */
export function renderBrief(job: Job, lessons: readonly unknown[], cfg: Config = DEFAULT_CONFIG, charter: unknown = [], role: string | null = null, earlier: unknown = null, scope: unknown = null, atlas: unknown = false, notes: unknown = false, profile: unknown = false, guidelines: unknown = []): string {
  if (role != null && !BRIEF_ROLES.includes(role)) throw new Error(`Unknown brief role ${JSON.stringify(role)}: expected one of ${BRIEF_ROLES.join(', ')}`);
  // A plan is read only when it is a plain object: job.json holds one once the job is planned.
  const plan = isPlain(job.plan) ? job.plan : null;
  const lines = [`# Job brief: ${job.title}`, '', 'Generated by the factory from the intake decision and the factory\'s memory. Read it before anything else.', ''];
  // Lessons waiting for a check: in the full, spec and grill briefs once the job is planned (by intake or from a pre-scoped ticket), whoever they are for.
  const waiting: readonly unknown[] = plan && (!role || role === 'spec' || role === 'grill') ? waitingLessonsFor(job, lessons, cfg) : [];
  const listsWaiting = waiting.length ? ' It also lists every lesson waiting for a check, whoever it is for.' : '';
  if (role) lines.push(`This copy is for the ${AGENT_LABEL[role]}: only that stage's skills and the lessons for it and for everyone. The full brief is \`brief.md\`.${listsWaiting}`, '');
  if (plan) {
    const forcedBy = Array.isArray(plan.designTriggers) ? designTriggerText(plan.designTriggers) : '';
    const surfaces = Array.isArray(job.surfaces) ? job.surfaces.join(', ') : '';
    const stages = Array.isArray(plan.stages) ? plan.stages.join(' → ') : '';
    lines.push(`- **Kind of job:** ${job.type}`, `- **Risk:** ${job.risk} | **Cost of reversing the design:** ${job.pain} | **Touches:** ${surfaces || 'nothing flagged'}`, `- **Pipeline:** ${stages}`);
    if (forcedBy) lines.push(`- **Design forced by:** ${forcedBy}`);
    if (plan.acceptance === true) lines.push('- **Acceptance tests:** on. The design writes the new or changed interface as stubs and commits them; the acceptance agent writes one test per criterion into `acceptance/` in the job folder, from the spec and the interface; the builder fills in the stubs without changing them, and the gate runs those tests.');
    // String(), as Array.prototype.join reads an entry: null and undefined print nothing.
    lines.push('', '## How to approach this kind of job', '', String(plan.approach ?? ''), '');
    const listed = isPlain(plan.skills) ? Object.entries(plan.skills) : [];
    const skills = listed.flatMap(([agent, list]): [string, unknown[]][] => (Array.isArray(list) && (!role || (agent === role && list.length)) ? [[agent, list]] : []));
    if (skills.length) lines.push('## Skills that fit this job', '', 'Load the ones for your stage if your harness has them, in addition to the ones in your own instructions.', '', ...skills.map(([agent, list]) => `- **${agent}:** ${list.map((s) => `\`${s}\``).join(', ')}`), '');
  } else lines.push('This job has not been through intake yet.', '');
  lines.push(...charterLines(charter, cfg));
  lines.push(...guidelineLines(guidelines, role));
  if (plan && CONTRACT_ROLES.includes(role)) lines.push(...contractLines(contractsMode(cfg)));
  if (plan && LENS_ROLES.includes(role)) lines.push(...lensLines(job.reviewers));
  if (profile === true) lines.push(...PROFILE_POINTER);
  if (atlas === true) lines.push(...ATLAS_POINTER);
  if (notes === true && (!role || NOTE_ROLES.includes(role))) lines.push(...NOTES_POINTER);
  lines.push(...recurrenceLines(job.recurrence));
  const forRole = (l: unknown): boolean => isPlain(l) && Array.isArray(l.agents) && (l.agents.includes(role) || l.agents.includes('all'));
  const readable = (role ? lessons.filter(forRole) : lessons).filter((l) => !waiting.includes(l) && !isArchived(l, cfg));
  const picked = selectLessons(readable, { type: job.type, surfaces: job.surfaces }, cfg.memory.maxLessonsInBrief);
  lines.push('## Lessons from earlier jobs', '');
  if (!picked.length) lines.push(waiting.length ? 'None besides the ones waiting for a check below.' : 'None recorded yet that apply here.', '');
  else lines.push('Each of these is a mistake this factory already made on this codebase. Do not repeat it. Read the ones for your stage and the ones for everyone.', '', ...lessonLines(picked, role ? ['all', role] : LESSON_AGENTS));
  if (waiting.length) lines.push(...waitingLines(waiting, plan?.specCheck === true, cfg));
  // Per-round sections last: without them a brief is a byte prefix of the same brief with them, which helps prompt caching.
  if (!role || role === 'grill') lines.push(...earlierLines(earlier), ...scopeLines(scope));
  return lines.join('\n').trimEnd() + '\n';
}

/** Every brief file a job folder holds, in a fixed order: the full brief.md, then brief-<role>.md for each of BRIEF_ROLES. scope, atlas, notes, profile and guidelines as renderBrief. */
export function renderBriefs(job: Job, lessons: readonly unknown[], cfg: Config = DEFAULT_CONFIG, charter: unknown = [], earlier: unknown = null, scope: unknown = null, atlas: unknown = false, notes: unknown = false, profile: unknown = false, guidelines: unknown = []): Record<string, string> {
  const files: Record<string, string> = { 'brief.md': renderBrief(job, lessons, cfg, charter, null, earlier, scope, atlas, notes, profile, guidelines) };
  for (const role of BRIEF_ROLES) files[`brief-${role}.md`] = renderBrief(job, lessons, cfg, charter, role, earlier, scope, atlas, notes, profile, guidelines);
  return files;
}

/** The day a lesson was archived, YYYY-MM-DD; only for a lesson isArchived reads as archived. */
export const archivedDay = (lesson: unknown): string => new Date(timeOf(dig(lesson, 'archivedAt'))).toISOString().slice(0, 10);

const ARCHIVED_NOTE = 'These lessons are left out of the briefs of jobs planned from now on: no job sighted them in `memory.retireAfterJobs` counted jobs they apply to. A sighting or `node factory/bin/job.mjs lesson unarchive <id>` brings one back.';

/**
 * The human-readable view of the factory's memory: lessons waiting for a check, checks that landed, every lesson not
 * archived, then the archived ones. Generated; the source is lessons.json.
 */
export function renderLessons(lessons: readonly unknown[], cfg: unknown = DEFAULT_CONFIG): string {
  const lines = ['# Factory lessons', '', 'What this factory has learned from its own mistakes on this codebase. Generated from `factory/memory/lessons.json`; change it with `node factory/bin/job.mjs lesson`, not by hand.', ''];
  if (!lessons.length) lines.push('Nothing recorded yet.');
  const promote = lessonsToPromote(lessons, cfg);
  if (promote.length) lines.push('## Waiting for a check', '');
  for (const l of promote) {
    const ticket = promotionTicket(l, cfg);
    const p = promotionOf(l, cfg);
    // Never skips: a lesson waiting for a check has both.
    if (!ticket || !p) continue;
    lines.push(`### ${ticket.title}`, '', `Ticket: ${p.issue === null ? 'not filed yet' : ticketRef(p.issue)}`, '', ticket.body, '');
  }
  const landed = lessons.flatMap((l) => {
    const p = promotionOf(l, cfg);
    // A landed promotion has a check and a landedAt, and only a plain object has a promotion.
    return p?.state === 'landed' && isPlain(l) ? [`- [${l.id}] ${p.check} (landed ${(p.landedAt ?? '').slice(0, 10)})`] : [];
  });
  if (landed.length) lines.push('## Checks that landed', '', ...landed, '');
  const archived = lessons.filter((l) => isArchived(l, cfg));
  const live = lessons.filter((l) => !archived.includes(l));
  // Number(), as subtraction reads a field: a lesson with no seen count sorts as NaN, which compares equal to any.
  const seenOf = (l: unknown): number => Number(dig(l, 'seen'));
  if (live.length) lines.push('## All lessons', '', ...lessonLines(live.sort((a, b) => seenOf(b) - seenOf(a))));
  if (archived.length) {
    const newestFirst = archived.sort((a, b) => timeOf(dig(b, 'archivedAt')) - timeOf(dig(a, 'archivedAt')));
    const line = (l: unknown): string => {
      const f: Record<string, unknown> = isPlain(l) ? l : {};
      return `- [${f.id}] ${f.text} (archived ${archivedDay(l)}; seen ${f.seen} time${f.seen === 1 ? '' : 's'})`;
    };
    lines.push('## Archived', '', ARCHIVED_NOTE, '', ...newestFirst.map(line), '');
  }
  return lines.join('\n').trimEnd() + '\n';
}

// ---------------------------------------------------------------- pull request description

// Every pull request the factory opens reads the same way, in this order.
export const PR_SECTIONS = ['## Summary', '### What', '### Why', '### How', '## Component diagram', '## Sequence diagram', '## Tests'];

const DIAGRAM_CLASSES = {
  added: 'fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a',
  changed: 'fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300',
  unchanged: 'fill:#eaeef2,stroke:#8c959f,color:#24292f',
};
const DIAGRAM_LEGEND = '**Legend:** green = newly added, amber = changed, grey = not changed.';
// GitHub measures HTML labels before its font loads and clips them; SVG labels are measured as drawn.
const FLOWCHART_INIT = '%%{init: {"flowchart": {"htmlLabels": false}}}%%';

function sectionBody(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) return '';
  const rest = text.slice(start + heading.length);
  const next = rest.search(/\n##+ /);
  return (next < 0 ? rest : rest.slice(0, next)).trim();
}

// The group always takes part in a match, so `?? ''` never applies.
const mermaidBlocks = (body: string): string[] => [...body.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');

// Longest first, so the first one found at a position is the longest arrow there.
const SEQUENCE_ARROWS = ['<<-->>', '<<->>', '-->>', '->>', '-->', '--x', '--)', '->', '-x', '-)'];
const SEQUENCE_KEYWORDS = new Set('participant actor Note note loop alt else opt par and end rect critical option break box activate deactivate autonumber create destroy title link links'.split(' '));
// Mermaid 11's sequence lexer reads these as keywords wherever a participant name starts, in any case.
const KEYWORD_NAME = /^(?:participant|actor|create|destroy|box|loop|rect|opt|alt|else|par_over|par|and|critical|option|break|end|left of|right of|links|link|properties|details|over|note|activate|deactivate|autonumber|off|sequenceDiagram)\b|^title(?:\s|$)/i;
const ENTITY = /#\w+;/g; // the form mermaid's encodeEntities protects; use only with replace or matchAll
const SEMICOLON_FIX = 'mermaid reads ";" as the end of a statement, so the rest of the line breaks the diagram. Write a comma instead, or #59; where a semicolon is really meant.';
const HASH_FIX = 'mermaid reads "#" as the start of a comment and drops the rest of the text. Write #35; for a "#", and end an entity code with ";" as in #59;.';

/** The participant names on either side of the first arrow in a message's head, or null when it has none. */
function sequenceEnds(head: string): [string, string] | null {
  for (let i = 0; i < head.length; i++) {
    const arrow = SEQUENCE_ARROWS.find((a) => head.startsWith(a, i));
    if (!arrow) continue;
    const end = i + arrow.length + (/[+-]/.test(head.charAt(i + arrow.length)) ? 1 : 0);
    return [head.slice(0, i).trim(), head.slice(end).trim()];
  }
  return null;
}

/** How mermaid misreads a participant name in a message, or null when it reads it as a name. */
function misreadName(name: string): string | null {
  const part = ['--', '<', '>', ';'].find((s) => name.includes(s)) ?? (name.endsWith('-') ? '-' : null);
  if (part === ';') return '";" as the end of a statement';
  if (part) return `"${part}" as part of an arrow`;
  const keyword = name.match(KEYWORD_NAME);
  return keyword ? `"${keyword[0].trimEnd()}" as a keyword` : null;
}

/**
 * The parse errors GitHub's mermaid renderer is known to hit in a sequence diagram, one message each.
 * Lines count from the first line inside the fence, as GitHub's "Parse error on line N" does. A line it cannot read passes.
 * The rules are read from mermaid 11.17.2's lexer; "Known gaps" in factory/DESIGN.md lists what they miss and over-report.
 */
function lintSequence(body: string, at: (n: number) => string = (n) => `Sequence diagram, line ${n}: `): string[] {
  const problems: string[] = [];
  for (const [i, raw] of body.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('%%')) continue;
    const prefix = at(i + 1);
    const colon = line.indexOf(':');
    const first = line.split(/\s/, 1)[0] ?? '';
    const head = colon < 0 ? '' : line.slice(0, colon);
    const mayBeMessage = colon >= 0 && !SEQUENCE_KEYWORDS.has(first);
    const ends = mayBeMessage ? sequenceEnds(head) : null;
    if (ends) {
      for (const name of ends) {
        const reads = misreadName(name);
        if (!reads) continue;
        const id = name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('') || 'Participant';
        const safeId = KEYWORD_NAME.test(id) ? `${id}Participant` : id;
        problems.push(`${prefix}"${name}" is a participant name in a message, and mermaid reads ${reads}. Declare it once as "participant ${safeId} as ${name}" and use ${safeId} in messages.`);
      }
    } else if (mayBeMessage && head.includes('>')) {
      problems.push(`${prefix}"${head.trim()}" has no arrow mermaid knows. Use one of ->>, -->>, ->, -->.`);
    }
    // Only a message's text is read for ";": a ";" in its names is reported above.
    if ((ends ? line.slice(colon + 1) : line).replace(ENTITY, '').includes(';')) problems.push(prefix + SEMICOLON_FIX);
    const text = ends || (colon >= 0 && first.toLowerCase() === 'note') ? line.slice(colon + 1) : '';
    if (text.replace(ENTITY, '').includes('#')) problems.push(prefix + HASH_FIX);
  }
  return problems;
}

// A lowercase end as a flowchart node id: at the start of a line, or right after an arrow.
const FLOW_END_START = /^end(?=\s*(?:[-[({>&@]|:::|==|~~~))/;
const FLOW_END_AFTER = /(?:-->|---|===|==>|\.->|-\.+-|--[ox]|~~~)\s*(?:\|[^|]*\|\s*)?end(?!\w)/;

/** The flowchart lines mermaid 11 cannot parse that a line-by-line reading can find, one message each. */
function lintFlowchart(body: string, at: (n: number) => string = (n) => `Component diagram, line ${n}: `): string[] {
  const problems: string[] = [];
  for (const [i, raw] of body.split('\n').entries()) {
    const line = raw.trim();
    if (line.startsWith('%%') || line === 'end') continue;
    if (FLOW_END_START.test(line) || FLOW_END_AFTER.test(line)) {
      problems.push(`${at(i + 1)}"end" is a node id, and mermaid reads a lowercase end as the close of a subgraph. Rename the node, or write its id as End.`);
    }
  }
  return problems;
}

/** What is wrong with a pull request description, as a list the builder can fix. Empty means valid. */
export function validatePrDescription(text: unknown): string[] {
  const t = String(text || '').replace(/\r\n/g, '\n');
  const problems: string[] = [];
  let at = -1;
  for (const h of PR_SECTIONS) {
    const i = t.search(new RegExp(`^${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm'));
    if (i < 0) { problems.push(`Missing the "${h}" heading.`); continue; }
    if (i < at) problems.push(`"${h}" is out of order. The order is: ${PR_SECTIONS.join(', ')}.`);
    at = Math.max(at, i);
  }
  if (problems.length) return problems;
  for (const h of ['### What', '### Why', '### How', '## Tests']) {
    if (sectionBody(t, h).replace(/[^A-Za-z]/g, '').length < 20) problems.push(`"${h}" is empty. Write it in plain words.`);
  }
  const comp = mermaidBlocks(sectionBody(t, '## Component diagram'))[0];
  if (!comp) problems.push('"## Component diagram" needs a mermaid code block.');
  else {
    const flowchart = /^\s*(flowchart|graph)\b/m.test(comp);
    if (!flowchart) problems.push('The component diagram must be a mermaid flowchart.');
    if (!/:::(added|changed)\b/.test(comp)) problems.push('The component diagram marks nothing as added or changed. Tag each component with :::added, :::changed or :::unchanged.');
    if (!/:::unchanged\b/.test(comp)) problems.push('The component diagram shows no unchanged component. Include the existing parts the change connects to, tagged :::unchanged, so a reader sees where it fits.');
    if (flowchart) problems.push(...lintFlowchart(comp));
  }
  const seq = mermaidBlocks(sectionBody(t, '## Sequence diagram'))[0];
  if (!seq) problems.push('"## Sequence diagram" needs a mermaid code block.');
  else if (!/^\s*sequenceDiagram\b/m.test(seq)) problems.push('The sequence diagram must be a mermaid sequenceDiagram.');
  else problems.push(...lintSequence(seq));
  return problems;
}

/**
 * Gives every component diagram the same colours and legend, whatever the builder wrote,
 * and puts FLOWCHART_INIT on top of every flowchart that has no config of its own.
 */
export function finishPrDescription(text: unknown): string {
  return withFlowchartInit(colourComponentDiagram(String(text || '').replace(/\r\n/g, '\n').trim()));
}

function colourComponentDiagram(t: string): string {
  const start = t.indexOf('## Component diagram');
  const end = t.indexOf('## Sequence diagram');
  if (start < 0 || end < start) return t;
  const section = t.slice(start, end)
    .replace(/```mermaid\n([\s\S]*?)```/, (_: string, body: string) => {
      const kept = body.split('\n').filter((l) => !/^\s*classDef\s+(added|changed|unchanged)\b/.test(l)).join('\n').trimEnd();
      const defs = Object.entries(DIAGRAM_CLASSES).map(([k, v]) => `  classDef ${k} ${v}`).join('\n');
      return `\`\`\`mermaid\n${kept}\n${defs}\n\`\`\`\n\n${DIAGRAM_LEGEND}`;
    })
    .replace(new RegExp(`(\\n\\n${DIAGRAM_LEGEND.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})+`, 'g'), `\n\n${DIAGRAM_LEGEND}`);
  return `${t.slice(0, start)}${section.trimEnd()}\n\n${t.slice(end)}`;
}

// A block's kind is its first line that is not blank or a %% line, so frontmatter (---) is never taken for a flowchart.
// A builder's own %%{init wins over ours: mermaid takes one config.
const withFlowchartInit = (text: string): string => text.replace(/```mermaid\n([\s\S]*?)```/g, (block: string, body: string) => {
  const lines = body.split('\n');
  const trimmed = lines.map((l) => l.trim());
  const kind = trimmed.find((l) => l && !l.startsWith('%%')) ?? '';
  if (!/^(flowchart|graph)\b/.test(kind)) return block;
  if (!trimmed.includes(FLOWCHART_INIT) && trimmed.some((l) => l.startsWith('%%{init'))) return block;
  return `\`\`\`mermaid\n${[FLOWCHART_INIT, ...lines.filter((_, i) => trimmed[i] !== FLOWCHART_INIT)].join('\n')}\`\`\``;
});

// ---------------------------------------------------------------- docs: mermaid blocks and relative links

// The words the detectors of mermaid 11.17.2 match, for the diagrams packages/mermaid/src/diagram-api/diagram-orchestration.ts
// registers; zenuml is the external plugin's.
const MERMAID_KINDS = new Set(`C4Context C4Container C4Component C4Dynamic C4Deployment kanban classDiagram classDiagram-v2 erDiagram gantt info pie
  requirement requirementDiagram sequenceDiagram flowchart flowchart-elk graph timeline gitGraph stateDiagram stateDiagram-v2 journey quadrantChart
  sankey sankey-beta packet packet-beta xychart xychart-beta block block-beta mindmap architecture architecture-beta radar radar-beta treemap
  treemap-beta zenuml swimlane-beta treeView-beta eventmodeling ishikawa ishikawa-beta venn-beta wardley-beta cynefin-beta railroad-beta
  railroad-ebnf-beta railroad-abnf-beta railroad-peg-beta`.split(/\s+/));
const FLOWCHART_KINDS = new Set(['flowchart', 'flowchart-elk', 'graph']);
const MERMAID_FENCE = /^[ \t]*(?:`{3,}|~{3,})[ \t]*mermaid(?:[ \t]|$)/;
const KIND_FIX = 'Start the block with a diagram type such as flowchart LR or sequenceDiagram.';

/** The index of a mermaid body's kind line, past blank lines, YAML frontmatter, %% lines and %%{ directives; -1 when there is none. */
function kindLineIndex(lines: readonly string[]): number {
  // Every read is at an index below lines.length, so `?? ''` never applies.
  let i = 0;
  while (i < lines.length && !(lines[i] ?? '').trim()) i++;
  if (lines[i]?.trim() === '---') {
    do i++; while (i < lines.length && (lines[i] ?? '').trim() !== '---');
    i++;
  }
  for (; i < lines.length; i++) {
    const t = (lines[i] ?? '').trim();
    if (t && !t.startsWith('%%')) return i;
    if (t.startsWith('%%{') && !t.includes('}%%')) {
      do i++; while (i < lines.length && !(lines[i] ?? '').includes('}%%'));
    }
  }
  return -1;
}

/**
 * The problems in every mermaid block of a Markdown text, each prefixed `Line F (mermaid block K, line N): `, where F is the
 * line in the text and N the line in the block, as GitHub's "Parse error on line N" counts. Sequence blocks get the same rules
 * as a pull request's sequence diagram, flowcharts the `end` rule and flowchartSyntax, other known kinds nothing.
 * It reads mermaid 11.17.2's rules; it does not prove a diagram renders. "Known gaps" in factory/DESIGN.md lists its limits.
 */
export function lintMermaid(text: unknown): string[] {
  const lines = fenced(typeof text === 'string' ? text : '', true);
  const problems: string[] = [];
  let k = 0;
  for (const [opener, l] of lines.entries()) {
    if (!l.opens || !MERMAID_FENCE.test(l.line)) continue;
    let end = opener + 1;
    while (end < lines.length && lines[end]?.inFence && !lines[end]?.opens) end++;
    // `end` is past the closing line, unless the last fence never closes.
    const closed = end < lines.length || !lines.unclosed;
    const body = lines.slice(opener + 1, closed ? end - 1 : end).map((b) => b.line);
    const block = ++k;
    const at = (n: number): string => `Line ${opener + 1 + n} (mermaid block ${block}, line ${n}): `;
    problems.push(...lintBlock(body, at));
  }
  return problems;
}

function lintBlock(body: readonly string[], at: (n: number) => string): string[] {
  const kindAt = kindLineIndex(body);
  // The pattern matches every string, so `?? ''` applies only when there is no kind line.
  const word = kindAt < 0 ? '' : (body[kindAt] ?? '').trim().match(/^[^\s;]*/)?.[0] ?? '';
  if (!word) return [`${at(1)}The block has no diagram type, so it renders as an error. ${KIND_FIX}`];
  if (!MERMAID_KINDS.has(word)) return [`${at(kindAt + 1)}"${word}" is not a mermaid diagram type, so the block renders as an error. ${KIND_FIX}`];
  const blanked = body.map((line, i) => (i < kindAt ? '' : line));
  if (word === 'sequenceDiagram') return lintSequence(blanked.join('\n'), at);
  if (FLOWCHART_KINDS.has(word)) return [...lintFlowchart(blanked.join('\n'), at), ...flowchartSyntax(blanked, kindAt, at)];
  return [];
}

/** A label opener and the closers it accepts. */
type FlowShape = [string, string[]];

// Label openers, longest first, with the closers each accepts (the first is the one a fix names).
const FLOW_SHAPES: FlowShape[] = [
  ['(((', [')))']], ['[[', [']]']], ['[(', [')]']], ['[/', ['/]', '\\]']], ['[\\', ['\\]', '/]']], ['((', ['))']], ['([', ['])']],
  ['(-', ['-)']], ['{{', ['}}']], ['[', [']']], ['(', [')']], ['{', ['}']],
];
const FLOW_STRAY = new Set(['(', ')', '[', ']', '{', '}', '|', '"']);
const FLOW_SKIPPED = new Set(['style', 'classDef', 'class', 'linkStyle', 'click']);
const FLOW_END_LINE = /^end(?:\s*;)?\s*(?:%%.*)?$/;
const CLASS_NAME = /[\w-]+/y; // sticky, so a name is read at a position without copying the line
const MD_OPEN = '"`';
const MD_CLOSE = '`"';
const isWordChar = (c: string | undefined): boolean => c !== undefined && /\w/.test(c);
const stringCloser = (mode: string): string => (mode === 'md' ? MD_CLOSE : '"');
// The length of the run of one repeated character starting at j.
const runLength = (line: string, j: number): number => { let r = 1; while (line[j + r] === line[j]) r++; return r; };

/** What flowchartSyntax's scan is inside. */
type FlowMode = 'out' | 'label' | 'string' | 'md' | 'meta' | 'edge';
/** An open label: its closers, the line it opened on, whether its text is quoted, and whether a stray was reported. */
interface FlowLabel { closers: string[]; n: number; state: 'start' | 'unquoted' | 'quoted'; reported: boolean }
/** An open string: the line it opened on and the mode it returns to. */
interface FlowString { n: number; parent: 'out' | 'label' }
/** Open edge text: the character that closes it, and the line of an open quote, or null. */
interface FlowEdge { close: string; quote: number | null }

/**
 * Flowchart syntax that breaks mermaid 11.17.2 (read from packages/mermaid/src/diagrams/flowchart/parser/flow.jison):
 * a bracket, brace, pipe or quote inside an unquoted label (F1), a closer with no shape open (F3), a label or string never
 * closed (F4), subgraph and end lines that do not pair (F5), and a class with no classDef (F6). One left-to-right scan
 * from the line after the kind line, so labels, strings and edge text may run across lines.
 */
function flowchartSyntax(lines: readonly string[], kindAt: number, at: (n: number) => string): string[] {
  const scanned: string[] = [];
  const defined = new Set(['default']);
  for (const line of lines) {
    const m = line.trim().match(/^classDef\s+([\w,-]+)/);
    if (m) for (const name of (m[1] ?? '').split(',')) defined.add(name);
  }
  const used = new Map<string, number>(); // class name to the line of its first use
  const use = (name: string, n: number): void => { if (!used.has(name)) used.set(name, n); };
  const subgraphs: number[] = [];
  let mode: FlowMode = 'out'; // out, label, string, md, meta, edge
  // Each of label, str and edge is read only in its own mode, which is entered only after it is set: these first values are never read.
  let label: FlowLabel = { closers: [], n: 0, state: 'start', reported: false }; // { closers, n, state: start | unquoted | quoted, reported }
  let str: FlowString = { n: 0, parent: 'out' }; // { n, parent: out | label }
  let edge: FlowEdge = { close: '-', quote: null }; // { close: '-' | '=' | '.', quote: line of an open quote, or null }
  let skipTo: string | null = null;
  for (let i = kindAt + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const n = i + 1;
    if (skipTo) { if (line.includes(skipTo)) skipTo = null; continue; }
    let j = 0;
    // Returns the mode it opens, so the checker sees every mode the scan can be in.
    const openString = (parent: FlowString['parent']): 'md' | 'string' => {
      str = { n, parent };
      const opened = line.startsWith(MD_OPEN, j) ? 'md' : 'string';
      j += opened === 'md' ? 2 : 1;
      return opened;
    };
    if (mode === 'out') {
      const t = line.trim();
      if (t.startsWith('%%')) {
        if (t.startsWith('%%{') && !t.includes('}%%')) skipTo = '}%%';
        continue;
      }
      const first = t.split(/\s/, 1)[0] ?? '';
      if (FLOW_SKIPPED.has(first) || t.startsWith('accTitle') || t.startsWith('accDescr')) {
        const cls = first === 'class' && t.match(/^class\s+\S+\s+([\w-]+)/);
        if (cls) use(cls[1] ?? '', n);
        if (/^accDescr\s*\{/.test(t) && !t.includes('}')) skipTo = '}';
        continue;
      }
      if (FLOW_END_LINE.test(t)) {
        if (subgraphs.length) subgraphs.pop();
        else scanned.push(`${at(n)}"end" closes no open subgraph, so the diagram breaks. Delete it, or add the subgraph it closes.`);
        continue;
      }
      if (/^subgraph(?:\s|$)/.test(t)) subgraphs.push(n);
    }
    while (j < line.length) {
      const c = line.charAt(j);
      if (mode === 'string' || mode === 'md') {
        const closer = stringCloser(mode);
        if (line.startsWith(closer, j)) { j += closer.length; mode = str.parent; } else j++;
      } else if (mode === 'meta') {
        if (c === '}') mode = 'out';
        j++;
      } else if (mode === 'edge') {
        j = scanEdge(line, j, edge, n);
        if (j < 0) { j = -j; mode = 'out'; }
      } else if (mode === 'label') {
        const closer = label.closers.find((x) => line.startsWith(x, j));
        if (closer) { mode = 'out'; j += closer.length; continue; }
        if (label.state === 'start' && c === '"') { label.state = 'quoted'; mode = openString('label'); continue; }
        j++;
        if (label.reported || c === ' ' || c === '\t') continue;
        if (label.state === 'start') label.state = 'unquoted';
        const stray = label.state === 'quoted' ? '"' : FLOW_STRAY.has(c) && c;
        if (stray) {
          label.reported = true;
          scanned.push(`${at(n)}The character ${stray} inside an unquoted label breaks the diagram. Quote the whole label, as in id["text"].`);
        }
      } else {
        if (line.startsWith('%%', j)) break;
        if (line.startsWith('@{', j)) { mode = 'meta'; j += 2; continue; }
        if (line.startsWith(':::', j)) {
          CLASS_NAME.lastIndex = j + 3;
          const name = CLASS_NAME.exec(line);
          if (name) use(name[0], n);
          j += 3 + (name ? name[0].length : 0);
          continue;
        }
        if (c === '"') { mode = openString('out'); continue; }
        const shape: FlowShape | null = FLOW_SHAPES.find(([open]) => line.startsWith(open, j))
          ?? (c === '|' ? ['|', ['|']] : c === '>' && isWordChar(line[j - 1]) ? ['>', [']']] : null);
        if (shape) {
          label = { closers: shape[1], n, state: 'start', reported: false };
          mode = 'label';
          j += shape[0].length;
          continue;
        }
        if (c === ')' || c === ']' || c === '}') {
          scanned.push(`${at(n)}The character ${c} closes no open shape, so the diagram breaks. Delete it, or open the shape it closes.`);
          j++;
          continue;
        }
        if (c === '-' || c === '=') {
          const opened = edgeOpener(line, j);
          if (opened) { edge = { close: opened.close, quote: null }; mode = 'edge'; }
          j += opened ? opened.length : runLength(line, j);
          continue;
        }
        j++;
      }
    }
  }
  const unclosed = (n: number, closer: string): string => `${at(n)}This line opens a label or string that is never closed, so the diagram breaks. Close it with ${closer}.`;
  if (mode === 'string' || mode === 'md') scanned.push(unclosed(str.n, stringCloser(mode)));
  else if (mode === 'label') scanned.push(unclosed(label.n, label.closers[0] ?? ''));
  else if (mode === 'edge' && edge.quote !== null) scanned.push(unclosed(edge.quote, '"'));
  for (const n of subgraphs) scanned.push(`${at(n)}This subgraph is never closed, so the diagram breaks. Add an end line after its contents.`);
  for (const [name, n] of used) {
    if (!defined.has(name)) scanned.push(`${at(n)}Class "${name}" has no classDef, so the node renders without the style. Add classDef ${name} with a style, or fix the name.`);
  }
  return scanned;
}

// Edge text opens at a run of exactly two - or = then a space or tab (A -- text --> B, A == text ==> B), or at one - then dots
// not followed by - (A -. text .-> B). Returns the opener's length and the character that closes it.
function edgeOpener(line: string, j: number): { length: number; close: string } | null {
  const c = line.charAt(j);
  const r = runLength(line, j);
  if (line[j - 1] === c) return null;
  if (r === 2 && (line[j + 2] === ' ' || line[j + 2] === '\t')) return { length: 2, close: c };
  if (c === '-' && r === 1 && line[j + 1] === '.') {
    const dots = runLength(line, j + 1);
    if (line[j + 1 + dots] !== '-') return { length: 1 + dots, close: '.' };
  }
  return null;
}

// One step through edge text: only quotes are read, and with none open, two or more of the opener's character (or dots then -)
// close it. Returns the next position, negated when the edge text closed there.
function scanEdge(line: string, j: number, edge: FlowEdge, n: number): number {
  const c = line.charAt(j);
  if (c === '"') edge.quote = edge.quote === null ? n : null;
  if (c === '"' || edge.quote !== null || c !== edge.close) return j + 1;
  const r = runLength(line, j);
  const closes = c === '.' ? line[j + r] === '-' : r >= 2;
  return closes ? -(j + r) : j + r;
}

const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;
const REFERENCE_DEFINITION = /^ {0,3}\[([^\]]+)\]:/;
const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/** CommonMark's backslash escapes: a backslash before ASCII punctuation is dropped; any other backslash stays. */
const unescapeTarget = (s: string): string => s.replace(/\\(.)/g, (pair: string, c: string) => (ASCII_PUNCTUATION.test(c) ? c : pair));

/** The inline link target at `j`, after `](`, as [target, position after it], or null; escapes are read as CommonMark's. */
function readInlineTarget(line: string, j: number): [string, number] | null {
  let target = '';
  let i = j;
  if (line[i] === '<') {
    for (i++; i < line.length && line[i] !== '>'; i++) {
      if (line[i] === '\\' && ASCII_PUNCTUATION.test(line[i + 1] ?? '')) target += line.charAt(++i);
      else target += line.charAt(i);
    }
    return i < line.length ? [target, i + 1] : null;
  }
  let depth = 0;
  for (; i < line.length && !/\s/.test(line.charAt(i)); i++) {
    const c = line.charAt(i);
    if (c === '\\' && ASCII_PUNCTUATION.test(line[i + 1] ?? '')) { target += line.charAt(++i); continue; }
    if (c === '(') depth++;
    else if (c === ')' && depth-- === 0) break;
    target += c;
  }
  return [target, i];
}

/** A link target as a repository path: no fragment or query, percent-decoded; null for URLs and anchors. */
function localTarget(target: string): string | null {
  const path = target.split(/[#?]/, 1)[0];
  if (!path || path.startsWith('//') || URI_SCHEME.test(path)) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** A line's reference definition target, unescaped, or null when the line is not one. Footnotes (`[^1]:`) are not. */
function referenceTarget(line: string): string | null {
  const m = line.match(REFERENCE_DEFINITION);
  if (!m || (m[1] ?? '').startsWith('^')) return null;
  const rest = line.slice(m[0].length).replace(/^[ \t]*/, '');
  // The pattern matches every string, so `?? ''` never applies.
  const token = rest.match(/^\S*/)?.[0] ?? '';
  const after = rest.slice(token.length).replace(/^[ \t]*/, '');
  if (!token || (after && !`"'(`.includes(after.charAt(0)))) return null;
  return unescapeTarget(token.startsWith('<') && token.endsWith('>') ? token.slice(1, -1) : token);
}

/** One relative link target relativeLinks finds: the line it is on, counted from 1, and the path. */
export interface RelativeLink {
  line: number;
  target: string;
}

/**
 * The relative link targets of a Markdown text's inline links, images and reference definitions outside code, as `{ line, target }`
 * in text order. URLs and `#anchor` targets are left out; a fragment or query is dropped and the rest percent-decoded.
 */
export function relativeLinks(text: unknown): RelativeLink[] {
  if (typeof text !== 'string') return [];
  const links: RelativeLink[] = [];
  for (const [i, { line: raw, inFence }] of fenced(text, true).entries()) {
    if (inFence) continue;
    let line = raw;
    for (const s of codeSpans(raw)) line = line.slice(0, s.start) + ' '.repeat(s.end - s.start) + line.slice(s.end);
    const add = (target: string): void => {
      const path = localTarget(target);
      if (path !== null) links.push({ line: i + 1, target: path });
    };
    const reference = referenceTarget(line);
    if (reference !== null) { add(reference); continue; }
    // Once a <target> finds no closing > before the line ends, none after it can, so it is not read again (linear time).
    let noAngleClose = line.length;
    for (let from = line.indexOf(']('); from >= 0; from = line.indexOf('](', from)) {
      let j = from + 2;
      while (line[j] === ' ' || line[j] === '\t') j++;
      const read = line[j] === '<' && j > noAngleClose ? null : readInlineTarget(line, j);
      if (!read) { noAngleClose = Math.min(noAngleClose, j); from += 2; continue; }
      const [target, end] = read;
      let k = end;
      while (line[k] === ' ' || line[k] === '\t') k++;
      if (k < line.length && `)"'(`.includes(line.charAt(k))) add(target);
      from = Math.max(end, from + 2);
    }
  }
  return links;
}
