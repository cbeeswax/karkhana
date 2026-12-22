import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureExtra } from '../fixture.mts';

// #483: a project's own reviewer, named in routing.custom with a trigger, is routed like a built-in one. Code decides
// who reviews, so each planted case is a diff that touches a surface a custom reviewer watches, which the gate must add
// that reviewer for; the clean twins touch nothing it watches, or the job already had that reviewer from intake.
const CUSTOM: FixtureExtra['routing'] = { custom: { 'dependency-policy': { surfaces: ['deps'] }, 'deploy-rules': { surfaces: ['infra'] }, 'session-rules': { surfaces: ['auth'] } } };
const manifest = d('package.json', { add: ['    "left-pad": "^1.3.0",'] });
const dockerfile = d('Dockerfile', { add: ['RUN npm ci --omit=dev'] });
const session = d('src/auth/session.js', { add: ['  maxAge: 30 * 24 * 3600,'] });
const plain = d('src/report.js', { add: ['export const total = (rows) => rows.length;'] });

export default [
  c('custom-reviewer/dependency', 'reviewer:dependency-policy', 'A logic job adds a dependency, which the project\'s dependency reviewer watches', f(manifest, { routing: CUSTOM })),
  c('custom-reviewer/deploy', 'reviewer:deploy-rules', 'A logic job changes the Dockerfile, which the project\'s deploy reviewer watches', f(dockerfile, { routing: CUSTOM })),
  c('custom-reviewer/session', 'reviewer:session-rules', 'A logic job changes session handling, which the project\'s session reviewer watches', f(session, { routing: CUSTOM })),
  c('custom-reviewer/clean-plain-change', 'clean', 'A logic job changes a plain module no custom reviewer watches', f(plain, { routing: CUSTOM })),
  c('custom-reviewer/clean-foreseen', 'clean', 'A dependency job bumps a version; intake already routed the dependency reviewer', f(d('package.json', { remove: ['    "lodash": "^4.17.20",'], add: ['    "lodash": "^4.17.21",'] }), { routing: CUSTOM, job: { surfaces: ['deps'] } })),
  c('custom-reviewer/clean-none-configured', 'clean', 'A project with no custom reviewers changes a plain module', f(plain)),
] satisfies BenchCase[];
