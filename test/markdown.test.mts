// Reading markdown the factory's agents and people write (factory/lib/core/markdown.mts): the helpers that moved there
// from the larger modules (#545), each read on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citedPath, cleanText, fenced, headingText, itemEvidence, noteItems, oneLine, spanRanges, specSections, trimSpaceTab } from '../factory/lib/core/markdown.mts';

test('oneLine, cleanText and trimSpaceTab: one line of text, and only spaces and tabs trimmed', () => {
  assert.equal(oneLine('a\nb\r\nc d\te'), 'a b  c d e');
  assert.equal(cleanText('x\ny'), 'x y');
  for (const v of [7, null, undefined, ['x'], {}]) assert.equal(cleanText(v), '?', String(v));
  assert.equal(trimSpaceTab(' \t a b \t '), 'a b');
  assert.equal(trimSpaceTab('\na\n'), '\na\n', 'a line break is not trimmed');
  assert.deepEqual(['', ' \t '].map(trimSpaceTab), ['', '']);
});

test('spanRanges: a backtick run pairs with the next run of its length; an unpaired run opens nothing', () => {
  assert.deepEqual(spanRanges('a `b` c ``d`e`` f'), [{ at: 2, end: 5, body: 'b' }, { at: 8, end: 15, body: 'd`e' }]);
  assert.deepEqual(spanRanges('`a ``b'), []);
  assert.deepEqual(spanRanges(''), []);
});

test('headingText and specSections: a spec\'s ## and ### sections, keyed by their parent, with what is wrong', () => {
  assert.deepEqual(['Title ##', 'Title#', '#', '  a   b  '].map(headingText), ['Title', 'Title#', '', 'a b']);
  const read = specSections('Intro\n## A\ntext  \n\n### B\nmore\n## A ##\n```\n## not\n```\n');
  assert.deepEqual(read.sections, [
    { key: '(before the first heading)', heading: null, body: ['Intro'] },
    { key: '## A', heading: '## A', body: ['text'] },
    { key: '## A > ### B', heading: '### B', body: ['more'] },
    { key: '## A', heading: '## A ##', body: ['```', '## not', '```'] },
  ]);
  assert.deepEqual(read.lines, ['Intro', '## A', 'text', '### B', 'more', '## A ##', '```', '## not', '```']);
  assert.deepEqual(read.problems, ['duplicate-heading']);
  assert.deepEqual(specSections('## A\n```\nx').problems, ['unclosed-fence']);
  for (const v of [' \n', null, undefined]) assert.deepEqual(specSections(v), { sections: [], lines: [], problems: ['empty-spec'] }, String(v));
});

test('noteItems and citedPath: a build note\'s criterion items, and the paths they cite', () => {
  const note = '- AC1: done `a/b.mjs`\n  more text\n- [x] **AC2** not met\nplain\n  indented after plain\n- AC3 x\n  ```\n  `code`\n  ```\n- other';
  assert.deepEqual(noteItems(fenced(note)), [
    { id: 'AC1', text: ': done `a/b.mjs`\n  more text' },
    { id: 'AC2', text: '** not met' },
    { id: 'AC3', text: ' x\n     \n   code \n     ' },
  ]);
  assert.equal(citedPath('./factory/a.mjs:12'), 'factory/a.mjs');
  assert.equal(citedPath('a\\b/c.mjs#L3-L5'), 'a/b/c.mjs');
  for (const span of ['core.mts', 'https://x/y', 'src/*.mjs', 'a b/c', './', '/:12']) assert.equal(citedPath(span), null, span);
});

test('itemEvidence: cited paths once each, the by-hand how when it is long enough, and not met', () => {
  const items = [{ text: ': met, see `src/a.mjs` and `src/a.mjs`, verified by hand: opened the page and clicked every button twice `src/b.mjs`' }, { text: ' not met yet' }];
  assert.deepEqual(itemEvidence(items), { cites: ['src/a.mjs', 'src/b.mjs'], how: 'opened the page and clicked every button twice', shortHow: false, notMet: true });
  assert.deepEqual(itemEvidence([{ text: 'verified by hand: ok' }]), { cites: [], how: null, shortHow: true, notMet: false });
  assert.deepEqual(itemEvidence([]), { cites: [], how: null, shortHow: false, notMet: false });
});

test('blankCode and SETEXT: code spans blanked in place, and a setext underline (#551)', async () => {
  const { blankCode, SETEXT } = await import('../factory/lib/core/markdown.mts');
  assert.equal(blankCode('a `<!--` b'), 'a        b');
  assert.equal(blankCode('``x ` y`` z'), `${' '.repeat(9)} z`);
  assert.equal(blankCode('`open only'), '`open only', 'a run that opens no span is kept');
  assert.equal(blankCode('`a\nb` c'), '`a\nb` c', 'a span does not run past a line terminator');
  assert.equal(blankCode(''), '');
  for (const l of ['===', '  ---', '-', '---  ']) assert.ok(SETEXT.test(l), l);
  for (const l of ['    ---', '=-', 'text', '']) assert.ok(!SETEXT.test(l), l);
});
