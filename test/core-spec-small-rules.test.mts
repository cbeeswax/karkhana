// Tests of the small spec rules, in factory/lib/core/spec/budget-and-spans.mts, fixtures-and-test-names.mts, code-spans.mts, risks.mts, hostile-values.mts, spec-pins.mts, lens-questions.mts and tool-probes.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  LENS_QUESTIONS,
  exportedNames,
  mergeConfig,
  missingBudgetBasis,
  missingClosedSpans,
  missingFixtures,
  missingFreshTestNames,
  missingHostileValues,
  missingLensAnswers,
  missingRiskCriteria,
  missingSpecPins,
  missingToolProbes,
  parseBoundaryProbes,
  relativeLinks,
  specLenses,
  specTestPaths,
  testImpactFiles,
  toolProbeNames,
  unansweredToolProbes,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { Probe } from '../factory/lib/core/spec/index.mts';
import { defined, first } from './core-spec-fixtures.mts';

test('missingBudgetBasis refuses a line that counts the diff budget with slop.ignorePaths, outside code blocks only (lesson L3)', () => {
  const spec = ['The diff budget leaves out slop.ignorePaths.', '```', 'maxDiffLines minus ignorePaths', '```', 'The line budget leaves out slop.generated paths.'].join('\n');
  const { problems } = missingBudgetBasis(spec);
  assert.deepEqual(problems.map((p) => p.rule), ['budget-basis']);
  assert.match(first(problems).message, /^Line 1 counts the diff budget with slop\.ignorePaths/);
  assert.deepEqual(missingBudgetBasis(null).problems, []);
});

test('missingClosedSpans refuses a criterion line whose code span is not closed on that line, pairing runs by length (lesson L37)', () => {
  const spec = ['## Acceptance criteria', '- [ ] AC1: prints `a', 'b` and stops', '- [ ] AC2: ``x ` y`` and `z`', '- [ ] AC3: ``open` only', 'Prose with a lone ` is not a criterion.'].join('\n');
  const { problems } = missingClosedSpans(spec);
  assert.deepEqual(problems.map((p) => p.message.slice(0, 13)), ['AC1 (line 2) ', 'AC3 (line 5) ']);
  assert.deepEqual(missingClosedSpans(42).problems, []);
});

test('missingFixtures refuses a fixture two units cite but no fenced block writes out; one written, defined or cited once passes (lesson L104)', () => {
  const spec = (...extra: string[]): string => ['## Acceptance criteria', '- [ ] AC1: `GRILL_1` without its gap is refused.', '- [ ] AC2: `GRILL_1` as written passes;', '  `JSON` and `ONLY_ONCE` are not fixtures here.',
    '## Boundary probes', '| Input | Expect |', '|---|---|', '| `GRILL_1` | pass |', ...extra].join('\n');
  assert.deepEqual(missingFixtures(spec()).problems.map((p) => p.message.split(' but')[0]), ['Fixture GRILL_1 is cited by AC1, AC2, a Boundary probes row']);
  assert.deepEqual(missingFixtures(spec('', '### GRILL_1:', '', '```', '# Spec check', '```')).problems, []);
  assert.deepEqual(missingFixtures(spec(), (n) => n === 'GRILL_1').problems, []);
  assert.deepEqual(missingFixtures(spec(), () => { throw new Error('no repo'); }).problems.length, 1);
  assert.deepEqual(missingFixtures(null).problems, []);
});

test('missingFreshTestNames refuses a top-level const a named test file already declares, unless the block quotes its line (lesson L121)', () => {
  const spec = ['Tests go in `test/core.test.mjs`.', '```js', 'const swap = (a) => a;', 'const counts = [];', 'const fresh = 1;', '```'].join('\n');
  assert.deepEqual(specTestPaths(spec), ['test/core.test.mjs']);
  const file = { path: 'test/core.test.mjs', text: 'const swap = 2;\nconst counts = [];\n  const fresh = 3;\n' };
  assert.deepEqual(missingFreshTestNames(spec, [file]).problems.map((p) => p.message.split(';')[0]), ['test/core.test.mjs already declares const swap at line 1']);
  assert.deepEqual(missingFreshTestNames(spec, 'nope').problems, []);
});

// Lesson L108: the span readers stay linear on their worst shape, backtick runs of distinct lengths that nothing closes,
// so a spec that reuses them on untrusted text needs no growth criterion of its own for them (blankCode: #272's test).
test('codeSpans and spanRanges run in linear time on unclosed backtick runs of distinct lengths (lesson L108)', () => {
  const runs = (n: number): string => { const out: string[] = []; for (let k = 1, size = 0; size < n; k++) { out.push(`${'`'.repeat(k)}x`); size += k + 1; } return out.join(''); };
  assertLinear('codeSpans, through relativeLinks', (n) => { const text = runs(n); return () => relativeLinks(text); });
  assertLinear('codeSpans, through parseBoundaryProbes', (n) => { const text = `## Boundary probes\n| ${runs(n)} | x |`; return () => parseBoundaryProbes(text); });
  assertLinear('spanRanges, through missingClosedSpans', (n) => { const text = `- [ ] AC1: ${runs(n)}`; return () => missingClosedSpans(text); });
});

test('missingRiskCriteria asks for a second-run criterion, odd-whitespace probe rows and a round trip when the Plan raises them (lessons L87, L113, L96)', () => {
  const spec = (plan: readonly string[], criteria: readonly string[] = [], probes: readonly string[] = []): string => ['## Plan', ...plan, '## Acceptance criteria', ...criteria, '## Boundary probes', ...probes].join('\n');
  const rules = (s: unknown): string[] => missingRiskCriteria(s).problems.map((p) => p.rule);
  assert.deepEqual(rules(spec(['1. Write the file through `renameSync` from a .tmp name.'])), ['overlap-unstated']);
  assert.deepEqual(rules(spec(['1. Write through renameSync.'], ['- [ ] AC1: A second run at the same moment writes its own temp name, which differs by pid.'])), []);
  assert.deepEqual(rules(spec(['1. A tokenizer splits each line.'])), ['token-rows-missing']);
  assert.deepEqual(rules(spec(['1. A tokenizer splits each line.'], [], ['| a\\tb | ok |', '| a\\rb | ok |', '| a\\u00a0b | ok |', '| unpaired ( | ok |'])), []);
  assert.deepEqual(rules(spec(['1. The GitHub token comes from the environment.'])), [], 'a credential token is not a reader');
  assert.deepEqual(rules(spec(['1. Add a new field `learnedAt` to job.json.'])), ['round-trip-missing']);
  assert.deepEqual(rules(spec(['1. Add a new field `learnedAt` to job.json.'], ['- [ ] AC1: The round trip holds for each writer.'])), []);
  assert.deepEqual(rules('```\n## Plan\nrenameSync\n```'), [], 'a fenced Plan is not read');
  assert.deepEqual(missingRiskCriteria(7).problems, []);
});

test('missingHostileValues asks for a Symbol and a throwing getter behind any-value and whole-fallback claims, only with probes.throwClaims set (lessons L120, L101)', () => {
  const cfg = mergeConfig(DEFAULT_CONFIG, { probes: { throwClaims: ['never throw'] } });
  const spec = (criteria: readonly string[], probes: readonly string[] = []): string => ['## Acceptance criteria', ...criteria, '## Boundary probes', ...probes].join('\n');
  const rules = (s: unknown, c: unknown = cfg): string[] => missingHostileValues(s, c).problems.map((p) => p.rule);
  const ANY = '- [ ] AC1: `f(x)` never throws for any value.';
  assert.deepEqual(rules(spec([ANY])), ['any-value-unprobed']);
  assert.deepEqual(rules(spec([ANY], ['| `Symbol()` | null |', '| an object whose getter throws | null |'])), []);
  assert.deepEqual(rules(spec(['- [ ] AC1: `f(x)` never throws for any JSON value.'])), []);
  assert.deepEqual(rules(spec([ANY]), DEFAULT_CONFIG), [], 'off without throwClaims');
  const FALLBACK = '- [ ] AC2: `archive(job)` archives nothing if any field read throws.';
  assert.deepEqual(rules(spec([FALLBACK])), ['fallback-unprobed']);
  assert.deepEqual(rules(spec([FALLBACK], ['| Object.defineProperty with a getter that throws | nothing archived |', '| a helper catches its own throw | nothing archived |'])), []);
  assert.deepEqual(missingHostileValues(null, cfg).problems, []);
});

test('missingSpecPins: each of its six rules fires on its own shape and not on the fixed spec (lessons L52, L116, L107, L106, L50, L70)', () => {
  const spec = (sections: Record<string, readonly string[]>): string => Object.entries(sections).map(([h, body]) => [`## ${h}`, ...body, ''].join('\n')).join('\n');
  const rules = (s: unknown, base?: unknown): string[] => missingSpecPins(s, base).problems.map((p) => p.rule);
  const DECIDE = ['| Decision | Chosen | Rejected | Why |', '|---|---|---|---|'];
  assert.deepEqual(rules(spec({ 'Decisions that are hard to reverse': [...DECIDE, '| Times | `visitTimes(job)` | `stageDurations(job, now)` | per visit |'] })), ['rival-unpinned']);
  assert.deepEqual(rules(spec({ 'Decisions that are hard to reverse': [...DECIDE, '| Times | `visitTimes(job)` | `stageDurations(job, now)` | AC3 tells them apart |'] })), []);
  assert.deepEqual(rules(spec({ 'Decisions that are hard to reverse': [...DECIDE, '| Store | `job.visits` | a separate file | one record |'] })), [], 'not a method over a method');
  const MSG = '"the lesson set is missing, so the job is blocked"';
  assert.deepEqual(rules(spec({ 'Acceptance criteria': [`- [ ] AC1: prints ${MSG}.`], Plan: [`1. Print ${MSG}.`] })), ['restated-uncited']);
  assert.deepEqual(rules(spec({ 'Acceptance criteria': [`- [ ] AC1: prints ${MSG}.`], Plan: ['1. Print the AC1 message.'] })), []);
  assert.deepEqual(rules(spec({ 'Acceptance criteria': ['- [ ] AC1: `lessonIds(set)` returns a list of ids.'] })), ['list-shape-missing']);
  assert.deepEqual(rules(spec({ 'Acceptance criteria': ['- [ ] AC1: `lessonIds(set)` returns a list of ids in file order; empty gives []; two ids are separated by a comma.'] })), []);
  assert.deepEqual(rules(spec({ Plan: ['1. `repeated` now counts rounds.'], 'Acceptance criteria': ['- [ ] AC1: x.'] })), ['comment-impact-missing']);
  assert.deepEqual(rules(spec({ Plan: ['1. `repeated` now counts rounds.'], 'Acceptance criteria': ['- [ ] AC1: the doc comment of LoopRecord says rounds.'] })), []);
  assert.deepEqual(rules(spec({ Plan: ['1. Read the list items under the `## Gaps` heading.'] })), ['reader-reuse-missing']);
  assert.deepEqual(rules(spec({ Plan: ['1. Read the list items under the `## Gaps` heading with fenced(text, true), commentedLines and grillItems.'] })), []);
  const RED = { Plan: ['1. Write the tests.', '2. Add `gapRows(text)`.'], 'Boundary probes': ['| Probe | Input | Expected |', '|---|---|---|', '| P1 | `gapRows("")` | [] |'] };
  assert.deepEqual(rules(spec(RED), new Set(['other'])), ['red-probe-unlisted']);
  assert.deepEqual(rules(spec(RED), new Set(['gapRows'])), [], 'already exported at the base');
  assert.deepEqual(rules(spec(RED)), [], 'no base exports: skipped');
  assert.deepEqual(rules(spec({ ...RED, Plan: ['1. Red first: P1 on `gapRows`.', '2. Add `gapRows(text)`.'] }), new Set()), []);
  assert.deepEqual(missingSpecPins(undefined).problems, []);
  assert.deepEqual([...defined(exportedNames('export function a() {}\nexport const b = 1;\nexport {\n  c,\n  d as e,\n} from "./x.mjs";\n'))], ['a', 'b', 'c', 'e']);
  assert.equal(exportedNames(null), null);
});

// ---------------------------------------------------------------- Lens questions (#482)

const LENS_SPEC = [
  '# Spec: Invite a teammate', '',
  '## Security lens', '',
  '- Who may call it: only admins; `requireAdmin` guards the route.',
  '- Untrusted input: the email in the body, checked by `isEmail`.',
  '- Secrets: none; the change reads no credentials.', '',
  '## Privacy lens', '',
  '- Personal data: the invited email address.',
  '- Where it goes: the `invites` table only; `invite` logs the id, not the email.',
  '- How long it is kept: 14 days, then `expireInvites` deletes the row.', '',
  '## Architecture lens', '',
  '- Boundary crossed: the mailer, through `sendMail`.',
  '- Owner of new state: `src/invite.js` owns the `invites` table.',
  '- Dependency direction: `invite` depends on `auth`; nothing depends back.', '',
].join('\n');
const lensRules = (spec: unknown, reviewers: unknown): string[] => missingLensAnswers(spec, reviewers).problems.map((p) => p.rule);
const ALL_LENSES = ['code', 'security', 'privacy', 'architecture'];

test('specLenses: the security, privacy and architecture reviewers a job has, in LENS_QUESTIONS order, from names or entries', () => {
  assert.deepEqual(Object.keys(LENS_QUESTIONS), ['security', 'privacy', 'architecture']);
  for (const q of Object.values(LENS_QUESTIONS)) assert.equal(q.labels.length, q.asks.length);
  assert.deepEqual(specLenses([{ name: 'architecture' }, 'code', { name: 'security', model: 'opus' }]), ['security', 'architecture']);
  assert.deepEqual(specLenses(['privacy', 'privacy']), ['privacy']);
  for (const junk of [undefined, null, 'security', {}, 42, [null, 7, { name: 'Security' }, ['security']]]) assert.deepEqual(specLenses(junk), [], String(junk));
});

test('missingLensAnswers: nothing for a job no lens reviewer looks at, whatever the spec', () => {
  for (const reviewers of [undefined, [], [{ name: 'code' }, { name: 'qa' }], 'security']) {
    assert.deepEqual(missingLensAnswers('', reviewers), { problems: [] });
    assert.deepEqual(missingLensAnswers(Symbol('x'), reviewers), { problems: [] });
  }
});

test('missingLensAnswers: a section missing for each lens the job goes to, in lens order, and the first problem says why', () => {
  assert.deepEqual(lensRules('# Spec\n', ALL_LENSES), ['security-lens-missing', 'privacy-lens-missing', 'architecture-lens-missing']);
  assert.deepEqual(lensRules(null, ['privacy']), ['privacy-lens-missing']);
  const [first] = missingLensAnswers('', ['security']).problems;
  assert.ok(first);
  assert.match(first.message, /^This job goes to the security reviewer, so its spec answers that lens's questions before the build/);
  assert.match(first.message, /Add a "## Security lens" section\. .*"- Who may call it: \.\.\.", "- Untrusted input: \.\.\.", "- Secrets: \.\.\."/);
});

test('missingLensAnswers: a spec answering every question passes; only the lenses the job goes to are read', () => {
  assert.deepEqual(missingLensAnswers(LENS_SPEC, ALL_LENSES), { problems: [] });
  const noArchitecture = LENS_SPEC.slice(0, LENS_SPEC.indexOf('## Architecture lens'));
  assert.deepEqual(lensRules(noArchitecture, ['security', 'privacy']), []);
  assert.deepEqual(lensRules(noArchitecture, ['architecture']), ['architecture-lens-missing']);
});

test('missingLensAnswers: an item missing, given twice or saying nothing is named by its lens', () => {
  const edit = (from: string, to: string): string => LENS_SPEC.replace(from, to);
  assert.deepEqual(lensRules(edit('- Secrets: none; the change reads no credentials.\n', ''), ALL_LENSES), ['security-lens-part-missing']);
  assert.deepEqual(lensRules(edit('- Secrets: none; the change reads no credentials.', '- Secrets: none'), ALL_LENSES), ['security-lens-part-empty']);
  assert.deepEqual(lensRules(edit('- Where it goes:', '- Where it goes: TBD\n- Where it goes:'), ALL_LENSES), ['privacy-lens-part-twice']);
  assert.deepEqual(lensRules(edit('- Owner of new state: `src/invite.js` owns the `invites` table.', '- **Owner of new state:** <owner>'), ALL_LENSES), ['architecture-lens-part-empty']);
  const [first, second] = missingLensAnswers(edit('- Personal data: the invited email address.\n', '').replace('- Boundary crossed: the mailer, through `sendMail`.', '- Boundary crossed: n/a'), ALL_LENSES).problems;
  assert.ok(first && second);
  assert.match(first.message, /^This job goes to the privacy reviewer/);
  assert.match(second.message, /^This job goes to the architecture reviewer, .* The "- Boundary crossed:" item of the "## Architecture lens" section says nothing/);
});

test('missingLensAnswers: labels in bold or any case are read; a fenced or commented section is not the section', () => {
  const bold = LENS_SPEC.replace('- Who may call it:', '- **WHO MAY CALL IT:**').replace('- Secrets:', '* **Secrets**:');
  assert.deepEqual(lensRules(bold, ['security']), []);
  const fencedOnly = ['```markdown', LENS_SPEC, '```'].join('\n');
  assert.deepEqual(lensRules(fencedOnly, ['security']), ['security-lens-missing']);
  const commented = `<!--\n${LENS_SPEC}\n-->`;
  assert.deepEqual(lensRules(commented, ['privacy']), ['privacy-lens-missing']);
});

test('missingLensAnswers: hostile reviewers or a hostile spec give no problems and do not throw', () => {
  const hostile = new Proxy([], { get() { throw new Error('get'); } });
  assert.deepEqual(missingLensAnswers(LENS_SPEC, hostile), { problems: [] });
  assert.deepEqual(missingLensAnswers({ toString() { throw new Error('s'); } }, ['security']).problems.map((p) => p.rule), ['security-lens-missing']);
});

// ---------------------------------------------------------------- unlisted test edits (#486)

const TI_SPEC = ['# Spec', '', '## Tests that change', '', '| Name | Where | Change |', '|---|---|---|',
  '| `parse` | `test/a.test.js:12` | expects 3 |', '| `total` | `./bench/cases/x.mjs` | new row |', '| `CHECKS` | none | `grep -rn CHECKS test` |',
  '| `f` | `test/a.test.js:30-40` | twice |', '', '```', '| `g` | `test/fenced.test.js` | x |', '```', '<!-- `test/commented.test.js` -->', '',
  '## Docs that change', '', '`test/later.test.js`', ''].join('\n');

test('testImpactFiles: the paths the Tests that change section names, without line suffixes, once each; [] otherwise', () => {
  assert.deepEqual(testImpactFiles(TI_SPEC), ['test/a.test.js', 'bench/cases/x.mjs']);
  for (const junk of [null, undefined, 3, '', '# Spec\n\n## Plan\n\n`test/a.test.js`\n', { toString: () => TI_SPEC }]) assert.deepEqual(testImpactFiles(junk), [], String(junk));
});

// ---------------------------------------------------------------- claims about another tool (lesson L68, #449)

test('missingToolProbes: a claim about how a tool treats an input needs a Tool probes row with the command and its output (#449)', () => {
  const head = '# Spec\n\n## Acceptance criteria\n- AC1: Exports rows.\n';
  const at = (section: string, text: string, probes: string = ''): Probe[] => missingToolProbes(`${head}${probes}\n## ${section}\n${text}\n`, DEFAULT_CONFIG).problems;
  const claim = '- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.';
  const [p] = at('Assumptions', claim);
  assert.ok(p);
  assert.equal(p.rule, 'tool-claim-unrun');
  assert.ok(p.message.startsWith('Lesson L68: the spec claims how mermaid treats an input ("mermaid accepts") without running it.'), p.message);
  // Criteria and Decisions rows are read too; Plan and Out of scope are not.
  assert.equal(missingToolProbes('# S\n## Acceptance criteria\n- AC1: GitHub renders a quoted comma as text.\n', DEFAULT_CONFIG).problems.length, 1);
  assert.equal(at('Decisions that are hard to reverse', '| Decision | Chosen |\n|---|---|\n| quoting | YAML treats on as a string |').length, 1);
  assert.deepEqual(at('Plan', claim), []);
  assert.deepEqual(at('Out of scope', claim), []);
  // A probe row with the command and its output, or "no answer", satisfies it; a command alone does not.
  const table = (row: string): string => `\n## Tool probes\n| Tool | Command | Output |\n|---|---|---|\n${row}\n`;
  assert.deepEqual(at('Assumptions', claim, table('| mermaid | `node oracle.mjs --file p.md` | `1 diagram: 1 parses` |')), []);
  assert.deepEqual(at('Assumptions', claim, table('| Mermaid | `node oracle.mjs --file p.md` | no answer: offline |')), []);
  assert.equal(at('Assumptions', claim, table('| mermaid | `node oracle.mjs --file p.md` | it parses |')).length, 1);
  assert.equal(at('Assumptions', claim, table('| yaml | `yq . a.yml` | `ok` |')).length, 1, 'a row for another tool');
  // Not a claim: the tool inside a code span, a hyphenated command, no claim verb, or a word that only contains a tool name.
  for (const text of ['- The record keeps what `git rev-parse HEAD` gives.', '- The job runs git rev-parse to read the commit.', '- The export runs after git has fetched.', '- A nodejs build renders nothing here.']) {
    assert.deepEqual(at('Assumptions', text), [], text);
  }
  // One problem per tool, in probes.tools order; the setting narrows or turns off the check.
  assert.deepEqual(at('Assumptions', `${claim}\n- GitHub renders it, and mermaid parses it again.`).map((x) => x.message.split(' ')[6]), ['mermaid', 'github']);
  assert.deepEqual(missingToolProbes(`${head}\n## Assumptions\n${claim}\n`, { ...DEFAULT_CONFIG, probes: { ...DEFAULT_CONFIG.probes, tools: [] } }).problems, []);
  assert.deepEqual(toolProbeNames({ probes: { tools: [' Mermaid ', 'mermaid', '', 7] } }), ['mermaid']);
  assert.deepEqual(toolProbeNames({}), toolProbeNames(DEFAULT_CONFIG));
  for (const junk of [null, 42, undefined]) assert.deepEqual(missingToolProbes(junk, DEFAULT_CONFIG), { problems: [] });
  assert.deepEqual(missingToolProbes(`${head}\n## Assumptions\n${claim}\n`, null).problems.length, 1, 'no config reads the default tools');
});

test('unansweredToolProbes: a Tool probes row that says no answer needs a question for a person or a cited note or source (#508)', () => {
  const row = (tool: string, output: string): string => `| ${tool} | \`curl -s https://example.test/api | jq .\` | ${output} |`;
  const spec = (...rows: string[]): string => ['# Spec', '', '## Tool probes', '| Tool | Command | Output |', '|---|---|---|', ...rows, '', '## Assumptions', '- none', ''].join('\n');
  const grill = ({ question = '', claims = 'The claim about `src/app.js` holds.' } = {}) => ['# Spec check, round 1: ASK', '', '## Questions for a human',
    question || 'None.', '', '## Gaps the spec writer should close', 'None.', '', '## Claims checked', claims, ''].join('\n');
  const ask = (tool: string, marker: string = 'yes'): string => `1. **How does ${tool} answer the probe?** Run the command in the Tool probes row.\n   **Recommended:** run it with a token.\n   **Needs a human:** ${marker}`;
  const run = (s: string, text: string, noteIds?: unknown): string[] => unansweredToolProbes({ spec: s, text, file: 'grill-1.md', noteIds }).map((p) => p.rule);
  const unanswered = spec(row('gitlab', '`{"message":"401 Unauthorized"}`: no answer'));
  // Job 506: nobody asked and nothing cited.
  assert.deepEqual(run(unanswered, grill()), ['tool-probe-unanswered']);
  assert.match(first(unansweredToolProbes({ spec: unanswered, text: grill(), file: 'grill-1.md' })).message,
    /^Lesson L68: the "## Tool probes" row of spec\.md for gitlab says no answer, and grill-1\.md neither asks a person about it nor names what answers it\./);
  // A question for a person that names the tool answers it; one whose marker is no does not.
  assert.deepEqual(run(unanswered, grill({ question: ask('GitLab') })), []);
  assert.deepEqual(run(unanswered, grill({ question: ask('GitLab', 'no') })), ['tool-probe-unanswered']);
  assert.deepEqual(run(unanswered, grill({ question: ask('mermaid') })), ['tool-probe-unanswered'], 'a question about another tool');
  // A Claims checked line naming the tool and a note id or a URL answers it; the tool or the citation alone does not.
  assert.deepEqual(run(unanswered, grill({ claims: '- The fields rest on note N25, which reads GitLab\'s `note.rb`.' })), []);
  assert.deepEqual(run(unanswered, grill({ claims: '- GitLab documents the fields at https://docs.gitlab.com/api/notes/.' })), []);
  assert.deepEqual(run(unanswered, grill({ claims: '- GitLab returns the fields the spec names.' })), ['tool-probe-unanswered']);
  assert.deepEqual(run(unanswered, grill({ claims: '- Note N25 settles the field names.' })), ['tool-probe-unanswered'], 'the note without the tool');
  assert.deepEqual(run(unanswered, grill({ claims: '- The gitlab-runner reads note N25.' })), ['tool-probe-unanswered'], 'a longer name is not the tool');
  // With the store's ids, a note id must be one of them.
  const n25 = grill({ claims: '- GitLab: note N25 settles it.' });
  assert.deepEqual([run(unanswered, n25, ['N25']), run(unanswered, n25, ['N2', 'N250'])], [[], ['tool-probe-unanswered']]);
  // A row with its output, or a spec without the table, owes nothing; one problem per tool, in row order.
  assert.deepEqual(run(spec(row('gitlab', '`[]`')), grill()), []);
  assert.deepEqual(run('# Spec\n\n## Assumptions\n- no answer\n', grill()), []);
  assert.deepEqual(unansweredToolProbes({ spec: spec(row('gitlab', 'no answer'), row('`GitLab`', 'no answer'), row('yaml', 'No answer: no parser')), text: grill(), file: 'g' }).map((p) => p.message.split(' ')[10]), ['gitlab', 'yaml']);
  // A row inside a code fence is not a row.
  assert.deepEqual(run(['# Spec', '## Tool probes', '```', '| Tool | Command | Output |', '| gitlab | `x` | no answer |', '```', ''].join('\n'), grill()), []);
  for (const junk of [null, 42, undefined, {}, { spec: 7 }]) assert.deepEqual(unansweredToolProbes(junk), []);
  assert.deepEqual(unansweredToolProbes({ spec: unanswered }).map((p) => p.rule), ['tool-probe-unanswered'], 'no grill text answers nothing');
});
