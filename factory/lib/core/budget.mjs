// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Spending policy (E8.2): budgets per job (by intake type and risk) and per checkout per UTC day and month, in the
// unit budget.unit names: weighted tokens (the default, the same on any plan or provider) or USD at the price list's
// rates. Beside them, limits on agent runs, which every CLI can be measured on, even one that reports no tokens.
// job.mjs asks budgetHold before it hands a job its next agent stage, and instanceBudget before it starts a job. A job
// over a limit waits for a human (waitingFor 'budget'); approving it records a grant, which opens fresh limits counted
// from that moment. In USD, unpriced spend is charged at the highest rates the price list holds, never as nothing.
import { DEFAULT_CONFIG } from './config.mts';
import { isPlain } from './paths.mts';
import { own } from './values.mts';
import { priceRecord } from './pricing.mts';

const RISKS = ['low', 'medium', 'high'];
const RATE_KINDS = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'];
// The stages whose next step is an agent run. gate is code; needs-human and the terminal stages run nothing.
const AGENT_STAGES = ['intake', 'decompose', 'design', 'spec', 'grill', 'acceptance', 'build', 'review', 'approve'];

const UNITS = ['tokens', 'usd'];
const isCap = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0);
const isRunCap = (v) => v === null || (Number.isInteger(v) && v > 0);
const time = (s) => (typeof s === 'string' ? Date.parse(s) : NaN);

/**
 * What one token of each kind weighs against one fresh input token: the ratios every major price list shares, so a
 * weighted total compares work across plans without a price. A cache read re-reads context and weighs a twentieth;
 * cacheWrite holds cacheWrite1h, the part written for an hour.
 */
export const TOKEN_WEIGHTS = { input: 1, output: 5, cacheRead: 0.05, cacheWrite5m: 1.25, cacheWrite1h: 2 };

/** One usage record in weighted tokens. A record that holds one unsplit number counts it at weight 1. */
export function weightedTokens(r) {
  if (!isPlain(r)) return 0;
  if (r.source !== 'transcript') return count(r.tokens);
  const oneHour = Math.min(count(r.cacheWrite1h), count(r.cacheWrite));
  return count(r.input) * TOKEN_WEIGHTS.input + count(r.output) * TOKEN_WEIGHTS.output + count(r.cacheRead) * TOKEN_WEIGHTS.cacheRead
    + (count(r.cacheWrite) - oneHour) * TOKEN_WEIGHTS.cacheWrite5m + oneHour * TOKEN_WEIGHTS.cacheWrite1h;
}

/** An amount in a budget unit, for a person: `~$12.40` or `3.2M weighted tokens`. */
export function budgetAmount(n, unit) {
  const v = Number.isFinite(n) ? n : 0;
  if (unit === 'usd') return `~$${v.toFixed(2)}`;
  const short = v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : String(Math.round(v));
  return `${short} weighted tokens`;
}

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
    const want = path === 'budget.warnAt' ? 'a fraction above 0 and at most 1' : path === 'budget.unit' ? 'tokens or usd' : path.startsWith('budget.runs.') ? 'a whole number above 0 or null' : 'a positive number or null';
    problems.push(`${path} is ${JSON.stringify(value)}, not ${want}; using ${JSON.stringify(fallback)}.`);
    return fallback;
  };
  const unit = pick(given.unit, base.unit, 'budget.unit', (v) => UNITS.includes(v));
  const warnAt = pick(given.warnAt, base.warnAt, 'budget.warnAt', (v) => typeof v === 'number' && v > 0 && v <= 1);
  const job = {};
  const rows = isPlain(given.job) ? given.job : {};
  for (const type of new Set(['default', ...Object.keys(rows)])) {
    const row = isPlain(rows[type]) ? rows[type] : {};
    const caps = own(job, type, () => ({}));
    for (const risk of RISKS) {
      const fallback = type === 'default' ? base.job.default[risk] : undefined;
      const value = pick(row[risk], fallback, `budget.job.${type}.${risk}`, isCap);
      if (value !== undefined) caps[risk] = value;
    }
  }
  const inst = isPlain(given.instance) ? given.instance : {};
  const instance = { day: pick(inst.day, base.instance.day, 'budget.instance.day', isCap), month: pick(inst.month, base.instance.month, 'budget.instance.month', isCap) };
  const r = isPlain(given.runs) ? given.runs : {};
  const runs = { job: pick(r.job, base.runs.job, 'budget.runs.job', isRunCap), day: pick(r.day, base.runs.day, 'budget.runs.day', isRunCap) };
  return { unit, warnAt, job, instance, runs, problems };
}

/** The highest rate of each token kind among the priced models: what unpriced spend is charged at. */
function ceilingRates(pricing) {
  const models = [pricing?.models, DEFAULT_CONFIG.pricing.models].map((m) => (isPlain(m) ? Object.values(m).filter((e) => isPlain(e) && RATE_KINDS.every((k) => Number.isFinite(e[k]) && e[k] >= 0)) : []))
    .find((list) => list.length) ?? [];
  return Object.fromEntries(RATE_KINDS.map((k) => [k, Math.max(0, ...models.map((e) => e[k]))]));
}

const count = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * What usage records charge in `unit`: weighted tokens, or USD (a priced record at its model's rates, any other at the
 * ceiling rates, a legacy record's one number at the highest rate of all). Returns { spent, estimated, byStage,
 * byModel }; never null.
 */
export function chargeUsage(records, pricing, unit = 'usd') {
  const ceiling = ceilingRates(pricing);
  const out = { spent: 0, estimated: 0, byStage: {}, byModel: {} };
  for (const r of Array.isArray(records) ? records : []) {
    if (!isPlain(r)) continue;
    let cost = unit === 'tokens' ? weightedTokens(r) : priceRecord(r, pricing).cost;
    // In tokens, an unsplit number is an estimate too: its kinds are unknown.
    if (unit === 'tokens' && r.source !== 'transcript') out.estimated += cost;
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

/** The job's last valid grant: a human's approval to go on, which every limit counts from. */
function lastGrant(job) {
  const grants = (Array.isArray(job?.budgetGrants) ? job.budgetGrants : []).filter((g) => isPlain(g) && Number.isFinite(time(g.at)));
  return { grant: grants.at(-1) ?? null, count: grants.length };
}

/** Agent runs: one per visit to an agent stage in the job's history, at or after `since` (ms). Any CLI is counted. */
function agentRuns(job, since = -Infinity) {
  return (Array.isArray(job?.history) ? job.history : []).filter((h) => AGENT_STAGES.includes(h?.stage) && time(h.at) >= since).length;
}

const RANK = ['off', 'ok', 'warn', 'stop'];
const worst = (...states) => RANK[Math.max(...states.map((s) => RANK.indexOf(s)))];

/**
 * Where one job stands against its limits, counted from its last grant: what it charged in the budget unit since then
 * (records stamped after the grant; an unstamped one is older than any grant) and its agent runs since then.
 */
export function jobBudget(job, cfg) {
  const settings = budgetSettings(cfg);
  const usage = Array.isArray(job?.usage) ? job.usage : [];
  const charge = chargeUsage(usage, cfg?.pricing, settings.unit);
  const { grant, count: grants } = lastGrant(job);
  const since = grant ? time(grant.at) : -Infinity;
  const windowSpent = grant ? chargeUsage(usage.filter((r) => time(r?.recordedAt) >= since), cfg?.pricing, settings.unit).spent : charge.spent;
  const cap = jobCap(job, settings);
  const runs = { count: agentRuns(job, since), cap: settings.runs.job };
  runs.state = stateOf(runs.count, runs.cap, settings.warnAt);
  const spendState = stateOf(windowSpent, cap, settings.warnAt);
  return { state: worst(spendState, runs.state), spendState, unit: settings.unit, cap, windowSpent, runs, grants, ...charge, problems: settings.problems };
}

/** Where this checkout stands for the UTC day and month holding `now`: every job's records by when each was recorded, and the day's agent runs. */
export function instanceBudget(jobs, cfg, now = Date.now()) {
  const settings = budgetSettings(cfg);
  const at = new Date(now);
  const day = at.toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const inDay = [];
  const inMonth = [];
  let runs = 0;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    for (const r of Array.isArray(job?.usage) ? job.usage : []) {
      const ms = time(r?.recordedAt);
      if (!Number.isFinite(ms)) continue;
      const stamp = new Date(ms).toISOString();
      if (stamp.startsWith(month)) inMonth.push(r);
      if (stamp.startsWith(day)) inDay.push(r);
    }
    for (const h of Array.isArray(job?.history) ? job.history : []) {
      const ms = time(h?.at);
      if (AGENT_STAGES.includes(h?.stage) && Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day)) runs++;
    }
  }
  const period = (records, cap, name, resetsAt) => {
    const spent = chargeUsage(records, cfg?.pricing, settings.unit).spent;
    return { state: stateOf(spent, cap, settings.warnAt), cap, spent, period: name, resetsAt };
  };
  const nextDay = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1)).toISOString();
  const nextMonth = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)).toISOString();
  const out = {
    unit: settings.unit,
    day: period(inDay, settings.instance.day, day, nextDay),
    month: period(inMonth, settings.instance.month, month, nextMonth),
    runs: { state: stateOf(runs, settings.runs.day, settings.warnAt), cap: settings.runs.day, spent: runs, period: day, resetsAt: nextDay },
    problems: settings.problems,
  };
  out.state = worst(out.day.state, out.month.state, out.runs.state);
  return out;
}

/** Why no new job may start in this checkout, or null. */
export function instanceStop(budget) {
  const spent = ['day', 'month', 'runs'].find((p) => budget?.[p]?.state === 'stop');
  if (!spent) return null;
  const p = budget[spent];
  if (spent === 'runs') return `This checkout ran ${p.spent} agent runs today, its limit of ${p.cap} (resets ${p.resetsAt}). No new job starts; raise budget.runs.day in factory/factory.config.json to start one now.`;
  return `The ${spent} budget of this checkout is spent: ${budgetAmount(p.spent, budget.unit)} of ${budgetAmount(p.cap, budget.unit).replace('~', '')} (resets ${p.resetsAt}). No new job starts; raise budget.instance.${spent} in factory/factory.config.json to start one now.`;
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
  const amount = (n) => budgetAmount(n, budget.unit);
  const parts = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${amount(v)}`).join(', ');
  const kind = [RISKS.includes(job.risk) ? `a ${job.risk}-risk` : 'an unrated', typeof job.type === 'string' ? job.type : ''].filter(Boolean).join(' ');
  const since = budget.grants ? 'since its last approval' : 'since the job started';
  const head = budget.spendState === 'stop'
    ? `Spending cap reached: ${amount(budget.windowSpent)} ${since} against the ${amount(budget.cap).replace('~', '')} cap for ${kind} job${budget.estimated > 0 ? ` (${amount(budget.estimated)} of it estimated)` : ''}; ${amount(budget.spent)} in all.`
    : `Agent run limit reached: ${budget.runs.count} runs ${since} against the limit of ${budget.runs.cap} for one job.`;
  return { reason: `${head} By stage: ${parts(budget.byStage)}. By model: ${parts(budget.byModel)}. Approve to give it fresh limits, or reject it.`, budget };
}

/** The grant a human's approval adds: from now on the job's limits count again from zero. `spent` is kept for the record. */
export function budgetGrant(job, cfg, now = Date.now()) {
  const unit = budgetSettings(cfg).unit;
  return { at: new Date(now).toISOString(), spent: chargeUsage(job?.usage, cfg?.pricing, unit).spent, unit };
}
