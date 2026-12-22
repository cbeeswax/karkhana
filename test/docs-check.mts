// The filesystem half of the docs check that test/docs.test.mts runs: which Markdown files are checked, and what is wrong in one.
// Not a *.test.mts file, so the runner does not run it on its own; test/ is not installed into projects.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import {
  lintMermaid,
  relativeLinks,
} from '../factory/lib/core.mts';

// statSync follows symlinks; a dangling one throws, and is not a file.
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function names(dir: string): string[] | null {
  try {
    return readdirSync(dir);
  } catch {
    return null;
  }
}

/** The Markdown files checked, relative to `root`: 'README.md' first when present, then each top-level 'docs/<name>.md', sorted. */
export function docFiles(root: string): string[] {
  const files = names(root)?.includes('README.md') && isFile(join(root, 'README.md')) ? ['README.md'] : [];
  const docs = (names(join(root, 'docs')) ?? []).filter((name) => name.endsWith('.md') && isFile(join(root, 'docs', name))).sort();
  return [...files, ...docs.map((name) => `docs/${name}`)];
}

/**
 * What is wrong with a link from `rel` to `target`, or null. The path is built with path.posix from the repository root, as
 * GitHub resolves it, and walked with exact case, because macOS and Windows ignore case and Linux and GitHub do not.
 */
function linkProblem(root: string, rel: string, target: string): string | null {
  const p = posix.normalize(target.startsWith('/') ? target.replace(/^\/+/, '') : posix.join(posix.dirname(rel), target));
  if (p === '..' || p.startsWith('../')) return 'points outside the repository.';
  let dir = root;
  const actual = [];
  for (const segment of p.split('/').filter((s) => s && s !== '.')) {
    const here = names(dir);
    if (!here) return 'does not exist.';
    if (!here.includes(segment)) {
      const other = here.filter((name) => name.toLowerCase() === segment.toLowerCase()).sort()[0];
      return other === undefined ? 'does not exist.' : `exists only as "${[...actual, other].join('/')}"; links are case-sensitive on Linux and on GitHub.`;
    }
    actual.push(segment);
    dir = join(dir, segment);
  }
  return null;
}

/** Every broken mermaid block and dead relative link in `rel`, each starting `<rel>: `. A read error is thrown. */
export function docProblems(root: string, rel: string): string[] {
  const text = readFileSync(join(root, rel), 'utf8');
  const problems = lintMermaid(text).map((p) => `${rel}: ${p}`);
  for (const { line, target } of relativeLinks(text)) {
    const problem = linkProblem(root, rel, target);
    if (problem) problems.push(`${rel}: line ${line}: "${target}" ${problem}`);
  }
  return problems;
}

/** The lines of `text` split on /\r?\n/, without the empty element a final newline leaves. */
function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** A fenced block: its opener's 1-based line, its info string, trimmed, and the lines between the fences. */
interface Fence {
  line: number;
  info: string;
  body: string[];
}

/**
 * Every fenced block of `lines`: its opener's 1-based line, its info string, the lines between the fences and whether a fence
 * line sits at `i`. A line with at most three spaces then three or more backticks or tildes opens one; the next line made of at
 * least as many of the same character, with optional spaces, closes it; an unclosed fence runs to the end.
 */
function fencesOf(lines: readonly string[]): { blocks: Fence[]; inFence: boolean[] } {
  const blocks: Fence[] = [];
  const inFence: boolean[] = new Array<boolean>(lines.length).fill(false);
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i] ?? '');
    if (!open) continue;
    // Both groups always take part in a match; the defaults only tell the type checker so.
    const [, mark = '', info = ''] = open;
    const block: Fence = { line: i + 1, info: info.trim(), body: [] };
    inFence[i] = true;
    for (i++; i < lines.length; i++) {
      inFence[i] = true;
      const text = lines[i] ?? '';
      const close = text.trim();
      if (close.length >= mark.length && close === mark.charAt(0).repeat(close.length)) break;
      block.body.push(text);
    }
    blocks.push(block);
  }
  return { blocks, inFence };
}

/** The mermaid blocks of `text` as { line, body }: the fences whose info string's first word is `mermaid`, each with its opener's 1-based line and its lines. */
export function mermaidBlocks(text: string): { line: number; body: string[] }[] {
  return fencesOf(linesOf(text))
    .blocks.filter((b) => b.info.split(/\s+/)[0] === 'mermaid')
    .map(({ line, body }) => ({ line, body }));
}

/** The bodies of the mermaid blocks of `text`, each as its lines. */
export function mermaidBodies(text: string): string[][] {
  return mermaidBlocks(text).map((b) => b.body);
}

const NODE = /([A-Za-z_][\w-]*)(\(\[|\{\{|\[|\(|\{)"([^"]*)"(?:\]\)|\}\}|\]|\)|\})/g;
const EDGE_LABEL = /(?:-->|-\.->)\|([^|]*)\||--\s+(.+?)\s+-->|-\.\s+(.+?)\s+\.->/g;
const ARROW = /-->|\.->/;
const NOT_A_STATEMENT = /^(?:subgraph|end|classDef|class|style|linkStyle)(?:\s|$)/;

/**
 * The labels of a flowchart body given as its lines: `nodes` maps each node id to the quoted label of its first declaration
 * (`id["…"]`, `id("…")`, `id{"…"}`, `id{{"…"}}`, `id(["…"])`), or to null for a bare id used only on an edge line (ids joined
 * by `&` included); `edgeLabels` lists the text of each `-- text -->`, `-. text .->`, `-->|text|` and `-.->|text|`, in order.
 * Subgraph, end and styling lines are skipped, so a subgraph title is not a node.
 */
export function flowchartLabels(body: readonly string[]): { nodes: Map<string, string | null>; edgeLabels: string[] } {
  const nodes = new Map<string, string | null>();
  const edgeLabels: string[] = [];
  for (const raw of body) {
    const line = raw.trim();
    if (NOT_A_STATEMENT.test(line)) continue;
    const ids = line.replace(NODE, (_: string, id: string, shape: string, label: string) => {
      if (!nodes.has(id)) nodes.set(id, label);
      return id;
    });
    if (!ARROW.test(ids)) continue;
    // One of the three alternatives matched, so one group is set; the final '' only tells the type checker so.
    const bare = ids.replace(EDGE_LABEL, (_: string, piped: string | undefined, spaced: string | undefined, dotted: string | undefined) => {
      edgeLabels.push(piped ?? spaced ?? dotted ?? '');
      return ' --> ';
    });
    for (const part of bare.replace(/:::[\w-]+/g, '').split(/-->|-\.->|&/)) {
      const id = part.trim();
      if (/^[A-Za-z_][\w-]*$/.test(id) && !nodes.has(id)) nodes.set(id, null);
    }
  }
  return { nodes, edgeLabels };
}

/** Each paragraph outside fences and tables as { line, text }: its first line (1-based) and its visible text. */
function paragraphsOf(lines: readonly string[], inFence: readonly boolean[]): { line: number; text: string }[] {
  const paragraphs: { line: number; parts: string[] }[] = [];
  let open: { line: number; parts: string[] } | null = null;
  lines.forEach((line, i) => {
    if (inFence[i] || !line.trim() || /^ {0,3}\|/.test(line)) {
      open = null;
      return;
    }
    if (!open || /^\s*(?:#|>|[-*+] |\d+[.)] )/.test(line)) {
      open = { line: i + 1, parts: [] };
      paragraphs.push(open);
    }
    open.parts.push(line.trim());
  });
  return paragraphs.map(({ line, parts }) => ({ line, text: parts.join(' ').replace(/\]\([^\s)]*(?: "[^"]*")?\)/g, ']') }));
}

const HEADLINE = 'Planted problems detected';
const HAND_COPIED_COUNT = /\b\d[\d,]*\s+(?:small\s+)?(?:fixtures|cases|stages|lessons|rules|reviewers|tickets|agents|checks|commits)\b/gi;

/**
 * What keeps README.md from being a front page that reads in two minutes, one string per problem, in a fixed order: too many
 * lines (160) or words (1500), a paragraph over 400 visible characters, more than one mermaid block or one that is not a
 * flowchart, a fence with no language, not exactly one benchmark headline equal to `headline` (the scorecard's), and a count
 * copied by hand into the prose, which goes stale.
 */
export function frontPageProblems(text: string, headline: string | undefined): string[] {
  const lines = linesOf(text);
  const { blocks, inFence } = fencesOf(lines);
  const problems: string[] = [];
  if (lines.length > 160) problems.push(`README.md has ${lines.length} lines; the limit is 160.`);
  const words = (text.match(/\S+/g) ?? []).length;
  if (words > 1500) problems.push(`README.md has ${words} words; the limit is 1500.`);
  for (const p of paragraphsOf(lines, inFence)) {
    if (p.text.length > 400) problems.push(`README.md line ${p.line}: a paragraph of ${p.text.length} characters; the limit is 400.`);
  }
  const mermaid = blocks.filter((b) => b.info.split(/\s+/)[0] === 'mermaid');
  if (mermaid.length > 1) {
    problems.push(`README.md has ${mermaid.length} mermaid blocks; it may have one.`);
  } else if (mermaid.length === 1) {
    const first = (mermaid[0]?.body.find((l) => l.trim()) ?? '').trim();
    if (first !== 'flowchart LR' && first !== 'flowchart TD') {
      problems.push(`README.md: the mermaid block starts with "${first}", not flowchart LR or flowchart TD.`);
    }
  }
  for (const b of blocks.filter((b) => !b.info)) problems.push(`README.md line ${b.line}: a fence with no language; draw diagrams in mermaid.`);
  const headlines = lines.flatMap((l, i) => (l.includes(HEADLINE) ? [i] : []));
  const [only] = headlines;
  if (headlines.length !== 1 || only === undefined) {
    problems.push(`README.md has the benchmark headline ${headlines.length} times; it needs exactly one.`);
  } else if (lines[only] !== headline) {
    problems.push(`README.md line ${only + 1} is not the scorecard headline: ${headline}`);
  }
  lines.forEach((line, i) => {
    if (inFence[i] || headlines.includes(i)) return;
    for (const [match] of line.matchAll(HAND_COPIED_COUNT)) problems.push(`README.md line ${i + 1}: "${match}" is a hand-copied count.`);
  });
  return problems;
}
