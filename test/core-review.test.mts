// Tests of factory/lib/core/review.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_DECISION_TITLE,
  DEFAULT_CONFIG,
  afterGrill,
  afterReviews,
  decideApproval,
  decideApprover,
  isCodeDecision,
  mergeConfig,
  renderCodeDecision,
  roundsUsed,
  specSubstance,
} from '../factory/lib/core.mts';
import {
  A,
  B,
  CR,
  LF,
  SPEC_BASE,
  SPEC_REWORDED,
  at,
  cfg,
  check,
  firstRecord,
  noAudit,
  probe,
  specOf,
  withoutRecord,
} from './core-shared.mts';
import { untyped } from './untyped.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { ApprovalConfig, ApprovalJob, ReviewJob, ReviewVerdict } from '../factory/lib/core/review.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';

/** Is `x` a whole config, as mergeConfig over a whole config gives one: an object with every key DEFAULT_CONFIG has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** `base` with `over` laid on it by mergeConfig, checked to be a whole config. */
const merged = (base: unknown, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};
/** `x` without its `record` field, as withoutRecord gives it, for a value of any type. */
const dropRecord = (x: unknown): unknown => (isPlain(x) ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'record')) : x);
/** Is `x` a job the approval rules read: an object with a string id? */
const isApprovalJob = (x: unknown): x is ApprovalJob => isPlain(x) && typeof x.id === 'string';


test('afterReviews: waits, passes, reworks, then gives up', () => {
  const reviewers = [{ name: 'code' }, { name: 'qa' }];
  const v = (verdict: string): ReviewVerdict => ({ verdict });
  assert.deepEqual(dig(afterReviews({ round: 1, reviewers, verdicts: { 1: { code: v('pass') } } }, cfg), 'pending'), ['qa']);
  assert.equal(dig(afterReviews({ round: 1, reviewers, verdicts: { 1: { code: v('pass'), qa: v('pass') } } }, cfg), 'stage'), 'approve');
  const rework = afterReviews({ round: 1, reviewers, verdicts: { 1: { code: v('fail'), qa: v('pass') } } }, cfg);
  assert.equal(dig(rework, 'stage'), 'build');
  assert.equal(dig(rework, 'round'), 2);
  assert.deepEqual(dig(rework, 'failed'), ['code']);
  assert.equal(dig(afterReviews({ round: 3, reviewers, verdicts: { 3: { code: v('fail'), qa: v('pass') } } }, cfg), 'stage'), 'needs-human');
});

test('roundsUsed: which rounds count against maxRounds and which against maxBaseRounds', () => {
  for (const [job, want] of [
    [{ round: 1 }, { review: 1, base: 0 }], [{ round: 3 }, { review: 3, base: 0 }], [{ round: 4, baseRounds: 3 }, { review: 1, base: 3 }],
    [{ round: 3, baseRounds: 2 }, { review: 1, base: 2 }], [{ round: 3, baseRounds: undefined }, { review: 3, base: 0 }],
  ]) assert.deepEqual(roundsUsed(job), want, JSON.stringify(job));
  for (const job of [{ round: 3, baseRounds: 3 }, { round: 3, baseRounds: -1 }, { round: 3, baseRounds: 1.5 }, { round: 3, baseRounds: null }, { round: 3, baseRounds: '1' }, { round: 0 }, { round: '2' }, {}, null, undefined]) {
    assert.deepEqual(roundsUsed(job), { review: NaN, base: NaN }, String(JSON.stringify(job)));
  }
});

test('afterReviews: base-conflict rounds do not use up review rounds, and an unreadable count or cap goes to a human', () => {
  const failJob = (job: { round: number; baseRounds?: unknown }): ReviewJob => ({ reviewers: [{ name: 'code' }], verdicts: { [job.round]: { code: { verdict: 'fail' } } }, ...job });
  const failing = (job: { round: number; baseRounds?: unknown }, c: Pick<Config, 'maxRounds'> = cfg) => afterReviews(failJob(job), c);
  assert.deepEqual(dropRecord(failing({ round: 4, baseRounds: 2 })), { done: true, stage: 'build', failed: ['code'], round: 5 });
  assert.deepEqual(dropRecord(failing({ round: 5, baseRounds: 2 })), { done: true, stage: 'needs-human', failed: ['code'], reason: 'Still failing review after 3 review rounds (round 5): code' });
  assert.equal(dig(failing({ round: 3, baseRounds: 0 }), 'reason'), 'Still failing review after 3 review rounds (round 3): code');
  const unreadable = (round: number) => `Still failing review at round ${round}, and the review round cap (maxRounds) or the job's count of base-conflict rounds cannot be read: code`;
  const { maxRounds: _dropped, ...noCap } = cfg;
  assert.deepEqual(dropRecord(untyped(afterReviews, failJob({ round: 1 }), noCap)), { done: true, stage: 'needs-human', failed: ['code'], reason: unreadable(1) });
  assert.equal(dig(failing({ round: 3, baseRounds: 3 }), 'reason'), unreadable(3));
  assert.equal(dig(failing({ round: 3, baseRounds: null }), 'reason'), unreadable(3));
  assert.equal(dig(untyped(afterReviews, failJob({ round: 3, baseRounds: 1 }), { ...cfg, maxRounds: '3' }), 'reason'), unreadable(3));
  assert.equal(dig(failing({ round: 2, baseRounds: 1 }, { ...cfg, maxRounds: 1 }), 'reason'), 'Still failing review after 1 review rounds (round 2): code');
  assert.equal(dig(failing({ round: 1, baseRounds: 0 }, { ...cfg, maxRounds: 0 }), 'reason'), 'Still failing review after 1 review rounds (round 1): code');
  assert.deepEqual(dig(failing({ round: 1 }, { ...cfg, maxRounds: 1000 }), 'round'), 2);
  assert.deepEqual(dig(failing({ round: 3, baseRounds: 2 }), 'round'), 4);
});

test('approval: the agent can escalate but cannot override the rules', () => {
  const job = { id: 'j1', risk: 'low', lastGate: { none: false } };
  assert.equal(decideApproval({ job, recommendation: 'merge', files: ['src/a.js'] }, noAudit).merge, true);
  assert.equal(decideApproval({ job, recommendation: 'escalate', files: ['src/a.js'] }, noAudit).merge, false);
  assert.equal(decideApproval({ job: { id: 'j1', risk: 'high' }, recommendation: 'merge', files: [] }, noAudit).merge, false);
  assert.equal(decideApproval({ job, recommendation: 'merge', files: ['db/migrations/1.sql'] }, noAudit).merge, false);
  assert.equal(decideApproval({ job, recommendation: 'merge', files: ['factory/bin/job.mjs'] }, noAudit).merge, false);
  assert.equal(decideApproval({ job, recommendation: 'merge', files: [] }, merged(noAudit, { approval: { autoMerge: false } })).merge, false);
});

test('decideApproval: every skipped check sends the job to a human, with the test count (AC10)', () => {
  const skip = (over: Record<string, unknown> = {}) => ({ name: 'test', cmd: 'node --test test/', set: 'main', rule: 'replaced-proven', replacedBy: 'npm test', ...over });
  const ran = (tests: unknown) => ({ name: 'test', cmd: 'npm test', set: 'job', pass: true, code: 0, ms: 1, tests });
  const job = (lastGate: Record<string, unknown>): ApprovalJob => ({ id: 'j1', risk: 'low', lastGate: { none: false, ...lastGate } });
  const reasons = (lastGate: Record<string, unknown>) => decideApproval({ job: job(lastGate), recommendation: 'merge', files: ['src/a.js'] }, noAudit).reasons;
  const says = (cmd: string, by: string, n: string) => `The gate skipped main's check \`${cmd}\`: this job's config replaced it with \`${by}\`, which ran ${n}`;
  assert.deepEqual(reasons({ checks: [ran({ tests: 365 })], skipped: [skip()] }), [says('node --test test/', 'npm test', '365 tests')]);
  assert.deepEqual(decideApproval({ job: job({ checks: [], skipped: [] }), recommendation: 'merge', files: ['src/a.js'] }, noAudit), { merge: true, reasons: [] });
  assert.equal(decideApproval({ job: job({ checks: [ran({ tests: 3 })], skipped: [skip()] }), recommendation: 'merge', files: ['src/a.js'] }, noAudit).merge, false);
  assert.deepEqual(reasons({ checks: [ran({ tests: 1 })], skipped: [skip()] }), [says('node --test test/', 'npm test', '1 test')]);
  assert.deepEqual(reasons({ checks: [ran(null)], skipped: [skip()] }), [says('node --test test/', 'npm test', '? tests')]);
  assert.deepEqual(reasons({ checks: [], skipped: [skip()] }), [says('node --test test/', 'npm test', '? tests')]);
  assert.deepEqual(reasons({ checks: 'x', skipped: [skip()] }), [says('node --test test/', 'npm test', '? tests')]);
  assert.deepEqual(reasons({ checks: [{ ...ran({ tests: 9 }), set: 'main' }], skipped: [skip()] }), [says('node --test test/', 'npm test', '? tests')], 'only a job-set check counts');
  assert.deepEqual(reasons({ checks: [ran({ tests: 365 })], skipped: [skip({ cmd: 'node --test\ntest/' })] }), [says('node --test test/', 'npm test', '365 tests')]);
  for (const bad of [null, 'x']) assert.deepEqual(reasons({ checks: [ran({ tests: 365 })], skipped: [bad] }), [says('?', '?', '? tests')]);
  assert.deepEqual(reasons({ checks: [null, ran({ tests: 365 })], skipped: [skip()] }), [says('node --test test/', 'npm test', '365 tests')]);
  for (const bad of [null, {}, 'x']) assert.deepEqual(reasons({ checks: [], skipped: bad }), ["The gate's record of skipped checks cannot be read, so a skipped check may be hidden"]);
  assert.deepEqual(reasons({ checks: [] }), [], 'an old record with no skipped list');
  assert.deepEqual(decideApproval({ job: { id: 'j1', risk: 'low' }, recommendation: 'merge', files: [] }, noAudit).reasons, ['The gate ran no checks, so nothing verified this build']);
});

test('approval: spot-check audit is deterministic and roughly the configured rate', () => {
  const audit = merged(cfg, { approval: { auditRate: 0.2, autoMerge: true } });
  const run = () => Array.from({ length: 500 }, (_, i) => decideApproval({ job: { id: `job-${i}`, risk: 'low', lastGate: { none: false } }, recommendation: 'merge', files: [] }, audit).merge);
  const first = run();
  assert.deepEqual(first, run());
  const escalated = first.filter((m) => !m).length / 500;
  assert.ok(escalated > 0.12 && escalated < 0.28, `audit rate was ${escalated}`);
});

test('start slow: nothing merges without a human until auto-merge is switched on', () => {
  assert.equal(cfg.approval.autoMerge, false);
  const v = decideApproval({ job: { id: 'j1', risk: 'low', lastGate: { none: false } }, recommendation: 'merge', files: ['src/a.js'] }, cfg);
  assert.equal(v.merge, false);
  assert.deepEqual(v.reasons, ['Auto-merge is turned off']);
});

test('approval: a gate that ran no checks, or no gate at all, never auto-merges', () => {
  const reason = 'The gate ran no checks, so nothing verified this build';
  for (const lastGate of [undefined, { none: true, checks: [] }]) {
    assert.deepEqual(decideApproval({ job: { id: 'j1', risk: 'low', lastGate }, recommendation: 'merge', files: [] }, noAudit).reasons, [reason]);
  }
  assert.deepEqual(decideApproval({ job: { id: 'j1', risk: 'low', lastGate: { none: false } }, recommendation: 'merge', files: [] }, noAudit), { merge: true, reasons: [] });
});

const CHARTER = 'Changes the product charter: ';
const UNLISTED = 'Could not list the files this job changed, so protected paths and the product charter were not checked';
const BENCH = merged(DEFAULT_CONFIG, { approval: { autoMerge: true, auditRate: 0 } });
const approveFiles = (files: unknown, over: unknown = {}) => decideApproval({ job: { id: 'j1', risk: 'low', lastGate: { none: false }, plan: {} }, recommendation: 'merge', files }, merged(BENCH, over));

test('charter: any change to a charter file needs a human, whatever escalatePaths says', () => {
  assert.deepEqual(approveFiles(['src/a.js']), { merge: true, reasons: [] });
  assert.deepEqual(approveFiles(['PRODUCT.md']), { merge: false, reasons: [`${CHARTER}PRODUCT.md`] });
  assert.deepEqual(approveFiles(['a.md', 'PRODUCT.md', 'DESIGN.md', 'GLOSSARY.md', 'CONTEXT.md', 'CONSTRAINTS.md', 'docs/adr/x.md']).reasons,
    [`${CHARTER}PRODUCT.md, DESIGN.md, GLOSSARY.md, CONTEXT.md, CONSTRAINTS.md`]);
  for (const escalatePaths of [['billing/**'], []]) assert.deepEqual(approveFiles(['PRODUCT.md'], { approval: { escalatePaths } }).reasons, [`${CHARTER}PRODUCT.md`]);
  assert.deepEqual(approveFiles(['PRODUCT.md', 'docs/product.md']).reasons, [`${CHARTER}PRODUCT.md`], 'a rename seen as both paths');
  assert.deepEqual(approveFiles(['factory/DESIGN.md']).reasons, ['Touches protected paths: factory/DESIGN.md']);
  assert.deepEqual(approveFiles(['src/widgets/DESIGN.md']), { merge: true, reasons: [] });
  assert.deepEqual(approveFiles(null), { merge: false, reasons: [UNLISTED] });
  const job = { id: 'j1', risk: 'high', type: 'bug', lastGate: { none: true }, plan: { autoMerge: false } };
  assert.deepEqual(decideApproval({ job, recommendation: 'escalate', files: ['factory/x.js', 'PRODUCT.md'] }, cfg).reasons, [
    'Approver agent escalated', 'Auto-merge is turned off', 'A bug is never merged without a human', 'Risk is high', 'Touches protected paths: factory/x.js', `${CHARTER}PRODUCT.md`,
    'The gate ran no checks, so nothing verified this build',
  ]);
  assert.deepEqual(decideApproval({ job, recommendation: 'merge', files: null }, noAudit).reasons.slice(1, 3), ['Risk is high', UNLISTED]);
});

test('charter: the Boundary probes rows over decideApproval', () => {
  const pass = { merge: true, reasons: [] };
  const hold = (...reasons: string[]) => ({ merge: false, reasons });
  const rows: [string, unknown, { merge: boolean; reasons: string[] }, unknown?][] = [
    ['path any', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`)], ['path lower case', ['product.md'], hold(`${CHARTER}product.md`)],
    ['path mixed case', ['Design.md'], hold(`${CHARTER}Design.md`)], ['path glossary', ['GLOSSARY.md'], hold(`${CHARTER}GLOSSARY.md`)],
    ['path context', ['CONTEXT.md'], hold(`${CHARTER}CONTEXT.md`)], ['path constraints', ['CONSTRAINTS.md'], hold(`${CHARTER}CONSTRAINTS.md`)],
    ['path adr', ['docs/adr/x.md'], hold(`${CHARTER}docs/adr/x.md`)], ['path adr deeper', ['docs/adr/old/x.md'], hold(`${CHARTER}docs/adr/old/x.md`)],
    ['path adr upper case', ['DOCS/ADR/x.md'], hold(`${CHARTER}DOCS/ADR/x.md`)], ['path adr non-ascii', ['docs/adr/café.md'], hold(`${CHARTER}docs/adr/café.md`)],
    ['path adr folder elsewhere', ['src/docs/adr/x.md'], pass], ['path nested design', ['src/widgets/DESIGN.md'], pass],
    ['path factory design', ['factory/DESIGN.md'], hold('Touches protected paths: factory/DESIGN.md')], ['path suffix', ['PRODUCT.md.bak'], pass],
    ['path prefix', ['MY-PRODUCT.md'], pass], ['path other', ['src/a.js'], pass], ['path upper-case extension', ['PRODUCT.MD'], hold(`${CHARTER}PRODUCT.MD`)],
    ['path mixed-case adr folder', ['docs/ADR/0001-x.md'], hold(`${CHARTER}docs/ADR/0001-x.md`)], ['path backslashes and upper case', ['docs\\ADR\\x.md'], hold(`${CHARTER}docs\\ADR\\x.md`)],
    ['path adr folder itself', ['docs/adr'], pass], ['path near-miss folder', ['docs/adrs/x.md'], pass], ['path leading slash', ['/PRODUCT.md'], pass],
    ['path trailing space', ['PRODUCT.md '], pass], ['path non-string beside charter', [7, 'PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`)],
    ['path deleted', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`)], ['path adr deleted', ['docs/adr/0002-y.md'], hold(`${CHARTER}docs/adr/0002-y.md`)],
    ['S1 missing empty', [], pass], ['S1 missing null', null, hold(UNLISTED)], ['path no pinned head', null, hold(UNLISTED)], ['path pinned head unknown', null, hold(UNLISTED)],
    ['S1 twice rename', ['PRODUCT.md', 'docs/product.md'], hold(`${CHARTER}PRODUCT.md`)], ['S1 twice', ['README.md', 'PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`)],
    ['S1 stray backslashes', ['docs\\adr\\x.md'], hold(`${CHARTER}docs\\adr\\x.md`)], ['S1 stray string', 'PRODUCT.md', hold(UNLISTED)],
    ['glob any', ['VISION.md'], hold(`${CHARTER}VISION.md`), { charter: ['VISION.md'] }], ['glob replaces default', ['PRODUCT.md'], pass, { charter: ['VISION.md'] }],
    ['glob empty list', ['PRODUCT.md'], pass, { charter: [] }], ['glob empty string', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`), { charter: [''] }],
    ['glob whitespace only', ['PRODUCT.md'], pass, { charter: [' '] }], ['glob custom without default', ['DESIGN.md'], pass, { charter: ['docs/adr/**'] }],
    ['glob invalid falls back', ['DESIGN.md'], hold(`${CHARTER}DESIGN.md`), { charter: ['VISION.md', null] }], ['S2 missing', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`)],
    ['S2 twice', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`), { charter: ['PRODUCT.md', 'product.md'] }], ['S2 stray string', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`), { charter: 'PRODUCT.md' }],
    ['S2 stray number', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`), { charter: ['VISION.md', 7] }],
    ['protected any', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`), { approval: { escalatePaths: ['billing/**'] } }], ['S3 missing', ['src/a.js'], pass],
    ['S3 twice', ['PRODUCT.md'], hold('Touches protected paths: PRODUCT.md', `${CHARTER}PRODUCT.md`), { approval: { escalatePaths: ['PRODUCT.md'] } }],
    ['S3 stray', ['PRODUCT.md'], hold(`${CHARTER}PRODUCT.md`), { approval: { escalatePaths: [] } }], ['protected case', ['FACTORY/x.js'], pass],
    ['path files object', { 0: 'PRODUCT.md', length: 1 }, hold(UNLISTED)], ['path constructor-named file', ['constructor', '__proto__'], pass],
  ];
  for (const [probe, files, want, over] of rows) assert.deepEqual(approveFiles(files, over), want, probe);
});

test('afterReviews records a failed round and stops one that repeats the last before the cap (#151, AC14, AC18, AC19)', () => {
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const reviewers = [{ name: 'code' }, { name: 'qa' }];
  const job = (round: number, verdicts: Record<string, ReviewVerdict>, reviewSignatures?: unknown): ReviewJob => ({ round, reviewers, verdicts: { [round]: verdicts }, reviewSignatures });
  const fail = (commit: string, repeated?: unknown): ReviewVerdict => ({ verdict: 'fail', commit, ...(repeated === undefined ? {} : { repeated }) });
  const pass = (commit: string): ReviewVerdict => ({ verdict: 'pass', commit });
  const r1 = afterReviews(job(1, { code: fail(A, []), qa: pass(A) }, []), cfg);
  assert.deepEqual(r1, { done: true, stage: 'build', failed: ['code'], round: 2, record: { round: 1, checked: A, failure: '', repeated: [], failed: ['code'] } });
  assert.ok('record' in r1);
  assert.equal(dig(afterReviews(job(1, { code: fail(A), qa: pass(B) }), cfg), 'record', 'checked'), null, 'mixed commits');
  assert.equal(dig(afterReviews(job(1, { code: fail(A), qa: { verdict: 'pass' } }), cfg), 'record', 'checked'), null, 'a verdict without a commit');
  assert.deepEqual(dig(afterReviews(job(1, { code: fail(A, [0, 1.5, '2', 3]), qa: pass(A) }), cfg), 'record', 'repeated'), ['code finding 3']);
  assert.deepEqual(dig(afterReviews(job(1, { code: fail(A, 'x'), qa: fail(A, [2]) }), cfg), 'record', 'repeated'), ['qa finding 2']);
  const repeated = afterReviews(job(2, { code: fail(B, [1]), qa: pass(B) }, [r1.record]), cfg);
  assert.deepEqual(repeated, {
    done: true,
    stage: 'needs-human',
    failed: ['code'],
    reason: 'Review round 2 failed the same way as round 1, so the rework is not converging: code finding 1 is marked as not fixed. See review-2-code.md.',
    stall: { rules: ['repeated'] },
    record: { round: 2, checked: B, failure: '', repeated: ['code finding 1'], failed: ['code'] },
  });
  assert.equal(dig(afterReviews(job(2, { code: fail(A, []), qa: pass(A) }, [r1.record]), cfg), 'reason'),
    `Review round 2 failed the same way as round 1, so the rework is not converging: the reviewers saw the same commit (${A.slice(0, 7)}) as in round 1. See review-2-code.md.`);
  assert.equal(dig(afterReviews(job(2, { code: fail(B, []), qa: pass(B) }, [r1.record]), cfg), 'stage'), 'build', 'a new finding on a new commit');
  const capped = afterReviews(job(3, { code: fail(B, [1]), qa: pass(B) }, [r1.record]), cfg);
  const cappedReason = dig(capped, 'reason');
  assert.deepEqual([dig(capped, 'stall', 'rules'), typeof cappedReason === 'string' && cappedReason.startsWith('Review round 3 failed')], [['repeated'], true], 'the stall comes before the cap');
  for (const reviewSignatures of [undefined, null, {}, [null]]) assert.equal(dig(afterReviews(job(2, { code: fail(A, [1]), qa: pass(A) }, reviewSignatures), cfg), 'stall'), undefined, JSON.stringify(reviewSignatures));
  assert.deepEqual(afterReviews(job(2, { code: pass(B), qa: pass(B) }, [r1.record]), cfg), { done: true, stage: 'approve', failed: [] }, 'an all-pass round has no record');
  assert.deepEqual(afterReviews(job(2, { code: fail(B, [1]) }, [r1.record]), cfg), { done: false, pending: ['qa'] }, 'pending has no record');
});

test('afterGrill puts the spec substance on every record, and the first round never stalls (#246 AC6)', () => {
  assert.deepEqual(firstRecord(SPEC_BASE), { round: 1, checked: firstRecord(SPEC_BASE)?.checked, substance: specSubstance(SPEC_BASE), failure: '', repeated: [] });
  assert.equal(afterGrill({ specRound: 1, specSignatures: [] }, 'revise', DEFAULT_CONFIG, null, [], null, SPEC_REWORDED, []).stall, undefined);
  assert.equal(afterGrill({ specRound: 1, specSignatures: [] }, 'revise', DEFAULT_CONFIG, null, [], null, null, []).record?.substance, null);
  const job: ReviewJob = { round: 1, reviewers: [{ name: 'code' }], verdicts: { 1: { code: { verdict: 'fail', commit: 'a'.repeat(40) } } }, reviewSignatures: [] };
  const reviewed = afterReviews(job, DEFAULT_CONFIG);
  assert.ok('record' in reviewed);
  assert.equal(Object.hasOwn(reviewed.record, 'substance'), false, 'review records gain no substance');
});

// ---------------------------------------------------------------- the approver runs only when no rule needs a human (#275)

const AP_C = merged(DEFAULT_CONFIG, { approval: { autoMerge: true, auditRate: 0 } });
const AP_J: ApprovalJob = { id: 'j1', type: 'feature', risk: 'low', plan: { autoMerge: true }, lastGate: { none: false, checks: [], skipped: [] }, hostCheck: { next: 'merge' } };
const AP_SKIP = { cmd: 'npm test', replacedBy: 'npm run unit' };
const apAt = (job: ApprovalJob, files: unknown = ['src/a.js'], c: ApprovalConfig = AP_C) => decideApprover({ job, files }, c);
const R_OFF = 'Auto-merge is turned off';
const R_PLAN = 'A feature is never merged without a human';
const R_RISK = 'Risk is high';
const R_PATH = 'Touches protected paths: factory/a.js';
const R_LIST = 'Could not list the files this job changed, so protected paths and the product charter were not checked';
const R_CHARTER = 'Changes the product charter: PRODUCT.md';
const R_GATE = 'The gate ran no checks, so nothing verified this build';
const R_SKIP = "The gate skipped main's check `npm test`: this job's config replaced it with `npm run unit`, which ran ? tests";
const R_HOST = 'The host will refuse the merge: The pull request is a draft.';
const R_AUDIT = 'Spot-check audit (100% of auto-mergeable jobs get a human look)';
const AP_AUDIT = merged(AP_C, { approval: { auditRate: 1 } });
const apOff = merged(AP_C, { approval: { autoMerge: false } });
/** AP_J without one field. */
const apWithout = (key: string): ApprovalJob => {
  const job = Object.fromEntries(Object.entries(AP_J).filter(([k]) => k !== key));
  assert.ok(isApprovalJob(job));
  return job;
};
/** [label, job, files (undefined: omitted), cfg, expected reasons] */
type ApproverCase = [string, ApprovalJob, unknown, ApprovalConfig, string[]];

// [label, job, files, cfg, expected reasons ([] means the approver runs)]
const APPROVER_CASES: ApproverCase[] = [
  ['AC1 auto-merge off', AP_J, ['src/a.js'], apOff, [R_OFF]],
  ['AC1 plan', { ...AP_J, plan: { autoMerge: false } }, ['src/a.js'], AP_C, [R_PLAN]],
  ['AC1 spike', { ...AP_J, type: 'spike', plan: { autoMerge: false } }, ['src/a.js'], AP_C, ['A spike is never merged without a human']],
  ['AC1 risk', { ...AP_J, risk: 'high' }, ['src/a.js'], AP_C, [R_RISK]],
  ['AC1 path', AP_J, ['factory/a.js'], AP_C, [R_PATH]],
  ['AC1 list', AP_J, null, AP_C, [R_LIST]],
  ['AC1 charter', AP_J, ['PRODUCT.md'], AP_C, [R_CHARTER]],
  ['AC1 gate none', { ...AP_J, lastGate: { none: true } }, ['src/a.js'], AP_C, [R_GATE]],
  ['AC1 gate undefined', { ...AP_J, lastGate: undefined }, ['src/a.js'], AP_C, [R_GATE]],
  ['AC1 skipped', { ...AP_J, lastGate: { none: false, checks: [], skipped: [AP_SKIP] } }, ['src/a.js'], AP_C, [R_SKIP]],
  ['AC1 host', { ...AP_J, hostCheck: { next: 'wait', reason: 'The pull request is a draft.' } }, ['src/a.js'], AP_C, [R_HOST]],
  ['AC2 mergeable', AP_J, ['src/a.js'], AP_C, []],
  ['AC2 no files', AP_J, [], AP_C, []],
  ['AC2 host pending', { ...AP_J, hostCheck: { next: 'pending', rule: 'host-pending', reason: 'x' } }, ['src/a.js'], AP_C, []],
  ['AC2 host undefined', { ...AP_J, hostCheck: undefined }, ['src/a.js'], AP_C, []],
  ['AC3 audit', AP_J, ['src/a.js'], AP_AUDIT, []],
  ['AC3 audit with a rule', AP_J, ['factory/a.js'], AP_AUDIT, [R_PATH]],
  ['AC4 several', { ...AP_J, risk: 'high', plan: { autoMerge: false }, lastGate: undefined, hostCheck: { next: 'wait', reason: 'Draft.' } }, ['factory/a.js', 'PRODUCT.md'], apOff,
    [R_OFF, R_PLAN, R_RISK, R_PATH, R_CHARTER, R_GATE, 'The host will refuse the merge: Draft.']],
];

test('decideApprover: each rule on its own skips the approver, and a mergeable job runs it (AC1 to AC4)', () => {
  for (const [label, job, files, c, reasons] of APPROVER_CASES) {
    assert.deepEqual(apAt(job, files, c), { run: reasons.length === 0, reasons }, label);
  }
  assert.deepEqual(decideApprover({ job: AP_J }, AP_C), { run: true, reasons: [] }, 'AC2 files omitted');
});

test('decideApprover: the audit runs the approver, where decideApproval with merge holds for it (AC3)', () => {
  assert.deepEqual(apAt(AP_J, ['src/a.js'], AP_AUDIT), { run: true, reasons: [] });
  assert.deepEqual(decideApproval({ job: AP_J, recommendation: 'merge', files: ['src/a.js'] }, AP_AUDIT), { merge: false, reasons: [R_AUDIT] });
  assert.deepEqual(apAt(AP_J, ['factory/a.js'], AP_AUDIT), { run: false, reasons: [R_PATH] });
});

test('decideApprover and decideApproval give the same rule reasons, so run: false implies merge: false (AC5)', () => {
  for (const [label, job, files, c] of APPROVER_CASES) {
    const { run, reasons } = decideApprover({ job, files }, c);
    const merge = decideApproval({ job, files, recommendation: 'merge' }, c);
    if (reasons.length) assert.deepEqual(merge.reasons, reasons, label);
    if (!run) assert.equal(merge.merge, false, label);
    assert.deepEqual(decideApproval({ job, files, recommendation: 'escalate' }, c).reasons, ['Approver agent escalated', ...reasons], label);
  }
  assert.deepEqual(decideApproval({ job: AP_J, recommendation: 'escalate', files: ['src/a.js'] }, AP_AUDIT), { merge: false, reasons: ['Approver agent escalated'] });
});

test('an unanswered gate flag sends the job to a human, after the skipped checks and before the host, in both rules (#640)', () => {
  const one = "No review answers the gate's flag: `diff-too-large`";
  assert.deepEqual(decideApprover({ job: AP_J, files: ['src/a.js'], unansweredFlags: ['diff-too-large'] }, AP_C), { run: false, reasons: [one] });
  assert.deepEqual(decideApproval({ job: AP_J, recommendation: 'merge', files: ['src/a.js'], unansweredFlags: ['diff-too-large'] }, AP_C), { merge: false, reasons: [one] });
  const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  assert.deepEqual(decideApprover({ job: AP_J, files: ['src/a.js'], unansweredFlags: many }, AP_C).reasons, ["No review answers the gate's flags: `a`, `b`, `c`, `d`, `e`"]);
  assert.deepEqual(decideApprover({ job: AP_J, files: ['src/a.js'], unansweredFlags: ['a', 'b'] }, AP_C).reasons, ["No review answers the gate's flags: `a`, `b`"]);
  // Only string entries count: none, an empty list, or a value that is not a list adds nothing.
  for (const unansweredFlags of [undefined, [], [1, null, {}], 'diff-too-large', null, { 0: 'x' }]) {
    assert.deepEqual(decideApprover({ job: AP_J, files: ['src/a.js'], unansweredFlags }, AP_C), { run: true, reasons: [] }, JSON.stringify(unansweredFlags));
  }
  assert.deepEqual(decideApprover({ job: AP_J, files: ['src/a.js'], unansweredFlags: [1, 'x'] }, AP_C).reasons, ["No review answers the gate's flag: `x`"]);
  const both = { ...AP_J, lastGate: { none: false, checks: [], skipped: [AP_SKIP] }, hostCheck: { next: 'wait', reason: 'The pull request is a draft.' } };
  assert.deepEqual(decideApprover({ job: both, files: ['src/a.js'], unansweredFlags: ['r'] }, AP_C).reasons, [R_SKIP, "No review answers the gate's flag: `r`", R_HOST]);
});

// Boundary probes: [probe, job, files (undefined: omitted), cfg, expected reasons ([] is pass)]
const APPROVER_PROBES: ApproverCase[] = [
  ['S1 missing lastGate', apWithout('lastGate'), ['src/a.js'], AP_C, [R_GATE]],
  ['S1 missing hostCheck', apWithout('hostCheck'), ['src/a.js'], AP_C, []],
  ['S1 missing plan', apWithout('plan'), ['src/a.js'], AP_C, []],
  ['S1 missing lastGate none', { ...AP_J, lastGate: { none: true } }, ['src/a.js'], AP_C, [R_GATE]],
  ['S1 twice skipped', { ...AP_J, lastGate: { none: false, checks: [], skipped: [AP_SKIP, AP_SKIP] } }, ['src/a.js'], AP_C, [R_SKIP, R_SKIP]],
  ['S1 stray approval', { ...AP_J, approval: { decidedBy: 'code' } }, ['src/a.js'], AP_C, []],
  ['S1 stray plan', { ...AP_J, plan: { autoMerge: false } }, ['src/a.js'], AP_C, [R_PLAN]],
  ['S1 stray skipped', { ...AP_J, lastGate: { none: false, checks: [], skipped: 'x' } }, ['src/a.js'], AP_C, ["The gate's record of skipped checks cannot be read, so a skipped check may be hidden"]],
  ['S2 missing', AP_J, undefined, AP_C, []],
  ['S2 missing null', AP_J, null, AP_C, [R_LIST]],
  ['S2 twice', AP_J, ['src/a.js', 'src/a.js'], AP_C, []],
  ['S2 twice protected', AP_J, ['factory/a.js', 'factory/a.js'], AP_C, ['Touches protected paths: factory/a.js, factory/a.js']],
  ['S2 stray entries', AP_J, ['src/a.js', 7, null], AP_C, []],
  ['S2 stray string', AP_J, 'factory/a.js', AP_C, [R_LIST]],
  ['S3 missing', AP_J, ['src/a.js'], apOff, [R_OFF]],
  ['S3 twice', AP_J, ['src/a.js'], merged(AP_C, { approval: { escalateRisk: ['low', 'low'] } }), ['Risk is low']],
  ['S3 stray', AP_J, ['factory/a.js'], merged(AP_C, { approval: { runApproverWhenEscalated: true } }), [R_PATH]],
  ['id any', { ...AP_J, id: 'x' }, ['src/a.js'], AP_C, []],
  ['type any', { ...AP_J, type: 'spike' }, ['src/a.js'], AP_C, []],
  ['type spike', { ...AP_J, type: 'spike', plan: { autoMerge: false } }, ['src/a.js'], AP_C, ['A spike is never merged without a human']],
  ['risk any', { ...AP_J, risk: 'medium' }, ['src/a.js'], AP_C, []],
  ['risk high', { ...AP_J, risk: 'high' }, ['src/a.js'], AP_C, [R_RISK]],
  ['risk upper case', { ...AP_J, risk: 'HIGH' }, ['src/a.js'], AP_C, []],
  ['host any', { ...AP_J, hostCheck: { next: 'pending', reason: 'x' } }, ['src/a.js'], AP_C, []],
  ['host wait', { ...AP_J, hostCheck: { next: 'wait', reason: 'The pull request is a draft.' } }, ['src/a.js'], AP_C, [R_HOST]],
  ['host upper case', { ...AP_J, hostCheck: { next: 'WAIT', reason: 'x' } }, ['src/a.js'], AP_C, []],
  ['host null', { ...AP_J, hostCheck: null }, ['src/a.js'], AP_C, []],
  ['host wait no reason', { ...AP_J, hostCheck: { next: 'wait' } }, ['src/a.js'], AP_C, ['The host will refuse the merge: undefined']],
  ['path any', AP_J, ['docs/PRODUCT.md'], AP_C, []],
  ['path github', AP_J, ['.github/workflows/ci.yml'], AP_C, ['Touches protected paths: .github/workflows/ci.yml']],
  ['path claude', AP_J, ['.claude/agents/x.md'], AP_C, ['Touches protected paths: .claude/agents/x.md']],
  ['path upper case dir', AP_J, ['Factory/a.js'], AP_C, []],
  ['path charter', AP_J, ['PRODUCT.md'], AP_C, [R_CHARTER]],
  ['path charter lower case', AP_J, ['product.md'], AP_C, ['Changes the product charter: product.md']],
  ['path six protected', AP_J, ['factory/1', 'factory/2', 'factory/3', 'factory/4', 'factory/5', 'factory/6'], AP_C,
    ['Touches protected paths: factory/1, factory/2, factory/3, factory/4, factory/5']],
  ['rate=0', AP_J, ['src/a.js'], AP_C, []],
  ['rate=max', AP_J, ['src/a.js'], AP_AUDIT, []],
  ['rate=max+1', AP_J, ['src/a.js'], merged(AP_C, { approval: { auditRate: 2 } }), []],
  ['path protected audited', AP_J, ['factory/a.js'], AP_AUDIT, [R_PATH]],
];

test('decideApprover: boundary probes', () => {
  for (const [probe, job, files, c, reasons] of APPROVER_PROBES) {
    const input = files === undefined ? { job } : { job, files };
    assert.deepEqual(decideApprover(input, c), { run: reasons.length === 0, reasons }, probe);
  }
});

// The code-written decision.md (#275). Texts are built from lines, so no escape sequence is written (lesson L37).
const NOT_CHECKED = '- Not checked by anyone: whether the diff does what the issue asked, whether it stays inside the scope in intake.md, whether pr.md is true, and whether the reviews were deep enough. The approver checks these, and it did not run.';
const decisionHead = (reasonLines: string[], prLine: string) => [
  '# Decision: escalate (written by the factory; the approver did not run)',
  '',
  '## Why',
  'The rules already require a human to approve this merge, so the factory did not run the approver agent.',
  ...reasonLines,
  '',
  '## For the human',
  prLine,
  NOT_CHECKED,
  '- The question: should this merge as it stands?',
  '',
];
const DECISION_JOB = {
  id: 'j1', round: 2, branch: 'factory/7-x', pr: { url: 'https://github.com/o/r/pull/9', number: 9 },
  lastGate: { head: 'abcdef1' + '0'.repeat(33), none: false,
    checks: [{ name: 'test', cmd: 'npm test', set: 'main', pass: true }, { name: 'unit', cmd: 'npm run unit', set: 'job', pass: false }],
    skipped: [{ name: 'lint', cmd: 'npm run lint', set: 'main', replacedBy: 'npm run unit' }] },
  verdicts: { 1: { code: { verdict: 'fail', summary: 'old' } }, 2: { code: { verdict: 'pass', summary: 'line one' + LF + 'line two' }, qa: { verdict: 'pass', summary: '' } } },
};
const DECISION_TEXT = specOf([
  ...decisionHead(['- Touches protected paths: factory/a.js', '- Risk is high'], '- Pull request: https://github.com/o/r/pull/9'),
  '## Checked',
  '### Gate, round 2',
  '- Commit: abcdef1',
  '- PASS `npm test` (main)',
  '- FAIL `npm run unit` (job)',
  '- SKIPPED `npm run lint`: replaced by `npm run unit`',
  '',
  '### Reviews, round 2',
  '- code (pass): line one line two',
  '- qa (pass)',
]);
const EMPTY_DECISION = specOf([
  ...decisionHead(['- No reason was recorded.'], '- No pull request: review the branch `?` locally.'),
  '## Checked',
  '### Gate, round ?',
  '- No gate record.',
  '',
  '### Reviews, round ?',
  '- No verdicts recorded for round ?.',
]);

test('CODE_DECISION_TITLE names the factory as the writer (AC6)', () => {
  assert.equal(CODE_DECISION_TITLE, '# Decision: escalate (written by the factory; the approver did not run)');
});

test('renderCodeDecision: reasons, the pull request, the gate and the round\'s reviews (AC7)', () => {
  assert.equal(renderCodeDecision(DECISION_JOB, ['Touches protected paths: factory/a.js', 'Risk is high']), DECISION_TEXT);
});

test('renderCodeDecision states every gap instead of failing (AC8)', () => {
  for (const [job, reasons] of [[null, null], [[null], [null]], [{}, 'Risk is high']]) {
    assert.equal(renderCodeDecision(job, reasons), EMPTY_DECISION, JSON.stringify([job, reasons]));
  }
  const lines = (job: unknown, reasons: unknown) => renderCodeDecision(job, reasons).split(LF);
  const local = lines({ round: 3, branch: 'factory/9-y', lastGate: { none: true, checks: [] } }, []);
  assert.ok(local.includes('- No pull request: review the branch `factory/9-y` locally.'));
  const gate = local.indexOf('### Gate, round 3');
  assert.deepEqual(local.slice(gate, gate + 3), ['### Gate, round 3', '- Commit: ?', '- No checks ran.']);
  const reviews = local.indexOf('### Reviews, round 3');
  assert.deepEqual(local.slice(reviews, reviews + 2), ['### Reviews, round 3', '- No verdicts recorded for round 3.']);

  const stray = renderCodeDecision({ round: '2', branch: 'b', pr: { url: 7 }, lastGate: { head: 'abc', checks: [{ pass: true }, null], skipped: [null] },
    verdicts: { 2: { code: { verdict: 'pass', summary: 'x' } } } }, ['x']);
  assert.ok(stray.split('## For the human' + LF)[1]?.startsWith('- No pull request: review the branch `b` locally.'));
  assert.equal(stray.slice(stray.indexOf('## Checked')), specOf([
    '## Checked', '### Gate, round ?', '- Commit: abc', '- PASS `?` (?)', '- SKIPPED `?`: replaced by `?`', '', '### Reviews, round ?', '- No verdicts recorded for round ?.',
  ]));
  assert.ok(stray.split(LF).every((line) => !line.endsWith(' ')), 'no line ends in a space');

  const odd = lines({ round: 1, verdicts: { 1: { qa: { verdict: 7 }, ui: null } } }, []);
  const at = odd.indexOf('### Reviews, round 1');
  assert.deepEqual(odd.slice(at, at + 3), ['### Reviews, round 1', '- qa (?)', '- ui (?)']);

  const unread = lines({ round: 1, lastGate: { head: 'abc', checks: [{ cmd: 'npm test', set: 'main', pass: true }], skipped: 'x' } }, []);
  const check = unread.indexOf('- PASS `npm test` (main)');
  assert.equal(unread[check + 1], '- The record of skipped checks cannot be read.');
});

test('isCodeDecision reads only the first line (AC9)', () => {
  for (const text of [DECISION_TEXT, CODE_DECISION_TITLE, CODE_DECISION_TITLE + CR + LF]) assert.equal(isCodeDecision(text), true, JSON.stringify(text));
  for (const text of [null, [null], undefined, '', '# Decision: escalate', '# Decision' + LF, ' ' + CODE_DECISION_TITLE]) {
    assert.equal(isCodeDecision(text), false, JSON.stringify(text));
  }
});

test('renderCodeDecision and isCodeDecision never throw on any JSON value', () => {
  const values = [null, [null], undefined, 0, 1.5, '', 'x', true, [], {}, [{}], { round: null, pr: null, lastGate: null, verdicts: null },
    { round: 1, lastGate: { checks: [null, 'x', 1], skipped: [1, 'y'] }, verdicts: { 1: [] } }, { round: 1, verdicts: { 1: 'x' } }];
  for (const job of values) for (const reasons of values) assert.equal(typeof renderCodeDecision(job, reasons), 'string');
  for (const text of values) assert.equal(typeof isCodeDecision(text), 'boolean');
});

test('approval: a job a person allowed to change a journey test always goes to a human (#642)', () => {
  const base = { id: 'j1', risk: 'low', lastGate: { none: false } };
  const allowance = { path: 'e2e/checkout.spec.ts', by: 'human', at: '2026-12-23T10:00:00.000Z', round: 1 };
  const reasons = (journeyAllowed: unknown): string[] => decideApproval({ job: { ...base, journeyAllowed }, recommendation: 'merge', files: ['src/a.js'] }, noAudit).reasons;
  assert.deepEqual(reasons([allowance]), ['Edits a journey test a person allowed: e2e/checkout.spec.ts']);
  assert.deepEqual(reasons([allowance, allowance, { ...allowance, path: 'e2e/b.ts' }]), ['Edits a journey test a person allowed: e2e/checkout.spec.ts, e2e/b.ts']);
  assert.deepEqual(decideApprover({ job: { ...base, journeyAllowed: [allowance] }, files: ['src/a.js'] }, noAudit), { run: false, reasons: ['Edits a journey test a person allowed: e2e/checkout.spec.ts'] });
  // No allowance, no reason.
  for (const none of [undefined, null, []]) assert.deepEqual(reasons(none), [], JSON.stringify(none));
  // An allowance record that cannot be read still sends the job to a human.
  for (const bad of ['e2e/a.ts', 7, {}, [null], [{ path: 3 }]]) assert.deepEqual(reasons(bad), ['Edits a journey test a person allowed: a record that cannot be read'], JSON.stringify(bad));
  assert.deepEqual(reasons([{ path: 'e2e/a\nb.ts' }]), ['Edits a journey test a person allowed: e2e/a b.ts']);
});

test('approval: a job whose gate recorded a flaky check always goes to a human, naming the check (#649)', () => {
  const reasons = (flaky: unknown): string[] => decideApproval({ job: { id: 'j1', risk: 'low', lastGate: { none: false, flaky } }, recommendation: 'merge', files: ['src/a.js'] }, noAudit).reasons;
  const entry = { cmd: 'npm test', set: 'main', failing: ['adds'] };
  assert.deepEqual(reasons([entry]), ['A check failed and then passed on the same commit: `npm test`']);
  assert.deepEqual(reasons([entry, { ...entry, set: 'job' }, { cmd: 'npm run e2e', set: 'main', failing: null }]), ['Checks failed and then passed on the same commit: `npm test`, `npm run e2e`']);
  assert.deepEqual(decideApprover({ job: { id: 'j1', risk: 'low', lastGate: { none: false, flaky: [entry] } }, files: ['src/a.js'] }, noAudit), { run: false, reasons: ['A check failed and then passed on the same commit: `npm test`'] });
  // No flaky check, no reason.
  for (const none of [undefined, null, []]) assert.deepEqual(reasons(none), [], JSON.stringify(none));
  // A record that cannot be read still sends the job to a human.
  for (const bad of ['npm test', 7, {}, [null], [{ cmd: 3 }]]) assert.deepEqual(reasons(bad), ['A check failed and then passed on the same commit: a record that cannot be read'], JSON.stringify(bad));
  assert.deepEqual(reasons([{ cmd: 'npm\ntest' }]), ['A check failed and then passed on the same commit: `npm test`']);
  // decision.md lists it under the gate record.
  assert.match(renderCodeDecision({ round: 1, lastGate: { head: 'a'.repeat(40), checks: [], flaky: [entry] } }, ['x']), /^- FLAKY `npm test`: failed and passed on this commit$/m);
});
