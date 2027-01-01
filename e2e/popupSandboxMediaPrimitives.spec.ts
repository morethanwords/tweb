import {expect, type Locator, type Page} from '@playwright/test';
import type {ColorRgba} from '@helpers/color';
import type {StoriesSegments} from '@appManagers/appStoriesManager';
import {test} from './workerContext';
import {countPaintedPixels, preparePopupSandbox, trackBrowserErrors, waitForPageOutcome} from './popupSandbox.helpers';
import type {SlideshowMediaSourceHarness, SlideshowSurface} from './fixtures/slideshowMediaSource';

declare global {
  interface Window {
    imageCollected: Record<string, boolean>;
    imageRegistry: FinalizationRegistry<string>;
    patternTest: {renderer?: any, canvas?: HTMLCanvasElement};
    slideshowMediaSource: SlideshowMediaSourceHarness;
    sandboxPlayer: {lockControls: (visible: boolean) => void};
  }
}

/** A player with its controls shown, in the mover of a media viewer */
const addPlayer = (mover: Locator, duration: number) => mover.evaluate(async(mover, duration) => {
  const {default: VideoPlayer} = await window.e2eImport('/src/lib/mediaPlayer/index.ts');
  const {default: controller} = await window.e2eImport('/src/components/appMediaPlaybackController.ts');
  controller.playbackRate ??= 1;
  const video = document.createElement('video');
  mover.append(video);
  window.sandboxPlayer = new VideoPlayer({video, duration});
  window.sandboxPlayer.lockControls(true);
}, duration);

test('the controls of a narrow video are never cut: they take a width of their own, and none beside it once hidden', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    await window.e2eImport('/src/components/mediaViewer/base.ts');
    const mover = document.createElement('div');
    mover.id = 'narrow-video';
    mover.className = 'media-viewer-mover';
    mover.style.cssText = 'left:50%;top:20px;translate:-50%;height:300px;z-index:100;background:#555;';
    document.body.append(mover);
  });

  const mover = page.locator('#narrow-video');
  await addPlayer(mover, 5025);
  await mover.locator('.ckin__time-elapsed').evaluate((time) => time.textContent = '1:23:45');
  const measure = () => mover.evaluate((mover) => {
    const video = mover.getBoundingClientRect();
    const controls = mover.querySelector('.default__controls')!.getBoundingClientRect();
    const time = mover.querySelector('.ckin__time')!;
    const line = time.getBoundingClientRect();
    const words = [...time.querySelectorAll('time')].map((word) => word.getBoundingClientRect());
    const shown = words.filter((word) => word.top < line.bottom - 2);
    return {
      width: Math.round(controls.width),
      isAtTheBottom: Math.abs(controls.bottom - video.bottom) < 1,
      isCentered: Math.abs(controls.left + controls.right - video.left - video.right) < 2,
      outside: [...mover.querySelectorAll('.bottom-controls .btn-icon, .player-volume')].filter((control) => {
        const rect = control.getBoundingClientRect();
        return rect.width && (rect.left < controls.left || rect.right > controls.right);
      }).length,
      cut: shown.filter((word) => word.right > line.right + 1 || word.bottom > line.bottom + 2).length,
      shown: shown.length
    };
  });
  const check = async(width: number, expected: {width: number, shown: number}, shownWithVolume: unknown = expected.shown) => {
    const whole = {...expected, isAtTheBottom: true, isCentered: true, outside: 0, cut: 0};
    await mover.evaluate((mover, width) => mover.style.width = `${width}px`, width);
    await page.mouse.move(700, 500);
    await expect.poll(measure, `${width}px`).toEqual(whole);
    // no hover(): it scrolls the player's box, which clips, by the pixels the buttons stick out of it
    const volume = (await mover.locator('.player-volume').boundingBox())!;
    await page.mouse.move(volume.x + 10, volume.y + volume.height / 2);
    await expect.poll(() => mover.locator('.player-volume').evaluate((volume) => volume.clientWidth), `${width}px, volume open`).toBeGreaterThan(90);
    await expect.poll(measure, `${width}px, volume`).toEqual({...whole, shown: shownWithVolume});
  };

  for(const [width, controlsWidth] of [[200, 480], [282, 480], [350, 480], [352, 352], [420, 420]]) {
    await check(width, {width: controlsWidth, shown: 2});
  }

  // the switchers of the viewer take 7rem at each side of the window
  await page.setViewportSize({width: 620, height: 600});
  await check(200, {width: 396, shown: 2}, expect.any(Number));

  await mover.evaluate((mover) => {
    mover.style.width = '200px';
    window.sandboxPlayer.lockControls(false);
  });
  const besideVideo = () => mover.evaluate((mover) => {
    const {left, bottom} = mover.getBoundingClientRect();
    return !!document.elementFromPoint(left - 60, bottom - 20)?.closest('.default__controls');
  });
  await expect.poll(besideVideo).toBe(false);
  await mover.evaluate(() => window.sandboxPlayer.lockControls(true));
  await expect.poll(besideVideo).toBe(true);

  // as wide as the window is on a phone: beside the open volume the total time shows where the font leaves it room
  await page.setViewportSize({width: 400, height: 600});
  await check(400, {width: 400, shown: 2});
  await check(320, {width: 320, shown: 2}, expect.any(Number));
});

test('a video as wide as the window keeps its controls to itself, and the arrows stay over it', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.setViewportSize({width: 1000, height: 700});
  await page.evaluate(async() => {
    const {default: Viewer} = await window.e2eImport('/src/components/mediaViewer/static.ts');
    const {wholeDiv, content: {mover}} = new Viewer();
    mover.id = 'wide-video';
    wholeDiv.classList.add('active', 'has-video');
    document.body.append(wholeDiv);
  });
  const mover = page.locator('#wide-video');
  await addPlayer(mover, 60);

  const hits = (width: number, height: number, top = '50%') => mover.evaluate((mover, {width, height, top}) => {
    mover.style.cssText = `left:50%;top:${top};translate:-50% -50%;width:${width}px;height:${height}px;background:#555;`;
    const at = (x: number, y: number) => {
      const element = document.elementFromPoint(x, y);
      return ['media-viewer-sibling-button', 'media-viewer-switcher', 'default__controls', 'ckin__player'].find((name) => element?.closest('.' + name));
    };
    const {bottom} = mover.getBoundingClientRect();
    const progress = mover.querySelector('.media-progress-line')!.getBoundingClientRect();
    return [20, innerWidth - 20].map((x) => ({
      arrow: at(x, innerHeight / 2),
      above: at(x, innerHeight / 2 - 120),
      progress: at(x, progress.top + progress.height / 2),
      controls: at(x, bottom - 20)
    }));
  }, {width, height, top});
  const wide = {arrow: 'media-viewer-sibling-button', above: 'ckin__player', progress: 'default__controls', controls: 'default__controls'};
  await expect.poll(() => hits(1000, 500)).toEqual([wide, wide]);

  // beside a narrower one the whole height pages
  const beside = {arrow: 'media-viewer-sibling-button', above: 'media-viewer-switcher', progress: 'media-viewer-switcher', controls: 'media-viewer-switcher'};
  await expect.poll(() => hits(500, 500)).toEqual([beside, beside]);

  // 21:9 in a small window, raised by the strip of its album: the arrows come close to its progress line
  await page.setViewportSize({width: 640, height: 600});
  await expect.poll(() => hits(640, 270, 'calc(50% - 51px)')).toEqual([wide, wide]);
});

test.describe('fitted photo', () => {
  type Box = {top: number, right: number, bottom: number, left: number};

  test('a photo fitted into its box stays inside the box\'s frame', async({page}) => {
    await preparePopupSandbox(page, false);

    const {picture, frame} = await page.evaluate(async() => {
      const photoPath = '/src/components/wrappers/photo.ts';
      const {default: wrapPhoto} = await window.e2eImport(photoPath);

      const bubble = document.createElement('div');
      bubble.className = 'bubble photo';
      bubble.style.cssText = 'position:absolute;top:20px;left:20px;z-index:2;';
      const attachment = document.createElement('div');
      attachment.className = 'attachment';
      bubble.append(attachment);
      document.body.append(bubble);
      await wrapPhoto({
        photo: {
          _: 'photo',
          pFlags: {},
          id: 1,
          access_hash: 0,
          file_reference: [],
          date: 0,
          dc_id: 2,
          sizes: [{_: 'photoSize', type: 'x', w: 517, h: 800, size: 1000}]
        },
        message: {_: 'message', pFlags: {}, id: 1, mid: 1, date: 0, peer_id: {_: 'peerUser', user_id: 0}, message: 'A caption'},
        container: attachment,
        lazyLoadQueue: {push: () => {}}
      });

      const rect = attachment.getBoundingClientRect();
      const frame: Box = {
        top: rect.top + attachment.clientTop,
        right: rect.left + attachment.clientLeft + attachment.clientWidth,
        bottom: rect.top + attachment.clientTop + attachment.clientHeight,
        left: rect.left + attachment.clientLeft
      };
      const {top, right, bottom, left} = attachment.querySelector('.media-container-aspecter')!.getBoundingClientRect();
      bubble.remove();
      return {picture: {top, right, bottom, left} as Box, frame};
    });

    expect(picture.right - picture.left).toBeLessThan(frame.right - frame.left);
    expect(picture.left).toBeGreaterThanOrEqual(frame.left);
    expect(picture.right).toBeLessThanOrEqual(frame.right);
    expect(picture.top).toBeCloseTo(frame.top, 3);
    expect(picture.bottom).toBeCloseTo(frame.bottom, 3);
  });
});

test.describe('image collection', () => {
  test('an off-screen image cleared after loading can be collected', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'the leak is Chrome\'s, and garbage is collected over CDP');
    await preparePopupSandbox(page, false);

    await page.evaluate(async() => {
      const {default: clearMediaElementSource} = await window.e2eImport('/src/helpers/dom/clearMediaElementSource.ts');
      window.imageCollected = {offscreen: false, shown: false};
      window.imageRegistry = new FinalizationRegistry((key) => window.imageCollected[key] = true);
      const url = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');
      for(const key of ['offscreen', 'shown']) {
        const image = new Image();
        image.src = url;
        await image.decode();
        if(key === 'shown') document.body.append(image);
        clearMediaElementSource(image);
        image.remove();
        window.imageRegistry.register(image, key);
      }
    });

    const cdp = await page.context().newCDPSession(page);
    await expect.poll(async() => {
      await cdp.send('HeapProfiler.collectGarbage');
      return page.evaluate(() => window.imageCollected);
    }).toEqual({offscreen: true, shown: true});
  });
});

test('an avatar keeps its loaded picture as a story ring comes and goes, though its URL is revoked', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {avatarNew} = await window.e2eImport('/src/components/avatarNew.tsx');
    const {contactUser, CONTACT_PEER_ID: peerId} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {default: apiManagerProxy} = await window.e2eImport('/src/lib/apiManagerProxy.ts');
    const {getMiddleware} = await window.e2eImport('/src/helpers/middleware.ts');
    const {default: canvasToBlob} = await window.e2eImport('/src/helpers/canvas/canvasToBlob.ts');

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    canvas.getContext('2d')!.fillRect(0, 0, 16, 16);
    const url = URL.createObjectURL(await canvasToBlob(canvas));
    apiManagerProxy.mirrors.avatars[peerId] = {photo_small: url};

    const avatar = avatarNew({
      middleware: getMiddleware().get(),
      peerId,
      peer: {...contactUser, photo: {_: 'userProfilePhoto', pFlags: {}, photo_id: '9501', dc_id: 2}},
      size: 54,
      withStories: true,
      class: 'avatar-under-test'
    });
    document.body.append(avatar.node);
    await avatar.readyPromise;
    await avatar.node.querySelector('img')!.decode();
    URL.revokeObjectURL(url);
  });

  const avatar = page.locator('.avatar-under-test');
  const pictureWidth = () => avatar.locator('img.avatar-photo').evaluate((img: HTMLImageElement) => img.naturalWidth);
  const setStories = (segments?: StoriesSegments) => page.evaluate(async(segments) => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const {CONTACT_PEER_ID: peerId} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {default: rootScope} = await window.e2eImport('/src/lib/rootScope.ts');
    getMockManagers().override({appStoriesManager: {getPeerStoriesSegments: () => segments}});
    rootScope.dispatchEventSingle('peer_stories', {peerId});
  }, segments);

  await expect(avatar).not.toHaveClass(/has-stories/);
  expect(await pictureWidth()).toBe(16);

  await setStories([{length: 1, type: 'unread'}]);
  await expect(avatar).toHaveClass(/has-stories/);
  await expect(avatar.locator('.avatar img.avatar-photo')).toHaveCount(1);
  expect(await pictureWidth()).toBe(16);

  await setStories();
  await expect(avatar).not.toHaveClass(/has-stories/);
  expect(await pictureWidth()).toBe(16);
});

test.describe('media editor alpha', () => {
  const COLOR = [100, 50, 200] as const;

  test('a picture with transparent parts keeps its colours through the media editor, and goes on white as a JPEG', async({page, browserName}) => {
    await preparePopupSandbox(page);
    const hasWebGL = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
    // * a headless Firefox or WebKit may have no GL to give; Chromium's own is software
    test.skip(!hasWebGL && browserName !== 'chromium', 'no WebGL in this headless browser');

    const {drawn, edge, onWhite, sent, nearBlack} = await page.evaluate(async([r, g, b]) => {
      const {initWebGL} = await window.e2eImport('/src/components/mediaEditor/webgl/initWebGL.ts');
      const {draw} = await window.e2eImport('/src/components/mediaEditor/webgl/draw.ts');
      const {adjustmentsConfig} = await window.e2eImport('/src/components/mediaEditor/adjustments.ts');
      const {default: renderToImage} = await window.e2eImport('/src/components/mediaEditor/finalRender/renderToImage.ts');
      const {default: drawMediaToCanvas} = await window.e2eImport('/src/helpers/canvas/drawMediaToCanvas.ts');

      const width = 16, height = 16;
      const makeCanvas = () => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        return canvas;
      };

      const picture = (left: number, right: number, [red, green, blue]: readonly number[] = [r, g, b]) => {
        const canvas = makeCanvas();
        const context = canvas.getContext('2d')!;
        [left, right].forEach((opacity, i) => {
          context.fillStyle = `rgba(${red}, ${green}, ${blue}, ${opacity})`;
          context.fillRect(i * width / 2, 0, width / 2, height);
        });
        return canvas.toDataURL('image/png');
      };

      const drawEdited = async(mediaSrc: string, options: {sharpen?: number, contrast?: number, onWhite?: boolean} = {}) => {
        const canvas = makeCanvas();
        const gl = canvas.getContext('webgl', {preserveDrawingBuffer: true});
        const payload = await initWebGL({gl, mediaSrc, mediaType: 'image', videoTime: 0});
        draw(gl, payload, {
          rotation: 0,
          scale: 1,
          translation: [0, 0],
          imageSize: [width, height],
          flip: [1, 1],
          ...Object.fromEntries(adjustmentsConfig.map(({key}: {key: string}) => [key, 0])),
          sharpen: options.sharpen ?? 0,
          contrast: options.contrast ?? 0,
          onWhite: options.onWhite
        });
        return canvas;
      };

      const read = (image: HTMLCanvasElement | ImageBitmap, ...xs: number[]) => {
        const context = drawMediaToCanvas(image).getContext('2d');
        return xs.map((x) => [...context.getImageData(x, height / 2, 1, 1).data] as ColorRgba);
      };

      const halfTransparent = picture(0, 0.5);
      const plain = await drawEdited(halfTransparent);
      const sharpened = await drawEdited(picture(121 / 255, 1), {sharpen: 1});
      const whitened = await drawEdited(halfTransparent, {onWhite: true});
      // Choose opacities on either side of the point where premultiplication rounds this near-black colour to black.
      const darkened = await drawEdited(picture(127 / 255, 128 / 255, [1, 1, 1]), {contrast: -0.5, onWhite: true});

      const resultCanvas = makeCanvas();
      const rendered = await renderToImage({
        context: {editorState: {stickersLayersInfo: {}}, imageQuality: 1},
        scaledLayers: [],
        ctx: resultCanvas.getContext('2d'),
        imageCanvas: plain,
        brushCanvas: makeCanvas(),
        resultCanvas
      });
      const bitmap = await createImageBitmap(rendered.getResult().blob);

      const halves = [width / 4, width * 3 / 4], edgeXs = [width / 2 - 1, width / 2];
      return {
        drawn: read(plain, ...halves),
        edge: read(sharpened, ...edgeXs),
        onWhite: read(whitened, ...halves),
        sent: read(bitmap, ...halves),
        nearBlack: read(darkened, ...halves)
      };
    }, COLOR);

    const expectPixel = (pixel: ColorRgba, expected: ColorRgba, tolerance: number) => {
      pixel.forEach((value, i) => expect(Math.abs(value - expected[i]), `${pixel} is ${expected}`).toBeLessThanOrEqual(tolerance));
    };

    const [r, g, b] = COLOR;
    const halfOnWhite = [...COLOR.map((channel) => Math.round((channel + 255) / 2)), 255] as ColorRgba;

    const white: ColorRgba = [255, 255, 255, 255];

    expectPixel(drawn[0], [0, 0, 0, 0], 0);
    expectPixel(drawn[1], [r, g, b, 128], 4);
    expectPixel(edge[0], [r, g, b, 121], 6);
    expectPixel(edge[1], [r, g, b, 255], 6);
    expectPixel(onWhite[0], white, 1);
    expectPixel(onWhite[1], halfOnWhite, 3);
    expectPixel(sent[0], white, 3);
    expectPixel(sent[1], halfOnWhite, 6);
    expectPixel(nearBlack[0], nearBlack[1], 3);
  });
});

test.describe('media progress', () => {
  test('a playback bar takes every time it shows as a valid value', async({page}) => {
    await preparePopupSandbox(page, false);
    const invalid = await page.evaluate(async() => {
      const {default: MediaProgressLine} = await window.e2eImport('/src/components/mediaProgressLine.ts');
      const media = document.createElement('audio');
      const duration = 83.946667;
      const line = new MediaProgressLine();
      line.setMedia({media, duration});
      document.body.append(line.container);
      const seek = (line.container as HTMLElement).querySelector<HTMLInputElement>('input[type="range"]')!;
      const found: string[] = [];
      for(let time = 0; time < duration; time += 0.0371) {
        media.currentTime = time;
        line.setProgress();
        if(!seek.validity.valid && found.length < 3) {
          found.push(`${seek.value}: ${seek.validationMessage}`);
        }
      }

      line.container.remove();
      return found;
    });

    expect(invalid).toEqual([]);
  });
});

test.describe('pattern picture', () => {
  const CANVAS_ID = 'pattern-picture-test';

  const isPictureHeld = (page: Page) => page.evaluate(() => !!window.patternTest.renderer.sourcePromise);

  const readCanvas = async(page: Page) => {
    const canvas = page.locator('#' + CANVAS_ID);
    const size = await canvas.evaluate((canvas: HTMLCanvasElement) => ({width: canvas.width, height: canvas.height}));
    return {...size, painted: await countPaintedPixels(canvas) > 100};
  };

  const run = async(page: Page, step: 'render' | 'resize') => {
    await page.evaluate(([step, id]) => {
      const state = window.patternTest;
      window.popupSandboxOutcome = undefined;
      const steps: Record<string, () => Promise<any>> = {
        render: async() => {
          const {default: ChatBackgroundPatternRenderer} = await window.e2eImport('/src/components/chat/patternRenderer.ts');
          const element = document.createElement('div');
          element.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 300px; height: 200px;';
          document.body.append(element);
          const renderer = state.renderer = ChatBackgroundPatternRenderer.getInstance({
            element,
            url: 'assets/img/pattern.svg',
            width: 300,
            height: 200
          });
          const canvas = state.canvas = renderer.createCanvas();
          canvas.id = id;
          element.append(canvas);
          await renderer.renderToCanvas(canvas);
        },
        resize: () => state.renderer.resize(400, 250)
      };

      steps[step]().then(
        () => {window.popupSandboxOutcome = {error: null};},
        (err) => {window.popupSandboxOutcome = {error: String(err)};}
      );
    }, [step, CANVAS_ID]);
    expect(await waitForPageOutcome(page, 15_000)).toBeNull();
  };

  test('a pattern lets its picture go once drawn, and loads it again to draw anew', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'the documents are counted over CDP');
    await preparePopupSandbox(page, false);
    const cdp = await page.context().newCDPSession(page);
    const documents = async() => {
      await cdp.send('HeapProfiler.collectGarbage');
      return (await cdp.send('Memory.getDOMCounters')).documents;
    };

    await page.evaluate(() => window.patternTest = {});
    const before = await documents();

    await run(page, 'render');
    const dpr = await page.evaluate(() => Math.min(2, devicePixelRatio));
    expect(await readCanvas(page)).toEqual({width: 300 * dpr, height: 200 * dpr, painted: true});
    expect(await isPictureHeld(page)).toBe(true);
    expect(await documents()).toBeGreaterThan(before);

    await expect.poll(() => isPictureHeld(page), {timeout: 10_000}).toBe(false);
    await expect.poll(documents, {timeout: 5_000}).toBe(before);
    expect((await readCanvas(page)).painted).toBe(true);

    await run(page, 'resize');
    expect(await readCanvas(page)).toEqual({width: 400 * dpr, height: 250 * dpr, painted: true});
    expect(await isPictureHeld(page)).toBe(true);
    await expect.poll(() => isPictureHeld(page), {timeout: 10_000}).toBe(false);

    await run(page, 'resize');
    expect(await isPictureHeld(page)).toBe(false);

    await page.evaluate(() => window.patternTest.renderer.cleanup(window.patternTest.canvas));
  });
});

test.describe('slideshow media source', () => {
  const SURFACES: SlideshowSurface[] = ['instant-view', 'message'];

  async function open(page: Page) {
    await page.setViewportSize({width: 1280, height: 860});
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const path = '/e2e/fixtures/slideshowMediaSource.ts';
      const {mountSlideshowMediaSource} = await window.e2eImport(path);
      window.slideshowMediaSource = mountSlideshowMediaSource();
    });
    for(const surface of SURFACES) {
      await expect.poll(() => page.evaluate((surface) => window.slideshowMediaSource.count(surface), surface)).toBe(3);
    }
  }

  test('closes the media viewer into the shown slide only', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await open(page);

    for(const surface of SURFACES) {
      const closesInto = () => page.evaluate((surface) => window.slideshowMediaSource.closesInto(surface), surface);
      await expect.poll(closesInto, surface).toEqual([true, false, false]);

      const dots = page.locator(`[data-slideshow-surface="${surface}"] [class*="Slideshow"] button[class*="Dot"]`);
      await dots.nth(1).click();
      await expect.poll(closesInto, surface).toEqual([false, true, false]);
      await dots.nth(2).click();
      await expect.poll(closesInto, surface).toEqual([false, false, true]);
    }

    await page.evaluate(() => window.slideshowMediaSource.destroy());
    expect(pageErrors).toEqual([]);
  });
});

test.describe('webp support', () => {
  // has them converted to PNG first, which is slow. What a canvas can encode says nothing of that: Safari
  // shows WebP and its canvas encodes none (asked for WebP, it gives PNG), so these pages get such a canvas.

  const THUMB_WEBP = 'UklGRu4AAABXRUJQVlA4WAoAAAAQAAAACwAACwAAQUxQSEoAAAABT6CobSM219vPozJJXEQEXqL1tBKMItmO8tg5IgEJsREpuSEB' +
    'E1v7jYiI/gsJEkleSa+8bUoeak4YLthu2Pv6OWDIQ03K26b0AFZQOCB+AAAAcAMAnQEqDAAMAADAEiWwAnS6AfgA1wDdAOAA6R3y' +
    'dAbAAsZYAP7ugSFS//TeCYKZA7xQyXPD0R40x9l/F/ZsP8Tb13//9wAepfo3504njm39YIgef+ez6v8Z8wEYf76wT/tF0m8PXPhA' +
    '3UlP6+/9gHpHmNAP00/vM+geQAAA';

  async function openWithCanvasThatEncodesNoWebp(page: Page) {
    await page.addInitScript(() => {
      const {toDataURL, toBlob} = HTMLCanvasElement.prototype;
      const asked = (type?: string) => type === 'image/webp' ? 'image/png' : type;
      HTMLCanvasElement.prototype.toDataURL = function(type?: string, quality?: any) {
        return toDataURL.call(this, asked(type), quality);
      };
      HTMLCanvasElement.prototype.toBlob = function(callback: BlobCallback, type?: string, quality?: any) {
        return toBlob.call(this, callback, asked(type), quality);
      };
    });
    await preparePopupSandbox(page, false);
    expect(await page.evaluate(() => document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/png'))).toBe(true);
    await page.evaluate(async() => {
      await (await window.e2eImport('/src/environment/imageMimeTypesSupport.ts')).IMAGE_MIME_TYPES_SUPPORTED_PROMISE;
    });
  }

  test('WebP counts among the pictures the browser shows when it decodes one, whatever its canvas encodes', async({page}) => {
    await openWithCanvasThatEncodesNoWebp(page);

    const shown = await page.evaluate(async() => {
      const {default: IMAGE_MIME_TYPES_SUPPORTED} = await window.e2eImport('/src/environment/imageMimeTypesSupport.ts');
      return IMAGE_MIME_TYPES_SUPPORTED.has('image/webp');
    });
    expect(shown).toBe(true);
  });

  test('a static sticker\'s thumbnail is drawn from its WebP, without converting it', async({page}) => {
    await openWithCanvasThatEncodesNoWebp(page);

    await page.evaluate(async(thumbBase64) => {
      const {default: webpWorkerController} = await window.e2eImport('/src/lib/webp/webpWorkerController.ts');
      const converted: string[] = (window as any).__webpConverted = [];
      const convert = webpWorkerController.convert;
      webpWorkerController.convert = function(fileName: string, bytes: Uint8Array) {
        converted.push(fileName);
        return convert.call(this, fileName, bytes);
      };

      const {stickerDocument} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      const {default: base64ToBytes} = await window.e2eImport('/src/helpers/string/base64ToBytes.ts');
      const {default: wrapSticker} = await window.e2eImport('/src/components/wrappers/sticker.ts');
      const div = document.createElement('div');
      div.className = 'webp-sticker-under-test';
      document.body.append(div);
      await wrapSticker({
        doc: {
          ...stickerDocument,
          id: '9401',
          pFlags: {},
          thumbs: [{_: 'photoStrippedSize', type: 'i', bytes: base64ToBytes(thumbBase64)}]
        },
        div,
        width: 100,
        height: 100,
        withThumb: true,
        onlyThumb: true
      });
    }, THUMB_WEBP);

    expect(await page.evaluate(() => (window as any).__webpConverted)).toEqual([]);
    const thumb = page.locator('.webp-sticker-under-test img');
    await expect(thumb).toHaveCount(1);
    await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(12);
    expect(await thumb.getAttribute('src')).toMatch(/^data:image\/webp;/);
  });
});
