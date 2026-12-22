// Shared fixtures for the core tests: the scans that check every body job.mjs posts goes through hostText (split from core-shared.mts, #580).
import assert from 'node:assert/strict';

// ---------------------------------------------------------------- every body job.mjs posts goes through hostText (#218)

export const QUOTES: string[] = ['\'', '"', '`'];
export const CLOSER_OF: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** What bracketParts gives: the index of the closing bracket and the trimmed pieces between commas at its depth. */
export interface BracketParts {
  end: number;
  parts: string[];
}

/** What a body sink scan gives: how many body flags or parts it saw, and the problems. */
export interface SinkScan {
  sinks: number;
  problems: string[];
}

/**
 * Reads code in `text` from the opening bracket at `open`, skipping strings (template substitutions are code), and
 * returns { end, parts }: the index of the bracket that closes it and the trimmed pieces between commas at its own
 * depth. Null when the text ends or a closer does not match first.
 */
export function bracketParts(text: string, open: number): BracketParts | null {
  const stack: string[] = [];
  const parts: string[] = [];
  let from = open + 1;
  for (let i = open; i < text.length; i++) {
    const ch = text.charAt(i);
    if (stack.at(-1) === '`') {
      if (ch === '\\') i++;
      else if (ch === '`') stack.pop();
      else if (ch === '$' && text[i + 1] === '{') { stack.push('${'); i++; }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== ch) j += text[j] === '\\' ? 2 : 1;
      if (j >= text.length) return null;
      i = j;
    } else if (ch === '`' || ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch);
    } else if (ch === ',' && stack.length === 1) {
      parts.push(text.slice(from, i).trim());
      from = i + 1;
    } else if (Object.hasOwn(CLOSER_OF, ch)) {
      const top = stack.pop();
      if (top !== CLOSER_OF[ch] && !(ch === '}' && top === '${')) return null;
      if (!stack.length) {
        parts.push(text.slice(from, i).trim());
        if (parts.length === 1 && parts[0] === '') parts.pop();
        return { end: i, parts };
      }
    }
  }
  return null;
}

/** The text of `el` when the whole element is one string literal (a template only without `${`), else null. */
export function literalText(el: string): string | null {
  const q = el.charAt(0);
  if (!QUOTES.includes(q) || el.length < 2) return null;
  let j = 1;
  while (j < el.length && el[j] !== q) j += el[j] === '\\' ? 2 : 1;
  if (j !== el.length - 1) return null;
  const inner = el.slice(1, -1);
  return q === '`' && inner.includes('${') ? null : inner;
}

export const isDirectHostText = (el: string | undefined): boolean => el !== undefined && el.startsWith('hostText(') && bracketParts(el, 'hostText'.length)?.end === el.length - 1;
export const TEXT_FLAGS: string[] = ['--body', '-b', '--comment', '-c'];
export const FILE_FLAGS: string[] = ['--body-file', '-F'];
export const weldedFlag = (s: string): string | null => {
  const eq = ['--body=', '--body-file=', '--comment='].find((p) => s.startsWith(p));
  if (eq) return eq;
  return s.length > 2 && ['-b', '-c', '-F'].some((p) => s.startsWith(p)) ? s.slice(0, 2) : null;
};

/** The problems with one gh or ghTry call whose `(` is at `open` on `line`, and how many body flags it has. */
export function callProblems(line: string, open: number): SinkScan {
  const call = bracketParts(line, open);
  if (!call) return { sinks: 0, problems: ['the call does not close on the line it opens'] };
  const [first, second] = call.parts;
  if (!first?.startsWith('[')) return { sinks: 0, problems: ['the first argument is not an array literal'] };
  const list = bracketParts(first, 0);
  assert.ok(list, 'a first argument that opens with [ closes');
  const els = list.parts;
  if (els.some((el) => el.startsWith('...'))) return { sinks: 0, problems: ['a spread element hides the call\'s flags'] };
  if (literalText(els[0] ?? '') === 'api') return { sinks: 0, problems: ['a gh api call can post text; use a subcommand'] };
  let sinks = 0;
  const problems: string[] = [];
  els.forEach((el, i) => {
    const text = literalText(el);
    if (text === null) return;
    if (TEXT_FLAGS.includes(text)) {
      sinks++;
      if (!isDirectHostText(els[i + 1])) problems.push(`${text} is not followed by a direct hostText( call`);
    } else if (FILE_FLAGS.includes(text)) {
      sinks++;
      if (els[i + 1] !== '\'-\'' && els[i + 1] !== '"-"') {
        problems.push(`${text} is not followed by '-'`);
        return;
      }
      const options = second?.startsWith('{') ? bracketParts(second, 0) : null;
      const inputs = options && second !== undefined && options.end === second.length - 1 ? options.parts.filter((e) => /^input\s*:/.test(e)) : [];
      if (inputs.length !== 1 || !isDirectHostText(inputs[0]?.replace(/^input\s*:/, '').trim())) {
        problems.push(`the input of ${text} - is not a direct hostText( call`);
      }
    } else if (weldedFlag(text)) {
      sinks++;
      problems.push(`${weldedFlag(text)} carries its text in the flag itself`);
    }
  });
  return { sinks, problems };
}

/** The scan of AC10 (#218): every gh or ghTry call in `source` that carries a body must take it straight from hostText. */
export function bodySinkProblems(source: unknown): SinkScan {
  let sinks = 0;
  const problems: string[] = [];
  String(source).split(/\r?\n/).forEach((line, i) => {
    const at = (why: string): number => problems.push(`line ${i + 1}: ${why}`);
    for (const m of line.matchAll(/(?<![A-Za-z0-9_$.])(?:ghTry|gh)\s*\(/g)) {
      const found = callProblems(line, m.index + m[0].length - 1);
      sinks += found.sinks;
      found.problems.forEach(at);
    }
    for (const m of line.matchAll(/(?<![A-Za-z0-9_$.])(execFileSync|execFile|spawnSync|spawn|execSync|exec|sh)\s*\(\s*/g)) {
      const rest = line.slice(m.index + m[0].length);
      const q = rest.charAt(0);
      const close = QUOTES.includes(q) ? rest.indexOf(q, 1) : -1;
      const arg = close > 0 ? literalText(rest.slice(0, close + 1)) : null;
      if (arg !== null && (arg === 'gh' || arg.startsWith('gh '))) at(`gh is run through ${m[1]}`);
    }
    for (const m of line.matchAll(/(?<![A-Za-z0-9_$.])(ghTry|gh)\s+as\s/g)) at(`${m[1]} is imported under another name`);
  });
  return { sinks, problems };
}

export const BODY_FIRST: string[] = ['comment', 'reopen'];
export const IDENT_PART = /^[A-Za-z_$][A-Za-z0-9_$]*\s*:/;

/**
 * The scan of #129 AC15: every tracker or code host call in `source` that carries a body must take it straight from
 * hostText, as the second argument of comment and reopen and the one `body:` part of the others' object argument,
 * whose parts are all written `name: value`.
 */
export function interfaceSinkProblems(source: unknown): SinkScan {
  let sinks = 0;
  const problems: string[] = [];
  String(source).split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(/(?<![A-Za-z0-9_$.])(tracker|codeHost)\.(comment|reopen|create|edit|openPull|updatePull|merge)\s*\(/g)) {
      sinks++;
      const [, object = '', method = ''] = m;
      const notDirect = `line ${i + 1}: the body of ${object}.${method} is not a direct hostText( call`;
      const call = bracketParts(line, m.index + m[0].length - 1);
      if (!call) {
        problems.push(`line ${i + 1}: the call does not close on the line it opens`);
        continue;
      }
      if (BODY_FIRST.includes(method)) {
        if (!isDirectHostText(call.parts[1])) problems.push(notDirect);
        continue;
      }
      const last = call.parts.at(-1) ?? '';
      const literal = last.startsWith('{') ? bracketParts(last, 0) : null;
      const parts = literal && literal.end === last.length - 1 ? literal.parts.filter((p) => p !== '') : null;
      if (parts && parts.some((p) => !IDENT_PART.test(p))) {
        problems.push(`line ${i + 1}: the body of ${object}.${method} is hidden by a spread or computed part`);
        continue;
      }
      const bodies = (parts ?? []).filter((p) => /^body\s*:/.test(p));
      if (bodies.length !== 1 || !isDirectHostText(bodies[0]?.replace(/^body\s*:/, '').trim())) problems.push(notDirect);
    }
  });
  return { sinks, problems };
}
