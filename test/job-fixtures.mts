// The job tests' fixed texts: the spec criteria, build note, pull request description, review, spec check, ticket, lesson and tracker texts the job tests share (split from job.test.mts, #584).

export const PR_DESCRIPTION = "## Summary\n\n### What\nPeople can now switch the app to a dark colour scheme from the settings page.\n\n### Why\nSeveral users asked for it because the bright screen is tiring to read at night.\n\n### How\nThe settings page saves the choice through a new preferences service, and the page reads it on load.\n\n## Component diagram\n\n```mermaid\nflowchart LR\n  ui[Settings page]:::changed --> api[Preferences service]:::added\n  api --> store[(User store)]:::unchanged\n```\n\n## Sequence diagram\n\n```mermaid\nsequenceDiagram\n  actor User\n  User->>Settings page: turns on dark mode\n  Settings page-->>User: page switches to dark\n```\n\n## Tests\n- Saving and reading the preference: automated tests.\n- Switching themes in the browser: checked by hand.\n";

// The one criterion every test spec has, and a build note that proves it. CRITERIA carries the Self-check row and
// the none-row Decision tables section spec-done asks for (lessons L39 and L41); BARE_CRITERIA is the criterion
// alone, and UNTRACED_CRITERIA and UNDECIDED_CRITERIA each leave out one of the two.
export const BARE_CRITERIA = '\n## Acceptance criteria\n- [ ] AC1: the file exists.\n';
export const SELF_CHECK = '\n## Self-check\n\n| Criterion | Traced through | Excludes |\n|---|---|---|\n| AC1 | `a.txt` | none |\n';
const DECISION_TABLES = '\n## Decision tables\n\n| Table | Throws | Overlap |\n|---|---|---|\n| none | the tests classify nothing | does not apply |\n';
export const CRITERIA = `${BARE_CRITERIA}${SELF_CHECK}${DECISION_TABLES}`;
export const UNTRACED_CRITERIA = `${BARE_CRITERIA}${DECISION_TABLES}`;

export const BUILD_NOTE = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Verified by hand: the test reads the committed file back.\n';
export const review = (verdict: string, detail: string): string => `# Review, round 1: ${verdict.toUpperCase()}\n\n${detail}\n\n${verdict === 'fail' ? `## Findings\n### [major] ${detail}\n- **Repeats:** no\n` : ''}## What I checked\nThe diff.\n`;

// The lens sections (#482) a spec needs for the security, privacy and architecture reviewers a job has, each answered.
export const LENS_ANSWERS = {
  security: '\n## Security lens\n\n- Who may call it: only the person running the CLI.\n- Untrusted input: none; the change reads no outside input.\n- Secrets: none; it reads no credentials.\n',
  privacy: '\n## Privacy lens\n\n- Personal data: none; it reads no data about a person.\n- Where it goes: nowhere outside the repository.\n- How long it is kept: as long as the file it changes.\n',
  architecture: '\n## Architecture lens\n\n- Boundary crossed: none; the change stays in one module.\n- Owner of new state: the module it changes.\n- Dependency direction: it adds no dependency.\n',
};

// The "## Sections checked" table every spec check file needs (E9.12), followed by one empty line.
export const SECTIONS_CHECKED = '## Sections checked\n| Section | Checked | Raised |\n|---|---|---|\n| ## Acceptance criteria | AC1 | none |\n\n';
// A spec check file in the template's format, with a Probes beyond table and the closing line.
export const READABLE_GRILL = `# Spec check, round 1: REVISE\n\n## Verdict\nOne gap, settled by the code.\n\n${SECTIONS_CHECKED}## Questions for a human\nNone.\n\n`
  + '## Gaps the spec writer should close\n- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Repeats:** no\n  **Needs a human:** no\n\n'
  + '## Claims checked\nThe claim about `src/app.js` holds.\n\n## Probes beyond the spec\n\n| Probe | Input | Expected |\n|---|---|---|\n'
  + '| list empty | `first([])` | pass |\n\nRESULT: result=revise summary="one gap"\n';
// Job 30's shape: `gap:` under Claims checked reads as a field label, so the factory cannot read the file.
export const UNREADABLE_CLAIM = 'Accepted limit, not a gap: old jobs keep their files.';
export const UNREADABLE_GRILL = READABLE_GRILL.replace('The claim about `src/app.js` holds.', UNREADABLE_CLAIM);
// A clear spec check: no item under either heading, as `grill --result clear` requires (#636).
export const CLEAR_GRILL = READABLE_GRILL.replace(': REVISE', ': CLEAR').replace('One gap, settled by the code.', 'No gap.')
  .replace('- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Repeats:** no\n  **Needs a human:** no\n', 'None.\n').replace('result=revise summary="one gap"', 'result=clear summary="no gap"');
// Readable, with one gap only a person can settle.
export const HUMAN_GRILL = READABLE_GRILL.replace('**Needs a human:** no', '**Needs a human:** yes, scope');

// Lesson L10: a spec naming a skip rule (afterGrill) with a Boundary probes section that passes.
export const PROBED_SPEC = '# Spec\n\n## Plan\nChange `afterGrill`.\n\n## Boundary probes\n\n- S1: `<n:n> rows`\n\n| Probe | Input | Expected |\n|---|---|---|\n'
  + '| S1 missing | none | hold |\n| S1 twice | two | hold |\n| S1 stray | extra | hold |\n| n=0 | 0 rows | hold |\n| n=max | 9999 rows | pass |\n' + CRITERIA;
export const PROBES_BEYOND = '## Probes beyond the spec\n\n| Probe | Input | Expected |\n|---|---|---|\n| n=-1 | -1 rows | hold |\n';

// A Root cause section that passes missingRootCause (#108), to follow CRITERIA in a bug job's spec.
export const ROOT_CAUSE = '\n## Root cause\n\n- Reproduction: reading a.txt before the job writes it fails with ENOENT.\n- Cause: the reader opens a.txt without checking that the file exists.\n- Why the fix removes it: the job now writes a.txt before the reader runs, so the reader always finds it.\n';

// A spec check file in the marked format: one gap with this answer and this marker.
export const markedGrill = (answer = 'Use the default.', marker = 'no') => `# Spec check, round 2: REVISE\n\n${SECTIONS_CHECKED}## Questions for a human\nNone.\n\n## Gaps the spec writer should close\n- **Gap:** something.\n  **Answer:** ${answer}\n  **Repeats:** no\n  **Needs a human:** ${marker}\n`;

// ---------------------------------------------------------------- local splits

export const TICKET_BODY = 'Build this piece; it is done when its acceptance checks pass.';
export const tk = (key: string, title: string, dependsOn: string[] = []) => ({ key, title, body: TICKET_BODY, dependsOn });

// ---------------------------------------------------------------- pre-scoped tickets: a local split's child may skip intake

/** A ticket as tickets.json holds it, with the classification a pre-scoped one carries. */
interface TicketInput {
  key: string;
  title: string;
  body: string;
  dependsOn: string[];
  classification?: { type: string; risk: string; pain: string; surfaces: string[] };
}
export const PRESCOPED_TICKETS: TicketInput[] = [
  { key: 'api', title: 'Billing API', body: TICKET_BODY, dependsOn: [], classification: { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] } },
  { key: 'docs', title: 'Billing docs', body: TICKET_BODY, dependsOn: [], classification: { type: 'feature', risk: 'medium', pain: 'high', surfaces: ['docs'] } },
  { key: 'ui', title: 'Billing page', body: TICKET_BODY, dependsOn: [] },
];

// ---------------------------------------------------------------- usage and cost

// Synthetic transcript lines; nothing is copied from a real transcript.
let clock = 0;
export const tline = (id: string, { model = 'claude-opus-5-5', input = 1000, output = 2000, cacheRead = 3000, cacheWrite = 4000, text = 'ok', version }: { model?: string; input?: number; output?: number; cacheRead?: number; cacheWrite?: number; text?: string; version?: string } = {}) => JSON.stringify({
  type: 'assistant', timestamp: new Date(Date.UTC(2026, 11, 1, 0, 0, ++clock)).toISOString(), ...(version === undefined ? {} : { version }),
  message: { id, model, content: [{ type: 'text', text }], usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite } },
});

// markedGrill with this Repeats: value on its one gap.
export const repeatGrill = (repeats: string, marker = 'no') => markedGrill('Use the default.', marker).replace('**Repeats:** no', `**Repeats:** ${repeats}`);

// An "## Earlier gaps" table with these rows, after a blank line.
export const earlierTable = (...rows: string[]) => `\n## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n${rows.map((row) => `${row}\n`).join('')}`;

// Recurring lessons wait for a check (#152).
export const FORMAT_LESSON = 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.';
export const PARSE_LESSON = 'Never write a second date parser; use parseDate from src/lib/parse.js instead.';

export const WAITS = (id: string, n: number, kind: string) => `Lesson ${id} has now gone wrong ${n} times. Advice is not working: it now waits for a check (${kind}), and the spec check must answer it on every job whose brief carries it.`;

// A spec check with a row for lesson L1 under "## Lessons waiting for a check".
export const withLessonRow = (grill: string, result = 'met') => grill.replace('## Probes beyond the spec', `## Lessons waiting for a check\n| Lesson | Result | Reason |\n|---|---|---|\n| L1 | ${result} | the spec names formatDate as the only formatter |\n\n## Probes beyond the spec`);

// ---------------------------------------------------------------- the fake tracker drives the lifecycle (#129)

// Fixture FT1: ready ticket 7, ticket 8 waiting on it, ticket 9 claimed by another factory, and closed ticket 10.
export const FT1 = {
  next: 100,
  tickets: [
    { id: 7, title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 8, title: 'Add b', body: 'Depends on #7', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 9, title: 'Add c', body: '', url: null, open: true, labels: ['factory', 'factory:running'], comments: [] },
    { id: 10, title: 'Old', body: '', url: null, open: false, labels: ['factory'], comments: [] },
  ],
  calls: [],
};
