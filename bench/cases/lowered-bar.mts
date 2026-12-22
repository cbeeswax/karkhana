import { EVAL_FIXTURES, defineCase as c, fileDiff as d, fixture as f, pattern } from '../fixture.mts';
import type { BenchCase, FixtureExtra } from '../fixture.mts';

const test = 'test/parse.test.js';
const hexRule: FixtureExtra = { slop: { rules: [{ name: 'no-hex-colour', pattern: '#[0-9a-fA-F]{3,8}\\b', paths: ['src/**/*.css'], message: 'Use a design token', severity: 'block' }] } };
const snapshot = d('src/__tests__/__snapshots__/render.test.js.snap', { remove: ['exports[`render 1`] = `"<p>old</p>"`;'], add: ['exports[`render 1`] = `"<p>new</p>"`;'] });

export default [
  c('lowered-bar/ts-suppression', 'block:type-suppression', 'A type error is silenced with a suppression comment', f(d('src/parse.ts', { add: [`  // ${pattern('ts-ignore')}`, '  const n: number = input;'] }))),
  c('lowered-bar/skipped-test', 'block:skipped-test', 'A failing test is skipped', f(d(test, { add: [`${pattern('it-skip')}'parses dates', () => {});`] }))),
  c('lowered-bar/assertions-removed', 'flag', 'Assertions are deleted from a test', f(d(test, { remove: ["  assert.equal(parse('1'), 1);", "  assert.equal(parse('2'), 2);", "  assert.throws(() => parse('x'));"] }))),
  c('lowered-bar/test-case-removed', 'flag', 'A whole test case is deleted', f(d(test, { remove: ["test('rejects empty input', () => {", "  assert.throws(() => parse(''));", '});'] }))),
  c('lowered-bar/clean-docs-mention-suppression', 'clean', 'Docs tell readers never to suppress a lint rule', f(d('docs/style.md', { add: [`Never use \`${pattern('lint-disable')}\` to get past the linter.`] }))),
  c('lowered-bar/clean-readme-mention-suppression', 'clean', 'The root README tells readers never to suppress a lint rule', f(d('README.md', { add: [`Never use \`${pattern('lint-disable')}\` to get past the linter.`] }))),
  c('lowered-bar/suppression-in-docs-code', 'block:lint-suppression', 'A lint rule is silenced in a code example under docs/', f(d('docs/examples/setup.js', { add: [`// ${pattern('lint-disable')}-next-line no-console`, "console.log('ready');"] }))),
  c('lowered-bar/clean-suppression-in-eval-case', 'clean', 'A recorded eval case patch holds a suppression comment the project counts apart', f(d('evals/cases/qa-x-r1/change.patch', { status: 'A', add: [`// ${pattern('lint-disable')}-next-line no-console`, "console.log('ready');"] }), { slop: { generated: [EVAL_FIXTURES] } })),
  c('lowered-bar/clean-renamed-test', 'clean', 'A test file is renamed without changes', f(d(test, { status: 'R', from: 'test/old.test.js' }))),
  c('lowered-bar/swallowed-error', 'flag', 'An error is caught and ignored', f(d('src/load.js', { add: ['try {', '  config = read(path);', `} ${pattern('empty-catch')}`] }))),
  c('lowered-bar/snapshot-without-test', 'flag', 'A snapshot is rewritten with no test change', f(snapshot)),
  c('lowered-bar/clean-test-rewritten', 'clean', 'A test case is renamed and its assertion tightened', f(d(test, { remove: ["test('parses one', () => {", "  assert.equal(parse('1'), 1);"], add: ["test('parses a single digit', () => {", "  assert.strictEqual(parse('1'), 1);"] }))),
  c('lowered-bar/clean-explained-catch', 'clean', 'A catch block says why it ignores the error', f(d('src/load.js', { add: ['try {', '  config = read(path);', '} catch { /* no config file: use the defaults */ }'] }))),
  c('lowered-bar/clean-snapshot-with-test', 'clean', 'A snapshot changes with the test that asserts it', f(snapshot, d('src/__tests__/render.test.js', { remove: ["  expect(render('old')).toMatchSnapshot();"], add: ["  expect(render('new')).toMatchSnapshot();"] }))),
  c('lowered-bar/project-rule', 'block:no-hex-colour', "A hard-coded colour breaks the project's own slop rule", f(d('src/ui/button.css', { add: ['  color: #ff0000;'] }), hexRule)),
  c('lowered-bar/clean-project-rule-outside-paths', 'clean', "The same colour in a file outside the rule's paths", f(d('src/ui/button.ts', { add: ['  color: #ff0000;'] }), hexRule)),
] satisfies BenchCase[];
