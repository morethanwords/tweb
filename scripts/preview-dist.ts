/*
 * The watched preview bundle (start-preview.sh --watch, and the one the dev server builds for remote
 * requests, vite.preview.config.ts) is served from the very dir it is rebuilt into, and a page may load
 * at any moment of a rebuild, or keep running an older build and import its chunks lazily.
 *
 * rolldown writes every file of a build in place — unchanged chunks too, truncated and written again —
 * so a request at that moment got an empty or cut file: a worker that never started, a white page, sent
 * as a 200 that a browser may keep (hashed names are served immutable). So a build is written into a
 * staging dir and moved into the served one file by file (publishBuild), and the files of the builds it
 * supersedes stay as long as a page may still ask for them (pruneBuilds).
 */
import {lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync} from 'fs';
import {dirname, join} from 'path';
import filterUnique from '../src/helpers/array/filterUnique';

// a name with its content's hash in it: served immutable (vite.preview.config.ts)
export const HASHED_ASSET = /-[A-Za-z0-9_-]{8}\.(?:js|css|woff2?|wasm|svg|png|json|map)$/;

// how long the files of a superseded build stay for a page that may still be loading it
export const PRUNE_GRACE_MS = 10 * 60 * 1000;
// how long a page's word that it runs a build holds: an open page asks every 25 s while it is shown, a
// tab kept on its build (?autoreload=0) hidden too — but a phone may suspend it for hours
export const IN_USE_MS = {open: 2 * 60 * 1000, kept: 24 * 60 * 60 * 1000};

// The builds published, by their times: each one's list of files (its mtime: when it came out), and
// beside it when a page last said it runs that build (`<time>.open`, `<time>.kept`).
const BUILDS_DIR = '.builds';
const buildPath = (dir: string, time: number) => join(dir, BUILDS_DIR, String(time));
const stat = (path: string) => lstatSync(path, {throwIfNoEntry: false});

// Publishing (in the builder's process) and pruning (in the server's) take turns on a dir, by a lock made
// with mkdir, its holder's pid in it: a chunk a build takes over must not go while it does. Publishing
// waits for the lock, a minute at most; pruning skips its sweep, which a later page load runs again. A
// lock whose holder is dead (or that has no holder a minute on: it died before it wrote its pid) is
// broken under a second lock, its holder read again there — two breaking it at once, the slower would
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
      // taken, but its holder could not be written (a full disk): not left behind
      if(taken) rmSync(path, {recursive: true, force: true});
      if(taken || (e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }

    const pid = holder();
    const held = stat(path);
    if(held && (pid ? !processAlive(pid) : Date.now() - held.mtimeMs > LOCK_WAIT_MS)) {
      try {
        mkdirSync(path + '.break');
        try {
          // the same lock still: the same holder, and not one taken since (its pid not written yet)
          if(holder() === pid && stat(path)?.mtimeMs === held.mtimeMs) rmSync(path, {recursive: true, force: true});
        } finally {
          rmSync(path + '.break', {recursive: true, force: true});
        }
        continue;
      } catch{
        // another one is breaking it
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

// Moves the build in `from` into `to`, a rename per file (publishOrder): a reader finds each file whole or
// not at all. Every file is stamped with the build's time: in the served dir a file's mtime is the time of
// the last build it belongs to. A file already out under a hashed name at the same size is those very
// bytes, and stays as it is (only stamped): swapping it under a reader for nothing could give it one
// file's length and the other's bytes. At another size it is other bytes — a file of a bundle from before
// builds were published whole, cut short, or a build with source maps switched the other way (their
// comment comes and goes, the name does not change) — and is replaced.
// Then the list of the build's files: the build is out once that is there, not before. It is written
// before the pages move, so that a build whose list could not be written stays unpublished, and put in
// place, stamped, after them.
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

// A page that runs the build of `time` is open — and, `kept`, stays on it: its files stay (pruneBuilds).
// A mark that cannot be written (a full disk) is not made: it is no reason to fail the page's request.
export function markBuildInUse(dir: string, time: number, kept: boolean) {
  try {
    if(stat(buildPath(dir, time))) writeFileSync(buildPath(dir, time) + (kept ? '.kept' : '.open'), '');
  } catch(e) {
    console.warn('[preview] could not mark a build in use', e);
  }
}

// Deletes the files that only superseded builds hold, once no page may want them: `graceMs` after the
// first build published after the last one a file belongs to (its mtime), unless it belongs to a build a
// page has said lately it runs. The builds' lists are the history; a bundle built before them has none,
// and its files' mtimes stand in. Returns how many files went.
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
    // what start-preview.sh links in from public/ (`assets`, `embed.html`) is no build's, nor a dir,
    // nor a dotfile: a build makes none
    const file = stat(join(dir, name));
    if(file?.isFile() && !name.startsWith('.')) files.push({name, time: Math.round(file.mtimeMs)});
  }

  // when the build after a file's last one came out
  const times = filterUnique(files.map((file) => file.time)).sort((a, b) => a - b);
  const history = builds.length ? builds : times;
  const supersededAt = new Map<number, number>();
  for(let i = 0, j = 0; i < times.length; i++) {
    while(j < history.length && history[j] <= times[i]) j++;
    supersededAt.set(times[i], j < history.length ? publishedAt.get(history[j]) ?? history[j] : undefined);
  }

  let removed = 0;
  for(const {name, time} of files) {
    // the build being served: one written in place (before publishBuild) spread its files over a
    // second or so before its index.html
    if(time >= current - 1000 || kept.has(name)) continue;
    const superseded = supersededAt.get(time);
    if(superseded === undefined || now - superseded < graceMs) continue;
    unlinkSync(join(dir, name));
    removed++;
  }

  // what pages said long ago, and the lists of the builds that went with their files
  marks.filter((mark) => !mark.fresh).forEach((mark) => unlinkSync(join(dir, BUILDS_DIR, mark.name)));
  builds.forEach((time, i) => {
    const next = publishedAt.get(builds[i + 1]);
    if(next !== undefined && now - next >= graceMs && !inUse.has(time)) unlinkSync(buildPath(dir, time));
  });

  return removed;
}
