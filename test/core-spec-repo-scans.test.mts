// Tests that read the factory's own files rather than one spec module: the L30 regex lint of core.mts and job.mts, the research notes texts, job.mts's sloppyWork, the sink scans, the dashboard's sloppyTrend and jobFromHash, and the CI templates (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { assertLinear } from './hostile-inputs.mts';
import {
  DASHBOARD,
  bodySinkProblems,
  coreSource,
  counts,
  inputsSection,
  interfaceSinkProblems,
  loadPageFunction,
  regexLiterals,
} from './core-shared.mts';
import { first, nth, table } from './core-spec-fixtures.mts';

// The two shapes of lesson L30, copied from issue #219: an optional atom or group between two whitespace runs (job
// 90's `function\s*\*?\s*`), and a quantified group whose body ends in a quantifier (`(a+)+`).
const L30_SHAPES = [
  ['spaced-optional', /\\s[*+](?:\(\?:[^()]*\)|\\?.)\?\\s[*+]/],
  ['nested-quantifier', /[*+}]\)[*+{]/],
] as const;
const riskyShapes = (source: string): string[] => L30_SHAPES.filter(([, shape]) => shape.test(source)).map(([name]) => name);
// A literal as written, with its flags in one order, so an allowlist entry matches it however the flags were typed.
const literalKey = ({ source, flags }: { source: string; flags: string }): string => `/${source}/${[...flags].sort().join('')}`;

/** A file the L30 lint reads. */
interface LintFile { path: string; text: string }
/** An L30 allowlist entry; a test hands it a missing reason or a hostile input that is not a function on purpose. */
interface AllowEntry { re: RegExp; reason: unknown; hostile: unknown }

/**
 * The L30 problems in `files` ({ path, text }) against `allowlist` ({ re, reason, hostile }): a literal with a risky
 * shape that no entry holds, then each entry without a reason and a hostile-input maker, matching no literal, or
 * matching a literal with no risky shape. A file the scanner cannot read is one problem, and its literals are skipped.
 */
function regexLintProblems(files: readonly LintFile[], allowlist: readonly AllowEntry[]): string[] {
  const problems: string[] = [];
  const allowed = new Set(allowlist.map((entry) => literalKey(entry.re)));
  const found = new Set<string>();
  for (const { path, text } of files) {
    let literals;
    try {
      literals = regexLiterals(text);
    } catch (e) {
      problems.push(`${path}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    for (const literal of literals) {
      const key = literalKey(literal);
      found.add(key);
      const shapes = riskyShapes(literal.source);
      if (shapes.length > 0 && !allowed.has(key)) {
        problems.push(`${path}:${literal.line}: ${key} has ${shapes.join(' and ')}; fix the regex or add an allowlist entry with a reason and a hostile input`);
      }
    }
  }
  for (const { re, reason, hostile } of allowlist) {
    const key = literalKey(re);
    if (typeof reason !== 'string' || reason.trim() === '' || typeof hostile !== 'function') problems.push(`allowlist entry needs a reason and a hostile input: ${key}`);
    else if (!found.has(key)) problems.push(`stale allowlist entry: ${key}`);
    else if (riskyShapes(re.source).length === 0) problems.push(`allowlist entry matches no shape: ${key}`);
  }
  return problems;
}

// The literals the shapes flag that are known to be linear: each says why, and each is timed on the input it names.
const L30_ALLOWLIST = [
  {
    re: /^(\.\/)?([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)(?::(\d{1,9})(?:-(\d{1,9}))?)?$/,
    reason: 'CITATION: a path segment cannot hold a slash and each repeat of the segment group starts with one, so the two repeats never match the same text.',
    hostile: (size: number) => `${'a/'.repeat(size / 2)}!`,
  },
  {
    re: /(?<![\p{L}\p{N}_])[A-Z]{1,3}\d+(?:\.\d+)*[a-z]?(?![\p{L}\p{N}_])/gu,
    reason: 'ID_SHAPE: each repeat of the group starts with a dot, which the digits before it cannot match.',
    hostile: (size: number) => `A1${'.1'.repeat(size / 2)}_`,
  },
  {
    re: /^(?:\|\s*:?-+:?\s*){3}\|?\s*$/,
    reason: 'TABLE_SEPARATOR: the outer repeat is bounded at three, so backtracking into it is bounded too.',
    hostile: (size: number) => `${'|-'.repeat(size / 2)}x`,
  },
  {
    re: /^(?:(?:export|async)\s+)*(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)\()/,
    reason: 'CALL_FORM: each name repeat ends with a dot, which a name cannot hold, and each keyword repeat needs white space between keywords.',
    hostile: (size: number) => `${'a.'.repeat(size / 2)}!`,
  },
  {
    re: /^[a-z0-9]+(?:[-._/][a-z0-9]+)*$/,
    reason: 'NOTE_TOPIC: each repeat of the group starts with a separator, which the word characters before it cannot match.',
    hostile: (size: number) => `${'a-'.repeat(size / 2)}-`,
  },
  {
    re: /(?<=[A-Za-z0-9._%+-])@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/,
    reason: 'personalData email-address: each repeat of the label group starts with a dot, which a label cannot match.',
    hostile: (size: number) => `a@${'a.1'.repeat(size / 3)}`,
  },
];

test('riskyShapes flags the two L30 shapes and nothing else listed', () => {
  const cases: [RegExp, string[]][] = [
    [/function\s*\*?\s*/, ['spaced-optional']],
    [/\s*x?\s*/, ['spaced-optional']],
    [/\s+(?:a)?\s+/, ['spaced-optional']],
    [/\s*(?:,\s*x)?\s*/, ['spaced-optional']],
    [/(a+)+/, ['nested-quantifier']],
    [/(\s*)*x/, ['nested-quantifier']],
    [/(?:a+){3}/, ['nested-quantifier']],
    [/(a{2})+/, ['nested-quantifier']],
    [/function\s*(?:\*\s*)?\w/, []],
    [/^<{7}(?: |$)/, []],
    [/(a|a)*$/, []],
    [/(a+)?/, []],
    [/\s+(?:a(b)c)?\s*/, []],
  ];
  for (const [re, expected] of cases) assert.deepEqual(riskyShapes(re.source), expected, re.source);
});

test('regexLintProblems reports flagged literals, and allowlist entries that are unexplained, stale or unflagged', () => {
  const risky = /function\s*\*?\s*/;
  const file = { path: 'x.mjs', text: `const r = /${risky.source}/;` };
  const entry = { re: risky, reason: 'a reason', hostile: (size: number) => 'a'.repeat(size) };
  const [flagged, ...rest] = regexLintProblems([file], []);
  assert.ok(flagged !== undefined);
  assert.deepEqual(rest, []);
  for (const part of ['x.mjs:1:', `/${risky.source}/`, 'spaced-optional', 'fix the regex or add an allowlist entry with a reason and a hostile input']) {
    assert.ok(flagged.includes(part), `${flagged} holds ${part}`);
  }
  assert.deepEqual(regexLintProblems([file], [entry]), []);
  assert.deepEqual(regexLintProblems([{ path: 'x.mjs', text: '' }], [entry]), [`stale allowlist entry: /${risky.source}/`]);
  assert.deepEqual(regexLintProblems([{ path: 'y.mjs', text: 'const s = /abc/;' }], []), []);
  assert.deepEqual(regexLintProblems([{ path: 'y.mjs', text: 'const s = /abc/;' }], [{ ...entry, re: /abc/ }]), ['allowlist entry matches no shape: /abc/']);
  for (const unexplained of [{ ...entry, reason: '  ' }, { ...entry, reason: undefined }, { ...entry, hostile: 'a' }]) {
    assert.deepEqual(regexLintProblems([{ path: 'x.mjs', text: '' }], [unexplained]), [`allowlist entry needs a reason and a hostile input: /${risky.source}/`]);
  }
  const broken = { path: 'bad.mjs', text: 'const e = /abc\n' };
  const stale = { ...entry, re: /(b+)+/ };
  assert.deepEqual(regexLintProblems([broken, file], [stale]), ['bad.mjs: unterminated regex literal on line 1', flagged, 'stale allowlist entry: /(b+)+/']);
});

// The job program: factory/cli/job.mts and the files of factory/cli/job/ it is split into (#582).
const jobSource = (): string => ['job.mts', ...readdirSync(new URL('../factory/cli/job/', import.meta.url)).filter((n) => n.endsWith('.mts')).sort().map((n) => `job/${n}`)].map((n) => readFileSync(new URL(`../factory/cli/${n}`, import.meta.url), 'utf8')).join('\n');

// Lesson L30: no regex literal in the two files may have either shape of L30_SHAPES unless L30_ALLOWLIST holds it,
// and every allowlisted literal is timed on its hostile input. This is a lint, not a proof. Known gaps: regexes built
// with `new RegExp(...)` (14 in core.mts), a `?` as the outer quantifier (`(a+)?`), alternation such as `(a|a)*`,
// brackets inside the first shape's optional group, and every file other than these two.
test('regex literals in core.mts and job.mjs avoid two backtracking shapes (lesson L30)', () => {
  const coverage = {
    'factory/lib/core.mts': { floor: 350, mustFind: [/^<{7}(?: |$)/, /^(?:(?:export|async)\s+)*(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)\()/, /^[A-Za-z0-9]{1,10}$/] },
    // 13 since note's --fresh-days pattern moved into factory/lib/core/commands/context.mts, which the core scan reads (#588).
    'factory/cli/job': { floor: 13, mustFind: [/^\d{6} [0-9a-f]{40,64} 0\t(.+)$/s, /^[A-Za-z0-9._-]+$/] },
    'factory/cli/job': { floor: 12, mustFind: [/^\d{6} [0-9a-f]{40,64} 0\t(.+)$/s, /^[A-Za-z0-9._-]+$/] },
  };
  const files = Object.entries(coverage).map(([path, { floor, mustFind }]) => ({ path, floor, mustFind, text: path === 'factory/lib/core.mts' ? coreSource() : jobSource() }));
  for (const { path, text, floor, mustFind } of files) {
    const literals = regexLiterals(text);
    for (const l of literals) assert.doesNotThrow(() => new RegExp(l.source, l.flags), `${path}:${l.line}: /${l.source}/${l.flags}`);
    assert.ok(literals.length >= floor, `${path}: found ${literals.length} regex literals, expected at least ${floor}`);
    const keys = new Set(literals.map(literalKey));
    for (const re of mustFind) assert.ok(keys.has(literalKey(re)), `${path}: did not find ${literalKey(re)}`);
  }
  assert.deepEqual(regexLintProblems(files, L30_ALLOWLIST), []);
  for (const { re, hostile } of L30_ALLOWLIST) {
    const timed = new RegExp(re.source, re.flags.replace(/[gy]/g, ''));
    assertLinear(`L30 allowlist ${literalKey(re)}`, (size) => { const input = hostile(size); return () => timed.test(input); });
  }
});

// Research notes readers and recorders (#324): the Inputs bullet and the paragraph on recording a note.
const NOTES_BULLET = '- `<job dir>/notes.md`, when present: research notes, facts earlier jobs found outside this repository, each with its source, the day it was last verified and the day until which it stays fresh. Before you research how a library, tool, platform or standard behaves, read it: use a note shown there instead of researching its fact again, and cite its id where you rely on it. A note listed under "Stale, not shown" is past its day: check its source before you rely on it. When it is absent (no fresh note could be shown, `notes.maxBytes` is 0, the secrets scan or the personal-data check stopped it, or the store could not be read), research as before.';
const NOTES_RECORD = 'Optionally, after you research a fact outside this repository that took real effort and that another job is likely to need (how a library, tool, platform or standard behaves), record it as a research note. First run `node factory/bin/job.mjs note show <topic>`: if it shows a fresh note on that topic, the fact is already recorded; if it shows only stale ones, check the source again and run `node factory/bin/job.mjs note verify <id>` when the fact still holds, or `node factory/bin/job.mjs note update <id> --fact "<fact>" --source "<source>"` when it changed; if it finds none, run `node factory/bin/job.mjs note add --topic <topic> --fact "<one fact>" --source "<source>" --job <job id>`. The topic is 3 to 80 lower-case letters and digits in words joined by `-`, `.`, `_` or `/`; the fact is 20 to 1000 characters; the source is 3 to 500 characters: an http or https URL, a command, or a path inside the repository. The command refuses a field outside those bounds, a fact or source holding a control character (line breaks in a fact are read as spaces), a source that is another kind of URL, not a valid URL, or an absolute path, a second fresh note on one topic, and text holding a likely secret, an email address, a home-folder path or a URL with a user name or password; it names the field and the rule, never your text. A fact or source that starts with `--` must be given as `--fact=...` or `--source=...`. Recording is never required: if it refuses twice, skip it, because a skipped note costs nothing and the job does not wait for it.';

test('research notes delivery: design, spec, spec check and builder read notes.md and may record a note (#324 AC26, AC27)', () => {
  const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const name of ['design', 'spec', 'grill', 'builder']) {
    const file = `.claude/agents/factory-${name}.md`;
    const text = read(file);
    const inputs = inputsSection(text, file).split('\n');
    const at = inputs.indexOf(NOTES_BULLET);
    assert.ok(at > 0, `${file}: the notes.md bullet`);
    assert.ok(nth(inputs, at - 1).startsWith('- `<job dir>/atlas.md`'), `${file}: directly after the atlas.md bullet`);
    assert.equal(text.split(NOTES_BULLET).length, 2, `${file}: the bullet once`);
    assert.equal(text.split(NOTES_RECORD).length, 2, `${file}: the paragraph once`);
    const lines = text.split(/\r?\n/);
    if (name === 'builder') {
      const step = lines.indexOf(`8. ${NOTES_RECORD}`);
      assert.ok(step > 0, `${file}: step 8`);
      assert.ok(nth(lines, step - 1).startsWith('7. Optionally, record what you learned about'), `${file}: directly after step 7`);
    } else {
      const at = lines.indexOf(NOTES_RECORD);
      const skills = lines.indexOf('## Skills');
      const next = lines.findIndex((l, i) => i > skills && l.startsWith('## '));
      assert.ok(skills < at && at < next, `${file}: in ## Skills`);
      assert.equal(lines[at - 1], '', `${file}: a blank line before`);
      assert.notEqual(lines[at - 2], '', `${file}: after the section's last line`);
      assert.deepEqual([lines[at + 1], next], ['', at + 2], `${file}: one blank line, then the next heading`);
    }
  }
  const agents = new URL('../.claude/agents/', import.meta.url);
  const others = readdirSync(agents).filter((f) => /^factory-.*\.md$/.test(f) && !['factory-design.md', 'factory-spec.md', 'factory-grill.md', 'factory-builder.md'].includes(f));
  assert.ok(others.length > 0);
  for (const file of others) assert.ok(!readFileSync(new URL(file, agents), 'utf8').includes('notes.md'), file);
});

test('job.mjs touches sloppyWork only in create, recordSloppy and refuseSloppy, so nothing from it is posted (AC16)', () => {
  const lines = jobSource().split(/\r?\n/);
  const body = (name: string): [number, number] => {
    const start = lines.findIndex((l) => l.startsWith(`function ${name}(`) || l.startsWith(`export function ${name}(`));
    assert.ok(start >= 0, name);
    return [start, start + lines.slice(start).findIndex((l) => l === '}')];
  };
  const inside = [body('recordSloppy'), body('refuseSloppy')];
  const holding = lines.map((l, i) => [l, i] as const).filter(([l]) => l.includes('sloppyWork'));
  for (const [line, i] of holding) {
    assert.ok(inside.some(([a, b]) => i > a && i < b), `line ${i + 1}: ${line.trim()}`);
  }
  // The job create starts is made by decideNewJob in the core (#588), with no sloppy work, and is only saved from there.
  const made = readFileSync(new URL('../factory/lib/core/commands/create.mts', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('sloppyWork'));
  assert.equal(made.length, 1);
  assert.ok(first(made).includes('reviewSignatures: [], sloppyWork: [], usage: []'), first(made));
});

test('the body-sink scan reads each fixture source as the spec says (#218 AC11)', () => {
  const none = (sinks: number): { sinks: number; problems: string[] } => ({ sinks, problems: [] });
  const one = (sinks: number, why: string): { sinks: number; problems: string[] } => ({ sinks, problems: [`line 1: ${why}`] });
  const notDirect = (flag: string): string => `${flag} is not followed by a direct hostText( call`;
  const notInput = 'the input of --body-file - is not a direct hostText( call';
  const fixtures: [string, string, { sinks: number; problems: string[] }][] = [
    ['F1', "ghTry(['issue', 'comment', '7', '--body', hostText(job, `a, ${b}`)]);", none(1)],
    ['F2', "gh(['pr', 'create', '--body-file', '-'], { input: hostText(job, prBody(job)) }).split('x').pop();", none(1)],
    ['F3', "ghTry(['issue', 'edit', '7', '--remove-label', 'x']);", none(0)],
    ['F4', "ghTry(['issue', 'create', '--body-file', '-'], { input: body });", one(1, notInput)],
    ['F5', "ghTry(['issue', 'create', '--body-file', '-'], { input });", one(1, notInput)],
    ['F6', "ghTry(['issue', 'comment', '7', '-b', x]);", one(1, notDirect('-b'))],
    ['F7', "ghTry(['issue', 'comment', '7', '--body', hostText(job, x) + tail]);", one(1, notDirect('--body'))],
    ['F8', "ghTry(['issue', 'comment', '7', '--body']);", one(1, notDirect('--body'))],
    ['F9', "ghTry(['issue', 'create', '-F', 'file.md'], {});", one(1, "-F is not followed by '-'")],
    ['F10', "ghTry(['issue', 'comment', '7', '--body=x']);", one(1, '--body= carries its text in the flag itself')],
    ['F11', "ghTry(['issue', 'comment', '7', '-bx']);", one(1, '-b carries its text in the flag itself')],
    ['F12', "ghTry(['issue', 'close', '7', '-c', x]);", one(1, notDirect('-c'))],
    ['F13', 'gh(args);', one(0, 'the first argument is not an array literal')],
    ['F14', ["ghTry(['issue', 'comment',", "'--body', hostText(job, x)]);"].join(String.fromCharCode(10)), one(0, 'the call does not close on the line it opens')],
    ['F15', "ghTry(['issue', ...rest]);", one(0, 'a spread element hides the call\'s flags')],
    ['F16', "ghTry(['api', 'repos/o/r/issues/7/comments', '-f', 'body=x']);", one(0, 'a gh api call can post text; use a subcommand')],
    ['F17', "execFileSync('gh', ['issue', 'comment', '7', '--body', x]);", one(0, 'gh is run through execFileSync')],
    ['F18', "import { gh as post } from '../lib/env.mts';", one(0, 'gh is imported under another name')],
    ['F19', 'x.gh(args); myghTry(args);', none(0)],
    ['F20', "ghTry(['issue', 'comment', '7', '--comment', hostText(null, x)]); ghTry(['issue', 'comment', '7', '--body', y]);", one(2, notDirect('--body'))],
    ['F21', '', none(0)],
    ['F22', "ghTry(['issue', 'comment', '7', '--body', hostText(job, `a${'}'}b`)]);", none(1)],
    ['F23', "ghTry(['issue', 'comment', '7', '--body', hostText(job, `x${`y${z}`}`)]);", none(1)],
    ['F24', "ghTry(['issue', 'comment', '7', `--body`, x]);", one(1, notDirect('--body'))],
    ['F25', "gh(['pr', 'edit', '7', '--body-file', '-'], { timeout: 5, input: hostText(job, b) });", none(1)],
    // Probes beyond the spec's table: no options argument at all, and a space between hostText and its bracket.
    ['P1', "ghTry(['issue', 'create', '--body-file', '-']);", one(1, notInput)],
    ['P2', "ghTry(['issue', 'comment', '7', '--body', hostText (job, x)]);", one(1, notDirect('--body'))],
  ];
  for (const [name, source, expected] of fixtures) assert.deepEqual(bodySinkProblems(source), expected, name);
});
const loadSloppyTrend = () => {
  const lines = DASHBOARD().split(/\r?\n/);
  const start = lines.findIndex((l) => l === 'function sloppyTrend(byMonth) {');
  assert.ok(start >= 0, 'sloppyTrend is declared at the top level');
  const end = start + lines.slice(start).findIndex((l) => l === '}');
  return new Function(`'use strict';\n${lines.slice(start, end + 1).join('\n')}\nreturn sloppyTrend;`)();
};

test('sloppyTrend: the last six months per stage, a dash where a month has no visits, never throwing (#242 AC19)', () => {
  const sloppyTrend = loadSloppyTrend();
  const dash = String.fromCharCode(0x2013);
  const month = (name: string, spec: unknown = counts(), build: unknown = counts(), grill: unknown = counts(), review: unknown = counts(), jobs: number = 1) => ({ month: name, jobs, byStage: { spec, build, grill, review }, byKind: {} });
  const oct = month('2026-10', counts(1, 4, 0.25));
  const nov = month('2026-11', counts(), counts(), counts(), counts(), 0);
  const dec = month('2026-12', counts(0, 2, 0), counts(1, 3, 1 / 3), counts(0, 1, 0), counts(2, 1, 2));
  assert.equal(sloppyTrend({ months: [oct, nov, dec] }),
    `2026-10 to 2026-12: spec 25% ${dash} 0% · build ${dash} ${dash} 33% · spec check ${dash} ${dash} 0% · review ${dash} ${dash} 200%`);
  assert.equal(sloppyTrend({ months: [dec] }), '2026-12: spec 0% · build 33% · spec check 0% · review 200%');
  const quiet = (i: number) => month(`2026-0${i + 1}`, counts(0, 1, 0));
  const eight = Array.from({ length: 8 }, (_, i) => (i === 0 ? month('2026-01', counts(1, 1, 1)) : quiet(i)));
  assert.equal(sloppyTrend({ months: eight }), '');
  const seven = Array.from({ length: 7 }, (_, i) => (i === 6 ? month('2026-07', counts(1, 1, 1)) : quiet(i)));
  assert.ok(sloppyTrend({ months: seven }).startsWith('2026-02 to 2026-07: '), sloppyTrend({ months: seven }));
  for (const byMonth of [undefined, null, 7, { months: 'x' }, { months: [] }]) assert.equal(sloppyTrend(byMonth), '', JSON.stringify(byMonth));
  assert.equal(sloppyTrend({ get months() { throw new Error('x'); } }), '', 'a throwing read gives an empty stat, not a broken refresh');
  assert.equal(sloppyTrend({ months: [7, { month: '2026-12', jobs: 1, byStage: { spec: counts(1, 1, 1) } }] }), '');
  assert.equal(sloppyTrend({ months: [{ month: '2026-11', jobs: 1, byStage: null }] }), '');
  assert.equal(sloppyTrend({ months: [
    { month: '2026-11', jobs: 1, byStage: { spec: counts(1, 1, 1), build: counts(0, 1, 0) } },
    { month: '2026-12', jobs: 1, byStage: null },
    null,
    { month: 7, byStage: { spec: { visits: 2, occurrences: 1, rate: NaN } } },
  ] }), `2026-11 to ${dash}: spec 100% ${dash} ${dash} ${dash} · build 0% ${dash} ${dash} ${dash}`);
  assert.equal(sloppyTrend({ months: [{ month: '2026-12', byStage: { spec: { visits: '2', occurrences: 1, rate: 0.5 }, build: null } }] }), `2026-12: spec ${dash} · build ${dash}`);
  assert.equal(sloppyTrend({ months: [{ month: '2026-11', byStage: { spec: counts(0, 1, 0) } }, { month: '2026-12', byStage: { build: counts(1, 1, 1) } }] }), '');
  for (const rate of [Infinity, '0.5']) {
    assert.equal(sloppyTrend({ months: [month('2026-11', counts(1, 1, 1)), month('2026-12', { visits: 1, occurrences: 1, rate })] }).split(' · ')[0], `2026-11 to 2026-12: spec 100% ${dash}`, String(rate));
  }
  assert.match(DASHBOARD(), /^function sloppyTrend\(byMonth\) \{\r?$/m);
});

test('jobFromHash: the job id a #job= fragment names, or null, never throwing (#106 AC13)', () => {
  const jobFromHash = loadPageFunction('function jobFromHash(hash) {', 'jobFromHash');
  assert.equal(jobFromHash('#job=12-x'), '12-x');
  assert.equal(jobFromHash('#job=a%20b'), 'a b');
  for (const hash of ['#job=%E0%A4%A', '#job=', '#jobs=1', 'job=1', '', null, [null], 7, undefined, ['#job=1']]) assert.equal(jobFromHash(hash), null, String(hash));
});

test('the interface body scan reads each fixture source as the spec says (#129 AC15)', () => {
  const clean = { sinks: 1, problems: [] };
  const one = (why: string): { sinks: number; problems: string[] } => ({ sinks: 1, problems: [`line 1: ${why}`] });
  const notDirect = (call: string): { sinks: number; problems: string[] } => one(`the body of ${call} is not a direct hostText( call`);
  const hidden = (call: string): { sinks: number; problems: string[] } => one(`the body of ${call} is hidden by a spread or computed part`);
  const fixtures: [string, string, { sinks: number; problems: string[] }][] = [
    ['I1', 'tracker.comment(job.issue, hostText(job, `a`));', clean],
    ['I2', 'codeHost.openPull({ head: b, base: c, title: t, body: hostText(job, prBody(job)) });', clean],
    ['I3', 'const m = attempt(() => codeHost.merge(n, { method: x, head: p, body: hostText(job, body) }));', clean],
    ['I4', 'tracker.comment(job.issue, body);', notDirect('tracker.comment')],
    ['I5', 'tracker.create({ title: t, labels: l, body: hostText(job, b) + x });', notDirect('tracker.create')],
    ['I6', 'tracker.edit(issue, { title: t });', notDirect('tracker.edit')],
    ['I7', 'codeHost.updatePull(n, opts);', notDirect('codeHost.updatePull')],
    ['I8', 'tracker.comment(job.issue,', one('the call does not close on the line it opens')],
    ['I9', 'tracker.addLabel(job.issue, x); other.comment(y); x.tracker.comment(z);', { sinks: 0, problems: [] }],
    ['I10', 'codeHost.merge(n, { method: x, head: p, body: hostText(job, b), body: y });', notDirect('codeHost.merge')],
    ['I11', 'codeHost.merge(n, { body: hostText(job, b), ...opts });', hidden('codeHost.merge')],
    ['I12', 'tracker.reopen(id, x);', notDirect('tracker.reopen')],
    ['I13', 'tracker.reopen(id, hostText(job, x));', clean],
    ['I14', 'tracker.create({ title: t, labels: l, body });', hidden('tracker.create')],
    ['I15', 'tracker.edit(issue, { title: t, body: hostText(null, b), });', clean],
    ['I16', 'tracker.create({ title: t, labels: labels, body: hostText(null, b) });', clean],
  ];
  for (const [name, source, expected] of fixtures) assert.deepEqual(interfaceSinkProblems(source), expected, name);
});

test('ci: each CI template runs one service pass as a fixed instance, one at a time, and GitHub never loops on its own comments (#138)', () => {
  const read = (name: string): string => readFileSync(new URL(`../factory/ci/${name}`, import.meta.url), 'utf8');
  for (const [name, instance, serial] of table<[string, string, string]>([['github-actions.yml', 'ci-github', 'concurrency:'], ['gitlab-ci.yml', 'ci-gitlab', 'resource_group: factory'], ['azure-pipelines.yml', 'ci-azure', 'exclusive lock']])) {
    const text = read(name);
    assert.ok(text.includes('node factory/bin/serve.mjs --once'), name);
    assert.ok(text.includes(`FACTORY_INSTANCE: ${instance}`), name);
    assert.ok(text.includes(serial), name);
    assert.ok(text.includes('team.share on'), name);
    assert.ok(!text.includes('\r'), `${name} keeps LF line ends`);
  }
  assert.ok(read('github-actions.yml').includes("(github.event_name != 'issue_comment' || startsWith(github.event.comment.body, '/factory'))"));
  assert.ok(readFileSync(new URL('../factory/cli/install.mts', import.meta.url), 'utf8').includes("'factory/docker', 'factory/ci',"));
});
