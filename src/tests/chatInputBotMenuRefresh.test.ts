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
import I18n from '@lib/langPack';
import {BOT_ID, makeBotFullWithMenuButton, makeBotInfo, makeUserFull, startCommand, webAppMenuButton} from '@/tests/helpers/profileManager';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import {layoutChat, makeLayoutComposer} from '@/tests/helpers/composerLayout';

const BOT_PEER_ID = BOT_ID.toPeerId(false);
// * a chat other than the bot's
const OTHER_PEER_ID = (5 as UserId).toPeerId(false);

/**
 * The composer hears what changes under it until the test ends (what else it updates on a change is not this test's);
 * `change()`: the bot's profile changed
 */
function listen(input: any) {
  Object.assign(input, {
    listenerSetter: new ListenerSetter(),
    updateGiftButtonVisibility: vi.fn(),
    updateEphemeralComposer: vi.fn()
  });
  input.setChatListeners();
  onTestFinished(() => input.listenerSetter.removeAll());
  return () => rootScope.dispatchEventSingle('peer_full_update', BOT_PEER_ID);
}

/** What the composer draws the bot's controls on, and with what */
function botControls() {
  return {
    botCommandsToggle: document.createElement('div'),
    botCommandsIcon: document.createElement('span'),
    botCommandsView: document.createElement('span'),
    botCommands: {toggle: vi.fn(), container: document.createElement('div')},
    updateBotCommandsToggle: vi.fn()
  };
}

/** A composer of the bot's controls alone: `controls` (botControls) */
function controlsComposer(controls: ReturnType<typeof botControls>) {
  return Object.assign(Object.create(ChatInput.prototype), controls) as any;
}

/** The composer of an open chat (a bot's, or a person's), listening to what changes under it */
function setup({isBot = true}: {isBot?: boolean} = {}) {
  const userFull = makeBotFullWithMenuButton(webAppMenuButton);
  const updateBotCommands = vi.fn();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: BOT_PEER_ID, isBot},
    // * the bot's chat is on screen: its composer was laid out for it
    laidOutPeerId: BOT_PEER_ID,
    profileLayouts: getMiddleware(),
    // * the chat switches it also listens to are not this test's
    appImManager: {addEventListener: vi.fn(), removeEventListener: vi.fn()},
    botCommandsToggle: document.createElement('div'),
    managers: {appProfileManager: {getCachedFullUser: async() => userFull}},
    updateBotCommands
  }) as any;

  return {
    input,
    change: listen(input),
    // * its button drawn this many times in all, the last time from the profile as it is now
    drawn: (times: number) => vi.waitFor(() => {
      expect(updateBotCommands).toHaveBeenCalledTimes(times);
      expect(updateBotCommands).toHaveBeenLastCalledWith(userFull);
    }),
    // * nor drawn by what is on its way
    neverDrawn: async() => {
      await pause(0);
      expect(updateBotCommands).not.toHaveBeenCalled();
    }
  };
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
  const {change, drawn} = setup();
  change();
  await drawn(1);
});

test('a profile that comes while the chat is being laid out is drawn once it is, not over the chat before it', async() => {
  const {input, change, drawn, neverDrawn} = setup();
  input.laidOutPeerId = OTHER_PEER_ID; // * the composer still shows the chat before it
  const layout = input.layingOut?.();
  change();
  await neverDrawn(); // * the layout draws the profile it read: not over it

  input.laidOut?.(BOT_PEER_ID, layout);
  await drawn(1);
});

test('a profile that came while the bot\'s chat was being laid out is not drawn over another chat laid out after it', async() => {
  const {input, change, neverDrawn} = setup();
  const layout = input.layingOut?.();
  change();
  input.laidOut?.(OTHER_PEER_ID, input.layingOut?.());
  // * nor over another chat whose layout was begun with it
  input.laidOut?.(OTHER_PEER_ID, layout);

  await neverDrawn();
});

// * the chat laid out twice at once (what it can send changed as it opened), both layouts having read the profile
// * before it changed: whichever is done last, the profile drawn is the new one; a layout begun after it has it
test('a profile that comes while the chat is being laid out twice is drawn after each of the two layouts', async() => {
  const {input, change, drawn} = setup();
  const first = input.layingOut?.();
  const second = input.layingOut?.();
  change();

  input.laidOut?.(BOT_PEER_ID, second);
  await drawn(1);
  input.laidOut?.(BOT_PEER_ID, first);
  await drawn(2);

  input.laidOut?.(BOT_PEER_ID, input.layingOut?.());
  await pause(0);
  await drawn(2);
});

// * the chat laid out again after the profile changed (it read the new one): the opening layout, which read the old one,
// * has the new one drawn over what it drew once it is done - whether before the later layout or after it; the later
// * one draws nothing more
test.each([
  ['before', true],
  ['after', false]
])('a profile that comes while the chat is being laid out is drawn after that layout, done %s one begun later, not after that one', async(_, openingFirst) => {
  const {input, change, drawn, neverDrawn} = setup();
  const opening = input.layingOut?.();
  change();
  const later = input.layingOut?.();
  if(openingFirst) {
    input.laidOut?.(BOT_PEER_ID, opening);
    await drawn(1);
    input.laidOut?.(BOT_PEER_ID, later);
  } else {
    input.laidOut?.(BOT_PEER_ID, later);
    await neverDrawn();
    input.laidOut?.(BOT_PEER_ID, opening);
  }

  await pause(0);
  await drawn(1);
});

// * the chat laid out again (what it can send changed) and done while its opening layout is still on its way: a profile
// * that changes then is drawn at once, and again once the opening layout, which read it before, is done
test('a profile that comes while an earlier layout of the chat is still on its way is drawn after that layout too', async() => {
  const {input, change, drawn} = setup();
  const opening = input.layingOut?.();
  input.laidOut?.(BOT_PEER_ID, input.layingOut?.());
  change();
  await drawn(1);

  input.laidOut?.(BOT_PEER_ID, opening);
  await drawn(2);
});

// * the whole opening, as the chat runs it: the layout reads the bot's profile, the bot changes its menu button before the
// * layout is put up, and the composer ends up with the new one (what the composer has nothing of here is `anything()`)
test('a menu button changed while the bot\'s chat opens is the one the composer shows once it has opened', async() => {
  // * imported here: imported with the file, its graph would take the place of this file's mocked worker proxy
  const {orAnything} = await import('@/tests/helpers/chatBubbles');
  const button = (text: string) => makeBotFullWithMenuButton({...webAppMenuButton, text});
  let profile = button('Old');
  const managers = makeAnsweringManagers({
    'appPeersManager.isBot': (peerId: PeerId) => peerId === BOT_PEER_ID,
    'appProfileManager.getProfileByPeerId': (peerId: PeerId) => peerId === BOT_PEER_ID ? profile : undefined,
    'appProfileManager.getCachedFullUser': (userId: UserId) => userId === BOT_ID ? profile : undefined
  });
  const composer = makeLayoutComposer({
    chat: orAnything(layoutChat({peerId: BOT_PEER_ID, isBot: true})),
    managers,
    ...botControls()
  });
  const input = orAnything(composer);
  const change = listen(input);

  const layout = await input.finishPeerChange({peerId: BOT_PEER_ID, middleware: () => true});
  profile = button('New');
  change();
  layout();
  expect(composer.botMenuButton?.text).toBe('Old'); // * the layout draws what it read

  await vi.waitFor(() => expect(composer.botMenuButton?.text).toBe('New'));
});

test('a person\'s chat, or another chat\'s profile, leaves the button alone', async() => {
  const person = setup({isBot: false});
  person.change();

  const bot = setup();
  rootScope.dispatchEventSingle('peer_full_update', OTHER_PEER_ID);

  await person.neverDrawn();
  await bot.neverDrawn();
});

test('an open commands list closes when the bot has none left, as when a menu button takes its place', () => {
  const controls = botControls();
  controls.botCommandsIcon.classList.add('state-back');
  const {toggle} = controls.botCommands;
  const input = controlsComposer(controls);

  input.updateBotCommands(makeUserFull(BOT_ID, makeBotInfo(BOT_ID, [])));
  expect(toggle).toHaveBeenCalledWith(true);

  toggle.mockClear();
  input.updateBotCommands(makeUserFull(BOT_ID, makeBotInfo(BOT_ID, startCommand)));
  expect(toggle).not.toHaveBeenCalled();
});

// * the layout's own read of the bot's profile heard again (its fetch announces the profile it brings), or another part of
// * the profile changed: the controls the composer shows already are not drawn again - their entrance goes on as it was
test('the bot\'s controls already shown are not drawn again; a changed menu button is', () => {
  const controls = botControls();
  const {updateBotCommandsToggle} = controls;
  const input = controlsComposer(controls);

  const profile = makeBotFullWithMenuButton(webAppMenuButton);
  input.updateBotCommands(profile);
  input.updateBotCommands(structuredClone(profile));
  input.updateBotCommands({...structuredClone(profile), about: 'Another about'});
  expect(updateBotCommandsToggle).toHaveBeenCalledTimes(1);

  // * the same text, another address: what a press opens changes
  const moved = structuredClone(profile);
  (moved.bot_info.menu_button as any).url += '?v=2';
  input.updateBotCommands(moved);
  expect(updateBotCommandsToggle).toHaveBeenCalledTimes(2);
  expect(input.botMenuButton.url).toBe((moved.bot_info.menu_button as any).url);

  // * a bot of commands only: the toggle's name is the language's, read anew with the profile
  const commandsOnly = makeUserFull(BOT_ID, makeBotInfo(BOT_ID, startCommand));
  input.updateBotCommands(commandsOnly);
  const format = vi.spyOn(I18n, 'format').mockReturnValue('Команды бота');
  onTestFinished(() => format.mockRestore());
  input.updateBotCommands(structuredClone(commandsOnly));
  expect(input.botCommandsToggle.getAttribute('aria-label')).toBe('Команды бота');
  expect(updateBotCommandsToggle).toHaveBeenCalledTimes(3);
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
