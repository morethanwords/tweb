// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import type {KeyboardButton, KeyboardInlineButton, PageButton, ReplyMarkup} from '@layer';
import * as mocked1 from '@lib/appImManager';
import * as mocked2 from '@components/sidebarRight';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  appImManager: (mocked1 as any).default,
  appSidebarRight: (mocked2 as any).default
});


const mocks = vi.hoisted(() => {
  const callbackAnswer = {_: 'messages.botCallbackAnswer', pFlags: {}, cache_time: 0};
  return {
    setInnerPeer: vi.fn(),
    toggleSidebar: vi.fn(),
    copyTextToClipboard: vi.fn(),
    toastNew: vi.fn(),
    sendText: vi.fn(),
    callbackAnswer,
    callbackButtonClick: vi.fn(async() => callbackAnswer),
    switchInlineQuery: vi.fn(),
    getPeerMigratedTo: vi.fn(async(_peerId: PeerId): Promise<PeerId | undefined> => undefined),
    PAYMENT_REJECTED: Symbol('rejected')
  };
});

vi.mock('@components/popups/pickUser', () => ({showPickUser3Popup: vi.fn()}));
vi.mock('@components/popups/requestPeer', () => ({default: vi.fn()}));
vi.mock('@components/popups/createBot', () => ({default: vi.fn()}));
vi.mock('@components/popups/passwordCheckError', () => ({default: vi.fn(), isPasswordCheckError: () => false}));
vi.mock('@components/popups/settledPasswordPopup', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/chat/paidMessagesInterceptor', () => ({default: vi.fn(), PAYMENT_REJECTED: mocks.PAYMENT_REJECTED}));
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: mocks.toastNew}));
vi.mock('@components/wrappers/customEmoji', () => ({default: vi.fn()}));
vi.mock('@components/chat/bubbleParts/replyMarkupLayout', () => ({default: {Button: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {
  managers: {
    appMessagesManager: {sendText: mocks.sendText},
    appInlineBotsManager: {callbackButtonClick: mocks.callbackButtonClick, switchInlineQuery: mocks.switchInlineQuery},
    appPeersManager: {getPeerMigratedTo: mocks.getPeerMigratedTo}
  },
  addEventListener: vi.fn(),
  dispatchEvent: vi.fn()
}}));
vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: mocks.copyTextToClipboard}));
vi.mock('@lib/appImManager', () => ({default: {setInnerPeer: mocks.setInnerPeer}}));
vi.mock('@components/sidebarRight', () => ({default: {toggleSidebar: mocks.toggleSidebar}}));

let getKeyboardButtonHandler: typeof import('@components/wrappers/keyboardButton')['getKeyboardButtonHandler'];
let wrapKeyboardButton: typeof import('@components/wrappers/keyboardButton')['default'];
let ReplyMarkupLayout: typeof import('@components/chat/bubbleParts/replyMarkupLayout')['default'];
let getRichPageButtonHandler: typeof import('@components/wrappers/keyboardButton')['getRichPageButtonHandler'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({default: ReplyMarkupLayout} = await import('@components/chat/bubbleParts/replyMarkupLayout'));
  ({default: wrapKeyboardButton, getKeyboardButtonHandler, getRichPageButtonHandler} = await import('@components/wrappers/keyboardButton'));
});

function makeChat(threadId?: number, peerId = (5 as UserId).toPeerId(false)) {
  return {
    peerId,
    threadId,
    input: {isSendHeldByOpening: vi.fn(() => false), openPollCreation: vi.fn(), getEphemeralSendingSnapshot: (): undefined => undefined, getEphemeralCommandResolution: vi.fn(() => ({state: 'none'})), showSlowModeTooltipIfNeeded: vi.fn(async() => false), prepareStarsForText: vi.fn(async(): Promise<any> => undefined)},
    appImManager: {requestLocation: vi.fn(), requestPhone: vi.fn()}
  };
}

const replyButton = (type: KeyboardButton['type'], text = 'Tap'): KeyboardButton => ({_: 'keyboardButton', text, type});

describe('layer 229 button types that used to fall through to plain text', () => {
  beforeEach(() => vi.clearAllMocks());

  test('a location request asks for the position and answers the keyboard\'s message', () => {
    const chat = makeChat();
    const handler = getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeRequestGeoLocation'}),
      chat: chat as any,
      replyMarkup: {_: 'replyKeyboardMarkup', pFlags: {}, rows: [], mid: 77}
    });

    handler!.onClick!(new MouseEvent('click'));
    expect(chat.appImManager.requestLocation).toHaveBeenCalledWith({
      peerId: chat.peerId,
      threadId: undefined,
      replyToMsgId: 77
    });
  });

  test('a poll request opens poll creation with the kind the bot asked for', () => {
    const chat = makeChat();
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeRequestPoll', quiz: true}),
      chat: chat as any
    })!.onClick!(new MouseEvent('click'));
    expect(chat.input.openPollCreation).toHaveBeenCalledWith({quiz: true});

    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeRequestPoll'}),
      chat: chat as any
    })!.onClick!(new MouseEvent('click'));
    expect(chat.input.openPollCreation).toHaveBeenLastCalledWith({quiz: undefined});
  });

  test('a profile button opens the user\'s profile', async() => {
    const button: KeyboardInlineButton = {
      _: 'keyboardInlineButton',
      text: 'Durov',
      type: {_: 'inlineButtonTypeUserProfile', user_id: 1}
    };
    getKeyboardButtonHandler({button, chat: makeChat() as any})!.onClick!(new MouseEvent('click'));
    await vi.waitFor(() => expect(mocks.toggleSidebar).toHaveBeenCalledWith(true));
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: (1 as UserId).toPeerId(false)});
  });

  test('a page read on its own copies, but cannot answer a callback', () => {
    const copy: PageButton = {_: 'pageButton', text: {_: 'textPlain', text: 'Copy'}, type: {_: 'inlineButtonTypeCopy', copy_text: 'code'}};
    const copyHandler = getRichPageButtonHandler({button: copy, label: 'Copy'})!;
    expect(copyHandler.unavailable).toBeUndefined();
    expect(copyHandler.icon).toBe('copy');
    copyHandler.onClick!(new MouseEvent('click'));
    expect(mocks.copyTextToClipboard).toHaveBeenCalledWith('code');

    const callback: PageButton = {
      _: 'pageButton',
      text: {_: 'textPlain', text: 'Press'},
      type: {_: 'inlineButtonTypeCallback', pFlags: {}, data: new Uint8Array([1])}
    };
    const callbackHandler = getRichPageButtonHandler({button: callback, label: 'Press'})!;
    expect(callbackHandler.unavailable).toBe(true);
    expect(callbackHandler.onClick).toBeUndefined();
  });
});

describe('a button under a message of another chat than the one it is shown in', () => {
  beforeEach(() => vi.clearAllMocks());

  test('asks the bot of the message\'s own chat', () => {
    const DATA = new Uint8Array([3]);
    const button: KeyboardInlineButton = {
      _: 'keyboardInlineButton',
      text: 'Vote',
      type: {_: 'inlineButtonTypeCallback', pFlags: {}, data: DATA}
    };
    const messagePeerId = (900 as ChatId).toPeerId(true);
    mountCallbackButton(button, 77, 77, messagePeerId).press();

    expect(mocks.callbackButtonClick).toHaveBeenCalledWith(messagePeerId, 77, DATA);
  });
});

test('a button that takes the password says so to the server, which then tells what is missing', async() => {
  vi.clearAllMocks();
  const DATA = new Uint8Array([4]);
  const button: KeyboardInlineButton = {
    _: 'keyboardInlineButton',
    text: 'Transfer',
    type: {_: 'inlineButtonTypeCallback', pFlags: {requires_password: true}, data: DATA}
  };
  const messagePeerId = (900 as ChatId).toPeerId(true);
  mountCallbackButton(button, 77, 77, messagePeerId).press();

  await vi.waitFor(() => expect(mocks.callbackButtonClick).toHaveBeenCalled());
  expect(mocks.callbackButtonClick).toHaveBeenCalledWith(messagePeerId, 77, DATA, undefined, {_: 'inputCheckPasswordEmpty'});
});

describe('an inline switch into the same chat', () => {
  beforeEach(() => vi.clearAllMocks());

  test('under an old message of a basic group, starts the query in the supergroup it became', async() => {
    const basicGroupPeerId = (600 as ChatId).toPeerId(true);
    const supergroupPeerId = (700 as ChatId).toPeerId(true);
    const botPeerId = (42 as UserId).toPeerId(false);
    mocks.getPeerMigratedTo.mockImplementation(async(peerId) => peerId === basicGroupPeerId ? supergroupPeerId : undefined);
    const chat = makeChat(undefined, supergroupPeerId);
    const setInnerPeer = vi.fn(async() => {});
    Object.assign(chat.appImManager, {setInnerPeer});
    const button: KeyboardInlineButton = {
      _: 'keyboardInlineButton',
      text: 'Search',
      type: {_: 'inlineButtonTypeSwitchInline', pFlags: {same_peer: true}, query: 'cats'}
    };
    const message = {_: 'message', mid: 77, peerId: basicGroupPeerId, fromId: botPeerId, pFlags: {}} as any;

    getKeyboardButtonHandler({button, chat: chat as any, message})!.onClick!(new MouseEvent('click'));

    await vi.waitFor(() => expect(mocks.switchInlineQuery).toHaveBeenCalled());
    expect(setInnerPeer).toHaveBeenCalledWith({peerId: supergroupPeerId, threadId: undefined});
    expect(mocks.switchInlineQuery).toHaveBeenCalledWith(supergroupPeerId, undefined, botPeerId, 'cats');
  });
});

describe('a reply keyboard shown in a topic answers in that topic', () => {
  beforeEach(() => vi.clearAllMocks());

  const replyMarkup: ReplyMarkup.replyKeyboardMarkup = {_: 'replyKeyboardMarkup', pFlags: {}, rows: [], mid: 77};

  test('a plain button sends its text to the topic, not to the chat', async() => {
    const chat = makeChat(42);
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, 'Hello'),
      chat: chat as any,
      replyMarkup
    })!.onClick!(new MouseEvent('click'));

    await pause(0);
    expect(mocks.sendText).toHaveBeenCalledWith({
      peerId: chat.peerId,
      threadId: 42,
      text: 'Hello',
      noMarkdown: true
    });
  });

  test('in a group a plain button answers the keyboard\'s message, for a bot that hears only what is meant for it', async() => {
    const chat = makeChat(42, (6 as ChatId).toPeerId(true));
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, 'Hello'),
      chat: chat as any,
      replyMarkup
    })!.onClick!(new MouseEvent('click'));

    await pause(0);
    expect(mocks.sendText).toHaveBeenCalledWith({
      peerId: chat.peerId,
      threadId: 42,
      replyToMsgId: 77,
      text: 'Hello',
      noMarkdown: true
    });
  });

  test('a plain button of the chat being left sends nothing while the next one opens', async() => {
    const chat = makeChat(42);
    chat.input.isSendHeldByOpening.mockReturnValue(true);
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, 'Hello'),
      chat: chat as any,
      replyMarkup
    })!.onClick!(new MouseEvent('click'));

    await pause(0);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('a plain button sends nothing while slow mode makes the user wait, as the field does', async() => {
    const chat = makeChat(42, (6 as ChatId).toPeerId(true));
    chat.input.showSlowModeTooltipIfNeeded.mockResolvedValue(true);
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, 'Hello'),
      chat: chat as any,
      replyMarkup
    })!.onClick!(new MouseEvent('click'));

    await pause(0);
    expect(chat.input.showSlowModeTooltipIfNeeded).toHaveBeenCalledOnce();
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('a command only its bot gets is not held by slow mode', async() => {
    const chat = makeChat(42, (6 as ChatId).toPeerId(true));
    chat.input.showSlowModeTooltipIfNeeded.mockResolvedValue(true);
    chat.input.getEphemeralCommandResolution.mockReturnValue({state: 'resolved'});
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, '/secret'),
      chat: chat as any,
      replyMarkup
    })!.onClick!(new MouseEvent('click'));

    await pause(0);
    expect(mocks.sendText).toHaveBeenCalledOnce();
  });

  test.each([[true, 0], [false, 1]])('a single-use keyboard goes only with a text that is sent (slow mode: %s)', async(waits, closed) => {
    const chat = makeChat(42, (6 as ChatId).toPeerId(true));
    chat.input.showSlowModeTooltipIfNeeded.mockResolvedValue(waits);
    const close = vi.fn();
    vi.mocked(ReplyMarkupLayout.Button).mockClear();
    wrapKeyboardButton({button: replyButton({_: 'buttonTypeDefault'}, 'Hello'), chat: chat as any, replyMarkup, onClick: close});
    vi.mocked(ReplyMarkupLayout.Button).mock.calls[0][0].onClick(new MouseEvent('click'));

    await pause(0);
    expect(close).toHaveBeenCalledTimes(closed);
    expect(mocks.sendText).toHaveBeenCalledTimes(closed);
  });

  test.each([['a single-use', vi.fn()], ['a lasting', undefined]])('a second press of %s keyboard\'s button while the first one waits sends nothing', async(_, close) => {
    const chat = makeChat(42, (6 as ChatId).toPeerId(true));
    const slowMode = deferredPromise<boolean>();
    chat.input.showSlowModeTooltipIfNeeded.mockReturnValue(slowMode);
    vi.mocked(ReplyMarkupLayout.Button).mockClear();
    wrapKeyboardButton({button: replyButton({_: 'buttonTypeDefault'}, 'Hello'), chat: chat as any, replyMarkup, onClick: close});
    const {onClick} = vi.mocked(ReplyMarkupLayout.Button).mock.calls[0][0];
    onClick(new MouseEvent('click'));
    onClick(new MouseEvent('click'));
    slowMode.resolve(false);

    await pause(0);
    expect(mocks.sendText).toHaveBeenCalledOnce();
  });

  test('a phone request shares the contact in the topic, answering the keyboard\'s message', () => {
    const chat = makeChat(42);
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeRequestPhone'}),
      chat: chat as any,
      replyMarkup
    })!.onClick!(new MouseEvent('click'));

    expect(chat.appImManager.requestPhone).toHaveBeenCalledWith({peerId: chat.peerId, threadId: 42, replyToMsgId: 77});
  });
});

describe('a plain reply keyboard button in a chat that charges for messages', () => {
  beforeEach(() => vi.clearAllMocks());

  const press = async(answer: unknown, ephemeralSnapshot?: object) => {
    const chat: any = makeChat(42, (6 as ChatId).toPeerId(true));
    chat.starsAmount = 50;
    chat.input.getEphemeralSendingSnapshot = () => ephemeralSnapshot;
    chat.input.prepareStarsForText = vi.fn(async() => answer);
    const sent = getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, 'Hello'),
      chat,
      replyMarkup: {_: 'replyKeyboardMarkup', pFlags: {}, rows: [], mid: 77}
    })!.onClick!(new MouseEvent('click'));
    // * the topic gone to while the price is asked about is not the button's
    chat.threadId = 43;
    return {prepareStarsForText: chat.input.prepareStarsForText, sent: await sent};
  };

  test('sends its text with the price agreed to', async() => {
    const payment = {starsAmount: 50, canUndo: false};
    await press(payment);
    expect(mocks.sendText).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({text: 'Hello', threadId: 42, confirmedPaymentResult: payment}));
  });

  test('sends nothing when the price is declined, and says so for the keyboard to stay', async() => {
    expect((await press(mocks.PAYMENT_REJECTED)).sent).toBe(false);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('tells an ephemeral answer, which costs nothing, from one to pay for', async() => {
    expect((await press(undefined, {ephemeral: true})).prepareStarsForText).toHaveBeenCalledWith('Hello', true, (6 as ChatId).toPeerId(true));
    expect((await press(undefined)).prepareStarsForText).toHaveBeenCalledWith('Hello', false, (6 as ChatId).toPeerId(true));
  });
});

function mountCallbackButton(button: KeyboardInlineButton, messageMid: number, bubbleMid = messageMid, messagePeerId?: PeerId, pFlags = {}) {
  const chat = makeChat();
  const peerId = messagePeerId ?? chat.peerId;
  const message = {_: 'message', mid: messageMid, peerId, pFlags} as any;
  const handler = getKeyboardButtonHandler({button, chat: chat as any, message})!;
  const buttonEl = document.createElement('button');
  makeMessageBubble(peerId, bubbleMid).append(buttonEl);
  handler.refCallbacks.forEach((callback) => callback(buttonEl));
  return {chat, buttonEl, press: () => handler.onClick!(new MouseEvent('click'))};
}

describe('a callback button under a message sent through an inline bot', () => {
  beforeEach(() => vi.clearAllMocks());

  const DATA = new Uint8Array([1]);
  const button: KeyboardInlineButton = {
    _: 'keyboardInlineButton',
    text: 'Vote',
    type: {_: 'inlineButtonTypeCallback', pFlags: {}, data: DATA}
  };

  function pressIn(messageMid: number, bubbleMid: number) {
    const {chat, press} = mountCallbackButton(button, messageMid, bubbleMid);
    press();
    return chat;
  }

  test('once sent, answers for the sent message', () => {
    const chat = pressIn(1234.0001, 1235);
    expect(mocks.callbackButtonClick).toHaveBeenCalledWith(chat.peerId, 1235, DATA);
  });

  test('while it is being sent, answers for none', () => {
    pressIn(1234.0001, 1234.0001);
    expect(mocks.callbackButtonClick).not.toHaveBeenCalled();
  });

  test('under a scheduled message says it works once published: its id is another message\'s in the chat', () => {
    mountCallbackButton(button, 77, 77, undefined, {is_scheduled: true}).press();
    expect(mocks.callbackButtonClick).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ScheduledMessages.BotActionUnavailable'});
  });

  test('a button under a scheduled message that asks nobody works', () => {
    const copy: KeyboardInlineButton = {_: 'keyboardInlineButton', text: 'Tap', type: {_: 'inlineButtonTypeCopy', copy_text: 'code'}};
    mountCallbackButton(copy, 77, 77, undefined, {is_scheduled: true}).press();
    expect(mocks.copyTextToClipboard).toHaveBeenCalledWith('code');
  });

  test('under a message that came from the server, answers for it', () => {
    const chat = pressIn(77, 77);
    expect(mocks.callbackButtonClick).toHaveBeenCalledWith(chat.peerId, 77, DATA);
  });
});

describe('a callback button pressed again before its bot answers', () => {
  beforeEach(() => vi.clearAllMocks());

  const button: KeyboardInlineButton = {
    _: 'keyboardInlineButton',
    text: 'Buy',
    type: {_: 'inlineButtonTypeCallback', pFlags: {}, data: new Uint8Array([2])}
  };

  test.each([
    ['answers', (answer: ReturnType<typeof deferredPromise<any>>) => answer.resolve(mocks.callbackAnswer)],
    ['refuses', (answer: ReturnType<typeof deferredPromise<any>>) => answer.reject({type: 'BOT_RESPONSE_TIMEOUT'})]
  ])('asks once until the bot %s', async(_, settle) => {
    const answer = deferredPromise<any>();
    mocks.callbackButtonClick.mockReturnValueOnce(answer);
    const {press, buttonEl} = mountCallbackButton(button, 77);

    press();
    press();
    expect(mocks.callbackButtonClick).toHaveBeenCalledTimes(1);
    expect(buttonEl.getAttribute('aria-busy')).toBe('true');
    expect(buttonEl.querySelectorAll('.keyboard-button-preloader')).toHaveLength(1);
    expect(buttonEl.classList.contains('is-disabled')).toBe(false);

    settle(answer);
    await pause(0);
    expect(buttonEl.getAttribute('aria-busy')).toBe('false');
    expect(buttonEl.querySelector('.keyboard-button-preloader')).toBeNull();
    press();
    expect(mocks.callbackButtonClick).toHaveBeenCalledTimes(2);
  });
});
