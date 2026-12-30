// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, expect, onTestFinished, test, vi} from 'vitest';
import {createRoot} from 'solid-js';
import * as editorContext from '@components/mediaEditor/context';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  renderers: [] as {init: any, destroy: any}[],
  encoders: [] as {close: any}[],
  initError: undefined as Error | undefined,
  flushError: undefined as Error | undefined
}));

function makeRenderer() {
  const renderer = {
    init: vi.fn(async() => {
      if(renderer === mocks.renderers[1] && mocks.initError) throw mocks.initError;
    }),
    getTotalFrames: () => 2,
    getRatio: () => 1,
    renderFrame: vi.fn(async() => {}),
    getRenderedFrame: (): CanvasImageSource | undefined => undefined,
    destroy: vi.fn()
  };
  mocks.renderers.push(renderer);
  return renderer;
}

function makeEncoder() {
  const encoder = {
    configure: vi.fn(),
    encode: vi.fn(),
    flush: vi.fn(async() => {
      if(mocks.flushError) throw mocks.flushError;
    }),
    close: vi.fn()
  };
  mocks.encoders.push(encoder);
  return encoder;
}

vi.mock('@components/mediaEditor/finalRender/lottieStickerFrameByFrameRenderer', () => ({default: function() {
  return makeRenderer();
}}));
vi.mock('@components/mediaEditor/finalRender/imageStickerFrameByFrameRenderer', () => ({default: function() {
  return makeRenderer();
}}));
vi.mock('@components/mediaEditor/finalRender/videoStickerFrameByFrameRenderer', () => ({default: function() {
  return makeRenderer();
}}));
vi.mock('@components/mediaEditor/finalRender/drawStickerLayer', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/finalRender/createMp4VideoEncoder', () => ({
  default: async() => ({encoder: makeEncoder(), finalize: async() => new Blob()})
}));
vi.mock('mediabunny', () => {
  class Output {
    target = {buffer: new ArrayBuffer(0)};
    addVideoTrack() {}
    addAudioTrack() {}
    async start() {}
    async finalize() {}
  }
  return {
    Output,
    BufferTarget: class {},
    Mp4OutputFormat: class {},
    EncodedVideoPacketSource: class {},
    EncodedAudioPacketSource: class {},
    EncodedPacket: {fromEncodedChunk: (chunk: unknown) => chunk}
  };
});
vi.mock('@components/mediaEditor/context', () => ({
  useMediaEditorContext: () => ({
    editorState: {pixelRatio: 1},
    mediaState: {videoCropStart: 0, videoCropLength: 1, videoMuted: true, videoThumbnailPosition: 0},
    getMediaBlob: async(): Promise<Blob | null> => null,
    dontCreatePreview: true
  })
}));

import StickerType from '@config/stickerType';
import renderToVideoGIF from '@components/mediaEditor/finalRender/renderToVideoGIF';
import renderToActualVideo from '@components/mediaEditor/finalRender/renderToActualVideo';

vi.stubGlobal('VideoFrame', class {
  close() {}
});
vi.stubGlobal('VideoEncoder', function() {
  return makeEncoder();
});

const sticker = (id: number) => ({id, type: 'sticker', scale: 1, sticker: {sticker: StickerType.Lottie}} as any);
const canvas = () => document.createElement('canvas');
const ctx = () => ({clearRect: vi.fn(), fillRect: vi.fn(), drawImage: vi.fn()} as any);

const frameInputs = () => ({
  scaledWidth: 100,
  scaledHeight: 100,
  scaledLayers: [sticker(1), sticker(2)],
  ctx: ctx(),
  imageCanvas: canvas(),
  brushCanvas: canvas(),
  resultCanvas: canvas()
});

const renderGIF = () => renderToVideoGIF(frameInputs());

function makeVideo(atEnd = false) {
  const video = new EventTarget() as any;
  let currentTime = 0;
  Object.defineProperty(video, 'currentTime', {
    get: () => atEnd ? video.duration : currentTime,
    set: (value: number) => {
      currentTime = value;
      queueMicrotask(() => video.dispatchEvent(new Event('seeked')));
    }
  });
  return Object.assign(video, {
    duration: 1,
    src: 'blob:edited-video',
    paused: true,
    pause: vi.fn(),
    play: vi.fn(async() => {}),
    load: vi.fn(),
    requestVideoFrameCallback: vi.fn(() => 1),
    cancelVideoFrameCallback: vi.fn()
  });
}

afterEach(() => {
  mocks.renderers = [];
  mocks.encoders = [];
  mocks.initError = mocks.flushError = undefined;
  vi.restoreAllMocks();
});

function expectAllLetGo() {
  expect(mocks.renderers).toHaveLength(2);
  mocks.renderers.forEach((renderer) => expect(renderer.destroy).toHaveBeenCalled());
  expect(mocks.encoders).toHaveLength(1);
  expect(mocks.encoders[0].close).toHaveBeenCalled();
}

test('a photo\'s sticker that cannot be played lets go of the encoder and of the other stickers\' players', async() => {
  mocks.initError = new Error('STICKER_UNAVAILABLE');

  const result = await renderGIF();

  await expect(result.getResult()).rejects.toBe(mocks.initError);
  await vi.waitFor(expectAllLetGo);
});

test('a photo\'s encoder that fails lets go of itself and of the players', async() => {
  mocks.flushError = new Error('EncodingError');

  const result = await renderGIF();

  await expect(result.getResult()).rejects.toBe(mocks.flushError);
  expectAllLetGo();
});

test('a photo\'s render that is done lets go of them too', async() => {
  const result = await renderGIF();

  await expect(result.getResult()).resolves.toMatchObject({hasSound: false});
  expectAllLetGo();
});

test.each([
  {choice: 'default', position: undefined, expected: 0.25},
  {choice: 'excluded zero', position: 0, expected: 0.25},
  {choice: 'chosen', position: 0.5, expected: 0.5},
  {choice: 'excluded end', position: 1, expected: 0.75 - 1 / 30}
])('a trimmed video uses the $choice cover frame', async({position, expected}) => {
  const {createContextValue} = await vi.importActual<typeof editorContext>('@components/mediaEditor/context');
  const context = createRoot((dispose) => {
    onTestFinished(dispose);
    return createContextValue({mediaType: 'video', getMediaBlob: async() => new Blob(['video']), dontCreatePreview: true} as any);
  });
  context.mediaState.videoMuted = true;
  context.mediaState.videoCropStart = 0.25;
  context.mediaState.videoCropLength = 0.5;
  if(position !== undefined) context.mediaState.videoThumbnailPosition = position;
  vi.spyOn(editorContext, 'useMediaEditorContext').mockReturnValue(context);

  const video = makeVideo();
  video.play.mockImplementation(async() => {
    video.currentTime = video.duration;
  });
  const covers: number[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage: () => covers.push(video.currentTime)} as any);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob()));

  const result = await renderToActualVideo({
    ...frameInputs(),
    scaledLayers: [],
    renderingPayload: {media: {video, width: 100, height: 100}} as any,
    hasAnimatedStickers: false,
    imageCanvasGL: {bindTexture: vi.fn(), texSubImage2D: vi.fn()} as any,
    drawToImageCanvas: vi.fn()
  });

  await result.getResult();
  expect(covers).toEqual([expected]);
});

test('a video\'s sticker that cannot be played lets go of the encoder, the players, the window and the video', async() => {
  mocks.initError = new Error('STICKER_UNAVAILABLE');
  const video = makeVideo();
  const removeWindowListener = vi.spyOn(window, 'removeEventListener');

  const result = await renderToActualVideo({
    ...frameInputs(),
    renderingPayload: {media: {video, width: 100, height: 100}} as any,
    hasAnimatedStickers: true,
    imageCanvasGL: {} as WebGLRenderingContext,
    drawToImageCanvas: vi.fn()
  });

  await expect(result.getResult()).rejects.toBe(mocks.initError);
  await vi.waitFor(expectAllLetGo);
  expect(removeWindowListener.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(['focus', 'blur']));
  expect(video.src).toBe('');
});

test('a video\'s render that fails while the window is out of focus stops checking its frames', async() => {
  mocks.flushError = new Error('ENCODE_FAILED');
  const result = await renderToActualVideo({
    ...frameInputs(),
    renderingPayload: {media: {video: makeVideo(true), width: 100, height: 100}} as any,
    hasAnimatedStickers: true,
    imageCanvasGL: {} as WebGLRenderingContext,
    drawToImageCanvas: vi.fn()
  });
  window.dispatchEvent(new Event('blur'));
  await expect(result.getResult()).rejects.toBe(mocks.flushError);
  window.dispatchEvent(new Event('focus'));

  const requestFrame = vi.spyOn(window, 'requestAnimationFrame');
  await pause(100);
  expect(requestFrame).not.toHaveBeenCalled();
});
