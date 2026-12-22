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
}

/** The gate's last run on a job. */
export interface LastGate {
  round?: number;
  head?: string;
  base?: string;
  checks?: GateCheck[];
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
  type?: string;
  risk?: string;
  stage?: string;
  round?: number;
  specRound?: number;
  gateFailures?: number;
  updatedAt?: string;
  history?: HistoryEntry[];
  verdicts?: Record<string, Record<string, { verdict?: string }>>;
  approval?: { decidedBy?: string };
  planApproved?: boolean;
  mergedBy?: string;
  pr?: { number?: number | null; url?: string | null };
  lastGate?: LastGate;
  record?: { decisionAt?: string };
  createdAt?: string;
  /** For a child of a local split: the parent job's id and the ticket's key. */
  parent?: string;
  ticket?: string;
  /** For a split parent: its tickets. */
  tickets?: { key: string; title?: string; dependsOn?: string[] }[];
  /** The job's worktree folder. */
  worktree?: string;
  /** Who a job in needs-human waits on, and why it was blocked; both null once it moves on. */
  waitingFor?: string | null;
  blockedReason?: string | null;
  [field: string]: unknown;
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
}
