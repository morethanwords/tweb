// @vitest-environment ./src/tests/domEnv.ts
import {loadTexture} from '@components/mediaEditor/webgl/loadTexture';

const size = vi.hoisted(() => ({naturalWidth: 0, naturalHeight: 0}));
vi.mock('@helpers/dom/loadDecodedImage', () => ({default: async() => size}));
vi.mock('@components/mediaEditor/canvas/createVideoForDrawing', () => ({default: vi.fn()}));

async function uploaded(naturalWidth: number, naturalHeight: number) {
  Object.assign(size, {naturalWidth, naturalHeight});
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage} as any);
  onTestFinished(() => void vi.restoreAllMocks());
  const texImage2D = vi.fn();
  const gl: any = {
    MAX_TEXTURE_SIZE: 0x0D33,
    getParameter: () => 4096,
    isContextLost: () => false,
    createTexture: () => ({}),
    bindTexture: vi.fn(),
    pixelStorei: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D
  };
  const result = await loadTexture({gl, mediaSrc: 'blob:', mediaType: 'image', videoTime: 0});
  const args = texImage2D.mock.calls[0];
  return {source: args[args.length - 1], media: result!.media};
}

describe('a picture opened in the media editor', () => {
  it('fits the texture limit of the GPU and keeps its own size', async() => {
    const {source, media} = await uploaded(1280, 20000);
    expect(source.height).toBe(4096);
    expect(source.width).toBe(262);
    expect(media).toMatchObject({width: 1280, height: 20000});
  });

  it('goes as it is when it fits', async() => {
    const {source} = await uploaded(4096, 1000);
    expect(source).toBe(size);
  });
});
