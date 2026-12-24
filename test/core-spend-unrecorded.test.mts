// Unit tests of factory/lib/core/spend/unrecorded.mts (#650): which runs of a job's sessions no usage record holds, and
// the job and stage each is charged to. Every transcript line here is synthetic; no id comes from a real transcript.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTranscriptUsage,
  sessionsToSweep,
  transcriptNeedsReading,
  unrecordedLine,
  unrecordedRecords,
  unrecordedRuns,
  unrecordedTotals,
  usageRecords,
} from '../factory/lib/core.mts';
import { usageLine } from './core-spend-fixtures.mts';
import type { Job } from '../factory/lib/core/types.mts';
import type { SessionTranscript, UnrecordedRun } from '../factory/lib/core/spend/index.mts';

const prompt = (text: string): string => JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text }] } });
// Each message counts 1 + 2 + 3 + 4 = 10 tokens; times rise with the message's number.
const msg = (id: string, n: number): string => usageLine(id, { at: `2026-12-01T10:00:${String(n).padStart(2, '0')}.000Z` });
const main = (session: string, ...lines: string[]): SessionTranscript => ({ session, agent: null, agentType: undefined, lines });
const sub = (session: string, agent: string, agentType: unknown, ...lines: string[]): SessionTranscript => ({ session, agent, agentType, lines });
// A job whose usage records the slice `ids` of transcript (session, agent), recorded at `at`.
const recorded = (id: string, session: string, agent: string | null, lines: string[], at = '2026-12-01T11:00:00.000Z'): Job => ({
  id, usage: usageRecords(parseTranscriptUsage(lines).messages, { stage: 'orchestrator', session, agent, now: at }),
});
const brief = (runs: UnrecordedRun[]) => runs.map((r) => [r.job, r.stage, r.session, r.agent, r.messages.map((m) => m.id).join(','), r.tokens]);

test('a session with no record is charged to the job of the command it runs in, and only when it is the current session', () => {
  const t = [main('s1', prompt('go'), msg('o1', 1), msg('o2', 2))];
  const jobs: Job[] = [{ id: 'job-a', usage: [] }];
  assert.deepEqual(brief(unrecordedRuns({ jobs, current: { session: 's1', job: 'job-a' }, transcripts: t })), [['job-a', 'orchestrator', 's1', null, 'o1,o2', 20]]);
  assert.deepEqual(brief(unrecordedRuns({ jobs, current: null, transcripts: t })), [[null, 'orchestrator', 's1', null, 'o1,o2', 20]]);
  assert.deepEqual(brief(unrecordedRuns({ jobs, current: { session: 'other', job: 'job-a' }, transcripts: t })), [[null, 'orchestrator', 's1', null, 'o1,o2', 20]]);
});

test('the main session\'s messages after its mark go to the job of its newest record, never counted twice', () => {
  const lines = [msg('o1', 1), msg('o2', 2)];
  const jobs = [recorded('job-a', 's1', null, lines, '2026-12-01T11:00:00.000Z'), recorded('job-b', 's1', null, [msg('o9', 9)], '2026-12-01T10:30:00.000Z')];
  const t = [main('s1', ...lines, msg('o3', 3))];
  // The mark is job-a's record (the newest): only o3 is new, charged to job-a even when another job's command runs.
  assert.deepEqual(brief(unrecordedRuns({ jobs, current: { session: 's1', job: 'job-b' }, transcripts: t })), [['job-a', 'orchestrator', 's1', null, 'o3', 10]]);
  assert.deepEqual(unrecordedRuns({ jobs, current: null, transcripts: [main('s1', ...lines)] }), [], 'nothing new');
});

test('a subagent is charged by the job its first prompt names, its stage by its agent type', () => {
  const ids = ['job-a', 'job-a.2', 'job-b'];
  const jobs: Job[] = ids.map((id) => ({ id, usage: [] }));
  const current = { session: 's1', job: 'job-b' };
  const runs = unrecordedRuns({ jobs, current, transcripts: [
    sub('s1', 'a1', 'factory-builder', prompt('Build job job-a now.'), msg('b1', 1)),
    sub('s1', 'a2', 'karkhana:factory-reviewer-qa', prompt('Review job-a.2'), msg('r1', 2)),
    sub('s1', 'a3', 'factory-spec', prompt('Specs for job-a and job-b'), msg('p1', 3)),
    sub('s1', 'a4', 'Explore', prompt('look around'), msg('x1', 4)),
    sub('s1', 'a5', 'factory-planner', prompt('rank job-a'), msg('n1', 5)),
    sub('s1', 'a6', 'factory-grill', msg('g1', 6)),
  ] });
  assert.deepEqual(brief(runs), [
    ['job-a', 'build', 's1', 'a1', 'b1', 10],
    ['job-a.2', 'review', 's1', 'a2', 'r1', 10],
    [null, 'spec', 's1', 'a3', 'p1', 10],
    ['job-b', 'other', 's1', 'a4', 'x1', 10],
    ['job-b', 'grill', 's1', 'a6', 'g1', 10],
  ], 'a whole-word id (job-a is not job-a.2), several ids is no job, none falls back to the session, a planner is never charged');
});

test('a subagent killed before it was recorded is picked up after its mark, and a lost mark with no time is left out', () => {
  const lines = [prompt('Build job-a'), msg('b1', 1), msg('b2', 2)];
  const jobs = [recorded('job-a', 's1', 'k1', lines.slice(0, 2))];
  assert.deepEqual(brief(unrecordedRuns({ jobs, current: null, transcripts: [sub('s1', 'k1', 'factory-builder', ...lines)] })), [['job-a', 'build', 's1', 'k1', 'b2', 10]]);
  const lost: Job[] = [{ id: 'job-a', usage: [{ source: 'transcript', slice: { session: 's1', agent: 'k1', lastMessageId: 'gone', lastAt: '' }, recordedAt: '2026-12-01T11:00:00.000Z' }] }];
  assert.deepEqual(unrecordedRuns({ jobs: lost, current: null, transcripts: [sub('s1', 'k1', 'factory-builder', ...lines)] }), []);
});

test('sessionsToSweep names the job\'s recorded sessions then the current one; transcriptNeedsReading skips a file its record covers', () => {
  const jobs = [recorded('job-a', 's1', null, [msg('o1', 1)]), recorded('job-a', 's2', 'x', [msg('b1', 2)]), recorded('job-b', 's3', null, [msg('o2', 3)])];
  assert.deepEqual(sessionsToSweep(jobs, 'job-a', 's9'), ['s1', 's2', 's9']);
  assert.deepEqual(sessionsToSweep(jobs, 'job-a', 's1'), ['s1', 's2']);
  assert.deepEqual(sessionsToSweep(jobs, 'job-b', 'bad id!'), ['s3']);
  assert.equal(transcriptNeedsReading(jobs, 's1', null, '2026-12-01T10:59:00.000Z'), false);
  assert.equal(transcriptNeedsReading(jobs, 's1', null, '2026-12-01T11:00:01.000Z'), true);
  assert.equal(transcriptNeedsReading(jobs, 's1', 'never', '2026-12-01T10:00:00.000Z'), true, 'no record yet');
});

test('unrecordedRecords writes what usage --transcript would, as the orchestrator or the meta file\'s agent, with no brief hash', () => {
  const [orch, build] = unrecordedRuns({ jobs: [{ id: 'job-a', usage: [] }], current: { session: 's1', job: 'job-a' }, transcripts: [
    main('s1', msg('o1', 1)),
    sub('s1', 'a1', 'factory-builder', prompt('job-a'), usageLine('b1', { at: '2026-12-01T10:00:05.000Z', version: '9.9.9' })),
  ] });
  if (!orch || !build) throw new Error('two runs expected');
  const facts = { cli: 'claude-code', root: '/repo', now: '2026-12-02T00:00:00.000Z' };
  const [o] = unrecordedRecords(orch, facts);
  const [b] = unrecordedRecords(build, facts);
  assert.deepEqual([o?.stage, o?.identity, o?.ms, o?.slice.session, o?.slice.agent, o?.recordedAt], ['orchestrator', { agent: 'orchestrator', cli: 'claude-code', cliVersion: 'unknown', briefHash: null }, null, 's1', null, facts.now]);
  assert.deepEqual([b?.stage, b?.identity, b?.run], ['build', { agent: 'factory-builder', cli: 'claude-code', cliVersion: '9.9.9', briefHash: null }, 's1:a1:b1']);
});

test('unrecordedTotals and unrecordedLine split what a job is charged from what no job can be told for', () => {
  const runs = unrecordedRuns({ jobs: [{ id: 'job-a', usage: [] }], current: { session: 's1', job: 'job-a' }, transcripts: [
    main('s1', msg('o1', 1), msg('o2', 2)),
    main('s2', msg('o3', 3)),
  ] });
  assert.deepEqual(unrecordedTotals(runs), { tokens: 20, runs: 1, noJobTokens: 10, noJobRuns: 1 });
  assert.equal(unrecordedLine(runs, 'job-a'), '  unrecorded: 20 tokens in 1 run not recorded yet; the job\'s next command records them; 10 tokens in 1 run of its sessions that no job can be told for');
  assert.equal(unrecordedLine([], 'job-a'), null);
  assert.equal(unrecordedLine(runs.filter((r) => r.job === 'job-a'), 'job-b'), null, 'another job\'s runs are not shown');
});
