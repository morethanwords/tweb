// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, beforeEach, expect, test, vi} from 'vitest';
import deferredPromise from '@helpers/cancellablePromise';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

const file = new Blob(['video']);
const mocks = vi.hoisted(() => ({initWebGL: vi.fn(), renderToActualVideo: vi.fn()}));

vi.mock('@components/mediaEditor/webgl/initWebGL', () => ({initWebGL: mocks.initWebGL}));
vi.mock('@components/mediaEditor/webgl/draw', () => ({draw: vi.fn()}));
vi.mock('@components/mediaEditor/canvas/brushPainter', () => ({default: class {
  saveLastLine() {}
  drawLine() {}
}}));
vi.mock('@components/mediaEditor/canvas/useCropOffset', () => ({useCropOffset: () => () => ({})}));
vi.mock('@components/mediaEditor/utils', () => ({
  checkIfHasAnimatedStickers: () => false, cleanupWebGl: vi.fn(), getDrawOptions: vi.fn(), getQualitySide: () => 720, snapToAvailableQuality: () => 720
}));
vi.mock('@components/mediaEditor/finalRender/getResultSize', () => ({default: () => [100, 100]}));
vi.mock('@components/mediaEditor/finalRender/getResultTransform', () => ({default: () => ({scale: 1})}));
vi.mock('@components/mediaEditor/finalRender/getScaledLayersAndLines', () => ({default: () => ({scaledLayers: [], scaledLines: []})}));
vi.mock('@components/mediaEditor/finalRender/renderToActualVideo', () => ({default: mocks.renderToActualVideo}));
vi.mock('@components/mediaEditor/finalRender/renderToImage', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/finalRender/renderToVideoGIF', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/finalRender/spawnAnimatedPreview', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/context', () => ({
  useMediaEditorContext: () => ({
    editorState: {finalTransform: {scale: 1}},
    mediaState: {resizableLayers: [], videoCropStart: 0, videoQuality: 720},
    mediaSrc: 'blob:of-the-opener',
    mediaType: 'video',
    hasModifications: () => true,
    getMediaBlob: async() => file
  })
}));

let createFinalResult: typeof import('@components/mediaEditor/finalRender/createFinalResult')['createFinalResult'];
beforeAll(async() => {
  stubComponentGlobals();
  ({createFinalResult} = await import('@components/mediaEditor/finalRender/createFinalResult'));
}, 60_000);

const revoke = vi.fn();
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as any);
  URL.createObjectURL = vi.fn((blob) => blob === file ? 'blob:of-the-render' : 'blob:other');
  URL.revokeObjectURL = revoke;
  mocks.initWebGL.mockResolvedValue({media: {width: 1, height: 1}});
});
afterEach(() => {
  vi.restoreAllMocks();
  revoke.mockClear();
});

test('a video is rendered from an address of its own, which lives until the rendering ends', async() => {
  const rendered = deferredPromise<{blob: Blob}>();
  mocks.renderToActualVideo.mockResolvedValue({getResult: () => rendered});
  await createFinalResult();
  expect(mocks.initWebGL.mock.lastCall![0].mediaSrc).toBe('blob:of-the-render');
  await Promise.resolve();
  expect(revoke).not.toHaveBeenCalled();

  rendered.resolve({blob: file});
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:of-the-render'));
});

test('the address goes with a rendering that was canceled or did not start', async() => {
  mocks.renderToActualVideo.mockResolvedValue({getResult: () => Promise.reject(new Error('canceled'))});
  await createFinalResult();
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledOnce());

  mocks.renderToActualVideo.mockRejectedValue(new Error('no decoder'));
  await expect(createFinalResult()).rejects.toThrow('no decoder');
  expect(revoke).toHaveBeenCalledTimes(2);
});
