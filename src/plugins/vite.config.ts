/*
 * Upstream's `vite.config.ts` with the plugins wired in. Use it wherever
 * upstream's docs run Vite with the root config:
 *
 *   pnpm exec vite --config src/plugins/vite.config.ts           # dev server
 *   pnpm exec vite build --config src/plugins/vite.config.ts     # build
 *
 * TWEB_VITE_CONFIG extends another of upstream's configs instead
 * (`TWEB_VITE_CONFIG=vite.e2e.config.ts`).
 */

import {defineConfig} from 'vite';
import withPlugins from './build/withPlugins';

export default defineConfig((env) => withPlugins(env, process.env.TWEB_VITE_CONFIG || 'vite.config.ts'));
