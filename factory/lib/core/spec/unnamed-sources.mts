// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// Unnamed sources (#728): a reader must be able to follow every source a task rests on. spec-done flags, and never
// refuses, a spec that cites a source by a bare phrase ("the article", "the RFC") with nothing near it that names it.
// "Near" is the same block: the paragraph, list item, table row or heading the phrase is in. A block names a source
// when it holds a URL, a markdown link, an issue or pull request reference (#123, owner/repo#123), a file path (one
// with a known extension, or any code span holding a slash), a quoted title of two or more words ("..." or *...*), or
// an RFC number. Fenced code blocks and code spans are never searched for phrases. A `## Sources` or `## References`
// section gets no special treatment: its own paragraphs name what they name, and it does not clear a phrase in another
// section, because a reader at the phrase cannot tell which of its entries is meant. English phrases only.
import { fenced, RUN_HEADING, blankCode } from '../markdown.mts';
import { isOneOf, isPlain } from '../values.mts';
import { LINE_BREAKERS } from '../base.mts';
import { spanBodies } from './code-spans.mts';

/** The bare phrases that cite a source, each read after "the" as whole words, in any letter case; a space may be any run of spaces. */
export const UNNAMED_SOURCE_PHRASES = Object.freeze(['article', 'research', 'paper', 'whitepaper', 'study', 'RFC', 'design doc', 'blog post', 'talk'] as const);

/** A `specSources.mode`: `flag` prints and records unnamed citations, `off` reads nothing. */
export const SPEC_SOURCES_MODES = Object.freeze(['off', 'flag'] as const);

/** A `specSources.mode`. */
export type SpecSourcesMode = (typeof SPEC_SOURCES_MODES)[number];

/** The most the check reads and reports: the first 200 KB of the spec, and ten citations (the count covers all it found). */
export const UNNAMED_SOURCE_LIMITS = Object.freeze({ bytes: 200 * 1024, reported: 10 });

/** One citation that names no source: the phrase as the spec writes it, and its 1-based line. */
export interface UnnamedSource {
  readonly phrase: string;
  readonly line: number;
}

/** What the check found: up to UNNAMED_SOURCE_LIMITS.reported citations, in line order, and how many there were in all. */
export interface UnnamedSources {
  readonly citations: readonly UnnamedSource[];
  readonly total: number;
}

/** The check as spec-done runs it: the mode and what it found (nothing under off). */
export interface UnnamedSourcesVerdict extends UnnamedSources {
  readonly mode: SpecSourcesMode;
}

// 'the research notes' are the factory's own notes (notes.md), named by their N ids, not a cited source.
const PHRASE = new RegExp(`\\bthe\\s+(?:${UNNAMED_SOURCE_PHRASES.map((p) => p.replace(' ', '\\s+')).join('|')})\\b(?<!research)|\\bthe\\s+research\\b(?!\\s+notes?\\b)`, 'gi');
const EXTENSIONS = 'md|mdx|txt|pdf|html?|json|ya?ml|toml|csv|mts|cts|ts|tsx|mjs|cjs|js|jsx|py|rb|go|rs|java|kt|cs|cpp|sql|sh|ps1|docx?|pptx?|xlsx?';
// Each way a block can name a source. Every pattern is linear: no two quantifiers compete for the same characters.
const NAMES: readonly RegExp[] = [
  /\bhttps?:\/\/\S/i,
  /\bwww\.[a-z0-9-]+\.[a-z]/i,
  /\[[^[\]\n]+\]\([^)\s]+\)/,
  /\[[^[\]\n]+\]\[[^[\]\n]*\]/,
  /(?<![\w&/])#\d+\b/,
  /(?<![\w.-])[\w.-]+\/[\w.-]+#\d+\b/,
  new RegExp(`(?<![\\w./-])[\\w./-]*\\w\\.(?:${EXTENSIONS})\\b`, 'i'),
  /\bRFC[ -]?\d{3,5}\b/i,
];
// A quoted or italic title: the text between the marks, which must hold two or more words.
const TITLES: readonly RegExp[] = [/"([^"\n]+)"/g, /\u201c([^\u201d\n]+)\u201d/g, /(?<![*\w])\*([^*\n]+)\*(?![*\w])/g, /(?<![_\w])_([^_\n]+)_(?![_\w])/g];
// Two or more words: no space at either end and one inside. Three simple tests, not one nested pattern (lesson L30).
const twoWords = (s: string): boolean => /^\S/.test(s) && /\S$/.test(s) && /\s/.test(s);

/** Whether a block's text names a source in one of the ways NAMES and TITLES list, or in a code span that holds a slash. */
function namesASource(lines: readonly string[]): boolean {
  const text = lines.join('\n');
  return NAMES.some((re) => re.test(text))
    || TITLES.some((re) => [...text.matchAll(re)].some((m) => twoWords(m[1] ?? '')))
    || lines.some((l) => spanBodies(l).some((b) => b.includes('/')));
}

/** The spec's blocks outside fenced code: each a run of lines, with 1-based line numbers, split at blank lines, headings, list items and table rows. */
function blocks(text: string): { line: number; text: string }[][] {
  const out: { line: number; text: string }[][] = [];
  let current: { line: number; text: string }[] = [];
  const end = (): void => { if (current.length) out.push(current); current = []; };
  fenced(text).forEach((l, i) => {
    const row = { line: i + 1, text: l.line };
    if (l.inFence || !l.line.trim()) return end();
    if (RUN_HEADING.test(l.line) || /^\s*\|/.test(l.line)) { end(); current = [row]; return end(); }
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(l.line)) end();
    current.push(row);
  });
  end();
  return out;
}

/**
 * The citations in a spec that name no source: each bare phrase of UNNAMED_SOURCE_PHRASES after "the" in a block that
 * names nothing (see the file's head for what a block and a name are).
 * Requires: nothing; any value is read as text (a non-string reads as none).
 * Ensures: at most UNNAMED_SOURCE_LIMITS.reported citations, in line order, from the first UNNAMED_SOURCE_LIMITS.bytes
 * characters; `total` counts every one found there; phrases in fenced code or code spans are not read; pure; never throws.
 */
export function findUnnamedSources(spec: unknown): UnnamedSources {
  if (typeof spec !== 'string') return { citations: [], total: 0 };
  const found: UnnamedSource[] = [];
  for (const block of blocks(spec.slice(0, UNNAMED_SOURCE_LIMITS.bytes))) {
    const hits = block.flatMap((row) => [...blankCode(row.text).matchAll(PHRASE)].map((m) => ({ phrase: m[0].replace(/\s+/g, ' '), line: row.line })));
    if (hits.length && !namesASource(block.map((r) => r.text))) found.push(...hits);
  }
  return { citations: found.slice(0, UNNAMED_SOURCE_LIMITS.reported), total: found.length };
}

/**
 * The unnamed sources check's mode.
 * Requires: nothing; any value is read.
 * Ensures: cfg.specSources.mode when it is one of SPEC_SOURCES_MODES, else `flag`; never throws.
 */
export function specSourcesMode(cfg: unknown): SpecSourcesMode {
  const block = isPlain(cfg) ? cfg.specSources : undefined;
  const mode = isPlain(block) ? block.mode : undefined;
  return isOneOf(SPEC_SOURCES_MODES, mode) ? mode : 'flag';
}

/**
 * What is wrong with the `specSources` key, as sentences, for job.mjs's start-up check.
 * Requires: nothing; any value is read.
 * Ensures: [] for a missing key or an object holding at most `mode`, which is off or flag; else one problem per fault;
 * never throws.
 */
export function specSourcesConfigProblems(cfg: unknown): string[] {
  const block = isPlain(cfg) ? cfg.specSources : undefined;
  if (block === undefined) return [];
  if (!isPlain(block)) return ['specSources must be an object with mode.'];
  const problems = Object.keys(block).filter((k) => k !== 'mode').map((k) => `specSources.${k.replace(LINE_BREAKERS, ' ').slice(0, 40)} is not a setting: use mode.`);
  if (block.mode !== undefined && !isOneOf(SPEC_SOURCES_MODES, block.mode)) problems.push(`specSources.mode must be one of: ${SPEC_SOURCES_MODES.join(', ')}.`);
  return problems;
}

/**
 * The unnamed sources check as spec-done runs it: off reads nothing; flag reads the spec (findUnnamedSources).
 * Requires: nothing; any spec and config value is read.
 * Ensures: no citations and a total of 0 under off; else what findUnnamedSources gives; pure; never throws.
 */
export function unnamedSourcesVerdict(spec: unknown, cfg: unknown): UnnamedSourcesVerdict {
  const mode = specSourcesMode(cfg);
  return mode === 'off' ? { mode, citations: [], total: 0 } : { mode, ...findUnnamedSources(spec) };
}

/**
 * What spec-done prints for the check: '' when nothing was found; else a first line with the count, then one line per
 * reported citation, then how many more were found past the cap.
 * Requires: verdict is what unnamedSourcesVerdict gave.
 * Ensures: '' for a total of 0; every line is one line (a phrase holds only letters and spaces); pure; never throws.
 */
export function unnamedSourcesLine(verdict: UnnamedSources): string {
  if (!verdict.total) return '';
  const n = verdict.total;
  const more = n - verdict.citations.length;
  return [
    `Sources: ${n} citation${n === 1 ? ' names' : 's name'} no source (specSources.mode flag), recorded as sloppy work. Name each source with its title and a link, issue number or file path in the same paragraph:`,
    ...verdict.citations.map((c) => `- line ${c.line}: "${c.phrase}"`),
    ...(more > 0 ? [`- and ${more} more`] : []),
  ].join('\n');
}
