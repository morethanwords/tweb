/// <reference types="vite/client" />
// The seed file is per preview (PREVIEW_SEED): two previews must never share an auth key, or using both logs both out. start-preview.sh mints each.

import {loadEnv, mergeConfig} from 'vite';
import {closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync} from 'fs';
import {createHash} from 'crypto';
import {basename, dirname, join, normalize, resolve} from 'path';
import {execFileSync, spawn, ChildProcess} from 'child_process';
import {connect} from 'net';
import express from 'express';
import baseConfig from './vite.config';
import getAuthKeyFingerprint, {BASE_DC_ID} from './src/lib/accounts/authKeyFingerprint';
import bundledDevPlugin from './scripts/bundled-dev';
import devTransformCache from './scripts/dev-transform-cache';
import {HASHED_ASSET, markBuildInUse, processAlive, publishBuild, pruneBuilds} from './scripts/preview-dist';

const seedPath = process.env.PREVIEW_SEED ?
  resolve(process.env.PREVIEW_SEED) :
  resolve(__dirname, 'tmp/seed-preview.json');
const seed = JSON.parse(readFileSync(seedPath, 'utf8'));
const seed2 = process.env.PREVIEW_SEED_2 ?
  JSON.parse(readFileSync(resolve(process.env.PREVIEW_SEED_2), 'utf8')) :
  undefined;

// Per-seed cache dir so simultaneous previews don't clobber each other; kept inside this worktree, since node_modules can be a symlink to the main checkout.
const cacheKey = basename(seedPath).replace(/\.json$/, '');

const staticDir = process.env.TWEB_PREVIEW_STATIC_DIR ||
  resolve(__dirname, 'tmp/preview-dist', cacheKey);

const mainCheckout = (() => {
  try {
    const commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {cwd: __dirname, encoding: 'utf8'});
    return dirname(resolve(__dirname, commonDir.trim()));
  } catch{
    return __dirname;
  }
})();

// A remote request with no ?static= gets the built bundle, or with TWEB_PREVIEW_REMOTE=dev (environment or .env.local) the dev server with HMR.
// A worktree's .env.local starts empty, so it defers to the main checkout's: the knob is about the machine.
const remoteGetsDev = (process.env.TWEB_PREVIEW_REMOTE ??
  loadEnv('development', __dirname, 'TWEB_PREVIEW_').TWEB_PREVIEW_REMOTE ??
  loadEnv('development', mainCheckout, 'TWEB_PREVIEW_').TWEB_PREVIEW_REMOTE) === 'dev';

// Hashed names can be pinned forever; the service worker never (a new build must take over), nor the entry document; public/assets (38 MB of unhashed fonts/emoji/tgs) revalidates into a 304.
function cacheControlFor(path: string) {
  if(HASHED_ASSET.test(path) && !basename(path).startsWith('sw-')) {
    return 'public, max-age=31536000, immutable';
  }

  return path === '/' || path.endsWith('.html') ? 'no-store' : 'no-cache';
}

function readIfComplete(path: string) {
  try {
    const html = readFileSync(path, 'utf8');
    return html.includes('</html>') ? html : undefined;
  } catch{
    return undefined;
  }
}

const BUILDING = '<!doctype html><meta http-equiv="refresh" content="3">' +
  '<title>building…</title><body style="font:16px/1.5 system-ui;padding:2rem">' +
  'Building this preview\'s bundle (~20 s). The page reloads itself.</body>';

// The built index.html in one read: serving it anew (a stat, then a read) could mix one build's length with the next one's bytes.
// Whole, not just present: a bundle written before builds were moved in whole (publishBuild) may be truncated, a blank page with no way out; the closing tag means the write finished.
function sendIndexHtml(res: any, dir: string, forceBuilding = false) {
  const html = forceBuilding ? undefined : readIfComplete(join(dir, 'index.html'));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if(!html) {
    res.statusCode = 503;
    return res.end(BUILDING);
  }

  res.end(html);
}

// A rebuild touching the entry cascades new hashes through every chunk (~40 MB per edit), and rebuilds keep their predecessors: each page load sweeps out what only superseded
// builds hold (pruneBuilds), once the superseding build has been out for the grace window (a page mid-load, or a phone that opened one minutes ago, still finds its chunks)
// and no open page has lately said it runs a build it belongs to (buildWaitMiddleware; ?autoreload=0 keeps a tab on one while it is open).
let prunedAt = 0;
function pruneSupersededBuilds() {
  if(Date.now() - prunedAt < 60 * 1000) return;
  prunedAt = Date.now();

  try {
    pruneBuilds(staticDir);
  } catch(e) {
    console.warn('[preview] could not prune old builds', e);
  }
}

// The client keeps an account's state under the fingerprint of its key on the base DC (AccountController.fillFingerprint, the state's CHANGED_AUTH step) and takes any other
// fingerprint for a new authorization: seeded with the key of the account's own DC, a preview dropped its whole state on every start.
const getStateFingerprint = (s: typeof seed): string | undefined => {
  const authKey: string = s.authKeys[BASE_DC_ID]?.key;
  return authKey && getAuthKeyFingerprint(authKey);
};

// Mirrors seedLocalStorage() from src/tests/api/harness.ts for the browser: every value JSON.stringify'd, as LocalStorageController writes it.
const seedScript = `(function(){
  try {
    var s = ${JSON.stringify(seed)};
    var dc = s.dcId;
    var fingerprint = s.authKeys[dc].key.slice(0, 8);
    var stateFingerprint = ${JSON.stringify(getStateFingerprint(seed))};
    // the test-DC session is kept under keys of its own (LocalStorage's prefix in Modes.test)
    var p = s.isTest ? 't_' : '';
    var localStorage = {
      getItem: function(key) { return window.localStorage.getItem(p + key); },
      setItem: function(key, value) { window.localStorage.setItem(p + key, value); }
    };
    var stored = localStorage.getItem('account1');
    if(stored) {
      // a tab this script seeded before took its fingerprint from the account's DC (see BASE_DC_ID)
      var storedAccount = JSON.parse(stored);
      if(stateFingerprint && fingerprint !== stateFingerprint && storedAccount.auth_key_fingerprint === fingerprint) {
        storedAccount.auth_key_fingerprint = stateFingerprint;
        localStorage.setItem('account1', JSON.stringify(storedAccount));
        if(localStorage.getItem('auth_key_fingerprint') === JSON.stringify(fingerprint)) {
          localStorage.setItem('auth_key_fingerprint', JSON.stringify(stateFingerprint));
        }
        console.log('[preview-auth] account1 fingerprint moved to the base DC key');
      }
      console.log('[preview-auth] account1 already present — keeping existing session');
      return;
    }
    // Seed each minted authorization only ONCE per preview tab. A tweb logout
    // clears localStorage; re-seeding the same keys would just get logged out
    // again — an endless reload loop. The marker lives in window.sessionStorage
    // (NOT localStorage) so a tweb logout cannot wipe it; it still resets when
    // the tab is closed. The fingerprint means a fresh --remint (new keys)
    // re-seeds, but a logout within the same tab does not.
    if(window.sessionStorage.getItem('preview_auth_seeded') === fingerprint) {
      console.log('[preview-auth] session was cleared (logged out?) — not re-seeding the same authorization');
      return;
    }
    window.sessionStorage.setItem('preview_auth_seeded', fingerprint);
    var account = {userId: s.userId, dcId: dc};
    Object.keys(s.authKeys).forEach(function(id){
      var e = s.authKeys[id];
      account['dc' + id + '_auth_key'] = e.key;
      account['dc' + id + '_server_salt'] = e.salt;
      localStorage.setItem('dc' + id + '_auth_key', JSON.stringify(e.key));
      localStorage.setItem('dc' + id + '_server_salt', JSON.stringify(e.salt));
    });
    if(stateFingerprint) {
      account.auth_key_fingerprint = stateFingerprint;
      localStorage.setItem('auth_key_fingerprint', JSON.stringify(stateFingerprint));
    }
    localStorage.setItem('account1', JSON.stringify(account));
    localStorage.setItem('dc', JSON.stringify(dc));
    localStorage.setItem('user_auth', JSON.stringify({date: Math.floor(Date.now() / 1000), id: s.userId, dcID: dc}));
    localStorage.setItem('server_time_offset', JSON.stringify(s.timeOffset || 0));
    console.log('[preview-auth] seeded session for user', s.userId, 'on', s.isTest ? 'test dc' : 'dc', dc);
  } catch(e) {
    console.error('[preview-auth] seed failed', e);
  }
})();` + (seed2 ? `
(function(){
  try {
    var s = ${JSON.stringify(seed2)};
    var dc = s.dcId;
    var fingerprint = s.authKeys[dc].key.slice(0, 8);
    var p = s.isTest ? 't_' : '';
    if(window.localStorage.getItem(p + 'account2')) return;
    // once per tab, as for account1 above
    if(window.sessionStorage.getItem('preview_auth_seeded_2') === fingerprint) return;
    window.sessionStorage.setItem('preview_auth_seeded_2', fingerprint);
    var account = {userId: s.userId, dcId: dc, auth_key_fingerprint: ${JSON.stringify(getStateFingerprint(seed2))}};
    Object.keys(s.authKeys).forEach(function(id){
      account['dc' + id + '_auth_key'] = s.authKeys[id].key;
      account['dc' + id + '_server_salt'] = s.authKeys[id].salt;
    });
    window.localStorage.setItem(p + 'account2', JSON.stringify(account));
    window.localStorage.setItem(p + 'number_of_accounts', JSON.stringify(2));
    console.log('[preview-auth] seeded the second account, user', s.userId);
  } catch(e) {
    console.error('[preview-auth] second seed failed', e);
  }
})();` : '');

// Module scope, not per-plugin-instance: Vite re-instantiates plugins on a config edit, and a per-instance builder would leave the old watcher running
// next to the new one (two builds into one dir) and add an exit handler per restart.
let builder: ChildProcess | undefined;
let builderIdleTimer: ReturnType<typeof setInterval> | undefined;
let builderLastUsed = 0;
let builderStoppedAt = 0;
let ensureRemoteBuilder: (() => void) | undefined;
let exitHandlersAttached = false;
const parsedBuilderIdleMs = Number(process.env.TWEB_PREVIEW_BUILDER_IDLE_MS);
const BUILDER_IDLE_MS = process.env.TWEB_PREVIEW_BUILDER_IDLE_MS === '0' ?
  0 :
  (process.env.TWEB_PREVIEW_BUILDER_IDLE_MS && Number.isFinite(parsedBuilderIdleMs) && parsedBuilderIdleMs > 0 ?
    parsedBuilderIdleMs :
    30 * 60 * 1000);
const touchRemoteActivity = () => {
  builderLastUsed = Date.now();
};
const clearBuilderState = () => {
  if(builderIdleTimer) {
    clearInterval(builderIdleTimer);
    builderIdleTimer = undefined;
  }
  const child = builder;
  builder = undefined;
  return child;
};
const stopBuilder = () => {
  clearBuilderState()?.kill();
};

// A watched bundle (start-preview.sh --watch, for remote requests) reloads itself once a newer build lands. A build is named by what it holds (a hash of its file names
// and index.html: a rebuild that changed nothing changes no name) and stamped with when it was made, in its index.html and, after every file is on disk, in preview-build.json.
// The page long-polls /_preview-build (answered when a newer build exists, or after 25 s), so no websocket is lost when a phone puts the tab away; a hidden tab asks nothing
// and catches up with one reload when shown. Neither path has an extension: the app's service worker caches every *.json, under each query separately.
// ?autoreload=0 turns the reload off for the tab (a call, a draft); such a tab keeps asking, hidden too, only to say its build is in use, so its chunks stay on disk (pruneSupersededBuilds).
const BUILD_FILE = 'preview-build.json';
const BUILD_PATH = '/_preview-build';
const BUILD_WAIT_MS = 25 * 1000;

type PreviewBuild = {id: string, time: number};

const autoReloadScript = (build: PreviewBuild) => `(() => {
  let keep = false;
  try {
    const asked = new URLSearchParams(location.search).get('autoreload');
    if(asked !== null) sessionStorage.setItem('preview-autoreload', asked);
    keep = sessionStorage.getItem('preview-autoreload') === '0';
  } catch{}

  const id = ${JSON.stringify(build.id)};
  let time = ${build.time};
  const shown = () => new Promise((resolve) => {
    if(!document.hidden) return resolve();
    document.addEventListener('visibilitychange', () => shown().then(resolve), {once: true});
  });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  (async() => {
    for(;;) {
      if(!keep) await shown();
      try {
        const response = await fetch('${BUILD_PATH}?id=' + id + '&time=' + time + (keep ? '&keep=1' : ''), {cache: 'no-store'});
        if(!response.ok) throw new Error('HTTP ' + response.status);
        const build = await response.json();
        // the same build published again (a rebuild that changed nothing): say that one from now on
        if(build && build.id === id && build.time > time) time = build.time;
        else if(build && build.id !== id && build.time > time) {
          if(keep) {
            // a newer build is out, so the server answers at once: say it again in a while
            await sleep(${BUILD_WAIT_MS});
            continue;
          }

          await shown();
          location.reload();
          return;
        }
      } catch(err) {
        console.warn('[preview] could not ask for the next build:', err);
        await sleep(10 * 1000);
      }
    }
  })();
})();`;

function readBuild(dir: string): PreviewBuild | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, BUILD_FILE), 'utf8'));
  } catch{
    return undefined;
  }
}

function buildWaitMiddleware(dir: string) {
  return (req: any, res: any, next: any) => {
    const [path, search] = (req.url || '').split('?');
    if(path !== BUILD_PATH) return next();

    const params = new URLSearchParams(search || '');
    const id = params.get('id');
    const time = Number(params.get('time')) || 0;
    const started = Date.now();
    // the page is open and runs that build — one that was published: keep its
    // files (pruneSupersededBuilds) and wake/keep the remote builder alive
    const seen = () => {
      ensureRemoteBuilder?.();
      if(time) markBuildInUse(dir, time, params.get('keep') === '1');
    };
    seen();
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const build = readBuild(dir);
      if(!(build && build.id !== id && build.time > time) && Date.now() - started < BUILD_WAIT_MS) {
        timer = setTimeout(check, 500);
        return;
      }

      seen();
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(build || null));
    };

    // the response's close, not the request's: a request closes once its (empty) body is read
    res.on('close', () => clearTimeout(timer));
    check();
  };
}

// The watched bundle is served from the dir it is rebuilt into, and rolldown writes every file in place, unchanged ones too: a page loading then got an empty or cut chunk.
// So it builds into a staging dir (emptied before each build; inside the served one, since a rename does not cross a disk; nothing serves a dot path) and is moved in whole (publishBuild).
function previewWatchedBundlePlugin() {
  let publishDir: string;
  let stagingDir: string;
  let build: PreviewBuild;

  return {
    name: 'preview-watched-bundle',
    config(config: any, env: any) {
      if(env.command !== 'build' || !config.build?.watch) return;
      publishDir = resolve(config.root || '', config.build.outDir || 'dist');
      const outDir = join(publishDir, '.staging');
      // emptied here, not left to the base config: whatever stays there is published
      return {build: {outDir, emptyOutDir: true}};
    },
    configResolved(config: any) {
      stagingDir = resolve(config.root, config.build.outDir);
    },
    generateBundle: {
      // after vite:build-html has put index.html into the bundle
      order: 'post' as const,
      handler(_options: any, bundle: Record<string, any>) {
        const html = bundle['index.html'];
        if(!publishDir || html?.type !== 'asset') return;

        const names = Object.keys(bundle).filter((name) => !name.endsWith('.html')).sort();
        const id = createHash('sha1').update(names.join('\n')).update(String(html.source)).digest('hex').slice(0, 12);
        build = {id, time: Date.now()};
        html.source = String(html.source).replace('</head>', `<script>${autoReloadScript(build)}</script></head>`);
      }
    },
    // after every file is written: moved in, and then the build announced, so a
    // page reloading on it finds all of it; through a rename, so a reader never
    // sees half of it
    writeBundle() {
      if(!publishDir) return;
      publishBuild(stagingDir, publishDir, build?.time ?? Date.now());
      if(!build) return;
      const path = join(publishDir, BUILD_FILE);
      writeFileSync(path + '.tmp', JSON.stringify(build));
      // of the build's time, as its files: an mtime of its own would read as a
      // build of its own to pruneBuilds
      utimesSync(path + '.tmp', new Date(build.time), new Date(build.time));
      renameSync(path + '.tmp', path);
    },
    configureServer(server: any) {
      // the bundle the dev server builds for remote requests (staticForRemotePlugin)
      if(process.env.TWEB_PREVIEW_STATIC_DIR) server.middlewares.use(buildWaitMiddleware(staticDir));
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(buildWaitMiddleware(staticDir));
    }
  };
}

// The dev server gives HMR on localhost, but a request from elsewhere (through whatever proxy fronts this preview) is answered from a built bundle: unbundled dev modules are
// 2047 requests for an authorized boot (99 built), and the HMR websocket does not survive a mobile browser backgrounding the tab: Vite's client then reloads the page under
// whatever was being tested. ?static=1 forces the bundle from localhost, ?static=0 the dev server for a remote request; TWEB_PREVIEW_REMOTE=dev makes that the default.
function staticForRemotePlugin() {
  const enabled = !!process.env.TWEB_PREVIEW_STATIC_DIR;

  // Lazy: a desktop-only session never pays for a build it will not look at. Once started, the watcher keeps the bundle in step with edits
  // and stops itself after BUILDER_IDLE_MS without remote traffic so forgotten previews do not hold gigabytes of swap for days.
  const startBuilder = () => {
    touchRemoteActivity();
    if(builder) return;
    mkdirSync(dirname(staticDir), {recursive: true});
    const log = openSync(staticDir + '.build.log', 'a');
    const viteBin = resolve(__dirname, 'node_modules/vite/bin/vite.js');
    const runWithParent = resolve(__dirname, 'scripts/run-with-parent.mjs');
    const buildArgs = ['build', '--config', 'vite.preview.config.ts', '--outDir', staticDir, '--watch'];
    const useDirectVite = existsSync(viteBin) && existsSync(runWithParent);
    const child = spawn(
      useDirectVite ? process.execPath : 'pnpm',
      useDirectVite ?
        [runWithParent, viteBin, ...buildArgs] :
        ['--config.verify-deps-before-run=false', 'exec', 'vite', ...buildArgs],
      {
        cwd: __dirname,
        // NODE_ENV: the dev server sets development, and a build inheriting that ships Solid's dev runtime and starts vite.config.ts's own lang and SCSS-types watchers.
        // The rolldown limits are the dev server's (start-preview.sh), which lives on: a build is minified on as many threads as there are.
        env: {
          ...process.env,
          NODE_ENV: 'production',
          TWEB_PARENT_PID: String(process.pid),
          ROLLDOWN_WORKER_THREADS: undefined,
          RAYON_NUM_THREADS: undefined
        },
        stdio: ['ignore', log, log]
      }
    );
    closeSync(log);
    builder = child;
    child.on('exit', () => {
      if(builder === child) clearBuilderState();
    });
    if(BUILDER_IDLE_MS > 0 && !builderIdleTimer) {
      builderIdleTimer = setInterval(() => {
        if(builder && Date.now() - builderLastUsed >= BUILDER_IDLE_MS) {
          console.log(`[preview] remote bundle idle for ${Math.round(BUILDER_IDLE_MS / 60000)}m, stopping builder`);
          builderStoppedAt = Date.now();
          stopBuilder();
        }
      }, 60 * 1000);
      builderIdleTimer.unref();
    }
  };

  return {
    name: 'preview-static-for-remote',
    apply: 'serve' as const,
    configureServer(server: any) {
      if(!enabled) return;
      ensureRemoteBuilder = startBuilder;

      const serve = express.static(staticDir, {
        index: false,
        setHeaders: (res: any, path: string) => res.setHeader('Cache-Control', cacheControlFor(path))
      });

      server.httpServer?.once('close', stopBuilder);
      if(!exitHandlersAttached) {
        exitHandlersAttached = true;
        process.once('exit', stopBuilder);
        process.once('SIGTERM', stopBuilder);
      }

      server.middlewares.use((req: any, res: any, next: any) => {
        const [path, search] = (req.url || '/').split('?');
        const forced = new URLSearchParams(search || '').get('static');
        // The proxy in front of this preview rewrites Host to exactly `localhost`; a browser on this machine always sends the port, so a bare `localhost` means the request
        // came from outside. A proxy pointed at a Host with a port simply stops matching: the app keeps working, ?static=1 still reaches the bundle.
        const viaProxy = req.headers.host === 'localhost';

        if(path === '/' || path === '/index.html') {
          if(forced !== '1' && (forced === '0' || !viaProxy || remoteGetsDev)) return next();
          startBuilder();
          pruneSupersededBuilds();
          const staleAfterIdle = builderStoppedAt > 0 && (readBuild(staticDir)?.time ?? 0) <= builderStoppedAt;
          if(!staleAfterIdle) builderStoppedAt = 0;
          return sendIndexHtml(res, staticDir, staleAfterIdle);
        }

        // Everything else: a file the build emitted wins when it exists. Hashed chunk names cannot collide with the dev server's /src/… or /@vite/… URLs.
        const rel = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '');
        if(rel === '/' || !existsSync(join(staticDir, rel))) return next();
        touchRemoteActivity();
        return serve(req, res, next);
      });
    }
  };
}

// Every preview start-preview.sh starts is registered in tmp/previews/ of the MAIN checkout, shared by all worktrees, and named by its checkout's tmp/preview-label.
// scripts/preview-switcher.js shows the names in the tab title and a badge; /_previews lists them, /_previews/list as data (no extension: the app's service worker would cache a *.json for good).
const previewRegistry = join(mainCheckout, 'tmp/previews');
const switcherScript = resolve(__dirname, 'scripts/preview-switcher.js');

function readFirstLine(path: string) {
  try {
    return readFileSync(path, 'utf8').split('\n')[0].trim();
  } catch{
    return '';
  }
}

function readKeyValues(path: string) {
  const values: Record<string, string> = {};
  for(const line of readFileSync(path, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if(i > 0) values[line.slice(0, i)] = line.slice(i + 1);
  }
  return values;
}

function branchOf(repo: string) {
  try {
    let gitDir = join(repo, '.git');
    // a worktree's .git is a file that points at its git dir
    if(statSync(gitDir).isFile()) {
      gitDir = resolve(repo, readFileSync(gitDir, 'utf8').replace(/^gitdir:/, '').trim());
    }
    const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
    return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : head.slice(0, 9);
  } catch{
    return '';
  }
}

function portAnswers(port: number) {
  return new Promise<boolean>((settle) => {
    const socket = connect({host: '127.0.0.1', port});
    const done = (answers: boolean) => {
      socket.destroy();
      settle(answers);
    };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function listPreviews() {
  let ports: string[];
  try {
    ports = readdirSync(previewRegistry).filter((name) => /^\d+$/.test(name));
  } catch{
    return [];
  }

  const previews = ports.sort((a, b) => +a - +b).map((port) => {
    try {
      const meta = readKeyValues(join(previewRegistry, port, 'meta'));
      // start-preview.sh forgets a dead preview only on its next run; a --share one is reached at an
      // address of its own, not this one's with the port swapped
      if(!processAlive(+meta.PID) || meta.MODE === 'share') return;
      return {
        port: +port,
        label: readFirstLine(join(meta.REPO, 'tmp/preview-label')),
        checkout: meta.REPO === mainCheckout ? '' : basename(meta.REPO),
        branch: branchOf(meta.REPO),
        // one checkout can run a preview per mode (--watch, --bundled, …) under the same label
        mode: meta.MODE
      };
    } catch{
      // an entry start-preview.sh is still writing, or has just removed
    }
  }).filter((preview): preview is NonNullable<typeof preview> => Boolean(preview));

  const up = await Promise.all(previews.map((preview) => portAnswers(preview.port)));
  return previews.map((preview, i) => ({...preview, up: up[i]}));
}

function previewSwitcherPlugin() {
  const middleware = (req: any, res: any, next: any) => {
    const path = (req.url || '').split('?')[0];
    if(path === '/_previews/list') {
      listPreviews().then((previews) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        // the port the request came in on is the preview that answers it
        res.end(JSON.stringify({current: req.socket.localPort, previews}));
      }, next);
      return;
    }

    if(path === '/_previews') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end('<!doctype html><html lang="en"><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Previews</title>' +
        `<body style="margin:0;font-family:system-ui,-apple-system,sans-serif"><script>${readFileSync(switcherScript, 'utf8')}</script></body></html>`);
      return;
    }

    next();
  };

  let lastActivityTouch = 0;
  const recordPreviewActivity = (server: any) => {
    return (_req: any, _res: any, next: any) => {
      const now = Date.now();
      if(now - lastActivityTouch >= 60 * 1000) {
        lastActivityTouch = now;
        const port = server.httpServer?.address()?.port ?? server.config?.server?.port ?? server.config?.preview?.port;
        if(port) {
          const entry = join(previewRegistry, String(port));
          if(existsSync(entry)) {
            try {
              writeFileSync(join(entry, 'last-used'), String(Math.floor(now / 1000)) + '\n');
            } catch{}
          }
        }
      }
      next();
    };
  };

  return {
    name: 'preview-switcher',
    configureServer(server: any) {
      server.middlewares.use(recordPreviewActivity(server));
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(recordPreviewActivity(server));
      server.middlewares.use(middleware);
    },
    transformIndexHtml(html: string) {
      return {
        html,
        tags: [{tag: 'script', injectTo: 'body', children: readFileSync(switcherScript, 'utf8')}]
      };
    }
  };
}

export default mergeConfig(baseConfig as any, {
  cacheDir: resolve(__dirname, 'tmp/vite-preview-cache', cacheKey),
  // Expose the preview flag to the bundle: src/config/debug.ts reads IS_PREVIEW to switch off boot-blocking behaviour a non-painting tab can't satisfy (the rAF-gated fade-in,
  // the cross-tab dynamic import wait; src/helpers/dom/previewRaf.ts). VITE_TEST_DC comes from the seed: an account on the test DCs boots in test mode in the page and its workers without ?test=1.
  define: {
    'import.meta.env.VITE_PREVIEW': JSON.stringify(true),
    'import.meta.env.VITE_NO_WORKER': JSON.stringify(process.env.TWEB_NO_WORKER === '1'),
    'import.meta.env.VITE_TEST_DC': JSON.stringify(!!seed.isTest)
  },
  plugins: [devTransformCache(join(mainCheckout, 'tmp/dev-transform-cache')), {
    // The watched bundle (--watch, and the one built for remote requests) is rebuilt on every edit, and source maps are half of each rebuild (~2 s of ~4).
    // TWEB_PREVIEW_SOURCEMAP=0 drops them, and with them the way to symbolicate that bundle's logs (src/scripts/symbolicate-logs.js).
    name: 'preview-watch-sourcemap',
    apply: 'build',
    config(config: any) {
      if(config.build?.watch && process.env.TWEB_PREVIEW_SOURCEMAP === '0') {
        return {build: {sourcemap: false}};
      }
    }
  }, previewSwitcherPlugin(), {
    // `vite preview` (--static) answers every asset with `Cache-Control: no-cache`: a phone reloading over the network would revalidate ~100 files one by one.
    name: 'preview-static-headers',
    configurePreviewServer(server: any) {
      const outDir = resolve(server.config.root, server.config.build.outDir);
      server.middlewares.use((req: any, res: any, next: any) => {
        const path = (req.url || '').split('?')[0];
        if(path === '/' || path.endsWith('.html')) pruneSupersededBuilds();
        // sirv would answer /index.html itself, with a stat and then a read
        if(path === '/' || path === '/index.html') return sendIndexHtml(res, outDir);
        res.setHeader('Cache-Control', cacheControlFor(path));
        next();
      });
    }
  }, staticForRemotePlugin(), previewWatchedBundlePlugin(), bundledDevPlugin(cacheControlFor), {
    name: 'preview-auth-seed',
    transformIndexHtml(html: string) {
      return {
        html,
        tags: [{tag: 'script', injectTo: 'head-prepend', children: seedScript}]
      };
    }
  }]
});
