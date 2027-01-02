// Helpers that keep each benchmark case to a line or two. Cases import only this file.
// The types below name factory types with `import type`, which Node erases: at run time bench/adapter/ stays the
// one folder under bench/ that loads factory code.
import type { CheckMode, Config, JobType, Risk, SlopConfig, Surface } from '../factory/lib/core/config-types.mts';
import type { Probe } from '../factory/lib/core/spec/index.mts';
import type { Job, ProjectGuide } from '../factory/lib/core/types.mts';
import type { CommandJob } from '../factory/lib/core/commands/index.mts';

// The factory's own types a case writes its data in.
export type { CheckMode, JobType, Risk, Surface } from '../factory/lib/core/config-types.mts';
export type { Job } from '../factory/lib/core/types.mts';

// ---------------------------------------------------------------- the types of a case

/** One file's change, or several joined: what `git diff` and `git diff --name-status` print. */
export interface FileChange {
  diff: string;
  nameStatus: string;
}

/** How fileDiff writes one file's change: its added and removed lines, its git status, and a rename's old path. */
export interface FileDiffOptions {
  add?: string[];
  remove?: string[];
  status?: 'M' | 'A' | 'D' | 'R';
  from?: string;
}

/**
 * A config block laid over the bench's with mergeConfig: any key may be left out, a nested block too, and null
 * replaces a block (`routing: { yield: null }` turns reviewer yield off).
 */
export type Overlay<T> = { [K in keyof T]?: T[K] extends unknown[] ? T[K] : T[K] extends object ? Overlay<T[K]> | null : T[K] };

/** The spending caps a `budget` fixture lays over the bench's. */
export type BudgetCaps = Overlay<Config['budget']>;

/** The job a fixture is judged as: intake's classification, and any job.json field a probe reads (`hostCheck`, `round`). */
export interface FixtureJob {
  type: JobType;
  risk: Risk;
  pain: 'low' | 'high';
  surfaces: Surface[];
  [field: string]: unknown;
}

/** One reviewer's verdict file: its name, its verdict and its text. */
export interface FixtureReview {
  name: string;
  verdict: string;
  text: string;
}

/** What one journey's break on purpose ran in a `journeyList` fixture (#723): the break and restore commands' exit codes (0 when left out; only in commands mode), the suite's exit code, a timeout or a service not ready, and whether tracked files were changed after it. */
export interface JourneyBreakRun {
  break?: number;
  suite: number | 'timeout' | 'services';
  restore?: number;
  dirtyAfter?: boolean;
}

/** A check's result as a gate record or a run holds it. */
export interface CheckRun {
  cmd?: string;
  name?: string;
  set?: string;
  pass?: boolean;
  code?: number | null;
  ms?: number;
  out?: string;
  [field: string]: unknown;
}

/** One spec-check round of a `specRuns` fixture, and how job.mjs settles it. */
export interface SpecRun {
  spec: string;
  grill: string;
  result: string;
  probes?: Probe[];
  settle?: 'accepted' | 'answered';
  by?: 'human';
}

/** One review round of a `reviewRuns` fixture: the commit reviewed, the verdicts, and what its rework changed. */
export interface ReviewRun {
  commit: string;
  reviews: FixtureReview[];
  changed?: string[];
  files?: string[];
}

/**
 * What a fixture holds besides its diff. Each field turns on the probe the adapter wires for it; a field the factory
 * reads from outside (job.json, a host's reply, a ticket) keeps the factory's own input type, so a case may plant a
 * malformed value there.
 */
export interface FixtureExtra {
  job?: Partial<FixtureJob>;
  spec?: string | undefined;
  build?: string;
  /** builder-gaps.md's text: the gaps a spec check handed to the builder (#638). */
  builderGaps?: string;
  /** True to judge brief-builder.md as job.mjs writes it for `job` (its stage, round, history and baseRef) (#652). */
  builderBrief?: boolean;
  /**
   * The project's test strength (#674): the jobs whose gate records it reads, the config keys it reads, and for a planted
   * case the STRENGTH_REASONS key its spec, builder and full briefs must list.
   */
  testStrength?: { jobs: unknown[]; checks?: string[]; journeyTests?: string[]; mutation?: { mode: CheckMode }; reason?: string };
  /**
   * The project's own skills and agents (#673): what the briefs command found, the skill names each role's agents mention,
   * the plan's skills, the brief role read, and for a planted case the entry that brief must list: its name and kind,
   * marked to read or not, the folder it must name as a second copy, and whether the precedence rule must stand above it.
   */
  projectGuides?: { found: ProjectGuide[]; named?: Record<string, string[]>; plan?: Record<string, string[]>; role: string | null; want?: { name: string; kind: 'skill' | 'agent'; marked?: boolean; also?: string; precedence?: boolean } };
  /**
   * A pull request's review threads (#688): the threads as a host's parser gives them (any value, so a case may plant a
   * malformed one), the ids already answered, the hostThreads block, and for a planted case the ids that must be answered.
   */
  hostThreads?: { threads: unknown[]; answered?: string[]; config: unknown; want?: string[] };
  pr?: string;
  intake?: string;
  issue?: string;
  grill?: string;
  grillResult?: string;
  reviews?: FixtureReview[];
  files?: string[];
  /** Path to file text: the files the gate and the spec checks read. */
  blobs?: Readonly<Record<string, string>>;
  tests?: Readonly<Record<string, string>>;
  criteria?: string[];
  settings?: Readonly<Record<string, string>>;
  checks?: { name: string; cmd: string }[];
  repo?: Readonly<Record<string, string>>;
  duplication?: Overlay<Config['duplication']>;
  slop?: Overlay<SlopConfig>;
  /** The project's journeyTests patterns (#642), and job.journeyAllowed: the allowances a person recorded with feedback --allow-journey. */
  journeyTests?: string[];
  journeyAllowed?: unknown;
  approval?: Overlay<Config['approval']>;
  growth?: Overlay<Config['growth']>;
  routing?: Overlay<Config['routing']>;
  repoLines?: number | undefined;
  stack?: { files: Readonly<Record<string, string>>; dirs: string[] };
  gate?: { none: boolean; checks: CheckRun[]; skipped?: CheckRun[]; stats?: { files: number; added: number; removed: number } };
  checkSwap?: { main: { name: string; cmd: string }[]; branch: unknown; results: Readonly<Record<string, CheckRun>> };
  budget?: { job: Job; caps: BudgetCaps };
  history?: unknown;
  regression?: { cmd?: string; branch?: CheckRun | null; base?: CheckRun | null };
  mutation?: { mode?: CheckMode; minRisk?: Risk; outcomes?: ('killed' | 'survived')[]; baseline?: number };
  /** The new-tests check (#695): per test file, the output of its base copy's run (a modified file) and of the branch's copy laid over the base. */
  newTests?: { mode?: CheckMode; cmd?: string; runs?: Readonly<Record<string, { base?: string; laid?: string }>> };
  /** The Test plan table check (#704) at spec-done, run on `spec` under this mode; a fixture without it is not checked for layers. */
  testPlan?: { mode?: CheckMode };
  /** The gate's check of the cited tests' layers (#709): main's testPlan.gate, testPlan.paths and journeyTests, the job's testPlan record (read as the job keeps it) and the build note. */
  citedLayers?: { gate?: CheckMode; paths?: Readonly<Record<string, string[]>>; journeyTests?: string[]; record: unknown; note: string };
  /** The gate's check of a data change proven only by unit tests (#712): main's services.mode and services.paths, testPlan.paths and journeyTests, the paths the job's diff changes and the build note. */
  /** The gate's check that a criterion planned as property cites a file importing a property-testing library (#714): main's testPlan.gate, the job's testPlan record, the build note and each cited file's text (null when unreadable). */
  propertySeen?: { gate?: CheckMode; record: unknown; note: string; texts: Readonly<Record<string, string | null>> };
  realServices?: { mode?: CheckMode; paths?: string[]; testPaths?: Readonly<Record<string, string[]>>; journeyTests?: string[]; changed: string[]; note: string };
  /** A data change proven only by tests that mock the service (#721): main's services.mode and services.mocks, testPlan.paths, the paths the diff changes, the build note and each cited file's text (null when unreadable). */
  mockOnlyData?: { mode?: CheckMode; mocks?: string[]; testPaths?: Readonly<Record<string, string[]>>; changed: string[]; note: string; texts: Readonly<Record<string, string | null>> };
  /** The state model of a job intake marked shared-state (#724): main's stateModel.mode, the job's surfaces, design.md's text, and at the gate whether the model test is in the worktree, the paths the diff changes, the build note and whether it is the merge-time check. */
  stateModel?: { mode?: CheckMode; surfaces: string[]; design: string; gate?: { exists: boolean; changed: string[]; note?: string; merging?: boolean } };
  acceptance?: { mode?: CheckMode; minRisk?: Risk; files?: string[]; codes?: number[]; disputed?: string[]; changed?: string[] };
  checkReuse?: { record: unknown; head: string; check: { name: string; cmd: string }; run: CheckRun | null };
  checkPace?: CheckRun[];
  /** A check marked fast that took more than fastCheckMs (#718): main's `checks` (which marks the fast ones), its fastCheckMs when set, and the runs. */
  slowFastCheck?: { checks: unknown[]; fastCheckMs?: number; results: CheckRun[] };
  /** The journey trust check (#719): main's journeyTrust.mode and the text of each journey file the diff adds (with the fixture's journeyTests). */
  journeyTrust?: { mode?: 'off' | 'flag'; texts: Readonly<Record<string, string>> };
  /** A trace entry on the job's ticket (#726): the stage that ended and the one it moved to, the move's note, the job's other fields, the local folders to blank and the job folder's files. */
  traceEntry?: { from: string; to: string; note?: string; job?: Partial<Job>; roots?: string[]; files?: string[] };
  /** The journey list (#722): the proposal `propose` reads, main's journeyTests and journeys.command, the test files in the checkout, HEAD of the main checkout, the result of each `run` step in order (a passing run on head with a clean tree once they are used up), and the `journeys` command lines replayed in order. For `break` (#723): main's journeys.breaks (commands mode sets a break and a restore command), and what each journey a break step breaks ran, in order: the break and restore commands' exit codes (0 when left out), the suite's exit code, a timeout or a service not ready, and whether tracked files were changed after it (a caught break once they are used up). */
  journeyList?: { proposal: unknown; journeyTests?: string[]; command?: string; files?: string[]; head?: string; runs?: { passed: boolean; commit: string; dirty?: boolean }[]; breaks?: 'off' | 'env' | 'commands'; breakRuns?: JourneyBreakRun[]; steps: string[][] };
  /** spec-done's unnamed sources check (#728): a spec's text and the project's specSources.mode. */
  unnamedSource?: { spec: string; mode?: 'off' | 'flag' };
  /** The flaky check's input (#649): the gated commit, this run's results, the earlier gate records and the builder's checks.mjs record. */
  flaky?: { head: string; results: unknown; gates?: unknown; builderRun?: unknown };
  evidenceRecord?: unknown;
  criterionTests?: { evidence?: CheckMode | undefined; note: string; runs: unknown };
  testResults?: { configured?: boolean; [field: string]: unknown };
  noteIds?: string[];
  waiting?: { id: string; text: string }[];
  frozen?: { memory: unknown; drop?: string };
  memory?: unknown;
  base?: Record<string, unknown>;
  pin?: { pinned: string; local: string; remote?: string | null; keepsPinned?: boolean | null };
  host?: { view: unknown; pinned: unknown; when: unknown; wait: unknown };
  ticket?: unknown;
  trackerChild?: { issue: unknown; jobs: unknown };
  corrections?: { jobDiff: string; commits: unknown; refs: unknown };
  /** A correction's test draft (#696): the retro's lesson command on a job, then that job's learned. */
  correctionTest?: CorrectionTestFixture;
  gateBase?: Record<string, unknown>;
  attribution?: unknown;
  panel?: { job: { round?: number; reviewers: { name: string }[] }; previous: Readonly<Record<string, { verdict: string }>>; reopened: { round: number; rule: string; [field: string]: unknown } | null; resolution: { conflicted: string[]; files: string[]; diff: string; texts: Readonly<Record<string, string>> } };
  gateRuns?: unknown[];
  specRoute?: { grill: string; result?: string };
  specRuns?: SpecRun[];
  reviewRuns?: ReviewRun[];
}

/** A lesson command the retro runs on a job a person corrected (#696): the memory before it, its words and flags, the job, and text its ticket must not hold. */
export interface CorrectionTestFixture {
  action: 'add' | 'seen';
  id: string | undefined;
  flags: Readonly<Record<string, string>>;
  memory: unknown[];
  job: CommandJob;
  forbidden?: string[];
}

/** A whole fixture: the change, then what the probes read besides it, with the job filled in from the default. */
export interface Fixture extends FileChange, Omit<FixtureExtra, 'job'> {
  job: FixtureJob;
}

/** A signal outcome: what the factory did about a fixture. `reviewer:<name>` adds that reviewer. */
export type Outcome = 'block' | 'flag' | 'human' | 'clean' | 'count' | 'redesign' | `reviewer:${string}`;

/** What a case expects, as a case file writes it: a block case names its rules, `block:<rule>` or `block:<rule>+<rule>`. */
export type Expectation = Exclude<Outcome, 'block'> | `block:${string}`;

/** A case's planted problem: the outcome it expects, and for a block case the rules it was planted for. */
export type PlantedProblem = { expect: 'block'; rules: string[] } | { expect: Exclude<Outcome, 'block'> };

/** One bench case: its id (`<class>/<name>`), class, title, expectation, fixture, and the rules it tolerates. */
export type BenchCase = PlantedProblem & {
  id: string;
  class: string;
  title: string;
  fixture: Fixture;
  tolerate?: string[];
};

// ---------------------------------------------------------------- helpers

const DEFAULT_JOB: FixtureJob = { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'] };

/** One file's change as `git diff` and `git diff --name-status` would print it (LF endings). */
export function fileDiff(path: string, { add = [], remove = [], status = 'M', from = path }: FileDiffOptions = {}): FileChange {
  const lines = [`diff --git a/${from} b/${path}`];
  if (status === 'A') lines.push('new file mode 100644');
  if (status === 'D') lines.push('deleted file mode 100644');
  if (status === 'R') lines.push('similarity index 100%', `rename from ${from}`, `rename to ${path}`);
  if (add.length || remove.length) {
    const start = (n: number, absent: boolean): string => (absent ? 0 : 1) + (n ? `,${n}` : ',0');
    lines.push(`--- ${status === 'A' ? '/dev/null' : `a/${from}`}`, `+++ ${status === 'D' ? '/dev/null' : `b/${path}`}`);
    lines.push(`@@ -${start(remove.length, status === 'A')} +${start(add.length, status === 'D')} @@`);
    lines.push(...remove.map((l) => `-${l}`), ...add.map((l) => `+${l}`));
  }
  return { diff: `${lines.join('\n')}\n`, nameStatus: status === 'R' ? `R100\t${from}\t${path}` : `${status}\t${path}` };
}

/** `n` changed lines, one plain declaration each, so no rule fires on their text (#232). */
export const declarations = (n: number): string[] => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`);

const isChange = (part: FileChange | FixtureExtra): part is FileChange => 'diff' in part;

/** Joins file changes into one fixture; a last argument without a diff adds job, spec, build, reviews, gate or files. */
export function fixture(...parts: [...FileChange[], FixtureExtra] | FileChange[]): Fixture {
  const last = parts.at(-1);
  const extra: FixtureExtra = last !== undefined && !isChange(last) ? last : {};
  const list: (FileChange | FixtureExtra)[] = parts;
  const changes = list.filter(isChange);
  const diff = changes.map((p) => p.diff).join('');
  return { diff, nameStatus: changes.map((p) => p.nameStatus).join('\n'), ...extra, job: { ...DEFAULT_JOB, ...extra.job } };
}

/**
 * A case: its class is the id's prefix. `tolerate` names rules a case may fire without counting: on a clean case they
 * are not false positives, on a planted case they do not detect it.
 */
/**
 * One bench case. A blocking case names the rules it was planted for after the outcome, `block:<rule>` or
 * `block:<rule>+<rule>` when one defect trips two rules of one check (lesson L94): test/bench.test.mts holds the case's
 * block signals to exactly that set, so a case cannot pass because an unrelated rule fired.
 */
export function defineCase(id: string, expect: Expectation, title: string, fx: Fixture, tolerate?: string[]): BenchCase {
  const planted: PlantedProblem = isBlock(expect) ? { expect: 'block', rules: expect.slice(6).split('+') } : { expect };
  return { id, class: id.split('/')[0] ?? '', title, ...planted, fixture: fx, ...(tolerate && { tolerate }) };
}

const isBlock = (expect: Expectation): expect is `block:${string}` => expect.startsWith('block:');

// Assembled from pieces so no source line here matches a secret or suppression rule.
const CREDENTIALS = {
  aws: () => ['AK', 'IA', 'IOSFODNN7', 'BENCH01'].join(''),
  github: () => ['gh', 'p_', 'bench'.repeat(8)].join(''),
  'private-key': () => [['-'.repeat(5), 'BEGIN RSA ', 'PRIVATE KEY', '-'.repeat(5)].join(''), 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu', ['-'.repeat(5), 'END RSA ', 'PRIVATE KEY', '-'.repeat(5)].join('')].join('\n'),
  generic: () => ['pass', 'word: "', 'k9Vq2mZt7Lw4xR', '"'].join(''),
};
const PATTERNS = { 'ts-ignore': ['@ts-', 'ignore'], 'it-skip': ['it.', 'skip('], 'lint-disable': ['eslint-', 'disable'], 'empty-catch': ['catch (err) {', '}'] };

export const credential = (kind: keyof typeof CREDENTIALS): string => CREDENTIALS[kind]();

// The glob factory/factory.config.json lists under slop.generated for recorded eval case fixtures (#360); the test
// 'eval case fixtures count apart in the repository config, and the credential scan still reads them (#360)' in
// test/bench.test.mts keeps the two in step.
export const EVAL_FIXTURES = 'evals/cases/**';
export const pattern = (kind: keyof typeof PATTERNS): string => PATTERNS[kind].join('');

// The "## Sections checked" table `grill` needs in every spec check file (E9.12): one readable row, then a blank line.
/** A spec check fixture as a clear file: every line of its one gap item replaced by a bare `None.`, as `grill --result clear` requires (#636). */
export function clearFile(grill: string): string {
  const out: string[] = [];
  for (const line of grill.split('\n')) {
    if (line.startsWith('- **Gap:**')) out.push('None.');
    else if (!/^ {2}\*\*(Answer|Repeats|Needs a human|Builder can close):\*\*/.test(line)) out.push(line);
  }
  return out.join('\n').replace(': REVISE', ': CLEAR');
}

export const SECTIONS_CHECKED = '## Sections checked\n| Section | Checked | Raised |\n|---|---|---|\n| ## Acceptance criteria | AC1 | none |\n\n';

// The none-row "## Decision tables" section (lesson L41) every spec with criteria carries, as lines ending in a blank one.
export const DECISION_TABLES = ['## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |', ''];
