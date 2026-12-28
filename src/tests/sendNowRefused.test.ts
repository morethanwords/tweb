// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  showSendError: vi.fn(async() => false),
  showPeerPopup: vi.fn(),
  sendScheduledMessages: vi.fn()
}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@components/showSendError', () => ({default: mocks.showSendError}));
vi.mock('@components/popups/peer', () => ({default: mocks.showPeerPopup}));
vi.mock('@lib/rootScope', () => ({default: {managers: {appMessagesManager: {sendScheduledMessages: mocks.sendScheduledMessages}}}}));

import showSendNowPopup from '@components/popups/sendNow';

const PEER_ID = (5 as UserId).toPeerId(false);

const press = async() => {
  showSendNowPopup(PEER_ID, [1]);
  mocks.showPeerPopup.mock.lastCall![1].buttons[0].callback();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(() => vi.clearAllMocks());

test('a scheduled message the server refuses to send now is said', async() => {
  mocks.sendScheduledMessages.mockImplementationOnce(() => Promise.reject({type: 'CHAT_WRITE_FORBIDDEN'}));
  await press();
  expect(mocks.sendScheduledMessages).toHaveBeenCalledExactlyOnceWith(PEER_ID, [1]);
  expect(mocks.toastError).toHaveBeenCalledOnce();
  expect(mocks.toastError.mock.calls[0][0]).toEqual({type: 'CHAT_WRITE_FORBIDDEN'});
});

test('a reason that is said is not followed by the general words', async() => {
  mocks.sendScheduledMessages.mockImplementationOnce(() => Promise.reject({type: 'PEER_FLOOD'}));
  mocks.showSendError.mockResolvedValueOnce(true);
  await press();
  expect(mocks.showSendError).toHaveBeenCalledExactlyOnceWith({peerId: PEER_ID, error: {type: 'PEER_FLOOD'}});
  expect(mocks.toastError).not.toHaveBeenCalled();
});

test('one that is sent says nothing', async() => {
  mocks.sendScheduledMessages.mockImplementationOnce(() => Promise.resolve());
  await press();
  expect(mocks.toastError).not.toHaveBeenCalled();
});
