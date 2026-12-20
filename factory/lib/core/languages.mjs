// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// The languages the gate's contract and strict-compiler checks know, as data: a row per language. A changed source file
// in a language with no rule for a check is reported as not checked, never passed in silence.

/**
 * One row per language. `extensions` pick its source files and `exclude` takes some back out (type declarations).
 * `contracts` names the reader the contract presence check uses for it, or null; `strict` is true when the
 * strict-compiler check has rules for it, false when the language has a compiler or checker the check has no rule for yet
 * (reported as not checked), and null when it has none to hold strict (plain JavaScript). `testFiles` are globs of its test files beyond slop.testPaths.
 */
export const LANGUAGES = [
  { id: 'javascript', name: 'JavaScript', extensions: ['.js', '.mjs', '.cjs', '.jsx'], exclude: [], contracts: 'js', strict: true, testFiles: [] },
  { id: 'typescript', name: 'TypeScript', extensions: ['.ts', '.mts', '.cts', '.tsx'], exclude: ['.d.ts', '.d.mts', '.d.cts'], contracts: 'js', strict: true, testFiles: [] },
  { id: 'csharp', name: 'C#', extensions: ['.cs'], exclude: [], contracts: 'csharp', strict: true, testFiles: ['**/*Tests.cs', '**/*Test.cs', '**/*.Tests/**', '**/*.Test/**'] },
  { id: 'python', name: 'Python', extensions: ['.py'], exclude: [], contracts: 'python', strict: true, testFiles: ['**/*_test.py', '**/conftest.py'] },
  { id: 'java', name: 'Java', extensions: ['.java'], exclude: [], contracts: 'java', strict: true, testFiles: ['**/src/test/**', '**/*Test.java', '**/*Tests.java'] },
  { id: 'kotlin', name: 'Kotlin', extensions: ['.kt', '.kts'], exclude: [], contracts: null, strict: false, testFiles: ['**/src/test/**'] },
  { id: 'go', name: 'Go', extensions: ['.go'], exclude: [], contracts: 'go', strict: true, testFiles: ['**/*_test.go'] },
  { id: 'rust', name: 'Rust', extensions: ['.rs'], exclude: [], contracts: null, strict: false, testFiles: [] },
  { id: 'ruby', name: 'Ruby', extensions: ['.rb'], exclude: [], contracts: 'ruby', strict: true, testFiles: ['**/spec/**', '**/*_spec.rb', '**/*_test.rb'] },
  { id: 'php', name: 'PHP', extensions: ['.php'], exclude: [], contracts: null, strict: false, testFiles: ['**/*Test.php'] },
  { id: 'swift', name: 'Swift', extensions: ['.swift'], exclude: [], contracts: null, strict: false, testFiles: ['**/*Tests.swift'] },
  { id: 'c', name: 'C', extensions: ['.c', '.h'], exclude: [], contracts: null, strict: false, testFiles: [] },
  { id: 'cpp', name: 'C++', extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx'], exclude: [], contracts: null, strict: false, testFiles: [] },
  { id: 'scala', name: 'Scala', extensions: ['.scala'], exclude: [], contracts: null, strict: false, testFiles: ['**/src/test/**'] },
];

const BY_ID = new Map(LANGUAGES.map((l) => [l.id, l]));

/**
 * The language row of a path, or null.
 * Requires: nothing; any JSON value is read.
 * Ensures: the first row one of whose extensions ends the path and none of whose exclusions does; null for a non-string,
 *   a path git quotes, or an extension no row knows.
 */
export function languageOf(path) {
  if (typeof path !== 'string' || path.startsWith('"')) return null;
  return LANGUAGES.find((l) => l.extensions.some((e) => path.endsWith(e)) && !l.exclude.some((e) => path.endsWith(e))) ?? null;
}

/**
 * The display name of a language id.
 * Requires: nothing; any JSON value is read.
 * Ensures: the row's name, or the value as a string when no row has that id.
 */
export const languageName = (id) => BY_ID.get(id)?.name ?? String(id);

/**
 * Every language's extra test-file globs, for checks that pick test files.
 * Requires: nothing.
 * Ensures: a new array each call, rows in table order.
 */
export const languageTestGlobs = () => LANGUAGES.flatMap((l) => l.testFiles);

/**
 * The "not checked" lines of a gate section, one per language, in table order.
 * Requires: nothing; any JSON value is read (unchecked as a map of language id to paths, reason as a string).
 * Ensures: one line per language id of LANGUAGES with at least one string path, naming the language, the reason and the paths.
 */
export function uncheckedLines(unchecked, reason) {
  if (unchecked === null || typeof unchecked !== 'object' || Array.isArray(unchecked)) return [];
  return LANGUAGES.filter((l) => Object.hasOwn(unchecked, l.id) && Array.isArray(unchecked[l.id]))
    .map((l) => [l, unchecked[l.id].filter((p) => typeof p === 'string')])
    .filter(([, paths]) => paths.length)
    .map(([l, paths]) => `Not checked, ${String(reason)}: ${l.name} (${paths.join(', ')}).`);
}
