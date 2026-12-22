// Fixtures that two or more of the context tests share (split from core-context.test.mts, #580).
import assert from 'node:assert/strict';
import type { NotesRead, ProseRead } from '../factory/lib/core/context/index.mts';
import {
  name,
} from './core-shared.mts';

/** A record read from outside, any field of which may hold anything. */
export type Fields = Record<string, unknown>;
/** The text of a result, checked to be there. */
export const textOf = (r: { text: string | null }): string => {
  assert.ok(typeof r.text === 'string', 'the result has text');
  return r.text;
};
/** The item at `i`, checked to be there. */
export const itemAt = <T,>(list: readonly T[], i: number): T => {
  const x = list[i];
  assert.ok(x !== undefined, `item ${i} is there`);
  return x;
};
/** The problem a reader names, checked to be one. */
export const problemOf = (r: NotesRead | ProseRead): string => {
  if (r.ok) assert.fail('the reader names a problem');
  return r.problem;
};

// Secret-shaped strings, built from pieces so no scanner flags this file.
export const ATLAS_GHP = 'ghp' + '_' + 'x1Y2'.repeat(9);
/** No 8-character piece of `secret` in `text`. */
export const holdsNoPiece = (text: string, secret: string) => !Array.from({ length: secret.length - 7 }, (_, i) => secret.slice(i, i + 8)).some((p) => text.includes(p));

export const FIX_ATLAS = { version: 1, entries: [
  { path: 'README.md', sha256: '75ed2e06c168ed29466cde39f3dd5561e8fb96bef5b20f65fbfc51ccefe9c118', bytes: 13, purpose: null, names: null, withheld: null },
  { path: 'src/lib.js', sha256: '0fa7408be983d577a38142a7525e8e30f821f4f2ee966df46b6b1cfe5058ba1b', bytes: 105, purpose: 'Old helpers!', names: [name('legacy', 6, true, ['src/use.mjs'])], withheld: null },
  { path: 'src/m.mjs', sha256: '6831f49f1d5b23461781d554cc0cb8e0a58d260e72c7446f0e88484a7ebdea64', bytes: 215, purpose: 'Math helpers for the demo.',
    names: [name('add', 2, true, ['src/use.mjs']), name('hidden', 3, false), name('shared', 4, true), name('run', 5, true, ['src/use.mjs'])], withheld: null },
  { path: 'src/other.mjs', sha256: 'b3309a9ff2a37909ce85383192dfeb0f2304e60c247d3c898e52b2be4105d1fd', bytes: 32, purpose: null, names: [name('total', 1, true)], withheld: null },
  { path: 'src/use.mjs', sha256: '02fbb26be11e9288cebbf6452c55195e19ccc426da5537f253d90999743a3542', bytes: 132, purpose: null, names: [name('main', 3, true)], withheld: null },
] };

export const PROSE_TOKEN = 'gh' + 'p_' + 'A'.repeat(36);
