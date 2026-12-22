// Fixture TL1 of the job timeline spec (#106): one merged job with a rework round, a hold and human feedback.
// Shared by test/core.test.mjs and test/dashboard.test.mts. It runs nothing on its own.
export const PRICING = { models: { 'model-a': { input: 1, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } } };
const at = (hm: string): string => `2026-12-01T${hm}:00.000Z`;
export const TL1 = {
  id: '7-demo', title: 'Demo job', stage: 'merged', round: 2, gateFailures: 0, mergedBy: 'human', filesChanged: 3,
  createdAt: at('10:00'), worktree: '/home/someone/wt/7-demo',
  history: [
    { stage: 'intake', at: at('10:00') },
    { stage: 'spec', at: at('10:05') },
    { stage: 'grill', at: at('10:15') },
    { stage: 'spec', at: at('10:20'), note: 'spec has gaps: see grill-1.md' },
    { stage: 'build', at: at('10:30') },
    { stage: 'gate', at: at('10:50') },
    { stage: 'review', at: at('10:52') },
    { stage: 'build', at: at('11:00'), note: 'rework after review: qa' },
    { stage: 'needs-human', at: at('11:20'), note: 'Blocked by an agent. See the job files.' },
    { stage: 'build', at: at('11:30'), note: 'human feedback 1' },
    { stage: 'review', at: at('11:35') },
    { stage: 'approve', at: at('11:40') },
    { stage: 'merged', at: at('11:45'), note: 'merged by human' },
  ],
  usage: [
    { stage: 'spec', model: 'model-a', source: 'transcript', input: 1000, output: 2000, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 2, run: 'sess-1:agent-1:msg-9', slice: { session: 'sess-1', agent: 'agent-1', firstMessageId: 'msg-1', lastMessageId: 'msg-9', lastAt: at('10:13'), lastContext: 3000 }, ms: null, recordedAt: at('10:14') },
    { stage: 'spec', model: 'model-a', source: 'transcript', input: 500, output: 500, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, ms: null, recordedAt: at('10:31') },
    { stage: 'review-qa', model: 'model-b', source: 'transcript', input: 100, output: 100, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, ms: null, recordedAt: at('10:55') },
    { stage: 'build', model: 'opus', tokens: 5000, ms: null, at: at('10:40') },
    { stage: 'orchestrator', model: 'model-a', source: 'transcript', input: 10, output: 10, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, ms: null, recordedAt: at('11:01') },
    { stage: 'build', model: 'model-a', source: 'transcript', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, ms: null, recordedAt: at('09:00') },
    null,
  ],
  verdicts: {
    1: { code: { verdict: 'pass', at: at('10:55'), summary: 'fine' }, qa: { verdict: 'fail', at: at('10:58'), summary: 'AC3 has no test' } },
    2: { qa: { verdict: 'pass', at: at('11:36'), summary: '' } },
    3: { code: { verdict: 'pass' } },
  },
  sloppyWork: [
    { kind: 'run-claim-unbacked', stage: 'build', round: 1, at: at('10:52'), detail: '1 claim, line 4' },
    { kind: 'gate-stall', stage: 'build', round: 1, at: null },
    7,
  ],
  approval: { decidedBy: 'code', recommendation: null, reason: '', escalations: ['Touches protected paths: factory/lib/core.mts'], round: 2, at: at('11:41') },
};
export const TL1_FILES = ['brief.md', 'build-1.md', 'build-2.md', 'decision.md', 'design.md', 'feedback-1.md', 'feedback-2.md', 'gate-1.md', 'grill-1.md', 'intake.md', 'issue.md', 'pr.md', 'review-1-qa.md', 'spec-1.md', 'spec.md'];
