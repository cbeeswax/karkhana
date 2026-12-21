// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { azureConfigProblems } from './azure.mts';
import { jiraConfigProblems } from './jira.mts';
import { LINE_BREAKERS } from './base.mts';
import type { AdapterName, CodeHostType, Config, ContractsMode, JobType, PermissionMode, Risk, RunnerConfig, Stage, StageChoice, Surface, TrackerType } from './config-types.mts';
import { dig, isOneOf, isPlain } from './values.mts';

// Pure logic for the factory: no I/O, no git, no GitHub. Everything here is unit tested.

export const STAGES: readonly Stage[] = ['intake', 'decompose', 'design', 'spec', 'grill', 'acceptance', 'build', 'gate', 'review', 'approve', 'needs-human', 'merged', 'rejected', 'split'];
export const TERMINAL: readonly Stage[] = ['merged', 'rejected', 'split'];
export const RISKS: readonly Risk[] = ['low', 'medium', 'high'];
export const SURFACES: readonly Surface[] = ['ui', 'api', 'data', 'pii', 'auth', 'infra', 'deps', 'perf', 'docs', 'logic'];
export const TYPES: readonly JobType[] = ['feature', 'bug', 'refactor', 'docs', 'chore', 'spike'];
export const LESSON_AGENTS: readonly string[] = ['all', 'intake', 'design', 'spec', 'grill', 'builder', 'reviewers', 'approver'];
/** Readers that get a brief cut down to their own stage. Any other reader (approver, decompose) reads the full brief.md. */
export const BRIEF_ROLES: readonly string[] = ['intake', 'design', 'spec', 'grill', 'builder', 'reviewers'];

export const DEFAULT_CONFIG: Config = {
  label: 'factory',
  baseBranch: null,
  concurrency: 3,
  maxRounds: 3,
  maxBaseRounds: 3, // rounds opened by a base conflict at merge time, before the next such conflict goes to a human
  hostWaitMinutes: 30, // how long an approved merge waits for the host's checks that are still running; 0 turns waiting off
  maxGateFailures: 5,
  worktreeDir: '.factory/worktrees',
  comments: true,
  setup: null,
  checks: [],
  // For bug jobs (the regression check): a shell command that runs only the test files put in place of `{files}`, and the
  // globs that pick those files from the paths the branch adds or changes (null: slop.testPaths). null cmd: the check does not run.
  regression: { cmd: null, paths: null },
  // The mutation check (#487): for a job at or above minRisk, up to max mutants of the added lines, each run against the
  // branch's test files through regression.cmd (which must take {files}). A mutant no test catches is listed in the gate
  // file: for the reviewers under 'flag', a gate failure under 'block'. 'off' runs nothing.
  mutation: { mode: 'off', minRisk: 'medium', max: 5 },
  // Acceptance tests (#488): for a feature, bug or refactor job at or above minRisk, the factory-acceptance agent writes one
  // test per acceptance criterion from the spec and the interface, before the build, into the job folder. The gate runs
  // them through regression.cmd: a failing one is for the reviewers under 'flag', a gate failure under 'block'.
  acceptance: { mode: 'off', minRisk: 'high' },
  planReview: 'high-pain',
  specReview: true,
  maxSpecRounds: 2,
  maxAutoAnswers: 2,
  // From spec round 2 the spec check reads only the sections that changed, unless more than this share of the lines did.
  grill: { fullReadAbove: 0.4 },
  // The size of spec.md in bytes, which every later stage reads whole (#471): over budget, spec-done records sloppy work
  // and lists the largest sections; over ceiling, it refuses the spec (specSize).
  specSize: { budget: 32000, ceiling: 64000 },
  // When a job comes back to the spec writer or the builder, NEXT: names the earlier run to continue (resumeDecision).
  resume: { enabled: true, maxIdleMinutes: 4, maxContextTokens: 120000 },
  // The context pack spec-done writes for the spec check, the builder, the reviewers and the approver: its size cap in UTF-8 bytes; 0 turns it off.
  contextPack: { maxBytes: 40000 },
  // The repo atlas job.mjs atlas writes to .factory/atlas.json and each job reads as atlas.md: its rendered size cap in UTF-8 bytes; 0 turns the atlas off.
  atlas: { maxBytes: 40000 },
  // Research notes (job.mjs note): how many days a note stays fresh after it was last verified (a note's own freshDays overrides it), and the size cap, in UTF-8 bytes, of the fresh notes each job's notes.md shows; 0 turns delivery off.
  notes: { freshDays: 90, maxBytes: 8000 },
  // profile.md (#470): the project's languages, test layout, checks, naming, tool settings, commit style and large files,
  // written once per job from the base's files; 0 turns it off (projectProfile).
  profile: { maxBytes: 3000 },
  // Human corrections (#469): how many days after a merge a person's commit that changes the job's lines is recorded as
  // a human-correction mistake and sends the job back to the retro; 0 turns the scan off (correctionWindowDays).
  // ignoreAuthors (#502): code-host accounts whose pull request comments are a tool's output, not a person's judgement;
  // a login ending in [bot] is always left out.
  learning: { correctionWindowDays: 14, ignoreAuthors: ['github-actions', 'copilot-pull-request-reviewer', 'dependabot', 'renovate', 'codecov', 'sonarqubecloud'] },
  models: {
    intake: 'fable',
    decompose: 'opus',
    design: 'opus',
    spec: 'opus',
    grill: 'opus',
    builder: 'opus',
    approver: 'opus',
    planner: 'fable',
    reviewer: { low: 'sonnet', medium: 'sonnet', high: 'opus' },
  },
  routing: {
    always: ['code', 'qa'],
    security: { minRisk: 'medium', surfaces: ['auth', 'data', 'api', 'infra', 'deps'] },
    privacy: { surfaces: ['pii', 'data'] },
    ui: { surfaces: ['ui'], reviewers: ['ux', 'ui'] },
    doubt: { minRisk: 'high' },
    architecture: { minRisk: 'high', pain: 'high', types: ['refactor'] },
    performance: { surfaces: ['perf'] },
    // The gate adds the simplification reviewer when the diff has at least this many changed lines (the gate's count: added plus removed, slop.generated left out). null turns it off.
    simplification: { minLines: 600 },
    // The gate sends a job back to design, spec and a human plan review when its diff adds one of these surfaces the job did not have (decideReroute's added.redesign). [] turns it off.
    redesign: { surfaces: ['data'] },
    // Who reviews a round that only resolved a conflict with a moved base (see decidePanel).
    conflictOnly: ['code'],
    // Skip a reviewer that has caught almost nothing on this project (#485): on a job at or below maxRisk, a built-in
    // reviewer not in keep with at least minRuns verdicts here and a fail rate at or below maxFailRate is left out,
    // except on a sampled auditRate share of jobs. null turns it off.
    yield: { minRuns: 40, maxFailRate: 0.01, maxRisk: 'medium', auditRate: 0.25, keep: ['code', 'security', 'privacy'] },
    // The project's own reviewers (#483): name -> trigger { always, minRisk, surfaces, types }; each one's rules are in
    // factory/custom/reviewers/<name>.md, and it runs as the factory-reviewer-custom agent. {} has none.
    custom: {},
  },
  // Which paths touch which surface. When a job is planned, its expected files' surfaces feed the designTriggers surfaces trigger. The gate adds a surface (and the reviewers it routes) that the job's classification (intake's or a pre-scoped ticket's) missed.
  // Matching ignores case. Only keys in SURFACES count; a project's list replaces the default for that surface.
  surfacePaths: {
    deps: ['**/package.json', '**/package-lock.json', '**/npm-shrinkwrap.json', '**/pnpm-lock.yaml', '**/yarn.lock',
      '**/requirements*.txt', '**/pyproject.toml', '**/poetry.lock', '**/Pipfile', '**/Pipfile.lock',
      '**/go.mod', '**/go.sum', '**/Cargo.toml', '**/Cargo.lock', '**/Gemfile', '**/Gemfile.lock',
      '**/pom.xml', '**/build.gradle', '**/build.gradle.kts', '**/*.csproj', '**/packages.config',
      '**/composer.json', '**/composer.lock'],
    data: ['**/migrations/**', '**/migrate/**', '**/*.sql', '**/schema.prisma', '**/db/schema.*'],
    auth: ['**/auth/**', '**/authn/**', '**/authz/**', '**/oauth/**', '**/login/**', '**/session/**', '**/sessions/**',
      '**/*auth.*', '**/*session.*'],
    infra: ['.github/workflows/**', '.gitlab-ci.yml', '.circleci/**', '**/Jenkinsfile', '**/Dockerfile', '**/Dockerfile.*',
      '**/*.dockerfile', '**/docker-compose*.yml', '**/docker-compose*.yaml', '**/compose.yml', '**/compose.yaml',
      '**/*.tf', '**/terraform/**', '**/k8s/**', '**/helm/**'],
    ui: ['**/*.css', '**/*.scss', '**/*.sass', '**/*.less', '**/*.html', '**/*.jsx', '**/*.tsx', '**/*.vue',
      '**/*.svelte', '**/components/**', '**/templates/**'],
    docs: ['**/*.md', '**/*.mdx', '**/*.rst', '**/*.adoc', '**/docs/**'],
  },
  // The fast lane (decideFastLane): a job of one of these types, risk and pain low, docs only, gets no design stage (unless
  // designTriggers adds one), no spec check (unless frontPage adds it to a docs job) and one reviewer; a bug that recurred
  // (decideRecurrence) gets the design stage too. At the gate each changed path must match `paths` and none
  // of `exclude` (behaviour-bearing prose).
  fastLane: {
    types: ['docs', 'chore'],
    paths: ['**/*.md', '**/*.mdx', '**/*.rst', '**/*.adoc'],
    exclude: ['.github/**', '**/.*/**', '**/agents/**', '**/commands/**', '**/skills/**', '**/prompts/**', '**/AGENTS.md', '**/AGENTS.override.md',
      '**/CLAUDE.md', '**/GEMINI.md', '**/SKILL.md', '**/*.agent.md', '**/*prompt.md', '**/*.instructions.md'],
  },
  // What kind of job it is decides how it is built. `design: 'auto'` runs the design stage when the job is not low risk or
  // is expensive to reverse; a design trigger (designTriggers) adds it whatever `design` says.
  playbooks: {
    feature: {
      design: 'auto',
      approach: 'Build the smallest version that meets every acceptance criterion, test-first, in thin slices that each leave the project working.',
      skills: { design: ['api-and-interface-design', 'codebase-design', 'domain-modeling'], spec: ['spec-driven-development', 'planning-and-task-breakdown'], builder: ['incremental-implementation', 'test-driven-development', 'tdd', 'source-driven-development', 'codebase-design'] },
    },
    bug: {
      design: false,
      approach: 'Reproduce it first. Write a failing test that captures the bug, find the root cause, and make the smallest fix that addresses the cause and not the symptom. The failing test stays as the regression test. The gate runs the test files you add or change on the base code, where they must fail, and on the branch, where they must pass. Do not refactor or add features along the way.',
      skills: { design: ['diagnosing-bugs', 'codebase-design'], spec: ['debugging-and-error-recovery', 'diagnosing-bugs'], builder: ['debugging-and-error-recovery', 'diagnosing-bugs', 'test-driven-development', 'tdd'] },
    },
    refactor: {
      design: 'auto',
      approach: 'Behaviour must not change. Before touching the code, make sure tests pin down what it does today, and add characterisation tests where they do not. Move in small steps that keep the tests green. No new features, no fixes to bugs you find: file those separately.',
      skills: { design: ['codebase-design', 'api-and-interface-design'], builder: ['code-simplification', 'codebase-design', 'incremental-implementation'] },
    },
    docs: {
      design: false,
      specCheck: false,
      always: ['code'],
      approach: 'Verify every statement against the code as it is now: run the commands, open the files. Write for the reader who has to act on it. Do not change behaviour.',
      skills: { builder: ['documentation-and-adrs', 'domain-modeling', 'writing-for-agents'] },
    },
    chore: {
      design: false,
      specCheck: false,
      approach: 'Change only what the task names. For a dependency or tool upgrade, read the changelog for breaking changes, upgrade one thing at a time, and let the full check suite prove nothing else moved.',
      skills: { builder: ['deprecation-and-migration', 'source-driven-development', 'ci-cd-and-automation'] },
    },
    spike: {
      design: false,
      specCheck: false,
      autoMerge: false,
      approach: 'This is an experiment to answer a question, not production code. Build the quickest thing that answers it, say clearly what you learned and what is fake or missing, and keep it behind a flag or in its own folder. A human decides whether any of it is kept.',
      skills: { builder: ['prototype', 'research'] },
    },
  },
  // Recurring bugs (decideRecurrence): a bug already fixed escalateAt times gets a design stage and a plan review (0: never); a file at least commonFileJobs merged jobs changed is not a related-job link.
  recurrence: { escalateAt: 2, commonFileJobs: 5 },
  memory: { maxLessonsInBrief: 12, promoteAfter: 3, sampleCleanJobs: 0.1, retroBatch: 10, retireAfterJobs: 30 },
  // The ticket tracker is the human interface: a trusted person can answer a waiting job in a ticket comment.
  tracker: { commandPrefix: '/factory', trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'], type: 'github' },
  // Where pull requests are opened, read and merged; hostChoice checks both types.
  codeHost: { type: 'github' },
  approval: {
    autoMerge: false,
    mergeMethod: 'squash',
    auditRate: 0.2,
    escalateRisk: ['high'],
    escalatePaths: ['**/migrations/**', '**/billing/**', '**/auth/**', '.github/**', 'factory/**', '.claude/**'],
  },
  // The product charter: durable intent files at the repository root, matched case-insensitively. The brief
  // lists the ones on the base branch, and any change to one needs a human (decideApproval). [] turns it off.
  charter: ['PRODUCT.md', 'DESIGN.md', 'CONSTRAINTS.md', 'GLOSSARY.md', 'CONTEXT.md', 'docs/adr/**'],
  // Front-page files: root globs, case ignored. A docs job whose expected files include one gets the spec check, even in the
  // fast lane, and its spec check's questions go to a human (planJob, autoAnswerHeld). [] turns it off.
  frontPage: ['README.md'],
  // A job whose classification, expected files or issue text hits one of these gets the design stage and a human plan review,
  // whatever its type, risk, pain or lane (decideDesignTriggers). [] turns that trigger off; a list with any invalid entry
  // falls back to its default.
  designTriggers: {
    paths: [],
    surfaces: ['data', 'auth'],
    keywords: ['schema change', 'schema changes', 'schema migration', 'schema migrations', 'database schema', 'database migration',
      'database migrations', 'alter table', 'drop table', 'drop column', 'add column', 'rename column'],
  },
  // Function contracts (#446): 'public' gates changed public JS, TS, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift functions and classes on a Requires/Ensures block, 'all' also
  // widens what the agents write and check, 'off' turns the gate check, the brief section and the agents' rules off (contractsMode).
  contracts: 'public',
  // Strict compiler settings: 'block' fails a TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift change whose compiler or type checker runs with
  // its safety checks off, or that no check runs; 'flag' reports the same as warnings; 'off' skips it (strictCompilerMode).
  strictCompiler: 'block',
  // Criterion tests: 'block' fails a build whose note proves a criterion with a test that did not run and pass in the
  // gate's checks, or cites a test file with no test name; 'flag' reports the same as warnings; 'off' skips it
  // (evidenceMode, criterionEvidence).
  evidence: 'block',
  slop: {
    mode: 'fail',
    maxDiffLines: 800,
    // The hard limit on the diff (diffCeiling below); null means twice maxDiffLines, which is only a target.
    diffCeiling: null,
    maxNewFileLines: 500,
    ignorePaths: [],
    generated: ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', '**/*.lock', '**/*.snap', '**/dist/**', '**/*.min.*'],
    testPaths: ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/tests/**', '**/__tests__/**', '**/test_*.py', '**/*_test.go', '**/*.test-d.*', '**/*.spec-d.*'],
    // A project's own rules on added lines (compileSlopRules); patterns run on the linear matcher, never on V8's engine.
    rules: [],
  },
  // Names that decide whether a job skips a human, a reviewer or a stage (lesson L10), and the Markdown readers
  // whose output those decisions read (this replaces lesson L8). A spec or diff naming one, or a spec whose Plan names a function and its file where one of them uses it (planCallers), needs Boundary probes.
  // Hand-maintained: a new function or config key that decides a skip, or a new reader of the factory's Markdown, must be added here.
  probes: {
    anchors: [
      'afterGrill',
      'autoAnswerHeld',
      'parseGrill',
      'acceptRecommendations',
      'maxAutoAnswers',
      'needsPlanReview',
      'planReviewAhead',
      'planReview',
      'decideApproval',
      'decideApprover',
      'escalatePaths',
      'escalateRisk',
      'autoMerge',
      'auditRate',
      'function route(',
      'routing',
      'decidePanel',
      'roundReviewers',
      'conflictOnly',
      'afterReviews',
      'decideBaseCheck',
      'decideHeadPin',
      'roundsUsed',
      'maxBaseRounds',
      'decideHostMerge',
      'hostWaitMinutes',
      'waitingOnChecks',
      'jobRules',
      'combineRuleSets',
      'decideGateBase',
      'planJob',
      'specCheck',
      'specReview',
      'REVIEW_CONTRACT.md',
      'missingBoundaryProbes',
      'missingProbesBeyond',
      'ruleAnchors',
      'grillOutline',
      'grillItem',
      'grillItems',
      'grillLabels',
      'GRILL_HEADINGS',
      'NONE_LINE',
      'beyondConflict',
      'conflictRegions',
      'hunkInside',
      'parseBoundaryProbes',
      'fullPassingRun',
      'decideReplacement',
      'summarizeTestOutput',
      'summaryBlock',
      'SUMMARY_LINE',
      'OPTIONAL_COUNTS',
      'normalise',
      'hashFraction',
      'autoAnswerCount',
      'path:factory.config.json',
      'probeTable',
      'readTag',
      'probeCoverage',
      'specAnchors',
      'diffAnchors',
      'anchorHits',
      'codeSpans',
      'tableCells',
      'looksLike',
      'DECLARATION',
      'EXPECTED',
      'grillPaths',
      'probeKey',
      'INVISIBLE',
      'NEW_PROBE',
      'COUNT_NAME',
      'commentedLines',
      'GRILL_TITLE',
      'GRILL_HEADING',
      'CLAIM_HELD',
      'ABSOLUTE_PATH',
      'HEADING_LIKE',
      'SETEXT',
      'blankCode',
      'anchorList',
      'isIdent',
      'DIFF_PATH',
      'MARKS',
      'lastReviewed',
      'decideReviewRanges',
      'reviewRange',
      'charterFiles',
      'touchedPaths',
      'surfacesFromPaths',
      'decideReroute',
      'surfacePaths',
      'GRILL_RESULT',
      'grillFormatProblems',
      'MECHANICAL_KINDS',
      'RESOLVERS',
      'classifyBaseConflict',
      'resolveImportList',
      'BENCH_MARKERS',
      'BENCH_HEADLINE',
      'BENCH_OUTPUTS',
      'resolveHeadline',
      'completeRegeneration',
      'needsRegeneration',
      'benchPresent',
      'decideLoopStall',
      'specSubstance',
      'reviewFindings',
      'repeatsValue',
      'promotionOf',
      'retroBatch',
      'waitingLessonsFor',
      'missingLessonRows',
      'missingSectionsChecked',
      'grillItemId',
      'countedSpecRounds',
      'earlierGrillItems',
      'earlierGapAnswers',
      'restatedSettledItems',
      'listedEarlierItems',
      'decideSpecScope',
      'specSectionDiff',
      'touchedSections',
      'fullReadAbove',
      'decideTicketIntake',
      'acceptedPlan',
      'classificationProblems',
      'decideReworkScope',
      'documentCitations',
      'citationBlobPaths',
      'contradictedCitations',
      'unbackedRunClaims',
      'RUNNER_WORDS',
      'RUN_EVIDENCE',
      'specCriteria',
      'noteItems',
      'itemEvidence',
      'sectionLines',
      'sectionBody',
      'fenced',
      'checkReview',
      'validatePrDescription',
      'missingIoTrace',
      'missingSelfCheck',
      'sectionTable',
      'missingTestImpact',
      'missingNullSafety',
      'missingDocImpact',
      'missingDecisionTables',
      'decideFastLane',
      'fastLane',
      'decideTrackerChildIntake',
      'lessonSet',
      'extendLessonSet',
      'readLessonSet',
      'planCallers',
      'callerSourcePaths',
      'ioTraceSteps',
      'frontPage',
      'frontPageGlobs',
      'frontPageFiles',
      'isArchived',
      'archiveLessons',
      'missingKnownGaps',
      'knownGapsPath',
      'missingRootCause',
      'missingLensAnswers',
      'designTriggers',
      'decideDesignTriggers',
      'decideRecurrence',
      'escalateAt',
      'reviewFindingDetails',
      'scoreEvalAttempt',
      'RUNNER_COMMANDS',
      'allowedRunnerCommand',
      'autoPick',
      'contracts',
      'contractFindings',
      'strictCompiler',
      'strictnessFindings',
    ],
    // Steps of the job.mjs merge and gate flow (lesson L14). A spec naming one needs a "## I/O trace" step naming it.
    traceAnchors: [
      'tryMerge',
      'doMerge',
      'openPr',
      'commands.verdict',
      'commands.merge',
      'commands.queue',
      'commands.split',
      'commands.gate',
      'runGate',
      'blockJob',
      'comment(',
      'resolveGateConflict',
      'regenerateBench',
      'restoreGateWrites',
    ],
    // Names whose whole value or order a test in test/ or bench/ asserts (lesson L91). A spec whose ## Plan names one
    // needs a "## Tests that change" row for it. Hand-maintained: a name joins when a spec check finds an assertion on it that a spec missed.
    testAnchors: [
      'probes.anchors',
      'probes.traceAnchors',
      'probes.testAnchors',
      'parseGrill',
      'checkReview',
      'SLOPPY_WORK_KINDS',
      'CHECK_KINDS',
    ],
    // Phrases that say a function never throws (lesson L78). A spec line outside the exempt sections that holds one
    // ties the functions it names in code spans; each owes null and [null] calls in the criteria and no destructured signature.
    // Off by default: null and [null] are JavaScript inputs, so a JavaScript or TypeScript project opts in by listing
    // phrases, as this repository's factory/factory.config.json does.
    throwClaims: [],
    // Names whose behaviour the project's documentation describes line by line (lesson L51): a command file, or a
    // function whose result a command refuses on or writes. A spec whose first ## Plan section names one needs a
    // "## Docs that change" section. Off by default: the software factory lists its own in factory/factory.config.json.
    // Hand-maintained: a name joins when a spec check finds a documentation line that a spec missed for it.
    docAnchors: [],
    // The document whose "## Known gaps" section records the limits a spec accepts (lesson L119), relative to the repository root. Off by default (null): every installed project receives a copy of the factory's own factory/DESIGN.md, so a project opts in, as this repository's factory/factory.config.json does.
    knownGaps: null,
    // Tools whose handling of an input a spec may claim (lesson L68): a criterion, Decisions row or Assumption saying one
    // accepts, rejects, parses, renders or treats something needs a "## Tool probes" row with the command run and its output.
    tools: ['mermaid', 'yaml', 'markdown', 'github', 'gitlab', 'git', 'eslint', 'prettier', 'tsc', 'node', 'npm'],
  },
  collect: { label: 'factory:triage', autoQueue: false, maxPerRun: 5, sources: [] },
  // The backlog planner (#385, plannerChoice): off by default. An idle queue offers a planning run; code picks one eligible issue.
  planner: { enabled: false, autoPick: false, priorityLabels: ['priority:P1', 'priority:P2', 'priority:P3'], skipLabels: ['factory:shelved', 'wontfix'], roadmap: null, maxBytes: 60000 },
  skills: {
    autoInstall: true,
    installer: 'npx -y skills add',
    // Named by some agents and used when a person already has them; never installed by the factory.
    optional: ['review-architecture', 'review-performance', 'review-privacy', 'review-security', 'humanize-writing'],
    sources: [
      {
        source: 'addyosmani/agent-skills',
        claudePlugin: 'agent-skills@addy-agent-skills',
        skills: [
          'spec-driven-development', 'planning-and-task-breakdown', 'interview-me', 'doubt-driven-development',
          'incremental-implementation', 'test-driven-development', 'source-driven-development',
          'debugging-and-error-recovery', 'frontend-ui-engineering', 'git-workflow-and-versioning',
          'code-review-and-quality', 'code-simplification', 'security-and-hardening',
          'accessibility-engineering', 'browser-testing-with-devtools', 'shipping-and-launch',
          'api-and-interface-design', 'documentation-and-adrs', 'performance-optimization', 'deprecation-and-migration',
          'constraint-driven-development', 'observability-and-instrumentation', 'ci-cd-and-automation', 'context-engineering',
        ],
      },
      {
        source: 'mattpocock/skills',
        skills: ['grilling', 'software-factory', 'tdd', 'codebase-design', 'domain-modeling', 'diagnosing-bugs', 'code-review', 'prototype', 'research', 'writing-for-agents'],
      },
    ],
  },
  // USD per million tokens, from the published page on `asOf`. A project that changes a rate changes
  // `asOf` and `source` with it. claude-haiku-5-5 is left out on purpose: its price depends on each
  // request's prompt size, which one flat rate cannot express, so its tokens show as unpriced.
  // A top-level number (`opus: 15`) is a legacy flat rate, used only for legacy records.
  pricing: {
    source: 'https://platform.claude.com/docs/en/about-claude/pricing',
    asOf: '2026-12-06',
    models: {
      'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16 },
      'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 },
      'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4 },
    },
  },
  // Spending caps (budgetSettings) in `unit`: weighted tokens (TOKEN_WEIGHTS), or usd at the rates above. Per job by
  // type and risk, and per checkout per UTC day and month; `runs` limits agent runs per job and per day. null is off,
  // and every limit is off here; a project turns them on in its config.
  budget: { unit: 'tokens', warnAt: 0.8, job: { default: { low: null, medium: null, high: null } }, instance: { day: null, month: null }, runs: { job: null, day: null } },
  dashboard: { port: 4317 },
  // Duplicated code (#504): a run of minLines or more meaningful added lines that already exists in another tracked
  // source file. 'flag' reports it in the gate file as a warning, 'block' fails the gate, 'off' skips it.
  duplication: { mode: 'flag', minLines: 6 },
  // Code growth against the spec's size estimate (growthOf). overFactor and minExcess report, not gate; budget gates at approval (#510).
  // growth.budget (#510): the most lines the repository may hold; over it, a job that adds lines needs a human at approval. null: off.
  growth: { overFactor: 2, minExcess: 150, budget: null },
  // The headless orchestrator (node factory/bin/run.mjs, runnerChoice): the CLI adapter, the CLI to run (null: the
  // adapter's own name on PATH), the permission mode of every agent run, minutes per run by stage, and a spending cap per run.
  runner: { adapter: 'claude-code', command: null, permissionMode: 'auto', timeoutMinutes: { default: 45, build: 120 }, maxBudgetUsd: null, stages: {}, reviewerFamily: 'any' },
};

/** The tracker and code host implementations a project may choose with `tracker.type` and `codeHost.type` (hostChoice). */
export const TRACKER_TYPES: readonly TrackerType[] = ['github', 'fake', 'jira', 'gitlab', 'azure'];
export const CODE_HOST_TYPES: readonly CodeHostType[] = ['github', 'gitlab', 'azure'];

/**
 * The tracker and code host a config chooses: `{ tracker, codeHost, problems }`. An absent type (or a block that is not a
 * plain object) reads as `github`; a value outside its list gives null and one problem naming the key, the allowed
 * values and the value as JSON on one line. A jira tracker also needs its tracker.jira block (jiraConfigProblems), and an
 * azure tracker or code host the azure block (azureConfigProblems).
 * Never throws for a JSON value.
 */
export function hostChoice(cfg: unknown): { tracker: TrackerType | null; codeHost: CodeHostType | null; problems: string[] } {
  const problems: string[] = [];
  const pick = <T extends string>(block: string, allowed: readonly T[]): T | 'github' | null => {
    const value = dig(cfg, block, 'type');
    if (value === undefined) return 'github';
    if (isOneOf(allowed, value)) return value;
    problems.push(`${block}.type must be one of: ${allowed.join(', ')} (it is ${JSON.stringify(value).replace(LINE_BREAKERS, ' ')}).`);
    return null;
  };
  const tracker = pick('tracker', TRACKER_TYPES);
  if (tracker === 'jira') problems.push(...jiraConfigProblems(dig(cfg, 'tracker')));
  const codeHost = pick('codeHost', CODE_HOST_TYPES);
  if (tracker === 'azure' || codeHost === 'azure') problems.push(...azureConfigProblems(cfg, { codeHost: codeHost === 'azure' }));
  return { tracker, codeHost, problems };
}

const CONTRACT_MODES: readonly ContractsMode[] = ['off', 'public', 'all'];

/**
 * The project's function-contract mode.
 * Requires: nothing; any JSON value is read.
 * Ensures: returns cfg.contracts when it is exactly 'off', 'public' or 'all', and 'public' otherwise, so a typo never turns the check off.
 */
export function contractsMode(cfg: unknown): ContractsMode {
  const value = isPlain(cfg) ? cfg.contracts : undefined;
  return isOneOf(CONTRACT_MODES, value) ? value : 'public';
}

/**
 * What is wrong with the `contracts` key, for job.mjs's start-up check.
 * Requires: nothing; any JSON value is read.
 * Ensures: returns [] for a missing key or one of the three modes, else one problem naming the value as JSON on one line.
 */
export function contractsConfigProblems(cfg: unknown): string[] {
  const value = isPlain(cfg) ? cfg.contracts : undefined;
  if (value === undefined || isOneOf(CONTRACT_MODES, value)) return [];
  return [`contracts must be one of: ${CONTRACT_MODES.join(', ')} (it is ${JSON.stringify(value).replace(LINE_BREAKERS, ' ')}).`];
}

/** The CLI adapters the headless orchestrator can start agents with (runner.adapter; factory/lib/adapters.mjs). */
export const ADAPTER_NAMES: readonly AdapterName[] = ['claude-code', 'codex', 'copilot', 'gemini', 'grok', 'kiro'];
const PERMISSION_MODES: readonly PermissionMode[] = ['auto', 'acceptEdits', 'dontAsk'];
const TIMEOUT_STAGES: readonly string[] = ['intake', 'decompose', 'design', 'spec', 'grill', 'acceptance', 'build', 'review', 'approve'];
const CONTROL = new RegExp(LINE_BREAKERS.source);

/**
 * The headless orchestrator's settings: `{ runner, problems }`. Each invalid entry falls back to its own default and
 * gives one problem naming the key and the value as JSON on one line; keys other than the five are ignored. Never
 * throws for a JSON value.
 */
/** The runner settings that are one value each, picked the same way. */
type RunnerScalar = 'adapter' | 'command' | 'permissionMode' | 'maxBudgetUsd' | 'reviewerFamily';

export function runnerChoice(cfg: unknown): { runner: RunnerConfig; problems: string[] } {
  const problems: string[] = [];
  const shown = (v: unknown): string => JSON.stringify(v).replace(LINE_BREAKERS, ' ');
  const defaults = DEFAULT_CONFIG.runner;
  const given = isPlain(cfg) && cfg.runner !== undefined ? cfg.runner : {};
  if (!isPlain(given)) {
    problems.push(`runner must be an object (it is ${shown(given)}).`);
    return { runner: structuredClone(defaults), problems };
  }
  const pick = <K extends RunnerScalar>(key: K, valid: (v: unknown) => v is RunnerConfig[K], message: string | ((v: unknown) => string)): RunnerConfig[K] => {
    const v = given[key];
    if (v === undefined) return defaults[key];
    if (valid(v)) return v;
    problems.push(typeof message === 'function' ? message(v) : `runner.${key} ${message} (it is ${shown(v)}).`);
    return defaults[key];
  };
  const adapter = pick('adapter', (v): v is AdapterName => isOneOf(ADAPTER_NAMES, v), `must be one of: ${ADAPTER_NAMES.join(', ')}`);
  const command = pick('command', (v): v is string | null => v === null || (typeof v === 'string' && v !== '' && !CONTROL.test(v)), 'must be null or a non-empty string without control characters');
  const permissionMode = pick('permissionMode', (v): v is PermissionMode => isOneOf(PERMISSION_MODES, v), (v) => (v === 'bypassPermissions'
    ? 'runner.permissionMode cannot be bypassPermissions: an unattended agent must not skip every permission check. Use auto, acceptEdits or dontAsk.'
    : `runner.permissionMode must be one of: ${PERMISSION_MODES.join(', ')} (it is ${shown(v)}).`));
  const timeoutMinutes = { ...defaults.timeoutMinutes };
  const minutes = given.timeoutMinutes;
  if (minutes !== undefined && !isPlain(minutes)) problems.push(`runner.timeoutMinutes must be an object of minutes by stage (it is ${shown(minutes)}).`);
  for (const [key, v] of isPlain(minutes) ? Object.entries(minutes) : []) {
    if (key !== 'default' && !TIMEOUT_STAGES.includes(key)) problems.push(`runner.timeoutMinutes has an unknown key ${JSON.stringify(key).replace(LINE_BREAKERS, ' ')}; use default or a stage: ${TIMEOUT_STAGES.join(', ')}.`);
    else if (typeof v === 'number' && v > 0 && v <= 1440) timeoutMinutes[key] = v;
    else problems.push(`runner.timeoutMinutes.${key} must be a number of minutes above 0 and at most 1440 (it is ${shown(v)}).`);
  }
  const maxBudgetUsd = pick('maxBudgetUsd', (v): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0), 'must be null or a number above 0');
  const stages = stageChoices(given.stages, problems);
  const reviewerFamily = pick('reviewerFamily', (v): v is 'any' | 'different' => isOneOf(REVIEWER_FAMILY, v), `must be one of: ${REVIEWER_FAMILY.join(', ')}`);
  const runner: RunnerConfig = { adapter, command, permissionMode, timeoutMinutes, maxBudgetUsd, stages, reviewerFamily };
  const models = isPlain(cfg) && isPlain(cfg.models) ? mergeConfig(DEFAULT_CONFIG.models, cfg.models) : DEFAULT_CONFIG.models;
  problems.push(...reviewerFamilyProblems(runner, models));
  return { runner, problems };
}

// ------------------------------------------------ the CLI and model of each stage (#126)

const REVIEWER_FAMILY: readonly ('any' | 'different')[] = ['any', 'different'];
const STAGE_KEYS: readonly string[] = ['adapter', 'command', 'model'];
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/;

/**
 * `runner.stages`, checked: a stage of TIMEOUT_STAGES maps to `{ adapter?, command?, model? }`, run by that CLI with
 * that model in a headless run instead of `runner.adapter` and `models`. Each invalid entry is dropped with one problem.
 */
function stageChoices(given: unknown, problems: string[]): Record<string, StageChoice> {
  if (given === undefined) return {};
  const shown = (v: unknown): string => JSON.stringify(v).replace(LINE_BREAKERS, ' ');
  if (!isPlain(given)) {
    problems.push(`runner.stages must be an object of stages (it is ${shown(given)}).`);
    return {};
  }
  const out: Record<string, StageChoice> = {};
  for (const [stage, v] of Object.entries(given)) {
    const at = `runner.stages.${shown(stage).slice(1, -1)}`;
    if (!TIMEOUT_STAGES.includes(stage)) { problems.push(`${at} is not a stage; use one of: ${TIMEOUT_STAGES.join(', ')}.`); continue; }
    if (!isPlain(v)) { problems.push(`${at} must be an object with adapter, command or model (it is ${shown(v)}).`); continue; }
    const bad = Object.keys(v).find((k) => !STAGE_KEYS.includes(k));
    if (bad !== undefined) { problems.push(`${at} has an unknown key ${shown(bad)}; use adapter, command or model.`); continue; }
    if (v.adapter !== undefined && !isOneOf(ADAPTER_NAMES, v.adapter)) { problems.push(`${at}.adapter must be one of: ${ADAPTER_NAMES.join(', ')} (it is ${shown(v.adapter)}).`); continue; }
    if (v.command !== undefined && !(typeof v.command === 'string' && v.command !== '' && !CONTROL.test(v.command))) { problems.push(`${at}.command must be a non-empty string without control characters (it is ${shown(v.command)}).`); continue; }
    if (v.model !== undefined && !(typeof v.model === 'string' && MODEL_NAME.test(v.model))) { problems.push(`${at}.model must be a model name (it is ${shown(v.model)}).`); continue; }
    // The entry's own keys, in the order it wrote them.
    const choice: StageChoice = {};
    for (const key of Object.keys(v)) {
      if (key === 'adapter' && isOneOf(ADAPTER_NAMES, v.adapter)) choice.adapter = v.adapter;
      else if (key === 'command' && typeof v.command === 'string') choice.command = v.command;
      else if (key === 'model' && typeof v.model === 'string') choice.model = v.model;
    }
    out[stage] = choice;
  }
  return out;
}

/** The parts of a runner block stageRun reads, for a block that has not been checked. */
interface RunnerParts {
  adapter?: unknown;
  command?: unknown;
  stages?: unknown;
}

/**
 * Which CLI and model run one usage stage in a headless run: `{ adapter, command, model }`. A `runner.stages` entry
 * wins; without one the stage runs on `runner.adapter` with `model`, the model its `models` slot names. A stage on
 * another CLI with no command of its own runs that CLI's default command.
 */
export function stageRun(runner: RunnerConfig, model: string, usageStage: string): { adapter: AdapterName; command: string | null; model: string };
export function stageRun(runner: RunnerParts, model: unknown, usageStage: string): { adapter: unknown; command: unknown; model: unknown };
export function stageRun(runner: RunnerParts, model: unknown, usageStage: string): { adapter: unknown; command: unknown; model: unknown } {
  const stages = runner.stages;
  const s = isPlain(stages) && Object.hasOwn(stages, usageStage) ? stages[usageStage] : {};
  const adapter = dig(s, 'adapter') ?? runner.adapter;
  const command = dig(s, 'command') ?? (adapter === runner.adapter ? runner.command : null);
  return { adapter, command, model: dig(s, 'model') ?? model };
}

/**
 * The family a model name belongs to, read from the name: `claude` (Claude Code's aliases too), `openai`, `gemini`,
 * `grok`, or null when the name says nothing. Used only for the reviewer family rule.
 */
export function modelFamily(model: unknown): 'claude' | 'openai' | 'gemini' | 'grok' | null {
  if (typeof model !== 'string') return null;
  const m = model.toLowerCase();
  if (/^(?:opus|sonnet|haiku|fable)(?:$|[-.\d])|claude/.test(m)) return 'claude';
  if (/^(?:gpt|o\d|codex)|openai/.test(m)) return 'openai';
  if (m.includes('gemini')) return 'gemini';
  if (m.includes('grok')) return 'grok';
  return null;
}

/**
 * With `runner.reviewerFamily` set to `different`, one problem for each reviewer model in the builder's model family,
 * or whose family its name does not tell: reviewers then judge the build with eyes trained differently from the
 * builder's. `any`, the default, checks nothing, since a project with one CLI has one family.
 */
export function reviewerFamilyProblems(runner: unknown, models: unknown): string[] {
  if (!isPlain(runner) || runner.reviewerFamily !== 'different' || !isPlain(models)) return [];
  const builder = stageRun(runner, models.builder, 'build').model;
  const reviewers = [...new Set(Object.values(isPlain(models.reviewer) ? models.reviewer : {}).map((m) => stageRun(runner, m, 'review').model))];
  const problems: string[] = [];
  const family = modelFamily(builder);
  if (family === null) return [`runner.reviewerFamily is different, but the builder's model ${JSON.stringify(builder)} names no family the factory knows.`];
  for (const r of reviewers) {
    const f = modelFamily(r);
    if (f === null) problems.push(`runner.reviewerFamily is different, but the reviewer model ${JSON.stringify(r)} names no family the factory knows.`);
    else if (f === family) problems.push(`runner.reviewerFamily is different, but the reviewer model ${JSON.stringify(r)} is in the builder's family (${family}, ${JSON.stringify(builder)}); give review another CLI and model in runner.stages.review.`);
  }
  return problems;
}

/** `over` laid on `base`: objects merge key by key, and anything else, a list included, replaces what was there. */
export function mergeConfig(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  if (Array.isArray(base) || Array.isArray(over)) return over;
  if (isPlain(base) && isPlain(over)) {
    const out: Record<string, unknown> = { ...base };
    for (const k of Object.keys(over)) out[k] = k in base ? mergeConfig(base[k], over[k]) : over[k];
    return out;
  }
  return over;
}

// Stack presets (#117). A preset is ordinary config a new install adds when it recognises the project's stack.
// Django (#369) is the second and .NET (#370) the third.
// `detect(facts)` and `config(facts)` read StackFacts, { files: { <path>: <text> }, dirs: [<probe path>] }, which
// install.mjs reads for the paths stackReads names: every preset's probes, the root files its rootGlobs match, and the
// paths its follow(facts) lists from those; stackPreset passes them only those paths.

