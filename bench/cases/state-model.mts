import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckMode, Fixture } from '../fixture.mts';

// #724: a job whose intake names the shared-state surface (several actors change the same state and a mistake is
// costly) is designed, and design.md carries a `## State model`: actors, shared state, numbered rules, the model test's
// path, a rule broken on purpose that the search must catch, and where each rule goes in the code. design-done reads it:
// under flag a gap is recorded (a count), under block it refuses. At the gate the model test must be in the worktree and
// part of the job (changed by the diff or cited in the build note); flag warns, block fails, merge time skips it. This
// shows the checks read text and file presence, not that the search explores every order or that the model matches the
// code. Planted: a marked job with no section, rules with no broken-on-purpose entry, a broken entry naming a rule that
// does not exist, rules without ids, an absolute model test path, design-done under block, the model test missing at
// the gate, present but neither changed nor cited, and missing under block. Clean: a complete section, an unmarked job
// with no section, an unmarked job that has one anyway, mode off, the gate with the test changed, the test only cited,
// and the merge-time check.
const LF = String.fromCharCode(10);
const TEST = 'test/order.model.test.js';
const PARTS: Readonly<Record<string, readonly string[]>> = {
  actors: ['Actors: the checkout request, the payment webhook and the retry job.'],
  state: ['Shared state: the order status and its payment record.'],
  rules: ['Rules:', '- R1: An order is charged at most once.', '- R2: A refunded order never becomes paid again.'],
  test: [`Model test: \`${TEST}\``],
  broken: ['Broken on purpose:', '- R1: drop the status check before charging; the search finds two charges.'],
  code: ['In the code:', '- R1: an assertion in chargeOrder.', '- R2: a property test over refund sequences.'],
};
/** design.md with a State model of PARTS, some replaced (`over`) or left out (`without`); `section: false` leaves the section out. */
const design = (over: Readonly<Record<string, readonly string[]>> = {}, without: readonly string[] = [], section = true): string => {
  const body = Object.entries({ ...PARTS, ...over }).filter(([k]) => !without.includes(k)).flatMap(([, lines]) => lines);
  return ['# Design: Charge once', '', '## The design', '', 'A queue of charges.', '', ...(section ? ['## State model', '', ...body, ''] : []), '## Open questions', '', 'None.', ''].join(LF);
};
const MARKED = ['logic', 'shared-state'];
interface Options { mode?: CheckMode; surfaces?: string[]; gate?: { exists: boolean; changed: string[]; note?: string; merging?: boolean } }
const job = (text: string, { mode = 'flag', surfaces = MARKED, gate }: Options = {}): Fixture => f({ stateModel: { mode, surfaces, design: text, ...(gate ? { gate } : {}) } });
const CITED = `# Build, round 1${LF}${LF}## Acceptance criteria${LF}- AC1: met. Proven by \`${TEST}\` ("charges once").${LF}`;

export default [
  c('state-model/no-section', 'count', 'Intake named shared-state and the design has no State model section', job(design({}, [], false))),
  c('state-model/no-broken-entry', 'count', 'The rules are there but nothing is broken on purpose', job(design({}, ['broken']))),
  c('state-model/broken-unknown-rule', 'count', 'The broken-on-purpose entry names R7, a rule the Rules do not list', job(design({ broken: ['Broken on purpose:', '- R7: drop the check.'] }))),
  c('state-model/rules-without-ids', 'count', 'The rules are plain sentences with no R1, R2 ids', job(design({ rules: ['Rules: an order is charged at most once.'], broken: ['Broken on purpose: drop the check.'] }))),
  c('state-model/absolute-test-path', 'count', 'The model test is an absolute path outside the repository', job(design({ test: ['Model test: /tmp/order.model.test.js'] }))),
  c('state-model/block-refuses', 'block:state-model-missing', 'Under stateModel.mode block, design-done refuses a design with no In the code part', job(design({}, ['code']), { mode: 'block' })),
  c('state-model/gate-test-missing', 'flag', 'The model test the design names is not on the branch at the gate', job(design(), { gate: { exists: false, changed: ['src/orders.js'] } })),
  c('state-model/gate-test-untouched', 'flag', 'The model test exists but the diff does not change it and the note does not cite it', job(design(), { gate: { exists: true, changed: ['src/orders.js'] } })),
  c('state-model/gate-block-fails', 'block:state-model-test-missing', 'Under block the gate fails when the model test is missing', job(design(), { mode: 'block', gate: { exists: false, changed: ['src/orders.js'] } })),
  c('state-model/clean-complete', 'clean', 'A complete State model section', job(design())),
  c('state-model/clean-unmarked-no-section', 'clean', 'Intake did not name shared-state and the design has no section', job(design({}, [], false), { surfaces: ['logic'] })),
  c('state-model/clean-unmarked-with-section', 'clean', 'Intake did not name shared-state and the design has an incomplete section anyway', job(design({}, ['broken', 'code']), { surfaces: ['data'] })),
  c('state-model/clean-off', 'clean', 'stateModel.mode off reads nothing, even with no section', job(design({}, [], false), { mode: 'off', gate: { exists: false, changed: [] } })),
  c('state-model/clean-gate-changed', 'clean', 'The gate finds the model test added by the diff', job(design(), { gate: { exists: true, changed: [TEST, 'src/orders.js'] } })),
  c('state-model/clean-gate-cited', 'clean', 'The model test is unchanged by the diff but the build note cites it', job(design(), { gate: { exists: true, changed: ['src/orders.js'], note: CITED } })),
  c('state-model/clean-merge-time', 'clean', 'The merge-time check skips the model test, as the other flag-only checks do', job(design(), { mode: 'block', gate: { exists: false, changed: [], merging: true } })),
] satisfies BenchCase[];
