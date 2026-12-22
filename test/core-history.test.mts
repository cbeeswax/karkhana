// Tests of factory/lib/core/history.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_ANSWER_NOTE,
  DEFAULT_CONFIG,
  afterGrill,
  autoAnswerCount,
  mergeConfig,
  parseGrill,
} from '../factory/lib/core.mts';
import {
  ABS,
  CAP,
  DIR,
  FILES51,
  JOB7,
  NO_PLAN,
  PENDING,
  PROTECTED,
  PROTECTED_HELD,
  QUESTION,
  TEMPLATE,
  answer,
  cfg,
  grillOn,
  j,
  name,
  notes,
  withoutRecord,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { ParsedGrill } from '../factory/lib/core/grill-file.mts';
import type { GrillOutcome } from '../factory/lib/core/routing/index.mts';
import type { Job } from '../factory/lib/core/types.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

/** mergeConfig returns unknown; these tests pass its result as a config, so it is checked to be a whole one first. */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
const merged = (base: Config, over: unknown): Config => {
  const m = mergeConfig(base, over);
  assert.ok(isConfig(m), 'mergeConfig gives a whole config');
  return m;
};
/** An afterGrill or grillOn result read back from an untyped call. */
const isOutcome = (x: unknown): x is GrillOutcome => isPlain(x) && typeof x.stage === 'string';


test('afterGrill accepts the recommendations itself only when nothing needs a human', () => {
  const job = { risk: 'low', pain: 'low', specRound: 2, history: [] };
  const clean = parseGrill(JOB7.replace('`factory/DESIGN.md`', '`docs/DESIGN.md`'));
  const auto = { stage: 'spec', specRound: 3, autoAnswered: true };
  assert.deepEqual(withoutRecord(afterGrill(job, 'revise', cfg, clean)), auto);
  assert.deepEqual(withoutRecord(afterGrill({ ...job, specRound: 1 }, 'ask', cfg, clean)), { ...auto, specRound: 2 });
  assert.deepEqual(withoutRecord(afterGrill({ ...job, specRound: 1 }, 'revise', cfg, clean)), { stage: 'spec', specRound: 2 }, 'rounds left: grill ignored');
  assert.deepEqual(afterGrill(job, 'clear', cfg, clean), { stage: 'build' });
  assert.deepEqual(withoutRecord(afterGrill(job, 'revise', cfg, null)), { stage: 'needs-human', waitingFor: 'answers', exhausted: true });
  const held = (j: Job, result: string, grill: Partial<ParsedGrill> | null, c: Config = cfg) => afterGrill(j, result, c, grill).held;
  const prior = (k: number) => ({ ...job, history: Array.from({ length: k }, () => ({ stage: 'spec', note: AUTO_ANSWER_NOTE })) });
  assert.deepEqual(withoutRecord(afterGrill(prior(2), 'revise', cfg, clean)), { stage: 'needs-human', waitingFor: 'answers', exhausted: true, held: ['the factory has already accepted recommendations 2 time(s) on this job (maxAutoAnswers is 2)'] });
  assert.deepEqual(withoutRecord(afterGrill(prior(1), 'revise', cfg, clean)), auto);
  assert.deepEqual(held(prior(1), 'ask', clean, merged(cfg, { maxAutoAnswers: 1 })), ['the factory has already accepted recommendations 1 time(s) on this job (maxAutoAnswers is 1)']);
  assert.deepEqual(held(job, 'ask', clean, merged(cfg, { maxAutoAnswers: 0 })), ['automatic answers are off (maxAutoAnswers is 0)']);
  const bare = { maxSpecRounds: 2 };
  // A config with only some keys is what the Config type refuses: these two calls go through untyped.
  const bareOutcome = untyped(afterGrill, job, 'revise', bare, clean);
  assert.ok(isOutcome(bareOutcome));
  assert.deepEqual(bareOutcome.held, ['automatic answers are off (maxAutoAnswers is 0)'], 'a cfg without maxAutoAnswers or approval never throws');
  const bareAuto = untyped(afterGrill, job, 'revise', { ...bare, maxAutoAnswers: 1 }, parseGrill(JOB7));
  assert.ok(isOutcome(bareAuto));
  assert.deepEqual(withoutRecord(bareAuto), auto, 'no approval globs, no protected paths');
  assert.deepEqual(held(job, 'revise', parseGrill(JOB7)), ['gap 2 names a protected path: factory/', 'gap 2 names a protected path: factory/DESIGN.md']);
  const noSections = ['the spec check file has no "## Questions for a human" section', 'the spec check file has no "## Gaps the spec writer should close" section'];
  assert.deepEqual(held(job, 'revise', parseGrill('# nothing\n')), ['the spec check file has no questions or gaps the factory can read', ...noSections, 'the spec check file has content the factory does not read under "# nothing"']);
  assert.deepEqual(held(job, 'revise', { items: [] }), ['the spec check file has no questions or gaps the factory can read', ...noSections], 'a grill without section counts fails closed');
  const allNoGap = '## Gaps the spec writer should close\n- **Gap:** g\n  **Answer:** a\n  **Repeats:** no\n  **Needs a human:** no\n';
  const grillFile = (gaps: string, questions = 'None.\n') => `# Spec check, round 2: ASK\n\n## Verdict\nv.\n\n## Questions for a human\n${questions}\n${gaps}\n## Claims checked\nc.\n`;
  assert.deepEqual(withoutRecord(afterGrill(job, 'ask', cfg, parseGrill(grillFile(allNoGap)))), auto, 'the same file without the extra lines is answered');
  const unclaimed = (n: number) => [`the spec check file has ${n} line(s) in its questions or gaps that are not part of an item or a bare "None."`];
  assert.deepEqual(held(job, 'ask', parseGrill(JOB7.replace('None.', 'None. Should we delete all data? Recommended: yes.').replace('`factory/DESIGN.md`', '`docs/DESIGN.md`'))), unclaimed(1), 'prose after None');
  assert.deepEqual(held(job, 'ask', parseGrill(grillFile(`${allNoGap}\nQuestion 2: should we delete all data? Recommended: yes.\n`))), unclaimed(1), 'a paragraph');
  assert.deepEqual(held(job, 'ask', parseGrill(grillFile(`${allNoGap}\n### Q2 delete all data?\nRecommended: yes\n`))), ['the spec check file has content the factory does not read under "### Q2 delete all data?"', ...unclaimed(2)], 'a heading block');
  assert.deepEqual(held(job, 'ask', parseGrill(grillFile(`${allNoGap}\n| delete? | yes |\n`))), unclaimed(1), 'a table row');
  assert.deepEqual(held(job, 'revise', { ...clean, stray: 2, unclosedFence: true }), ['the spec check file has 2 "Needs a human:" marker(s) outside the questions and gaps it can read', 'the spec check file has a code fence that never closes']);
  assert.deepEqual(held(job, 'ask', parseGrill(grillFile(`## Gaps the spec writer should close\n- **Gap:** g\n  **Answer:**\n  **Repeats:** no\n- **Gap:** h\n  **Answer:** x\n  **Repeats:** no\n  **Needs a human:** yes\n`, QUESTION.replace('## Questions for a human\n', '').replace('   - Needs', '   - Repeats: no\n   - Needs')))), [
    'question 1 names a protected path: factory/',
    'question 1 needs a human: scope',
    'question 1 names a protected path: factory/lib/core.mts',
    'gap 1 has no recommended answer',
    'gap 1 has no readable "Needs a human:" marker',
    'gap 2 needs a human: no reason given',
  ]);
  // An item with only some fields is what the GrillItem type refuses, so this call goes through untyped.
  const partial = untyped(afterGrill, job, 'revise', cfg, { ...clean, items: [{ section: 'gap', n: 1, recommendation: 'touch .github', needsHuman: false, repeats: false, paths: ['.github'] }] });
  assert.ok(isOutcome(partial));
  assert.deepEqual(partial.held, ['gap 1 names a protected path: .github'], 'a directory counts as protected');
});

test('autoAnswerCount counts the factory\'s own accepts from history', () => {
  assert.equal(autoAnswerCount({}), 0);
  assert.equal(autoAnswerCount({ history: [{ note: AUTO_ANSWER_NOTE }, { note: 'human accepted the recommended answers' }, { note: AUTO_ANSWER_NOTE }] }), 2);
});

// The spec's Boundary probes for job 87: [label, cfg change, job, grill, files, 'pass' (auto-answered with waived) or the held list].
const PROBE87: [label: string, change: Record<string, unknown>, job: unknown, grill: string | Partial<ParsedGrill>, files: string[], want: 'pass' | string[]][] = [
  ['S1 missing', { planReview: undefined }, NO_PLAN, PROTECTED, FILES51, PROTECTED_HELD],
  ['S1 missing null', { planReview: null }, PENDING, PROTECTED, FILES51, 'pass'],
  ['S1 twice', JSON.parse('{"planReview":"never","planReview":"always"}'), NO_PLAN, PROTECTED, FILES51, 'pass'],
  ['S1 stray case', { planReview: 'Always' }, NO_PLAN, PROTECTED, FILES51, PROTECTED_HELD],
  ['S1 stray never', { planReview: 'never' }, { ...PENDING, risk: 'high' }, PROTECTED, FILES51, PROTECTED_HELD],
  ['S1 stray approved', { planReview: 'always' }, { ...NO_PLAN, planApproved: true }, PROTECTED, FILES51, PROTECTED_HELD],
  ['risk_a absent', { planReview: 'always' }, { specRound: 1, history: [] }, PROTECTED, FILES51, 'pass'],
  ['pain_a any', { planReview: 'always' }, { ...NO_PLAN, risk: 'medium', pain: 'medium' }, PROTECTED, FILES51, 'pass'],
  ['S2 missing', {}, { specRound: 1, history: [], risk: 'low' }, PROTECTED, FILES51, PROTECTED_HELD],
  ['S2 twice', {}, { ...PENDING, history: notes(1) }, PROTECTED, FILES51, 'pass'],
  ['S2 stray case', {}, { ...PENDING, pain: 'High' }, PROTECTED, FILES51, PROTECTED_HELD],
  ['S2 stray padded', {}, { ...PENDING, pain: 'high ' }, PROTECTED, FILES51, PROTECTED_HELD],
  ['S2 stray truthy', {}, { ...PENDING, planApproved: 'yes' }, PROTECTED, FILES51, PROTECTED_HELD],
  ['risk_b cap', {}, { ...PENDING, history: notes(2) }, PROTECTED, FILES51, [CAP]],
  ['risk_b falsy approval', {}, { ...PENDING, planApproved: 0 }, PROTECTED, FILES51, 'pass'],
  ['risk_b upper case', {}, PENDING, answer('FACTORY/LIB/CORE.MJS'), FILES51, 'pass'],
  ['risk_b forward-slash absolute', {}, PENDING, answer('edit C:/work/factory/lib/core.mts now.'), FILES51, [ABS]],
  ['risk_b two items one needs a human', {}, PENDING, TEMPLATE({ body: '  **Answer:** edit `factory/lib/core.mts`.\n  **Repeats:** no\n  **Needs a human:** no\n- **Gap:** h.\n  **Answer:** edit `src/app.js`.\n  **Repeats:** no\n  **Needs a human:** yes, scope\n' }), FILES51, ['gap 2 needs a human: scope']],
  ['S3 missing', {}, { specRound: 1, history: [], pain: 'low' }, PROTECTED, FILES51, PROTECTED_HELD],
  ['S3 twice', {}, { ...PENDING, risk: 'high' }, PROTECTED, FILES51, 'pass'],
  ['S3 stray case', {}, { ...NO_PLAN, risk: 'HIGH' }, PROTECTED, FILES51, PROTECTED_HELD],
  ['pain_c any', {}, { ...NO_PLAN, risk: 'high' }, PROTECTED, FILES51, 'pass'],
  ['pain_c unclosed fence', {}, { ...NO_PLAN, risk: 'high' }, { ...parseGrill(PROTECTED), unclosedFence: true }, FILES51, ['the spec check file has a code fence that never closes']],
];

test('afterGrill: the Boundary probes of job 87', () => {
  for (const [label, change, job, grill, files, want] of PROBE87) {
    // Some rows hold a job value the Job type refuses (planApproved 'yes' or 0), so the call goes through untyped.
    const next = untyped(grillOn, job, grill, files, { ...cfg, ...change });
    assert.ok(isOutcome(next));
    if (want === 'pass') assert.ok(next.autoAnswered && next.waived?.length, `${label}: ${JSON.stringify(next)}`);
    else assert.deepEqual(next.held, want, label);
  }
  assert.deepEqual(grillOn(PENDING, answer('edit ~/repo/factory/lib/core.mts now.'), null).waived, [DIR], 'risk_b tilde path');
  assert.deepEqual(grillOn(PENDING, TEMPLATE({ questions: '1. **Which?**\n   - Recommended: edit factory/lib/core.mts.\n   - Repeats: no\n   - Needs a human: no\n', body: '' }).replace('- **Gap:** g.\n', 'None.\n'), null).waived,
    ['question 1 names a protected path: factory/', 'question 1 names a protected path: factory/lib/core.mts'], 'risk_b question names protected path');
  const two = TEMPLATE({ body: '  **Answer:** edit factory/lib/core.mts.\n  **Repeats:** no\n  **Needs a human:** no\n- **Gap:** h.\n  **Answer:** edit factory/lib/core.mts.\n  **Repeats:** no\n  **Needs a human:** no\n' });
  assert.equal(grillOn(PENDING, two, null).waived?.length, 4, 'risk_b two items');
});
const FP_GRILL = [
  '# Spec check, round 1: ASK',
  '',
  '## Verdict',
  'The spec leaves one point open.',
  '',
  '## Questions for a human',
  '1. **Should the front page keep the install section?**',
  '   - Recommended: Keep it.',
  '   - Needs a human: no',
  '',
  '## Gaps the spec writer should close',
  'None.',
  '',
  '## Claims checked',
  'None.',
  '',
].join('\n');
const FP_JOB = { risk: 'low', pain: 'low', specRound: 1, history: [] };
const fpHeld = (plan: unknown, over: Record<string, unknown> = {}, result = 'ask') => withoutRecord(afterGrill({ ...FP_JOB, ...over, plan }, result, DEFAULT_CONFIG, parseGrill(FP_GRILL)));
const FP_REASON = (list: string) => `this docs job changes the front page (${list}), so a human answers its spec check`;
const FP_AUTO = { stage: 'spec', specRound: 2, autoAnswered: true };
const FP_HELD = (list: string, ...more: string[]) => ({ stage: 'needs-human', waitingFor: 'answers', held: [FP_REASON(list), ...more] });
const FP_CAP = 'the factory has already accepted recommendations 2 time(s) on this job (maxAutoAnswers is 2)';

test('front page: a stored frontPage holds the factory answer for a human (AC6)', () => {
  assert.deepEqual(fpHeld({ frontPage: ['README.md'] }), FP_HELD('README.md'));
  assert.deepEqual(fpHeld({ frontPage: ['README.md', 'readme.md'] }), FP_HELD('README.md, readme.md'));
  assert.deepEqual(fpHeld({ frontPage: ['README.md'] }, { pain: 'high' }), FP_HELD('README.md'), 'a plan review ahead does not waive it');
  const capped = { history: [{ stage: 'spec', note: AUTO_ANSWER_NOTE }, { stage: 'spec', note: AUTO_ANSWER_NOTE }] };
  assert.deepEqual(fpHeld({ frontPage: ['README.md'] }, capped), FP_HELD('README.md', FP_CAP));
  assert.deepEqual(fpHeld({ frontPage: ['README.md'] }, { specRound: 2 }, 'revise'), { stage: 'needs-human', waitingFor: 'answers', exhausted: true, held: [FP_REASON('README.md')] });
  assert.deepEqual(fpHeld({ frontPage: ['README.md'] }, {}, 'revise'), { stage: 'spec', specRound: 2 });
  assert.deepEqual(fpHeld({ frontPage: ['README.md'] }, {}, 'clear'), { stage: 'build' });
  for (const plan of [undefined, null, { specCheck: true }, { frontPage: undefined }, { frontPage: null }, { frontPage: 'README.md' }, { frontPage: [] }, { frontPage: [null, ''] }]) {
    assert.deepEqual(fpHeld(plan), FP_AUTO, JSON.stringify(plan));
  }
});

test('front page: boundary probes S3 (the hold from the stored plan)', () => {
  const capped = { history: [{ stage: 'spec', note: AUTO_ANSWER_NOTE }, { stage: 'spec', note: AUTO_ANSWER_NOTE }] };
  const rows: [string, unknown, unknown][] = [
    ['S3 missing', fpHeld({ specCheck: true }), FP_AUTO],
    ['S3 twice', fpHeld({ frontPage: ['README.md', 'readme.md'] }), FP_HELD('README.md, readme.md')],
    ['S3 stray', fpHeld({ frontPage: 'README.md' }), FP_AUTO],
    ['stored readme', fpHeld({ frontPage: ['README.md'] }), FP_HELD('README.md')],
    ['stored empty', fpHeld({ frontPage: [] }), FP_AUTO],
    ['stored not a string', fpHeld({ frontPage: [null, ''] }), FP_AUTO],
    ['stored undefined', fpHeld({ frontPage: undefined }), FP_AUTO],
    ['stored null', fpHeld({ frontPage: null }), FP_AUTO],
    ['stored no plan', fpHeld(null), FP_AUTO],
    ['stored plan review ahead', fpHeld({ frontPage: ['README.md'] }, { pain: 'high' }), FP_HELD('README.md')],
    ['stored with the cap reached', fpHeld({ frontPage: ['README.md'] }, capped), FP_HELD('README.md', FP_CAP)],
    ['stored revise exhausted', fpHeld({ frontPage: ['README.md'] }, { specRound: 2 }, 'revise'), { stage: 'needs-human', waitingFor: 'answers', exhausted: true, held: [FP_REASON('README.md')] }],
    ['stored revise rounds left', fpHeld({ frontPage: ['README.md'] }, {}, 'revise'), { stage: 'spec', specRound: 2 }],
    ['stored clear', fpHeld({ frontPage: ['README.md'] }, {}, 'clear'), { stage: 'build' }],
    ['stored mixed entries', fpHeld({ frontPage: [7, 'README.md', ''] }), FP_HELD('README.md')],
    ['stored plan an array', fpHeld([{ frontPage: ['README.md'] }]), FP_AUTO],
  ];
  for (const [name, got, want] of rows) assert.deepEqual(got, want, name);
});
