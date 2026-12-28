/*
 * A dev server just started runs Babel and Sass over the whole app again: ~16 of the ~22 s before its first signed-in
 * page. This keeps what they make of a source on disk, in one directory for all checkouts (a path inside the checkout is
 * stored as a mark), so a fresh worktree starts warm too. Vite's Full Bundle Mode only: served module by module,
 * vite:css-analysis also reads the class map vite:css leaves behind, which a reused result does not. And the sandbox
 * suites' static build, made anew after every edit: 20 s with it, 35-40 without.
 */
import {createHash} from 'crypto';
import {accessSync, constants, mkdirSync, promises, readdirSync, readFileSync, renameSync, statSync, writeFileSync, utimesSync} from 'fs';
import {join, resolve} from 'path';
import {version as viteVersion, type Plugin} from 'vite';
import {VITE_CONFIG_FILES} from './e2e-hash.mjs';
import {mainCheckout} from './preview-registry.mjs';
import {BUILD_SCOPED_REFERENCE, collectWatchFiles, CSS_CACHE_CHECKED, HTML_PROXY} from './watch-transform-cache.mjs';

type Result = {code: string, [key: string]: unknown};
type Entry = {result?: Result, css?: Result, deps?: [file: string, hash: string][], map?: string, /** the entries of its source maps */ maps?: string[]};
type Handler = (this: any, code: string, id: string, ...args: unknown[]) => Promise<Result | null | undefined>;

const DIR = join(mainCheckout, 'tmp/dev-transform-cache');
const CHECKOUT_MARK = '%CHECKOUT%';
// ~1000 entries (~90 MB) are one state of the app, as many again (~30 MB) that of its static build; every edit adds one
const MAX_ENTRIES = 8000;
const KEEP_ENTRIES = 5000;

export const CSS_MAP_PATH = '/_css-map/';
// what a build puts for a file of public/, known only to the process that made it
const PROCESS_SCOPED_REFERENCE = /__VITE_PUBLIC_ASSET__/;
const INLINE_CSS_MAP = /\/\*# sourceMappingURL=data:application\/json;base64,([\w+/=]+) \*\//;

const hash = (...parts: string[]) => {
  const sum = createHash('sha1');
  for(const part of parts) sum.update(part).update('\0');
  return sum.digest('hex');
};

const readIfAny = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch{
    return '';
  }
};

function openCache(dir: string, root: string) {
  // what a result depends on besides its source: the installed packages and how the config sets them up
  const version = hash(...[
    'node_modules/.pnpm/lock.yaml', 'package.json', 'scripts/dev-transform-cache.ts', ...VITE_CONFIG_FILES
  ].map((path) => readIfAny(resolve(root, path))));
  const pathOf = (key: string) => join(dir, key + '.json');

  const prune = () => {
    const names = readdirSync(dir);
    if(names.length <= MAX_ENTRIES) return;
    const byAge = names.map((name) => ({name, time: statSync(join(dir, name), {throwIfNoEntry: false})?.mtimeMs ?? 0}))
    .sort((a, b) => b.time - a.time);
    return Promise.all(byAge.slice(KEEP_ENTRIES).map(({name}) => promises.unlink(join(dir, name)).catch(() => {})));
  };
  prune();

  return {
    key: (kind: string, id: string, code: string) => hash(version, kind, id.replace(root, CHECKOUT_MARK), code),
    read(key: string): Entry | undefined {
      const text = readIfAny(pathOf(key));
      if(!text) return;
      const now = new Date();
      promises.utimes(pathOf(key), now, now).catch(() => {});
      return JSON.parse(text.split(CHECKOUT_MARK).join(root));
    },
    /** Keeps an entry another one refers to as long as that one is used. Returns whether it is there */
    touch(key: string) {
      try {
        const now = new Date();
        utimesSync(pathOf(key), now, now);
        return true;
      } catch{
        return false;
      }
    },
    write(key: string, entry: Entry) {
      const path = pathOf(key);
      // through a rename: servers of other checkouts read and write the same directory
      const own = `${path}.${process.pid}`;
      writeFileSync(own, JSON.stringify(entry).split(root).join(CHECKOUT_MARK));
      renameSync(own, path);
    }
  };
}

function isWritable(dir: string) {
  try {
    mkdirSync(dir, {recursive: true});
    accessSync(dir, constants.W_OK);
    return true;
  } catch{
    return false;
  }
}

export default function devTransformCache(command: 'serve' | 'build'): Plugin {
  const isBuild = command === 'build';
  let cache: ReturnType<typeof openCache> | undefined;

  return {
    name: 'dev-transform-cache',
    apply: command,
    configResolved(config) {
      if(!isBuild && !config.experimental.bundledDev) return;
      // a worktree in a sandbox may write to itself alone
      if(!isWritable(DIR)) return;
      const {key, read, write, touch} = cache = openCache(DIR, config.root);
      const keyOf = (kind: string, id: string, code: string) => key(`${command} ${config.isProduction} ${kind}`, id, code);
      const wrap = (name: string, make: (handler: Handler) => Handler) => {
        const plugin = config.plugins.find((plugin) => plugin.name === name) as any;
        const hook = plugin.transform;
        plugin.transform = typeof hook === 'function' ? make(hook) : {...hook, handler: make(hook.handler)};
      };

      wrap('solid', (handler) => async function(code, id, ...args) {
        if(!/\.[jt]sx$/.test(id)) return handler.call(this, code, id, ...args);
        const key = keyOf('solid', id, code);
        const known = read(key);
        if(known) return known.result;
        const result = await handler.call(this, code, id, ...args);
        if(result) write(key, {result});
        return result;
      });

      if(!CSS_CACHE_CHECKED.test(viteVersion)) return;

      // vite:css hands a CSS module's class map to vite:css-post past the result, so the two are kept and reused as one
      const compiled = new Map<string, {key: string, css: Result, deps: string[], since?: number, known?: Entry}>();
      // an asset it hands over is not there without the compilation
      const emits = new Set<string>();
      const noting = (context: any, id: string, deps = new Set<string>()) => collectWatchFiles(context, deps, () => emits.add(id));
      const fileHash = (file: string) => hash(readIfAny(file));
      const isSavedSince = (file: string, time: number) => (statSync(file, {throwIfNoEntry: false})?.mtimeMs ?? 0) >= time;

      wrap('vite:css', (handler) => async function(code, id, ...args) {
        // vite:css-post hands an inline style of the page to the HTML plugin itself
        if(HTML_PROXY.test(id)) return handler.call(this, code, id, ...args);
        const key = keyOf('css', id, code);
        const known = read(key);
        if(known?.css && known.deps?.every(([file, hash]) => fileHash(file) === hash) && (known.maps ?? []).every(touch)) {
          known.deps.forEach(([file]) => this.addWatchFile(file));
          compiled.set(id, {key, css: known.css, deps: [], known});
          return known.css;
        }

        const deps = new Set<string>(), since = Date.now();
        emits.delete(id);
        const css = await handler.call(noting(this, id, deps), code, id, ...args);
        if(css) compiled.set(id, {key, css, deps: [...deps], since});
        return css;
      });

      wrap('vite:css-post', (handler) => async function(code, id, ...args) {
        const made = compiled.get(id);
        compiled.delete(id);
        if(made?.known) {
          // where a build collects the CSS its chunks get
          if(isBuild) await handler.call(this, code, id, ...args);
          return made.known.result;
        }

        const result = await handler.call(noting(this, id), code, id, ...args);
        // of a stylesheet that is no CSS module a build makes an empty module
        if(!made || typeof(result?.code) !== 'string' || emits.has(id)) return result;
        if([code, result.code].some((text) => BUILD_SCOPED_REFERENCE.test(text) || PROCESS_SCOPED_REFERENCE.test(text))) return result;

        // A stylesheet's map is inline and twice its size, in what every page loads: it is served on its own instead.
        const maps: string[] = [];
        const out = {...result, code: result.code.replace(INLINE_CSS_MAP, (_, base64: string) => {
          const map = Buffer.from(base64, 'base64').toString();
          const key = hash('css-map', map);
          write(key, {map});
          maps.push(key);
          return `/*# sourceMappingURL=${CSS_MAP_PATH}${key} */`;
        })};
        // one saved meanwhile may have been compiled as it was before
        if(!made.deps.some((file) => isSavedSince(file, made.since!))) {
          write(made.key, {css: made.css, result: out, maps, deps: made.deps.map((file) => [file, fileHash(file)])});
        }
        return out;
      });
    },
    configureServer(server) {
      server.middlewares.use(CSS_MAP_PATH, (req, res, next) => {
        const key = (req.url || '').slice(1);
        const map = /^[\da-f]{40}$/.test(key) ? cache?.read(key)?.map : undefined;
        if(!map) return next();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.end(map);
      });
    }
  };
}
