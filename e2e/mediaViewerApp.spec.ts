import {devices, expect, Locator, Page, test} from '@playwright/test';
import {findMessage, openMessage} from './chatMedia.helpers';
import {clickVisible, expectNoA11yViolations} from './accessibility.helpers';
import {layoutCounter} from './performance.helpers';
import {hasSourceModules} from './sourceModules.helpers';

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
  test.describe.configure({timeout: 4 * 60_000});
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  test.use({viewport: {width: 1280, height: 800}});

  test('counts its place without asking, and keeps its header still', async({page}) => {
    const {photo} = await openChatPhoto(page, {photos: 3});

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
      const frames = window.headerFrames!;
      window.headerFrames = undefined;
      return frames;
    });
    const places = new Map(frames.filter(({place}) => !!place).map(({mid, place}) => [mid, place!] as const));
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
    const shown = [...places.values()].map((place) => place.match(/\d+/g)!.join(' of '));
    expect(shown, 'the places shown are the server\'s').toEqual(serverPlaces);
  });

  test('leaves nothing behind when paged on before a step has ended', async({page}) => {
    const {photo} = await openChatPhoto(page, {photos: 3});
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
      const movedAside = window.movedAside;
      if(!movedAside) return false;
      const rect = movedAside.getBoundingClientRect();
      return movedAside.isConnected && rect.right > 0 && rect.left < innerWidth;
    }), 'the media moved aside is still moving out').toBe(true);

    await expect.poll(() => page.evaluate((viewer) => {
      return [...document.querySelectorAll<HTMLElement>(`${viewer} .media-viewer-mover`)]
      .filter((mover) => getComputedStyle(mover).visibility !== 'hidden')
      .map((mover) => mover.className);
    }, VIEWER), {message: 'the movers on screen once paging has settled', timeout: 5000}).toEqual([expect.stringContaining('center')]);
    expect(await page.evaluate(() => window.appMediaViewer.listLoader.next[1]?.mid)).toBe(opened);
  });

  test('pages in reading order right to left', async({page}) => {
    const {photo} = await openChatPhoto(page, {photos: 3, query: '&rtl=1'});
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
    await page.mouse.click(photo.x, photo.y);
    await expect(page.locator(`${VIEWER} .media-viewer-mover.center`)).toHaveCount(1);
    await page.waitForTimeout(1000);
    const opened = await page.evaluate(() => window.appMediaViewer.target.mid);

    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => window.appMediaViewer.listLoader.next[0]?.mid), {
      message: 'ArrowRight stepped back from the photo opened'
    }).toBe(opened);
    await page.waitForTimeout(1000);

    const middle = page.viewportSize()!.width / 2;
    const previous = (await page.locator(`${VIEWER} .media-viewer-switcher-prev`).boundingBox())!;
    const next = (await page.locator(`${VIEWER} .media-viewer-switcher-next`).boundingBox())!;
    expect(previous.x, 'the button back stands on the right').toBeGreaterThanOrEqual(middle);
    expect(next.x + next.width, 'the button forward stands on the left').toBeLessThanOrEqual(middle);
  });

  test('keeps the keyboard focus while open and gives it back on close', async({page}) => {
    await page.goto('/?noSharedWorker=1&a11y=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
    const found = await findMessage(page, 'photo');
    test.skip(!found, 'no chat with a photo in the recent chats of this account');
    if(!found) return;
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
        const message = await managers.appMessagesManager.getMessageByPeer(tile.dataset.peerId!.toPeerId(), +tile.dataset.mid!);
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
      for(let el: HTMLElement | null = active; el && !hidden; el = el.parentElement) hidden = getComputedStyle(el).opacity === '0';
      return (inside ? '' : 'OUT ') + (hidden ? 'HIDDEN ' : '') + (active.getAttribute('aria-label') || active.tagName);
    }, VIEWER);
    const stops: string[] = [];
    for(const key of [...Array(14).fill('Tab'), ...Array(4).fill('Shift+Tab')]) {
      await page.keyboard.press(key);
      stops.push(await stop());
    }
    expect(stops.filter((stop) => /^(OUT|HIDDEN) /.test(stop)), `the focus went: ${stops.join(', ')}`).toEqual([]);
    expect(stops.every((stop) => stop !== 'BUTTON'), `a control without a name: ${stops.join(', ')}`).toBe(true);

    const inBar = () => page.evaluate(() => !!document.activeElement?.closest('.zoom-container'));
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

  test('plays and seeks inside a bubble, but opens the viewer from the picture', async({page, browserName}) => {
    const message = await findVideo(page, {a11y: true, single: true, withSound: true, inlineVideo: true});
    await openMessage(page, message);
    const selector = `#column-center .bubble[data-mid="${message.mid}"] .media-video-mini`;
    const host = page.locator(selector);
    const video = host.locator('video.media-video');
    const manual = await startInlineVideo(host);
    await expect(video).toBeVisible({timeout: 60_000});
    const toggle = host.locator('.toggle');
    if(manual) await expect(toggle).toBeFocused();
    await host.hover();
    await expect(video).toHaveJSProperty('paused', false);
    await expect(video).toHaveJSProperty('muted', true);
    await toggle.click();
    await expect(video).toHaveJSProperty('paused', true);
    await expectNoA11yViolations(page, selector);
    const seek = host.getByRole('slider', {name: 'Playback position'});
    await seek.press('Home');
    await expect(video).toHaveJSProperty('currentTime', 0);
    await seek.press('ArrowRight');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
    await seek.click();
    const fraction = await video.evaluate((v: HTMLVideoElement) => v.currentTime / v.duration);
    expect(fraction).toBeCloseTo(.5, 1);
    if(browserName === 'chromium') {
      await expect(host.locator('.media-progress-line__current-time-info')).toBeVisible();
      const layouts = await layoutCounter(page);
      const before = await layouts();
      await seek.evaluate((slider) => {
        const {left, width} = slider.getBoundingClientRect();
        for(let i = 0; i < 100; ++i) {
          slider.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, clientX: left + width * i / 100}));
        }
      });
      expect(await layouts() - before, 'moving along the seek bar must not lay out every tooltip').toBeLessThan(10);
    }
    await page.evaluate(() => {
      const state = window as any;
      state.inlinePlaybackStarted = false;
      state.rootScope.addEventListener('media_play', () => state.inlinePlaybackStarted = true);
    });
    await host.getByRole('button', {name: 'Unmute'}).click();
    await expect(video).toHaveJSProperty('muted', false);
    await video.evaluate((v) => {
      v.dispatchEvent(new Event('volumechange'));
      (window as any).rootScope.dispatchEventSingle('app_locked');
    });
    await expect(video).toHaveJSProperty('muted', true);
    await expect(host.getByRole('button', {name: 'Unmute'})).toBeVisible();
    await video.evaluate((v: HTMLVideoElement) => {
      v.volume = .4;
      v.muted = false;
    });
    await expect(host.getByRole('button', {name: 'Mute', exact: true})).toBeVisible();
    await expect(host.locator('.player-volume input')).toHaveValue('0.4');
    expect(await page.evaluate(() => (window as any).inlinePlaybackStarted)).toBe(false);
    await toggle.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await page.waitForFunction(() => (window as any).inlinePlaybackStarted);
    await page.evaluate(() => (window as any).appMediaPlaybackController.browserPause({action: 'pause'}));
    await expect(video).toHaveJSProperty('paused', true);
    await page.evaluate(() => (window as any).appMediaPlaybackController.browserPlay({action: 'play'}));
    await expect(video).toHaveJSProperty('paused', false);
    await expect(page.locator(VIEWER)).toHaveCount(0);
    await host.click();
    await expect(page.locator(VIEWER)).toBeVisible();
    await expect(video).toHaveJSProperty('muted', true);
  });

  test.describe('on a phone', () => {
    const {userAgent, viewport, isMobile, hasTouch} = devices['Pixel 7'];
    test.use({userAgent, viewport, isMobile, hasTouch});

    test('one tap opens the viewer by default and shows controls after opting in', async({page}) => {
      const message = await findVideo(page, {single: true});
      const bubble = page.locator(`#column-center .bubble[data-mid="${message.mid}"]`);
      const point = await openMessage(page, message);
      await page.touchscreen.tap(point.x, point.y);
      await expect(page.locator(VIEWER)).toBeVisible();

      await page.goto('/?noSharedWorker=1&inlineVideo=1');
      await page.waitForSelector('.chatlist-chat');
      await openMessage(page, message);
      const host = bubble.locator('.media-video-mini');
      const play = host.locator('.inline-video-play');
      await (await play.isVisible() ? play : host).tap();
      await expect(host.locator('.toggle')).toBeVisible({timeout: 60_000});
      await expect(page.locator(VIEWER)).toHaveCount(0);
    });

    test('a tap on a rich video spoiler only reveals the picture', async({page}) => {
      await renderRichVideos(page, {spoiler: true});
      const picture = page.locator('#chat-sample .media-container');
      const spoiler = picture.locator('button.media-spoiler-container');
      await spoiler.tap();
      await expect(spoiler).toHaveCount(0);
      await expect(page.locator(VIEWER)).toHaveCount(0);
      await picture.tap();
      await expect(page.locator(VIEWER)).toBeVisible();
    });
  });

  async function renderRichVideos(page: Page, {spoiler = false, a11y = true, inlineVideo = false} = {}) {
    const source = await findVideo(page, {a11y, inlineVideo});
    test.skip(!await hasSourceModules(page), 'the rich bubble fixture needs a dev preview with source modules');
    await page.evaluate(async({peerId, mid, spoiler}) => {
      const load = window.__e2eLoadModule!;
      const {appImManager, rootScope} = window as any;
      const {media: {document: doc}} = await appImManager.managers.appMessagesManager.getMessageByPeer(peerId, mid);
      await appImManager.setInnerPeer({peerId: rootScope.myId});
      const {chat} = appImManager;
      const message = {
        _: 'message', mid: -100, peerId: chat.peerId, message: '', date: Math.floor(Date.now() / 1000), pFlags: {},
        rich_message: {
          _: 'richMessage', pFlags: {}, documents: [doc],
          blocks: [{
            _: 'pageBlockVideo', video_id: doc.id, pFlags: {spoiler},
            caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}
          }]
        }
      };
      const {default: NewsBubbleHost} = await load('/src/components/news/bubbleHost.ts');
      const news = new NewsBubbleHost(chat.managers, {animationGroup: chat.animationGroup, lazyLoadQueue: chat.bubbles.lazyLoadQueue});
      const post = await news.render({message}, {}, 'whole');
      post.element.id = 'news-sample';
      const {bubble} = await chat.bubbles.renderPreviewBubble(message, chat.bubbles.getMiddleware().create());
      (await load('/src/helpers/dom/mediaPreviewAccessibility.ts')).default(bubble);
      bubble.id = 'chat-sample';
      chat.bubbles.chatInner.append(post.element, bubble);
    }, {peerId: source.peerId, mid: source.mid, spoiler});
  }

  async function editRichSpoiler(bubble: Locator, covered: boolean) {
    await bubble.evaluate((element, covered) => {
      const {bubbles} = (window as any).appImManager.chat;
      const {message} = bubbles.getSolidMessageBody(element);
      const rich = message.rich_message;
      const block = {...rich.blocks[0], pFlags: {spoiler: covered}};
      bubbles.updateSolidMessageBody(element, {...message, rich_message: {...rich, blocks: [block]}});
    }, covered);
    await expect(bubble.locator('.media-spoiler-container')).toHaveCount(covered ? 1 : 0);
  }

  test('a rich video opens from the picture in chat and pauses there in expanded News', async({page}) => {
    await renderRichVideos(page, {inlineVideo: true});
    for(const kind of ['news', 'chat']) {
      const selector = `#${kind}-sample .media-video-mini`;
      const host = page.locator(selector);
      await host.scrollIntoViewIfNeeded();
      await startInlineVideo(host);
      const video = host.locator('video.media-video');
      await expect(video).toHaveJSProperty('paused', false, {timeout: 60_000});
      await host.hover();
      await expect(host.locator('.toggle')).toBeVisible();
      await expect(host.locator('[role="button"]')).toHaveCount(1);
      await expectNoA11yViolations(page, selector);
      if(kind === 'news') {
        await host.locator('.toggle').hover();
        await page.mouse.down();
        await host.hover();
        await page.mouse.up();
        await expect(video).toHaveJSProperty('paused', false);
      } else {
        const bubble = page.locator('#chat-sample');
        await host.getByRole('slider', {name: 'Playback position'}).focus();
        await editRichSpoiler(bubble, true);
        await expect(host.locator('.media-spoiler-container')).toBeFocused();
        await editRichSpoiler(bubble, false);
        await expect(host.locator('.media-container-aspecter')).toBeFocused();
      }
      await host.click();
      if(kind === 'news') {
        await expect(video).toHaveJSProperty('paused', true);
        await expect(video).toHaveJSProperty('autoplay', false);
        await host.locator('.media-container-aspecter').press('Space');
        await expect(video).toHaveJSProperty('paused', false);
        await expect(page.locator(VIEWER)).toHaveCount(0);
        await host.locator('.right-controls > :last-child').click();
        await expect(host).toHaveClass(/\bckin__fullscreen\b/);
        const picture = host.locator('.media-container-aspecter');
        await expect(picture).not.toHaveAttribute('tabindex', '0');
        await expect(picture).toHaveAttribute('aria-hidden', 'true');
        expect(await host.evaluate((element) => ['altKey', 'metaKey', 'ctrlKey', 'shiftKey'].every((modifier) =>
          element.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', code: 'ArrowLeft', [modifier]: true, bubbles: true, cancelable: true}))
        ))).toBe(true);
        await page.evaluate(() => (window as any).rootScope.dispatchEventSingle('app_locked'));
        await page.waitForFunction(() => !document.fullscreenElement);
        await expect(picture).toHaveAttribute('tabindex', '0');
        await expect(picture).not.toHaveAttribute('aria-hidden', 'true');
        await expect(video).toHaveJSProperty('paused', true);
        await expect(video).toHaveJSProperty('autoplay', false);
      } else {
        await expect(page.locator(VIEWER)).toBeVisible();
      }
    }
  });

  test('a spoiler edit interrupts a seek and preserves a manual pause', async({page}) => {
    await renderRichVideos(page, {a11y: false, inlineVideo: true});
    const bubble = page.locator('#chat-sample');
    const video = bubble.locator('video.media-video');
    await bubble.scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      const state = window as any;
      state.composerKeys = [];
      state.appImManager.chat.input.passEventToInput = (e: KeyboardEvent) => state.composerKeys.push(e.key);
      document.addEventListener('keydown', (e) => {
        if(e.altKey && e.code === 'KeyL') state.shortcutReachedDocument = true;
      });
    });
    const play = bubble.locator('.inline-video-play');
    if(await play.isVisible()) await play.click();
    await expect(video).toHaveJSProperty('paused', false, {timeout: 60_000});
    await video.hover();
    const toggle = bubble.locator('.toggle');
    await toggle.click();
    await expect(toggle).toBeFocused();
    await expect(video).toHaveJSProperty('paused', true);
    await page.keyboard.press('Alt+l');
    expect(await page.evaluate(() => (window as any).shortcutReachedDocument)).toBe(true);
    await page.evaluate(() => {
      const state = window as any;
      const im = state.appImManager;
      const managers = im.managers;
      state.chatSwitches = [];
      im.managers = Object.create(managers, {
        dialogsStorage: {value: {getNextDialog: async(_: number, down: boolean) => {
          state.chatSwitches.push(down);
        }}}
      });
      state.restoreManagers = () => im.managers = managers;
    });
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Alt+ArrowUp');
    expect(await page.evaluate(() => {
      const state = window as any;
      state.restoreManagers();
      return state.chatSwitches;
    })).toEqual([true, false]);
    await page.keyboard.press('Enter');
    await expect(video).toHaveJSProperty('paused', false);
    expect(await page.evaluate(() => (window as any).composerKeys)).toEqual([]);
    for(const paused of [false, true]) {
      await video.hover();
      if(paused) await toggle.click();
      else {
        await bubble.getByRole('slider', {name: 'Playback position'}).hover();
        await page.mouse.down();
      }
      await expect(video).toHaveJSProperty('paused', true);
      await editRichSpoiler(bubble, true);
      await expect(bubble.locator('.is-seeking')).toHaveCount(0);
      await expect(video).toHaveJSProperty('paused', true);
      await editRichSpoiler(bubble, false);
      await expect(video).toHaveJSProperty('autoplay', !paused);
      await expect(video).toHaveJSProperty('paused', paused);
      if(!paused) {
        await video.hover();
        await page.mouse.up();
        await expect(video).toHaveJSProperty('paused', false);
        await expect(page.locator(VIEWER)).toHaveCount(0);
      }
    }
    await video.hover();
    await bubble.locator('.right-controls > :last-child').click();
    await page.waitForFunction(() => !!document.fullscreenElement);
    await video.evaluate((v) => {
      Object.defineProperty(v, 'error', {value: {code: 4, message: 'decode'}, configurable: true});
      v.dispatchEvent(new Event('error'));
    });
    await page.waitForFunction(() => !document.fullscreenElement);
    await expect(toggle).toHaveCount(0);
  });

  test('names the controls of a video', async({page}) => {
    await openInViewer(page, await findVideo(page));
    await page.waitForSelector(`${VIEWER} .ckin__player`, {timeout: 60_000});
    await page.waitForTimeout(500);
    await expectNoA11yViolations(page, VIEWER);
    expect(await page.locator(`${VIEWER} .ckin__player .left-controls .toggle`).getAttribute('aria-label')).toMatch(/^(Play|Pause)$/);
  });

  test('in full screen, Tab goes round the player\'s controls', async({page}) => {
    const message = await findVideo(page, {a11y: true});
    await page.locator('a.chatlist-chat').first().focus();
    await openInViewer(page, message);
    await page.waitForSelector(`${VIEWER} .ckin__player`, {timeout: 60_000});
    await expect.poll(() => page.evaluate((viewer) => !!document.activeElement?.closest(viewer), VIEWER)).toBe(true);
    await enterFullScreen(page);

    const stops = new Set<string>();
    for(let i = 0; i < 12; ++i) {
      await page.keyboard.press('Tab');
      stops.add(await page.evaluate(() => {
        const active = document.activeElement as HTMLElement;
        const label = active.getAttribute('aria-label') || active.getAttribute('title') || active.tagName;
        return document.fullscreenElement!.contains(active) || active === document.body ? label : 'OUT ' + label;
      }));
    }
    expect([...stops].filter((stop) => stop.startsWith('OUT ')), `the focus went: ${[...stops].join(', ')}`).toEqual([]);
    expect(stops.size, `the focus went round: ${[...stops].join(', ')}`).toBeGreaterThan(3);
  });

  async function enterFullScreen(page: Page) {
    const player = page.locator(`${VIEWER} .ckin__player`);
    // the controls of a narrow video are out of reach until shown
    await player.hover();
    await player.locator('.right-controls > :last-child').click();
    await page.waitForFunction(() => !!document.fullscreenElement, null, {timeout: 15_000});
  }

  async function findSubtitleVideo(page: Page, single = false) {
    const message = await findVideo(page, {a11y: true, download: !single, withSound: true, single, inlineVideo: single});
    test.skip(!await hasSourceModules(page), 'subtitle availability check needs a dev preview with source modules');
    const available = await page.evaluate(async() => {
      const load = window.__e2eLoadModule!;
      const {isOnDeviceSpeechAvailable} = await load('/src/lib/dictation/speechAvailability.ts');
      await (await load('/src/lib/dictation/tinyasr/serverCatalog.ts')).whenTinyAsrCatalogReady();
      return typeof AudioDecoder !== 'undefined' && isOnDeviceSpeechAvailable();
    });
    test.skip(!available, 'no on-device speech models for this browser or account');
    return message;
  }

  test('an inline video offers subtitles only in full screen and remembers their appearance', async({page}) => {
    test.setTimeout(4 * 60_000);
    const message = await findSubtitleVideo(page, true);
    await openMessage(page, message);
    const host = page.locator(`#column-center .bubble[data-mid="${message.mid}"] .media-video-mini`);
    await startInlineVideo(host);
    await host.hover();
    const fullScreen = host.locator('.right-controls > :last-child');
    await expect(fullScreen).toBeVisible({timeout: 60_000});
    const cc = host.locator('.ckin__cc');
    await expect(cc).toHaveCount(0);
    await fullScreen.press('Enter');
    await expect(cc).toBeVisible();
    await cc.press('Enter');
    const menu = host.locator('.ckin__cc-menu.active:not(.btn-menu-submenu)');
    const appearance = menu.getByRole('menuitem', {name: 'Appearance'});
    const styles = host.locator('.ckin__cc-menu.btn-menu-submenu.active');
    const textColor = styles.getByRole('menuitem', {name: /Text Color/});
    await expect(menu.getByRole('menuitem', {name: /Text Color/})).toHaveCount(0);
    await appearance.click();
    await expect(appearance).toHaveAttribute('aria-expanded', 'true');
    await textColor.click();
    await expect(textColor).toHaveAttribute('aria-expanded', 'true');
    await host.getByRole('menuitemradio', {name: 'Yellow'}).click();
    await expect(menu).toHaveCount(0);
    for(const modifier of ['Control', 'Meta', 'Alt', 'Shift']) {
      await page.keyboard.press(`${modifier}+c`);
      await expect(cc).toHaveAttribute('aria-pressed', 'false');
    }
    await page.keyboard.down('c');
    await page.keyboard.down('c');
    await page.keyboard.up('c');
    await expect(cc).toHaveAttribute('aria-pressed', 'true');
    const layer = host.locator('.ckin__subtitle-layer');
    await expect(layer).toHaveCSS('--subtitle-color', 'yellow');
    await page.keyboard.press('c');
    await expect(cc).toHaveAttribute('aria-pressed', 'false');
    await expect(layer).toHaveCount(0);
    await cc.press('c');
    await page.evaluate(() => document.exitFullscreen());
    await expect(cc).toHaveCount(0);
    await expect(layer).toHaveCount(0);
    await expect(fullScreen).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cc).toHaveAttribute('aria-pressed', 'true');
    await expect(layer).toHaveCount(1);
    await cc.press('c');
    await page.evaluate(() => document.exitFullscreen());
    await expect(cc).toHaveCount(0);
    await fullScreen.press('Enter');
    await expect(cc).toHaveAttribute('aria-pressed', 'false');
    await expect(layer).toHaveCount(0);
    await cc.press('Space');
    await appearance.press('Enter');
    await expect(textColor).toContainText('Yellow');
    await styles.getByRole('menuitem', {name: 'Reset Appearance'}).click();
    await cc.press('Space');
    await appearance.press('Enter');
    await expect(textColor).toContainText('White');
  });

  test('the subtitle options stay inside full screen and Escape returns to the player', async({page}) => {
    test.setTimeout(4 * 60_000);
    const message = await findSubtitleVideo(page);
    await openInViewer(page, message);
    const player = page.locator(`${VIEWER} .ckin__player`);
    const cc = player.locator('.ckin__cc');
    await expect(cc).toBeVisible({timeout: 60_000});
    await enterFullScreen(page);
    await cc.focus();
    await page.keyboard.press('Space');
    const menu = player.locator('.ckin__cc-menu.active:not(.btn-menu-submenu)');
    await expect(menu.getByRole('menuitemcheckbox')).toBeFocused();
    await expectNoA11yViolations(page, '.ckin__cc-menu.active');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    const options = player.locator('.btn-menu-submenu.active');
    const search = options.getByRole('textbox');
    await expect(search).toBeFocused();
    await page.keyboard.press('c');
    await expect(search).toHaveValue('c');
    await expect(cc).toHaveAttribute('aria-pressed', 'false');
    await search.clear();
    await expectNoA11yViolations(page, '.btn-menu-submenu.active');
    const languages = options.getByRole('menuitemradio');
    const name = (await languages.last().getAttribute('aria-label'))!;
    await search.fill('000000');
    await expect(languages).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(search).toBeFocused();
    await search.fill(name);
    await expect(languages.first()).toHaveAccessibleName(name);
    await page.keyboard.press('ArrowDown');
    await expect(languages.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const size = options.getByRole('menuitem', {name: /Text Size/});
    await expect(size).toBeFocused();
    await expectNoA11yViolations(page, '.ckin__cc-menu.btn-menu-submenu.active');
    await page.keyboard.press('ArrowRight');
    await expect(options.getByRole('menuitemradio', {checked: true})).toHaveAccessibleName('100%');
    await page.keyboard.press('ArrowLeft');
    await expect(size).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu.getByRole('menuitem', {name: 'Appearance'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(cc).toBeFocused();
  });

  // A picture's URL can be gone by the time the viewer shows it (revoked, or its cache entry evicted): the worker is
  // made to hand out a dead URL for one photo until the viewer drops that photo's cache entry.
  test('asks anew for a picture whose URL is gone, rather than showing nothing', async({page}) => {
    const {photo} = await openChatPhoto(page, {photos: 2});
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
    if(!key) return;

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
    const message = await findVideo(page, {download: true});
    const openedPoint = !await hasSourceModules(page) ? await openMessage(page, message) : undefined;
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
    await openInViewer(page, message, openedPoint);
    const opened = await page.evaluate(() => window.viewerPictures);
    expect(opened, 'what the slide shows until the video plays').toEqual(['a picture']);
  });

  test('a double click on a photo still being prepared opens one viewer', async({page}) => {
    const {photo} = await openChatPhoto(page);
    await page.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = async function(this: HTMLImageElement) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        return decode.call(this);
      };
    });
    await page.mouse.click(photo.x, photo.y, {clickCount: 2});
    await expect(page.locator(`${VIEWER} .media-viewer-mover.center`)).toHaveCount(1);
    await expect(page.locator('.media-viewer-whole')).toHaveCount(1);
  });

  // The player's M is M alone: held with Cmd it minimizes the window on a Mac, which the player took for itself and muted the video.
  test('leaves M held with Ctrl, Cmd or Alt to the browser, and takes it alone', async({page}) => {
    await openInViewer(page, await findVideo(page));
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

  test('opens and closes smoothly along the shared flight clock without flashing a blank or premature frame', async({page}) => {
    const {photo} = await openChatPhoto(page);
    const fullMotion = await page.evaluate(() => (window as any).liteMode.getAnimationLevel() === 2);
    test.skip(!fullMotion, 'flight animation requires full motion (animation level 2)');

    type FlightFrame = {
      active: boolean,
      centered: boolean,
      closing: boolean,
      progress: number,
      opacity: number,
      imgReady: boolean,
      decoding: string,
      objectFit: string,
      overflow: string,
      left: string,
      top: string,
      cx: number,
      cy: number
    };
    const record = () => page.evaluate(() => {
      const state = window as any;
      state.__flightFrames = [] as FlightFrame[];
      state.__flightRan = [] as string[];
      state.__flightRecording = true;
      state.__onFlightRun = (event: TransitionEvent) => {
        if((event.target as HTMLElement)?.classList?.contains('media-viewer-mover-wrapper')) {
          state.__flightRan.push(event.propertyName);
        }
      };
      document.addEventListener('transitionrun', state.__onFlightRun, true);
      const sample = () => {
        const whole = document.querySelector('.media-viewer-whole');
        const wrapper = whole?.querySelector<HTMLElement>('.media-viewer-mover-wrapper');
        const mover = wrapper?.querySelector<HTMLElement>('.media-viewer-mover');
        if(whole && wrapper && mover) {
          const media = mover.querySelector<HTMLImageElement | HTMLCanvasElement>('img, canvas');
          const moverStyle = getComputedStyle(mover);
          const rect = mover.getBoundingClientRect();
          state.__flightFrames.push({
            active: whole.classList.contains('active'),
            centered: mover.classList.contains('center'),
            closing: wrapper.classList.contains('is-closing'),
            progress: parseFloat(getComputedStyle(wrapper).getPropertyValue('--media-flight-progress')),
            opacity: parseFloat(moverStyle.opacity),
            imgReady: media ? (media instanceof HTMLCanvasElement ? media.width > 0 : media.complete && media.naturalWidth > 0) : false,
            decoding: media instanceof HTMLImageElement ? media.decoding : '',
            objectFit: media ? getComputedStyle(media).objectFit : '',
            overflow: moverStyle.overflow,
            left: mover.style.left,
            top: mover.style.top,
            cx: rect.left + rect.width / 2,
            cy: rect.top + rect.height / 2
          });
        }
        if(state.__flightRecording) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const finish = () => page.evaluate((): {frames: FlightFrame[], ran: string[]} => {
      const state = window as any;
      state.__flightRecording = false;
      document.removeEventListener('transitionrun', state.__onFlightRun, true);
      return {frames: state.__flightFrames, ran: state.__flightRan};
    });

    await record();
    await page.mouse.click(photo.x, photo.y);
    await expect(page.locator(`${VIEWER} .media-viewer-mover.center`)).toHaveCount(1, {timeout: 15_000});
    await page.waitForTimeout(100);
    const {frames: openFrames, ran: openRan} = await finish();

    const preparing = openFrames.filter((frame) => !frame.active);
    expect(preparing.every((frame) => frame.opacity === 0), 'preparing frames must stay hidden before reveal').toBe(true);

    const activeFrames = openFrames.filter((frame) => frame.active);
    expect(activeFrames.length).toBeGreaterThan(0);
    expect(openRan, 'opening ran the shared flight clock transition').toContain('--media-flight-progress');

    const firstCentered = activeFrames.find((frame) => frame.centered);
    expect(firstCentered, 'the viewer settled into .center').toBeTruthy();
    const expectOnPath = (frame: FlightFrame, label: string) => {
      const expectedX = photo.x * (1 - frame.progress) + firstCentered!.cx * frame.progress;
      const expectedY = photo.y * (1 - frame.progress) + firstCentered!.cy * frame.progress;
      expect(Math.hypot(frame.cx - expectedX, frame.cy - expectedY), label).toBeLessThan(15);
    };
    const expectSettledStyles = (frame: FlightFrame, phase: string) => {
      expect(frame.decoding, `${phase} avoids async image decoding flashes`).not.toBe('async');
      expect(frame.objectFit, `${phase} keeps the settled object-fit`).toBe(firstCentered!.objectFit);
      expect(frame.overflow, `${phase} keeps the settled overflow`).toBe(firstCentered!.overflow);
      expect(frame.left, `${phase} shares the settled left anchor`).toBe(firstCentered!.left);
      expect(frame.top, `${phase} shares the settled top anchor`).toBe(firstCentered!.top);
    };
    expect(firstCentered!.decoding, 'settled viewer image avoids async decoding flashes').not.toBe('async');
    const openInFlight = activeFrames.filter((frame) => !frame.centered);
    for(const frame of openInFlight) {
      expect(frame.imgReady, 'every opening flight frame shows a decoded picture').toBe(true);
      expect(frame.opacity, 'every opening flight frame is opaque').toBe(1);
      expectSettledStyles(frame, 'opening flight');
      expectOnPath(frame, 'every opening flight frame tracks its flight progress');
    }

    await record();
    await page.keyboard.press('Escape');
    await expect(page.locator('.media-viewer-whole')).toHaveCount(0, {timeout: 15_000});
    const {frames: rawCloseFrames, ran: closeRan} = await finish();
    const closeFrames = rawCloseFrames.filter((frame) => frame.closing);
    expect(closeRan, 'closing ran the shared flight clock transition').toContain('--media-flight-progress');
    expect(closeFrames.length, 'closing sampled flight frames').toBeGreaterThan(0);
    for(const frame of closeFrames) {
      expect(frame.opacity, 'every closing flight frame stays opaque').toBe(1);
      expectSettledStyles(frame, 'closing flight');
      expectOnPath(frame, 'every closing flight frame tracks its flight progress');
    }
  });
});

async function openChatPhoto(page: Page, {photos = 1, query = ''}: {photos?: number, query?: string} = {}) {
  await page.goto(`/?noSharedWorker=1${query}`);
  await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
  const found = await findMessage(page, 'photo', {photos});
  test.skip(!found, `no chat with ${photos} photo(s) in the recent chats of this account`);
  if(!found) throw new Error('unreachable');
  const photo = await openPhoto(page, found);
  return {found, photo};
}

async function openPhoto(page: Page, message: Parameters<typeof openMessage>[1]) {
  const point = await openMessage(page, message);
  // A click before the photo has loaded cancels its download instead of opening the viewer.
  const preloader = page.locator(`#column-center [data-mid="${message.mid}"] .preloader-container`).first();
  if(await preloader.evaluateAll(([el]) => el?.classList.contains('manual'))) await preloader.click();
  await preloader.waitFor({state: 'detached', timeout: 60_000});
  return point;
}

async function startInlineVideo(host: Locator) {
  const play = host.locator('.inline-video-play');
  if(!await play.isVisible()) return false;
  await play.press('Enter');
  return true;
}

async function findVideo(page: Page, {a11y = false, single = false, download = false, withSound = false, inlineVideo = false} = {}) {
  await page.goto('/?noSharedWorker=1' + (a11y ? '&a11y=1' : '') + (inlineVideo ? '&inlineVideo=1' : ''));
  await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
  const message = await page.evaluate(async({single, download, withSound}) => {
    const managers = (window as any).appImManager.managers;
    const {dialogs} = await managers.dialogsStorage.getDialogs({filterId: 0, limit: 30});
    for(const {peerId} of dialogs) {
      const result = await managers.appMessagesManager.getHistory({peerId, inputFilter: {_: 'inputMessagesFilterVideo'}, limit: 10}).catch((): undefined => undefined);
      for(const mid of result?.history || []) {
        const candidate = await managers.appMessagesManager.getMessageByPeer(peerId, mid);
        if(single && candidate?.grouped_id) continue;
        const doc = candidate?.media?.document;
        if(withSound && doc?.attributes.some((attr: any) => attr._ === 'documentAttributeVideo' && attr.pFlags.nosound)) continue;
        if(doc?.type === 'video' && (doc.size < 5e6 || (!download && doc.supportsStreaming)) &&
          doc.thumbs?.some((thumb: any) => thumb._ === 'photoSize') && !candidate.media.pFlags.spoiler) {
          return candidate;
        }
      }
    }
  }, {single, download, withSound});
  test.skip(!message, 'no suitable video with a thumbnail in the recent chats of this account');
  return message;
}

async function openInViewer(page: Page, message: any, openedPoint?: {x: number, y: number}) {
  if(await hasSourceModules(page)) {
    return page.evaluate(async(message) => {
      const {default: AppMediaViewer} = await window.__e2eLoadModule!('/src/components/mediaViewer/index.ts');
      new AppMediaViewer()
      .setSearchContext({peerId: message.peerId, inputFilter: {_: 'inputMessagesFilterVideo'}, useSearch: false})
      .openMedia({message});
    }, message);
  }

  const bubble = page.locator(`#column-center [data-mid="${message.mid}"]`).first();
  let point = openedPoint;
  if(!point && !await bubble.isVisible().catch(() => false)) {
    point = await openMessage(page, message);
  }
  const host = bubble.locator('.media-video-mini').first();
  if(await host.count()) {
    await startInlineVideo(host);
    await host.click();
  } else {
    point ??= await openMessage(page, message);
    await page.mouse.click(point.x, point.y);
  }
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
