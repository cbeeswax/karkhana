// The claims table's counts, for the scorecard (#530 part 1).
import {
  CLAIMS,
  claimCounts,
} from '../../factory/lib/core.mts';

/** How many kinds of claim a stage can make, and how many the factory treats each way. */
export interface ClaimSummary {
  total: number;
  checked: number;
  counted: number;
  shape: number;
  overridden: number;
  trusted: number;
}

export const claimSummary = (): ClaimSummary => ({ total: CLAIMS.length, ...claimCounts() });
