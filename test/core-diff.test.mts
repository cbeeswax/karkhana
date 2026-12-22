// Tests of factory/lib/core/diff.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDiff,
} from '../factory/lib/core.mts';
import {
  diffOf,
} from './core-shared.mts';


test('parseDiff reads hunk positions, with a left-out count meaning 1', () => {
  const diff = ['diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -2,3 +2 @@ ctx', '-x', '-y', '-z', '+w', '@@ -7,0 +6,2 @@', '+n1', '+n2', '@@ -9 +10,0 @@', '-gone'].join('\n');
  const [f] = parseDiff(diff);
  assert.ok(f);
  assert.deepEqual(f.hunks, [
    { oldStart: 2, oldLines: 3, newStart: 2, newLines: 1 },
    { oldStart: 7, oldLines: 0, newStart: 6, newLines: 2 },
    { oldStart: 9, oldLines: 1, newStart: 10, newLines: 0 },
  ]);
  assert.deepEqual([f.path, f.added.length, f.removed.length, f.isNew], ['a.txt', 3, 4, false]);
  assert.deepEqual(f.removed, [{ n: 2, text: 'x' }, { n: 3, text: 'y' }, { n: 4, text: 'z' }, { n: 9, text: 'gone' }]);
});

test('parseDiff numbers removed lines in the old file, past context and over CRLF', () => {
  const removed = (body: string[], eol = '\n') => {
    const [first] = parseDiff(['diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', ...body].join(eol));
    assert.ok(first);
    return first.removed;
  };
  assert.deepEqual(removed(['@@ -5,3 +5,2 @@', ' a', '-b', ' c']), [{ n: 6, text: 'b' }]);
  assert.deepEqual(removed(['@@ -5,3 +5,2 @@', ' a', '-b', ' c'], '\r\n'), [{ n: 6, text: 'b' }]);
  assert.deepEqual(removed(['@@ -1,2 +1,2 @@', '+new', '---x', '\\ No newline at end of file', '-y']), [{ n: 1, text: '--x' }, { n: 2, text: 'y' }]);
  const gone = ['diff --git a/old.txt b/old.txt', 'deleted file mode 100644', '--- a/old.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye'].join('\n');
  assert.deepEqual(parseDiff(gone), []);
});

test('parseDiff reads files, line numbers and new-file status', () => {
  const [f] = parseDiff(diffOf('src/a.js', ['one', 'two'], { isNew: true }));
  assert.ok(f);
  assert.equal(f.path, 'src/a.js');
  assert.equal(f.isNew, true);
  assert.deepEqual(f.added, [{ n: 1, text: 'one' }, { n: 2, text: 'two' }]);
});

test('parseDiff numbers context lines in the new file; a no-newline marker and an empty line are not context', () => {
  const diff = ['diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -10,3 +10,4 @@', ' ten', '-old', '+new', '+more', ' twelve', '\\ No newline at end of file', ''].join('\n');
  const [f] = parseDiff(diff);
  assert.ok(f);
  assert.deepEqual(f.context, [{ n: 10, text: 'ten' }, { n: 13, text: 'twelve' }]);
  assert.deepEqual(f.added, [{ n: 11, text: 'new' }, { n: 12, text: 'more' }]);
  assert.deepEqual(f.removed, [{ n: 11, text: 'old' }]);
});

test('parseDiff is not fooled by added lines that look like headers', () => {
  const [f] = parseDiff(diffOf('a.md', ['++ not a header', '-- nor this']));
  assert.ok(f);
  assert.equal(f.added.length, 2);
});
