// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, expect, test, vi} from 'vitest';

const invokeVoid = vi.hoisted(() => vi.fn());
vi.mock('@lib/serviceWorker/index.service', async() => ({
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {invokeVoid}
}));

import {APP_URL} from '@/tests/helpers/servicePush';
import onShareFetch, {checkWindowClientForDeferredShare} from '@lib/serviceWorker/share';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('what is shared to the installed app goes to the app\'s own page, and to the window opened by it', async() => {
  const redirect = vi.fn();
  vi.stubGlobal('Response', {redirect});
  vi.stubGlobal('registration', {scope: APP_URL});

  const data = new FormData();
  data.set('text', 'Hello');
  let response: Promise<unknown> | undefined;
  onShareFetch({
    request: {formData: async() => data},
    resultingClientId: 'opened',
    respondWith: (promise: Promise<unknown>) => response = promise
  } as any, '');
  await response;
  expect(redirect).toHaveBeenCalledWith(APP_URL);

  const opened = {id: 'opened'} as WindowClient;
  checkWindowClientForDeferredShare(opened);
  expect(invokeVoid).toHaveBeenCalledWith('share', expect.objectContaining({text: 'Hello'}), opened);
});
