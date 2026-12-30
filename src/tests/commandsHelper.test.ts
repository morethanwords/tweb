// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import CommandsHelper from '@components/chat/commandsHelper';
import ChatInput from '@components/chat/input';
import apiManagerProxy from '@lib/apiManagerProxy';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';
import {makeBotInfo} from '@/tests/helpers/profileManager';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/avatarNew', () => ({avatarNew: () => ({node: document.createElement('div')})}));

const mount = useMountedChatInputEditors();
const botId = 110 as UserId;

function setup(group = false, tail = '') {
  const {editor, input, tiptap} = mount();
  editor.setTextWithEntities('/he' + tail);
  editor.focusAtEnd();
  tiptap.commands.setTextSelection(1 + '/he'.length);

  const bot = {_: 'user', id: botId, username: 'help_bot'};
  Object.assign(apiManagerProxy, {getPeer: () => bot, getUser: () => bot});
  const botInfo = makeBotInfo(botId, [['help', 'Help']]);
  if(group) botInfo.commands![0].pFlags.ephemeral = true;
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {
      peerId: group ? (15 as ChatId).toPeerId(true) : botId.toPeerId(),
      isAnyGroup: group,
      fullPeer: () => ({bot_info: [botInfo]})
    },
    messageInput: input,
    richMessageInput: {editor},
    canSendPlain: () => true,
    sendBotCommand: vi.fn()
  });
  const helper = new CommandsHelper(document.body, new AutocompleteHelperController(), host, host.managers);
  helper.render([{peerId: botId.toPeerId(), name: '/help', ephemeral: group}], helper.getMiddleware());
  onTestFinished(() => helper.toggle(true, false, true));
  const press = (key: string) => {
    const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true});
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  };
  return {host, editor, helper, press};
}

test('Tab completes a bot command and leaves the caret ready for an argument', () => {
  const {host, editor, press} = setup();
  press('Tab');
  expect(host.sendBotCommand).not.toHaveBeenCalled();
  expect(editor.getRichValue()).toMatchObject({value: '/help ', caretPos: 6});
});

test('Tab keeps the selected private recipient in a group and the text after the caret', () => {
  const {host, editor, press} = setup(true, 'orders');
  press('Tab');
  expect(host.sendBotCommand).not.toHaveBeenCalled();
  const {value, caretPos} = editor.getRichValue();
  expect(value).toBe('/help@help_bot orders');
  expect(caretPos).toBe('/help@help_bot '.length);
  expect(host.getEphemeralCommandReceiver(value)).toBe(botId);
});

test.each(['Enter', 'click'])('%s sends the selected group command immediately', (action) => {
  const {host, helper, press} = setup(true);
  if(action === 'click') helper.container.querySelector<HTMLElement>('[role="option"]')!.click();
  else press(action);
  expect(host.sendBotCommand).toHaveBeenCalledExactlyOnceWith('/help@help_bot', botId);
});
