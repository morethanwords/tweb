import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import showNewMediaPopup from '@components/popups/newMedia';
import PopupElement from '@components/popups/indexTsx';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

test('a slow media popup is not closed, and holds dictation off with its draft till it is gone', async() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
  onTestFinished(() => void vi.useRealTimers());
  const draft = {_: 'draftMessage', message: 'words', date: 0} as any;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    dictation: {stopForHandOff: vi.fn()},
    getDictationTurn: () => 0,
    isDictationNewerThan: () => false,
    canSendPlain: () => true,
    dictationHandOffHolds: 0,
    getCurrentInputAsDraft: () => draft,
    richMessageInput: {field: {value: 'words'}},
    getAiEditorContext: (): undefined => undefined,
    setDraft: vi.fn()
  }) as any;
  const chat = {input: host, starsAmount: 0, getMessageSendingParams: () => ({peerId: 1})} as any;
  PopupElement.MANAGERS = {apiManager: {getLimit: () => Promise.resolve(1024)}} as any;

  showNewMediaPopup(chat, [new File(['x'], 'a.mp4', {type: 'video/mp4'})], 'media');
  await vi.waitFor(() => expect(host.messageInputField.value).toBe(''));
  expect(host.canStartDictation()).toBe(false);
  expect(host.setDraft).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(20e3);
  expect(host.canStartDictation()).toBe(false);
  expect(host.setDraft).not.toHaveBeenCalled();
  const popup = document.querySelector('.popup-new-media');
  expect(popup).not.toBeNull();

  (popup.querySelector('.popup-close') as HTMLElement)?.click();
  await vi.advanceTimersByTimeAsync(1e3);
  await vi.waitFor(() => expect(host.canStartDictation()).toBe(true));
  expect(host.setDraft).toHaveBeenCalledWith(draft, false, true);
});

test.each([false, true])('a media popup gone after the composer went to another chat gives the draft back to its own chat (editing: %s)', async(editing) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
  onTestFinished(() => void vi.useRealTimers());
  const draft = {_: 'draftMessage', message: 'words', date: 0} as any;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    dictation: {stopForHandOff: vi.fn()},
    getDictationTurn: () => 0,
    isDictationNewerThan: () => false,
    canSendPlain: () => true,
    dictationHandOffHolds: 0,
    getCurrentInputAsDraft: () => draft,
    richMessageInput: {field: {value: 'words'}},
    getAiEditorContext: (): undefined => undefined,
    setDraft: vi.fn(),
    editMsgId: editing ? 10 : undefined
  }) as any;
  const chat = {input: host, peerId: 1, threadId: 5, starsAmount: 0, getMessageSendingParams: () => ({peerId: 1})} as any;
  const syncDraft = vi.fn();
  PopupElement.MANAGERS = {
    apiManager: {getLimit: () => Promise.resolve(1024)},
    appDraftsManager: {syncDraft}
  } as any;

  showNewMediaPopup(chat, [new File(['x'], 'a.mp4', {type: 'video/mp4'})], 'media');
  await vi.waitFor(() => expect(host.messageInputField.value).toBe(''));

  chat.peerId = 2;
  chat.threadId = undefined;
  const popup = document.querySelectorAll('.popup-new-media');
  (popup[popup.length - 1].querySelector('.popup-close') as HTMLElement).click();
  await vi.advanceTimersByTimeAsync(1e3);
  if(editing) expect(syncDraft).not.toHaveBeenCalled();
  else await vi.waitFor(() => expect(syncDraft).toHaveBeenCalledWith({peerId: 1, threadId: 5, monoforumThreadId: undefined, localDraft: draft, onlyOverEmpty: true}));
  expect(host.setDraft).not.toHaveBeenCalled();
});

test('a media popup whose chat was left while it set itself up takes no draft from the chat shown now', async() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
  onTestFinished(() => void vi.useRealTimers());
  const draft = {_: 'draftMessage', message: 'other chat', date: 0} as any;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    dictation: {stopForHandOff: vi.fn()},
    getDictationTurn: () => 0,
    isDictationNewerThan: () => false,
    canSendPlain: () => true,
    dictationHandOffHolds: 0,
    getCurrentInputAsDraft: vi.fn(() => draft),
    richMessageInput: {field: {value: 'other chat'}},
    getAiEditorContext: (): undefined => undefined,
    setDraft: vi.fn()
  }) as any;
  const chat = {input: host, peerId: 1, starsAmount: 0, getMessageSendingParams: () => ({peerId: 1})} as any;
  const syncDraft = vi.fn();
  let giveLimit: (limit: number) => void;
  PopupElement.MANAGERS = {
    apiManager: {getLimit: () => new Promise<number>((resolve) => giveLimit = resolve)},
    appDraftsManager: {syncDraft}
  } as any;

  showNewMediaPopup(chat, [new File(['x'], 'a.mp4', {type: 'video/mp4'})], 'media');
  await vi.waitFor(() => expect(giveLimit).toBeDefined());
  chat.peerId = 2;
  giveLimit(1024);
  await vi.waitFor(() => expect(document.querySelectorAll('.popup-new-media').length).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(100);
  expect(host.getCurrentInputAsDraft).not.toHaveBeenCalled();
  expect(host.richMessageInput.field.value).toBe('other chat');

  const popup = document.querySelectorAll('.popup-new-media');
  (popup[popup.length - 1].querySelector('.popup-close') as HTMLElement).click();
  await vi.advanceTimersByTimeAsync(1e3);
  expect(syncDraft).not.toHaveBeenCalled();
  expect(host.setDraft).not.toHaveBeenCalled();
});
