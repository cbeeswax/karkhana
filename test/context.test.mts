// The context report (#472): what each stage's tool calls read into an agent's context, measured from its transcript
// by kind of call (factory/lib/core/spend/context-fill.mts), never by the text that came back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTEXT_TOP,
  contextKey,
  contextReport,
  transcriptContext,
  usageRecords,
} from '../factory/lib/core.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

const ROOT = 'C:/work/shop';

test('contextKey names what a call read or ran, never the text: job files, repository files, shell commands, searches', () => {
  const cases: [[string, unknown], string][] = [
    [['Read', { file_path: 'C:\\work\\shop\\factory\\jobs\\12-split\\spec.md' }], 'job:spec.md'],
    [['Read', { file_path: '/home/a/shop/factory/jobs/12-split/gate-3.md' }], 'job:gate-N.md'],
    [['Read', { file_path: '/home/a/shop/factory/jobs/12-split/review-2-code.md', offset: 10 }], 'job:review-N-code.md (part)'],
    [['Read', { file_path: 'C:/work/shop/.factory/worktrees/12-split/src/split.js', limit: 40 }], 'repo:src/split.js (part)'],
    [['Read', { file_path: 'C:\\Work\\Shop\\factory\\REVIEW_CONTRACT.md' }], 'repo:factory/REVIEW_CONTRACT.md'],
    [['Read', { file_path: '/tmp/other/notes.txt' }], 'outside'],
    [['Bash', { command: 'cd "C:/work/shop" && sed -n 1,80p src/split.js' }], 'shell:sed'],
    [['Bash', { command: 'cd /x; cd y && git diff main...HEAD' }], 'shell:git diff'],
    [['Bash', { command: 'node factory/bin/job.mjs status 12' }], 'shell:node job.mjs'],
    [['Bash', { command: 'node --test test/a.test.js' }], 'shell:node --test'],
    [['Bash', { command: 'npm run bench' }], 'shell:npm run bench'],
    [['Bash', { command: '/usr/bin/grep -rn x .' }], 'shell:grep'],
    [['Bash', { command: '' }], 'shell'],
    [['PowerShell', { command: 'Get-Content x' }], 'shell:Get-Content'],
    [['Grep', { pattern: 'x' }], 'search'],
    [['Glob', { pattern: '**/*.js' }], 'search'],
    [['Write', { file_path: 'a' }], 'tool:Write'],
    [['Bash', { command: 'echo "a|b"' }], 'shell:echo'],
    [['Bash', { command: '$(printf x)' }], 'other'],
    [['Read', null], 'outside'],
  ];
  for (const [[name, input], want] of cases) assert.equal(contextKey(name, input, [ROOT]), want, `${name} ${JSON.stringify(input)}`);
});

// A transcript of two assistant messages, each with a tool call, and their results; a third call belongs to a message
// outside the slice.
const line = (o: unknown): string => JSON.stringify(o);
const assistant = (id: string, uses: [string, string, unknown][]) => line({ type: 'assistant', message: { id, content: uses.map(([tid, name, input]) => ({ type: 'tool_use', id: tid, name, input })) } });
const result = (tid: string, content: unknown) => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: tid, content }] } });
const TRANSCRIPT = [
  assistant('msg_1', [['t1', 'Read', { file_path: 'C:/work/shop/factory/jobs/12-split/spec.md' }], ['t2', 'Bash', { command: 'sed -n 1,9p a.js' }]]),
  result('t1', 'x'.repeat(500)),
  result('t2', [{ type: 'text', text: 'y'.repeat(120) }]),
  'not json',
  assistant('msg_2', [['t3', 'Bash', { command: 'sed -n 9,20p a.js' }], ['t4', 'Read', { file_path: 'C:/work/shop/shot.png' }]]),
  result('t3', 'z'.repeat(80)),
  result('t4', [{ type: 'image', source: { type: 'base64', data: 'A'.repeat(300) } }]),
  assistant('msg_old', [['t5', 'Bash', { command: 'cat huge.log' }]]),
  result('t5', 'w'.repeat(9999)),
];

test('transcriptContext sums each counted tool result by kind, only for calls in the slice, largest first', () => {
  const c = transcriptContext(TRANSCRIPT, new Set(['msg_1', 'msg_2']), [ROOT]);
  assert.deepEqual(c, {
    toolChars: 1000,
    calls: 4,
    top: [
      { key: 'job:spec.md', chars: 500, calls: 1 },
      { key: 'repo:shot.png', chars: 300, calls: 1 },
      { key: 'shell:sed', chars: 200, calls: 2 },
    ],
  });
  assert.deepEqual(transcriptContext(TRANSCRIPT, ['msg_old']).top, [{ key: 'shell:cat', chars: 9999, calls: 1 }]);
  assert.deepEqual(transcriptContext(null, null), { toolChars: 0, calls: 0, top: [] });
  const many = Array.from({ length: CONTEXT_TOP + 3 }, (_, i) => [assistant(`m${i}`, [[`u${i}`, 'Bash', { command: `tool${i} x` }]]), result(`u${i}`, 'q'.repeat(i + 1))]).flat();
  const kept = transcriptContext(many, Array.from({ length: CONTEXT_TOP + 3 }, (_, i) => `m${i}`));
  assert.equal(kept.top.length, CONTEXT_TOP);
  assert.equal(kept.top[0]?.key, `shell:tool${CONTEXT_TOP + 2}`);
});

test('usageRecords puts the context on the first record of a run only, and contextReport pools it by stage with shares', () => {
  const messages = [
    { id: 'msg_1', at: '2026-12-20T00:00:00Z', model: 'claude-opus-5-5', input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cacheWrite1h: 0 },
    { id: 'msg_2', at: '2026-12-20T00:01:00Z', model: 'claude-sonnet-5-5', input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cacheWrite1h: 0 },
  ];
  const context = transcriptContext(TRANSCRIPT, new Set(['msg_1', 'msg_2']), [ROOT]);
  // The messages carry no fast, usGeo or version, which a parsed transcript always has: the type refuses them.
  const records = untyped(usageRecords, messages, { stage: 'grill', session: 's', agent: 'a', context, now: '2026-12-20T00:02:00Z' });
  assert.ok(Array.isArray(records));
  const list: unknown[] = records;
  assert.deepEqual(list.map((r) => isPlain(r) && Object.hasOwn(r, 'context')), [true, false]);
  assert.deepEqual(dig(list[0], 'context'), context);
  const jobs = [
    { usage: list },
    { usage: [{ stage: 'grill', context: { toolChars: 1000, calls: 1, top: [{ key: 'job:spec.md', chars: 1000, calls: 1 }] } }] },
    { usage: [{ stage: 'build', context: { toolChars: 10, calls: 1, top: [{ key: 'shell:sed', chars: 10, calls: 1 }] } }, { stage: 'build', context: { toolChars: -1, top: [] } }, { stage: 'build' }] },
    { usage: [{ stage: 'grill', context: { toolChars: 5, calls: 1, top: [{ key: 'bad\nkey', chars: 5, calls: 1 }] } }] },
  ];
  const report = contextReport(jobs);
  assert.deepEqual([report.runs, report.toolChars], [4, 2015]);
  assert.deepEqual(report.byStage.build, { runs: 1, toolChars: 10, top: [{ key: 'shell:sed', chars: 10, calls: 1, share: 1 }] });
  const grill = report.byStage.grill;
  assert.ok(grill);
  assert.deepEqual(grill.top[0], { key: 'job:spec.md', chars: 1500, calls: 2, share: 0.748 });
  assert.ok(!grill.top.some((t) => t.key.includes('\n')), 'a key not of the safe shape is left out');
  assert.deepEqual(contextReport(null), { runs: 0, toolChars: 0, byStage: {} });
});
