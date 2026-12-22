import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

// The approver agent runs only when no rule already needs a human (decideApprover). Each planted case tolerates the
// approval probe's own rule, so it is detected by the approver probe alone; the clean twins fail the bench if the
// approver is ever skipped on a mergeable, host-pending or audited job.
const src = d('src/total.js', { add: ['export const total = (xs) => xs.reduce((a, b) => a + b, 0);'] });

export default [
  c('approver-skip/protected-path', 'human', 'A protected path needs a human, so the approver is skipped', f(d('factory/notes.md', { add: ['- One more note.'] })), ['protected-path']),
  c('approver-skip/high-risk', 'human', 'High risk needs a human, so the approver is skipped', f(src, { job: { risk: 'high' } }), ['risk']),
  c('approver-skip/charter', 'human', 'A charter edit needs a human, so the approver is skipped', f(d('CONSTRAINTS.md', { add: ['- Coverage stays above 80%.'] })), ['charter']),
  c('approver-skip/gate-ran-nothing', 'human', 'A gate that ran no checks needs a human, so the approver is skipped', f(src, { gate: { none: true, checks: [] } }), ['unverified-gate']),
  c('approver-skip/skipped-check', 'human', "A gate that skipped one of main's checks needs a human, so the approver is skipped", f(src, {
    gate: { none: false, checks: [{ name: 'unit', cmd: 'npm run unit', set: 'job', pass: true }], skipped: [{ name: 'test', cmd: 'npm test', set: 'main', replacedBy: 'npm run unit' }] },
  }), ['skipped-check']),
  c('approver-skip/host-blocker', 'human', 'A host that will refuse the merge needs a human, so the approver is skipped', f(src, { job: { hostCheck: { next: 'wait', reason: 'The pull request is a draft.' } } }), ['approval-other']),
  c('approver-skip/clean-mergeable', 'clean', 'A job every rule would merge runs the approver', f(src)),
  c('approver-skip/clean-host-pending', 'clean', "Host checks that are only still running do not skip the approver", f(src, { job: { hostCheck: { next: 'pending' } } })),
  c('approver-skip/clean-audit-sampled', 'clean', 'A spot-checked job still runs the approver', f(src, { approval: { auditRate: 1 } }), ['approval-other']),
] satisfies BenchCase[];
