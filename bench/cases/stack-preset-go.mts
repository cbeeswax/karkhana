import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra, FixtureJob } from '../fixture.mts';

// StackFacts (#372): the go.mod a Go module's install would read. The default **/migrations/** misses golang-migrate's
// .up.sql files outside a migrations folder and a singular migration folder, so only the preset's escalation fires.
const LF = String.fromCharCode(10);
const lines = (...ls: string[]): string => ls.join(LF) + LF;
const mod = (...requires: string[]): FixtureExtra['stack'] => ({ files: { 'go.mod': lines('module example.com/shop', '', 'go 1.23', '', 'require (', ...requires.map((r) => `\t${r}`), ')') }, dirs: [] });
const MIGRATE = mod('github.com/golang-migrate/migrate/v4 v4.18.1', 'github.com/jackc/pgx/v5 v5.7.1');
const GOOSE = mod('github.com/pressly/goose/v3 v3.22.1');
const ATLAS = mod('ariga.io/atlas v0.28.1');
const PLAIN = mod('github.com/jackc/pgx/v5 v5.7.1');
// A migration job lists the data surface, so the gate adds no reviewer and only the preset's escalation can fire.
const DATA_JOB: Partial<FixtureJob> = { surfaces: ['logic', 'data'] };
const SQL = ['ALTER TABLE orders ADD COLUMN note TEXT;'];
const GOOSE_SQL = ['-- +goose Up', 'ALTER TABLE orders ADD COLUMN note TEXT;', '-- +goose Down', 'ALTER TABLE orders DROP COLUMN note;'];
const HCL = ['table "orders" {', '  schema = schema.public', '  column "note" {', '    type = text', '    null = true', '  }', '}'];
const UP = 'db/schema/000002_add_order_note.up.sql';
const migration = (path: string, add: string[], extra?: FixtureExtra): Fixture => f(d(path, { status: 'A', add }), { job: DATA_JOB, ...extra });

export default [
  c('stack-preset-go/migrate-up-file', 'human', 'A golang-migrate up migration outside a migrations folder goes to a human through the preset', migration(UP, SQL, { stack: MIGRATE })),
  c('stack-preset-go/goose-migration-folder', 'human', 'A goose migration in a singular migration folder goes to a human through the preset', migration('internal/store/migration/00002_add_order_note.sql', GOOSE_SQL, { stack: GOOSE })),
  c('stack-preset-go/atlas-schema', 'human', 'A change to the atlas desired schema goes to a human through the preset', migration('db/schema.hcl', HCL, { stack: ATLAS })),
  c('stack-preset-go/clean-code-file', 'clean', 'An ordinary code change in a Go module that uses golang-migrate', f(d('internal/store/order.go', { add: ['\tNote string'] }), { stack: MIGRATE })),
  c('stack-preset-go/clean-no-tool', 'clean', 'The same up file in a Go module that uses no migration tool', migration(UP, SQL, { stack: PLAIN })),
  c('stack-preset-go/clean-no-stack', 'clean', 'The golang-migrate up file in a project with no stack facts', migration(UP, SQL)),
] satisfies BenchCase[];
