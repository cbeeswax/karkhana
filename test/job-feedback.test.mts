// End-to-end tests of the job program: the feedback command, in factory/cli/job/feedback.mts (#591).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { jobText, list, makeRepo, onMain, passReviews, present, specDone, toBuild } from './job-harness.mts';
import { isPlain } from '../factory/lib/core/values.mts';

test('feedback: a refused --to writes nothing, and a gap in the numbering overwrites nothing (#591)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Blocked for feedback');
    const dir = join(r.root, 'factory', 'jobs', id);
    assert.equal(r.job('block', id, '--reason', 'stuck').code, 0);
    const files = readdirSync(dir).sort();
    const state = jobText(r, id, 'job.json');
    const refused = r.job('feedback', id, 'use the cache', '--to', 'gate');
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /Cannot resume into "gate"\. Use --to intake, design, spec, acceptance or build\./);
    assert.deepEqual(readdirSync(dir).sort(), files, 'no feedback file is left behind');
    assert.equal(jobText(r, id, 'job.json'), state);

    assert.equal(r.job('feedback', id, 'first words').code, 0);
    assert.equal(r.job('feedback', id, 'second words').code, 0);
    rmSync(join(dir, 'feedback-1.md'));
    assert.equal(r.job('feedback', id, 'third words').code, 0);
    assert.match(jobText(r, id, 'feedback-2.md'), /second words/);
    assert.match(jobText(r, id, 'feedback-3.md'), /^# Human feedback 3\n[^]*third words/);
  } finally { r.cleanup(); }
});

test('feedback --allow-journey: the next gate passes the allowed edit, and the job ends waiting for a human at approval (#642)', () => {
  const r = makeRepo({ journeyTests: ['e2e/**'] });
  try {
    mkdirSync(join(r.root, 'e2e'));
    onMain(r, 'e2e/checkout.test.js', "// The checkout journey.\nconsole.log('checkout');\n");
    const id = toBuild(r, 'Change checkout');
    specDone(r, id);
    r.commit(id, 'e2e/checkout.test.js', "// The checkout journey.\nconsole.log('checkout');\n// pay later\n");
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('journey-test-edited'));

    // A path off the list is refused with the usage line, and nothing is written.
    const state = jobText(r, id, 'job.json');
    const refused = r.job('feedback', id, 'allow it', '--allow-journey', 'src/checkout.js');
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /"src\/checkout\.js" matches no journeyTests pattern \(e2e\/\*\*\)\. Usage: feedback <job> "<what the human said>" \[--to <stage>\] \[--allow-journey <path>\]/);
    assert.equal(jobText(r, id, 'job.json'), state);

    const allowed = r.job('feedback', id, 'The checkout journey changes with this feature.', '--allow-journey', 'e2e/checkout.test.js');
    assert.equal(allowed.code, 0, allowed.out);
    assert.match(allowed.out, /This job may change the journey test e2e\/checkout\.test\.js; it goes to a human at approval\./);
    const [allowance, ...more] = list(r.state(id).journeyAllowed);
    assert.deepEqual(more, []);
    assert.ok(isPlain(allowance));
    const { at, ...rest } = allowance;
    assert.deepEqual(rest, { path: 'e2e/checkout.test.js', by: 'human', round: 1 });
    assert.equal(new Date(String(at)).toISOString(), at);

    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('journey-test-edited'));
    const out = present(passReviews(r, id));
    assert.ok(out.out.includes('Escalated to a human by the rules; the approver did not run.'), out.out);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.match(present(s.blockedReason), /Edits a journey test a person allowed: e2e\/checkout\.test\.js/);
  } finally { r.cleanup(); }
});
