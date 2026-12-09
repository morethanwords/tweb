/*
 * Scripts index.html runs before any module - the boot theme, the boot snapshot's reader - written in TypeScript next to
 * the code that shares their logic, and inlined into the page as classic scripts, at build and on the dev server alike:
 * a `<script data-inline="src/…ts"></script>` is given the file bundled (an IIFE, with the app's path aliases). What
 * such a file imports runs in the page before anything else, so it has to import nothing that needs the app.
 * Those files and what they import are watched: an edit builds the page again (a build's watcher) or reloads it (the dev
 * server), though no module of the page's own imports them.
 */

import path from 'path';
import fs from 'fs';
import {build} from 'esbuild';
import type {Plugin, ResolvedConfig} from 'vite';

const PLACEHOLDER = /<script([^>]*?)\sdata-inline="([^"]+)"([^>]*)><\/script>/g;

export type InlineScriptOptions = {
  rootDir: string,
  minify?: boolean,
  /** what a page served without a build's entry files tells the boot snapshot's by (the dev server) */
  devVersion?: string,
  /** the build is for the test servers (`import.meta.env.VITE_TEST_DC`, as the config defines it): `isTestDcMode` */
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
      // * the page's modules get it from the config: an inline script, whose `import.meta` is none, the same
      'import.meta.env.VITE_TEST_DC': JSON.stringify(testDc)
    },
    // * nothing in it closes the element early: esbuild writes every `</script` of its strings, regexes and templates
    // * as `<\/script` (its default for the browser, asked for here not to depend on it), and leaves the comments out
    supported: {'inline-script': true}
  });

  for(const input in result.metafile?.inputs) {
    inputs.add(path.resolve(rootDir, input));
  }

  return result.outputFiles[0].text.trim();
}

/** Every placeholder of `html` with its script; the files they are made of are added to `inputs` */
export async function inlineScripts(html: string, options: InlineScriptOptions, inputs?: Set<string>) {
  const files = [...html.matchAll(PLACEHOLDER)].map((match) => match[2]);
  const compiled = new Map(await Promise.all(
    [...new Set(files)].map(async(file) => [file, await compileInlineScript(file, options, inputs)] as const)
  ));
  return html.replace(PLACEHOLDER, (_, before: string, file: string, after: string) => {
    return `<script${before}${after}>\n${compiled.get(file)}\n</script>`;
  });
}

// * as the page's modules read `import.meta.env.VITE_TEST_DC`: the config's `define` (a preview's, from its seed), else
// * the environment's (an .env file)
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
  // * what the inline scripts are made of, as last bundled
  let inputs = new Set<string>();
  const inline = async(html: string) => {
    const made = new Set<string>();
    const result = await inlineScripts(html, options, made);
    inputs = made;
    return result;
  };

  return {
    name: 'inline-scripts',
    configResolved(config) {
      const isBuild = config.command === 'build';
      options = {rootDir, minify: isBuild, devVersion: isBuild ? '' : 'dev-' + Date.now(), testDc: isTestDcBuild(config)};
    },
    // * a build's watcher watches the modules of its graph, which the inline scripts' files are not part of: they are
    // * found as it starts (the page is filled in after), and every build watches them
    async buildStart() {
      if(!this.meta.watchMode) return;
      try {
        await inlineScripts(fs.readFileSync(path.resolve(rootDir, 'index.html'), 'utf8'), options, inputs);
      } catch(err) {}
      inputs.forEach((file) => this.addWatchFile(file));
    },
    // * the dev server's: the page is not a module, so an edit of what it inlines reloads it
    configureServer(server) {
      if(server.config.server.hmr === false) return;
      server.watcher.on('change', (file) => {
        if(!inputs.has(path.resolve(file))) return;
        server.config.logger.info(`page reload ${path.relative(rootDir, file)} (inline script)`, {timestamp: true});
        server.ws.send({type: 'full-reload', path: '*'});
      });
    },
    // * after the page's templates are filled in (handlebars): a script's text is not one
    transformIndexHtml: {
      order: 'post',
      handler: inline
    }
  };
}
