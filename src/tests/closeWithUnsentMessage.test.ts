// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import '@helpers/peerIdPolyfill';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import apiManagerProxy from '@lib/apiManagerProxy';
import appImManager from '@lib/appImManager';
import callsController from '@lib/calls/callsController';

test.each([
  ['the only tab, a message unsent: asks', 1, true, true],
  ['the only tab, all sent: closes', 1, false, false],
  ['another tab keeps the worker: closes', 2, true, false]
])('%s', (_, tabs, unsent, asks) => {
  Object.assign(appMediaPlaybackController, {getPlayingMedia: (): undefined => undefined});
  Object.assign(apiManagerProxy, {getOpenTabsCount: () => tabs, hasUnsentMessages: () => unsent});
  const ofCalls = vi.spyOn(callsController, 'wouldUnloadEndCall').mockReturnValue(false);

  const event = new Event('beforeunload', {cancelable: true});
  (appImManager as any).onBeforeUnload(event);
  expect(event.defaultPrevented).toBe(asks);
  ofCalls.mockRestore();
});
