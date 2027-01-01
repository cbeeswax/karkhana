// renameOver (#706): a rename Windows refuses for a moment is tried again; anything else is thrown at once.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { renameOver } from '../factory/lib/env.mts';

/** An io whose rename throws each of `codes` in turn and then succeeds, recording the calls and the waits. */
function failing(codes: string[]): { io: { rename: (from: string, to: string) => void; pause: (ms: number) => void }; calls: string[]; waits: number[] } {
  const calls: string[] = [];
  const waits: number[] = [];
  const left = [...codes];
  return {
    calls,
    waits,
    io: {
      rename: (from, to) => {
        calls.push(`${from}>${to}`);
        const code = left.shift();
        if (code !== undefined) throw Object.assign(new Error(`${code}: rename`), { code });
      },
      pause: (ms) => { waits.push(ms); },
    },
  };
}

test('renameOver: a rename refused for a moment is tried again after a wait, for each of the three codes (#706)', () => {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const f = failing([code, code]);
    renameOver('a.tmp', 'a', f.io);
    assert.deepEqual([f.calls, f.waits], [['a.tmp>a', 'a.tmp>a', 'a.tmp>a'], [10, 25]], code);
  }
});

test('renameOver: a rename that works the first time waits for nothing (#706)', () => {
  const f = failing([]);
  renameOver('a.tmp', 'a', f.io);
  assert.deepEqual([f.calls.length, f.waits], [1, []]);
});

test('renameOver: a rename that keeps failing throws the last error once the waits run out (#706)', () => {
  const f = failing(Array.from({ length: 20 }, () => 'EPERM'));
  assert.throws(() => { renameOver('a.tmp', 'a', f.io); }, { code: 'EPERM' });
  assert.deepEqual([f.calls.length, f.waits], [8, [10, 25, 50, 100, 200, 400, 800]]);
});

test('renameOver: another error is thrown on the first failure with no wait (#706)', () => {
  for (const code of ['ENOENT', 'ENOSPC', 'EXDEV']) {
    const f = failing([code]);
    assert.throws(() => { renameOver('a.tmp', 'a', f.io); }, { code }, code);
    assert.deepEqual([f.calls.length, f.waits], [1, []], code);
  }
});

test('renameOver: with the real file system the new file replaces the old one (#706)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-rename-'));
  try {
    writeFileSync(join(dir, 'a'), 'old');
    writeFileSync(join(dir, 'a.tmp'), 'new');
    renameOver(join(dir, 'a.tmp'), join(dir, 'a'));
    assert.equal(readFileSync(join(dir, 'a'), 'utf8'), 'new');
    assert.throws(() => { renameOver(join(dir, 'missing.tmp'), join(dir, 'a')); }, { code: 'ENOENT' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
