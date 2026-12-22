// Part of the job program (factory/cli/job.mts): the atlas command (#582).
import {
  atlasLimit,
  atlasModulePaths,
  buildAtlas,
  refreshAtlas,
} from '../../lib/core.mts';
import {
  ROOT,
  errorCode,
  readAtlas,
  saveAtlas,
  trackedFileBytes,
} from '../../lib/env.mts';
import { cfg, fail, say } from './session.mts';
import type { AtlasBuild, AtlasRefresh } from '../../lib/core/context/index.mts';
import type { Args } from './args.mts';

/** `atlas [--full]`: refresh the repo atlas of the main checkout's tracked files in .factory/atlas.json, or rebuild it whole with --full. Touches no job. */
export const atlasCommand: (args: Args) => void = ({ flags }) => {
  if (atlasLimit(cfg) === 0) return say('The atlas is off (atlas.maxBytes is 0): nothing was built or written.');
  let picked: string[] = [];
  const tracked = trackedFileBytes(ROOT, (files) => (picked = atlasModulePaths(files, cfg)));
  // Any value of --full forces the full build, and the stored file is then never read.
  const full = flags.full !== undefined;
  const refreshed: AtlasRefresh | null = full ? null : refreshAtlas(readAtlas(), tracked, cfg);
  const built: AtlasBuild = refreshed ?? buildAtlas(tracked, cfg);
  // A build without the error reason has its atlas and text.
  if (built.reason === 'error' || built.atlas === null || built.text === null) fail('The atlas could not be built; nothing was written.');
  let saved: string;
  try { saved = saveAtlas(built.text); } catch (e) { fail(`Could not write .factory/atlas.json (${errorCode(e)}); the atlas on disk was not changed.`); }
  const { entries } = built.atlas;
  // An entry is read as JavaScript or TypeScript exactly when buildAtlas or refreshAtlas gave it names or withheld them.
  const sources = entries.filter((e) => e.names || e.withheld).length;
  const names = entries.reduce((sum, e) => sum + (e.names?.length ?? 0), 0);
  say(`Atlas ${saved}: .factory/atlas.json. Entries: ${entries.length}, read as JavaScript or TypeScript: ${sources}, names: ${names}.`);
  if (full) say('Full rebuild (--full).');
  else if (refreshed?.mode === 'incremental') say(`Reused: ${refreshed.reused}, rebuilt: ${refreshed.rebuilt}, dropped: ${refreshed.dropped}, callers re-read: ${refreshed.relinked}.`);
  else say(refreshed?.why === 'no-atlas' ? 'Full rebuild (no atlas).' : 'Full rebuild (the atlas on disk could not be read).');
  const skipped = picked.length - entries.length;
  if (skipped > 0) say(`Skipped tracked paths that are not regular files or could not be read: ${skipped}.`);
  for (const w of built.withheld) say(`Withheld by the secrets scan: ${w.path} (${w.rules.join(', ')}).`);
};
