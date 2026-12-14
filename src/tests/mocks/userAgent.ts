/**
 * `IS_APPLE`, `IS_ANDROID` and `CHROMIUM_VERSION` as a test sets them: `appleEnv.isApple = true` for a Mac,
 * `androidEnv.isAndroid = true` for Android, `chromiumEnv.version = 148` for a Chromium; by default none of them (jsdom's
 * user agent is neither); the rest of `@environment/userAgent` stays as it is. Import it before what reads the flags.
 */
export const appleEnv = {isApple: false};
export const androidEnv = {isAndroid: false};
export const chromiumEnv = {version: undefined as number};

vi.mock('@environment/userAgent', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@environment/userAgent')>();
  return {
    ...actual,
    get IS_APPLE() {
      return appleEnv.isApple;
    },
    get IS_ANDROID() {
      return androidEnv.isAndroid;
    },
    get CHROMIUM_VERSION() {
      return chromiumEnv.version;
    }
  };
});
