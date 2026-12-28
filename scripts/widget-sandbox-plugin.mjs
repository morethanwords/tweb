import path from 'path';
import {createRequire} from 'module';
import {build} from 'esbuild';

// Loaded by Node (which strips its types), not with the config: its esbuild hooks import() modules while a bundle
// builds, and in a config evaluated by Vite's module runner (`--configLoader runner`) those would go through the
// runner, closed by then.
const {frameBuildOptions, rendererBuildOptions, sandboxBuildOptions} =
  createRequire(import.meta.url)('../src/vendor/widget-sandbox/scripts/sandbox-build.ts');

// Chromium: makes the document cross-origin isolated (SharedArrayBuffer for the `sab` transport's synchronous
// layout queries) without COOP/COEP, so third-party frames and popups keep working; cross-origin
// subresources without CORS load without credentials. Other engines ignore it.
export const ISOLATION_POLICY = 'isolate-and-credentialless';
const ISOLATE_QUERY = /[?&]isolate=1(&|$)/;

export function widgetIsolationMiddleware(req, res, next) {
  // Set before any later middleware can end the response (the preview's static index.html does).
  if(ISOLATE_QUERY.test(req.url || '')) res.setHeader('Document-Isolation-Policy', ISOLATION_POLICY);
  next();
}

/**
 * The popup suites' servers aim widget-sandbox's attack corpus, written for a canary on 127.0.0.1:9999, at their
 * checkout's canary (TWEB_WIDGET_CANARY, its port: playwright.popups.config.ts), so two checkouts' runs never share one.
 * In a CSS escape the address is `127.0.0.1\:9999`, its backslash doubled in the `?raw` module's string.
 */
const CANARY_PORT = process.env.TWEB_WIDGET_CANARY;
const ATTACK_FIXTURE = /[\\/]widgetSandbox[\\/]fixtures[\\/]attacks[\\/][^\\/?]+\.html\?raw\b/;
const CANARY_ADDRESS = /(127\.0\.0\.1(?:\\\\)?:)9999(?!\d)/g;

/**
 * The QuickJS build (`@telegram/widget-sandbox-quickjs`, a `link:` to src/vendor/widget-sandbox-quickjs) is taken from
 * this checkout's copy, wherever node_modules takes it from: a worktree whose node_modules is the main checkout's (a
 * symlink, as start-preview.sh allows) would get the main checkout's copy, and the dev server would refuse its files as
 * out of the worktree. Resolved as the resolver would (the package's exports, the environment's conditions), only from
 * here.
 */
const QUICKJS_PACKAGE = /^@telegram\/widget-sandbox-quickjs(?:[/?]|$)/;
const QUICKJS_DIR = '/src/vendor/widget-sandbox-quickjs/';
const QUICKJS_RESOLVING = Symbol('quickjs');

const quickjsIn = (rootDir, file) => {
  const normalized = file.replace(/\\/g, '/');
  const index = normalized.lastIndexOf(QUICKJS_DIR);
  return index === -1 ? file : rootDir.replace(/\\/g, '/') + normalized.slice(index);
};

export function widgetSandboxQuickjsPlugin(rootDir) {
  return {
    name: 'widget-sandbox-quickjs',
    enforce: 'pre',
    async resolveId(id, importer, options) {
      if(!QUICKJS_PACKAGE.test(id)) return;
      const resolved = await this.resolve(id, importer, {...options, skipSelf: true});
      return resolved && {...resolved, id: quickjsIn(rootDir, resolved.id)};
    }
  };
}

const VIRTUAL_BUNDLES = {
  'virtual:sandbox-bundle': sandboxBuildOptions,
  'virtual:renderer-bundle': rendererBuildOptions,
  'virtual:frame-bundle': frameBuildOptions
};
const BUNDLE_IDS = Object.keys(VIRTUAL_BUNDLES);

/** A plugin of its own: the workers import the shim themselves, and a build makes them with `worker.plugins` (vite.config.ts) */
export function widgetSandboxBundlesPlugin(rootDir) {
  const packageRoot = path.join(rootDir, 'src/vendor/widget-sandbox');
  const esbuildQuickjs = {
    name: 'widget-sandbox-quickjs',
    setup(build) {
      build.onResolve({filter: QUICKJS_PACKAGE}, async({path: id, kind, importer, resolveDir, pluginData}) => {
        if(pluginData === QUICKJS_RESOLVING) return;
        const resolved = await build.resolve(id, {kind, importer, resolveDir, pluginData: QUICKJS_RESOLVING});
        if(resolved.errors.length || resolved.namespace !== 'file') return;
        return {path: quickjsIn(rootDir, resolved.path), sideEffects: resolved.sideEffects, suffix: resolved.suffix};
      });
    }
  };

  return {
    name: 'widget-sandbox-bundles',
    resolveId(id) {
      if(BUNDLE_IDS.includes(id)) return '\0' + id;
    },

    async load(id) {
      if(!id.startsWith('\0')) return;
      const options = VIRTUAL_BUNDLES[id.slice(1)];
      if(!options) return;
      const buildOptions = options(packageRoot);
      const out = await build({...buildOptions, plugins: [...(buildOptions.plugins ?? []), esbuildQuickjs], metafile: true});
      const cwd = buildOptions.absWorkingDir ?? process.cwd();
      for(const input of Object.keys(out.metafile.inputs)) {
        if(!/^[\w-]+:/.test(input)) this.addWatchFile(path.resolve(cwd, input));
      }

      return `export default ${JSON.stringify(out.outputFiles[0].text)};`;
    }
  };
}

/** The parts of widget-sandbox's own Vite plugin that tweb needs, without its COEP headers (they would break third-party frames); `?isolate=1` gives a page `Document-Isolation-Policy` for the `sab` debug transport */
export default function widgetSandboxPlugin(rootDir) {
  const packageRoot = path.join(rootDir, 'src/vendor/widget-sandbox');
  // it runs in a worker and frames of its own, which an open widget keeps
  const isOfEngine = (file) => file.startsWith(packageRoot) && /\/src\/(sandbox|renderer|shared|host)\//.test(file);

  return [widgetSandboxQuickjsPlugin(rootDir), widgetSandboxBundlesPlugin(rootDir), {
    name: 'widget-sandbox',
    api: {isOfEngine},
    ...(CANARY_PORT && {
      transform: {
        filter: {id: ATTACK_FIXTURE},
        handler(code, id) {
          // a vector that spelt the port otherwise would aim past the canary and pass unseen
          if(code.match(/9999/g)?.length !== code.match(CANARY_ADDRESS)?.length) {
            throw new Error(`${id}: 9999 not as 127.0.0.1:9999, which the e2e servers aim at the canary's port`);
          }

          return {code: code.replace(CANARY_ADDRESS, `$1${CANARY_PORT}`), map: null};
        }
      }
    }),
    handleHotUpdate({file, server}) {
      if(!isOfEngine(file)) return;
      for(const id of BUNDLE_IDS) {
        const mod = server.moduleGraph.getModuleById('\0' + id);
        if(mod) server.moduleGraph.invalidateModule(mod);
      }
      server.ws.send({type: 'full-reload'});
    },
    configureServer(server) {
      server.middlewares.use(widgetIsolationMiddleware);
    }
  }];
}
