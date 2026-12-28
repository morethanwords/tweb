/// <reference types="vitest/config" />
import {defineConfig, searchForWorkspaceRoot} from 'vite';
import solidPlugin from 'vite-plugin-solid';
// @ts-ignore no type declarations
import handlebars from 'vite-plugin-handlebars';
import basicSsl from '@vitejs/plugin-basic-ssl';
import autoprefixer from 'autoprefixer';
import {resolve} from 'path';
import {existsSync, copyFileSync, readdirSync, readFileSync, realpathSync} from 'fs';
import {createHash} from 'crypto';
import {Plugin, ServerOptions} from 'vite';
import {vitestWorkers} from './scripts/testQueue';
import devChecks from './scripts/dev-checks.mjs';
import settingsSearchPlugin from './scripts/settings-search-plugin.mjs';
import watchTransformCache from './scripts/watch-transform-cache.mjs';
import hotReloadPlugin from './scripts/hot-reload-plugin.mjs';
import {reachable, stronglyConnected} from './scripts/graph.mjs';
import inlineScriptsPlugin from './scripts/inline-scripts-plugin';
import widgetSandboxPlugin, {widgetSandboxBundlesPlugin, widgetSandboxQuickjsPlugin} from './scripts/widget-sandbox-plugin.mjs';
import path from 'path';
import {createRequire} from 'module';
import {fileURLToPath} from 'url';

// CommonJS, which a config evaluated as an ES module (`--configLoader runner`) cannot import
const require = createRequire(import.meta.url);

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const certsDir = path.join(rootDir, 'certs');
const ENV_LOCAL_FILE_PATH = path.join(rootDir, '.env.local');
const LANG_PACK_LOCAL_FILE_PATH = path.join(rootDir, 'src', 'langPackLocalVersion.ts');
const NODE_MODULES_PATH = path.join(rootDir, 'node_modules');
const SERVER_FS_ALLOW = new Set([searchForWorkspaceRoot(rootDir)]);

if(existsSync(NODE_MODULES_PATH)) {
  // Worktrees reuse the main checkout's node_modules through a symlink; ?url imports need its physical path in the allow list.
  SERVER_FS_ALLOW.add(realpathSync(NODE_MODULES_PATH));
}

const isDEV = process.env.NODE_ENV === 'development';
const isVITEST = !!process.env.VITEST;
const generateDevCssModuleScopedName = (name: string, filename: string) => {
  const relativePath = path.relative(rootDir, filename).split(path.sep).join('/');
  const fileHash = createHash('sha1').update(relativePath).digest('hex').slice(0, 10);
  return `_${name}_${fileHash}`;
};

if(!existsSync(LANG_PACK_LOCAL_FILE_PATH)) {
  copyFileSync(path.join(rootDir, 'src', 'langPackLocalVersion.example.ts'), LANG_PACK_LOCAL_FILE_PATH);
}

if(isDEV) {
  if(!existsSync(ENV_LOCAL_FILE_PATH)) {
    copyFileSync(path.join(rootDir, '.env.local.example'), ENV_LOCAL_FILE_PATH);
  }

  // A Playwright suite's server (TWEB_E2E) only serves the tree: the lang watcher would rewrite files under the run.
  if(!process.env.TWEB_E2E) {
    const {watchLangFile} = require('./watch-lang.js') as typeof import('./watch-lang.js');
    watchLangFile();
    // Preview servers only serve to the browser; skipping the SCSS type watcher avoids spawning an extra Dart Sass / chokidar child per preview.
    if(!process.env.TWEB_PREVIEW) {
      const {watchScssTypes} = require('./scss-types.js') as typeof import('./scss-types.js');
      // the generated `*.module.d.scss.ts` is kept in step here, or the editor reports a renamed class as missing
      watchScssTypes();
    }
  }
}

const handlebarsPlugin = isVITEST ? undefined : handlebars({
  context: {
    title: 'Telegram Web',
    description: 'Telegram is a cloud-based mobile and desktop messaging app with a focus on security and speed.',
    url: 'https://web.telegram.org/k/',
    origin: 'https://web.telegram.org/'
  }
});

const USE_SSL = false;
const USE_SIGNED_CERTS = USE_SSL && true;
const USE_SELF_SIGNED_CERTS = USE_SSL && false;

const host = USE_SSL ? 'web.telegram.org' : 'localhost';

// HTTP/2 for `pnpm start`: dev modules are one request each, and http/1.1's per-origin connection cap serialises them into a waterfall.
// Needs mkcert, not a self-signed cert (tweb's ServiceWorker refuses to register on an untrusted one): mkcert -install && (cd certs && mkcert localhost).
// Off under TWEB_PREVIEW (the merged preview config must stay on http) and until the cert exists.
const DEV_HTTP2_KEY = path.join(certsDir, 'localhost-key.pem');
const DEV_HTTP2_CERT = path.join(certsDir, 'localhost.pem');
const USE_DEV_HTTP2 = !USE_SSL && !process.env.TWEB_PREVIEW && !process.env.VITEST &&
  existsSync(DEV_HTTP2_KEY) && existsSync(DEV_HTTP2_CERT);

const serverOptions: ServerOptions = {
  host,
  port: USE_SSL ? 443 : 8080,
  fs: {
    allow: [...SERVER_FS_ALLOW],
    // Vite's defaults plus tmp/ (auth seeds, bundles that boot authorized): a dev server behind a proxy answers any path under the root.
    // The dep caches some configs keep in tmp/ must stay servable, and a deny pattern can't be negated — hence the extglob.
    deny: [
      '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
      '**/tmp/*', '**/tmp/!(vite-preview-cache|vite-e2e-cache)/**'
    ]
  },
  watch: {
    // NB: anchor on rootDir: a worktree's own path contains ".claude/worktrees/<name>/", so a bare '**/.claude/**' would disable all HMR there.
    ignored: [
      resolve(rootDir, '.claude') + '/**',
      // chokidar knows nothing about .gitignore, and the pnpm store symlinks back into .claude/worktrees, which it follows,
      // undoing the ignore above (642 of 1157 watched dirs when measured).
      resolve(rootDir, '.pnpm-store') + '/**',
      // Scratch, written constantly (start-preview.sh builds into tmp/preview-dist): watching it full-reloads every dev server's pages.
      resolve(rootDir, 'tmp') + '/**',
      // nothing imports the generated `*.module.scss` types, but a rewritten one wakes the watcher and reloads the popup sandbox
      '**/*.module.d.scss.ts'
    ]
  },
  sourcemapIgnoreList(sourcePath, sourcemapPath) {
    return sourcePath.includes('node_modules') ||
      sourcePath.includes('logger') ||
      sourcePath.includes('eventListenerBase');
  },
  https: USE_SIGNED_CERTS ? {
    key: path.join(certsDir, host + '-key.pem'),
    cert: path.join(certsDir, host + '.pem')
  } : USE_DEV_HTTP2 ? {
    key: readFileSync(DEV_HTTP2_KEY),
    cert: readFileSync(DEV_HTTP2_CERT)
  } : undefined
};

const SOLID_SRC_PATH = 'src/solid/packages/solid';
const SOLID_BUILT_PATH = 'src/vendor/solid';
const USE_SOLID_SRC = false;
const SOLID_PATH = USE_SOLID_SRC ? SOLID_SRC_PATH : SOLID_BUILT_PATH;
const USE_OWN_SOLID = existsSync(resolve(rootDir, SOLID_PATH));

const NO_MINIFY = false;
const BASIC_SSL_CONFIG: Parameters<typeof basicSsl>[0] = USE_SELF_SIGNED_CERTS ? {
  name: host,
  certDir: certsDir
} : undefined;

const ADDITIONAL_ALIASES = {
  'solid-transition-group': resolve(rootDir, 'src/vendor/solid-transition-group'),
  '@components': resolve(rootDir, 'src/components'),
  '@helpers': resolve(rootDir, 'src/helpers'),
  '@hooks': resolve(rootDir, 'src/hooks'),
  '@stores': resolve(rootDir, 'src/stores'),
  '@lib': resolve(rootDir, 'src/lib'),
  '@appManagers': resolve(rootDir, 'src/lib/appManagers'),
  '@richTextProcessor': resolve(rootDir, 'src/lib/richTextProcessor'),
  '@environment': resolve(rootDir, 'src/environment'),
  '@customEmoji': resolve(rootDir, 'src/lib/customEmoji'),
  '@config': resolve(rootDir, 'src/config'),
  '@vendor': resolve(rootDir, 'src/vendor'),
  '@layer': resolve(rootDir, 'src/layer'),
  '@types': resolve(rootDir, 'src/types'),
  // Vite-only on purpose: tsc does not follow it into the vendored sources (written for strictNullChecks),
  // and sees the API through src/lib/widgetSandbox/vendor.d.ts instead.
  'widget-sandbox': resolve(rootDir, 'src/vendor/widget-sandbox/src'),
  '@': resolve(rootDir, 'src')
};

if(USE_OWN_SOLID) {
  console.log('using own solid', SOLID_PATH, 'built', !USE_SOLID_SRC);
} else {
  console.log('using original solid');
}

// Makes Chrome 136+ compile every function of a chunk off the main thread while it streams in (~20 MB more JS heap; other browsers ignore it).
// V8 reads it only above the first line of code, and vite:build-import-analysis puts `__vite__mapDeps` in front of a chunk in generateBundle,
// so it goes on after that, not as output.banner. Workers have their own build and stay without it.
function compileHintsPlugin(): Plugin {
  const hint = '//# allFunctionsCalledOnLoad\n';
  return {
    name: 'compile-hints',
    apply: 'build',
    // the hint goes on after the file names are hashed, and the service worker serves a cached file by its name: a chunk must change its name with the hint
    augmentChunkHash: () => hint,
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for(const chunk of Object.values(bundle)) {
          if(chunk.type !== 'chunk') continue;
          chunk.code = hint + chunk.code;
          const mapAsset = bundle[chunk.fileName + '.map'];
          if(mapAsset?.type === 'asset') {
            const map = JSON.parse(String(mapAsset.source));
            // Each line prepended to the chunk needs an empty generated line in the source map.
            map.mappings = ';' + map.mappings;
            mapAsset.source = JSON.stringify(map);
          }
        }
      }
    }
  };
}

// Chrome never reads a V8 code cache for the module graph a worker starts with (~230 ms of compile on every page load); a module the worker imports with `import()` gets one.
// So the entry is a stub importing the worker, and events that come before the worker's own listeners wait for them, in order. The entry is loaded by a URL
// with the worker's flags in its query, and a lazy chunk's `./index.worker-….js` without them evaluated a second copy of the worker; the stub gives it the same module.
// Only workers that start with every page: the threaded ones (crypto, lottie) also start from a blob URL, where a relative `import()` has nothing to resolve against.
const CODE_CACHED_WORKERS = /[\\/]src[\\/]lib[\\/]mainWorker[\\/]index\.worker\.ts$/;
function workerCodeCachePlugin(): Plugin {
  const prefix = '\0worker-code-cache:';
  return {
    name: 'worker-code-cache',
    apply: 'build',
    // before vite:resolve, which would answer for the entry itself
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if(!options.isEntry || source.startsWith(prefix)) return;
      const resolved = await this.resolve(source, importer, {...options, skipSelf: true});
      if(!resolved || resolved.external || !CODE_CACHED_WORKERS.test(resolved.id.split('?')[0])) return;
      return prefix + resolved.id;
    },
    load(id) {
      if(!id.startsWith(prefix)) return;
      // the hold listener is the first one on, so the worker's own never see an event twice
      return `const types = ['connect', 'message'];
const held = [];
const hold = (event) => {
  event.stopImmediatePropagation();
  held.push(event);
};
types.forEach((type) => self.addEventListener(type, hold));
import(${JSON.stringify(id.slice(prefix.length))}).then(() => {
  types.forEach((type) => self.removeEventListener(type, hold));
  // a copy: Chrome hands an event dispatched once more to no listener
  held.forEach((event) => self.dispatchEvent(new MessageEvent(event.type, {
    data: event.data,
    origin: event.origin,
    lastEventId: event.lastEventId,
    source: event.source,
    ports: [...event.ports]
  })));
}, (err) => {
  setTimeout(() => {
    throw err;
  });
});
`;
    }
  };
}

// Rolldown's automatic splitting cut the entry's static graph into ~150 chunks, fetched one by one before the sign-in card could show: they go into the entry chunk, in the graph's order (build only).
//
// The signed-in app's top level (pages/appTopLevel) went into ~390 chunks fetched one by one through the ServiceWorker (~220 ms, ~1 s at 4x CPU): it goes into ~7,
// except what a page can load without the app (sign-in screens, the worker run in the page, a lazy import before the app is up) and what those import: a chunk
// is evaluated whole, so a sign-in screen importing one of the app's modules would run the whole app. Each chunk imports only those before it (a cycle stays in one).
const APP_TOP_LEVEL = /[\\/]src[\\/]pages[\\/]appTopLevel\.ts$/;
// standalone GPU warmup chunk imported directly by Electron's /gpu-warm.html helper without booting the app
const WARM_GPU = /[\\/]src[\\/]lib[\\/]warmGpuShaders\.ts$/;
// the sandboxes of a preview's bundle reach most of the app through their stories: they load its chunk rather than keep it apart
const DEBUG_TOOLS = /[\\/]src[\\/](components[\\/](popupSandbox|bubbleSandbox|widgetSandbox)|lib[\\/]widgetSandbox[\\/]debug)[\\/.]/;
// of source as it is transformed, ~600 KB minified
const APP_CHUNK_SIZE = 1.3 * 1024 * 1024;
function bootChunkPlugin(): Plugin {
  let bootModules: Set<string> | undefined;
  let appModules: Map<string, string> | undefined;
  return {
    name: 'boot-chunk',
    apply: 'build',
    config: () => ({
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                // Keep boot limited to index.html's static closure so the emitted warmGpuShaders entry never enters initial page load.
                {name: 'boot', test: (id) => bootModules?.has(id) ?? false, includeDependenciesRecursively: false, priority: 30},
                // the set is complete as it is: a module's imports outside it are in another chunk on purpose
                {name: (id) => appModules?.get(id) ?? null, includeDependenciesRecursively: false}
              ]
            }
          }
        }
      }
    }),
    buildStart() {
      this.emitFile({
        type: 'chunk',
        id: path.resolve(rootDir, 'src/lib/warmGpuShaders.ts'),
        preserveSignature: 'exports-only'
      });
    },
    buildEnd() {
      bootModules = undefined;
      appModules = undefined;
      const ids = [...this.getModuleIds()];
      const info = (id: string) => this.getModuleInfo(id);
      const staticClosure = (from: string[], stop?: Set<string>) => reachable(
        from,
        (id: string) => info(id)?.importedIds ?? [],
        (id: string) => !!info(id) && !stop?.has(id)
      );

      const initial = staticClosure(ids.filter((id) => info(id)?.isEntry && !WARM_GPU.test(id)));
      bootModules = initial;
      const warmGpu = ids.find((id) => WARM_GPU.test(id));

      const topLevel = ids.find((id) => APP_TOP_LEVEL.test(id));
      if(!topLevel) return;

      const app = staticClosure([topLevel], initial);

      // what a page can load without the app: what the entry reaches through every import but the app's own ways in
      // (bootstrapIm: the top level, or its two parts after a failed load), plus warmGpuShaders for Electron's helper
      const ways = new Set([topLevel, ...(info(topLevel)?.importedIds ?? [])]);
      const outside = reachable(warmGpu ? [...initial, warmGpu] : initial, (id: string) => [
        ...(info(id)?.importedIds ?? []).filter((imported) => !ways.has(imported)),
        ...(info(id)?.dynamicallyImportedIds ?? []).filter((imported) => !ways.has(imported) && !DEBUG_TOOLS.test(imported))
      ], (id: string) => !!info(id));

      const own = new Set([...app].filter((id) => !outside.has(id)));

      const order: string[] = [];
      const visited = new Set(initial);
      const walk: [string, number][] = [[topLevel, 0]];
      visited.add(topLevel);
      while(walk.length) {
        const frame = walk[walk.length - 1];
        const imported = this.getModuleInfo(frame[0])?.importedIds ?? [];
        if(frame[1] < imported.length) {
          const id = imported[frame[1]++];
          if(!visited.has(id) && this.getModuleInfo(id)) {
            visited.add(id);
            walk.push([id, 0]);
          }
        } else {
          walk.pop();
          if(own.has(frame[0])) order.push(frame[0]);
        }
      }

      // the cycles (Tarjan's strongly connected components) — a cycle stays in one chunk, after the last of its
      // modules in that order: every module comes after what it imports, so a chunk imports only those before it
      const position = new Map(order.map((id, i) => [id, i]));
      const component = new Map<string, number>();
      const componentEnd: number[] = [];
      const ownImports = (id: string) => (info(id)?.importedIds ?? []).filter((imported) => own.has(imported));
      for(const members of stronglyConnected(order, ownImports)) {
        for(const member of members) component.set(member, componentEnd.length);
        componentEnd.push(Math.max(...members.map((member) => position.get(member) ?? 0)));
      }

      // a few chunks of about the same size rather than one: V8 compiles each on a thread of its own when it has no
      // code cache for it, and a big code cache is read too late to be used (a 4 MB chunk's 11 MB cache was used on
      // one load in six)
      let size = 0;
      const startOf = order.map((id) => {
        const start = size;
        size += this.getModuleInfo(id)?.code?.length ?? 0;
        return start;
      });
      const slices = Math.max(1, Math.round(size / APP_CHUNK_SIZE));
      const sliceOf = (i: number) => Math.min(slices - 1, Math.floor(i * slices / size));
      appModules = new Map();
      for(const id of order) {
        const comp = component.get(id);
        if(comp !== undefined) {
          appModules.set(id, 'app' + sliceOf(startOf[componentEnd[comp]]));
        }
      }
    }
  };
}

// pdf.js's licence notices are served under pdfjs-licenses/ for the files the build serves, and none other: colour-profile and script decoders stay out
function pdfjsLicensesPlugin(): Plugin {
  const licenses = [
    'LICENSE',
    'cmaps/LICENSE',
    'standard_fonts/LICENSE_FOXIT',
    'standard_fonts/LICENSE_LIBERATION',
    'wasm/LICENSE_JBIG2',
    'wasm/LICENSE_PDFJS_JBIG2',
    'wasm/LICENSE_OPENJPEG',
    'wasm/LICENSE_PDFJS_OPENJPEG'
  ];
  return {
    name: 'pdfjs-licenses',
    apply: 'build',
    generateBundle() {
      for(const license of licenses) {
        this.emitFile({
          type: 'asset',
          fileName: 'pdfjs-licenses/' + license,
          source: readFileSync(path.join(rootDir, 'node_modules/pdfjs-dist', license))
        });
      }
    }
  };
}

// No unit test inspects compiled CSS rules; stubbing styles under Vitest skips Dart Sass across hundreds of files.
function vitestCssStubPlugin(): Plugin {
  return {
    name: 'vitest-css-stub',
    enforce: 'pre',
    load(id) {
      if(id.includes('?raw') || id.includes('?inline') || id.includes('?url')) return null;
      const clean = id.split('?')[0];
      if(clean.endsWith('.module.scss') || clean.endsWith('.module.css')) {
        return 'export default new Proxy({}, {get: (_, k) => typeof k === "symbol" ? undefined : String(k)});';
      }
      if(clean.endsWith('.scss') || clean.endsWith('.css')) {
        return 'export default "";';
      }
      return null;
    }
  };
}

function isExplicitlyTargeted(filePath: string) {
  const ignore = new Set(['run', 'list', 'watch', 'dev', 'bench', 'typecheck', 'related', 'init', 'src', 'src/', 'src/tests', 'src/tests/']);
  const lower = filePath.toLowerCase();
  return process.argv.slice(2).some((arg) => {
    if(!arg || arg.startsWith('-')) return false;
    let stripped = arg.replace(/:\d+(?::\d+)?$/, '');
    if(path.isAbsolute(stripped)) {
      stripped = path.relative(rootDir, stripped);
    }
    const norm = stripped.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    if(norm.length < 4 || ignore.has(norm)) return false;
    return lower.includes(norm);
  });
}

function excludedToolingTests() {
  if(!isVITEST || process.env.TWEB_TOOLING_TESTS) return [];
  const candidates = [
    'src/tests/testQueue.test.ts',
    'src/tests/codexReviewHistory.test.ts',
    'src/tests/previewDist.test.ts',
    'src/tests/nonInteractiveShellHook.test.ts'
  ];
  for(const dir of ['scripts', 'src/tests/fixtures']) {
    const abs = path.join(rootDir, dir);
    if(!existsSync(abs)) continue;
    for(const entry of readdirSync(abs, {recursive: true})) {
      const rel = `${dir}/${String(entry).replace(/\\/g, '/')}`;
      if(/\.test\.[cm]?[jt]sx?$/.test(rel)) candidates.push(rel);
    }
  }
  return candidates.filter((file) => !isExplicitlyTargeted(file));
}

const BASE_TEST_EXCLUDE = [
  '**/node_modules/**',
  '**/dist/**',
  // worktrees hold copies of every test file: `pnpm test <pattern>` would run each match N+1 times
  '**/.claude/**',
  // the pnpm store links back into those worktrees under a path the `.claude` glob never sees: a foreign branch's tests and e2e specs would fail this checkout's run
  '**/.pnpm-store/**',
  '**/cypress/**',
  '**/.{idea,git,cache,output,temp}/**',
  '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build}.config.*',
  '**/solid/**',
  // Playwright specs, anchored to the root e2e/: a `**/e2e/**` glob also dropped the TdE2E suite in src/lib/calls/e2e/tests/
  'e2e/**',
  // a test file parked in scratch that no longer resolves fails `pnpm test --run` and the build
  'tmp/**',
  // live MTProto tests, CLI utilities (previewAuth, chatArchive), tooling tests, and gated benchmarks skip by default:
  // exclude them from plain `pnpm test` so they do not spawn idle forks on every run/build, while keeping explicit runs working.
  ...(process.env.TG_API_TEST || process.env.TG_API_E2E || process.env.TG_API_PFS ||
    process.env.TG_RICH_MESSAGE_LIVE || process.env.TG_ARCHIVE_PEER || process.env.PREVIEW_SEED_OUT ||
    process.argv.some((arg) => arg.includes('src/tests/api')) ? [] : ['src/tests/api/**']),
  // previewAuth mints a new preview session and writes tmp/seed-preview.json: keep it out of bulk `test:api` runs
  // unless preview tooling explicitly targets it or sets PREVIEW_SEED_OUT.
  ...(process.env.PREVIEW_SEED_OUT || process.argv.some((arg) => arg.includes('previewAuth')) ?
    [] : ['src/tests/api/previewAuth.test.ts']),
  ...excludedToolingTests(),
  ...(process.env.TDE2E_BENCH || process.argv.some((arg) => arg.includes('.bench.')) ? [] : ['**/*.bench.test.*'])
];

// Files that require a brand-new OS worker process (`isolate: true`), e.g. checking a clean Node process without prior imports.
const HARD_ISOLATE = new Set([
  'workerGraphNoDom.test.ts',
  'importGraphBudget.test.ts',
  'testQueue.test.ts',
  'codexReviewHistory.test.ts',
  'previewDist.test.ts',
  'nonInteractiveShellHook.test.ts'
]);

// Group specs into contiguous project blocks (`isolated` -> `node` -> `dom`) so Vitest 4's Pool keeps
// shared workers alive across every file in a project instead of terminating them when queue[0] switches projects,
// while starting slow CPU-bound node tests (srp.test.ts) at t=0 alongside isolated tests.
function cliShufflesFiles() {
  let shuffle = false;
  for(const arg of process.argv) {
    if(arg === '--sequence.shuffle' || arg === '--sequence.shuffle=true' || arg === '--sequence.shuffle.files' || arg === '--sequence.shuffle.files=true') {
      shuffle = true;
    } else if(arg === '--no-sequence.shuffle' || arg === '--sequence.shuffle=false' || arg === '--no-sequence.shuffle.files' || arg === '--sequence.shuffle.files=false') {
      shuffle = false;
    }
  }
  return shuffle;
}

class ProjectBlockSequencer {
  constructor(private ctx: any) {}

  async shard(files: any[]) {
    const {BaseSequencer} = await import('vitest/node');
    return new BaseSequencer(this.ctx).shard(files);
  }

  async sort(files: any[]) {
    const {BaseSequencer} = await import('vitest/node');
    const sorted = await new BaseSequencer(this.ctx).sort(files);
    const bucketOf = (spec: any): number => {
      const name = spec.project?.name;
      if(name === 'isolated' || name === 'api') return 0;
      if(name === 'node') return 1;
      if(name === 'dom') return 2;
      return 3;
    };
    return sorted
    .map((spec, index) => ({spec, index, bucket: bucketOf(spec)}))
    .sort((a, b) => a.bucket - b.bucket || a.index - b.index)
    .map((entry) => entry.spec);
  }
}

const resolveAliases = USE_OWN_SOLID ? {
  'rxcore': resolve(rootDir, SOLID_PATH, 'web/core'),
  // Vite 8 no longer sniffs aliased package formats: point at the browser builds so Solid's `module` field cannot select server.js.
  'solid-js/jsx-runtime': resolve(rootDir, SOLID_PATH, 'dist', isDEV ? 'dev.js' : 'solid.js'),
  'solid-js/html': resolve(rootDir, SOLID_PATH, 'html/dist/html.js'),
  'solid-js/h': resolve(rootDir, SOLID_PATH, 'h/dist/h.js'),
  'solid-js/web': resolve(rootDir, SOLID_PATH, 'web/dist', isDEV ? 'dev.js' : 'web.js'),
  'solid-js/store': resolve(rootDir, SOLID_PATH, 'store/dist', isDEV ? 'dev.js' : 'store.js'),
  'solid-js': resolve(rootDir, SOLID_PATH, 'dist', isDEV ? 'dev.js' : 'solid.js'),
  ...ADDITIONAL_ALIASES
} : ADDITIONAL_ALIASES;

function createVitestPlugins() {
  return [
    vitestCssStubPlugin(),
    solidPlugin({hot: false}),
    widgetSandboxPlugin(rootDir)
  ];
}

function createSharedProjectBase() {
  return {
    plugins: createVitestPlugins(),
    resolve: {alias: resolveAliases},
    server: {fs: serverOptions.fs},
    css: {}
  };
}

// CPU-bound tests (2048-bit prime checks, bulk AES) compete for cores in parallel forks: vitest's 5s/10s defaults leave no headroom on a loaded machine
const sharedProjectTest = {
  testTimeout: 15_000,
  hookTimeout: 30_000,
  globals: true,
  setupFiles: ['./src/tests/setup.ts']
};

function buildTestProjects() {
  if(!isVITEST) return undefined;
  const testsDir = path.join(rootDir, 'src/tests');
  const domFiles: string[] = [];
  const nodeFiles: string[] = [];
  for(const name of readdirSync(testsDir)) {
    if(!/\.test\.tsx?$/.test(name) || HARD_ISOLATE.has(name)) continue;
    const content = readFileSync(path.join(testsDir, name), 'utf8');
    const firstLine = content.slice(0, content.indexOf('\n'));
    const rel = `src/tests/${name}`;
    if(firstLine.includes('@vitest-environment ./src/tests/domEnv.ts')) {
      domFiles.push(rel);
    } else if(!firstLine.includes('@vitest-environment')) {
      nodeFiles.push(rel);
    }
  }
  const runApiProject = !BASE_TEST_EXCLUDE.includes('src/tests/api/**');
  const isolatedExclude = [...BASE_TEST_EXCLUDE, ...domFiles, ...nodeFiles, ...(runApiProject ? ['src/tests/api/**'] : [])];
  // Inline shared config instead of `extends: true` so Vitest evaluates vite.config.ts once instead of 4 times.
  return [
    ...(domFiles.length ? [{...createSharedProjectBase(), test: {...sharedProjectTest, name: 'dom', environment: './src/tests/domEnv.ts', isolate: false, include: domFiles}}] : []),
    ...(nodeFiles.length ? [{...createSharedProjectBase(), test: {...sharedProjectTest, name: 'node', environment: 'node', isolate: false, include: nodeFiles}}] : []),
    // Live MTProto tests and previewAuth use createTestClient(), which imports @config/state and expects jsdom.
    ...(runApiProject ? [{...createSharedProjectBase(), test: {...sharedProjectTest, name: 'api', environment: 'jsdom', isolate: true, include: ['src/tests/api/**/*.test.ts'], exclude: BASE_TEST_EXCLUDE}}] : []),
    {...createSharedProjectBase(), test: {...sharedProjectTest, name: 'isolated', environment: 'node', isolate: true, exclude: isolatedExclude}}
  ];
}

// past this many chunks, a lazy import's preload links cost more than they save (see build.modulePreload)
const MODULE_PRELOAD_LIMIT = 100;

// Chrome keeps a script's source at a byte a character only while every character fits in a byte: a few emoji and dashes
// doubled nearly all of the app's code in memory, ~6 MB in the page and ~4 MB in its worker
const SCRIPT_CHARSET = 'ascii';

export default defineConfig({
  plugins: (isVITEST ? [
    ...createVitestPlugins(),
    handlebarsPlugin as any
  ] : [
    process.env.TWEB_PREVIEW ? undefined : devChecks(rootDir),
    settingsSearchPlugin(),
    watchTransformCache(),
    hotReloadPlugin(),
    solidPlugin(),
    widgetSandboxPlugin(rootDir),
    handlebarsPlugin as any,
    inlineScriptsPlugin(rootDir),
    compileHintsPlugin(),
    bootChunkPlugin(),
    pdfjsLicensesPlugin(),
    USE_SELF_SIGNED_CERTS ? basicSsl(BASIC_SSL_CONFIG) : undefined,
    // the treemap (stats.html) adds build time and a ~1.3MB file the dep scan would glob: only with ANALYZE=1
    process.env.ANALYZE ? import('rollup-plugin-visualizer').then(({visualizer}) => visualizer({
      gzipSize: true,
      template: 'treemap'
    })) : undefined
  ]).filter(Boolean),
  test: {
    ...sharedProjectTest,
    exclude: BASE_TEST_EXCLUDE,
    projects: buildTestProjects(),
    environment: 'node',
    // otherwise, solid would be loaded twice:
    pool: 'forks',
    maxWorkers: vitestWorkers(),
    // Omit custom sequencer when CLI asks for file shuffling so Vitest installs RandomSequencer and seeds it.
    ...(cliShufflesFiles() ? {} : {sequence: {sequencer: ProjectBlockSequencer as any}}),
    experimental: {
      fsModuleCache: true,
      fsModuleCachePath: 'tmp/vitest-cache'
    }
  },
  server: serverOptions,
  base: '',
  // Pin the dep scan to the real entry: auto-globbed *.html files (stats.html, public/*.html) with a parse error abort it and disable pre-bundling.
  optimizeDeps: {
    // Worker entries are scanned too: a dep reached only through a worker is otherwise first seen when it is constructed, vite re-optimizes,
    // and the worker's in-flight import of the old `?v=` hash gets a 504 (a page reloads, a worker just fails to load).
    // The widget sandbox's are named otherwise: its engine worker's parse5, first seen as the first widget started, reloaded the page.
    entries: ['index.html', 'src/**/*.worker.{ts,js}', 'src/vendor/widget-sandbox/src/host/{engine-worker,snapshot-worker,worker}.ts'],
    // the widget sandbox's worker imports its QuickJS build's wasm with `?url`, which pre-bundling would break
    exclude: ['@telegram/widget-sandbox-quickjs']
  },
  build: {
    target: 'es2020',
    // The oldest browsers the app works in, the ones index.html's gate tests for and names: raise them together. For older ones (and with none given: `es2020` says nothing
    // about browsers) lightningcss lowers logical properties, corner radii up to Chrome 88 / Safari 14, into `:lang()` rules after their block with a higher specificity.
    // In a built bundle only, those beat rules they lose to as written, and go by the language where the app's direction is `documentElement.dir`.
    // `:dir()` is still lowered that way (Chrome 120): keep it out of the stylesheets.
    cssTarget: ['chrome117', 'edge117', 'firefox128', 'safari17.4'],
    sourcemap: true,
    // Vite's preload helper adds a <link rel=modulepreload> for every chunk of a lazy import; the signed-in app's ~450 were a ~190 ms long task before the chat list.
    // A long list keeps only its stylesheets (the helper waits for them so nothing shows unstyled): the browser finds the chunks itself at no measurable cost.
    modulePreload: {
      resolveDependencies: (_filename, deps, {hostType}) => {
        return hostType === 'js' && deps.length > MODULE_PRELOAD_LIMIT ? deps.filter((dep) => dep.endsWith('.css')) : deps;
      }
    },
    assetsDir: '',
    copyPublicDir: false,
    emptyOutDir: true,
    minify: NO_MINIFY ? false : undefined,
    rolldownOptions: {
      output: {
        charset: SCRIPT_CHARSET,
        sourcemapIgnoreList: serverOptions.sourcemapIgnoreList
      }
    }
  },
  worker: {
    format: 'es',
    // a build makes the workers with these alone: the engine worker's QuickJS is this checkout's, and the workers import the sandbox bundle themselves
    plugins: () => [widgetSandboxQuickjsPlugin(rootDir), widgetSandboxBundlesPlugin(rootDir), workerCodeCachePlugin()],
    rolldownOptions: {output: {charset: SCRIPT_CHARSET}}
  },
  css: isVITEST ? {} : {
    devSourcemap: true,
    // Vite's default CSS Modules name hashes the whole stylesheet and its line numbers: every SCSS edit would rename all classes while imperative DOM kept the old names.
    modules: isDEV ? {
      generateScopedName: generateDevCssModuleScopedName
    } : undefined,
    postcss: {
      plugins: [
        autoprefixer({})
      ]
    }
  },
  resolve: {
    alias: resolveAliases
  }
});
