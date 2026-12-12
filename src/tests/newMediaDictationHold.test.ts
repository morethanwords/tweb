import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import showNewMediaPopup from '@components/popups/newMedia';
import PopupElement from '@components/popups/indexTsx';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

test('the media popup holds the field from dictation while it sets itself up, and lets go once it is gone', async() => {
  let failLimit: (err: Error) => void;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    dictation: {stopForHandOff: vi.fn()},
    getDictationTurn: () => 0,
    isDictationNewerThan: () => false,
    canSendPlain: () => true,
    dictationHandOffHolds: 0
  }) as any;
  const chat = {input: host, starsAmount: 0, getMessageSendingParams: () => ({peerId: 1})} as any;
  PopupElement.MANAGERS = {apiManager: {getLimit: () => new Promise((_, reject) => failLimit = reject)}} as any;

  expect(host.canStartDictation()).toBe(true);
  showNewMediaPopup(chat, [new File(['x'], 'a.txt', {type: 'text/plain'})], 'document');
  expect(host.dictation.stopForHandOff).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(failLimit).toBeDefined());
  expect(host.canStartDictation()).toBe(false);

  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  onTestFinished(() => void process.off('unhandledRejection', unhandled));
  failLimit(new Error('limit'));
  await vi.waitFor(() => expect(host.canStartDictation()).toBe(true));
});
