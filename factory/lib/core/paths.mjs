// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { DEFAULT_CONFIG } from './config.mjs';

export function slugify(title, max = 40) {
  const s = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (s.slice(0, max).replace(/-+$/, '')) || 'job';
}

export function globToRegExp(glob, { ignoreCase = false } = {}) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, ignoreCase ? 'i' : '');
}

export function matchesAny(path, globs = [], { ignoreCase = false } = {}) {
  const p = path.replace(/\\/g, '/');
  return globs.some((g) => globToRegExp(g, { ignoreCase }).test(p));
}

/** matchesAny over one glob list, compiled once: for testing many paths against the same globs. */
export function globMatcher(globs) {
  const res = globs.map((g) => globToRegExp(g));
  return (path) => {
    const p = path.replace(/\\/g, '/');
    return res.some((re) => re.test(p));
  };
}

/** The effective charter globs: cfg.charter when it is a list of non-empty strings ([] turns the charter off), else the default. */
export function charterGlobs(cfg = DEFAULT_CONFIG) {
  const c = cfg?.charter;
  return Array.isArray(c) && c.every((g) => typeof g === 'string' && g) ? c : DEFAULT_CONFIG.charter;
}

/** The string entries of `paths` that match one of `globs`, case-insensitively, in input order without duplicates and in their original spelling. */
function rootGlobFiles(paths, globs) {
  if (!Array.isArray(paths)) return [];
  const res = globs.map((g) => new RegExp(globToRegExp(g).source, 'i'));
  const found = new Set();
  for (const p of paths) if (typeof p === 'string' && res.some((re) => re.test(p.replace(/\\/g, '/')))) found.add(p);
  return [...found];
}

/** The paths that are product charter files, case-insensitively, in input order without duplicates and in their original spelling. */
export function charterFiles(paths, cfg = DEFAULT_CONFIG) {
  return rootGlobFiles(paths, charterGlobs(cfg));
}

/** The effective front-page globs: cfg.frontPage when it is a list of non-empty strings ([] turns the rule off), else the default. */
export function frontPageGlobs(cfg = DEFAULT_CONFIG) {
  const g = cfg?.frontPage;
  return Array.isArray(g) && g.every((x) => typeof x === 'string' && x) ? g : DEFAULT_CONFIG.frontPage;
}

/** The paths that are front-page files, case-insensitively, in input order without duplicates and in their original spelling. */
export function frontPageFiles(paths, cfg = DEFAULT_CONFIG) {
  return rootGlobFiles(paths, frontPageGlobs(cfg));
}

export const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
/** Is `v` a value slop setting `key` can take? */
export function slopValue(key, v) {
  if (key === 'mode') return v === 'fail' || v === 'warn';
  if (key === 'maxDiffLines' || key === 'maxNewFileLines') return Number.isSafeInteger(v) && v >= 0;
  if (key === 'diffCeiling') return v === null || (Number.isSafeInteger(v) && v >= 0);
  // Each entry is checked by compileSlopRules in the branch's own scan, so a bad one is a blocking finding there.
  if (key === 'rules') return Array.isArray(v);
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

