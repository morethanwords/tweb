/*
 * Inlines `<script data-inline="src/…ts"></script>` of index.html as classic scripts (an IIFE with the app's path
 * aliases). They run before anything else, so what they import must not need the app.
 */

import path from 'path';
import fs from 'fs';
import {build} from 'esbuild';
import type {Plugin, ResolvedConfig} from 'vite';

const PLACEHOLDER = /<script([^>]*?)\sdata-inline="([^"]+)"([^>]*)><\/script>/g;

export type InlineScriptOptions = {
  rootDir: string,
  minify?: boolean,
  devVersion?: string,
  testDc?: boolean
};

/** The file bundled as an inline script's text; the files it is made of are added to `inputs` (absolute paths) */
export async function compileInlineScript(file: string, {rootDir, minify, devVersion = '', testDc = false}: InlineScriptOptions, inputs?: Set<string>) {
  const result = await build({
    absWorkingDir: rootDir,
    entryPoints: [path.resolve(rootDir, file)],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify,
    legalComments: 'none',
    logLevel: 'silent',
    metafile: !!inputs,
    define: {
      BOOT_SNAPSHOT_DEV_VERSION: JSON.stringify(devVersion),
      'import.meta.env.VITE_TEST_DC': JSON.stringify(testDc)
    },
    // esbuild escapes `</script` in the output, so nothing closes the element early
    supported: {'inline-script': true}
  });

  if(inputs) {
    for(const input in result.metafile?.inputs) {
      inputs.add(path.resolve(rootDir, input));
    }
  }

  return result.outputFiles[0].text.trim();
}

export async function inlineScripts(html: string, options: InlineScriptOptions, inputs?: Set<string>) {
  const files = [...html.matchAll(PLACEHOLDER)].map((match) => match[2]);
  // one that does not compile is still to be watched
  files.forEach((file) => inputs?.add(path.resolve(options.rootDir, file)));
  const compiled = new Map(await Promise.all(
    [...new Set(files)].map(async(file) => [file, await compileInlineScript(file, options, inputs)] as const)
  ));
  return html.replace(PLACEHOLDER, (_, before: string, file: string, after: string) => {
    return `<script${before}${after}>\n${compiled.get(file)}\n</script>`;
  });
}

function isTestDcBuild(config: ResolvedConfig) {
  const defined = config.define?.['import.meta.env.VITE_TEST_DC'];
  if(defined === undefined) return !!config.env?.VITE_TEST_DC;
  try {
    return !!JSON.parse(String(defined));
  } catch(err) {
    return false;
  }
}

export default function inlineScriptsPlugin(rootDir: string): Plugin {
  let options: InlineScriptOptions;
  let inputs = new Set<string>();
  const inline = async(html: string) => {
    const made = new Set<string>();
    try {
      return await inlineScripts(html, options, made);
    } catch(err) {
      inputs.forEach((file) => made.add(file));
      throw err;
    } finally {
      inputs = made;
    }
  };

  return {
    name: 'inline-scripts',
    api: {inputs: () => inputs},
    configResolved(config) {
      const isBuild = config.command === 'build';
      options = {rootDir, minify: isBuild, devVersion: isBuild ? '' : 'dev-' + Date.now(), testDc: isTestDcBuild(config)};
    },
    // Register these files explicitly for build watch because HTML-inlined scripts are outside Vite's module graph.
    async buildStart() {
      if(!this.meta.watchMode) return;
      try {
        await inlineScripts(fs.readFileSync(path.resolve(rootDir, 'index.html'), 'utf8'), options, inputs);
      } catch(err) {}
      inputs.forEach((file) => this.addWatchFile(file));
    },
    configureServer(server) {
      // the bundled one starts anew instead, and its pages with it (scripts/bundled-dev.ts)
      if(server.config.server.hmr === false || server.config.experimental.bundledDev) return;
      server.watcher.on('change', (file) => {
        if(!inputs.has(path.resolve(file))) return;
        server.config.logger.info(`page reload ${path.relative(rootDir, file)} (inline script)`, {timestamp: true});
        server.ws.send({type: 'full-reload', path: '*'});
      });
    },
    transformIndexHtml: {
      // after the templates (handlebars) are filled in: a script's text is not one
      order: 'post',
      handler: inline
    }
  };
}
