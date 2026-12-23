// Tests of the commands area (factory/lib/core/commands/gate-base.mts, #588): what the gate decides about a moved base
// and about one more failure, without a repository: whether it merges, what a conflicted merge does, what a conflict
// it does not resolve writes, and where the attribution check starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BENCH_MARKERS,
  DEFAULT_CONFIG,
  attributionExemptHead,
  attributionListFailed,
  decideGateBaseConflict,
  decideGateBaseStart,
  decideGateConflict,
  decideGateFailed,
  failureSignature,
  gateConflictRecord,
  recordsAttribution,
  refusedText,
  renderedFiles,
} from '../factory/lib/core.mts';
import type { CommandJob, GateBaseInput } from '../factory/lib/core/commands/index.mts';

const HEAD = 'a'.repeat(40);
const TIP = 'b'.repeat(40);

/** A job in gate, round 1, with no failure yet; any field changed. */
function job(more: Record<string, unknown> = {}): CommandJob & { baseRef: string; gateFailures: number } {
  return { id: 'j-1', stage: 'gate', round: 1, specRound: 1, baseRef: 'main', branch: 'factory/j-1', gateFailures: 0, ...more };
}

/** `fn(j)`, checked not to change the job it was given. */
function unchanged<J extends CommandJob, T>(j: J, fn: (j: J) => T): T {
  const before = structuredClone(j);
  const out = fn(j);
  assert.deepEqual(j, before, 'the job is not changed');
  return out;
}

const MOVED: GateBaseInput = { baseInHead: false, dirty: false, ahead: 1, merge: null };

test('decideGateBaseStart merges a moved base with the gate trailers, but not into a dirty tree, an empty branch or above an unattributed commit (#588)', () => {
  const start = (facts: GateBaseInput, unattributed = 0) => unchanged(job(), (j) => decideGateBaseStart(j, { facts, unattributed }));
  assert.deepEqual(start(MOVED), { kind: 'merge', message: 'Merge main into factory/j-1\n\nFactory-Job: j-1\nFactory-Stage: gate' });
  assert.deepEqual(start({ ...MOVED, baseInHead: true }), { kind: 'gate' });
  assert.deepEqual(start({ ...MOVED, dirty: true }), { kind: 'gate' });
  assert.deepEqual(start({ ...MOVED, ahead: 0 }), { kind: 'gate' });
  assert.deepEqual(start(MOVED, 1), { kind: 'gate' });
});

const ALL = { 1: '100644', 2: '100644', 3: '100644' };
const IMPORT_CONFLICT = "import {\n  alpha,\n<<<<<<< HEAD\n  beta,\n||||||| base\n=======\n  charlie,\n>>>>>>> main\n  delta,\n} from './lib/core.mts';\n\nexport const x = alpha;\n";
const RESOLVED = "import {\n  alpha,\n  beta,\n  charlie,\n  delta,\n} from './lib/core.mts';\n\nexport const x = alpha;\n";

test('decideGateConflict sends back what the gate cannot resolve, saying why (#588)', () => {
  assert.deepEqual(decideGateConflict({ facts: MOVED, conflicted: [{ path: 'a.txt', stages: { 2: '100644', 3: '100644' }, text: 'x' }], bench: [] }),
    { kind: 'send-back', paths: ['a.txt'], tried: '`a.txt` (git did not record all three stages of this file)' });
  assert.deepEqual(decideGateConflict({ facts: MOVED, conflicted: [], bench: [] }), { kind: 'send-back', paths: [], tried: 'git listed no conflicted file' });
  // A bench file without every bench marker merged cleanly is not one the gate resolves.
  assert.equal(decideGateConflict({ facts: MOVED, conflicted: [{ path: 'bench/scorecard.json', stages: ALL, text: '{}' }], bench: [] }).kind, 'send-back');
});

test('decideGateConflict resolves import lists as text, and bench files by regenerating them (#588)', () => {
  const block = { start: 3, end: 8, statement: 1, ours: ['beta'], theirs: ['charlie'], resolved: ['beta', 'charlie'] };
  assert.deepEqual(decideGateConflict({ facts: MOVED, conflicted: [{ path: 'app.mjs', stages: ALL, text: IMPORT_CONFLICT }], bench: [] }), {
    kind: 'resolve',
    paths: ['app.mjs'],
    done: { ok: true, writes: [{ path: 'app.mjs', text: RESOLVED }], stage: ['app.mjs'], files: [{ path: 'app.mjs', kind: 'core-import-list', how: 'text', text: RESOLVED, blocks: [block] }] },
  });
  assert.deepEqual(decideGateConflict({ facts: MOVED, conflicted: [{ path: 'bench/scorecard.json', stages: ALL, text: '{}' }], bench: [...BENCH_MARKERS] }), {
    kind: 'regenerate',
    paths: ['bench/scorecard.json'],
    resolution: { mechanical: true, files: [{ path: 'bench/scorecard.json', kind: 'bench-scorecard', how: 'regenerate' }], refused: [] },
  });
});

test('refusedText names the first ten refused files and counts the rest (#588)', () => {
  assert.equal(refusedText([]), 'git listed no conflicted file');
  assert.equal(refusedText([{ path: 'a', reason: 'r' }, { path: 'b', reason: 's' }]), '`a` (r); `b` (s)');
  const many = Array.from({ length: 12 }, (_, i) => ({ path: `f${i}`, reason: 'r' }));
  assert.equal(refusedText(many), `${many.slice(0, 10).map((f) => `\`${f.path}\` (r)`).join('; ')}; and 2 more`);
});

test('renderedFiles keeps only the resolved files the gate file renders (#588)', () => {
  const text = { path: 'a', kind: 'k', how: 'text', text: '', blocks: [] };
  const regen = { path: 'b', kind: 'k', how: 'regenerate' };
  assert.deepEqual(renderedFiles([text, regen, { path: 'c', how: 'other' }, { how: 'text' }, null, 'x']), [text, regen]);
});

const CONFLICT = { file: 'gate-1.md', target: TIP, conflicted: ['a.txt', 'b.txt'], left: '', tried: null, outputTail: 'CONFLICT (content)' };

test('decideGateBaseConflict waits for a person when aborting left the tree dirty (#588)', () => {
  assert.deepEqual(unchanged(job(), (j) => decideGateBaseConflict(j, { ...CONFLICT, left: '?? stray.txt' })),
    { kind: 'block', reason: 'Merging main at the gate failed, and aborting it left the worktree dirty:\n?? stray.txt', message: 'Gate merge could not be undone.' });
});

test('decideGateBaseConflict writes the gate file naming the conflicts, why the gate did not resolve them, and git\'s output (#588)', () => {
  const head = '# Gate, round 1: FAIL\n\nThe base moved: main is at bbbbbbb, which the branch did not contain, and merging it into the branch conflicts. No other check ran.\n\nChecked against main at bbbbbbb.\n\n## Must fix\n\n- Merge main into the branch and resolve the conflicts';
  const tail = '\n\n### Output of `git merge`\n\n```\nCONFLICT (content)\n```';
  assert.deepEqual(decideGateBaseConflict(job(), CONFLICT), {
    kind: 'fail',
    file: { name: 'gate-1.md', content: `${head}: \`a.txt\`, \`b.txt\`. Then commit, so the gate checks the merged result.${tail}` },
    note: ': the base conflicts',
    facts: { conflict: { base: TIP, files: ['a.txt', 'b.txt'] } },
  });
  const r = decideGateBaseConflict(job(), { ...CONFLICT, conflicted: [], tried: 'git commit failed' });
  assert.equal(r.kind === 'fail' && r.file.content, `${head} (git named no conflicted file; see its output below). Then commit, so the gate checks the merged result.\n\nThe gate did not resolve it itself: git commit failed.${tail}`);
});

test('gateConflictRecord records the conflict with no checks (#588)', () => {
  const r = gateConflictRecord(job({ round: 3 }), TIP, HEAD);
  assert.deepEqual(r, { round: 3, base: TIP, head: HEAD, stats: { files: 0, added: 0, removed: 0 }, none: false, checks: [], skipped: [], conflict: true });
  assert.deepEqual(Object.keys(r), ['round', 'base', 'head', 'stats', 'none', 'checks', 'skipped', 'conflict']);
});

test('decideGateFailed sends the builder back, waits for a person past the brake, and stalls on the same failure twice (#588)', () => {
  const facts = { conflict: { base: TIP, files: ['a.txt'] } };
  const { signature, parts } = failureSignature(facts);
  const failed = (j: CommandJob & { gateFailures: number }, cfg = DEFAULT_CONFIG) => unchanged(j, (x) => decideGateFailed(x, { file: 'gate-1.md', note: ': the base conflicts', facts, cfg }));
  const build = failed(job({ gateSignatures: 'not a list' }));
  assert.deepEqual(build, { kind: 'build', changes: { gateFailures: 1, gateSignatures: [signature] }, note: 'gate failed (1): the base conflicts', message: 'Gate FAILED. The builder must read gate-1.md and fix it.' });
  assert.deepEqual(Object.keys(build.changes), ['gateFailures', 'gateSignatures']);
  assert.deepEqual(failed(job({ gateFailures: 1, gateSignatures: ['other'] }), { ...DEFAULT_CONFIG, maxGateFailures: 1 }),
    { kind: 'cap', changes: { gateFailures: 2, gateSignatures: ['other', signature] }, reason: 'The gate has failed 2 times. See gate-1.md.', message: 'Gate FAILED too many times.' });
  assert.deepEqual(failed(job({ gateFailures: 1, gateSignatures: [signature] })), {
    kind: 'stall',
    changes: { gateFailures: 2, gateSignatures: [signature, signature] },
    sloppy: [{ kind: 'gate-stall' }],
    reason: `The gate failed the same way twice in a row, so the build is not converging: ${parts.join('; ')}. See gate-1.md.`,
    message: 'Gate FAILED the same way twice: not converging.',
  });
});

test('recordsAttribution and attributionExemptHead read where the attribution check starts (#588)', () => {
  for (const attribution of [undefined, null, [], 'x']) assert.equal(recordsAttribution(job({ attribution })), false);
  assert.equal(recordsAttribution(job({ attribution: {} })), true);
  assert.equal(attributionExemptHead(job({ attribution: { exemptHead: HEAD } })), HEAD);
  for (const attribution of [{ exemptHead: 'abc' }, { exemptHead: null }, {}, [HEAD], undefined]) assert.equal(attributionExemptHead(job({ attribution })), null);
  assert.equal(attributionListFailed('fatal: bad'), 'Could not list the commits for the attribution check: fatal: bad');
});
