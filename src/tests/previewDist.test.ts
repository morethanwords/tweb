import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync} from 'fs';
import {spawnSync} from 'child_process';
import {tmpdir} from 'os';
import {join} from 'path';
import {IN_USE_MS, PRUNE_GRACE_MS as GRACE, markBuildInUse, processAlive, publishBuild, publishOrder, pruneBuilds} from '../../scripts/preview-dist';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'preview-dist-'));
});
afterEach(() => {
  rmSync(root, {recursive: true, force: true});
});

const file = (dir: string, name: string, content: string, time?: number) => {
  mkdirSync(join(dir, name, '..'), {recursive: true});
  writeFileSync(join(dir, name), content);
  if(time !== undefined) utimesSync(join(dir, name), new Date(time), new Date(time));
};
const mtime = (path: string) => Math.round(statSync(path).mtimeMs);
const listing = (dir: string) => readdirSync(dir).sort();

describe('publishBuild', () => {
  const time = Date.UTC(2026, 11, 9, 12, 0, 0, 123);
  const staging = () => join(root, 'staging');
  const served = () => join(root, 'out');

  test('moves every file into the served dir, stamped with the build time, and lists the build', () => {
    file(served(), 'old-AAAAAAAA.js', 'an older build', time - GRACE);
    file(served(), 'same-BBBBBBBB.js', 'same', time - GRACE);
    file(staging(), 'index.html', '<html></html>');
    file(staging(), 'same-BBBBBBBB.js', 'same');
    file(staging(), 'new-CCCCCCCC.js', 'new');
    file(staging(), 'licenses/LICENSE', 'text');

    publishBuild(staging(), served(), time);

    expect(listing(staging())).toEqual(['licenses']);
    expect(listing(join(staging(), 'licenses'))).toEqual([]);
    for(const name of ['index.html', 'same-BBBBBBBB.js', 'new-CCCCCCCC.js', 'licenses/LICENSE']) {
      expect(mtime(join(served(), name))).toBe(time);
    }
    expect(readFileSync(join(served(), 'new-CCCCCCCC.js'), 'utf8')).toBe('new');
    // what the build does not hold stays, as it was
    expect(mtime(join(served(), 'old-AAAAAAAA.js'))).toBe(time - GRACE);
    // the build's own files, for a page that runs it
    expect(JSON.parse(readFileSync(join(served(), '.builds', String(time)), 'utf8')).sort())
    .toEqual(['index.html', 'new-CCCCCCCC.js', 'same-BBBBBBBB.js']);
  });

  test('the pages move in after every other file', () => {
    // pages and chunks all through the dir's own order
    const pages = ['index.html', 'embed.html', 'a.html', 'z.html'];
    const chunks = Array.from({length: 20}, (_, i) => `chunk${i}-ABCDEFGH.js`).concat('licenses/LICENSE');
    for(const name of [...pages, ...chunks]) file(staging(), name, name);

    const order = publishOrder(staging());
    expect(order.slice(0, chunks.length).sort()).toEqual(chunks.sort());
    expect(order.slice(chunks.length).sort()).toEqual(pages.sort());
  });

  test('a file out under a hashed name stays at the same size, and is replaced at another', () => {
    file(staging(), 'index.html', '<html>1</html>');
    file(staging(), 'a-AAAAAAAA.js', 'aaaa');
    file(staging(), 'c-CCCCCCCC.js', 'c');
    publishBuild(staging(), served(), time);
    const a = statSync(join(served(), 'a-AAAAAAAA.js')).ino;
    // the next build, with source maps switched on; beside it a file an older bundle left cut short
    rmSync(staging(), {recursive: true});
    file(served(), 'b-BBBBBBBB.js', 'b, cut sh', time - GRACE);
    file(staging(), 'index.html', '<html>2</html>');
    file(staging(), 'a-AAAAAAAA.js', 'AAAA');
    file(staging(), 'b-BBBBBBBB.js', 'b, whole');
    file(staging(), 'c-CCCCCCCC.js', 'c, with its source map comment');
    const before = Date.now();
    publishBuild(staging(), served(), time + GRACE);

    // (a hashed name at the same size is the same bytes: these differ only to tell the copies apart)
    expect(statSync(join(served(), 'a-AAAAAAAA.js')).ino).toBe(a);
    expect(readFileSync(join(served(), 'a-AAAAAAAA.js'), 'utf8')).toBe('aaaa');
    expect(mtime(join(served(), 'a-AAAAAAAA.js'))).toBe(time + GRACE);
    expect(readFileSync(join(served(), 'b-BBBBBBBB.js'), 'utf8')).toBe('b, whole');
    expect(readFileSync(join(served(), 'c-CCCCCCCC.js'), 'utf8')).toBe('c, with its source map comment');
    expect(readFileSync(join(served(), 'index.html'), 'utf8')).toBe('<html>2</html>');
    // the list says when the build came out, not when it was made
    expect(mtime(join(served(), '.builds', String(time + GRACE)))).toBeGreaterThanOrEqual(before);
  });

  test('a build whose list cannot be written does not come out: the page served stays', () => {
    file(served(), 'index.html', 'the page served');
    // in the way of the builds' dir
    file(served(), '.builds', 'a file');
    file(staging(), 'index.html', '<html></html>');
    file(staging(), 'a-AAAAAAAA.js', 'a');

    expect(() => publishBuild(staging(), served(), time)).toThrow();
    expect(readFileSync(join(served(), 'index.html'), 'utf8')).toBe('the page served');
    expect(existsSync(join(staging(), 'index.html'))).toBe(true);
  });
});

describe('markBuildInUse', () => {
  test('a mark that cannot be written fails nothing', () => {
    const time = Date.UTC(2026, 11, 9, 12);
    file(root, 'index.html', '<html></html>');
    file(root, 'staging/index.html', '<html></html>');
    publishBuild(join(root, 'staging'), join(root, 'out'), time);
    // in the way of the mark
    mkdirSync(join(root, 'out', '.builds', `${time}.open`, 'x'), {recursive: true});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(() => markBuildInUse(join(root, 'out'), time, false)).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('pruneBuilds', () => {
  const now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const at = (path: string, time: number) => utimesSync(path, new Date(time), new Date(time));
  // files of builds at these times, oldest first, and the served build's page
  const serve = (builds: Record<string, number>, current: number) => {
    for(const name in builds) file(root, name, name, builds[name]);
    file(root, 'index.html', '<html></html>', current);
  };
  // a build published as the preview publishes it, with these files, at its time
  const publish = (time: number, names: string[]) => {
    const staging = join(root, 'staging');
    rmSync(staging, {recursive: true, force: true});
    for(const name of [...names, 'index.html']) file(staging, name, name);
    publishBuild(staging, join(root, 'out'), time);
    at(join(root, 'out', '.builds', String(time)), time);
  };

  test('a build superseded within the grace keeps its files, however old it is, and loses them a grace later', () => {
    // served for an hour, then replaced a minute ago: a page that loaded it may still import its chunks
    serve({'a-AAAAAAAA.js': now - 6 * GRACE, 'b-BBBBBBBB.js': now - GRACE / 10}, now - GRACE / 10);
    expect(pruneBuilds(root, {now})).toBe(0);
    expect(existsSync(join(root, 'a-AAAAAAAA.js'))).toBe(true);
    expect(pruneBuilds(root, {now: now + GRACE})).toBe(1);
    expect(existsSync(join(root, 'a-AAAAAAAA.js'))).toBe(false);
  });

  test('a build superseded longer ago than the grace goes; the served one stays, however old', () => {
    serve({'a-AAAAAAAA.js': now - 6 * GRACE, 'b-BBBBBBBB.js': now - 3 * GRACE, 'c-CCCCCCCC.js': now - 2 * GRACE}, now - 2 * GRACE);
    expect(pruneBuilds(root, {now})).toBe(2);
    expect(listing(root)).toEqual(['c-CCCCCCCC.js', 'index.html']);
  });

  test('a file is superseded when the next build came out, not by the next file written', () => {
    const served = join(root, 'out');
    // a bundle written in place before builds were published whole: its files a few ms apart
    file(served, 'x-XXXXXXXX.js', 'x', now - 6 * GRACE);
    file(served, 'y-YYYYYYYY.js', 'y', now - 6 * GRACE + 300);
    file(served, 'index.html', '<html></html>', now - 6 * GRACE + 400);
    // a publish that stopped before its pages: stamped files, but no build came out
    file(served, 'z-ZZZZZZZZ.js', 'z', now - 3 * GRACE);
    // a build made long ago that came out a moment ago
    publish(now - 2 * GRACE, ['b-BBBBBBBB.js']);
    at(join(served, '.builds', String(now - 2 * GRACE)), now - GRACE / 10);

    expect(pruneBuilds(served, {now})).toBe(0);
    expect(pruneBuilds(served, {now: now + GRACE})).toBe(3);
    expect(listing(served)).toEqual(['.builds', 'b-BBBBBBBB.js', 'index.html']);
  });

  test('a build an open page runs keeps its own files, and no others, for as long as the page says so', () => {
    const [a, b, c, d] = [now - 9 * GRACE, now - 6 * GRACE, now - 4 * GRACE, now - 2 * GRACE];
    publish(a, ['a-AAAAAAAA.js', 'shared-SSSSSSSS.js']);
    publish(b, ['b-BBBBBBBB.js', 'shared-SSSSSSSS.js']);
    publish(c, ['c-CCCCCCCC.js']);
    publish(d, ['d-DDDDDDDD.js']);
    const served = join(root, 'out');
    const builds = join(served, '.builds');
    // a tab kept on a (?autoreload=0) said so an hour ago: a phone has had it suspended since
    markBuildInUse(served, a, true);
    at(join(builds, `${a}.kept`), now - 6 * GRACE);
    // a page on b said so last before it reloaded
    markBuildInUse(served, b, false);
    at(join(builds, `${b}.open`), now - 6 * GRACE);
    // what was never published cannot be in use
    markBuildInUse(served, now - 5 * GRACE, true);

    expect(pruneBuilds(served, {now})).toBe(2);
    expect(listing(served)).toEqual(['.builds', 'a-AAAAAAAA.js', 'd-DDDDDDDD.js', 'index.html', 'shared-SSSSSSSS.js']);
    expect(listing(builds)).toEqual([String(a), `${a}.kept`, String(d)]);

    // a day without a word
    expect(pruneBuilds(served, {now: now + IN_USE_MS.kept})).toBe(2);
    expect(listing(served)).toEqual(['.builds', 'd-DDDDDDDD.js', 'index.html']);
    expect(listing(builds)).toEqual([String(d)]);
  });

  test('a bundle written in place keeps the second before its index.html; links and dirs are no build\'s', () => {
    serve({'a-AAAAAAAA.js': now - 6 * GRACE, 'b-BBBBBBBB.js': now - 3 * GRACE - 800}, now - 3 * GRACE);
    symlinkSync(join(root, 'a-AAAAAAAA.js'), join(root, 'assets'));
    file(root, 'licenses/LICENSE', 'text', now - 9 * GRACE);
    expect(pruneBuilds(root, {now})).toBe(1);
    expect(listing(root)).toEqual(['assets', 'b-BBBBBBBB.js', 'index.html', 'licenses']);
  });

  test('a sweep skips while a build is being published, and a lock left by a dead process is taken', () => {
    serve({'a-AAAAAAAA.js': now - 6 * GRACE, 'b-BBBBBBBB.js': now - 3 * GRACE, 'c-CCCCCCCC.js': now - 2 * GRACE}, now - 2 * GRACE);
    const lock = (pid?: number) => {
      mkdirSync(join(root, '.lock'));
      if(pid) file(root, '.lock/pid', String(pid));
    };
    // held by a live process, or just taken (no pid yet)
    lock(process.pid);
    expect(pruneBuilds(root, {now})).toBe(0);
    rmSync(join(root, '.lock'), {recursive: true});
    lock();
    expect(pruneBuilds(root, {now})).toBe(0);
    expect(existsSync(join(root, 'a-AAAAAAAA.js'))).toBe(true);

    // left without a pid a minute ago
    at(join(root, '.lock'), Date.now() - 2 * 60 * 1000);
    expect(pruneBuilds(root, {now})).toBe(2);
    // held by a process that is gone
    file(root, 'a-AAAAAAAA.js', 'a', now - 6 * GRACE);
    lock(spawnSync(process.execPath, ['-e', '']).pid);
    expect(pruneBuilds(root, {now})).toBe(1);
    // (a pid that is no process's: kill(0) would answer for our own group)
    expect(processAlive(-1)).toBe(false);
    expect(listing(root)).toEqual(['c-CCCCCCCC.js', 'index.html']);

    // and a build published past such a lock leaves none behind
    mkdirSync(join(root, 'out', '.lock'), {recursive: true});
    at(join(root, 'out', '.lock'), Date.now() - 2 * 60 * 1000);
    publish(now, ['c-CCCCCCCC.js']);
    expect(existsSync(join(root, 'out', 'c-CCCCCCCC.js'))).toBe(true);
    expect(existsSync(join(root, 'out', '.lock'))).toBe(false);
  });

  test('nothing is served yet: nothing goes', () => {
    file(root, 'a-AAAAAAAA.js', 'a', now - 9 * GRACE);
    expect(pruneBuilds(root, {now})).toBe(0);
  });
});
