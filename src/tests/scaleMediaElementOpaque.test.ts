import scaleMediaElement from '@helpers/canvas/scaleMediaElement';
import {MediaSize} from '@helpers/mediaSize';

describe('scaleMediaElement', () => {
  let calls: string[];
  let fillStyle: string;

  beforeEach(() => {
    calls = [];
    fillStyle = '';
    const ctx = {
      set fillStyle(value: string) {
        fillStyle = value;
      },
      get fillStyle() {
        return fillStyle;
      },
      fillRect: () => calls.push('fillRect:' + fillStyle),
      drawImage: () => calls.push('drawImage')
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as any);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(new Blob(['x'])));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const size = new MediaSize(10, 10);
  const media = {} as CanvasImageSource;

  it('puts a JPEG on white, since transparent pixels would be encoded black', async() => {
    await scaleMediaElement({media, size, opaque: true});
    expect(calls).toEqual(['fillRect:#fff', 'drawImage']);
  });

  it('leaves a JPEG as it was drawn unless asked for white', async() => {
    await scaleMediaElement({media, size});
    expect(calls).toEqual(['drawImage']);
  });

  it('leaves a PNG transparent', async() => {
    await scaleMediaElement({media, size, mimeType: 'image/png', opaque: true});
    expect(calls).toEqual(['drawImage']);
  });
});
