// The citations a review or build note makes (factory/lib/core/citations.mts): the readers that moved there out of
// spec-checks (#551), each read on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CITATION_LIMITS, WHERE_LINE, citationPath, documentCitations, textCitations } from '../factory/lib/core/citations.mts';

test('citationPath: a repository path with a folder and an extension, and its line or range', () => {
  assert.deepEqual(citationPath('src/a.mjs'), { path: 'src/a.mjs' });
  assert.deepEqual(citationPath('./a.mjs:12'), { path: 'a.mjs', from: 12, to: 12 });
  assert.deepEqual(citationPath('src\\a.mjs:3-9'), { path: 'src/a.mjs', from: 3, to: 9 });
  for (const c of ['a.mjs', 'src/a', 'src/../a.mjs', 'src/a.1x', 'factory/jobs/7/x.md', '.factory/a.json', 'src/a.mjs:', 'https://x.io/a.js', '']) assert.equal(citationPath(c), null, c);
});

test('textCitations and WHERE_LINE: code spans whole, other words with their marks stripped', () => {
  assert.deepEqual(textCitations('see `src/a b.mjs` and (src/c.mjs:4), "lib/d.ts"; not e.mjs'), [{ path: 'src/c.mjs', from: 4, to: 4 }, { path: 'lib/d.ts' }]);
  assert.deepEqual(textCitations('`src/x.mjs:1-2`'), [{ path: 'src/x.mjs', from: 1, to: 2 }]);
  assert.deepEqual(textCitations(''), []);
  assert.equal(WHERE_LINE.exec('- **Where:** src/a.mjs')?.[1], ' src/a.mjs');
  assert.equal(WHERE_LINE.exec('Somewhere: x'), null);
  assert.deepEqual(CITATION_LIMITS, { blobs: 20, bytes: 1048576 });
});

test('documentCitations: a review\'s Where lines and a build note\'s claims, [] for anything else', () => {
  const review = '## Findings\nWhere: src/early.mjs\n### One\n- Where: `src/a.mjs:3`\n```\nWhere: src/fenced.mjs\n```\n';
  assert.deepEqual(documentCitations({ document: 'review', text: review }), [{ line: 4, claim: 'path', path: 'src/a.mjs', from: 3, to: 3 }]);
  const note = '## What changed\n- `src/a.mjs`: x\n## Acceptance criteria\n- AC1: `test/a.test.mjs` ("adds", "subtracts")\n';
  assert.deepEqual(documentCitations({ document: 'build-note', text: note }), [
    { line: 2, claim: 'change', path: 'src/a.mjs' },
    { line: 4, claim: 'test', path: 'test/a.test.mjs', test: 'adds' },
    { line: 4, claim: 'test', path: 'test/a.test.mjs', test: 'subtracts' },
  ]);
  for (const arg of [null, 'x', { document: 'review' }, { document: 'other', text: review }]) assert.deepEqual(documentCitations(arg), []);
});
