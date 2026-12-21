// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import {
  globToRegExp,
  isPlain,
} from './paths.mts';
import { under } from './review.mjs';
import {
  TOML_KEY,
  TOML_TABLE,
  addedDependencies,
  lower,
  pep503,
} from './gate.mjs';
import { own } from './spend.mjs';

/** The gems that count as evidence of each tool a Rails project may use, read from Gemfile.lock or else the Gemfile. */
const RAILS_GEMS = {
  rails: ['rails', 'railties'],
  rubocop: ['rubocop', 'rubocop-rails', 'rubocop-rails-omakase'],
  rspec: ['rspec-core', 'rspec-rails'],
  packwerk: ['packwerk'],
  strongMigrations: ['strong_migrations'],
};
/** One uncommented `gem "name"` line of a Gemfile, per gem name. Built from the fixed names above, never from input. */
const GEMFILE_LINES = new Map(Object.values(RAILS_GEMS).flat().map((name) => [name, new RegExp(`^[ \\t]*gem[ \\t]+["']${name}["']`)]));

/**
 * Does the project use one of `names`? When Gemfile.lock is a string only the lock counts: a line of exactly four
 * spaces, the name, a space and `(` is a resolved gem. Otherwise a Gemfile line `gem "name"` counts. Lines split at LF.
 */
function gemUsed(files, names) {
  const lock = files['Gemfile.lock'];
  if (typeof lock === 'string') return lock.split('\n').some((line) => names.some((name) => line.startsWith(`    ${name} (`)));
  const gemfile = files.Gemfile;
  if (typeof gemfile !== 'string') return false;
  return gemfile.split('\n').some((line) => names.some((name) => GEMFILE_LINES.get(name).test(line)));
}

const MIGRATION_DIRS = ['db/migrate/**', 'db/*_migrate/**'];

function railsConfig({ files, dirs }) {
  const has = (path) => typeof files[path] === 'string';
  const uses = (tool) => gemUsed(files, RAILS_GEMS[tool]);
  const checks = [];
  if (uses('rubocop') && has('.rubocop.yml')) checks.push({ name: 'rubocop', cmd: 'bundle exec rubocop' });
  if (uses('packwerk') && has('packwerk.yml')) checks.push({ name: 'packwerk', cmd: 'bundle exec packwerk check' });
  let regression = null;
  if (uses('rspec')) {
    checks.push({ name: 'rspec', cmd: 'bundle exec rspec' });
    regression = { cmd: 'bundle exec rspec {files}', paths: ['spec/**/*_spec.rb'] };
  } else if (dirs.includes('test')) {
    checks.push({ name: 'test', cmd: 'bundle exec rails test' });
    regression = { cmd: 'bundle exec rails test {files}', paths: ['test/**/*_test.rb'] };
  }
  const out = {
    approval: { escalatePaths: [...MIGRATION_DIRS, 'db/schema.rb', 'db/*_schema.rb', 'db/structure.sql', 'db/*_structure.sql'] },
    setup: ['bundle install'],
  };
  if (regression && has('config/database.yml')) out.setup.push('bundle exec rails db:test:prepare');
  if (checks.length) out.checks = checks;
  if (regression) out.regression = regression;
  if (uses('strongMigrations')) {
    out.slop = { rules: [{ name: 'strong-migrations-bypass', pattern: 'safety_assured', paths: [...MIGRATION_DIRS], message: 'safety_assured turns strong_migrations off for this migration; say why in the pull request', severity: 'flag' }] };
  }
  return out;
}

// The Django preset reads TOML and lock files with these, at install time only (never on diff text, so they are not in
// SCAN_PATTERNS). The manifest patterns it reuses (TOML_TABLE, TOML_KEY, addedDependencies) are declared further down;
// they are read only when detect or config runs, after the module has loaded.
const PY_PACKAGES = /^\s*\[\s*(?:dev-)?packages\s*\]/;
const LOCKED_PACKAGE = /^name = "([^"]*)"$/;
const RUFF_TABLE = /^\s*\[\s*tool\.ruff\s*[.\]]/;
const PY_LIST_FILES = ['requirements.txt', 'requirements-dev.txt', 'pyproject.toml'];
const PY_LOCKS = ['poetry.lock', 'uv.lock'];

/**
 * The PEP 503 names of every package a Python project's probed root files declare: the gate's manifest reader on the
 * requirements files and pyproject.toml, bare keys of a Pipfile's [packages] and [dev-packages], and `name = "..."` lines
 * of poetry.lock and uv.lock. Any file counts. A Set, so a package named like an Object member is an ordinary name.
 */
function pythonDependencies(files) {
  const names = new Set();
  const textOf = (path) => (typeof files[path] === 'string' ? files[path].split(/\r?\n/) : null);
  for (const path of PY_LIST_FILES) {
    const lines = textOf(path);
    if (!lines) continue;
    const added = lines.map((text, i) => ({ n: i + 1, text }));
    for (const { name } of addedDependencies({ path, added, removed: [], context: [] }, files[path])) names.add(pep503(name));
  }
  let inPackages = false;
  for (const line of textOf('Pipfile') ?? []) {
    if (TOML_TABLE.test(line)) inPackages = PY_PACKAGES.test(line);
    else if (inPackages) {
      const key = line.match(TOML_KEY);
      if (key) names.add(pep503(key[1]));
    }
  }
  for (const path of PY_LOCKS) {
    for (const line of textOf(path) ?? []) {
      const locked = line.match(LOCKED_PACKAGE);
      if (locked) names.add(pep503(locked[1]));
    }
  }
  return names;
}

/** The installer a Python project's root files show, the first that applies: uv, poetry, pipenv, pip, else null. */
function pythonTool(files) {
  const has = (path) => typeof files[path] === 'string';
  if (has('uv.lock')) return 'uv';
  if (has('poetry.lock')) return 'poetry';
  if (has('Pipfile')) return 'pipenv';
  if (has('requirements.txt') || has('requirements-dev.txt')) return 'pip';
  return null;
}

/** Per installer: its setup line (pip's is built from the requirements files there are), its prefix and Django's runner. */
const MANAGE_TEST = 'python manage.py test --noinput';
const PY_TOOLS = Object.freeze({
  uv: { setup: () => 'uv sync --locked', run: 'uv run --locked ', manage: `uv run --locked ${MANAGE_TEST}` },
  poetry: { setup: () => 'poetry install --no-root', run: 'poetry run ', manage: `poetry run ${MANAGE_TEST}` },
  pipenv: { setup: () => 'pipenv sync --dev', run: 'pipenv run ', manage: `pipenv run ${MANAGE_TEST}` },
  pip: {
    setup: (files) => ['python -m pip install', ...['requirements.txt', 'requirements-dev.txt'].filter((p) => typeof files[p] === 'string').map((p) => `-r ${p}`)].join(' '),
    run: 'python -m ',
    manage: MANAGE_TEST,
  },
});
const NO_PY_TOOL = { run: 'python -m ', manage: MANAGE_TEST };

const DJANGO_MIGRATIONS = ['**/migrations/*.py'];
const DJANGO_RULES = [
  { name: 'django-migration-raw-sql', pattern: '\\bRunSQL\\(', message: "RunSQL runs raw SQL that Django's migration state does not see and cannot reverse without reverse_sql; say in the pull request why the ORM operations would not do" },
  { name: 'django-migration-non-atomic', pattern: '\\batomic\\s*=\\s*False\\b', message: 'atomic = False runs this migration or step outside a transaction, so a failure part-way leaves the database half-migrated; say in the pull request why it needs to' },
  { name: 'django-migration-state-split', pattern: '\\bSeparateDatabaseAndState\\(', message: "SeparateDatabaseAndState changes the database and Django's model state separately, so the two can drift apart; say in the pull request how they were checked to match" },
];

const PYTEST_REPORT = '.factory/pytest-junit.xml';
const PYTEST_REGRESSION_REPORT = '.factory/regression-junit.xml';

function djangoConfig({ files }) {
  const deps = pythonDependencies(files);
  const tool = pythonTool(files);
  const { run, manage } = tool ? PY_TOOLS[tool] : NO_PY_TOOL;
  const ruffConfigured = typeof files['ruff.toml'] === 'string' || typeof files['.ruff.toml'] === 'string'
    || (typeof files['pyproject.toml'] === 'string' && files['pyproject.toml'].split(/\r?\n/).some((line) => RUFF_TABLE.test(line)));
  const pytest = deps.has('pytest') || deps.has('pytest-django');
  const checks = [];
  if (deps.has('ruff')) checks.push({ name: 'ruff', cmd: `${run}ruff check` });
  else if (ruffConfigured) checks.push({ name: 'ruff', cmd: 'ruff check' });
  // pytest writes JUnit XML into .factory/, which the installer's .gitignore lines leave out of git, so the gate can
  // read which tests ran (the check's and the regression check's `results`).
  checks.push(pytest ? { name: 'pytest', cmd: `${run}pytest --junitxml=${PYTEST_REPORT}`, results: PYTEST_REPORT } : { name: 'test', cmd: manage });
  const out = {};
  if (tool) out.setup = [PY_TOOLS[tool].setup(files)];
  out.checks = checks;
  if (pytest) out.regression = { cmd: `${run}pytest {files} --junitxml=${PYTEST_REGRESSION_REPORT}`, paths: ['**/test_*.py', '**/*_test.py', '**/tests.py'], results: PYTEST_REGRESSION_REPORT };
  out.slop = { rules: DJANGO_RULES.map((rule) => ({ name: rule.name, pattern: rule.pattern, paths: [...DJANGO_MIGRATIONS], message: rule.message, severity: 'flag' })) };
  return out;
}

// The .NET preset reads solution, project and MSBuild props files with these, at install time only (never on diff text,
// so they are not in SCAN_PATTERNS). The XML readers below each make one pass with indexOf, so none rescans its text.
const DOTNET_ROOT_GLOBS = Object.freeze(['*.sln', '*.slnx', '*.slnf', '*.*proj']);
const DOTNET_ROOT_FILE = DOTNET_ROOT_GLOBS.map((glob) => globToRegExp(glob, { ignoreCase: true }));
const DOTNET_PROJECT_FILE = /\.(?:cs|fs)proj$/i;
const SLN_HEADER = 'Microsoft Visual Studio Solution File, Format Version';
const SLN_PROJECT = /^\s*Project\("[^"]*"\)\s*=\s*"[^"]*"\s*,\s*"([^"]*)"/;
const XML_ATTRIBUTES = Object.freeze({
  Include: /\sInclude\s*=\s*(?:"([^"]*)"|'([^']*)')/,
  Path: /\sPath\s*=\s*(?:"([^"]*)"|'([^']*)')/,
  Sdk: /\sSdk\s*=\s*(?:"([^"]*)"|'([^']*)')/,
});
const MTP_RUNNER = /"runner"\s*:\s*"Microsoft\.Testing\.Platform"/i;
const SAFE_TARGET = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const EF_CORE = 'microsoft.entityframeworkcore';
const DOTNET_TEST_IDS = new Set(['microsoft.net.test.sdk', 'mstest.sdk', 'xunit.v3', 'tunit', 'microsoft.testing.platform']);

/** `text` with every `<!--` up to and including the next `-->` removed, and an unclosed comment removed to the end. */
function withoutXmlComments(text) {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = text.indexOf('<!--', pos);
    if (start === -1) return out + text.slice(pos);
    out += text.slice(pos, start);
    const end = text.indexOf('-->', start + 4);
    if (end === -1) return out;
    pos = end + 3;
  }
}

/** The tags of every `element` in `text`: `<element` followed by white space, `/` or `>`, up to the next `>`. */
function xmlTags(text, element) {
  const tags = [];
  const open = `<${element}`;
  let pos = 0;
  for (;;) {
    const start = text.indexOf(open, pos);
    if (start === -1) return tags;
    const after = text[start + open.length];
    if (after === undefined) return tags;
    if (after !== '/' && after !== '>' && !/\s/.test(after)) { pos = start + 1; continue; }
    const end = text.indexOf('>', start);
    if (end === -1) return tags;
    tags.push(text.slice(start, end + 1));
    pos = end + 1;
  }
}

/** The value of attribute `name` (a key of XML_ATTRIBUTES) in `tag`, or null. */
function xmlAttribute(tag, name) {
  const m = XML_ATTRIBUTES[name].exec(tag);
  return m ? (m[1] ?? m[2]) : null;
}

/** A `;`-separated list (a package id list, an Sdk value), each part trimmed and lower-cased, empty parts dropped. */
const idList = (value) => (value === null ? [] : value.split(';').map((part) => part.trim().toLowerCase()).filter(Boolean));

/** The package ids of every `element` (PackageReference, PackageVersion) in an MSBuild text, comments removed. */
function packageIds(text, element) {
  return xmlTags(withoutXmlComments(text), element).flatMap((tag) => idList(xmlAttribute(tag, 'Include')));
}

/**
 * The root files of a .NET project, in default sort order of their names, each with its kind: `solution` (a .sln with
 * its header, a .slnx holding `<Solution`), `project` (a .csproj or .fsproj holding `<Project`) or `other`, which MSBuild
 * still counts when it looks for the one file in the folder.
 */
function dotnetRoot(files) {
  return Object.keys(files)
    .filter((name) => !name.includes('/') && typeof files[name] === 'string' && DOTNET_ROOT_FILE.some((re) => re.test(name)))
    .sort()
    .map((name) => {
      const text = files[name];
      const lower = name.toLowerCase();
      let kind = 'other';
      if ((lower.endsWith('.sln') && text.includes(SLN_HEADER)) || (lower.endsWith('.slnx') && text.includes('<Solution'))) kind = 'solution';
      else if (DOTNET_PROJECT_FILE.test(name) && text.includes('<Project')) kind = 'project';
      return { name, kind, text };
    });
}

/** The .NET preset's follow: the .csproj and .fsproj paths every root solution lists, relative to the root. */
function dotnetProjects({ files }) {
  const paths = [];
  for (const { name, kind, text } of dotnetRoot(files)) {
    if (kind !== 'solution') continue;
    const listed = name.toLowerCase().endsWith('.sln')
      ? text.split(/\r?\n/).map((line) => SLN_PROJECT.exec(line)?.[1]).filter((p) => p !== undefined)
      : xmlTags(withoutXmlComments(text), 'Project').map((tag) => xmlAttribute(tag, 'Path')).filter((p) => p !== null);
    for (const candidate of listed) {
      let path = candidate.replaceAll(String.fromCharCode(92), '/');
      while (path.startsWith('./')) path = path.slice(2);
      if (DOTNET_PROJECT_FILE.test(path)) paths.push(path);
    }
  }
  return paths;
}

/** Whether a .NET project uses EF Core and has tests, from its project files and its MSBuild props files. */
function dotnetEvidence(files) {
  const projects = Object.keys(files).filter((path) => DOTNET_PROJECT_FILE.test(path) && typeof files[path] === 'string');
  const ids = projects.flatMap((path) => packageIds(files[path], 'PackageReference'));
  if (typeof files['Directory.Build.props'] === 'string') ids.push(...packageIds(files['Directory.Build.props'], 'PackageReference'));
  if (typeof files['Directory.Packages.props'] === 'string') ids.push(...packageIds(files['Directory.Packages.props'], 'PackageVersion'));
  const ef = ids.some((id) => id === EF_CORE || id.startsWith(`${EF_CORE}.`));
  const mstestSdk = (path) => {
    const [first] = xmlTags(withoutXmlComments(files[path]), 'Project');
    return first !== undefined && idList(xmlAttribute(first, 'Sdk')).some((part) => part.startsWith('mstest.sdk'));
  };
  const tests = ids.some((id) => DOTNET_TEST_IDS.has(id)) || projects.some(mstestSdk);
  return { ef, tests };
}

/**
 * The .NET config: the Migrations escalation when EF Core is used, then a restore setup and a test (or else build)
 * check acting on the target, the root's one solution or else its one project. A target that is the only root file is
 * left for the dotnet CLI to find; any other is named, only when its name is safe to put in a command.
 */
const DOTNET_REGRESSION_REPORTS = '.factory/regression-trx';
const DOTNET_TEST_PATHS = Object.freeze(['**/*Tests.cs', '**/*Test.cs', '**/*.Tests/**/*.cs', '**/*.Test/**/*.cs', '**/tests/**/*.cs', '**/test/**/*.cs']);

function dotnetConfig({ files }) {
  const root = dotnetRoot(files);
  const solutions = root.filter((r) => r.kind === 'solution');
  const projects = root.filter((r) => r.kind === 'project');
  let target = null;
  if (solutions.length === 1) [target] = solutions;
  else if (!solutions.length && projects.length === 1) [target] = projects;
  const { ef, tests } = dotnetEvidence(files);
  const out = {};
  if (ef) out.approval = { escalatePaths: ['**/Migrations/**'] };
  if (!target) return out;
  const alone = root.length === 1;
  if (!alone && !SAFE_TARGET.test(target.name)) return out;
  const arg = alone ? '' : ` ${target.name}`;
  out.setup = [`dotnet restore${arg}`];
  // Microsoft.Testing.Platform's dotnet test takes a named solution or project only through --solution or --project.
  const mtp = typeof files['global.json'] === 'string' && MTP_RUNNER.test(files['global.json']);
  const testArg = mtp && !alone ? ` --${target.kind} ${target.name}` : arg;
  out.checks = [tests ? { name: 'test', cmd: `dotnet test${testArg}` } : { name: 'build', cmd: `dotnet build${arg}` }];
  // dotnet test takes no list of files, so the regression check runs the whole suite (#467), with VSTest's TRX logger
  // writing one report per test project. Microsoft.Testing.Platform needs an extension for TRX, so it gets none.
  if (tests && !mtp) out.regression = { cmd: `dotnet test${testArg} --logger trx --results-directory ${DOTNET_REGRESSION_REPORTS}`, paths: DOTNET_TEST_PATHS, results: DOTNET_REGRESSION_REPORTS };
  return out;
}

// ------------------------------------------------ Java (#371): Maven or Gradle, with Flyway or Liquibase

const MAVEN_FILES = ['pom.xml'];
const GRADLE_FILES = ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'];
// The build files a Java project names its dependencies and plugins in, the version catalog among them.
const JAVA_BUILD_FILES = [...MAVEN_FILES, ...GRADLE_FILES, 'gradle/libs.versions.toml'];
// Both tools publish under these group ids (org.flywaydb:flyway-core, org.liquibase:liquibase-core) and plugin ids
// (org.flywaydb.flyway, org.liquibase.gradle), so a build that uses either names it, in Maven or Gradle syntax.
const FLYWAY = 'org.flywaydb';
const LIQUIBASE = 'org.liquibase';
// Flyway's default location is classpath:db/migration (singular), which the default **/migrations/** does not match;
// Liquibase changelogs live under db/changelog by convention. The **/ form covers each module of a multi-module build.
const FLYWAY_PATHS = ['src/main/resources/db/migration/**', '**/db/migration/**'];
const LIQUIBASE_PATHS = ['src/main/resources/db/changelog/**', '**/db/changelog/**'];

const anyFile = (files, paths) => paths.some((p) => typeof files[p] === 'string');

/**
 * The build tool of a Java project: `maven` or `gradle`, or null. When a project has both builds at its root, the one
 * whose wrapper is there wins; with both wrappers or neither, the factory cannot tell which one the team runs, and
 * names no tool, so the preset sets no check.
 */
function javaTool(files) {
  const maven = anyFile(files, MAVEN_FILES);
  const gradle = anyFile(files, GRADLE_FILES);
  if (maven !== gradle) return maven ? 'maven' : 'gradle';
  if (!maven) return null;
  const mvnw = typeof files.mvnw === 'string';
  const gradlew = typeof files.gradlew === 'string';
  return mvnw === gradlew ? null : mvnw ? 'maven' : 'gradle';
}

/** Does any build file name `group` (a dependency or plugin id)? */
const javaUses = (files, group) => JAVA_BUILD_FILES.some((p) => typeof files[p] === 'string' && files[p].includes(group));

function javaConfig({ files }) {
  const escalate = [...(javaUses(files, FLYWAY) ? FLYWAY_PATHS : []), ...(javaUses(files, LIQUIBASE) ? LIQUIBASE_PATHS : [])];
  const out = {};
  if (escalate.length) out.approval = { escalatePaths: escalate };
  const tool = javaTool(files);
  // The wrapper pins the version the project builds with, so it wins over a tool on PATH. `test` runs the unit tests
  // without the packaging and integration-test phases `verify` adds; -B keeps Maven's log free of progress bars.
  if (tool === 'gradle') out.checks = [{ name: 'test', cmd: typeof files.gradlew === 'string' ? './gradlew test' : 'gradle test' }];
  if (tool === 'maven') out.checks = [{ name: 'test', cmd: typeof files.mvnw === 'string' ? './mvnw -B test' : 'mvn -B test' }];
  // Neither build takes a list of files, so the regression check runs the whole suite (#467), read from the JUnit XML
  // the build writes by default: Surefire's target/surefire-reports, Gradle's build/test-results/test.
  if (tool) out.regression = { cmd: out.checks[0].cmd, paths: ['**/src/test/**'], results: tool === 'maven' ? 'target/surefire-reports' : 'build/test-results/test' };
  return out;
}

// ------------------------------------------------ Go (#372): a module at the root, with its migration tools

const GO_MODULE = /^module[ \t]+\S/;
const GOLANGCI_FILES = ['.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json'];
const SQLC_FILES = ['sqlc.yaml', 'sqlc.yml', 'sqlc.json'];
// Each migration tool: the module path go.mod requires it by, and the paths it writes that the default
// **/migrations/** misses. golang-migrate names its files <version>_<name>.up.sql and .down.sql wherever they live;
// goose and golang-migrate projects often use a singular migration folder; atlas keeps its desired schema in HCL or
// SQL files; sqlc reads the schema from the files its config names, by convention schema.sql or a schema folder.
const GO_TOOLS = Object.freeze([
  { module: 'github.com/golang-migrate/migrate', paths: ['**/*.up.sql', '**/*.down.sql', '**/migration/**'] },
  { module: 'github.com/pressly/goose', paths: ['**/migration/**'] },
  { module: 'ariga.io/atlas', paths: ['**/schema.hcl', '**/*.schema.hcl', '**/schema.sql'], file: 'atlas.hcl' },
  { module: 'github.com/sqlc-dev/sqlc', paths: ['**/schema.sql', '**/schema/*.sql'], files: SQLC_FILES },
]);

/**
 * The module paths go.mod names in a require or tool directive, single-line or inside a block, with `//` comments
 * dropped. A major version suffix stays on the path (github.com/pressly/goose/v3), so callers match by prefix.
 */
function goRequires(text) {
  const out = [];
  let block = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (block) {
      if (line === ')') block = null;
      else if (line) out.push(line.split(/\s+/)[0]);
      continue;
    }
    const m = /^(require|tool)\s*(\(|\S+)/.exec(line);
    if (!m) continue;
    if (m[2] === '(') block = m[1];
    else out.push(m[2]);
  }
  return out;
}

/** Does go.mod require `module` (or one of its major versions or packages)? */
const goUses = (required, module) => required.some((p) => p === module || p.startsWith(`${module}/`));

function goConfig({ files }) {
  const required = typeof files['go.mod'] === 'string' ? goRequires(files['go.mod']) : [];
  const checks = [{ name: 'vet', cmd: 'go vet ./...' }];
  if (anyFile(files, GOLANGCI_FILES)) checks.push({ name: 'golangci-lint', cmd: 'golangci-lint run' });
  checks.push({ name: 'test', cmd: 'go test ./...' });
  const escalate = [];
  for (const tool of GO_TOOLS) {
    const used = goUses(required, tool.module) || (tool.file && typeof files[tool.file] === 'string') || (tool.files && anyFile(files, tool.files));
    if (used) for (const p of tool.paths) if (!escalate.includes(p)) escalate.push(p);
  }
  const out = {};
  if (escalate.length) out.approval = { escalatePaths: escalate };
  out.checks = checks;
  // go test takes packages, not files, so the regression check runs every package (#467), read from go test -json.
  out.regression = { cmd: 'go test -json ./...', paths: ['**/*_test.go'] };
  return out;
}

/** The stack presets a new install chooses from: { id, name, note, probes, rootGlobs?, follow?, detect(facts), config(facts) }. */
export const STACK_PRESETS = Object.freeze([
  Object.freeze({
    id: 'rails',
    name: 'Ruby on Rails',
    note: "Its commands run through bundle exec, so each job's worktree needs Ruby and Bundler, and the test checks need the database config/database.yml names to be reachable from it.",
    probes: Object.freeze(['Gemfile', 'Gemfile.lock', 'config/application.rb', 'config/database.yml', '.rubocop.yml', 'packwerk.yml', 'test']),
    detect: ({ files }) => typeof files['config/application.rb'] === 'string' && gemUsed(files, RAILS_GEMS.rails),
    config: railsConfig,
  }),
  Object.freeze({
    id: 'django',
    name: 'Django',
    note: "Its commands run through the project's installer (uv, Poetry, Pipenv or pip), so each job's worktree needs Python and that installer, and the test checks need the database the Django settings name to be reachable from it, where the test runner creates its test database. With pip the setup installs into whichever Python is active, so run the factory inside a virtual environment.",
    probes: Object.freeze(['manage.py', 'pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'Pipfile', 'poetry.lock', 'uv.lock', 'ruff.toml', '.ruff.toml']),
    detect: ({ files }) => typeof files['manage.py'] === 'string' && pythonDependencies(files).has('django'),
    config: djangoConfig,
  }),
  Object.freeze({
    id: 'dotnet',
    name: '.NET',
    note: "Its commands run through the dotnet CLI, so each job's worktree needs the .NET SDK (the version global.json pins, when the project has one) and access to the NuGet feeds the project restores from, and integration tests need the databases or other services they use to be reachable from it.",
    probes: Object.freeze(['global.json', 'Directory.Packages.props', 'Directory.Build.props', 'ProjectSettings/ProjectVersion.txt']),
    rootGlobs: DOTNET_ROOT_GLOBS,
    follow: dotnetProjects,
    detect: ({ files }) => typeof files['ProjectSettings/ProjectVersion.txt'] !== 'string' && dotnetRoot(files).some((r) => r.kind !== 'other'),
    config: dotnetConfig,
  }),
  Object.freeze({
    id: 'java',
    name: 'Java',
    note: "Its check runs the project's own Maven or Gradle build, so each job's worktree needs a JDK, network access the first time it downloads the dependencies, and any database the tests use reachable from it.",
    probes: Object.freeze([...JAVA_BUILD_FILES, 'mvnw', 'gradlew']),
    detect: ({ files }) => anyFile(files, [...MAVEN_FILES, ...GRADLE_FILES]),
    config: javaConfig,
  }),
  Object.freeze({
    id: 'go',
    name: 'Go',
    note: "Its checks run the Go toolchain, so each job's worktree needs the Go version go.mod names (or a toolchain allowed to download it), network access the first time it downloads the modules, golangci-lint when the lint check is set, and any database the tests use reachable from it.",
    probes: Object.freeze(['go.mod', ...GOLANGCI_FILES, ...SQLC_FILES, 'atlas.hcl']),
    detect: ({ files }) => typeof files['go.mod'] === 'string' && files['go.mod'].split('\n').some((line) => GO_MODULE.test(line.trim())),
    config: goConfig,
  }),
]);
/** Every literal probe path, in first-seen order: the first paths stackReads names, and the only ones that may be directories. */
export const STACK_PROBES = Object.freeze([...new Set(STACK_PRESETS.flatMap((p) => p.probes))]);
/** Every preset's root file-name globs, in first-seen order. */
export const STACK_ROOT_GLOBS = Object.freeze([...new Set(STACK_PRESETS.flatMap((p) => p.rootGlobs ?? []))]);
/** How many root files the presets' rootGlobs may add to StackFacts. */
export const STACK_ROOT_MAX = 32;
/** How many paths the presets' follow may add to StackFacts, over all presets. */
export const STACK_FOLLOW_MAX = 64;

/** A preset entry read once into a plain snapshot, or null when the entry is not a usable preset or a read throws. */
function presetSnapshot(entry) {
  try {
    if (!isPlain(entry)) return null;
    const { id, name, note, probes, rootGlobs, follow, detect, config } = entry;
    if (typeof id !== 'string' || typeof name !== 'string' || typeof detect !== 'function') return null;
    return {
      id,
      name,
      note: typeof note === 'string' ? note : '',
      probes: Array.isArray(probes) ? probes.filter((p) => typeof p === 'string') : [],
      rootGlobs: Array.isArray(rootGlobs) ? rootGlobs.filter((g) => typeof g === 'string' && g !== '' && !g.includes('/')) : [],
      follow: typeof follow === 'function' ? follow : null,
      detect,
      config,
    };
  } catch {
    return null;
  }
}

/**
 * Whether a path a preset's follow names may be read: 1 to 260 code units, `/` separators, every segment non-empty and
 * neither `.` nor `..`, no leading `/`, no backslash, no `:` and no control or line-breaking character.
 */
function stackPathOk(path) {
  if (typeof path !== 'string' || path.length < 1 || path.length > 260 || path[0] === '/') return false;
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if (c < 32 || c === 92 || c === 58 || c === 127 || c === 133 || c === 8232 || c === 8233) return false;
  }
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** A new object holding `entries` ([key, value] pairs) as own data properties, so a `__proto__` key stays an own key. */
function ownObject(entries) {
  const out = {};
  for (const [key, value] of entries) Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

/**
 * The paths StackFacts may hold, one round at a time. With `facts` not a plain object, round one: every preset's probes
 * in first-seen order, then the names in `rootNames` that match a preset's rootGlobs (without regard to case), sorted
 * and cut to STACK_ROOT_MAX. With `facts` a plain object, round two: what each preset's follow lists from a frozen
 * snapshot of `facts`, without round-one paths and repeats, in first-seen order, cut to STACK_FOLLOW_MAX. A follow that
 * throws or returns no array gives nothing. Pure; never throws.
 */
export function stackReads(rootNames, facts, presets = STACK_PRESETS) {
  try {
    const snapshots = (Array.isArray(presets) ? presets : []).map(presetSnapshot).filter(Boolean);
    const probes = [...new Set(snapshots.flatMap((s) => s.probes))];
    const globs = [...new Set(snapshots.flatMap((s) => s.rootGlobs))].map((glob) => globToRegExp(glob, { ignoreCase: true }));
    const isProbe = new Set(probes);
    const roots = new Set();
    for (const name of Array.isArray(rootNames) ? rootNames : []) {
      if (stackPathOk(name) && !name.includes('/') && !isProbe.has(name) && globs.some((re) => re.test(name))) roots.add(name);
    }
    const roundOne = [...probes, ...[...roots].sort().slice(0, STACK_ROOT_MAX)];
    if (!isPlain(facts)) return roundOne;
    const { files, dirs } = facts;
    const fileEntries = isPlain(files) ? Object.keys(files).map((key) => [key, files[key]]).filter(([, text]) => typeof text === 'string') : [];
    const snapshot = Object.freeze({
      files: Object.freeze(ownObject(fileEntries)),
      dirs: Object.freeze(Array.isArray(dirs) ? dirs.filter((d) => typeof d === 'string') : []),
    });
    const skip = new Set(roundOne);
    const followed = [];
    for (const { follow } of snapshots) {
      if (!follow) continue;
      const listed = [];
      try {
        const out = follow(snapshot);
        if (!Array.isArray(out)) continue;
        const length = out.length;
        for (let i = 0; i < length; i++) listed.push(out[i]);
      } catch {
        continue;
      }
      for (const path of listed) {
        if (stackPathOk(path) && !skip.has(path)) { skip.add(path); followed.push(path); }
      }
    }
    return followed.slice(0, STACK_FOLLOW_MAX);
  } catch {
    return [];
  }
}

/**
 * The stack preset `facts` (StackFacts) match: `{ stack: { id, name, note }, matched: [id], config }` when exactly
 * one preset's `detect` returns true and its `config` gives a plain, cloneable object; otherwise `stack` and `config`
 * are null and `matched` lists every matching id in `presets` order. It passes detect and config only the paths
 * stackReads names for the root names among the keys of facts.files: round one, then the follow paths of the round-one
 * facts. Pure; never throws.
 */
export function stackPreset(facts, presets = STACK_PRESETS) {
  const none = { stack: null, matched: [], config: null };
  try {
    const snapshots = (Array.isArray(presets) ? presets : []).map(presetSnapshot).filter(Boolean);
    const probes = [...new Set(snapshots.flatMap((s) => s.probes))];
    const read = { files: {}, dirs: [] };
    if (isPlain(facts)) {
      const { files, dirs } = facts;
      if (Array.isArray(dirs)) read.dirs = dirs.filter((d) => typeof d === 'string' && probes.includes(d));
      if (isPlain(files)) {
        const held = (p) => Object.hasOwn(files, p) && typeof files[p] === 'string';
        const copy = (paths) => {
          for (const p of paths) if (held(p)) Object.defineProperty(read.files, p, { value: files[p], enumerable: true, writable: true, configurable: true });
        };
        const names = Object.keys(files).filter((p) => !p.includes('/') && typeof files[p] === 'string');
        copy(stackReads(names, null, presets));
        copy(stackReads(names, read, presets));
      }
    }
    const matches = snapshots.filter((s) => {
      try {
        return s.detect(read) === true;
      } catch {
        return false;
      }
    });
    const matched = matches.map((s) => s.id);
    if (matches.length !== 1) return { ...none, matched };
    const [{ id, name, note, config }] = matches;
    try {
      if (typeof config !== 'function') return { ...none, matched };
      const out = config(read);
      if (!isPlain(out)) return { ...none, matched };
      return { stack: { id, name, note }, matched, config: structuredClone(out) };
    } catch {
      return { ...none, matched };
    }
  } catch {
    return none;
  }
}

/**
 * Merges a preset's `config` into `cfg` without losing anything: an array keeps its base (cfg's value, else the same
 * path in `defaults`) and gains the items not already in it, a plain object merges key by key, anything else is
 * replaced. Returns a new object and is idempotent.
 */
export function applyPreset(cfg, config, defaults = DEFAULT_CONFIG) {
  const base = isPlain(cfg) ? cfg : {};
  return isPlain(config) ? mergePreset(base, config, defaults) : structuredClone(base);
}

function mergePreset(base, add, defaults) {
  const out = structuredClone(base);
  const own = (obj, key) => (isPlain(obj) && Object.hasOwn(obj, key) ? obj[key] : undefined);
  for (const key of Object.keys(add)) {
    const value = add[key];
    const has = Object.hasOwn(base, key);
    let next;
    if (Array.isArray(value)) {
      const from = has ? base[key] : own(defaults, key);
      next = Array.isArray(from) ? structuredClone(from) : [];
      const seen = new Set(next.map((item) => JSON.stringify(item)));
      for (const item of value) {
        const text = JSON.stringify(item);
        if (!seen.has(text)) { seen.add(text); next.push(structuredClone(item)); }
      }
    } else if (isPlain(value)) {
      next = mergePreset(has && isPlain(base[key]) ? base[key] : {}, value, own(defaults, key));
    } else next = structuredClone(value);
    Object.defineProperty(out, key, { value: next, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

export const oneLine = (s) => s.replace(LINE_BREAKERS, ' ');
const stringsOf = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);
/** The stack a stackPreset result applied, with its string name, or null. */
function appliedStack(result) {
  const stack = isPlain(result) ? result.stack : null;
  if (!isPlain(stack)) return null;
  const { name } = stack;
  return typeof name === 'string' ? { name, stack } : null;
}

/** The lines the installer prints for a preset's config, without their two-space indent. */
function presetConfigLines(config) {
  const lines = [];
  const { approval, setup, checks, regression, slop } = config;
  const paths = stringsOf(isPlain(approval) ? approval.escalatePaths : null);
  if (paths.length) lines.push(`escalate to a human: ${paths.map(oneLine).join(', ')}`);
  for (const cmd of stringsOf(setup)) lines.push(`setup: ${oneLine(cmd)}`);
  for (const check of Array.isArray(checks) ? checks : []) {
    if (!isPlain(check)) continue;
    const { name, cmd } = check;
    if (typeof name === 'string' && typeof cmd === 'string') lines.push(`check ${oneLine(name)}: ${oneLine(cmd)}`);
  }
  if (isPlain(regression) && typeof regression.cmd === 'string') {
    const on = stringsOf(regression.paths);
    lines.push(`regression: ${oneLine(regression.cmd)}${on.length ? ` on ${on.map(oneLine).join(', ')}` : ''}`);
  }
  for (const rule of isPlain(slop) && Array.isArray(slop.rules) ? slop.rules : []) {
    if (!isPlain(rule)) continue;
    const { name, severity } = rule;
    if (typeof name === 'string') lines.push(`slop rule ${oneLine(name)}${typeof severity === 'string' ? ` (${oneLine(severity)})` : ''}`);
  }
  return lines;
}

/** The `Stack:` lines the installer prints for a stackPreset result: applied, found (several matched) or none. Never throws. */
export function describePreset(result) {
  try {
    const applied = appliedStack(result);
    if (applied) {
      const { config } = result;
      return [`Stack: ${oneLine(applied.name)} (preset applied)`, ...(isPlain(config) ? presetConfigLines(config).map((l) => `  ${l}`) : [])];
    }
    const found = stringsOf(isPlain(result) ? result.matched : null);
    return [found.length ? `Stack: found ${found.map(oneLine).join(', ')}; no preset applied` : 'Stack: none detected'];
  } catch {
    return ['Stack: none detected'];
  }
}

/** The installer's "Next" step 1 when no preset was applied. */
const TODAY_STEP = Object.freeze([
  '  1. Open factory/factory.config.json and set "checks" to the commands that prove a build is good',
  '     (lint, typecheck, tests, build). With none set, the factory guesses from package.json and similar.',
]);

/** The installer's "Next" step 1 for a stackPreset result (or null when the config existed), as a new array. Never throws. */
export function presetNextStep(result) {
  try {
    const applied = appliedStack(result);
    if (!applied) return [...TODAY_STEP];
    const { note } = applied.stack;
    const lines = [`  1. Review what the ${oneLine(applied.name)} preset added to factory/factory.config.json, listed under Stack above, and change anything that does not fit.`];
    const text = typeof note === 'string' ? oneLine(note) : '';
    if (text.trim()) lines.push(`     ${text}`);
    return lines;
  } catch {
    return [...TODAY_STEP];
  }
}

