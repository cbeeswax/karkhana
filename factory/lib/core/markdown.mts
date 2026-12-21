// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Reading markdown the factory's agents and people write: specs, build notes, reviews. Lines, fences, sections, list
// items and the names in them. Pure text in, plain values out.
import { LINE_BREAKERS } from './base.mts';

/** One line of a text, and whether it is inside a fenced code block; `opens` marks the line that opens a fence. */
export interface FencedLine {
  line: string;
  inFence: boolean;
  opens: boolean;
}

/** A text's lines as `fenced` gives them: `unclosed` says a fence is still open after the last line. */
export type FencedLines = FencedLine[] & { unclosed: boolean };

/** Text as the factory reads it: any value as a string, without a byte order mark, with Windows line ends made `\n`. */
export const normalise = (text: unknown): string => String(text ?? '').replace(/^﻿/, '').replace(/\r\n/g, '\n');

/**
 * Each line, with whether it is inside a fenced code block (opening and closing lines included).
 * A fence closes by CommonMark's rule: the same character, at least as long as the opener, nothing after it.
 * `anyIndent` lets a fence open at any indentation, as it may inside a build-note item.
 * The array's `unclosed` property says whether a fence is still open after the last line.
 */
export function fenced(text: unknown, anyIndent = false): FencedLines {
  const opener = anyIndent ? /^[ \t]*(`{3,}|~{3,})/ : /^ {0,3}(`{3,}|~{3,})/;
  let open: string | null = null;
  const lines = normalise(text).split('\n').map((line): FencedLine => {
    if (open) {
      const mark = line.match(/^[ \t]*(`{3,}|~{3,}) *$/)?.[1];
      if (mark !== undefined && mark[0] === open[0] && mark.length >= open.length) open = null;
      return { line, inFence: true, opens: false };
    }
    const m = line.match(opener);
    if (m?.[1] !== undefined) open = m[1];
    return { line, inFence: Boolean(m), opens: Boolean(m) };
  });
  return Object.assign(lines, { unclosed: Boolean(open) });
}

/** Is this line the `## <name>` heading, outside a fence? `name` is read as a pattern, in any letter case. */
export const isHeading = (l: FencedLine, name: string): boolean => !l.inFence && new RegExp(`^## ${name}\\s*$`, 'i').test(l.line);

/** The lines of the first `## <name>` heading outside a fence, up to the next `#` or `##` heading outside one. Null when absent. */
export function sectionLines(lines: readonly FencedLine[], name: string): FencedLine[] | null {
  const start = lines.findIndex((l) => isHeading(l, name));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => !l.inFence && /^#{1,2} /.test(l.line));
  return end < 0 ? rest : rest.slice(0, end);
}

// A column-0 list item that starts with a criterion id, after an optional checkbox and bold marker.
export const CRITERION_ITEM = /^(?:[-*]|\d+\.) +(?:\[[ xX]\] *)?(?:\*\*)?(AC\d+[a-z]?)(?![A-Za-z0-9])/i;

/** A column-0 list item: a bullet or a number. */
export const LIST_ITEM = /^(?:[-*]|\d+\.) /;

/** A line indented as a list item's continuation is: two spaces or more, or a tab. */
export const INDENTED = /^(?: {2,}|\t)/;

/** How many letters A to Z a text holds, in either case. */
export const letters = (text: string): number => (text.match(/[A-Za-z]/g) || []).length;

/** Text as inline code: line breakers made spaces, inside a backtick run longer than any in it, padded when it starts or ends with one. */
export function inlineCode(text: string): string {
  const s = text.replace(LINE_BREAKERS, ' ');
  const fence = '`'.repeat((s.match(/`+/g) || []).reduce((n, run) => Math.max(n, run.length), 0) + 1);
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${s}${pad}${fence}`;
}

/** Characters a reader cannot see: format characters and the ones Unicode says to ignore. */
export const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** A run of identifier characters. */
export const TOKEN_RUN = /[A-Za-z0-9_$]+/g;

/** `[position, token]` for each identifier token of `text`. */
export const tokens = (text: string): [number, string][] => [...text.matchAll(TOKEN_RUN)].filter((m) => !/^\d/.test(m[0])).map((m): [number, string] => [m.index, m[0]]);
