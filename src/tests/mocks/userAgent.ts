/**
 * `IS_APPLE`, `IS_ANDROID`, `CHROMIUM_VERSION`, `IS_MOBILE` and `IS_APPLE_MOBILE` as a test sets them:
 * `appleEnv.isApple = true` for a Mac, `androidEnv.isAndroid = true` for Android, `chromiumEnv.version = 148` for a
 * Chromium, `mobileEnv.isMobile = true` for a phone, `mobileEnv.isAppleMobile = true` for an iPad; by default none of
 * them (jsdom's user agent is neither); the rest of `@environment/userAgent` stays as it is. Import it before what
 * reads the flags.
 */
export const appleEnv = {isApple: false};
export const androidEnv = {isAndroid: false};
export const chromiumEnv = {version: undefined as number | undefined};
export const mobileEnv = {isMobile: false, isAppleMobile: false};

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
    },
    get IS_MOBILE() {
      return mobileEnv.isMobile;
    },
    get IS_APPLE_MOBILE() {
      return mobileEnv.isAppleMobile;
    }
  };
});
