import '@helpers/peerIdPolyfill';
import type {AvailableEffect} from '@layer';
import type {Middleware} from '@helpers/middleware';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@components/wrappers/stickerAnimation', () => ({default: vi.fn(() => ({animationDiv: document.createElement('div'), stickerPromise: new Promise(() => {})}))}));

let fireMessageEffect: typeof import('@components/chat/messageRender')['fireMessageEffect'];
let rootScope: typeof import('@lib/rootScope')['default'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  // * what the imports load on their own is not this test's business
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({fireMessageEffect} = await import('@components/chat/messageRender'));
  ({default: rootScope} = await import('@lib/rootScope'));
});

const effectId = '1' as DocId;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(opts: {effect?: () => Promise<AvailableEffect>, getDoc?: () => Promise<unknown>}) {
  rootScope.managers = {
    appReactionsManager: {getAvailableEffect: opts.effect ?? (() => Promise.resolve({effect_sticker_id: '2'} as AvailableEffect))},
    appDocsManager: {getDoc: opts.getDoc ?? (() => Promise.resolve({}))}
  } as any;
  return document.createElement('div');
}

describe('fireMessageEffect', () => {
  it('lets the effect play again when the chat was left before it loaded', async() => {
    const element = setup({});
    fireMessageEffect({element, middleware: (() => false) as Middleware, effectId});
    await flush();

    expect(element.dataset.playing).toBeUndefined();
  });

  it('lets the effect play again when its sticker failed to load', async() => {
    const element = setup({getDoc: () => Promise.reject(new Error('no doc'))});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fireMessageEffect({element, middleware: (() => true) as Middleware, effectId});
    await flush();

    expect(element.dataset.playing).toBeUndefined();
  });

  it('keeps the flag while the effect plays', async() => {
    const element = setup({});
    fireMessageEffect({element, middleware: (() => true) as Middleware, effectId});
    await flush();

    expect(element.dataset.playing).toBe('1');
  });

  it('starts a new attempt after the animation failed to load', async() => {
    const element = setup({});
    const wrap = (await import('@components/wrappers/stickerAnimation')).default as unknown as ReturnType<typeof vi.fn>;
    wrap.mockClear();
    wrap.mockImplementationOnce(() => ({animationDiv: document.createElement('div'), stickerPromise: Promise.reject(new Error('no animation'))}));

    fireMessageEffect({element, middleware: (() => true) as Middleware, effectId});
    await flush();
    expect(element.dataset.playing).toBeUndefined();

    fireMessageEffect({element, middleware: (() => true) as Middleware, effectId});
    await flush();
    expect(wrap).toHaveBeenCalledTimes(2);
    expect(element.dataset.playing).toBe('1');
  });
});
