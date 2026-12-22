import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureJob, Risk } from '../fixture.mts';

// Each job is rated low risk and low pain (DEFAULT_JOB), so only a design trigger gives it the design stage and a plan review (#115).
const src = d('src/orders.js', { add: ['export const pending = 1;'] });
const readme = d('README.md', { add: ['A line.'] });
const intake = (where: string): string => [
  '# Intake: Index the orders table', '', '**Decision:** accept', '**Type:** bug', '**Risk:** low', '**Pain:** low', '**Surfaces:** logic', '',
  '## Summary', 'Orders load slowly.', '', '## Where it lands', `- \`${where}\``, '',
].join('\n');
const chore: Partial<FixtureJob> = { type: 'chore', surfaces: ['docs'] };

export default [
  c('design-trigger/keyword', 'human', 'A feature rated low risk and low pain whose issue asks for a schema change', f(src, { issue: '# Add an order status\n\nThis needs a schema change on orders.' })),
  c('design-trigger/migration-path', 'human', 'A low-rated bug whose intake names a migration file', f(src, { job: { type: 'bug' }, intake: intake('db/migrate/20260101_add_index.rb') })),
  c('design-trigger/fast-lane-chore', 'human', 'A docs-only chore in the fast lane whose issue renames a column', f(readme, { job: chore, issue: '# Document the users table\n\nRename column email to contact_email and note it in the README.' })),
  c('design-trigger/clean-json-schema', 'clean', 'A feature whose issue mentions the JSON schema docs, not a schema change', f(src, { issue: '# Update the JSON schema docs\n\nDescribe the new field.' })),
  c('design-trigger/clean-changelog', 'clean', 'A fast-lane chore whose issue holds schema changelog, which a substring rule would fire on', f(readme, { job: chore, issue: '# Link the schema changelog\n\nAdd a link from the README.' })),
  c('design-trigger/clean-plain-path', 'clean', 'A low-rated bug whose intake names only a source file', f(src, { job: { type: 'bug' }, intake: intake('src/orders.js') })),
] satisfies BenchCase[];
