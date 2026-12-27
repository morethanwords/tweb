// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import PaidMessagesInterceptor, {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const PROFILE = (10 as UserId).toPeerId(false);
const SONG_MID = -1;

afterEach(() => {
  vi.restoreAllMocks();
});

test('a song of a profile reaches every chat it is forwarded to, one refused at first too', async() => {
  const messages = new Map<number, object>([[SONG_MID, {
    _: 'message',
    mid: SONG_MID,
    peerId: PROFILE,
    pFlags: {local: true, fakeForSavedMusic: true},
    media: {_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', id: 'song', access_hash: '1', file_reference: []}}
  }]]);
  const appMessagesManager = {
    getMessageByPeer: async(_peerId: PeerId, mid: number) => messages.get(mid),
    sendOther: vi.fn(),
    forwardMessages: vi.fn(async() => {})
  };
  const managers = {apiManager: {getConfig: async() => ({message_length_max: 4096})}, appMessagesManager} as any;
  const payment = vi.spyOn(PaidMessagesInterceptor, 'prepareStarsForPayment').mockResolvedValue(undefined);
  const send = (userId: number) => {
    const peerId = (userId as UserId).toPeerId(false);
    return ChatInput.sendMessageWithForward({
      sendingParams: {peerId},
      forwarding: {[PROFILE]: [SONG_MID]},
      slowModeParams: {peerId, managers, element: document.createElement('button')}
    });
  };

  expect(await send(1)).toBeTruthy();
  payment.mockResolvedValueOnce(PAYMENT_REJECTED);
  expect(await send(2)).toBe(false);
  expect(await send(3)).toBeTruthy();
  expect(await send(2)).toBeTruthy();

  expect(appMessagesManager.sendOther.mock.calls.map(([{peerId, inputMedia}]) => [peerId, inputMedia.id.id])).toEqual([
    [1, 'song'],
    [3, 'song'],
    [2, 'song']
  ]);
  expect(appMessagesManager.forwardMessages).not.toHaveBeenCalled();
});
