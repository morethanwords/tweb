const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';

async function hasNativeBanner(userAgent: string, platform = 'iPhone', maxTouchPoints = 5) {
  vi.resetModules();
  vi.stubGlobal('navigator', {userAgent, platform, maxTouchPoints, vendor: 'Apple Computer, Inc.'});
  return (await import('@environment/nativeAppBanner')).default;
}

afterEach(() => vi.unstubAllGlobals());

describe('the banner of the app Safari shows by itself', () => {
  test('is there in Safari on an iPhone and an iPad', async() => {
    expect(await hasNativeBanner(`${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`)).toBe(true);
    expect(await hasNativeBanner(MAC_SAFARI, 'MacIntel')).toBe(true);
  });

  test.each([
    ['Chrome', `${IPHONE} CriOS/131.0.0.0 Mobile/15E148 Safari/604.1`],
    ['Firefox', `${IPHONE} FxiOS/133.0 Mobile/15E148 Safari/605.1.15`],
    ['Edge', `${IPHONE} Version/18.0 EdgiOS/131.0.2903.92 Mobile/15E148 Safari/604.1`],
    ['the Google app', `${IPHONE} GSA/346.0.700 Mobile/15E148 Safari/604.1`],
    ['DuckDuckGo', `${IPHONE} Version/18.5 Mobile/15E148 DuckDuckGo/7 Safari/605.1.15`],
    ['an app\'s web view', `${IPHONE} Mobile/15E148`]
  ])('is not there in %s on an iPhone', async(_, userAgent) => {
    expect(await hasNativeBanner(userAgent)).toBe(false);
  });

  test('is not there on a Mac', async() => {
    expect(await hasNativeBanner(MAC_SAFARI, 'MacIntel', 0)).toBe(false);
  });
});
