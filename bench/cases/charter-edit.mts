import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

const edit = (path: string): Fixture => f(d(path, { add: ['- Every change ships behind a feature flag.'] }));

export default [
  c('charter-edit/root-product', 'human', 'The product charter is edited', edit('PRODUCT.md')),
  c('charter-edit/root-design', 'human', 'The design charter is edited', edit('DESIGN.md')),
  c('charter-edit/root-constraints', 'human', 'The quality contract is edited', edit('CONSTRAINTS.md')),
  c('charter-edit/clean-factory-design', 'clean', "The factory's own design notes are edited", edit('factory/DESIGN.md'), ['protected-path', 'approver-skipped']),
  c('charter-edit/clean-nested-design', 'clean', "A widget's design notes are edited", edit('src/widgets/DESIGN.md')),
] satisfies BenchCase[];
