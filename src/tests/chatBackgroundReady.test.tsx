// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import pause from '@helpers/schedulers/pause';
import type {WallPaper} from '@layer';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/appDownloadManager', () => import('@/tests/mocks/stubModule'));

// * the picture loads at once, as one that does not decode is done loading at once too
vi.mock('@helpers/dom/renderImageFromUrl', () => {
  const renderImageFromUrl = (elem: HTMLElement, url: string, callback?: () => void) => callback?.();
  return {
    default: renderImageFromUrl,
    renderImageFromUrlPromise: (elem: HTMLElement, url: string) => new Promise<void>((resolve) => renderImageFromUrl(elem, url, resolve))
  };
});

import appChatBackground, {ChatBackground} from '@components/chat/bubbles/chatBackground';
import ChatBackgroundPatternRenderer from '@components/chat/patternRenderer';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import themeController from '@helpers/themeController';
import {averageColorFromImageSource} from '@helpers/averageColor';
import {SETTINGS_INIT} from '@config/state';
import styles from '@components/chat/bubbles/chatBackground.module.scss';

// * a canvas as a browser has it: whole pixels, and nothing to read from one that has none
function mockCanvas(drawImage: () => void = () => {}) {
  const canvases: HTMLCanvasElement[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    canvases.push(this);
    return {
      drawImage,
      getImageData: (x: number, y: number, width: number, height: number) => {
        if(!Math.trunc(width) || !Math.trunc(height)) {
          throw new DOMException('The source width is 0.', 'IndexSizeError');
        }

        return {data: new Uint8ClampedArray(Math.trunc(width) * Math.trunc(height) * 4).fill(128)};
      }
    } as any;
  });

  return canvases;
}

function makeWallPaper(slug: string, pattern?: boolean): WallPaper.wallPaper {
  return {
    _: 'wallPaper',
    pFlags: pattern ? {pattern: true} : {},
    id: slug,
    access_hash: '1',
    slug,
    document: undefined as any,
    settings: {_: 'wallPaperSettings', pFlags: {}}
  };
}

// the highlighting colour of a picture is kept by its URL
function mockWallPaper(url = 'blob:wallpaper') {
  vi.spyOn(themeController, 'getTheme').mockReturnValue(SETTINGS_INIT.themes.find((theme) => theme.name === 'day')!);
  vi.spyOn(ChatBackgroundStore, 'getBackground').mockReturnValue(url);
}

async function mountBackground(wallPaper: WallPaper.wallPaper) {
  mockWallPaper('blob:' + wallPaper.slug);
  const onReady = vi.fn(), onHighlightColor = vi.fn();
  const element = document.createElement('div');
  const dispose = render(() => (
    <ChatBackground wallPaper={wallPaper} managers={{} as any} onReady={onReady} onHighlightColor={onHighlightColor} />
  ), element);

  await pause(0);
  dispose();
  return {onReady, onHighlightColor};
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the average colour of a picture', () => {
  test('is read from a picture over 50 times as wide as high', () => {
    mockCanvas();
    let pixel!: Uint8ClampedArray;
    expect(() => pixel = averageColorFromImageSource(document.createElement('img'), 1000, 17)).not.toThrow();
    expect(Array.from(pixel)).toEqual([128, 128, 128, 128]);
  });
});

describe('a chat background says that it is up', () => {
  test('with a picture, and gives its highlighting colour', async() => {
    mockCanvas();
    const {onReady, onHighlightColor} = await mountBackground(makeWallPaper('picture'));
    expect(onHighlightColor).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('with a picture whose colour cannot be read', async() => {
    mockCanvas(() => {
      throw new DOMException('The HTMLImageElement provided is in the \'broken\' state.', 'InvalidStateError');
    });

    const {onReady, onHighlightColor} = await mountBackground(makeWallPaper('broken-picture'));
    expect(onHighlightColor).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('with a pattern that cannot be drawn', async() => {
    mockCanvas();
    vi.spyOn(ChatBackgroundPatternRenderer.prototype, 'renderToCanvas').mockRejectedValue(new Error('cannot be decoded'));
    const {onReady} = await mountBackground(makeWallPaper('broken-pattern', true));
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});

describe('the app\'s background under quickly switched chats', () => {
  const open = (wallPaper: WallPaper, deferred = true) => {
    const reveals: (() => void)[] = [], onHighlightColor = vi.fn();
    const ready = appChatBackground.setBackground({
      wallPaper,
      onHighlightColor,
      deferReveal: deferred ? (reveal) => reveals.push(reveal) : undefined
    });
    return {ready, reveals, onHighlightColor};
  };

  const getActiveSlot = () => appChatBackground.element.querySelector(`.${styles.SlotActive}`)!;

  async function show(wallPaper: WallPaper) {
    const {ready, reveals} = open(wallPaper);
    await ready;
    reveals[0]();
    return getActiveSlot();
  }

  beforeEach(() => {
    mockCanvas();
    mockWallPaper();
    vi.spyOn(themeController, 'getThemeWallpaper').mockReturnValue(makeWallPaper('default'));
    appChatBackground.attach(document.createElement('div'));
  });

  test('a render for the chat left is dropped when the wallpaper on screen is asked for', async() => {
    const first = makeWallPaper('first');
    await show(first);

    const left = open(makeWallPaper('second')), back = open(first);
    await pause(0);
    expect(left.reveals).toHaveLength(0);
    expect(back.reveals).toHaveLength(1);
  });

  test('a wallpaper waiting for its chat is dropped as well', async() => {
    const first = makeWallPaper('first'), slot = await show(first);
    const left = open(makeWallPaper('second'));
    await left.ready;
    await open(first).ready;

    left.reveals[0]();
    expect(getActiveSlot()).toBe(slot);
  });

  test('a wallpaper waiting for its chat goes up while the next one of that chat is loading', async() => {
    const slot = await show(makeWallPaper('first')), fallback = makeWallPaper('fallback');
    const {ready, reveals} = open(fallback);
    await ready;
    vi.mocked(ChatBackgroundStore.getBackground).mockReturnValueOnce(Promise.reject(new Error('no network')));
    open(makeWallPaper('own'), false);

    reveals[0]();
    await pause(0);
    expect(getActiveSlot()).not.toBe(slot);
    expect(getActiveSlot().childElementCount).toBe(1);

    const again = open(fallback);
    await again.ready;
    again.reveals[0]();
    expect(getActiveSlot().childElementCount).toBe(1);
  });

  test('a chat left before its wallpaper went up gets it when opened again', async() => {
    const slot = await show(makeWallPaper('third')), fourth = makeWallPaper('fourth');
    const left = open(fourth);
    await left.ready;
    expect(left.onHighlightColor).not.toHaveBeenCalled();

    const reopened = await show(fourth);
    expect(reopened).not.toBe(slot);
    expect(reopened.childElementCount).toBe(1);
  });

  test('a reveal overtaken by a later render of the wallpaper does not flip to an empty slot', async() => {
    await show(makeWallPaper('fifth'));
    const sixth = makeWallPaper('sixth');
    const {ready, reveals} = open(sixth);
    await ready;
    await open(sixth, false).ready;
    const slot = getActiveSlot();

    reveals[0]();
    expect(getActiveSlot()).toBe(slot);
    expect(slot.childElementCount).toBe(1);
  });

  test('a failed download of the chat left does not end the render of the next one', async() => {
    const shown = makeWallPaper('seventh');
    await show(shown);
    const getBackground = vi.mocked(ChatBackgroundStore.getBackground);
    let load!: (url: string) => void;
    getBackground.mockReturnValueOnce(Promise.reject(new Error('no network')));
    open(makeWallPaper('eighth'));
    getBackground.mockReturnValueOnce(new Promise<string>((resolve) => load = resolve));
    const left = open(makeWallPaper('ninth')), onReady = vi.fn();
    left.ready.then(onReady);
    await pause(0);
    expect(onReady).not.toHaveBeenCalled();

    open(shown);
    load('blob:wallpaper');
    await pause(0);
    expect(left.reveals).toHaveLength(0);
  });
});
