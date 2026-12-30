// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {createSignal} from 'solid-js';
import {reconcilePeer} from '@stores/peers';
import {restoreDeviceClock, SERVER_NOW} from '@/tests/helpers/serverClock';
import rootScope from '@lib/rootScope';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import type {Chat, ChatFull} from '@layer';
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
  public setShown() {}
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
  const [fullPeer, setFullPeer] = createSignal<Partial<ChatFull.channelFull>>();
  const chat = {
    fullPeer,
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
    getAiSendStyle: noop,
    inputState: {set: noop},
    recordingController: {
      consumeLongPressSuppression: () => false,
      hasVoiceRecorder: () => true,
      isDictationInstead: () => false,
      getActiveRecordingMediaType: () => 'voice'
    }
  });
  input.constructPeerHelpers();
  onTestFinished(() => {
    destroyMiddlewareHelper.destroy();
    input.listenerSetter.removeAll();
  });
  return {input, chat, actions, setFullPeer};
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

function setupSlowMode() {
  vi.useFakeTimers({now: (SERVER_NOW + HOUR) * 1000});
  rootScope.dispatchEventSingle('server_time_offset', -HOUR);
  onTestFinished(restoreDeviceClock);
  const {chat, input, setFullPeer} = setup();
  const button = input.btnSend as HTMLButtonElement;
  const countdown = () => button.querySelector('.btn-send-icon-slowmode')?.textContent || '';
  const peerId = chat.peerId = (7).toPeerId(true);
  const peer = {_: 'channel', pFlags: {slowmode_enabled: true, megagroup: true}} as Chat.channel;
  reconcilePeer(peerId, {...peer});
  onTestFinished(() => reconcilePeer(peerId));
  return {input, chat, peerId, peer, button, countdown, setFullPeer};
}

test('the first delivery replaces the idle mic and Send until the server deadline, without losing the draft', () => {
  const {input, button, countdown, setFullPeer} = setupSlowMode();
  expect(button.classList.contains('record')).toBe(true);
  setFullPeer({_: 'channelFull', slowmode_next_send_date: SERVER_NOW + 65});
  expect(countdown()).toBe('1:05');
  const hint = vi.spyOn(input, 'showSlowModeTooltipIfNeeded').mockResolvedValue(true);
  button.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
  expect(hint).toHaveBeenCalledOnce();
  input.messageInput.textContent = 'Which exit?';
  input.updateSendBtn();
  vi.advanceTimersByTime(20000);
  expect(countdown()).toBe('0:45');
  expect(button.getAttribute('aria-label')).toContain('0:45');
  button.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
  expect(hint).toHaveBeenCalledTimes(2);
  input.editMsgId = 42;
  input.updateSendBtn();
  expect(button.classList.contains('edit')).toBe(true);
  input.editMsgId = undefined;
  input.updateSendBtn();
  expect(button.classList.contains('slowmode')).toBe(true);
  vi.advanceTimersByTime(45000);
  expect(countdown()).toBe('');
  expect(button.getAttribute('aria-label')).toBe('Send');
  expect(input.messageInput.textContent).toBe('Which exit?');
});

test('the timer follows changes to boosts, permissions and the open chat', () => {
  const {peerId, peer, button, countdown, setFullPeer} = setupSlowMode();
  const next = {_: 'channelFull', slowmode_next_send_date: SERVER_NOW + HOUR, boosts_unrestrict: 2} as const;
  setFullPeer(next);
  expect(countdown()).toBe('60:00');
  setFullPeer({...next, boosts_applied: 2});
  expect(countdown()).toBe('');
  setFullPeer({...next, boosts_applied: 1});
  expect(countdown()).toBe('60:00');
  reconcilePeer(peerId, {...peer, admin_rights: {_: 'chatAdminRights', pFlags: {}}});
  expect(countdown()).toBe('');
  reconcilePeer(peerId, {...peer});
  expect(countdown()).toBe('60:00');
  setFullPeer(undefined);
  vi.advanceTimersByTime(1000);
  expect(countdown()).toBe('');
  expect(button.classList.contains('record')).toBe(true);
});

test('slow mode leaves scheduling, stopping and recording in control of the button', () => {
  const {input, chat, button, setFullPeer} = setupSlowMode();
  input.messageInput.textContent = 'Tomorrow';
  chat.type = ChatType.Scheduled;
  input.updateSendBtn();
  setFullPeer({_: 'channelFull', slowmode_next_send_date: SERVER_NOW + 45});
  expect(button.classList.contains('schedule')).toBe(true);
  chat.type = ChatType.Chat;
  input.streamStoppable = true;
  input.updateSendBtn();
  expect(button.classList.contains('stop')).toBe(true);
  input.recordingController.active = input.recordingController.busy = true;
  input.updateSendBtn();
  expect(button.classList.contains('send')).toBe(true);
});
