// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Function contracts (#446): the gate check that a changed exported JavaScript or TypeScript function or class carries a
// doc block with a Requires: or Ensures: line, and that every contract tag names a criterion of the job's spec. It reads
// column-0 lines with no parser, so a shape it does not know is never a declaration: misreading only drops a check.
import { LINE_BREAKERS } from './base.mjs';
import { DEFAULT_CONFIG, contractsMode } from './config.mjs';
import { parseDiff } from './gate.mjs';
import { isPlain, matchesAny } from './paths.mjs';
import { SOURCE_EXTENSIONS, stringList } from './spec-checks.mjs';

// Type declarations hold no code, so they never need a contract.
const DECLARATION_FILES = ['.d.ts', '.d.mts', '.d.cts'];
// The same extensions as gate.mjs's PROSE_PATH: a tag in prose is an example, not a claim.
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
function excludedGlobs(cfg) {
  const slop = isPlain(cfg.slop) ? cfg.slop : {};
  return [...stringList(slop.testPaths), ...stringList(slop.generated), ...stringList(slop.ignorePaths)];
}

/** A config the checks can read: anything but a plain object reads as DEFAULT_CONFIG. */
const configOf = (cfg) => (isPlain(cfg) ? cfg : DEFAULT_CONFIG);

/**
 * The paths whose exported declarations the presence check reads, in diff order.
 * Requires: nothing; any JSON value is read (a non-string diff reads as empty, cfg as configOf reads it).
 * Ensures: each JS/TS file of the diff with an added line, once, that git did not quote, is not a type declaration file and
 *   matches no test, generated or ignored glob; [] when the mode is off.
 */
export function contractSourcePaths(diff, cfg) {
  const config = configOf(cfg);
  if (contractsMode(config) === 'off') return [];
  const excluded = excludedGlobs(config);
  const paths = [];
  for (const file of parseDiff(typeof diff === 'string' ? diff : '')) {
    const p = file.path;
    if (paths.includes(p) || p.startsWith('"') || !file.added.length) continue;
    if (!SOURCE_EXTENSIONS.some((ext) => p.endsWith(ext)) || DECLARATION_FILES.some((ext) => p.endsWith(ext))) continue;
    if (!matchesAny(p, excluded)) paths.push(p);
  }
  return paths;
}

/**
 * The test files the untested check reads, in diff order.
 * Requires: nothing; any JSON value is read, as contractSourcePaths reads it.
 * Ensures: each file of the diff with an added line, once, that git did not quote and that matches a slop.testPaths glob;
 *   [] when the mode is off.
 */
export function contractTestPaths(diff, cfg) {
  const config = configOf(cfg);
  if (contractsMode(config) === 'off') return [];
  const globs = stringList(isPlain(config.slop) ? config.slop.testPaths : undefined);
  const paths = [];
  for (const file of parseDiff(typeof diff === 'string' ? diff : '')) {
    if (paths.includes(file.path) || file.path.startsWith('"') || !file.added.length) continue;
    if (matchesAny(file.path, globs)) paths.push(file.path);
  }
  return paths;
}

/** True for a line of only spaces and tabs. */
const isBlank = (line) => line.replace(/[ \t]/g, '') === '';
/** True for a line that starts at column 0 with something other than a space or a tab. */
const atColumn0 = (line) => !isBlank(line) && line[0] !== ' ' && line[0] !== '\t';
/** The index of the first character at or after `i` that is not a space or a tab. */
function skipBlanks(line, i) {
  while (line[i] === ' ' || line[i] === '\t') i += 1;
  return i;
}

/**
 * A label line's parts, or null. A label line holds, after an optional comment marker, Requires, Ensures or Throws,
 * an optional parenthesised group holding no ')', and a colon. String scans only: each line is read in one pass.
 */
function labelLine(line) {
  let i = skipBlanks(line, 0);
  if (line.startsWith('/**', i) || line.startsWith('///', i)) i += 3;
  else if (line.startsWith('//', i)) i += 2;
  else if (line[i] === '#') i += 1;
  else while (line[i] === '*') i += 1;
  i = skipBlanks(line, i);
  const label = LABELS.find((l) => line.startsWith(l, i));
  if (!label) return null;
  i = skipBlanks(line, i + label.length);
  let group = null;
  if (line[i] === '(') {
    const close = line.indexOf(')', i);
    if (close === -1) return null;
    group = line.slice(i + 1, close);
    i = skipBlanks(line, close + 1);
  }
  return line[i] === ':' ? { label, group, rest: line.slice(i + 1) } : null;
}

/** The criterion ids a label group names, upper-cased without '-', or [] when any piece is not an id (then it is no tag). */
function tagIds(group) {
  if (group === null) return [];
  const pieces = group.split(',').map((p) => p.trim());
  return pieces.every((p) => TAG_ID.test(p)) ? pieces.map((p) => p.toUpperCase().replace('-', '')) : [];
}

/** True when a label line, of one of `labels`, has text after its colon (one trailing comment close aside). */
function hasText(line, labels) {
  const parts = labelLine(line);
  if (!parts || !labels.includes(parts.label)) return false;
  let rest = parts.rest.trimEnd();
  if (rest.endsWith('*/')) rest = rest.slice(0, -2);
  return rest.trim() !== '';
}

/** True when a Requires or Ensures label line has text after its colon. */
const completes = (line) => hasText(line, ['Requires', 'Ensures']);
/** True when a Requires label line has text after its colon. */
const statesRequires = (line) => hasText(line, ['Requires']);

/**
 * True when a function's declaration line takes at least one parameter: the first `(` after its name opens a list that
 * is not empty, or the arrow's single parameter has no parentheses. A list that runs onto the next line counts as one.
 */
function takesParameters(line, name) {
  const from = name && line.indexOf(name) !== -1 ? line.indexOf(name) + name.length : 0;
  const rhs = line.startsWith('export const') || line.startsWith('export let') || line.startsWith('const') || line.startsWith('let') ? rightHandSide(line) : null;
  if (rhs !== null && ARROW_AFTER_NAME.test(rhs.replace(/^async /, ''))) return true;
  const open = line.indexOf('(', from);
  if (open === -1) return false;
  const next = skipBlanks(line, open + 1);
  return next >= line.length || line[next] !== ')';
}

/** The right-hand side of an `export const|let` line: the text after its first `=` that is not part of `=>`, `==` or a type arrow. */
function rightHandSide(line) {
  for (let k = 0; k < line.length; k += 1) {
    if (line[k] === '=' && line[k + 1] !== '>' && line[k + 1] !== '=' && line[k - 1] !== '=') return line.slice(k + 1).trim();
  }
  return null;
}

/** 'function', 'maybe' (a lone `(` whose arrow comes on a later column-0 line) or null, for a binding's right-hand side. */
function functionValue(rhs) {
  if (rhs === null) return null;
  if (rhs.startsWith('function') && rhs.length > 8 && !/[\w$]/.test(rhs[8])) return 'function';
  if (rhs.startsWith('async ') || rhs.startsWith('async(')) return 'function';
  if (ARROW_AFTER_NAME.test(rhs) || ARROW_AFTER_PARAMS.test(rhs)) return 'function';
  return rhs === '(' ? 'maybe' : null;
}

/** A column-0 line's declaration: `{ kind, name, exported, value }` (value 'maybe' for a lone `(`), or null. */
function declarationAt(line) {
  let m = line.match(EXPORTED_FUNCTION);
  if (m && (m[2] || m[1])) return { kind: 'function', name: m[2] || 'default', exported: true };
  m = line.match(EXPORTED_CLASS);
  if (m && (m[2] || m[1])) return { kind: 'class', name: m[2] && m[2] !== 'extends' ? m[2] : 'default', exported: true };
  m = line.match(EXPORTED_BINDING);
  if (m) {
    const value = functionValue(rightHandSide(line));
    return value ? { kind: 'function', name: m[1], exported: true, value } : null;
  }
  m = line.match(LOCAL_FUNCTION);
  if (m) return { kind: 'function', name: m[1], exported: false };
  m = line.match(LOCAL_CLASS);
  if (m) return { kind: 'class', name: m[1], exported: false };
  m = line.match(LOCAL_BINDING);
  if (m) {
    const value = functionValue(rightHandSide(line));
    return value ? { kind: 'function', name: m[1], exported: false, value } : null;
  }
  return null;
}

/** The local names a file exports through column-0 `export { ... }` lists (not re-exports) and `export default name;`. */
function exportedLocalNames(lines) {
  const names = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(DEFAULT_NAME);
    if (m) names.add(m[1]);
    if (!lines[i].startsWith('export {')) continue;
    let end = i;
    while (end < lines.length && !lines[end].includes('}')) end += 1;
    if (end === lines.length) break;
    const closing = lines[end];
    if (/\bfrom\b/.test(closing.slice(closing.indexOf('}')))) continue;
    const body = [...lines.slice(i, end), closing.slice(0, closing.indexOf('}'))].join('\n').slice('export {'.length);
    for (const piece of body.split(',')) {
      const local = piece.split(' as ')[0].trim();
      if (local) names.add(local);
    }
    i = end;
  }
  return names;
}

/** The last line index of the declaration starting at `i`: the last non-blank line before the next column-0 line not opening with } ) ]. */
function extentEnd(lines, i) {
  let last = i;
  for (let j = i + 1; j < lines.length; j += 1) {
    const line = lines[j];
    if (atColumn0(line) && !'})]'.includes(line[0])) break;
    if (!isBlank(line)) last = j;
  }
  return last;
}

/** The doc block above line `i`: `{ start, end }` (indexes) of a /** comment, or null when there is none. */
function docBlockAbove(lines, i) {
  let k = i - 1;
  while (k >= 0 && (isBlank(lines[k]) || lines[k].startsWith('@') || lines[k].startsWith('//'))) k -= 1;
  if (k < 0 || !lines[k].replace(/[ \t]+$/, '').endsWith('*/')) return null;
  for (let open = k; open >= 0; open -= 1) {
    const text = lines[open].slice(skipBlanks(lines[open], 0));
    if (text.startsWith('/*')) return text.startsWith('/**') ? { start: open, end: k } : null;
  }
  return null;
}

/** The exported declarations of a file's lines, overloads grouped: `{ kind, name, first, last }` with 0-based line indexes. */
function exportedDeclarations(lines) {
  const local = exportedLocalNames(lines);
  const found = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!atColumn0(lines[i])) continue;
    const d = declarationAt(lines[i]);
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
const linesOf = (text) => text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));

/** A contract finding at a 1-based line. */
const finding = (rule, file, line, detail) => ({ kind: 'contract', rule, file, line, detail, severity: 'block', blocking: true });

/**
 * The presence findings, the count of checked declarations and the names of contracted functions the diff declares anew
 * (their declaration line is an added line), for one file's text and its added line numbers.
 */
function presenceFindings(file, text, added) {
  const lines = linesOf(text);
  // upTo[k]: how many added lines are numbered k or less, so a range test is two lookups however many lines were added.
  const upTo = new Array(lines.length + 2).fill(0);
  for (const n of added) if (n >= 1 && n <= lines.length) upTo[n] += 1;
  for (let k = 1; k < upTo.length; k += 1) upTo[k] += upTo[k - 1];
  const findings = [];
  const fresh = [];
  let checked = 0;
  for (const d of exportedDeclarations(lines)) {
    // A one-line function is a helper; a class always needs its block.
    if (d.kind === 'function' && d.first === d.last) continue;
    const block = docBlockAbove(lines, d.first);
    const from = (block ? block.start : d.first) + 1;
    if (upTo[d.last + 1] - upTo[from - 1] === 0) continue;
    checked += 1;
    const text = block ? lines.slice(block.start, block.end + 1) : [];
    if (!block) findings.push(finding('contract-missing', file, d.first + 1, `${d.kind} ${d.name} has no /** */ doc block`));
    else if (!text.some(completes)) {
      findings.push(finding('contract-incomplete', file, d.first + 1, `${d.kind} ${d.name} has a doc block with no Requires: or Ensures: line`));
    } else if (d.kind === 'function' && takesParameters(lines[d.first], d.name === 'default' ? null : d.name) && !text.some(statesRequires)) {
      // A parameter is an input the function must say it accepts: its range, size, whether it may be null.
      findings.push(finding('contract-no-requires', file, d.first + 1, `function ${d.name} takes parameters but its doc block has no Requires: line`));
    } else if (d.name !== 'default' && upTo[d.first + 1] - upTo[d.first] === 1) fresh.push({ kind: d.kind, name: d.name, line: d.first + 1 });
  }
  return { findings, checked, fresh };
}

/** Escapes a name for a RegExp: identifiers hold only word characters and `$`. */
const wordPattern = (name) => new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`);

/** The unknown-criterion findings of one file's added lines: one per distinct id per line, in order of first appearance. */
function tagFindings(file, added, criteria) {
  const findings = [];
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
 * Ensures: returns { mode, findings, checked, skipped }; with mode off, no finding and nothing read. Findings come in diff
 *   order, then by line, a presence finding before a tag finding on one line; a path with no text is skipped, never a finding.
 * Ensures: with input.tests, a contracted function the diff declares anew whose name no given test text holds as a word
 *   is a contract-untested finding.
 */
export function contractFindings(input) {
  const fields = isPlain(input) ? input : {};
  const cfg = configOf(fields.cfg);
  const mode = contractsMode(cfg);
  if (mode === 'off') return { mode, findings: [], checked: 0, skipped: [] };
  const diff = typeof fields.diff === 'string' ? fields.diff : '';
  const sources = isPlain(fields.sources) ? fields.sources : {};
  const criteria = fields.criteria instanceof Set ? fields.criteria : null;
  const tests = isPlain(fields.tests) ? Object.values(fields.tests).filter((t) => typeof t === 'string') : null;
  const presencePaths = contractSourcePaths(diff, cfg);
  const hasText = (p) => Object.hasOwn(sources, p) && typeof sources[p] === 'string';
  const excluded = excludedGlobs(cfg);
  const findings = [];
  let checked = 0;
  const seen = new Set();
  for (const file of parseDiff(diff)) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    const own = [];
    if (presencePaths.includes(file.path) && hasText(file.path)) {
      const presence = presenceFindings(file.path, sources[file.path], file.added.map((a) => a.n));
      own.push(...presence.findings);
      checked += presence.checked;
      // A new contract with no test naming it is a promise nobody checks.
      for (const f of tests ? presence.fresh : []) {
        if (!tests.some((t) => wordPattern(f.name).test(t))) own.push(finding('contract-untested', file.path, f.line, `${f.kind} ${f.name} is new and contracted, but no test file this diff changes names it`));
      }
    }
    const tagged = criteria && !file.path.startsWith('"') && !PROSE.test(file.path) && !matchesAny(file.path, excluded);
    if (tagged) own.push(...tagFindings(file.path, file.added, criteria));
    // Stable sort: presence findings were pushed first, so they stay ahead of a tag finding on the same line.
    findings.push(...own.sort((a, b) => a.line - b.line));
  }
  return { mode, findings, checked, skipped: presencePaths.filter((p) => !hasText(p)) };
}

/**
 * The gate file's "## Function contracts" section.
 * Requires: nothing; any JSON value is read.
 * Ensures: returns '' unless result.mode is public or all; every rendered line is one line, with no trailing newline.
 */
export function renderContracts(result) {
  if (!isPlain(result) || (result.mode !== 'public' && result.mode !== 'all')) return '';
  const oneLine = (s) => s.replace(LINE_BREAKERS, ' ');
  const checked = Number.isInteger(result.checked) && result.checked >= 0 ? result.checked : 0;
  const rows = (Array.isArray(result.findings) ? result.findings : []).filter(isPlain)
    .map((f) => oneLine(`- ${f.blocking === true ? 'BLOCKING' : 'warning'} \`${f.rule}\` in ${f.file}:${f.line}: ${f.detail}`));
  const skipped = stringList(result.skipped);
  const lines = ['## Function contracts', '', `Mode \`${result.mode}\`: ${checked} exported declaration${checked === 1 ? '' : 's'} checked in changed JavaScript and TypeScript files.`, ''];
  lines.push(rows.length ? rows.join('\n') : 'No findings.');
  if (skipped.length) lines.push('', oneLine(`Not read, so not checked: ${skipped.join(', ')}`));
  return lines.join('\n');
}
