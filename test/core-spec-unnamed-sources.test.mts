// Tests of the unnamed sources check, in factory/lib/core/spec/unnamed-sources.mts (#728): each bare phrase, each way a
// paragraph names a source, what is never read (code), the caps, the config and mode, and the line spec-done prints.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  SPEC_SOURCES_MODES,
  UNNAMED_SOURCE_LIMITS,
  UNNAMED_SOURCE_PHRASES,
  findUnnamedSources,
  mergeConfig,
  specSourcesConfigProblems,
  specSourcesMode,
  unnamedSourcesLine,
  unnamedSourcesVerdict,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';

const flagged = (text: string): string[] => findUnnamedSources(text).citations.map((c) => c.phrase);

test('each bare phrase is flagged, whole words only, in any letter case, with its line', () => {
  assert.deepEqual([...UNNAMED_SOURCE_PHRASES], ['article', 'research', 'paper', 'whitepaper', 'study', 'RFC', 'design doc', 'blog post', 'talk']);
  for (const p of UNNAMED_SOURCE_PHRASES) {
    const text = `# Spec\n\n## Goal\n\nAs the ${p} says, do it.\n`;
    assert.deepEqual(findUnnamedSources(text), { citations: [{ phrase: `the ${p}`, line: 5 }], total: 1 }, p);
  }
  assert.deepEqual(flagged('THE Article and The  design   doc agree.'), ['THE Article', 'The design doc']);
  for (const text of ['the articles agree', 'the papers say', 'breathe paper', 'the rfcs', 'the studying', 'the research notes N2 to N8', 'the research note N3', 'the talking point', 'a study found']) {
    assert.deepEqual(flagged(text), [], text);
  }
  assert.deepEqual(flagged('the research shows'), ['the research']);
});

test('a paragraph names its source by a URL, a link, an issue, a path, a quoted or italic title, or an RFC number', () => {
  const named = [
    'See https://example.com/a',
    'See www.example.com for it',
    'See [the post](docs/post.html)',
    'See [Testing at scale][1]',
    'It is in #123',
    'It is in owner/repo#45',
    'It is docs/research/journey-test-patterns.md',
    'It is notes.md',
    'It is `docs/research/x`',
    'It is "Testing Trophy Explained"',
    'It is “Testing Trophy Explained”',
    'It is *Testing Trophy Explained*',
    'It is _Testing Trophy Explained_',
    'It is RFC 9110',
    'It is rfc-2119',
  ];
  for (const name of named) {
    assert.deepEqual(flagged(`As the article says.\n${name}.\n`), [], name);
    assert.deepEqual(flagged(`- As the article says. ${name}.`), [], `${name} in a list item`);
  }
  for (const text of ['As the article says, "quoted" alone.', 'As the article says, *one* word.', 'As the article says, e.g. this.', 'As the article says, snake_case_name here.', 'As the article says, `foo()`.', 'As the article says, &#123; is no issue.']) {
    assert.deepEqual(flagged(text), ['the article'], text);
  }
});

test('the name must be in the same block: a paragraph, list item, table row or heading; a Sources section clears only its own paragraphs', () => {
  assert.deepEqual(flagged('As the article says.\n\nhttps://example.com/a\n'), ['the article'], 'the next paragraph');
  assert.deepEqual(flagged('- As the article says.\n- https://example.com/a\n'), ['the article'], 'the next list item');
  assert.deepEqual(flagged('- As the article says,\n  continued https://example.com/a\n'), [], 'a continued list item');
  assert.deepEqual(flagged('| the paper | x |\n| https://example.com | y |\n'), ['the paper'], 'another table row');
  assert.deepEqual(flagged('## What the study found\nhttps://example.com\n'), ['the study'], 'a heading is its own block');
  const sources = '## Goal\n\nDo what the article says.\n\n## Sources\n\n- The article: "Testing Trophy Explained", https://example.com\n';
  assert.deepEqual(findUnnamedSources(sources), { citations: [{ phrase: 'the article', line: 3 }], total: 1 });
});

test('fenced code blocks and code spans are not read for phrases', () => {
  assert.deepEqual(flagged('```\nthe article\n```\n~~~md\nthe paper\n~~~\nUse `the study` here.\n'), []);
  assert.deepEqual(flagged('```\nhttps://example.com\n```\nthe article\n'), ['the article'], 'a URL in a fence names nothing outside it');
});

test('reports at most ten citations and counts them all; reads the first 200 KB; a non-string is none', () => {
  assert.deepEqual(UNNAMED_SOURCE_LIMITS, { bytes: 200 * 1024, reported: 10 });
  const many = Array.from({ length: 13 }, () => 'As the paper says.').join('\n\n');
  const r = findUnnamedSources(many);
  assert.equal(r.total, 13);
  assert.deepEqual(r.citations.map((c) => c.line), [1, 3, 5, 7, 9, 11, 13, 15, 17, 19]);
  assert.deepEqual(findUnnamedSources(`${'x'.repeat(UNNAMED_SOURCE_LIMITS.bytes)}\n\nthe paper`).total, 0);
  for (const v of [null, undefined, 42, ['the paper'], { spec: 'the paper' }]) assert.deepEqual(findUnnamedSources(v), { citations: [], total: 0 });
});

test('linear on hostile text', () => {
  const shapes: [string, (n: number) => string][] = [
    ['slashes', (n) => `the paper ${'a/'.repeat(n)}`],
    ['dots', (n) => `the paper ${'a.'.repeat(n)}`],
    ['quote', (n) => `the paper "${'a '.repeat(n)}`],
    ['stars', (n) => `the paper *${'a '.repeat(n)}`],
    ['brackets', (n) => `the paper ${'['.repeat(n)}`],
    ['backticks', (n) => `the paper ${'`a'.repeat(n)}`],
    ['phrases', (n) => 'the paper '.repeat(n)],
  ];
  for (const [name, make] of shapes) assertLinear(name, (size) => { const text = make(size / 2); return () => findUnnamedSources(text); });
});

test('config: specSources.mode is flag or off, flag by default; off reads nothing', () => {
  assert.deepEqual(DEFAULT_CONFIG.specSources, { mode: 'flag' });
  assert.deepEqual([...SPEC_SOURCES_MODES], ['off', 'flag']);
  assert.equal(specSourcesMode(DEFAULT_CONFIG), 'flag');
  assert.equal(specSourcesMode(mergeConfig(DEFAULT_CONFIG, { specSources: { mode: 'off' } })), 'off');
  for (const cfg of [null, {}, { specSources: 'off' }, { specSources: { mode: 'block' } }]) assert.equal(specSourcesMode(cfg), 'flag');
  assert.deepEqual(specSourcesConfigProblems({}), []);
  assert.deepEqual(specSourcesConfigProblems({ specSources: { mode: 'off' } }), []);
  assert.deepEqual(specSourcesConfigProblems({ specSources: 'off' }), ['specSources must be an object with mode.']);
  assert.deepEqual(specSourcesConfigProblems({ specSources: { mode: 'block', extra: 1 } }), ['specSources.extra is not a setting: use mode.', 'specSources.mode must be one of: off, flag.']);
  const spec = 'As the paper says.';
  assert.deepEqual(unnamedSourcesVerdict(spec, { specSources: { mode: 'off' } }), { mode: 'off', citations: [], total: 0 });
  assert.deepEqual(unnamedSourcesVerdict(spec, DEFAULT_CONFIG), { mode: 'flag', citations: [{ phrase: 'the paper', line: 1 }], total: 1 });
});

test('the line spec-done prints: empty for none, one line per citation, and how many more past the cap', () => {
  assert.equal(unnamedSourcesLine({ citations: [], total: 0 }), '');
  assert.equal(unnamedSourcesLine({ citations: [{ phrase: 'the paper', line: 4 }], total: 1 }),
    'Sources: 1 citation names no source (specSources.mode flag), recorded as sloppy work. Name each source with its title and a link, issue number or file path in the same paragraph:\n- line 4: "the paper"');
  const capped = findUnnamedSources(Array.from({ length: 12 }, () => 'the talk').join('\n\n'));
  const lines = unnamedSourcesLine(capped).split('\n');
  assert.equal(lines.length, 12);
  assert.match(lines[0] ?? '', /^Sources: 12 citations name no source/);
  assert.equal(lines.at(-1), '- and 2 more');
});
