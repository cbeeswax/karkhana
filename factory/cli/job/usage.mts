// Part of the job program (factory/cli/job.mts): the usage command and the spend report status and stats print (#582).
import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  RESUME_STAGES,
  TRANSCRIPT_ID,
  atlasHash,
  briefFileFor,
  changedLines,
  explainSpend,
  findMark,
  fmtTokens,
  parseTranscriptUsage,
  resolveRunIdentity,
  runsByStage,
  sliceAfterMark,
  summarizeUsage,
  transcriptContext,
  usagePasses,
  usageRecords,
} from '../../lib/core.mts';
import {
  JOBS_DIR,
  ROOT,
  jobDir,
  saveJob,
} from '../../lib/env.mts';
import { dig, isPlain } from '../../lib/core/values.mts';
import { flagText } from './args.mts';
import { cfg, fail, say } from './session.mts';
import { listJobs, loadJob } from './jobs.mts';
import type { Job } from '../../lib/core/types.mts';
import type { SpendCause, SpendGroup, SpendReport, SpendRules, SpendVerdict, UsageBucket, UsagePass } from '../../lib/core/spend/index.mts';
import type { Args, FlagValue } from './args.mts';
import type { JobRecord, ListedJob } from './jobs.mts';

const USAGE_HELP = 'Usage: usage <job> --stage <name> (--transcript <file> | --tokens <n> [--model <model>]) [--ms <n>] [--agent <name>] [--cli <name>] [--cli-version <v>]';
// A subagent's meta file holds two short fields; anything larger or odd is treated as absent.
const META_MAX_BYTES = 65536;

// The transcript's key, from its path alone: `<session>/subagents/[...]/agent-<id>.jsonl` is a subagent
// run, `<session>.jsonl` the main session. Read with basename/dirname so either separator works on Windows.
// Ids of any other shape are refused, so the key stored in job.json is always a short opaque id.
function transcriptKey(file: string): { session: string; agent: string | null } | null {
  const base = basename(file);
  const ids = (key: { session: string; agent: string | null }): { session: string; agent: string | null } | null => (TRANSCRIPT_ID.test(key.session) && (key.agent === null || TRANSCRIPT_ID.test(key.agent)) ? key : null);
  const agent = /^agent-(.+)\.jsonl$/.exec(base);
  if (agent) {
    for (let dir = dirname(resolve(file)); dirname(dir) !== dir; dir = dirname(dir)) {
      if (basename(dir) === 'subagents') return ids({ session: basename(dirname(dir)), agent: agent[1] ?? '' });
    }
    return null;
  }
  const main = /^(.+)\.jsonl$/.exec(base);
  return main && base !== 'journal.jsonl' ? ids({ session: main[1] ?? '', agent: null }) : null;
}

// The bytes of `file` when it is a regular file (not a link, folder or device) of at most `max` bytes, else null.
// Never throws, and says nothing: a missing or odd file only means a value is recorded as unknown.
function regularFileBytes(file: string, max = Infinity): Buffer | null {
  try {
    const st = lstatSync(file);
    return st.isFile() && st.size <= max ? readFileSync(file) : null;
  } catch { return null; }
}

// The agent type a subagent transcript's `agent-<id>.meta.json` names, or undefined. Only that field is read.
function metaAgentType(transcript: string, agent: string): unknown {
  const bytes = regularFileBytes(join(dirname(transcript), `agent-${agent}.meta.json`), META_MAX_BYTES);
  if (!bytes) return undefined;
  try {
    const meta: unknown = JSON.parse(bytes.toString('utf8'));
    return isPlain(meta) && Object.hasOwn(meta, 'agentType') ? meta.agentType : undefined;
  } catch { return undefined; }
}

// Who ran the agent: resolveRunIdentity over the flags, the transcript's values and the hash of the stage's brief.
// Each warning is printed; nothing else is.
function runIdentityFor(job: JobRecord, flags: Record<string, FlagValue>, transcript: { agentType: unknown; version: unknown } | null) {
  const brief = briefFileFor(flags.stage);
  const bytes = brief && regularFileBytes(join(JOBS_DIR, job.id, brief));
  const { identity, warnings } = resolveRunIdentity({
    flags: { agent: flags.agent, cli: flags.cli, cliVersion: flags['cli-version'] },
    transcript,
    briefHash: bytes ? atlasHash(bytes) : null,
  });
  for (const w of warnings) say(w);
  return identity;
}

// A bucket's cost; one with unpriced tokens beside a priced part is marked, never shown as complete.
const fmtCost = (b: UsageBucket): string => (b.cost === null ? 'unpriced' : `~$${b.cost.toFixed(2)}${Object.keys(b.unpriced).length ? ' + unpriced' : ''}`);

// Records what an agent run, or the orchestrator's own session, spent. With --transcript, only the
// messages after the newest record of the same transcript are counted, so nothing is charged twice.
// The path is never stored or printed to stdout: it holds the user's home folder name.
// --agent, --cli and --cli-version name who ran it; resolveRunIdentity in core.mts decides what is stored.
export const usageCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  const hasTranscript = flags.transcript !== undefined;
  if (!flags.stage || flags.stage === true || hasTranscript === (flags.tokens !== undefined)) fail(USAGE_HELP);
  const ms = Number(flags.ms) || null;
  const now = new Date().toISOString();
  if (!hasTranscript) {
    const tokens = flags.tokens === true ? NaN : Number(flags.tokens);
    if (!Number.isFinite(tokens)) fail(USAGE_HELP);
    const identity = runIdentityFor(job, flags, null);
    job.usage.push({ stage: flags.stage, model: flags.model || 'unknown', tokens, ms, source: 'legacy', identity, recordedAt: now });
    saveJob(job);
    return say(`Recorded ${tokens} tokens for ${flags.stage}.`);
  }
  const transcript = flagText(flags.transcript) ?? '';
  const key = flags.transcript === true ? null : transcriptKey(transcript);
  if (!key) fail(`${USAGE_HELP}\nThe transcript's name is not one this command reads: expected <session>.jsonl or <session>/subagents/agent-<id>.jsonl, with ids of letters, digits, _ and - only.`);
  let text: string;
  // Only the file name and the error code: the folder holds the user's home folder name.
  try { text = readFileSync(transcript, 'utf8'); } catch (e) { fail(`Cannot read transcript ${basename(transcript)}: ${dig(e, 'code') || 'unreadable'}`); }
  const parsed = parseTranscriptUsage(text.split(/\r?\n/));
  if (!parsed.usageLines) fail('no usage found in transcript; has the format changed?');
  if (parsed.skipped) say(`Warning: skipped ${parsed.skipped} transcript lines that are not JSON or whose id, model or time is not of the expected shape; their usage is not counted.`);
  const mark = findMark(listJobs(), key.session, key.agent);
  const { messages, fallback, noTime } = sliceAfterMark(parsed.messages, mark);
  if (noTime) fail('The last recorded message of this transcript is no longer in it, and its time is unknown; nothing recorded.');
  if (fallback) say(`Warning: the last recorded message is no longer in the transcript; counting messages after ${mark?.lastAt}.`);
  if (!messages.length) return say(mark ? `No new usage since ${mark.lastAt}.` : 'No new usage in the transcript.');
  const agentType = key.agent === null ? undefined : metaAgentType(transcript, key.agent);
  const identity = runIdentityFor(job, flags, { agentType, version: messages.at(-1)?.version });
  // What the slice's tool calls read into context, by kind (#472): sizes and kinds only, never the text.
  const context = transcriptContext(text.split(/\r?\n/), new Set(messages.map((m) => m.id)), [ROOT]);
  const records = usageRecords(messages, { stage: flags.stage, ...key, ms, identity, context, now });
  job.usage.push(...records);
  saveJob(job);
  const parts = records.map((r) => `${r.model} in ${fmtTokens(r.input)} out ${fmtTokens(r.output)} cache read ${fmtTokens(r.cacheRead)} cache write ${fmtTokens(r.cacheWrite)}`);
  say(`Recorded ${messages.length} messages for ${flags.stage}: ${parts.join('; ')}`);
};

// The cost of each pass of the spec and build stages, numbered within its stage, e.g. `  passes: build 1 ~$0.40,
// 2 continued ~$0.20`; null unless some stage has two passes or more.
function passesLine(job: ListedJob): string | null {
  const passes = usagePasses(job.usage, cfg.pricing);
  const byStage = RESUME_STAGES.map((stage): [string, UsagePass[]] => [stage, passes.filter((p) => p.stage === stage)]).filter(([, list]) => list.length);
  if (!byStage.some(([, list]) => list.length > 1)) return null;
  const pass = (p: UsagePass, i: number): string => `${i + 1}${p.kind === 'first' ? '' : ` ${p.kind}`} ${fmtCost(p)}`;
  return `  passes: ${byStage.map(([stage, list]) => `${stage} ${list.map(pass).join(', ')}`).join('; ')}`;
}

// One job's spend, as `status` prints it: lines with nothing to show are left out.
export function usageLines(job: ListedJob): string[] {
  const { total, byStage, byModel, byCli } = summarizeUsage(job.usage, cfg.pricing);
  const lines = changedLines(job);
  const spent = (buckets: Record<string, UsageBucket>): string => Object.entries(buckets).filter(([, b]) => b.messages > 0).map(([name, b]) => `${name} ${fmtCost(b)}`).join(', ');
  const out: string[] = [];
  if (total.cost !== null) {
    const pricingAsOf = dig(cfg.pricing, 'asOf');
    const asOf = pricingAsOf ? ` (pricing ${pricingAsOf})` : '';
    const per = lines ? ` · ~$${(total.cost / lines).toFixed(3)} per changed line (${lines})` : '';
    out.push(`cost:   ${fmtCost(total)} at standard rates${asOf}${per}`);
  }
  if (total.messages) {
    out.push(`tokens: in ${fmtTokens(total.input)} · out ${fmtTokens(total.output)} · cache read ${fmtTokens(total.cacheRead)} · cache write ${fmtTokens(total.cacheWrite)}`);
    if (total.premiumMessages) out.push(`  premium: ${total.premiumMessages} messages at fast or US-only rates, priced at standard rates`);
    out.push(`  by stage: ${spent(byStage)}`, `  by model: ${spent(byModel)}`, `  by CLI: ${spent(byCli)}`);
  }
  const unpriced = Object.entries(total.unpriced);
  if (unpriced.length) out.push(`  unpriced: ${unpriced.map(([model, n]) => `${model} ${fmtTokens(n)} tokens`).join(', ')}`);
  if (total.legacyTokens) out.push(`  legacy, unsplit: ${fmtTokens(total.legacyTokens)} tokens${total.legacyCost === null ? '' : ` (~$${total.legacyCost.toFixed(2)} at the old flat rate)`}`);
  const runs = runsByStage(job.usage);
  if (runs.length) {
    out.push('  runs:');
    for (const r of runs) {
      const version = r.cliVersion === 'unknown' ? '' : ` ${r.cliVersion}`;
      out.push(`    ${r.stage} ${r.agent} on ${r.models.join(', ')} via ${r.cli}${version} (${r.runs} run${r.runs === 1 ? '' : 's'})`);
    }
  }
  const passes = passesLine(job);
  if (passes) out.push(passes);
  return out.length ? out : ['usage: none recorded'];
}

// A job id that names one directory under factory/jobs, and nothing above or beside it.
const JOB_DIR_NAME = /^[A-Za-z0-9._-]+$/;

// The size in bytes of each job's brief.md, null when it is missing or not a regular file; by job id, as own keys.
function briefBytes(jobs: readonly Job[]): Record<string, number | null> {
  const size = (id: string): number | null => {
    try {
      const st = lstatSync(join(jobDir(id), 'brief.md'));
      return st.isFile() ? st.size : null;
    } catch {
      return null;
    }
  };
  const ids = jobs.map((j) => j?.id).filter((id): id is string => typeof id === 'string' && JOB_DIR_NAME.test(id) && id !== '.' && id !== '..');
  return Object.fromEntries(ids.map((id) => [id, size(id)]));
}

// The one overspend report status and stats both read.
export const spendReport = (jobs: readonly Job[]): SpendReport => explainSpend(jobs, cfg.pricing, { briefBytes: briefBytes(jobs) });

const usd = (n: number): string => `~$${n.toFixed(2)}`;
const fmtTokenCount = (n: number): string => fmtTokens(Math.round(n));
const fmtShare = (n: number | null): string => (n === null ? 'none' : `${Math.round(n * 100)}%`);
const NOT_JUDGED_TEXT = { 'no-usage': 'no usage recorded', legacy: 'usage holds legacy records', unpriced: 'usage not fully priced' };

// What a spend group is, after "<N> merged <type> jobs".
function groupText({ band, fallback }: SpendGroup): string {
  const sized = band !== 'unsized';
  if (!fallback) return sized ? ` of ${band} size` : ' with no recorded size';
  return sized ? ` (any size: too few ${band} ones)` : ' (any size: this job has no recorded size)';
}

// One cause of an overspent job, after its number.
function causeText(c: SpendCause): string {
  switch (c.kind) {
    case 'stage': return `${c.stage} stage ${usd(c.cost)} against ${usd(c.norm)} (+$${c.excess.toFixed(2)}): ${c.visits} visits, passes ${c.passes.first} first, ${c.passes.fresh} fresh, ${c.passes.continued} continued`;
    case 'spec-rounds': return `spec rounds: ${c.rounds} against ${c.norm} (+${c.extra})`;
    case 'rework-rounds': {
      const fails = Object.entries(c.reviewerFails).map(([name, n]) => `${name} ${n}`).join(', ');
      return `rework rounds: ${c.rounds} against ${c.norm} (+${c.extra})${fails ? `; reviewer fails: ${fails}` : ''}${c.baseRounds > 0 ? `; base rounds ${c.baseRounds}` : ''}${c.reopenedRule === null ? '' : `; reopened by ${c.reopenedRule}`}`;
    }
    case 'gate-failures': return `gate failures: ${c.failures} against ${c.norm} (+${c.extra})`;
    case 'fresh-passes': return `fresh passes: ${c.fresh} against ${c.norm} (${usd(c.freshCost)}), ${c.continued} continued`;
    case 'sloppy-work': return `sloppy work: ${c.total} against ${c.norm}: ${c.byKind.map((row) => `${row.kind} (${row.stage}) x${row.count}`).join(', ')}`;
    case 'brief-size': return `brief: ${Math.round(c.bytes)} bytes against ${Math.round(c.norm)}`;
    default: return `input: ${fmtTokenCount(c.inputTokens)} tokens against ${fmtTokenCount(c.norm)}, cache-read share ${fmtShare(c.cacheReadShare)} against ${fmtShare(c.normShare)}${c.maxContext === null ? '' : `, largest context ${fmtTokenCount(c.maxContext)} tokens`}`;
  }
}

// One job's overspend verdict, as `status` prints it under its usage; `rules` are those of the report it came from.
export function spendLines(verdict: SpendVerdict | null | undefined, rules: SpendRules): string[] {
  if (!verdict) return [];
  const { status, why, group, cost, median } = verdict;
  if (verdict.status === 'not-judged') return [`spend:  not judged, ${NOT_JUDGED_TEXT[verdict.why]}`];
  if (why === 'no-type') return ['spend:  no norm, the job has no type'];
  if (why === 'too-few') return [`spend:  no norm, only ${group?.jobs} merged ${group?.type} jobs to compare with (fewer than ${rules.minGroup})`];
  // explainSpend gives a judged job its group, cost and median.
  if (!group || cost === null || median === null) return [];
  const of = `${usd(median)} of ${group.jobs} merged ${group.type} jobs${groupText(group)}`;
  if (status === 'within') return [`spend:  within the norm, ${usd(cost)} against a median ${of}`];
  const ratio = median > 0 ? `is ${(cost / median).toFixed(1)}x the median` : 'is above the median';
  return [
    `spend:  overspent, ${usd(cost)} ${ratio} ${of}, ${usd(Number(verdict.excess))} over${verdict.finished ? '' : ' so far'}`,
    ...verdict.causes.map((c, i) => `  ${i + 1}. ${causeText(c)}`),
  ];
}
