// Serves a content-hashed static build of the popup/a11y/focus E2E bundle so repeat runs start in ~0.1 s
// at ~50 MiB RAM instead of rebuilding a ~4.5 GiB in-memory bundledDev server on every Playwright run.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express from 'express';
import {computeE2eHash} from './e2e-hash.mjs';
import {acquireDirLock, processAlive} from './lock-utils.mjs';
import {widgetIsolationMiddleware} from './widget-sandbox-plugin.mjs';

const KEEP_RECENT_BUILDS = 2;
const LOCK_WAIT_MS = 180_000;
const acquireE2eLock = (lockPath, staleWithoutPidMs, waitMs) =>
  acquireDirLock(lockPath, {staleWithoutPidMs, waitMs, pollMs: 100, label: 'E2E lock'});

function dirInUse(dir) {
  let active = false;
  try {
    for(const name of fs.readdirSync(dir)) {
      if(!name.startsWith('.pid-')) continue;
      const pid = Number(name.slice(5));
      if(processAlive(pid)) {
        active = true;
      } else {
        try {
          fs.unlinkSync(path.join(dir, name));
        } catch{}
      }
    }
  } catch{}
  return active;
}

export function pruneOldBuilds(cacheRoot, keepHash) {
  let entries;
  try {
    entries = fs.readdirSync(cacheRoot, {withFileTypes: true});
  } catch{
    return;
  }

  const builds = [];
  for(const entry of entries) {
    if(!entry.isDirectory()) continue;
    const full = path.join(cacheRoot, entry.name);
    if(entry.name.startsWith('.staging-')) {
      const pid = Number(entry.name.split('-').pop());
      if(!processAlive(pid)) {
        try {
          fs.rmSync(full, {recursive: true, force: true});
        } catch{}
      }
      continue;
    }
    if(entry.name.startsWith('.')) continue;
    let mtime = 0;
    try {
      mtime = fs.statSync(path.join(full, '.ready')).mtimeMs;
    } catch{
      try {
        mtime = fs.statSync(full).mtimeMs;
      } catch{}
    }
    builds.push({name: entry.name, full, mtime});
  }

  builds.sort((a, b) => b.mtime - a.mtime);
  let extraKept = 0;
  for(const build of builds) {
    if(build.name === keepHash) continue;
    if(extraKept < KEEP_RECENT_BUILDS - 1 || dirInUse(build.full)) {
      extraKept++;
      continue;
    }
    try {
      fs.rmSync(build.full, {recursive: true, force: true});
    } catch{}
  }
}

async function main() {
  const args = process.argv.slice(2);
  let port = 0;
  let host = '127.0.0.1';
  let warmHash = '';
  for(let i = 0; i < args.length; ++i) {
    if(args[i] === '--port' && args[i + 1]) port = Number(args[++i]);
    else if(args[i] === '--host' && args[i + 1]) host = args[++i];
    else if(args[i] === '--warm-hash' && args[i + 1]) warmHash = args[++i];
  }
  if(!port) {
    process.stderr.write('usage: node scripts/e2e-static-server.mjs --port <port> [--host <host>] [--warm-hash <hash>]\n');
    process.exit(2);
  }

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const publicDir = path.join(rootDir, 'public');
  const cacheRoot = path.join(rootDir, 'tmp', 'e2e-dist');
  fs.mkdirSync(cacheRoot, {recursive: true});

  let activeBuildDir = '';
  let ephemeralBuildDir = '';
  let leaseFile = '';
  let buildChild = null;
  let releaseLock = null;

  const unlock = () => {
    if(!releaseLock) return;
    const fn = releaseLock;
    releaseLock = null;
    fn();
  };

  const app = express();
  app.use(widgetIsolationMiddleware);
  app.get('/__e2e/ready', (_req, res) => {
    res.statusCode = activeBuildDir ? 200 : 503;
    res.end();
  });
  app.use((req, res, next) => {
    if(!activeBuildDir) {
      res.statusCode = 503;
      res.end('E2E bundle building');
      return;
    }
    next();
  });

  let buildStatic = null;
  const publicStatic = express.static(publicDir, {maxAge: '1h'});
  app.use((req, res, next) => buildStatic(req, res, next));
  app.use(publicStatic);
  app.get('/', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(activeBuildDir, 'index.html'));
  });

  const server = http.createServer(app);
  const cleanup = () => {
    if(buildChild && buildChild.exitCode === null && buildChild.signalCode === null) {
      try {
        buildChild.kill('SIGTERM');
      } catch{}
    }
    unlock();
    if(leaseFile) {
      try {
        fs.unlinkSync(leaseFile);
      } catch{}
      leaseFile = '';
    }
    if(ephemeralBuildDir) {
      try {
        fs.rmSync(ephemeralBuildDir, {recursive: true, force: true});
      } catch{}
      ephemeralBuildDir = '';
    }
  };
  const shutdown = (exitCode) => {
    cleanup();
    server.close(() => process.exit(exitCode));
    setTimeout(() => process.exit(exitCode), 500).unref();
  };
  process.once('exit', cleanup);
  process.once('SIGTERM', () => shutdown(0));
  process.once('SIGINT', () => shutdown(0));

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  try {
    // vite.config.ts creates this file on first load; seed it first so run #1 and run #2 hash identically in fresh worktrees.
    const localLang = path.join(rootDir, 'src/langPackLocalVersion.ts');
    const exampleLang = path.join(rootDir, 'src/langPackLocalVersion.example.ts');
    if(!fs.existsSync(localLang) && fs.existsSync(exampleLang)) {
      fs.copyFileSync(exampleLang, localLang);
    }

    if(warmHash && !/^[0-9a-f]+$/.test(warmHash)) {
      throw new Error(`invalid --warm-hash: ${warmHash}`);
    }
    const canaryPort = process.env.TWEB_WIDGET_CANARY || '';
    const hash = computeE2eHash(rootDir, canaryPort);
    const buildDir = path.join(cacheRoot, hash);
    const readyMarker = path.join(buildDir, '.ready');
    let serveDir = buildDir;

    const acquireLeaseIfReady = async() => {
      const releasePrune = await acquireE2eLock(path.join(cacheRoot, '.prune.lock'), 10_000, 30_000);
      try {
        if(!fs.existsSync(readyMarker)) return false;
        const candidate = path.join(buildDir, `.pid-${process.pid}`);
        fs.writeFileSync(candidate, `${process.pid}\n`);
        leaseFile = candidate;
        const now = new Date();
        try {
          fs.utimesSync(readyMarker, now, now);
        } catch{}
        return true;
      } finally {
        releasePrune();
      }
    };

    if(!(await acquireLeaseIfReady())) {
      if(warmHash) {
        // The run was admitted to test-queue with only a 512 MiB warm reservation; refuse an unreserved ~2.4 GiB cold build.
        const reason = hash !== warmHash ?
          `E2E inputs changed while waiting (${warmHash} -> ${hash}) and no warm build exists` :
          `warm E2E build ${warmHash} is no longer cached`;
        throw new Error(`${reason}; re-run to reserve cold build memory`);
      }

      releaseLock = await acquireE2eLock(path.join(cacheRoot, '.lock'), 5000, LOCK_WAIT_MS);
      try {
        if(!(await acquireLeaseIfReady())) {
          const stagingDir = path.join(cacheRoot, `.staging-${hash}-${process.pid}`);
          fs.rmSync(stagingDir, {recursive: true, force: true});
          const viteBin = path.join(rootDir, 'node_modules/vite/bin/vite.js');
          const runWithParent = path.join(rootDir, 'scripts/run-with-parent.mjs');
          const child = spawn(
            process.execPath,
            [runWithParent, viteBin, 'build', '--config', 'vite.popups-e2e.config.ts', '--outDir', stagingDir],
            {
              cwd: rootDir,
              env: {
                ...process.env,
                NODE_ENV: 'production',
                // as start-preview.sh has them: 2.2 GB and 40 s of CPU time instead of 3.5 and 75, and no slower
                ROLLDOWN_WORKER_THREADS: '4',
                RAYON_NUM_THREADS: '4',
                MIMALLOC_PURGE_DELAY: '0',
                TWEB_PREVIEW: '1',
                TWEB_E2E: '1',
                TWEB_E2E_STATIC_BUILD: '1',
                TWEB_PARENT_PID: String(process.pid)
              },
              stdio: ['ignore', 'ignore', 'pipe']
            }
          );
          buildChild = child;
          let stderrTail = '';
          child.stderr?.on('data', (chunk) => {
            stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
          });
          const exitCode = await new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
          });
          buildChild = null;
          if(exitCode !== 0) {
            fs.rmSync(stagingDir, {recursive: true, force: true});
            throw new Error(`vite static E2E build failed (${exitCode}):\n${stderrTail.trim()}`);
          }
          // Recheck inputs before publishing: an edit made during the build must not poison `hash`.
          if(computeE2eHash(rootDir, canaryPort) === hash) {
            fs.writeFileSync(path.join(stagingDir, '.ready'), `${hash}\n`);
            const releasePrune = await acquireE2eLock(path.join(cacheRoot, '.prune.lock'), 10_000, 30_000);
            try {
              if(!fs.existsSync(readyMarker)) {
                // Replace any incomplete cache directory left behind without `.ready`.
                fs.rmSync(buildDir, {recursive: true, force: true});
                fs.renameSync(stagingDir, buildDir);
              } else {
                fs.rmSync(stagingDir, {recursive: true, force: true});
              }
              const candidate = path.join(buildDir, `.pid-${process.pid}`);
              fs.writeFileSync(candidate, `${process.pid}\n`);
              leaseFile = candidate;
              pruneOldBuilds(cacheRoot, hash);
            } finally {
              releasePrune();
            }
          } else {
            serveDir = stagingDir;
            ephemeralBuildDir = stagingDir;
          }
        }
      } finally {
        unlock();
      }
    }

    buildStatic = express.static(serveDir, {
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if(filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      }
    });
    activeBuildDir = serveDir;
  } catch(err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    shutdown(1);
  }
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
