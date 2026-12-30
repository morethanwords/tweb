// @vitest-environment ./src/tests/domEnv.ts
import renderMediaWithFadeIn from '@helpers/dom/renderMediaWithFadeIn';

vi.mock('@helpers/dom/renderImageFromUrl', () => ({renderImageFromUrlPromise: () => Promise.resolve()}));

describe('a picture that has loaded', () => {
  afterEach(() => document.body.replaceChildren());

  const render = async(onRender?: (container: HTMLElement) => void, mount = false) => {
    const container = document.createElement('div');
    const thumbImage = new Image();
    const media = new Image();
    container.append(thumbImage);
    if(mount) document.body.append(container);

    const onRenderFinish = vi.fn();
    await renderMediaWithFadeIn({
      container,
      media,
      url: 'blob:1',
      needFadeIn: true,
      thumbImage,
      onRender: () => onRender?.(container),
      onRenderFinish
    });

    expect(media.parentElement).toBe(container);
    return {isFading: media.classList.contains('fade-in'), hasThumb: thumbImage.isConnected, onRenderFinish};
  };

  test('fades in over what is seen instead of it', async() => {
    const {isFading, hasThumb, onRenderFinish} = await render(undefined, true);
    expect(isFading).toBe(true);
    expect(hasThumb).toBe(true);
    expect(onRenderFinish).not.toHaveBeenCalled();
  });

  test('is just there when its container is not mounted yet', async() => {
    const {isFading, onRenderFinish} = await render();
    expect(isFading).toBe(false);
    expect(onRenderFinish).toHaveBeenCalledOnce();
  });

  test('fades in when it is what mounts the container, as a map', async() => {
    const {isFading, onRenderFinish} = await render((container) => document.body.append(container));
    expect(isFading).toBe(true);
    expect(onRenderFinish).not.toHaveBeenCalled();
  });
});
