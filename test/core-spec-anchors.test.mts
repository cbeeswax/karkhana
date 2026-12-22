// Tests of ruleAnchors, in factory/lib/core/spec/anchors.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  mergeConfig,
  missingBoundaryProbes,
  ruleAnchors,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  CORE,
  gd,
  rules,
} from './core-shared.mts';
import { first, table } from './core-spec-fixtures.mts';

test('ruleAnchors: the spec side, the config, and the default list', () => {
  const spec = (t: unknown, c?: unknown): string[] => ruleAnchors({ spec: t }, c).spec;
  assert.deepEqual(spec('## Plan\n1. Change `afterGrill`.\n'), ['afterGrill']);
  assert.deepEqual(spec('## Plan\nx\n## Out of scope\n- afterGrill\n## Assumptions\n- `afterGrill`\n'), ['afterGrill']);
  assert.deepEqual(spec('`afterGrillTwo` and routing'), []);
  assert.deepEqual(spec('`cfg.routing.conflictOnly`'), ['routing', 'conflictOnly']);
  assert.deepEqual(spec('`autoMerge` then afterGrill, `autoMerge`, afterGrill\n`decidePanel`'), ['autoMerge', 'afterGrill', 'decidePanel']);
  for (const c of [{}, { probes: {} }, { probes: { anchors: 'afterGrill' } }, { probes: { anchors: [] } }]) {
    assert.deepEqual(ruleAnchors({ spec: '`afterGrill`', diff: gd(CORE, ['+afterGrill']) }, c), { spec: [], diff: [] }, JSON.stringify(c));
  }
  assert.deepEqual(spec('`x` `afterGrill`', { probes: { anchors: ['', 7, null, 'x'] } }), ['x']);
});

test('boundary probes: the Markdown readers are anchors (lesson L8 retired)', () => {
  const READERS = ['specCriteria', 'noteItems', 'itemEvidence', 'sectionLines', 'sectionBody', 'fenced', 'checkReview', 'validatePrDescription', 'missingIoTrace', 'missingSelfCheck', 'sectionTable', 'missingTestImpact', 'missingNullSafety', 'missingDocImpact', 'missingDecisionTables'];
  // Rule anchors added after the readers (#276) follow them.
  const LATER = ['decideFastLane', 'fastLane', 'decideTrackerChildIntake', 'lessonSet', 'extendLessonSet', 'readLessonSet', 'planCallers', 'callerSourcePaths', 'ioTraceSteps', 'frontPage', 'frontPageGlobs', 'frontPageFiles', 'isArchived', 'archiveLessons', 'missingKnownGaps', 'knownGapsPath', 'missingRootCause', 'missingLensAnswers', 'designTriggers', 'decideDesignTriggers', 'decideRecurrence', 'escalateAt', 'reviewFindingDetails', 'scoreEvalAttempt', 'RUNNER_COMMANDS', 'allowedRunnerCommand', 'autoPick', 'contracts', 'contractFindings', 'strictCompiler', 'strictnessFindings'];
  const anchors = DEFAULT_CONFIG.probes.anchors;
  const OLD = anchors.filter((a) => !READERS.includes(a) && !LATER.includes(a));
  assert.deepEqual(anchors, [...OLD, ...READERS, ...LATER]);
  assert.equal(new Set(anchors).size, anchors.length);
  assert.equal(anchors.filter((a) => a === 'parseBoundaryProbes').length, 1);
  const plan = (line: string): string => `# Spec\n\n## Plan\n\n${line}\n`;
  const span = (name: string): string => `\`${name}\``;
  const spec = (t: unknown): string[] => ruleAnchors({ spec: t }).spec;
  const diff = (t: unknown): string[] => ruleAnchors({ diff: t }).diff;

  const named = plan('1. Make `specCriteria` accept AC16a.');
  const held = missingBoundaryProbes(named);
  assert.deepEqual([held.anchors, rules(held)], [['specCriteria'], ['probes-missing']]);
  assert.match(first(held.problems).message, /^Lesson L10: the spec names specCriteria/);
  assert.deepEqual(missingBoundaryProbes(named, mergeConfig(DEFAULT_CONFIG, { probes: { anchors: OLD } })), { anchors: [], problems: [], via: [] });

  for (const name of READERS) {
    assert.deepEqual(spec(plan(`1. Change ${span(name)}.`)), [name], name);
    assert.deepEqual(rules(missingBoundaryProbes(plan(`1. Change ${span(name)}.`))), ['probes-missing'], name);
  }
  assert.deepEqual(spec(plan(`1. ${READERS.map(span).join(', ')}.`)), READERS);
  assert.deepEqual(spec(plan('1. `specCriteria` and `specCriteria`.')), ['specCriteria']);

  const parked = '# Spec\n\n## Plan\n\n1. Export CSV.\n\n## Out of scope\n\n- `specCriteria`\n\n## Assumptions\n\n- `fenced`\n';
  assert.deepEqual(spec(parked), ['specCriteria', 'fenced']);
  const parkedHeld = missingBoundaryProbes(parked);
  assert.deepEqual([parkedHeld.anchors, rules(parkedHeld), parkedHeld.via], [['specCriteria', 'fenced'], ['probes-missing'], []]);

  assert.deepEqual(spec(plan('A fenced code block.')), [], 'an all-lower-case reader is not read in prose');
  assert.deepEqual(spec(plan('Change `fenced`.')), ['fenced']);
  assert.deepEqual(spec(plan('```js\nfenced(text)\n```')), ['fenced']);
  assert.deepEqual(spec(plan('Change specCriteria in prose.')), ['specCriteria']);
  assert.deepEqual(spec(plan('1. `checkSpecCriteria`, `specCriteriaX`, `noteItemsList` and `isfenced`.')), []);

  assert.deepEqual(diff(gd(CORE, ['+  const lines = fenced(text);'])), ['fenced']);
  assert.deepEqual(diff(gd(CORE, ['-  sectionBody(x);'])), ['sectionBody']);
  assert.deepEqual(diff(gd(CORE, ['   const lines = fenced(text);'])), []);
  assert.deepEqual(diff(gd(CORE, [' function fenced(text, anyIndent = false) {'])), ['fenced']);
  assert.deepEqual(diff(gd('test/core.test.mjs', ['+  fenced(x);'])), []);
  assert.deepEqual(diff(gd('README.md', ['+Use `fenced`.'])), []);
});

test('ruleAnchors: the diff side reads paths, changed lines, hunk headers and declaring context lines, and skips prose and test files', () => {
  const contract = 'factory/REVIEW_CONTRACT.md';
  const C = ['REVIEW_CONTRACT.md'];
  const deleted = (path: string, line: string): string => `diff --git a/${path} b/${path}\ndeleted file mode 100644\n--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-${line}\n`;
  for (const [label, diff, want] of table<[string, string, string[]]>([
    ['hunk header', gd(CORE, ['-a', '+b'], { header: '@@ -1 +1 @@ function autoAnswerHeld(job, cfg, grill) {' }), ['autoAnswerHeld']],
    ['route', gd(CORE, [' export function route({ risk }) {', '+  x;']), ['function route(']],
    ['config', gd('factory/factory.config.json', ['+    "autoMerge": true,']), ['path:factory.config.json', 'autoMerge']],
    ['newpath contract', gd(contract, ['+x']), C],
    ['newpath contract crlf', gd(contract, ['+x']).replace(/\n/g, '\r\n'), C],
    ['contract deleted', deleted(contract, 'x'), C],
    ['oldpath renamed', `diff --git a/${contract} b/docs/contract.md\nsimilarity index 100%\nrename from ${contract}\nrename to docs/contract.md\n`, C],
    ['S9 stray', `diff --git a/${contract} b/${contract}\nold mode 100644\nnew mode 100755\n`, C],
    ['S9 missing', '', []],
    ['S9 twice', gd('src/a.js', ['+x']) + gd('test/core.test.mjs', ['+decideApproval();']), []],
    ['design doc', gd('factory/DESIGN.md', ['+afterGrill']), []],
    ['newpath product', gd('src/app.js', ["+app.route('/x');"]), []],
    ['oldpath deleted code', deleted(CORE, 'export function decideApproval() {}'), ['decideApproval']],
    ['newpath md rename', gd('notes.md', ['+autoMerge'], { from: CORE }), ['autoMerge']],
    ['newpath test rename', gd('test/old.mjs', ['+autoMerge'], { from: CORE }), ['autoMerge']],
    ['newpath quoted md rename', 'diff --git "a/r\\303\\250gle.mjs" "b/notes \\303\\251.md"\n--- "a/r\\303\\250gle.mjs"\n+++ "b/notes \\303\\251.md"\n@@ -1 +1 @@\n+decideApproval\n', ['decideApproval']],
    ['oldpath unreadable', 'diff --git x y\n@@ -1 +1 @@\n+decideApproval\n', ['decideApproval']],
    ['oldpath ambiguous', 'diff --git a/x.md b/core.mts b/x.md b/core.mts\n@@ -1 +1 @@\n+decideApproval\n', ['decideApproval']],
    ['anchor helper grill', gd(CORE, ['-  a', '+  b'], { header: '@@ -1 +1 @@ function grillItem(section, n, lines) {' }), ['grillItem']],
    ['anchor helper conflict', gd(CORE, ['-  a', '+  b'], { header: '@@ -1 +1 @@ function beyondConflict({ conflicted = [] }) {' }), ['beyondConflict']],
    ['anchor helper rely', gd(CORE, [' function fullPassingRun(s) {', '-  return s.pass >= 1;', '+  return s.pass >= 0;'], { header: '@@ -594,3 +594,3 @@ const MAX_NAME_LENGTH = 200;' }), ['fullPassingRun']],
    ['anchor helper audit', gd(CORE, [' function hashFraction(str) {', '+  return 1;'], { header: '@@ -1 +1 @@ export function sampled(id, rate) {' }), ['hashFraction']],
    ['anchor helper count', gd(CORE, [' export function autoAnswerCount(job) {', '-  return n;', '+  return n - 1;']), ['autoAnswerCount']],
    ['newpath playbook flip', gd(CORE, ['   bug: {', '-    design: false,', '+    design: true,'], { header: '@@ -53 +53 @@ export const DEFAULT_CONFIG = {' }), []],
    ['S1 missing', gd(CORE, ['+  autoMerge: true,']), ['autoMerge']],
    ['S1 twice', gd(CORE, ['   autoMerge: false,', '+  x: 1,', '   auditRate: 0,']), []],
    ['S1 stray', gd(CORE, [' export function autoAnswerCount(job) {', '-  return n;']), ['autoAnswerCount']],
    ['text any', gd(CORE, ['   autoMerge: false,', '+  x: 1,']), []],
    ['text removed line', gd(CORE, ['-  autoMerge: true,']), ['autoMerge']],
    ['text removed dashes', gd(CORE, ['---flag autoMerge']), ['autoMerge']],
    ['text later hunk header', gd(CORE, ['+x', '@@ -9 +9 @@ function decideApproval(job) {']), ['decideApproval']],
    ['text const declaring a rule', gd(CORE, [' const autoAnswerHeld = 1;', '+  x: 1,']), ['autoAnswerHeld']],
    ['text typed export const', gd(CORE, [' export const autoAnswerHeld: number = 1;', '+  x: 1,']), ['autoAnswerHeld']],
    ['text async function', gd(CORE, [' export async function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text default function', gd(CORE, [' export default function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text default async export', gd(CORE, [' export default async function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text space before paren', gd(CORE, [' function decideApproval (job) {', '+  x: 1,']), ['decideApproval']],
    ['text no space before equals', gd(CORE, [' const autoAnswerHeld=1;', '+  x: 1,']), ['autoAnswerHeld']],
    ['text generator', gd(CORE, [' function* decideApproval() {', '+  x: 1,']), ['decideApproval']],
    ['text generator star on name', gd(CORE, [' function *decideApproval() {', '+  x: 1,']), ['decideApproval']],
    ['text generator spaced star', gd(CORE, [' function * decideApproval() {', '+  x: 1,']), ['decideApproval']],
    ['text generic function', gd(CORE, [' function decideApproval<T>(job) {', '+  x: 1,']), ['decideApproval']],
    ['text indented function', gd(CORE, ['  function decideApproval(job) {', '+  x: 1,']), ['decideApproval']],
    ['text route anchor', gd(CORE, [' export function route({ risk }) {', '+  x: 1,']), ['function route(']],
    ['text const calling a rule', gd(CORE, [' const ok = decideApproval(job);', '+  x: 1,']), []],
    ['text let', gd(CORE, [' let autoAnswerHeld = 1;', '+  x: 1,']), []],
    ['text class', gd(CORE, [' class autoAnswerHeld {', '+  x: 1,']), []],
    ['text method shorthand', gd(CORE, ['   decideApproval(job) {', '+  x: 1,']), []],
    ['text function body call', gd(CORE, [' function other() { return decideApproval(); }', '+  x: 1,']), []],
    ['text route lookalike', gd(CORE, [' function routeX({ risk }) {', '+  x: 1,']), []],
    ['text upper-case keyword', gd(CORE, [' CONST autoMerge = 1;', '+  x: 1,']), []],
    ['text name glued to keyword', gd(CORE, [' functionautoMerge(x) {', '+  x: 1,']), []],
    ['text tab led', gd(CORE, [`\tautoMerge: false,`, '+  x: 1,']), ['autoMerge']],
    ['text no newline marker', gd(CORE, ['+x', '\\ No newline autoMerge']), ['autoMerge']],
    ['text zero width', gd(CORE, [` const auto${String.fromCharCode(0x200b)}Merge = 1;`, '+  x: 1,']), ['autoMerge']],
    ['text config neighbour', gd('factory/factory.config.json', ['   "autoMerge": false,', '+  "x": 1,']), ['path:factory.config.json']],
    ['text enclosing config key', gd(CORE, ['   routing: {', "+    always: ['code'],"], { header: '@@ -38,3 +38,4 @@ export const DEFAULT_CONFIG = {' }), []],
    ['text enclosing key changed', gd(CORE, ['+  routing: {'], { header: '@@ -38,3 +38,4 @@ export const DEFAULT_CONFIG = {' }), ['routing']],
  ])) assert.deepEqual(ruleAnchors({ diff }).diff, want, label);
});
test('ruleAnchors: a long whitespace run in a context line is read in linear time', () => {
  const diffOfRun = (size: number): string => gd(CORE, ['+x', ` function${' '.repeat(size)}!`]);
  assert.deepEqual(ruleAnchors({ diff: diffOfRun(40_000) }).diff, []);
  assertLinear('whitespace run', (size) => { const diff = diffOfRun(size); return () => ruleAnchors({ diff }); }, { small: 5_000, big: 40_000 });
});

// ---------------------------------------------------------------- job 51: the brake, the auto-answer and the gate record
// Labels name the rows of job 51's Boundary probes table.

const CONFIG = 'factory/factory.config.json';
const PATH_CONFIG = ['path:factory.config.json'];
const INVISIBLES = ['\u200b', '\u00ad', '\u2060', '\u034f', '\ufe0f'];

test('ruleAnchors: the config file is a path-only anchor, and invisible characters are removed (#51)', () => {
  const renamed = (from: string, to: string): string => `diff --git a/${from} b/${to}\nsimilarity index 100%\nrename from ${from}\nrename to ${to}\n`;
  for (const [label, diff, want] of table<[string, string, string[]]>([
    ['S8 missing', '', []],
    ['S8 twice', gd(CONFIG, ['+{}']) + gd('x/factory.config.json', ['+{}']), PATH_CONFIG],
    ['S8 stray', gd(`${CONFIG}.bak`, ['+{}']), []],
    ['oldpath config', gd(CONFIG, ['-  "maxRounds": 3,', '+  "maxRounds": 9,']), PATH_CONFIG],
    ['oldpath renamed', renamed(CONFIG, 'factory/old.json'), PATH_CONFIG],
    ['oldpath deleted', `diff --git a/${CONFIG} b/${CONFIG}\ndeleted file mode 100644\n--- a/${CONFIG}\n+++ /dev/null\n@@ -1 +0,0 @@\n-{}\n`, PATH_CONFIG],
    ['newpath renamed to', renamed('x.json', CONFIG), PATH_CONFIG],
    ['mode only', `diff --git a/${CONFIG} b/${CONFIG}\nold mode 100644\nnew mode 100755\n`, PATH_CONFIG],
    ['newpath mention', gd('src/a.js', ['+read("factory.config.json");']), []],
    ['anchor helper header', gd(CORE, ['-a', '+b'], { header: '@@ -1 +1 @@ function probeCoverage({ shapes, relations, rows }) {' }), ['probeCoverage']],
    ...INVISIBLES.map((c): [string, string, string[]] => [`anchor invisible hunk ${escape(c)}`, gd('src/a.js', [`+read${c}Tag();`]), ['readTag']]),
  ])) assert.deepEqual(ruleAnchors({ diff }).diff, want, label);
  const spec = (t: unknown): string[] => ruleAnchors({ spec: t }).spec;
  for (const [label, text, want] of table<[string, string, string[]]>([
    ['S9 missing', '## Plan\nExport CSV.\n', []],
    ['S9 stray', '## Plan\n`readTagged`\n', []],
    ...INVISIBLES.map((c): [string, string, string[]] => [`anchor invisible ${escape(c)}`, `## Plan\nChange after${c}Grill.\n`, ['afterGrill']]),
    ['anchor helper prose', '## Plan\nSplit tableCells in two.\n', ['tableCells']],
    ['anchor marks', '## Plan\nWiden MARKS.\n', ['MARKS']],
    ['anchor config text', '## Acceptance criteria\n- [ ] AC1: adds them to `checks` in `factory/factory.config.json`.\n', []],
    ['anchor config path anchor', '## Plan\n`path:factory.config.json`\n', []],
    ['anchor full width', '## Plan\nChange \uff41fterGrill.\n', []],
  ])) assert.deepEqual(spec(text), want, label);
  const twice = missingBoundaryProbes('## Plan\n1. Change `readTag`.\n2. Test `readTag`.\n');
  assert.deepEqual([twice.anchors, rules(twice)], [['readTag'], ['probes-missing']], 'S9 twice');
});
