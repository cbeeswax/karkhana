// The kernel (#530 part 2): the core modules that can block or allow a merge, and the rule that nothing advisory
// joins them unseen. The measure is bench/kernel.mts; the bench reports its size and holds it to a maximum.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ADVISORY, KERNEL_ROOTS, coreSources, kernelOf } from '../bench/kernel.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const core = coreSources(root);
const kernel = kernelOf(core);

test('every import of the kernel is followed to the module that declares the name', () => {
  assert.deepEqual(kernel.unresolved, []);
  for (const r of KERNEL_ROOTS) assert.ok(kernel.modules.some((m) => m.startsWith(r)), `the root ${r} names a module`);
  assert.equal(kernel.of, core.size);
  assert.ok(kernel.modules.length < kernel.of / 2, `${kernel.modules.length} of ${kernel.of} modules: the kernel is the smaller half of the core`);
});

test('the kernel holds the merge decisions and what they check, and leaves out what only advises', () => {
  for (const inside of ['commands/gate.mts', 'commands/approve.mts', 'commands/merge.mts', 'commands/review.mts', 'config/stage-moves.mts', 'gate/scan.mts', 'review.mts', 'secrets.mts', 'evidence.mts', 'contracts/check.mts', 'strictness.mts']) {
    assert.ok(kernel.modules.includes(inside), `${inside} is in the kernel`);
  }
  for (const outside of ['memory/lessons.mts', 'memory/retro.mts', 'text/brief.mts', 'context/pack.mts', 'context/atlas.mts', 'next/index.mts', 'planner.mts', 'dashboard.mts', 'commands/lesson.mts', 'commands/queue.mts']) {
    assert.ok(core.has(outside), `${outside} exists`);
    assert.ok(!kernel.modules.includes(outside), `${outside} is outside the kernel`);
  }
  for (const a of ADVISORY) assert.ok([...core.keys()].some((m) => m === a || (a.endsWith('/') && m.startsWith(a))), `the advisory entry ${a} names a module`);
});

test('the advisory modules inside the kernel are the two known ones, and the list may only shrink', () => {
  const known = ['context/notes.mts (imported by host.mts)', 'context/probes-beyond.mts (imported by grill/build-note.mts)'];
  assert.deepEqual(kernel.advisory.filter((a) => !known.includes(a)), [], 'a kernel module imports an advisory one: import it from a kernel module, or move the code it needs');
  assert.deepEqual(known.filter((a) => !kernel.advisory.includes(a)), [], 'this one is out of the kernel: take it off the list and lower kernelAdvisoryMax in bench/floor.json');
});

test('kernelOf on small module sets: an index passes names on, and each import form is followed', () => {
  const sources = new Map([
    ['commands/gate.mts', "import { scan } from '../gate/index.mts';\nimport type { Lesson } from '../memory/index.mts';\nimport {\n  limit as cap,\n  type Size,\n} from '../spend/index.mts';\nimport { helper } from '../values.mts';\nexport function gate() {}\n"],
    ['gate/index.mts', "export { scan } from './scan.mts';\nexport { panel } from './panel.mts';\n"],
    ['gate/scan.mts', "import * as words from '../words.mts';\nexport function scan() {}\n"],
    ['gate/panel.mts', "import { lessons } from '../memory/index.mts';\nexport const panel = 1;\n"],
    ['spend/index.mts', "export * from './budget.mts';\nexport * from './growth.mts';\n"],
    ['spend/budget.mts', 'export const [floor, limit] = [1, 2];\n'],
    ['spend/growth.mts', 'export const growth = 1;\n'],
    ['memory/index.mts', "export { lessons } from './lessons.mts';\n"],
    ['memory/lessons.mts', 'export const lessons = [];\n'],
    ['values.mts', 'export async function helper() {}\n'],
    ['words.mts', 'export const a = 1;\n'],
    ['unused.mts', 'export const u = 1;\n'],
  ]);
  const k = kernelOf(sources, ['commands/gate'], ['memory/']);
  assert.deepEqual(k.modules, ['commands/gate.mts', 'gate/scan.mts', 'spend/budget.mts', 'values.mts', 'words.mts']);
  assert.deepEqual([k.of, k.unresolved, k.advisory], [12, [], []]);
  assert.equal(k.lines, 9 + 3 + 2 + 2 + 2);
  // A kernel module that starts to use a lesson is seen, with who imports it.
  const leaking = new Map(sources).set('gate/scan.mts', "import { lessons } from '../memory/index.mts';\nexport function scan() {}\n");
  assert.deepEqual(kernelOf(leaking, ['commands/gate'], ['memory/']).advisory, ['memory/lessons.mts (imported by gate/scan.mts)']);
  // A name no module declares is reported, never guessed.
  const broken = new Map(sources).set('gate/index.mts', "export { panel } from './panel.mts';\n");
  assert.deepEqual(kernelOf(broken, ['commands/gate'], ['memory/']).unresolved, ['commands/gate.mts: scan from gate/index.mts']);
  // A root that is a file names that file only; a prefix names each module under it.
  assert.deepEqual(kernelOf(sources, ['spend/growth.mts']).modules, ['spend/growth.mts']);
  assert.deepEqual(kernelOf(sources, ['spend/']).modules, ['spend/budget.mts', 'spend/growth.mts', 'spend/index.mts']);
});
