// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Duplicated code (#504, a growth guard for #465): a run of lines a job adds that already exists elsewhere in the
// repository is a copy, and the lesson "look for an existing helper first" has not stopped copies as advice. job.mjs
// reads the tracked source files at the gated commit; these functions decide which files count and what is a copy.
import { DEFAULT_CONFIG } from './config.mjs';
import { parseDiff } from './gate.mjs';
import { globToRegExp, isPlain } from './paths.mts';
import { languageOf, languageTestGlobs } from './languages.mjs';
import { stringList } from './spec-checks.mjs';

export const DUPLICATION_MODES = ['off', 'flag', 'block'];
// What the gate reads: at most this many files, each at most this many bytes. A repository past them is read in part,
// and the gate file says so.
export const DUPLICATION_LIMITS = Object.freeze({ files: 5000, bytes: 262144 });
const MIN_CHARS = 4; // a line with fewer non-space characters than this (`});`, `end`) proves nothing when it matches
// A line that only opens or closes, only comments, or only imports: shared by unrelated code, so never part of a copy.
const NOISE = [
  /^[\s{}()[\];,.]*$/,
  /^(?:\w+\s+as\s+)?[\w$]+,?$/, // a bare name in an import, export or argument list
  /^(?:\/\/|#|\*|\/\*|\*\/|<!--|--|;)/,
  /^(?:import\b|export\s+(?:\*|\{[^}]*\})\s+from\b|from\s+\S+\s+import\b|using\s+[\w.]+;|#include\b|package\s+[\w.]+;?$|require\(|const\s+\{?[\w\s,]*\}?\s*=\s*require\()/,
];

/**
 * The duplication settings: `{ mode, minLines }`.
 * Requires: cfg anything. Ensures: mode one of DUPLICATION_MODES (default 'flag'); minLines a safe integer of 3 or more
 * (default 6). Never throws.
 */
export function duplicationSettings(cfg) {
  const d = isPlain(cfg) && isPlain(cfg.duplication) ? cfg.duplication : {};
  const def = DEFAULT_CONFIG.duplication;
  return {
    mode: DUPLICATION_MODES.includes(d.mode) ? d.mode : def.mode,
    minLines: Number.isSafeInteger(d.minLines) && d.minLines >= 3 ? d.minLines : def.minLines,
  };
}

/**
 * The problems of cfg.duplication, for the config check. Ensures: [] when it is absent or valid; one string per
 * problem otherwise. Never throws.
 */
export function duplicationConfigProblems(cfg) {
  if (!isPlain(cfg) || cfg.duplication === undefined) return [];
  if (!isPlain(cfg.duplication)) return ['duplication must be an object.'];
  const { mode, minLines } = cfg.duplication;
  const problems = [];
  if (mode !== undefined && !DUPLICATION_MODES.includes(mode)) problems.push(`duplication.mode must be one of ${DUPLICATION_MODES.join(', ')} (it is ${JSON.stringify(mode)}).`);
  if (minLines !== undefined && !(Number.isSafeInteger(minLines) && minLines >= 3)) problems.push(`duplication.minLines must be a whole number, 3 or more (it is ${JSON.stringify(minLines)}).`);
  return problems;
}

// Tests, generated files and ignored paths: copies there are fixtures and output, not code to share.
function excluded(cfg) {
  const slop = isPlain(cfg) && isPlain(cfg.slop) ? cfg.slop : {};
  const res = [...stringList(slop.testPaths), ...languageTestGlobs(), ...stringList(slop.generated), ...stringList(slop.ignorePaths)].map((g) => globToRegExp(g));
  return (p) => res.some((re) => re.test(p));
}

/**
 * The tracked files the duplication check reads: source files of a language the factory knows, outside test,
 * generated and ignored paths, at most DUPLICATION_LIMITS.files of them, in the order given. [] when the mode is off.
 * Requires: tracked a list of repository paths, cfg anything. Never throws.
 */
export function duplicationSourcePaths(tracked, cfg) {
  try {
    if (duplicationSettings(cfg).mode === 'off') return [];
    const out = excluded(cfg);
    return stringList(tracked).filter((p) => !p.startsWith('"') && languageOf(p) && !out(p.replace(/\\/g, '/'))).slice(0, DUPLICATION_LIMITS.files);
  } catch {
    return [];
  }
}

// The line as compared: trimmed with runs of white space as one space, or null when it is noise.
function meaningful(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.replace(/\s/g, '').length < MIN_CHARS || NOISE.some((re) => re.test(t))) return null;
  return t;
}

// A file's meaningful lines as [{ n, t }], n counted from 1.
function lineSeq(text) {
  const seq = [];
  text.split(/\r?\n/).forEach((line, i) => { const t = meaningful(line); if (t) seq.push({ n: i + 1, t }); });
  return seq;
}

/**
 * The copies a diff adds: for each changed source file, each run of added lines holding at least minLines meaningful
 * lines in a row that also appear, in the same order, in a file of `files` other than where they were added. Windows
 * of minLines meaningful lines are compared; overlapping matches merge into one finding.
 * Requires: diff a unified diff (the gate's base...head), files `{ path: text }` at the gated commit (from
 * duplicationSourcePaths, the changed files included; any other file is left out here too), cfg anything.
 * Ensures: `{ mode, minLines, files, findings }`; each finding `{ rule: 'duplicated-block', blocking, file, line, end,
 * lines, copyOf: { file, line } }` with blocking true only in 'block' mode; findings sorted by file then line; no
 * findings when the mode is off. `files` is how many files were compared. Never throws.
 */
export function duplicateFindings({ diff, files, cfg } = {}) {
  const { mode, minLines } = duplicationSettings(cfg);
  const result = { mode, minLines, files: 0, findings: [] };
  if (mode === 'off') return result;
  try {
    const given = isPlain(files) ? Object.entries(files).filter(([, t]) => typeof t === 'string') : [];
    const kept = new Set(duplicationSourcePaths(given.map(([p]) => p), cfg));
    const texts = given.filter(([p]) => kept.has(p));
    result.files = texts.length;
    const allowed = new Set(texts.map(([p]) => p));
    // Every window of minLines meaningful lines, by its text: up to 4 places it starts.
    const index = new Map();
    for (const [path, text] of texts) {
      const seq = lineSeq(text);
      for (let i = 0; i + minLines <= seq.length; i++) {
        const key = seq.slice(i, i + minLines).map((l) => l.t).join('\n');
        const at = index.get(key);
        if (!at) index.set(key, [{ file: path, line: seq[i].n }]);
        else if (at.length < 4) at.push({ file: path, line: seq[i].n });
      }
    }
    const findings = [];
    for (const file of parseDiff(typeof diff === 'string' ? diff : '')) {
      if (!allowed.has(file.path)) continue;
      // Runs of consecutive added lines; the noise in them is skipped, as in the index.
      const runs = [];
      for (const a of file.added) {
        const last = runs.at(-1);
        if (last && a.n === last.end + 1) { last.end = a.n; last.lines.push(a); } else runs.push({ start: a.n, end: a.n, lines: [a] });
      }
      for (const run of runs) {
        const seq = run.lines.map((a) => ({ n: a.n, t: meaningful(a.text) })).filter((l) => l.t);
        let open = null;
        for (let i = 0; i + minLines <= seq.length; i++) {
          const key = seq.slice(i, i + minLines).map((l) => l.t).join('\n');
          const copy = (index.get(key) ?? []).find((o) => o.file !== file.path || o.line < run.start || o.line > run.end);
          if (!copy) { open = null; continue; }
          const end = seq[i + minLines - 1].n;
          if (open && open.next === i) { open.f.end = end; open.f.lines += 1; open.next = i + 1; continue; }
          const f = { rule: 'duplicated-block', blocking: mode === 'block', file: file.path, line: seq[i].n, end, lines: minLines, copyOf: copy };
          findings.push(f);
          open = { f, next: i + 1 };
        }
      }
    }
    result.findings = findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
    return result;
  } catch {
    return result;
  }
}

/**
 * The gate file's "Duplicated code" section, or '' when the mode is off or nothing was compared.
 * Requires: result anything. Never throws.
 */
export function renderDuplicates(result) {
  try {
    if (!isPlain(result) || (result.mode !== 'flag' && result.mode !== 'block') || !(result.files > 0)) return '';
    const rows = (Array.isArray(result.findings) ? result.findings : []).filter(isPlain).map((f) =>
      `- ${f.blocking ? 'BLOCKING' : 'warning'} \`duplicated-block\` ${f.file}:${f.line}-${f.end} (${f.lines} meaningful lines) repeats ${f.copyOf?.file}:${f.copyOf?.line}. Reuse or move the shared code instead of copying it.`);
    const head = `Mode \`${result.mode}\`, runs of ${result.minLines} or more meaningful added lines, against ${result.files} source file(s).`;
    return ['## Duplicated code', '', head, '', rows.length ? rows.join('\n') : 'No added run repeats code already in the repository.'].join('\n');
  } catch {
    return '';
  }
}

/**
 * Whether the diff adds lines to a file the duplication check reads: the gate reads the repository only then.
 * Requires: diff a unified diff, cfg anything. Ensures: false when the mode is off; never throws.
 */
export function duplicationApplies(diff, cfg) {
  try {
    const changed = parseDiff(typeof diff === 'string' ? diff : '').filter((f) => f.added.length).map((f) => f.path);
    return duplicationSourcePaths(changed, cfg).length > 0;
  } catch {
    return false;
  }
}
