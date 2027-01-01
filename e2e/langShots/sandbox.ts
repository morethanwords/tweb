import type {Page} from '@playwright/test';
import {readFileSync} from 'fs';
import type {LangMarksApi} from '../../src/lib/langMarks/install';
import {fontsLoaded, trackBrowserErrors} from '../popupSandbox.helpers';
import {completeScreen, readPack, readScreen, startRun, writeScreen, type Occurrence, type ScreenRecord} from './output';
import {seenOn, walkBelow} from './scroll';

const SETTLE_TIMEOUT = 5_000;
const MAX_SCROLLED = 14;
// LANGSHOTS_WANT=file.json (a list of keys): on a phone, what stands below the edge of a screen is taken for these too
export const WANT: string[] | undefined = process.env.LANGSHOTS_WANT && JSON.parse(readFileSync(process.env.LANGSHOTS_WANT, 'utf8'));

export const NO_MARKS = 'window.__langMarks is missing';

declare global {
  interface Window {
    __langMarks?: LangMarksApi;
  }
}

/** The sandbox with its panel hidden, and the marks ready (false while the page has none); `query` adds to the URL (`&a11y=1`) */
export async function prepare(page: Page, query = '') {
  await page.goto('/?popups=1&langMarks=1' + query, {timeout: 90_000, waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
  await page.evaluate(() => window.popupSandbox.ready());
  await page.evaluate(() => window.popupSandbox.hide());
  const marked = await page.waitForFunction(() => !!window.__langMarks, null, {timeout: 15_000}).then(() => true, () => false);
  if(!marked) return false;

  await page.evaluate(() => window.__langMarks!.ready);
  const pack = readPack();
  if(pack) {
    await page.evaluate((value) => window.__langMarks!.applyPack(value), pack);
  }
  return true;
}

/** Answers what went wrong on the page since it was last asked: what it threw, and the renders that failed inside Solid */
export function watchErrors(page: Page) {
  const {pageErrors, renderErrors} = trackBrowserErrors(page);
  return () => [
    ...pageErrors.splice(0).map((error) => `page error: ${error.split('\n')[0]}`),
    ...renderErrors.splice(0).map((error) => `render error: ${error}`)
  ];
}

/** Waits until a phrase is drawn in sight */
export function waitForKey(page: Page, key: string, timeout = 5_000) {
  return page.waitForFunction((key) => window.__langMarks!.lookup().some((occurrence) => occurrence.key === key && occurrence.visible), key, {timeout});
}

/**
 * The surface done opening and its fonts in; throws when there is no such surface. Shimmers, spinners and a card's clock loop for good, so only animations
 * that end are waited for; one a story restarts over and over is given up on after SETTLE_TIMEOUT.
 */
export async function settled(page: Page, selector: string) {
  // * a popup or a menu comes in two frames after it is asked for (doubleRaf): before them there is nothing to wait for
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  await page.waitForFunction((selector) => {
    const surface = document.querySelector(selector);
    return !!surface && surface.getAnimations({subtree: true}).every((animation) => {
      return animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity;
    });
  }, selector, {timeout: SETTLE_TIMEOUT}).catch(() => {});
  if(!await page.locator(selector).count()) throw new Error(`"${selector}" never came up`);

  await fontsLoaded(page, SETTLE_TIMEOUT).catch(() => {});
}

export class HungError extends Error {}

export function withDeadline<T>(work: Promise<T>, ms: number, abandon?: () => void) {
  let timer: NodeJS.Timeout;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abandon?.();
      reject(new HungError(`hung: no response in ${ms / 1000}s`));
    }, ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export async function replacePage(page: Page) {
  // A signed-in preview must never run two pages on the same authorization.
  await page.close();
  return page.context().newPage();
}

export async function closeReplacement(page: Page, firstPage: Page) {
  if(page === firstPage) return;
  await page.evaluate(() => localStorage.clear()).catch(() => {});
  await page.close();
}

export async function walkSandbox<T>(firstPage: Page, name: string, options: {
  surface: 'popup' | 'toast',
  deadline: number,
  screens: (page: Page) => Promise<T[]> | T[],
  item: (screen: T) => string,
  show: (page: Page, screen: T, mark: (phase: string) => void) => Promise<string>,
  hide: (page: Page, screen: T) => Promise<boolean>
}) {
  const {surface, deadline, screens, item, show, hide} = options;
  const {width: w, height: h} = firstPage.viewportSize()!;
  const viewport = {name, w, h};
  startRun({runner: surface + 's', viewport});
  const seen = new Set<string>();
  const timing = !!process.env.LANGSHOTS_TIMING;
  let page = firstPage;
  let takeErrors: ReturnType<typeof watchErrors>;
  const boot = () => {
    takeErrors = watchErrors(page);
    return prepare(page);
  };
  try {
    const booting = Date.now();
    let marked = await boot();
    if(timing) console.log(`[langshots] ${name} boot ${Date.now() - booting}`);
    for(const screen of await screens(page)) {
      const id = item(screen);
      if(readScreen(surface, id, name)) continue;
      takeErrors!();
      const times: Record<string, number> = {};
      let lap = Date.now();
      const mark = (phase: string) => {
        const now = Date.now();
        times[phase] = now - lap;
        lap = now;
      };
      let abandoned = false, recorded = false;
      const record = (target: Page, occurrences: Occurrence[], errors: string[], state: Pick<ScreenRecord, 'failed' | 'partial'>) => writeScreen(target, {
        surface, item: id, viewport, theme: 'day', occurrences, errors, ...state
      });
      // A late completion after a timeout must never scan or close the replacement page.
      const walk = async(target: Page) => {
        const errors: string[] = [];
        let occurrences: Occurrence[] = [];
        let failed: string | undefined;
        try {
          const selector = await show(target, screen, mark);
          mark('shown');
          await settled(target, selector);
          mark('settle');
          if(marked) occurrences = await target.evaluate(() => window.__langMarks!.scan());
          else failed = NO_MARKS;
          mark('scan');
        } catch(err) {
          failed = (err as Error).message.split('\n')[0];
        }
        if(abandoned) return;
        if(failed) errors.push(failed);
        errors.push(...takeErrors!());
        const below = !!WANT && !failed && w < 600;
        await record(target, occurrences, errors, {failed, partial: below});
        recorded = true;
        mark('shot');
        if(abandoned) return;
        if(below) {
          seenOn(occurrences, {width: w, height: h}).forEach((key) => seen.add(key));
          await walkBelow(target, {roots: ['body'], seen, only: WANT, most: MAX_SCROLLED, write: async(occurrences, part) => {
            return !abandoned && writeScreen(target, {surface, item: `${id}.part${part}`, viewport, theme: 'day', occurrences, errors});
          }});
          if(abandoned) return;
          completeScreen(surface, id, name);
          mark('below');
        }
        const closed = await hide(target, screen).catch(() => false);
        if(!closed && !abandoned) {
          const ready = await prepare(target);
          if(!abandoned) marked = ready;
          mark('reload');
        }
        mark('close');
      };
      try {
        await withDeadline(walk(page), deadline, () => abandoned = true);
      } catch(err) {
        const {message} = err as Error;
        page = await replacePage(page);
        marked = await boot();
        if(!recorded) await record(page, [], [message], {failed: message});
        else console.log(`LANGSHOTS ${id}: ${message}`);
      }
      if(timing) console.log(`[langshots] ${name} ${id} ${JSON.stringify(times)}`);
    }
  } finally {
    await closeReplacement(page, firstPage);
  }
}
