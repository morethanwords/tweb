import {beforeAll, describe, expect, it, vi} from 'vitest';
import type {MyDocument} from '@appManagers/appDocsManager';
import type wrapStickerType from '@components/wrappers/sticker';
import type LottieLoaderType from '@lib/lottie/lottieLoader';
import type {LottieOptions, LottiePlayerEvents} from '@lib/lottie/lottiePlayer';
import {getMiddleware} from '@helpers/middleware';
import makeAnimatedCustomEmoji from '@/tests/mocks/customEmojiDocument';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

/*
 * An animated custom emoji of a renderer is drawn by one player for every emoji of its name and size - a chat list's
 * row and the message it shows, say: the loader finds the player by its cache name and hands the same one to each, and
 * the renderers draw its frames. The player outlives the emoji it was made for, so it must keep none of them: an
 * emoji's element keeps the text it stands in, and through it the message and the whole message list.
 */

// * read off a canvas as the module loads, which jsdom cannot draw
vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@environment/webAssemblyBaselineSupport', () => ({default: true}));
// * the worker bridge: nothing cached, no workers started
vi.mock('@lib/apiManagerProxy', () => ({
  default: new Proxy({getCacheContext: () => ({})} as Record<PropertyKey, any>, {
    get: (target, key) => target[key] ?? ((): undefined => undefined)
  })
}));
vi.mock('@lib/appDownloadManager', () => ({default: {downloadMedia: async() => new Blob()}}));
// * the player's own work (a worker, canvases) is not what is checked: what it is given to keep is
vi.mock('@lib/lottie/lottiePlayer', async() => {
  const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
  let lastReqId = 0;
  class LottiePlayer extends EventListenerBase<LottiePlayerEvents> {
    public static CACHE = {
      generateName: (...parts: any[]) => parts.join('-')
    };

    public reqId = ++lastReqId;
    public el: HTMLElement[];
    public cacheName: string;
    public offscreen: 'emoji' | false;
    public loadPromise: Promise<void>;

    constructor({el, options}: {el: HTMLElement[], options: LottieOptions}) {
      super();
      this.el = el;
      this.cacheName = LottiePlayer.CACHE.generateName(options.name, options.width, options.height, options.color, options.toneIndex);
      this.offscreen = options.sync && options.compositorDelivery ? 'emoji' : false;
    }

    public loadFromData() {
      return Promise.resolve();
    }

    public fail() {}

    public remove() {
      this.dispatchEvent('destroy');
    }
  }

  return {default: LottiePlayer};
});

let wrapSticker: typeof wrapStickerType;
let lottieLoader: typeof LottieLoaderType;
beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  lottieLoader = (await import('@lib/lottie/lottieLoader')).default;
  // * no workers to start
  (lottieLoader as any).loaded = true;
  (lottieLoader as any).loadPromise = Promise.resolve();
  wrapSticker = (await import('@components/wrappers/sticker')).default;
});

const doc: MyDocument = makeAnimatedCustomEmoji('5431456208487716895');

const load = async(element: HTMLElement, options: Partial<Parameters<typeof wrapSticker>[0]>) => {
  const {load} = await wrapSticker({
    doc,
    div: [element],
    width: 20,
    height: 20,
    loop: true,
    play: true,
    isCustomEmoji: true,
    withThumb: false,
    exportLoad: 2,
    middleware: getMiddleware().get(),
    ...options
  });

  return load() as ReturnType<typeof lottieLoader.loadAnimationWorker>;
};

describe('the player of a custom emoji', () => {
  for(const compositorDelivery of [true, undefined]) {
    it(`that its renderers share keeps none of the emoji it is drawn for (${compositorDelivery ? 'by the compositor' : 'on the page'})`, async() => {
      // * what the renderer asks for: the player lives as long as its synced player has emoji, not as the one asking
      const options = {group: 'none', compositorDelivery, loadStickerMiddleware: getMiddleware().get()} as const;
      const inMessage = document.createElement('custom-emoji-element');
      const inRow = document.createElement('custom-emoji-element');
      const player = await load(inMessage, options);
      expect(await load(inRow, options), 'one player for both').toBe(player);

      expect(lottieLoader.getAnimation(inMessage), 'the emoji it was made for').toBeNull();
      expect(lottieLoader.getAnimation(inRow)).toBeNull();
      player.remove();
    });
  }

  it('made for the compositor is never handed to a renderer that draws in the page, not even once it draws there itself', async() => {
    const loadStickerMiddleware = getMiddleware().get();
    const forCompositor = await load(document.createElement('custom-emoji-element'), {group: 'none', compositorDelivery: true, loadStickerMiddleware});
    // * its canvas could not be handed over: it fell back to drawing in the page
    forCompositor.offscreen = false;

    const forPage = await load(document.createElement('custom-emoji-element'), {group: 'none', loadStickerMiddleware});
    expect(forPage, 'a player of its own').not.toBe(forCompositor);
    forCompositor.remove();
    forPage.remove();
  });

  it('drawn into its own place keeps that place: its canvas goes there', async() => {
    // * a sticker set's preview cell: synced as an emoji, but drawn on the player's own canvas
    const cell = document.createElement('div');
    const player = await load(cell, {group: 'chat', width: 37, height: 37});
    expect(lottieLoader.getAnimation(cell)).toBe(player);
    expect(player.el).toEqual([cell]);
    player.remove();
  });
});
