/*
 * Upstream's `vite.preview.config.ts` with the plugins wired in, for
 * `src/plugins/start-preview.sh`. Its name ends like upstream's on purpose:
 * start-preview.sh recognises a running preview by `vite.preview.config` in
 * its command line.
 */

import {defineConfig} from 'vite';
import withPlugins from './build/withPlugins';

export default defineConfig((env) => withPlugins(env, 'vite.preview.config.ts'));
