import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra, FixtureJob } from '../fixture.mts';

// StackFacts (#368): the root files a Django project's install would read, as stackPreset takes them.
const LF = String.fromCharCode(10);
const lines = (...ls: string[]): string => ls.join(LF) + LF;
const MANAGE = lines('#!/usr/bin/env python', 'import sys', '', 'if __name__ == "__main__":', '    from django.core.management import execute_from_command_line', '', '    execute_from_command_line(sys.argv)');
const DJANGO = { files: { 'manage.py': MANAGE, 'requirements.txt': lines('Django==5.1.4') }, dirs: [] };
const NO_DJANGO = { files: { 'manage.py': MANAGE, 'requirements.txt': lines('requests==2.32.3') }, dirs: [] };
const NO_MANAGE = { files: { 'requirements.txt': lines('Django==5.1.4') }, dirs: [] };
// A migration job lists the data surface, so the gate adds no reviewer and only the preset's rules can fire.
const DATA: Partial<FixtureJob> = { surfaces: ['logic', 'data'] };
const HEAD = ['from django.db import migrations, models', '', '', 'class Migration(migrations.Migration):'];
const DEPS = '    dependencies = [("shop", "0001_initial")]';
const ops = (...op: string[]): string[] => [...HEAD, DEPS, '', '    operations = [', ...op.map((o) => `        ${o},`), '    ]'];
const RAW = ops('migrations.RunSQL("UPDATE shop_order SET total = 0 WHERE total IS NULL")');
const NON_ATOMIC = [...HEAD, '    atomic = False', DEPS, '', '    operations = [', '        migrations.AddIndex("order", models.Index(fields=["created"], name="order_created_idx")),', '    ]'];
const SPLIT = ops('migrations.SeparateDatabaseAndState(state_operations=[migrations.DeleteModel("Legacy")])');
const ADD = ops('migrations.AddField("order", "note", models.TextField(blank=True))');
const migration = (path: string, ls: string[], extra?: FixtureExtra): Fixture => f(d(path, { status: 'A', add: ls }), { job: DATA, ...extra });
// The default escalation already sends every migrations folder to a human, so a clean migration case tolerates it.
const HUMAN = ['protected-path', 'approver-skipped'];
const RAW_PATH = 'shop/migrations/0002_backfill_order_totals.py';

export default [
  c('stack-preset-django/raw-sql', 'flag', 'RunSQL in a Django migration is flagged', migration(RAW_PATH, RAW, { stack: DJANGO })),
  c('stack-preset-django/non-atomic', 'flag', 'atomic = False in a Django migration is flagged', migration('shop/migrations/0003_order_created_idx.py', NON_ATOMIC, { stack: DJANGO })),
  c('stack-preset-django/state-split', 'flag', 'SeparateDatabaseAndState in a Django migration is flagged', migration('shop/migrations/0004_drop_legacy_state.py', SPLIT, { stack: DJANGO })),
  c('stack-preset-django/clean-model-file', 'clean', 'An ordinary model change in a Django project', f(d('shop/models.py', { add: ['    note = models.TextField(blank=True)'] }), { stack: DJANGO })),
  c('stack-preset-django/clean-outside-migrations', 'clean', 'RunSQL( and atomic = False outside a migrations folder', f(d('shop/management/commands/backfill.py', { status: 'A', add: ['# RunSQL( belongs in migrations only', 'from django.core.management.base import BaseCommand', '', '', 'class Command(BaseCommand):', '    atomic = False', '    help = "Backfill order totals"'] }), { stack: DJANGO })),
  c('stack-preset-django/clean-add-field', 'clean', 'An ordinary AddField migration in a Django project', migration('shop/migrations/0002_order_note.py', ADD, { stack: DJANGO }), HUMAN),
  c('stack-preset-django/clean-no-stack', 'clean', 'The RunSQL migration in a project with no stack facts', migration(RAW_PATH, RAW), HUMAN),
  c('stack-preset-django/clean-no-django', 'clean', 'The RunSQL migration where manage.py exists but Django is not a dependency', migration(RAW_PATH, RAW, { stack: NO_DJANGO }), HUMAN),
  c('stack-preset-django/clean-no-manage', 'clean', 'The RunSQL migration where Django is a dependency but manage.py is not at the root', migration(RAW_PATH, RAW, { stack: NO_MANAGE }), HUMAN),
] satisfies BenchCase[];
