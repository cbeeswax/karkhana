// End-to-end tests of the job program: the feedback command, in factory/cli/job/feedback.mts (#591).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { jobText, makeRepo, toBuild } from './job-harness.mts';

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
