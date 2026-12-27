// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {PENDING_PAID_MESSAGES} from '@components/chat/pendingUndoableMessage';
import {PENDING_PAID_REACTIONS} from '@components/chat/reactions';
import appImManager from '@lib/appImManager';
import callsController from '@lib/calls/callsController';

beforeEach(() => {
  Object.assign(appMediaPlaybackController, {getPlayingMedia: (): undefined => undefined});
  vi.spyOn(callsController, 'wouldUnloadEndCall').mockReturnValue(false);
});

afterEach(() => {
  PENDING_PAID_MESSAGES.clear();
  PENDING_PAID_REACTIONS.clear();
  vi.restoreAllMocks();
});

function asksToStay() {
  const event = new Event('beforeunload', {cancelable: true});
  (appImManager as any).onBeforeUnload(event);
  return event.defaultPrevented;
}

test('a paid message said to be sent goes as the page is closed, which asks first', () => {
  const send = vi.fn(() => void PENDING_PAID_MESSAGES.delete(batch));
  const batch = {sendNow: send, abort: noop};
  PENDING_PAID_MESSAGES.add(batch);
  expect(asksToStay()).toBe(true);
  expect(asksToStay()).toBe(false);
  expect(send).toHaveBeenCalledOnce();
});

test('stars said to be sent go as the page is closed, which asks first', () => {
  const send = vi.fn(() => void PENDING_PAID_REACTIONS.delete('post'));
  PENDING_PAID_REACTIONS.set('post', {send} as any);
  expect(asksToStay()).toBe(true);
  expect(asksToStay()).toBe(false);
  expect(send).toHaveBeenCalledOnce();
});
