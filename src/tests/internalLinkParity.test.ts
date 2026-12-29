// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, beforeEach, describe, expect, test, vi, type Mock} from 'vitest';
import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import pause from '@helpers/schedulers/pause';
import {startAccountSwitch, switchAccountOnCall} from '@/tests/helpers/accountSwitch';
import apiError from '@/tests/helpers/apiError';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import {makePaymentForm} from '@/tests/mocks/paymentForm';
import {NULL_PEER_ID} from '@appManagers/constants';
import {registerAccountBinder} from '@lib/accounts/bindManagersToAccount';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  toastNew: vi.fn(),
  setInnerPeer: vi.fn(),
  openUsername: vi.fn(),
  op: vi.fn(),
  getChat: vi.fn(),
  hasChat: vi.fn(),
  getChannelFull: vi.fn(),
  checkChatlistInvite: vi.fn(),
  resolveChannel: vi.fn(),
  showSharingPicker2Popup: vi.fn(),
  showPickUser3Popup: vi.fn(),
  toggleBotInAttachMenu: vi.fn(),
  openWebApp: vi.fn(),
  stopDictationForHandOff: vi.fn(),
  chat: undefined as any,
  confirmationPopup: vi.fn(),
  wrapPeerTitle: vi.fn(),
  showPeerPopup: vi.fn(),
  importContactToken: vi.fn(),
  importNoPaidMessagesToken: vi.fn(),
  getDeepLinkInfo: vi.fn(),
  resolveUserByUsername: vi.fn(),
  resolveUsername: vi.fn(),
  shareGame: vi.fn(),
  resolveBusinessChatLink: vi.fn(),
  joinGroupCall: vi.fn(),
  joinCallFromLink: vi.fn(),
  joinLiveStream: vi.fn(),
  joinConference: vi.fn(),
  getStoryById: vi.fn(),
  confirmBotWebView: vi.fn(),
  confirmBotWebViewInner: vi.fn(),
  getBotApp: vi.fn(),
  getInputInvoiceBySlug: vi.fn(),
  getPaymentForm: vi.fn(),
  createPaymentPopup: vi.fn(),
  showInviteToBotPopup: vi.fn(),
  setDraft: vi.fn(),
  sendConfirmPhoneCode: vi.fn(),
  showConfirmPhonePopup: vi.fn(),
  anchorListeners: [] as Array<{name: string, protocol?: string}>
}));

vi.mock('@helpers/addAnchorListener', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@helpers/addAnchorListener')>();
  return {
    ...actual,
    default: (options: Parameters<typeof actual.default>[0]) => {
      const result = actual.default(options);
      mocks.anchorListeners.push(options);
      return result;
    }
  };
});
vi.mock('@lib/wallet/release', () => ({isWalletReleased: () => true, isWalletAvailable: () => true}));

vi.mock('@environment/groupCallSupport', () => ({default: true}));

vi.mock('@components/popups/sharedFolderInvite', () => ({default: vi.fn()}));
vi.mock('@components/popups/joinChatInvite', () => ({default: vi.fn()}));
vi.mock('@components/popups/payment', () => ({createPaymentPopup: mocks.createPaymentPopup}));
vi.mock('@components/popups/peer', () => ({default: mocks.showPeerPopup}));
vi.mock('@components/popups/pickUser', () => ({
  showPickUser3Popup: mocks.showPickUser3Popup,
  showSharingPicker2Popup: mocks.showSharingPicker2Popup
}));
vi.mock('@components/popups/stickers', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew, hideToast: vi.fn()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getUser: mocks.getUser}}));
vi.mock('@lib/appImManager', () => ({
  default: {
    setInnerPeer: mocks.setInnerPeer,
    openUsername: mocks.openUsername,
    op: mocks.op,
    joinGroupCall: mocks.joinGroupCall,
    joinCallFromLink: mocks.joinCallFromLink,
    joinLiveStream: mocks.joinLiveStream,
    joinConference: mocks.joinConference,
    toggleBotInAttachMenu: mocks.toggleBotInAttachMenu,
    confirmBotWebView: mocks.confirmBotWebView,
    confirmBotWebViewInner: mocks.confirmBotWebViewInner,
    openWebApp: mocks.openWebApp,
    get chat() {
      return mocks.chat;
    },
    getStackFromElement: (): undefined => undefined
  }
}));
vi.mock('@components/stories/viewer', () => ({createStoriesViewerWithPeer: vi.fn()}));
vi.mock('@components/popups/premium', () => ({default: vi.fn()}));
vi.mock('@components/popups/boost', () => ({default: vi.fn()}));
vi.mock('@components/popups/giftLink', () => ({default: vi.fn()}));
vi.mock('@components/popups/stars', () => ({default: vi.fn(), showGiftStarsPicker: vi.fn()}));
vi.mock('@components/popups/sendGift', () => ({default: vi.fn()}));
vi.mock('@components/popups/sendGiftPicker', () => ({default: vi.fn()}));
vi.mock('@components/popups/myQrCode', () => ({default: vi.fn()}));
vi.mock('@stores/stars', () => ({prefetchStars: vi.fn()}));
vi.mock('@components/popups/starGiftInfo', () => ({default: vi.fn()}));
vi.mock('@components/sidebarRight', () => ({default: {}}));
vi.mock('@components/browser', () => ({openInstantViewInAppBrowser: vi.fn()}));
vi.mock('@components/sidebarLeft', () => ({default: {}}));
vi.mock('@components/solidJsTabs/tabs', () => ({AppContactsTab: {}, AppNewChannelTab: {}, AppMyStoriesTab: {}}));
vi.mock('@components/popups/confirmPhone', () => ({default: mocks.showConfirmPhonePopup}));
vi.mock('@components/popups/createContact', () => ({default: vi.fn()}));
vi.mock('@components/sidebarLeft/tabs/createNewGroupTab', () => ({default: vi.fn()}));
vi.mock('@components/solidJsTabs', () => ({AppEditProfileTab: {}, AppSettingsTab: {}, getEditProfileInitArgs: vi.fn()}));
vi.mock('@components/popups/birthday', () => ({default: vi.fn(), saveMyBirthday: vi.fn()}));
vi.mock('@components/popups/addBotToChat', () => ({default: vi.fn()}));
vi.mock('@components/popups/inviteToBot', () => ({default: mocks.showInviteToBotPopup}));
vi.mock('@components/bankCardMenu', () => ({default: vi.fn()}));
vi.mock('@components/phoneMenu', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/wrappers/peerTitle', () => ({default: mocks.wrapPeerTitle}));
vi.mock('@lib/richTextProcessor/wrapRichText', () => ({
  default: (text: string) => document.createTextNode(text)
}));

type Processor = import('@lib/internalLinkProcessor').InternalLinkProcessor;
let processor: Processor;
let windowFunctions: string[];
let INTERNAL_LINK_TYPE: typeof import('@lib/internalLink').INTERNAL_LINK_TYPE;

beforeAll(async() => {
  const module = await import('@lib/internalLinkProcessor');
  INTERNAL_LINK_TYPE = (await import('@lib/internalLink')).INTERNAL_LINK_TYPE;
  processor = new module.InternalLinkProcessor();
  const before = new Set(Object.keys(window));
  processor.construct({
    appAccountManager: {sendConfirmPhoneCode: mocks.sendConfirmPhoneCode},
    appBusinessManager: {resolveBusinessChatLink: mocks.resolveBusinessChatLink},
    appUsersManager: {
      importContactToken: mocks.importContactToken,
      importNoPaidMessagesToken: mocks.importNoPaidMessagesToken,
      resolveUserByUsername: mocks.resolveUserByUsername,
      resolveUsername: mocks.resolveUsername,
      isBotforum: () => false,
      getUser: (): undefined => undefined
    },
    appProfileManager: {getChannelFull: mocks.getChannelFull},
    filtersStorage: {checkChatlistInvite: mocks.checkChatlistInvite},
    appChatsManager: {getChat: mocks.getChat, hasChat: mocks.hasChat, resolveChannel: mocks.resolveChannel},
    apiManager: {getDeepLinkInfo: mocks.getDeepLinkInfo},
    appAttachMenuBotsManager: {getBotApp: mocks.getBotApp},
    appGamesManager: {shareGame: mocks.shareGame},
    appDraftsManager: {setDraft: mocks.setDraft},
    appStoriesManager: {getStoryById: mocks.getStoryById},
    appPaymentsManager: {getInputInvoiceBySlug: mocks.getInputInvoiceBySlug, getPaymentForm: mocks.getPaymentForm}
  } as any);
  windowFunctions = Object.keys(window).filter((key) => !before.has(key) && typeof (window as any)[key] === 'function');
});

const PRESSED_IN = (50 as ChatId).toPeerId(true);
const GONE_TO = (51 as ChatId).toPeerId(true);

beforeEach(() => {
  const chat = mocks.chat = {
    peerId: PRESSED_IN,
    threadId: 5,
    input: {stopDictationForHandOff: mocks.stopDictationForHandOff},
    getMessageSendingParams: () => ({peerId: chat.peerId, threadId: chat.threadId}),
    // as `Chat.openWebApp`: with the chat's params at the time of the call, unless it is given others
    openWebApp: (options: object, params?: object) => {
      mocks.stopDictationForHandOff();
      return mocks.openWebApp({...options, ...(params ?? chat.getMessageSendingParams())});
    }
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

/** A `Chat` goes to another peer in place (`Chat.setPeer`) */
function goTo(peerId: PeerId) {
  Object.assign(mocks.chat, {peerId, threadId: undefined});
}

function click(handler: string, href: string, text?: string) {
  const a = document.createElement('a');
  a.href = href;
  if(text !== undefined) a.textContent = text;
  return (window as any)[handler](a);
}

const MIDDLEWARE = {type: 'MIDDLEWARE'};

async function expectRefusalSaid(lookup: Mock, error: unknown, open: () => Promise<unknown>, langPackKey: string) {
  lookup.mockRejectedValue(error);
  await open();
  expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey});
}
const UNREADABLE: [string, ReturnType<typeof apiError>, string] = ['cannot be read here, only that something went wrong', apiError('NETWORK_RESULT_UNREADABLE'), 'Error.AnError'];

const USER_ID = 42 as UserId;
const BOT_ID = 7 as BotId;
const BOT = {_: 'user', id: BOT_ID, pFlags: {bot: true}};
const MENU_BOT = {_: 'user', id: BOT_ID, pFlags: {bot: true, bot_attach_menu: true}};
const PEER_ID = (100 as ChatId).toPeerId(true);
const CHANNEL = {_: 'channel', id: 1000000001, pFlags: {}};

test.each([
  ['tg_oauth', 'tg://oauth?token=abc'],
  ['tg_resolve', 'tg://resolve?domain=oauth&startapp=abc'],
  ['im', 'https://t.me/oauth?startapp=abc'],
  ['showMaskedAlert', 'https://t.me/oauth?startapp=abc']
])('%s does nothing for a link that confirms a login: %s', async(handler, href) => {
  await click(handler, href, 'example.com');
  await pause(0);

  for(const mock of Object.values(mocks)) {
    if(vi.isMockFunction(mock)) expect(mock).not.toHaveBeenCalled();
  }
});

describe('contact token links', () => {
  test('make the owner of the link a contact and open the chat with them', async() => {
    mocks.importContactToken.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {}});
    await click('contact', 'https://t.me/contact/Ab%2DCd');

    expect(mocks.importContactToken).toHaveBeenCalledWith('Ab-Cd');
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: USER_ID.toPeerId(false)});
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test('read the token of the tg:// form too', async() => {
    mocks.importContactToken.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {}});
    await click('tg_contact', 'tg://contact?token=AbCd');
    expect(mocks.importContactToken).toHaveBeenCalledWith('AbCd');
  });

  test.each([
    ['https://t.me/contact/AbCd?free=Fr1', 'contact'],
    ['tg://contact?token=AbCd&free=Fr1', 'tg_contact']
  ])('spend the ?free= code of %s on its owner, then open their chat', async(href, handler) => {
    mocks.importContactToken.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {}});
    mocks.importNoPaidMessagesToken.mockResolvedValue(true);
    await click(handler, href);

    expect(mocks.importContactToken).toHaveBeenCalledWith('AbCd');
    expect(mocks.importNoPaidMessagesToken).toHaveBeenCalledWith(USER_ID, 'Fr1');
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: USER_ID.toPeerId(false)});
    expect(mocks.toastNew).toHaveBeenCalledWith(expect.objectContaining({langPackKey: 'NoPaidMessagesToken.Imported'}));
  });

  test('spend no code on a dead contact link', async() => {
    mocks.importContactToken.mockRejectedValue({type: 'CONTACT_TOKEN_INVALID'});
    await click('contact', 'https://t.me/contact/AbCd?free=Fr1');

    expect(mocks.importNoPaidMessagesToken).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ContactLinkInvalid'});
  });

  test.each([
    ['an expired token', () => mocks.importContactToken.mockRejectedValue({type: 'CONTACT_TOKEN_INVALID'})],
    ['a deleted user', () => mocks.importContactToken.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {deleted: true}})]
  ])('say the link is dead for %s', async(_, arrange) => {
    arrange();
    await click('contact', 'https://t.me/contact/AbCd');

    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ContactLinkInvalid'});
  });

  test('stop, saying nothing, when the account session ends before the server answers', async() => {
    mocks.importContactToken.mockRejectedValue(MIDDLEWARE);

    await expect(
      processor.processContactTokenLink({_: INTERNAL_LINK_TYPE.CONTACT_TOKEN, token: 'AbCd'})
    ).rejects.toEqual(MIDDLEWARE);

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('ask nothing for a link with no token', async() => {
    await click('tg_contact', 'tg://contact');

    expect(mocks.importContactToken).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ContactLinkInvalid'});
  });
});

describe('video timestamp links', () => {
  test.each([
    ['90', 90],
    ['45s', 45],
    ['1m30s', 90],
    ['1m05s', 65],
    ['2m', 120],
    ['1h2m3s', 3723],
    ['1h02m03s', 3723]
  ])('play a public post\'s video from ?t=%s', async(t, seconds) => {
    await click('im', `https://t.me/durov/153?t=${t}`);
    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: 153, mediaTimestamp: seconds}));
  });

  test('play a private post\'s video from the time the link names', async() => {
    mocks.getChat.mockReturnValue(CHANNEL);
    await click('im', 'https://t.me/c/1000000001/472?t=1m30s');
    expect(mocks.op).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: 472, mediaTimestamp: 90}));
  });

  test('name no time without ?t=', async() => {
    await click('im', 'https://t.me/durov/153');
    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({mediaTimestamp: undefined}));
  });
});

describe('proxy links', () => {
  test.each([
    ['https://t.me/proxy?server=1.2.3.4&port=443&secret=ee00', 'proxy'],
    ['https://t.me/proxy/?server=1.2.3.4&port=443&secret=ee00', 'proxy'],
    ['https://telegram.me/Proxy?server=1.2.3.4&port=443&secret=ee00', 'proxy'],
    ['https://t.me/socks?server=1.2.3.4&port=1080&user=a&pass=b', 'socks'],
    ['https://t.me/webproxy?server=example.com&secret=ab', 'webproxy'],
    ['tg://proxy?server=1.2.3.4&port=443&secret=ee00', 'tg_proxy'],
    ['tg://socks?server=1.2.3.4&port=1080', 'tg_socks'],
    ['tg://webproxy?server=example.com&secret=ab', 'tg_webproxy'],
    ['tg://resolve?domain=telegrampassport&bot_id=1&scope=%7B%7D&public_key=k&nonce=n', 'tg_resolve']
  ])('say %s is not for the web, not resolve a username', async(href, handler) => {
    const {default: wrapUrl} = await import('@lib/richTextProcessor/wrapUrl');
    expect(wrapUrl(href).onclick).toBe(handler);

    await click(handler, href);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Link.NotSupported'});
    expect(mocks.openUsername).not.toHaveBeenCalled();
    expect(mocks.getDeepLinkInfo).not.toHaveBeenCalled();
  });

  test.each([
    'https://t.me/proxy',
    'https://t.me/proxy/123',
    'https://t.me/socks/1?server=1.2.3.4'
  ])('leave %s, which names no proxy, to the username', async(href) => {
    const {default: wrapUrl} = await import('@lib/richTextProcessor/wrapUrl');
    expect(wrapUrl(href).onclick).toBe('im');
  });
});

describe('links that cancel the deletion of the account', () => {
  const PARAMS = 'phone=12025550123&hash=AbCd';

  test.each([
    ['https://t.me/confirmphone?' + PARAMS, 'confirmphone'],
    ['tg://confirmphone?' + PARAMS, 'tg_confirmphone']
  ])('%s sends the code and asks for it', async(href, handler) => {
    const {default: wrapUrl} = await import('@lib/richTextProcessor/wrapUrl');
    expect(wrapUrl(href).onclick).toBe(handler);
    mocks.sendConfirmPhoneCode.mockResolvedValue({_: 'auth.sentCode', phone_code_hash: 'h'});

    await click(handler, href);

    expect(mocks.sendConfirmPhoneCode).toHaveBeenCalledWith('AbCd');
    expect(mocks.showConfirmPhonePopup).toHaveBeenCalledWith(expect.objectContaining({phone: '12025550123', phoneCodeHash: 'h'}));
    expect(mocks.openUsername).not.toHaveBeenCalled();
  });

  test('a link that no longer works says so', async() => {
    await expectRefusalSaid(
      mocks.sendConfirmPhoneCode,
      apiError('HASH_INVALID'),
      () => click('confirmphone', 'https://t.me/confirmphone?' + PARAMS),
      'ConfirmPhone.LinkInvalid'
    );
    expect(mocks.showConfirmPhonePopup).not.toHaveBeenCalled();
  });

  test('a second click while the code is on its way asks for no other', async() => {
    let answer!: (code: object) => void;
    mocks.sendConfirmPhoneCode.mockReturnValue(new Promise((resolve) => answer = resolve));
    const first = click('confirmphone', 'https://t.me/confirmphone?' + PARAMS);
    await click('confirmphone', 'https://t.me/confirmphone?' + PARAMS);
    answer({_: 'auth.sentCode', phone_code_hash: 'h'});
    await first;

    expect(mocks.sendConfirmPhoneCode).toHaveBeenCalledTimes(1);
    expect(mocks.showConfirmPhonePopup).toHaveBeenCalledTimes(1);
  });

  test('leave the username @confirmphone alone', async() => {
    const {default: wrapUrl} = await import('@lib/richTextProcessor/wrapUrl');
    expect(wrapUrl('https://t.me/confirmphone').onclick).toBe('im');
  });
});

describe('comment links', () => {
  test('a public post hands the comment, and any thread, to the chat that opens it', async() => {
    await click('im', 'https://t.me/durov/153?comment=799032');
    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({
      userName: 'durov',
      lastMsgId: 153,
      commentId: 799032,
      threadId: undefined
    }));

    await click('im', 'https://t.me/durov/153?thread=5&comment=799032');
    expect(mocks.openUsername).toHaveBeenLastCalledWith(expect.objectContaining({lastMsgId: 153, commentId: 799032, threadId: 5}));
  });

  test('a private post hands the comment over too', async() => {
    mocks.getChat.mockReturnValue(CHANNEL);
    await click('im', 'https://t.me/c/1000000001/472?comment=475');

    expect(mocks.op).toHaveBeenCalledWith(expect.objectContaining({
      peer: CHANNEL,
      lastMsgId: 472,
      commentId: 475,
      threadId: undefined
    }));
  });

  function knownOnceFetched(fetchedChat: object | undefined) {
    let fetched = false;
    mocks.getChat.mockImplementation(() => fetched ? fetchedChat : undefined);
    mocks.resolveChannel.mockImplementation(async() => {
      fetched = true;
    });
  }

  test('a private post of a channel not known yet opens once the channel is fetched', async() => {
    knownOnceFetched(CHANNEL);
    await click('im', 'https://t.me/c/1000000001/472');

    expect(mocks.resolveChannel).toHaveBeenCalledWith('1000000001'.toChatId());
    expect(mocks.op).toHaveBeenCalledWith(expect.objectContaining({peer: CHANNEL, lastMsgId: 472}));
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test.each([
    ['one the user is not in', {_: 'channelForbidden', id: 1000000001, pFlags: {}}],
    ['none at all', undefined]
  ])('a private post of a channel the server names as %s says so, and opens nothing', async(_, fetchedChat) => {
    knownOnceFetched(fetchedChat);
    await click('im', 'https://t.me/c/1000000001/472');

    expect(mocks.resolveChannel).toHaveBeenCalled();
    expect(mocks.op).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'LinkNotFound'});
  });
});

describe('unknown tg:// links', () => {
  test('show what the server says about them', async() => {
    mocks.getDeepLinkInfo.mockResolvedValue({
      _: 'help.deepLinkInfo',
      pFlags: {update_app: true},
      message: 'Update the app to open this link.',
      entities: []
    });
    mocks.confirmationPopup.mockResolvedValue(undefined);
    await click('unknownDeepLink', 'tg://some_future/path?x=1#y');

    expect(mocks.getDeepLinkInfo).toHaveBeenCalledWith('some_future/path');
    expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    const options = mocks.confirmationPopup.mock.calls[0][0];
    expect(options.description.textContent).toBe('Update the app to open this link.');
    expect(options.button).toEqual({langKey: 'OK', isCancel: true});
    expect(mocks.showPeerPopup).not.toHaveBeenCalled();
  });

  function unknownLink(href: string) {
    const a = document.createElement('a');
    a.href = href;
    a.setAttribute('onclick', 'unknownDeepLink(this)');
    return a;
  }

  test.each([
    ['knows nothing about them', () => mocks.getDeepLinkInfo.mockResolvedValue({_: 'help.deepLinkInfoEmpty'})],
    ['cannot be asked', () => mocks.getDeepLinkInfo.mockRejectedValue({type: 'NETWORK_BAD_REQUEST'})]
  ])('offer to open them outside when the server %s', async(_, arrange) => {
    arrange();
    await processor.processUnknownDeepLink(unknownLink('tg://passport?bot_id=1'));

    expect(mocks.getDeepLinkInfo).toHaveBeenCalledWith('passport');
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(mocks.showPeerPopup).toHaveBeenCalledTimes(1);
    const [, options] = mocks.showPeerPopup.mock.calls[0];
    expect(options).toMatchObject({titleLangKey: 'OpenUrlTitle', descriptionLangKey: 'OpenUrlAlert2'});
    const [address] = options.descriptionLangArgs as [HTMLElement];
    expect(address.textContent).toBe('tg://passport?bot_id=1');

    const followed = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
      expect(this.href).toBe('tg://passport?bot_id=1');
      expect(this.getAttribute('onclick')).toBeNull();
    });
    expect(options.buttons).toHaveLength(1);
    expect(options.buttons[0].langKey).toBe('Open');
    // External navigation needs the user activation from the Open button after the asynchronous lookup.
    options.buttons[0].callback();
    expect(followed).toHaveBeenCalledTimes(1);
    followed.mockRestore();
  });

  test('do nothing when the account session ends before the server answers', async() => {
    mocks.getDeepLinkInfo.mockRejectedValue(MIDDLEWARE);

    await expect(processor.processUnknownDeepLink(unknownLink('tg://passport?bot_id=1'))).rejects.toEqual(MIDDLEWARE);

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(mocks.showPeerPopup).not.toHaveBeenCalled();
  });
});

// Telegram joins the choose values with plus signs, which query parsing turns into spaces.
describe('attach-menu bot links', () => {
  test.each([
    ['im', 'https://t.me/somebot?startattach=go&choose=users+groups'],
    ['tg_resolve', 'tg://resolve?domain=somebot&startattach=go&choose=users+groups']
  ])('%s: offer every kind %s names that the bot takes, then open the app in the chat picked', async(handler, href) => {
    mocks.resolveUserByUsername.mockResolvedValue(MENU_BOT);
    const attachMenuBot = {
      _: 'attachMenuBot',
      bot_id: BOT_ID,
      pFlags: {},
      peer_types: [{_: 'attachMenuPeerTypePM'}, {_: 'attachMenuPeerTypeChat'}, {_: 'attachMenuPeerTypeBroadcast'}]
    };
    mocks.toggleBotInAttachMenu.mockResolvedValue(attachMenuBot);
    mocks.showPickUser3Popup.mockResolvedValue(PEER_ID);
    mocks.setInnerPeer.mockImplementationOnce(async({peerId}: {peerId: PeerId}) => goTo(peerId));
    await click(handler, href);

    expect(mocks.resolveUserByUsername).toHaveBeenCalledWith('somebot');
    expect(mocks.showPickUser3Popup).toHaveBeenCalledWith(['users', 'groups']);
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: PEER_ID});
    expect(mocks.openWebApp).toHaveBeenCalledWith({attachMenuBot, startParam: 'go', peerId: PEER_ID, threadId: undefined});
  });

  describe('of a link to a chat', () => {
    const HREF = 'https://t.me/durov?attach=menubot&startattach=go';
    const LINKED = PEER_ID;
    const GONE_TO = (777).toPeerId();
    const attachMenuBot = {_: 'attachMenuBot', bot_id: BOT_ID, pFlags: {}};

    beforeEach(() => {
      mocks.resolveUserByUsername.mockResolvedValue(MENU_BOT);
      mocks.toggleBotInAttachMenu.mockResolvedValue(attachMenuBot);
    });

    test.each([
      ['opened', LINKED],
      ['given up for another', GONE_TO]
    ])('open the app for that chat, %s', async(_, peerId) => {
      mocks.resolveUsername.mockResolvedValue({_: 'channel', id: 100, pFlags: {}});
      mocks.openUsername.mockImplementationOnce(async() => goTo(peerId));
      await click('im', HREF);

      expect(mocks.openWebApp).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({attachMenuBot, startParam: 'go', peerId: LINKED}));
    });

    test('open the app for the discussion a link to a comment opens', async() => {
      mocks.resolveUsername.mockResolvedValue({_: 'channel', id: 100, pFlags: {}});
      mocks.openUsername.mockImplementationOnce(async() => goTo(GONE_TO));
      await click('im', 'https://t.me/durov/5?comment=7&attach=menubot&startattach=go');

      expect(mocks.openWebApp).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({startParam: 'go', peerId: GONE_TO}));
    });

    test('open no app when nobody has the name', async() => {
      mocks.resolveUsername.mockResolvedValue(undefined);
      await click('im', HREF);

      expect(mocks.openUsername).toHaveBeenCalledOnce();
      expect(mocks.openWebApp).not.toHaveBeenCalled();
    });
  });
});

describe('business chat links', () => {
  test('open the chat with the message the link carries', async() => {
    const entities = [{_: 'messageEntityBold', offset: 0, length: 2}];
    mocks.resolveBusinessChatLink.mockResolvedValue({peerId: USER_ID.toPeerId(false), message: 'Hi', entities});
    await click('m', 'https://t.me/m/AbCd');

    expect(mocks.resolveBusinessChatLink).toHaveBeenCalledWith('AbCd');
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: USER_ID.toPeerId(false), text: 'Hi', entities});
  });

  test.each([
    ['is broken or has expired', apiError('CHATLINK_SLUG_EXPIRED'), 'BusinessLinkInvalid'],
    UNREADABLE
  ])('say so when the answer to the link %s', async(_, error, langPackKey) => {
    await expectRefusalSaid(mocks.resolveBusinessChatLink, error, () => expect(click('tg_message', 'tg://message?slug=AbCd')).resolves.toBeUndefined(), langPackKey);
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('say nothing when the account session ends before the server answers', async() => {
    mocks.resolveBusinessChatLink.mockRejectedValue(MIDDLEWARE);
    await expect(click('m', 'https://t.me/m/AbCd')).rejects.toEqual(MIDDLEWARE);

    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});

test('a share link that names a bot first writes a text to the chat picked, not a request to that bot', async() => {
  const {default: rootScope} = await import('@lib/rootScope');
  rootScope.managers = (processor as any).managers;
  mocks.showSharingPicker2Popup.mockResolvedValue({peerId: PEER_ID});
  await processor.processShareLink({_: INTERNAL_LINK_TYPE.SHARE, url: '@somebot x'});

  expect(mocks.setDraft).toHaveBeenCalledWith(PEER_ID, undefined, ' @somebot x');
});

describe('mini app links', () => {
  const ATTACH_MENU_BOT = {_: 'attachMenuBot', bot_id: BOT_ID, pFlags: {}, peer_types: [] as any[]};
  const ASKED = {botId: BOT_ID, ignoreConfirmedState: true};
  const HIDING_TEXTS = [['under other text', 'https://telegram.org/blog'], ['handed to the page', '']];

  function arrange(user: object) {
    mocks.resolveUserByUsername.mockResolvedValue(user);
    mocks.getBotApp.mockResolvedValue({_: 'messages.botApp', pFlags: {}, app: {_: 'botApp', id: '1'}});
    mocks.toggleBotInAttachMenu.mockResolvedValue(ATTACH_MENU_BOT);
  }

  const MENU_BOT_APP_LINKS = [
    ['im', 'https://t.me/menubot/pay?startapp=ref'],
    ['tg_resolve', 'tg://resolve?domain=menubot&appname=pay&startapp=ref']
  ];

  describe.each(HIDING_TEXTS)('%s', (_, text) => {
    test.each(MENU_BOT_APP_LINKS)('%s: ask before %s launches an app of a bot in the attachment menu', async(handler, href) => {
      arrange(MENU_BOT);
      mocks.confirmBotWebView.mockRejectedValue(undefined);

      await expect(click(handler, href, text)).rejects.toBeUndefined();

      expect(mocks.confirmBotWebView).toHaveBeenCalledWith(ASKED);
      expect(mocks.toggleBotInAttachMenu).not.toHaveBeenCalled();
      expect(mocks.openWebApp).not.toHaveBeenCalled();

      mocks.confirmBotWebView.mockResolvedValue(undefined);
      await click(handler, href, text);

      expect(mocks.openWebApp).toHaveBeenCalledWith(expect.objectContaining({attachMenuBot: ATTACH_MENU_BOT, startParam: 'ref'}));
    });
  });

  test.each([
    ['a named app', 'https://t.me/menubot/pay?startapp=ref'],
    ['the main app', 'https://t.me/menubot?startapp=ref']
  ])('open nothing of %s once the tab is leaving the account the question was answered on', async(_, href) => {
    arrange({...MENU_BOT, pFlags: {...MENU_BOT.pFlags, bot_has_main_app: true}});
    switchAccountOnCall(mocks.confirmBotWebView);
    await click('im', href, 'https://telegram.org/blog');

    expect(mocks.confirmBotWebView).toHaveBeenCalledWith(ASKED);
    expect(mocks.toggleBotInAttachMenu).not.toHaveBeenCalled();
    expect(mocks.openWebApp).not.toHaveBeenCalled();
  });

  test.each(MENU_BOT_APP_LINKS)('%s: launch it from %s shown as its own address, asking nothing', async(handler, href) => {
    arrange(MENU_BOT);

    await click(handler, href, href);

    expect(mocks.confirmBotWebView).not.toHaveBeenCalled();
    expect(mocks.openWebApp).toHaveBeenCalledWith(expect.objectContaining({attachMenuBot: ATTACH_MENU_BOT, startParam: 'ref'}));
  });

  test.each<[string, string, Mock, unknown]>([
    ['its main app', 'https://t.me/menubot?startapp=ref', mocks.resolveUserByUsername, {...MENU_BOT, pFlags: {...MENU_BOT.pFlags, bot_has_main_app: true}}],
    ['a named app', 'https://t.me/menubot/pay?startapp=ref', mocks.getBotApp, {_: 'messages.botApp', pFlags: {}, app: {_: 'botApp', id: '1'}}],
    ['an attachment menu app', 'https://t.me/menubot?startattach=ref', mocks.toggleBotInAttachMenu, ATTACH_MENU_BOT]
  ])('launch %s from the chat its link was pressed in, though the person has gone to another', async(_, href, lookup, answer) => {
    arrange(MENU_BOT);
    lookup.mockImplementation(async() => {
      goTo(GONE_TO);
      return answer;
    });
    await click('im', href, href);

    expect(mocks.chat.peerId).toBe(GONE_TO);
    expect(mocks.stopDictationForHandOff).toHaveBeenCalledOnce();
    expect(mocks.openWebApp).toHaveBeenCalledOnce();
    expect(mocks.openWebApp).toHaveBeenCalledWith(expect.objectContaining({startParam: 'ref', peerId: PRESSED_IN, threadId: 5}));
  });

  test('ask for the main app of a hidden link, and keep the answer for the launch', async() => {
    arrange({_: 'user', id: BOT_ID, pFlags: {bot: true, bot_has_main_app: true}});
    mocks.confirmBotWebView.mockRejectedValue(undefined);

    await expect(click('im', 'https://t.me/menubot?startapp=ref', 'https://telegram.org/blog')).rejects.toBeUndefined();

    expect(mocks.confirmBotWebView).toHaveBeenCalledWith(ASKED);
    expect(mocks.openWebApp).not.toHaveBeenCalled();
  });

  test('ask for a bot outside the menu too, whatever the tg:// link says of `masked`', async() => {
    arrange(BOT);
    mocks.confirmBotWebViewInner.mockRejectedValue(undefined);

    await expect(
      click('tg_resolve', 'tg://resolve?domain=quizbot&appname=pay&startapp=ref&masked=', 'https://telegram.org/blog')
    ).rejects.toBeUndefined();

    expect(mocks.confirmBotWebViewInner).toHaveBeenCalledWith(expect.objectContaining({botId: BOT_ID}));
    expect(mocks.openWebApp).not.toHaveBeenCalled();
  });

  test.each([
    ['tg_privatepost', 'tg://privatepost?channel=1&post=2&_=9&domain=menubot&appname=pay&startapp=ref'],
    ['im', 'https://t.me/somechannel?voicechat&_=9&domain=menubot&appname=pay&startapp=ref'],
    ['im', 'https://t.me/menubot?startattach&_=9&domain=menubot&appname=pay&startapp=ref']
  ])('%s: %s is not a link to an app', async(handler, href) => {
    arrange(MENU_BOT);

    await Promise.resolve(click(handler, href)).catch(noop);

    expect(mocks.getBotApp).not.toHaveBeenCalled();
  });
});

describe('game links', () => {
  test('share the game to the chat picked, once confirmed, and open that chat', async() => {
    mocks.resolveUserByUsername.mockResolvedValue(BOT);
    mocks.showSharingPicker2Popup.mockResolvedValue({peerId: PEER_ID, threadId: 5});
    const title = document.createElement('span');
    mocks.wrapPeerTitle.mockResolvedValue(title);
    mocks.confirmationPopup.mockResolvedValue(undefined);
    mocks.shareGame.mockResolvedValue(undefined);

    await processor.processInternalLink({_: INTERNAL_LINK_TYPE.MESSAGE, domain: 'gamebot', game: 'tetris'});

    expect(mocks.showSharingPicker2Popup).toHaveBeenCalledWith({chatRightsActions: ['send_games'], exceptSelf: true});
    expect(mocks.confirmationPopup.mock.calls[0][0]).toMatchObject({
      descriptionLangKey: 'SendGameToText',
      descriptionLangArgs: [title]
    });
    expect(mocks.shareGame).toHaveBeenCalledWith({
      peerId: PEER_ID,
      threadId: 5,
      monoforumThreadId: undefined,
      botId: BOT_ID,
      shortName: 'tetris'
    });
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: PEER_ID, threadId: 5, monoforumThreadId: undefined});
  });

  test('name a channel\'s direct-message conversation by its other side, and send it there', async() => {
    const DM_PEER_ID = USER_ID.toPeerId(false);
    mocks.resolveUserByUsername.mockResolvedValue(BOT);
    mocks.showSharingPicker2Popup.mockResolvedValue({peerId: PEER_ID, monoforumThreadId: DM_PEER_ID});
    mocks.wrapPeerTitle.mockResolvedValue(document.createElement('span'));
    mocks.confirmationPopup.mockResolvedValue(undefined);
    mocks.shareGame.mockResolvedValue(undefined);

    await processor.processInternalLink({_: INTERNAL_LINK_TYPE.MESSAGE, domain: 'gamebot', game: 'tetris'});

    expect(mocks.wrapPeerTitle).toHaveBeenCalledWith({peerId: PEER_ID, threadId: DM_PEER_ID});
    expect(mocks.shareGame).toHaveBeenCalledWith(expect.objectContaining({peerId: PEER_ID, monoforumThreadId: DM_PEER_ID}));
  });

  test('send nothing when the share is not confirmed', async() => {
    mocks.resolveUserByUsername.mockResolvedValue(BOT);
    mocks.showSharingPicker2Popup.mockResolvedValue({peerId: PEER_ID});
    mocks.wrapPeerTitle.mockResolvedValue(document.createElement('span'));
    mocks.confirmationPopup.mockRejectedValue(undefined);

    await processor.processInternalLink({_: INTERNAL_LINK_TYPE.MESSAGE, domain: 'gamebot', game: 'tetris'});

    expect(mocks.shareGame).not.toHaveBeenCalled();
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  async function shareConfirmed(arrange: () => void) {
    mocks.resolveUserByUsername.mockResolvedValue(BOT);
    mocks.showSharingPicker2Popup.mockResolvedValue({peerId: PEER_ID});
    mocks.wrapPeerTitle.mockResolvedValue(document.createElement('span'));
    mocks.confirmationPopup.mockResolvedValue(undefined);
    arrange();

    await processor.processInternalLink({_: INTERNAL_LINK_TYPE.MESSAGE, domain: 'gamebot', game: 'tetris'});
    await Promise.resolve();
    await Promise.resolve();
  }

  test('say that the game could not be sent: no message in the chat stands for it', async() => {
    await shareConfirmed(() => mocks.shareGame.mockRejectedValue({type: 'BOT_GAMES_DISABLED'}));

    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: PEER_ID, threadId: undefined, monoforumThreadId: undefined});
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  test.each([
    ['a slow mode wait, which has its own popup', {type: 'SLOWMODE_WAIT_30'}],
    ['a limit for spam, which has its own popup', {type: 'PEER_FLOOD'}],
    ['a ban from public groups, which has its own popup', {type: 'USER_BANNED_IN_CHANNEL'}],
    ['the end of the account session', MIDDLEWARE]
  ])('say nothing more for %s', async(_, error) => {
    await shareConfirmed(() => mocks.shareGame.mockRejectedValue(error));
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test('neither send nor open anything once the tab is leaving the account it was confirmed on', async() => {
    await shareConfirmed(() => switchAccountOnCall(mocks.confirmationPopup));

    expect(mocks.shareGame).not.toHaveBeenCalled();
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('stop when the bot lookup ends with the account session, not open the name as a plain link', async() => {
    mocks.resolveUserByUsername.mockRejectedValue(MIDDLEWARE);

    await expect(
      processor.processInternalLink({_: INTERNAL_LINK_TYPE.MESSAGE, domain: 'gamebot', game: 'tetris'})
    ).rejects.toEqual(MIDDLEWARE);

    expect(mocks.openUsername).not.toHaveBeenCalled();
    expect(mocks.showSharingPicker2Popup).not.toHaveBeenCalled();
  });

  test('open a name that is not a bot as a plain link', async() => {
    mocks.resolveUserByUsername.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {}});

    await processor.processInternalLink({_: INTERNAL_LINK_TYPE.MESSAGE, domain: 'durov', game: 'tetris'});

    expect(mocks.showSharingPicker2Popup).not.toHaveBeenCalled();
    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({userName: 'durov'}));
  });

  test('read the game of a t.me link', async() => {
    mocks.resolveUserByUsername.mockResolvedValue(undefined);
    await click('im', 'https://t.me/gamebot?game=tetris');

    expect(mocks.resolveUserByUsername).toHaveBeenCalledWith('gamebot');
    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({userName: 'gamebot'}));
  });
});

describe('invite links the server refuses', () => {
  const HASH = 'AbCdEf';
  const BROKEN = apiError('INVITE_HASH_INVALID');
  const checkChatInvite = vi.fn();
  const openInvite = async(href = `https://t.me/+${HASH}`) => {
    await click('joinchat', href);
    expect(checkChatInvite).toHaveBeenCalledWith(HASH);
  };

  beforeAll(() => {
    (processor as any).managers.appChatInvitesManager = {checkChatInvite};
  });

  test.each([
    ['has expired', apiError('INVITE_HASH_EXPIRED'), 'InviteExpired'],
    ['is broken', BROKEN, 'VoiceChat.LinkInvalid'],
    UNREADABLE
  ])('say so when the answer to the link %s', async(_, error, langPackKey) => {
    await expectRefusalSaid(checkChatInvite, error, openInvite, langPackKey);
  });

  test('say nothing when the account session ends before the server answers', async() => {
    checkChatInvite.mockRejectedValue(MIDDLEWARE);
    await openInvite(`https://t.me/joinchat/${HASH}`);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test('say nothing once the tab is leaving the account the link was opened on', async() => {
    checkChatInvite.mockImplementationOnce(async() => {
      startAccountSwitch();
      throw BROKEN;
    });
    await openInvite();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});

describe('folder links the server refuses', () => {
  const openFolder = () => expect(click('addlist', 'https://t.me/addlist/AbCd')).resolves.toBeUndefined();

  test.each([
    ['has expired', apiError('INVITE_SLUG_EXPIRED'), 'SharedFolder.Link.Expired'],
    ['is broken', apiError('INVITE_SLUG_INVALID'), 'SharedFolder.Link.Expired'],
    UNREADABLE
  ])('say so when the answer to the link %s', async(_, error, langPackKey) => {
    await expectRefusalSaid(mocks.checkChatlistInvite, error, openFolder, langPackKey);
    expect(mocks.checkChatlistInvite).toHaveBeenCalledWith('AbCd');
  });

  test('say so when no chat is left in the folder', async() => {
    mocks.checkChatlistInvite.mockResolvedValueOnce({_: 'chatlists.chatlistInvite', pFlags: {}, title: {_: 'textWithEntities', text: 'Boats', entities: []}, peers: [], chats: [], users: []});
    await openFolder();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'SharedFolder.Link.Expired'});
  });

  test('say nothing of the link when the failure is not a refusal of it', async() => {
    mocks.checkChatlistInvite.mockRejectedValue(apiError('INTERNAL', 500));
    await expect(click('addlist', 'https://t.me/addlist/AbCd')).rejects.toMatchObject({type: 'INTERNAL'});
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});

describe('video chat links', () => {
  const CHAT_ID = 77 as ChatId;
  const PEER_ID = CHAT_ID.toPeerId(true);
  const HREF = `tg://voicechat?chat_id=${CHAT_ID}&id=123&access_hash=456`;

  async function serviceMessageAnchor() {
    const {default: wrapJoinVoiceChatAnchor} = await import('@components/wrappers/joinVoiceChatAnchor');
    return wrapJoinVoiceChatAnchor({
      _: 'messageService',
      peerId: PEER_ID,
      action: {_: 'messageActionGroupCall', call: {_: 'inputGroupCall', id: '123', access_hash: '456'}}
    } as any) as HTMLAnchorElement;
  }

  test('ask before joining the call a tg://voicechat link names, from a message or handed to the page', async() => {
    const {default: wrapUrl} = await import('@lib/richTextProcessor/wrapUrl');
    expect(wrapUrl(HREF).onclick).toBe('tg_voicechat');

    await click('tg_voicechat', HREF);

    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: PEER_ID});
    expect(mocks.joinCallFromLink).toHaveBeenCalledWith(PEER_ID, '123', undefined);
    expect(mocks.joinGroupCall).not.toHaveBeenCalled();
  });

  test('join from the service message of the call as the chat\'s Join button does', async() => {
    const a = await serviceMessageAnchor();
    expect(a.getAttribute('onclick')).toBe('tg_voicechat(this)');

    await (window as any).tg_voicechat(a);

    expect(mocks.joinGroupCall).toHaveBeenCalledWith(PEER_ID, '123');
    expect(mocks.joinCallFromLink).not.toHaveBeenCalled();
  });

  test('take a copy of the service message\'s anchor for a link', async() => {
    const a = (await serviceMessageAnchor()).cloneNode(true) as HTMLAnchorElement;

    await (window as any).tg_voicechat(a);

    expect(mocks.joinCallFromLink).toHaveBeenCalledWith(PEER_ID, '123', undefined);
    expect(mocks.joinGroupCall).not.toHaveBeenCalled();
  });

  test.each([
    ['https://t.me/somechannel?livestream', undefined],
    ['https://t.me/somechannel?videochat', undefined],
    ['https://t.me/somechannel?voicechat=hash', 'hash'],
    ['tg://resolve?domain=somechannel&livestream', undefined],
    ['tg://resolve?domain=somechannel&videochat=speaker', 'speaker']
  ])('ask before joining the chat\'s running call by %s, whatever it calls it', async(href, inviteHash) => {
    mocks.resolveUsername.mockResolvedValue({_: 'channel', id: CHAT_ID, pFlags: {}});
    const {default: wrapUrl} = await import('@lib/richTextProcessor/wrapUrl');

    await click(wrapUrl(href).onclick!, href);

    expect(mocks.resolveUsername).toHaveBeenCalledWith('somechannel');
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: PEER_ID});
    expect(mocks.joinCallFromLink).toHaveBeenCalledWith(PEER_ID, undefined, inviteHash);
    expect(mocks.joinLiveStream).not.toHaveBeenCalled();
    expect(mocks.joinGroupCall).not.toHaveBeenCalled();
  });

  test('open a user a link of the kind names', async() => {
    mocks.resolveUsername.mockResolvedValue({_: 'user', id: 5, pFlags: {}});

    await click('im', 'https://t.me/someone?livestream');

    expect(mocks.openUsername).toHaveBeenCalledWith({userName: 'someone'});
    expect(mocks.joinCallFromLink).not.toHaveBeenCalled();
    expect(mocks.joinLiveStream).not.toHaveBeenCalled();
  });
});

describe('links opened with no click on a message', () => {
  const opened = (open: () => unknown) => [
    ['started with', open],
    ['opened from a message event', () => {
      let result: unknown;
      const onMessage = () => result = open();
      window.addEventListener('message', onMessage);
      try {
        window.dispatchEvent(new MessageEvent('message'));
      } finally {
        window.removeEventListener('message', onMessage);
      }

      return result;
    }]
  ] as const;

  test.each(opened(() => click('im', 'https://t.me/durov/s/5')))('open the story a story link names, %s', async(_, open) => {
    const {createStoriesViewerWithPeer} = await import('@components/stories/viewer');
    mocks.resolveUsername.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {}});
    mocks.getStoryById.mockResolvedValue({_: 'storyItem', id: 5});

    await open();

    expect(mocks.getStoryById).toHaveBeenCalledWith(USER_ID.toPeerId(false), 5);
    expect(createStoriesViewerWithPeer).toHaveBeenCalledWith({peerId: USER_ID.toPeerId(false), id: 5});
  });

  test.each(opened(() => click('call', 'https://t.me/call/AbC-1_d')))('join the call a call link names, %s', async(_, open) => {
    await open();

    expect(mocks.joinConference).toHaveBeenCalledWith(
      {_: 'inputGroupCallSlug', slug: 'AbC-1_d'},
      {inviterPeerId: undefined}
    );
  });
});

describe('link handler names', () => {
  test('are each one an inline onclick can call', () => {
    expect(windowFunctions.length).toBeGreaterThan(40);
    expect(windowFunctions.filter((name) => !/^[A-Za-z_$][\w$]*$/.test(name))).toEqual([]);
  });

  test('are each the name an anchor of the link calls, and the code calls it', async() => {
    const {default: wrapUrl, getAnchorHandlerName} = await import('@lib/richTextProcessor/wrapUrl');
    expect(mocks.anchorListeners.some(({name, protocol}) => name === 'ton-connect' && protocol === 'tg')).toBe(true);

    for(const {name, protocol} of mocks.anchorListeners) {
      const handlerName = getAnchorHandlerName(name, protocol);
      expect(windowFunctions).toContain(handlerName);
      if(protocol !== 'tg') {
        continue;
      }

      const href = `tg://${name}?url=${encodeURIComponent('https://example.com/')}`;
      const {onclick} = wrapUrl(href, true);
      expect(onclick, href).toBe(handlerName);

      const a = document.createElement('a');
      a.href = href;
      a.setAttribute('onclick', onclick + '(this)');
      const handler = vi.spyOn(window as any, handlerName).mockReturnValue(undefined);
      try {
        new Function(a.getAttribute('onclick')!).call(a);
        expect(handler, href).toHaveBeenCalledWith(a);
      } finally {
        handler.mockRestore();
      }
    }
  });

  test('cannot be registered unless the code can call them', async() => {
    const {default: addAnchorListener} = await import('@helpers/addAnchorListener');
    expect(() => addAnchorListener({name: 'not.a.name' as any, callback: () => {}})).toThrow();
    expect((window as any)['not.a.name']).toBeUndefined();
  });
});

describe('bot invite links', () => {
  test.each([
    ['a t.me link', 'botinvite', 'https://t.me/botinvite/some_bot'],
    ['a tg:// link', 'tg_botinvite', 'tg://botinvite?username=some_bot']
  ])('let the bot\'s owner pick whom to invite, from %s', async(_, handler, href) => {
    mocks.resolveUsername.mockResolvedValue({_: 'user', id: BOT_ID, pFlags: {bot: true, bot_can_edit: true}});

    await click(handler, href);

    expect(mocks.resolveUsername).toHaveBeenCalledWith('some_bot');
    expect(mocks.showInviteToBotPopup).toHaveBeenCalledWith(BOT_ID, expect.anything());
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('open the bot for anyone else', async() => {
    mocks.resolveUsername.mockResolvedValue(BOT);

    await click('botinvite', 'https://t.me/botinvite/some_bot');

    expect(mocks.showInviteToBotPopup).not.toHaveBeenCalled();
    expect(mocks.setInnerPeer).toHaveBeenCalledWith({peerId: BOT_ID.toPeerId(false)});
  });
});

describe('links naming a username nobody has', () => {
  test.each([
    ['a boost link', 'boost', 'https://t.me/boost/nobody_here'],
    ['a gift collection link', 'im', 'https://t.me/nobody_here/c/5'],
    ['a story album link', 'im', 'https://t.me/nobody_here/a/5'],
    ['a link adding a bot to a group', 'im', 'https://t.me/nobody_here?startgroup=go']
  ])('say so for %s', async(_, handler, href) => {
    mocks.resolveUsername.mockRejectedValue(apiError('USERNAME_NOT_OCCUPIED'));

    await expect(click(handler, href)).resolves.toBeUndefined();

    expect(mocks.resolveUsername).toHaveBeenCalledWith('nobody_here');
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'NoUsernameFound'});
  });

  // * as tdesktop does for any 400 (SessionNavigation::resolveUsername)
  test.each(['USERNAME_INVALID', 'CONNECTION_LAYER_INVALID'])('say so when the server answers %s', async(type) => {
    mocks.resolveUsername.mockRejectedValue(apiError(type));

    await click('boost', 'https://t.me/boost/nobody_here');

    expect(mocks.toastNew.mock.calls).toEqual([[{langPackKey: 'NoUsernameFound'}]]);
  });
});

describe('links whose username could not be looked up', () => {
  const LINKS: [string, string, Mock][] = [
    ['boost', 'https://t.me/boost/durov', mocks.resolveUsername],
    ['im', 'https://t.me/durov/s/5', mocks.resolveUsername],
    ['im', 'https://t.me/somebot/pay', mocks.resolveUserByUsername],
    ['im', 'https://t.me/somebot?startattach=go', mocks.resolveUserByUsername]
  ];
  const FAILURE = apiError('INTERNAL_SERVER_ERROR', 500);

  test.each(LINKS)('%s: say of %s that something went wrong, not that nobody has the name', async(handler, href, lookup) => {
    lookup.mockRejectedValue(FAILURE);
    await click(handler, href);

    expect(mocks.toastNew.mock.calls).toEqual([[{langPackKey: 'Error.AnError'}]]);
    expect(mocks.openUsername).not.toHaveBeenCalled();
  });

  test.each(LINKS)('%s: say nothing of %s once its account session is over', async(handler, href, lookup) => {
    lookup.mockRejectedValue(MIDDLEWARE);
    await Promise.resolve(click(handler, href)).catch(noop);

    startAccountSwitch();
    lookup.mockRejectedValue(FAILURE);
    await click(handler, href);

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.openUsername).not.toHaveBeenCalled();
  });
});

describe('app links naming no bot', () => {
  const PERSON = {_: 'user', id: USER_ID, pFlags: {}};

  // * the lookup of a user answers a channel's name with nobody
  test.each([
    ['a channel', undefined, 'im', 'https://t.me/durov/word'],
    ['a person', PERSON, 'im', 'https://t.me/durov/word'],
    ['a channel', undefined, 'im', 'https://t.me/durov?startapp=ref'],
    ['a channel', undefined, 'tg_resolve', 'tg://resolve?domain=durov&appname=word'],
    ['a channel', undefined, 'im', 'https://t.me/durov?startattach=go']
  ])('open the chat of %s', async(_, user, handler, href) => {
    mocks.resolveUserByUsername.mockResolvedValue(user);
    await click(handler, href);

    expect(mocks.openUsername).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({userName: 'durov'}));
    expect(mocks.getBotApp).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test('say what ?attach= names is no bot for the menu, in the chat the link opens', async() => {
    mocks.resolveUserByUsername.mockResolvedValue(undefined);
    await click('im', 'https://t.me/durov?attach=somechannel');

    expect(mocks.openUsername).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({userName: 'durov'}));
    expect(mocks.toastNew.mock.calls).toEqual([[{langPackKey: 'BotCantAddToAttachMenu'}]]);
  });
});

describe('story links in a message that shows a story', () => {
  async function press(selector: string) {
    const bubble = document.createElement('div');
    bubble.className = 'bubble story';
    bubble.innerHTML = `
      <a class="in-text" href="https://t.me/durov/s/7"></a>
      <a class="webpage" href="https://t.me/durov/s/5">
        <div class="media-container"><img></div>
        <div class="webpage-text"></div>
      </a>`;
    // * the parser takes no link inside a link, the app puts one there
    const inCard = document.createElement('a');
    inCard.className = 'in-card';
    inCard.href = 'https://t.me/durov/s/7';
    bubble.querySelector('.webpage-text')!.append(inCard);
    const onMediaClick = vi.fn((e: Event) => e.stopPropagation());
    bubble.querySelector('img')!.addEventListener(CLICK_EVENT_NAME, onMediaClick);

    mocks.resolveUsername.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {}});
    mocks.getStoryById.mockResolvedValue({_: 'storyItem', id: 7});

    let opening: unknown;
    const pressed = bubble.querySelector<HTMLElement>(selector)!;
    bubble.addEventListener('click', (e) => {
      e.preventDefault();
      opening = (window as any).im(pressed.closest('a'));
    });
    document.body.append(bubble);
    try {
      pressed.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
      await opening;
    } finally {
      bubble.remove();
    }

    return onMediaClick;
  }

  test.each([
    ['the text', '.in-text'],
    ['the card\'s own text', '.in-card']
  ])('open the story a link in %s names', async(_, selector) => {
    const onMediaClick = await press(selector);

    expect(onMediaClick).not.toHaveBeenCalled();
    expect(mocks.getStoryById).toHaveBeenCalledWith(USER_ID.toPeerId(false), 7);
  });

  test('open the card\'s story from its picture for a press on the card', async() => {
    const onMediaClick = await press('.webpage-text');

    expect(onMediaClick).toHaveBeenCalledOnce();
    expect(mocks.getStoryById).not.toHaveBeenCalled();
  });
});

describe('links with their section in capitals', () => {
  test('open the sticker set by its name as it is spelled', async() => {
    const {default: showStickersPopup} = await import('@components/popups/stickers');
    const {default: wrapUrl} = await import('@lib/richTextProcessor/wrapUrl');
    const href = 'https://t.me/AddStickers/CatsPack';

    await click(wrapUrl(href).onclick!, href);

    expect(showStickersPopup).toHaveBeenCalledWith({_: 'inputStickerSetShortName', short_name: 'CatsPack'}, false);
  });
});

describe('links to a channel\'s direct messages', () => {
  const MONOFORUM_ID = 1000000002 as ChatId;
  const LINKED = {...CHANNEL, linked_monoforum_id: MONOFORUM_ID};

  test.each([
    ['im', 'https://t.me/durov?direct'],
    ['tg_resolve', 'tg://resolve?domain=durov&direct']
  ])('open them from %s, loading the chat first when it is not known', async(handler, href) => {
    mocks.resolveUsername.mockResolvedValue(LINKED);
    mocks.hasChat.mockResolvedValueOnce(false).mockResolvedValue(true);
    mocks.getChannelFull.mockResolvedValue({_: 'channelFull'});
    await click(handler, href);

    expect(mocks.setInnerPeer).toHaveBeenCalledWith(expect.objectContaining({peerId: MONOFORUM_ID.toPeerId(true)}));
    expect(mocks.getChannelFull).toHaveBeenCalledWith(LINKED.id);
    expect(mocks.openUsername).not.toHaveBeenCalled();
  });

  test('open the channel itself when it takes no direct messages', async() => {
    mocks.resolveUsername.mockResolvedValue(CHANNEL);
    await click('im', 'https://t.me/durov?direct');

    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({userName: 'durov'}));
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('open the channel itself when its full info comes without their chat', async() => {
    mocks.resolveUsername.mockResolvedValue(LINKED);
    mocks.hasChat.mockResolvedValue(false);
    mocks.getChannelFull.mockResolvedValueOnce({_: 'channelFull'});
    await click('im', 'https://t.me/durov?direct');

    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({userName: 'durov'}));
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('open nothing, and say so, when the full info that brings their chat is refused', async() => {
    mocks.resolveUsername.mockResolvedValue(LINKED);
    mocks.hasChat.mockResolvedValue(false);
    mocks.getChannelFull.mockRejectedValueOnce({type: 'CHANNEL_PRIVATE'});
    await click('im', 'https://t.me/durov?direct');

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({langPackKey: 'Error.AnError'}));
    expect(mocks.openUsername).not.toHaveBeenCalled();
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });

  test('open nothing once the tab is leaving the account', async() => {
    mocks.resolveUsername.mockResolvedValue(LINKED);
    mocks.hasChat.mockResolvedValue(false);
    switchAccountOnCall(mocks.getChannelFull);
    await click('im', 'https://t.me/durov?direct');

    expect(mocks.getChannelFull).toHaveBeenCalled();
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  });
});

describe('balance links', () => {
  test.each([
    ['tg://stars', 'tg_stars', []],
    ['tg://ton', 'tg_ton', [{ton: true}]],
    ['tg://grams', 'tg_grams', [{ton: true}]]
  ])('%s opens its balance', async(href, handler, args) => {
    const [{default: wrapUrl}, {default: showStarsPopup}] = await Promise.all([
      import('@lib/richTextProcessor/wrapUrl'),
      import('@components/popups/stars')
    ]);
    expect(wrapUrl(href).onclick).toBe(handler);
    await click(handler, href);
    expect(vi.mocked(showStarsPopup).mock.calls).toEqual([args]);
  });
});

describe('invoice links', () => {
  const link = (slug: string) => ({_: INTERNAL_LINK_TYPE.INVOICE, slug} as Parameters<Processor['processInvoiceLink']>[0]);

  beforeEach(() => {
    mocks.getInputInvoiceBySlug.mockImplementation(async(slug: string) => ({_: 'inputInvoiceSlug', slug}));
    mocks.getPaymentForm.mockResolvedValue({_: 'payments.paymentForm'});
    mocks.createPaymentPopup.mockImplementation(async() => makePaymentForm());
  });

  test('open one form a slug while it is being opened or is open, and another once it has ended', async() => {
    const [a, b] = await Promise.all([processor.processInvoiceLink(link('abc')), processor.processInvoiceLink(link('abc'))]);
    expect(b).toBe(a);
    expect(await processor.processInvoiceLink(link('abc'))).toBe(a);
    await processor.processInvoiceLink(link('other'));
    expect(mocks.createPaymentPopup).toHaveBeenCalledTimes(2);

    (a as ReturnType<typeof makePaymentForm>).dispatchEvent('finish', 'cancelled');
    await pause(0);
    expect(await processor.processInvoiceLink(link('abc'))).not.toBe(a);
    expect(mocks.createPaymentPopup).toHaveBeenCalledTimes(3);
  });

  test('open the form again in another account session', async() => {
    const managers = (processor as any).managers;
    const sessionManagers = (accountNumber: number) => {
      const own = Object.create(managers);
      registerAccountBinder(own, {bind: () => own, session: () => own, of: {accountNumber: accountNumber as any, ended: false}});
      return own;
    };
    let current = sessionManagers(1);
    registerAccountBinder(managers, {bind: () => current, session: () => current});
    try {
      const first = await processor.processInvoiceLink(link('shared'));
      current = sessionManagers(2);
      const second = await processor.processInvoiceLink(link('shared'));
      expect(second).not.toBe(first);
      current = sessionManagers(1);
      expect([first, second]).not.toContain(await processor.processInvoiceLink(link('shared')));
    } finally {
      registerAccountBinder(managers, undefined as any);
    }
  });

  test('open a form again after one that did not open', async() => {
    mocks.getInputInvoiceBySlug.mockRejectedValueOnce({type: 'SLUG_INVALID'});

    await expect(processor.processInvoiceLink(link('failed'))).rejects.toMatchObject({type: 'SLUG_INVALID'});
    await processor.processInvoiceLink(link('failed'));
    expect(mocks.createPaymentPopup).toHaveBeenCalledOnce();
  });

  test.each([
    ['INVOICE_ALREADY_PAID', 'PaymentAlreadyPaid'],
    ['SUBSCRIPTION_ALREADY_ACTIVE', 'PaymentAlreadySubscribed'],
    ['SLUG_INVALID', 'PaymentInvoiceLinkInvalid'],
    ['BOT_INVALID', 'Error.AnError']
  ])('say why the form did not open: %s', async(type, langPackKey) => {
    mocks.getPaymentForm.mockRejectedValueOnce({type});

    await expect(processor.processInvoiceLink(link('refused'))).rejects.toMatchObject({type});
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey});
  });

  test('say nothing of the account the tab is leaving', async() => {
    mocks.getPaymentForm.mockImplementationOnce(async() => {
      startAccountSwitch();
      throw apiError('INVOICE_ALREADY_PAID');
    });

    await expect(processor.processInvoiceLink(link('left'))).rejects.toMatchObject({type: 'INVOICE_ALREADY_PAID'});
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});

describe('affiliate links to a bot', () => {
  const APP_BOT = {...BOT, pFlags: {...BOT.pFlags, bot_has_main_app: true}};
  const LINKS = [
    ['im', 'https://t.me/somebot?ref=Af1'],
    ['im', 'https://t.me/somebot?start=_tgr_Af1'],
    ['im', 'https://t.me/somebot?startapp=_tgr_Af1'],
    ['im', 'https://t.me/somebot/shop?startapp=_tgr_Af1'],
    ['tg_resolve', 'tg://resolve?domain=somebot&ref=Af1'],
    ['tg_resolve', 'tg://resolve?domain=somebot&start=_tgr_Af1']
  ];
  const countOpened = () => mocks.openUsername.mock.calls.length + mocks.openWebApp.mock.calls.length;

  beforeEach(() => {
    mocks.resolveUsername.mockResolvedValue(APP_BOT);
    mocks.resolveUserByUsername.mockResolvedValue(APP_BOT);
    mocks.getBotApp.mockResolvedValue({_: 'messages.botApp', pFlags: {}, app: {_: 'botApp', id: '1'}});
  });

  test.each(LINKS)('%s: %s tells the server the code, then opens', async(handler, href) => {
    await click(handler, href, href);

    expect(mocks.resolveUsername).toHaveBeenCalledWith('somebot', 'Af1');
    expect(countOpened()).toBe(1);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  test.each(LINKS)('%s: %s says it is dead once the affiliate has revoked it, and opens nothing', async(handler, href) => {
    await expectRefusalSaid(mocks.resolveUsername, apiError('STARREF_EXPIRED'), () => click(handler, href, href), 'ContactLinkInvalid');
    expect(countOpened()).toBe(0);
  });

  test.each(LINKS)('%s: %s does not open the bot that has given the name up', async(handler, href) => {
    await expectRefusalSaid(mocks.resolveUsername, apiError('USERNAME_NOT_OCCUPIED'), () => click(handler, href, href), 'NoUsernameFound');
    expect(countOpened()).toBe(0);
  });

  test('open nothing once the tab is leaving the account the link was pressed on', async() => {
    switchAccountOnCall(mocks.resolveUsername);
    await click('im', 'https://t.me/somebot?start=_tgr_Af1');

    expect(mocks.resolveUsername).toHaveBeenCalledWith('somebot', 'Af1');
    expect(countOpened()).toBe(0);
  });

  test('a game link that names no bot tells the code once', async() => {
    mocks.resolveUserByUsername.mockResolvedValue({_: 'user', id: USER_ID, pFlags: {}});
    await click('im', 'https://t.me/durov?game=chess&ref=Af1');

    expect(mocks.resolveUsername).toHaveBeenCalledExactlyOnceWith('durov', 'Af1');
    expect(mocks.openUsername).toHaveBeenCalledOnce();
  });

  test('an ordinary start parameter waits for no such request', async() => {
    await click('im', 'https://t.me/somebot?start=hello');

    expect(mocks.resolveUsername).not.toHaveBeenCalled();
    expect(mocks.openUsername).toHaveBeenCalledWith(expect.objectContaining({userName: 'somebot', startParam: 'hello'}));
  });
});

describe('a bot command tapped in a message', () => {
  const GROUP = (77 as ChatId).toPeerId(true);
  const sendText = vi.fn();
  const users: Record<number, object> = {
    5: {_: 'user', id: 5, pFlags: {bot: true}, username: 'first_bot'},
    6: {_: 'user', id: 6, pFlags: {}, username: 'person'}
  };

  async function tap(message: object, isAnyGroup = true, bot = '') {
    const {default: appImManager} = await import('@lib/appImManager');
    mocks.getUser.mockImplementation((id: UserId) => users[+id]);
    Object.assign(appImManager.chat, {
      peerId: GROUP,
      isAnyGroup,
      input: undefined,
      getMessage: () => message,
      managers: {appMessagesManager: {sendText}}
    });
    const bubble = makeMessageBubble(GROUP, 1);
    // * the link as the message's text has it
    const {default: wrapRichText} = await vi.importActual<typeof import('@lib/richTextProcessor/wrapRichText')>('@lib/richTextProcessor/wrapRichText');
    const command = '/help' + (bot && '@' + bot);
    bubble.append(wrapRichText(command, {
      entities: [{_: 'messageEntityBotCommand', offset: 0, length: command.length}],
      passEntities: {messageEntityBotCommand: true}
    }));
    const anchor = bubble.querySelector('a');
    sendText.mockClear();
    (window as any).execBotCommand(anchor);
    await vi.waitFor(() => expect(sendText).toHaveBeenCalled());
    return sendText.mock.lastCall![0].text;
  }

  const from = (id: number, fwdFromId?: number) => ({_: 'message', pFlags: {}, fromId: id.toPeerId(false), fwdFromId: fwdFromId?.toPeerId(fwdFromId === 77)});

  test('in a group is addressed to the bot that wrote it, a forwarded one\'s too', async() => {
    expect(await tap(from(5))).toBe('/help@first_bot');
    expect(await tap(from(6, 5))).toBe('/help@first_bot');
    // a channel's post forwarded by the bot
    expect(await tap(from(5, 77))).toBe('/help@first_bot');
    // a message of someone who hides their account, forwarded by the bot
    expect(await tap({...from(5), fwdFromId: NULL_PEER_ID})).toBe('/help@first_bot');
  });

  test('is sent as it is when a person wrote it, it names its bot or the chat is private', async() => {
    expect(await tap(from(6))).toBe('/help');
    expect(await tap(from(5), true, 'other_bot')).toBe('/help@other_bot');
    expect(await tap(from(5), false)).toBe('/help');
  });
});
