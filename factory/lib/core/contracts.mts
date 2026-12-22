// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
// Function contracts (#446): the gate check that a changed public function or class carries a doc block with a Requires:
// or Ensures: line, and that every contract tag names a criterion of the job's spec. It reads JavaScript and TypeScript
// export lines at column 0, C# public declarations and Python top-level definitions, each by line shape with no parser,
// so a shape it does not know is never a declaration: misreading only drops a check. Other languages are reported as not checked.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG, contractsMode } from './config.mts';
import type { ContractsMode } from './config-types.mts';
import { parseDiff } from './diff.mts';
import type { DiffLine } from './diff.mts';
import { matchesAny } from './paths.mts';
import { languageOf, languageTestGlobs, uncheckedLines } from './languages.mts';
import { dig, isPlain, isWhole, lookup, stringList } from './values.mts';

/** What a contract finding is about. */
export type ContractRule = 'contract-missing' | 'contract-incomplete' | 'contract-no-requires' | 'contract-untested' | 'contract-unknown-criterion';

/** One contract finding: always blocking. */
export interface ContractFinding {
  kind: 'contract';
  rule: ContractRule;
  file: string;
  line: number;
  detail: string;
  severity: 'block';
  blocking: true;
}

/** What contractFindings gives. */
export interface ContractResult {
  mode: ContractsMode;
  findings: ContractFinding[];
  checked: number;
  skipped: string[];
  unchecked: Record<string, string[]>;
}

/** A declaration's kind: a function or method, or a type that needs its own block. */
type DeclKind = 'function' | 'class';

/** A doc comment's first and last line, 0-based. */
interface Span {
  start: number;
  end: number;
}

/** A declaration a contract is required on; see jsDeclarations. `top` is the first decorator line above a Python definition. */
interface Declaration {
  kind: DeclKind;
  name: string;
  first: number;
  last: number;
  doc: Span | null;
  params: boolean;
  ownLineOnly: boolean;
  top?: number;
}

/** A language's reader: the declarations it finds in a file's lines. */
type Reader = (lines: string[]) => Declaration[];

// The same extensions as the gate's PROSE_PATH (gate/scan.mts): a tag in prose is an example, not a claim.
const PROSE = /\.(?:md|markdown|rst|adoc)$/i;
const LABELS = ['Requires', 'Ensures', 'Throws'];
const IDENT = '[A-Za-z_$][\\w$]*';
const EXPORTED_FUNCTION = new RegExp(`^export (default )?(?:async )?function\\b\\*? ?(${IDENT})?`);
const EXPORTED_CLASS = new RegExp(`^export (default )?(?:abstract )?class\\b ?(${IDENT})?`);
const EXPORTED_BINDING = new RegExp(`^export (?:const|let) (${IDENT})`);
const LOCAL_FUNCTION = new RegExp(`^(?:async )?function\\b\\*? ?(${IDENT})`);
const LOCAL_CLASS = new RegExp(`^class (${IDENT})`);
const LOCAL_BINDING = new RegExp(`^(?:const|let) (${IDENT})`);
const DEFAULT_NAME = new RegExp(`^export default (${IDENT});[ \\t]*$`);
const ARROW_AFTER_NAME = new RegExp(`^${IDENT} *=>`);
const ARROW_AFTER_PARAMS = /^\([^()]*\) *(?::[^=;]*)?=>/;
const ARROW_AFTER_CLOSE = /^\) *(?::[^=;]*)?=>/;
const TAG_ID = /^AC-?\d+[A-Za-z]?$/i;

/** The globs that take a path out of both checks: test files, generated files and ignored paths. */
function excludedGlobs(cfg: unknown): string[] {
  const slop = dig(cfg, 'slop');
  return [...stringList(dig(slop, 'testPaths')), ...languageTestGlobs(), ...stringList(dig(slop, 'generated')), ...stringList(dig(slop, 'ignorePaths'))];
}

/** A config the checks can read: anything but a plain object reads as DEFAULT_CONFIG. */
const configOf = (cfg: unknown): unknown => (isPlain(cfg) ? cfg : DEFAULT_CONFIG);

/**
 * The paths whose exported declarations the presence check reads, in diff order.
 * Requires: nothing; any JSON value is read (a non-string diff reads as empty, cfg as configOf reads it).
 * Ensures: each file of the diff with an added line, once, in a language the contract check reads (JavaScript, TypeScript
 *   but not a type declaration file, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++, Swift), that git did not quote and that matches no test, generated or ignored
 *   glob; [] when the mode is off.
 */
export function contractSourcePaths(diff: unknown, cfg: unknown): string[] {
  const config = configOf(cfg);
  if (contractsMode(config) === 'off') return [];
  const excluded = excludedGlobs(config);
  const paths: string[] = [];
  for (const file of parseDiff(typeof diff === 'string' ? diff : '')) {
    const p = file.path;
    if (paths.includes(p) || p.startsWith('"') || !file.added.length) continue;
    if (!languageOf(p)?.contracts) continue;
    if (!matchesAny(p, excluded)) paths.push(p);
  }
  return paths;
}

/**
 * The test files the untested check reads, in diff order.
 * Requires: nothing; any JSON value is read, as contractSourcePaths reads it.
 * Ensures: each file of the diff with an added line, once, that git did not quote and that matches a slop.testPaths glob or a
 *   language's own test-file glob (languageTestGlobs); [] when the mode is off.
 */
export function contractTestPaths(diff: unknown, cfg: unknown): string[] {
  const config = configOf(cfg);
  if (contractsMode(config) === 'off') return [];
  const globs = [...stringList(dig(config, 'slop', 'testPaths')), ...languageTestGlobs()];
  const paths: string[] = [];
  for (const file of parseDiff(typeof diff === 'string' ? diff : '')) {
    if (paths.includes(file.path) || file.path.startsWith('"') || !file.added.length) continue;
    if (matchesAny(file.path, globs)) paths.push(file.path);
  }
  return paths;
}

/** True for a line of only spaces and tabs. */
const isBlank = (line: string): boolean => line.replace(/[ \t]/g, '') === '';
/** True for a line that starts at column 0 with something other than a space or a tab. */
const atColumn0 = (line: string): boolean => !isBlank(line) && line[0] !== ' ' && line[0] !== '\t';
/** The index of the first character at or after `i` that is not a space or a tab. */
function skipBlanks(line: string, i: number): number {
  while (line[i] === ' ' || line[i] === '\t') i += 1;
  return i;
}

/** A label line's parts: its label, its parenthesised group (null without one) and the text after its colon. */
interface LabelParts {
  label: string;
  group: string | null;
  rest: string;
}

/**
 * A label line's parts, or null. A label line holds, after an optional comment marker, Requires, Ensures or Throws,
 * an optional parenthesised group holding no ')', and a colon. String scans only: each line is read in one pass.
 */
function labelLine(line: string): LabelParts | null {
  let i = skipBlanks(line, 0);
  if (line.startsWith('/**', i) || line.startsWith('///', i) || line.startsWith('"""', i) || line.startsWith("'''", i)) i += 3;
  else if (line.startsWith('//', i)) i += 2;
  else if (line[i] === '#') i += 1;
  else while (line[i] === '*') i += 1;
  i = skipBlanks(line, i);
  const label = LABELS.find((l) => line.startsWith(l, i));
  if (!label) return null;
  i = skipBlanks(line, i + label.length);
  let group: string | null = null;
  if (line[i] === '(') {
    const close = line.indexOf(')', i);
    if (close === -1) return null;
    group = line.slice(i + 1, close);
    i = skipBlanks(line, close + 1);
  }
  return line[i] === ':' ? { label, group, rest: line.slice(i + 1) } : null;
}

/** The criterion ids a label group names, upper-cased without '-', or [] when any piece is not an id (then it is no tag). */
function tagIds(group: string | null): string[] {
  if (group === null) return [];
  const pieces = group.split(',').map((p) => p.trim());
  return pieces.every((p) => TAG_ID.test(p)) ? pieces.map((p) => p.toUpperCase().replace('-', '')) : [];
}

/** True when a label line, of one of `labels`, has text after its colon (one trailing comment close aside). */
function hasText(line: string, labels: readonly string[]): boolean {
  const parts = labelLine(line);
  if (!parts || !labels.includes(parts.label)) return false;
  let rest = parts.rest.trimEnd();
  if (rest.endsWith('*/')) rest = rest.slice(0, -2);
  return rest.trim() !== '';
}

/** True when a Requires or Ensures label line has text after its colon. */
const completes = (line: string): boolean => hasText(line, ['Requires', 'Ensures']);
/** True when a Requires label line has text after its colon. */
const statesRequires = (line: string): boolean => hasText(line, ['Requires']);

/**
 * True when a function's declaration line takes at least one parameter: the first `(` after its name opens a list that
 * is not empty, or the arrow's single parameter has no parentheses. A list that runs onto the next line counts as one.
 */
function takesParameters(line: string, name: string | null): boolean {
  const from = name && line.indexOf(name) !== -1 ? line.indexOf(name) + name.length : 0;
  const rhs = line.startsWith('export const') || line.startsWith('export let') || line.startsWith('const') || line.startsWith('let') ? rightHandSide(line) : null;
  if (rhs !== null && ARROW_AFTER_NAME.test(rhs.replace(/^async /, ''))) return true;
  const open = line.indexOf('(', from);
  if (open === -1) return false;
  const next = skipBlanks(line, open + 1);
  return next >= line.length || line[next] !== ')';
}

/** The right-hand side of an `export const|let` line: the text after its first `=` that is not part of `=>`, `==` or a type arrow. */
function rightHandSide(line: string): string | null {
  for (let k = 0; k < line.length; k += 1) {
    if (line[k] === '=' && line[k + 1] !== '>' && line[k + 1] !== '=' && line[k - 1] !== '=') return line.slice(k + 1).trim();
  }
  return null;
}

/** 'function', 'maybe' (a lone `(` whose arrow comes on a later column-0 line) or null, for a binding's right-hand side. */
function functionValue(rhs: string | null): 'function' | 'maybe' | null {
  if (rhs === null) return null;
  if (rhs.startsWith('function') && rhs.length > 8 && !/[\w$]/.test(rhs.charAt(8))) return 'function';
  if (rhs.startsWith('async ') || rhs.startsWith('async(')) return 'function';
  if (ARROW_AFTER_NAME.test(rhs) || ARROW_AFTER_PARAMS.test(rhs)) return 'function';
  return rhs === '(' ? 'maybe' : null;
}

/** A column-0 line's declaration, as declarationAt reads it. */
interface LineDeclaration {
  kind: DeclKind;
  name: string;
  exported: boolean;
  value?: 'function' | 'maybe';
}

/** A column-0 line's declaration: `{ kind, name, exported, value }` (value 'maybe' for a lone `(`), or null. */
function declarationAt(line: string): LineDeclaration | null {
  const fn = line.match(EXPORTED_FUNCTION);
  if (fn && (fn[2] || fn[1])) return { kind: 'function', name: fn[2] || 'default', exported: true };
  const cls = line.match(EXPORTED_CLASS);
  if (cls && (cls[2] || cls[1])) {
    const name = cls[2];
    return { kind: 'class', name: name && name !== 'extends' ? name : 'default', exported: true };
  }
  const binding = line.match(EXPORTED_BINDING)?.[1];
  if (binding !== undefined) {
    const value = functionValue(rightHandSide(line));
    return value ? { kind: 'function', name: binding, exported: true, value } : null;
  }
  const localFn = line.match(LOCAL_FUNCTION)?.[1];
  if (localFn !== undefined) return { kind: 'function', name: localFn, exported: false };
  const localCls = line.match(LOCAL_CLASS)?.[1];
  if (localCls !== undefined) return { kind: 'class', name: localCls, exported: false };
  const localBinding = line.match(LOCAL_BINDING)?.[1];
  if (localBinding !== undefined) {
    const value = functionValue(rightHandSide(line));
    return value ? { kind: 'function', name: localBinding, exported: false, value } : null;
  }
  return null;
}

/** The local names a file exports through column-0 `export { ... }` lists (not re-exports) and `export default name;`. */
function exportedLocalNames(lines: string[]): Set<string> {
  const names = new Set<string>();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const m = line.match(DEFAULT_NAME)?.[1];
    if (m !== undefined) names.add(m);
    if (!line.startsWith('export {')) continue;
    let end = i;
    while (end < lines.length && !(lines[end] ?? '').includes('}')) end += 1;
    if (end === lines.length) break;
    const closing = lines[end] ?? '';
    if (/\bfrom\b/.test(closing.slice(closing.indexOf('}')))) continue;
    const body = [...lines.slice(i, end), closing.slice(0, closing.indexOf('}'))].join('\n').slice('export {'.length);
    for (const piece of body.split(',')) {
      const local = (piece.split(' as ')[0] ?? '').trim();
      if (local) names.add(local);
    }
    i = end;
  }
  return names;
}

/** The last line index of the declaration starting at `i`: the last non-blank line before the next column-0 line not opening with } ) ]. */
function extentEnd(lines: string[], i: number): number {
  let last = i;
  for (let j = i + 1; j < lines.length; j += 1) {
    const line = lines[j] ?? '';
    if (atColumn0(line) && !'})]'.includes(line.charAt(0))) break;
    if (!isBlank(line)) last = j;
  }
  return last;
}

/** The doc block above line `i`: `{ start, end }` (indexes) of a /** comment, or null when there is none. */
function docBlockAbove(lines: string[], i: number): Span | null {
  let k = i - 1;
  const lineAt = (n: number): string => lines[n] ?? '';
  while (k >= 0 && (isBlank(lineAt(k)) || lineAt(k).startsWith('@') || lineAt(k).startsWith('//'))) k -= 1;
  if (k < 0 || !lineAt(k).replace(/[ \t]+$/, '').endsWith('*/')) return null;
  for (let open = k; open >= 0; open -= 1) {
    const text = lineAt(open).slice(skipBlanks(lineAt(open), 0));
    if (text.startsWith('/*')) return text.startsWith('/**') ? { start: open, end: k } : null;
  }
  return null;
}

/** An exported declaration of a JavaScript or TypeScript file, overloads grouped, with 0-based line indexes. */
interface JsExport {
  kind: DeclKind;
  name: string;
  first: number;
  last: number;
}

/** The exported declarations of a file's lines, overloads grouped: `{ kind, name, first, last }` with 0-based line indexes. */
function exportedDeclarations(lines: string[]): JsExport[] {
  const local = exportedLocalNames(lines);
  const found: JsExport[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (!atColumn0(line)) continue;
    const d = declarationAt(line);
    if (!d || !(d.exported || local.has(d.name))) continue;
    const last = extentEnd(lines, i);
    // A lone `(` is a function only when a later column-0 line of its extent closes it with an arrow.
    if (d.value === 'maybe' && !lines.slice(i + 1, last + 1).some((l) => ARROW_AFTER_CLOSE.test(l))) continue;
    const prev = found.at(-1);
    const onlyBlanksBetween = prev && lines.slice(prev.last + 1, i).every(isBlank);
    if (prev && prev.name === d.name && prev.kind === d.kind && onlyBlanksBetween) prev.last = last;
    else found.push({ kind: d.kind, name: d.name, first: i, last });
  }
  return found;
}

/** Splits a text into lines at each line feed, dropping a carriage return just before it. */
const linesOf = (text: string): string[] => text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));

/** A contract finding at a 1-based line. */
const finding = (rule: ContractRule, file: string, line: number, detail: string): ContractFinding => ({ kind: 'contract', rule, file, line, detail, severity: 'block', blocking: true });

/**
 * The declarations a contract is required on, for each reader: `{ kind, name, first, last, doc, params, ownLineOnly }`,
 * 0-based lines. `doc` is the doc text's `{ start, end }` or null, `params` whether a function takes parameters, and
 * `ownLineOnly` that only an added declaration or doc line makes it checked (not a change inside its body).
 */
function jsDeclarations(lines: string[]): Declaration[] {
  // A one-line function is a helper; a class always needs its block.
  return exportedDeclarations(lines).filter((d) => !(d.kind === 'function' && d.first === d.last)).map((d) => ({
    ...d,
    doc: docBlockAbove(lines, d.first),
    params: d.kind === 'function' && takesParameters(lines[d.first] ?? '', d.name === 'default' ? null : d.name),
    ownLineOnly: false,
  }));
}

const CS_MODIFIERS: ReadonlySet<string> = new Set(['public', 'protected', 'internal', 'private', 'static', 'abstract', 'sealed', 'virtual', 'override', 'async', 'partial', 'readonly', 'unsafe', 'extern', 'new', 'required', 'file']);
const CS_TYPE = /\b(class|record|struct|interface|enum)\s+([A-Za-z_]\w*)/;
const CS_NOT_METHOD = /\b(?:delegate|event|operator)\b|=[^>]/;

/** A C# line with its string and character literals and any // comment removed, so braces and semicolons can be counted. */
const csCode = (line: string): string => line.replace(/@?"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""').replace(/\/\/.*$/, '');

/** The index of the last line of a C# declaration starting at `i`: its block's closing brace, or its `;` when it has none. */
function csExtentEnd(lines: string[], i: number): number {
  let depth = 0;
  let opened = false;
  for (let j = i; j < lines.length; j += 1) {
    for (const ch of csCode(lines[j] ?? '')) {
      if (ch === '{') { depth += 1; opened = true; } else if (ch === '}') depth -= 1;
      else if (ch === ';' && !opened && depth === 0) return j;
      if (opened && depth === 0) return j;
    }
  }
  return lines.length - 1;
}

/** True when the parameter list opened by the first `(` at or after line `i` holds something before its `)`. */
function listHasItems(lines: string[], i: number, from = 0): boolean {
  const k = (lines[i] ?? '').indexOf('(', from);
  if (k === -1) return false;
  for (let j = i; j < lines.length && j < i + 20; j += 1) {
    const line = lines[j] ?? '';
    const text = j === i ? line.slice(k + 1) : line;
    const next = text.trim();
    if (next) return next[0] !== ')';
  }
  return false;
}

/** The /// lines directly above line `i`, past blank lines and [Attribute] lines, as `{ start, end }`, or null. */
function slashDocAbove(lines: string[], i: number): Span | null {
  const lineAt = (n: number): string => lines[n] ?? '';
  let k = i - 1;
  while (k >= 0 && (isBlank(lineAt(k)) || lineAt(k).trim().startsWith('['))) k -= 1;
  let start = k;
  while (start >= 0 && lineAt(start).trim().startsWith('///')) start -= 1;
  return start < k ? { start: start + 1, end: k } : null;
}

/** The /** *\/ block directly above line `i`, at any indentation, past blank lines and @Annotation lines, or null. */
function javadocAbove(lines: string[], i: number): Span | null {
  const lineAt = (n: number): string => lines[n] ?? '';
  let k = i - 1;
  while (k >= 0 && (isBlank(lineAt(k)) || lineAt(k).trim().startsWith('@'))) k -= 1;
  if (k < 0 || !lineAt(k).trim().endsWith('*/')) return null;
  for (let open = k; open >= 0; open -= 1) {
    const text = lineAt(open).trim();
    if (text.startsWith('/*')) return text.startsWith('/**') ? { start: open, end: k } : null;
  }
  return null;
}

/** How a brace language marks its public declarations and their doc comments. */
interface BraceStyle {
  modifiers: ReadonlySet<string>;
  type: RegExp;
  notMethod: RegExp;
  docAbove: (lines: string[], i: number) => Span | null;
  annotation: RegExp;
}

const JAVA_MODIFIERS: ReadonlySet<string> = new Set(['public', 'protected', 'private', 'static', 'final', 'abstract', 'synchronized', 'native', 'default', 'strictfp', 'sealed', 'non-sealed', 'transient', 'volatile']);
const JAVA_TYPE = /\b(class|record|interface|enum)\s+([A-Za-z_$][\w$]*)/;
const JAVA_NOT_METHOD = /=[^=]|\bnew\b/;
const BRACE_STYLES: Record<'csharp' | 'java', BraceStyle> = {
  csharp: { modifiers: CS_MODIFIERS, type: CS_TYPE, notMethod: CS_NOT_METHOD, docAbove: slashDocAbove, annotation: /^\[[^\]]*\]\s*/ },
  java: { modifiers: JAVA_MODIFIERS, type: JAVA_TYPE, notMethod: JAVA_NOT_METHOD, docAbove: javadocAbove, annotation: /^@[\w.]+(?:\([^)]*\))?\s+/ },
};

/**
 * Public and protected types (class, record, struct) and methods of a brace language (C#, Java), each with the doc
 * comment above it. Interfaces and enums are not read: their members carry no body of their own.
 */
function braceDeclarations(lines: string[], style: 'csharp' | 'java'): Declaration[] {
  const s = BRACE_STYLES[style];
  const found: Declaration[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    let code = csCode(line).trim();
    // Attributes or annotations on the declaration's own line, one at a time.
    for (let next = code.replace(s.annotation, ''); next !== code; next = code.replace(s.annotation, '')) code = next;
    const words = code.split(/\s+/);
    const lead = words[0];
    if (lead !== 'public' && lead !== 'protected') continue;
    if (lead === 'protected' && words[1] === 'private') continue;
    const type = code.match(s.type);
    const paren = code.indexOf('(');
    let kind: DeclKind;
    let name: string;
    if (type && (paren === -1 || (type.index !== undefined && type.index < paren))) {
      if (type[1] === 'interface' || type[1] === 'enum') continue;
      kind = 'class';
      name = type[2] ?? '';
    } else if (paren > 0 && !s.notMethod.test(code.slice(0, paren))) {
      const head = code.slice(0, paren).replace(/<[^<>]*>\s*$/, '').trim();
      name = head.split(/\s+/).at(-1) ?? '';
      if (!/^[A-Za-z_$][\w$]*$/.test(name) || s.modifiers.has(name)) continue;
      kind = 'function';
    } else continue;
    const last = csExtentEnd(lines, i);
    // A one-line declaration (an expression-bodied member, a positional record, an abstract method) is a helper.
    if (last === i) continue;
    const at = line.indexOf(name, line.indexOf(lead)) + name.length;
    found.push({ kind, name, first: i, last, doc: s.docAbove(lines, i), params: kind === 'function' && listHasItems(lines, i, at), ownLineOnly: kind === 'class' });
  }
  return found;
}

/** A Go line with its strings, runes and any // comment removed, so braces can be counted. */
const goCode = (line: string): string => line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`/g, '""').replace(/\/\/.*$/, '');
const GO_FUNC = /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/;
const GO_TYPE = /^type\s+([A-Za-z_]\w*)\b/;

/** Go exported (capitalized) functions, methods and types at column 0, each with the // lines directly above it. */
function goDeclarations(lines: string[]): Declaration[] {
  const found: Declaration[] = [];
  const lineAt = (n: number): string => lines[n] ?? '';
  for (let i = 0; i < lines.length; i += 1) {
    const fn = lineAt(i).match(GO_FUNC);
    const ty = fn ? null : lineAt(i).match(GO_TYPE);
    const name = fn?.[1] ?? ty?.[1];
    if (!name || !/^[A-Z]/.test(name)) continue;
    let depth = 0;
    let opened = false;
    let last = lines.length - 1;
    outer: for (let j = i; j < lines.length; j += 1) {
      for (const ch of goCode(lineAt(j))) {
        if (ch === '{') { depth += 1; opened = true; } else if (ch === '}') depth -= 1;
        if (opened && depth === 0) { last = j; break outer; }
      }
      if (!opened && j > i && atColumn0(lineAt(j))) { last = j - 1; break; }
      if (!opened && j === i) { last = i; break; }
    }
    if (last === i) continue;
    let start = i - 1;
    while (start >= 0 && lineAt(start).startsWith('//')) start -= 1;
    const doc = start < i - 1 ? { start: start + 1, end: i - 1 } : null;
    const at = lineAt(i).indexOf(name, fn ? lineAt(i).indexOf(')') + 1 : 0) + name.length;
    found.push({ kind: fn ? 'function' : 'class', name, first: i, last, doc, params: Boolean(fn) && listHasItems(lines, i, at), ownLineOnly: false });
  }
  return found;
}

const RB_DEF = /^(\s*)(?:(private|protected|public)\s+)?def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/;
const RB_TYPE = /^(\s*)(class|module)\s+([A-Z][\w:]*)/;
const RB_MAGIC = /^#\s*(?:frozen_string_literal|typed|encoding|warn_indent):/;

/** Ruby classes, modules and public methods (not after a bare private or protected, no leading underscore), with their # comment. */
function rubyDeclarations(lines: string[]): Declaration[] {
  const found: Declaration[] = [];
  const hidden = new Map<number, boolean>();
  const lineAt = (n: number): string => lines[n] ?? '';
  for (let i = 0; i < lines.length; i += 1) {
    const line = lineAt(i);
    const indent = line.length - line.trimStart().length;
    const bare = line.trim().match(/^(private|protected|public)$/);
    if (bare) {
      hidden.set(indent, bare[1] !== 'public');
      continue;
    }
    const ty = line.match(RB_TYPE);
    const def = ty ? null : line.match(RB_DEF);
    // A line that is neither a type nor a def has no name.
    const name = ty ? ty[3] : def?.[3];
    if (name === undefined) continue;
    if (ty) for (const k of [...hidden.keys()]) if (k > indent) hidden.delete(k);
    if (def && (def[2] === 'private' || def[2] === 'protected' || hidden.get(indent) || name.startsWith('_'))) continue;
    const rest = line.slice(line.indexOf(name) + name.length);
    // An endless method (def x = 1) or one closed on its own line is a helper.
    if (def && (/^\s*(?:\([^)]*\))?\s*=[^=~]/.test(rest) || /;\s*end\s*$/.test(rest))) continue;
    let last = lines.length - 1;
    for (let j = i + 1; j < lines.length; j += 1) {
      const l = lineAt(j);
      if (l.length - l.trimStart().length === indent && /^end\b/.test(l.trim())) { last = j; break; }
    }
    let start = i - 1;
    while (start >= 0 && lineAt(start).trim().startsWith('#') && !RB_MAGIC.test(lineAt(start).trim())) start -= 1;
    const doc = start < i - 1 ? { start: start + 1, end: i - 1 } : null;
    const params = Boolean(def) && (/^\s*\(\s*[^)\s]/.test(rest) || /^\s+[A-Za-z_*&]/.test(rest));
    found.push({ kind: ty ? 'class' : 'function', name, first: i, last, doc, params, ownLineOnly: Boolean(ty) });
  }
  return found;
}

const PY_DEF = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;
const PY_CLASS = /^class\s+([A-Za-z_]\w*)/;
const PY_DOC_OPEN = /^[rRuUbBfF]{0,2}("""|''')/;

/** Python top-level public functions and classes (names without a leading underscore), each with its docstring. */
function pythonDeclarations(lines: string[]): Declaration[] {
  const found: Declaration[] = [];
  const lineAt = (n: number): string => lines[n] ?? '';
  for (let i = 0; i < lines.length; i += 1) {
    const def = lineAt(i).match(PY_DEF);
    const cls = def ? null : lineAt(i).match(PY_CLASS);
    const name = def?.[1] ?? cls?.[1];
    if (!name || name.startsWith('_')) continue;
    // The signature ends at the first line, outside brackets, whose code ends with ':'.
    let depth = 0;
    let sigEnd = -1;
    let tail = '';
    for (let j = i; j < lines.length && sigEnd === -1; j += 1) {
      const code = lineAt(j).replace(/(["'])(?:(?!\1)[^\\]|\\.)*\1/g, '""').replace(/#.*$/, '');
      for (let c = 0; c < code.length; c += 1) {
        const ch = code.charAt(c);
        if ('([{'.includes(ch)) depth += 1;
        else if (')]}'.includes(ch)) depth -= 1;
        else if (ch === ':' && depth === 0) {
          sigEnd = j;
          tail = code.slice(c + 1).trim();
          break;
        }
      }
    }
    if (sigEnd === -1) continue;
    let last = sigEnd;
    for (let j = sigEnd + 1; j < lines.length; j += 1) {
      const l = lineAt(j);
      if (atColumn0(l) && !l.startsWith('#') && !')]}'.includes(l.charAt(0))) break;
      if (!isBlank(l)) last = j;
    }
    // A one-line function (`def f(x): return x`) is a helper; a class always needs its docstring.
    if (def && tail && last === sigEnd) continue;
    let b = sigEnd + 1;
    while (b <= last && isBlank(lineAt(b))) b += 1;
    let doc: Span | null = null;
    const open = b <= last ? lineAt(b).trim().match(PY_DOC_OPEN) : null;
    if (open) {
      // The match ends with its quote group, three characters long.
      const quote = open[0].slice(-3);
      const after = lineAt(b).trim().slice(open[0].length);
      let end = after.includes(quote) ? b : -1;
      for (let j = b + 1; end === -1 && j <= last; j += 1) if (lineAt(j).includes(quote)) end = j;
      doc = { start: b, end: end === -1 ? last : end };
    }
    let first = i;
    while (first > 0 && lineAt(first - 1).startsWith('@')) first -= 1;
    found.push({ kind: def ? 'function' : 'class', name, first: i, top: first, last, doc, params: Boolean(def) && listHasItems(lines, i), ownLineOnly: false });
  }
  return found;
}

/** The leading modifier words of a declaration's code, and the code after them. */
function splitModifiers(code: string, modifiers: ReadonlySet<string>): { mods: Set<string>; rest: string } {
  const mods = new Set<string>();
  let rest = code;
  for (;;) {
    const word = rest.match(/^[A-Za-z_]\w*(?:\([^)]*\)|\[[^\]]*\])?/)?.[0];
    if (!word) break;
    const bare = word.replace(/[([].*$/, '');
    if (!modifiers.has(bare) || !/^\s/.test(rest.slice(word.length))) break;
    mods.add(word);
    rest = rest.slice(word.length).trimStart();
  }
  return { mods, rest };
}

/** The identifier just before the first '(' of a code line, or null. */
function nameBeforeParen(code: string): string | null {
  const paren = code.indexOf('(');
  if (paren <= 0) return null;
  return code.slice(0, paren).trimEnd().match(/[A-Za-z_]\w*$/)?.[0] ?? null;
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** The last line of a body that continues on lines indented deeper than `indent` after line `j`. */
function indentEnd(lines: string[], j: number, indent: number): number {
  let last = j;
  for (let m = j + 1; m < lines.length; m += 1) {
    const line = lines[m] ?? '';
    if (isBlank(line)) continue;
    if (indentOf(line) <= indent) break;
    last = m;
  }
  return last;
}

/**
 * The last line of a declaration in a language with optional semicolons (Kotlin, Scala, Swift): its brace block, or an
 * expression body after '=' or a Scala 3 ':' that runs on deeper-indented lines. A declaration with neither is one line.
 */
function bodyExtent(lines: string[], i: number): number {
  const own = lines[i] ?? '';
  const indent = indentOf(own);
  let depth = 0;
  for (let j = i; j < lines.length && j < i + 30; j += 1) {
    const code = csCode(lines[j] ?? '');
    for (let c = 0; c < code.length; c += 1) {
      const ch = code[c];
      if (ch === '(' || ch === '[') depth += 1;
      else if (ch === ')' || ch === ']') depth -= 1;
      else if (depth === 0 && ch === '{') return csExtentEnd(lines, j);
      else if (depth === 0 && ch === '=' && !'=>'.includes(code[c + 1] ?? ' ') && !'=!<>'.includes(code[c - 1] ?? ' ')) return indentEnd(lines, j, indent);
    }
    if (depth <= 0 && /:\s*$/.test(code) && j > i - 1 && /^\s*(?:class|object|trait|enum)\b|\bdef\b/.test(own)) return indentEnd(lines, j, indent);
    if (depth <= 0) return j;
  }
  return i;
}

/** The last line of a brace declaration, or -1 when a ';' ends it before any '{' (a prototype or a call). */
function definitionEnd(lines: string[], i: number): number {
  for (let j = i; j < lines.length && j < i + 30; j += 1) {
    const code = csCode(lines[j] ?? '');
    const brace = code.indexOf('{');
    const semi = code.indexOf(';');
    if (semi !== -1 && (brace === -1 || semi < brace)) return -1;
    if (brace !== -1) return csExtentEnd(lines, j);
  }
  return -1;
}

/** A doc comment directly above line `i` in either form, past blank lines and lines `skip` matches: /** *\/ first, then ///. */
function eitherDocAbove(lines: string[], i: number, skip: RegExp): Span | null {
  const lineAt = (n: number): string => lines[n] ?? '';
  let k = i - 1;
  while (k >= 0 && (isBlank(lineAt(k)) || skip.test(lineAt(k).trim()))) k -= 1;
  if (k < 0) return null;
  const text = lineAt(k).trim();
  if (text.endsWith('*/')) {
    for (let open = k; open >= 0; open -= 1) {
      const head = lineAt(open).trim();
      if (head.startsWith('/*')) return head.startsWith('/**') ? { start: open, end: k } : null;
    }
    return null;
  }
  let start = k;
  while (start >= 0 && lineAt(start).trim().startsWith('///')) start -= 1;
  return start < k ? { start: start + 1, end: k } : null;
}

const KT_MODIFIERS: ReadonlySet<string> = new Set(['public', 'private', 'protected', 'internal', 'open', 'abstract', 'override', 'final', 'data', 'sealed', 'inline', 'suspend', 'operator', 'infix', 'tailrec', 'external', 'const', 'lateinit', 'enum', 'annotation', 'inner', 'value', 'expect', 'actual', 'companion']);
const SCALA_MODIFIERS: ReadonlySet<string> = new Set(['private', 'protected', 'override', 'final', 'sealed', 'abstract', 'implicit', 'lazy', 'case', 'inline', 'transparent', 'open', 'infix', 'opaque']);
const SWIFT_MODIFIERS: ReadonlySet<string> = new Set(['public', 'open', 'private', 'fileprivate', 'internal', 'final', 'static', 'override', 'mutating', 'nonmutating', 'convenience', 'required', 'dynamic', 'nonisolated', 'indirect', 'lazy', 'weak', 'unowned']);
const RUST_MODIFIERS: ReadonlySet<string> = new Set(['async', 'const', 'unsafe', 'extern', 'default']);
const PHP_MODIFIERS: ReadonlySet<string> = new Set(['public', 'protected', 'private', 'static', 'abstract', 'final', 'readonly']);
const C_SKIP: ReadonlySet<string> = new Set(['static', 'typedef', 'if', 'else', 'for', 'while', 'do', 'switch', 'return', 'using', 'namespace', 'template', 'class', 'union', 'enum', 'extern', 'goto', 'case', 'default', 'sizeof', 'define']);
const hidden = (mods: ReadonlySet<string>, words: readonly string[]): boolean => [...mods].some((m) => words.includes(m.replace(/[([].*$/, '')));

/** A declaration a keyword language's line holds: its kind and its name (null or undefined when none was read). */
interface KeywordHit {
  kind: DeclKind;
  name: string | null | undefined;
}

/** How a keyword language marks its public declarations, where they end and their doc comments. */
interface KeywordLang {
  annotation: RegExp;
  skip: RegExp;
  doc: (lines: string[], i: number) => Span | null;
  extent: (lines: string[], i: number) => number;
  columnZero?: boolean;
  decl(code: string): KeywordHit | null;
}

/** The languages keywordDeclarations reads. */
type KeywordLangId = 'kotlin' | 'scala' | 'swift' | 'rust' | 'php' | 'c' | 'cpp';

const C_LANG: KeywordLang = {
  annotation: /^\[\[[^\]]*\]\]\s*/, skip: /^\[\[/, doc: (lines, i) => eitherDocAbove(lines, i, /^\[\[/), extent: (lines, i) => { const end = definitionEnd(lines, i); return end === -1 ? i : end; },
  columnZero: true,
  decl(code) {
    const first = code.match(/^[A-Za-z_]\w*/)?.[0];
    if (!first || C_SKIP.has(first) || code.startsWith('#')) return null;
    const paren = code.indexOf('(');
    if (paren <= 0 || code.slice(0, paren).includes('=')) return null;
    const name = nameBeforeParen(code);
    // main is the program's entry, and a name with no return type before it is a macro call.
    if (!name || name === 'main' || C_SKIP.has(name) || code.slice(0, paren).trim() === name) return null;
    return { kind: 'function', name };
  },
};

/** Each language's declaration test on a line's code (annotations removed): `{ kind, name }` or null. */
const KEYWORD_LANGS: Record<KeywordLangId, KeywordLang> = {
  kotlin: {
    annotation: /^@[\w.:]+(?:\([^)]*\))?\s+/, skip: /^@/, doc: javadocAbove, extent: bodyExtent,
    decl(code) {
      const { mods, rest } = splitModifiers(code, KT_MODIFIERS);
      if (hidden(mods, ['private', 'internal']) || mods.has('enum') || mods.has('annotation')) return null;
      if (/^fun\b/.test(rest)) return { kind: 'function', name: nameBeforeParen(rest.slice(3)) };
      const type = rest.match(/^(class|object)\s+([A-Za-z_]\w*)/);
      return type ? { kind: 'class', name: type[2] } : null;
    },
  },
  scala: {
    annotation: /^@[\w.]+(?:\([^)]*\))?\s+/, skip: /^@/, doc: javadocAbove, extent: bodyExtent,
    decl(code) {
      const { mods, rest } = splitModifiers(code, SCALA_MODIFIERS);
      if (hidden(mods, ['private'])) return null;
      const def = rest.match(/^def\s+([A-Za-z_]\w*)/);
      if (def) return { kind: 'function', name: def[1] };
      const type = rest.match(/^(class|object)\s+([A-Za-z_]\w*)/);
      return type ? { kind: 'class', name: type[2] } : null;
    },
  },
  swift: {
    annotation: /^@\w+(?:\([^)]*\))?\s+/, skip: /^@/, doc: (lines, i) => eitherDocAbove(lines, i, /^@/), extent: bodyExtent,
    decl(code) {
      const split = splitModifiers(code, SWIFT_MODIFIERS);
      const mods = split.mods;
      let rest = split.rest;
      // `class func` and `class var` use class as a modifier.
      if (/^class\s+(?:func|var)\b/.test(rest)) rest = rest.slice(5).trimStart();
      if (!mods.has('public') && !mods.has('open')) return null;
      if (/^func\b/.test(rest)) return { kind: 'function', name: nameBeforeParen(rest.slice(4).replace(/<[^<>]*>(?=\s*\()/, '')) };
      if (/^init[?!]?\s*[(<]/.test(rest)) return { kind: 'function', name: 'init' };
      const type = rest.match(/^(class|struct|actor)\s+([A-Za-z_]\w*)/);
      return type ? { kind: 'class', name: type[2] } : null;
    },
  },
  rust: {
    annotation: /^#\[[^\]]*\]\s*/, skip: /^#!?\[/, doc: (lines, i) => eitherDocAbove(lines, i, /^#!?\[/), extent: (lines, i) => { const end = definitionEnd(lines, i); return end === -1 ? i : end; },
    decl(code) {
      if (!/^pub\s/.test(code)) return null;
      const { rest } = splitModifiers(code.slice(3).trimStart().replace(/^""\s*/, ''), RUST_MODIFIERS);
      const after = rest.replace(/^""\s*/, '');
      const fn = after.match(/^fn\s+([A-Za-z_]\w*)/);
      if (fn) return { kind: 'function', name: fn[1] };
      const type = after.match(/^struct\s+([A-Za-z_]\w*)/);
      return type ? { kind: 'class', name: type[1] } : null;
    },
  },
  php: {
    annotation: /^#\[[^\]]*\]\s*/, skip: /^#\[/, doc: (lines, i) => eitherDocAbove(lines, i, /^#\[/), extent: (lines, i) => { const end = definitionEnd(lines, i); return end === -1 ? i : end; },
    decl(code) {
      const { mods, rest } = splitModifiers(code, PHP_MODIFIERS);
      if (mods.has('private')) return null;
      const fn = rest.match(/^function\s+&?([A-Za-z_]\w*)\s*\(/);
      if (fn) return { kind: 'function', name: fn[1] };
      const type = rest.match(/^class\s+([A-Za-z_]\w*)/);
      return type ? { kind: 'class', name: type[1] } : null;
    },
  },
  c: C_LANG,
  cpp: C_LANG,
};

/** Public declarations of Kotlin, Scala, Swift, Rust, PHP, C and C++, each with the doc comment above it. */
function keywordDeclarations(lines: string[], lang: KeywordLangId): Declaration[] {
  const L = KEYWORD_LANGS[lang];
  const found: Declaration[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (L.columnZero && !atColumn0(line)) continue;
    let code = csCode(line).trim();
    for (let next = code.replace(L.annotation, ''); next !== code; next = code.replace(L.annotation, '')) code = next;
    const d = L.decl(code);
    if (!d || !d.name) continue;
    const last = L.extent(lines, i);
    // A one-line declaration (an expression body, a prototype, a unit struct) is a helper.
    if (last === i) continue;
    const at = line.indexOf(d.name) + d.name.length;
    // A Rust receiver (self, &self, &mut self) alone is not an input the caller passes.
    const receiver = line.slice(line.indexOf('(', at) + 1).trimStart().replace(/^&\s*/, '').replace(/^'\w+\s+/, '').replace(/^mut\s+/, '');
    const receiverOnly = lang === 'rust' && /^self\s*\)/.test(receiver);
    found.push({ kind: d.kind, name: d.name, first: i, last, doc: L.doc(lines, i), params: d.kind === 'function' && !receiverOnly && listHasItems(lines, i, at), ownLineOnly: d.kind === 'class' });
  }
  return found;
}

/** A reader for one keyword language. */
const keywordReader = (lang: KeywordLangId): Reader => (lines) => keywordDeclarations(lines, lang);
const READERS: Record<string, Reader> = { js: jsDeclarations, csharp: (l) => braceDeclarations(l, 'csharp'), java: (l) => braceDeclarations(l, 'java'), python: pythonDeclarations, go: goDeclarations, ruby: rubyDeclarations, kotlin: keywordReader('kotlin'), scala: keywordReader('scala'), swift: keywordReader('swift'), rust: keywordReader('rust'), php: keywordReader('php'), c: keywordReader('c'), cpp: keywordReader('cpp') };
const MISSING: Record<string, string> = { js: 'has no /** */ doc block', csharp: 'has no /// doc comment', java: 'has no /** */ Javadoc', python: 'has no docstring', go: 'has no // doc comment', ruby: 'has no # comment above it', kotlin: 'has no /** */ KDoc', scala: 'has no /** */ Scaladoc', swift: 'has no /// doc comment', rust: 'has no /// doc comment', php: 'has no /** */ docblock', c: 'has no /** */ or /// doc comment', cpp: 'has no /** */ or /// doc comment' };
const BLOCK: Record<string, string> = { js: 'doc block', csharp: 'doc comment', java: 'Javadoc', python: 'docstring', go: 'doc comment', ruby: 'comment', kotlin: 'KDoc', scala: 'Scaladoc', swift: 'doc comment', rust: 'doc comment', php: 'docblock', c: 'doc comment', cpp: 'doc comment' };

/** A contracted declaration the diff declares anew, at its 1-based line. */
interface FreshDeclaration {
  kind: DeclKind;
  name: string;
  line: number;
}

/**
 * The presence findings, the count of checked declarations and the names of contracted functions the diff declares anew
 * (their declaration line is an added line), for one file's text, its added line numbers and its language's reader.
 */
function presenceFindings(file: string, text: string, added: number[], reader: string): { findings: ContractFinding[]; checked: number; fresh: FreshDeclaration[] } {
  const lines = linesOf(text);
  // upTo[k]: how many added lines are numbered k or less, so a range test is two lookups however many lines were added.
  const upTo: number[] = Array.from({ length: lines.length + 2 }, () => 0);
  for (const n of added) if (n >= 1 && n <= lines.length) upTo[n] = (upTo[n] ?? 0) + 1;
  for (let k = 1; k < upTo.length; k += 1) upTo[k] = (upTo[k] ?? 0) + (upTo[k - 1] ?? 0);
  const touched = (from: number, to: number): boolean => (upTo[to + 1] ?? 0) - (upTo[from] ?? 0) > 0;
  const findings: ContractFinding[] = [];
  const fresh: FreshDeclaration[] = [];
  let checked = 0;
  // The reader is a Language row's contracts id, and every id has a reader.
  for (const d of lookup(READERS, reader)?.(lines) ?? []) {
    const block = d.doc;
    const from = Math.min(block && block.start < d.first ? block.start : d.first, d.top ?? d.first);
    const to = d.ownLineOnly ? Math.max(d.first, block && block.end < d.first ? block.end : d.first) : d.last;
    if (!touched(from, to)) continue;
    checked += 1;
    const text = block ? lines.slice(block.start, block.end + 1) : [];
    if (!block) findings.push(finding('contract-missing', file, d.first + 1, `${d.kind} ${d.name} ${MISSING[reader]}`));
    else if (!text.some(completes)) {
      findings.push(finding('contract-incomplete', file, d.first + 1, `${d.kind} ${d.name} has a ${BLOCK[reader]} with no Requires: or Ensures: line`));
    } else if (d.kind === 'function' && d.params && !text.some(statesRequires)) {
      // A parameter is an input the function must say it accepts: its range, size, whether it may be null.
      findings.push(finding('contract-no-requires', file, d.first + 1, `function ${d.name} takes parameters but its ${BLOCK[reader]} has no Requires: line`));
    } else if (d.name !== 'default' && touched(d.first, d.first)) fresh.push({ kind: d.kind, name: d.name, line: d.first + 1 });
  }
  return { findings, checked, fresh };
}

/** Escapes a name for a RegExp: identifiers hold only word characters and `$`. */
const wordPattern = (name: string): RegExp => new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`);

/** The unknown-criterion findings of one file's added lines: one per distinct id per line, in order of first appearance. */
function tagFindings(file: string, added: DiffLine[], criteria: Set<unknown>): ContractFinding[] {
  const findings: ContractFinding[] = [];
  for (const { n, text } of added) {
    const parts = labelLine(text);
    const ids = parts ? [...new Set(tagIds(parts.group))] : [];
    for (const id of ids) if (!criteria.has(id)) findings.push(finding('contract-unknown-criterion', file, n, `${id} is not a criterion of spec.md`));
  }
  return findings;
}

/**
 * The function-contract gate check. Pure.
 * Requires: nothing; any JSON value is read. input.diff is the branch's unified diff, input.sources maps a path to its
 *   text at the gated commit (own string properties only), input.criteria is a Set of spec criterion ids (else tags are
 *   not judged), input.cfg is read as contractSourcePaths reads it.
 *   input.tests maps each test file the diff changes (contractTestPaths) to its text; without it, tests are not judged.
 * Ensures: returns { mode, findings, checked, skipped, unchecked }; with mode off, no finding and nothing read. unchecked maps
 *   each changed language with no contract reader (Go, Java and the rest) to its paths, which are never findings.
 * Ensures: findings come in diff
 *   order, then by line, a presence finding before a tag finding on one line; a path with no text is skipped, never a finding.
 * Ensures: with input.tests, a contracted function the diff declares anew whose name no given test text holds as a word
 *   is a contract-untested finding.
 */
export function contractFindings(input: unknown): ContractResult {
  const fields: Record<string, unknown> = isPlain(input) ? input : {};
  const cfg = configOf(fields.cfg);
  const mode = contractsMode(cfg);
  if (mode === 'off') return { mode, findings: [], checked: 0, skipped: [], unchecked: {} };
  const diff = typeof fields.diff === 'string' ? fields.diff : '';
  const sources: Record<string, unknown> = isPlain(fields.sources) ? fields.sources : {};
  const criteria: Set<unknown> | null = fields.criteria instanceof Set ? fields.criteria : null;
  const tests = isPlain(fields.tests) ? Object.values(fields.tests).filter((t): t is string => typeof t === 'string') : null;
  const presencePaths = contractSourcePaths(diff, cfg);
  const hasText = (p: string): boolean => Object.hasOwn(sources, p) && typeof sources[p] === 'string';
  const excluded = excludedGlobs(cfg);
  const findings: ContractFinding[] = [];
  let checked = 0;
  const unchecked: Record<string, string[]> = {};
  const seen = new Set<string>();
  for (const file of parseDiff(diff)) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    const own: ContractFinding[] = [];
    const row = languageOf(file.path);
    if (row && !row.contracts && file.added.length && !file.path.startsWith('"') && !matchesAny(file.path, excluded)) (unchecked[row.id] ??= []).push(file.path);
    // A presence path is always in a language with a reader, so row.contracts is set whenever the path is one.
    const source = hasText(file.path) ? sources[file.path] : undefined;
    if (row?.contracts && presencePaths.includes(file.path) && typeof source === 'string') {
      const presence = presenceFindings(file.path, source, file.added.map((a) => a.n), row.contracts);
      own.push(...presence.findings);
      checked += presence.checked;
      // A new contract with no test naming it is a promise nobody checks.
      if (tests) for (const f of presence.fresh) {
        if (!tests.some((t) => wordPattern(f.name).test(t))) own.push(finding('contract-untested', file.path, f.line, `${f.kind} ${f.name} is new and contracted, but no test file this diff changes names it`));
      }
    }
    const tagged = criteria && !file.path.startsWith('"') && !PROSE.test(file.path) && !matchesAny(file.path, excluded);
    if (tagged) own.push(...tagFindings(file.path, file.added, criteria));
    // Stable sort: presence findings were pushed first, so they stay ahead of a tag finding on the same line.
    findings.push(...own.sort((a, b) => a.line - b.line));
  }
  return { mode, findings, checked, skipped: presencePaths.filter((p) => !hasText(p)), unchecked };
}

/**
 * The gate file's "## Function contracts" section.
 * Requires: nothing; any JSON value is read.
 * Ensures: returns '' unless result.mode is public or all; every rendered line is one line, with no trailing newline.
 */
export function renderContracts(result: unknown): string {
  if (!isPlain(result) || (result.mode !== 'public' && result.mode !== 'all')) return '';
  const oneLine = (s: string): string => s.replace(LINE_BREAKERS, ' ');
  const checked = isWhole(result.checked) && result.checked >= 0 ? result.checked : 0;
  const rows = (Array.isArray(result.findings) ? result.findings : []).filter(isPlain)
    .map((f) => oneLine(`- ${f.blocking === true ? 'BLOCKING' : 'warning'} \`${f.rule}\` in ${f.file}:${f.line}: ${f.detail}`));
  const skipped = stringList(result.skipped);
  const lines = ['## Function contracts', '', `Mode \`${result.mode}\`: ${checked} public declaration${checked === 1 ? '' : 's'} checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.`, ''];
  lines.push(rows.length ? rows.join('\n') : 'No findings.');
  if (skipped.length) lines.push('', oneLine(`Not read, so not checked: ${skipped.join(', ')}`));
  const unchecked = uncheckedLines(result.unchecked, 'no contract rule for this language yet');
  if (unchecked.length) lines.push('', ...unchecked.map(oneLine));
  return lines.join('\n');
}
