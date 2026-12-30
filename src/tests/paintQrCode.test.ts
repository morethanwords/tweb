// @vitest-environment ./src/tests/domEnv.ts
import {paintQrCode} from '@helpers/qrCode/paintQrCode';

class QRCodeStylingStub {
  public _canvasDrawingPromise = Promise.resolve();

  public append(host: HTMLElement) {
    host.append(document.createElement('canvas'));
  }
}

describe('paintQrCode', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('waits for the current qr-code-styling canvas promise', async() => {
    vi.stubGlobal('fetch', vi.fn(async() => ({
      ok: true,
      text: async() => '<svg style="fill:#000;"></svg>'
    })));

    const host = document.createElement('div');
    const result = await paintQrCode({
      data: 'test',
      size: 128,
      host,
      background: '#fff',
      foreground: '#000',
      logoColor: '#123456',
      QRCodeStylingCtor: QRCodeStylingStub
    });

    expect(result.canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(result.canvas.parentElement).toBe(host);
  });

  it('leaves a reader room for more damage than the logo does', async() => {
    vi.stubGlobal('fetch', vi.fn(async() => ({ok: true, text: async() => '<svg style="fill:#000;"></svg>'})));
    const makeCode = vi.fn();
    await paintQrCode({
      data: 'test',
      size: 128,
      host: document.createElement('div'),
      background: '#fff',
      foreground: '#000',
      logoColor: '#abcdef',
      QRCodeStylingCtor: class extends QRCodeStylingStub {
        constructor(options: object) {
          super();
          makeCode(options);
        }
      }
    });

    // * the share of what the level restores
    expect(makeCode.mock.lastCall![0].imageOptions.imageSize).toBeLessThan(.5);
  });

  it('draws again after the logo did not load once', async() => {
    const fetchLogo = vi.fn(async(): Promise<{ok: boolean, text: () => Promise<string>}> => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchLogo);
    const paint = () => paintQrCode({
      data: 'test',
      size: 128,
      host: document.createElement('div'),
      background: '#fff',
      foreground: '#000',
      logoColor: '#654321',
      QRCodeStylingCtor: QRCodeStylingStub
    }).then(() => 'drawn', () => 'failed');

    expect(await paint()).toBe('failed');
    fetchLogo.mockImplementation(async() => ({ok: false, text: async() => '<html>Bad Gateway</html>'}));
    expect(await paint()).toBe('failed');
    fetchLogo.mockImplementation(async() => ({ok: true, text: async() => '<svg style="fill:#000;"></svg>'}));
    expect(await paint()).toBe('drawn');
    expect(await paint()).toBe('drawn');
    expect(fetchLogo).toHaveBeenCalledTimes(3);
  });
});
