// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import EventListenerBase from '@helpers/eventListenerBase';
import noop from '@helpers/noop';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const NOON = new Date(2026, 5, 15, 12).getTime();

beforeEach(() => {vi.useFakeTimers({now: NOON});});
afterEach(() => {vi.useRealTimers();});

describe('typing in the message field', () => {
  function setup(fields: object = {}, type = ChatType.Chat) {
    const setTyping = vi.fn();
    const field = document.createElement('div');
    const input = new ChatInput({type, peerId: 42} as any, {} as any, {appMessagesManager: {setTyping}} as any, '');
    Object.assign(input, {
      messageInput: field,
      richMessageInput: {field: {input: field}},
      updateEphemeralComposer: noop,
      throttledSetMessageCountToBadgeState: noop,
      processWebPage: noop,
      saveDraftDebounced: noop,
      checkAutocomplete: noop,
      updateSendBtn: noop,
      ...fields
    });
    const write = (text: string, after = 0) => {
      vi.advanceTimersByTime(after);
      field.textContent = text;
      input.onMessageInput({chatInputEditorUserInput: true} as any);
    };
    const sent = () => setTyping.mock.calls.map(([, action]) => action._);
    return {input, write, sent, setTyping};
  }

  async function openBotKeyboard(persistent = false) {
    installLocalStrings();
    const {input, write} = setup({chatInput: document.createElement('div'), emoticonsDropdown: undefined});
    Object.assign(input.chat, {
      appImManager: Object.assign(new EventListenerBase(), {chat: input.chat}),
      isBot: true,
      appState: {},
      setAppState: vi.fn(),
      historyStorage: {
        key: 'history_42',
        replyMarkup: {
          _: 'replyKeyboardMarkup', mid: 77, pFlags: {persistent},
          rows: [{_: 'keyboardButtonRow', buttons: [{_: 'keyboardButton', text: 'Menu', type: {_: 'buttonTypeDefault'}}]}]
        }
      }
    });
    input['constructReplyMarkup']();
    onTestFinished(() => {
      input.listenerSetter.removeAll();
      input['middlewareHelper'].destroy();
    });
    const keyboard = input['replyKeyboard'];
    keyboard.setPeer(input.chat.peerId);
    await keyboard.autoShow(false);
    expect(keyboard.isActive()).toBe(true);
    expect(keyboard.isPermanent()).toBe(persistent);
    return {input, keyboard, write};
  }

  test.each([false, true])('the first typed text closes the visible bot keyboard (persistent: %s)', async(persistent) => {
    const {input, keyboard, write} = await openBotKeyboard(persistent);
    write('A');
    expect(keyboard.isActive()).toBe(false);
    expect(input.chat.setAppState).toHaveBeenCalledWith('closedReplyKeyboards', 'history_42', 77);
  });

  test.each([false, true])('the keyboard can be brought back while typing (persistent: %s)', async(persistent) => {
    const {input, keyboard, write} = await openBotKeyboard(persistent);
    write('A');
    const button = input['btnToggleReplyMarkup'];
    expect(button.classList.contains('hide')).toBe(false);
    expect(button.classList.contains('show')).toBe(true);
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(keyboard.isActive()).toBe(true);
    write('AB');
    expect(keyboard.isActive()).toBe(true);
    write('');
    write('C');
    expect(keyboard.isActive()).toBe(false);
  });

  test('never goes out for the other side, who shows each for 6 seconds', () => {
    const {write, setTyping} = setup();
    const sentAt: number[] = [];
    setTyping.mockImplementation(() => sentAt.push(Date.now() - NOON));
    for(let i = 1; i <= 100; ++i) write('a'.repeat(i), 200);
    expect(sentAt.length).toBeGreaterThan(1);
    sentAt.slice(1).forEach((time, i) => expect(time - sentAt[i]).toBeLessThan(6000));
    // * else the manager drops one that repeats the last
    setTyping.mock.calls.forEach(([, , force]) => expect(force).toBe(true));
  });

  test('starts at once with the next message after the field is emptied', () => {
    const {write, sent} = setup();
    write('a');
    write('', 1000);
    write('b', 100);
    expect(sent()).toEqual(['sendMessageTypingAction', 'sendMessageCancelAction', 'sendMessageTypingAction']);
  });

  test.each([
    ['an edit', {editMsgId: 5}, ChatType.Chat],
    ['a scheduled message', {}, ChatType.Scheduled]
  ])('says nothing of %s', (_, fields, type) => {
    const {write, sent} = setup(fields, type);
    write('a');
    expect(sent()).toEqual([]);
  });
});
