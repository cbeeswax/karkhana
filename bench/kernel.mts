// The kernel (#530 part 2): the core modules that can block or allow a merge, found by following imports from the
// decisions that do. Everything else in the core advises (briefs, lessons, the context pack, orchestration) and adds
// no trust: a mistake there cannot merge bad work. Read from the source text, so no core module is loaded.
import { readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';

/** The decisions that can block or allow a merge: a path from factory/lib/core, or a prefix of several. */
export const KERNEL_ROOTS: readonly string[] = ['commands/gate', 'commands/review.mts', 'commands/approve.mts', 'commands/merge.mts', 'config/stage-moves.mts'];

/** The areas that only advise: lessons, the context pack and atlas, orchestration, presets, the eval set, planning runs and the dashboard. */
export const ADVISORY: readonly string[] = ['memory/', 'context/', 'next/', 'presets/', 'evals/', 'planner.mts', 'dashboard.mts'];

/** The kernel of a set of modules, and what could not be followed. */
export interface Kernel {
  /** The kernel's modules, sorted, as paths from factory/lib/core. */
  modules: string[];
  /** How many modules the core has. */
  of: number;
  lines: number;
  ofLines: number;
  /** Kernel modules inside an advisory area, each with the kernel module that imports it. */
  advisory: string[];
  /** Imported names whose defining module was not found; the kernel is unknown while any is listed. */
  unresolved: string[];
}

const VALUE_IMPORT = /^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'(\.[^']+)'/gm;
const OTHER_IMPORT = /^import\s+(?!type\b)(?!\{)[^'\n]*from\s+'(\.[^']+)'/gm;
const RE_EXPORT = /^export\s+(?!type\b)\{([^}]*)\}\s+from\s+'(\.[^']+)'/gm;
const STAR_EXPORT = /^export\s+\*\s+from\s+'(\.[^']+)'/gm;

/** The value names in an import or export list, as [name in the other module, name here]; `type` entries are dropped. */
function listed(list: string): [string, string][] {
  return list.split(',').map((s) => s.trim()).filter((s) => s !== '' && !s.startsWith('type ')).map((s): [string, string] => {
    const [theirs = '', ours] = s.split(/\s+as\s+/);
    return [theirs, ours ?? theirs];
  });
}

const escaped = (name: string): string => name.replace(/[$]/g, '\\$');
/** True when `text` itself declares and exports the value `name`. */
const declares = (text: string, name: string): boolean =>
  new RegExp(`^export\\s+(?:async\\s+)?(?:function\\*?|const|let|class)\\s+${escaped(name)}\\b`, 'm').test(text)
  || new RegExp(`^export\\s+const\\s+[\\[{][^=]*\\b${escaped(name)}\\b[^=]*[\\]}]\\s*=`, 'm').test(text);

/**
 * The kernel of `sources` (each module's path from the core, and its text with LF line endings): every module reached
 * from `roots` by a run-time import. An import through an area's index counts the module that declares the imported
 * name, not the whole area, because an index only passes names on.
 */
export function kernelOf(sources: ReadonlyMap<string, string>, roots: readonly string[] = KERNEL_ROOTS, advisory: readonly string[] = ADVISORY): Kernel {
  const unresolved: string[] = [];
  const target = (from: string, specifier: string): string => posix.normalize(posix.join(posix.dirname(from), specifier));
  // The module that declares `name`, following re-exports from `module`; null when none does.
  const declarer = (module: string, name: string, seen: Set<string>): string | null => {
    const text = sources.get(module);
    if (text === undefined || seen.has(module)) return null;
    seen.add(module);
    if (declares(text, name)) return module;
    for (const m of text.matchAll(RE_EXPORT)) {
      const entry = listed(m[1] ?? '').find(([, ours]) => ours === name);
      if (entry) return declarer(target(module, m[2] ?? ''), entry[0], seen);
    }
    for (const m of text.matchAll(STAR_EXPORT)) {
      const found = declarer(target(module, m[1] ?? ''), name, seen);
      if (found !== null) return found;
    }
    return null;
  };
  const imports = (module: string): string[] => {
    const text = sources.get(module) ?? '';
    const out = new Set<string>();
    for (const m of text.matchAll(VALUE_IMPORT)) {
      const from = target(module, m[2] ?? '');
      if (from.startsWith('../')) continue; // outside the core: linear-match.mts
      for (const [name] of listed(m[1] ?? '')) {
        const found = declarer(from, name, new Set());
        if (found === null) unresolved.push(`${module}: ${name} from ${from}`);
        else out.add(found);
      }
    }
    // A default or namespace import, and a module's own re-exports, take the whole module they name.
    for (const pattern of [OTHER_IMPORT, RE_EXPORT, STAR_EXPORT]) {
      for (const m of text.matchAll(pattern)) {
        const from = target(module, m[pattern === OTHER_IMPORT || pattern === STAR_EXPORT ? 1 : 2] ?? '');
        if (!from.startsWith('../')) out.add(from);
      }
    }
    return [...out];
  };
  const reached = new Map<string, string>();
  const visit = (module: string, from: string): void => {
    if (reached.has(module) || !sources.has(module)) return;
    reached.set(module, from);
    for (const dep of imports(module)) visit(dep, module);
  };
  const all = [...sources.keys()].sort();
  for (const module of all) if (roots.some((r) => module === r || (!r.endsWith('.mts') && module.startsWith(r)))) visit(module, '');
  const lineCount = (module: string): number => (sources.get(module) ?? '').split('\n').length;
  const sum = (modules: readonly string[]): number => modules.reduce((n, m) => n + lineCount(m), 0);
  const modules = [...reached.keys()].sort();
  return {
    modules,
    of: all.length,
    lines: sum(modules),
    ofLines: sum(all),
    advisory: modules.filter((m) => advisory.some((a) => m === a || (a.endsWith('/') && m.startsWith(a)))).map((m) => `${m} (imported by ${reached.get(m) ?? ''})`),
    unresolved: [...new Set(unresolved)].sort(),
  };
}

/** Every module of the core under `root`, by its path from factory/lib/core, with LF line endings. */
export function coreSources(root: string): Map<string, string> {
  const dir = join(root, 'factory', 'lib', 'core');
  const names = readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.m[jt]s$/.test(f)).sort();
  return new Map(names.map((name): [string, string] => [name, readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n')]));
}
