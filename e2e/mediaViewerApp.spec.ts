import {expect, Page, test} from '@playwright/test';
import {findMessage, openMessage} from './chatMedia.helpers';
import {clickVisible, expectNoA11yViolations} from './accessibility.helpers';

/*
 * Needs a signed-in account with a chat of three photos or more; skips without an authorized preview rather than reporting a pass it never made:
 *
 *   bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm test:viewer:app
 */

const VIEWER = '.media-viewer-whole.active';

type HeaderFrame = {titleTop: number, dateHeight: number, mid: number, place?: string};

declare global {
  interface Window {
    headerFrames?: HeaderFrame[],
    positionRequests?: number[],
    movedAside?: HTMLElement,
    viewerPictures?: Promise<string[]>,
    appMediaViewer?: any
  }
}

test.describe('the media viewer', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  test.use({viewport: {width: 1280, height: 800}});

  test('counts its place without asking, and keeps its header still', async({page}) => {
    test.setTimeout(4 * 60_000);
    await page.goto('/?noSharedWorker=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
    const found = await findMessage(page, 'photo', {photos: 3});
    test.skip(!found, 'no chat with three photos in the recent chats of this account');
    const photo = await openMessage(page, found);

    await recordHeader(page);
    await page.mouse.click(photo.x, photo.y);
    await expect(page.locator(`${VIEWER} .media-viewer-date-extra`)).toBeVisible({timeout: 30_000});
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const loader = window.appMediaViewer.listLoader;
      const managers = loader.managers;
      const requests: number[] = window.positionRequests = [];
      const appMessagesManager = new Proxy(managers.appMessagesManager, {
        get: (target, key) => key !== 'getHistory' ? target[key] : (options: any) => {
          if(options.needRealOffsetIdOffset) requests.push(options.offsetId);
          return target.getHistory(options);
        }
      });
      loader.managers = new Proxy(managers, {
        get: (target, key) => key === 'appMessagesManager' ? appMessagesManager : target[key]
      });
    });

    for(const key of ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'ArrowRight']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(1000);
    }

    expect(await page.evaluate(() => window.positionRequests), 'places asked of the server while paging').toEqual([]);

    const frames = await page.evaluate(() => {
      const frames = window.headerFrames;
      window.headerFrames = undefined;
      return frames;
    });
    const places = new Map(frames.filter(({place}) => place).map(({mid, place}) => [mid, place]));
    expect(places.size, `the viewer paged through three photos: ${[...places.values()].join(', ')}`).toBeGreaterThanOrEqual(3);

    const tops = [...new Set(frames.map(({titleTop}) => titleTop))];
    expect(tops, 'the title moved').toHaveLength(1);
    const heights = [...new Set(frames.map(({dateHeight}) => dateHeight))];
    expect(heights, 'the date line changed its height').toHaveLength(1);

    const firstPlace = frames.findIndex(({place}) => place);
    const without = frames.slice(firstPlace).filter(({place}) => !place).length;
    expect(without, 'frames whose date line lost the place after it had one').toBe(0);

    const serverPlaces = await page.evaluate(async(mids) => {
      const {searchContext, reverse} = window.appMediaViewer.listLoader;
      const managers = (window as any).appImManager.managers;
      return Promise.all(mids.map(async(mid) => {
        const {count, offsetIdOffset} = await managers.appMessagesManager.getHistory({
          ...searchContext,
          offsetId: mid,
          limit: 1,
          backLimit: 1,
          needRealOffsetIdOffset: true
        });
        return [reverse ? count - offsetIdOffset + 1 : offsetIdOffset, count].join(' of ');
      }));
    }, [...places.keys()]);
    const shown = [...places.values()].map((place) => place.match(/\d+/g).join(' of '));
    expect(shown, 'the places shown are the server\'s').toEqual(serverPlaces);
  });

  test('leaves nothing behind when paged on before a step has ended', async({page}) => {
    test.setTimeout(4 * 60_000);
    await page.goto('/?noSharedWorker=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
    const found = await findMessage(page, 'photo', {photos: 3});
    test.skip(!found, 'no chat with three photos in the recent chats of this account');
    const photo = await openMessage(page, found);
    await page.mouse.click(photo.x, photo.y);
    await expect(page.locator(`${VIEWER} .media-viewer-mover.center`)).toHaveCount(1);
    await page.waitForTimeout(1000);
    const opened = await page.evaluate(() => window.appMediaViewer.target.mid);

    await page.keyboard.press('ArrowLeft');
    await page.evaluate(async() => {
      const viewer = window.appMediaViewer;
      let start: number;
      for(let i = 0; i < 300; ++i) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const {content, setMoverPromise} = viewer;
        if(setMoverPromise || !content.mover.classList.contains('opening')) continue;
        const left = content.mover.getBoundingClientRect().left;
        start ??= left;
        if(Math.abs(left - start) > 20) break;
      }

      const movedAside = window.movedAside = viewer.content.mover;
      // The cancel of the transition cut short can come after the mover is sent aside, before its own transition runs
      // (Chrome sends it only at times): sent here as it sends it, so the test does not hang.
      const property = getComputedStyle(movedAside).transitionProperty.split(',')[0].trim();
      const observer = new MutationObserver(() => {
        if(viewer.content.mover === movedAside) return;
        observer.disconnect();
        movedAside.dispatchEvent(new TransitionEvent('transitioncancel', {propertyName: property}));
      });
      observer.observe(movedAside, {attributes: true});
      document.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true}));
    });

    await page.waitForTimeout(100);
    expect(await page.evaluate(() => {
      const rect = window.movedAside.getBoundingClientRect();
      return window.movedAside.isConnected && rect.right > 0 && rect.left < innerWidth;
    }), 'the media moved aside is still moving out').toBe(true);

    await expect.poll(() => page.evaluate((viewer) => {
      return [...document.querySelectorAll<HTMLElement>(`${viewer} .media-viewer-mover`)]
      .filter((mover) => getComputedStyle(mover).visibility !== 'hidden')
      .map((mover) => mover.className);
    }, VIEWER), {message: 'the movers on screen once paging has settled', timeout: 5000}).toEqual([expect.stringContaining('center')]);
    expect(await page.evaluate(() => window.appMediaViewer.listLoader.next[1]?.mid)).toBe(opened);
  });

  test('pages in reading order right to left', async({page}) => {
    test.setTimeout(4 * 60_000);
    await page.goto('/?noSharedWorker=1&rtl=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
    const found = await findMessage(page, 'photo', {photos: 3});
    test.skip(!found, 'no chat with three photos in the recent chats of this account');
    const photo = await openMessage(page, found);
    await page.mouse.click(photo.x, photo.y);
    await expect(page.locator(`${VIEWER} .media-viewer-mover.center`)).toHaveCount(1);
    await page.waitForTimeout(1000);
    const opened = await page.evaluate(() => window.appMediaViewer.target.mid);

    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => window.appMediaViewer.listLoader.next[0]?.mid), {
      message: 'ArrowRight stepped back from the photo opened'
    }).toBe(opened);
    await page.waitForTimeout(1000);

    const middle = page.viewportSize().width / 2;
    const previous = await page.locator(`${VIEWER} .media-viewer-switcher-prev`).boundingBox();
    const next = await page.locator(`${VIEWER} .media-viewer-switcher-next`).boundingBox();
    expect(previous.x, 'the button back stands on the right').toBeGreaterThanOrEqual(middle);
    expect(next.x + next.width, 'the button forward stands on the left').toBeLessThanOrEqual(middle);
  });

  test('keeps the keyboard focus while open and gives it back on close', async({page}) => {
    test.setTimeout(4 * 60_000);
    await page.goto('/?noSharedWorker=1&a11y=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
    const found = await findMessage(page, 'photo');
    test.skip(!found, 'no chat with a photo in the recent chats of this account');
    await openMessage(page, found);
    expect(await clickVisible(page, '.chat-info'), 'there was no chat header to press').toBe(true);

    const tab = page.locator('#column-right .menu-horizontal-div-item').filter({hasText: /^Media$/, visible: true}).first();
    await expect(tab, 'the profile has no Media tab').toBeVisible({timeout: 30_000});
    await tab.click();
    const tiles = '#column-right .search-super-container-media.active .grid-item';
    await expect(page.locator(tiles).first(), 'the Media tab shows nothing').toBeAttached({timeout: 30_000});
    const mid = await page.evaluate(async(tiles) => {
      const managers = (window as any).appImManager.managers;
      for(const tile of document.querySelectorAll<HTMLElement>(tiles)) {
        const message = await managers.appMessagesManager.getMessageByPeer(tile.dataset.peerId.toPeerId(), +tile.dataset.mid);
        const media = message?.media;
        if(media?._ === 'messageMediaPhoto' && !media.pFlags.spoiler && !media.ttl_seconds) return tile.dataset.mid;
      }
    }, tiles);
    test.skip(!mid, 'no plain photo among the first tiles of the Media tab');
    expect(await clickVisible(page, `${tiles}[data-mid="${mid}"]`), 'no tile to open').toBe(true);
    await expect(page.locator(`${VIEWER} .media-viewer-mover.center`)).toHaveCount(1, {timeout: 30_000});
    await page.waitForTimeout(500);
    await expectNoA11yViolations(page, VIEWER);

    const stop = () => page.evaluate((viewer) => {
      const active = document.activeElement as HTMLElement;
      const inside = !!active.closest(viewer) && !active.closest('[inert]');
      let hidden = false;
      for(let el: HTMLElement = active; el && !hidden; el = el.parentElement) hidden = getComputedStyle(el).opacity === '0';
      return (inside ? '' : 'OUT ') + (hidden ? 'HIDDEN ' : '') + (active.getAttribute('aria-label') || active.tagName);
    }, VIEWER);
    const stops: string[] = [];
    for(const key of [...Array(14).fill('Tab'), ...Array(4).fill('Shift+Tab')]) {
      await page.keyboard.press(key);
      stops.push(await stop());
    }
    expect(stops.filter((stop) => /^(OUT|HIDDEN) /.test(stop)), `the focus went: ${stops.join(', ')}`).toEqual([]);
    expect(stops.every((stop) => stop !== 'BUTTON'), `a control without a name: ${stops.join(', ')}`).toBe(true);

    const inBar = () => page.evaluate(() => !!document.activeElement.closest('.zoom-container'));
    const tabTo = async(label: RegExp, bar = false) => {
      for(let i = 0; i < 12 && !(label.test(await stop()) && await inBar() === bar); ++i) await page.keyboard.press('Tab');
      expect(await stop()).toMatch(label);
      expect(await inBar()).toBe(bar);
    };
    await tabTo(/^Zoom In$/);
    await page.keyboard.press('Enter');
    await expect(page.locator(VIEWER)).toHaveClass(/\bis-zooming\b/);
    await tabTo(/^Zoom Out$/, true);
    await page.keyboard.press('Enter');
    await expect(page.locator(VIEWER)).not.toHaveClass(/\bis-zooming\b/);
    expect(await stop(), 'the focus once the bar went').toBe('Zoom In');

    const key = await page.evaluate(() => {
      const {listLoader} = window.appMediaViewer;
      return listLoader.previous.length ? 'ArrowLeft' : listLoader.next.length ? 'ArrowRight' : undefined;
    });
    if(key) {
      await tabTo(/^(Forward|Copy Media|Download|Delete)$/);
      const shown = await page.evaluate(() => window.appMediaViewer.target.mid);
      await page.keyboard.press(key);
      await expect.poll(() => page.evaluate(() => window.appMediaViewer.target.mid)).not.toBe(shown);
      await page.waitForTimeout(1000);
      expect(await stop(), 'the focus after paging').not.toMatch(/^OUT /);
    }

    await page.keyboard.press('Escape');
    await expect(page.locator(VIEWER)).toHaveCount(0);
    await expect.poll(() => page.evaluate((mid) => (document.activeElement as HTMLElement)?.matches(`.grid-item[data-mid="${mid}"]`), mid), {
      message: 'the focus went back to the tile that opened the viewer'
    }).toBe(true);
  });

  test('names the controls of a video', async({page}) => {
    test.setTimeout(4 * 60_000);
    await openInViewer(page, await findSmallVideo(page));
    await page.waitForSelector(`${VIEWER} .ckin__player`, {timeout: 60_000});
    await page.waitForTimeout(500);
    await expectNoA11yViolations(page, VIEWER);
    expect(await page.locator(`${VIEWER} .ckin__player .left-controls .toggle`).getAttribute('aria-label')).toMatch(/^(Play|Pause)$/);
  });

  test('in full screen, Tab goes round the player\'s controls', async({page}) => {
    test.setTimeout(4 * 60_000);
    const message = await findSmallVideo(page, '/?noSharedWorker=1&a11y=1');
    await page.locator('a.chatlist-chat').first().focus();
    await openInViewer(page, message);
    await page.waitForSelector(`${VIEWER} .ckin__player`, {timeout: 60_000});
    await expect.poll(() => page.evaluate((viewer) => !!document.activeElement.closest(viewer), VIEWER)).toBe(true);
    await page.locator(`${VIEWER} .ckin__player .right-controls > :last-child`).click();
    await page.waitForFunction(() => !!document.fullscreenElement, null, {timeout: 15_000});

    const stops = new Set<string>();
    for(let i = 0; i < 12; ++i) {
      await page.keyboard.press('Tab');
      stops.add(await page.evaluate(() => {
        const active = document.activeElement as HTMLElement;
        const label = active.getAttribute('aria-label') || active.getAttribute('title') || active.tagName;
        return document.fullscreenElement.contains(active) || active === document.body ? label : 'OUT ' + label;
      }));
    }
    expect([...stops].filter((stop) => stop.startsWith('OUT ')), `the focus went: ${[...stops].join(', ')}`).toEqual([]);
    expect(stops.size, `the focus went round: ${[...stops].join(', ')}`).toBeGreaterThan(3);
  });

  // A picture's URL can be gone by the time the viewer shows it (revoked, or its cache entry evicted): the worker is
  // made to hand out a dead URL for one photo until the viewer drops that photo's cache entry.
  test('asks anew for a picture whose URL is gone, rather than showing nothing', async({page}) => {
    test.setTimeout(4 * 60_000);
    await page.goto('/?noSharedWorker=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
    const found = await findMessage(page, 'photo', {photos: 2});
    test.skip(!found, 'no chat with two photos in the recent chats of this account');
    const photo = await openMessage(page, found);
    await page.mouse.click(photo.x, photo.y);
    await expect(page.locator(`${VIEWER} .media-viewer-mover.center`)).toHaveCount(1);
    await page.waitForTimeout(1000);

    const key = await page.evaluate(() => {
      const {listLoader, managers} = window.appMediaViewer;
      const proxy = (window as any).apiManagerProxy;
      const isPhoto = (item: {peerId: PeerId, mid: number}) => item && proxy.getMessageByPeer(item.peerId, item.mid)?.media?._ === 'messageMediaPhoto';
      const previous = listLoader.previous[listLoader.previous.length - 1];
      const target = isPhoto(previous) ? previous : isPhoto(listLoader.next[0]) ? listLoader.next[0] : undefined;
      if(!target) return;

      const photoId = proxy.getMessageByPeer(target.peerId, target.mid).media.photo.id;
      const dead = URL.createObjectURL(new Blob(['x'], {type: 'image/jpeg'}));
      URL.revokeObjectURL(dead);
      const dropped = new Set<string>();
      const served = (window as any).deadServed = [] as string[];
      (window as any).deadDropped = dropped;
      const isDead = (media: {id?: unknown}, type?: string) => {
        const dead = media?.id === photoId && !dropped.has(type ?? 'full');
        if(dead) served.push(type ?? 'full');
        return dead;
      };
      const thumbsStorage = managers.thumbsStorage, apiFileManager = managers.apiFileManager;
      managers.thumbsStorage = new Proxy(thumbsStorage, {
        get: (object, key) => key === 'getCacheContext' ? async(media: any, type?: string) => {
          const context = await object.getCacheContext(media, type);
          return isDead(media, type) ? {...context, url: dead, downloaded: context.downloaded || 1} : context;
        } : key === 'deleteCacheContext' ? (media: any, type?: string) => {
          if(media?.id === photoId) dropped.add(type ?? 'full');
          return object.deleteCacheContext(media, type);
        } : object[key]
      });
      managers.apiFileManager = new Proxy(apiFileManager, {
        get: (object, key) => key === 'downloadMediaURL' ? async(options: any) => {
          const url = await object.downloadMediaURL(options);
          return isDead(options.media, options.thumb?.type) ? dead : url;
        } : object[key]
      });
      (window as any).restoreManagers = () => {
        managers.thumbsStorage = thumbsStorage;
        managers.apiFileManager = apiFileManager;
      };
      return target === previous ? 'ArrowLeft' : 'ArrowRight';
    });
    test.skip(!key, 'neither neighbour of the photo opened is a photo');

    await page.keyboard.press(key);
    await page.waitForTimeout(5000);
    const state = await page.evaluate((viewer) => {
      (window as any).restoreManagers();
      return {
        served: (window as any).deadServed.length,
        dropped: [...(window as any).deadDropped],
        images: [...document.querySelectorAll<HTMLImageElement>(`${viewer} .media-viewer-mover.center img`)]
        .map((image) => image.complete && image.naturalWidth > 0)
      };
    }, VIEWER);
    expect(state.served, 'a dead URL was handed out').toBeGreaterThan(0);
    expect(state.images, 'the picture on screen is drawn').toEqual([true]);
    expect(state.dropped.length, 'the viewer dropped the cache entry behind it').toBeGreaterThan(0);
  });

  // A video's box is sized from the document: with the file downloaded in a blob, the picture shown until it plays must
  // still be a thumbnail (an <img> of the file is broken).
  test('stands a video\'s thumbnail in for it, not the video file', async({page}) => {
    test.setTimeout(4 * 60_000);
    const message = await findSmallVideo(page);
    await page.evaluate(async({viewer, message}) => {
      const managers = (window as any).appImManager.managers;
      const doc = message.media.document;
      const blob = await managers.apiFileManager.downloadMedia({media: doc});
      const {url} = await managers.thumbsStorage.setCacheContextBlob(doc, '', blob, blob.size);

      window.viewerPictures = (async() => {
        const seen = new Set<string>();
        for(let i = 0; i < 30; ++i) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          for(const element of document.querySelectorAll<HTMLElement>(`${viewer} .media-viewer-mover img, ${viewer} .media-viewer-mover canvas`)) {
            if(element instanceof HTMLCanvasElement) {
              if(element.width) seen.add('a picture');
            } else if((element as HTMLImageElement).complete) {
              const image = element as HTMLImageElement;
              seen.add(image.src === url ? 'the video file' : image.naturalWidth ? 'a picture' : 'a broken image');
            }
          }
        }
        return [...seen];
      })();
    }, {viewer: VIEWER, message});
    await openInViewer(page, message);
    const opened = await page.evaluate(() => window.viewerPictures);
    expect(opened, 'what the slide shows until the video plays').toEqual(['a picture']);
  });

  // The player's M is M alone: held with Cmd it minimizes the window on a Mac, which the player took for itself and muted the video.
  test('leaves M held with Ctrl, Cmd or Alt to the browser, and takes it alone', async({page}) => {
    test.setTimeout(4 * 60_000);
    await openInViewer(page, await findSmallVideo(page));
    await page.waitForSelector(`${VIEWER} .ckin__player`, {timeout: 60_000});

    type Press = {code?: string, key?: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean};
    const press = (init: Press) => page.evaluate((init) => {
      const event = new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...init});
      document.dispatchEvent(event);
      return {taken: event.defaultPrevented, muted: (window as any).appMediaPlaybackController.muted as boolean};
    }, init);

    const before = (await press({})).muted;
    for(const init of [{code: 'KeyM', key: 'm', metaKey: true}, {code: 'KeyM', key: 'm', ctrlKey: true}, {code: 'KeyM', key: 'µ', altKey: true}]) {
      expect(await press(init), `${JSON.stringify(init)} was taken from the browser`).toEqual({taken: false, muted: before});
    }

    expect(await press({code: 'KeyM', key: 'm'}), 'M alone did not switch the sound').toEqual({taken: true, muted: !before});
    await press({code: 'KeyM', key: 'm'});
  });
});

async function findSmallVideo(page: Page, url = '/?noSharedWorker=1') {
  await page.goto(url);
  await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
  const message = await page.evaluate(async() => {
    const managers = (window as any).appImManager.managers;
    const {dialogs} = await managers.dialogsStorage.getDialogs({filterId: 0, limit: 30});
    for(const {peerId} of dialogs) {
      const result = await managers.appMessagesManager.getHistory({peerId, inputFilter: {_: 'inputMessagesFilterVideo'}, limit: 10}).catch((): undefined => undefined);
      for(const mid of result?.history || []) {
        const candidate = await managers.appMessagesManager.getMessageByPeer(peerId, mid);
        const doc = candidate?.media?.document;
        if(doc?.type === 'video' && doc.size < 5e6 && doc.thumbs?.some((thumb: any) => thumb._ === 'photoSize') && !candidate.media.pFlags.spoiler) {
          return candidate;
        }
      }
    }
  });
  test.skip(!message, 'no small video with a thumbnail in the recent chats of this account');
  return message;
}

function openInViewer(page: Page, message: any) {
  return page.evaluate(async(message) => {
    const path = '/src/components/mediaViewer/index.ts';
    const {default: AppMediaViewer} = await import(/* @vite-ignore */ path);
    new AppMediaViewer()
    .setSearchContext({peerId: message.peerId, inputFilter: {_: 'inputMessagesFilterVideo'}, useSearch: false})
    .openMedia({message});
  }, message);
}

async function recordHeader(page: Page) {
  await page.evaluate((viewer) => {
    const frames: HeaderFrame[] = window.headerFrames = [];
    let last: string;
    const sample = () => {
      if(window.headerFrames !== frames) return;
      const whole = document.querySelector(viewer);
      const title = whole?.querySelector('.media-viewer-name');
      const date = whole?.querySelector('.media-viewer-date');
      if(title && date) {
        const frame: HeaderFrame = {
          titleTop: +title.getBoundingClientRect().top.toFixed(2),
          dateHeight: +date.getBoundingClientRect().height.toFixed(2),
          mid: window.appMediaViewer?.target?.mid,
          place: date.querySelector('.media-viewer-date-extra')?.textContent || undefined
        };
        const json = JSON.stringify(frame);
        if(json !== last) frames.push(frame);
        last = json;
      }

      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, VIEWER);
}
