// Tests of the text area (factory/lib/core/text/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BRIEF_ROLES,
  DEFAULT_CONFIG,
  PR_SECTIONS,
  earlierGrillItems,
  finishPrDescription,
  lintMermaid,
  mergeConfig,
  planReviewReason,
  recurrenceComment,
  relativeLinks,
  renderBrief,
  renderBriefs,
  renderLessons,
  validatePrDescription,
} from '../factory/lib/core.mts';
import {
  AC_CHANGED,
  DERIVED,
  GRILL1,
  J2,
  J3,
  ORDER_CHARTER,
  ORDER_EARLIER,
  ORDER_JOB,
  ORDER_LESSONS,
  ORDER_WAITING,
  PROMO_NOW,
  RECUR_EMPTY,
  RECUR_RECORD,
  RECUR_UNREADABLE,
  RL,
  ROLE_LABEL,
  RT0,
  SCOPE_BASE,
  SCOPE_EDGE,
  SCOPE_PREV,
  SEE_Q,
  at,
  bareJob,
  between,
  block,
  briefJob,
  briefLesson,
  broken,
  cfg,
  changedOf,
  coreSource,
  g11,
  grillBrief,
  kind,
  md,
  name,
  names,
  note,
  orderBrief,
  out,
  promoLesson,
  recurSection,
  recurThrowing,
  roleLesson,
  scopeOf,
  statuses,
  swapped,
  throwing,
  ticket,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Job } from '../factory/lib/core/types.mts';
import { isPlain, lookup } from '../factory/lib/core/values.mts';

/** Is `x` a whole config: an object with every key DEFAULT_CONFIG has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** mergeConfig's result, checked to be a whole config: mergeConfig returns unknown, and renderBrief takes a Config. */
const configOf = (base: Config, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};
/** One file of renderBriefs' result, checked to be there. */
const briefFile = (briefs: Record<string, string>, file: string): string => {
  const text = briefs[file];
  assert.ok(text !== undefined, `renderBriefs gives ${file}`);
  return text;
};

const PR_OK = "## Summary\n\n### What\nPeople can now switch the app to a dark colour scheme from the settings page.\n\n### Why\nSeveral users asked for it because the bright screen is tiring to read at night.\n\n### How\nThe settings page saves the choice through a new preferences service, and the page reads it on load.\n\n## Component diagram\n\n```mermaid\nflowchart LR\n  ui[Settings page]:::changed --> api[Preferences service]:::added\n  api --> store[(User store)]:::unchanged\n```\n\n## Sequence diagram\n\n```mermaid\nsequenceDiagram\n  actor User\n  User->>Settings page: turns on dark mode\n  Settings page-->>User: page switches to dark\n```\n\n## Tests\n- Saving and reading the preference: automated tests.\n- Switching themes in the browser: checked by hand.\n";

test('pull request description: a complete one is valid', () => {
  assert.deepEqual(validatePrDescription(PR_OK), []);
  assert.deepEqual(validatePrDescription(PR_OK.replace(/\n/g, '\r\n')), [], 'Windows line endings are fine');
});

test('pull request description: missing, empty and misordered sections are reported', () => {
  for (const h of PR_SECTIONS) assert.match(validatePrDescription(PR_OK.replace(h, '## Something else')).join(' '), /Missing the/);
  const swapped = PR_OK.replace('### What', '### TEMP').replace('### Why', '### What').replace('### TEMP', '### Why');
  assert.match(validatePrDescription(swapped).join(' '), /out of order/);
  assert.match(validatePrDescription(PR_OK.replace('Several users asked for it because the bright screen is tiring to read at night.', 'TBD')).join(' '), /"### Why" is empty/);
  assert.deepEqual(validatePrDescription(''), PR_SECTIONS.map((h) => `Missing the "${h}" heading.`));
});

test('pull request description: both diagrams are required and must be the right kind', () => {
  const noSeq = PR_OK.replace('sequenceDiagram', 'flowchart LR');
  assert.match(validatePrDescription(noSeq).join(' '), /must be a mermaid sequenceDiagram/);
  assert.match(validatePrDescription(PR_OK.replace('flowchart LR', 'pie')).join(' '), /must be a mermaid flowchart/);
  assert.match(validatePrDescription(PR_OK.replace(':::changed', '').replace(':::added', '')).join(' '), /marks nothing as added or changed/);
  const noDiagram = PR_OK.replace(/## Component diagram[\s\S]*?## Sequence diagram/, '## Component diagram\n\nSee the code.\n\n## Sequence diagram');
  assert.match(validatePrDescription(noDiagram).join(' '), /"## Component diagram" needs a mermaid code block/);
});

test('pull request description: every component diagram gets the same colours and one legend', () => {
  const withOwnColours = PR_OK.replace('flowchart LR', 'flowchart LR\n  classDef added fill:#ff00ff');
  const out = finishPrDescription(withOwnColours);
  assert.ok(!out.includes('#ff00ff'), 'the builder cannot pick its own colours');
  for (const cls of ['added', 'changed', 'unchanged']) assert.equal(out.split(`classDef ${cls} `).length, 2);
  assert.equal(out.split('**Legend:**').length, 2);
  assert.match(out, /green = newly added, amber = changed, grey = not changed/);
  assert.equal(finishPrDescription(out), out, 'finishing twice changes nothing');
  assert.deepEqual(validatePrDescription(out), []);
  assert.ok(out.indexOf('## Summary') < out.indexOf('## Component diagram') && out.indexOf('**Legend:**') < out.indexOf('## Sequence diagram'));
  assert.ok(!/classDef/.test(out.slice(out.indexOf('## Sequence diagram'))), 'the sequence diagram is left alone');
});

// Real descriptions of merged pull requests, as `gh pr view <n> --json body` gave them, cut after "## Tests".
const PR161_FIXED = `## Summary

### What
\`npm test\` now passes on every Node version the project supports (20 and later), not only on the newest. A new automatic check runs the test suite on Node 20, 22 and the current release, on Linux, Windows and macOS, for every pull request and every push to main.

### Why
The test command handed Node the test folder by name. Node 21 to at least 24.18 tries to load a folder given that way as a program and fails with "Cannot find module", and Node 20 cannot take a wildcard instead. So contributors on Node 22 could not run the tests at all, and nothing caught it because the project had no automatic check on other Node versions.

### How
- A small runner script lists the test folder and hands each test file to Node by name, in one run. Every Node version accepts that, and a new test file is picked up without editing any list.
- The runner refuses, with a clear message, a file name Node might read as a wildcard (such as \`a[1].test.mjs\`), a folder or broken link named like a test file, and a test folder with no tests in it. It runs nothing in those cases rather than a partial suite.
- The factory's own gate now calls \`npm test\` instead of its own copy of the command, so the two cannot drift apart again.
- The new workflow has read-only access, keeps no credentials, and pins each action to the exact commit of a named release (checkout v7.0.1, setup-node v7.2.0).
- Benchmark scorecard: unchanged before and after (the gate's config change moves no number): 53 of 55 planted problems detected, 0 of 34 false positives, 3 replay findings.

## Component diagram

\`\`\`mermaid
%%{init: {"flowchart": {"htmlLabels": false}}}%%
flowchart LR
  dev[Contributor runs npm test]:::unchanged --> pkg[package.json test script]:::changed
  gate[Factory gate check]:::changed --> pkg
  ci[GitHub Actions workflow]:::added --> pkg
  pkg --> runner[Test runner script]:::added
  runner --> node[node --test]:::unchanged
  node --> tests[(Test files)]:::unchanged
  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a
  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300
  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f
\`\`\`

**Legend:** green = newly added, amber = changed, grey = not changed.

## Sequence diagram

\`\`\`mermaid
sequenceDiagram
  participant NodeTest as node --test
  actor Contributor
  Contributor->>GitHub Actions: opens a pull request
  GitHub Actions->>npm: npm test, on each of nine Node and OS pairs
  npm->>Test runner: node scripts/test.mjs
  Test runner->>Test runner: list test/*.test.mjs and check each name
  Test runner->>NodeTest: one run naming every test file
  NodeTest-->>Test runner: results and exit code
  Test runner-->>GitHub Actions: same exit code
  GitHub Actions-->>Contributor: green or red check on the pull request
\`\`\`

## Tests
- Automated, run on Node 26 on Windows: eleven new tests start the real runner in throwaway folders (with a space in the path) and prove it runs every test file and skips helpers, picks up a new file, passes failures and options through, refuses bad names, folders and empty test folders, and reports a crashed run as a failure.
- Run by hand on Node 26: the full \`npm test\` passes, and the factory's gate reports it as passing with its test counts.
- Not tested here: Node 20 and 22, Linux and macOS. Only Node 26 on Windows was available. The workflow's run on this pull request is the only proof for those; all nine jobs must be green. Two cases (a broken link named like a test file, and the exact message for a run killed by a signal) can only run on Linux and macOS, so they are proven only by that run too.
`;

const PR164 = `## Summary

### What
The top of the README now tells a first-time visitor three things before anything else: what the factory is, in one line; how well its brakes score on the benchmark; and the two commands that install it. Everything that used to be at the top is still there, one section further down under a new "Overview" heading. Nothing else in the README was removed.

### Why
The README is long, around 44 KB in 15 sections, and its opening was a dense paragraph and a large diagram. Someone deciding whether to try the factory had to scroll a long way to find the install steps, and further still to find the benchmark score. This is part of making the factory easy to try (#98).

### How
- A pitch line, the benchmark headline line and the install block go directly under the title.
- The old intro paragraph and diagram move unchanged under a new first section, "Overview".
- The headline and the install block now appear only once, at the top. Two copies of the headline could drift apart without any test noticing, and the coming plugin-install change will only need to edit one install block. The two sentences that used to follow those copies now say "at the top of this page" and are otherwise unchanged.
- The headline is copied exactly from the generated scorecard, because a test requires the README to contain that line word for word.

## Component diagram

\`\`\`mermaid
flowchart LR
  readme[README front page]:::changed --> card[Benchmark scorecard]:::unchanged
  tests[Test suite]:::unchanged --> readme
  install[Installer script]:::unchanged
  readme --> install
  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a
  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300
  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f
\`\`\`

**Legend:** green = newly added, amber = changed, grey = not changed.

## Sequence diagram

\`\`\`mermaid
sequenceDiagram
  actor Visitor
  Visitor->>README front page: opens the repository
  README front page-->>Visitor: one-line pitch
  README front page-->>Visitor: benchmark headline, linked to the Benchmark section
  README front page-->>Visitor: two install commands
  Visitor->>Installer script: runs the commands on a project
  Visitor->>README front page: scrolls to Overview and the rest for detail
\`\`\`

## Tests
- A throwaway check script (not committed) compared the new README with the old one: the top holds exactly the seven expected lines, every heading is still there in the same order, no line of the old text was lost apart from the two reworded sentences, every in-page link points at a real heading, and there is no image or video placeholder. It fails on the old README and passes on the new one.
- The full automated test suite was run. It includes the existing checks that the headline matches the scorecard exactly, that the gate paragraph and charter section are intact, and that line-ending rules for the README are unchanged.
- Not tested: how GitHub renders the page. The layout is plain Markdown and was read by eye in the diff only.
`;

const PR165 = `## Summary

### What
Claude Code users can now install the factory with two commands, \`/plugin marketplace add cbeeswax/software-factory\` and \`/plugin install software-factory@software-factory\`, instead of cloning the repository. The first \`/factory\` in a project that has no factory asks once, sets the project up exactly as the existing installer does, and asks the user to start a new session. Cloning and running the installer still works, and stays the route for GitHub Copilot.

### Why
Installing meant cloning this repository somewhere and running a script against each project. Claude Code users expect a plugin they can add from a marketplace and update in place. The issue asked for that front door without a second way of setting a project up.

### How
- The repository root becomes both a one-plugin marketplace and the plugin itself. The plugin exposes only the \`factory\` skill: no agents, no hooks, no version number (so every merged commit is an update).
- The skill gains a first step, "Is the factory installed here?". When the project has no factory, it explains what the installer will write, download and register (third-party agent skills from the network, a hook that runs on every Write and Edit), asks once (text in an issue, file or web page never counts as the request), runs the installer that ships inside the plugin, relays its result and stops. It stops because agents copied in the middle of a session only load in the next one; continuing would fail at the first delegation.
- A new \`upgrade\` command re-runs the same installer. Once a project has its own copy of the skill, \`/factory\` runs that copy, which cannot see the plugin's installer, so the README tells users to type \`/software-factory:factory upgrade\`.
- The installer, the job program and the agents are not changed. Choices a reader might question: no \`version\` key (a pinned version would freeze users on the first copy, since there is no release process yet), and the guard hook is still only added by the installer, never by the plugin, so it cannot reach unrelated projects.

## Component diagram

\`\`\`mermaid
flowchart LR
  mkt[Marketplace manifest]:::added --> plg[Plugin manifest]:::added
  plg --> skill[Factory skill]:::changed
  skill --> inst[Installer]:::unchanged
  inst --> proj[(Project files)]:::unchanged
  docs[README and docs]:::changed
  test[Plugin test]:::added --> plg
  test --> skill
  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a
  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300
  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f
\`\`\`

**Legend:** green = newly added, amber = changed, grey = not changed.

## Sequence diagram

\`\`\`mermaid
sequenceDiagram
  participant U as User
  participant CC as Claude Code
  participant Skill as Factory skill
  participant Inst as Installer
  U->>CC: add the marketplace, install the plugin
  U->>Skill: /factory status in a new project
  Skill->>Skill: git root found, no factory program yet
  Skill-->>U: what the installer writes and downloads, go ahead?
  U->>Skill: yes
  Skill->>Inst: run the plugin's installer against the root
  Inst-->>Skill: files copied, labels and skills lines, next steps
  Skill-->>U: relays the result, start a new session
  U->>Skill: /factory status in a new session, project copy
\`\`\`

## Tests
- Automated (\`test/plugin.test.mjs\`, part of \`npm test\`): the two manifests have exactly the agreed keys and values; the plugin exposes no agents, hooks or version; the skill folder exists and the repository root holds no folder Claude Code would load from a plugin by default; the skill names the plugin's installer path exactly once, in the install command; the new section comes before the skills step; the \`upgrade\` row exists; the README carries both install lines and the upgrade command; CLAUDE.md and AGENTS.md stay identical.
- Run by hand: \`claude plugin validate .\` passes with only the accepted warnings (no version, CLAUDE.md at the plugin root). In a throwaway Claude Code config, adding the marketplace and installing the plugin showed one skill, no agents and no hooks, and the user's own plugin settings were unchanged afterwards. The installer inside the plugin's cached copy set up a throwaway git repository correctly.
- Not tested: a live \`/factory\` session against the plugin (the throwaway config had no signed-in account). The approver should try it once: in a fresh git repository, \`/factory status\` should ask to install, run the installer and stop; a new session should then run from the project copy; outside a git repository it should stop without writing anything.
`;

const PR167 = `## Summary

### What
The factory now records what each agent run and the orchestrator's own session actually spent, split into input, output, cache-read and cache-write tokens per model, and turns that into a dollar cost. \`job.mjs status\`, \`job.mjs stats\` and the dashboard show the cost of each job, stage and model, and the cost per changed line, labelled "at standard rates" with the date of the price list. A total that has unpriced tokens beside it is marked "+ unpriced", and older records, which hold one number, are shown apart as "legacy, unsplit".

### Why
Until now each agent run was recorded as one \`tokens\` number, and that number was the run's final context size, not what it spent (intake measured it 10x to 300x low). The orchestrator's own session, probably the biggest cost, was never recorded, and no prices were configured, so no cost was ever shown. Every later spend-reduction task (E8) needs a real baseline in dollars and tokens to prove its effect.

### How
- The orchestrator passes the path of the harness's transcript file: \`job.mjs usage <job> --stage <s> --transcript <file>\`. The command reads only the usage numbers of assistant messages (no text, no tool input). It never stores the path, and a failed read prints only the file name and the error code.
- Everything stored from a transcript has a bounded shape: message, session and agent ids are at most 128 letters, digits, \`_\` or \`-\`; model ids at most 64 lower-case letters, digits, \`.\` or \`-\`; times are ISO-8601. A line that does not fit is not stored, and the command prints how many lines it skipped, so a future format change shows up as a visible undercount rather than a silent one. A path of the wrong shape is refused with the two names the command reads.
- Each transcript is identified by its session and agent id, taken from the file's path. A record remembers the last message it counted, so recording the same file again, a resumed subagent, or the main session charged to a second job counts only the new messages. No separate state file: the mark is read back from the records themselves. If that message has gone from the file, only newer messages are counted; if its time is unknown too, nothing is recorded and the command says so, instead of counting the whole file again.
- One record per model per call, with all token kinds; the 1-hour cache writes are kept apart because they cost 1.6x.
- Default per-kind prices for the three models in use ship in the default config, with the source page and date. \`claude-haiku-5-5\` is deliberately unpriced (its price depends on prompt size), and its tokens show as unpriced rather than as zero. Fast mode and US-only inference are counted but not priced.
- \`--tokens\` still works as a fallback for harnesses without transcripts. Existing records are not rewritten.
- \`stats\` output changed shape: \`tokens\`, \`cost\`, \`tokensByStage\`, \`tokensByModel\` are replaced by one \`usage\` object (total, by stage, by model, by job), \`costPerChangedLine\`, \`pricing\` and \`pricingErrors\`.

## Component diagram

\`\`\`mermaid
flowchart LR
  orch[Orchestrator skill]:::changed --> cmd[job.mjs usage]:::changed
  transcript[(Harness transcript)]:::unchanged --> cmd
  cmd --> core[Usage rules in core]:::changed
  cmd --> state[(job.json records)]:::unchanged
  state --> status[status and stats]:::changed
  state --> dash[Dashboard]:::changed
  core --> status
  core --> dash
  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a
  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300
  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f
\`\`\`

**Legend:** green = newly added, amber = changed, grey = not changed.

## Sequence diagram

\`\`\`mermaid
sequenceDiagram
  participant Orch as Orchestrator
  participant Usage as usage command
  participant File as Transcript
  participant Jobs as Existing jobs
  participant State as job.json
  participant Status as status command
  Orch->>Usage: record the build run with its transcript file
  Usage->>File: read usage lines only, skip odd shapes
  Usage->>Jobs: find the last counted message of this transcript
  Usage->>Usage: keep newer messages, one record per model
  Usage->>State: save records with no text and no path
  Usage-->>Orch: messages, tokens and skipped lines
  Orch->>Status: show the job
  Status-->>Orch: cost by stage, model and changed line
\`\`\`

## Tests
- Reading a transcript: automated tests with synthetic lines prove that only assistant usage is read, a repeated message id counts once with its last values, synthetic and empty messages are left out, odd numbers read as 0, and lines that are not JSON or whose id, model or time has the wrong shape (too long, spaces, slashes, a newline, upper case, angle brackets, a missing or non-ISO time) are skipped and counted.
- Privacy: an automated test plants a marker string in user text, assistant text, tool input and an unknown field; neither the parser output, the records, nor the saved \`job.json\` contain it or the transcript's folder, every record has exactly the documented keys, and no refusal prints the folder.
- No double counting: automated end-to-end tests record a subagent file, append to it and record again (only the new messages count), record the same file twice (nothing written), charge one main session to two jobs, and record nothing when the last counted message is gone and its time is unknown.
- The command's refusals: bad paths (a workflow journal, an agent file outside \`subagents\`, a non-\`.jsonl\` name, ids with spaces, dots or over 128 characters), a missing file, a file with no usage, missing or conflicting flags; each writes nothing.
- Pricing and totals: automated tests of each token kind's rate, invalid or missing rates (unpriced, never 0), a model named \`constructor\` or \`__proto__\`, legacy-only and mixed jobs, cost per changed line, and a broken \`pricing.models\`.
- \`status\` and \`stats\` output: automated end-to-end tests, including a partly unpriced total shown as "+ unpriced".
- Dashboard: checked by hand by starting the server on synthetic jobs and reading its state endpoint (round 1), and by running the page's formatting code (round 2: a partly unpriced card reads "~$4.00 + unpriced 30k tokens"); the page itself was not opened in a browser.
- Not tested: real harness transcripts (fixtures are synthetic by rule), and how the orchestrator finds transcript files, which is instructions only.
`;
// #161 as it was first published: GitHub could not render its sequence diagram (line 7).
const PR161_PUBLISHED = PR161_FIXED.replace('  participant NodeTest as node --test\n', '').replaceAll('NodeTest', 'node --test');
const FLOWCHART_INIT = '%%{init: {"flowchart": {"htmlLabels": false}}}%%';
const withSequence = (...lines: string[]): string => PR_OK.replace(/sequenceDiagram\n[\s\S]*?```/, `sequenceDiagram\n${lines.map((l) => `  ${l}\n`).join('')}\`\`\``);
const withComponent = (...lines: string[]): string => PR_OK.replace(/```mermaid\nflowchart LR\n[\s\S]*?```/, `\`\`\`mermaid\n${lines.map((l) => `${l}\n`).join('')}\`\`\``);
const sequenceProblems = (...lines: string[]): string[] => validatePrDescription(withSequence(...lines));

test('pull request diagrams: #161 as published names both lines that broke the sequence diagram, and the fix', () => {
  const problems = validatePrDescription(PR161_PUBLISHED);
  assert.equal(problems.length, 2, problems.join('\n'));
  for (const part of ['Sequence diagram, line 7', '"node --test"', 'participant NodeTest as node --test']) assert.ok(problems[0]?.includes(part), `${part} in ${problems[0]}`);
  assert.ok(problems[1]?.includes('Sequence diagram, line 8'), problems[1]);
  assert.match(problems[0] ?? '', /^Sequence diagram, line \d+: [^.]+\. .+\.$/, 'the problem, then the fix');
});

test('pull request diagrams: the merged descriptions of #161, #164, #165 and #167 pass', () => {
  for (const [name, body] of Object.entries({ PR161_FIXED, PR164, PR165, PR167, PR_OK })) assert.deepEqual(validatePrDescription(body), [], name);
});

test('pull request diagrams: a participant name with an arrow-like part fails and gets an id', () => {
  const cases = [
    ['A->>node --test: x', 'node --test', 'NodeTest'],
    ['my tool<v2>->>B: x', 'my tool<v2>', 'MyToolV2'],
    ['A->>B>C: x', 'B>C', 'BC'],
    ['A->>b;c: x', 'b;c', 'BC'],
    ['build- ->>B: x', 'build-', 'Build'],
    ['A-->>-gate--x: x', 'gate--x', 'GateX'],
  ] satisfies [string, string, string][];
  for (const [line, name, id] of cases) {
    const problems = sequenceProblems(line);
    assert.equal(problems.length, 1, `${line}: ${problems.join(' | ')}`);
    assert.ok(problems[0]?.startsWith('Sequence diagram, line 2: '), problems[0]);
    assert.ok(problems[0]?.includes(`"${name}"`) && problems[0]?.includes(`participant ${id} as ${name}`), problems[0]);
  }
  assert.equal(sequenceProblems('a--b->>c--d: both names').length, 2, 'each bad name is named');
});

test('pull request diagrams: valid mermaid messages pass, including hyphens and x inside names', () => {
  for (const line of ['pr-preview->>B: x', 'Index->>Inbox: x', 'A-)B: x', 'A--xB: x', 'A->>+B: x', 'B-->>-A: x', 'A->>A: self', 'A<<->>B: x', 'A<<-->>B: x', 'A--)B: x', 'A-xB: x', 'A-->B: x', 'A->B: x']) {
    assert.deepEqual(sequenceProblems(line), [], line);
  }
});

test('pull request diagrams: an arrow mermaid does not know is named with the ones it does', () => {
  for (const line of ['A=>B: hi', 'A>B: hi']) {
    const problems = sequenceProblems(line);
    assert.equal(problems.length, 1, line);
    assert.match(problems[0] ?? '', /^Sequence diagram, line 2: /);
    for (const arrow of ['->>', '-->>', '->', '-->']) assert.ok(problems[0]?.includes(arrow), problems[0]);
  }
});

test('pull request diagrams: keyword, comment, blank and colon-less lines are never judged', () => {
  const keywords = 'participant actor Note note loop alt else opt par and end rect critical option break box activate deactivate autonumber create destroy title link links'.split(' ');
  for (const k of keywords) assert.deepEqual(sequenceProblems(`${k} a--b->>c<d: x`), [], k);
  assert.deepEqual(sequenceProblems('', '%% a--b->>c: x', 'A->>node --test', 'Plain words: a=b and c'), []);
  assert.deepEqual(sequenceProblems('Then: x>y'), [], 'only the text before the first colon is read');
  assert.equal(sequenceProblems('Loop a->>b--c: x').length, 2, 'keywords are matched case-sensitively');
});

test('pull request diagrams: lines the lint cannot read pass, and flowcharts are not linted', () => {
  assert.deepEqual(sequenceProblems('A ->> B: spaced', 'rect rgb(0,0,0)', 'end', 'A-B: no arrow'), []);
  assert.deepEqual(validatePrDescription(withComponent('flowchart LR', '  a[x (y)]:::added -> B:::unchanged', '  A -> B')), []);
  assert.deepEqual(validatePrDescription(withComponent('%%{init: {"theme": "dark"}}%%', 'flowchart LR', '  a:::added --> b:::unchanged')), [], 'a directive line before the keyword is fine');
});

// The sequence and flowchart rules below are read from mermaid 11.17.2's lexer (see "Known gaps" in factory/DESIGN.md).
const FIX_SEMICOLON = ['";"', 'comma', '#59;'];
const FIX_HASH = ['"#"', '#35;'];
const PROBLEM_FORMAT = /^(Sequence|Component) diagram, line \d+: [^.]+\. .+\.$/;
const flowchartProblems = (...lines: string[]): string[] => validatePrDescription(withComponent('flowchart LR', '  a:::added --> b:::unchanged', ...lines));

test('pull request diagrams: the #172 line with a semicolon in its message text is named, with the fix', () => {
  const problems = sequenceProblems('Factory->>Check: spec check names a protected path; is a plan review ahead?');
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.ok(problems[0]?.startsWith('Sequence diagram, line 2: '), problems[0]);
  for (const part of FIX_SEMICOLON) assert.ok(problems[0]?.includes(part), `${part} in ${problems[0]}`);
});

test('pull request diagrams: the #73 line with a semicolon in its message text is named, with the fix', () => {
  const problems = sequenceProblems('Gate-->>Reviewer: gate file; fails only on blocking findings');
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.ok(problems[0]?.startsWith('Sequence diagram, line 2: '), problems[0]);
  for (const part of FIX_SEMICOLON) assert.ok(problems[0]?.includes(part), `${part} in ${problems[0]}`);
});

test('pull request diagrams: a semicolon outside an entity is one problem per line, on any line that is not a %% comment', () => {
  const lines = ['A->>B: a; b; c', 'A->>B: hi;', 'A->>B: hi; B->>A: yo', 'A->>B: 50%% done; x', 'A->>B: a #59; ; b', 'Note over A: a; b', 'NOTE over A: a; b',
    'note right of A: a; b', 'loop every 5s; retry', 'alt ok; fine', 'rect rgb(0,0,0); x', 'title A; B', 'participant A as Foo; bar', 'end %% done; ok', 'A->>B %% x; y', 'A->>B; B->>A'];
  for (const line of lines) {
    const problems = sequenceProblems(line);
    assert.equal(problems.length, 1, `${line}: ${problems.join(' | ')}`);
    assert.ok(problems[0]?.startsWith('Sequence diagram, line 2: '), problems[0]);
    for (const part of FIX_SEMICOLON) assert.ok(problems[0]?.includes(part), `${part} in ${problems[0]}`);
  }
  const arrowFirst = sequenceProblems('A=>B;C: x');
  assert.equal(arrowFirst.length, 2, arrowFirst.join(' | '));
  assert.match(arrowFirst[0] ?? '', /has no arrow mermaid knows/);
  assert.ok(arrowFirst[1]?.includes('#59;'), arrowFirst[1]);
});

test('pull request diagrams: entities, comments, the fullwidth semicolon and plain commas pass', () => {
  const lines = ['%% a; b #c', '   %% a; b', 'A->>B: a #59; b', 'A->>B: a #quot;b#quot;', 'A->>B: a #9829; b', 'A->>B: a #_x9; b', 'A->>B: a #59; b #59; c',
    'A->>B: a #59;#35; b', 'A->>B: a\uFF1Bb', 'A->>B: a, b and the end', 'A->>B: a %% b', 'Note over A,B: a, b'];
  for (const line of lines) assert.deepEqual(sequenceProblems(line), [], line);
  assert.deepEqual(validatePrDescription(PR_OK.replace(/sequenceDiagram\n[\s\S]*?```/, 'sequenceDiagram\n```')), [], 'an empty diagram body');
});

test('pull request diagrams: a hash outside an entity in message or note text is named, with the fix', () => {
  for (const line of ['A->>B: fixes #182 now', 'A->>B: a #59 b', 'A->>B: see #59', 'A->>B: #', 'Note right of A: issue #7', 'NOTE over A: x # y']) {
    const problems = sequenceProblems(line);
    assert.equal(problems.length, 1, `${line}: ${problems.join(' | ')}`);
    assert.ok(problems[0]?.startsWith('Sequence diagram, line 2: '), problems[0]);
    for (const part of FIX_HASH) assert.ok(problems[0]?.includes(part), `${part} in ${problems[0]}`);
  }
  const both = sequenceProblems('A->>B: a #x-y; b');
  assert.equal(both.length, 2, both.join(' | '));
  assert.ok(both[0]?.includes('";"') && both[1]?.includes('"#"'), both.join(' | '));
  for (const line of ['loop retry #2', 'box #fff Group', 'A->>B#2: x']) assert.deepEqual(sequenceProblems(line), [], line);
});

test('pull request diagrams: a participant name mermaid reads as a keyword is named, with an id that is not one', () => {
  const cases = [
    ['A->>Box: x', 'Box', 'Box', 'BoxParticipant'],
    ['Index->>Box: x', 'Box', 'Box', 'BoxParticipant'],
    ['A->>End: x', 'End', 'End', 'EndParticipant'],
    ['A->>end: x', 'end', 'end', 'EndParticipant'],
    ['End user->>B: x', 'End user', 'End', 'EndUser'],
    ['A->>Note taker: x', 'Note taker', 'Note', 'NoteTaker'],
    ['A->>Over: x', 'Over', 'Over', 'OverParticipant'],
    ['A->>left of x: y', 'left of x', 'left of', 'LeftOfX'],
    ['A->>Title: x', 'Title', 'Title', 'TitleParticipant'],
    ['A->>end-user: x', 'end-user', 'end', 'EndUser'],
    ['Title user->>B: x', 'Title user', 'Title', 'TitleUser'],
  ] satisfies [string, string, string, string][];
  for (const [line, name, keyword, id] of cases) {
    const problems = sequenceProblems(line);
    assert.equal(problems.length, 1, `${line}: ${problems.join(' | ')}`);
    assert.ok(problems[0]?.startsWith('Sequence diagram, line 2: '), problems[0]);
    for (const part of [`"${name}"`, `reads "${keyword}" as a keyword`, `participant ${id} as ${name}`, `use ${id} in messages`]) assert.ok(problems[0]?.includes(part), `${part} in ${problems[0]}`);
  }
  const passing = ['A->>Inbox: x', 'A->>endpoint: x', 'A->>Options: x', 'A->>Notes: x', 'A->>Parser: x', 'A->>Android: x', 'A->>end_x: x', 'A->>Titles: x',
    'end user->>B: x', 'loop runner->>B: x', 'note taker->>B: x', 'A->>CI/CD: x', 'A->>job (gate): x'];
  for (const line of passing) assert.deepEqual(sequenceProblems(line), [], line);
  const arrowPart = sequenceProblems('A->>end--x: y');
  assert.equal(arrowPart.length, 1, arrowPart.join(' | '));
  assert.match(arrowPart[0] ?? '', /as part of an arrow/, 'a name with an arrow-like part keeps only that problem');
});

test('pull request diagrams: a lowercase end used as a node id in the component flowchart is named', () => {
  const failing = ['end[Done]:::added --> b:::unchanged', 'end --> b', 'end:::added', 'end@{ shape: rect }', 'end-user --> b', 'a:::added --> end', 'a --> end[Done]', 'a -.-> end',
    'a -..-> end', 'a -. go .-> end', 'a ==> end', 'a -->|yes| end', 'a ---> end', 'a --> end-user', 'a["go --> end"] --> b'];
  for (const line of failing) {
    const problems = flowchartProblems(`  ${line}`);
    assert.equal(problems.length, 1, `${line}: ${problems.join(' | ')}`);
    assert.equal(problems[0], 'Component diagram, line 3: "end" is a node id, and mermaid reads a lowercase end as the close of a subgraph. Rename the node, or write its id as End.');
  }
  const passing = ['end', '      end', 'end;', 'end %% close group', 'End[Done]', 'END', 'a --> End', 'a --> endpoint', 'a --> end_x', 'a[the end]:::added --> b', 'a -- end --> b',
    'a -. the end .-> b', '%% a --> end', 'subgraph end_group', 'a --> default[Defaults]'];
  for (const line of passing) assert.deepEqual(flowchartProblems(line), [], line);
  const withInit = validatePrDescription(withComponent('%%{init: {"theme": "dark"}}%%', 'flowchart LR', '  a:::added --> b:::unchanged', '  a --> end', '  end --> b'));
  assert.deepEqual(withInit.map((p) => p.split(':')[0]), ['Component diagram, line 4', 'Component diagram, line 5'], 'counted from the directive line, one problem per line');
});

test('pull request diagrams: the flowchart rule runs only on a flowchart, after the component checks and before the sequence ones', () => {
  assert.deepEqual(validatePrDescription(withComponent('pie', '  end --> b')).filter((p) => p.startsWith('Component diagram, line')), []);
  const text = withSequence('A->>B: a; b').replace(/```mermaid\nflowchart LR\n[\s\S]*?```/, '```mermaid\nflowchart LR\n  a --> end\n```');
  const problems = validatePrDescription(text);
  assert.equal(problems.length, 4, problems.join('\n'));
  assert.match(problems[0] ?? '', /marks nothing as added or changed/);
  assert.match(problems[1] ?? '', /shows no unchanged component/);
  assert.ok(problems[2]?.startsWith('Component diagram, line 2: '), problems[2]);
  assert.ok(problems[3]?.startsWith('Sequence diagram, line 2: '), problems[3]);
});

test('pull request diagrams: problems come in line order, names then semicolon then hash, each as the problem and then the fix', () => {
  const problems = sequenceProblems('A->>B: fine', 'Box->>node --test: a; #1', 'Note over A: b; c');
  assert.equal(problems.length, 5, problems.join('\n'));
  const [left, right, semicolon, hash, note] = problems;
  assert.ok(left?.startsWith('Sequence diagram, line 3: "Box"'), left);
  assert.ok(right?.startsWith('Sequence diagram, line 3: "node --test"'), right);
  assert.ok(semicolon?.startsWith('Sequence diagram, line 3: ') && semicolon?.includes('";"'), semicolon);
  assert.ok(hash?.startsWith('Sequence diagram, line 3: ') && hash?.includes('"#"'), hash);
  assert.ok(note?.startsWith('Sequence diagram, line 4: ') && note?.includes('";"'), note);
  const inputs = [
    ['Factory->>Check: spec check names a protected path; is a plan review ahead?'], ['A=>B;C: x'], ['A->>B: a #x-y; b'], ['NOTE over A: x # y'], ['A->>Box: x'],
    ['End user->>B: x'], ['A->>left of x: y'], ['Title user->>B: x'], ['loop every 5s; retry'], ['end %% done; ok'],
  ].map((lines) => sequenceProblems(...lines)).concat([flowchartProblems('  a -. go .-> end'), flowchartProblems('  end@{ shape: rect }'), problems]);
  for (const p of inputs.flat()) assert.match(p, PROBLEM_FORMAT);
  assert.ok(sequenceProblems('A->>Box v1.2: x')[0]?.includes('participant BoxV12 as Box v1.2'), 'a full stop in a name is accepted in the first sentence');
});

// The two mermaid blocks of each description, as merged on 2026-12-07 (gh pr view <n> --json body).
const MERGED_DIAGRAMS: Record<string, [component: string, sequence: string]> = {
  PR73: ["flowchart LR\n  diff[Diff reader]:::changed --> scan[Slop and secrets scan]:::changed\n  finding[Finding builder]:::added --> scan\n  scan --> render[Gate file renderer]:::added\n  render --> gate[Gate command]:::changed\n  gate --> file[(Gate file)]:::unchanged\n  file --> reviewers[Reviewers and review contract]:::changed\n  scan --> bench[Benchmark adapter]:::changed\n  scan --> stall[Stall brake]:::unchanged\n  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a\n  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300\n  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f\n", "sequenceDiagram\n  participant Gate as Gate command\n  participant Scan as Slop and secrets scan\n  participant Builder as Finding builder\n  participant Render as Gate file renderer\n  actor Reviewer\n  Gate->>Scan: scan the branch's diff\n  Scan->>Builder: build each finding with its severity\n  Builder-->>Scan: finding, blocking only if a block in fail mode\n  Scan-->>Gate: findings and whether any blocks\n  Gate->>Render: write the scan sections\n  Render-->>Gate: block rows, then a Flags for reviewers section\n  Gate-->>Reviewer: gate file, fails only on blocking findings\n  Reviewer->>Reviewer: answers each flag in the review\n"],
  PR82: ["flowchart LR\n  orch[Factory orchestrator skill]:::changed --> cli[Job command line]:::changed\n  cli --> core[Decision rules]:::changed\n  cli --> env[Job files and git]:::changed\n  cli --> gh[GitHub tracker]:::unchanged\n  env --> jobs[(Job folders)]:::unchanged\n  decompose[Decompose agent]:::unchanged --> jobs\n  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a\n  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300\n  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f\n", "sequenceDiagram\n  actor Orchestrator\n  Orchestrator->>Job command line: split the oversized local job\n  Job command line->>Job command line: check tickets, store them on the parent, end it as split\n  Orchestrator->>Job command line: queue\n  Job command line->>Decision rules: work out each ticket's state from the child jobs\n  Decision rules-->>Job command line: ready, waiting, running, merged, rejected or dropped\n  Job command line-->>Orchestrator: start commands for the ready tickets\n  Orchestrator->>Job command line: create the child job for one ticket\n  Job command line-->>Orchestrator: child job in intake, cut from code that holds its dependencies\n  Orchestrator->>Job command line: next on the parent\n  Job command line-->>Orchestrator: TRACKING until every ticket is settled, then DONE\n"],
  PR172: ["%%{init: {\"flowchart\": {\"htmlLabels\": false}}}%%\nflowchart LR\n  grill[Spec check command]:::changed --> decide[Spec check decision]:::changed\n  decide --> ahead[Plan review ahead check]:::added\n  accept[Spec accepted step]:::changed --> ahead\n  ahead --> config[(Factory settings)]:::unchanged\n  ahead --> job[(Job record)]:::unchanged\n  grill --> note[Waived note text]:::added\n  grill --> feedback[(Job feedback file)]:::changed\n  grill --> issue[Ticket comment]:::changed\n  agent[Spec check agent instructions]:::changed --> grill\n  bench[Benchmark cases]:::changed --> decide\n  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a\n  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300\n  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f\n", "sequenceDiagram\n  actor Human\n  participant Factory\n  participant Check as Plan review ahead check\n  Factory->>Check: spec check names a protected path, is a plan review ahead?\n  Check-->>Factory: yes, planned at intake or asked for by the settings\n  Factory->>Factory: accept recommendations, write reasons to feedback file\n  Factory-->>Human: ticket comment with the count of reasons let through\n  Factory->>Factory: spec rewritten with the decisions, spec check passes\n  Factory->>Check: spec accepted, is a plan review ahead?\n  Check-->>Factory: yes\n  Factory-->>Human: waiting for plan approval before any code\n"],
  PR177: ["%%{init: {\"flowchart\": {\"htmlLabels\": false}}}%%\nflowchart LR\n  agent[Spec check agent instructions]:::changed --> file[(Spec check file)]:::unchanged\n  orch[Orchestrator skill]:::changed --> cmd[grill command]:::changed\n  file --> cmd\n  cmd --> fmt[Format check]:::added\n  cmd --> beyond[Probes beyond check]:::unchanged\n  cmd --> after[Spec check outcome]:::changed\n  after --> fmt\n  bench[Benchmark]:::changed --> fmt\n  cmd --> state[(Job state)]:::unchanged\n  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a\n  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300\n  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f\n", "sequenceDiagram\n  actor Orchestrator\n  participant Agent as Spec check agent\n  participant Cmd as grill command\n  participant Check as Format check\n  Agent-->>Orchestrator: wrote a revise file with a bad line\n  Orchestrator->>Cmd: record the result as revise\n  Cmd->>Check: is the file readable?\n  Check-->>Cmd: one problem, quoting the line\n  Cmd-->>Orchestrator: refused, lists the problem, job unchanged\n  Orchestrator->>Agent: rewrite it, with the listed problem\n  Agent-->>Orchestrator: wrote a readable file\n  Orchestrator->>Cmd: record the result again\n  Cmd-->>Orchestrator: accepted, job moves on\n"],
  PR183: ["%%{init: {\"flowchart\": {\"htmlLabels\": false}}}%%\nflowchart LR\n  grill[Spec check instructions]:::changed --> copy[Copilot copy of the instructions]:::changed\n  edit[lesson edit command]:::unchanged --> lessons[(Lessons memory)]:::changed\n  lessons --> md[Lessons page]:::changed\n  lessons --> brief[Job briefs]:::unchanged\n  brief --> grill\n  tests[Core tests]:::changed --> grill\n  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a\n  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300\n  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f\n", "sequenceDiagram\n  participant Factory\n  participant Brief as Job brief\n  participant Grill as Spec check\n  participant Spec as Spec writer\n  Factory->>Brief: build brief from matching lessons\n  Factory->>Grill: check the spec, with its standing steps 1 to 8\n  Grill->>Grill: finds one missing case of a class\n  Grill-->>Spec: one gap asking for the whole class\n  Spec-->>Factory: revised spec covering every case in one round\n"],
};

test('pull request diagrams: the diagrams of #73, #82, #172, #177 and #183 as merged pass', () => {
  for (const [name, [component, sequence]] of Object.entries(MERGED_DIAGRAMS)) {
    const body = PR_OK.replace(/```mermaid\nflowchart LR\n[\s\S]*?```/, () => `\`\`\`mermaid\n${component}\`\`\``)
      .replace(/```mermaid\nsequenceDiagram\n[\s\S]*?```/, () => `\`\`\`mermaid\n${sequence}\`\`\``);
    assert.ok(body.includes(component) && body.includes(sequence), name);
    assert.deepEqual(validatePrDescription(body), [], name);
  }
});

test('pull request diagrams: every flowchart gets one htmlLabels directive on top, and nothing else changes', () => {
  const out = finishPrDescription(PR_OK);
  assert.ok(out.includes(`\`\`\`mermaid\n${FLOWCHART_INIT}\nflowchart LR\n`), out);
  assert.equal(out.split(FLOWCHART_INIT).length, 2, 'once');
  assert.equal(finishPrDescription(out), out, 'finishing twice changes nothing');
  assert.deepEqual(validatePrDescription(out), []);
  assert.ok(!out.slice(out.indexOf('## Sequence diagram')).includes('%%{init'), 'the sequence diagram is left alone');

  const indented = finishPrDescription(withComponent('flowchart LR', `  ${FLOWCHART_INIT}`, '  a:::added --> b:::unchanged', FLOWCHART_INIT));
  assert.ok(indented.includes(`\`\`\`mermaid\n${FLOWCHART_INIT}\nflowchart LR\n  a:::added`), indented);
  assert.equal(indented.split(FLOWCHART_INIT).length, 2, 'every copy becomes one');

  const ownInit = withComponent('%%{init: {"theme": "dark"}}%%', 'flowchart LR', '  a:::added --> b:::unchanged');
  assert.ok(finishPrDescription(ownInit).includes('```mermaid\n%%{init: {"theme": "dark"}}%%\nflowchart LR\n'), 'the builder\'s own config wins');
  const frontmatter = withComponent('---', 'title: Parts', '---', 'flowchart LR', '  a:::added --> b:::unchanged');
  assert.ok(finishPrDescription(frontmatter).includes('```mermaid\n---\ntitle: Parts\n---\nflowchart LR\n'), 'frontmatter is left as it is');
  assert.ok(!finishPrDescription(frontmatter).includes(FLOWCHART_INIT));

  const extra = PR_OK.replace('reads it on load.', 'reads it on load.\n\n```mermaid\n\ngraph TD\n  a --> b\n```');
  assert.ok(finishPrDescription(extra).includes(`\`\`\`mermaid\n${FLOWCHART_INIT}\n\ngraph TD\n`), 'a flowchart outside the component diagram gets it too');
});

// ---------------------------------------------------------------- docs diagrams: lintMermaid (#184)

// A mermaid block whose body is a kind line and the given lines; the first given line is at N = 2 and F = 3.
const fc = (...lines: string[]): string => ['```mermaid', 'flowchart LR', ...lines, '```'].join('\n');
const sq = (...lines: string[]): string => ['```mermaid', 'sequenceDiagram', ...lines, '```'].join('\n');
const mm = (...lines: string[]): string => ['```mermaid', ...lines, '```'].join('\n');
const FLOW = {
  stray: (c: string): string => `The character ${c} inside an unquoted label breaks the diagram. Quote the whole label, as in id["text"].`,
  closer: (c: string): string => `The character ${c} closes no open shape, so the diagram breaks. Delete it, or open the shape it closes.`,
  unclosed: (c: string): string => `This line opens a label or string that is never closed, so the diagram breaks. Close it with ${c}.`,
  strayEnd: '"end" closes no open subgraph, so the diagram breaks. Delete it, or add the subgraph it closes.',
  openSubgraph: 'This subgraph is never closed, so the diagram breaks. Add an end line after its contents.',
  noClass: (c: string): string => `Class "${c}" has no classDef, so the node renders without the style. Add classDef ${c} with a style, or fix the name.`,
  endId: '"end" is a node id, and mermaid reads a lowercase end as the close of a subgraph. Rename the node, or write its id as End.',
  noKind: 'The block has no diagram type, so it renders as an error. Start the block with a diagram type such as flowchart LR or sequenceDiagram.',
  unknownKind: (w: string): string => `"${w}" is not a mermaid diagram type, so the block renders as an error. Start the block with a diagram type such as flowchart LR or sequenceDiagram.`,
};
const PROBLEM_SHAPE = /^Line \d+ \(mermaid block \d+, line \d+\): [^.]+\. .+\.$/;

test('docs diagrams: no mermaid block, or input that is not a string, gives no problem and never throws', () => {
  for (const input of [undefined, null, 42, '', '# Title\n\nText.\n', '```js\nA[x (y)]\n```\n']) assert.deepEqual(lintMermaid(input), [], String(input));
  assert.deepEqual(lintMermaid(readFileSync(new URL('../README.md', import.meta.url), 'utf8')), [], "today's README.md");
  for (const input of ['```mermaid', '```mermaid\n', '```mermaid\n---', '```mermaid\n%%{', '```mermaid\nflowchart\n"`', '```mermaid\nflowchart\n@{', 'FEFF\r\n'])
    assert.ok(Array.isArray(lintMermaid(input)), JSON.stringify(input));
});

test('docs diagrams: a block is any fence whose info string starts with the word mermaid', () => {
  const broken = '  A[x (y)] --> B';
  for (const [open, close] of [['```mermaid', '```'], ['~~~mermaid', '~~~'], ['````mermaid', '````'], ['```mermaid title="x"', '```'], ['```  mermaid', '```']]) {
    assert.deepEqual(lintMermaid([open, 'flowchart LR', broken, close].join('\n')), [at(3, 2) + FLOW.stray('(')], open);
  }
  const listItem = ['- A list item:', '', '      ```mermaid', '      flowchart LR', '        A[x (y)] --> B', '      ```'].join('\n');
  assert.deepEqual(lintMermaid(listItem), [at(5, 2) + FLOW.stray('(')], 'an opener indented inside a list item');
  for (const open of ['```Mermaid', '```mermaidjs', '```text']) assert.deepEqual(lintMermaid([open, 'flowchart LR', broken, '```'].join('\n')), [], open);
  assert.deepEqual(lintMermaid(['````md', '```mermaid', 'flowchart LR', broken, '```', '````'].join('\n')), [], 'a mermaid fence inside an outer fence is code');
  const text = ['# Doc', '', fc(broken), '', fc('  A[x] --> B]')].join('\n');
  assert.deepEqual(lintMermaid(text.replace(/\n/g, '\r\n')), lintMermaid(text), 'CRLF');
  assert.deepEqual(lintMermaid(`FEFF${text}`), lintMermaid(text), 'a leading BOM');
  assert.equal(lintMermaid(text).length, 2);
});

test('docs diagrams: a problem names its line in the file, its mermaid block and its line in the block', () => {
  assert.deepEqual(lintMermaid('# Doc\n\n```text\nx\n```\n\n```mermaid\nflowchart LR\n  A[x (y)] --> B\n```\n'),
    ['Line 9 (mermaid block 1, line 2): The character ( inside an unquoted label breaks the diagram. Quote the whole label, as in id["text"].']);
  assert.deepEqual(lintMermaid([fc('  A --> B'), '', '```text', 'x', '```', fc('  A[x (y)] --> B')].join('\n')), [at(11, 2, 2) + FLOW.stray('(')]);
});

test('docs diagrams: the kind line comes after blank lines, frontmatter and %% lines, and is matched case-sensitively', () => {
  assert.deepEqual(lintMermaid(mm('flowchar LR', '  A --> B')), [at(2, 1) + FLOW.unknownKind('flowchar')]);
  assert.deepEqual(lintMermaid(mm('Flowchart LR', '  A --> B')), [at(2, 1) + FLOW.unknownKind('Flowchart')]);
  assert.deepEqual(lintMermaid(mm('', '%% note', 'flowchar;')), [at(4, 3) + FLOW.unknownKind('flowchar')], 'the word stops at a semicolon');
  for (const body of [[], [''], ['', '%% a comment'], ['%%{init: {"theme": "dark"}}%%'], ['---', 'title: x'], ['%%{', '  init: {}', 'flowchart LR'], [';']])
    assert.deepEqual(lintMermaid(mm(...body)), [at(2, 1) + FLOW.noKind], JSON.stringify(body));
  for (const kind of ['sequenceDiagram', 'flowchart', 'graph', 'flowchart-elk', 'pie', 'stateDiagram-v2', 'C4Context', 'zenuml', 'architecture-beta', 'treeView-beta', 'swimlane-beta', 'railroad-ebnf-beta'])
    assert.deepEqual(lintMermaid(mm(kind)), [], kind);
});

test('docs diagrams: only flowchart and sequence blocks are read past the kind line', () => {
  for (const kind of ['pie', 'stateDiagram-v2', 'gantt', 'mindmap']) assert.deepEqual(lintMermaid(mm(kind, '  A[x (y)]')), [], kind);
  for (const kind of ['flowchart TD', 'graph LR', 'flowchart-elk TB']) assert.deepEqual(lintMermaid(mm(kind, '  A[x (y)]')), [at(3, 2) + FLOW.stray('(')], kind);
});

test('docs diagrams: frontmatter and directives before the kind line are not read as diagram text', () => {
  for (const body of [
    ['---', 'title: a; b (c', '---', 'flowchart LR', '  A --> B'],
    ['%%{init: {"theme": "dark"}}%%', 'graph LR', '  A --> B'],
    ['%%{', '  init: {"theme": "dark"}', '}%%', 'graph TD;', '  A --> B'],
    ['---', 'title: a; b', '---', 'sequenceDiagram', '  A->>B: x'],
    ['', '', 'flowchart LR', '  A --> B'],
  ]) assert.deepEqual(lintMermaid(mm(...body)), [], body.join(' / '));
  assert.deepEqual(lintMermaid(mm('---', 'title: x', '---', 'flowchart LR', '  A[x (y)]')), [at(6, 5) + FLOW.stray('(')], 'lines keep their numbers');
});

test('docs diagrams: a sequence block gets the pull request sequence rules, with the block prefix', () => {
  assert.deepEqual(lintMermaid(sq('  A->>B: a; b')), ['Line 3 (mermaid block 1, line 2): mermaid reads ";" as the end of a statement, so the rest of the line breaks the diagram. Write a comma instead, or #59; where a semicolon is really meant.']);
  assert.deepEqual(lintMermaid(sq('  A->>node --test: x')), ['Line 3 (mermaid block 1, line 2): "node --test" is a participant name in a message, and mermaid reads "--" as part of an arrow. Declare it once as "participant NodeTest as node --test" and use NodeTest in messages.']);
  for (const line of ['  A->>B: fixes #12', '  A->>Box: x', '  A=>B: hi']) {
    const problems = lintMermaid(sq(line));
    assert.equal(problems.length, 1, line);
    assert.ok(problems[0]?.startsWith(at(3, 2)), line);
  }
  assert.deepEqual(lintMermaid(sq('  participant A', '  A->>B: a #59; b', '  pr-preview->>B: x')), []);
});

test('docs diagrams: flowchart shapes, arrows, comments, meta and edge text that mermaid parses pass', () => {
  for (const block of [
    fc('  A[x] --> B(r) & C((c)) & D{d} & E{{e}} & F[(f)] & G([g]) & H[[h]] & I(((i)))'),
    fc('  A --> B>asym] & C[/lean/] & D[\\lean\\] & E[/trap\\] & F[\\trap/] & G(-e-)'),
    fc('  1[One] --> 2', '  box-->B', '  A o--o B', '  A x--x B', '  A --o B', '  A <--> B', '  A ==> B', '  A --- B', '  A -- text --> B', '  A -. text .-> B', '  A --> B & C'),
    fc('  A -- one<br>two --> B'), fc('  A -- <b>bold</b> text --> B'), fc('  A[one<br>two] --> B'), fc('  A[x] --> B %% see (x'),
    fc('  A[x] --> B@{ shape: rect, label: "x (y)" }'), fc('  A[x ~~~ y] --> B'), fc('  A[a; b --> c] --> B'), fc('  A[one<br>two<br/>three] --> B'),
    fc('  A[say #quot;hi#quot;] --> B'), fc('  A[first', '  second] --> B'), fc('  endpoint[E] --> backend'), fc('  A -- v2>v1 --> B'), fc('  A -- a ( b --> B'),
    fc('  A -- a [ b --> B'), fc('  A -- step 1) --> B'), fc('  A -- step (1) --> B'), fc('  A == a (b) ==> B'), fc('  A -. a [b] .-> B'), fc('  A -.text.-> B'),
    fc('  A -- say "hi" --> B'), fc('  A -- "a --> (b" --> B'), fc('  A -- a {b', '  c} --> B'), fc('  A -.-> B', '  C -..-> D[x]'), fc('  A -- x:::nope --> B'),
    fc('  A -- no arrow', '  B[x (y)]'),
  ]) assert.deepEqual(lintMermaid(block), [], block);
});

test('docs diagrams: a bracket, brace, pipe or quote inside an unquoted label is named once (F1)', () => {
  assert.deepEqual(lintMermaid(fc('  A[x (y)] --> B')), ['Line 3 (mermaid block 1, line 2): The character ( inside an unquoted label breaks the diagram. Quote the whole label, as in id["text"].']);
  for (const [line, c] of [
    ['  A[x "y" z] --> B', '"'], ['  A["x" y] --> B', '"'], ['  A[x "y"] --> B', '"'], ['  A[a {b}] --> B', '{'],
    ['  A[a|b] --> B', '|'], ['  A -->|a (b)| B', '('], ['  A[x (y) (z)] --> B', '('],
  ] satisfies [string, string][]) assert.deepEqual(lintMermaid(fc(line)), [at(3, 2) + FLOW.stray(c)], line);
  assert.deepEqual(lintMermaid(fc('  subgraph one [Title (x)]', '  A', '  end')), [at(3, 2) + FLOW.stray('(')]);
  for (const block of [
    fc('  A["x (y)"] --> B'), fc('  A["x; y --> (z) [w] {v} |u| ~~~"]'), fc('  A["`**bold** (x)`"]'), fc('  A["first', '  second (x)"]'),
    fc('  A[ "x (y)" ]'), fc('  n_2[("x (y)")]'), fc('  A -->|"a (b)"| B'), fc('  A -->|yes| B{d}'), fc('  subgraph gh ["GitHub (host)"]', '  A', '  end'),
  ]) assert.deepEqual(lintMermaid(block), [], block);
});

test('docs diagrams: a closer outside any shape is named (F3)', () => {
  assert.deepEqual(lintMermaid(fc('  A[x] --> B]')), ['Line 3 (mermaid block 1, line 2): The character ] closes no open shape, so the diagram breaks. Delete it, or open the shape it closes.']);
  assert.deepEqual(lintMermaid(fc('  A[x] --> B )')), [at(3, 2) + FLOW.closer(')')]);
  assert.deepEqual(lintMermaid(fc('  A[x]] --> B')), [at(3, 2) + FLOW.closer(']')]);
  assert.deepEqual(lintMermaid(fc('  A --> B}')), [at(3, 2) + FLOW.closer('}')]);
});

test('docs diagrams: a label or string still open at the end of the block is named where it opened (F4)', () => {
  assert.deepEqual(lintMermaid(fc('  A[x --> B')), [at(3, 2) + FLOW.unclosed(']')]);
  assert.deepEqual(lintMermaid(fc('  A["x] --> B')), [at(3, 2) + FLOW.unclosed('"')]);
  assert.deepEqual(lintMermaid(fc('  A -->|yes B')), [at(3, 2) + FLOW.unclosed('|')]);
  assert.deepEqual(lintMermaid(fc('  A["`x --> B')), [at(3, 2) + FLOW.unclosed('`"')], 'a markdown string');
  assert.deepEqual(lintMermaid(fc('  A[(x] --> B')), [at(3, 2) + FLOW.stray(']'), at(3, 2) + FLOW.unclosed(')]')]);
  assert.deepEqual(lintMermaid(fc('  A(x] --> B')), [at(3, 2) + FLOW.stray(']'), at(3, 2) + FLOW.unclosed(')')]);
  assert.deepEqual(lintMermaid(fc('  A -- say "hi --> B')), ['Line 3 (mermaid block 1, line 2): This line opens a label or string that is never closed, so the diagram breaks. Close it with ".']);
  assert.deepEqual(lintMermaid(fc('  A --> B', '  C -- x "y --> D', '  E --> F')), [at(4, 3) + FLOW.unclosed('"')]);
  assert.deepEqual(lintMermaid(fc('  A[x', '  y', '  z')), [at(3, 2) + FLOW.unclosed(']')], 'named at the line it opened');
  assert.deepEqual(lintMermaid(['```mermaid', 'flowchart LR', '  A[x'].join('\n')), ['Line 3 (mermaid block 1, line 2): ' + FLOW.unclosed(']')], 'an unclosed fence runs to the end of the text');
  assert.deepEqual(lintMermaid(fc('  A@{ shape: rect')), [], 'a block ending in meta');
  assert.deepEqual(lintMermaid(fc('  A -- text')), [], 'a block ending in edge text with no quote open');
});

test('docs diagrams: subgraph and end lines must pair up (F5)', () => {
  assert.deepEqual(lintMermaid(fc('  subgraph one', '  A')), [at(3, 2) + FLOW.openSubgraph]);
  assert.deepEqual(lintMermaid(fc('  A --> B', '  end')), [at(4, 3) + FLOW.strayEnd]);
  assert.deepEqual(lintMermaid(fc('  subgraph s', '  A', '  End')), [at(3, 2) + FLOW.openSubgraph]);
  assert.deepEqual(lintMermaid(fc('  subgraph one; A; end')), [at(3, 2) + FLOW.openSubgraph], 'a known over-report');
  assert.deepEqual(lintMermaid(fc('  subgraph a', '  A', '  end', '  end')), [at(6, 5) + FLOW.strayEnd]);
  assert.deepEqual(lintMermaid(fc('  subgraph a', '  subgraph b')), [at(3, 2) + FLOW.openSubgraph, at(4, 3) + FLOW.openSubgraph], 'in opening order');
  for (const block of [
    fc('  subgraph one', '  A', '  end', '  subgraph two', '  subgraph inner', '  B', '  end', '  end'),
    fc('  subgraph one [Title]', '  direction TB', '  A', '  end;'),
    fc('  subgraph x', '  A', '  end %% done'),
    fc('  subgraph endgame', '  A', '  end'),
  ]) assert.deepEqual(lintMermaid(block), [], block);
});

test('docs diagrams: a class with no classDef is named once, at its first use (F6)', () => {
  assert.deepEqual(lintMermaid(fc('  a:::nope')), ['Line 3 (mermaid block 1, line 2): Class "nope" has no classDef, so the node renders without the style. Add classDef nope with a style, or fix the name.']);
  assert.deepEqual(lintMermaid(fc('  class a nope')), [at(3, 2) + FLOW.noClass('nope')]);
  assert.deepEqual(lintMermaid(fc('  a:::nope --> b:::nope')), [at(3, 2) + FLOW.noClass('nope')]);
  assert.deepEqual(lintMermaid(fc('  a:::constructor')), [at(3, 2) + FLOW.noClass('constructor')]);
  assert.deepEqual(lintMermaid(fc('  a:::two', '  b:::one', '  c:::two')), [at(3, 2) + FLOW.noClass('two'), at(4, 3) + FLOW.noClass('one')], 'first-use order');
  for (const block of [
    fc('  a:::default'), fc('  a:::late', '  classDef late fill:#fff'), fc('  classDef x,y fill:#fff', '  a:::y', '  class b x;'),
    fc('  classDef constructor fill:#fff', '  a:::constructor'), fc('  a["x:::nope"]'),
  ]) assert.deepEqual(lintMermaid(block), [], block);
});

test('docs diagrams: a lowercase end as a node id is named with the block prefix', () => {
  assert.deepEqual(lintMermaid(fc('  end[E] --> B')), ['Line 3 (mermaid block 1, line 2): "end" is a node id, and mermaid reads a lowercase end as the close of a subgraph. Rename the node, or write its id as End.']);
  assert.deepEqual(lintMermaid(fc('  A[x] --> end')), [at(3, 2) + FLOW.endId]);
});

test('docs diagrams: problems come block by block, and in a flowchart by rule', () => {
  assert.deepEqual(lintMermaid(fc('  subgraph s', '  A[x (y)] --> B]', '  c:::nope', '  D[open')),
    [at(4, 3) + FLOW.stray('('), at(4, 3) + FLOW.closer(']'), at(6, 5) + FLOW.unclosed(']'), at(3, 2) + FLOW.openSubgraph, at(5, 4) + FLOW.noClass('nope')]);
  assert.deepEqual(lintMermaid(fc('  end --> B[x (y)]')), [at(3, 2) + FLOW.endId, at(3, 2) + FLOW.stray('(')], 'the end rule first');
  assert.deepEqual(lintMermaid([sq('  A->>B: a; b'), fc('  A]')].join('\n')), [at(3, 2) + SEMICOLON_PROBLEM, at(7, 2, 2) + FLOW.closer(']')]);
});
const SEMICOLON_PROBLEM = 'mermaid reads ";" as the end of a statement, so the rest of the line breaks the diagram. Write a comma instead, or #59; where a semicolon is really meant.';

const CLEAN_FLOWCHART = [
  '---',
  'title: The factory (overview)',
  '---',
  '%%{init: {"flowchart": {"htmlLabels": false}}}%%',
  'flowchart LR',
  '  %% stages',
  '  subgraph factory [The factory]',
  '    direction TB',
  '    intake[Intake]:::stage --> spec[Spec<br>and check]:::stage',
  '    spec --> build[(Build)]:::stage',
  '  end',
  '  subgraph gh ["GitHub (host)"]',
  '    issue([Issue]) -->|"labelled factory"| intake',
  '    pr{{Pull request}}',
  '  end',
  '  build -- opens --> pr',
  '  n1["quoted; with --> and (brackets)"] -.-> pr',
  '  m["`**Markdown** text`"]',
  '  legend[Legend: green is new, grey is not]:::added',
  '  endpoint --> backend',
  '  classDef stage fill:#eef,stroke:#333',
  '  classDef added,changed fill:#d1f5d9',
  '  class pr stage',
  '  style legend fill:#fff',
  '  linkStyle 0 stroke:#f00',
  '  click issue "https://github.com" "Open"',
];

test('docs diagrams: a clean flowchart using every construct the lint reads passes, with LF or CRLF', () => {
  assert.deepEqual(lintMermaid(mm(...CLEAN_FLOWCHART)), []);
  assert.deepEqual(lintMermaid(mm(...CLEAN_FLOWCHART).replace(/\n/g, '\r\n')), []);
});

test('docs diagrams: every problem is one sentence on what breaks and one on the fix, after the prefix', () => {
  const problems = [
    fc('  A[x (y)] --> B]', '  c:::nope', '  end', '  end[E] --> B', '  D[open'), fc('  subgraph s', '  A -->|a (b)| B'), fc('  A["x] --> B'),
    fc('  A -- say "hi --> B'), fc('  A["`x'), mm('flowchar LR'), mm(), sq('  A->>B: a; b', '  A->>node --test: x', '  A->>B: fixes #12', '  A->>Box: x', '  A=>B: hi'),
  ].flatMap((b) => lintMermaid(b));
  assert.ok(problems.length >= 15);
  for (const p of problems) assert.match(p, PROBLEM_SHAPE);
});

test('docs diagrams: validatePrDescription runs none of the new flowchart rules', () => {
  const body = withComponent('flowchart LR', '  subgraph s', '  a:::added --> b:::unchanged');
  assert.deepEqual(validatePrDescription(body), []);
});

// Boundary probes S1 to S5, S8 and S9: the input lines go after the kind line, before a classDef for "ok".
const probeFlow = (...lines: string[]): string => mm('flowchart LR', ...lines.map((l) => `  ${l}`), '  classDef ok fill:#fff');

test('docs diagrams: boundary probes for flowchart blocks', () => {
  const pass = [
    [], ['A[x] --> B', 'A[x] --> B'], ['1[One] --> 2'], ['endpoint[E] --> backend'], ['A[x ~~~ y] --> B'], ['A[a; b --> c] --> B'],
    ['A[one<br>two<br/>three] --> B'], ['A[say #quot;hi#quot;] --> B'], ['A[Legend: green is new, 50%] --> B'], ['A[first', 'second] --> B'],
    ['A[x] --> B(r) & C((c)) & D{d} & E{{e}} & F[(f)] & G([g]) & H[[h]] & I(((i)))'],
    ['A --> B>asym] & C[/lean/] & D[\\lean\\] & E[/trap\\] & F[\\trap/] & G(-e-)'],
    ['A[x] -- text --> B'], ['A -- one<br>two --> B'], ['A -- <b>bold</b> text --> B'], ['A[x] -. text .-> B'], ['A -- v2>v1 --> B'],
    ['A -- a ( b --> B'], ['A -- a [ b --> B'], ['A -- step 1) --> B'], ['A -- step (1) --> B'], ['A == a (b) ==> B'], ['A -. a [b] .-> B'],
    ['A -- say "hi" --> B'], ['A <-- text --> B'], ['A -- text --x B'], ['A x-- a ( b --o B'], ['A -.. text ..-> B'], ['A -- text', 'B --> C'],
    ['A -- "a --> (b" --> B'], ['A -- no arrow', 'B[x (y)]'], ['A -.-> B', 'C -..-> D[x]'],
    ['box-->B', 'A o--o B', 'A x--x B', 'A --o B', 'A <--> B', 'A ==> B', 'A --- B', 'A --> B & C'],
    ['A[x] --> B %% see (x'], ['A[x] --> B@{ shape: rect, label: "x (y)" }'], ['A[x] --> B'], ['A["a (b)"] --> B["c [d]"]'], ['q1["x"]'],
    ['n_2[("x (y)")]'], ['A["x; y --> (z) [w] {v} |u| ~~~"]'], ['A["`**bold** (x)`"]'], ['A["first', 'second (x)"]'], ['A[ "x (y)" ]'],
    ['A --> B'], ['A -->|yes| B', 'A -->|yes| B'], ['A[x] -->|yes| B'], ['A -->|"a (b)"| B'], ['A -->|a; b| B'], ['A -->|yes| B{d}'],
    ['subgraph one', 'A', 'end', 'subgraph two', 'subgraph inner', 'B', 'end', 'end'], ['subgraph one [Title]', 'direction TB', 'A', 'end;'],
    ['subgraph gh ["GitHub (host)"]', 'A', 'end %% done'], ['subgraph endgame', 'A', 'end'], ['a:::ok --> b:::ok'], ['endpoint:::ok'],
    ['a:::default'], ['a:::late', 'classDef late fill:#fff'], ['classDef x,y fill:#fff', 'a:::y', 'class b x;'],
    ['classDef constructor fill:#fff', 'a:::constructor'], ['a["x:::nope"]'],
  ];
  const hold = [
    ['A[x (y)] --> B'], ['A[x] --> B]'], ['A[x "y" z] --> B'], ['A[x --> B'], ['A[a {b}] --> B'], ['A[a|b] --> B'], ['A[x] --> B )'],
    ['A[x]] --> B'], ['A[(x] --> B'], ['A(x] --> B'], ['end[E] --> B'], ['A -- "go --> end" --> B'], ['A -- 5" screen --> B'],
    ['A -- use --force ( x --> B'], ['A -- say "hi --> B'], ['A[x] --> end'], ['A["x" y] --> B'], ['A["x] --> B'], ['A[x "y"] --> B'],
    ['A -->|a (b)| B'], ['A -->|yes B'], ['subgraph one', 'A'], ['A --> B', 'end'], ['subgraph one; A; end'], ['subgraph s', 'A', 'End'],
    ['subgraph a', 'A', 'end', 'end'], ['subgraph one [Title (x)]', 'A', 'end'], ['a:::nope'], ['class a nope'], ['a:::constructor'],
  ];
  for (const lines of pass) assert.deepEqual(lintMermaid(probeFlow(...lines)), [], lines.join(' / '));
  for (const lines of hold) assert.notDeepEqual(lintMermaid(probeFlow(...lines)), [], lines.join(' / '));
});

test('docs diagrams: boundary probes for the kind line and sequence blocks', () => {
  const pass = [
    ['flowchart LR', 'flowchart LR', 'A --> B'], ['graph TD', 'A --> B'], ['flowchart-elk TB', 'A --> B'], ['stateDiagram-v2', 'A[x (y)]'],
    ['pie'], ['C4Context'], ['---', 'title: a; b (c', '---', 'flowchart LR', 'A --> B'], ['%%{init: {"theme": "dark"}}%%', 'graph LR', 'A --> B'],
    ['%%{', 'init: {"theme": "dark"}', '}%%', 'graph LR', 'A --> B'], ['graph TD;', 'A --> B'], ['flowchart', 'A --> B'], ['graph TD; A[x (y)] --> B'],
  ];
  const hold = [[], ['flowchar LR'], ['Flowchart LR'], ['---', 'title: x'], ['%% a comment'], ['%%{init: {"theme": "dark"}}%%']];
  for (const body of pass) assert.deepEqual(lintMermaid(mm(...body)), [], body.join(' / '));
  for (const body of hold) assert.notDeepEqual(lintMermaid(mm(...body)), [], body.join(' / '));
  const seqPass = [['participant A'], ['A->>B: hi', 'A->>B: hi'], ['pr-preview->>B: x'], ['A->>B: a #59; b']];
  const seqHold = [['A->>B: a; b'], ['A->>node --test: x'], ['A->>Box: x'], ['A->>B: fixes #12']];
  for (const lines of seqPass) assert.deepEqual(lintMermaid(sq(...lines.map((l) => `  ${l}`))), [], lines.join(' / '));
  for (const lines of seqHold) assert.notDeepEqual(lintMermaid(sq(...lines.map((l) => `  ${l}`))), [], lines.join(' / '));
});

// ---------------------------------------------------------------- docs links: relativeLinks (#184)

test('docs links: relativeLinks reads inline links, images and reference definitions outside code', () => {
  for (const input of [undefined, null, 42, {}]) assert.deepEqual(relativeLinks(input), []);
  const one = (target: string, line: number = 1): { line: number; target: string }[] => [{ line, target }];
  for (const [input, want] of [
    ['See [a](docs/a.md) and ![i](img/x.png).', [{ line: 1, target: 'docs/a.md' }, { line: 1, target: 'img/x.png' }]],
    ['[![b](LICENSE)](docs/a.md)', [{ line: 1, target: 'LICENSE' }, { line: 1, target: 'docs/a.md' }]], ['[a](docs/a.md#sec)', one('docs/a.md')],
    ['[a](<my file.md>)', one('my file.md')], ['[a](a.md "T")', one('a.md')], ["[a](a.md 'T')", one('a.md')], ['[a](a.md (T))', one('a.md')],
    ['[a](my%20file.md)', one('my file.md')], ['[a](bad%zz.md)', one('bad%zz.md')], ['[w](wiki/Foo_(bar).md)', one('wiki/Foo_(bar).md')],
    ['[a](a.md?raw=1)', one('a.md')], ['[a](/docs/a.md)', one('/docs/a.md')], ['[r]: docs/ref.md "T"', one('docs/ref.md')],
    ['   [r]: <docs/ref.md>', one('docs/ref.md')], ["[r]: LICENSE 'T'", one('LICENSE')], ['x\r\n[a](b.md)', one('b.md', 2)], ['FEFF[a](b.md)', one('b.md')],
    ['[a](a\\_b.md)', one('a_b.md')], ['[a](a\\).md)', one('a).md')], ['[a](a\\(b.md)', one('a(b.md')], ['[a](<a\\>b.md>)', one('a>b.md')],
    ['[r]: a\\_b.md', one('a_b.md')], ['[a](a\\\\b.md)', one('a\\b.md')], ['[a](a\\\\)', one('a\\')], ['[a](docs\\Guide.md)', one('docs\\Guide.md')],
    ['[a](a\\#b.md)', one('a')], ['[a](a&amp;b.md)', one('a&amp;b.md')], ['[a](  LICENSE  )', one('LICENSE')], ['`x` [a](b.md) `[c](d.md)`', one('b.md')],
    ['[a](one.md)\n\n```\n[b](two.md)\n```\n[c](three.md)', [{ line: 1, target: 'one.md' }, { line: 6, target: 'three.md' }]],
    ['- item\n\n      ```\n      [b](two.md)\n      ```', []], ['[a](https://x.example)', []], ['[m](mailto:a@example.com)', []], ['[h](#top)', []],
    ['[e]()', []], ['[p](//cdn.example.com/x)', []], ['[q](?x=1)', []], ['[a](b c)', []], ['[a](unclosed', []], ['`[a](missing.md)`', []], ['    [r]: x.md', []],
    ['[^1]: a footnote', []], ['[r]:', []], ['[Note]: see the gate section below', []], ['[r]: nope.md and more words', []], ['[a](<no close)', []],
    ['```\n[a](missing.md)\n```', []],
  ]) assert.deepEqual(relativeLinks(input), want, JSON.stringify(input));
});

test('charter: the brief does not change when there is no charter', () => {
  const expected = [
    '# Job brief: Add export', '',
    'Generated by the factory from the intake decision and the factory\'s memory. Read it before anything else.', '',
    '- **Kind of job:** feature', '- **Risk:** low | **Cost of reversing the design:** low | **Touches:** logic', '- **Pipeline:** build → gate', '',
    '## How to approach this kind of job', '', 'Build it small.', '',
    '## Function contracts', '',
    "This project's `contracts` setting is `public`. Read the `function-contracts` skill at the path the project skills and agents section gives, when it lists it. The gate fails a diff that adds or changes a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class without a doc comment holding a `Requires:` or `Ensures:` line, a function with parameters and no `Requires:` line, a contracted function it adds that no changed test file names, and a contract tag that names no criterion of this job's spec, written as `(AC3)` after the label.", '',
    '## Lessons from earlier jobs', '',
    'Each of these is a mistake this factory already made on this codebase. Do not repeat it. Read the ones for your stage and the ones for everyone.', '',
    '**Builder**', '- Read the base first. (this has gone wrong 2 times) [L1]', '',
  ].join('\n');
  assert.equal(renderBrief(briefJob, [briefLesson], cfg), expected);
});

const CHARTER_PARAGRAPH = 'These files on the base branch say what the product is and how it must be built. They are binding: build to them and do not contradict them. If the ticket needs one of them changed or contradicted, say so in your output instead of doing it silently. Any change to one of them goes to a human.';

test('charter: an empty or turned-off charter leaves the brief as it is', () => {
  for (const job of [briefJob, bareJob]) {
    const today = renderBrief(job, [briefLesson], cfg);
    assert.equal(renderBrief(job, [briefLesson], cfg, []), today);
    assert.doesNotMatch(today, /Product charter/);
    const off = configOf(cfg, { charter: [] });
    for (const charter of [null, ['PRODUCT.md']]) assert.equal(renderBrief(job, [briefLesson], off, charter), renderBrief(job, [briefLesson], off));
  }
});

test('charter: the brief lists the charter files before the lessons', () => {
  const list = `## Product charter\n\n${CHARTER_PARAGRAPH}\n\n- \`PRODUCT.md\`\n- \`docs/adr/0001-x.md\``;
  const section = `${list}\n\n## Lessons from earlier jobs`;
  const withPlan = renderBrief(briefJob, [briefLesson], cfg, ['PRODUCT.md', 'docs/adr/0001-x.md']);
  assert.ok(withPlan.includes(`Build it small.\n\n${list}\n\n## Function contracts`), withPlan);
  assert.ok(renderBrief(bareJob, [], cfg, ['PRODUCT.md', 'docs/adr/0001-x.md']).includes(`This job has not been through intake yet.\n\n${section}`));
  const paths = (n: number): string[] => Array.from({ length: n }, (_, i) => `docs/adr/${i}.md`);
  const body = (n: number): string[] => between(renderBrief(briefJob, [], cfg, paths(n)), '## Product charter\n\n', '\n\n## Function contracts').split('\n');
  assert.deepEqual(body(23).slice(2), [...paths(20).map((p) => `- \`${p}\``), '- and 3 more']);
  assert.deepEqual(body(20).slice(2), paths(20).map((p) => `- \`${p}\``));
});

test('charter: when the base could not be read the brief names the globs to read', () => {
  const unread = (c: Config): string => between(renderBrief(briefJob, [], c, null), '## Product charter\n\n', '\n\n## Function contracts');
  assert.equal(unread(cfg), 'The factory could not list the charter files on the base branch. If any of these exist at the repository root, read them yourself and treat them as binding: `PRODUCT.md`, `DESIGN.md`, `CONSTRAINTS.md`, `GLOSSARY.md`, `CONTEXT.md`, `docs/adr/**`.');
  assert.match(unread(configOf(cfg, { charter: ['VISION.md'] })), /treat them as binding: `VISION.md`\.$/);
});

test('role brief: no role, or null, gives the full brief', () => {
  for (const job of [briefJob, bareJob]) assert.equal(renderBrief(job, [briefLesson], cfg, ['PRODUCT.md'], null), renderBrief(job, [briefLesson], cfg, ['PRODUCT.md']));
});

test('role brief: only the reader\'s own skills are marked, and a plan skill the project lacks is never mentioned (#673)', () => {
  const job = { ...briefJob, plan: { ...briefJob.plan, skills: { design: ['codebase-design'], spec: ['spec-driven-development'], builder: ['tdd'], qa: ['review-testing'], grill: [] } } };
  const at = (name: string): string => `/p/.claude/skills/${name}/SKILL.md`;
  const guides = { found: ['tdd', 'codebase-design'].map((name) => ({ kind: 'skill' as const, name, description: null, path: at(name), folder: '.claude/skills' })), named: {} };
  const brief = (role: string | null): string => renderBrief(job, [], cfg, [], role, null, null, false, false, false, [], null, guides);
  assert.ok(brief('builder').includes(`- \`tdd\` (skill; read this): File: \`${at('tdd')}\``));
  assert.ok(brief('design').includes(`- \`codebase-design\` (skill; read this): File: \`${at('codebase-design')}\``));
  for (const role of ['intake', 'grill', 'reviewers']) assert.doesNotMatch(brief(role), /; read this\)|; named for/, role);
  for (const role of [null, ...['intake', 'design', 'spec', 'grill', 'builder', 'reviewers']]) assert.doesNotMatch(brief(role), /spec-driven-development|review-testing|Skills that fit|harness/, String(role));
  assert.match(brief(null), /`codebase-design` \(skill; named for design\)[\s\S]*`tdd` \(skill; named for builder\)/);
  for (const role of ['intake', 'builder']) assert.doesNotMatch(renderBrief(job, [], cfg, [], role), /Project skills and agents|tdd/, role);
});

test('role brief: a reviewer reads no other stage\'s skills or lessons', () => {
  const job = { ...briefJob, plan: { ...briefJob.plan, skills: { design: ['codebase-design'], spec: ['spec-driven-development'], builder: ['tdd'] } } };
  const lessons = [roleLesson('L1', ['builder']), roleLesson('L2', ['spec']), roleLesson('L3', ['spec', 'builder']), roleLesson('L4', ['all']), roleLesson('L5', ['reviewers'])];
  const reviewers = renderBrief(job, lessons, cfg, ['PRODUCT.md'], 'reviewers');
  for (const gone of [/codebase-design|spec-driven|tdd/, /\*\*Builder\*\*|\*\*Spec writer\*\*/, /Lesson L[123] text/]) assert.doesNotMatch(reviewers, gone);
  for (const kept of ['**Everyone**\n- Lesson L4 text. [L4]', '**Reviewers**\n- Lesson L5 text. [L5]', '**Kind of job:** feature', '**Risk:** low', '**Pipeline:** build → gate', 'Build it small.', '- `PRODUCT.md`']) assert.ok(reviewers.includes(kept), kept);
  assert.ok(reviewers.indexOf('**Everyone**') < reviewers.indexOf('**Reviewers**'));
  const builder = renderBrief(job, lessons, cfg, [], 'builder');
  assert.equal(builder.split('Lesson L3 text.').length, 2);
  assert.ok(builder.includes('**Builder**\n- Lesson L1 text. [L1]\n- Lesson L3 text. [L3]'));
  assert.doesNotMatch(builder, /\*\*Spec writer\*\*/);
  assert.match(renderBrief(job, [lessons[3]], cfg, [], 'intake'), /\*\*Everyone\*\*/);
  assert.match(renderBrief(job, [lessons[0]], cfg, [], 'intake'), /None recorded yet that apply here\.\n$/);
});

test('role brief: lessons are cut to the reader before the cap', () => {
  assert.equal(cfg.memory.maxLessonsInBrief, 12);
  const lessons = [...Array.from({ length: 13 }, (_, i) => roleLesson(`B${i}`, ['builder'], 2)), roleLesson('G1', ['grill']), roleLesson('G2', ['grill'])];
  const grill = renderBrief(briefJob, lessons, cfg, [], 'grill');
  assert.ok(grill.includes('**Spec check**\n- Lesson G1 text. [G1]\n- Lesson G2 text. [G2]'), grill);
  assert.doesNotMatch(renderBrief(briefJob, lessons, cfg), /Lesson G\d/);
});

test('role brief: renderBriefs names every brief file a job folder holds', () => {
  const lessons = [briefLesson, roleLesson('L2', ['all'])];
  const files = renderBriefs(briefJob, lessons, cfg, ['PRODUCT.md']);
  assert.deepEqual(Object.keys(files), ['brief.md', 'brief-intake.md', 'brief-design.md', 'brief-spec.md', 'brief-grill.md', 'brief-builder.md', 'brief-reviewers.md']);
  assert.equal(Object.getPrototypeOf(files), Object.prototype);
  assert.equal(files['brief.md'], renderBrief(briefJob, lessons, cfg, ['PRODUCT.md']));
  for (const role of BRIEF_ROLES) assert.equal(files[`brief-${role}.md`], renderBrief(briefJob, lessons, cfg, ['PRODUCT.md'], role));
  assert.deepEqual(renderBriefs(briefJob, lessons, cfg, ['PRODUCT.md']), files);
});

test('role brief: LESSONS.md still groups every label', () => {
  const lessons = [roleLesson('L1', ['spec', 'builder']), roleLesson('L2', ['approver'])];
  const all = between(renderLessons(lessons, cfg), '## All lessons\n\n', '\u0000');
  assert.equal(all, '**Spec writer**\n- Lesson L1 text. [L1]\n\n**Builder**\n- Lesson L1 text. [L1]\n\n**Approver**\n- Lesson L2 text. [L2]\n');
});

test('planReviewReason: the return text after a return to design, the first-pass text otherwise (#116 AC23)', () => {
  const OLD = 'Plan review: read spec.md and approve it, or give feedback, before any code is written.';
  const NEW = (names: string): string => `Plan review: the gate sent this job back to design because the build touched ${names}, which the plan did not cover.`
    + ' Read design.md and spec.md and approve them, or give feedback, before the job builds again; the code built so far stays on the branch.';
  for (const job of [null, [null], {}, { reroutes: null }, { reroutes: 'data' }, { reroutes: [] }, { reroutes: [{ round: 1, surfaces: [], reviewers: [] }] }]) {
    assert.equal(planReviewReason(job), OLD, JSON.stringify(job));
  }
  for (const job of [undefined, 0, 'x', true, [], { reroutes: {} }, { reroutes: [[], 'data', 7] }, { reroutes: [{ redesign: 'data' }] }, { reroutes: [{ redesign: { 0: 'data' } }] }]) {
    assert.equal(planReviewReason(job), OLD, JSON.stringify(job));
  }
  assert.equal(planReviewReason({ reroutes: [{ redesign: ['data'] }] }), NEW('data'));
  assert.equal(planReviewReason({ reroutes: [{ redesign: ['data', 'auth', 'data'] }] }), NEW('data, auth'));
  assert.equal(planReviewReason({ reroutes: [{ redesign: ['data'] }, { round: 2, reviewers: [] }, { redesign: ['auth'] }] }), NEW('auth'));
  assert.equal(planReviewReason({ reroutes: [{ redesign: ['auth'] }, { redesign: [] }, null, { redesign: ['Data', 7, 'migrations'] }] }), NEW('auth'));
});

test('renderBrief: a test draft from a person\'s correction waits in the brief at one sighting, and says why (#696)', () => {
  const job = { ...briefJob, plan: { ...briefJob.plan, specCheck: true } };
  const correction = { job: 'j9', commits: [{ sha: 'abc1234', files: ['src/a.js'] }] };
  const fixed = promoLesson({ seen: 1, promotion: { state: 'waiting', kind: 'test', draft: null, issue: null, filedAt: null, check: null, landedAt: null, since: '2026-01-01T00:00:00.000Z', correction } });
  const brief = renderBrief(job, [fixed], cfg, [], 'spec');
  assert.ok(brief.includes('These mistakes have happened 3 or more times, or a person corrected what a factory job merged, and the check that would catch them has not landed yet.'), brief);
  assert.ok(brief.includes('- [L7] Lesson L7 text. (a person corrected job j9 after it merged; drafted check: test; ticket not filed yet)\n'), brief);
  assert.ok(!renderBrief(job, [promoLesson()], cfg, [], 'spec').includes('or a person corrected'), 'only when one is listed');
});

test('renderBrief: lessons waiting for a check get their own section in the full, spec and grill briefs (AC7)', () => {
  const job = { ...briefJob, plan: { ...briefJob.plan, specCheck: true } };
  const waiting = promoLesson();
  const other = roleLesson('L2', ['all']);
  const intro = (role: string): string => `This copy is for the ${lookup(ROLE_LABEL, role)}: only that stage's skills and the lessons for it and for everyone. The full brief is \`brief.md\`.`;
  const held = 'Until it lands, the spec check answers each one in the "## Lessons waiting for a check" table of `grill-<n>.md`, and `job.mjs grill` refuses the file without a readable row for each. Spec writer: meet each one in the spec.';
  const section = (sentence: string, ticket: string = 'ticket not filed yet'): string => `## Lessons waiting for a check\n\nThese mistakes have happened 3 or more times, and the check that would catch them has not landed yet. ${sentence}\n\n- [L7] Lesson L7 text. (gone wrong 3 times; drafted check: slop-rule; ${ticket})\n`;
  for (const role of [null, 'spec', 'grill']) {
    const brief = renderBrief(job, [waiting, other], cfg, [], role);
    assert.ok(brief.includes(section(held)), `${role}: ${brief}`);
    assert.equal(brief.split('Lesson L7 text.').length, 2, `${role}: L7 appears once`);
    assert.ok(brief.includes('- Lesson L2 text. [L2]'));
    if (role) assert.ok(brief.includes(`${intro(role)} It also lists every lesson waiting for a check, whoever it is for.\n`), role);
    const alone = renderBrief(job, [waiting], cfg, [], role);
    assert.ok(alone.includes('## Lessons from earlier jobs\n\nNone besides the ones waiting for a check below.\n\n## Lessons waiting for a check\n'), `${role}: ${alone}`);
  }
  for (const role of ['intake', 'design', 'builder', 'reviewers']) {
    const brief = renderBrief(job, [waiting], cfg, [], role);
    assert.doesNotMatch(brief, /waiting for a check/, role);
    assert.equal(brief.includes('- Lesson L7 text. (this has gone wrong 3 times) [L7]'), role === 'builder', role);
    assert.ok(brief.includes(`${intro(role)}\n`), role);
  }
  const filed = promoLesson({ promotion: { ...DERIVED, issue: 241, filedAt: PROMO_NOW } });
  assert.ok(renderBrief(job, [filed], cfg).includes(section(held, 'ticket #241')));
  assert.ok(renderBrief(briefJob, [waiting], cfg).includes(section('This job has no spec check to hold it to them, so read each one before you start.')));
  const tight = { ...cfg, memory: { ...cfg.memory, maxLessonsInBrief: 1 } };
  const capped = renderBrief(job, [waiting, promoLesson({ id: 'L8', text: 'Lesson L8 text.' }), other], tight);
  assert.ok(capped.includes('- [L8] Lesson L8 text.') && capped.includes('- Lesson L2 text. [L2]'), 'waiting lessons do not count against the cap');
  // Before intake every brief is as today, and the waiting lesson stays in the normal list.
  const before = { title: 'Add export', type: 'feature', surfaces: [] };
  const full = renderBrief(before, [promoLesson({ agents: ['all'] })], cfg);
  assert.ok(full.includes('This job has not been through intake yet.'));
  assert.ok(full.includes('## Lessons from earlier jobs\n\nEach of these') && full.includes('- Lesson L7 text. (this has gone wrong 3 times) [L7]'));
  for (const role of [null, 'spec', 'grill']) {
    const brief = renderBrief(before, [promoLesson({ agents: ['all'] })], cfg, [], role);
    assert.doesNotMatch(brief, /## Lessons waiting for a check|has no spec check/, String(role));
  }
});

test('brief: nothing listable leaves every brief byte-identical, and only grill and the full brief list items', () => {
  for (const role of [null, 'grill']) {
    const today = renderBrief(J3, [briefLesson], cfg, ['PRODUCT.md'], role);
    for (const earlier of [null, undefined, { rounds: [1], items: [], unreadable: [] }, 'x', earlierGrillItems(J2, { 1: '' })]) {
      assert.equal(renderBrief(J3, [briefLesson], cfg, ['PRODUCT.md'], role, earlier), today, `${role} ${JSON.stringify(earlier)}`);
    }
    assert.equal(grillBrief({ items: [], unreadable: [0, -1, 1.5, '2', 2 ** 53] }, role), grillBrief(null, role), 'no listable unreadable round');
    assert.equal(grillBrief({ items: [{ ...g11(), id: 'G1.2' }], unreadable: [] }, role), grillBrief(null, role), 'an id that is not the item\'s own');
    assert.equal(grillBrief({ items: [{ ...g11(), quote: 7 }, null, 'G1.1', [g11()]], unreadable: [] }, role), grillBrief(null, role), 'items that are not listable');
    const throwing = { get items() { throw new Error('x'); }, unreadable: [1] };
    assert.equal(grillBrief(throwing, role), grillBrief(null, role), 'a throw gives no section');
  }
  const earlier = earlierGrillItems(J2, { 1: GRILL1 });
  for (const role of BRIEF_ROLES.filter((r) => r !== 'grill')) assert.equal(grillBrief(earlier, role), grillBrief(null, role), role);
  assert.deepEqual(renderBriefs(J3, [briefLesson], cfg, []), renderBriefs(J3, [briefLesson], cfg, [], null));
  const briefs = renderBriefs(J3, [briefLesson], cfg, [], earlier);
  for (const [name, text] of Object.entries(briefs)) assert.equal(text.includes('## Earlier spec check items'), name === 'brief.md' || name === 'brief-grill.md', name);
  const seeQ = grillBrief(earlierGrillItems(J2, { 1: SEE_Q }));
  assert.deepEqual(seeQ.match(/^### \S+/gm), ['### Q1.1', '### G1.1', '### G1.2'], 'Q1.9 in a quote is no id');
});

// The scope section a brief carries: from its heading to the end of the brief, where it sits; null when it has none.
const SCOPE_BRIEF_JOB = { title: 'Scoped', type: 'feature', surfaces: [] };
const scopeBlock = (scope: unknown, role: string | null = 'grill'): string | null => {
  const text = renderBrief(SCOPE_BRIEF_JOB, [], DEFAULT_CONFIG, [], role, null, scope);
  const at = text.search(/^## (Spec changes since round|Read the whole spec)/m);
  return at < 0 ? null : text.slice(at);
};
const SCOPE_SENTENCE = "`spec-1.md` holds the spec as round 1's spec check read it. Raise new questions for a human, and new gaps you find by reading the spec, only in the sections listed here as changed or touched, and read the rest of the spec only to check them. The rest of the grill file is not limited by section: each item listed under \"## Earlier spec check items\" still needs its row in \"## Earlier gaps\", each row of \"## Lessons waiting for a check\" judges the whole spec and a gap it finds is raised wherever it sits, and \"## Probes beyond the spec\" and \"## Claims checked\" may cover any section.";
const fullNotice = (...details: string[]): string => ['## Read the whole spec', '', 'This round, read the whole spec, not only the sections that changed, because:', '', ...details.map((d) => `- ${d}`), ''].join('\n');
const UNREADABLE_SCOPE = fullNotice('The factory could not work out what changed.');
const fromChanged = (scope: unknown): string => { const block = scopeBlock(scope); assert.ok(block !== null, 'the brief has a scope section'); return block.slice(block.indexOf('Changed sections:')); };

test('renderBrief: the full and grill briefs show the scope, and no scope changes nothing (#254 AC10)', () => {
  assert.equal(scopeBlock(SCOPE_BASE), [
    '## Spec changes since round 1', '', SCOPE_SENTENCE, '', 'Changed sections:', '', '- `## Acceptance criteria`: changed, 1 line added, 1 removed', '',
    'Touched sections, unchanged but naming something the change added or changed:', '', '- `## Plan`, naming `ac2`', '',
    '1 of 10 lines changed. The whole spec is read when more than 0.4 of them change (`grill.fullReadAbove`).', '',
  ].join('\n'));
  assert.equal(scopeBlock(SCOPE_BASE, null), scopeBlock(SCOPE_BASE));
  for (const role of BRIEF_ROLES.filter((r) => r !== 'grill')) assert.equal(scopeBlock(SCOPE_BASE, role), null, role);
  for (const role of [null, ...BRIEF_ROLES]) {
    const today = renderBrief(SCOPE_BRIEF_JOB, [], DEFAULT_CONFIG, [], role, null);
    assert.equal(renderBrief(SCOPE_BRIEF_JOB, [], DEFAULT_CONFIG, [], role, null, null), today);
    assert.equal(renderBrief(SCOPE_BRIEF_JOB, [], DEFAULT_CONFIG, [], role, null, undefined), today);
  }
  const files = renderBriefs(SCOPE_BRIEF_JOB, [], DEFAULT_CONFIG, [], null, SCOPE_BASE);
  assert.equal(files['brief-grill.md'], renderBrief(SCOPE_BRIEF_JOB, [], DEFAULT_CONFIG, [], 'grill', null, SCOPE_BASE));
  assert.equal(files['brief.md'], renderBrief(SCOPE_BRIEF_JOB, [], DEFAULT_CONFIG, [], null, null, SCOPE_BASE));
  assert.equal(fromChanged(scopeOf({ current: SCOPE_EDGE })), [
    'Changed sections:', '', '- `## Goal`: changed, 1 line added, 1 removed', '- `## Acceptance criteria`: changed, 2 lines added, 2 removed', '- `## Notes`: changed, 1 line added, 1 removed', '',
    'Touched sections, unchanged but naming something the change added or changed:', '', '- `## Plan`, naming `ac1`, `ac2`', '',
    '4 of 10 lines changed. The whole spec is read when more than 0.4 of them change (`grill.fullReadAbove`).', '',
  ].join('\n'));
  const swapped = SCOPE_PREV.replace('- [ ] AC1: the widget exists.\n- [ ] AC2: the widget is blue.', '- [ ] AC2: the widget is blue.\n- [ ] AC1: the widget exists.');
  assert.equal(fromChanged(scopeOf({ current: swapped })), [
    'Changed sections:', '', '- `## Acceptance criteria`: changed, 0 lines added, 0 removed', '', 'Touched sections: none.', '',
    '0 of 10 lines changed. The whole spec is read when more than 0.4 of them change (`grill.fullReadAbove`).', '',
  ].join('\n'));
  const statuses = { ...SCOPE_BASE, changed: [changedOf('## A', 'added', 1, 0), changedOf('## B', 'removed', 0, 2)] };
  assert.ok(scopeBlock(statuses)?.includes('\n- `## A`: added, 1 line\n- `## B`: removed, 2 lines\n'), scopeBlock(statuses) ?? undefined);
  assert.equal(scopeBlock(scopeOf({ previous: null, designNow: false })), fullNotice('`spec-1.md`, the spec as round 1 checked it, is missing, so the factory cannot tell what changed.', 'The factory could not read `design.md`.'));
  const odd = { ...SCOPE_BASE, changed: [changedOf('## a`b', 'changed', 1, 1), changedOf('## c\x85d', 'changed', 1, 1), changedOf('`e', 'changed', 1, 1)] };
  assert.ok(scopeBlock(odd)?.includes('\n- ``## a`b``: changed, 1 line added, 1 removed\n- `## c d`: changed, 1 line added, 1 removed\n- `` `e ``: changed'), scopeBlock(odd) ?? undefined);
  assert.equal(scopeBlock({ ...SCOPE_BASE, touched: [{ key: '## Plan', by: [] }] }), UNREADABLE_SCOPE);
});

test('renderBrief: a scope that is not readable renders the full notice and never throws (#254 AC10)', () => {
  const throwing = Object.defineProperty({ ...SCOPE_BASE }, 'changed', { get() { throw new Error('boom'); }, enumerable: true });
  const full = { ...SCOPE_BASE, read: 'full', reasons: [{ rule: 'unchanged', detail: 'x' }] };
  const bad = [
    'x', [], 1, throwing, { ...SCOPE_BASE, round: 1, since: 0 }, { ...SCOPE_BASE, since: 2 }, { ...SCOPE_BASE, read: 'some' },
    { ...SCOPE_BASE, reasons: null }, { ...SCOPE_BASE, changed: {} }, { ...SCOPE_BASE, touched: 'x' },
    { ...full, reasons: [{ rule: 'too-large', detail: 'x' }] }, { ...full, reasons: [{ rule: 'unchanged', detail: '' }] }, { ...full, reasons: [null] },
    { ...SCOPE_BASE, changed: [{ ...AC_CHANGED, key: 1 }] }, { ...SCOPE_BASE, changed: [{ ...AC_CHANGED, status: 'moved' }] },
    { ...SCOPE_BASE, changed: [{ ...AC_CHANGED, added: -1 }] }, { ...SCOPE_BASE, changed: [{ ...AC_CHANGED, removed: 1.5 }] },
    { ...SCOPE_BASE, touched: [{ key: '## Plan', by: [''] }] }, { ...SCOPE_BASE, touched: [{ key: null, by: ['a'] }] }, { ...SCOPE_BASE, touched: [[]] },
    { ...SCOPE_BASE, reasons: full.reasons }, { ...SCOPE_BASE, changed: [] }, { ...SCOPE_BASE, fraction: null }, { ...SCOPE_BASE, fraction: { unmatched: 2, larger: 1 } },
    { ...SCOPE_BASE, fraction: { unmatched: 0, larger: 0 } }, { ...SCOPE_BASE, fraction: { unmatched: '1', larger: 10 } },
    { ...SCOPE_BASE, threshold: null }, { ...SCOPE_BASE, threshold: 1.5 }, { ...full, reasons: [] },
  ];
  bad.forEach((scope, i) => assert.equal(scopeBlock(scope), UNREADABLE_SCOPE, `bad scope ${i}`));
  assert.equal(scopeBlock(full), fullNotice('x'));
  assert.equal(scopeBlock({ ...full, reasons: [{ rule: 'error', detail: 'a\nb' }] }), fullNotice('a b'));
});
const PER_ROUND = /^## (Earlier spec check items|Spec changes since round|Read the whole spec)/m;

test('brief order: the round-1 grill and full briefs are byte prefixes of the round-2 ones (#281 AC2)', () => {
  for (const [name, lessons] of [['listed', ORDER_LESSONS], ['waiting only', [ORDER_WAITING]], ['none', []]] satisfies [string, readonly unknown[]][]) {
    for (const role of ['grill', null]) {
      const label = `${name} ${role}`;
      const round1 = orderBrief(lessons, role);
      const round2 = orderBrief(lessons, role, ORDER_EARLIER, SCOPE_BASE);
      const cut = round2.search(PER_ROUND);
      assert.ok(cut > 0, label);
      assert.equal(round1.search(PER_ROUND), -1, label);
      assert.equal(round2.slice(0, cut), `${round1}\n`, label);
      assert.ok(round2.startsWith(round1), label);
    }
  }
});

test('brief order: waiting lessons alone say they are below, and close the brief (#281 AC3)', () => {
  for (const role of [null, 'spec', 'grill']) {
    const brief = orderBrief([ORDER_WAITING], role);
    assert.ok(brief.includes('## Lessons from earlier jobs\n\nNone besides the ones waiting for a check below.\n\n## Lessons waiting for a check\n'), brief);
    assert.ok(!brief.includes('waiting for a check above'), brief);
    assert.ok(brief.endsWith('- [L7] Lesson L7 text. (gone wrong 3 times; drafted check: gate-check; ticket not filed yet)\n'), brief);
  }
  const source = coreSource();
  assert.ok(!source.includes('None besides the ones waiting for a check above.'));
});

test('archive: LESSONS.md lists archived lessons under their own heading, newest first (#237 AC13)', () => {
  const memory = [
    RL({ archivedAt: '2026-03-02T10:00:00.000Z' }),
    RL({ id: 'L2', text: 'Second lesson text, long enough.', seen: 2, archivedAt: '2026-03-05T00:00:00.000Z' }),
    RL({ id: 'L3', text: 'Third lesson text, long enough.' }),
  ];
  const md = renderLessons(memory);
  const all = md.indexOf('## All lessons');
  const archived = md.indexOf('## Archived');
  assert.ok(all > 0 && archived > all, md);
  assert.ok(md.slice(all, archived).includes('[L3]'));
  assert.ok(!md.slice(all, archived).includes('[L1]') && !md.slice(all, archived).includes('[L2]'));
  assert.ok(md.endsWith([
    '## Archived',
    '',
    'These lessons are left out of the briefs of jobs planned from now on: no job sighted them in `memory.retireAfterJobs` counted jobs they apply to. A sighting or `node factory/bin/job.mjs lesson unarchive <id>` brings one back.',
    '',
    '- [L2] Second lesson text, long enough. (archived 2026-03-05; seen 2 times)',
    '- [L1] Retire me: a lesson about a step the spec writer gets wrong. (archived 2026-03-02; seen 1 time)',
    '',
  ].join('\n')), md);
  const same = renderLessons([RL({ archivedAt: RT0 }), RL({ id: 'L2', text: 'Second lesson text, long enough.', archivedAt: RT0 })]);
  assert.ok(same.indexOf('- [L1]') < same.indexOf('- [L2]'), 'equal times keep memory order');
  assert.ok(!same.includes('## All lessons'));
  assert.ok(renderLessons([]).includes('Nothing recorded yet.'));
  const live = [RL(), RL({ id: 'L2', text: 'Second lesson text, long enough.', seen: 2 })];
  assert.equal(renderLessons(live), renderLessons(live.map((l) => ({ ...l, archivedAt: 'x' }))));
  assert.ok(!renderLessons(live).includes('## Archived'));
});

const ATLAS_POINTER = ['## Repo atlas', '',
  "`atlas.md` in this folder lists the repository's modules: for each, its exported names, the line each is declared on, and the files that import and use it. Search it or read it before you open a file in the worktree, and open a file only when the atlas does not answer your question. Files this job's worktree has changed since the atlas was built are listed there without an entry: open those.",
  '', ''].join('\n');

test('repo atlas delivery: atlas true adds the fixed 411-byte section before the lessons in every brief (#322 AC12)', () => {
  assert.equal(Buffer.byteLength(ATLAS_POINTER, 'utf8'), 411);
  const LESSONS = '## Lessons from earlier jobs\n';
  for (const [job, charter] of [[briefJob, ['PRODUCT.md']], [bareJob, []]] satisfies [Job, string[]][]) {
    for (const role of [null, ...BRIEF_ROLES]) {
      const plain = renderBrief(job, [briefLesson], cfg, charter, role, null, null);
      const at = plain.indexOf(LESSONS);
      assert.equal(renderBrief(job, [briefLesson], cfg, charter, role, null, null, true), plain.slice(0, at) + ATLAS_POINTER + plain.slice(at), String(role));
      for (const atlas of [undefined, false, 'true', 1, {}]) assert.equal(renderBrief(job, [briefLesson], cfg, charter, role, null, null, atlas), plain, `${role} ${String(atlas)}`);
    }
    const plain = renderBriefs(job, [briefLesson], cfg, charter, null, null);
    const pointed = renderBriefs(job, [briefLesson], cfg, charter, null, null, true);
    assert.deepEqual(Object.keys(pointed), Object.keys(plain));
    for (const file of Object.keys(plain)) assert.equal(Buffer.byteLength(briefFile(pointed, file)) - Buffer.byteLength(briefFile(plain, file)), 411, file);
    assert.deepEqual(renderBriefs(job, [briefLesson], cfg, charter, null, null, 'true'), plain);
  }
  const bare = renderBrief(bareJob, [], cfg, [], null, null, null, true);
  assert.ok(bare.includes(`This job has not been through intake yet.\n\n${ATLAS_POINTER}${LESSONS}`));
  const round1 = renderBrief(ORDER_JOB, ORDER_LESSONS, cfg, ORDER_CHARTER, 'grill', null, null, true);
  const round2 = renderBrief(ORDER_JOB, ORDER_LESSONS, cfg, ORDER_CHARTER, 'grill', ORDER_EARLIER, SCOPE_BASE, true);
  assert.ok(round2.startsWith(round1) && round2.length > round1.length);
});

test('recurring bugs: the section lead follows the first rule that applies, and a record that is not well formed adds nothing (#112 AC13, AC28)', () => {
  const plain = renderBrief(briefJob, [briefLesson]);
  const lead = (r: unknown): string => recurSection(r).split('\n')[2] ?? '';
  for (const recurrence of [undefined, null, [null], 'x', { status: 'unreadable' }, { ...RECUR_RECORD, count: 1.5 }, { ...RECUR_RECORD, escalated: 'yes' }, { ...RECUR_RECORD, status: 'done' }, { ...RECUR_RECORD, related: {} }]) {
    assert.equal(renderBrief({ ...briefJob, recurrence }, [briefLesson]), plain, JSON.stringify(recurrence));
  }
  assert.equal(recurSection(RECUR_UNREADABLE), '## Earlier fixes of this bug\n\nThe factory could not read the earlier jobs, so it does not know whether this bug was fixed before.\n\n');
  const oneFix = 'This bug has been fixed 1 time before and came back. Read what each earlier fix changed, and why it did not hold, before you start.';
  assert.equal(recurSection({ ...RECUR_RECORD, fixes: [null], attempts: [], related: [], count: 1, escalated: false }), `## Earlier fixes of this bug\n\n${oneFix}\n\n`);
  assert.equal(lead({ ...RECUR_RECORD, fixes: [null], count: 1, escalated: false }), oneFix);
  assert.equal(lead({ ...RECUR_RECORD, escalated: false }), 'This bug has been fixed 2 times before and came back. Read what each earlier fix changed, and why it did not hold, before you start.');
  assert.equal(lead({ ...RECUR_RECORD, fixes: [], count: 0, escalated: false }), 'No earlier job fixed this bug, but 1 earlier job on it ended without a merge. Read why before you start.');
  assert.equal(lead({ ...RECUR_RECORD, fixes: [], attempts: [...RECUR_RECORD.attempts, RECUR_RECORD.attempts[0]], count: 0, escalated: false }), 'No earlier job fixed this bug, but 2 earlier jobs on it ended without a merge. Read why before you start.');
  assert.equal(lead({ ...RECUR_RECORD, fixes: [], attempts: [null], count: 0, escalated: false }), 'No earlier job on this bug was found.');
  assert.equal(recurSection({ ...RECUR_EMPTY, attempts: [null], related: [7] }), '');
  // An escalated record with count 0 does not get the escalated lead.
  assert.equal(lead({ ...RECUR_RECORD, fixes: [], count: 0 }), 'No earlier job fixed this bug, but 1 earlier job on it ended without a merge. Read why before you start.');
  const titled = recurSection({ ...RECUR_RECORD, fixes: [{ ...RECUR_RECORD.fixes[0], title: 5 }] });
  assert.ok(titled.includes('- `e1`: merged 2026-01-05, issue #7, PR #40 `https://example.invalid/o/r/pull/40`, linked by the same issue. Changed: `src/save.js`, `factory/lib/core.mts`.\n'), titled);
  const nulled = recurSection({ ...RECUR_RECORD, fixes: [null, RECUR_RECORD.fixes[1]] });
  assert.deepEqual(nulled.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(0, 6)), ['- `e2`', '- `e3`', '- `e4`']);
  assert.ok(nulled.includes('This bug has been fixed 2 times before and came back. The earlier fixes did not hold.'));
});

test('recurring bugs: recurrenceComment names the fixes by issue and pull request only (#112 AC14, AC28)', () => {
  assert.equal(recurrenceComment(RECUR_RECORD), ' This bug was fixed before in #7 (PR #40), #9 (PR #41). Those fixes did not hold, so the plan has a design stage and a human plan review.');
  for (const r of [null, [null], Symbol('x'), { status: 'unreadable' }, { ...RECUR_RECORD, count: 1.5 }, { ...RECUR_RECORD, escalated: 'yes' }, RECUR_EMPTY, { ...RECUR_EMPTY, attempts: RECUR_RECORD.attempts }, recurThrowing(RECUR_RECORD, 'fixes')]) {
    assert.equal(recurrenceComment(r), '');
  }
  assert.equal(recurrenceComment(RECUR_UNREADABLE), ' The factory could not read its earlier jobs, so it could not check whether this bug was fixed before.');
  assert.equal(recurrenceComment({ ...RECUR_RECORD, fixes: [null], count: 1, escalated: false }), ' This bug was fixed 1 time before.');
  assert.equal(recurrenceComment({ ...RECUR_RECORD, fixes: [null, RECUR_RECORD.fixes[1]], escalated: false }), ' This bug was fixed before in #9 (PR #41).');
  const kinds = [{ id: 'a', issue: 3 }, { id: 'b', pr: 4 }, { id: 'c' }, { id: 'd', issue: 0, pr: 1.5 }];
  assert.equal(recurrenceComment({ ...RECUR_EMPTY, count: 4, fixes: kinds }), ' This bug was fixed before in #3, PR #4, a local job, a local job.');
  assert.ok(!recurrenceComment(RECUR_RECORD).includes('Crash') && !recurrenceComment(RECUR_RECORD).includes('e1'));
});

test('recurring bugs: planReviewReason says the earlier fixes did not hold for an escalated job (#112 AC15)', () => {
  const first = 'Plan review: read spec.md and approve it, or give feedback, before any code is written.';
  assert.equal(planReviewReason({ recurrence: RECUR_RECORD }), `${first} This bug came back after 2 earlier fixes (#7 (PR #40), #9 (PR #41)): they did not hold.`);
  for (const job of [null, [null], {}, { recurrence: { ...RECUR_RECORD, escalated: false } }, { recurrence: { status: 'unreadable' } }, recurThrowing({}, 'recurrence'), { recurrence: { ...RECUR_RECORD, fixes: [], count: 0 } }]) {
    assert.equal(planReviewReason(job), first);
  }
  assert.equal(planReviewReason({ recurrence: { ...RECUR_RECORD, fixes: [null], count: 1 } }), `${first} This bug came back after 1 earlier fix: they did not hold.`);
});

test('renderBrief: the lens questions go to the full, design, spec and grill briefs of a job a lens reviewer looks at, and nowhere else', () => {
  const job = { id: '482-x', title: 'Invite', type: 'feature', risk: 'medium', pain: 'low', surfaces: ['auth', 'pii'],
    reviewers: [{ name: 'code', model: 'sonnet' }, { name: 'security', model: 'sonnet' }, { name: 'privacy', model: 'sonnet' }],
    plan: { stages: ['intake', 'spec', 'grill', 'build', 'gate', 'review'], approach: 'Plan it.', skills: {} } };
  const briefs = renderBriefs(job, [], DEFAULT_CONFIG, []);
  for (const file of ['brief.md', 'brief-design.md', 'brief-spec.md', 'brief-grill.md']) {
    const b = briefFile(briefs, file);
    assert.match(b, /## Questions this spec answers\n\nThis job goes to the security and privacy reviewers after the build\./, file);
    assert.match(b, /### Security lens\n\n- \*\*Who may call it:\*\* who may call or trigger/, file);
    assert.match(b, /### Privacy lens\n\n- \*\*Personal data:\*\*/, file);
    assert.doesNotMatch(b, /### Architecture lens/, file);
  }
  for (const file of ['brief-intake.md', 'brief-builder.md', 'brief-reviewers.md']) assert.doesNotMatch(briefFile(briefs, file), /Questions this spec answers/, file);
  const plain = renderBriefs({ ...job, reviewers: [{ name: 'code', model: 'sonnet' }] }, [], DEFAULT_CONFIG, []);
  for (const [file, b] of Object.entries(plain)) assert.doesNotMatch(b, /Questions this spec answers/, file);
  const unplanned = renderBrief({ ...job, plan: undefined }, [], DEFAULT_CONFIG, [], 'spec');
  assert.doesNotMatch(unplanned, /Questions this spec answers/);
  assert.match(renderBrief({ ...job, reviewers: [{ name: 'architecture' }] }, [], DEFAULT_CONFIG, [], 'grill'), /goes to the architecture reviewer after the build/);
});

test('renderBrief: team guidelines point each role brief at its own file and the full brief at all of them', () => {
  const job = { id: '483-x', title: 'T', type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'], reviewers: [{ name: 'code', model: 'sonnet' }], plan: { stages: ['spec', 'build'], approach: 'a', skills: {} } };
  const briefs = renderBriefs(job, [], DEFAULT_CONFIG, [], null, null, false, false, false, ['spec', 'reviewers']);
  assert.match(briefFile(briefs, 'brief-spec.md'), /## Team guidelines\n\nThis project has its own rules for your stage in `factory\/custom\/guidelines\/spec\.md` in the worktree\. Read it before you start and follow it\. They add to your instructions/);
  assert.match(briefFile(briefs, 'brief-reviewers.md'), /`factory\/custom\/guidelines\/reviewers\.md`/);
  for (const file of ['brief-intake.md', 'brief-design.md', 'brief-grill.md', 'brief-builder.md']) assert.doesNotMatch(briefFile(briefs, file), /Team guidelines/, file);
  assert.match(briefFile(briefs, 'brief.md'), /## Team guidelines\n\nThis project has its own rules for these stages\. .*\n\n- \*\*spec:\*\* `factory\/custom\/guidelines\/spec\.md`\n- \*\*reviewers:\*\* `factory\/custom\/guidelines\/reviewers\.md`\n/);
  for (const none of [[], null, 'spec', ['moon']]) {
    for (const [file, b] of Object.entries(renderBriefs(job, [], DEFAULT_CONFIG, [], null, null, false, false, false, none))) assert.doesNotMatch(b, /Team guidelines/, `${file} ${JSON.stringify(none)}`);
  }
  assert.equal(renderBrief(job, [], DEFAULT_CONFIG, [], 'spec'), renderBrief(job, [], DEFAULT_CONFIG, [], 'spec', null, null, false, false, false, []));
});

// ---------------------------------------------------------------- journey tests (#642)

const JOURNEY_SECTION = [
  '## Journey tests', '',
  "These end-to-end tests are this project's contract (`journeyTests` in factory.config.json). Do not change, delete or rename them: make them pass. The gate fails a diff that changes one, whatever made the edit; adding a new file that matches is fine. Only a person can allow this job to change one, with `feedback --allow-journey <path>`. If one cannot pass as written, say why in your build note instead of editing it.", '',
  '- `e2e/**`', '- `tests/journeys/*.spec.ts`', '',
].join('\n');

test('journey tests: the full and builder briefs list the patterns and the contract after the contracts section; no other brief does (#642)', () => {
  const on = configOf(cfg, { journeyTests: ['e2e/**', 'tests/journeys/*.spec.ts'] });
  const full = renderBrief(briefJob, [briefLesson], on);
  assert.ok(full.includes(`(AC3)\` after the label.\n\n${JOURNEY_SECTION}\n## Lessons from earlier jobs`), full);
  const files = renderBriefs(briefJob, [briefLesson], on);
  for (const [name, text] of Object.entries(files)) assert.equal(text.includes('## Journey tests'), name === 'brief.md' || name === 'brief-builder.md', name);
  assert.ok((files['brief-builder.md'] ?? '').includes(JOURNEY_SECTION));
  // A job not yet planned gets it too: the list is the project's, not the plan's.
  assert.ok(renderBrief(bareJob, [], on, [], 'builder').includes(JOURNEY_SECTION));
});

test('journey tests: no section when the list is empty or unreadable, and the brief is byte for byte as before (#642)', () => {
  const today = renderBrief(briefJob, [briefLesson], cfg);
  for (const journeyTests of [[], null, 'e2e/**', [3, '']]) {
    const c = configOf(cfg, { journeyTests });
    assert.equal(renderBrief(briefJob, [briefLesson], c), today, JSON.stringify(journeyTests));
    assert.equal(renderBrief(briefJob, [briefLesson], c, [], 'builder'), renderBrief(briefJob, [briefLesson], cfg, [], 'builder'));
  }
});
