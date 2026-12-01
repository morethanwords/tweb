import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';

vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@components/wrappers/sticker', () => ({default: vi.fn(() => Promise.reject(new Error('no animation')))}));

let wrapStickerAnimation: typeof import('@components/wrappers/stickerAnimation')['default'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({default: wrapStickerAnimation} = await import('@components/wrappers/stickerAnimation'));
});

describe('wrapStickerAnimation', () => {
  it('removes its element and scroll listener when the animation fails to load', async() => {
    const container = document.createElement('div');
    const removeEventListener = vi.spyOn(container, 'removeEventListener');
    const {animationDiv, stickerPromise} = wrapStickerAnimation({
      doc: {} as any,
      side: 'right',
      size: 240,
      target: document.createElement('div'),
      scrollable: {container} as any
    } as any);
    document.body.append(animationDiv);

    await expect(stickerPromise).rejects.toThrow('no animation');
    await Promise.resolve();

    expect(animationDiv.isConnected).toBe(false);
    expect(removeEventListener).toHaveBeenCalledWith('scroll', expect.any(Function));
  });
});
