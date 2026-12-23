import type {ElementHandle, Page, TestInfo} from '@playwright/test';
import {PNG} from 'pngjs';
import {mkdir, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';

export type PixelFinding = {
  surface: string,
  index: number,
  selector: string,
  label: string,
  problem: 'nothing-changes' | 'covered',
  detail: string,
  shot: string
};

function decode(buffer: Buffer) {
  return PNG.sync.read(buffer);
}

/** How many pixels of the two images differ beyond encoding noise, counted up to `limit`: by the sum of channel differences, or the largest (`byChannel`). */
export function countDifferingPixels(a: PNG, b: PNG, threshold = 12, limit = Infinity, byChannel = false) {
  const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
  let count = 0;
  for(let y = 0; y < h; y++) {
    for(let x = 0; x < w; x++) {
      const ia = (a.width * y + x) << 2, ib = (b.width * y + x) << 2;
      const red = Math.abs(a.data[ia] - b.data[ib]);
      const green = Math.abs(a.data[ia + 1] - b.data[ib + 1]);
      const blue = Math.abs(a.data[ia + 2] - b.data[ib + 2]);
      const d = byChannel ? Math.max(red, green, blue) : red + green + blue;
      if(d > threshold && ++count >= limit) return count;
    }
  }
  return count;
}

function differs(a: PNG, b: PNG, threshold = 12) {
  return a.width !== b.width || a.height !== b.height || countDifferingPixels(a, b, threshold, 1) > 0;
}

async function savePng(path: string, png: PNG) {
  await mkdir(dirname(path), {recursive: true});
  await writeFile(path, PNG.sync.write(png));
}

type Stop = {key: string, describe: string, label: string, judgedElsewhere: boolean};

/**
 * Runs the finite transitions under `root` to their end (a list that opens as its field takes focus is not there
 * before) and waits for the focused element to keep its place across frames. One round trip does the lot: a sweep
 * makes a thousand stops.
 */
function settle(page: Page, root: ElementHandle<HTMLElement>, {blur = false, describe = false} = {}) {
  return page.evaluate(async({root, blur, describe}): Promise<Stop> => {
    if(blur) (document.activeElement as HTMLElement)?.blur?.();

    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    (root?.isConnected ? root : document.body).getAnimations({subtree: true}).forEach((animation) => {
      if(!Number.isFinite(animation.effect?.getComputedTiming().endTime)) return;
      try {
        animation.finish();
      } catch{}
    });

    const el = document.activeElement as HTMLElement;
    const position = () => {
      const r = el?.getBoundingClientRect();
      return r ? `${r.x},${r.y},${r.width},${r.height}` : '';
    };

    let last = position();
    for(let i = 0; i < 30; ++i) {
      await frame();
      const now = position();
      if(now === last) break;
      last = now;
    }

    if(!describe || !el || el === document.body || !root || !root.contains(el)) return null;
    const r = el.getBoundingClientRect();
    return {
      key: el.tagName + '|' + (el.className || '') + '|' + Math.round(r.x) + ',' + Math.round(r.y),
      describe: el.tagName.toLowerCase() +
        (typeof el.className === 'string' && el.className ?
          '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''),
      label: (el.getAttribute('aria-label') ||
        el.closest('.row')?.querySelector('.row-title')?.textContent ||
        el.textContent || '').trim().slice(0, 40),
      // Text entry is judged by its caret, which blinks (a screenshot catches it at random); a frame draws its own indicator inside.
      judgedElsewhere: el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'IFRAME' ||
        (el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'submit', 'file', 'color']
        .includes((el as HTMLInputElement).type))
    };
  }, {root, blur, describe});
}

async function capture(page: Page, clip: {x: number, y: number, width: number, height: number}) {
  return decode(await page.screenshot({clip, animations: 'disabled'}));
}

/**
 * Checks keyboard focus the way a person does: press Tab, and look at whether the control now looks different.
 * Pixels, not the DOM: a ring can be on a pseudo-element or an `opacity: 0` overlay. Each control is compared against
 * ITSELF (focused, and right after focus is dropped): neighbouring stops differ by the scroll that focusing causes.
 */
/**
 * A page can go out from under a sweep (reload, navigating popup, renderer crash): the walk gives back what it
 * looked at and says why it stopped.
 */
async function sweepOneSurface(page: Page, opts: {
  surface: string,
  name: string,
  outDir: string,
  maxStops?: number,
  perKind?: number,
  /** How focus moves: a menu is walked with the arrows, since Tab leaves it and would report a clean menu nobody looked at. */
  walkKey?: 'Tab' | 'ArrowDown'
}) {
  const {surface, name, outDir, maxStops = 40, perKind = 2, walkKey = 'Tab'} = opts;
  const findings: PixelFinding[] = [];
  const unjudged: string[] = [];

  // The client keeps hidden twins of its chat lists and sliders in the DOM: focusing one leaves the surface with no controls.
  const onScreen = page.locator(surface).filter({visible: true});
  const located = (await onScreen.count()) ? onScreen.last() : page.locator(surface).last();
  const root = await located.elementHandle() as ElementHandle<HTMLElement>;
  if(root) await settle(page, root);
  const surfaceBox = root && await located.boundingBox({timeout: 1_000}).catch((): null => null);
  if(!surfaceBox) return {stops: 0, findings, unjudged};

  // A clip reaching past the viewport comes back holding something else, which reads as a control that never changes:
  // keep it inside, and do not judge a control that does not fit.
  const view = page.viewportSize() ?? {width: 1280, height: 720};
  const bounds = {
    x: Math.max(0, Math.floor(surfaceBox.x)),
    y: Math.max(0, Math.floor(surfaceBox.y)),
    width: 0,
    height: 0
  };
  bounds.width = Math.min(Math.ceil(surfaceBox.width), view.width - bounds.x);
  bounds.height = Math.min(Math.ceil(surfaceBox.height), view.height - bounds.y);
  if(bounds.width < 4 || bounds.height < 4) return {stops: 0, findings, unjudged};

  // Start inside the surface: Tab continues from wherever focus is, and the walk would end at once.
  await page.evaluate((root) => {
    (document.activeElement as HTMLElement)?.blur?.();
    if(!root.hasAttribute('tabindex')) root.setAttribute('data-focus-sweep-temp', '');
    root.tabIndex = -1;
    root.focus({preventScroll: true});
  }, root);
  await settle(page, root);

  const seen = new Set<string>();
  // One control repeated (a month grid's days, a peer list's rows) is checked a couple of times.
  const perKindSeen = new Map<string, number>();
  let stops = 0;

  for(let i = 0; i < maxStops; i++) {
    await page.keyboard.press(walkKey);
    const info = await settle(page, root, {describe: true});

    if(!info || seen.has(info.key)) break;
    seen.add(info.key);
    stops++;
    if(info.judgedElsewhere) continue;

    const kindCount = (perKindSeen.get(info.describe) ?? 0) + 1;
    perKindSeen.set(info.describe, kindCount);
    if(kindCount > perKind) continue;

    // Marks the control and the host of its indicator (a radio's circle is on a sibling, a toggle's ring on its row),
    // and says whether something sits on top of it (a row scrolled under a sticky footer).
    const covered = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      el.setAttribute('data-focus-sweep-at', '');
      const target = (el.closest('.row') || el.closest('.checkbox-field, .radio-field') || el) as HTMLElement;
      target.setAttribute('data-focus-sweep-host', '');

      const r = target.getBoundingClientRect();
      // Only a control small enough for its points to stand for the whole can be judged: a scroll container's centre sits under a floating footer.
      if(r.height > innerHeight * 0.5 || r.width > innerWidth * 0.8) return null;

      // One point is not enough: a ripple, badge or chevron can own the centre of a visible control. Covered means nowhere left to look.
      const inset = 0.2;
      const points = [
        [r.x + r.width / 2, r.y + r.height / 2],
        [r.x + r.width * inset, r.y + r.height * inset],
        [r.x + r.width * (1 - inset), r.y + r.height * inset],
        [r.x + r.width * inset, r.y + r.height * (1 - inset)],
        [r.x + r.width * (1 - inset), r.y + r.height * (1 - inset)]
      ];

      let over: Element;
      for(const [x, y] of points) {
        const at = document.elementFromPoint(x, y);
        if(at && (target.contains(at) || at.contains(target))) return null;
        over ||= at;
      }
      if(!over) return 'nothing is drawn where it is';
      return over.tagName.toLowerCase() +
        (typeof over.className === 'string' && over.className ?
          '.' + over.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    });

    const unmark = () => page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-focus-sweep-at]');
      el?.removeAttribute('data-focus-sweep-at');
      document.querySelector('[data-focus-sweep-host]')?.removeAttribute('data-focus-sweep-host');
      el?.focus({preventScroll: true});
      return document.activeElement === el;
    });

    // Geometry from Playwright, in its clip's coordinate space: getBoundingClientRect() mixes viewport and document coordinates.
    const host = page.locator('[data-focus-sweep-host]');
    // Bounded: a mark that went with its element would hold the walk until the test times out.
    const hostBox = await host.boundingBox({timeout: 1_000}).catch((): null => null);
    if(!hostBox || hostBox.width < 4 || hostBox.height < 4) {
      unjudged.push(`${name}#${i} ${info.describe} (nothing visible to compare)`);
      await unmark();
      continue;
    }

    // Leave room outside the host box because a focus outline can be offset beyond it.
    const pad = 8;
    const area = {
      x: Math.max(0, Math.floor(hostBox.x) - pad),
      y: Math.max(0, Math.floor(hostBox.y) - pad),
      width: 0, height: 0
    };
    area.width = Math.min(Math.ceil(hostBox.width) + pad * 2, view.width - area.x);
    area.height = Math.min(Math.ceil(hostBox.height) + pad * 2, view.height - area.y);
    if(area.width < 4 || area.height < 4) {
      unjudged.push(`${name}#${i} ${info.describe} (not on screen)`);
      await unmark();
      continue;
    }

    const focused = await capture(page, area);
    await settle(page, root, {blur: true});
    const stillThere = await host.boundingBox({timeout: 1_000}).catch((): null => null);
    const unfocused = await capture(page, area);
    const restored = await unmark();

    if(!stillThere || Math.round(stillThere.y) !== Math.round(hostBox.y) ||
      Math.round(stillThere.x) !== Math.round(hostBox.x)) {
      unjudged.push(`${name}#${i} ${info.describe} (moved between the two frames)`);
      if(!restored) break;
      continue;
    }

    if(!differs(focused, unfocused)) {
      const stem = `${outDir}/${name.replace(/[^\w-]/g, '_')}-${i}`;
      await savePng(`${stem}-focused.png`, focused);
      await savePng(`${stem}-unfocused.png`, unfocused);
      findings.push({
        surface: name, index: i, selector: info.describe, label: info.label,
        problem: covered ? 'covered' : 'nothing-changes',
        detail: covered ?
          `keyboard focus lands here, but ${covered} is drawn on top of it` :
          'the control looks exactly the same whether or not it holds keyboard focus',
        shot: `${stem}-focused.png`
      });
    }

    if(!restored) break; // the walk lost its place; stop rather than wander on
  }

  await page.evaluate(() => {
    document.querySelectorAll('[data-focus-sweep-temp]').forEach((el) => {
      el.removeAttribute('tabindex');
      el.removeAttribute('data-focus-sweep-temp');
    });
  }).catch(() => {});

  return {stops, findings, unjudged};
}

export async function sweepFocusPixels(page: Page, opts: Parameters<typeof sweepOneSurface>[1]) {
  try {
    return await sweepOneSurface(page, opts);
  } catch(err) {
    return {
      stops: 0,
      findings: [] as PixelFinding[],
      unjudged: [`${opts.name}: the page went out from under the walk (${(err as Error).message.split('\n')[0].slice(0, 80)})`]
    };
  }
}

/**
 * What each surface walked, found and could not judge, with a progress file written as it goes. "Did this surface
 * appear" is asked of the on-screen matches only: the client keeps hidden twins in the DOM.
 */
export function createSweepRecorder(page: Page, testInfo: TestInfo, progressFile: string) {
  const findings: PixelFinding[] = [];
  const walked: Record<string, number> = {};
  const notes: string[] = [];
  const outDir = testInfo.outputPath('shots');

  // Kept, so a file written by a sweep in between does not drop the caller's progress.
  let extras: Record<string, unknown> = {};

  const save = async(extra?: Record<string, unknown>) => {
    if(extra) extras = {...extras, ...extra};
    const progress = testInfo.outputPath(progressFile);
    await mkdir(dirname(progress), {recursive: true});
    await writeFile(progress, JSON.stringify({...extras, walked, findings, notes}, null, 2));
  };

  const sweep = async(name: string, surface: string, walkKey?: 'Tab' | 'ArrowDown') => {
    const shown = await page.locator(surface).filter({visible: true}).count().catch(() => 0);
    if(!shown) {
      notes.push(`${name}: ${surface} never appeared`);
      await save();
      return 0;
    }

    const result = await sweepFocusPixels(page, {surface, name, outDir, walkKey});
    walked[name] = result.stops;
    findings.push(...result.findings);
    notes.push(...result.unjudged);
    if(!result.stops) notes.push(`${name}: walked nothing`);
    await save();
    return result.stops;
  };

  return {
    findings,
    walked,
    notes,
    save,
    sweep,
    note: async(text: string) => {
      notes.push(text);
      await save();
    },
    total: () => Object.values(walked).reduce((a, b) => a + b, 0),
    summary: () => findings
    .map((f) => `${f.surface} #${f.index} ${f.selector} [${f.problem}] ${f.label}`).join('\n')
  };
}
