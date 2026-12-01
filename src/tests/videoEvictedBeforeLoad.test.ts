import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getMiddleware} from '@helpers/middleware';
import generateEmptyThumb from '@lib/storages/utils/thumbs/generateEmptyThumb';
import '@helpers/peerIdPolyfill';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {ThumbCache} from '@lib/storages/thumbs';
import type {LazyLoadElementBase} from '@components/lazyLoadQueueBase';

// A GIF the worker already had when its bubble was built is shown with no download button: there is nothing to
// download. By the time the bubble comes into view its blob URL may be gone - the worker keeps a few of them for every
// chat and tab, and lets the oldest go. The bubble then loads it again rather than waiting for a URL it no longer has.

const mocks = vi.hoisted(() => {
  const noop = vi.fn();
  // * what the tab's mirror of the worker's object URLs holds for the GIF
  const state = {cacheContext: undefined as ThumbCache};
  return {
    state,
    apiManagerProxy: new Proxy({}, {
      get: (_, key) => key === 'getCacheContext' ? () => state.cacheContext : noop
    })
  };
});

vi.mock('@lib/apiManagerProxy', () => ({default: mocks.apiManagerProxy}));

let wrapVideo: typeof import('@components/wrappers/video').default;
let downloadMediaURL: ReturnType<typeof vi.spyOn>;

beforeAll(async() => {
  stubBrowserGlobals();
  wrapVideo = (await import('@components/wrappers/video')).default;
  downloadMediaURL = vi.spyOn((await import('@lib/appDownloadManager')).default, 'downloadMediaURL');
}, 180e3);

afterEach(() => {
  downloadMediaURL.mockReset();
  document.body.replaceChildren();
});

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

  mocks.state.cacheContext = {type: 'full', downloaded: doc.size, url: 'blob:cached'};
  downloadMediaURL.mockImplementation(async() => {
    mocks.state.cacheContext = {type: 'full', downloaded: doc.size, url: 'blob:fresh'};
    return mocks.state.cacheContext.url;
  });

  const container = document.createElement('div');
  document.body.append(container);
  const push = vi.fn();
  const {video} = await wrapVideo({
    doc,
    container,
    boxWidth: 320,
    boxHeight: 240,
    canAutoplay: true,
    lazyLoadQueue: {queueId: 1, push} as any,
    middleware: getMiddleware().get()
  });

  expect(push).toHaveBeenCalledOnce();
  const item = push.mock.calls[0][0] as LazyLoadElementBase;
  // * the worker's LRU lets the blob URL go
  const evict = () => mocks.state.cacheContext = generateEmptyThumb('full');
  // * the GIF is given `url` to play, and is rendered once it can play
  const playsFrom = async(render: Promise<unknown>, url: string) => {
    await vi.waitFor(() => expect(video.src).toBe(url));
    video.dispatchEvent(new Event('canplay'));
    await expect(render).resolves.toBeDefined();
  };
  return {doc, item, evict, playsFrom};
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
