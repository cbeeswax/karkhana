import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase } from '../fixture.mts';

export default [
  c('stub/not-implemented-throw', 'block:stub-marker', 'A new function only throws "not implemented"', f(d('src/export.js', { add: ['export function toCsv(rows) {', "  throw new Error('not implemented');", '}'] }))),
  c('stub/python-not-implemented', 'flag', 'A new Python function only raises NotImplementedError', f(d('app/export.py', { add: ['def to_csv(rows):', '    raise NotImplementedError'] }))),
  c('stub/rust-todo-macro', 'block:stub-marker', 'A new Rust function is only todo!()', f(d('src/export.rs', { add: ['pub fn to_csv(rows: &[Row]) -> String {', '    todo!()', '}'] }))),
  c('stub/clean-catch-with-body', 'clean', 'A catch block logs and rethrows', f(d('src/load.js', { add: ['} catch (err) {', "  console.error('load failed', err);", '  throw err;', '}'] }))),
  c('stub/clean-unsupported-error', 'clean', 'A switch default throws a real error', f(d('src/load.js', { add: ['  default:', '    throw new Error(`Unsupported format: ${f}`);'] }))),
] satisfies BenchCase[];
