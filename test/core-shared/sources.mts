// Shared fixtures for the core tests: reading the factory's own source: the core files, regex literals and functions cut out of the dashboard page (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

/** One source file of the core: its repo path and its text with LF line endings. */
export interface CoreSourceFile {
  path: string;
  text: string;
}

// core.mts re-exports the modules in factory/lib/core/ and its area folders, so a test that reads the source reads them all.
export const CORE_FILES: string[] = ['factory/lib/core.mts', ...readdirSync(new URL('../../factory/lib/core/', import.meta.url), { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.m[jt]s$/.test(f)).sort().map((f) => `factory/lib/core/${f}`)];
export const coreSources = (): CoreSourceFile[] => CORE_FILES.map((path) => ({ path, text: readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n') }));
export const coreSource = (): string => coreSources().map((s) => s.text).join('\n');

// Lesson L30 as a lint over the regex literals of factory/lib/core.mts and factory/bin/job.mjs. regexLiterals pulls
// the literals out of a JavaScript text, riskyShapes names the backtracking shapes a literal's source has, and
// regexLintProblems reports each flagged literal outside L30_ALLOWLIST and each allowlist entry that has stopped
// earning its place.

/** One regex literal regexLiterals found: its source between the slashes, its flags, and its 1-based line. */
export interface RegexLiteral {
  source: string;
  flags: string;
  line: number;
}

// The words after which a `/` starts a regex; after any other word it divides.
export const REGEX_AFTER_WORDS: ReadonlySet<string> = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'instanceof', 'new', 'delete', 'void', 'throw', 'yield', 'await']);

/**
 * Every regex literal in `text`, in source order, as { source, flags, line } with a 1-based line. One pass that skips
 * a shebang line, comments, strings and template text, walks into `${...}`, and reads a `/` as a regex only where an
 * expression may start: at the start, after a punctuator other than `)`, `]` and `}`, or after a REGEX_AFTER_WORDS
 * word. Throws on an unterminated regex, string, comment or template.
 */
export function regexLiterals(text: string): RegexLiteral[] {
  const literals: RegexLiteral[] = [];
  const open: string[] = []; // '{' for a block or object, '${' for a template interpolation
  let i = text.startsWith('#!') ? text.search(/\n|$/) : 0;
  let line = 1;
  let divides = false; // true once a token ends an operand, so a `/` divides
  const unterminated = (what: string, at: number): Error => new Error(`unterminated ${what} on line ${at}`);
  const isWord = (c: string): boolean => c.charCodeAt(0) > 0x7f || /[\w$]/.test(c);
  const step = (): void => { if (text[i] === '\n') line += 1; i += 1; };
  const string = (quote: string): void => {
    const start = line;
    i += 1;
    while (text[i] !== quote) {
      if (i >= text.length || text[i] === '\n') throw unterminated('string', start);
      if (text[i] === '\\') step();
      step();
    }
    i += 1;
    divides = true;
  };
  // From inside a template, up to its closing backtick or past its next `${`.
  const templateText = (): void => {
    const start = line;
    while (text[i] !== '`') {
      if (i >= text.length) throw unterminated('template', start);
      if (text[i] === '$' && text[i + 1] === '{') {
        i += 2;
        open.push('${');
        divides = false;
        return;
      }
      if (text[i] === '\\') step();
      step();
    }
    i += 1;
    divides = true;
  };
  const regex = (): void => {
    let j = i + 1;
    let inClass = false;
    for (let c = text[j]; c !== '/' || inClass; c = text[++j]) {
      if (c === '\\') c = text[++j];
      else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      if (c === undefined || c === '\n' || c === '\r') throw unterminated('regex literal', line);
    }
    let end = j + 1;
    while (/[A-Za-z]/.test(text[end] ?? '')) end += 1;
    literals.push({ source: text.slice(i + 1, j), flags: text.slice(j + 1, end), line });
    i = end;
    divides = true;
  };
  while (i < text.length) {
    const c = text.charAt(i);
    const next = text[i + 1];
    if (/\s/.test(c)) step();
    else if (c === '/' && next === '/') while (i < text.length && text[i] !== '\n') i += 1;
    else if (c === '/' && next === '*') {
      const start = line;
      const end = text.indexOf('*/', i + 2);
      if (end === -1) throw unterminated('comment', start);
      while (i < end + 2) step();
    } else if (c === '/' && divides) {
      i += 1;
      divides = false;
    } else if (c === '/') regex();
    else if (c === '"' || c === "'") string(c);
    else if (c === '`') {
      i += 1;
      templateText();
    } else if (c === '{') {
      open.push('{');
      i += 1;
      divides = false;
    } else if (c === '}') {
      i += 1;
      if (open.pop() === '${') templateText();
      else divides = true;
    } else if (isWord(c)) {
      const start = i;
      while (i < text.length && isWord(text.charAt(i))) i += 1;
      divides = !REGEX_AFTER_WORDS.has(text.slice(start, i));
    } else {
      divides = c === ')' || c === ']';
      i += 1;
    }
  }
  return literals;
}

// sloppyTrend, cut out of the dashboard page and run on its own: it may use no name from outside itself.
export const DASHBOARD = (): string => readFileSync(new URL('../../factory/dashboard/index.html', import.meta.url), 'utf8');

// jobFromHash and timelineRows, cut out of the dashboard page as sloppyTrend is. timelineRows is given the page's
// token, money and duration helpers: the lines from `const tokens = ` to `const dur = `.
/** A function cut out of the dashboard page and run on its own: it takes what the page gives it, and its result is unknown. */
export type PageFunction = (...args: unknown[]) => unknown;
export const loadPageFunction = (signature: string, name: string, helpers: boolean = false): PageFunction => {
  const lines = DASHBOARD().split(/\r?\n/);
  const start = lines.findIndex((l) => l === signature);
  assert.ok(start >= 0, `${name} is declared at the top level`);
  const end = start + lines.slice(start).findIndex((l) => l === '}');
  const from = lines.findIndex((l) => l.startsWith('const tokens = '));
  const to = lines.findIndex((l) => l.startsWith('const dur = '));
  const prelude = helpers ? lines.slice(from, to + 1).join('\n') : '';
  return new Function(`'use strict';\n${prelude}\n${lines.slice(start, end + 1).join('\n')}\nreturn ${name};`)();
};

export const GR_LF = String.fromCharCode(10);
export const grThrows = (): never => { throw new Error('x'); };

// growthTrend, cut out of the dashboard page and run on its own: it may use no name from outside itself.
export const loadGrowthTrend = (): PageFunction => {
  const lines = DASHBOARD().split(/\r?\n/);
  const start = lines.findIndex((l) => l === 'function growthTrend(growth) {');
  assert.ok(start >= 0, 'growthTrend is declared at the top level');
  const end = start + lines.slice(start).findIndex((l) => l === '}');
  return new Function(`'use strict';${GR_LF}${lines.slice(start, end + 1).join(GR_LF)}${GR_LF}return growthTrend;`)();
};

// The source with each comment's continuation lines joined, so a sentence the spec quotes reads whole (CRLF too: lesson L24).
export const trigSource = (): string => coreSource().replace(/\r?\n\s*(?:\*|\/\/) /g, ' ');
