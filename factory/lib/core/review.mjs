// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { DEFAULT_CONFIG } from './config.mjs';
import {
  charterFiles,
  isPlain,
  matchesAny,
} from './paths.mjs';
import { cleanText } from './routing.mjs';
import {
  decideLoopStall,
  filled,
  renderLoopStall,
  roundReviewers,
} from './gate.mjs';
import { at } from './context.mjs';
import { sizeBudgetReason } from './spend.mjs';

/**
 * How many of the job's rounds count against each cap. A round opened by a base conflict at merge time counts
 * against maxBaseRounds; every other round (the first, a review rework, a head move, a failed gate on the merged
 * head, a human resume) counts against maxRounds. A job created before job.baseRounds existed counts it as 0.
 * Pure; never throws. A round or count that cannot be read gives NaN for both, so every cap comparison fails closed.
 */
export function roundsUsed(job) {
  const unreadable = { review: NaN, base: NaN };
  const round = job?.round;
  if (!Number.isInteger(round) || round < 1) return unreadable;
  const base = job.baseRounds === undefined ? 0 : job.baseRounds;
  if (!Number.isInteger(base) || base < 0 || base > round - 1) return unreadable;
  return { review: round - base, base };
}

export const readable = (used, cap) => Number.isInteger(used) && Number.isInteger(cap);
/** Is there a round left under this cap? An unreadable count or cap says no, so the job goes to a human. */
export const under = (used, cap) => readable(used, cap) && used < cap;

/** Once every reviewer in the round has reported: where does the job go? */
export function afterReviews(job, cfg = DEFAULT_CONFIG) {
  const round = job.round;
  const verdicts = (job.verdicts && job.verdicts[round]) || {};
  const names = roundReviewers(job).map((r) => r.name);
  const pending = names.filter((n) => !verdicts[n]);
  if (pending.length) return { done: false, pending };
  const failed = names.filter((n) => verdicts[n].verdict === 'fail');
  if (!failed.length) return { done: true, stage: 'approve', failed };
  const commits = Object.values(verdicts).map((v) => v?.commit);
  const checked = filled(commits[0]) && commits.every((c) => c === commits[0]) ? commits[0] : null;
  const marked = (n) => (Array.isArray(verdicts[n].repeated) ? verdicts[n].repeated : []).filter((k) => Number.isSafeInteger(k) && k >= 1);
  const record = { round, checked, failure: '', repeated: failed.flatMap((n) => marked(n).map((k) => `${n} finding ${k}`)), failed };
  // The stall brake comes before the round cap: a round that repeats the last failed one goes to a human now.
  const { stall, rules } = decideLoopStall(job.reviewSignatures, record);
  if (stall) {
    const reason = renderLoopStall('review', record, job.reviewSignatures.at(-1), rules, failed.map((n) => `review-${round}-${n}.md`));
    return { done: true, stage: 'needs-human', failed, reason, stall: { rules }, record };
  }
  const { review } = roundsUsed(job);
  if (under(review, cfg.maxRounds)) return { done: true, stage: 'build', failed, round: round + 1, record };
  const reason = readable(review, cfg.maxRounds)
    ? `Still failing review after ${review} review rounds (round ${round}): ${failed.join(', ')}`
    : `Still failing review at round ${round}, and the review round cap (maxRounds) or the job's count of base-conflict rounds cannot be read: ${failed.join(', ')}`;
  return { done: true, stage: 'needs-human', failed, reason, record };
}

/** A stable yes/no for "is this one in the sample", so the same job always gets the same answer. */
export function sampled(id, rate) {
  return rate > 0 && hashFraction(String(id)) < rate;
}

function hashFraction(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

/**
 * One approval reason per check the gate skipped, with the number of tests its replacement ran. A record with no
 * `skipped` (an old one) gives none; one that cannot be read gives one reason. Never throws.
 */
function skipReasons(gate) {
  const skipped = gate?.skipped;
  if (skipped === undefined) return [];
  if (!Array.isArray(skipped)) return ["The gate's record of skipped checks cannot be read, so a skipped check may be hidden"];
  const ran = Array.isArray(gate.checks) ? gate.checks.filter(isPlain) : [];
  return skipped.map((e) => {
    const s = isPlain(e) ? e : {};
    const by = typeof s.replacedBy === 'string' ? ran.find((c) => c.set === 'job' && c.cmd === s.replacedBy) : undefined;
    const n = Number.isSafeInteger(by?.tests?.tests) ? by.tests.tests : '?';
    return `The gate skipped main's check \`${cleanText(s.cmd)}\`: this job's config replaced it with \`${cleanText(s.replacedBy)}\`, which ran ${n} ${n === 1 ? 'test' : 'tests'}`;
  });
}

/** Why a clean, green base re-check needs a human: it skipped a check the approved record did not. null when it did not. */
export function newSkipReason(skipped, job) {
  if (skipped === undefined) return null;
  const why = (what) => `The base branch moved, and ${what}, so a human must approve the merge.`;
  if (!Array.isArray(skipped)) return why("the gate's record of skipped checks on the merged head cannot be read");
  const approvedList = job?.lastGate?.skipped;
  const approved = new Set((Array.isArray(approvedList) ? approvedList : []).filter(isPlain).map((e) => e.cmd).filter((c) => typeof c === 'string'));
  const fresh = skipped.filter((e) => !isPlain(e) || typeof e.cmd !== 'string' || !approved.has(e.cmd));
  if (!fresh.length) return null;
  const cmds = fresh.map((e) => cleanText(isPlain(e) ? e.cmd : undefined)).join('`, `');
  return why(`the gate on the merged head skipped main's check \`${cmds}\`, which the approved record did not skip`);
}

/**
 * The approver agent recommends; this decides. An agent can always escalate, but it can only
 * merge when every deterministic rule also allows it.
 */
export function decideApproval({ job, recommendation, files = [], size = null }, cfg = DEFAULT_CONFIG) {
  const a = cfg.approval;
  const reasons = [...(recommendation !== 'merge' ? ['Approver agent escalated'] : []), ...ruleReasons(job, files, cfg, size)];
  if (!reasons.length && a.auditRate > 0 && hashFraction(job.id) < a.auditRate) {
    reasons.push(`Spot-check audit (${Math.round(a.auditRate * 100)}% of auto-mergeable jobs get a human look)`);
  }
  return { merge: reasons.length === 0, reasons };
}

/**
 * Does the approver agent need to run? Not when a rule already sends the job to a human whatever it recommends:
 * then `reasons` lists those rules, in decideApproval's order and wording. The spot-check audit is not such a
 * reason: it samples jobs the rules would merge so a human can check the approver's judgement, so an audited job
 * still runs the approver, and decideApproval escalates it afterwards.
 */
export function decideApprover({ job, files = [], size = null }, cfg = DEFAULT_CONFIG) {
  const reasons = ruleReasons(job, files, cfg, size);
  return { run: reasons.length === 0, reasons };
}

/** The first line of a decision.md the factory wrote itself; `approve` refuses such a file as the approver's. */
export const CODE_DECISION_TITLE = '# Decision: escalate (written by the factory; the approver did not run)';

/** Is this decision.md text the factory's own (its first line is CODE_DECISION_TITLE)? Never throws. */
export function isCodeDecision(text) {
  if (typeof text !== 'string') return false;
  const first = text.split('\n', 1)[0];
  return (first.endsWith('\r') ? first.slice(0, -1) : first) === CODE_DECISION_TITLE;
}

/**
 * The decision.md the factory writes when decideApprover skips the approver: the rule reasons, the pull request,
 * what nobody checked, the gate record and the round's review verdicts. Reads every field defensively and states
 * each gap in words; never throws for any value JSON.parse can return.
 */
export function renderCodeDecision(job, reasons) {
  const j = isPlain(job) ? job : {};
  const why = (Array.isArray(reasons) ? reasons : []).filter((r) => typeof r === 'string').map((r) => `- ${cleanText(r)}`);
  const round = Number.isSafeInteger(j.round) ? j.round : null;
  const shownRound = round ?? '?';
  const pr = isPlain(j.pr) && typeof j.pr.url === 'string'
    ? `- Pull request: ${cleanText(j.pr.url)}`
    : `- No pull request: review the branch \`${cleanText(j.branch)}\` locally.`;
  return [
    CODE_DECISION_TITLE,
    '',
    '## Why',
    'The rules already require a human to approve this merge, so the factory did not run the approver agent.',
    ...(why.length ? why : ['- No reason was recorded.']),
    '',
    '## For the human',
    pr,
    '- Not checked by anyone: whether the diff does what the issue asked, whether it stays inside the scope in intake.md, whether pr.md is true, and whether the reviews were deep enough. The approver checks these, and it did not run.',
    '- The question: should this merge as it stands?',
    '',
    '## Checked',
    `### Gate, round ${shownRound}`,
    ...gateLines(j.lastGate),
    '',
    `### Reviews, round ${shownRound}`,
    ...verdictLines(j.verdicts, round),
    '',
  ].join('\n');
}

/** The gate record as decision.md lines: the commit, each check's result, each skipped check. */
function gateLines(gate) {
  if (!isPlain(gate)) return ['- No gate record.'];
  const checks = (Array.isArray(gate.checks) ? gate.checks : []).filter(isPlain)
    .map((c) => `- ${c.pass === true ? 'PASS' : 'FAIL'} \`${cleanText(c.cmd)}\` (${cleanText(c.set)})`);
  const { skipped } = gate;
  const skips = skipped === undefined ? []
    : !Array.isArray(skipped) ? ['- The record of skipped checks cannot be read.']
      : skipped.map((e) => (isPlain(e) ? e : {})).map((e) => `- SKIPPED \`${cleanText(e.cmd)}\`: replaced by \`${cleanText(e.replacedBy)}\``);
  return [
    `- Commit: ${typeof gate.head === 'string' ? cleanText(gate.head.slice(0, 7)) : '?'}`,
    ...(checks.length ? checks : ['- No checks ran.']),
    ...skips,
  ];
}

/** One line per reviewer's verdict in `round` (null when the round cannot be read). */
function verdictLines(verdicts, round) {
  const record = round !== null && isPlain(verdicts) && Object.hasOwn(verdicts, round) && isPlain(verdicts[round]) ? verdicts[round] : {};
  const lines = Object.entries(record).map(([name, v]) => {
    const e = isPlain(v) ? v : {};
    const summary = typeof e.summary === 'string' && e.summary ? `: ${cleanText(e.summary)}` : '';
    return `- ${cleanText(name)} (${cleanText(e.verdict)})${summary}`;
  });
  return lines.length ? lines : [`- No verdicts recorded for round ${round ?? '?'}.`];
}

/** Every deterministic reason a job needs a human, whatever the approver recommends: the shared core of decideApproval and decideApprover. */
function ruleReasons(job, files, cfg, size = null) {
  const a = cfg.approval;
  const reasons = [];
  if (!a.autoMerge) reasons.push('Auto-merge is turned off');
  if (job.plan && job.plan.autoMerge === false) reasons.push(`A ${job.type} is never merged without a human`);
  if (a.escalateRisk.includes(job.risk)) reasons.push(`Risk is ${job.risk}`);
  // files null (or not a list) means the changed files could not be read: fail closed rather than pass every path rule.
  const list = Array.isArray(files) ? files : null;
  const touched = (list ?? []).filter((f) => typeof f === 'string' && matchesAny(f, a.escalatePaths));
  if (touched.length) reasons.push(`Touches protected paths: ${touched.slice(0, 5).join(', ')}`);
  if (list === null) reasons.push('Could not list the files this job changed, so protected paths and the product charter were not checked');
  else {
    const charter = charterFiles(list, cfg);
    if (charter.length) reasons.push(`Changes the product charter: ${charter.slice(0, 5).join(', ')}`);
  }
  if (!job.lastGate || job.lastGate.none) reasons.push('The gate ran no checks, so nothing verified this build');
  reasons.push(...skipReasons(job.lastGate));
  if (job.hostCheck?.next === 'wait') reasons.push(`The host will refuse the merge: ${job.hostCheck.reason}`);
  // The size budget (#510): `size` is the tree at the gated head, measured only while growth.budget is on.
  const budget = sizeBudgetReason({ job, size }, cfg);
  if (budget) reasons.push(budget);
  return reasons;
}

