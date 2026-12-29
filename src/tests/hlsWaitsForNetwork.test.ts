// @vitest-environment ./src/tests/domEnv.ts
import type {HlsConfig} from 'hls.js';
import {initVideoHls} from '@lib/hls/initVideoHls';

const mocks = vi.hoisted(() => ({config: undefined as unknown as HlsConfig, defaults: undefined as unknown as HlsConfig}));

vi.mock('hls.js', async(importOriginal) => {
  const {default: Hls} = await importOriginal<typeof import('hls.js')>();
  mocks.defaults = Hls.DefaultConfig;
  return {
    default: class {
      public static DefaultConfig = Hls.DefaultConfig;
      constructor(config: Partial<HlsConfig>) {
        mocks.config = {...Hls.DefaultConfig, ...config};
      }

      public loadSource() {}
      public attachMedia() {}
    }
  };
});

// Out of retries hls.js stops loading until it is told to start anew, which nothing in the app does.
test.each(['fragLoadPolicy', 'playlistLoadPolicy'] as const)('however long there is no connection, %s goes on asking', async(name) => {
  await initVideoHls({video: document.createElement('video'), src: 'hls/1'});
  const policy = mocks.config[name].default;
  expect(policy.timeoutRetry?.maxNumRetry).toBe(Infinity);
  // * a file that is broken is still given up on for another quality
  expect(policy.errorRetry).toEqual(mocks.defaults[name].default.errorRetry);
});
