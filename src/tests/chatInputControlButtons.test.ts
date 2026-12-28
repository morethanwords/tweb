// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import {BOT_START_PARAM} from '@appManagers/constants';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

// * the rest of the composer, which is built in the same go as the buttons
vi.mock('@components/chat/stickersHelper', () => ({default: class {}}));
vi.mock('@components/chat/emojiHelper', () => ({default: class {
  public addSibling() {}
  public attachStickersHelper() {}
}}));
vi.mock('@components/chat/mentionsHelper', () => ({default: class {}}));
vi.mock('@components/chat/inlineHelper', () => ({default: class {}}));
vi.mock('@components/chat/sendContextMenu', () => ({default: class {}}));
vi.mock('@components/chat/aiSendSparkles', () => ({default: class {
  public updateLevel() {}
}}));
vi.mock('@components/chat/selectedEffect', () => ({default: () => document.createElement('div')}));
vi.mock('@components/chat/attachMenuButton', () => ({default: function() {
  return document.createElement('div');
}}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => {}}));
vi.mock('@components/news/channelControls', () => ({default: class {
  public buttons: HTMLElement[] = [];
}}));

const PEER_ID = (5 as UserId).toPeerId(false);

beforeAll(() => applyLocalLangPack());

function setup() {
  const actions = {
    startBot: vi.fn(() => new Promise(noop)),
    toggleBlock: vi.fn(() => new Promise(noop)),
    onJoinClick: vi.fn(),
    togglePeerMute: vi.fn()
  };
  const destroyMiddlewareHelper = getMiddleware();
  const chat = {
    type: ChatType.Chat,
    peerId: PEER_ID,
    peerChanged: true,
    destroyMiddlewareHelper,
    topbar: {onJoinClick: actions.onJoinClick},
    bubbles: {getMiddleware: (stillWanted = () => true) => stillWanted}
  };
  const input = new ChatInput(chat as any, {} as any, {
    appMessagesManager: {startBot: actions.startBot, togglePeerMute: actions.togglePeerMute},
    appUsersManager: {toggleBlock: actions.toggleBlock}
  } as any, '') as any;
  const make = () => document.createElement('div');
  Object.assign(input, {
    excludeParts: {
      scheduled: true, replyMarkup: true, downButton: true, reply: true, forwardOptions: true, mentionButton: true,
      botCommands: true, attachMenu: true, commandsHelper: true, emoticons: true
    },
    chatInput: make(),
    rowsWrapper: make(),
    controlContainer: make(),
    messageInput: make(),
    richMessageInput: {
      row: make(),
      content: make(),
      toolbar: {createPremiumIndicator: make},
      mountAccessories: noop
    },
    mountMessageInput: noop,
    addStarsBadge: noop,
    constructDictation: noop,
    attachMessageInputListeners: noop,
    setChatListeners: noop,
    constructRecorder: noop,
    updateSendBtn: noop
  });
  input.constructPeerHelpers();
  onTestFinished(() => {
    destroyMiddlewareHelper.destroy();
    input.listenerSetter.removeAll();
  });
  return {input, chat, actions};
}

test.each([
  ['Start', 'botStartBtn', 'startBot'],
  ['Unblock', 'unblockBtn', 'toggleBlock'],
  ['Join', 'joinBtn', 'onJoinClick'],
  ['Mute', 'channelMuteBtn', 'togglePeerMute']
] as const)('%s, still shown while another chat is opened, does nothing to that chat', (_, button, action) => {
  const {input, chat, actions} = setup();
  const press = () => input[button].dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
  chat.peerChanged = false;
  press();
  expect(actions[action]).not.toHaveBeenCalled();

  chat.peerChanged = true;
  press();
  expect(actions[action]).toHaveBeenCalledOnce();
});

test('a link with a start parameter starts the bot while it is being opened', () => {
  const {input, chat, actions} = setup();
  chat.peerChanged = false;
  input.startBot();
  expect(actions.startBot).toHaveBeenCalledOnce();
});

test('Start is free again once the bot is started, though its message has cleared the parameter by then', async() => {
  const {input, actions} = setup();
  let started: (value?: unknown) => void;
  actions.startBot.mockReturnValueOnce(new Promise((resolve) => started = resolve));
  input.startParam = BOT_START_PARAM;
  input.startBot();
  expect(input.botStartBtn.hasAttribute('disabled')).toBe(true);

  input.startParam = undefined;
  started!();
  await vi.waitFor(() => expect(input.botStartBtn.hasAttribute('disabled')).toBe(false));
});
