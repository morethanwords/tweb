/*
 * The watched preview bundle is served from the dir it is rebuilt into, and rolldown writes every file in place, so a
 * request mid-build got an empty or cut file (sent as a 200 a browser may keep). A build is written into a staging dir
 * and moved in file by file (publishBuild); files of superseded builds stay while a page may still load them (pruneBuilds).
 */
import {lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync} from 'fs';
import {dirname, join} from 'path';
import filterUnique from '../src/helpers/array/filterUnique';

export const HASHED_ASSET = /-[A-Za-z0-9_-]{8}\.(?:js|css|woff2?|wasm|svg|png|json|map)$/;

export const PRUNE_GRACE_MS = 10 * 60 * 1000;
// how long a page's word that it runs a build holds: an open page asks every 25 s while it is shown, a
// tab kept on its build (?autoreload=0) hidden too — but a phone may suspend it for hours
export const IN_USE_MS = {open: 2 * 60 * 1000, kept: 24 * 60 * 60 * 1000};

const BUILDS_DIR = '.builds';
const buildPath = (dir: string, time: number) => join(dir, BUILDS_DIR, String(time));
const stat = (path: string) => lstatSync(path, {throwIfNoEntry: false});

// Publishing (the builder's process) and pruning (the server's) take turns on a dir by a mkdir lock holding its holder's pid.
// A dead holder's lock is broken under a second lock, its holder read again there: two breaking it at once would
// remove the lock the faster took (start-preview.sh's registry lock does the same).
const LOCK_WAIT_MS = 60 * 1000;

export function processAlive(pid: number) {
  // kill(0) would signal our own process group, and answer for it
  if(!(pid > 0)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch(e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function lockDir(dir: string, wait: boolean): (() => void) | undefined {
  const path = join(dir, '.lock');
  const holder = () => {
    try {
      return +readFileSync(join(path, 'pid'), 'utf8') || undefined;
    } catch{}
  };
  const started = Date.now();
  for(;;) {
    let taken = false;
    try {
      mkdirSync(path);
      taken = true;
      writeFileSync(join(path, 'pid'), String(process.pid));
      return () => rmSync(path, {recursive: true, force: true});
    } catch(e) {
      if(taken) rmSync(path, {recursive: true, force: true});
      if(taken || (e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }

    const pid = holder();
    const held = stat(path);
    if(held && (pid ? !processAlive(pid) : Date.now() - held.mtimeMs > LOCK_WAIT_MS)) {
      try {
        mkdirSync(path + '.break');
        try {
          // Compare the directory mtime too because a new lock may exist before its holder writes the PID.
          if(holder() === pid && stat(path)?.mtimeMs === held.mtimeMs) rmSync(path, {recursive: true, force: true});
        } finally {
          rmSync(path + '.break', {recursive: true, force: true});
        }
        continue;
      } catch{
      }
    }

    if(!wait) return;
    if(Date.now() - started > LOCK_WAIT_MS) throw new Error(`the lock ${path} was held for a minute`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}

// The files of the build in `from`, in the order they move in: the pages last, so none names a chunk that
// is not there yet.
export function publishOrder(from: string) {
  const files: string[] = [];
  const pages: string[] = [];
  const walk = (dir: string) => {
    for(const entry of readdirSync(join(from, dir), {withFileTypes: true})) {
      const path = join(dir, entry.name);
      if(entry.isDirectory()) walk(path);
      else (entry.name.endsWith('.html') ? pages : files).push(path);
    }
  };

  walk('');
  return [...files, ...pages];
}

// A rename per file: a reader finds each file whole or not at all. A file already out under a hashed name at the same size
// is those very bytes and is only stamped (swapping it under a reader could mix one file's length with the other's bytes);
// at another size it is replaced. The build's file list is written before the pages move but put in place after them:
// the build is out once it is there.
export function publishBuild(from: string, to: string, time: number) {
  const stamp = new Date(time);
  const paths = publishOrder(from);
  const list = buildPath(to, time);
  mkdirSync(dirname(list), {recursive: true});
  const unlock = lockDir(to, true);
  try {
    writeFileSync(list + '.tmp', JSON.stringify(paths.filter((path) => dirname(path) === '.')));
    for(const path of paths) {
      const existing = HASHED_ASSET.test(path) && stat(join(to, path));
      if(existing && existing.isFile() && existing.size === stat(join(from, path)).size) {
        utimesSync(join(to, path), stamp, stamp);
        unlinkSync(join(from, path));
        continue;
      }

      // A source map comment can change the size of an existing chunk without changing its hashed name.
      mkdirSync(dirname(join(to, path)), {recursive: true});
      utimesSync(join(from, path), stamp, stamp);
      renameSync(join(from, path), join(to, path));
    }

    const out = new Date();
    utimesSync(list + '.tmp', out, out);
    renameSync(list + '.tmp', list);
  } finally {
    unlock();
  }
}

export function markBuildInUse(dir: string, time: number, kept: boolean) {
  try {
    if(stat(buildPath(dir, time))) writeFileSync(buildPath(dir, time) + (kept ? '.kept' : '.open'), '');
  } catch(e) {
    console.warn('[preview] could not mark a build in use', e);
  }
}

export function pruneBuilds(dir: string, {graceMs = PRUNE_GRACE_MS, now = Date.now()}: {graceMs?: number, now?: number} = {}) {
  const index = stat(join(dir, 'index.html'));
  const unlock = index && lockDir(dir, false);
  if(!unlock) return 0;
  try {
    return prune(dir, Math.round(index.mtimeMs), graceMs, now);
  } finally {
    unlock();
  }
}

function prune(dir: string, current: number, graceMs: number, now: number) {
  const listed = stat(join(dir, BUILDS_DIR)) ? readdirSync(join(dir, BUILDS_DIR)) : [];
  const builds = listed.filter((name) => /^\d+$/.test(name)).map(Number).sort((a, b) => a - b);
  const publishedAt = new Map(builds.map((time) => [time, Math.round(stat(buildPath(dir, time)).mtimeMs)]));
  const marks = listed.map((name) => /^(\d+)\.(open|kept)$/.exec(name)).filter(Boolean).map(([name, time, kind]) => {
    return {name, time: +time, fresh: now - stat(join(dir, BUILDS_DIR, name)).mtimeMs < IN_USE_MS[kind as 'open' | 'kept']};
  });
  const inUse = new Set(marks.filter((mark) => mark.fresh).map((mark) => mark.time));
  const kept = new Set<string>();
  for(const time of inUse) {
    if(!publishedAt.has(time)) continue;
    (JSON.parse(readFileSync(buildPath(dir, time), 'utf8')) as string[]).forEach((name) => kept.add(name));
  }

  const files: {name: string, time: number}[] = [];
  for(const name of readdirSync(dir)) {
    const file = stat(join(dir, name));
    if(file?.isFile() && !name.startsWith('.')) files.push({name, time: Math.round(file.mtimeMs)});
  }

  const times = filterUnique(files.map((file) => file.time)).sort((a, b) => a - b);
  const history = builds.length ? builds : times;
  const supersededAt = new Map<number, number>();
  for(let i = 0, j = 0; i < times.length; i++) {
    while(j < history.length && history[j] <= times[i]) j++;
    supersededAt.set(times[i], j < history.length ? publishedAt.get(history[j]) ?? history[j] : undefined);
  }

  let removed = 0;
  for(const {name, time} of files) {
    // Keep the preceding second for older in-place builds, which wrote their assets shortly before index.html.
    if(time >= current - 1000 || kept.has(name)) continue;
    const superseded = supersededAt.get(time);
    if(superseded === undefined || now - superseded < graceMs) continue;
    unlinkSync(join(dir, name));
    removed++;
  }

  marks.filter((mark) => !mark.fresh).forEach((mark) => unlinkSync(join(dir, BUILDS_DIR, mark.name)));
  builds.forEach((time, i) => {
    const next = publishedAt.get(builds[i + 1]);
    if(next !== undefined && now - next >= graceMs && !inUse.has(time)) unlinkSync(buildPath(dir, time));
  });

  return removed;
}
