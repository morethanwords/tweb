import {expect, type Page} from '@playwright/test';
import {PNG} from 'pngjs';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {MemoryProbe} from './memory.helpers';

/*
 * What a message's spoilers and custom emoji cost is the pixels of the canvases they are drawn on. A message taller
 * than a band (1920 css px) has them only for the bands near what its scrollable shows - the screen, and a screen
 * more above and below - not for all of it: with a screen of 400 px that is never more than two bands, and never
 * less than the screen itself. A spoiler under no drawn canvas stays hidden. What is drawn does not depend on the
 * bands: a band that stays near keeps its picture, one that comes near again shows it at once, an emoji on the line
 * between two is whole, a reveal is one circle from one moment, and the emoji are loaded as soon as any part of the
 * box is in view. The sandbox page is only a host with the app's modules; the message stands in a scrollable of its
 * own and is scrolled for real. A canvas of a pixel holds nothing: it is the least a canvas a worker draws on can be
 * shown at.
 */

const BAND = 1920;
const SCREEN = 400;
const WIDTH = 300;

/** The pixels kept may be no more than those of the two bands a screen and a screen around it meet */
const budget = (dpr: number) => 2 * BAND * WIDTH * dpr * dpr;
/** and no fewer than those of the screen */
const shown = (dpr: number) => SCREEN * WIDTH * dpr * dpr;

/** A reveal the page sends a band, as the probe keeps it */
type SentUnwrap = {id: number, startTime: number};

type Probe = {
  pixels: () => number,
  dpr: number,
  height: () => number,
  opacity?: (index: number) => string,
  // * by band, the pixels the page last gave the compositor
  tileSizes?: () => number[],
  sent?: () => {glyphs: number[], unwraps: SentUnwrap[], resets: number},
  // * how long the worker is told a reveal takes, instead of what the page says
  revealFor?: (duration: number) => void
};
declare global {
  interface Window {
    tallCanvasProbe: Probe;
    tallEmojiRenderer: any;
    tallScrollable: HTMLElement;
  }
}

const pixels = (page: Page) => page.evaluate(() => window.tallCanvasProbe.pixels());
const probeSize = (page: Page) => page.evaluate(() => ({dpr: window.tallCanvasProbe.dpr, height: window.tallCanvasProbe.height()}));
const scrollTo = (page: Page, top: number) => page.evaluate((top) => window.tallScrollable.scrollTop = top, top);
const tileSize = (page: Page, index: number) => page.evaluate((index) => window.tallCanvasProbe.tileSizes()[index], index);

const skipSpoilerOverlay = (browserName: string) => test.skip(browserName === 'firefox', 'the chat puts no overlay over a spoiler in Firefox (mountMessageSpoilerOverlay)');
const skipWorkerEmoji = (browserName: string) => test.skip(browserName === 'webkit', 'Safari\'s custom emoji are drawn on the page');

/** From now on every size given to a canvas, once it is given, goes to `window.onCanvasSize` */
const watchCanvasSizes = (page: Page) => page.evaluate(() => {
  for(const name of ['width', 'height']) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, name);
    Object.defineProperty(HTMLCanvasElement.prototype, name, {...descriptor, set(this: HTMLCanvasElement, value: number) {
      descriptor.set.call(this, value);
      (window as any).onCanvasSize?.(this);
    }});
  }
});

/** The first band goes far, and comes near again with the screen at `back` */
async function sendFirstBandAway(page: Page, back: number) {
  await scrollTo(page, 3 * BAND);
  await expect.poll(() => tileSize(page, 0)).toBe(0);
  await scrollTo(page, back);
  await expect.poll(() => tileSize(page, 0)).toBeGreaterThan(0);
}

/** A scrollable of SCREEN x WIDTH on the page, at its top left, for the fixture to put its box in */
const mountScrollable = (page: Page) => page.evaluate(([width, height]) => {
  const scrollable = window.tallScrollable = document.createElement('div');
  scrollable.className = 'scrollable';
  scrollable.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;overflow:auto;background:white;z-index:10000;`;
  document.body.append(scrollable);
}, [WIDTH, SCREEN]);

/** What the page shows at a point, red or blue: the worker's canvas cannot be read from the page */
async function colorAt(page: Page, x: number, y: number) {
  const [r, g, b] = PNG.sync.read(await page.screenshot({clip: {x, y, width: 1, height: 1}, scale: 'css'})).data;
  return r > 200 && g < 60 && b < 60 ? 'red' : b > 200 && r < 60 && g < 60 ? 'blue' : 'other';
}

/** An emoji of the worker-drawn renderer at `top` css px from the box's top, its frames given straight to the compositor */
const EMOJI = {left: 40, size: 32};
async function putWorkerEmoji(page: Page, top: number) {
  await page.evaluate(async([top, left, size]) => {
    const {default: compositor} = await window.e2eImport('/src/lib/customEmoji/compositorMessagePort.ts');
    const renderer = window.tallEmojiRenderer;
    const channel = new MessageChannel();
    compositor.invokeCompositorVoid('decodePort', {workerId: 9999}, [channel.port2]);
    const reqId = 777777;
    compositor.invokeCompositorVoid('attachGroup', {rendererId: renderer.rendererId, groupId: 'test', playerReqId: reqId, textColored: false, skipFade: true});
    compositor.invokeCompositorVoid('setOffsets', {batch: [{rendererId: renderer.rendererId, groups: [{groupId: 'test', offsets: [top, left, size]}]}]});
    (window as any).sendEmojiFrame = (color: string) => {
      const frame = new OffscreenCanvas(64, 64);
      const context = frame.getContext('2d');
      context.fillStyle = color;
      context.fillRect(0, 0, 64, 64);
      const bitmap = frame.transferToImageBitmap();
      channel.port1.postMessage({reqId, frame: bitmap}, [bitmap]);
    };
  }, [top, EMOJI.left, EMOJI.size]);
}

const sendEmojiFrame = (page: Page, color: string) => page.evaluate((color) => (window as any).sendEmojiFrame(color), color);

/** Its emoji all held still: the compositor draws nothing anew for it */
const holdWorkerEmoji = (page: Page) => page.evaluate(() => {
  const renderer = window.tallEmojiRenderer;
  renderer.updateSuspended = () => {};
  renderer.sendCompositor('suspendRenderer', {suspended: true});
});

test.beforeEach(async({page}) => {
  await preparePopupSandbox(page, false);
});

/**
 * A message with a spoiler at its top and one at its bottom, five hundred lines apart, under the app's overlay - or
 * (`whole`) five hundred lines spoiled whole; `after` px of something else below it
 */
/**
 * A message of spoilers over a box of 500 lines: a spoiler of a line at the top and one at the bottom, or (`whole`) one
 * over all of it, with `after` px below; drawn by the spoiler worker, or (`onPage`) on the page, as a browser without
 * one draws it; as wide as the scrollable, or `width`
 */
async function mountSpoilerMessage(page: Page, {whole = false, after = 0, onPage = false, width = 0} = {}) {
  await mountScrollable(page);
  await page.evaluate(async([whole, after, onPage, width]) => {
    if(onPage) {
      const {default: BluffSpoilerController} = await window.e2eImport('/src/components/bluffSpoilerController.ts');
      (BluffSpoilerController as any).workerSimSupported = false;
    }

    // * what the page tells the spoiler worker: the canvases' sizes, the letters it sends, the reveals
    const sizes = new Map<number, number>();
    const glyphs: number[] = [];
    const unwraps: SentUnwrap[] = [];
    let resets = 0, revealFor: number;
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(this: Worker, message: any, ...rest: any[]) {
      if(message?.type === 'overlay-unwrap' && revealFor) message = {...message, duration: revealFor};
      if(message?.type === 'overlay-update') sizes.set(message.id, message.width * message.height > 1 ? message.width * message.height : 0);
      if(message?.type === 'overlay-detach') sizes.delete(message.id);
      if(message?.type === 'overlay-glyphs') glyphs.push(message.id);
      if(message?.type === 'overlay-unwrap') unwraps.push({id: message.id, startTime: message.startTime});
      if(message?.type === 'overlay-reset') ++resets;
      return (postMessage as any).call(this, message, ...rest);
    };

    const {createMessageSpoilerOverlay} = await window.e2eImport('/src/components/messageSpoilerOverlay/index.tsx');
    const {default: HotReloadGuardProvider} = await window.e2eImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
    const {default: wrapRichText} = await window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');

    const top = 'top secret', bottom = 'bottom secret';
    const text = whole ? ('a'.repeat(30) + '\n').repeat(500) : top + '\na'.repeat(500) + '\n' + bottom;
    const message = document.createElement('div');
    message.className = 'message spoilers-container';
    message.style.cssText = 'position:relative;font:16px/20px sans-serif;white-space:pre-wrap;' + (width ? `width:${width}px;` : '');
    message.append(wrapRichText(text, {entities: whole ? [{_: 'messageEntitySpoiler', offset: 0, length: text.length}] : [
      {_: 'messageEntitySpoiler', offset: 0, length: top.length},
      {_: 'messageEntitySpoiler', offset: text.length - bottom.length, length: bottom.length}
    ]}));
    const below = document.createElement('div');
    below.style.height = after + 'px';
    window.tallScrollable.append(message, below);

    const overlay = createMessageSpoilerOverlay({mid: 1, messageElement: message, animationGroup: 'chat'}, HotReloadGuardProvider);
    message.append(overlay.element);

    const spoilers = () => Array.from(message.querySelectorAll<HTMLElement>('.spoiler-text'));
    window.tallCanvasProbe = {
      // * the worker's canvases, or the page's where the page draws the spoilers itself
      pixels: () => {
        let sum = 0;
        if(sizes.size) sizes.forEach((value) => sum += value);
        else overlay.element.querySelectorAll('canvas').forEach((canvas: HTMLCanvasElement) => sum += canvas.width * canvas.height);
        return sum;
      },
      dpr: Math.min(2, window.devicePixelRatio),
      height: () => message.offsetHeight,
      tileSizes: () => Array.from(sizes.values()),
      opacity: (index) => getComputedStyle(spoilers().slice(index)[0]).opacity,
      sent: () => ({glyphs: glyphs.slice(), unwraps: unwraps.slice(), resets}),
      revealFor: (duration) => revealFor = duration
    };
  }, [whole, after, onPage, width] as const);

  return probeSize(page);
}

/**
 * A renderer of custom emoji over a box 10000 px tall: a message's drawn by a worker, the field's drawn on the page, or
 * (`message`) a message's drawn on the page, as Safari draws it (`noOffscreenCanvas`)
 */
async function mountEmojiRenderer(page: Page, kind: 'offscreen' | 'page' | 'message', {height = 10000} = {}) {
  if(kind === 'message') {
    await page.addInitScript(() => localStorage.setItem('noOffscreenCanvas', '1'));
    await preparePopupSandbox(page, false);
  }

  await mountScrollable(page);
  await page.evaluate(async([kind, height]) => {
    const {CustomEmojiRendererElement} = await window.e2eImport('/src/lib/customEmoji/renderer.ts');
    const {default: compositor} = await window.e2eImport('/src/lib/customEmoji/compositorMessagePort.ts');

    // * the sizes the page gives the compositor's canvases of a renderer, the last ones
    let sizes: number[] = [];
    const invoke = compositor.invokeCompositorVoid.bind(compositor);
    compositor.invokeCompositorVoid = (method: string, payload: any, transfer?: Transferable[]) => {
      if(method === 'resizeRenderer') {
        sizes = (payload.tiles || [payload]).map(({width, height}: {width: number, height: number}) => width * height > 1 ? width * height : 0);
      }

      return invoke(method, payload, transfer);
    };

    // * the one drawn on the page gets the pixel ratio a player gives it
    const renderer = window.tallEmojiRenderer = CustomEmojiRendererElement.create({isSelectable: kind === 'page'});
    if(!renderer.offscreen) renderer.canvas.dpr = window.devicePixelRatio;

    const box = document.createElement('div');
    box.style.cssText = `position:relative;height:${height}px;`;
    box.append(renderer);
    window.tallScrollable.append(box);

    const canvasSizes = () => Array.from(renderer.querySelectorAll('canvas'), (canvas: HTMLCanvasElement) => canvas.width * canvas.height);
    window.tallCanvasProbe = {
      pixels: () => (renderer.offscreen ? sizes : canvasSizes()).reduce((sum, value) => sum + value, 0),
      dpr: renderer.canvas.dpr,
      height: () => box.offsetHeight,
      tileSizes: () => renderer.offscreen ? sizes : canvasSizes()
    };
  }, [kind, height] as const);

  return probeSize(page);
}

test('a tall message keeps its spoilers\' pixels only near the screen, and a spoiler under none stays hidden', async({page, browserName}) => {
  skipSpoilerOverlay(browserName);

  const {dpr, height} = await mountSpoilerMessage(page);
  expect(height).toBeGreaterThan(4 * BAND);

  // * at the top: the first spoiler drawn over, the last one far and hidden
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  await page.waitForTimeout(600); // * the text under a drawn spoiler is let show 400 ms after it is drawn
  expect(await pixels(page)).toBeLessThanOrEqual(budget(dpr));
  expect(await page.evaluate(() => window.tallCanvasProbe.opacity(-1))).toBe('0');

  // * at the bottom: the other way round
  await scrollTo(page, height);
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  await page.waitForTimeout(600);
  expect(await pixels(page)).toBeLessThanOrEqual(budget(dpr));
  expect(await page.evaluate(() => window.tallCanvasProbe.opacity(0))).toBe('0');

  // * in the middle, far from both
  await scrollTo(page, Math.round(height / 2));
  await page.waitForTimeout(600);
  expect(await pixels(page)).toBeLessThanOrEqual(budget(dpr));
});

test('a tap reveals every band of a tall message from one moment, and a band that came back has its letters anew', async({page, browserName}) => {
  skipSpoilerOverlay(browserName);
  test.setTimeout(90_000);

  const {dpr, height} = await mountSpoilerMessage(page);
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));

  const tapTop = async() => {
    const box = await page.locator('.spoiler-text').first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };

  await tapTop();
  await expect.poll(() => page.evaluate(() => window.tallCanvasProbe.sent().glyphs.length)).toBe(1);
  const {glyphs: [first], unwraps} = await page.evaluate(() => window.tallCanvasProbe.sent());
  // * one a canvas, every one from the same moment
  expect(unwraps.length).toBeGreaterThan(1);
  expect(typeof(unwraps[0].startTime)).toBe('number');
  expect(new Set(unwraps.map(({startTime}) => startTime)).size).toBe(1);

  // * the first band goes far and comes back, and the spoiler closes again (open, it stays so for ten seconds)
  await scrollTo(page, Math.round(height / 2));
  await page.waitForTimeout(600);
  await scrollTo(page, 0);
  await expect.poll(() => page.evaluate(() => window.tallCanvasProbe.sent().resets), {timeout: 40_000}).toBeGreaterThan(0);

  await tapTop();
  await expect.poll(() => page.evaluate(() => window.tallCanvasProbe.sent().glyphs)).toEqual([first, first]);
});

test('a band of a tall message that stays near the screen keeps its spoiler canvas as the next one comes near, at a width of no whole pixels (drawn on the page)', async({page, browserName}) => {
  skipSpoilerOverlay(browserName);

  const {dpr} = await mountSpoilerMessage(page, {whole: true, onPage: true, width: WIDTH - 20.5});
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));

  // * a size given to a canvas clears it, the one it has too: what the first band's canvas is given from now on
  await watchCanvasSizes(page);
  await page.evaluate(() => {
    const writes = (window as any).canvasSizeWrites = new Map<HTMLCanvasElement, number>();
    (window as any).onCanvasSize = (canvas: HTMLCanvasElement) => writes.set(canvas, (writes.get(canvas) ?? 0) + 1);
  });

  // * the screen and a screen around it reach into the second band
  await scrollTo(page, BAND - SCREEN);
  await expect.poll(() => page.evaluate(() => window.tallScrollable.querySelectorAll('canvas')[1]?.width ?? 0)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).canvasSizeWrites.get(window.tallScrollable.querySelector('canvas')) ?? 0)).toBe(0);
});

test('a reveal over several bands of a tall spoiler measures its letters once', async({page, browserName}) => {
  skipSpoilerOverlay(browserName);

  await mountSpoilerMessage(page, {whole: true});
  await scrollTo(page, BAND - SCREEN);
  await expect.poll(() => page.evaluate(() => window.tallCanvasProbe.tileSizes().filter(Boolean).length)).toBe(2);

  // * every piece of text measured, by the text node and where in it
  await page.evaluate(() => {
    const measured = (window as any).measuredRanges = [] as string[];
    const nodes = new Map<Node, number>();
    const getClientRects = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function(this: Range) {
      if(!nodes.has(this.startContainer)) nodes.set(this.startContainer, nodes.size);
      measured.push(nodes.get(this.startContainer) + ':' + this.startOffset + ':' + this.endOffset);
      return getClientRects.call(this);
    };
  });

  await page.mouse.click(40, SCREEN / 2);
  // * the letters of each band near the screen
  await expect.poll(() => page.evaluate(() => window.tallCanvasProbe.sent().glyphs.length)).toBe(2);
  const {measured, distinct} = await page.evaluate(() => {
    const measured: string[] = (window as any).measuredRanges;
    return {measured: measured.length, distinct: new Set(measured).size};
  });
  expect(measured).toBeGreaterThan(0);
  expect(measured).toBe(distinct);
});

for(const kind of ['offscreen', 'page'] as const) {
  const drawn = kind === 'offscreen' ? 'by a worker' : 'on the page';

  test(`a tall message keeps its custom emoji's pixels only near the screen (drawn ${drawn})`, async({page, browserName}) => {
    if(kind === 'offscreen') skipWorkerEmoji(browserName);

    const {dpr, height} = await mountEmojiRenderer(page, kind);
    expect(dpr).toBeGreaterThan(0);

    for(const top of [0, Math.round(height / 2), height]) {
      await scrollTo(page, top);
      await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
      await page.waitForTimeout(300); // * a band left behind gives its pixels back once the observer has said
      expect(await pixels(page)).toBeLessThanOrEqual(budget(dpr));
    }
  });

  test(`the custom emoji of a tall message are loaded as any part of it comes into view (drawn ${drawn})`, async({page, browserName}) => {
    if(kind === 'offscreen') skipWorkerEmoji(browserName);

    const {height} = await mountEmojiRenderer(page, kind);
    await scrollTo(page, height);
    await page.waitForTimeout(300);

    // * what the load waits for: something in view
    const watched = await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      const {default: CustomEmojiElement} = await window.e2eImport('/src/lib/customEmoji/element.ts');
      getMockManagers().override({appEmojiManager: {getCachedCustomEmojiDocuments: (): any[] => []}});

      const element = CustomEmojiElement.create('1');
      return new Promise<boolean>((resolve) => {
        window.tallEmojiRenderer.add({
          addCustomEmojis: new Map([['1', new Set([element])]]),
          lazyLoadQueue: {push: ({div}: {div: HTMLElement}) => {
            const rect = div.getBoundingClientRect();
            const view = div.closest('.scrollable').getBoundingClientRect();
            resolve(rect.top < view.bottom && rect.bottom > view.top && rect.width > 0);
          }}
        });
      });
    });
    expect(watched).toBe(true);
  });
}

test('a band of a tall message that stays near the screen keeps its custom emoji as the next one comes near (drawn on the page)', async({page}) => {
  const {dpr} = await mountEmojiRenderer(page, 'message');
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  await putPageEmoji(page, 100);

  // * its player paused, and a mark beside it on the first band, as a frame drawn there before leaves it: nothing draws
  // * the band anew
  await page.evaluate(() => {
    for(const player of window.tallEmojiRenderer.playersSynced.values()) player.pause();
    const context = window.tallEmojiRenderer.canvas.getContext('2d');
    context.fillStyle = '#00f';
    context.fillRect(200, 0, 10, 10);
  });

  // * the second band comes near, the first stays
  await scrollTo(page, BAND - SCREEN);
  await expect.poll(() => tileSize(page, 1)).toBeGreaterThan(0);
  expect(await page.evaluate(() => Array.from(window.tallEmojiRenderer.canvas.getContext('2d').getImageData(205, 5, 1, 1).data))).toEqual([0, 0, 255, 255]);
});

test('a band of a tall message that comes near the screen again shows its custom emoji at once, held still (drawn by a worker)', async({page, browserName}) => {
  skipWorkerEmoji(browserName);

  const {dpr} = await mountEmojiRenderer(page, 'offscreen');
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));

  const top = 100;
  await putWorkerEmoji(page, top);
  await sendEmojiFrame(page, '#f00');
  const x = EMOJI.left + EMOJI.size / 2, y = top + EMOJI.size / 2;
  await expect.poll(() => colorAt(page, x, y)).toBe('red');
  await holdWorkerEmoji(page);

  await sendFirstBandAway(page, 0);
  await expect.poll(() => colorAt(page, x, y), {timeout: 2000}).toBe('red');
});

test('a band of a tall message that comes near the screen leaves the others as they are, held still (drawn by a worker)', async({page, browserName}) => {
  skipWorkerEmoji(browserName);

  const {dpr} = await mountEmojiRenderer(page, 'offscreen');
  // * an emoji near the first band's end, in view while the second band is still far (a screen below the screen)
  const top = BAND - 520, from = BAND - SCREEN - 420;
  await scrollTo(page, from);
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  expect(await tileSize(page, 1)).toBe(0);

  await putWorkerEmoji(page, top);
  await sendEmojiFrame(page, '#f00');
  const x = EMOJI.left + EMOJI.size / 2;
  await expect.poll(() => colorAt(page, x, top - from + EMOJI.size / 2)).toBe('red');

  // * held still, a frame comes that it does not draw
  await holdWorkerEmoji(page);
  await sendEmojiFrame(page, '#00f');
  await page.waitForTimeout(300);
  expect(await colorAt(page, x, top - from + EMOJI.size / 2)).toBe('red');

  // * the second band comes near
  const to = from + 50;
  await scrollTo(page, to);
  await expect.poll(() => tileSize(page, 1)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(await colorAt(page, x, top - to + EMOJI.size / 2)).toBe('red');
});

/** An emoji of a message drawn on the page at `top` css px from the box's top, its player playing a red frame */
/**
 * An emoji at `top` of the box of a renderer drawn on the page, drawn with its player playing: faded in, or (`fading`)
 * once, at the start of its fade over a placeholder, its player paused there
 */
async function putPageEmoji(page: Page, top: number, {fading = false} = {}) {
  await page.evaluate(async([top, left, size, fading]) => {
    const {default: CustomEmojiElement} = await window.e2eImport('/src/lib/customEmoji/element.ts');
    const renderer = window.tallEmojiRenderer;
    const source = document.createElement('canvas');
    source.width = source.height = 64;
    const context = source.getContext('2d');
    context.fillStyle = '#f00';
    context.fillRect(0, 0, 64, 64);
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = source.captureStream();
    await video.play();
    while(video.readyState < 2) await new Promise((resolve) => setTimeout(resolve, 20));

    const element = CustomEmojiElement.create('1');
    element.style.cssText = `position:absolute;top:${top}px;left:${left}px;width:${size}px;height:${size}px;display:block;`;
    renderer.parentElement.append(element);
    const elements = new Set([element]);
    renderer.size = {width: size, height: size};
    renderer.customEmojis.set('1', elements);
    renderer.playersSynced.set(elements, video);
    if(fading) {
      // * not a picture: an emoji fades in over the placeholder that is no picture of it
      element.append(document.createElement('span'));
      renderer.forceRender();
      video.pause();
      return;
    }

    for(let i = 0; i < 2; ++i) {
      renderer.forceRender();
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }, [top, EMOJI.left, EMOJI.size, fading] as const);
}

test('a band of a tall message that comes near the screen does not take the place of the emoji it does not draw (drawn by a worker)', async({page, browserName}) => {
  skipWorkerEmoji(browserName);

  const {dpr} = await mountEmojiRenderer(page, 'offscreen');
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  // * what the compositor says it has drawn in full, which the page then shows instead of the placeholders - to the
  // * port's one listener of it, the renderers'
  await page.evaluate(async() => {
    const {default: compositor} = await window.e2eImport('/src/lib/customEmoji/compositorMessagePort.ts');
    const painted: string[] = (window as any).paintedGroups = [];
    const listener = (compositor as any).listeners.groupPainted.values().next().value;
    const callback = listener.callback;
    listener.callback = (payload: {groupId: string}, ...rest: any[]) => {
      painted.push(payload.groupId);
      return callback(payload, ...rest);
    };
  });
  const painted = () => page.evaluate(() => (window as any).paintedGroups.slice());

  // * an emoji of the first band whose first frame comes while the renderer is held still
  await putWorkerEmoji(page, 100);
  await holdWorkerEmoji(page);
  await sendEmojiFrame(page, '#f00');
  await page.waitForTimeout(300);
  expect(await painted()).toEqual([]);

  // * the second band comes near, and is drawn
  await scrollTo(page, BAND - SCREEN - 370);
  await expect.poll(() => tileSize(page, 1)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(await painted()).toEqual([]);

  // * let go, it is drawn where it is
  await page.evaluate(() => window.tallEmojiRenderer.sendCompositor('suspendRenderer', {suspended: false}));
  await expect.poll(painted).toEqual(['test']);
});

test('a band of a tall message that comes near the screen keeps the placeholders of the emoji it does not draw (drawn on the page)', async({page}) => {
  const {dpr} = await mountEmojiRenderer(page, 'message');
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  // * on the first band, its last frame drawn at the start of its fade - the placeholder under it is still seen
  await putPageEmoji(page, 100, {fading: true});
  await page.waitForTimeout(500); // * past the fade's length

  const placeholders = () => page.evaluate(() => [...window.tallEmojiRenderer.customEmojis.get('1')][0].childNodes.length);
  expect(await placeholders()).toBe(1);
  // * the second band comes near, the first stays
  await scrollTo(page, BAND - SCREEN);
  await expect.poll(() => tileSize(page, 1)).toBeGreaterThan(0);
  expect(await placeholders()).toBe(1);
});

test('a band of a tall message that comes near the screen again shows its custom emoji at once, their player paused (drawn on the page)', async({page}) => {
  const {dpr} = await mountEmojiRenderer(page, 'message');
  const top = 1400, from = 1100;
  await scrollTo(page, from);
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  await putPageEmoji(page, top);
  const red = () => page.evaluate(([x, y]) => window.tallEmojiRenderer.canvas.getContext('2d').getImageData(x, y, 1, 1).data[0], [(EMOJI.left + 16) * dpr, (top + 16) * dpr]);
  expect(await red()).toBe(255);

  // * its player paused (an animation runs, the chat is out of view): nothing draws it anew
  await page.evaluate(() => {
    for(const player of window.tallEmojiRenderer.playersSynced.values()) player.pause();
  });

  await sendFirstBandAway(page, from);
  await expect.poll(red, {timeout: 2000}).toBe(255);
});

test('a band of a tall message that comes near the screen reads no layout once its canvas has a new size (drawn on the page)', async({page}) => {
  const {dpr} = await mountEmojiRenderer(page, 'message');
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  await putPageEmoji(page, 100);

  // * a read of the layout in the same run as a canvas's new size, before anything else may run
  await watchCanvasSizes(page);
  await page.evaluate(() => {
    const probe = window as any;
    probe.forcedLayouts = 0;
    let written = false;
    probe.onCanvasSize = () => {
      written = true;
      queueMicrotask(() => written = false);
    };

    const counted = (method: (...args: any[]) => any) => function(this: Element, ...args: any[]) {
      if(written) ++probe.forcedLayouts;
      return method.apply(this, args);
    };
    Element.prototype.getBoundingClientRect = counted(Element.prototype.getBoundingClientRect);
    Element.prototype.getClientRects = counted(Element.prototype.getClientRects);
  });

  // * the second band comes near
  await scrollTo(page, BAND - SCREEN);
  await expect.poll(() => page.evaluate(() => window.tallCanvasProbe.tileSizes().filter(Boolean).length)).toBe(2);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).forcedLayouts)).toBe(0);
});

test('a tall spoiler whose bands go far in the middle of a reveal keeps nothing of it for them', async({page, browser, browserName}) => {
  test.skip(browserName !== 'chromium', 'the worker\'s memory is read through Chromium\'s DevTools protocol');
  test.setTimeout(90_000);

  const {dpr, height} = await mountSpoilerMessage(page, {whole: true, after: 3 * SCREEN});
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));

  const probe = await MemoryProbe.attach(browser, page);
  const workerMemory = async() => {
    await probe.collectGarbage();
    // * what the spoiler worker's typed arrays and image data take
    return (await probe.isolates()).filter(({kind}) => kind === 'spoilerRenderer').reduce((sum, {backing}) => sum + backing, 0);
  };

  const before = await workerMemory();
  // * a reveal that is still running when it is measured
  await page.evaluate(() => window.tallCanvasProbe.revealFor(120_000));
  const box = await page.locator('.spoiler-text').first().boundingBox();
  await page.mouse.click(box.x + 20, Math.max(box.y, 0) + 10);
  await page.waitForTimeout(1000);
  const revealing = await workerMemory();
  // * the dust of the band near the screen: at least a byte a pixel of a band
  expect(revealing - before).toBeGreaterThan(BAND * WIDTH / 2 * dpr * dpr);

  // * the message out of reach, every band of it far
  await scrollTo(page, height + 3 * SCREEN);
  await expect.poll(() => pixels(page)).toBe(0);
  await page.waitForTimeout(300);
  expect(await workerMemory() - before).toBeLessThan((revealing - before) / 4);
});

test('the bands of a tall message keep the width they are drawn at while a heavy animation resizes it (drawn on the page)', async({page}) => {
  const {dpr} = await mountEmojiRenderer(page, 'page');
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));
  const widths = () => page.evaluate(() => Array.from(window.tallEmojiRenderer.querySelectorAll('canvas') as NodeListOf<HTMLCanvasElement>)
  .filter((canvas) => canvas.width)
  .map((canvas) => Math.round(canvas.getBoundingClientRect().width)));
  const [drawn] = await widths();

  // * something drawn on it, and the box narrowed while an animation runs
  await page.evaluate(async() => {
    const {dispatchHeavyAnimationEvent} = await window.e2eImport('/src/hooks/useHeavyAnimationCheck.ts');
    window.tallEmojiRenderer.isCanvasClean = false;
    dispatchHeavyAnimationEvent(new Promise((resolve) => (window as any).endHeavyAnimation = resolve));
    window.tallEmojiRenderer.parentElement.style.width = '200px';
  });
  await page.waitForTimeout(300);
  expect(new Set(await widths())).toEqual(new Set([drawn]));

  // * over: the new width
  await page.evaluate(() => (window as any).endHeavyAnimation());
  await expect.poll(async() => new Set(await widths())).toEqual(new Set([200]));
});

test('an emoji of a tall field on the line between two bands flies whole', async({page}) => {
  await mountEmojiRenderer(page, 'page');
  // * the field after its renderer, with an emoji across the first band's edge
  await page.evaluate((BAND) => {
    const input = document.createElement('div');
    const placeholder = document.createElement('span');
    placeholder.className = 'custom-emoji-placeholder';
    placeholder.dataset.docId = '1';
    placeholder.style.cssText = `position:absolute;left:40px;top:${BAND - 16}px;width:32px;height:32px;`;
    input.append(placeholder);
    window.tallEmojiRenderer.after(input);
  }, BAND);
  await scrollTo(page, BAND - SCREEN / 2);
  await expect.poll(() => page.evaluate(() => window.tallCanvasProbe.tileSizes().filter(Boolean).length)).toBe(2);

  // * both bands drawn: the first red, the second blue
  const halves = await page.evaluate(async() => {
    const {getFieldEmoji} = await window.e2eImport('/src/components/chat/sendFlights.ts');
    const renderer = window.tallEmojiRenderer;
    Array.from(renderer.querySelectorAll('canvas') as NodeListOf<HTMLCanvasElement>).filter((canvas) => canvas.width).forEach((canvas, index) => {
      const context = canvas.getContext('2d');
      context.fillStyle = index ? '#00f' : '#f00';
      context.fillRect(0, 0, canvas.width, canvas.height);
    });

    const [{picture}] = getFieldEmoji(renderer.nextElementSibling);
    const context = picture.getContext('2d');
    const at = (y: number) => Array.from(context.getImageData(picture.width >> 1, y, 1, 1).data);
    return {top: at(1), bottom: at(picture.height - 2)};
  });

  expect(halves.top).toEqual([255, 0, 0, 255]);
  expect(halves.bottom).toEqual([0, 0, 255, 255]);
});

test('the first band of a box drawn on the page is as tall as a band once the box grows past one', async({page}) => {
  // * a box of exactly one band: one canvas over all of it, of the very pixels its first band has
  const {dpr} = await mountEmojiRenderer(page, 'page', {height: BAND});
  await expect.poll(() => pixels(page)).toBeGreaterThanOrEqual(shown(dpr));

  await page.evaluate((height) => (window.tallScrollable.firstElementChild as HTMLElement).style.height = height + 'px', BAND + 1000);
  await expect.poll(() => page.evaluate(() => window.tallEmojiRenderer.querySelectorAll('canvas').length)).toBe(2);
  expect(await page.evaluate(() => window.tallEmojiRenderer.querySelector('canvas').offsetHeight)).toBe(BAND);
});
