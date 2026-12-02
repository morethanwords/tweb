import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import type {UserFull} from '@layer';
import Modes from '@config/modes';
import {BOT_ID, makeBotFullWithMenuButton, makeBotInfo, makeUserFull, startCommand, webAppMenuButton} from '@/tests/helpers/profileManager';

const BOT_PEER_ID = BOT_ID.toPeerId(false);

/** The composer of an open chat (a bot's, or a person's), listening to what changes under it */
function setup({isBot = true}: {isBot?: boolean} = {}) {
  const userFull = makeBotFullWithMenuButton(webAppMenuButton);
  const updateBotCommands = vi.fn();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: BOT_PEER_ID, isBot},
    // * the bot's chat is on screen: its composer was laid out for it
    laidOutPeerId: BOT_PEER_ID,
    listenerSetter: new ListenerSetter(),
    // * the chat switches it also listens to are not this test's
    appImManager: {addEventListener: vi.fn(), removeEventListener: vi.fn()},
    botCommandsToggle: document.createElement('div'),
    managers: {appProfileManager: {getCachedFullUser: async() => userFull}},
    updateGiftButtonVisibility: vi.fn(),
    updateEphemeralComposer: vi.fn(),
    updateBotCommands
  }) as any;
  input.setChatListeners();

  return {input, userFull, updateBotCommands};
}

// * the full-peer store hears the same event: its request is not this test's
const managersBefore = rootScope.managers;
beforeAll(() => {
  (rootScope as any).managers = {appProfileManager: {getProfileByPeerId: () => new Promise(() => {})}};
});
afterAll(() => {
  (rootScope as any).managers = managersBefore;
});

afterEach(() => {
  vi.clearAllMocks();
});

test('a bot\'s profile changed while its chat is open (its menu button, its commands) redraws the button', async() => {
  const {input, userFull, updateBotCommands} = setup();
  rootScope.dispatchEventSingle('peer_full_update', BOT_PEER_ID);
  await vi.waitFor(() => expect(updateBotCommands).toHaveBeenCalledWith(userFull));
  input.listenerSetter.removeAll();
});

test.each([
  ['the composer still shows the chat before it', (input: any) => input.laidOutPeerId = (5 as UserId).toPeerId(false)],
  ['its composer is being laid out', (input: any) => input.peerChanging = true]
])('a profile that comes while the chat is being opened (%s) is left to its layout, which draws the one it read', async(_, opening) => {
  const {input, updateBotCommands} = setup();
  opening(input);
  rootScope.dispatchEventSingle('peer_full_update', BOT_PEER_ID);
  input.listenerSetter.removeAll();

  await pause(0);
  expect(updateBotCommands).not.toHaveBeenCalled();
});

test('a person\'s chat, or another chat\'s profile, leaves the button alone', async() => {
  const person = setup({isBot: false});
  rootScope.dispatchEventSingle('peer_full_update', BOT_PEER_ID);
  person.input.listenerSetter.removeAll();

  const bot = setup();
  rootScope.dispatchEventSingle('peer_full_update', (5 as UserId).toPeerId(false));
  bot.input.listenerSetter.removeAll();

  await Promise.resolve();
  expect(person.updateBotCommands).not.toHaveBeenCalled();
  expect(bot.updateBotCommands).not.toHaveBeenCalled();
});

test('an open commands list closes when the bot has none left, as when a menu button takes its place', () => {
  const botCommandsIcon = document.createElement('span');
  botCommandsIcon.classList.add('state-back');
  const toggle = vi.fn();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    botCommandsIcon,
    botCommands: {toggle, container: document.createElement('div')},
    botCommandsView: document.createElement('span'),
    botCommandsToggle: document.createElement('div'),
    updateBotCommandsToggle: vi.fn()
  }) as any;

  input.updateBotCommands(makeUserFull(BOT_ID, makeBotInfo(BOT_ID, [])));
  expect(toggle).toHaveBeenCalledWith(true);

  toggle.mockClear();
  input.updateBotCommands(makeUserFull(BOT_ID, makeBotInfo(BOT_ID, startCommand)));
  expect(toggle).not.toHaveBeenCalled();
});

test('a menu button that comes while the commands list loads keeps the list from opening under it', async() => {
  const profile = deferred<UserFull.userFull>();
  const middlewareHelper = getMiddleware();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    rowsWrapper: document.createElement('div'),
    managers: {appProfileManager: {getProfile: () => profile.promise}},
    listenerSetter: new ListenerSetter(),
    chat: {peerId: BOT_PEER_ID, isBot: true},
    hasOffset: {type: 'commands', forwards: true},
    getMiddleware: (additionalCallback?: () => boolean) => middlewareHelper.get(additionalCallback),
    updateBotCommandsToggle: vi.fn()
  }) as any;
  input.constructBotCommands();
  const render = vi.spyOn(input.botCommands, 'render');
  const commands = makeBotInfo(BOT_ID, startCommand);

  input.botCommandsToggle.click();
  input.updateBotCommands(makeUserFull(BOT_ID, {...commands, menu_button: webAppMenuButton}));
  profile.resolve(makeUserFull(BOT_ID, commands));
  await pause(0);

  expect(render).not.toHaveBeenCalled();
  input.listenerSetter.removeAll();
  middlewareHelper.destroy();
});

test('the toggle going while it holds a keyboard user\'s focus gives the focus to the field', () => {
  const wasA11y = Modes.a11y;
  Modes.a11y = true;
  const newMessageWrapper = document.createElement('div');
  document.body.append(newMessageWrapper);
  const botCommandsToggle = document.createElement('div');
  botCommandsToggle.tabIndex = 0;
  newMessageWrapper.append(botCommandsToggle);
  const focusMessageInput = vi.fn();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    botCommandsToggle,
    newMessageWrapper,
    hasBotCommands: false,
    botMenuButton: undefined,
    isInputEmpty: () => true,
    updateOffset: vi.fn(),
    focusMessageInput
  }) as any;

  try {
    input.updateBotCommandsToggle(true);
    expect(focusMessageInput).not.toHaveBeenCalled();

    botCommandsToggle.focus();
    input.updateBotCommandsToggle(true);
    expect(focusMessageInput).toHaveBeenCalledOnce();
  } finally {
    Modes.a11y = wasA11y;
    newMessageWrapper.remove();
  }
});
