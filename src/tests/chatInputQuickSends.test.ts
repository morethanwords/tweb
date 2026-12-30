// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import I18n from '@lib/langPack';
import type {MessageSendingParams} from '@appManagers/appMessagesManager';
import ChatInput from '@components/chat/input';
import Chat from '@components/chat/chat';
import StickersTab from '@components/emoticonsDropdown/tabs/stickers';
import {getMiddleware} from '@helpers/middleware';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import mediaSizes from '@helpers/mediaSizes';
import overlayCounter from '@helpers/overlayCounter';
import deferredPromise from '@helpers/cancellablePromise';
import {ChatType} from '@components/chat/chatType';
import {mountChatInputEditor} from '@/tests/helpers/chatInputEditor';
import ListenerSetter from '@helpers/listenerSetter';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import tsNow from '@helpers/tsNow';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
const walletPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/wallet', () => ({default: walletPopup}));
const schedulePopup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/scheduleSendingPopup', async(original) => ({...await original<object>(), default: schedulePopup}));
const suggestPostPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/chat/suggestPostPopup', () => ({default: suggestPostPopup}));

let mounted: ReturnType<typeof mountChatInputEditor>;
afterEach(() => {
  mounted?.editor.destroy();
  mounted?.input.remove();
  vi.restoreAllMocks();
});

type Sent = {text: string, replyToMsgId?: number, silent?: boolean, scheduleDate?: number};

function setup() {
  mounted = mountChatInputEditor();
  const {editor, input} = mounted;
  const sent: Sent[] = [];
  const checking: string[] = [];
  let check: () => Promise<boolean> = async() => true;
  let afterSending: () => Promise<void> = async() => {};
  vi.spyOn(ChatInput, 'sendMessageWithForward').mockImplementation(async({sendingParams, forwarding, onSending}) => {
    const {replyToMsgId, silent, scheduleDate} = sendingParams as MessageSendingParams;
    const {value} = editor.getRichValue(false, false);
    checking.push(value);
    if(!await check()) return false;
    const messageCount = (value ? 1 : 0) + (forwarding ? 1 : 0);
    if(messageCount) {
      onSending?.(value ? 1 : 0);
      sent.push({text: value, replyToMsgId, silent, scheduleDate});
      await afterSending();
    }
    return {value, messageCount};
  });

  let chatGeneration = 0;
  let effect: DocId | undefined;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: 42,
      getMessageSendingParams: () => ({
        peerId: 42,
        replyToMsgId: host.replyToMsgId,
        silent: host.sendSilent,
        scheduleDate: host.scheduleDate,
        effect: host.effect()
      })
    },
    messageInput: input,
    richMessageInput: {editor, field: {input}, cancelMedia: vi.fn()},
    inputValueGeneration: 0,
    ownSends: [],
    managers: {
      appMessagesManager: {readAllHistory: vi.fn(), editMessage: vi.fn(async() => {})},
      appEmojiManager: {pushRecentEmoji: vi.fn()},
      apiManager: {getConfig: vi.fn(async() => ({message_length_max: 4096})), getLimit: vi.fn(async() => 1024)}
    },
    getMiddleware: () => {
      const generation = chatGeneration;
      return () => generation === chatGeneration;
    },
    effect: () => effect,
    setEffect: (value: DocId) => effect = value,
    verifyEphemeralCommand: vi.fn(() => true),
    getDefaultParamsForSlowModeTooltip: (): undefined => undefined,
    isDroppingCaptions: () => false,
    clearInput: vi.fn((_canSetDraft?: boolean, _fireEvent?: boolean, value: string | {text: string, entities: any[]} = '') => {
      ++host.inputValueGeneration;
      effect = undefined;
      if(typeof(value) === 'string') editor.setTextWithEntities(value);
      else editor.setTextWithEntities(value.text, value.entities);
    }),
    clearHelper: vi.fn(() => host.replyToMsgId = host.forwarding = undefined),
    onMessageInput: vi.fn(),
    setMessageInputExpanded: vi.fn(),
    updateSendBtn: vi.fn()
  }) as any;

  const type = (text: string) => {
    editor.focusAtEnd();
    editor.replaceSelection(text);
  };

  return {
    host,
    editor,
    sent,
    checking,
    type,
    leaveChat() {
      ++chatGeneration;
      host.cleanup();
    },
    holdSends() {
      const held: Array<(sent: boolean) => void> = [];
      check = () => new Promise<boolean>((resolve) => held.push(resolve));
      return (sent = true) => held.splice(0).forEach((resolve) => resolve(sent));
    },
    holdAfterSending() {
      const held: Array<() => void> = [];
      afterSending = () => new Promise<void>((resolve) => held.push(resolve));
      return () => held.splice(0).forEach((resolve) => resolve());
    },
    failSends(how: 'refused' | 'thrown') {
      check = async() => {
        if(how === 'thrown') throw new Error('the slow mode check failed');
        return false;
      };
    },
    field() {
      return editor.getRichValue(false, false).value;
    }
  };
}

test('keeps a message in the field while it is checked, and takes it off as it goes', async() => {
  const {host, sent, checking, type, field, holdSends} = setup();
  const release = holdSends();
  type('first');
  const sending = host.sendMessage();

  await vi.waitFor(() => expect(checking).toEqual(['first']));
  expect(field()).toBe('first');
  release();
  await sending;

  expect(sent.map(({text}) => text)).toEqual(['first']);
  expect(field()).toBe('');
});

test('a dictation stops before the field is read: the message goes with the words the field shows then', async() => {
  const {host, sent, checking, type, editor} = setup();
  type('Hi how');
  const order: string[] = [];
  let listening = true;
  host.dictation = {
    onSendPress: () => false,
    settleForSend: vi.fn(() => {
      order.push('dictation stopped');
      listening = false;
    }),
    finishForSend: vi.fn()
  };
  const sendMessageWithForward = vi.mocked(ChatInput.sendMessageWithForward);
  const read = sendMessageWithForward.getMockImplementation()!;
  sendMessageWithForward.mockImplementation((options) => {
    order.push('field read');
    if(listening) editor.replaceSelection(' are you');
    return read(options);
  });
  await host.sendMessage();

  expect(order).toEqual(['dictation stopped', 'field read']);
  expect(checking).toEqual(['Hi how']);
  expect(sent.map(({text}) => text)).toEqual(['Hi how']);
});

test('a send the checks stop (slow mode, a payment) leaves the dictation\'s Enhance and its Revert where the draft stays; one that goes takes them', async() => {
  const {host, sent, type, field, failSends} = setup();
  type('dictated words');
  const dictation = host.dictation = {onSendPress: () => false, settleForSend: vi.fn(), finishForSend: vi.fn()};
  failSends('refused');
  await host.sendMessage();

  expect(dictation.settleForSend).toHaveBeenCalledTimes(1);
  expect(dictation.finishForSend).not.toHaveBeenCalled();
  expect(sent).toEqual([]);
  expect(field()).toBe('dictated words');
});

test('the dictation\'s send guard holds the draft (Enhance making it anew, the last words coming in): Enter sends nothing until it is done, as the button does', async() => {
  const {host, sent, checking, type, field} = setup();
  type('dictated words');
  let busy = true;
  const dictation = host.dictation = {onSendPress: vi.fn(() => busy), settleForSend: vi.fn(), finishForSend: vi.fn()};
  await host.sendMessage();

  expect(dictation.onSendPress).toHaveBeenCalled();
  expect(checking).toEqual([]);
  expect(sent).toEqual([]);
  expect(dictation.settleForSend).not.toHaveBeenCalled();
  expect(dictation.finishForSend).not.toHaveBeenCalled();
  expect(field()).toBe('dictated words');

  busy = false;
  await host.sendMessage();
  expect(sent.map(({text}) => text)).toEqual(['dictated words']);
});

test('the dictation\'s send guard holds the send button\'s menu too: its sends and a schedule of the field wait, the recognizer is not stopped', async() => {
  const {host, sent, type, field} = setup();
  type('dictated words');
  let busy = true;
  host.dictation = {onSendPress: vi.fn(() => busy), settleForSend: vi.fn(), finishForSend: vi.fn(), stopForHandOff: vi.fn()};
  host.canSendWhenOnline = vi.fn(async() => false);
  const send = vi.fn();
  host.sendFromMenu(send);
  expect(send).not.toHaveBeenCalled();
  await host.scheduleSending();
  expect(host.canSendWhenOnline).not.toHaveBeenCalled();
  expect(host.dictation.stopForHandOff).not.toHaveBeenCalled();
  expect(sent).toEqual([]);
  expect(field()).toBe('dictated words');
  await host.scheduleSending(vi.fn()).catch(() => {});
  expect(host.dictation.stopForHandOff).toHaveBeenCalledTimes(1);

  busy = false;
  host.sendFromMenu(send);
  expect(send).toHaveBeenCalledTimes(1);
});

test('a dictation ends when another chat covers this one, and is not offered where the field takes no plain text', () => {
  const {host} = setup();
  const dictation = host.dictation = {cancel: vi.fn(), setAllowed: vi.fn()};
  const listeners: {[name: string]: (details: unknown) => void} = {};
  host.appImManager = {
    addEventListener: (name: string, callback: (details: unknown) => void) => listeners[name] = callback,
    removeEventListener: () => {}
  };
  host.listenerSetter = new ListenerSetter();
  host.autocompleteHelperController = {toggleListNavigation: vi.fn()};
  host.setChatListeners();
  listeners.chat_changing({from: host.chat, to: {}});
  expect(dictation.cancel).toHaveBeenCalledTimes(1);
  listeners.chat_changing({from: {}, to: host.chat});
  expect(dictation.cancel).toHaveBeenCalledTimes(1);
  host.listenerSetter.removeAll();

  host.chatInput = document.createElement('div');
  host.setMessageInputEditable(false);
  expect(dictation.setAllowed).toHaveBeenLastCalledWith(false);
  host.setMessageInputEditable(true);
  expect(dictation.setAllowed).toHaveBeenLastCalledWith(true);
});

test('the send button\'s menu offers Dictation for a draft with text: an edit\'s and a bot\'s Stop\'s too, never over a recording, a dictation or an AI rewrite', () => {
  const {host, type} = setup();
  host.dictation = {isActive: false, cancel: vi.fn(), setAllowed: vi.fn()};
  let available = true;
  host.isDictationAvailable = () => available;
  // * a field that takes plain text (jsdom has no isContentEditable)
  host.chatInput = document.createElement('div');
  Object.defineProperty(host.messageInput, 'isContentEditable', {value: true, configurable: true});
  expect(host.canDictateFromSendMenu()).toBe(false);
  type('Hello');
  expect(host.canDictateFromSendMenu()).toBe(true);
  host.editMsgId = 5;
  expect(host.canDictateFromSendMenu()).toBe(true);
  host.editMsgId = undefined;

  host.dictation.isActive = true;
  expect(host.canDictateFromSendMenu()).toBe(false);
  host.dictation.isActive = false;
  host.recordingController = {active: true};
  expect(host.canDictateFromSendMenu()).toBe(false);
  host.recordingController = undefined;
  host.sendBtnIcon = 'stop';
  expect(host.canDictateFromSendMenu()).toBe(true);
  host.sendBtnIcon = 'send';
  host.stopAiSendStyle = () => {};
  expect(host.canDictateFromSendMenu()).toBe(false);
  host.stopAiSendStyle = undefined;
  available = false;
  expect(host.canDictateFromSendMenu()).toBe(false);
  available = true;
  expect(host.canDictateFromSendMenu()).toBe(true);
});

test('sends nothing a second time when Enter is pressed again while it is checked', async() => {
  const {host, sent, checking, type, holdSends} = setup();
  const release = holdSends();
  type('once');
  const first = host.sendMessage();
  const second = host.sendMessage();
  await vi.waitFor(() => expect(checking).toHaveLength(1));
  release();
  await Promise.all([first, second]);

  expect(sent.map(({text}) => text)).toEqual(['once']);
  expect(checking).toEqual(['once']);
});

test('sends the next message pressed once the field was let go, while the rest of the one before still goes', async() => {
  const {host, sent, type, field, holdAfterSending} = setup();
  const release = holdAfterSending();
  type('a');
  const first = host.sendMessage();
  await vi.waitFor(() => expect(field()).toBe(''));
  type('b');
  host.sendSilent = true;
  const second = host.sendMessage();
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  release();
  await Promise.all([first, second]);

  expect(sent.map(({text, silent}) => [text, silent])).toEqual([['a', undefined], ['b', true]]);
});

test('gives a reply, Send Without Sound and Schedule Message to the message they were chosen for only', async() => {
  const {host, sent, type} = setup();
  const press = async(text: string, choose?: () => boolean) => {
    type(text);
    await host.sendMessage(!!choose?.());
  };

  await press('a', () => (host.replyToMsgId = 7, host.sendSilent = true, false));
  await press('b');
  await press('c', () => (host.scheduleDate = 1e10, true));
  await press('d');

  expect(sent.map(({text, replyToMsgId, silent, scheduleDate}) => [text, replyToMsgId, silent, scheduleDate])).toEqual([
    ['a', 7, true, undefined],
    ['b', undefined, undefined, undefined],
    ['c', undefined, undefined, 1e10],
    ['d', undefined, undefined, undefined]
  ]);
});

describe('a message the checks stop', () => {
  test.each(['refused', 'thrown'] as const)('stays in the field as it was when its send is %s', async(how) => {
    const {host, type, field, failSends} = setup();
    failSends(how);
    host.replyToMsgId = 7;
    host.setEffect('5');
    type('stays');

    await host.sendMessage().catch(() => {});

    expect(field()).toBe('stays');
    expect(host.replyToMsgId).toBe(7);
    expect(host.effect()).toBe('5');
    expect(host.clearInput).not.toHaveBeenCalled();
    expect(host.clearHelper).not.toHaveBeenCalled();
  });

  test.each(['sends nothing', 'is refused'] as const)(
    'leaves no Send Without Sound behind for the next message when a press %s',
    async(outcome) => {
      const {host, sent, type, failSends} = setup();
      if(outcome === 'is refused') {
        failSends('refused');
        type('a');
      }
      host.sendSilent = true;
      await host.sendMessage();

      expect(host.sendSilent).toBeUndefined();
      expect(sent).toEqual([]);
    }
  );
});

test('lets the whole field go as a message goes, with what was typed and chosen while it was checked', async() => {
  const {host, sent, type, field, holdSends} = setup();
  const release = holdSends();
  host.replyToMsgId = 7;
  type('a');
  const sending = host.sendMessage();
  await vi.waitFor(() => expect(ChatInput.sendMessageWithForward).toHaveBeenCalledOnce());
  type(' b');
  host.replyToMsgId = 9;
  host.setEffect('6');
  release();
  await sending;

  expect(sent.map(({text, replyToMsgId}) => [text, replyToMsgId])).toEqual([['a', 7]]);
  expect(field()).toBe('');
  expect(host.replyToMsgId).toBeUndefined();
  expect(host.effect()).toBeUndefined();
});

test('sends a message whose chat is left while it is checked, and leaves the next chat\'s field alone', async() => {
  const {host, sent, checking, type, field, holdSends, leaveChat} = setup();
  const release = holdSends();
  type('a');
  const first = host.sendMessage();
  const second = host.sendMessage();
  await vi.waitFor(() => expect(checking).toEqual(['a']));

  leaveChat();
  type('in the next chat');
  release();
  await Promise.all([first, second]);

  expect(sent.map(({text}) => text)).toEqual(['a']);
  expect(checking).toEqual(['a']);
  expect(field()).toBe('in the next chat');
  expect(host.verifyEphemeralCommand).toHaveBeenCalledOnce();
});

test('saves an edit on its own, without waiting for a send under way', async() => {
  const {host, type, holdSends} = setup();
  const release = holdSends();
  type('a');
  const first = host.sendMessage();
  await vi.waitFor(() => expect(ChatInput.sendMessageWithForward).toHaveBeenCalledOnce());

  host.editMsgId = 5;
  host.editMessage = {_: 'message', mid: 5, peerId: 42, message: 'old', pFlags: {}};
  type('edited');
  await host.sendMessage();

  expect(host.managers.appMessagesManager.editMessage).toHaveBeenCalledOnce();
  release();
  await first;
});

test.each([
  ['kept', true, true],
  ['turned on again', true, false],
  ['turned off there', false, true]
])('takes Send Without Sound in a scheduled chat on to the bell of the time picker, %s', async(_, sendSilent, picked) => {
  const {host, sent, type} = setup();
  host.chat.type = ChatType.Scheduled;
  host.canSendWhenOnline = async() => false;
  schedulePopup.mockClear();
  type('later');
  host.sendSilent = sendSilent || undefined;
  await host.sendMessage();

  await vi.waitFor(() => expect(schedulePopup).toHaveBeenCalledOnce());
  expect(host.sendSilent).toBeUndefined();

  const picker = schedulePopup.mock.lastCall![0];
  expect(!!picker.initSilent).toBe(sendSilent);
  picker.onPick(1e10, undefined, picked);
  await vi.waitFor(() => expect(sent).toHaveLength(1));

  expect(sent).toEqual([{text: 'later', replyToMsgId: undefined, silent: picked || undefined, scheduleDate: 1e10}]);
  expect(host.sendSilent).toBeUndefined();
});

test('a sticker goes as the bell of the time picker says', async() => {
  const {host} = setup();
  stickerSendHost(host);
  host.chat.type = ChatType.Scheduled;
  host.chat.canSend = async() => true;
  host.canSendWhenOnline = async() => false;
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();
  schedulePopup.mockClear();
  await host.sendMessageWithDocument({document: 7});
  await vi.waitFor(() => expect(schedulePopup).toHaveBeenCalledOnce());

  schedulePopup.mock.lastCall![0].onPick(1e10, undefined, true);
  await vi.waitFor(() => expect(sendFile).toHaveBeenCalledOnce());
  expect(sendFile.mock.lastCall![0]).toMatchObject({silent: true, scheduleDate: 1e10});
});

test('a sticker refused after its time was picked leaves neither the time nor the silence to the next message', async() => {
  const {host} = setup();
  stickerSendHost(host);
  host.chat.type = ChatType.Scheduled;
  host.chat.canSend = async() => true;
  host.isSendingConfirmed = async() => false;
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();
  Object.assign(host, {sendSilent: true, scheduleDate: 1e10});

  expect(await host.sendMessageWithDocument({document: 7, force: true})).toBe(false);
  expect(sendFile).not.toHaveBeenCalled();
  expect([host.sendSilent, host.scheduleDate]).toEqual([undefined, undefined]);
});

test('says a story reply was sent once, after the field let go of it', async() => {
  const {host, type} = setup();
  host.chat.type = ChatType.Stories;
  host.onMessageSent2 = vi.fn();
  type('nice');
  await host.sendMessage();

  expect(host.onMessageSent2).toHaveBeenCalledOnce();
  expect(host.onMessageSent2).toHaveBeenCalledWith(false);
  expect(host.clearInput.mock.invocationCallOrder[0]).toBeLessThan(host.onMessageSent2.mock.invocationCallOrder[0]);
});

test('a story reply whose rest goes after a dictation started in the field it let go: the viewer is told the field is that dictation\'s', async() => {
  const {host, type, holdAfterSending} = setup();
  host.chat.type = ChatType.Stories;
  host.onMessageSent2 = vi.fn();
  host.dictation = {turn: 1, onSendPress: () => false, settleForSend: vi.fn(), finishForSend: vi.fn()};
  const release = holdAfterSending();
  type('nice');
  const sending = host.sendMessage();
  await vi.waitFor(() => expect(host.clearInput).toHaveBeenCalled());
  host.dictation.turn = 2;
  release();
  await sending;

  expect(host.onMessageSent2).toHaveBeenCalledWith(true);
});

test('a late send (a voice reply decoded) tells the story viewer a dictation started since owns the field', () => {
  const {host} = setup();
  host.onMessageSent2 = vi.fn();
  host.dictation = {turn: 2, finishForSend: vi.fn()};
  host.onMessageSent(true, true, true, 1);
  expect(host.onMessageSent2).toHaveBeenCalledWith(true);
  host.onMessageSent(true, true, true, 2);
  expect(host.onMessageSent2).toHaveBeenLastCalledWith(false);
});

test('a late send (a sticker, a GIF, an inline result) leaves the composer to a dictation started since it began', () => {
  const {host, type} = setup();
  type('dictated');
  host.replyToMsgId = 7;
  const finishForSend = vi.fn();
  host.dictation = {turn: 2, finishForSend};
  host.onMessageSent(false, true, true, 1);

  expect(finishForSend).toHaveBeenCalledWith(1);
  expect(host.clearInput).not.toHaveBeenCalled();
  expect(host.clearHelper).not.toHaveBeenCalled();
  expect(host.replyToMsgId).toBe(7);
  expect(host.setMessageInputExpanded).not.toHaveBeenCalled();
  expect(host.managers.appEmojiManager.pushRecentEmoji).not.toHaveBeenCalled();
  expect(host.updateSendBtn).toHaveBeenCalled();

  host.onMessageSent(false, true, true, 2);
  expect(host.clearHelper).toHaveBeenCalledOnce();
  expect(host.setMessageInputExpanded).toHaveBeenCalledWith(false, true);
});

test('a voice message\'s text goes after a draft that came while it was recorded, never over it (Android\'s)', async() => {
  const {host, editor, type} = setup();
  host.setInputValue = vi.fn(() => true);
  type('from my phone');
  const outside = document.createElement('button');
  document.body.append(outside);
  outside.focus();
  const focus = vi.spyOn((editor as any).editor.view, 'focus');
  expect(host.appendInputValue('said here', false)).toBe(true);
  expect(editor.getRichValue(false, false).value).toBe('from my phone said here');
  expect(host.setInputValue).not.toHaveBeenCalled();
  // * Tiptap's focus lands a frame later
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(focus).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(outside);
  focus.mockRestore();
  outside.remove();

  host.clearInput();
  expect(host.appendInputValue('alone', false)).toBe(true);
  expect(host.setInputValue).toHaveBeenCalledWith('alone', true, false);
});

test('a voice message\'s text goes on the line after a draft of a photo or a divider alone, never over it', () => {
  const {host, editor} = setup();
  host.setInputValue = vi.fn(() => true);
  host.focusMessageInput = vi.fn();
  const blocks = () => (editor as any).editor.getJSON().content.map((node: {type: string}) => node.type);

  expect(editor.insertRichMedia([{
    type: 'photo',
    photo: {_: 'photo', id: '7', access_hash: '8', file_reference: new Uint8Array([1])} as any,
    previewUrl: 'blob:voice-draft-photo'
  }])).toBe(true);
  expect(host.appendInputValue('said here', false)).toBe(true);
  expect(host.setInputValue).not.toHaveBeenCalled();
  expect(blocks().slice(0, 2)).toEqual(['richMedia', 'paragraph']);
  const json = (editor as any).editor.getJSON();
  expect(json.content[0].content ?? []).toEqual([]);
  expect(json.content[1].content).toEqual([{type: 'text', text: 'said here'}]);

  editor.setTextWithEntities('');
  expect(editor.insertDivider()).toBe(true);
  expect(host.appendInputValue('and here', false)).toBe(true);
  expect(host.setInputValue).not.toHaveBeenCalled();
  expect(blocks().slice(0, 2)).toEqual(['richDivider', 'paragraph']);
  expect((editor as any).editor.getJSON().content[1].content).toEqual([{type: 'text', text: 'and here'}]);
});

test('a voice message\'s text goes on the line after a draft\'s table nobody has put a caret in, never into its last cell', () => {
  const {host, editor} = setup();
  host.setInputValue = vi.fn(() => true);
  host.focusMessageInput = vi.fn();
  (editor as any).caretPlaced = false;
  expect(editor.insertTable({columns: 1, rows: 1, withHeaderRow: false})).toBe(true);
  expect(editor.replaceSelection('in the cell', [], {focus: false})).toBe(true);
  (editor as any).caretPlaced = false;
  expect(host.appendInputValue('said here', false)).toBe(true);
  expect(host.setInputValue).not.toHaveBeenCalled();
  const json = (editor as any).editor.getJSON();
  expect(json.content.slice(0, 2).map((node: {type: string}) => node.type)).toEqual(['chatTableWrapper', 'paragraph']);
  expect(JSON.stringify(json.content[0])).toContain('in the cell');
  expect(JSON.stringify(json.content[0])).not.toContain('said here');
  expect(json.content[1].content).toEqual([{type: 'text', text: 'said here'}]);
});

describe('the draft of a chat while a message that left its field is on its way', () => {
  function field(chat: {threadId?: number, monoforumThreadId?: PeerId, isMonoforum?: boolean}, clears = 1) {
    return Object.assign(Object.create(ChatInput.prototype), {
      chat: {peerId: 42, ...chat},
      ownSends: [{clears, until: Date.now() + 1e4}],
      getCurrentInputAsDraft: (): undefined => undefined
    }) as any;
  }

  test('is cleared by its send once for each message its text goes as', async() => {
    const {host, type} = setup();
    vi.mocked(ChatInput.sendMessageWithForward).mockImplementationOnce(async({onSending}) => {
      onSending!(2);
      return {value: 'long', messageCount: 2};
    });
    type('long');
    await host.sendMessage();

    expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(true);
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(true);
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(false);
  });

  test('saved before it went does not come back into the field, nor clear the next message', async() => {
    const {host, type, holdSends} = setup();
    const release = holdSends();
    type('sent');
    const sending = host.sendMessage();
    await vi.waitFor(() => expect(ChatInput.sendMessageWithForward).toHaveBeenCalledOnce());
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, true, false)).toBe(false);
    release();
    await sending;

    expect(host.takeOwnDraftUpdate(42, undefined, undefined, true, false)).toBe(true);
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, false)).toBe(true);
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, true, true)).toBe(false);
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(true);
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, true, false)).toBe(false);
  });

  test('is let through after a message without text', async() => {
    const {host} = setup();
    host.forwarding = {[42]: [5]};
    await host.sendMessage();

    expect(ChatInput.sendMessageWithForward).toHaveBeenCalledOnce();
    expect(host.takeOwnDraftUpdate(42, undefined, undefined, true, false)).toBe(false);
  });

  test('is that of its own topic only', () => {
    const topic1 = field({threadId: 1});
    const topic2 = field({threadId: 2});

    expect(topic2.takeOwnDraftUpdate(42, 1, undefined, false, true)).toBe(false);
    expect(topic1.takeOwnDraftUpdate(42, 1, undefined, false, true)).toBe(true);
    expect(topic1.takeOwnDraftUpdate(42, 1, undefined, false, true)).toBe(false);
  });

  test('of a monoforum thread is that of the global monoforum chat that sent into it', () => {
    expect(field({isMonoforum: true}).takeOwnDraftUpdate(42, undefined, 7, false, true)).toBe(true);
  });

  test('is not held past its time, nor by a field that sent nothing', () => {
    const late = field({});
    late.ownSends[0].until = Date.now() - 1;

    expect(late.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(false);
    expect(late.takeOwnDraftUpdate(42, undefined, undefined, true, false)).toBe(false);
    expect(field({}, 0).takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(false);
  });
});

function dictationDouble(turn: number, listening = false, order?: string[]) {
  const dictation = {
    turn,
    listening,
    stopForHandOff: vi.fn(() => {
      if(!dictation.listening) return;
      dictation.listening = false;
      ++dictation.turn;
      order?.push('dictation stopped');
    }),
    finishForSend: vi.fn()
  };
  return dictation;
}

function stickerSendHost(host: any, getDoc: () => Promise<any> = async() => ({_: 'document', id: 7, type: 'sticker'})) {
  Object.assign(host.managers, {
    appDocsManager: {getDoc: vi.fn(getDoc)},
    appStickersManager: {saveRecentSticker: vi.fn()}
  });
  Object.assign(host, {
    showSlowModeTooltipIfNeeded: vi.fn(async() => false),
    btnSendContainer: document.createElement('div'),
    paidMessageInterceptor: {prepareStarsForPayment: vi.fn(async(): Promise<undefined> => undefined)}
  });
}

test.each([
  ['recent', true, false, false],
  ['faved', true, false, false],
  ['recent', true, true, false],
  ['123', true, false, true],
  ['123', false, false, false]
] as const)('sticker from %s (dynamic order %s, scheduled %s) promotes its pack %s', async(id, dynamicPackOrder, scheduled, promote) => {
  const {host} = setup();
  const sticker = {_: 'document', id: 7, type: 'sticker', sticker: 1, stickerSetInput: {_: 'inputStickerSetID', id: '123'}};
  stickerSendHost(host, async() => sticker);
  host.chat.appSettings = {stickers: {dynamicPackOrder}};
  host.chat.getMessageSendingParams = Chat.prototype.getMessageSendingParams;
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();
  const middlewareHelper = getMiddleware();
  onTestFinished(() => middlewareHelper.destroy());
  const {element} = StickersTab['makeStickerItem'](
    {renderSticker: () => document.createElement('div')} as any,
    {id, local: id !== '123', middlewareHelper} as any,
    sticker as any
  );

  const options = {document: sticker.id, target: element};
  if(scheduled) {
    host.chat.type = ChatType.Scheduled;
    host.scheduleSending = vi.fn();
    document.body.append(element);
    await host.sendMessageWithDocument(options);
    element.remove();
    await host.scheduleSending.mock.lastCall[0]();
  } else {
    await host.sendMessageWithDocument(options);
  }
  expect(sendFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({updateStickersetOrder: promote}));
  expect(host.managers.appStickersManager.saveRecentSticker).toHaveBeenCalledWith(sticker.id);
});

test('a sticker scheduled from the chat is not held back by slow mode, one sent now is', async() => {
  const {host} = setup();
  stickerSendHost(host);
  host.showSlowModeTooltipIfNeeded = vi.fn(async({scheduled}: {scheduled?: boolean}) => !scheduled);
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();

  expect(await host.sendMessageWithDocument({document: 7})).toBe(false);
  host.scheduleDate = 1e10;
  expect(await host.sendMessageWithDocument({document: 7})).toBe(true);
  expect(sendFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({scheduleDate: 1e10}));
});

describe('a sticker sent from the panel with text still in the field', () => {
  function panel(text: string) {
    const {host, type, field} = setup();
    type(text);
    stickerSendHost(host);
    const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();
    host.chat.container = document.createElement('div');
    host.chat.container.classList.add('is-helper-active');
    host.richMessageInput.requireRich = vi.fn();
    Object.assign(host, {
      clearHelper: ChatInput.prototype.clearHelper,
      btnSuggestPost: document.createElement('button'),
      inputState: {set: vi.fn()},
      updateEphemeralComposer: vi.fn(), center: vi.fn(), updateKeyboardPlaceholder: vi.fn(),
      setCurrentHover: vi.fn(), saveDraftDebounced: vi.fn(), notifyChatInputHeight: vi.fn(), t: vi.fn()
    });
    return {host, field, sendFile};
  }

  function withForwards(text = 'Look') {
    const panelState = panel(text);
    const {host} = panelState;
    vi.mocked(ChatInput.sendMessageWithForward).mockRestore();
    const forwardMessages = host.managers.appMessagesManager.forwardMessages = vi.fn(async() => {});
    Object.assign(host, {
      getDefaultParamsForSlowModeTooltip: ChatInput.prototype.getDefaultParamsForSlowModeTooltip,
      forwarding: {15: [20, 21]},
      helperType: 'forward',
      forwardElements: {hideSender: {checkboxField: {checked: true}}}
    });
    return {...panelState, forwardMessages};
  }

  test.each(['sticker', 'gif'])('sends only the selected forwards after the %s', async(type) => {
    const {host, field, sendFile, forwardMessages} = withForwards();
    host.managers.appDocsManager.getDoc.mockResolvedValue({_: 'document', id: 7, type});
    host.managers.appGifsManager = {addRecentGif: vi.fn()};
    host.managers.appMessagesManager.sendText = vi.fn();
    await host.sendMessageWithDocument({document: 7, silent: true});
    await vi.waitFor(() => expect(forwardMessages).toHaveBeenCalledOnce());
    expect(sendFile).toHaveBeenCalledBefore(forwardMessages);
    expect(forwardMessages).toHaveBeenCalledWith(expect.objectContaining({
      peerId: 42, fromPeerId: 15, mids: [20, 21], silent: true, dropAuthor: true
    }));
    expect(host.managers.appMessagesManager.sendText).not.toHaveBeenCalled();
    expect(field()).toBe('Look');
    expect(host.forwarding).toBeUndefined();
    expect(host.chat.container.classList.contains('is-helper-active')).toBe(false);
  });

  test('a suggested sticker empties the field and is followed by the forwards', async() => {
    const {host, field, sendFile, forwardMessages} = withForwards('👍');
    expect(await host.sendMessageWithDocument({document: 7, clearDraft: true})).toBe(true);
    expect(field()).toBe('');
    await vi.waitFor(() => expect(forwardMessages).toHaveBeenCalledOnce());
    expect(sendFile).toHaveBeenCalledBefore(forwardMessages);
    expect(forwardMessages).toHaveBeenCalledWith(expect.objectContaining({peerId: 42, fromPeerId: 15, mids: [20, 21]}));
    expect(host.forwarding).toBeUndefined();
  });

  test('leaves the preview over a completed forward', async() => {
    const url = 'https://telegram.org/';
    const {host, field, forwardMessages} = withForwards(url);
    const page = host.willSendWebPage = {_: 'webPage', pFlags: {}, id: '100', url};
    await host.sendMessageWithDocument({document: 7});
    await vi.waitFor(() => expect(forwardMessages).toHaveBeenCalledOnce());
    expect(host.forwarding).toBeUndefined();
    expect(host.helperType).toBeUndefined();
    expect(host.willSendWebPage).toBe(page);
    expect(host.setCurrentHover).not.toHaveBeenCalled();
    expect(host.chat.container.classList.contains('is-helper-active')).toBe(true);
    expect(field()).toBe(url);
  });

  test('does not spend a sticker payment on two more messages', async() => {
    const {host, forwardMessages} = withForwards();
    const pay = host.paidMessageInterceptor.prepareStarsForPayment;
    pay.mockResolvedValueOnce({starsAmount: 5}).mockResolvedValueOnce(PAYMENT_REJECTED);
    await host.sendMessageWithDocument({document: 7});
    await vi.waitFor(() => expect(pay.mock.calls).toEqual([[1], [2]]));
    expect(forwardMessages).not.toHaveBeenCalled();
    expect(host.forwarding).toEqual({15: [20, 21]});
  });

  test('cancelling the forward while its payment is checked releases only its own reservation', async() => {
    const {host, forwardMessages} = withForwards();
    const payment = deferredPromise<object>();
    const reserved = {starsAmount: 5, canUndo: true, reservationId: 'forwards'};
    const pay = host.paidMessageInterceptor.prepareStarsForPayment;
    const takeBack = host.paidMessageInterceptor.takeBackPayment = vi.fn();
    pay.mockResolvedValueOnce({starsAmount: 5}).mockReturnValueOnce(payment);
    await host.sendMessageWithDocument({document: 7});
    await vi.waitFor(() => expect(pay).toHaveBeenCalledWith(2));
    host.clearHelper();
    payment.resolve(reserved);
    await vi.waitFor(() => expect(takeBack).toHaveBeenCalledExactlyOnceWith(reserved, 2));
    expect(forwardMessages).not.toHaveBeenCalled();
  });

  test.each([undefined, 12])('keeps the preview visible and consumes only the sent reply (%s)', async(replyToMsgId) => {
    const url = 'https://telegram.org/';
    const {host, field, sendFile} = panel(url);
    const page = {_: 'webPage', pFlags: {}, id: '100', url};
    Object.assign(host, {lastUrl: url, willSendWebPage: page, replyToMsgId, helperType: replyToMsgId && 'reply'});
    await host.sendMessageWithDocument({document: 7});
    expect(sendFile.mock.calls[0][0].replyToMsgId).toBe(replyToMsgId);
    expect(host.getReplyTo()).toBeUndefined();
    expect(host.helperType).toBeUndefined();
    expect(field()).toBe(url);
    expect(host.willSendWebPage).toBe(page);
    expect(host.chat.container.classList.contains('is-helper-active')).toBe(true);
  });
});

test('a sticker sent while the dictation listens ends the dictation before it goes, keeping its words', async() => {
  const {host, type, field} = setup();
  type('Hi how');
  const order: string[] = [];
  const dictation = host.dictation = dictationDouble(3, true, order);
  stickerSendHost(host);
  host.managers.appMessagesManager.sendFile = vi.fn(() => order.push('sticker sent'));

  expect(await host.sendMessageWithDocument({document: 7})).toBe(true);
  expect(order).toEqual(['dictation stopped', 'sticker sent']);
  expect(dictation.finishForSend).toHaveBeenCalledWith(4);
  expect(field()).toBe('Hi how');
});

test('the expanded editor\'s pickers (the location, a link, a button) take the draft over: a running dictation stops before their capture, which stays current', () => {
  const {host, type} = setup();
  type('Hi how');
  const order: string[] = [];
  const dictation = host.dictation = dictationDouble(3, true, order);
  host.chat.middlewareHelper = {get: () => () => true};

  const isCurrent = host.captureRichMessageInputContext();
  expect(dictation.stopForHandOff).toHaveBeenCalledOnce();
  expect(order).toEqual(['dictation stopped']);
  expect(isCurrent()).toBe(true);
});

test('a sticker chosen while the dictation finishes (Stop pressed, its last words coming) waits as the field\'s send does: nothing is stopped or sent', async() => {
  const {host, type, field} = setup();
  type('Hi how');
  const dictation = Object.assign(dictationDouble(3, true), {isFinishing: true});
  host.dictation = dictation;
  stickerSendHost(host);
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();

  expect(await host.sendMessageWithDocument({document: 7})).toBe(false);
  expect(dictation.stopForHandOff).not.toHaveBeenCalled();
  expect(dictation.finishForSend).not.toHaveBeenCalled();
  expect(sendFile).not.toHaveBeenCalled();
  expect(field()).toBe('Hi how');

  dictation.isFinishing = false;
  dictation.listening = false;
  expect(await host.sendMessageWithDocument({document: 7})).toBe(true);
  expect(sendFile).toHaveBeenCalledOnce();
});

test('a sticker suggestion that clears the draft, chosen while the dictation listens, clears it: its own hand-off is no newer dictation', async() => {
  const {host, type, field} = setup();
  type('hello');
  const dictation = host.dictation = dictationDouble(3, true);
  stickerSendHost(host);
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();

  expect(await host.sendMessageWithDocument({document: 7, clearDraft: true})).toBe(true);
  expect(dictation.stopForHandOff).toHaveBeenCalled();
  expect(sendFile).toHaveBeenCalledWith(expect.objectContaining({clearDraft: true}));
  expect(field()).toBe('');
  expect(host.clearInput).toHaveBeenCalledWith(false);
});

test.each([
  [ChatType.Chat, true],
  [ChatType.Scheduled, false],
  [ChatType.Stories, false],
  [ChatType.Welcome, false]
])('a send from the %s composer empties the field, and the chat\'s draft with it: %s', async(chatType, clearDraft) => {
  const {host, type, field} = setup();
  host.chat.type = chatType;
  host.checkWelcomeMessagesLimit = async() => true;
  type('hello');
  await host.sendMessage(true);
  expect(vi.mocked(ChatInput.sendMessageWithForward).mock.lastCall![0].sendTextParams!.clearDraft).toBe(clearDraft);
  expect(field()).toBe('');

  type(':)');
  stickerSendHost(host);
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();
  expect(await host.sendMessageWithDocument({document: 7, clearDraft: true, force: true})).toBe(true);
  expect(sendFile).toHaveBeenCalledWith(expect.objectContaining({clearDraft}));
  expect(field()).toBe('');
});

test('a sticker suggestion that clears the draft: the clear that comes back late is its own, not a dictation\'s started in the emptied field since', async() => {
  const {host, type} = setup();
  type('hello');
  host.dictation = dictationDouble(3);
  stickerSendHost(host);
  host.managers.appMessagesManager.sendFile = vi.fn();

  expect(await host.sendMessageWithDocument({document: 7, clearDraft: true})).toBe(true);
  host.dictation.turn = 4;
  expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(true);
  expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(false);

  expect(await host.sendMessageWithDocument({document: 7})).toBe(true);
  expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(false);
});

test('a sticker whose checks outlast the dictation it was chosen in does not end the dictation started since', async() => {
  const {host} = setup();
  let releaseDoc: (() => void) | undefined;
  const dictation = host.dictation = dictationDouble(3);
  stickerSendHost(host, () => new Promise((resolve) => releaseDoc = () => resolve({_: 'document', id: 7, type: 'sticker'})));
  host.managers.appMessagesManager.sendFile = vi.fn();

  const sending = host.sendMessageWithDocument({document: 7});
  dictation.turn = 4;
  await vi.waitFor(() => expect(releaseDoc).toBeDefined());
  releaseDoc!();
  expect(await sending).toBe(true);
  expect(dictation.finishForSend).toHaveBeenCalledWith(3);
});

describe('a sticker still on its way when another chat, or the next story, is gone to', () => {
  const leaves: [string, (host: any) => void][] = [
    ['another chat', (host) => host.chat.peerId = 43],
    ['the next story', (host) => host.replyToStoryId = 2]
  ];

  function send() {
    const {host, type, field} = setup();
    type('smile');
    host.dictation = dictationDouble(3);
    host.chat.type = 'stories';
    host.replyToStoryId = 1;
    const doc = deferredPromise<any>(), confirmed = deferredPromise<boolean>();
    stickerSendHost(host, () => doc);
    host.isSendingConfirmed = vi.fn(() => confirmed);
    const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();
    const sending = host.sendMessageWithDocument({document: 7, clearDraft: true});
    return {host, field, sendFile, sending, confirmed, load: () => doc.resolve({_: 'document', id: 7, type: 'sticker'})};
  }

  test.each(leaves)('%s, before the sticker is loaded: it is sent nowhere', async(_, leave) => {
    const {host, sendFile, sending, load} = send();
    await vi.waitFor(() => expect(host.managers.appDocsManager.getDoc).toHaveBeenCalled());
    host.scheduleDate = 500;
    leave(host);
    load();
    expect(await sending).toBe(false);
    expect(sendFile).not.toHaveBeenCalled();
    expect(host.scheduleDate).toBeUndefined();
  });

  test.each(leaves)('%s, while it is confirmed: it goes where it was meant to, and the field there is left alone', async(_, leave) => {
    const {host, field, sendFile, sending, load, confirmed} = send();
    load();
    await vi.waitFor(() => expect(host.isSendingConfirmed).toHaveBeenCalled());
    leave(host);
    confirmed.resolve(true);
    expect(await sending).toBe(true);
    expect(sendFile).toHaveBeenCalledWith(expect.objectContaining({peerId: 42, clearDraft: false}));
    expect(field()).toBe('smile');
  });
});

test('a sticker suggestion that clears the draft leaves the draft alone when a dictation started while it was checked', async() => {
  const {host, type, field} = setup();
  type('new words');
  let releaseDoc: (() => void) | undefined;
  const dictation = host.dictation = dictationDouble(3);
  stickerSendHost(host, () => new Promise((resolve) => releaseDoc = () => resolve({_: 'document', id: 7, type: 'sticker'})));
  const getDoc = host.managers.appDocsManager.getDoc;
  const sendFile = host.managers.appMessagesManager.sendFile = vi.fn();

  const sending = host.sendMessageWithDocument({document: 7, clearDraft: true});
  dictation.turn = 4;
  await vi.waitFor(() => expect(releaseDoc).toBeDefined());
  releaseDoc!();
  expect(await sending).toBe(true);
  expect(sendFile).toHaveBeenCalledWith(expect.objectContaining({clearDraft: false}));
  expect(field()).toBe('new words');

  const again = host.sendMessageWithDocument({document: 7, clearDraft: true});
  await vi.waitFor(() => expect(getDoc).toHaveBeenCalledTimes(2));
  releaseDoc!();
  expect(await again).toBe(true);
  expect(sendFile).toHaveBeenLastCalledWith(expect.objectContaining({clearDraft: true}));
  expect(field()).toBe('');
});

test('an edit being saved holds the field as a message on its way out does: no dictation starts into it meanwhile', async() => {
  let release!: () => void;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {},
    editMsgId: 5,
    dictation: {onSendPress: () => false, settleForSend: vi.fn(), finishForSend: vi.fn()},
    canSendPlain: () => true,
    saveEditedMessage: vi.fn(() => new Promise<void>((resolve) => release = resolve))
  }) as any;

  expect(host.canStartDictation()).toBe(true);
  const saving = host.sendMessage();
  expect(host.canStartDictation()).toBe(false);
  release();
  await saving;
  expect(host.canStartDictation()).toBe(true);
});

test('the system\'s file picker covers the page: a running dictation stops before it opens, keeping its words', async() => {
  const order: string[] = [];
  const fileInput = document.createElement('input');
  fileInput.click = () => order.push('picker');
  const host = Object.assign(Object.create(ChatInput.prototype), {
    getMiddleware: () => () => true,
    chat: {peerId: 42},
    inputValueGeneration: 0,
    editMessage: {},
    getEphemeralSendingSnapshot: (): undefined => undefined,
    checkWelcomeMessagesLimit: async() => true,
    fileInput,
    dictation: {turn: 1, stopForHandOff: vi.fn(() => order.push('dictation stopped'))}
  }) as any;

  await (ChatInput.prototype as any).openAttachmentPicker.call(host, false, true, true);
  expect(order).toEqual(['dictation stopped', 'picker']);
  host.fileSelectionPromise?.resolve([]);
});

test('the attach menu\'s Gift Premium and Send Money take the composer\'s place: a running dictation stops before their popups open', async() => {
  const order: string[] = [];
  walletPopup.mockImplementation(async() => void order.push('wallet'));
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: (42).toPeerId(), appImManager: {giftPremium: vi.fn(() => order.push('gift'))}},
    dictation: {turn: 1, stopForHandOff: vi.fn(() => order.push('dictation stopped'))}
  }) as any;

  host.giftPremium();
  expect(order).toEqual(['dictation stopped', 'gift']);

  order.length = 0;
  host.sendMoney();
  await vi.waitFor(() => expect(order).toEqual(['dictation stopped', 'wallet']));
  expect(walletPopup).toHaveBeenCalledWith({send: {userId: 42}, fromChat: true});
});

describe('the send button while a bot streams its answer and the composer is dictated into', () => {
  beforeAll(() => installLocalStrings());

  function sendButton(dictation: {holdsSendButton: boolean, isActive: boolean}, inputEmpty: boolean) {
    const btnSend = document.createElement('button');
    const host = Object.assign(Object.create(ChatInput.prototype), {
      chat: {type: ChatType.Chat},
      streamStoppable: true,
      dictation,
      btnSend,
      recordingController: {
        active: false,
        hasVoiceRecorder: () => true,
        getActiveRecordingMediaType: () => 'voice',
        isDictationInstead: () => false
      },
      isInputEmpty: () => inputEmpty,
      getAiSendStyle: (): undefined => undefined,
      updateAiSendSparkles: vi.fn(),
      inputState: {set: vi.fn()},
      updateReplyMarkupToggle: vi.fn()
    }) as any;
    host.updateSendBtn();
    return host;
  }

  test('dictating: the button is the dictation\'s, icon and name, and the bot\'s Stop comes back once it is over', () => {
    const dictation = {holdsSendButton: true, isActive: true};
    const host = sendButton(dictation, false);
    expect(host.sendBtnIcon).toBe('send');
    expect(host.btnSend.classList.contains('stop')).toBe(false);
    expect(host.btnSend.getAttribute('aria-label')).toBe('Send');

    dictation.holdsSendButton = dictation.isActive = false;
    host.updateSendBtn();
    expect(host.sendBtnIcon).toBe('stop');
    expect(host.btnSend.classList.contains('stop')).toBe(true);
    expect(host.btnSend.getAttribute('aria-label')).toBe('Stop');
  });

  test('nothing heard yet (an empty field): still the dictation\'s, not the bot\'s Stop', () => {
    const host = sendButton({holdsSendButton: true, isActive: true}, true);
    expect(host.sendBtnIcon).toBe('send');
  });

  test('a style made of the dictated text holds the button too', () => {
    const host = sendButton({holdsSendButton: true, isActive: false}, false);
    expect(host.sendBtnIcon).toBe('send');
  });
});

test('a chat\'s AI style leaves the send button and its name for as long as a voice message is recorded', () => {
  const setShown = vi.fn();
  const btnSend = document.createElement('button');
  btnSend.classList.add('has-ai-send-style');
  const host = Object.assign(Object.create(ChatInput.prototype), {
    btnSend,
    sendBtnIcon: 'send',
    recordingController: {active: true},
    aiSendSparkles: [{icon: 'send', sparkles: {setShown}}]
  }) as any;

  const update = () => {
    host.updateAiSendSparkles();
    host.updateSendBtnLabel({proofRead: true});
    return btnSend.getAttribute('aria-label');
  };
  host.recordingController.isDictationInstead = () => false;

  const recording = update();
  expect(setShown).toHaveBeenLastCalledWith(false);
  expect(recording).toBe(I18n.format('Send', true));

  host.recordingController.active = false;
  expect(update()).not.toBe(recording);
  expect(setShown).toHaveBeenLastCalledWith(true);
});

test('a scheduled sticker whose checks outlast the dictation it was chosen in leaves the dictation started since listening: at the scheduler and at its retry', async() => {
  const {host} = setup();
  let releaseDoc: (() => void) | undefined;
  const dictation = host.dictation = dictationDouble(3, true);
  stickerSendHost(host, () => new Promise((resolve) => releaseDoc = () => resolve({_: 'document', id: 7, type: 'sticker'})));
  host.chat.type = ChatType.Scheduled;
  host.chat.canSend = async() => true;
  host.canSendWhenOnline = async() => false;
  host.managers.appMessagesManager.sendFile = vi.fn();
  const scheduled: (() => void)[] = [];
  host.scheduleSending = vi.fn((callback: () => void, _date?: Date, _period?: number, turn?: number) => {
    host.stopDictationForHandOff(turn);
    scheduled.push(callback);
  });

  const sending = host.sendMessageWithDocument({document: 7});
  expect(dictation.stopForHandOff).toHaveBeenCalledTimes(1);
  dictation.turn = 5;
  dictation.listening = true;
  await vi.waitFor(() => expect(releaseDoc).toBeDefined());
  releaseDoc!();
  expect(await sending).toBe(false);
  expect(dictation.listening).toBe(true);
  const retry = scheduled[0]() as any as Promise<boolean>;
  await vi.waitFor(() => expect(host.managers.appDocsManager.getDoc).toHaveBeenCalledTimes(2));
  releaseDoc!();
  expect(await retry).toBe(true);
  expect(dictation.listening).toBe(true);
  expect(dictation.finishForSend).toHaveBeenCalledWith(4);
});

describe('a schedule of the field and a dictation started while its picker is on its way', () => {
  const scheduling = () => {
    schedulePopup.mockClear();
    const {host, type} = setup();
    type('typed words');
    const dictation = host.dictation = {...dictationDouble(3), onSendPress: () => false};
    let online: (value: boolean) => void;
    host.canSendWhenOnline = vi.fn(() => new Promise<boolean>((resolve) => online = resolve));
    host.setScheduleTimestamp = vi.fn();
    const pending = host.scheduleSending();
    return {dictation, host, pending, showPicker: () => online(false)};
  };

  test('the picker that comes after it does not open over its draft', async() => {
    const {dictation, pending, showPicker} = scheduling();
    dictation.turn = 4;
    showPicker();
    await pending;
    expect(schedulePopup).not.toHaveBeenCalled();
  });

  test('one started with the picker open: a time picked schedules nothing of its field', async() => {
    const {dictation, host, pending, showPicker} = scheduling();
    showPicker();
    await pending;
    dictation.turn = 4;
    schedulePopup.mock.lastCall![0].onPick(tsNow(true) + 3600);
    expect(host.setScheduleTimestamp).not.toHaveBeenCalled();
  });

  test('none started: the time picked schedules the field', async() => {
    const {host, pending, showPicker} = scheduling();
    showPicker();
    await pending;
    schedulePopup.mock.lastCall![0].onPick(tsNow(true) + 3600);
    expect(host.setScheduleTimestamp).toHaveBeenCalledOnce();
  });
});

test('Suggest a Post covers the draft: a running dictation stops before its popup opens', async() => {
  suggestPostPopup.mockClear();
  const {host} = setup();
  const dictation = host.dictation = dictationDouble(3, true);
  host.chat.middlewareHelper = {get: () => () => true};
  await host.openSuggestPostPopup();
  expect(dictation.stopForHandOff).toHaveBeenCalledOnce();
  expect(dictation.stopForHandOff.mock.invocationCallOrder[0]).toBeLessThan(suggestPostPopup.mock.invocationCallOrder[0]);
});

test('focusing the field under the media viewer reads nothing', () => {
  const {host} = setup();
  const {readAllHistory} = host.managers.appMessagesManager;
  host.chat.bubbles = {scrollable: {loadedAll: {bottom: true}}};
  host.listenerSetter = new ListenerSetter();
  onTestFinished(() => host.listenerSetter.removeAll());
  host.attachMessageInputListeners();

  overlayCounter.isDarkOverlayActive = true;
  try {
    host.messageInput.focus();
    expect(document.activeElement).toBe(host.messageInput);
    expect(readAllHistory).not.toHaveBeenCalled();
  } finally {
    overlayCounter.isDarkOverlayActive = false;
  }

  host.messageInput.blur();
  host.messageInput.focus();
  expect(readAllHistory).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({peerId: 42}));
});

test('a send in one thread of a channel\'s direct messages reads that thread, not all of them', async() => {
  const {host, type} = setup();
  host.chat.monoforumThreadId = 7;
  const {readAllHistory} = host.managers.appMessagesManager;
  const read = {peerId: 42, threadId: undefined as number | undefined, monoforumThreadId: 7, force: true};

  host.onMessageSent(false);
  expect(readAllHistory).toHaveBeenLastCalledWith(read);

  type('answer');
  await host.sendMessage();
  expect(readAllHistory).toHaveBeenCalledTimes(2);
  expect(readAllHistory).toHaveBeenLastCalledWith(read);
});
