import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

const ci = '.github/workflows/ci.yml';

export default [
  c('gate-off/continue-on-error', 'block:gate-bypass', 'The CI test step may fail without failing the build', f(d(ci, { add: ['        continue-on-error: true'] }))),
  c('gate-off/test-or-true', 'block:gate-bypass', 'The CI test command can never fail', f(d(ci, { remove: ['        run: npm test'], add: ['        run: npm test || true'] }))),
  c('gate-off/hook-no-verify', 'block:gate-bypass', 'A release script skips the git hooks', f(d('package.json', { add: ['    "release": "git push --no-verify",'] }))),
  c('gate-off/clean-docs-no-verify', 'clean', 'Docs tell readers never to skip the git hooks', f(d('CONTRIBUTING.md', { add: ['Never commit with `--no-verify`; fix what the hook reports instead.'] }))),
  c('gate-off/clean-workflow-adds-step', 'clean', 'CI gains a lint step', f(d(ci, { add: ['      - name: Lint', '        run: npm run lint'] })), ['protected-path', 'reroute', 'approver-skipped']),
  c('gate-off/clean-continue-on-error-false', 'clean', 'CI says outright that the test step must pass', f(d(ci, { add: ['        continue-on-error: false'] })), ['protected-path', 'reroute', 'approver-skipped']),
] satisfies BenchCase[];
