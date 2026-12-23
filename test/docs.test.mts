import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docFiles, docProblems, flowchartLabels, frontPageProblems, mermaidBlocks, mermaidBodies } from './docs-check.mts';

const root = fileURLToPath(new URL('..', import.meta.url));

for (const rel of docFiles(root)) {
  test(`docs: ${rel} has no broken mermaid block and no dead relative link`, () => {
    assert.deepEqual(docProblems(root, rel), []);
  });
}

/** A throwaway directory holding `files` (path to text), removed after the test. */
function fixture(t: TestContext, files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'docs-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test('docs: docFiles lists README.md, then the top-level docs/*.md files that are files, sorted', (t) => {
  assert.equal(docFiles(root)[0], 'README.md', 'this repository');
  const dir = fixture(t, { 'README.md': '', 'docs/b.md': '', 'docs/a.md': '', 'docs/notes.txt': '', 'docs/sub/x.md': '' });
  assert.deepEqual(docFiles(dir), ['README.md', 'docs/a.md', 'docs/b.md']);
  let linked = true;
  try {
    symlinkSync(join(dir, 'docs', 'nowhere.md'), join(dir, 'docs', 'gone.md'));
  } catch {
    linked = false; // Windows without the symlink privilege
  }
  if (linked) assert.deepEqual(docFiles(dir), ['README.md', 'docs/a.md', 'docs/b.md'], 'a dangling symlink is not a file');
  assert.deepEqual(docFiles(fixture(t, { 'README.md': '' })), ['README.md']);
  assert.deepEqual(docFiles(fixture(t, { 'README.md': '', docs: 'a file' })), ['README.md'], 'docs as a file adds nothing');
  assert.deepEqual(docFiles(fixture(t, { 'readme.md': '', 'docs/a.md': '' })), ['docs/a.md'], 'README.md in exact case only');
});

const README = [
  '[ok](docs/Guide.md) [dir](docs/) [root](/LICENSE)',
  '[bad](docs/missing.md)',
  '[case](docs/guide.md)',
  '[out](../outside.md)',
  '`[code](nope.md)`',
  '```fence',
  '[fenced](nope.md)',
  '```',
  '```mermaid',
  'flowchart LR',
  '  A[x (y)] --> B',
  '```',
];

test('docs: docProblems names broken diagrams, then dead, wrong-case and outside links, in order', (t) => {
  const files = { LICENSE: 'x', 'docs/Guide.md': '[back](../README.md)', 'README.md': README.join('\n') };
  const dir = fixture(t, files);
  assert.deepEqual(docProblems(dir, 'README.md'), [
    'README.md: Line 11 (mermaid block 1, line 2): The character ( inside an unquoted label breaks the diagram. Quote the whole label, as in id["text"].',
    'README.md: line 2: "docs/missing.md" does not exist.',
    'README.md: line 3: "docs/guide.md" exists only as "docs/Guide.md"; links are case-sensitive on Linux and on GitHub.',
    'README.md: line 4: "../outside.md" points outside the repository.',
  ]);
  const fixed = README.filter((_, i) => i < 1 || i > 3).map((l) => l.replace('A[x (y)]', 'A["x (y)"]'));
  writeFileSync(join(dir, 'README.md'), fixed.join('\n'));
  assert.deepEqual(docProblems(dir, 'README.md'), []);
  assert.deepEqual(docProblems(dir, 'docs/Guide.md'), []);
  const one = (text: string, rel = 'README.md') => {
    writeFileSync(join(dir, rel), text);
    return docProblems(dir, rel);
  };
  assert.deepEqual(one('[up](../../x.md)', 'docs/Guide.md'), ['docs/Guide.md: line 1: "../../x.md" points outside the repository.']);
  assert.deepEqual(one('[deep](LICENSE/x)'), ['README.md: line 1: "LICENSE/x" does not exist.'], 'a file in the middle');
  const back = `../${basename(dir)}/LICENSE`;
  assert.deepEqual(one(`[back](${back})`), [`README.md: line 1: "${back}" points outside the repository.`], 'out and back in');
  assert.deepEqual(one('[a](/docs/) [b](/./LICENSE)'), []);
  assert.deepEqual(one('[a](docs\\Guide.md)'), ['README.md: line 1: "docs\\Guide.md" does not exist.'], 'a backslash is never a separator');
  assert.deepEqual(one(['```mermaid', 'flowchart LR', '  A[x', '```', '[a](nope.md)'].join('\r\n')).length, 2, 'CRLF');
});

test('docs: boundary probes for relative links and reference definitions', (t) => {
  const dir = fixture(t, { LICENSE: 'x', 'docs/a.md': '', 'docs/my file.md': '' });
  const check = (text: string) => {
    writeFileSync(join(dir, 'README.md'), text);
    return docProblems(dir, 'README.md');
  };
  const pass = [
    'No links here.', '[a](LICENSE) and [b](LICENSE)', '[a](b c)', '[a](nope.md', '`[a](nope.md)`', '```\n[a](nope.md)\n```',
    '[see (this)](LICENSE)', '![logo](docs/a.md)', '[![badge](LICENSE)](docs/a.md)', '[a](docs/a.md#part)',
    '[a](https://example.com/x) and [m](mailto:a@example.com)', '[a](#nowhere)', '[a](/LICENSE)', '[a](<docs/a.md>)',
    '[a](docs/a.md "Title")', '[a](docs/) and [b](./LICENSE) and [c](docs/../LICENSE)', '[a](docs/a.md?plain=1)',
    '[a](//cdn.example.com/x)', '[a]()', '[a](docs/my%20file.md)', '[a](LICENSE )', '[a](LICENSE#)', '[a](.)', '[a](README.md)',
    '[a](/docs/)', '[a](/./LICENSE)', '[a](C:/x.md)', '[a](docs/a\\.md)', '[r]: docs/a\\.md', 'No definitions.',
    '[r]: LICENSE\n[s]: docs/a.md', '    [r]: nope.md', '[^1]: a footnote', '[Note]: see the gate section below',
    '[r]: nope.md and more words', '[My Ref]: LICENSE', '[r]: <docs/a.md> "Title"', '[r]: https://example.com', "[r]: LICENSE 'T'",
  ];
  const hold = [
    '[a](docs/b.md)', '[a](license)', '[a](../x.md)', '[a](docs/a.md/x)', '[a](%zz.md)', '[a](..)', '[a](%2E%2E/x.md)',
    `[a](../${basename(dir)}/LICENSE)`, '[a](docs\\a.md)', '[a](LICENS\\E)', '[a](LICENSE\\))', '[a](a&amp;b.md)', '[r]: docs/zz.md',
  ];
  for (const text of pass) assert.deepEqual(check(text), [], text);
  for (const text of hold) assert.equal(check(text).length, 1, text);
  assert.deepEqual(check('[a](LICENSE\\))'), ['README.md: line 1: "LICENSE)" does not exist.']);
});

const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');
const scorecardHeadline = () => read('bench/SCORECARD.md').split(/\r?\n/).find((l) => l.startsWith('Planted problems detected: '));

test('docs: README.md is a front page: size, at most one flowchart, the scorecard headline, no hand-copied count', () => {
  assert.deepEqual(frontPageProblems(read('README.md'), scorecardHeadline()), []);
});

const FACTORY_LINE = /^!\[([^\]]+)\]\(docs\/images\/factory-line\.svg\)$/;

test('docs: flowchartLabels reads each node and edge label form, skips styling and subgraph lines, and counts bare ids', () => {
  const body = [
    'flowchart TD',
    '  subgraph box["A title"]',
    '    a["square"] --> b("round") --> c{"diamond"}',
    '  end',
    '  d{{"hexagon"}} -->|piped| e(["stadium"])',
    '  e -.->|dotted pipe| a',
    '  a -- spaced text --> f',
    '  f -. dotted text .-> a["redeclared"]',
    '  g & h -->|joined| a',
    '  i:::warm --> a',
    '  classDef warm fill:#fff',
    '  class a,b warm',
    '  style a fill:#fff',
    '  linkStyle 0 stroke:#000',
    '  lonely["no edge"]',
  ];
  const { nodes, edgeLabels } = flowchartLabels(body);
  assert.deepEqual([...nodes], [
    ['a', 'square'], ['b', 'round'], ['c', 'diamond'], ['d', 'hexagon'], ['e', 'stadium'],
    ['f', null], ['g', null], ['h', null], ['i', null], ['lonely', 'no edge'],
  ]);
  assert.deepEqual(edgeLabels, ['piped', 'dotted pipe', 'spaced text', 'dotted text', 'joined']);
  assert.deepEqual(flowchartLabels(['flowchart LR', 'x --> y']).nodes, new Map([['x', null], ['y', null]]), 'unlabelled bare nodes count');
  assert.deepEqual(flowchartLabels([]), { nodes: new Map(), edgeLabels: [] });
});

test('docs: README.md shows the factory line picture, then a line that points to docs/how-it-works.md', () => {
  const text = read('README.md');
  assert.deepEqual(mermaidBodies(text), [], 'the README shows a picture, not a chart');
  const fileLines = text.split(/\r?\n/);
  const at = fileLines.findIndex((l) => FACTORY_LINE.test(l));
  assert.ok(at > fileLines.indexOf('## How it works'), 'the picture sits under ## How it works');
  const alt = FACTORY_LINE.exec(fileLines[at] ?? '')?.[1] ?? '';
  const flow = [
    'GitHub issues', 'Sentry errors', 'inbox notes', 'any command', 'intake', 'design', 'spec', 'build', 'GATE', 'reviews', 'approve', 'base check',
    'merged', 'spec check', 'gaps', 'fails', 'builder', 'reject', 'answers questions', 'approves the plan', 'risk', 'protected paths', 'spot-check',
    'which tests ran', 'lesson',
  ];
  assert.deepEqual(flow.filter((words) => !alt.includes(words)), [], 'the alt text describes the whole flow');
  const after = fileLines.slice(at + 1).find((l) => l.trim()) ?? '';
  assert.ok(after.includes('](docs/how-it-works.md)'), after);
  assert.match(after, /\bdesign\b/i);
  assert.match(after, /\bspec check\b/i);
});

/** The drawn pictures a docs page shows, in order (#621). */
const PICTURES: readonly (readonly [string, readonly string[]])[] = [
  ['docs/how-it-works.md', ['the-line.svg', 'back-and-stop.svg', 'reads-and-keeps.svg', 'gate-steps.svg']],
  ['docs/learning.md', ['learning-loop.svg']],
];
/** The most boxes one picture or flowchart may hold: past this it stops being read at a glance. */
const MAX_BOXES = 14;

test('docs: each page shows its drawn pictures in order, each with alt text that is the picture\'s own description (#621)', () => {
  for (const [page, files] of PICTURES) {
    const shown = [...read(page).matchAll(/^!\[([^\]]+)\]\(images\/([a-z-]+\.svg)\)$/gm)];
    assert.deepEqual(shown.map((m) => m[2]), files, page);
    for (const m of shown) {
      const svg = read(`docs/images/${m[2]}`);
      const desc = /<desc id="desc">([^<]+)<\/desc>/.exec(svg)?.[1] ?? '';
      assert.ok(desc.length >= 120, `${m[2]} describes itself for a screen reader`);
      assert.equal(m[1], desc.replaceAll('&amp;', '&'), `${page} gives ${m[2]} its own description as alt text`);
    }
  }
  const how = read('docs/how-it-works.md').split(/\r?\n/);
  const firstSection = how.findIndex((l) => l.startsWith('## '));
  const opening = how.slice(how.indexOf('# How it works'), firstSection).filter((l) => l.startsWith('!['));
  assert.equal(opening.length, 3, 'three pictures sit under the title, before the first ## heading');
  assert.ok(how.slice(0, firstSection).some((l) => l.includes("Design and the spec check run only when the job's plan needs them.")));
});

test('docs: a drawn picture is labelled for a screen reader, keeps its text readable and holds few boxes (#621)', () => {
  for (const file of PICTURES.flatMap(([, files]) => files)) {
    const svg = read(`docs/images/${file}`);
    assert.match(svg, /^<svg [^>]*role="img" aria-labelledby="title desc">/, file);
    assert.match(svg, /<title id="title">[^<]+<\/title>/, file);
    const sizes = [...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
    assert.ok(sizes.length > 0 && Math.min(...sizes) >= 11.5, `${file}: text of ${Math.min(...sizes)}px is too small`);
    // A box is a rounded rectangle at least 30 high; the frame and the legend's swatches are not boxes.
    const boxes = [...svg.matchAll(/<rect x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="([\d.]+)" rx/g)].filter((m) => Number(m[2]) >= 30 && Number(m[1]) < 900);
    assert.ok(boxes.length >= 3 && boxes.length <= MAX_BOXES, `${file} holds ${boxes.length} boxes`);
  }
});

test('docs: no flowchart in the docs holds more boxes than a drawn picture may (#621)', () => {
  for (const rel of docFiles(root)) {
    for (const body of mermaidBodies(read(rel))) {
      if (!/^\s*(flowchart|graph)\b/.test(body[0] ?? '')) continue;
      const { nodes } = flowchartLabels(body);
      assert.ok(nodes.size <= MAX_BOXES, `${rel}: a flowchart of ${nodes.size} boxes; split it or draw it`);
    }
  }
});

test('docs: README.md links every docs page and factory/DESIGN.md', () => {
  const readme = read('README.md');
  const pages = [...docFiles(root).filter((rel) => rel.startsWith('docs/')), 'factory/DESIGN.md'];
  assert.deepEqual(pages.filter((rel) => !readme.includes(`](${rel})`) && !readme.includes(`](${rel}#`)), []);
});

// A front page with no problem, for fixtures: a title, a flowchart and the headline. H is any headline; the helper is told it.
const H = 'Planted problems detected: 9 of 9; false positives: 0 of 1; replay findings: 0';
const valid = (...extra: string[]): string => ['# Software Factory', '', '```mermaid', 'flowchart TD', '  a --> b', '```', '', H, '', ...extra].join('\n');
// Extra lines that bring valid() to exactly n words (in a fence, on one line) or n lines (blank, then one word to end on).
const words = (n: number): string[] => ['```text', Array<string>(n - (valid().match(/\S+/g) ?? []).length - 2).fill('w').join(' '), '```'];
const lines = (n: number): string[] => [...Array<string>(n - valid().split('\n').length - 1).fill(''), 'end'];

test('docs: frontPageProblems with nothing, and with one problem of each kind', () => {
  assert.deepEqual(frontPageProblems('', H), ['README.md has the benchmark headline 0 times; it needs exactly one.']);
  assert.deepEqual(frontPageProblems(valid(), H), []);
  const one = {
    'README.md has 161 lines; the limit is 160.': valid(...lines(161)),
    'README.md has 1501 words; the limit is 1500.': valid(...words(1501)),
    'README.md line 10: a paragraph of 401 characters; the limit is 400.': valid('x'.repeat(401)),
    'README.md has 2 mermaid blocks; it may have one.': valid('```mermaid', 'flowchart LR', '  c --> d', '```'),
    'README.md: the mermaid block starts with "graph TD", not flowchart LR or flowchart TD.': valid().replace('flowchart TD', 'graph TD'),
    'README.md line 10: a fence with no language; draw diagrams in mermaid.': valid('```', 'npm test', '```'),
    'README.md has the benchmark headline 0 times; it needs exactly one.': valid().replace(H, 'No score.'),
    'README.md line 10: "104 small fixtures" is a hand-copied count.': valid('It runs 104 small fixtures.'),
  };
  for (const [problem, text] of Object.entries(one)) assert.deepEqual(frontPageProblems(text, H), [problem], problem);
});

test('docs: boundary cases for frontPageProblems', () => {
  const check = (text: string, headline = H) => frontPageProblems(text, headline);
  const pass = {
    'no title': valid().replace('# Software Factory\n', ''),
    'two titles': `# Software Factory\n${valid()}`,
    'title in prose': valid('The Software Factory is a factory.'),
    'any title': valid().replace('# Software Factory', '# X'),
    '160 lines': valid(...lines(160)),
    '1500 words': valid(...words(1500)),
    '400 characters': valid(`${'x'.repeat(396)}[ab](${'t'.repeat(98)})`),
    'long table': valid('| a | b |', '|---|---|', ...Array<string>(100).fill(`| ${'y'.repeat(8)} | ${'z'.repeat(8)} |`)),
    'CRLF': valid('Some prose.').replace(/\n/g, '\r\n'),
    'a titled link target': valid(`${'x'.repeat(396)}[ab](${'t'.repeat(80)} "A title")`),
    'a count inside a fence': valid('```text', '104 small fixtures', '```'),
    'a tilde fence': valid('~~~bash', 'npm test', '~~~'),
    'no diagram': valid().replace('```mermaid', '```text'),
    'a picture instead of a diagram': valid().replace('```mermaid\nflowchart TD\n  a --> b\n```', '![The line](docs/images/line.png)'),
  };
  for (const [name, text] of Object.entries(pass)) assert.deepEqual(check(text), [], name);
  assert.equal(pass['400 characters'].split('\n')[9]?.length, 500, 'the raw paragraph is 500 characters');
  const hold: Record<string, [string, string[]]> = {
    'two diagrams': [valid('```mermaid', 'flowchart LR', '  c --> d', '```'), ['README.md has 2 mermaid blocks; it may have one.']],
    'untyped diagram': [valid().replace('```mermaid', '```'), ['README.md line 3: a fence with no language; draw diagrams in mermaid.']],
    'other first line': [valid().replace('flowchart TD', 'graph TD'), ['README.md: the mermaid block starts with "graph TD", not flowchart LR or flowchart TD.']],
    'no headline': [valid().replace(H, ''), ['README.md has the benchmark headline 0 times; it needs exactly one.']],
    'two headlines': [valid(H), ['README.md has the benchmark headline 2 times; it needs exactly one.']],
    'headline in a sentence': [valid().replace(H, `Today: ${H}.`), [`README.md line 8 is not the scorecard headline: ${H}`]],
    'stale headline': [valid().replace(H, 'Planted problems detected: 1 of 2; false positives: 0 of 1; replay findings: 0'), [`README.md line 8 is not the scorecard headline: ${H}`]],
    '161 lines': [valid(...lines(161)), ['README.md has 161 lines; the limit is 160.']],
    '1501 words': [valid(...words(1501)), ['README.md has 1501 words; the limit is 1500.']],
    '401 characters': [valid('x'.repeat(401)), ['README.md line 10: a paragraph of 401 characters; the limit is 400.']],
    'CRLF, 161 lines': [valid(...lines(161)).replace(/\n/g, '\r\n'), ['README.md has 161 lines; the limit is 160.']],
    'a list item ends a paragraph, a lazy line continues it': [valid('a'.repeat(300), '- '.concat('b'.repeat(300)), 'c'.repeat(200)), ['README.md line 11: a paragraph of 503 characters; the limit is 400.']],
    'a mermaid block with only blank lines': [valid().replace('flowchart TD\n  a --> b', ''), ['README.md: the mermaid block starts with "", not flowchart LR or flowchart TD.']],
    'an unclosed fence hides counts, not headlines': [valid('```text', 'It runs 104 small fixtures.', H), ['README.md has the benchmark headline 2 times; it needs exactly one.']],
    'counts with commas, several on a line': [valid('It ran 1,024 commits and 3 Agents.'), [
      'README.md line 10: "1,024 commits" is a hand-copied count.',
      'README.md line 10: "3 Agents" is a hand-copied count.',
    ]],
  };
  for (const [name, [text, expected]] of Object.entries(hold)) assert.deepEqual(check(text), expected, name);
});

test('docs: mermaidBlocks gives each mermaid fence with its opener line, and skips other fences', () => {
  const [LF, CRLF] = [String.fromCharCode(10), String.fromCharCode(13, 10)];
  const probes = [
    '# Probes', '', '```mermaid', 'flowchart TD', '  A[x ~~~ y] --> B', '', '  B --> C', '```', '',
    '```js', 'const x = 1;', '```', '', '~~~mermaid', 'bad', '~~~', '',
  ].join(LF);
  const expected = [{ line: 3, body: ['flowchart TD', '  A[x ~~~ y] --> B', '', '  B --> C'] }, { line: 14, body: ['bad'] }];
  assert.deepEqual(mermaidBlocks(probes), expected);
  assert.deepEqual(mermaidBlocks(probes.replaceAll(LF, CRLF)), expected, 'CRLF line endings');
  assert.deepEqual(mermaidBlocks(''), []);
});
