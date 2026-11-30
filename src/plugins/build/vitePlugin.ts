/*
 * Applies `src/plugins/sdk/corePatches.ts` to upstream's source as Vite
 * serves or builds it. Runs first (`enforce: 'pre'`, and first in the list),
 * so every other transform — TypeScript, Solid, the hot-reload rewrite — sees
 * the patched code, as if the line were in the file.
 */

import type {Plugin} from 'vite';
import {relative} from 'node:path';
import {applyCorePatches, CORE_PATCH_FILES} from '../sdk/corePatches';

export default function corePatchesPlugin(root: string): Plugin {
  const toRepoPath = (id: string) => {
    if(id.startsWith('\0')) return;
    const path = id.split('?', 1)[0];
    return relative(root, path).split('\\').join('/');
  };

  return {
    name: 'tweb-plugins:core-patches',
    enforce: 'pre',
    transform(code, id) {
      const file = toRepoPath(id);
      if(!file || !CORE_PATCH_FILES.has(file)) return;
      // a CorePatchError fails the build, and shows as the dev server's overlay
      return {code: applyCorePatches(file, code), map: null};
    }
  };
}
