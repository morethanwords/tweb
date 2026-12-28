export {};

const CHROME = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const load = async(userAgent: string) => {
  vi.resetModules();
  vi.stubGlobal('navigator', {userAgent, platform: '', vendor: 'Google Inc.', maxTouchPoints: 0});
  return import('@environment/userAgent');
};

test.each([
  ['a Chromebook', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${CHROME}`, false],
  ['a Mac', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${CHROME}`, true]
])('emoji are drawn by the system on Apple alone: %s', async(_, userAgent, expected) => {
  await load(userAgent);
  expect((await import('@environment/emojiSupport')).default).toBe(expected);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([
  ['x86', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${CHROME}`],
  ['ARM', `Mozilla/5.0 (X11; CrOS aarch64 15329.0.0) ${CHROME}`]
])('ChromeOS on %s is not taken for a Mac', async(_, userAgent) => {
  const {IS_APPLE, IS_CHROMEOS} = await load(userAgent);
  expect(IS_APPLE).toBe(false);
  expect(IS_CHROMEOS).toBe(true);
});

test.each([
  ['Chrome on a Mac', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${CHROME}`],
  ['Firefox on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0'],
  ['Safari on an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'],
  ['Chrome on an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1']
])('%s is Apple', async(_, userAgent) => {
  const {IS_APPLE, IS_CHROMEOS} = await load(userAgent);
  expect(IS_APPLE).toBe(true);
  expect(IS_CHROMEOS).toBe(false);
});

test('Windows is neither', async() => {
  const {IS_APPLE, IS_CHROMEOS} = await load(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME}`);
  expect([IS_APPLE, IS_CHROMEOS]).toEqual([false, false]);
});
