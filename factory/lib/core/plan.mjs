// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import {
  isTicketId,
} from './tickets.mts';
import { LINE_BREAKERS, ticketRef } from './base.mts';
import {
  DEFAULT_CONFIG,
  SURFACES,
} from './config.mts';
import {
  frontPageFiles,
  globToRegExp,
  isPlain,
} from './paths.mts';
import {
  decideFastLane,
  decideYieldSkips,
  route,
  surfacesFromPaths,
} from './routing.mjs';
import { decideRecurrence } from './recurrence.mts';
import { acceptanceWanted } from './acceptance.mts';
import {
  classificationProblems,
  pathsIn,
} from './tickets.mts';
import { at, own } from './values.mts';
import { needsPlanReview } from './plan-review.mts';

// ---------------------------------------------------------------- planning a job

const DESIGN_TRIGGER_LISTS = ['paths', 'surfaces', 'keywords'];

/** A keyword's or a text's words: its lower-cased maximal runs of Unicode letters and digits; every other character separates. */
const triggerWords = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Is `x` a usable entry of the designTriggers list `key`? */
function designTriggerEntry(key, x) {
  if (typeof x !== 'string' || !x) return false;
  if (key === 'surfaces') return SURFACES.includes(x);
  if (key === 'keywords') return triggerWords(x).length > 0;
  return true;
}

/** The effective designTriggers lists: each as given when every entry is usable ([] turns it off), else its default. */
function designTriggerLists(raw) {
  const lists = {};
  for (const key of DESIGN_TRIGGER_LISTS) {
    const list = isPlain(raw) ? raw[key] : undefined;
    lists[key] = Array.isArray(list) && list.every((x) => designTriggerEntry(key, x)) ? list : DEFAULT_CONFIG.designTriggers[key];
  }
  return lists;
}

/**
 * Which design triggers (cfg.designTriggers) a job hits when it is planned: a `paths` glob matching one of its expected
 * `files` (case ignored), a `surfaces` entry its classification names or its files map to (surfacePaths), or a `keywords`
 * phrase whose words appear in a row in its issue `text`. Gives `{ fired, triggers }`, paths then surfaces then keywords,
 * each in config order and each configured string once. Never throws: anything it cannot read fires nothing.
 */
export function decideDesignTriggers(input, cfg = DEFAULT_CONFIG) {
  try {
    const plain = isPlain(input);
    const rawSurfaces = plain ? input.surfaces : undefined;
    const rawFiles = plain ? input.files : undefined;
    const rawText = plain ? input.text : undefined;
    const surfaces = Array.isArray(rawSurfaces) ? rawSurfaces.filter((x) => typeof x === 'string') : [];
    const files = Array.isArray(rawFiles) ? rawFiles.filter((f) => typeof f === 'string' && f) : [];
    const text = typeof rawText === 'string' ? rawText : '';
    const lists = designTriggerLists(isPlain(cfg) ? cfg.designTriggers : undefined);
    const sp = isPlain(cfg) ? cfg.surfacePaths : undefined;
    const triggers = [];
    for (const glob of new Set(lists.paths)) {
      const re = globToRegExp(glob, { ignoreCase: true });
      const by = files.find((f) => re.test(f.replace(/\\/g, '/')));
      if (by !== undefined) triggers.push({ kind: 'path', match: glob, by });
    }
    const mapped = surfacesFromPaths(files, { surfacePaths: isPlain(sp) ? sp : DEFAULT_CONFIG.surfacePaths });
    for (const surface of new Set(lists.surfaces)) {
      const by = surfaces.includes(surface) ? 'classification' : mapped.find((m) => m.surface === surface)?.paths[0];
      if (by !== undefined) triggers.push({ kind: 'surface', match: surface, by });
    }
    const words = ` ${triggerWords(text).join(' ')} `;
    for (const keyword of new Set(lists.keywords)) {
      if (words.includes(` ${triggerWords(keyword).join(' ')} `)) triggers.push({ kind: 'keyword', match: keyword, by: 'issue' });
    }
    return { fired: triggers.length > 0, triggers };
  } catch {
    return { fired: false, triggers: [] };
  }
}

/** The design triggers that fired, as one line: `path <match> (<by>)`, `surface <match> (<by>)`, `keyword "<match>"`. '' when none is readable. Never throws. */
export function designTriggerText(triggers) {
  try {
    if (!Array.isArray(triggers)) return '';
    const flat = (s) => s.replace(LINE_BREAKERS, ' ');
    const parts = [];
    for (const t of triggers) {
      if (!isPlain(t)) continue;
      const { kind, match, by } = t;
      if (typeof match !== 'string' || !match) continue;
      if (kind === 'keyword') parts.push(`keyword "${flat(match)}"`);
      else if ((kind === 'path' || kind === 'surface') && typeof by === 'string' && by) parts.push(`${kind} ${flat(match)} (${flat(by)})`);
    }
    return parts.join(', ');
  } catch {
    return '';
  }
}

/**
 * Turns a classification (intake's, or a pre-scoped ticket's) into the job's whole plan: which stages run, who reviews,
 * how the work should be approached, and which skills fit. Decided once, in code. A fast-lane job (decideFastLane) has
 * no design stage, whatever its playbook says, unless a design trigger fires: when decideDesignTriggers finds one in
 * `surfaces`, `files` or `text`, the plan has the design stage whatever the type, risk, pain or lane, and a plan review
 * unless cfg.planReview is 'never'; `designTriggers` lists what fired ([] otherwise). A fast-lane job has no spec check
 * unless the front-page rule adds one: a docs job whose `files` include a front-page file (frontPageFiles) gets the spec
 * check whenever cfg.specReview is on, and `frontPage` lists those files ([] otherwise). `lane`, `designTriggers` and
 * `frontPage` are decisions; acceptedPlan stores `frontPage` and `designTriggers` only when each is non-empty. A plan
 * whose recurrence is escalated (decideRecurrence) has the design stage and a plan review whatever the rest says, even
 * under planReview 'never' and in the fast lane; a fast-lane job still has no spec check (unless the front-page rule
 * adds one) and keeps its one reviewer. `skip` names reviewers to leave out of route's list (decideYieldSkips, #485).
 * `acceptance` (acceptanceWanted, #488) adds the acceptance tests stage between the accepted spec and the build.
 */
export function planJob({ type, risk, pain, surfaces = [], files = [], text = '', recurrence = null, skip = [] }, cfg = DEFAULT_CONFIG) {
  const pb = cfg.playbooks[type] || cfg.playbooks.feature;
  const lane = decideFastLane({ type, risk, pain, surfaces }, cfg).lane;
  const escalated = isPlain(recurrence) && recurrence.escalated === true;
  const { fired, triggers: designTriggers } = decideDesignTriggers({ surfaces, files, text }, cfg);
  const design = escalated || fired || (!lane && (pb.design === 'auto' ? pain === 'high' || risk !== 'low' : Boolean(pb.design)));
  const frontPage = type === 'docs' && cfg.specReview ? frontPageFiles(files, cfg) : [];
  const specCheck = Boolean(cfg.specReview) && (frontPage.length > 0 || (!lane && pb.specCheck !== false));
  const reviewers = route({ type, risk, pain, surfaces }, cfg).filter((r) => !skip.includes(r.name));
  const planReview = escalated || needsPlanReview({ risk, pain }, cfg) || (fired && cfg.planReview !== 'never');
  const acceptance = acceptanceWanted({ type, risk }, cfg);
  const stages = ['intake', ...(design ? ['design'] : []), 'spec', ...(specCheck ? ['spec check'] : []), ...(planReview ? ['human plan review'] : []), ...(acceptance ? ['acceptance tests'] : []), 'build', 'gate', `review (${reviewers.map((r) => r.name).join(', ')})`, 'approve'];
  return { design, specCheck, lane, planReview, acceptance, reviewers, autoMerge: pb.autoMerge !== false, approach: pb.approach, skills: pb.skills || {}, stages, designTriggers, frontPage };
}

/**
 * What an accepted classification assigns a job: the job fields, in the order commands.intake has always written them,
 * and the stage it moves to. Used by intake's accept and by a pre-scoped ticket's child. Assumes a valid classification.
 * `files` are the job's expected files (jobFiles); plan.frontPage is stored, after stages, only when planJob's frontPage is non-empty.
 * `text` is the issue's title and body; plan.designTriggers is stored, after frontPage, only when planJob's designTriggers is non-empty.
 * With a history ({ self, jobs, at }), a bug's recurrence (decideRecurrence) is stored after plan and can force the design stage and the plan review.
 * plan.acceptance is stored, after designTriggers, only when the job gets the acceptance tests stage (#488).
 * With a history, reviewers that caught almost nothing on this project are left out (decideYieldSkips, #485), and
 * `reviewerYield: { skipped, audited }` is stored last when either is non-empty.
 */
export function acceptedPlan(classification, cfg = DEFAULT_CONFIG, files = [], text = '', history = null) {
  const { type, risk, pain, surfaces } = classification;
  let recurrence = null;
  if (isPlain(history)) {
    const self = isPlain(history.self) ? history.self : {};
    const subject = { id: self.id ?? null, issue: self.issue ?? null, sourceKey: self.sourceKey ?? null, type, files };
    recurrence = decideRecurrence(subject, history.jobs, cfg, history.at);
  }
  const routed = planJob({ type, risk, pain, surfaces, files, text, recurrence }, cfg);
  const yieldDecision = isPlain(history) ? decideYieldSkips({ id: isPlain(history.self) ? history.self.id : null, risk, reviewers: routed.reviewers }, history.jobs, cfg) : { skipped: [], audited: [] };
  const skip = yieldDecision.skipped.map((s) => s.name);
  const plan = skip.length ? planJob({ type, risk, pain, surfaces, files, text, recurrence, skip }, cfg) : routed;
  const { design, specCheck, autoMerge, approach, skills, stages, frontPage, designTriggers, acceptance } = plan;
  return {
    stage: design ? 'design' : 'spec',
    fields: {
      type, risk, pain, surfaces: [...surfaces], reviewers: plan.reviewers, planReview: plan.planReview,
      plan: { design, specCheck, autoMerge, approach, skills, stages, ...(frontPage.length ? { frontPage } : {}), ...(designTriggers.length ? { designTriggers } : {}), ...(acceptance ? { acceptance: true } : {}) },
      ...(recurrence ? { recurrence } : {}),
      ...(yieldDecision.skipped.length || yieldDecision.audited.length ? { reviewerYield: yieldDecision } : {}),
    },
  };
}

const PLAN_FAILED = 'No plan could be made from this classification with the current config.';

/**
 * Does a split's child skip intake? (A local child's ticket is passed in directly; a tracker child's is found by decideTrackerChildIntake.)
 * Only when its ticket carries its own, valid `classification`: the child is
 * then planned as an accepted intake would plan it (acceptedPlan), minus the intake stage, and marked classifiedBy
 * 'decompose'. Otherwise it runs intake: rule no-classification, invalid-classification (with the problems), or
 * plan-failed when the config cannot plan it. Its expected files are the paths its `body` names (pathsIn), so a docs
 * ticket naming a front-page file gets the spec check. Its text, for the design triggers (decideDesignTriggers), is its `title` and `body`, joined by a line feed.
 * history is passed to acceptedPlan. Never throws.
 */
export function decideTicketIntake(ticket, cfg = DEFAULT_CONFIG, history = null) {
  try {
    if (!isPlain(ticket) || !Object.hasOwn(ticket, 'classification') || ticket.classification === undefined) return { skip: false, rule: 'no-classification' };
    const problems = classificationProblems(ticket.classification);
    if (problems.length) return { skip: false, rule: 'invalid-classification', problems };
    const { title, body } = ticket;
    const text = [title, body].filter((s) => typeof s === 'string').join('\n');
    const { stage, fields } = acceptedPlan(ticket.classification, cfg, typeof body === 'string' ? pathsIn(body) : [], text, history);
    const stages = fields.plan.stages.filter((s, i) => !(i === 0 && s === 'intake'));
    return { skip: true, stage, fields: { ...fields, plan: { ...fields.plan, stages }, classifiedBy: 'decompose' } };
  } catch {
    return { skip: false, rule: 'plan-failed', problems: [PLAN_FAILED] };
  }
}

/**
 * Does the job for tracker issue `issue` skip intake? Only when exactly one job at stage `split` (not the issue's own)
 * records the issue as a child (`children[key] === issue`), no job has run for the issue yet, and the classification
 * that job recorded beside it (`childClassifications[key]`) passes decideTicketIntake. Otherwise it falls back to
 * intake: no-parent, ambiguous-parent, already-run, no-classification, decideTicketIntake's own refusals, or
 * lookup-failed when reading the jobs throws. It reads only the jobs, never the issue's text, so only the recorded
 * surfaces can fire a design trigger. history (whose self.sourceKey is the body's Factory-Source key, sourceKeyOf) is
 * passed to acceptedPlan. Never throws.
 */
export function decideTrackerChildIntake(issue, jobs, cfg = DEFAULT_CONFIG, history = null) {
  try {
    if (!isTicketId(issue) || !Array.isArray(jobs)) return { skip: false, rule: 'no-parent' };
    const plain = jobs.filter(isPlain);
    const claims = [];
    for (const job of plain) {
      if (job.stage !== 'split' || job.issue === issue || !Object.hasOwn(job, 'children') || !isPlain(job.children)) continue;
      for (const key of Object.keys(job.children)) if (job.children[key] === issue) claims.push({ job, key });
    }
    if (!claims.length) return { skip: false, rule: 'no-parent' };
    if (claims.length > 1) {
      const named = claims.map(({ job, key }) => `job ${job.id} ticket "${key}"`).join(', ');
      return { skip: false, rule: 'ambiguous-parent', problems: [`Issue ${ticketRef(issue)} is recorded as a child by more than one split: ${named}.`] };
    }
    const ran = plain.find((job) => job.issue === issue);
    if (ran) return { skip: false, rule: 'already-run', problems: [`Issue ${ticketRef(issue)} already ran as job ${ran.id} (stage ${ran.stage}), so it goes through intake again.`] };
    const [{ job, key }] = claims;
    const rated = Object.hasOwn(job, 'childClassifications') && isPlain(job.childClassifications) && Object.hasOwn(job.childClassifications, key) ? job.childClassifications[key] : undefined;
    if (rated === undefined) return { skip: false, rule: 'no-classification', problems: [`Job ${job.id} recorded no classification for ticket "${key}".`] };
    const decided = decideTicketIntake({ classification: rated }, cfg, history);
    if (!decided.skip) return decided;
    return { skip: true, stage: decided.stage, fields: decided.fields, parent: { id: job.id, title: job.title, issue: job.issue }, key, classification: rated };
  } catch {
    return { skip: false, rule: 'lookup-failed', problems: ['The split jobs could not be read, so the issue goes through intake.'] };
  }
}

/**
 * The intake.md of a pre-scoped ticket's child: the decompose agent's rating, and a warning that no intake agent ran.
 * facts: { title, key, parentId, parentTitle, classification, parentIssue, issue }; with issue, the text names a tracker child and warns that its issue may have been edited.
 * Each value is written as one line of text.
 */
export function renderPrescopedIntake(facts) {
  const f = isPlain(facts) ? facts : {};
  const c = isPlain(f.classification) ? f.classification : {};
  const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const surfaces = Array.isArray(c.surfaces) ? c.surfaces.map(text).join(', ') : text(c.surfaces);
  const [key, parentId, issue, parentIssue] = [text(f.key), text(f.parentId), text(f.issue), text(f.parentIssue)];
  // An id is written as ticketRef writes it (#12, PROJ-123); any other value as # and its text, as before.
  const ref = (v, shown) => (isTicketId(v) ? ticketRef(v) : `#${shown}`);
  const provenance = "Its type, risk, pain and surfaces came from that job's decompose ticket, recorded in the parent's job.json. No intake agent checked this request against the code: treat issue.md as the request, not as verified findings, and check its claims yourself.";
  const filedFrom = parentIssue ? `, filed from issue ${ref(f.parentIssue, parentIssue)}` : '';
  const summary = issue
    ? `This job is issue ${ref(f.issue, issue)}, ticket "${key}" of job ${parentId} (${text(f.parentTitle)})${filedFrom}. ${provenance} issue.md is the issue as it reads on the tracker now, and it may have been edited after the ticket was rated: if it asks for more than the rating covers, say so in your own output.`
    : `This job is ticket "${key}" of job ${parentId} (${text(f.parentTitle)}). ${provenance}`;
  return [
    `# Intake: ${text(f.title)}`.trimEnd(),
    '',
    '**Decision:** accept (pre-scoped: no intake agent ran)',
    `**Type:** ${text(c.type)}`,
    `**Risk:** ${text(c.risk)}`,
    `**Pain:** ${text(c.pain)}`,
    `**Surfaces:** ${surfaces || 'nothing flagged'}`,
    '',
    '## Summary',
    summary,
    '',
    '## Scope',
    '- In: what issue.md describes.',
    `- Out: what issue.md lists as out of scope, and the other tickets of job ${parentId}.`,
    '',
    '## Risks and open questions',
    'The decompose agent rated this ticket and no intake agent reviewed the rating. If the work is riskier than rated, or touches surfaces it does not list, say so in your own output: the gate adds reviewers for surfaces the diff touches, but nothing raises the risk.',
    '',
  ].join('\n');
}

