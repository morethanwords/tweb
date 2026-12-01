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

import {ChatBackground} from '@components/chat/bubbles/chatBackground';
import ChatBackgroundPatternRenderer from '@components/chat/patternRenderer';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import themeController from '@helpers/themeController';
import {averageColorFromImageSource} from '@helpers/averageColor';
import {SETTINGS_INIT} from '@config/state';

// A chat opens once its background says it is up (`onReady`), so the background says so whatever the picture is:
// one far wider than high, one that does not decode, a pattern that cannot be drawn. Its highlighting colour is
// read from the picture when it can be.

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
    document: undefined,
    settings: {_: 'wallPaperSettings', pFlags: {}}
  };
}

async function mountBackground(wallPaper: WallPaper) {
  vi.spyOn(themeController, 'getTheme').mockReturnValue(SETTINGS_INIT.themes.find((theme) => theme.name === 'day'));
  vi.spyOn(ChatBackgroundStore, 'getBackground').mockReturnValue('blob:wallpaper');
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
    let pixel: Uint8ClampedArray;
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
