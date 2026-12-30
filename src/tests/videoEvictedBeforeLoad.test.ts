// @vitest-environment ./src/tests/domEnv.ts
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import generateEmptyThumb from '@lib/storages/utils/thumbs/generateEmptyThumb';
import '@helpers/peerIdPolyfill';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import type {PhotoSize} from '@layer';
import {THUMB_TYPE_FULL} from '@appManagers/constants';
import type {ThumbCache} from '@lib/storages/thumbs';
import type {LazyLoadElement} from '@components/lazyLoadQueueIntersector';
import type LazyLoadQueue from '@components/lazyLoadQueue';
import type {Middleware} from '@helpers/middleware';
import StickerType from '@config/stickerType';

const mocks = vi.hoisted(() => {
  const noop = vi.fn();
  const state = {cacheContext: undefined as ThumbCache | undefined};
  return {
    state,
    apiManagerProxy: new Proxy({}, {
      get: (_, key) => key === 'getCacheContext' ? () => state.cacheContext : noop
    })
  };
});

vi.mock('@lib/apiManagerProxy', () => ({default: mocks.apiManagerProxy}));
vi.mock('@environment/videoSupport', async(importOriginal) => ({...await importOriginal<object>(), IS_WEBM_SUPPORTED: true}));

let wrapPhoto: typeof import('@components/wrappers/photo').default;
let wrapVideo: typeof import('@components/wrappers/video').default;
let wrapSticker: typeof import('@components/wrappers/sticker').default;
let downloadMediaURL: ReturnType<typeof vi.spyOn>;

beforeAll(async() => {
  stubBrowserGlobals();
  wrapPhoto = (await import('@components/wrappers/photo')).default;
  wrapVideo = (await import('@components/wrappers/video')).default;
  wrapSticker = (await import('@components/wrappers/sticker')).default;
  downloadMediaURL = vi.spyOn((await import('@lib/appDownloadManager')).default, 'downloadMediaURL');
}, 180e3);

afterEach(() => {
  downloadMediaURL.mockReset();
  document.body.replaceChildren();
});

/** What a wrapper put in the queue, and what the wrapper gave back. */
async function queueMedia<T>(wrap: (options: {container: HTMLElement, lazyLoadQueue: LazyLoadQueue, middleware: Middleware}) => Promise<T>) {
  const container = document.createElement('div');
  document.body.append(container);
  const push = vi.fn();
  const middlewareHelper = getMiddleware();
  const result = await wrap({container, lazyLoadQueue: {queueId: 1, push} as any, middleware: middlewareHelper.get()});
  expect(push).toHaveBeenCalledOnce();
  return {item: push.mock.calls[0][0] as LazyLoadElement, middlewareHelper, result};
}

async function wrapCachedGif() {
  const doc = {
    _: 'document',
    id: '2',
    mime_type: 'video/mp4',
    size: 1024 * 1024,
    type: 'gif',
    w: 320,
    h: 240,
    duration: 3,
    supportsStreaming: false
  } as MyDocument;

  mocks.state.cacheContext = {type: 'full', downloaded: doc.size!, url: 'blob:cached'};
  downloadMediaURL.mockImplementation(async() => {
    const cacheContext: ThumbCache = {type: 'full', downloaded: doc.size!, url: 'blob:fresh'};
    mocks.state.cacheContext = cacheContext;
    return cacheContext.url;
  });

  const {item, middlewareHelper, result: {video}} = await queueMedia((options) => wrapVideo({
    doc,
    boxWidth: 320,
    boxHeight: 240,
    canAutoplay: true,
    ...options
  }));
  const evict = () => mocks.state.cacheContext = generateEmptyThumb('full');
  const playsFrom = async(render: Promise<unknown>, url: string) => {
    await vi.waitFor(() => expect(video!.src).toBe(url));
    video!.dispatchEvent(new Event('canplay'));
    await expect(render).resolves.toBeDefined();
  };
  return {doc, item, evict, playsFrom, video: video!, middlewareHelper};
}

describe('a GIF cached when its bubble was built', () => {
  test('is downloaded again when its URL was let go before it came into view', async() => {
    const {doc, item, evict, playsFrom} = await wrapCachedGif();
    evict();

    const render = item.load();
    await vi.waitFor(() => expect(downloadMediaURL).toHaveBeenCalledWith(expect.objectContaining({media: doc})));

    await playsFrom(render, 'blob:fresh');
  });

  test('plays the URL it has when it is still there, downloading nothing', async() => {
    const {item, playsFrom} = await wrapCachedGif();

    await playsFrom(item.load(), 'blob:cached');
    expect(downloadMediaURL).not.toHaveBeenCalled();
  });
});

test('a photo and a thumb are queued as pictures, a GIF file and a video are not', async() => {
  const {item: video} = await wrapCachedGif();
  expect(video.isPicture).toBeFalsy();

  mocks.state.cacheContext = generateEmptyThumb('full');
  const photo = {_: 'photo', id: '3', sizes: [{_: 'photoSize', type: 'x', w: 320, h: 240, size: 1024}]} as MyPhoto;
  const thumb = {_: 'photoSize', type: 'm', w: 320, h: 240, size: 1024} as const;
  const gif = {_: 'document', id: '4', mime_type: 'image/gif', size: 1024 * 1024, type: 'gif', w: 320, h: 240, thumbs: [thumb]} as unknown as MyDocument;
  const wrap = async(media: MyPhoto | MyDocument, size?: PhotoSize) => (await queueMedia((options) => wrapPhoto({
    photo: media,
    size,
    boxWidth: 320,
    boxHeight: 240,
    ...options
  }))).item.isPicture;
  expect(await wrap(photo)).toBe(true);
  expect(await wrap(gif, thumb)).toBe(true);
  expect(await wrap(gif)).toBe(false);
  // the blurred background of a narrow one is the whole file too
  expect(await wrap(gif, {...thumb, type: THUMB_TYPE_FULL})).toBe(false);
});

test('a video is queued as heavy, read whole or as it plays, and a GIF is not', async() => {
  const {doc, item} = await wrapCachedGif();
  expect(item.heavy).toBe(false);

  for(const supportsStreaming of [false, true]) {
    const {item} = await queueMedia((options) => wrapVideo({
      doc: {...doc, type: 'video', supportsStreaming},
      canAutoplay: true,
      ...options
    }));
    expect(item.heavy).toBe(true);
  }
});

describe('media whose bubble goes before it can play', () => {
  const sticker = {
    _: 'document', id: '3', mime_type: 'video/webm', type: 'sticker', sticker: StickerType.WebM, w: 512, h: 512, size: 1, attributes: []
  } as any as MyDocument;
  const stickerOptions = {doc: sticker, width: 100, height: 100, group: 'none', play: true, withThumb: false} as const;

  test('a video gives its slot in the queue back', async() => {
    const {item, video, middlewareHelper} = await wrapCachedGif();
    const render = item.load();
    await vi.waitFor(() => expect(video.src).toBe('blob:cached'));

    middlewareHelper.destroy();
    await expect(render).resolves.toBeDefined();
  });

  test('a video sticker gives its slot in the queue back', async() => {
    mocks.state.cacheContext = {type: 'full', downloaded: 1, url: 'blob:sticker'};
    const {item, middlewareHelper} = await queueMedia(({container, ...options}) => wrapSticker({...stickerOptions, div: container, ...options}));

    const cancelled = expect(item.load()).rejects.toMatchObject({type: 'MIDDLEWARE'});
    middlewareHelper.destroy();
    await cancelled;
  });

  test('a video sticker drawn without a queue is not rejected: few of its callers look at the render', async() => {
    mocks.state.cacheContext = {type: 'full', downloaded: 1, url: 'blob:sticker'};
    const middlewareHelper = getMiddleware();
    const {render} = await wrapSticker({...stickerOptions, div: document.createElement('div'), middleware: middlewareHelper.get()});
    const rejected = vi.fn();
    render!.catch(rejected);

    middlewareHelper.destroy();
    await pause(0);
    expect(rejected).not.toHaveBeenCalled();
  });
});
