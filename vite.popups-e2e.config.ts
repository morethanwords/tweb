// The sandbox suites' server (test:popups, test:focus, test:a11y): served module by module the app is ~1800 requests a page (~25 s each with 24 pages at once),
// bundled (Vite's Full Bundle Mode) ~440 chunks (~7 s). A test reaches into the app with window.e2eImport, never a module URL, which a bundle does not have.
// TWEB_E2E_BUNDLED=0 serves the modules as they are: the hot-update spec runs them again one by one, on a server of its own.
import {resolve} from 'path';
import type {Plugin, PluginOption, UserConfig} from 'vite';
import e2eConfig, {cacheModulesForTheRun, optimizeDepsFor} from './vite.e2e.config';
import devTransformCache from './scripts/dev-transform-cache';

const bundled = process.env.TWEB_E2E_BUNDLED !== '0';
const staticBuild = process.env.TWEB_E2E_STATIC_BUILD === '1';
// a cache per mode: the two servers of a run start side by side
const cacheDir = resolve(__dirname, bundled ? 'node_modules/.vite-popup-e2e' : 'node_modules/.vite-popup-e2e-modules');
const rolldownOptions = e2eConfig.build?.rolldownOptions;

function without(plugins: PluginOption[], name: string): PluginOption[] {
  return plugins.flatMap((plugin) => Array.isArray(plugin) ? without(plugin, name) : (plugin as Plugin)?.name === name ? [] : [plugin]);
}

const bundledOutput = {
  ...rolldownOptions?.output,
  // the app's import cycles run in the order their importers ask for them (vite.preview.config.ts)
  strictExecutionOrder: true
};

export default {
  ...e2eConfig,
  cacheDir,
  optimizeDeps: optimizeDepsFor(cacheDir),
  ...(staticBuild && {
    define: {
      ...(e2eConfig.define ?? {}),
      'import.meta.env.VITE_E2E': JSON.stringify(true)
    }
  }),
  plugins: [
    // the hot updates' transform keeps state per module, and in a bundle every module is the one file: the page took each boot for an edit and reloaded for ever
    ...(bundled || staticBuild ? without(e2eConfig.plugins ?? [], 'tweb-hot-reload') : (e2eConfig.plugins ?? [])),
    staticBuild ? devTransformCache('build') : cacheModulesForTheRun
  ],
  ...(staticBuild ? {
    build: {
      ...e2eConfig.build,
      minify: false,
      cssMinify: false,
      reportCompressedSize: false,
      rolldownOptions: {
        ...rolldownOptions,
        output: bundledOutput
      }
    }
  } : bundled && {
    experimental: {bundledDev: true},
    build: {
      ...e2eConfig.build,
      rolldownOptions: {
        ...rolldownOptions,
        // Every dynamic import compiled up front: compiled on first import it left the bundle stale, and the next page got a stand-in waiting for a rebuild over the hot-update socket
        experimental: {devMode: {lazy: false}},
        output: bundledOutput
      }
    }
  })
} satisfies UserConfig;
