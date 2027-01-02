// Types more than one core module shares. Types only: nothing here exists at run time, so every import of this file
// is `import type` and Node never loads it.

/** One finding of the secrets scan. */
export interface SecretHit {
  rule: string;
  line?: number | null;
}

/** The secrets scan as a module is given it: the hits in one text. */
export type SecretScan = (text: string) => SecretHit[];

/** One entry of a job's history: the stage it entered, when, who moved it and why. */
export interface HistoryEntry {
  at?: string;
  stage?: string;
  by?: string;
  note?: string;
}

/** One check the gate ran. */
export interface GateCheck {
  set?: string;
  cmd?: string;
  pass?: boolean;
  code?: number | null;
  ms?: number;
  /** A failed run's failing test names, when they could be read (#649). */
  failing?: string[];
  /** How the run rates for an agent (rateCheck, #658); a record from before #658 has none. */
  rating?: CheckRating;
}

/**
 * One check run's rating (rateCheck, #658): its speed band (null when its time cannot be read), and for a failed run
 * what its failure shows (null for a run that passed).
 */
export interface CheckRating {
  speed: 'fast' | 'slow' | 'too-slow' | null;
  failure: 'tests' | 'values' | 'location' | 'unreadable' | null;
}

/**
 * How far a project's checks can verify a job (rateTestStrength, #674): `weak`, `fair` or `strong`, with each reason
 * as a fixed sentence, the weak ones first. Advisory: it reaches the spec, builder and approver briefs and status, and
 * decides nothing.
 */
export interface TestStrength {
  level: 'strong' | 'fair' | 'weak';
  reasons: string[];
}

/**
 * A skill or agent file in one of a project's own folders (#673), as the briefs command found it: its kind, its name
 * (the front matter's, else the folder's or file's), the front matter's description or null, its absolute path and the
 * project folder it is in (one of PROJECT_SKILL_FOLDERS or PROJECT_AGENT_FOLDERS).
 */
export interface ProjectGuide {
  kind: 'skill' | 'agent';
  name: string;
  description: string | null;
  path: string;
  folder: string;
}

/**
 * What the briefs list under "## Project skills and agents" (#673): the project's skills and agents found, and for each
 * brief role the skill names its factory agents' own `## Skills` sections mention.
 */
export interface ProjectGuides {
  found: ProjectGuide[];
  named: Record<string, string[]>;
}

/** The gate's last run on a job. */
export interface LastGate {
  round?: number;
  head?: string;
  base?: string;
  checks?: GateCheck[];
  /** The diff's size, whether no check was configured, and the checks a replacement skipped. */
  stats?: { files: number; added: number; removed: number };
  none?: boolean;
  skipped?: unknown[];
  /** The attribution check's counts, and the regression, mutation, acceptance and criterion tests records when they ran. */
  attribution?: unknown;
  regression?: unknown;
  mutation?: unknown;
  acceptance?: unknown;
  /** The new-tests check's record (#695): how many new tests passed on the base code without the change. */
  newTests?: unknown;
  /** The cited tests' layers record (#709): the gate mode, the counts and each criterion's verdict. */
  testLayers?: unknown;
  /** The data change record (#712): the mode, the verdict and the data paths the diff touched. */
  dataChange?: unknown;
  /** The state model record (#724): `{ mode, test, verdict }`, whether the model test design-done recorded is present, missing or untouched. */
  stateModel?: unknown;
  criterionTests?: unknown;
  /** The checks that both failed and passed on `head` (#649): `[{ cmd, set, failing }]`, there only when one did. */
  flaky?: unknown;
  /** Set when the gate merged the base (merged), re-checked a merge (rechecked), or stopped on a base conflict (conflict). */
  merged?: unknown;
  rechecked?: boolean;
  conflict?: boolean;
}

/**
 * A job as job.json holds it. Only the fields a typed module reads are named; the rest are `unknown` until the module
 * that owns them is typed. Every field is optional because job.json is read from disk, where an older factory or a
 * hand may have written it.
 */
export interface Job {
  id?: string;
  issue?: number | string | null;
  url?: string | null;
  title?: string;
  type?: string | null;
  risk?: string | null;
  stage?: string;
  round?: number;
  specRound?: number;
  gateFailures?: number;
  updatedAt?: string;
  history?: HistoryEntry[];
  verdicts?: Record<string, Record<string, JobVerdict>>;
  /** The approval decision: who made it (the approver, a human, or code), what was recommended and why, and the round it is for. */
  approval?: { decidedBy?: string; recommendation?: string | null; reason?: string; escalations?: unknown[]; round?: number; at?: string };
  planApproved?: boolean;
  mergedBy?: string;
  pr?: { number?: number | null; url?: string | null; pushed?: { head: string; at: string } | null } | null;
  lastGate?: LastGate;
  record?: JobRecordState;
  createdAt?: string;
  /** For a child of a local split: the parent job's id and the ticket's key. */
  parent?: string;
  ticket?: string;
  /** For a split parent: its tickets. */
  tickets?: { key: string; title?: string; body?: string; dependsOn?: string[]; classification?: unknown }[];
  /** The job's worktree folder; null for a finished job another instance shared and this one adopted or restored. */
  worktree?: string | null;
  /** Who a job in needs-human waits on, and why it was blocked; both null once it moves on. */
  waitingFor?: string | null;
  blockedReason?: string | null;
  /** The stage the job was in before its last move. */
  prevStage?: string | null;
  /** Whether the job owes the factory a lesson: 'pending', 'none', or what the learn command recorded. */
  learn?: string | null;
  /** The tracker claim this instance holds on the ticket (team.claim). */
  claim?: JobClaim;
  /** The job's branch, the base branch it was cut from, and the ref it merges into (origin/<base> for a job with a pull request). */
  branch?: string;
  base?: string;
  baseRef?: string;
  /** The failures recorded along the way (recordMistake), and the sloppy work code checks caught (recordSloppy). */
  mistakes?: unknown[];
  sloppyWork?: unknown[];
  /** The spec rounds whose spec check was settled, each `{ round, how, at }`. */
  settledSpecRounds?: unknown[];
  /** How many times the job was rebuilt on a moved base. */
  baseRounds?: number;
  /** What the host said of the pull request at approve or merge (decideHostMerge), and the wait for its checks once a merge was approved. */
  hostCheck?: { at: string; when: string; next: string; rule: string | null; reason: string | null; nextStep: string | null; blockers: string[]; note: string | null };
  checksWait?: { by?: string; since?: string };
  /** The size of the merged commit's tree (repoSizeFrom). */
  repoSize?: { commit: string; files: number; lines: number; binary: number; at: string };
  /** The accepted spec's Test plan (#704): `{ mode, form, layers, problems, specRound }`, each criterion's layers under `layers`. */
  testPlan?: unknown;
  /** The state model design-done recorded for a job intake marked shared-state (#724): `{ test, rules }`, the model test's path and the rule count. */
  stateModel?: unknown;
  /** The history length when the ticket last got a trace entry (#726); a command that adds history after it ended a stage event. */
  traced?: number;
  [field: string]: unknown;
}

/** A reviewer's verdict on one round, as job.mjs records it: the commit it reviewed, and the findings it repeated on a fail. */
export type JobVerdict = {
  verdict?: string;
  at?: string;
  summary?: string;
  commit?: string | null;
  repeated?: unknown[];
};

/** A tracker claim a job holds: the instance that posted it and the nonce that names its comment. */
export interface JobClaim {
  instance: string;
  nonce: string;
}

/** A job's published record, as job.mjs saves it in `job.record`. */
export interface JobRecordState {
  decisionAt?: string | null;
  at?: string;
  branch?: string;
  commit?: string | null;
  pushed?: boolean;
  link?: string | null;
  withheld?: unknown[];
  pending?: boolean;
  error?: string | null;
}

/** One entry of a pull request's check rollup, in GitHub's words. */
export interface RollupCheck {
  name: string;
  status: 'COMPLETED' | 'IN_PROGRESS';
  conclusion?: string;
}

/** A pull or merge request as decideHostMerge reads it, in GitHub's field names, whatever the host. */
export interface PullView {
  state: string;
  headRefOid: string | null;
  mergeable: 'CONFLICTING' | 'MERGEABLE';
  mergeStateStatus: string;
  reviewDecision: string;
  statusCheckRollup: RollupCheck[];
  /** True when the host itself says unresolved threads block the merge (GitLab's `discussions_not_resolved`). */
  threadsBlock?: boolean;
  /** The pull request's review threads, added by the job program when it read them for a blocked merge. */
  reviewThreads?: HostThread[];
}

/**
 * Who wrote a review thread: a person, the host's own review agent, or an app. A kind is `person` only when the host's
 * answer says so in its own type field; anything it does not say is `app`.
 */
export type ThreadAuthorKind = 'person' | 'host-agent' | 'app';

/**
 * One review thread on a pull or merge request, the same shape on every host. `text` is the first comment's words and
 * is untrusted: it is never shown, stored in job state or put in a brief. `path` and `line` are null for a thread that
 * is not on a line; `canResolve` says whether the factory may resolve it. The author's `login` is the host's unique
 * handle for the account (a GitHub login, a GitLab username, an Azure DevOps identity id), the only thing trust is
 * matched on; `name` is a display name for messages only, never matched, or null.
 */
export interface HostThread {
  id: string;
  author: { login: string | null; name: string | null; kind: ThreadAuthorKind };
  path: string | null;
  line: number | null;
  outdated: boolean;
  resolved: boolean;
  canResolve: boolean;
  text: string;
  at: string | null;
}
