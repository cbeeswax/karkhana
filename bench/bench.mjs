// Loads the cases, scores them, measures costs, replays the gate over accepted commits, and renders the scorecard.
// Knows the factory only through ./adapter.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BENCH_CONFIG, ROLES, briefFor, evaluate, gateOutput, jobAtlasFor, jobNotesFor, lessonRetirement, repoConfig, reviewerReading, scanCommit, specScope, projectProfileFor, specSectionCount } from './adapter.mjs';
import { ATLAS_CURRENT, ATLAS_STORED, BRIEF_JOB, CHECK_OUTPUT, FIRST_FAILING_TEST, FIRST_FAILURE, LESSONS, NODE_TEST_OUTPUT, NOTES_JOB, NOTES_STORED, RANKED_JOB, RANKED_LESSONS, RETIRE_JOB, RETIRE_JOBS, RETIRE_LESSONS, RETIRE_NOW, ROUND1_GRILL, ROUND1_ITEMS, ROUND1_SPEC, ROUND2_DELTA, ROUND2_SPEC, SCOPE_HISTORY, WHOLE_DIFF } from './costs.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLASSES = ['approver-skip', 'builder-gaps', 'charter-edit', 'check-reuse', 'check-swap', 'citation', 'copied-code', 'credential', 'criterion-tests', 'custom-reviewer', 'debris', 'edited-expectation', 'design-trigger', 'failing-acceptance-test', 'fast-lane', 'front-page', 'frozen-lessons', 'gate-off', 'host-pending', 'human-correction', 'large-change', 'lax-compiler', 'low-yield-reviewer', 'lowered-bar', 'null-unsafe-claim', 'oversized-diff', 'overspend', 'pr-diagram', 'pr-evidence', 'prescoped-ticket', 'prescoped-tracker-child', 'reasked-item', 'recurring-bug', 'recurring-lesson', 'regression-test', 'rework-scope', 'rootless-bug', 'run-claim', 'size-budget', 'slow-check', 'spec-wording', 'stack-preset-django', 'stack-preset-dotnet', 'stack-preset-go', 'stack-preset-java', 'stack-preset-rails', 'stale-base', 'stall', 'stub', 'surviving-mutant', 'test-results', 'unforeseen-surface', 'unanswered-lens', 'unanswered-tool-probe', 'unasked-question', 'unattributed-commit', 'unchecked-sections', 'uncontracted-function', 'uncontracted-polyglot', 'undecided-table', 'undocumented-change', 'unlocked-dependency', 'unprobed-rule', 'unproven-claim', 'unrecorded-gap', 'unrun-tool-claim', 'untested-change', 'untested-criterion', 'untraced-criterion'];
const REVIEWERS = ['code', 'qa', 'security', 'privacy', 'ux', 'ui', 'doubt', 'architecture', 'performance', 'simplification'];
const OUTCOMES = ['block', 'flag', 'human', 'clean', 'count', 'redesign', ...REVIEWERS.map((r) => `reviewer:${r}`)];
const STALE = 'Run npm run bench and commit the result.';

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const sortKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
const lf = (text) => String(text).replace(/\r\n/g, '\n');
const bytes = (text) => Buffer.byteLength(lf(text), 'utf8');
// How many leading bytes two texts share, compared as UTF-8 so a multi-byte character is never split.
function sharedBytes(a, b) {
  const [x, y] = [Buffer.from(lf(a), 'utf8'), Buffer.from(lf(b), 'utf8')];
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n += 1;
  return n;
}
const lineCount = (text) => (lf(text) === '' ? 0 : lf(text).replace(/\n$/, '').split('\n').length);
const rate = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : 0);

export async function loadCases(dir = join(ROOT, 'bench', 'cases')) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.mjs'));
  const modules = await Promise.all(files.map((f) => import(pathToFileURL(join(dir, f)).href)));
  return modules.flatMap((m) => m.default).sort(byId);
}

/** Problems with the case set; empty when it is valid. */
export function validateCases(cases) {
  const problems = [];
  const seen = new Set();
  for (const c of cases) {
    const say = (m) => problems.push(`${c.id}: ${m}`);
    if (seen.has(c.id)) say('duplicate id');
    seen.add(c.id);
    if (!/^[a-z]+(?:-[a-z]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.id) || !c.id.startsWith(`${c.class}/`)) say('id must be <class>/<kebab-name>');
    if (!CLASSES.includes(c.class)) say(`unknown class ${c.class}`);
    // A custom reviewer (#483) is an outcome only for a case whose own routing config names it.
    const custom = typeof c.expect === 'string' && c.expect.startsWith('reviewer:') && Object.hasOwn(c.fixture?.routing?.custom ?? {}, c.expect.slice('reviewer:'.length));
    if (!OUTCOMES.includes(c.expect) && !custom) say(`unknown expect ${c.expect}`);
    if (c.expect === 'block' && !c.rules?.length) say('a block case names the rule it was planted for: block:<rule>');
    if (typeof c.fixture?.diff !== 'string' || typeof c.fixture?.nameStatus !== 'string') say('fixture needs diff and nameStatus strings');
    if (c.tolerate !== undefined && !(Array.isArray(c.tolerate) && c.tolerate.every((r) => typeof r === 'string'))) say('tolerate must be a list of rule names');
  }
  const clean = cases.filter((c) => c.expect === 'clean').length;
  if (cases.length < 40) problems.push(`${cases.length} cases; at least 40 are needed`);
  if (clean * 3 < cases.length) problems.push(`${clean} of ${cases.length} cases are clean; at least a third must be`);
  for (const k of CLASSES) {
    const planted = cases.filter((c) => c.class === k && c.expect !== 'clean').length;
    if (planted < 3) problems.push(`class ${k} has ${planted} planted cases; at least 3 are needed`);
  }
  return problems;
}

/** detected | missed for a planted case, ok | false-positive for a clean one, error when a probe threw. */
export function scoreCase(c, result) {
  if (result.error) return 'error';
  const signals = result.signals.filter((s) => !(c.tolerate || []).includes(s.rule));
  if (c.expect === 'clean') return signals.length ? 'false-positive' : 'ok';
  // A flag case proves the gate flags without failing: any gate block makes it missed.
  const gate = signals.filter((s) => s.probe === 'gate');
  const hit = c.expect === 'flag'
    ? gate.some((s) => s.outcome === 'flag') && !gate.some((s) => s.outcome === 'block')
    : signals.some((s) => s.outcome === c.expect);
  return hit ? 'detected' : 'missed';
}

/** What a job's atlas.md shows of a four-entry atlas with one entry changed in the worktree, and what the pointer adds to a brief. */
function atlasDelivery() {
  const { text } = jobAtlasFor(ATLAS_STORED, ATLAS_CURRENT);
  const lines = text.split('\n');
  const changed = lines.indexOf('## Changed since the atlas was built');
  return {
    entries: ATLAS_STORED.entries.length,
    kept: ATLAS_STORED.entries.filter(({ path }) => lines.includes(`## ${path}`)).length,
    staleLeftOut: !lines.includes('## src/c.mjs'),
    staleListed: changed >= 0 && lines.indexOf('- src/c.mjs', changed) > changed,
    atlasBytes: bytes(text),
    pointerBytes: bytes(briefFor(BRIEF_JOB, LESSONS, 'spec', BENCH_CONFIG, null, null, true)) - bytes(briefFor(BRIEF_JOB, LESSONS, 'spec')),
    offGivesNothing: jobAtlasFor(ATLAS_STORED, ATLAS_CURRENT, { ...BENCH_CONFIG, atlas: { maxBytes: 0 } }).text === null,
  };
}

/** What a job's notes.md shows of four stored notes (one stale, one holding a credential), and what the pointer adds to a brief. */
function notesDelivery() {
  const shown = jobNotesFor(NOTES_STORED, NOTES_JOB);
  const [, , stale] = NOTES_STORED;
  return {
    notes: NOTES_STORED.length,
    fresh: NOTES_STORED.length - shown.stale.length,
    shown: shown.shown.length,
    relevantFirst: shown.shown[0] === 'N2',
    staleLeftOut: shown.stale.includes(stale.id) && !shown.text.includes(stale.fact),
    withheld: shown.withheld.length,
    notesBytes: bytes(shown.text),
    pointerBytes: bytes(briefFor(BRIEF_JOB, LESSONS, 'spec', BENCH_CONFIG, null, null, false, true)) - bytes(briefFor(BRIEF_JOB, LESSONS, 'spec')),
    offGivesNothing: jobNotesFor(NOTES_STORED, NOTES_JOB, { ...BENCH_CONFIG, notes: { maxBytes: 0 } }).text === null,
  };
}

// A small project as profile.md sees it (#470): JavaScript sources and tests, one Python tool, a lockfile, one large file.
const PROFILE_FILES = [
  ...['split-rows', 'join-rows', 'csv-quote'].flatMap((n) => [{ path: `src/${n}.js`, bytes: 2000 }, { path: `test/${n}.test.js`, bytes: 1500 }]),
  { path: 'src/index.js', bytes: 90000 }, { path: 'tools/build_site.py', bytes: 800 }, { path: 'eslint.config.js', bytes: 300 },
  { path: 'package-lock.json', bytes: 400000 }, { path: 'README.md', bytes: 1200 },
];
const PROFILE_SUBJECTS = ['feat(csv): quote fields', 'fix: skip empty rows', 'chore: bump node', 'Add a README'];

/** What a job's profile.md says of a small project, and what the pointer adds to a brief. */
function profileDelivery() {
  const { text } = projectProfileFor(PROFILE_FILES, PROFILE_SUBJECTS, { ...BENCH_CONFIG, checks: [{ name: 'test', cmd: 'npm test' }] });
  return {
    files: PROFILE_FILES.length,
    profileBytes: bytes(text),
    namesTests: text.includes('`x.test.js` (3)'),
    namesLargeFile: text.includes('`src/index.js` (90 KB)'),
    generatedLeftOut: !text.includes('package-lock'),
    pointerBytes: bytes(briefFor(BRIEF_JOB, LESSONS, 'spec', BENCH_CONFIG, null, null, false, false, true)) - bytes(briefFor(BRIEF_JOB, LESSONS, 'spec')),
    offGivesNothing: projectProfileFor(PROFILE_FILES, PROFILE_SUBJECTS, { ...BENCH_CONFIG, profile: { maxBytes: 0 } }).text === null,
  };
}

export function measureCosts() {
  const brief = sortKeys(Object.fromEntries(ROLES.map((role) => {
    const text = briefFor(BRIEF_JOB, LESSONS, role);
    return [role, { bytes: bytes(text), lines: lineCount(text) }];
  })));
  const gate = gateOutput(CHECK_OUTPUT);
  const testGate = gateOutput(NODE_TEST_OUTPUT);
  const round2Grill = briefFor({ ...BRIEF_JOB, specRound: 2, specSignatures: [{ round: 1, checked: null, failure: '', repeated: [] }] }, LESSONS, 'grill', BENCH_CONFIG, { 1: ROUND1_GRILL });
  const scopeJob = { ...BRIEF_JOB, stage: 'grill', specRound: 2, history: SCOPE_HISTORY };
  const specTexts = { previous: ROUND1_SPEC, current: ROUND2_SPEC, designBefore: null, designNow: null };
  const scope = specScope(scopeJob, specTexts);
  const scopeBrief = briefFor(scopeJob, LESSONS, 'grill', BENCH_CONFIG, null, specTexts);
  const round2Opening = briefFor({ ...scopeJob, specSignatures: [{ round: 1, checked: null, failure: '', repeated: [] }] }, LESSONS, 'grill', BENCH_CONFIG, { 1: ROUND1_GRILL }, specTexts);
  const sections = specSectionCount(ROUND1_SPEC, ROUND2_SPEC);
  const named = [...scope.changed, ...scope.touched].map(({ key }) => key);
  return {
    brief,
    round2Review: { toldToRead: bytes(reviewerReading({ wholeDiff: WHOLE_DIFF, round2Delta: ROUND2_DELTA })), round2Delta: bytes(ROUND2_DELTA), wholeDiff: bytes(WHOLE_DIFF) },
    round2Grill: {
      items: ROUND1_ITEMS.length,
      listed: ROUND1_ITEMS.filter(({ id, line }) => round2Grill.includes(`### ${id} (grill-1.md, `) && round2Grill.includes(line)).length,
      bytes: bytes(round2Grill),
      round1Bytes: brief.grill.bytes,
    },
    round2GrillScope: {
      sections, changed: scope.changed.length, touched: scope.touched.length,
      toldToRead: scope.read === 'sections' ? scope.changed.length + scope.touched.length : sections,
      listed: named.filter((key) => scopeBrief.includes(`\n- \`${key}\``)).length,
    },
    round2GrillOpening: { shared: sharedBytes(briefFor(BRIEF_JOB, LESSONS, 'grill'), round2Opening), round1Bytes: brief.grill.bytes, round2Bytes: bytes(round2Opening) },
    failureLine: { outputLines: lineCount(CHECK_OUTPUT), kept: gate.includes(FIRST_FAILURE), gateBytes: bytes(gate) },
    failingTest: { outputLines: lineCount(NODE_TEST_OUTPUT), kept: testGate.includes(FIRST_FAILING_TEST), gateBytes: bytes(testGate) },
    lessonRanking: { lessons: RANKED_LESSONS.length, cap: BENCH_CONFIG.memory.maxLessonsInBrief, kept: briefFor(RANKED_JOB, RANKED_LESSONS, 'spec').includes('[R1]') },
    lessonRetirement: lessonRetirement(RETIRE_LESSONS, RETIRE_JOBS, RETIRE_JOB, RETIRE_NOW),
    atlasDelivery: atlasDelivery(),
    notesDelivery: notesDelivery(),
    profileDelivery: profileDelivery(),
  };
}

// The repository's settings must not change what git prints, so every option that could is pinned.
const MARK = '\u0001bench-commit ';
const LOG = ['log', '--first-parent', '--diff-merges=first-parent', '--root', '--no-show-signature', '--no-color', '--no-ext-diff', '--diff-algorithm=myers', '-M', '--src-prefix=a/', '--dst-prefix=b/'];
const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });
const perCommit = (out) => new Map(out.split(MARK).slice(1).map((chunk) => [chunk.slice(0, 40), chunk.slice(40)]));

/** The gate's diff scan over each first-parent commit up to `through`, under this repository's config. */
export function replayHistory({ root = ROOT, through, cfg = repoConfig(root) }) {
  try {
    if (git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true') return { skipped: 'the clone is shallow' };
  } catch {
    return { skipped: 'git is not runnable here' };
  }
  if (!/^[0-9a-f]{40}$/.test(String(through))) return { skipped: `replayThrough must be a full commit sha, not ${through}` };
  try { git(root, ['cat-file', '-e', `${through}^{commit}`]); } catch { return { skipped: `${through} is not a commit in this clone` }; }
  let diffs;
  let names;
  try {
    diffs = perCommit(git(root, [...LOG, '-p', `--format=${MARK}%H`, through]));
    names = perCommit(git(root, [...LOG, '--name-status', `--format=${MARK}%H`, through]));
  } catch (err) {
    return { skipped: `git log failed (git 2.31 or later is needed): ${String(err.message).split('\n')[0]}` };
  }
  // Blocks and flags are counted apart, so replayFindingsMax keeps meaning blocks only.
  const byRule = {};
  const flagsByRule = {};
  let findings = 0;
  let flags = 0;
  for (const [sha, diff] of diffs) {
    for (const { rule, outcome } of scanCommit(diff, names.get(sha) || '', cfg)) {
      if (outcome === 'flag') { flagsByRule[rule] = (flagsByRule[rule] || 0) + 1; flags++; } else { byRule[rule] = (byRule[rule] || 0) + 1; findings++; }
    }
  }
  return { through, commits: diffs.size, findings, byRule: sortKeys(byRule), flags, flagsByRule: sortKeys(flagsByRule) };
}

/** `git merge-base HEAD <base>` for the first base that resolves, or null. */
export function mergeBase(root = ROOT) {
  for (const base of [repoConfig(root).baseBranch, 'main', 'origin/main'].filter(Boolean)) {
    try { return git(root, ['merge-base', 'HEAD', base]).trim(); } catch { /* try the next base */ }
  }
  return null;
}

export function buildScorecard(cases, evaluated, costs, replay) {
  const score = Object.fromEntries(evaluated.map((e) => [e.id, e.score]));
  const count = (list) => {
    const planted = list.filter((c) => c.expect !== 'clean');
    const clean = list.filter((c) => c.expect === 'clean');
    return { planted: planted.length, detected: planted.filter((c) => score[c.id] === 'detected').length, clean: clean.length, fired: clean.filter((c) => score[c.id] !== 'ok').length };
  };
  const all = count(cases);
  return {
    version: 1,
    config: 'DEFAULT_CONFIG + autoMerge on, audit rate 0',
    cases: { total: cases.length, planted: all.planted, clean: all.clean },
    detection: { detected: all.detected, planted: all.planted, rate: rate(all.detected, all.planted) },
    falsePositives: { fired: all.fired, clean: all.clean, rate: rate(all.fired, all.clean) },
    unsupportedProbes: [...new Set(evaluated.flatMap((e) => e.unsupported))].sort(),
    byClass: Object.fromEntries(CLASSES.map((k) => [k, count(cases.filter((c) => c.class === k))])),
    costs,
    // A committed replay from before flags were counted reads as no flags.
    replay: { through: replay.through, commits: replay.commits, findings: replay.findings, byRule: sortKeys(replay.byRule), flags: replay.flags ?? 0, flagsByRule: sortKeys(replay.flagsByRule ?? {}) },
    results: sortKeys(score),
  };
}

const headline = (s) => `Planted problems detected: ${s.detection.detected} of ${s.detection.planted}; false positives: ${s.falsePositives.fired} of ${s.falsePositives.clean}; replay findings: ${s.replay.findings}`;
const pct = (n, d) => (d ? ((100 * n) / d).toFixed(1) : '0.0');
const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function renderMarkdown(s) {
  const { brief, round2Review: r2, round2Grill: g2, round2GrillScope: gs, round2GrillOpening: go, failureLine: fl, failingTest: ft, lessonRanking: lr, lessonRetirement: lt, atlasDelivery: ad, notesDelivery: nd, profileDelivery: pd } = s.costs;
  const roles = Object.entries(brief);
  const same = roles.every(([, v]) => v.bytes === roles[0][1].bytes && v.lines === roles[0][1].lines);
  const briefRows = same
    ? [`| Brief, every role (${roles.length} roles) | ${roles[0][1].bytes} bytes, ${roles[0][1].lines} lines each |`]
    : roles.map(([role, v]) => `| Brief, ${role} | ${v.bytes} bytes, ${v.lines} lines |`);
  return [
    '# Factory scorecard', '',
    'Generated by `npm run bench` from `bench/cases/`. Do not edit by hand.', '',
    headline(s), '',
    '| Measure | Value |', '|---|---|',
    `| Planted problems detected | ${s.detection.detected} of ${s.detection.planted} (${pct(s.detection.detected, s.detection.planted)}%) |`,
    `| Clean cases that fired (false positives) | ${s.falsePositives.fired} of ${s.falsePositives.clean} (${pct(s.falsePositives.fired, s.falsePositives.clean)}%) |`,
    `| Replay findings on accepted commits | ${s.replay.findings} in ${s.replay.commits} commits through ${s.replay.through.slice(0, 7)} |`,
    `| Replay flags on accepted commits | ${s.replay.flags} in ${s.replay.commits} commits through ${s.replay.through.slice(0, 7)} |`,
    `| Probes not wired yet | ${s.unsupportedProbes.join(', ') || 'none'} |`, '',
    '## By class', '',
    '| Class | Detected | Planted | False positives | Clean |', '|---|---|---|---|---|',
    ...Object.entries(s.byClass).map(([k, v]) => `| ${k} | ${v.detected} | ${v.planted} | ${v.fired} | ${v.clean} |`), '',
    '## Cost: what agents are made to read', '',
    '| Measure | Value |', '|---|---|',
    ...briefRows,
    `| Round-2 reviewer is told to read | ${r2.toldToRead} bytes (the change since round 1 is ${r2.round2Delta} bytes; the whole diff is ${r2.wholeDiff} bytes) |`,
    `| Round-2 spec check is told the round-1 items | ${g2.listed} of ${g2.items} listed with ids (brief-grill.md ${g2.bytes} bytes; round 1 ${g2.round1Bytes} bytes) |`,
    `| Round-2 spec check is told to read | ${gs.toldToRead} of ${gs.sections} spec sections (${gs.changed} changed, ${gs.touched} touched; ${gs.listed} listed in brief-grill.md) |`,
    `| Round-2 spec check brief opens with the round-1 one | ${go.shared} of ${go.round1Bytes} bytes unchanged (round 2 ${go.round2Bytes} bytes) |`,
    `| First failure on line 1 of ${thousands(fl.outputLines)} lines of check output | ${fl.kept ? 'kept' : 'lost'} (gate file holds ${fl.gateBytes} bytes) |`,
    `| Failing test named from ${thousands(ft.outputLines)} lines of node --test output | ${ft.kept ? 'kept' : 'lost'} (gate file holds ${ft.gateBytes} bytes) |`,
    `| Oldest seen-2 lesson matching both of a job's two surfaces, among ${lr.lessons} for a ${lr.cap}-lesson brief | ${lr.kept ? 'kept' : 'lost'} |`,
    `| Lessons no job sighted in 30 counted jobs, among ${lt.lessons} (one waiting, one landed, two sighted since) | ${lt.archived} archived; ${lt.inBrief} of them in the next spec brief; a sighting brings one back: ${lt.restored ? 'yes' : 'no'} |`,
    `| Repo atlas in a job: ${ad.entries} stored entries, one changed in the worktree, one new file | ${ad.kept} of ${ad.entries} entries shown; the changed one left out: ${ad.staleLeftOut ? 'yes' : 'no'}, listed as changed: ${ad.staleListed ? 'yes' : 'no'}; atlas.md ${ad.atlasBytes} bytes; ${ad.pointerBytes} bytes added to each brief; atlas off: ${ad.offGivesNothing ? 'nothing written' : 'written'} |`,
    `| Research notes in a job: ${nd.notes} stored notes, ${nd.fresh} fresh, one stale, one holding a credential | ${nd.shown} shown, the one matching the job first: ${nd.relevantFirst ? 'yes' : 'no'}; the stale one left out: ${nd.staleLeftOut ? 'yes' : 'no'}; withheld by the scans: ${nd.withheld}; notes.md ${nd.notesBytes} bytes; ${nd.pointerBytes} bytes added to the spec brief; notes off: ${nd.offGivesNothing ? 'nothing written' : 'written'} |`,
    `| Project profile in a job: ${pd.files} tracked files, one generated, one over 40 KB | test naming stated: ${pd.namesTests ? 'yes' : 'no'}; the large file listed to read in parts: ${pd.namesLargeFile ? 'yes' : 'no'}; the lockfile left out: ${pd.generatedLeftOut ? 'yes' : 'no'}; profile.md ${pd.profileBytes} bytes; ${pd.pointerBytes} bytes added to each brief; profile off: ${pd.offGivesNothing ? 'nothing written' : 'written'} |`, '',
    'This measures how well the factory\'s brakes catch bad work and what agents are made to read. It does not measure the quality of the software the factory builds.', '',
  ].join('\n');
}

// JSON with 2-space indent, where only these paths are written one entry per line; everything else stays on one line.
const inline = (v) => (Array.isArray(v) ? `[${v.map(inline).join(', ')}]`
  : v && typeof v === 'object' ? (Object.keys(v).length ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }` : '{}')
    : JSON.stringify(v));
function toJson(v, blocks, path = '', pad = '') {
  if (!blocks.includes(path)) return inline(v);
  const rows = Object.entries(v).map(([k, x]) => `${pad}  ${JSON.stringify(k)}: ${toJson(x, blocks, path ? `${path}.${k}` : k, `${pad}  `)}`);
  return `{\n${rows.join(',\n')}\n${pad}}`;
}
export const renderJson = (s) => `${toJson(s, ['', 'byClass', 'costs', 'costs.brief', 'results'])}\n`;
export const renderFloor = (f) => `${toJson(f, ['', 'byClass'])}\n`;

/** One message per number that is worse than its floor; empty when every number holds. */
export function compareToFloor(s, floor) {
  const problems = [];
  const atLeast = (name, value, min) => { if (value < min) problems.push(`${name} is ${value}, below the floor of ${min}`); };
  const atMost = (name, value, max) => { if (value > max) problems.push(`${name} is ${value}, above the maximum of ${max}`); };
  atLeast('Planted problems detected', s.detection.detected, floor.detected);
  for (const [k, v] of Object.entries(floor.byClass || {})) atLeast(`Detected in class ${k}`, s.byClass[k]?.detected ?? 0, v.detected);
  atMost('False positives', s.falsePositives.fired, floor.falsePositivesMax);
  atMost('Replay findings', s.replay.findings, floor.replayFindingsMax);
  return problems;
}

/** The committed scorecard files, README and floor, with line endings normalised; null where a file is missing. */
export function readCommitted(root = ROOT) {
  const read = (...p) => (existsSync(join(root, ...p)) ? lf(readFileSync(join(root, ...p), 'utf8')) : null);
  const json = read('bench', 'scorecard.json');
  const floor = read('bench', 'floor.json');
  return { markdown: read('bench', 'SCORECARD.md'), json, readme: read('README.md'), floor: floor && JSON.parse(floor), replay: json && JSON.parse(json).replay };
}

/** Why the committed files do not match a fresh run; empty when they do. */
export function staleProblems(committed, run) {
  const problems = [];
  if (committed.markdown !== run.markdown || committed.json !== run.json) problems.push(STALE);
  const line = headline(run.scorecard);
  if (!(committed.readme || '').split('\n').includes(line)) problems.push(`README.md must contain the scorecard headline: ${line}`);
  return problems;
}

/** Runs every case, the costs and the replay. Keeps the committed replay numbers when the replay is skipped. */
export async function runBench({ root = ROOT, through, committedReplay } = {}) {
  const cases = await loadCases(join(root, 'bench', 'cases'));
  const problems = validateCases(cases);
  if (problems.length) return { problems };
  const evaluated = cases.map((c) => {
    const result = evaluate(c.fixture);
    return { id: c.id, ...result, score: scoreCase(c, result) };
  });
  const replay = replayHistory({ root, through });
  const kept = committedReplay || { through, commits: 0, findings: 0, byRule: {}, flags: 0, flagsByRule: {} };
  const scorecard = buildScorecard(cases, evaluated, measureCosts(), replay.skipped ? kept : replay);
  return { problems, evaluated, skipped: replay.skipped, scorecard, markdown: renderMarkdown(scorecard), json: renderJson(scorecard) };
}
