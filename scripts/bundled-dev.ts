/*
 * What Vite's Full Bundle Mode lacks to serve a preview with hot reload as fast as a built bundle. Out of the box it
 * compiles the app when the first page imports it (~20 s), which leaves its output stale, so the next page gets a
 * stand-in and every open page a reload; it names the entry and the patches the same for ever, without a Cache-Control,
 * and a proxy's cache then keeps them for hours; and it never drops an output (~70 MB per page load after an edit).
 */
import {reachable} from './graph.mjs';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {HASHED_ASSET} from './preview-dist';
import {loadConfigFromFile, parseAst, type Plugin, type ViteDevServer} from 'vite';

// What a signed-in boot imports with import(), found in the network log of the first page of a started server
// (`/@vite/lazy?id=…`). One missing here costs that page ~2 MB and the next one a wait: an import compiled for a page
// leaves the output stale.
const STARTED_WITH = ['/src/pages/appTopLevel.ts', '/src/lang.ts', '/src/langSign.ts'];
const BOOT_IMPORTS = [
  ...STARTED_WITH,
  '/src/components/chatTips/index.tsx',
  '/src/components/news/index.tsx',
  '/src/components/sidebarLeft/tabs/settings.tsx',
  '/src/components/sidebarRight/tabs/sharedMedia.tsx',
  '/node_modules/fflate/esm/browser.js'
];
const PRIMING_CLIENT = 'preview-priming';
const LAZY = '?rolldown-lazy=1';
// A page imports its lazy chunks by the names of the output it was loaded from, hours later too.
const KEEP_PAGES = 8;
const KEEP_WORKERS = 8;
// A server is at 2.5-3 GB, and rolldown gives nothing back: each build of a worker (an edit of a manager) leaves ~30 MB more, and each
// import() a page is the first to need ~60, with the output the engine makes after it. A new process costs an open page its state, so a large
// server waits for a moment without one, and only a very large one for the next edit alone.
const LARGE_RSS = 4.5e9;
const MAX_RSS = 8e9;
const IDLE_TIME = 10e3;

type Client = {send(payload: {type: 'custom', event: string, data: unknown}): void};
export type MemoryFile = {source: string | Uint8Array};
type OutputFile = {type: 'chunk' | 'asset', fileName: string};
// private to Vite (checked against 8.3.7): the mode's state on the client environment
type BundledDev = {
  memoryFiles: {files: Map<string, MemoryFile | (() => MemoryFile)>, get(name: string): MemoryFile | undefined},
  storeOutputFiles(output: OutputFile[]): void,
  handleHmrOutput(client: Client, files: string[], update: {changedIds?: string[]}): void,
  waitForInitialBuildFinish(): Promise<void>,
  devEngine: {
    moduleGraph: {getModuleIds(): string[], getModuleInfo(id: string): {exports: string[]} | null},
    registerClient(clientId: string): Promise<void>,
    removeClient(clientId: string): Promise<void>,
    compileEntry(id: string, clientId: string): Promise<{filename: string}>,
    notifyPayloadDelivered(filename: string): Promise<void>,
    ensureLatestBuildOutput(): Promise<void>
  }
};

async function primeBoot(dev: BundledDev, warn: (message: string) => void) {
  await dev.waitForInitialBuildFinish();
  const {devEngine} = dev;
  const compile = async(file: string) => {
    const id = devEngine.moduleGraph.getModuleIds().find((id) => id.endsWith(file + LAZY));
    if(!id) {
      warn(`${file} is no longer imported with import(): take it out of BOOT_IMPORTS (scripts/bundled-dev.ts)`);
      return;
    }

    const {filename} = await devEngine.compileEntry(id, PRIMING_CLIENT);
    // or the next one would carry these modules again
    await devEngine.notifyPayloadDelivered(filename);
  };

  await devEngine.registerClient(PRIMING_CLIENT);
  const [app, ...rest] = BOOT_IMPORTS;
  await compile(app);
  // at once: the engine makes an output between two that come one after the other
  await Promise.all(rest.map(compile));
  await devEngine.removeClient(PRIMING_CLIENT);
}

// An edit of the config restarts Vite inside its process, and a closed engine gives nothing of its memory back, ~1 GB each time: the process starts itself anew instead,
// under the same pid, which start-preview.sh knows the preview by.
function restartWholeProcess(server: ViteDevServer) {
  const {configFile, mode, logger} = server.config;
  // Windows has none
  const {execve} = process;
  if(!execve) return;
  return server.restart = async() => {
    try {
      await loadConfigFromFile({command: 'serve', mode}, configFile);
    } catch(err) {
      logger.error(`[preview] the edited config does not load, going on with the previous one: ${(err as Error).message}`);
      return;
    }

    // execve runs no exit handler, and one stops the builder of the static bundle
    process.emit('exit', 0);
    execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], process.env);
  };
}

function restartWhenIdle(server: ViteDevServer, restart: () => void) {
  const {hot} = server.environments.client;
  const clients = new Set<unknown>();
  let timeout: NodeJS.Timeout | undefined;
  hot.on('vite:client-connected', (_payload, client) => {
    clients.add(client);
    clearTimeout(timeout);
  });
  hot.on('vite:client:disconnect', (_payload, client) => {
    clients.delete(client);
    clearTimeout(timeout);
    // a page that reloads is back at once
    if(!clients.size) timeout = setTimeout(() => process.memoryUsage.rss() > LARGE_RSS && restart(), IDLE_TIME);
  });
}

// Vite's client leaves out an update of a module that has not run in the page, and when it does run (a tab opened for the first time) it is
// the code of the output the page was loaded from: the edit was lost without a word. A page reloads instead of running such code.
const EDITED_EVENT = 'preview:edited';
const LOADED_EVENT = 'preview:loaded';
// a page reads in this entry of its Server-Timing header when it was served, by this machine's clock
const SERVED = 'preview-served';
const staleCodeScript = `<script type="module">
const runtime = globalThis.__rolldown_runtime__;
const stale = new Set();
const hot = runtime.createModuleHotContext('preview:stale-code');
hot.on('${EDITED_EVENT}', (ids) => {
  ids.forEach((id) => runtime.isExecuted(id) || stale.add(id));
});
hot.send('${LOADED_EVENT}', performance.getEntriesByType('navigation')[0]?.serverTiming.find(({name}) => name === '${SERVED}')?.duration);
// A module imported with import() has the bundler's own '…${LAZY}' for its importer: one that accepts it by its name (lib/langPack.ts, the
// strings) got none of its updates, and each reloaded the page.
const accepting = new Set();
const {createModuleHotContext, getImporters} = runtime;
runtime.createModuleHotContext = function(id) {
  const hot = createModuleHotContext.call(this, id);
  const {accept} = hot;
  hot.accept = function(deps, ...rest) {
    [deps].flat().forEach((dep) => typeof dep === 'string' && accepting.add(id + ' ' + dep));
    return accept.call(this, deps, ...rest);
  };
  return hot;
};
runtime.getImporters = function(id) {
  return [...getImporters.call(this, id)].flatMap((importer) => {
    if(!importer.endsWith('${LAZY}')) return importer;
    const importers = [...getImporters.call(this, importer)].filter((each) => runtime.isExecuted(each));
    const direct = importers.filter((each) => accepting.has(each + ' ' + id));
    return direct.length === importers.length ? direct : [...direct, importer];
  });
};
// What a patch brings is the new code, once it runs: the output's own may still run instead
const {registerModule, registerFactory} = runtime;
runtime.registerFactory = function(id, factory, ...rest) {
  return registerFactory.call(this, id, typeof factory !== 'function' ? factory : function(...args) {
    stale.delete(id);
    return factory.apply(this, args);
  }, ...rest);
};
runtime.registerModule = function(id, ...rest) {
  if(stale.delete(id)) {
    console.warn('[preview] page reload: ' + id + ' was edited after this page was loaded and before it first ran');
    location.reload();
  }
  return registerModule.call(this, id, ...rest);
};
</script>`;

const STYLE_IMPORT = /^import\s+(?:[\w*{][^'"]*\sfrom\s+)?['"]([^'"]+\.s?css)['"]/gm;

/** Of the modules transformed, those that no longer import a stylesheet they did: the bundler does not say so, and its rules would stay in the page */
function watchStyleImports() {
  const imported = new Map<string, Set<string>>();
  const left = new Set<string>();
  return {
    left,
    note(file: string, code: string) {
      const styles = new Set([...code.matchAll(STYLE_IMPORT)].map((match) => match[1]));
      if([...imported.get(file) ?? []].some((each) => !styles.has(each))) left.add(file);
      if(styles.size) imported.set(file, styles);
      else imported.delete(file);
    }
  };
}

function announceEdits(dev: BundledDev, isBuiltApart: (file: string) => boolean, unstyled: Set<string>, reload: (reason: string) => void) {
  const handle = dev.handleHmrOutput;
  dev.handleHmrOutput = function(client, files, update) {
    // the page reloads by now
    if(files.some(isBuiltApart)) return;
    const file = files.find((file) => unstyled.delete(file));
    if(file) {
      reload(`${file} (it no longer imports a stylesheet)`);
      return;
    }

    if(update.changedIds?.length) client.send({type: 'custom', event: EDITED_EVENT, data: update.changedIds});
    handle.call(this, client, files, update);
  };
}

// For a chunk of an output that is no longer kept (KEEP_PAGES), which a page left open since then asks for as it opens a part of the app
const DROPPED_CHUNK = `console.warn('[preview] page reload: the output this page was loaded from is no longer kept');
location.reload();
`;

// A bundle has no module URLs: `import('/src/…')`, from a script driving the page, gets the module the page runs.
function runningModule(dev: BundledDev, root: string, path: string) {
  const exports = dev.devEngine.moduleGraph.getModuleInfo(root + path)?.exports;
  if(!exports) return;
  const id = JSON.stringify(path.slice(1));
  return `if(!__rolldown_runtime__.isExecuted(${id})) throw new Error(${id} + ' has not run in this page: there is nothing of it to import');
const running = __rolldown_runtime__.loadExports(${id});
${exports.map((name, i) => `const e${i} = running[${JSON.stringify(name)}];`).join('\n')}
export {${exports.map((name, i) => `e${i} as ${name}`).join(', ')}};
`;
}

/**
 * Every output stays in memory by its hashed names, ~70 MB of them: this keeps the code of the last one and of those the last pages were
 * loaded from, and the source maps of the last one. Returns what to call as a page is served.
 */
export function dropOldOutputs(dev: Pick<BundledDev, 'memoryFiles' | 'storeOutputFiles'>, dir: string) {
  const {files} = dev.memoryFiles;
  rmSync(dir, {recursive: true, force: true});
  mkdirSync(dir, {recursive: true});
  const store = dev.storeOutputFiles;
  let last = new Set<string>(); // the chunks of the last output
  const pages: Set<string>[] = []; // of those the last pages were loaded from, the newest last
  const workers = new Map<string, Set<string>>(); // 'index.worker' -> its versions, the newest last
  let patches: string[] = []; // of before the last output: whoever they were for has them
  dev.storeOutputFiles = function(output) {
    store.call(this, output);

    // Vite reads a file when it is first asked for, and one never asked for holds on to the whole output it is of (~200 MB, outside the JS heap).
    // Not the maps, twice the size of the code: they go with the next output.
    for(const {fileName} of output) {
      const file = !fileName.endsWith('.map') && dev.memoryFiles.get(fileName);
      if(file) files.set(fileName, {...file, source: Buffer.from(file.source)});
    }

    // Workers are built apart, into the root. An output without a worker's file does not mean it is gone: Vite hands each out once.
    for(const {fileName} of output) {
      const name = /^([^/]+)-[\w-]{8}\.js$/.exec(fileName)?.[1];
      if(!name) continue;
      const versions = workers.get(name) ?? new Set();
      workers.set(name, versions);
      versions.delete(fileName);
      versions.forEach((version) => files.delete(version + '.map'));
      versions.add(fileName);
      if(versions.size > KEEP_WORKERS) {
        const [oldest] = versions;
        versions.delete(oldest);
        // out of memory, not gone: an edit taken back has the page ask for it again, and Vite does not hand it out twice
        const {source, ...rest} = dev.memoryFiles.get(oldest)!, path = join(dir, oldest);
        writeFileSync(path, source);
        // not as a function: Vite keeps what one returns
        files.set(oldest, {...rest, get source() {
          return readFileSync(path);
        }});
      }
    }

    // or it is what a patch or a lazy import brought along
    if(!output.some(({fileName}) => fileName === 'index.html')) return;
    patches.forEach((name) => files.delete(name));
    patches = [...files.keys()].filter((name) => /^(@vite\/)?(hmr_patch|lazy_compile)_/.test(name));
    const previous = last;
    last = new Set(output.filter(({type}) => type === 'chunk').map(({fileName}) => fileName));
    drop(previous);
  };

  function drop(names: Set<string>) {
    for(const name of names) {
      if(last.has(name)) continue;
      files.delete(name + '.map');
      if(!pages.some((page) => page.has(name))) files.delete(name);
    }
  }

  return () => {
    if(pages[pages.length - 1] === last) return;
    pages.push(last);
    if(pages.length > KEEP_PAGES) drop(pages.shift()!);
  };
}

const COMMONJS = '?imported-commonjs';
const isCommonJS = (file: string) => /\/node_modules\/.+\.c?js$/.test(file) &&
  !parseAst(readFileSync(file, 'utf8')).body.some(({type}) => /^(Import|Export)/.test(type));

export default function bundledDevPlugin(cacheControlFor: (path: string) => string): Plugin {
  let enabled = false;
  let editedAt = 0;
  let restart: (() => Promise<void> | undefined) | undefined;
  let reload: ((reason: string) => void) | undefined;
  const styleImports = watchStyleImports();
  // The code of a worker, a widget's frame: the page is told at most of the module that starts it, which keeps the one it has started
  let isBuiltApart = (_file: string) => false;

  return {
    name: 'preview-bundled-dev',
    apply: 'serve',
    config(config) {
      enabled = !!config.experimental?.bundledDev;
      if(!enabled) return;
      return {
        // the service worker is a file of its own here, as in a build (lib/apiManagerProxy.ts)
        define: {'import.meta.env.VITE_BUNDLED_DEV': 'true'},
        // 31 Sass workers by default here, each loading Sass anew
        css: {preprocessorMaxWorkers: 3},
        // Rebuilding regroups modules, and the app's import cycles then ran in the wrong order (after the first edit: `class ChatInviteLink extends InviteLink`
        // with InviteLink undefined): strict order runs every module where its importer asked for it.
        build: {rolldownOptions: {output: {strictExecutionOrder: true}}}
      };
    },
    // An import() of a CommonJS package gets its `module.exports` itself here, with no `default`: it imports a module that exports it so instead
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if(!enabled || options.kind !== 'dynamic-import' || !/^(@[\w-]+\/)?[\w-]/.test(source)) return;
        const id = (await this.resolve(source, importer, {...options, skipSelf: true}))?.id;
        if(id && isCommonJS(id)) return id + COMMONJS;
      }
    },
    load(id) {
      if(id.endsWith(COMMONJS)) return `export {default} from ${JSON.stringify(id.slice(0, -COMMONJS.length))};`;
    },
    transform: {
      order: 'pre',
      filter: {id: /\/src\/.+\.[jt]sx?$/},
      handler(code, id) {
        if(enabled) styleImports.note(id, code);
      }
    },
    // Vite sets the names of this mode itself, after the config
    outputOptions(options) {
      if(enabled) return {...options, entryFileNames: 'assets/[name]-[hash].js'};
    },
    generateBundle: {
      // after vite:build-html has put index.html into the bundle
      order: 'post',
      handler(_options, bundle) {
        const html = enabled && bundle['index.html'];
        if(!html || html.type !== 'asset') return;

        // the app's chunks are fetched beside the entry's, not once the entry has run and asks for them
        const chunkOf = (name: string) => {
          const file = bundle[name];
          return file?.type === 'chunk' ? file : undefined;
        };
        const started = Object.keys(bundle).filter((name) => chunkOf(name)?.moduleIds.some((id) => STARTED_WITH.some((file) => id.endsWith(file))));
        const names: Set<string> = reachable(started, (name: string) => chunkOf(name)!.imports, chunkOf);
        const source = String(html.source);
        // the hot-update client's own import, which the entry waits for with it
        const links = [...names, '@rolldown/experimental-runtime.mjs'].filter((name) => !source.includes(name))
        .map((name) => `<link rel="modulepreload" crossorigin href="/${name}">`);
        html.source = source.replace('</head>', links.join('') + '</head>')
        // after the client, which makes the runtime, and before the entry
        .replace(/<script type="module" src="[^"]*bundledDevClient\.mjs"><\/script>/, (client) => client + staleCodeScript);
      }
    },
    watchChange(file) {
      // the engine's own mark on an import() it has just compiled
      if(file.endsWith(LAZY)) return;
      editedAt = Date.now();
      // there is no hot update of it
      if(file.endsWith('/index.html')) reload?.(file);
      else if(isBuiltApart(file)) reload?.(`${file} (a worker runs it)`);
      // an open page loses its socket, waits for the server and reloads: it gets this edit with the new process
      if(process.memoryUsage.rss() > MAX_RSS) restart?.();
    },
    configureServer(server) {
      if(!enabled) return;
      const dev = (server.environments.client as unknown as {bundledDev: BundledDev}).bundledDev;
      restart = restartWholeProcess(server);
      const onPage = dropOldOutputs(dev, join(server.config.cacheDir, 'workers'));
      const apiOf = (name: string) => server.config.plugins.find((plugin) => plugin.name === name && plugin.api)?.api;
      reload = (reason) => {
        server.config.logger.info('page reload ' + reason, {timestamp: true});
        server.environments.client.hot.send({type: 'full-reload'});
      };
      const {isInWorkers} = apiOf('tweb-hot-reload'), {isOfEngine} = apiOf('widget-sandbox');
      isBuiltApart = (file) => isInWorkers(file) || isOfEngine(file);
      announceEdits(dev, isBuiltApart, styleImports.left, reload);
      restartWhenIdle(server, () => restart?.());

      const warn = (message: string) => server.config.logger.warn('[preview] ' + message);
      const primed = new Promise<void>((resolve) => server.httpServer?.once('listening', resolve))
      .then(() => primeBoot(dev, warn))
      .catch((err) => warn(`the app was not compiled ahead of the first page: ${err.message}`));

      // What the page's HTML has inlined is in no module graph, and the HTML is made with the output: it takes a new process
      const isInlined = (file: string) => apiOf('inline-scripts').inputs().has(file);
      server.watcher.on('change', (file) => isInlined(file) && restart?.());
      primed.then(() => server.watcher.add([...apiOf('inline-scripts').inputs()]));

      // An edit saved after a page got its HTML and before its hot-update socket is up goes to no one: the page ran the old code until the next edit.
      server.environments.client.hot.on(LOADED_EVENT, (servedAt: number | undefined, client) => {
        if(servedAt && editedAt > servedAt) client.send({type: 'full-reload'});
      });

      server.middlewares.use(async(req, res, next) => {
        const path = (req.url || '/').split('?')[0];
        if(path === '/' || path === '/index.html') {
          await primed;
          res.setHeader('Server-Timing', `${SERVED};dur=${Date.now()}`);
          // An error of it is Vite's to show.
          await dev.devEngine.ensureLatestBuildOutput().catch(() => {});
          onPage();
        } else {
          const known = dev.memoryFiles.files.has(path.slice(1));
          res.setHeader('Cache-Control', known ? cacheControlFor(path) : 'no-cache');
          const answer = known ? undefined :
            path.startsWith('/src/') ? runningModule(dev, server.config.root, path) :
            path.startsWith('/assets/') && path.endsWith('.js') && HASHED_ASSET.test(path) ? DROPPED_CHUNK : undefined;
          if(answer) {
            res.setHeader('Content-Type', 'text/javascript');
            res.end(answer);
            return;
          }
        }

        next();
      });
    }
  };
}
