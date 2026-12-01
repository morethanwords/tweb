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
  // * the bot's answer with nothing to show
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
    getPeerMigratedTo: vi.fn(async(_peerId: PeerId): Promise<PeerId> => undefined)
  };
});

vi.mock('@environment/webpSupport', () => ({default: false}));
vi.mock('@components/popups/pickUser', () => ({showPickUser3Popup: vi.fn()}));
vi.mock('@components/popups/requestPeer', () => ({default: vi.fn()}));
vi.mock('@components/popups/createBot', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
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
let getRichPageButtonHandler: typeof import('@components/wrappers/keyboardButton')['getRichPageButtonHandler'];

beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  // what the wrapper's imports load on their own (language data, emoji) is not this test's business
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({getKeyboardButtonHandler, getRichPageButtonHandler} = await import('@components/wrappers/keyboardButton'));
});

function makeChat(threadId?: number, peerId = (5 as UserId).toPeerId(false)) {
  return {
    peerId,
    threadId,
    input: {openPollCreation: vi.fn(), getEphemeralSendingSnapshot: (): undefined => undefined},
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

    handler.onClick(new MouseEvent('click'));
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
    }).onClick(new MouseEvent('click'));
    expect(chat.input.openPollCreation).toHaveBeenCalledWith({quiz: true});

    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeRequestPoll'}),
      chat: chat as any
    }).onClick(new MouseEvent('click'));
    expect(chat.input.openPollCreation).toHaveBeenLastCalledWith({quiz: undefined});
  });

  test('a profile button opens the user\'s profile', async() => {
    const button: KeyboardInlineButton = {
      _: 'keyboardInlineButton',
      text: 'Durov',
      type: {_: 'inlineButtonTypeUserProfile', user_id: 1}
    };
    getKeyboardButtonHandler({button, chat: makeChat() as any}).onClick(new MouseEvent('click'));
    await vi.waitFor(() => expect(mocks.toggleSidebar).toHaveBeenCalledWith(true));
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: (1 as UserId).toPeerId(false)});
  });

  test('a page read on its own copies, but cannot answer a callback', () => {
    const copy: PageButton = {_: 'pageButton', text: {_: 'textPlain', text: 'Copy'}, type: {_: 'inlineButtonTypeCopy', copy_text: 'code'}};
    const copyHandler = getRichPageButtonHandler({button: copy, label: 'Copy'});
    expect(copyHandler.unavailable).toBeUndefined();
    expect(copyHandler.icon).toBe('copy');
    copyHandler.onClick(new MouseEvent('click'));
    expect(mocks.copyTextToClipboard).toHaveBeenCalledWith('code');

    const callback: PageButton = {
      _: 'pageButton',
      text: {_: 'textPlain', text: 'Press'},
      type: {_: 'inlineButtonTypeCallback', pFlags: {}, data: new Uint8Array([1])}
    };
    const callbackHandler = getRichPageButtonHandler({button: callback, label: 'Press'});
    expect(callbackHandler.unavailable).toBe(true);
    expect(callbackHandler.onClick).toBeUndefined();
  });
});

// * a search of a hashtag in every chat shows messages of many chats in one: a button under one of them acts on the chat
// * the message is in, not on the chat the search was opened from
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

// * a basic group's messages from before it became a supergroup stay in the supergroup's history with the group's peer:
// * an inline switch into the same chat under one of them starts the query in the supergroup, the chat that opens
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

    getKeyboardButtonHandler({button, chat: chat as any, message}).onClick(new MouseEvent('click'));

    await vi.waitFor(() => expect(mocks.switchInlineQuery).toHaveBeenCalled());
    expect(setInnerPeer).toHaveBeenCalledWith({peerId: supergroupPeerId, threadId: undefined});
    expect(mocks.switchInlineQuery).toHaveBeenCalledWith(supergroupPeerId, undefined, botPeerId, 'cats');
  });
});

describe('a reply keyboard shown in a topic answers in that topic', () => {
  beforeEach(() => vi.clearAllMocks());

  const replyMarkup: ReplyMarkup.replyKeyboardMarkup = {_: 'replyKeyboardMarkup', pFlags: {}, rows: [], mid: 77};

  test('a plain button sends its text to the topic, not to the chat', () => {
    const chat = makeChat(42);
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, 'Hello'),
      chat: chat as any,
      replyMarkup
    }).onClick(new MouseEvent('click'));

    expect(mocks.sendText).toHaveBeenCalledWith({
      peerId: chat.peerId,
      threadId: 42,
      text: 'Hello',
      noMarkdown: true
    });
  });

  test('in a group a plain button answers the keyboard\'s message, for a bot that hears only what is meant for it', () => {
    const chat = makeChat(42, (6 as ChatId).toPeerId(true));
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeDefault'}, 'Hello'),
      chat: chat as any,
      replyMarkup
    }).onClick(new MouseEvent('click'));

    expect(mocks.sendText).toHaveBeenCalledWith({
      peerId: chat.peerId,
      threadId: 42,
      replyToMsgId: 77,
      text: 'Hello',
      noMarkdown: true
    });
  });

  test('a phone request shares the contact in the topic, answering the keyboard\'s message', () => {
    const chat = makeChat(42);
    getKeyboardButtonHandler({
      button: replyButton({_: 'buttonTypeRequestPhone'}),
      chat: chat as any,
      replyMarkup
    }).onClick(new MouseEvent('click'));

    expect(chat.appImManager.requestPhone).toHaveBeenCalledWith({peerId: chat.peerId, threadId: 42, replyToMsgId: 77});
  });
});

// * a message sent through an inline bot keeps its bubble when the server confirms it: only the bubble's mid changes,
// * and a button under it answers for the sent message - never for the one before it, which its temporary id would reach
/** a callback button under a message of `messageMid` (of the chat's, or `messagePeerId`), drawn in a bubble of `bubbleMid` */
function mountCallbackButton(button: KeyboardInlineButton, messageMid: number, bubbleMid = messageMid, messagePeerId?: PeerId) {
  const chat = makeChat();
  const peerId = messagePeerId ?? chat.peerId;
  const message = {_: 'message', mid: messageMid, peerId, pFlags: {}} as any;
  const handler = getKeyboardButtonHandler({button, chat: chat as any, message});
  const buttonEl = document.createElement('button');
  makeMessageBubble(peerId, bubbleMid).append(buttonEl);
  handler.refCallbacks.forEach((callback) => callback(buttonEl));
  return {chat, press: () => handler.onClick(new MouseEvent('click'))};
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

  test('under a message that came from the server, answers for it', () => {
    const chat = pressIn(77, 77);
    expect(mocks.callbackButtonClick).toHaveBeenCalledWith(chat.peerId, 77, DATA);
  });
});

// * a callback button asks its bot one question at a time: a press before the bot has answered the last one sends
// * nothing (tdesktop's SendBotCallbackData keeps the button's request and drops presses meanwhile); an answer or a
// * refusal frees it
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
    const {press} = mountCallbackButton(button, 77);

    press();
    press();
    expect(mocks.callbackButtonClick).toHaveBeenCalledTimes(1);

    settle(answer);
    await pause(0);
    press();
    expect(mocks.callbackButtonClick).toHaveBeenCalledTimes(2);
  });
});
