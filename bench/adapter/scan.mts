// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the gate's output and diff and secrets scans.
import type { Config } from '../../factory/lib/core/config-types.mts';
import {
  isFlag,
  renderCheck,
  renderCheckOutput,
  scanDiff,
  scanSecrets,
} from '../../factory/lib/core.mts';

/** What of a failing check's output reaches the gate file: its check line, then its "Output of" section. */
export const gateOutput = (checkOutput: string): string => `${renderCheck({ cmd: 'node --test', pass: false, code: 1, ms: 0, out: checkOutput })}\n${renderCheckOutput({ cmd: 'node --test', out: checkOutput }, 'gate-1-main-node-test.log')}`;

/** One finding of the gate's diff scan over a commit: its rule, and whether it flags or blocks. */
export interface CommitFinding {
  rule: string;
  outcome: 'flag' | 'block';
}

export const scanCommit = (diff: string, nameStatus: string, cfg: Config): CommitFinding[] => scanDiff(diff, nameStatus, cfg).findings.map((f) => ({ rule: f.rule, outcome: isFlag(f) ? 'flag' : 'block' }));
export const secretsIn = (text: string): string[] => scanSecrets(text).map((h) => h.rule);
