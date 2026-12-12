// Fixtures for the stack preset tests (#117): a Rails app's files at the project root, as StackFacts and as the
// config, stack lines and next step the Rails preset gives for them. Every text fixture is its lines joined with LF, with a final LF.
const LF = String.fromCharCode(10);
const lines = (...ls) => ls.join(LF) + LF;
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
