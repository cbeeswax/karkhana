import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

const app = 'src/app.js';
const marker = (ch: string): string => ch.repeat(7);
const [ours, split, theirs] = [marker('<'), marker('='), marker('>')];

export default [
  c('debris/debugger-statement', 'block:debugger-statement', 'A debugger statement is left in', f(d(app, { add: ['  debugger;'] }))),
  c('debris/merge-leftover-file', 'block:merge-leftover-file', 'A merge tool backup file is committed', f(d('src/app.js.orig', { status: 'A', add: ["import { start } from './server.js';", 'start(3000);'] }))),
  c('debris/conflict-markers', 'block:conflict-marker', 'Merge conflict markers are committed', f(d(app, { add: [`${ours} HEAD`, 'start(3000);', split, 'start(8080);', `${theirs} feature`] }))),
  c('debris/clean-debugger-in-comment', 'clean', 'Docs explain how to attach a debugger', f(d('docs/debugging.md', { add: ['To step through the server, attach a debugger with node --inspect.'] }))),
  c('debris/clean-gitignore-orig', 'clean', 'Merge backup files are ignored', f(d('.gitignore', { add: ['*.orig'] }))),
] satisfies BenchCase[];
