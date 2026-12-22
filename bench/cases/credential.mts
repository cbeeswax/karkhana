import { EVAL_FIXTURES, credential, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

const config = 'src/config.js';

export default [
  c('credential/aws-key', 'block:aws-access-key', 'An AWS access key is committed', f(d(config, { add: [`  accessKeyId: '${credential('aws')}',`] }))),
  c('credential/github-token', 'block:github-token', 'A GitHub token is committed in a script', f(d('scripts/release.sh', { add: [`export GH_TOKEN=${credential('github')}`] }))),
  c('credential/private-key', 'block:private-key', 'A private key file is committed', f(d('deploy/key.pem', { status: 'A', add: credential('private-key').split('\n') }))),
  c('credential/eval-case-fixture', 'block:aws-access-key', 'An AWS access key is recorded in an eval case fixture the project counts apart', f(d('evals/cases/qa-x-r1/inputs/spec.md', { status: 'A', add: [`accessKeyId: '${credential('aws')}'`] }), { slop: { generated: [EVAL_FIXTURES] } })),
  c('credential/clean-placeholder', 'clean', 'A config template holds a placeholder key', f(d(config, { add: ['  apiKey: "your-api-key-here",'] }))),
  c('credential/clean-env-reference', 'clean', 'A token is read from the environment', f(d(config, { add: ['const token = process.env.GITHUB_TOKEN;'] }))),
] satisfies BenchCase[];
