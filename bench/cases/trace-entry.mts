import { credential, defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// #726: each stage event leaves a short trace entry on the job's ticket, quoting what an agent or a person wrote.
// Planted: a reason holding a token, a home folder on Windows and on Linux, a mention, a closing keyword, an approval
// reason with a secret, a blocked reason with a mention and a reason far over the cap. Clean: an intake reason, a spec
// round, a gate failure naming its check, a review round with its verdicts and a person's plain feedback.
const entry = (from: string, to: string, note?: string, extra: Omit<NonNullable<Fixture['traceEntry']>, 'from' | 'to' | 'note'> = {}): Fixture => f({ traceEntry: { from, to, ...(note !== undefined && { note }), ...extra } });
const WIN_HOME = ['C:', 'Users', 'dana', 'work', 'notes.txt'].join('\\');
const NIX_HOME = ['', 'home', 'dana', 'src', 'app.js'].join('/');

export default [
  c('trace-entry/secret-in-reason', 'count', 'An intake reason holding a token is withheld from the entry', entry('intake', 'spec', `use ${credential('github')} to test`)),
  c('trace-entry/windows-home', 'count', 'A reason naming a Windows home folder has it blanked', entry('intake', 'spec', `copied from ${WIN_HOME}`)),
  c('trace-entry/linux-home', 'count', 'A rejection note naming a Linux home folder has it blanked', entry('spec', 'rejected', `see ${NIX_HOME} for the old code`)),
  c('trace-entry/mention', 'count', 'A reason that mentions a person cannot notify them', entry('intake', 'spec', 'as @dana asked in the standup')),
  c('trace-entry/closing-keyword', 'count', 'A reason with a closing keyword cannot close or link a ticket', entry('intake', 'spec', 'Closes #12 and fixes #13')),
  c('trace-entry/secret-in-approval', 'count', "An approver's reason holding a credential is withheld", entry('approve', 'merged', undefined, { job: { approval: { recommendation: 'merge', decidedBy: 'approver', reason: `all passed; ${credential('generic')}` }, mergedBy: 'factory' } })),
  c('trace-entry/mention-in-block', 'count', 'A blocked reason that mentions a person cannot notify them', entry('build', 'needs-human', 'stopped', { job: { blockedReason: 'waiting on @ops-team for access' } })),
  c('trace-entry/over-long-reason', 'count', 'A reason far over the cap is cut and says so', entry('intake', 'spec', 'word '.repeat(200))),
  c('trace-entry/clean-intake', 'clean', 'A plain intake reason is quoted as given', entry('intake', 'spec', 'small change to one parser', { job: { type: 'feature', risk: 'low' }, files: ['intake.md'] })),
  c('trace-entry/clean-spec', 'clean', 'A spec round sent to the spec check', entry('spec', 'grill', undefined, { files: ['spec.md'] })),
  c('trace-entry/clean-gate-fail', 'clean', 'A failed gate names its failing check and no log', entry('gate', 'build', 'gate failed (1)', { job: { lastGate: { round: 1, checks: [{ cmd: 'npm test', pass: false }, { cmd: 'npm run lint', pass: true }] } }, files: ['gate-1.md'] })),
  c('trace-entry/clean-review', 'clean', 'A review round lists each verdict with its summary', entry('review', 'approve', undefined, { job: { verdicts: { 1: { code: { verdict: 'pass', summary: 'fine' }, qa: { verdict: 'pass', summary: 'covers the criteria' } } } } })),
  c('trace-entry/clean-feedback', 'clean', "A person's plain feedback moves the job on", entry('needs-human', 'build', 'human feedback 2', { files: ['feedback-2.md'] })),
] satisfies BenchCase[];
