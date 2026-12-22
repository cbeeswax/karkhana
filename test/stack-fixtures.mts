// Fixtures for the stack preset tests (#117, #369, #370, #371, #372): a Rails app's, a Django project's, a .NET project's, a Java project's and a Go module's files, as StackFacts and as the config, stack lines and next step each preset gives for them. Every text fixture is its lines joined with LF, with a final LF.
const LF = String.fromCharCode(10);
const lines = (...ls: string[]): string => ls.join(LF) + LF;
export const APP_RB = 'require_relative "boot"' + LF;
export const DB_YML = lines('test:', '  adapter: sqlite3', '  database: storage/test.sqlite3');
export const PACKWERK_YML = lines('include:', '  - "**/*.rb"');
export const RUBOCOP_YML = lines('inherit_gem:', '  rubocop-rails-omakase: rubocop.yml');
export const RAILS_LOCK = lines('GEM', '  remote: https://rubygems.org/', '  specs:', '    packwerk (3.2.0)', '      activesupport (>= 6.0)',
  '    rails (7.1.3)', '      railties (= 7.1.3)', '    railties (7.1.3)', '    rspec-core (3.13.0)', '    rspec-rails (6.1.1)',
  '      rspec-core (~> 3.13)', '    rubocop (1.60.0)', '    rubocop-rails-omakase (1.0.0)', '      rubocop', '    strong_migrations (1.7.0)',
  '', 'PLATFORMS', '  ruby', '', 'DEPENDENCIES', '  packwerk', '  rails (~> 7.1.3)', '  rspec-rails', '  rubocop-rails-omakase', '  strong_migrations',
  '', 'BUNDLED WITH', '   2.5.4');
export const RAILS_GEMFILE = lines('source "https://rubygems.org"', '', 'gem "rails", "~> 7.1.3"', 'gem "strong_migrations"', 'gem "packwerk"', '',
  'group :development, :test do', '  gem "rspec-rails"', '  gem "rubocop-rails-omakase", require: false', 'end');
export const MINI_LINES = ['GEM', '  remote: https://rubygems.org/', '  specs:', '    rails (7.1.3)', '    railties (7.1.3)', '', 'DEPENDENCIES', '  rails (~> 7.1.3)'];
export const MINI_LOCK = lines(...MINI_LINES);
export const PROBE_LINES = ['GEM', '  remote: https://rubygems.org/', '  specs:', '    rails (7.1.3)', '', 'DEPENDENCIES', '  rails'];
export const PROBE_LOCK = lines(...PROBE_LINES);
export const PROBE_GEMFILE = lines('source "https://rubygems.org"', 'gem "rails", "~> 7.1"');
export const RAILS_FULL = { files: { 'Gemfile': RAILS_GEMFILE, 'Gemfile.lock': RAILS_LOCK, 'config/application.rb': APP_RB, 'config/database.yml': DB_YML, '.rubocop.yml': RUBOCOP_YML, 'packwerk.yml': PACKWERK_YML }, dirs: ['test'] };
export const RAILS_MINITEST = { files: { 'Gemfile': 'source "https://rubygems.org"' + LF + 'gem "rails", "~> 7.1.3"' + LF, 'Gemfile.lock': MINI_LOCK, 'config/application.rb': APP_RB, 'config/database.yml': DB_YML }, dirs: ['test'] };
export const RAILS_BARE = { files: { 'Gemfile.lock': MINI_LOCK, 'config/application.rb': APP_RB }, dirs: [] };
export const PROBE_FACTS = { files: { 'config/application.rb': APP_RB, 'Gemfile.lock': PROBE_LOCK }, dirs: [] };
export const GEMFILE_FACTS = { files: { 'config/application.rb': APP_RB, 'Gemfile': PROBE_GEMFILE }, dirs: [] };
export const RAILS_ESCALATE = ['db/migrate/**', 'db/*_migrate/**', 'db/schema.rb', 'db/*_schema.rb', 'db/structure.sql', 'db/*_structure.sql'];
export const RAILS_NOTE = "Its commands run through bundle exec, so each job's worktree needs Ruby and Bundler, and the test checks need the database config/database.yml names to be reachable from it.";
export const SAFETY_RULE = { name: 'strong-migrations-bypass', pattern: 'safety_assured', paths: ['db/migrate/**', 'db/*_migrate/**'], message: 'safety_assured turns strong_migrations off for this migration; say why in the pull request', severity: 'flag' };
export const RAILS_FULL_CONFIG = {
  approval: { escalatePaths: RAILS_ESCALATE },
  setup: ['bundle install', 'bundle exec rails db:test:prepare'],
  checks: [{ name: 'rubocop', cmd: 'bundle exec rubocop' }, { name: 'packwerk', cmd: 'bundle exec packwerk check' }, { name: 'rspec', cmd: 'bundle exec rspec' }],
  regression: { cmd: 'bundle exec rspec {files}', paths: ['spec/**/*_spec.rb'] },
  slop: { rules: [SAFETY_RULE] },
};
export const RAILS_STACK_LINES = [
  'Stack: Ruby on Rails (preset applied)',
  '  escalate to a human: db/migrate/**, db/*_migrate/**, db/schema.rb, db/*_schema.rb, db/structure.sql, db/*_structure.sql',
  '  setup: bundle install',
  '  setup: bundle exec rails db:test:prepare',
  '  check rubocop: bundle exec rubocop',
  '  check packwerk: bundle exec packwerk check',
  '  check rspec: bundle exec rspec',
  '  regression: bundle exec rspec {files} on spec/**/*_spec.rb',
  '  slop rule strong-migrations-bypass (flag)',
];
export const RAILS_STEP = [
  '  1. Review what the Ruby on Rails preset added to factory/factory.config.json, listed under Stack above, and change anything that does not fit.',
  '     ' + RAILS_NOTE,
];
export const DJANGO_MANAGE = lines('#!/usr/bin/env python', 'import sys', '', 'if __name__ == "__main__":', '    from django.core.management import execute_from_command_line', '', '    execute_from_command_line(sys.argv)');
// The probe fixtures: one dependency file each, edited line by line by the Boundary probes rows.
export const DJANGO_REQ_LINES = ['# web', 'Django==5.1.4', 'requests==2.32.3'];
export const DJANGO_PYPROJECT_LINES = ['[project]', 'name = "shop"', 'dependencies = [', '    "django>=5.1",', '    "requests",', ']'];
export const DJANGO_PIPFILE_LINES = ['[[source]]', 'url = "https://pypi.org/simple"', '', '[packages]', 'django = "*"', '', '[dev-packages]', 'pytest = "*"'];
export const DJANGO_LOCK_LINES = ['version = 1', '', '[[package]]', 'name = "django"', 'version = "5.1.4"', 'dependencies = [', '    { name = "asgiref" },', ']'];
export const DJANGO_REQ_FACTS = { files: { 'manage.py': DJANGO_MANAGE, 'requirements.txt': lines(...DJANGO_REQ_LINES) }, dirs: [] };
export const DJANGO_PYPROJECT_FACTS = { files: { 'manage.py': DJANGO_MANAGE, 'pyproject.toml': lines(...DJANGO_PYPROJECT_LINES) }, dirs: [] };
export const DJANGO_PIPFILE_FACTS = { files: { 'manage.py': DJANGO_MANAGE, 'Pipfile': lines(...DJANGO_PIPFILE_LINES) }, dirs: [] };
export const DJANGO_LOCK_FACTS = { files: { 'manage.py': DJANGO_MANAGE, 'uv.lock': lines(...DJANGO_LOCK_LINES) }, dirs: [] };
// The config fixtures: one per installer, and one with none.
const pkg = (name: string, version: string): string[] => ['[[package]]', `name = "${name}"`, `version = "${version}"`, ''];
export const DJANGO_UV_PYPROJECT = lines('[project]', 'name = "shop"', 'requires-python = ">=3.12"', 'dependencies = [', '    "django>=5.1",', '    "psycopg[binary]>=3.2",', ']', '', '[dependency-groups]', 'dev = [', '    "pytest-django>=4.9",', '    "ruff>=0.8",', ']', '', '[tool.ruff]', 'line-length = 100');
export const DJANGO_UV_LOCK = lines('version = 1', 'requires-python = ">=3.12"', '', ...pkg('django', '5.1.4'), ...pkg('psycopg', '3.2.3'), ...pkg('pytest', '8.3.4'), ...pkg('pytest-django', '4.9.0'), ...pkg('ruff', '0.8.4'));
export const DJANGO_UV = { files: { 'manage.py': DJANGO_MANAGE, 'pyproject.toml': DJANGO_UV_PYPROJECT, 'uv.lock': DJANGO_UV_LOCK }, dirs: [] };
export const DJANGO_POETRY = { files: { 'manage.py': DJANGO_MANAGE, 'pyproject.toml': lines('[tool.poetry]', 'name = "shop"', 'version = "0.1.0"', '', '[tool.poetry.dependencies]', 'python = "^3.12"', 'Django = "^5.1"', '', '[tool.poetry.group.dev.dependencies]', 'pytest-django = "^4.9"'), 'poetry.lock': lines(...pkg('django', '5.1.4'), ...pkg('pytest', '8.3.4'), ...pkg('pytest-django', '4.9.0')) }, dirs: [] };
export const DJANGO_PIPENV = { files: { 'manage.py': DJANGO_MANAGE, 'Pipfile': lines('[[source]]', 'url = "https://pypi.org/simple"', 'verify_ssl = true', 'name = "pypi"', '', '[packages]', 'django = "~=5.1"', '', '[dev-packages]', 'ruff = "*"', '', '[requires]', 'python_version = "3.12"') }, dirs: [] };
export const DJANGO_PIP = { files: { 'manage.py': DJANGO_MANAGE, 'requirements.txt': lines('Django==5.1.4', 'psycopg[binary]==3.2.3'), 'requirements-dev.txt': lines('-r requirements.txt', 'pytest-django==4.9.0', 'ruff==0.8.4') }, dirs: [] };
export const DJANGO_BARE = { files: { 'manage.py': DJANGO_MANAGE, 'pyproject.toml': lines('[project]', 'name = "shop"', 'dependencies = [', '    "django>=5.1",', ']'), '.ruff.toml': lines('line-length = 100') }, dirs: [] };
export const PLAIN_PYTHON = { files: { 'pyproject.toml': lines('[project]', 'name = "tool"', 'dependencies = [', '    "requests>=2.32",', ']'), 'requirements-dev.txt': lines('pytest==8.3.4', 'ruff==0.8.4') }, dirs: [] };
export const DJANGO_NOTE = "Its commands run through the project's installer (uv, Poetry, Pipenv or pip), so each job's worktree needs Python and that installer, and the test checks need the database the Django settings name to be reachable from it, where the test runner creates its test database. With pip the setup installs into whichever Python is active, so run the factory inside a virtual environment.";
const MIGRATIONS = ['**/migrations/*.py'];
export const DJANGO_RULES = [
  { name: 'django-migration-raw-sql', pattern: '\\bRunSQL\\(', paths: MIGRATIONS, message: "RunSQL runs raw SQL that Django's migration state does not see and cannot reverse without reverse_sql; say in the pull request why the ORM operations would not do", severity: 'flag' },
  { name: 'django-migration-non-atomic', pattern: '\\batomic\\s*=\\s*False\\b', paths: MIGRATIONS, message: 'atomic = False runs this migration or step outside a transaction, so a failure part-way leaves the database half-migrated; say in the pull request why it needs to', severity: 'flag' },
  { name: 'django-migration-state-split', pattern: '\\bSeparateDatabaseAndState\\(', paths: MIGRATIONS, message: "SeparateDatabaseAndState changes the database and Django's model state separately, so the two can drift apart; say in the pull request how they were checked to match", severity: 'flag' },
];
export const DJANGO_TEST_PATHS = ['**/test_*.py', '**/*_test.py', '**/tests.py'];
export const DJANGO_UV_CONFIG = {
  setup: ['uv sync --locked'],
  checks: [{ name: 'ruff', cmd: 'uv run --locked ruff check' }, { name: 'pytest', cmd: 'uv run --locked pytest --junitxml=.factory/pytest-junit.xml', results: '.factory/pytest-junit.xml' }],
  regression: { cmd: 'uv run --locked pytest {files} --junitxml=.factory/regression-junit.xml', paths: DJANGO_TEST_PATHS, results: '.factory/regression-junit.xml' },
  slop: { rules: DJANGO_RULES },
};
export const DJANGO_STACK_LINES = [
  'Stack: Django (preset applied)',
  '  setup: uv sync --locked',
  '  check ruff: uv run --locked ruff check',
  '  check pytest: uv run --locked pytest --junitxml=.factory/pytest-junit.xml',
  '  regression: uv run --locked pytest {files} --junitxml=.factory/regression-junit.xml on **/test_*.py, **/*_test.py, **/tests.py',
  '  slop rule django-migration-raw-sql (flag)',
  '  slop rule django-migration-non-atomic (flag)',
  '  slop rule django-migration-state-split (flag)',
];
export const DJANGO_STEP = [
  '  1. Review what the Django preset added to factory/factory.config.json, listed under Stack above, and change anything that does not fit.',
  '     ' + DJANGO_NOTE,
];
// .NET (#370). A .sln writes its project paths with backslashes; they are built from BS, so no source line holds an escape.
const BS = String.fromCharCode(92);
const win = (path: string): string => path.split('/').join(BS);
const CSHARP = '{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}';
export const dotnetSlnLine = (label: string, path: string, guid: string): string => `Project("${CSHARP}") = "${label}", "${win(path)}", "${guid}"`;
export const DOTNET_WEB = 'src/Shop.Web/Shop.Web.csproj';
export const DOTNET_DATA = 'src/Shop.Data/Shop.Data.csproj';
export const DOTNET_TESTS = 'tests/Shop.Tests/Shop.Tests.csproj';
export const DOTNET_SLN_HEAD = ['', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17', 'VisualStudioVersion = 17.8.34330.188', 'MinimumVisualStudioVersion = 10.0.40219.1'];
export const DOTNET_SLN_LINES = [
  ...DOTNET_SLN_HEAD,
  dotnetSlnLine('Shop.Web', DOTNET_WEB, '{6D3A1C52-1E0B-4F5E-9C1D-2A1B3C4D5E61}'),
  'EndProject',
  dotnetSlnLine('Shop.Data', DOTNET_DATA, '{6D3A1C52-1E0B-4F5E-9C1D-2A1B3C4D5E62}'),
  'EndProject',
  dotnetSlnLine('Shop.Tests', DOTNET_TESTS, '{6D3A1C52-1E0B-4F5E-9C1D-2A1B3C4D5E63}'),
  'EndProject',
  'Global',
  'EndGlobal',
];
export const dotnetCsproj = (sdk: string, ...items: string[]): string => lines(`<Project Sdk="${sdk}">`, '  <PropertyGroup>', '    <TargetFramework>net8.0</TargetFramework>', '  </PropertyGroup>', '  <ItemGroup>', ...items, '  </ItemGroup>', '</Project>');
export const DOTNET_DATA_LINES = ['<Project Sdk="Microsoft.NET.Sdk">', '  <PropertyGroup>', '    <TargetFramework>net8.0</TargetFramework>', '  </PropertyGroup>', '  <ItemGroup>', '    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="8.0.11" />', '  </ItemGroup>', '</Project>'];
export const DOTNET_WEB_CSPROJ = dotnetCsproj('Microsoft.NET.Sdk.Web', '    <ProjectReference Include="../Shop.Data/Shop.Data.csproj" />');
export const DOTNET_TESTS_CSPROJ = dotnetCsproj('Microsoft.NET.Sdk', '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.12.0" />', '    <PackageReference Include="xunit" Version="2.9.2" />');
export const DOTNET_SOLUTION = { files: { 'Shop.sln': lines(...DOTNET_SLN_LINES), [DOTNET_WEB]: DOTNET_WEB_CSPROJ, [DOTNET_DATA]: lines(...DOTNET_DATA_LINES), [DOTNET_TESTS]: DOTNET_TESTS_CSPROJ }, dirs: [] };
export const DOTNET_ESCALATE = ['**/Migrations/**'];
// The .NET regression check (#467): the whole suite, VSTest's TRX logger, the C# test file names.
export const DOTNET_REGRESSION_PATHS = ['**/*Tests.cs', '**/*Test.cs', '**/*.Tests/**/*.cs', '**/*.Test/**/*.cs', '**/tests/**/*.cs', '**/test/**/*.cs'];
export const dotnetRegression = (test: string): { cmd: string; paths: string[]; results: string } => ({ cmd: `${test} --logger trx --results-directory .factory/regression-trx`, paths: DOTNET_REGRESSION_PATHS, results: '.factory/regression-trx' });
export const DOTNET_SOLUTION_CONFIG = { approval: { escalatePaths: DOTNET_ESCALATE }, setup: ['dotnet restore'], checks: [{ name: 'test', cmd: 'dotnet test' }], regression: dotnetRegression('dotnet test') };
export const DOTNET_PROJECT = { files: { 'Api.csproj': dotnetCsproj('Microsoft.NET.Sdk.Web') }, dirs: [] };
export const DOTNET_SLNX = lines('<Solution>', '  <Folder Name="/src/">', `    <Project Path="${DOTNET_WEB}" />`, `    <Project Path="${DOTNET_DATA}" />`, '  </Folder>', '  <Folder Name="/tests/">', `    <Project Path="${DOTNET_TESTS}" />`, '  </Folder>', '</Solution>');
export const DOTNET_PROPS_LINES = ['<Project>', '  <PropertyGroup>', '    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>', '  </PropertyGroup>', '  <ItemGroup>', '    <PackageVersion Include="Microsoft.EntityFrameworkCore.Design" Version="9.0.0" />', '    <PackageVersion Include="Npgsql.EntityFrameworkCore.PostgreSQL" Version="9.0.2" />', '    <PackageVersion Include="xunit.v3" Version="1.0.0" />', '  </ItemGroup>', '</Project>'];
export const DOTNET_GLOBAL_MTP = lines('{', '  "sdk": { "version": "10.0.100" },', '  "test": { "runner": "Microsoft.Testing.Platform" }', '}');
export const DOTNET_CENTRAL = {
  files: {
    'Shop.slnx': DOTNET_SLNX,
    'Shop.slnf': lines('{', '  "solution": {', '    "path": "Shop.slnx",', '    "projects": []', '  }', '}'),
    'global.json': DOTNET_GLOBAL_MTP,
    'Directory.Packages.props': lines(...DOTNET_PROPS_LINES),
    [DOTNET_WEB]: DOTNET_WEB_CSPROJ,
    [DOTNET_DATA]: dotnetCsproj('Microsoft.NET.Sdk', '    <PackageReference Include="Npgsql.EntityFrameworkCore.PostgreSQL" />'),
    [DOTNET_TESTS]: dotnetCsproj('Microsoft.NET.Sdk', '    <PackageReference Include="xunit.v3" />'),
  },
  dirs: [],
};
export const DOTNET_CENTRAL_CONFIG = { approval: { escalatePaths: DOTNET_ESCALATE }, setup: ['dotnet restore Shop.slnx'], checks: [{ name: 'test', cmd: 'dotnet test --solution Shop.slnx' }] };
export const DOTNET_UNITY = {
  files: {
    'Game.sln': lines(...DOTNET_SLN_HEAD, dotnetSlnLine('Assembly-CSharp', 'Assembly-CSharp.csproj', '{6D3A1C52-1E0B-4F5E-9C1D-2A1B3C4D5E64}'), 'EndProject', 'Global', 'EndGlobal'),
    'Assembly-CSharp.csproj': lines('<?xml version="1.0" encoding="utf-8"?>', '<Project ToolsVersion="4.0" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">', '</Project>'),
    'ProjectSettings/ProjectVersion.txt': lines('m_EditorVersion: 2022.3.10f1'),
  },
  dirs: [],
};
export const DOTNET_NOTE = "Its commands run through the dotnet CLI, so each job's worktree needs the .NET SDK (the version global.json pins, when the project has one) and access to the NuGet feeds the project restores from, and integration tests need the databases or other services they use to be reachable from it.";
export const DOTNET_STACK_LINES = ['Stack: .NET (preset applied)', '  escalate to a human: **/Migrations/**', '  setup: dotnet restore', '  check test: dotnet test', `  regression: dotnet test --logger trx --results-directory .factory/regression-trx on ${DOTNET_REGRESSION_PATHS.join(', ')}`];
export const DOTNET_STEP = [
  '  1. Review what the .NET preset added to factory/factory.config.json, listed under Stack above, and change anything that does not fit.',
  '     ' + DOTNET_NOTE,
];
// Java (#371): a Maven or Gradle build at the root, with Flyway or Liquibase named in its build files.
export const JAVA_POM = lines('<project xmlns="http://maven.apache.org/POM/4.0.0">', '  <groupId>com.example</groupId>', '  <artifactId>shop</artifactId>', '  <dependencies>', '    <dependency>', '      <groupId>org.flywaydb</groupId>', '      <artifactId>flyway-core</artifactId>', '    </dependency>', '  </dependencies>', '</project>');
export const JAVA_GRADLE_KTS = lines('plugins {', '    java', '    id("org.springframework.boot") version "3.4.0"', '}', '', 'dependencies {', '    implementation("org.liquibase:liquibase-core")', '}');
export const JAVA_CATALOG = lines('[libraries]', 'flyway-core = { module = "org.flywaydb:flyway-core", version = "10.21.0" }');
export const MVNW = lines('#!/bin/sh', '# Apache Maven Wrapper startup batch script');
export const GRADLEW = lines('#!/bin/sh', '# Gradle start up script for UN*X');
export const JAVA_MAVEN = { files: { 'pom.xml': JAVA_POM, mvnw: MVNW }, dirs: [] };
export const JAVA_GRADLE = { files: { 'build.gradle.kts': JAVA_GRADLE_KTS, 'settings.gradle.kts': lines('rootProject.name = "shop"'), gradlew: GRADLEW }, dirs: [] };
export const JAVA_PLAIN_GRADLE = { files: { 'build.gradle': lines('plugins { id "java" }'), 'gradle/libs.versions.toml': JAVA_CATALOG }, dirs: [] };
export const JAVA_FLYWAY_PATHS = ['src/main/resources/db/migration/**', '**/db/migration/**'];
export const JAVA_LIQUIBASE_PATHS = ['src/main/resources/db/changelog/**', '**/db/changelog/**'];
export const JAVA_NOTE = "Its check runs the project's own Maven or Gradle build, so each job's worktree needs a JDK, network access the first time it downloads the dependencies, and any database the tests use reachable from it.";export const JAVA_STACK_LINES = ['Stack: Java (preset applied)', '  escalate to a human: src/main/resources/db/migration/**, **/db/migration/**', '  check test: ./mvnw -B test', '  regression: ./mvnw -B test on **/src/test/**'];
export const JAVA_STEP = [
  '  1. Review what the Java preset added to factory/factory.config.json, listed under Stack above, and change anything that does not fit.',
  '     ' + JAVA_NOTE,
];
// Go (#372): a module at the root, with its migration tool in go.mod.
export const GO_MOD = lines('module example.com/shop', '', 'go 1.23', '', 'require (', '	github.com/jackc/pgx/v5 v5.7.1', '	github.com/pressly/goose/v3 v3.22.1 // migrations', ')');
export const GO_MIGRATE_MOD = lines('module example.com/shop', '', 'go 1.23', '', 'require github.com/golang-migrate/migrate/v4 v4.18.1');
export const GO_PLAIN_MOD = lines('module example.com/tool', '', 'go 1.23');
export const GO_GOOSE = { files: { 'go.mod': GO_MOD, '.golangci.yml': lines('version: "2"') }, dirs: [] };
export const GO_MIGRATE = { files: { 'go.mod': GO_MIGRATE_MOD }, dirs: [] };
export const GO_PLAIN = { files: { 'go.mod': GO_PLAIN_MOD }, dirs: [] };
export const GO_NOTE = "Its checks run the Go toolchain, so each job's worktree needs the Go version go.mod names (or a toolchain allowed to download it), network access the first time it downloads the modules, golangci-lint when the lint check is set, and any database the tests use reachable from it.";
export const GO_STACK_LINES = ['Stack: Go (preset applied)', '  escalate to a human: **/migration/**', '  check vet: go vet ./...', '  check golangci-lint: golangci-lint run', '  check test: go test ./...', '  regression: go test -json ./... on **/*_test.go'];
export const GO_STEP = [
  '  1. Review what the Go preset added to factory/factory.config.json, listed under Stack above, and change anything that does not fit.',
  '     ' + GO_NOTE,
];
