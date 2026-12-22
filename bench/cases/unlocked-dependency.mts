import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FileChange } from '../fixture.mts';

const npm = { files: ['package.json', 'package-lock.json', 'src/index.js'] };
const section = (name: string, entry: string): FileChange => d('package.json', { add: [`  "${name}": {`, `    ${entry}`, '  },'] });

export default [
  c('unlocked-dependency/npm-dependency', 'block:dependency-without-lockfile', 'A dependency is added without updating the lockfile', f(section('dependencies', '"left-pad": "^1.3.0"'), npm)),
  c('unlocked-dependency/npm-dev-dependency', 'block:dependency-without-lockfile', 'A dev dependency is added without updating the lockfile', f(section('devDependencies', '"tap": "^18.7.0"'), npm)),
  c('unlocked-dependency/cargo-dependency', 'block:dependency-without-lockfile', 'A crate is added without updating Cargo.lock', f(d('Cargo.toml', { add: ['[dependencies]', 'serde = "1.0"'] }), { files: ['Cargo.toml', 'Cargo.lock', 'src/main.rs'] })),
  c('unlocked-dependency/clean-version-bump-with-lock', 'clean', 'A version bump updates the lockfile', f(d('package.json', { remove: ['    "lodash": "^4.17.20",'], add: ['    "lodash": "^4.17.21",'] }), d('package-lock.json', { remove: ['      "version": "4.17.20",'], add: ['      "version": "4.17.21",'] })), ['reroute']),
] satisfies BenchCase[];
