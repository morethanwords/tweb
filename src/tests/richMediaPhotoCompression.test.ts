const scale = vi.hoisted(() => vi.fn());

vi.mock('@environment/webpSupport', () => ({default: false}));
vi.mock('@environment/videoSupport', () => ({IS_MOV_SUPPORTED: false}));
vi.mock('@lib/apiManagerProxy', () => ({default: {invoke: vi.fn(), invokeVoid: vi.fn()}}));
vi.mock('@helpers/canvas/scaleMediaElement', () => ({default: scale}));
vi.mock('@helpers/dom/renderImageFromUrl', () => ({
  renderImageFromUrlPromise: async(image: HTMLImageElement) => {
    Object.defineProperty(image, 'naturalWidth', {value: 4000});
    Object.defineProperty(image, 'naturalHeight', {value: 3000});
  }
}));

import prepareRichMediaUpload from '@components/chat/inputEditor/prepareRichMediaUpload';
import {PHOTO_COMPRESSED_QUALITY, PHOTO_MAX_BYTES} from '@helpers/canvas/photoUploadPreparation';

const blobOfSize = (size: number) => ({size} as Blob);

describe('a photo of a rich message', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    scale.mockReset();
  });

  afterEach(() => vi.restoreAllMocks());

  test('resized to a result over the size budget is encoded again, compressed', async() => {
    const big = blobOfSize(PHOTO_MAX_BYTES + 1);
    const small = blobOfSize(PHOTO_MAX_BYTES - 1);
    scale.mockResolvedValueOnce({blob: big, size: {width: 2560, height: 1920}}).mockResolvedValueOnce({blob: small, size: {width: 2560, height: 1920}});

    const result = await prepareRichMediaUpload(new File(['x'], 'photo.jpg', {type: 'image/jpeg'}));
    expect(scale).toHaveBeenCalledTimes(2);
    expect(scale.mock.calls[1][0].quality).toBe(PHOTO_COMPRESSED_QUALITY);
    expect(result.file).toBe(small);
  });

  test('resized to a result within the budget is encoded once', async() => {
    const fits = blobOfSize(1000);
    scale.mockResolvedValue({blob: fits, size: {width: 2560, height: 1920}});

    const result = await prepareRichMediaUpload(new File(['x'], 'photo.jpg', {type: 'image/jpeg'}));
    expect(scale).toHaveBeenCalledTimes(1);
    expect(result.file).toBe(fits);
  });
});
