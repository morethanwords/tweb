import gifToVideo from '@helpers/gifToVideo';
import createMp4VideoEncoder from '@components/mediaEditor/finalRender/createMp4VideoEncoder';

vi.mock('@components/mediaEditor/finalRender/createMp4VideoEncoder', () => ({default: vi.fn()}));

describe('gifToVideo', () => {
  const ops: string[] = [];
  let decoderClosed: boolean;

  beforeEach(() => {
    ops.length = 0;
    decoderClosed = false;

    class FakeImageDecoder {
      tracks = {ready: Promise.resolve(), selectedTrack: {frameCount: 2}};
      async decode() {
        return {image: {displayWidth: 5, displayHeight: 4, duration: 1e5, close() {}}};
      }
      close() {
        decoderClosed = true;
      }
    }
    class FakeOffscreenCanvas {
      getContext() {
        let fillStyle = '';
        return {
          set fillStyle(value: string) {
            fillStyle = value;
          },
          get fillStyle() {
            return fillStyle;
          },
          fillRect: () => ops.push('fillRect:' + fillStyle),
          drawImage: () => ops.push('drawImage')
        };
      }
    }
    class FakeVideoFrame {
      close() {}
    }
    vi.stubGlobal('ImageDecoder', FakeImageDecoder);
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    vi.stubGlobal('VideoFrame', FakeVideoFrame);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(createMp4VideoEncoder).mockReset();
  });

  it('puts every frame on white, since the transparent spots would show earlier frames or come out black', async() => {
    vi.mocked(createMp4VideoEncoder).mockResolvedValue({
      encoder: {encode() {}, flush: async() => {}, close() {}},
      finalize: async() => new Blob(['x'])
    } as any);

    await gifToVideo(new Blob(['gif']));
    expect(ops).toEqual(['fillRect:#fff', 'drawImage', 'fillRect:#fff', 'drawImage']);
  });

  it('closes the decoder when the encoder cannot be created', async() => {
    vi.mocked(createMp4VideoEncoder).mockRejectedValue(new Error('no encoder'));

    await expect(gifToVideo(new Blob(['gif']))).rejects.toThrow('no encoder');
    expect(decoderClosed).toBe(true);
  });
});
