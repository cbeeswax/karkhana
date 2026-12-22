import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra, FixtureJob } from '../fixture.mts';

// StackFacts (#368): the root files a Rails app's install would read, as stackPreset takes them.
const LF = String.fromCharCode(10);
const lock = (...gems: string[]): string => ['GEM', '  remote: https://rubygems.org/', '  specs:', ...gems.map((g) => `    ${g} (7.1.3)`), '', 'DEPENDENCIES', ...gems.map((g) => `  ${g}`)].join(LF) + LF;
const APP = `require_relative "boot"${LF}`;
const RAILS = { files: { 'Gemfile.lock': lock('rails'), 'config/application.rb': APP }, dirs: [] };
const STRONG = { files: { 'Gemfile.lock': lock('rails', 'strong_migrations'), 'config/application.rb': APP }, dirs: [] };
const NO_APP = { files: { 'Gemfile.lock': lock('rails') }, dirs: [] };
// A migration job lists the data surface, so the gate adds no reviewer and only the preset's rules can fire.
const DATA: Partial<FixtureJob> = { surfaces: ['logic', 'data'] };
const ADD = ['class AddEmailToUsers < ActiveRecord::Migration[7.1]', '  def change', '    add_column :users, :email, :string', '  end', 'end'];
const SAFE = ['class RemoveLegacyFromUsers < ActiveRecord::Migration[7.1]', '  def change', '    safety_assured { remove_column :users, :legacy }', '  end', 'end'];
const migration = (path: string, lines: string[], extra?: FixtureExtra): Fixture => f(d(path, { status: 'A', add: lines }), { job: DATA, ...extra });

export default [
  c('stack-preset-rails/migration', 'human', 'A Rails migration goes to a human through the preset', migration('db/migrate/20240101000000_add_email_to_users.rb', ADD, { stack: RAILS })),
  c('stack-preset-rails/second-database', 'human', "A migration of a Rails app's second database goes to a human", migration('db/animals_migrate/20240101000000_add_email_to_users.rb', ADD, { stack: RAILS })),
  c('stack-preset-rails/schema', 'human', 'A Rails schema change goes to a human', f(d('db/schema.rb', { add: ['  add_column :users, :email, :string'] }), { job: DATA, stack: RAILS })),
  c('stack-preset-rails/safety-assured', 'flag', 'safety_assured in a strong_migrations migration is flagged', migration('db/migrate/20240101000001_remove_legacy_from_users.rb', SAFE, { stack: STRONG })),
  c('stack-preset-rails/clean-app-file', 'clean', 'An ordinary model change in a Rails app', f(d('app/models/user.rb', { add: ['  validates :email, presence: true'] }), { stack: STRONG })),
  c('stack-preset-rails/clean-no-stack', 'clean', 'The same migration in a project with no stack facts', migration('db/migrate/20240101000000_add_email_to_users.rb', ADD)),
  c('stack-preset-rails/clean-no-application', 'clean', 'The same migration where config/application.rb is not at the root', migration('db/migrate/20240101000000_add_email_to_users.rb', ADD, { stack: NO_APP })),
  c('stack-preset-rails/clean-outside-migrations', 'clean', 'safety_assured outside the migration folders', f(d('lib/tasks/backfill.rake', { status: 'A', add: ['# safety_assured belongs in migrations only', 'task :backfill do', 'end'] }), { stack: STRONG })),
] satisfies BenchCase[];
