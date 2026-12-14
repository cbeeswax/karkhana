// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Spending policy (E8.2): budgets in USD, per job (by intake type and risk) and per checkout per UTC day and month.
// job.mjs asks budgetHold before it hands a job its next agent stage, and instanceBudget before it starts a job. A job
// over its cap waits for a human (waitingFor 'budget'); approving it records a grant, which opens a fresh cap counted
// from that moment. Unpriced spend is charged at the highest rates the price list holds, never as nothing.
import { DEFAULT_CONFIG } from './config.mjs';
import { isPlain } from './paths.mjs';
import { priceRecord } from './spend.mjs';

const RISKS = ['low', 'medium', 'high'];
const RATE_KINDS = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'];
// The stages whose next step is an agent run. gate is code; needs-human and the terminal stages run nothing.
const AGENT_STAGES = ['intake', 'decompose', 'design', 'spec', 'grill', 'build', 'review', 'approve'];

const isCap = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0);
const money = (n) => `~$${n.toFixed(2)}`;

/**
 * The budget settings, each value checked: a cap is a positive number or null (that cap is off), warnAt a fraction in
 * (0, 1]. A value of the wrong shape falls back to the default at the same path, and is named in `problems`.
 */
export function budgetSettings(cfg) {
  const given = isPlain(cfg?.budget) ? cfg.budget : {};
  const base = DEFAULT_CONFIG.budget;
  const problems = [];
  const pick = (value, fallback, path, ok) => {
    if (value === undefined) return fallback;
    if (ok(value)) return value;
    problems.push(`${path} is ${JSON.stringify(value)}, not ${path === 'budget.warnAt' ? 'a fraction above 0 and at most 1' : 'a positive number or null'}; using ${JSON.stringify(fallback)}.`);
    return fallback;
  };
  const warnAt = pick(given.warnAt, base.warnAt, 'budget.warnAt', (v) => typeof v === 'number' && v > 0 && v <= 1);
  const job = {};
  const rows = isPlain(given.job) ? given.job : {};
  for (const type of new Set(['default', ...Object.keys(rows)])) {
    const row = isPlain(rows[type]) ? rows[type] : {};
    job[type] = {};
    for (const risk of RISKS) {
      const fallback = type === 'default' ? base.job.default[risk] : undefined;
      const value = pick(row[risk], fallback, `budget.job.${type}.${risk}`, isCap);
      if (value !== undefined) job[type][risk] = value;
    }
  }
  const inst = isPlain(given.instance) ? given.instance : {};
  const instance = { day: pick(inst.day, base.instance.day, 'budget.instance.day', isCap), month: pick(inst.month, base.instance.month, 'budget.instance.month', isCap) };
  return { warnAt, job, instance, problems };
}

/** The highest rate of each token kind among the priced models: what unpriced spend is charged at. */
function ceilingRates(pricing) {
  const models = [pricing?.models, DEFAULT_CONFIG.pricing.models].map((m) => (isPlain(m) ? Object.values(m).filter((e) => isPlain(e) && RATE_KINDS.every((k) => Number.isFinite(e[k]) && e[k] >= 0)) : []))
    .find((list) => list.length) ?? [];
  return Object.fromEntries(RATE_KINDS.map((k) => [k, Math.max(0, ...models.map((e) => e[k]))]));
}

const count = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * USD charged for usage records: a priced record at its model's rates, any other at the ceiling rates (a legacy
 * record's one number at the highest rate of all). Returns { spent, estimated, byStage, byModel }; never null.
 */
export function chargeUsage(records, pricing) {
  const ceiling = ceilingRates(pricing);
  const out = { spent: 0, estimated: 0, byStage: {}, byModel: {} };
  for (const r of Array.isArray(records) ? records : []) {
    if (!isPlain(r)) continue;
    const priced = priceRecord(r, pricing).cost;
    let cost = priced;
    if (cost === null) {
      cost = r.source === 'transcript'
        ? (count(r.input) * ceiling.input + count(r.output) * ceiling.output + count(r.cacheRead) * ceiling.cacheRead + count(r.cacheWrite) * Math.max(ceiling.cacheWrite5m, ceiling.cacheWrite1h)) / 1e6
        : (count(r.tokens) * Math.max(...Object.values(ceiling))) / 1e6;
      out.estimated += cost;
    }
    out.spent += cost;
    for (const [into, key] of [[out.byStage, r.stage], [out.byModel, r.model]]) {
      const k = typeof key === 'string' && key ? key.slice(0, 40) : 'unknown';
      into[k] = (Object.hasOwn(into, k) ? into[k] : 0) + cost;
    }
  }
  return out;
}

const stateOf = (spent, cap, warnAt) => (cap === null || cap === undefined ? 'off' : spent >= cap ? 'stop' : spent >= warnAt * cap ? 'warn' : 'ok');

/** The cap for a job: its type's row, then the default row, at its risk; before intake rated it, the row's highest cap. */
function jobCap(job, settings) {
  const rows = [Object.hasOwn(settings.job, job?.type) ? settings.job[job.type] : {}, settings.job.default];
  if (RISKS.includes(job?.risk)) return rows.map((row) => row[job.risk]).find((v) => v !== undefined) ?? null;
  const caps = RISKS.map((risk) => rows.map((row) => row[risk]).find((v) => v !== undefined) ?? null);
  return caps.includes(null) ? null : Math.max(...caps);
}

/** Where one job stands against its cap, counted from its last grant (a human's approval to go on). */
export function jobBudget(job, cfg) {
  const settings = budgetSettings(cfg);
  const charge = chargeUsage(job?.usage, cfg?.pricing);
  const grants = (Array.isArray(job?.budgetGrants) ? job.budgetGrants : []).filter((g) => isPlain(g) && Number.isFinite(g.spent) && g.spent >= 0);
  const windowSpent = Math.max(0, charge.spent - (grants.at(-1)?.spent ?? 0));
  const cap = jobCap(job, settings);
  return { state: stateOf(windowSpent, cap, settings.warnAt), cap, windowSpent, grants: grants.length, ...charge, problems: settings.problems };
}

/** Where this checkout stands for the UTC day and month holding `now`: every job's records, by when each was recorded. */
export function instanceBudget(jobs, cfg, now = Date.now()) {
  const settings = budgetSettings(cfg);
  const at = new Date(now);
  const day = at.toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const inDay = [];
  const inMonth = [];
  for (const job of Array.isArray(jobs) ? jobs : []) {
    for (const r of Array.isArray(job?.usage) ? job.usage : []) {
      const t = typeof r?.recordedAt === 'string' ? Date.parse(r.recordedAt) : NaN;
      if (!Number.isFinite(t)) continue;
      const stamp = new Date(t).toISOString();
      if (stamp.startsWith(month)) inMonth.push(r);
      if (stamp.startsWith(day)) inDay.push(r);
    }
  }
  const period = (records, cap, name, resetsAt) => {
    const spent = chargeUsage(records, cfg?.pricing).spent;
    return { state: stateOf(spent, cap, settings.warnAt), cap, spent, period: name, resetsAt };
  };
  const nextDay = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1)).toISOString();
  const nextMonth = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)).toISOString();
  const out = { day: period(inDay, settings.instance.day, day, nextDay), month: period(inMonth, settings.instance.month, month, nextMonth), problems: settings.problems };
  const rank = ['off', 'ok', 'warn', 'stop'];
  out.state = rank[Math.max(rank.indexOf(out.day.state), rank.indexOf(out.month.state))];
  return out;
}

/** Why no new job may start in this checkout, or null. */
export function instanceStop(budget) {
  const spent = ['day', 'month'].find((p) => budget?.[p]?.state === 'stop');
  if (!spent) return null;
  const p = budget[spent];
  return `The ${spent} budget of this checkout is spent: ${money(p.spent)} of $${p.cap.toFixed(2)} (resets ${p.resetsAt}). No new job starts; raise budget.instance.${spent} in factory/factory.config.json to start one now.`;
}

/**
 * null when the job may be handed its next step; otherwise { reason, budget }. Only a next agent run is held: not the
 * gate, not a review round already under way (a verdict of the round is in), not a merge waiting on the host's checks.
 */
export function budgetHold(job, cfg) {
  if (!AGENT_STAGES.includes(job?.stage)) return null;
  if (job.stage === 'review' && Object.keys(job.verdicts?.[job.round] ?? {}).length) return null;
  if (job.stage === 'approve' && job.checksWait) return null;
  const budget = jobBudget(job, cfg);
  if (budget.state !== 'stop') return null;
  const parts = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${money(v)}`).join(', ');
  const estimated = budget.estimated > 0 ? ` (${money(budget.estimated)} of it estimated for unpriced tokens)` : '';
  const reason = `Spending cap reached: ${money(budget.windowSpent)} spent against the $${budget.cap.toFixed(2)} cap for ${[RISKS.includes(job.risk) ? `a ${job.risk}-risk` : 'an unrated', typeof job.type === 'string' ? job.type : ''].filter(Boolean).join(' ')} job${estimated}; ${money(budget.spent)} since the job started. By stage: ${parts(budget.byStage)}. By model: ${parts(budget.byModel)}. Approve to give it another cap, or reject it.`;
  return { reason, budget };
}

/** The grant a human's approval adds: from now on the job's cap counts again from what it has spent so far. */
export function budgetGrant(job, cfg, now = Date.now()) {
  return { at: new Date(now).toISOString(), spent: chargeUsage(job?.usage, cfg?.pricing).spent };
}
