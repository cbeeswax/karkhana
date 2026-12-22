// Tests of factory/lib/core/citations.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CITATION_LIMITS,
  DEFAULT_CONFIG,
  citationBlobPaths,
  contradictedCitations,
  detectedSloppy,
  documentCitations,
  sloppyEntry,
} from '../factory/lib/core.mts';
import { assertLinear, hostileTails } from './hostile-inputs.mts';
import {
  B,
  BS,
  C,
  CR,
  FILES,
  NL,
  P,
  REVIEW,
  T,
  at,
  counts,
  entry,
  facts,
  kind,
  name,
  names,
  note,
  throwing,
} from './core-shared.mts';


// ---------------------------------------------------------------- citations (#244)

// A block, so the fixtures keep the spec's names (NL, FILES, REVIEW, P) without clashing with earlier tests.
{
  const NL = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  const BS = String.fromCharCode(92);
  const lines = (...l: string[]): string => l.join(NL);
  // A review whose `Where:` lines start at line 5.
  const REVIEW = (...wheres: string[]): string => lines('# Review, round 1: FAIL', '', '## Findings', '### [major] A finding', ...wheres.map((w) => '- **Where:** ' + w), '- **Repeats:** no', '');
  // A build note whose "What changed" items start at line 4.
  const NOTE_CHANGED = (...items: string[]): string => lines('# Build, round 1', '', '## What changed', ...items, '');
  // A build note whose Acceptance criteria lines start at line 4.
  const NOTE_AC = (...items: string[]): string => lines('# Build, round 1', '', '## Acceptance criteria', ...items, '');
  const BLOB3 = lines('one', 'two', 'three', '');
  const FILES = ['src/a.js', 'docs/read-me.md', 'README.md', 'test/a.test.js', 'src/big.js'];
  const CHANGED = ['src/a.js', 'src/gone.js'];
  const BLOBS = { 'src/a.js': BLOB3, 'docs/read-me.md': BLOB3, 'README.md': '# demo', 'test/a.test.js': "test('reads a', () => {});" };
  const APOS = String.fromCharCode(39);
  const ITEM = (path: string, why: string): string => '- ' + '`' + path + '`' + ': ' + why;
  const PROVEN = (path: string, names: string): string => '- AC1: met. Proven by ' + '`' + path + '`' + ' (' + names + ').';
  const cite = (document: unknown, text: unknown) => documentCitations({ document, text });
  const judge = (document: unknown, text: unknown, over: Record<string, unknown> = {}) => contradictedCitations({ document, text, files: FILES, changed: CHANGED, blobs: BLOBS, ...over });
  const P = (line: number, path: string, from?: number, to?: number) => (from === undefined ? { line, claim: 'path', path } : { line, claim: 'path', path, from, to });
  const C = (line: number, path: string) => ({ line, claim: 'change', path });
  const T = (line: number, path: string, test: string) => ({ line, claim: 'test', path, test });
  const at = (line: number, rule: string) => ({ line, rule });
  const ODD_ARGS = [null, undefined, [null], 'x', 7];

  const REVIEW_READ = lines('# Review, round 1: FAIL', '', 'Where: src/a.js:1', '', '## Findings', 'Where: src/b.js', '### [major] One',
    '- **Where:** src/c.js:2', '**Where**: `src/d.js`', 'Where: src/e.js and src/f.js', 'WHERE: src/g.js', '  - **Evidence:** src/h.js:3',
    '- **Fix:** create src/i.js', '```', '- **Where:** src/j.js', '```', '- **Where:** see the diff', '', '## Minor', '- **Where:** src/k.js',
    '', '## Findings', '### [major] Two', '- **Where:** src/l.js', '');
  const NOTE_READ = lines('# Build, round 1', '', '## What changed', 'Added `src/p.js` in prose.',
    '- `src/a.js`: the change, written like `src/m.js`.', '- **`./README.md`**: the headline.', '* `src/b.js` and `src/c.js`: both.',
    '1. `src/d.js:3`: numbered.', '- the `src/e.js` helper.', '  - `src/f.js`: nested.', '- `src/`: a folder.', '- `checkReview`: a function.', '',
    '## Acceptance criteria', '- AC1: met. Proven by `test/a.test.js` ("reads a").', '- AC2: met. Proven by `test/a.test.js` ("x", "y" and "z").',
    '- AC3: met. Proven by `test/a.test.js` (“curly”).', '- AC4: met. Proven by `test/a.test.js`("tight").', '- AC5: met. Proven by `test/a.test.js` (see "x").',
    '- AC6: met. Proven by `test/a.test.js`, ("late").', '- AC7: met. Proven by `src/a.js` ("x", "y", and "z").', '- AC8: met. ("orphan") with no file.',
    '- AC9: met. Proven by `checkReview` ("x").', '');

  test('documentCitations: odd arguments give [] and never throw (#244 AC1)', () => {
    for (const arg of ODD_ARGS) assert.deepEqual(documentCitations(arg), [], String(arg));
    for (const document of ['Review', 'spec', undefined]) assert.deepEqual(cite(document, REVIEW('src/a.js')), [], String(document));
    for (const text of [null, 7, undefined]) assert.deepEqual(cite('review', text), [], String(text));
    assert.deepEqual(documentCitations({ document: 'review', get text() { throw new Error('boom'); } }), []);
    for (const text of ['', REVIEW(), NOTE_CHANGED()]) {
      assert.deepEqual(cite('review', text), []);
      assert.deepEqual(cite('build-note', text), []);
    }
    const bom = String.fromCharCode(0xfeff) + REVIEW('src/a.js', 'docs/read-me.md:2').split(NL).join(CR + NL);
    assert.deepEqual(cite('review', bom), [P(5, 'src/a.js'), P(6, 'docs/read-me.md', 2, 2)]);
  });

  test('documentCitations: the path grammar (#244 AC2)', () => {
    const rows: [string, unknown[]][] = [
      ['src/a.js', [P(5, 'src/a.js')]],
      ['src/a.js:12', [P(5, 'src/a.js', 12, 12)]],
      ['src/a.js:3-9', [P(5, 'src/a.js', 3, 9)]],
      ['src/a.js:9-3', [P(5, 'src/a.js', 9, 3)]],
      ['src/a.js:0', [P(5, 'src/a.js', 0, 0)]],
      ['src/a.js:', [P(5, 'src/a.js')]],
      ['./README.md', [P(5, 'README.md')]],
      ['src' + BS + 'a.js:4', [P(5, 'src/a.js', 4, 4)]],
      ['`src/a.js:2`', [P(5, 'src/a.js', 2, 2)]],
      ['` src/a.js `', [P(5, 'src/a.js')]],
      ['(src/a.js:7),', [P(5, 'src/a.js', 7, 7)]],
      ['**src/a.js**', [P(5, 'src/a.js')]],
      ['.claude/agents/x.md', [P(5, '.claude/agents/x.md')]],
      ['b/src/a.js:1', [P(5, 'b/src/a.js', 1, 1)]],
      ['src/new.js (to be created)', [P(5, 'src/new.js')]],
      ['src/a.js:1, docs/read-me.md and src/a.js', [P(5, 'src/a.js', 1, 1), P(5, 'docs/read-me.md'), P(5, 'src/a.js')]],
      ['`src/a.js`:12', [P(5, 'src/a.js')]],
      ['src/a.js:0003', [P(5, 'src/a.js', 3, 3)]],
      ['`x` src/a.js `y`', [P(5, 'src/a.js')]],
      ['src/a.js' + String.fromCharCode(160) + '(new)', [P(5, 'src/a.js')]],
      ['src/a.js:2' + CR + 'x', [P(5, 'src/a.js', 2, 2)]],
      ['src/a.js:000000000', [P(5, 'src/a.js', 0, 0)]],
      ['.' + BS + 'README.md', [P(5, 'README.md')]],
    ];
    for (const [w, want] of rows) assert.deepEqual(cite('review', REVIEW(w)), want, JSON.stringify(w));
    const none = ['src/`x`.js', '`src/a.js', 'README.md', 'and/or', 'pass/fail', '1.5/2.0', 'path/to/file.ext:line', '<job dir>/spec.md', 'src/*.js',
      'https://x.io/a/b.js', '/abs/a.js', 'C:/w/a.js', 'C:' + BS + 'w' + BS + 'a.js', BS + BS + 'srv' + BS + 'a.js', '../a/b.js', 'src/../a.js',
      'factory/jobs/244-x/spec.md', 'Factory/Jobs/x/spec.md', '.factory/worktrees/x/a.js', 'src/', 'src/lib', '.github/CODEOWNERS', 'src/a.js#L12',
      'src/a.js:12:3', 'src/a.js:1234567890', 'src/a.js:3-', '`git diff a/src/x.js`', '`/abs/a.js`', '`factory/jobs/x/spec.md`'];
    for (const w of none) assert.deepEqual(cite('review', REVIEW(w)), [], JSON.stringify(w));
  });

  test('documentCitations: a review is read only on finding Where: lines (#244 AC3)', () => {
    assert.deepEqual(cite('review', REVIEW_READ), [P(8, 'src/c.js', 2, 2), P(9, 'src/d.js'), P(10, 'src/e.js'), P(10, 'src/f.js'), P(11, 'src/g.js')]);
    assert.deepEqual(cite('review', lines('# Review: PASS', '', '## What I checked', '- **Where:** src/a.js', '')), []);
  });

  test('documentCitations: a build note gives lead What changed spans and quoted test names (#244 AC4)', () => {
    assert.deepEqual(cite('build-note', NOTE_READ), [C(5, 'src/a.js'), C(6, 'README.md'), C(7, 'src/b.js'), C(8, 'src/d.js'), T(15, 'test/a.test.js', 'reads a'),
      T(16, 'test/a.test.js', 'x'), T(16, 'test/a.test.js', 'y'), T(16, 'test/a.test.js', 'z'), T(17, 'test/a.test.js', 'curly'), T(18, 'test/a.test.js', 'tight'),
      T(21, 'src/a.js', 'x'), T(21, 'src/a.js', 'y'), T(21, 'src/a.js', 'z')]);
    assert.deepEqual(cite('build-note', NOTE_AC(PROVEN('test/a.test.js', '"' + 'x'.repeat(201) + '"'))), []);
    assert.deepEqual(cite('build-note', NOTE_AC(PROVEN('test/a.test.js', '"' + 'x'.repeat(200) + '"'))), [T(4, 'test/a.test.js', 'x'.repeat(200))]);
    assert.deepEqual(cite('build-note', NOTE_AC('- AC1: met. Proven by `test/a.test.js` ("open"')), []);
  });

  test('contradictedCitations: odd arguments and facts (#244 AC5)', () => {
    for (const arg of ODD_ARGS) assert.deepEqual(contradictedCitations(arg), [], String(arg));
    for (const document of ['Review', 'spec', undefined]) assert.deepEqual(judge(document, REVIEW('src/missing.js')), [], String(document));
    for (const text of [null, 7, undefined]) assert.deepEqual(judge('review', text), [], String(text));
    assert.deepEqual(contradictedCitations({ document: 'review', get text() { throw new Error('boom'); } }), []);
    assert.deepEqual(contradictedCitations({ document: 'review', text: REVIEW('src/missing.js'), get files() { throw new Error('boom'); } }), []);
    for (const files of [null, 'src/a.js', [7]]) assert.deepEqual(judge('review', REVIEW('src/a.js:9'), { files }), [], JSON.stringify(files));
    assert.deepEqual(judge('review', REVIEW('src/a.js:9'), { files: [7, 'src/a.js'] }), [at(5, 'line-out-of-range')]);
    for (const blobs of [null, [BLOB3], 'x', { 'src/a.js': 7 }, Object.create({ 'src/a.js': '' })]) {
      assert.deepEqual(judge('review', REVIEW('src/a.js:9'), { blobs }), [], JSON.stringify(blobs));
    }
    assert.deepEqual(judge('review', REVIEW('src/missing.js', 'src/missing.js')), [at(5, 'path-missing'), at(6, 'path-missing')]);
  });

  test('contradictedCitations: the review rules (#244 AC6)', () => {
    const one = (w: string, over?: Record<string, unknown>) => judge('review', REVIEW(w), over);
    for (const w of ['src/a.js:3', 'src/gone.js:99', 'b/src/a.js:3', 'docs/read-me.md', 'src/big.js:999']) assert.deepEqual(one(w), [], w);
    for (const w of ['src/a.js:4', 'src/a.js:0', 'src/a.js:3-2', 'src/a.js:2-4', 'a/src/a.js:4']) assert.deepEqual(one(w), [at(5, 'line-out-of-range')], w);
    for (const w of ['src/missing.js', 'src/missing.js:1', 'src/new.js (to be created)']) assert.deepEqual(one(w), [at(5, 'path-missing')], w);
    assert.deepEqual(judge('review', REVIEW('src/missing.js', 'src/a.js:9')), [at(5, 'path-missing'), at(6, 'line-out-of-range')]);
    assert.deepEqual(one('src/missing.js src/missing.js'), [at(5, 'path-missing'), at(5, 'path-missing')]);
    const counts: [string, number][] = [['a', 1], ['a' + NL, 1], ['a' + NL + NL, 2], ['a' + CR + NL + 'b' + CR + NL, 2], ['a' + CR + 'b', 1]];
    for (const [B, count] of counts) {
      const over = { blobs: { 'src/a.js': B } };
      assert.deepEqual(one(`src/a.js:${count}`, over), [], JSON.stringify(B));
      assert.deepEqual(one(`src/a.js:${count + 1}`, over), [at(5, 'line-out-of-range')], JSON.stringify(B));
    }
    const empty = { blobs: { 'src/a.js': '' } };
    for (const w of ['src/a.js:0', 'src/a.js:1']) assert.deepEqual(one(w, empty), [at(5, 'line-out-of-range')], w);
    assert.deepEqual(one('src/a.js', empty), []);
    assert.deepEqual(one('src/gone.js:1', { changed: null }), [at(5, 'path-missing')]);
  });

  test('contradictedCitations: the build-note rules (#244 AC7)', () => {
    assert.deepEqual(judge('build-note', NOTE_CHANGED(ITEM('src/a.js', 'x.'))), []);
    assert.deepEqual(judge('build-note', NOTE_CHANGED(ITEM('src/b.js', 'x.'))), [at(4, 'change-not-in-diff')]);
    assert.deepEqual(judge('build-note', NOTE_CHANGED(ITEM('src/gone.js', 'removed.'))), []);
    assert.deepEqual(judge('build-note', NOTE_CHANGED(ITEM('src/b.js', 'x.')), { changed: null }), []);
    assert.deepEqual(judge('build-note', NOTE_CHANGED(ITEM('src/b.js', 'x.')), { files: null }), [at(4, 'change-not-in-diff')], 'files is not read');
    assert.deepEqual(judge('build-note', NOTE_AC(PROVEN('test/a.test.js', '"reads a", "reads b"'))), [at(4, 'test-not-in-file')]);
    assert.deepEqual(judge('build-note', NOTE_AC(PROVEN('test/z.test.js', '"anything"'))), []);
    assert.deepEqual(judge('build-note', NOTE_AC(PROVEN('./README.md', '"demo"'))), []);
    const escaped = { blobs: { 'test/a.test.js': 'test(' + APOS + 'it' + BS + APOS + 's fine' + APOS + ', () => {});' } };
    assert.deepEqual(judge('build-note', NOTE_AC(PROVEN('test/a.test.js', '"it' + APOS + 's fine"')), escaped), []);
    assert.ok(!CHANGED.includes('test/a.test.js'));
    assert.deepEqual(judge('build-note', NOTE_AC(PROVEN('test/a.test.js', '"reads a"'))), [], 'a test the file held before the branch holds');
    assert.deepEqual(judge('build-note', NOTE_READ), [at(6, 'change-not-in-diff'), at(7, 'change-not-in-diff'), at(8, 'change-not-in-diff'),
      at(16, 'test-not-in-file'), at(16, 'test-not-in-file'), at(16, 'test-not-in-file'), at(17, 'test-not-in-file'), at(18, 'test-not-in-file'),
      at(21, 'test-not-in-file'), at(21, 'test-not-in-file'), at(21, 'test-not-in-file')]);
  });

  test('citationBlobPaths and CITATION_LIMITS: which files are read (#244 AC8)', () => {
    assert.deepEqual(CITATION_LIMITS, { blobs: 20, bytes: 1048576 });
    assert.ok(Object.isFrozen(CITATION_LIMITS));
    for (const arg of ODD_ARGS) assert.deepEqual(citationBlobPaths(arg), [], String(arg));
    assert.deepEqual(citationBlobPaths({ document: 'spec', text: REVIEW('src/a.js:1'), files: FILES }), []);
    assert.deepEqual(citationBlobPaths({ document: 'review', get text() { throw new Error('boom'); }, files: FILES }), []);
    const review = REVIEW('src/a.js:1', 'src/a.js:2', 'b/docs/read-me.md:1', 'src/missing.js:1', 'README.md', './README.md');
    assert.deepEqual(citationBlobPaths({ document: 'review', text: review, files: FILES }), ['src/a.js', 'docs/read-me.md']);
    const many = Array.from({ length: 25 }, (_, i) => `src/f${i}.js`);
    assert.deepEqual(citationBlobPaths({ document: 'review', text: REVIEW(...many.map((p) => `${p}:1`)), files: many }), many.slice(0, 20));
    assert.deepEqual(citationBlobPaths({ document: 'build-note', text: NOTE_READ, files: FILES }), ['test/a.test.js', 'src/a.js']);
    for (const files of [null, 'src/a.js', undefined]) assert.deepEqual(citationBlobPaths({ document: 'build-note', text: NOTE_READ, files }), [], String(files));
  });

  test('documentCitations and contradictedCitations run in linear time (#244 AC9)', () => {
    const both = (document: string, text: string, over: Record<string, unknown> = {}) => () => {
      documentCitations({ document, text });
      contradictedCitations({ document, text, files: FILES, changed: CHANGED, blobs: BLOBS, ...over });
    };
    const judged = (document: string, text: string, over: Record<string, unknown>) => () => judge(document, text, over);
    const findings = (body: string): string => lines('## Findings', '### [major] x', body);
    const growing = (size: number): string => {
      let s = '';
      for (let n = 1; s.length < size; n++) s += '`'.repeat(n) + 'x';
      return s;
    };
    const part = (size: number, by: number): number => Math.floor(size / by);
    const shapes = {
      g1: (size: number) => both('review', REVIEW(growing(size))),
      g2: (size: number) => both('review', REVIEW('a/'.repeat(part(size, 2)) + 'b.js')),
      g3: (size: number) => both('review', REVIEW('src/a.js:1 '.repeat(part(size, 11)))),
      g4: (size: number) => both('review', findings(('- **Where:** src/a.js:1' + NL).repeat(part(size, 24)))),
      g5: (size: number) => both('review', findings(lines('- ' + ' '.repeat(size) + 'x', '- ' + ' '.repeat(size) + 'x'))),
      g6: (size: number) => both('review', REVIEW(')'.repeat(size) + 'x', '('.repeat(size) + 'src/a.js')),
      g8: (size: number) => both('build-note', NOTE_CHANGED(...Array.from({ length: part(size, 16) }, () => ITEM('src/a.js', 'x')))),
      g9: (size: number) => both('build-note', NOTE_AC(PROVEN('test/a.test.js', '"a"' + ', "a"'.repeat(part(size, 5))).slice(0, -2))),
      g10: (size: number) => both('review', findings(('```' + NL + '- **Where:** src/a.js' + NL).repeat(part(size, 25)))),
      g11: (size: number) => judged('review', REVIEW('src/a.js:1'), { blobs: { 'src/a.js': ('x' + NL).repeat(part(size, 2)) } }),
      g12a: (size: number) => judged('build-note', NOTE_AC(PROVEN('test/a.test.js', '"' + 'a'.repeat(199) + 'b"')), { blobs: { 'test/a.test.js': 'a'.repeat(size) } }),
      g12b: (size: number) => judged('build-note', NOTE_AC(PROVEN('test/a.test.js', '"' + 'a'.repeat(199) + 'b"')), { blobs: { 'test/a.test.js': BS.repeat(size) } }),
      g13: (size: number) => judged('build-note', NOTE_AC(PROVEN('test/a.test.js', Array.from({ length: part(size, 8) }, () => '"zz"').join(', '))),
        { blobs: { 'test/a.test.js': BS.repeat(size) } }),
    };
    for (const [label, make] of Object.entries(shapes)) assertLinear(label, make);
    for (let t = 0; t < 8; t++) assertLinear(`g7 tail ${t}`, (size: number) => {
      const tail = hostileTails(size)[t];
      assert.ok(tail !== undefined);
      return both('review', REVIEW(tail));
    });
    assertLinear('citations source', (size) => {
      const contradicted = Array.from({ length: size }, (_, i) => ({ line: i + 1, rule: 'path-missing' }));
      return () => detectedSloppy('citations', { document: 'review', reviewer: 'code', contradicted });
    });
  });

  test('detectedSloppy citations: one entry per file, counting the contradicted citations (#244 AC11)', () => {
    const lineAt = (rule: string, ...ls: number[]) => ls.map((line) => ({ line, rule }));
    const note = (contradicted: unknown) => detectedSloppy('citations', { document: 'build-note', contradicted });
    const review = (reviewer: unknown, contradicted: unknown) => detectedSloppy('citations', { document: 'review', reviewer, contradicted });
    assert.deepEqual(note([...lineAt('change-not-in-diff', 5), ...lineAt('test-not-in-file', 8)]), [{ kind: 'citation-contradicted', detail: '2 citations, lines 5, 8' }]);
    assert.deepEqual(review('code', [...lineAt('path-missing', 5), ...lineAt('line-out-of-range', 5)]),
      [{ kind: 'review-citation-contradicted', detail: 'code: 2 citations, lines 5, 5' }]);
    const twenty = lineAt('path-missing', ...Array.from({ length: 20 }, (_, i) => 1000 + i));
    assert.deepEqual(review('code', twenty), [{ kind: 'review-citation-contradicted', detail: 'code: 20 citations' }]);
    for (const reviewer of ['a/b', 7]) {
      assert.deepEqual(review(reviewer, lineAt('path-missing', 4)), [{ kind: 'review-citation-contradicted', detail: '1 citation, line 4' }], String(reviewer));
    }
    assert.deepEqual(review('code', lineAt('change-not-in-diff', 4)), []);
    assert.deepEqual(note(lineAt('path-missing', 4)), []);
    for (const contradicted of [[], [null], lineAt('path-missing', 0), lineAt('path-missing', 1.5), 'x']) {
      assert.deepEqual(review('code', contradicted), [], JSON.stringify(contradicted));
    }
    assert.deepEqual(detectedSloppy('citations', { document: 'review', contradicted: [7, { line: 2, rule: 'path-missing' }] }),
      [{ kind: 'review-citation-contradicted', detail: '1 citation, line 2' }]);
    const throwing = { document: 'review', get contradicted() { throw new Error('boom'); } };
    for (const facts of [null, [null], 'x', throwing, { document: 'spec', contradicted: lineAt('path-missing', 1) }]) {
      assert.deepEqual(detectedSloppy('citations', facts), [], String(facts));
    }
    for (const [found] of [note(lineAt('test-not-in-file', 3)), review('code', twenty)]) {
      assert.ok(found);
      const entry = sloppyEntry(found.kind, { round: 1, at: 'T', detail: found.detail });
      assert.deepEqual([entry.kind, entry.detail], [found.kind, found.detail]);
    }
    assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'citation-contradicted' }] }), []);
    assert.deepEqual(detectedSloppy('spec-loop', { rules: ['review-citation-contradicted'] }), []);
    assert.deepEqual(detectedSloppy('citations', { document: 'build-note', contradicted: [{ line: 1, rule: 'gate-stall' }] }), []);
  });

  test('the citation readers are anchors, straight before unbackedRunClaims (#244 AC12)', () => {
    const { anchors } = DEFAULT_CONFIG.probes;
    const where = anchors.indexOf('unbackedRunClaims');
    assert.deepEqual(anchors.slice(where - 3, where), ['documentCitations', 'citationBlobPaths', 'contradictedCitations']);
  });

  test('citations: every row of the spec\'s Boundary probes table (#244)', () => {
    const AC = (file: string, name: string): string => PROVEN(file, '"' + name + '"');
    const rows: ['review' | 'changed' | 'proven', string[], Record<string, unknown>, unknown[]][] = [
      ['review', [], {}, []],
      ['review', ['src/a.js:1-3', 'src/a.js:1-3'], {}, []],
      ['review', ['src/a.js:1-3 src/b.js:1-1'], {}, [at(5, 'path-missing')]],
      ['review', ['docs/read-me.md:1-3'], {}, []],
      ['review', ['src' + BS + 'a.js:2-3'], {}, []],
      ['review', ['b/src/a.js:2-3'], {}, []],
      ['review', ['src/gone.js:7-9'], {}, []],
      ['review', ['src/big.js:900-999'], {}, []],
      ['review', ['src/missing.js:1-1'], {}, [at(5, 'path-missing')]],
      ['review', ['factory/jobs/x/spec.md:1-1'], {}, []],
      ['review', ['C:/w/src/a.js:1-1'], {}, []],
      ['review', ['src/a.js' + String.fromCharCode(160) + '(new)'], {}, []],
      ['review', ['src/a.js:9' + CR + 'x'], {}, [at(5, 'line-out-of-range')]],
      ['review', ['.' + BS + 'README.md'], {}, []],
      ['review', ['src/a.js:3-'], {}, []],
      ['review', ['src/a.js:000000000'], {}, [at(5, 'line-out-of-range')]],
      ['review', ['SRC/A.JS:1-1'], {}, [at(5, 'path-missing')]],
      ['review', ['src/a.js:1-1'], { blobs: { 'src/a.js': '' } }, [at(5, 'line-out-of-range')]],
      ['review', ['src/a.js:0003-0003'], {}, []],
      ['review', ['src/a.js:1-999999999'], {}, [at(5, 'line-out-of-range')]],
      ['review', ['src/a.js:0-2'], {}, [at(5, 'line-out-of-range')]],
      ['review', ['src/a.js:3-3'], {}, []],
      ['review', ['src/a.js:4-4'], {}, [at(5, 'line-out-of-range')]],
      ['review', ['src/a.js:0-0'], {}, [at(5, 'line-out-of-range')]],
      ['review', ['src/a.js:1-3'], {}, []],
      ['review', ['src/a.js:1-4'], {}, [at(5, 'line-out-of-range')]],
      ['review', ['src/a.js:1-1234567890'], {}, []],
      ['review', ['src/a.js:2-2'], {}, []],
      ['review', ['src/a.js:3-2'], {}, [at(5, 'line-out-of-range')]],
      ['changed', ['Added the export in prose.'], {}, []],
      ['changed', [ITEM('src/a.js', 'x.'), ITEM('src/a.js', 'x.')], {}, []],
      ['changed', [ITEM('src/a.js', 'written like `src/model.js`.')], {}, []],
      ['changed', [ITEM('src/gone.js', 'removed.')], {}, []],
      ['changed', [ITEM('src/b.js', 'new.')], {}, [at(4, 'change-not-in-diff')]],
      ['changed', [ITEM('src/', 'all of it.')], {}, []],
      ['changed', ['- the `src/b.js` helper.'], {}, []],
      ['changed', ['- `src/a.js`:'], {}, []],
      ['proven', ['- AC1: met. Verified by hand: read the file back and saw the rows.'], {}, []],
      ['proven', [AC('test/a.test.js', 'reads a'), AC('test/a.test.js', 'reads a')], {}, []],
      ['proven', [PROVEN('test/a.test.js', '"reads a", "writes b"')], {}, [at(4, 'test-not-in-file')]],
      ['proven', [AC('./README.md', 'demo')], {}, []],
      ['proven', [AC('test/b.test.js', 'anything')], {}, []],
      ['proven', [AC('test/a.test.js', 'a')], {}, []],
      ['proven', [AC('test/a.test.js', 'reads b')], {}, [at(4, 'test-not-in-file')]],
      ['proven', [AC('test/a.test.js', 'x'.repeat(201))], {}, []],
    ];
    const build = { review: REVIEW, changed: NOTE_CHANGED, proven: NOTE_AC };
    for (const [kind, inputs, over, want] of rows) {
      const document = kind === 'review' ? 'review' : 'build-note';
      assert.deepEqual(judge(document, build[kind](...inputs), over), want, JSON.stringify([kind, inputs]));
    }
  });
}
