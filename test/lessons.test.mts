// Lessons memory (#554): factory/memory/lessons.json is edited and committed by people, so a lesson with a field
// missing or of the wrong kind is ranked and counted like the others instead of stopping the brief.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  markSeen,
  selectLessons,
} from '../factory/lib/core.mts';
import { isPlain } from '../factory/lib/core/values.mts';

const lesson = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `Lesson ${id}.`, agents: ['builder'], types: ['bug'], surfaces: [], seen: 1, updatedAt: '2026-01-01T00:00:00.000Z', ...extra });

test('a lesson with no surfaces list is still selected for a brief, ranked like a lesson for every surface', () => {
  const { surfaces, ...damaged } = lesson('L1');
  const picked = selectLessons([damaged, lesson('L2', { surfaces: ['api'] }), 'not a lesson', null], { type: 'bug', surfaces: ['api'] });
  assert.deepEqual(picked.map((l) => l.id), ['L1', 'L2']);
});

test('a lesson with no updatedAt is selected without an error', () => {
  const { updatedAt, ...damaged } = lesson('L1');
  assert.deepEqual(selectLessons([damaged, lesson('L2')], { type: 'bug' }).map((l) => l.id).sort(), ['L1', 'L2']);
});

test('markSeen counts a sighting as a number when the stored count is text, and starts a missing job list', () => {
  const { jobs, ...noJobs }: Record<string, unknown> = lesson('L1', { seen: '2' });
  const { lessons } = markSeen([noJobs, null], 'L1', 'job-7', '2026-02-01T00:00:00.000Z');
  const [seen] = lessons;
  assert.ok(isPlain(seen));
  assert.equal(seen.seen, 3);
  assert.deepEqual(seen.jobs, ['job-7']);
});
