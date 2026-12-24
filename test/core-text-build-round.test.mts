// Tests of factory/lib/core/text/build-round.mts (#652): why a build round exists, and what the builder brief tells it to read first.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRound,
  renderBrief,
  renderBriefs,
} from '../factory/lib/core.mts';
import type { HistoryEntry, Job } from '../factory/lib/core/types.mts';
import { briefJob } from './core-shared.mts';

const h = (stage: string, note?: string): HistoryEntry => ({ stage, at: '2026-12-24T10:00:00.000Z', ...(note ? { note } : {}) });
const PLANNED = [h('intake'), h('spec'), h('grill')];
const FIRST = [...PLANNED, h('build', '1 acceptance test file written')];
const inBuild = (history: HistoryEntry[], round = 1): Job => ({ ...briefJob, stage: 'build', round, baseRef: 'origin/main', history });

test('buildRound: null outside build; the first build and every way back into build is told apart (#652)', () => {
  assert.equal(buildRound({ ...briefJob, stage: 'gate', history: FIRST }), null);
  assert.deepEqual(buildRound(inBuild(FIRST)), { kind: 'first', read: [] });
  assert.deepEqual(buildRound(inBuild([])), { kind: 'first', read: [] }, 'no history reads as the first build');
  assert.deepEqual(buildRound(inBuild([...PLANNED, h('needs-human', 'plan needs a human'), h('build', 'plan approved by human')])), { kind: 'first', read: [] });
  assert.deepEqual(buildRound(inBuild([...FIRST, h('gate'), h('build', 'gate failed (1)')])), { kind: 'gate', read: ['gate-1.md'] });
  assert.deepEqual(buildRound(inBuild([...FIRST, h('gate'), h('build', 'gate failed (1): the base conflicts')], 2)), { kind: 'gate', read: ['gate-2.md'] });
  assert.deepEqual(buildRound(inBuild([...FIRST, h('gate'), h('review'), h('build', 'rework after review: code')], 2)), { kind: 'review', read: ['review-1-*.md'] });
  assert.deepEqual(buildRound(inBuild([...FIRST, h('gate'), h('review'), h('approve'), h('build', 'base moved: see base-1.md')], 2)), { kind: 'base', read: ['base-1.md'] });
  assert.deepEqual(buildRound(inBuild([...FIRST, h('gate'), h('needs-human', 'stall'), h('build', 'human feedback 3')])), { kind: 'feedback', read: ['feedback-3.md'] });
  assert.deepEqual(buildRound(inBuild([...FIRST, h('needs-human', 'budget'), h('build', 'budget raised by a human')])), { kind: 'continued', read: [] });
  assert.deepEqual(buildRound(inBuild([...FIRST, h('gate'), h('design', 're-route: x'), h('spec'), h('build')])), { kind: 'redesign', read: [] });
});

test('buildRound: the visit starts at the last move into build, so repeated build entries and a bad round do not confuse it', () => {
  assert.deepEqual(buildRound(inBuild([...FIRST, h('gate'), h('build', 'gate failed (1)'), h('build', 'note')])), { kind: 'gate', read: ['gate-1.md'] });
  assert.deepEqual(buildRound({ ...inBuild([...FIRST, h('gate'), h('build')]), round: Number.NaN }), { kind: 'gate', read: ['gate-1.md'] });
});

const builderBrief = (job: Job): string => renderBrief(job, [], undefined, [], 'builder');
const FIX = 'This is a fix round: from `spec.md`, read the Acceptance criteria section whole and only the other sections the failure names or that the lines you will change fall under; do not re-read `design.md` or files you are not changing.';
const DIFF = "The branch already has this job's commits: start from `git diff --stat origin/main...HEAD` and the newest `build-<n>.md`";

test('the builder brief of a round-2 build after a failed gate names the gate file and carries the fix-round instruction (#652)', () => {
  const brief = builderBrief(inBuild([...FIRST, h('gate'), h('review'), h('build', 'rework after review: code'), h('gate'), h('build', 'gate failed (1)')], 2));
  assert.ok(brief.endsWith(`## This build round\n\n**Round kind:** fix after a failed gate.\n\nRead \`gate-2.md\` first: it says what this round fixes. ${FIX}\n\n${DIFF}, then read only the files you will change, by part (the lines around the change) where a file is long.\n`), brief);
  const review = builderBrief(inBuild([...FIRST, h('gate'), h('review'), h('build', 'rework after review: code')], 2));
  assert.ok(review.includes(`Read every \`review-1-*.md\` that failed first: it says what this round fixes. ${FIX}`), review);
});

test('a round-1 builder brief names the first build and carries neither the fix-round nor the diff instruction (#652)', () => {
  const brief = builderBrief(inBuild(FIRST));
  assert.ok(brief.endsWith('## This build round\n\n**Round kind:** first build: nothing has been built on this branch for this job yet.\n'), brief);
  assert.ok(!brief.includes('fix round') && !brief.includes('git diff --stat'), brief);
  const redesign = builderBrief(inBuild([...FIRST, h('gate'), h('design', 're-route: x'), h('spec'), h('build')]));
  assert.ok(!redesign.includes('fix round') && redesign.includes(DIFF), 'a rebuild against a changed spec reads the spec whole but starts from the diff');
});

test('only the builder brief of a job in build carries the build round, so the other briefs and earlier stages stay as they were (#652)', () => {
  const job = inBuild([...FIRST, h('gate'), h('build', 'gate failed (1)')]);
  for (const [name, text] of Object.entries(renderBriefs(job, []))) assert.equal(text.includes('## This build round'), name === 'brief-builder.md', name);
  assert.equal(builderBrief({ ...job, stage: 'review' }), builderBrief({ ...job, stage: 'review', history: [] }));
  const plain = builderBrief({ ...job, stage: 'review' });
  assert.ok(builderBrief(job).startsWith(plain.trimEnd()), 'the round section is last, so the brief without it is a prefix of the brief with it');
});
