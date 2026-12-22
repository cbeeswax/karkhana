// Runs the real installer against throwaway git repositories and checks the config it writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  decideApproval,
  mergeConfig,
} from '../factory/lib/core.mts';
import { dig, isObject, isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';
import { APP_RB, RAILS_ESCALATE, RAILS_FULL, RAILS_FULL_CONFIG, RAILS_LOCK, RAILS_MINITEST, RAILS_STACK_LINES, RAILS_STEP, SAFETY_RULE } from './stack-fixtures.mts';
import { DJANGO_STACK_LINES, DJANGO_STEP, DJANGO_UV, DJANGO_UV_CONFIG, PLAIN_PYTHON } from './stack-fixtures.mts';
import { DOTNET_DATA_LINES, DOTNET_PROJECT, DOTNET_SLN_HEAD, DOTNET_SOLUTION, DOTNET_SOLUTION_CONFIG, DOTNET_STACK_LINES, DOTNET_STEP, DOTNET_WEB_CSPROJ, dotnetSlnLine } from './stack-fixtures.mts';
import { JAVA_FLYWAY_PATHS, JAVA_MAVEN, JAVA_STACK_LINES, JAVA_STEP } from './stack-fixtures.mts';
import { GO_GOOSE, GO_PLAIN, GO_STACK_LINES, GO_STEP } from './stack-fixtures.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const installer = join(root, 'install.mjs');
const configPath = (dir: string) => join(dir, 'factory', 'factory.config.json');

/** `v`, asserted to be a plain object. */
function obj(v: unknown): Record<string, unknown> {
  assert.ok(isPlain(v), 'a plain object');
  return v;
}

/** JSON text that must hold an object, parsed. */
const plain = (text: string): Record<string, unknown> => obj(JSON.parse(text));

/** `v` as a list, after asserting it is one. */
function list(v: unknown): unknown[] {
  assert.ok(Array.isArray(v), 'a list');
  return v;
}

/** What `{ ...v }` spreads: `v` when it is an object, else nothing, as a spread of undefined or null gives. */
const spreadable = (v: unknown): object => (isObject(v) ? v : {});

function withRepo(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'factory-install-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const install = (dir: string) => execFileSync(process.execPath, [installer, dir, '--no-labels', '--no-hook', '--no-skills'], { stdio: 'pipe' });

test('a new install gets the default lesson cap, not the cap this repository sets for itself', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  assert.equal(dig(own, 'memory', 'maxLessonsInBrief'), 40);
  assert.ok(list(dig(own, 'slop', 'generated')).includes('evals/cases/**'));
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.equal(dig(cfg, 'memory', 'maxLessonsInBrief'), DEFAULT_CONFIG.memory.maxLessonsInBrief);
    assert.equal(dig(cfg, 'memory', 'promoteAfter'), dig(own, 'memory', 'promoteAfter'));
    assert.deepEqual([cfg.checks, dig(cfg, 'slop', 'ignorePaths')], [[], []]);
    assert.deepEqual(dig(cfg, 'slop', 'generated'), list(dig(own, 'slop', 'generated')).filter((g) => g !== 'evals/cases/**'));
  });
});

test('a new install leaves the Never throws check off, though this repository opts in (lesson L78)', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  assert.equal(list(dig(own, 'probes', 'throwClaims')).length, 7);
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.probes, undefined);
  });
});

test('a new install leaves the Docs that change check off, though this repository opts in (lesson L51)', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  assert.deepEqual(dig(own, 'probes', 'docAnchors'), ['job.mjs', 'decideLoopStall', 'decideFastLane']);
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.probes, undefined);
  });
});

test('a new install leaves the Known gaps check off, though this repository opts in (lesson L119)', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  assert.equal(dig(own, 'probes', 'knownGaps'), 'factory/DESIGN.md');
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.probes, undefined);
  });
});

test('a new install leaves the regression check off, though this repository sets its command (#109 AC1)', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  assert.deepEqual(own.regression, { cmd: 'node scripts/regression-test.mts {files}', paths: ['test/*.test.mjs', 'test/*.test.mts'] });
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.regression, undefined);
  });
});

test('a new install gets no model evidence, though this repository records its model trials (#159 AC15)', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  const isPlain = (v: unknown): boolean => v !== null && typeof v === 'object' && !Array.isArray(v);
  assert.ok(isPlain(own.modelEvidence));
  assert.equal(Object.hasOwn(DEFAULT_CONFIG, 'modelEvidence'), false);
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.equal(cfg.modelEvidence, undefined);
  });
});

test('a new install leaves the backlog planner off, though this repository turns it on (#385 AC1)', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  assert.deepEqual(own.planner, { enabled: true, autoPick: false, roadmap: 146 });
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.equal(Object.hasOwn(cfg, 'planner'), false);
  });
});

test('an existing config is left byte for byte as it was', () => {
  withRepo((dir) => {
    mkdirSync(join(dir, 'factory'), { recursive: true });
    const before = `${JSON.stringify({ checks: ['npm test'], memory: { maxLessonsInBrief: 40 } }, null, 2)}\n`;
    writeFileSync(configPath(dir), before);
    install(dir);
    assert.equal(readFileSync(configPath(dir), 'utf8'), before);
  });
});

test('the mermaid oracle, a tool of this repository only, is not installed into a project', () => {
  withRepo((dir) => {
    install(dir);
    assert.equal(existsSync(join(dir, 'test', 'tools', 'mermaid-oracle.mts')), false);
    assert.equal(existsSync(join(dir, 'test')), false);
  });
});

test('the agent eval set, a tool of this repository only, is not installed into a project', () => {
  withRepo((dir) => {
    install(dir);
    assert.equal(existsSync(join(dir, 'evals')), false);
  });
});

test('a new install gets the function-contracts skill even with --no-skills, and no contracts key (#446 AC18)', () => {
  const skill = join('.claude', 'skills', 'function-contracts', 'SKILL.md');
  withRepo((dir) => {
    install(dir);
    assert.ok(readFileSync(join(dir, skill)).equals(readFileSync(join(root, skill))));
    assert.equal(Object.hasOwn(plain(readFileSync(configPath(dir), 'utf8')), 'contracts'), false);
  });
  const plugin = plain(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.ok(!JSON.stringify(plugin).includes('function-contracts'), 'the plugin manifest stays as it is');
});

test('a new install gets no gardener source, though this repository scans itself (#113)', () => {
  const own = plain(readFileSync(configPath(root), 'utf8'));
  assert.deepEqual(dig(own, 'collect', 'sources'), [{ type: 'inbox', dir: 'factory/inbox' }, { type: 'gardener', keep: ['bench/cases/**'] }]);
  withRepo((dir) => {
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual(dig(cfg, 'collect', 'sources'), [{ type: 'inbox', dir: 'factory/inbox' }]);
  });
});

// ------------------------------------------------ stack presets (#117)
/** A stack's repo: the fixture's files at their paths, and a `test` folder holding an empty .keep when its dirs list one. */
function writeFacts(dir: string, facts: { files: Record<string, string>; dirs: string[] }): void {
  for (const [rel, text] of Object.entries(facts.files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  if (facts.dirs.includes('test')) { mkdirSync(join(dir, 'test'), { recursive: true }); writeFileSync(join(dir, 'test', '.keep'), ''); }
}
const installText = (dir: string): string => install(dir).toString('utf8');
const outputLines = (text: string): string[] => text.split(/\r?\n/);
/** The lines after `Agent skills:`, up to the blank line that ends the block. */
const afterSkills = (text: string): string[] => {
  const ls = outputLines(text);
  const from = ls.findIndex((l) => l.startsWith('Agent skills:')) + 1;
  return ls.slice(from, ls.indexOf('', from));
};
const emptyConfig = (): Record<string, unknown> => {
  let cfg: Record<string, unknown> = {};
  withRepo((dir) => { install(dir); cfg = plain(readFileSync(configPath(dir), 'utf8')); });
  return cfg;
};
const template = () => plain(readFileSync(configPath(root), 'utf8'));
// The merged config is unknown, as a config read from a file is, so decideApproval is called through untyped.
const protectedReasons = (written: unknown, file = 'db/migrate/20240101000000_create_users.rb') => list(dig(untyped(decideApproval, { job: { id: 'job-1', risk: 'low', type: 'feature' }, recommendation: 'merge', files: [file] },
  mergeConfig(DEFAULT_CONFIG, written)), 'reasons')).filter((r) => typeof r === 'string' && r.startsWith('Touches protected paths'));

test('a new install of a Rails app gets the Rails preset and prints what it added (#117 AC16, AC17)', () => {
  const empty = emptyConfig();
  withRepo((dir) => {
    writeFacts(dir, RAILS_FULL);
    const out = installText(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual(cfg.checks, RAILS_FULL_CONFIG.checks);
    assert.deepEqual(cfg.setup, RAILS_FULL_CONFIG.setup);
    assert.deepEqual(dig(cfg, 'approval', 'escalatePaths'), [...list(dig(template(), 'approval', 'escalatePaths')), ...RAILS_ESCALATE]);
    assert.deepEqual(cfg.regression, { cmd: 'bundle exec rspec {files}', paths: ['spec/**/*_spec.rb'] });
    assert.deepEqual(dig(cfg, 'slop', 'rules'), [SAFETY_RULE]);
    const rest = (c: Record<string, unknown>) => ({ ...c, checks: null, setup: null, regression: null, approval: { ...spreadable(c.approval), escalatePaths: null }, slop: { ...spreadable(c.slop), rules: null } });
    assert.deepEqual(rest(cfg), rest(empty));
    assert.deepEqual(afterSkills(out), RAILS_STACK_LINES);
    const ls = outputLines(out);
    assert.deepEqual(ls.slice(ls.indexOf('Next:') + 1, ls.indexOf('Next:') + 3), RAILS_STEP);
    assert.ok(!out.includes('set "checks"'));
    assert.deepEqual(protectedReasons(cfg), ['Touches protected paths: db/migrate/20240101000000_create_users.rb']);
  });
  assert.deepEqual(protectedReasons(empty), []);
});

test('a new install of a minitest Rails app gets the test check and its regression command (#117 AC18)', () => {
  withRepo((dir) => {
    writeFacts(dir, RAILS_MINITEST);
    install(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual(cfg.checks, [{ name: 'test', cmd: 'bundle exec rails test' }]);
    assert.deepEqual(cfg.regression, { cmd: 'bundle exec rails test {files}', paths: ['test/**/*_test.rb'] });
    assert.equal(Object.hasOwn(obj(cfg.slop), 'rules'), false);
  });
});

test('an existing config in a Rails app is left alone and no Stack line is printed (#117 AC19)', () => {
  withRepo((dir) => {
    writeFacts(dir, RAILS_FULL);
    mkdirSync(join(dir, 'factory'), { recursive: true });
    const before = `${JSON.stringify({ checks: [] }, null, 2)}\n`;
    writeFileSync(configPath(dir), before);
    const out = installText(dir);
    assert.equal(readFileSync(configPath(dir), 'utf8'), before);
    assert.ok(!outputLines(out).some((l) => l.startsWith('Stack:')));
    assert.ok(out.includes('1. Open factory/factory.config.json and set "checks" to the commands that prove a build is good'));
  });
});

test('an empty repo and a Ruby gem with a dummy app get the default config (#117 AC20)', () => {
  const empty = emptyConfig();
  assert.deepEqual([empty.checks, empty.setup, empty.regression, dig(empty, 'slop', 'rules')], [[], null, undefined, undefined]);
  assert.deepEqual(dig(empty, 'approval', 'escalatePaths'), dig(template(), 'approval', 'escalatePaths'));
  withRepo((dir) => {
    const out = installText(dir);
    assert.deepEqual(afterSkills(out), ['Stack: none detected']);
    assert.ok(out.includes('  1. Open factory/factory.config.json and set "checks" to the commands that prove a build is good'));
  });
  withRepo((dir) => {
    writeFacts(dir, { files: { 'Gemfile': 'gem "rails"\n', 'Gemfile.lock': RAILS_LOCK, 'test/dummy/config/application.rb': APP_RB }, dirs: [] });
    assert.deepEqual(afterSkills(installText(dir)), ['Stack: none detected']);
    assert.deepEqual(plain(readFileSync(configPath(dir), 'utf8')), empty);
  });
});

test('the installer reads only regular files at the root, and only their first MiB (#117 AC21)', () => {
  withRepo((dir) => {
    writeFacts(dir, { files: { 'config/application.rb': APP_RB, 'Gemfile': 'gem "rails"\n' }, dirs: [] });
    mkdirSync(join(dir, 'Gemfile.lock'));
    assert.equal(afterSkills(installText(dir))[0], 'Stack: Ruby on Rails (preset applied)');
  });
  withRepo((dir) => {
    const filler = '    zzz (1.0.0)\n'.repeat(Math.ceil(1048576 / 16));
    writeFacts(dir, { files: { 'config/application.rb': APP_RB, 'Gemfile.lock': `${filler}    rails (7.1.3)\n` }, dirs: [] });
    assert.deepEqual(afterSkills(installText(dir)), ['Stack: none detected']);
  });
});

test('a new install of a Django project gets the Django preset, and a plain Python project the default config (#369 AC12)', () => {
  const empty = emptyConfig();
  withRepo((dir) => {
    writeFacts(dir, DJANGO_UV);
    const out = installText(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual([cfg.checks, cfg.setup, cfg.regression, dig(cfg, 'slop', 'rules')], [DJANGO_UV_CONFIG.checks, DJANGO_UV_CONFIG.setup, DJANGO_UV_CONFIG.regression, DJANGO_UV_CONFIG.slop.rules]);
    assert.deepEqual(dig(cfg, 'approval', 'escalatePaths'), dig(template(), 'approval', 'escalatePaths'));
    const rest = (c: Record<string, unknown>) => ({ ...c, checks: null, setup: null, regression: null, slop: { ...spreadable(c.slop), rules: null } });
    assert.deepEqual(rest(cfg), rest(empty));
    assert.deepEqual(afterSkills(out), DJANGO_STACK_LINES);
    const ls = outputLines(out);
    assert.deepEqual(ls.slice(ls.indexOf('Next:') + 1, ls.indexOf('Next:') + 3), DJANGO_STEP);
    const migration = 'shop/migrations/0002_backfill_order_totals.py';
    assert.deepEqual(protectedReasons(cfg, migration), [`Touches protected paths: ${migration}`]);
  });
  withRepo((dir) => {
    writeFacts(dir, PLAIN_PYTHON);
    assert.deepEqual(afterSkills(installText(dir)), ['Stack: none detected']);
    assert.deepEqual(plain(readFileSync(configPath(dir), 'utf8')), empty);
  });
});

test('install.mjs says why a new project may start with a regression command (#117 AC22)', () => {
  const text = readFileSync(join(root, 'factory', 'cli', 'install.mts'), 'utf8').split(/\r?\n/);
  assert.ok(text.includes('  delete cfg.regression; // this repository runs its regression check through scripts/regression-test.mts; a new project starts with it off unless its stack preset sets one (applied below)'));
});

// ------------------------------------------------ stack presets (#370): .NET, with the projects a root solution lists
const dotnetLines = (...ls: string[]): string => ls.join('\n') + '\n';
const MIGRATION = 'src/Shop.Data/Migrations/20240101000000_AddOrderNote.cs';
const DATA_SLN = (path: string): string => dotnetLines(...DOTNET_SLN_HEAD, dotnetSlnLine('Data', path, '{6D3A1C52-1E0B-4F5E-9C1D-2A1B3C4D5E65}'), 'EndProject', 'Global', 'EndGlobal');

test('a new install of a .NET solution reads the projects it lists and sends EF Core migrations to a human (#370 AC14 a)', () => {
  const empty = emptyConfig();
  withRepo((dir) => {
    writeFacts(dir, DOTNET_SOLUTION);
    const out = installText(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual([cfg.checks, cfg.setup], [DOTNET_SOLUTION_CONFIG.checks, DOTNET_SOLUTION_CONFIG.setup]);
    assert.deepEqual(dig(cfg, 'approval', 'escalatePaths'), [...list(dig(template(), 'approval', 'escalatePaths')), '**/Migrations/**']);
    assert.deepEqual(cfg.regression, DOTNET_SOLUTION_CONFIG.regression);
    const rest = (c: Record<string, unknown>) => ({ ...c, checks: null, setup: null, regression: null, approval: { ...spreadable(c.approval), escalatePaths: null } });
    assert.deepEqual(rest(cfg), rest(empty));
    assert.deepEqual(afterSkills(out), DOTNET_STACK_LINES);
    const ls = outputLines(out);
    assert.deepEqual(ls.slice(ls.indexOf('Next:') + 1, ls.indexOf('Next:') + 3), DOTNET_STEP);
    assert.deepEqual(protectedReasons(cfg, MIGRATION), [`Touches protected paths: ${MIGRATION}`]);
  });
  assert.deepEqual(protectedReasons(empty, MIGRATION), []);
});

test('a lone root .csproj gets setup and a build check, and a .sln without its header gets nothing (#370 AC14 b, c)', () => {
  const empty = emptyConfig();
  withRepo((dir) => {
    writeFacts(dir, DOTNET_PROJECT);
    const out = installText(dir);
    assert.deepEqual(afterSkills(out), ['Stack: .NET (preset applied)', '  setup: dotnet restore', '  check build: dotnet build']);
    assert.deepEqual(dig(plain(readFileSync(configPath(dir), 'utf8')), 'approval', 'escalatePaths'), dig(template(), 'approval', 'escalatePaths'));
  });
  withRepo((dir) => {
    writeFacts(dir, { files: { 'Shop.sln': 'not a solution\n' }, dirs: [] });
    assert.deepEqual(afterSkills(installText(dir)), ['Stack: none detected']);
    assert.deepEqual(plain(readFileSync(configPath(dir), 'utf8')), empty);
  });
});

test('a listed project reached through a link to a folder outside the repository is not read (#370 AC14 d)', () => {
  const outside = mkdtempSync(join(tmpdir(), 'factory-outside-'));
  try {
    mkdirSync(join(outside, 'Data'));
    writeFileSync(join(outside, 'Data', 'Data.csproj'), dotnetLines(...DOTNET_DATA_LINES));
    withRepo((dir) => {
      writeFileSync(join(dir, 'Shop.sln'), DATA_SLN('ext/Data/Data.csproj'));
      symlinkSync(outside, join(dir, 'ext'), 'junction');
      const out = installText(dir);
      assert.deepEqual(afterSkills(out), ['Stack: .NET (preset applied)', '  setup: dotnet restore', '  check build: dotnet build']);
      assert.deepEqual(dig(plain(readFileSync(configPath(dir), 'utf8')), 'approval', 'escalatePaths'), dig(template(), 'approval', 'escalatePaths'));
    });
    withRepo((dir) => {
      writeFileSync(join(dir, 'Shop.sln'), DATA_SLN('ext/Data/Data.csproj'));
      mkdirSync(join(dir, 'ext', 'Data'), { recursive: true });
      writeFileSync(join(dir, 'ext', 'Data', 'Data.csproj'), dotnetLines(...DOTNET_DATA_LINES));
      assert.equal(afterSkills(installText(dir))[1], '  escalate to a human: **/Migrations/**');
    });
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test('a Rails app with a stray project file in a subfolder installs as before (#370 AC14 e)', () => {
  let alone: unknown;
  withRepo((dir) => {
    writeFacts(dir, RAILS_FULL);
    install(dir);
    alone = plain(readFileSync(configPath(dir), 'utf8'));
  });
  withRepo((dir) => {
    writeFacts(dir, { files: { ...RAILS_FULL.files, 'NOTES.md': '# notes\n', 'docs/Tools.csproj': DOTNET_WEB_CSPROJ }, dirs: RAILS_FULL.dirs });
    const out = installText(dir);
    assert.deepEqual(plain(readFileSync(configPath(dir), 'utf8')), alone);
    assert.deepEqual(afterSkills(out), RAILS_STACK_LINES);
  });
});

// ------------------------------------------------ stack presets (#371): Java, Maven or Gradle
test('a new install of a Maven project gets the Java preset and sends Flyway migrations to a human (#371)', () => {
  const empty = emptyConfig();
  const migration = 'src/main/resources/db/migration/V2__add_order_note.sql';
  withRepo((dir) => {
    writeFacts(dir, JAVA_MAVEN);
    const out = installText(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual(cfg.checks, [{ name: 'test', cmd: './mvnw -B test' }]);
    assert.deepEqual(dig(cfg, 'approval', 'escalatePaths'), [...list(dig(template(), 'approval', 'escalatePaths')), ...JAVA_FLYWAY_PATHS]);
    assert.deepEqual(cfg.regression, { cmd: './mvnw -B test', paths: ['**/src/test/**'], results: 'target/surefire-reports' });
    const rest = (c: Record<string, unknown>) => ({ ...c, checks: null, regression: null, approval: { ...spreadable(c.approval), escalatePaths: null } });
    assert.deepEqual(rest(cfg), rest(empty));
    assert.deepEqual(afterSkills(out), JAVA_STACK_LINES);
    const ls = outputLines(out);
    assert.deepEqual(ls.slice(ls.indexOf('Next:') + 1, ls.indexOf('Next:') + 3), JAVA_STEP);
    assert.deepEqual(protectedReasons(cfg, migration), [`Touches protected paths: ${migration}`]);
  });
  assert.deepEqual(protectedReasons(empty, migration), []);
});

// ------------------------------------------------ stack presets (#372): Go, a module at the root
test('a new install of a Go module gets the Go preset, and a Rails app with a go.mod gets neither (#372)', () => {
  const empty = emptyConfig();
  const migration = 'internal/store/migration/00002_add_order_note.sql';
  withRepo((dir) => {
    writeFacts(dir, GO_GOOSE);
    const out = installText(dir);
    const cfg = plain(readFileSync(configPath(dir), 'utf8'));
    assert.deepEqual(cfg.checks, [{ name: 'vet', cmd: 'go vet ./...' }, { name: 'golangci-lint', cmd: 'golangci-lint run' }, { name: 'test', cmd: 'go test ./...' }]);
    assert.deepEqual(dig(cfg, 'approval', 'escalatePaths'), [...list(dig(template(), 'approval', 'escalatePaths')), '**/migration/**']);
    assert.deepEqual(cfg.regression, { cmd: 'go test -json ./...', paths: ['**/*_test.go'] });
    const rest = (c: Record<string, unknown>) => ({ ...c, checks: null, regression: null, approval: { ...spreadable(c.approval), escalatePaths: null } });
    assert.deepEqual(rest(cfg), rest(empty));
    assert.deepEqual(afterSkills(out), GO_STACK_LINES);
    const ls = outputLines(out);
    assert.deepEqual(ls.slice(ls.indexOf('Next:') + 1, ls.indexOf('Next:') + 3), GO_STEP);
    assert.deepEqual(protectedReasons(cfg, migration), [`Touches protected paths: ${migration}`]);
  });
  assert.deepEqual(protectedReasons(empty, migration), []);
  withRepo((dir) => {
    writeFacts(dir, { files: { ...RAILS_FULL.files, ...GO_PLAIN.files }, dirs: RAILS_FULL.dirs });
    const out = installText(dir);
    assert.deepEqual(afterSkills(out), ['Stack: found rails, go; no preset applied']);
    assert.deepEqual(plain(readFileSync(configPath(dir), 'utf8')), empty);
  });
});
