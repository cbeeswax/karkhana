// The CLI and model of each stage, and the reviewer family rule (#126). The runner's use of them is in
// test/job-runner.test.mts ("headless run: a stage on another CLI ...").
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  modelFamily,
  reviewerFamilyProblems,
  runnerChoice,
  stageRun,
} from '../factory/lib/core.mts';

const choice = (runner: unknown, models?: unknown) => runnerChoice({ runner, ...(models ? { models } : {}) });

test('runnerChoice reads runner.stages and drops each invalid entry with one problem', () => {
  const ok = choice({ stages: { review: { adapter: 'codex', model: 'gpt-6.2-sol' }, build: { model: 'opus' } } });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.runner.stages, { review: { adapter: 'codex', model: 'gpt-6.2-sol' }, build: { model: 'opus' } });
  assert.deepEqual([ok.runner.reviewerFamily, choice({}).runner.stages], ['any', {}]);
  const bad = choice({ stages: { deploy: {}, review: 'codex', build: { adapter: 'cursor' }, spec: { model: 'two words' }, grill: { cli: 'x' }, intake: { command: '' }, design: { adapter: 'gemini' } }, reviewerFamily: 'same' });
  assert.deepEqual(bad.runner.stages, { design: { adapter: 'gemini' } });
  assert.deepEqual(bad.problems, [
    'runner.stages.deploy is not a stage; use one of: intake, decompose, design, spec, grill, acceptance, build, review, approve.',
    'runner.stages.review must be an object with adapter, command or model (it is "codex").',
    'runner.stages.build.adapter must be one of: claude-code, codex, copilot, gemini, grok, kiro (it is "cursor").',
    'runner.stages.spec.model must be a model name (it is "two words").',
    'runner.stages.grill has an unknown key "cli"; use adapter, command or model.',
    'runner.stages.intake.command must be a non-empty string without control characters (it is "").',
    'runner.reviewerFamily must be one of: any, different (it is "same").',
  ]);
  assert.deepEqual(choice({ stages: [] }).problems, ['runner.stages must be an object of stages (it is []).']);
});

test('stageRun: a stage entry wins, and another CLI runs its own default command', () => {
  const runner = { adapter: 'claude-code', command: '/opt/claude', stages: { review: { adapter: 'codex', model: 'gpt-6.2-sol' }, build: { model: 'sonnet' }, grill: { adapter: 'gemini', command: '/opt/gemini' } } };
  assert.deepEqual(stageRun(runner, 'opus', 'review'), { adapter: 'codex', command: null, model: 'gpt-6.2-sol' });
  assert.deepEqual(stageRun(runner, 'opus', 'build'), { adapter: 'claude-code', command: '/opt/claude', model: 'sonnet' });
  assert.deepEqual(stageRun(runner, 'opus', 'grill'), { adapter: 'gemini', command: '/opt/gemini', model: 'opus' });
  assert.deepEqual(stageRun(runner, 'fable', 'intake'), { adapter: 'claude-code', command: '/opt/claude', model: 'fable' });
  assert.deepEqual(stageRun({ adapter: 'codex', command: null }, 'o3', 'spec'), { adapter: 'codex', command: null, model: 'o3' });
});

test('modelFamily reads the family from the name', () => {
  const rows = [['opus', 'claude'], ['sonnet', 'claude'], ['fable', 'claude'], ['claude-sonnet-5.5', 'claude'], ['gpt-6.2-sol', 'openai'], ['o3', 'openai'], ['gpt-5.3-codex', 'openai'],
    ['gemini-2.5-pro', 'gemini'], ['grok-4.6', 'grok'], ['opusx', null], ['auto', null], ['', null], [null, null]];
  for (const [m, f] of rows) assert.equal(modelFamily(m), f, String(m));
});

test('reviewerFamily different refuses a reviewer in the builder\'s family, and any checks nothing', () => {
  const models = DEFAULT_CONFIG.models;
  assert.deepEqual(reviewerFamilyProblems({ adapter: 'claude-code', reviewerFamily: 'any', stages: {} }, models), []);
  const same = reviewerFamilyProblems({ adapter: 'claude-code', reviewerFamily: 'different', stages: {} }, models);
  assert.deepEqual(same, [
    'runner.reviewerFamily is different, but the reviewer model "sonnet" is in the builder\'s family (claude, "opus"); give review another CLI and model in runner.stages.review.',
    'runner.reviewerFamily is different, but the reviewer model "opus" is in the builder\'s family (claude, "opus"); give review another CLI and model in runner.stages.review.',
  ]);
  const split = { adapter: 'claude-code', reviewerFamily: 'different', stages: { review: { adapter: 'codex', model: 'gpt-6.2-sol' } } };
  assert.deepEqual(reviewerFamilyProblems(split, models), []);
  assert.deepEqual(choice({ reviewerFamily: 'different', stages: { review: { adapter: 'codex', model: 'gpt-6.2-sol' } } }).problems, []);
  assert.deepEqual(reviewerFamilyProblems({ ...split, stages: { review: { model: 'my-model' } } }, models), ['runner.reviewerFamily is different, but the reviewer model "my-model" names no family the factory knows.']);
  assert.deepEqual(reviewerFamilyProblems({ ...split, stages: { build: { model: 'house' } } }, models), ['runner.reviewerFamily is different, but the builder\'s model "house" names no family the factory knows.']);
  assert.equal(choice({ reviewerFamily: 'different' }).problems.length, 2, 'runnerChoice reports the rule');
});
