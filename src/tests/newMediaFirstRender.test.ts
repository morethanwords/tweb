// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {onCleanup} from 'solid-js';
import {render} from 'solid-js/web';
import EmoticonsSearch from '@components/emoticonsDropdown/search';
import {getOverlayRoot} from '@helpers/appWindow';
import {appSettings, setAppSettingsSilent} from '@stores/appSettings';
import pressKey from '@/tests/helpers/pressKey';
import ChatInput from '@components/chat/input';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import showNewMediaPopup, {getCurrentNewMediaPopup} from '@components/popups/newMedia';
import PopupElement, {destroyPopups} from '@components/popups/indexTsx';
import {ChatType} from '@components/chat/chatType';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import deferred from '@/tests/helpers/deferred';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import LIMIT_DEFAULTS from '@config/limitDefaults';
import rootScope from '@lib/rootScope';
import {setAccountLocking, setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';
import clearPopups from '@/tests/helpers/clearPopups';

vi.mock('@helpers/canvas/getTextWidth', () => ({default: () => 10}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const showLimitPopup = vi.fn();
Object.assign(hotReloadGuard, {showLimitPopup});
vi.mock('@components/emojiDropdownButton', () => ({
  default: () => ({button: document.createElement('button'), dispose: () => {}}),
  useEmojiDropdown: vi.fn()
}));

function openOverDraft(message = 'words', chatFields: object = {}, managers: object = {}) {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
  onTestFinished(() => void vi.useRealTimers());
  const draft = {_: 'draftMessage', message, date: 0} as any;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    dictation: {stopForHandOff: vi.fn()},
    getDictationTurn: () => 0,
    isDictationNewerThan: () => false,
    canSendPlain: () => true,
    dictationHandOffHolds: 0,
    getCurrentInputAsDraft: vi.fn(() => message ? draft : undefined),
    richMessageInput: {field: {value: message}},
    getAiEditorContext: (): undefined => undefined,
    isInputEmpty: () => true,
    setDraft: vi.fn()
  }) as any;
  const chat = {
    input: host,
    type: ChatType.Chat,
    middlewareHelper: getMiddleware(),
    peerId: 1,
    starsAmount: 0,
    getMessageSendingParams: () => ({peerId: 1}),
    ...chatFields
  } as any;
  host.chat = chat;
  const syncDraft = vi.fn();
  PopupElement.MANAGERS = {
    apiManager: {getLimit: () => Promise.resolve(1024), keepUploadReady: noop},
    appDraftsManager: {syncDraft},
    ...managers
  } as any;
  const open = () => showNewMediaPopup(chat, [new File(['x'], 'a.mp4', {type: 'video/mp4'})], 'media');
  return {draft, host, chat, syncDraft, open};
}

async function openWithField(open: () => ReturnType<typeof showNewMediaPopup>) {
  const handle = open();
  const find = (selector: string) => document.querySelector<HTMLElement>('.popup-new-media:not(.hiding) ' + selector);
  await vi.waitFor(() => expect(getCurrentNewMediaPopup()).toBe(handle));
  const field = await vi.waitFor(() => {
    const element = find('.input-message-input');
    expect(element).not.toBeNull();
    return element!;
  });
  const close = () => {
    find('.popup-close')!.click();
    return vi.advanceTimersByTimeAsync(1e3);
  };
  return {handle, field, close};
}

test('a slow media popup is not closed, and holds dictation off with its draft till it is gone', async() => {
  const {draft, host, open} = openOverDraft();
  open();
  await vi.waitFor(() => expect(host.messageInputField.value).toBe(''));
  expect(host.canStartDictation()).toBe(false);
  expect(host.setDraft).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(20e3);
  expect(host.canStartDictation()).toBe(false);
  expect(host.setDraft).not.toHaveBeenCalled();
  const popup = document.querySelector('.popup-new-media');
  expect(popup).not.toBeNull();

  (popup!.querySelector('.popup-close') as HTMLElement)?.click();
  await vi.advanceTimersByTimeAsync(1e3);
  await vi.waitFor(() => expect(host.canStartDictation()).toBe(true));
  expect(host.setDraft).toHaveBeenCalledWith(draft, false, true);
});

test('payment confirmation counts every attachment in the selection', async() => {
  const {host, chat} = openOverDraft('', {starsAmount: 5, destroyMiddlewareHelper: getMiddleware()});
  const prepareStarsForPayment = vi.fn(async() => PAYMENT_REJECTED);
  Object.assign(host, {
    verifyEphemeralCommand: () => true,
    isSendingConfirmed: async() => true,
    showSlowModeTooltipIfNeeded: async() => false,
    paidMessageInterceptor: {prepareStarsForPayment}
  });
  const files = ['a.txt', 'b.txt'].map((name) => new File(['x'], name, {type: 'text/plain'}));
  const {field, close} = await openWithField(() => showNewMediaPopup(chat, files, 'document'));
  const send = field.closest('.popup-new-media')!.querySelector<HTMLButtonElement>('.btn-primary')!;
  await vi.waitFor(() => expect(send.disabled).toBe(false));
  send.click();
  await vi.advanceTimersByTimeAsync(100);
  chat.destroyMiddlewareHelper.destroy();
  await close();
  expect(prepareStarsForPayment).toHaveBeenCalledExactlyOnceWith(2);
});

async function openActiveDocument(chat: Parameters<typeof showNewMediaPopup>[0]) {
  const {field, close} = await openWithField(() => showNewMediaPopup(chat, [new File(['x'], 'a.txt', {type: 'text/plain'})], 'document'));
  const popup = field.closest<HTMLElement>('.popup-new-media')!;
  await vi.waitFor(() => expect(popup.classList.contains('active')).toBe(true), {timeout: 5000});
  return {field, popup, close};
}

test('the send effect is disposed with each attachment preview while the chat stays open', async() => {
  const {chat} = openOverDraft('', {destroyMiddlewareHelper: getMiddleware()});
  const effects = await import('@components/chat/selectedEffect');
  const SelectedEffect = effects.default;
  const disposed = vi.fn();
  using _effect = vi.spyOn(effects, 'default').mockImplementation((props) => {
    onCleanup(disposed);
    return SelectedEffect(props);
  });

  for(let i = 0; i < 2; i++) {
    const {field, close} = await openActiveDocument(chat);
    expect(disposed).toHaveBeenCalledTimes(i);
    await close();
    expect(field.isConnected).toBe(false);
    expect(disposed).toHaveBeenCalledTimes(i + 1);
  }
});

const leaves: [string, (chat: any) => void][] = [
  ['closed', (chat) => {
    chat.middlewareHelper.destroy();
    chat.input = undefined;
  }],
  ['gone to another peer', (chat) => {
    chat.peerId = 2;
    chat.threadId = undefined;
    chat.middlewareHelper.clean();
  }]
];

describe.each(leaves)('a media popup whose chat is %s under it', (_how, leave) => {
  test.each([
    ['a chat', {type: ChatType.Chat}, undefined, true],
    ['a search in it', {type: ChatType.Search}, undefined, true],
    ['the scheduled messages', {type: ChatType.Scheduled}, undefined, false],
    ['all the direct messages of a channel, for its admin', {type: ChatType.Chat, isMonoforum: true, canManageDirectMessages: true}, undefined, false],
    ['a subscriber\'s direct messages with a channel', {type: ChatType.Chat, isMonoforum: true, canManageDirectMessages: false}, undefined, true],
    ['an edit', {type: ChatType.Chat}, 10, false]
  ])('goes too, its text to the draft of its own chat (%s)', async(_name, chatFields, editMsgId, isDraft) => {
    const {host, chat, syncDraft, open} = openOverDraft('words', {...chatFields, threadId: 5});
    host.editMsgId = editMsgId;
    const shown = document.querySelectorAll('.popup-new-media').length;
    const handle = open();
    await vi.waitFor(() => expect(host.messageInputField.value).toBe(''));
    await vi.waitFor(() => expect(getCurrentNewMediaPopup()).toBe(handle));

    leave(chat);
    await vi.waitFor(() => expect(getCurrentNewMediaPopup()).toBeUndefined());
    expect(syncDraft.mock.calls).toEqual(isDraft ? [[expect.objectContaining({
      peerId: 1,
      threadId: 5,
      localDraft: expect.objectContaining({message: 'words'}),
      onlyOverEmpty: true
    })]] : []);
    expect(host.setDraft).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1e3);
    expect(document.querySelectorAll('.popup-new-media').length).toBe(shown);
  });

  test.each(['', 'words'])('keeps the caption written in it (taken from the field: "%s")', async(taken) => {
    const {host, chat, syncDraft, open} = openOverDraft(taken);
    const {field} = await openWithField(open);
    getChatInputEditor(field)!.setTextWithEntities('A new caption');

    leave(chat);
    await vi.waitFor(() => expect(syncDraft).toHaveBeenCalledOnce());
    expect(syncDraft.mock.calls[0][0]).toMatchObject({peerId: 1, localDraft: {message: 'A new caption'}, onlyOverEmpty: true});
    expect(host.setDraft).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1e3);
  });

  test('keeps no link preview of a text that was changed', async() => {
    const {draft, chat, syncDraft, open} = openOverDraft('a link');
    draft.media = {_: 'inputMediaWebPage', url: 'https://a.link', pFlags: {}};
    const {field} = await openWithField(open);
    getChatInputEditor(field)!.setTextWithEntities('another link');
    leave(chat);
    await vi.waitFor(() => expect(syncDraft).toHaveBeenCalledOnce());
    expect(syncDraft.mock.calls[0][0].localDraft.media).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1e3);
  });

  test('takes nothing from the chat shown now, gone while it set itself up', async() => {
    const limit = deferred<number>();
    const getLimit = vi.fn(() => limit.promise);
    const {host, chat, syncDraft, open} = openOverDraft('other chat', {}, {apiManager: {getLimit, keepUploadReady: noop}});
    open();
    await vi.waitFor(() => expect(getLimit).toHaveBeenCalled());
    leave(chat);
    limit.resolve(1024);
    await vi.advanceTimersByTimeAsync(1e3);
    expect(host.getCurrentInputAsDraft).not.toHaveBeenCalled();
    expect(host.richMessageInput.field.value).toBe('other chat');
    expect(syncDraft).not.toHaveBeenCalled();
    expect(host.setDraft).not.toHaveBeenCalled();
  });
});

test.each([
  ['locked', () => setAccountLocking(true), () => setAccountLocking(false)],
  ['switched to another account', () => setAccountSwitchingTo(2), () => setAccountSwitchingTo(undefined)]
])('a media popup closed as the client is %s gives the caption written in it back', async(_how, begin, end) => {
  const {host, open} = openOverDraft('words');
  const {field} = await openWithField(open);
  getChatInputEditor(field)!.setTextWithEntities('A new caption');

  begin();
  onTestFinished(end);
  void PopupElement.POPUPS[PopupElement.POPUPS.length - 1].destroy();
  await vi.advanceTimersByTimeAsync(1e3);
  expect(host.setDraft.mock.calls).toEqual([[expect.objectContaining({message: 'A new caption'}), false, true]]);
});

test('a media popup stays with a bot\'s topic that gets its id under it', async() => {
  const tempId = 1.0001;
  const {host, chat, syncDraft, open} = openOverDraft('words', {threadId: tempId});
  const {handle, close} = await openWithField(open);

  // * the chat hears of it first, and changes in place
  chat.threadId = 8;
  chat.middlewareHelper.clean();
  rootScope.dispatchEventSingle('botforum_pending_topic_created', {peerId: 1 as PeerId, tempId, newId: 8});
  await vi.advanceTimersByTimeAsync(100);
  expect(getCurrentNewMediaPopup()).toBe(handle);

  await close();
  expect(host.setDraft).toHaveBeenCalledOnce();
  expect(syncDraft).not.toHaveBeenCalled();
});

test('a media popup that takes the text saves the emptied field at once', async() => {
  const {host, open} = openOverDraft();
  host.saveDraft = vi.fn(() => expect(host.messageInputField.value).toBe(''));
  await openWithField(open);
  expect(host.saveDraft).toHaveBeenCalledOnce();
});

test('a media popup cancelled leaves a newer draft that has taken the field meanwhile', async() => {
  const {host, open} = openOverDraft();
  const {close} = await openWithField(open);
  host.isInputEmpty = () => false;
  await close();
  expect(host.setDraft).not.toHaveBeenCalled();
});

test.each(['', 'words'])('a media popup left without files gives the caption written in it back (taken from the field: "%s")', async(taken) => {
  await clearPopups(destroyPopups);
  const {host, chat} = openOverDraft(taken);
  const {field, popup} = await openActiveDocument(chat);
  getChatInputEditor(field)!.setTextWithEntities('A new caption');
  const find = () => popup.querySelector<HTMLElement>('.popup-item-document-delete');
  await vi.waitFor(() => expect(find()).not.toBeNull(), {timeout: 5000});
  find()!.click();
  await vi.advanceTimersByTimeAsync(1e3);
  expect(host.setDraft.mock.calls).toEqual([[expect.objectContaining({message: 'A new caption'}), false, true]]);
});

test('a file over the limit among others is told of over the window, once it is shown', async() => {
  await clearPopups(destroyPopups);
  showLimitPopup.mockClear();
  const {chat} = openOverDraft();
  const huge = Object.defineProperty(new File(['x'], 'huge.mp4', {type: 'video/mp4'}), 'size', {value: 5e9});
  let shownUnder: boolean | undefined;
  showLimitPopup.mockImplementationOnce(() => {
    shownUnder = !!document.querySelector('.popup-new-media.active');
  });
  showNewMediaPopup(chat, [new File(['x'], 'a.txt', {type: 'text/plain'}), huge], 'document');
  await vi.waitFor(() => expect(showLimitPopup).toHaveBeenCalledTimes(1), {timeout: 5000});
  expect(shownUnder).toBe(true);
});

test.each([
  ['without Premium', false, LIMIT_DEFAULTS.upload_max_fileparts_default],
  ['with Premium', true, LIMIT_DEFAULTS.upload_max_fileparts_premium]
])('a file over the upload limit is refused when attached, one of just the limit is not (%s)', async(_, premium, parts) => {
  const wasPremium = rootScope.premium;
  rootScope.premium = premium;
  onTestFinished(() => void (rootScope.premium = wasPremium));
  const limit = parts * 512 * 1024;
  const makeFile = (name: string, size: number) => {
    return Object.defineProperty(new File(['x'], name, {type: 'video/mp4'}), 'size', {value: size});
  };
  const expectRefused = (overPremium: boolean) => {
    expect(showLimitPopup.mock.calls).toEqual([['uploadFileParts', undefined, overPremium]]);
    showLimitPopup.mockClear();
  };
  const getLimit = vi.fn(() => new Promise<number>(() => {}));
  PopupElement.MANAGERS = {apiManager: {getLimit, keepUploadReady: noop}} as any;
  const chat = {peerId: 1, middlewareHelper: getMiddleware(), input: {holdDictationForHandOff: () => noop}, starsAmount: 0, getMessageSendingParams: () => ({peerId: 1})} as any;
  showLimitPopup.mockClear();

  expect(showNewMediaPopup(chat, [makeFile('huge.mp4', limit + 1)], 'media')).toBeUndefined();
  expectRefused(premium);

  const popup = showNewMediaPopup(chat, [makeFile('fits.mp4', limit)], 'media');
  expect(popup).toBeDefined();
  expect(showLimitPopup).not.toHaveBeenCalled();

  await vi.waitFor(() => expect(getLimit).toHaveBeenCalled());
  // * an empty file beside it does not hide it
  popup!.addFiles([makeFile('empty.mp4', 0), makeFile('huge-too.mp4', 5e9)]);
  expectRefused(true);
});

describe('a media popup that replaces the media of a message', () => {
  const editMessage = {_: 'message', mid: 10, peerId: 1, pFlags: {}, message: 'words', media: {_: 'messageMediaPhoto', pFlags: {}}};

  test('goes when that message is deleted, and leaves none of its text', async() => {
    const {host, chat, open} = openOverDraft();
    Object.assign(host, {editMsgId: 10, editMessage, appImManager: {chat}});
    await openWithField(open);

    // * what the end of an edit does to the field, told apart from what the popup gives back
    const order: string[] = [];
    host.setDraft.mockImplementation(() => order.push('text back'));
    host.onMessageSent = () => order.push('edit over');
    host.onEditedMessageDeleted();
    expect(getCurrentNewMediaPopup()).toBeUndefined();
    expect(order).toEqual(['text back', 'edit over']);
    await vi.advanceTimersByTimeAsync(1e3);
  });

  test('stays when the message was being edited in a chat under the one shown', async() => {
    const {host, open} = openOverDraft();
    Object.assign(host, {editMsgId: 10, editMessage, appImManager: {chat: {}}, onMessageSent: vi.fn()});
    const {handle, close} = await openWithField(open);

    host.onEditedMessageDeleted();
    expect(getCurrentNewMediaPopup()).toBe(handle);
    expect(host.onMessageSent).toHaveBeenCalledOnce();
    await close();
  });
});

test.each(['enter', 'ctrlEnter'])('the %s shortcut sends from the caption but not its emoji search', async(shortcut) => {
  await clearPopups(destroyPopups);
  const before = appSettings.sendShortcut;
  const {host, chat} = openOverDraft('Draft', {destroyMiddlewareHelper: getMiddleware()});
  const verify = host.verifyEphemeralCommand = vi.fn(() => false);
  setAppSettingsSilent('sendShortcut', shortcut);
  const {field, popup, close} = await openActiveDocument(chat);
  await vi.advanceTimersByTimeAsync(100);
  const panel = getOverlayRoot().appendChild(document.createElement('div'));
  const dispose = render(() => EmoticonsSearch({type: 'emoji', onValue: vi.fn()}), panel);
  const search = panel.querySelector('input')!;
  const submit = (target: HTMLElement) => {
    target.focus();
    pressKey(target, 'Enter', {keyCode: 13, ctrlKey: shortcut === 'ctrlEnter'});
    return vi.advanceTimersByTimeAsync(100);
  };
  popup.checkVisibility = () => true;
  try {
    search.value = 'cat';
    search.dispatchEvent(new Event('input', {bubbles: true}));
    await submit(search);
    expect(verify).not.toHaveBeenCalled();
    await submit(field);
    expect(verify).toHaveBeenCalledOnce();
  } finally {
    setAppSettingsSilent('sendShortcut', before);
    chat.destroyMiddlewareHelper.destroy();
    dispose();
    panel.remove();
    await close();
  }
});
