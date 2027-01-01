import type {Page} from '@playwright/test';
import {execFileSync} from 'child_process';
import {createHash} from 'crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'fs';
import {join, relative, resolve} from 'path';

export type {PluralForm} from '../../src/lib/langMarks/codec';
export type {Occurrence, Rect} from '../../src/lib/langMarks/scan';
import type {Occurrence} from '../../src/lib/langMarks/scan';
import type {LangMarksPack} from '../../src/lib/langMarks/install';

export type Viewport = {name: string, w: number, h: number};
export type RunOptions = {
  /** Who writes: `popups`, `settings` … Listed in `run.json` */
  runner: string,
  viewport: Viewport
};
export type ScreenRecord = {
  surface: string,
  item: string,
  viewport: Viewport,
  theme: string,
  occurrences: Occurrence[],
  errors: string[],
  /** What `occurrences` is a scan of; the whole page by default */
  roots?: string[],
  /** Why this is not the screen it is named for: a run that goes on takes it again */
  failed?: string,
  /** What stands below its edge is still to be taken: until `completeScreen` a run that goes on takes it again */
  partial?: boolean
};
export type RunInfo = {
  runId: string,
  startedAt: string,
  finishedAt?: string,
  lang: string,
  pack: string,
  // * of the pack's content: a run goes on only with the pack it was started with
  packHash?: string,
  commit: string,
  runner: string[],
  viewports: Viewport[]
};

const ROOT = resolve(__dirname, '../..');
const RUNS = join(ROOT, 'tmp/lang-shots');

let runDir: string;
let runId: string;

/**
 * `LANGSHOTS_PACK`: a `LangMarksPack` as JSON text (starts with `{`) or a path to its file, relative to the checkout.
 * A whole language's pack has to be a file: Linux takes no environment string over 128 KiB.
 */
const packValue = () => process.env.LANGSHOTS_PACK?.trim();
const packIsFile = () => !!packValue() && !packValue()!.startsWith('{');

let packCache: LangMarksPack;
export function readPack(): LangMarksPack | undefined {
  const value = packValue();
  if(!value) return;
  return packCache ??= JSON.parse(packIsFile() ? readFileSync(resolve(ROOT, value), 'utf8') : value);
}

/** The pack's language code, `en` without one. */
export function getPackLang(): string {
  return readPack()?.lang_code ?? 'en';
}

/**
 * The id every process of a run agrees on: a config sets it in the runner's environment, so the workers it forks
 * inherit it.
 */
export function getRunId() {
  if(process.env.LANGSHOTS_RUN) return process.env.LANGSHOTS_RUN;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  // * an invocation's own: a run goes on only by its id given (LANGSHOTS_RUN), never by starting in the same minute
  return process.env.LANGSHOTS_RUN = `${stamp}-${process.pid}-${getPackLang()}`;
}

const LOCK_STALE = 10_000;

/** Workers of one run and runners of several surfaces read-modify-write one file: a directory is the lock. */
function withLock<T>(fn: () => T): T {
  const lock = join(runDir, '.lock');
  for(;;) {
    try {
      mkdirSync(lock);
      break;
    } catch(err) {
      if((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      // * a lock held 10 s was left by a process killed holding it. Told by its own age, not by how long this one
      // * waited, and moved aside before it goes: of the waiters that find it stale one moves it, and a lock taken
      // * after it is young
      const stale = statSync(lock, {throwIfNoEntry: false})?.mtimeMs! < Date.now() - LOCK_STALE;
      if(stale) {
        const aside = `${lock}.stale-${process.pid}-${Date.now()}`;
        try {
          renameSync(lock, aside);
          rmSync(aside, {recursive: true, force: true});
        } catch{}
        continue;
      }

      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }

  try {
    return fn();
  } finally {
    rmSync(lock, {recursive: true, force: true});
  }
}

function updateRun(fn: (run: RunInfo) => void, fresh?: RunInfo) {
  const file = join(runDir, 'run.json');
  withLock(() => {
    const run: RunInfo = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fresh;
    fn(run);
    writeFileSync(file + '.tmp', JSON.stringify(run, null, 2) + '\n');
    renameSync(file + '.tmp', file);
  });
}

function getCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
  } catch{
    return 'unknown';
  }
}

/** Opens the run's directory and adds this runner and viewport to its `run.json`, which a second runner of the same run extends. */
export function startRun({runner, viewport}: RunOptions) {
  runId = getRunId();
  // * one folder of tmp/lang-shots, never a way out of it: the run's lock is removed with what is in it
  if(!/^[\w.-]+$/.test(runId) || /^\.+$/.test(runId)) throw new Error(`"${runId}" is no name for a run (letters, digits, . _ -)`);
  runDir = join(RUNS, runId);
  mkdirSync(join(runDir, 'screens'), {recursive: true});

  const lang = getPackLang();
  const pack = !packValue() ? 'local-en' : packIsFile() ? relative(ROOT, resolve(ROOT, packValue()!)) : `pack:${lang}`;
  // * the local English is under every pack: what a pack lacks is drawn in it
  const packHash = createHash('sha1')
  .update(!packValue() ? '' : packIsFile() ? readFileSync(resolve(ROOT, packValue()!)) : packValue()!)
  .update(readFileSync(join(ROOT, 'src/lang.ts')))
  .update(readFileSync(join(ROOT, 'src/langSign.ts')))
  .digest('hex');
  const fresh: RunInfo = {runId, startedAt: new Date().toISOString(), lang, pack, packHash, commit: getCommit(), runner: [], viewports: []};
  // * the screens already taken are skipped: with another pack they would be of other strings than the rest
  updateRun((run) => {
    if(run.packHash ? run.packHash !== packHash : run.pack !== pack) {
      throw new Error(`run ${runId} was taken with another pack (${run.pack}): give this one a run of its own (LANGSHOTS_RUN)`);
    }

    run.packHash = packHash;
    delete run.finishedAt;
    if(!run.runner.includes(runner)) run.runner.push(runner);
    if(!run.viewports.some(({name}) => name === viewport.name)) run.viewports.push(viewport);
  }, fresh);
  return {runId, runDir};
}

export function finishRun() {
  updateRun((run) => {
    run.finishedAt = new Date().toISOString();
  });
}

// * a record without its picture is what is left of a run whose pictures were deleted
/** What a screen of this run already taken shows; nothing when it was not, or not as it should be */
export function readScreen(surface: string, item: string, viewportName: string): Occurrence[] | undefined {
  const file = recordFile(makeScreenId(surface, item, viewportName));
  if(!existsSync(file)) return;
  const {screenshot, occurrences, failed, partial} = JSON.parse(readFileSync(file, 'utf8'));
  return screenshot && !failed && !partial && existsSync(join(runDir, 'screens', screenshot)) ? occurrences : undefined;
}

/** A screen written as `partial` has all its parts */
export function completeScreen(surface: string, item: string, viewportName: string) {
  const file = recordFile(makeScreenId(surface, item, viewportName));
  const {partial, ...record} = JSON.parse(readFileSync(file, 'utf8'));
  writeRecord(file, record);
}

const recordFile = (screenId: string) => join(runDir, 'screens', screenId + '.json');

// * whole or not at all: a run that goes on reads it
function writeRecord(file: string, record: object) {
  writeFileSync(file + '.tmp', JSON.stringify(record) + '\n');
  renameSync(file + '.tmp', file);
}

export function makeScreenId(surface: string, item: string, viewportName: string) {
  return `${surface}--${item}--${viewportName}`.replace(/[^A-Za-z0-9._-]+/g, '_');
}

const MAX_TAKES = 6;

/** Runs in the page: the texts in sight under the roots and where they stand */
const scanRoots = ({roots, full}: {roots: string[], full: boolean}): Occurrence[] => {
  // * a walk of the signed-in app may look elsewhere for its texts (the client moved to a window of its own)
  if(window.__langShotsApp) return window.__langShotsApp.scan(roots);
  const marks = window.__langMarks!;
  return marks.roots(roots).flatMap((root) => full ? marks.scan(root) : marks.lookup(root));
};
const standsAt = ({key, bbox: {x, y, w, h}}: Occurrence) => [key, x, y, w, h].map((value) => typeof(value) === 'number' ? Math.round(value) : value).join('|');
export const inSight = (occurrences: Occurrence[]) => occurrences.filter(({kind, visible, inViewport}) => kind === 'text' && visible && inViewport);

/**
 * Photographs the page's viewport (dpr 1: the rects of the occurrences are pixels of this picture) and writes the screen's JSON beside it.
 * The texts are looked up again after the picture: where any stood elsewhere (a popup still growing, a list still
 * scrolling) both are taken anew, and what never holds still is marked so. `occurrences` is brought up to date in place.
 */
export async function writeScreen(page: Page, record: ScreenRecord) {
  const screenId = makeScreenId(record.surface, record.item, record.viewport.name);
  const screenshot = `${screenId}.png`;
  const dir = join(runDir, 'screens');
  // a story that keeps the page busy (WebGL under load) must not hold the run: its record is written without a picture
  const {occurrences, roots = ['body']} = record;
  let shot: boolean;
  for(let take = 1; ; ++take) {
    shot = await page.screenshot({path: join(dir, screenshot), animations: 'disabled', caret: 'hide', timeout: 30_000})
    .then(() => true, (err) => {
      record.errors.push(`screenshot: ${(err as Error).message.split('\n')[0]}`);
      return false;
    });
    if(!shot || !occurrences.length) break;

    const after = inSight(await page.evaluate(scanRoots, {roots, full: false})).map(standsAt);
    const before = inSight(occurrences).map(standsAt);
    if(after.length === before.length && after.every((place) => before.includes(place))) break;
    if(take === MAX_TAKES) {
      for(const occurrence of inSight(occurrences)) if(!after.includes(standsAt(occurrence))) occurrence.moved = true;
      break;
    }

    await page.waitForTimeout(250);
    occurrences.splice(0, occurrences.length, ...await page.evaluate(scanRoots, {roots, full: true}));
  }

  const {dpr, w, h, rtl} = await page.evaluate(() => ({dpr: devicePixelRatio, w: innerWidth, h: innerHeight, rtl: document.documentElement.dir === 'rtl'}));
  writeRecord(recordFile(screenId), {
    screenId,
    surface: record.surface,
    item: record.item,
    viewport: record.viewport,
    theme: record.theme,
    dir: rtl ? 'rtl' : 'ltr',
    url: page.url(),
    screenshot: shot ? screenshot : null,
    shotSize: {w, h},
    dpr,
    occurrences: record.occurrences,
    errors: record.errors,
    failed: record.failed,
    partial: record.partial
  });
  return shot;
}
