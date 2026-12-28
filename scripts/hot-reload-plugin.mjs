/**
 * The dev server's side of hot updates (src/helpers/hotRegistry.ts, src/helpers/hotModule.ts): every app module it
 * serves goes through scripts/hot-module-transform.mjs. Runs last (`enforce: 'post'`); never in a build, nor under vitest.
 *
 * A page that cannot take an update sends `tweb:reload` and the server reloads every page it serves:
 * `import.meta.hot.invalidate()` would run the module's importers again and make new instances beside the live ones.
 * A module whose edit took out its last `import.meta.hot` mention still gets a hot context here: its being new is what
 * tells @helpers/hotModule to undo the previous evaluation's effects.
 */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {REFRESH, transformForHotWithMap} from './hot-module-transform.mjs';
import {acceptedByOthers, isWorkerEntry, PAGE_ENTRY, workerModules} from './worker-modules.mjs';

const LANG = {'.ts': 'ts', '.tsx': 'tsx', '.js': 'js', '.jsx': 'jsx'};

const isAppModule = (id) => !id.includes('?') && !id.includes('\0') && !id.includes('/node_modules/') &&
  /\/src\/.+\.[jt]sx?$/.test(id) && !id.endsWith('.d.ts') && !/\/src\/(vendor|tests)\//.test(id) &&
  !/\/src\/helpers\/hot(Module|Registry|Refresh)\.ts$/.test(id);

function transformCache(root) {
  const dir = path.join(root, 'tmp', 'hot-transform-cache');
  const scripts = path.dirname(fileURLToPath(import.meta.url));
  const version = createHash('sha1');
  for(const own of ['hot-module-transform.mjs', 'hot-reload-plugin.mjs', 'worker-modules.mjs']) version.update(fs.readFileSync(path.join(scripts, own)));
  const versionHash = version.digest('hex');
  try {
    if(fs.readdirSync(dir).length > 30000) fs.rmSync(dir, {recursive: true, force: true});
  } catch{}
  fs.mkdirSync(dir, {recursive: true});
  return (id, accepts, source, code, make) => {
    const key = createHash('sha1').update(versionHash).update('\0' + id + '\0' + accepts + '\0').update(source).update('\0').update(code).digest('hex');
    const file = path.join(dir, key);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) ?? undefined;
    } catch{}
    const out = make();
    fs.promises.writeFile(file, JSON.stringify(out ?? null)).catch(() => {});
    return out;
  };
}

export default function hotReloadPlugin() {
  const nameOf = (file) => path.relative(root, file).split(path.sep).join('/');
  const hadEffects = new Set();
  let cached;
  let root;
  // a module a worker loads as well must not name `import.meta.hot`, and an edit of it has the page reloaded with its workers
  let inWorkers;
  // as far as is known by now
  let known = new Set();
  // code that does not parse, or imports what is not there yet, leaves them as they were until any edit
  let isScanDue = false;
  const scanWorkers = () => inWorkers = workerModules(root).then((modules) => {
    isScanDue = false;
    return known = modules;
  }, () => {
    isScanDue = true;
    return known;
  });
  // what a module accepts by name is not to accept itself: the update would stop short of the one that handles it
  let byOthers;
  let restart;
  // laying a map over the code's own costs every module at first page load: the e2e servers skip it
  let maps = true;

  return [{
    name: 'tweb-hot-reload',
    apply: 'serve',
    // before vite-plugin-solid, which serves solid-refresh's runtime under this id
    enforce: 'pre',
    resolveId(id) {
      if(id === REFRESH) return path.join(root, 'src/helpers/hotRefresh.ts');
    }
  }, {
    name: 'tweb-hot-reload',
    apply: 'serve',
    enforce: 'post',
    api: {isInWorkers: (file) => known.has(nameOf(file))},
    configResolved(config) {
      root = config.root;
      cached = transformCache(root);
      scanWorkers();
      byOthers = acceptedByOthers(root);
      maps = config.server.hmr !== false;
    },
    // an edited worker may load modules by now that took their own updates until then
    async watchChange(file) {
      const {environment} = this, name = nameOf(file);
      if(environment?.name !== 'client') return;
      // what is accepted by name from now on, or no longer, is served as it was before
      if(byOthers.read(name)) {
        void restart?.();
        return;
      }

      const before = await inWorkers;
      if(!isScanDue && !before.has(name) && !isWorkerEntry(name)) return;
      for(const each of await scanWorkers()) {
        if(!before.has(each)) environment.moduleGraph?.getModulesByFile(path.join(root, each))?.forEach((module) => environment.moduleGraph.invalidateModule(module));
      }
    },
    async transform(code, id) {
      const file = id.split('?')[0];
      let out = code;
      if(/\/src\/.+\.[jt]sx?$/.test(file)) {
        if(/\bhot(Listen|Effect)\(/.test(code)) {
          hadEffects.add(file);
        } else if(hadEffects.has(file) && !code.includes('import.meta.hot')) {
          out += '\nimport.meta.hot;\n';
        }
      }

      if(isAppModule(id)) {
        try {
          const source = fs.readFileSync(id, 'utf8');
          const input = out;
          const name = nameOf(id);
          const accepts = name !== PAGE_ENTRY && !byOthers.has(name) && !(await inWorkers).has(name) && !isScanDue;
          const kept = cached(id, accepts, source, input, () => transformForHotWithMap(source, input, {
            lang: LANG[id.slice(id.lastIndexOf('.'))],
            id,
            url: name.startsWith('..') ? undefined : '/' + name,
            accepts
          }));
          if(kept) return maps ? kept : {code: kept.code, map: null};
        } catch(err) {
          this.warn(`left as it is, hot updates of it keep nothing: ${err.message}`);
        }
      }

      // appended after the code: its source map stays as it is (`map: null`)
      return out === code ? undefined : {code: out, map: null};
    },
    configureServer(server) {
      server.ws.on('tweb:reload', ({path, reason}) => {
        server.config.logger.info(`page reload ${path || ''} (${reason})`, {timestamp: true});
        server.ws.send({type: 'full-reload', path: '*'});
      });
      restart = () => server.restart();
    }
  }];
}
