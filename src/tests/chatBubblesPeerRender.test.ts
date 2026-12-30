// @vitest-environment ./src/tests/domEnv.ts
import {compile} from 'sass';
import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeHiddenLinksRefreshHarness, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import {photo} from '@/tests/helpers/richMessages';
import referencePhoto from '@/tests/helpers/referencePhoto';
import outputPeer from '@/tests/helpers/outputPeer';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {MESSAGE_ID_OFFSET} from '@appManagers/constants';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import isForwardOfForward from '@appManagers/utils/messages/isForwardOfForward';
import rootScope from '@lib/rootScope';
import {logger, LogTypes} from '@lib/logger';
import {ChatType} from '@components/chat/chatType';
import appNavigationController from '@components/appNavigationController';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import EventListenerBase from '@helpers/eventListenerBase';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import pause from '@helpers/schedulers/pause';
import pollStyles from '@components/chat/bubbleParts/pollMessageContent/styles.module.scss';
import checkboxStyles from '@components/staticCheckbox.module.scss';
import '@helpers/peerIdPolyfill';
import type {Message, MessageMedia, PeerSettings, WebPage} from '@layer';
import * as transitions from 'solid-transition-group';

const peerTitle = vi.hoisted(() => ({
  impl: (async() => '') as (options: {peerId: PeerId}) => Promise<string>
}));
const salutes = vi.hoisted(() => ({count: 0}));
// * each ends at once, so that another could start
vi.mock('@components/confetti', () => ({ConfettiContainer: (props: any): null => {
  ++salutes.count;
  props.ref?.({create: () => {}});
  queueMicrotask(() => props.onEnd?.());
  return null;
}}));
vi.mock('@components/wrappers/getPeerTitle', () => ({
  default: (options: {peerId: PeerId}) => peerTitle.impl(options)
}));
vi.mock('@components/generateTitleIcons', () => ({default: async() => ({elements: [] as HTMLElement[]})}));
vi.mock('@components/wrappers/photo', () => ({default: vi.fn()}));

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let AppPollsManager: typeof import('@appManagers/appPollsManager').AppPollsManager;
let TranslatableMessageTsx: typeof import('@components/translatableMessage').TranslatableMessageTsx;

beforeAll(async() => {
  registerHotReloadGuard({});
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  ({AppPollsManager} = await import('@appManagers/appPollsManager'));
  ({TranslatableMessageTsx} = await import('@components/translatableMessage'));
  const {setAppStateSilent} = await import('@stores/appState');
  setAppStateSilent('appConfig', {} as any);
  setAppStateSilent('translationLanguages', {});
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  document.body.replaceChildren();
});

describe('bubble sender name ready', () => {
  const pendingTitles = new Map<PeerId, CancellablePromise<string>>();
  const PEER_ID = -100 as PeerId;
  const SENDER_ID = 5 as PeerId;

  beforeEach(() => {
    peerTitle.impl = (options) => {
      let deferred = pendingTitles.get(options.peerId);
      if(!deferred) pendingTitles.set(options.peerId, deferred = deferredPromise());
      return deferred;
    };
  });

  afterEach(() => {
    pendingTitles.clear();
  });

  function makeHarness({chat: chatFields, ...fields}: Record<string, any> = {}) {
    const chat: any = {
      type: ChatType.Chat,
      peerId: PEER_ID,
      isLikeGroup: true,
      isAnyGroup: true,
      autoDownload: {photo: 0},
      isOurMessage: () => false,
      isOutMessage: () => false,
      isForwardOfForward: () => false,
      canSend: () => false,
      canChooseTheme: () => false,
      fullPeer: (): undefined => undefined,
      getPostAuthor: (): undefined => undefined,
      getMessageByPeer: (): undefined => undefined,
      appImManager: {customEmojiSize: undefined},
      getMessage: (): undefined => undefined,
      ...chatFields
    };

    return makeRenderMessageHarness(ChatBubbles, chat, {
      onSolidMessageBodyLayout: () => {},
      ...fields
    });
  }

  function settled(promise: Promise<unknown>) {
    let state: 'pending' | 'fulfilled' | 'rejected' = 'pending';
    promise.then(() => state = 'fulfilled', () => state = 'rejected');
    return async() => {
      for(let i = 0; i < 10; ++i) await Promise.resolve();
      return state;
    };
  }

  async function renderGroupMessage(changes: Partial<Message.message> = {}, fields?: Record<string, any>, originalMessage?: Message.message) {
    const message = {
      _: 'message',
      mid: 1,
      id: 1,
      peerId: PEER_ID,
      fromId: SENDER_ID,
      from_id: {_: 'peerUser', user_id: SENDER_ID.toUserId()},
      date: 0,
      pFlags: {},
      message: 'hello',
      ...changes
    } as any as Message.message;

    const bubble = makeMessageBubble(PEER_ID, message.mid!);
    const result = await makeHarness(fields).renderMessage({
      message,
      originalMessage,
      bubble,
      middleware: getMiddleware().get()
    });

    return {bubble, loads: settled(Promise.all(result.promises))};
  }

  test('the render of a group message waits for its sender\'s name', async() => {
    const {bubble, loads} = await renderGroupMessage();

    const name = bubble.querySelector<HTMLElement>('.name .peer-title');
    expect(name).not.toBeNull();
    expect(name!.textContent).toBe('');
    expect(await loads()).toBe('pending');

    pendingTitles.get(SENDER_ID)!.resolve('Alice');
    expect(await loads()).toBe('fulfilled');
    expect(bubble.querySelector('.name')!.textContent).toContain('Alice');
  });

  test('on a saved forward the channel name opens the post and the arrow opens the copy in the chat', async() => {
    const previousId = rootScope.myId;
    const self = (1).toPeerId();
    rootScope.myId = self;
    onTestFinished(() => {rootScope.myId = previousId;});
    const channel = (42).toPeerId(true);
    const post = MESSAGE_ID_OFFSET + 13;
    const sender = outputPeer(SENDER_ID);
    const message: Message.message = {
      _: 'message', id: 82, mid: 82, date: 30, message: '', pFlags: {out: true},
      media: {_: 'messageMediaPhoto', pFlags: {}, photo},
      peer_id: outputPeer(self), peerId: self, fromId: SENDER_ID, saved_peer_id: sender,
      savedFrom: makeFullMid(SENDER_ID, 77), fwdFromId: channel,
      fwd_from: {
        _: 'messageFwdHeader', pFlags: {}, date: 10,
        from_id: {_: 'peerChannel', channel_id: channel.toChatId()}, channel_post: post,
        saved_from_peer: sender, saved_from_msg_id: 77, saved_from_id: sender, saved_date: 20
      }
    };
    const setInnerPeer = vi.fn();
    const harness = makeHarness({middlewareHelper: getMiddleware(), canForward: () => true});
    Object.assign(harness.chat, {
      peerId: self, isAnyGroup: false, isPreview: false, isMonoforum: false, isForwardOfForward,
      container: document.createElement('div'), log: harness.log, selection: {isSelecting: false},
      getMessage: () => message, appImManager: {getStackFromElement: noop, setInnerPeer, clickIfSponsoredMessage: noop}
    });
    const bubble = makeMessageBubble(self, message.mid!);
    const {promises} = await harness.renderMessage({message, bubble, middleware: getMiddleware().get()});
    pendingTitles.get(channel)!.resolve('City News');
    await Promise.all(promises);
    const title = bubble.querySelector<HTMLElement>('.bubble-name-forwarded .peer-title')!;
    expect(title.textContent).toBe('City News');

    const bubbles = constructChatBubbles(ChatBubbles, harness.chat);
    for(const target of [bubble.querySelector('.goto-original')!, title]) {
      const event = new MouseEvent('click', {bubbles: true, cancelable: true});
      target.dispatchEvent(event);
      await bubbles.onBubblesClick(event);
    }
    expect(setInnerPeer).toHaveBeenNthCalledWith(1, expect.objectContaining({peerId: SENDER_ID, lastMsgId: 77}));
    expect(setInnerPeer).toHaveBeenNthCalledWith(2, expect.objectContaining({peerId: channel, lastMsgId: post}));
  });

  test('a message of an anonymous admin has their title beside the group\'s name', async() => {
    const {bubble} = await renderGroupMessage({
      fromId: PEER_ID,
      from_id: undefined,
      post_author: 'Head of news'
    }, {canShowRanks: true, ranks: new Map()});

    expect(bubble.querySelector('.bubble-name-rank')?.textContent).toBe('Head of news');
  });

  test.each([
    ['all', 'terms', 'Not available here'],
    ['ios', 'terms', 'hello'],
    ['all', 'sensitive', 'hello']
  ])('a message withheld for %s with the reason %s reads: %s', async(platform, reason, shown) => {
    const {bubble} = await renderGroupMessage({
      restriction_reason: [{_: 'restrictionReason', platform, reason, text: 'Not available here'}],
      reply_markup: {_: 'replyInlineMarkup', pFlags: {}, rows: [{_: 'keyboardInlineButtonRow', buttons: [
        {_: 'keyboardInlineButton', text: 'Open', type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'}}
      ]}]}
    } as any);
    const withheld = shown !== 'hello';
    const text = bubble.querySelector('.message')!.textContent;
    expect(text).toContain(shown);
    expect(text!.includes('hello')).toBe(!withheld);
    expect(bubble.classList.contains('with-reply-markup')).toBe(!withheld);
  });

  test('inline buttons keep the full label, elide it on one line and reserve equal space on both sides', async({onTestFinished}) => {
    const {createInlineReplyMarkup} = await import('@components/chat/bubbleParts/replyMarkupLayout');
    const middleware = getMiddleware();
    onTestFinished(() => middleware.destroy());
    const labels = ['Notifications and reminders', 'Help'];
    const markup = createInlineReplyMarkup({
      wrapOptions: {middleware: middleware.get()},
      rows: [{_: 'keyboardInlineButtonRow', buttons: [
        {_: 'keyboardInlineButton', text: labels[0], type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'}},
        {_: 'keyboardInlineButton', text: labels[1], type: {_: 'inlineButtonTypeCallback', pFlags: {}, data: new Uint8Array([1])}}
      ]}]
    });
    const chat = document.createElement('div');
    chat.className = 'chat';
    const style = document.createElement('style');
    style.textContent = compile('src/scss/partials/_chatBubble.scss').css;
    chat.append(style, markup);
    document.body.append(chat);

    const texts = [...markup.querySelectorAll('.reply-markup-button-text')];
    expect(texts.map((text) => text.textContent)).toEqual(labels);
    expect(texts[0].previousElementSibling?.classList.contains('reply-markup-button-icon')).toBe(true);
    for(const text of texts) {
      const css = getComputedStyle(text);
      expect.soft(css.whiteSpace).toBe('nowrap');
      expect.soft(css.textOverflow).toBe('ellipsis');
      expect.soft(css.overflow).toBe('hidden');
      expect.soft(css.paddingInlineStart).toBe(css.paddingInlineEnd);
      expect.soft(css.marginInlineStart).toBe(css.marginInlineEnd);
    }
  });

  test('a withheld message this client cannot show keeps its time and sender', async() => {
    const {bubble} = await renderGroupMessage({
      media: {_: 'messageMediaUnsupported'},
      restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available here'}]
    } as any);
    expect(bubble.querySelector('.message')!.textContent).toContain('Not available here');
    expect(bubble.querySelector('.time')).not.toBeNull();
    expect(bubble.classList.contains('hide-name')).toBe(false);
  });

  test.each([
    ['its text was changed', 'hello', true],
    ['its text was taken away', '', true],
    ['its text is large emoji now', '\u{1F600}', true],
    ['its text is the same', 'Before', false]
  ])('an edit in the recent actions shows the text it had: %s', async(_name, message, shown) => {
    const {bubble} = await renderGroupMessage({
      message,
      totalEntities: message === '\u{1F600}' ? [{_: 'messageEntityEmoji', offset: 0, length: 2, unicode: '1f600'}] : []
    } as any, undefined, {_: 'message', pFlags: {}, message: 'Before'} as any);
    const previous = bubble.querySelector('.message .reply');
    expect(!!previous).toBe(shown);
    if(shown) await vi.waitFor(() => expect(previous!.textContent).toContain('Before'));
  });

  test.each([false, true])('an incoming inline photo in a group names the sender separately from the bot (rank: %s)', async(withRank) => {
    const {bubble, loads} = await renderGroupMessage({
      message: '',
      viaBotId: 99 as PeerId,
      from_boosts_applied: withRank ? 2 : undefined,
      media: {_: 'messageMediaPhoto', pFlags: {}, photo}
    }, {
      managers: {appPeersManager: {getPeerUsername: async() => 'pic'}},
      middlewareHelper: getMiddleware(),
      canForward: () => true,
      canShowRanks: true,
      ranks: new Map(withRank ? [[SENDER_ID, {rank: 'Moderator', role: 'admin'}]] : [])
    });
    pendingTitles.get(SENDER_ID)!.resolve('Alice');
    expect(await loads()).toBe('fulfilled');

    const name = bubble.querySelector('.name')!;
    expect(name.classList.contains('name-with-via')).toBe(true);
    expect(name.querySelector(':scope > .is-via [role="button"]')?.textContent).toBe('@pic');
    expect(name.querySelector(`a.name-first-line[href="#${SENDER_ID}"]`)?.textContent).toBe('Alice');
    if(withRank) {
      const sender = name.querySelector('.title-flex.name-first-line')!;
      expect(sender.querySelector('.bubble-name-rank')?.textContent).toBe('Moderator');
      expect(sender.querySelector('.bubble-name-boosts')?.textContent).toContain('2');
    }
  });

  test('a name that fails to render does not end the wait for the bubble\'s other loads', async() => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const {loads} = await renderGroupMessage();
      expect(await loads()).toBe('pending');

      pendingTitles.get(SENDER_ID)!.reject(new Error('no title'));
      expect(await loads()).toBe('fulfilled');
      expect(consoleError).toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  test.each([
    ['General in All Messages', {isForum: true, isAllMessagesForum: true}, {}, true],
    ['a topic root in All Messages', {isForum: true, isAllMessagesForum: true}, {forum_topic: true}, false],
    ['a comment on a post', {type: ChatType.Discussion, threadId: 42}, {}, false],
    ['a manual quote of the post', {type: ChatType.Discussion, threadId: 42}, {quote: true}, true],
    ['a bot topic', {isBotforum: true}, {forum_topic: true}, false],
    ['the admin log', {type: ChatType.Logs, isForum: true, isAllMessagesForum: true}, {forum_topic: true}, true]
  ] as const)('reply preview in %s', async(_name, chat, pFlags, visible) => {
    const proxy = (await import('@lib/apiManagerProxy')).default;
    const original = {_: 'message', peerId: PEER_ID, mid: 42, fromId: SENDER_ID, message: 'On Saturday', pFlags: {}} as Message.message;
    await vi.mocked(proxy.getMessageByPeerOrScheduled).withImplementation((_peerId, mid) => mid === 42 ? original : undefined, async() => {
      const {bubble} = await renderGroupMessage({
        reply_to_mid: 42,
        reply_to: {
          _: 'messageReplyHeader',
          reply_to_msg_id: 42,
          pFlags,
          quote_text: 'quote' in pFlags ? 'Saturday' : undefined
        }
      }, {chat, canForward: () => true});
      expect(!!bubble.querySelector('.reply')).toBe(visible);
    });
  });

  test('the render of a group message replying with a quote waits for the name of the one it replies to', async() => {
    const REPLIED_ID = 7 as PeerId;
    const {bubble, loads} = await renderGroupMessage({
      reply_to: {
        _: 'messageReplyHeader',
        pFlags: {quote: true},
        reply_from: {_: 'messageFwdHeader', pFlags: {}, from_id: {_: 'peerUser', user_id: REPLIED_ID.toUserId()}, date: 0},
        quote_text: 'first line\nsecond line\nthird line'
      } as any
    });

    const reply = bubble.querySelector<HTMLElement>('.reply');
    expect(reply).not.toBeNull();
    pendingTitles.get(SENDER_ID)!.resolve('Alice');
    expect(await loads()).toBe('pending');

    pendingTitles.get(REPLIED_ID)!.resolve('Bob');
    expect(await loads()).toBe('fulfilled');
    expect(reply!.textContent).toContain('Bob');
  });
});

describe('bubbleless broadcast unread', () => {
  const PEER_ID = -100 as PeerId;

  beforeEach(() => {
    peerTitle.impl = async() => 'Channel';
  });

  function makeHarness(isBubbleless: boolean) {
    const chat: any = {
      type: ChatType.Chat,
      peerId: PEER_ID,
      isBroadcast: true,
      isBubbleless,
      isOurMessage: () => false,
      isOutMessage: () => false,
      isForwardOfForward: () => false,
      canSend: () => false,
      canChooseTheme: () => false,
      getPostAuthor: (): undefined => undefined,
      getMessageByPeer: (): undefined => undefined,
      appImManager: {customEmojiSize: undefined},
      getMessage: (): undefined => undefined
    };

    return makeRenderMessageHarness(ChatBubbles, chat, {
      getRenderReadMaxId: () => Promise.resolve(0),
      onSolidMessageBodyLayout: () => {}
    });
  }

  async function renderUnreadPost(isBubbleless: boolean) {
    const message = {
      _: 'message',
      mid: 7,
      id: 7,
      peerId: PEER_ID,
      fromId: PEER_ID,
      peer_id: {_: 'peerChannel', channel_id: PEER_ID.toChatId()},
      date: 0,
      views: 1,
      pFlags: {post: true, unread: true},
      message: 'a post'
    } as any as Message.message;

    const bubble = makeMessageBubble(PEER_ID, message.mid!);
    const harness = makeHarness(isBubbleless);
    await harness.renderMessage({message, bubble, middleware: getMiddleware().get()});
    const [watched] = [...harness.unreaded.keys()] as HTMLElement[];
    return {bubble, watched, harness};
  }

  test.each([false, true])('an unread post is read by its time, at its end (without bubbles: %s)', async(isBubbleless) => {
    const {bubble, watched, harness} = await renderUnreadPost(isBubbleless);
    expect(harness.unreaded.size).toBe(1);
    expect(watched).toBe(bubble.querySelector('.time'));
    expect(harness.unreaded.get(watched)).toBe(7);
  });
});

describe('the forward button beside a channel post', () => {
  const PEER_ID = -100 as PeerId;

  beforeEach(() => {
    peerTitle.impl = async() => 'Channel';
  });

  const makePost = (changes: Partial<Message.message> = {}) => ({
    _: 'message',
    mid: 7,
    id: 7,
    peerId: PEER_ID,
    fromId: PEER_ID,
    peer_id: {_: 'peerChannel', channel_id: PEER_ID.toChatId()},
    date: 0,
    views: 1,
    message: 'a post',
    ...changes,
    pFlags: {post: true, out: true, ...changes.pFlags}
  } as any as Message.message);

  const SENDING = {pFlags: {is_outgoing: true}} as Partial<Message.message>;
  const FAILED = {...SENDING, error: {type: 'UNKNOWN'}} as Partial<Message.message>;

  async function renderPost(changes?: Partial<Message.message>, type = ChatType.Chat, sent?: Message.message) {
    const message = makePost(changes);
    const bubble = makeMessageBubble(PEER_ID, message.mid!);
    const chat: any = {
      type,
      peerId: PEER_ID,
      isBroadcast: true,
      isOurMessage: () => false,
      isOutMessage: () => false,
      isForwardOfForward: () => false,
      fullPeer: (): undefined => undefined,
      canSend: () => false,
      canChooseTheme: () => false,
      getPostAuthor: (): undefined => undefined,
      getMessageByPeer: () => sent,
      appImManager: {customEmojiSize: undefined},
      getMessage: (): undefined => undefined
    };
    const changedMids = new Map(sent && [[message.mid!, sent.mid!]]);
    await makeRenderMessageHarness(ChatBubbles, chat, {onSolidMessageBodyLayout: () => {}, changedMids})
    .renderMessage({message, bubble, middleware: getMiddleware().get()});
    return bubble;
  }

  test('a scheduled post and one that failed to send have none, one being sent has it for later', async() => {
    expect((await renderPost()).querySelector('.forward')).not.toBeNull();
    expect((await renderPost(FAILED)).querySelector('.forward')).toBeNull();
    expect((await renderPost(undefined, ChatType.Scheduled)).querySelector('.forward')).toBeNull();

    const sending = await renderPost(SENDING);
    expect(sending.querySelector('.forward')).not.toBeNull();
    expect(sending.classList.contains('is-outgoing')).toBe(true);
  });

  test('a post the server took while it was being drawn is not left as one being sent', async() => {
    const post = await renderPost({...SENDING, mid: 7.0001}, ChatType.Chat, makePost({mid: 8, id: 8}));
    expect(post.classList.contains('is-outgoing')).toBe(false);
  });

  test.each([
    ['a sent post', undefined, 1],
    ['a post being sent', SENDING, 0],
    ['a post that failed to send', FAILED, 0]
  ])('a press on it, %s, opens the forward window only when the server has the post', async(_, changes, times) => {
    const message = makePost(changes);
    const showForwardPopup = vi.fn();
    registerHotReloadGuard({showForwardPopup});
    const bubbles = constructChatBubbles(ChatBubbles, {
      type: ChatType.Chat,
      peerId: PEER_ID,
      isPreview: false,
      selection: {isSelecting: false},
      container: document.createElement('div'),
      log: logger('test', LogTypes.None),
      getMessage: () => message
    });
    bubbles.managers = {appMessagesManager: {getMidsByMessage: async() => [message.mid]}} as any;

    const bubble = makeMessageBubble(PEER_ID, message.mid!);
    const button = document.createElement('div');
    button.classList.add('bubble-beside-button', 'forward');
    bubble.append(button);
    document.body.append(bubble);
    const event = new MouseEvent('click', {bubbles: true, cancelable: true});
    button.dispatchEvent(event);

    try {
      await bubbles.onBubblesClick(event);
      expect(showForwardPopup).toHaveBeenCalledTimes(times);
      if(times) expect(showForwardPopup.mock.calls[0][0]).toEqual({[PEER_ID]: [message.mid]});
    } finally {
      delete (hotReloadGuard as any).showForwardPopup;
    }
  });
});

describe('hidden links game card', () => {
  const PEER_ID = 5 as PeerId;

  beforeEach(() => {
    peerTitle.impl = async() => '';
  });

  function makeHarness(peerSettings: PeerSettings) {
    const playGame = vi.fn();
    const chat: any = {
      type: ChatType.Chat,
      peerId: PEER_ID,
      autoDownload: {photo: 0},
      isOurMessage: () => false,
      isOutMessage: () => false,
      isForwardOfForward: () => false,
      fullPeer: (): undefined => undefined,
      canSend: () => false,
      canChooseTheme: () => false,
      getPostAuthor: (): undefined => undefined,
      getMessageByPeer: (): undefined => undefined,
      appImManager: {customEmojiSize: undefined, playGame},
      getMessage: (): undefined => undefined
    };

    const harness = makeRenderMessageHarness(ChatBubbles, chat, {
      messageLinkPolicyState: {peerId: PEER_ID, peerSettings, forceHide: false, callbacks: new Set()},
      onSolidMessageBodyLayout: () => {}
    });

    return {harness, playGame};
  }

  async function renderGame(peerSettings: PeerSettings, changes: Partial<Message.message> = {}) {
    const message = {
      _: 'message',
      mid: 1,
      id: 1,
      peerId: PEER_ID,
      fromId: PEER_ID,
      peer_id: {_: 'peerUser', user_id: PEER_ID.toUserId()},
      date: 0,
      pFlags: {},
      message: '',
      media: {
        _: 'messageMediaGame',
        game: {_: 'game', pFlags: {}, id: '1', access_hash: '1', short_name: 'lumber', title: 'Lumberjack', description: 'Beat my score!'}
      },
      ...changes
    } as any as Message.message;

    const {harness, playGame} = makeHarness(peerSettings);
    const bubble = makeMessageBubble(PEER_ID, message.mid!);
    await harness.renderMessage({
      message,
      bubble,
      middleware: getMiddleware().get()
    });

    const card = bubble.querySelector<HTMLElement>('.webpage')!;
    const press = () => harness.dispatchWebPageClick(card, new MouseEvent('click', {bubbles: true, cancelable: true}));
    return {bubble, card, press, playGame, message, harness};
  }

  const knownSender = {_: 'peerSettings', pFlags: {}} as PeerSettings;
  const unknownSender = {_: 'peerSettings', pFlags: {report_spam: true, add_contact: true, block_contact: true}} as PeerSettings;

  test('a game\'s card plays the game', async() => {
    const {bubble, card, press, playGame, message} = await renderGame(knownSender);

    expect(card.textContent).toContain('Lumberjack');
    expect(card.querySelector('.webpage-footer')).not.toBeNull();
    expect(bubble.dataset.hiddenLinks).toBeUndefined();

    press();
    expect(playGame).toHaveBeenCalledExactlyOnceWith(message);
  });

  test.each([
    ['article', true],
    ['telegram_album', false],
    ['telegram_message', false]
  ])('a link to a page of type %s opens as an Instant View: %s', async(type, expected) => {
    const url = 'https://t.me/durov/1';
    const {card} = await renderGame(knownSender, {
      message: url,
      media: {
        _: 'messageMediaWebPage',
        pFlags: {},
        webpage: {
          _: 'webPage', pFlags: {}, id: '1', url, display_url: 't.me/durov/1', hash: 0, type, title: 'Durov',
          cached_page: {_: 'page', pFlags: {}, url, blocks: [], photos: [], documents: []}
        }
      } as any
    });

    expect(card.textContent).toContain('Durov');
    expect(card.dataset.instantView !== undefined).toBe(expected);
  });

  const articleUrl = 'https://example.com/news';
  const resizable = {pFlags: {has_large_media: true}} as const;
  test.each<[Partial<WebPage.webPage>, MessageMedia.messageMediaWebPage['pFlags'], boolean]>([
    [{}, {}, true],
    [resizable, {}, true],
    [resizable, {force_large_media: true}, false],
    [resizable, {force_small_media: true}, true],
    [{type: 'photo'}, {}, false],
    [{site_name: 'Twitter'}, {}, false],
    [{embed_url: 'https://example.com/video'}, {}, false],
    [{cached_page: {_: 'page', pFlags: {}, url: articleUrl, blocks: [], photos: [], documents: []}}, {}, false]
  ])('article thumbnail with page %j and message flags %j', async(page, pFlags, small) => {
    const {card} = await renderGame(knownSender, {
      message: articleUrl,
      media: {
        _: 'messageMediaWebPage', pFlags,
        webpage: {
          _: 'webPage', pFlags: {}, id: '1', url: articleUrl, display_url: 'example.com/news', hash: 0,
          type: 'article', title: 'Museum reopens', description: 'Read more', photo: referencePhoto('2', [1]), ...page
        }
      }
    });

    expect(card.querySelector('.webpage-preview')).not.toBeNull();
    expect(card.classList.contains('has-square-photo')).toBe(small);
  });

  test('the card of a game from a sender whose buttons are held back plays nothing', async() => {
    const {bubble, card, press, playGame} = await renderGame(unknownSender);

    expect(card.textContent).toContain('Lumberjack');
    expect(card.textContent).toContain('Beat my score!');
    expect(card.querySelector('.webpage-footer')).toBeNull();
    expect(card.tagName).toBe('DIV');
    expect(bubble.dataset.hiddenLinks).toBe('1');

    press();
    expect(playGame).not.toHaveBeenCalled();
  });

  test('a game the account sent to such a sender keeps its card', async() => {
    const {bubble, card, press, playGame} = await renderGame(unknownSender, {pFlags: {out: true}});

    expect(card.querySelector('.webpage-footer')).not.toBeNull();
    expect(bubble.dataset.hiddenLinks).toBeUndefined();

    press();
    expect(playGame).toHaveBeenCalledOnce();
  });

  test('a drawn bubble knows its buttons: an edit that changes them is not taken in place', async() => {
    const makeMarkup = (text: string) => ({
      _: 'replyInlineMarkup',
      pFlags: {},
      rows: [{_: 'keyboardInlineButtonRow', buttons: [{_: 'keyboardInlineButton', text, type: {_: 'inlineButtonTypeUrl', url: 'https://example.com'}}]}]
    }) as any;
    const {bubble, message, harness} = await renderGame(unknownSender, {reply_markup: makeMarkup('Before')});
    // a part of the bubble that takes edits itself, as a poll does
    harness.updateLocalOnEdit.set(bubble, () => {});
    harness.updateSolidMessageBody = () => false;

    expect(harness.editInPlace(bubble, {...message, reply_markup: makeMarkup('Before')})).toBe(true);
    expect(harness.editInPlace(bubble, {...message, reply_markup: makeMarkup('After')})).toBe(false);
  });

  test('a game with a text of its own is drawn again once its sender turns out unknown', () => {
    const message = {
      _: 'message',
      mid: 1,
      id: 1,
      peerId: PEER_ID,
      date: 0,
      pFlags: {},
      message: 'Beat me',
      media: {_: 'messageMediaGame', game: {_: 'game', pFlags: {}, id: '1', access_hash: '1', short_name: 'lumber', title: 'Lumberjack'}}
    } as any as Message.message;
    const bubble = makeMessageBubble(PEER_ID, message.mid!);
    document.body.append(bubble);
    const entry = {message, refreshPolicy: vi.fn()};
    const {harness, safeRenderMessage} = makeHiddenLinksRefreshHarness(ChatBubbles, {
      message,
      bubble,
      peerSettings: unknownSender,
      fields: {solidMessageBodies: new Map([[bubble, new Map([[message.mid, entry]])]])}
    });

    harness.refreshHiddenLinks(true);
    expect(safeRenderMessage).toHaveBeenCalledOnce();
    expect(bubble.dataset.hiddenLinks).toBe('1');
  });
});

describe('poll chosen options', () => {
  const MY_USER_ID = 1;
  // * what crosses between the tab and the worker is copied
  const overPort = <T>(value: T): T => structuredClone(value);

  const AUTHOR = {_: 'peerUser', user_id: 777};
  const MEMBER = {_: 'peerUser', user_id: 778};
  const GROUP = {_: 'peerChat', chat_id: 100};

  const text = (value: string) => ({_: 'textWithEntities', text: value, entities: [] as any[]});
  const answer = (label: string, byte: number) => ({_: 'pollAnswer', text: text(label), option: new Uint8Array([byte])});
  const addedAnswer = (label: string, byte: number, addedBy = AUTHOR) => ({...answer(label, byte), added_by: addedBy, date: 1790000000 + byte});

  const POLL = {
    _: 'poll',
    id: '9',
    pFlags: {multiple_choice: true as boolean | undefined, open_answers: true, revoting_disabled: true},
    question: text('Who should moderate this group?'),
    answers: [
      answer('Nobody', 1),
      addedAnswer('First', 2),
      addedAnswer('Alice', 3, MEMBER),
      addedAnswer('Bob', 4),
      addedAnswer('Last', 5)
    ],
    hash: '1'
  };

  const SINGLE_POLL: typeof POLL = {...POLL, pFlags: {...POLL.pFlags, multiple_choice: undefined}};

  const messageWith = (poll: typeof POLL, results: any = {_: 'pollResults', pFlags: {}}) => ({
    _: 'message',
    id: 5,
    pFlags: {},
    from_id: AUTHOR,
    peer_id: GROUP,
    date: 1790000000,
    message: '',
    media: {_: 'messageMediaPoll', pFlags: {}, poll, results}
  });

  const pollWithAnswers = (answers: any[], poll = POLL) => ({
    _: 'updateMessagePoll',
    poll_id: poll.id,
    poll: {...poll, answers},
    results: {_: 'pollResults', pFlags: {}}
  });

  const click = (element: Element) => element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
  // * a deleted answer's row stays, fading out, until a transitionend that jsdom never fires
  const rows = (bubble: Element) => Array.from(bubble.querySelectorAll('[data-poll-option-idx]:not(.fade-2-exit-active)'));
  const labelOf = (row: Element) => row.querySelector('.translatable-message')!.textContent;
  const fadingRow = (bubble: Element, label: string) => Array.from(bubble.querySelectorAll('[data-poll-option-idx].fade-2-exit-active'))
  .find((row) => labelOf(row) === label);
  const shown = (bubble: Element) => rows(bubble).map(labelOf);
  const ticked = (bubble: Element) => rows(bubble).filter((row) => row.querySelector('.' + checkboxStyles.checked)).map(labelOf);
  const labelOfBytes = (bytes: Uint8Array) => POLL.answers.find((answer) => compareUint8Arrays(answer.option, bytes))?.text.text;

  beforeEach(() => {
    peerTitle.impl = async() => 'Member';
  });

  afterEach(() => {
    delete (hotReloadGuard as any).rootScope;
    delete (hotReloadGuard as any).TranslatableMessageTsx;
    delete (hotReloadGuard as any).AppPollResultsTab;
    delete (hotReloadGuard as any).appSidebarRight;
  });

  async function openPoll(poll = POLL, pFlags = {}, results?: any, fields?: Partial<Message.message>) {
    const requests: {method: string, params: any}[] = [];
    const tabEvents: any = new EventListenerBase();
    const updateHandlers: Record<string, (update: any) => void> = {};

    const pollsManager: any = Object.assign(new AppPollsManager(), {
      apiManager: {invokeApi: async(method: string, params: any): Promise<void> => void requests.push({method, params})},
      apiUpdatesManager: {
        addMultipleEventsListeners: (handlers: any) => Object.assign(updateHandlers, handlers),
        processUpdateMessage: () => {}
      },
      appMessagesManager: {isEphemeralMessage: () => false, saveMessageMedia: () => {}, getMessageByPeer: () => {}},
      appPeersManager: {getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerChat', chat_id: peerId.toChatId()})},
      rootScope: {
        addEventListener: () => {},
        dispatchEvent: (name: string, payload: any) => tabEvents.dispatchEvent(name, overPort(payload))
      },
      log: () => {}
    });
    pollsManager.after();

    const pollsManagerFromTab = new Proxy({}, {
      get: (_, method: string) => async(...args: any[]) => overPort(await pollsManager[method](...overPort(args)))
    });
    const silentManager = new Proxy({}, {get: () => () => Promise.resolve(undefined)});
    const managers = new Proxy({}, {get: (_, name) => name === 'appPollsManager' ? pollsManagerFromTab : silentManager});
    registerHotReloadGuard({rootScope: Object.assign(tabEvents, {managers, myId: MY_USER_ID}), TranslatableMessageTsx});

    const message: any = structuredClone({...messageWith(poll, results), pFlags, ...fields});
    message.mid = message.id;
    message.peerId = message.peer_id.chat_id.toPeerId(true);
    message.fromId = message.from_id.user_id.toPeerId(false);
    Object.assign(message.media, pollsManager.savePoll(message.media.poll, message.media.results, message));

    const chat = {
      type: 'chat',
      peerId: message.peerId,
      peer: {_: 'chat', id: message.peerId.toChatId(), pFlags: {}, title: 'Group'},
      isLikeGroup: true,
      isAnyGroup: true,
      autoDownload: {},
      animationGroup: 'chat',
      isOurMessage: () => false,
      isOutMessage: () => false,
      isForwardOfForward: () => false,
      canSend: () => Promise.resolve(true),
      canChooseTheme: () => false,
      fullPeer: (): undefined => undefined,
      getPostAuthor: (): undefined => undefined,
      getMessageByPeer: (): undefined => undefined,
      getMessage: (): undefined => undefined,
      appImManager: {customEmojiSize: undefined as any}
    };
    const bubbles = makeRenderMessageHarness(ChatBubbles, chat, {managers, canForward: () => true});

    const bubble = makeMessageBubble(message.peerId, message.mid);
    document.body.replaceChildren(bubble);
    const {promises} = await bubbles.renderMessage({message: overPort(message), bubble, middleware: getMiddleware().get()});
    await Promise.allSettled(promises);
    await vi.waitFor(() => expect(shown(bubble)).toContain('Alice'));

    const receiveUpdate = (update: any) => updateHandlers[update._](overPort(update));
    const tick = (label: string) => click(rows(bubble).find((row) => labelOf(row) === label)!.querySelector('.' + pollStyles.clickableArea)!);
    const vote = async() => {
      click(bubble.querySelector('.' + pollStyles.footerButton)!);
      await vi.waitFor(() => expect(requests.map(({method}) => method)).toContain('messages.sendVote'));
      return requests.find(({method}) => method === 'messages.sendVote')!.params.options.map(labelOfBytes);
    };

    const votes = () => requests.filter(({method}) => method === 'messages.sendVote').map(({params}) => params.options.map(labelOfBytes));
    return {bubble, bubbles, receiveUpdate, tick, vote, votes, requests};
  }

  test.each([
    ['anonymous poll', {}, 'members voted'],
    ['public poll', {public_voters: true}, 'members voted'],
    ['quiz', {quiz: true}, 'members answered']
  ])('a single-choice %s tells how many have voted before one does and keeps the answers available', async(_name, pFlags, label) => {
    const poll = {
      ...SINGLE_POLL,
      pFlags: {...SINGLE_POLL.pFlags, open_answers: false, ...pFlags},
      answers: [answer('Nobody', 1), answer('Alice', 3)]
    };
    const {bubble, tick, votes} = await openPoll(poll, {}, {_: 'pollResults', pFlags: {}, total_voters: 17});
    const footer = bubble.querySelector('.' + pollStyles.footerButton)!;
    expect(footer.textContent).toBe(`17 ${label}`);
    expect(footer.hasAttribute('role')).toBe(false);
    expect(bubble.querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect(bubble.querySelector('[role="radio"][aria-describedby]')).toBeNull();
    expect(bubble.querySelector('.' + pollStyles.percent)).toBeNull();

    tick('Alice');
    await vi.waitFor(() => expect(votes()).toEqual([['Alice']]));
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('a poll nobody has voted in says so, one of several answers asks to choose', async() => {
    for(const [poll, total, text] of [[SINGLE_POLL, 0, 'No votes yet'], [POLL, 17, 'Select an option']] as const) {
      const {bubble} = await openPoll(poll, {}, {_: 'pollResults', pFlags: {}, total_voters: total});
      expect(bubble.querySelector('.' + pollStyles.footerButton)!.textContent).toBe(text);
    }
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  const quiz = {...SINGLE_POLL, pFlags: {...SINGLE_POLL.pFlags, open_answers: false, quiz: true}};
  const solution = 'Check the list of moderators.';
  const voteForFirst = (poll: typeof POLL, voters: number, correct?: number) => ({
    ...pollWithAnswers(poll.answers, poll),
    results: {
      _: 'pollResults',
      pFlags: {},
      total_voters: voters,
      ...(correct === undefined ? {} : {solution, solution_entities: []}),
      results: poll.answers.map(({option}, idx) => ({
        _: 'pollAnswerVoters', option, voters: idx === 0 ? voters : 0,
        pFlags: {chosen: idx === 0, correct: idx === correct}
      }))
    }
  });

  function skipOptionTransitions() {
    // jsdom never fires the transitionend that swaps in the footer label and the option editor.
    const transition = vi.spyOn(transitions, 'Transition').mockImplementation((props) => props.children);
    onTestFinished(() => transition.mockRestore());
  }

  function typeNewOption(add: Element) {
    click(add.querySelector('[role=button]')!);
    const field = add.querySelector<HTMLElement>('.' + pollStyles.inputFieldInput)!;
    getChatInputEditor(field)!.setTextWithEntities('Carol');
    field.dispatchEvent(new Event('input'));
    return field;
  }

  test('voting after dismissing the option editor does not publish its draft', async() => {
    skipOptionTransitions();
    const {bubble, tick, requests, votes} = await openPoll();
    const field = typeNewOption(bubble.querySelector('.' + pollStyles.isAddOption)!);
    appNavigationController.back('inline-message-input');
    expect(field.isConnected).toBe(false);
    tick('Alice');
    click(bubble.querySelector('.' + pollStyles.footerButton)!);
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(requests.map(({method}) => method)).toEqual(['messages.sendVote']);
    expect(votes()).toEqual([['Alice']]);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('a voter can save another option without changing the vote or opening the voter list', async() => {
    skipOptionTransitions();
    const poll = {...SINGLE_POLL, pFlags: {...SINGLE_POLL.pFlags, public_voters: true}};
    const {bubble, tick, receiveUpdate, requests, votes} = await openPoll(poll);
    const add = () => bubble.querySelector('.' + pollStyles.isAddOption);
    expect(add()).toBeTruthy();
    tick('Nobody');
    await vi.waitFor(() => expect(votes()).toEqual([['Nobody']]));
    receiveUpdate(voteForFirst(poll, 1));
    expect(add()).toBeTruthy();

    const footer = bubble.querySelector('.' + pollStyles.footerButton)!;
    expect(footer.textContent).toBe('View Votes (1)');
    typeNewOption(add()!);
    expect(footer.textContent).toBe('Save');
    appNavigationController.back('inline-message-input');
    expect(footer.textContent).toBe('View Votes (1)');
    click(add()!.querySelector('[role=button]')!);
    expect(footer.textContent).toBe('Save');
    click(footer);
    await vi.waitFor(() => expect(requests.find(({method}) => method === 'messages.addPollAnswer')?.params)
    .toMatchObject({msg_id: 5, answer: {text: text('Carol')}}));
    expect(votes()).toEqual([['Nobody']]);
    expect(footer.textContent).toBe('View Votes (1)');
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('a wrong quiz answer opens the explanation once and respects closing it', async() => {
    const {bubble, receiveUpdate, tick} = await openPoll(quiz);

    tick('Nobody');
    receiveUpdate(voteForFirst(quiz, 1, 2));
    await vi.waitFor(() => expect(bubble.textContent).toContain(solution));
    const lamp = bubble.querySelector('[aria-label="Explanation"]')!;
    expect(lamp.getAttribute('aria-expanded')).toBe('true');
    click(lamp);
    receiveUpdate(voteForFirst(quiz, 2, 2));
    expect(lamp.getAttribute('aria-expanded')).toBe('false');
    expect(bubble.textContent).not.toContain(solution);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('an answer given on another device leaves the explanation behind the lamp', async() => {
    const {bubble, receiveUpdate} = await openPoll(quiz);
    receiveUpdate(voteForFirst(quiz, 1, 2));
    expect(bubble.textContent).not.toContain(solution);
    expect(bubble.querySelector('[aria-label="Explanation"]')?.getAttribute('aria-expanded')).toBe('false');
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('a quiz answered right is saluted once, not with every vote of others', async() => {
    const {bubble, receiveUpdate, tick} = await openPoll(quiz);
    salutes.count = 0;
    tick('Nobody');
    receiveUpdate(voteForFirst(quiz, 1, 0));
    await vi.waitFor(() => expect(salutes.count).toBe(1));

    receiveUpdate(voteForFirst(quiz, 2, 0));
    receiveUpdate(voteForFirst(quiz, 3, 0));
    await pause(20);
    expect(salutes.count).toBe(1);
    expect(bubble.textContent).not.toContain(solution);
    expect(shown(bubble).length).toBe(quiz.answers.length);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('a vote that comes to an own poll on the screen is watched to be read', async() => {
    const {bubble, bubbles, receiveUpdate} = await openPoll(POLL, {out: true});
    const reobserve = bubbles.observer.reobserve = vi.fn();
    expect(bubbles.unreadedContent.has(bubble)).toBe(false);

    receiveUpdate({...pollWithAnswers(POLL.answers), results: {_: 'pollResults', pFlags: {has_unread_votes: true}}});
    await vi.waitFor(() => expect(bubbles.unreadedContent.get(bubble)).toBe(5));
    expect(reobserve).toHaveBeenCalledWith(bubble);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('a vote that comes to a poll is not watched on its forwarded copy', async() => {
    const {bubble, bubbles, receiveUpdate} = await openPoll(POLL, {out: true}, undefined, {fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: 1}});
    const reobserve = bubbles.observer.reobserve = vi.fn();

    receiveUpdate({...pollWithAnswers([...POLL.answers, addedAnswer('New', 6)]), results: {_: 'pollResults', pFlags: {has_unread_votes: true}}});
    await vi.waitFor(() => expect(shown(bubble)).toContain('New'));
    expect(reobserve).not.toHaveBeenCalled();
    expect(bubbles.unreadedContent.has(bubble)).toBe(false);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('shows the voters of the poll pressed, over those of another one, and opens no second list of the same', async() => {
    const tabs: any[] = [];
    class ResultsTab {
      pollId?: string;
      async open(message: any) {
        this.pollId = message.media.poll.id;
        tabs.push(this);
      }
    }
    const reveal = vi.fn();
    registerHotReloadGuard({
      AppPollResultsTab: ResultsTab as any,
      appSidebarRight: {
        getHistory: () => tabs,
        createTab: () => new ResultsTab(),
        reveal
      } as any
    });

    const press = async(id: string) => {
      const poll = {...POLL, id, pFlags: {...POLL.pFlags, public_voters: true, closed: true}};
      const {bubble} = await openPoll(poll as any, {}, {
        _: 'pollResults',
        pFlags: {},
        total_voters: 3,
        results: [{_: 'pollAnswerVoters', pFlags: {}, option: POLL.answers[0].option, voters: 3}]
      });
      const footer = bubble.querySelector('.' + pollStyles.footerButton)!;
      expect(footer.textContent).toContain('3');
      const revealed = reveal.mock.calls.length;
      click(footer);
      await vi.waitFor(() => expect(reveal.mock.calls.length).toBe(revealed + 1));
    };

    await press('1');
    await press('2');
    expect(tabs.map(({pollId}) => pollId)).toEqual(['1', '2']);
    await press('2');
    expect(tabs).toHaveLength(2);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test.each([
    ['above', 'First'],
    ['below', 'Last']
  ])('a tick stays on its answer when one %s it is deleted, and the vote goes to it', async(_, deleted) => {
    const {bubble, receiveUpdate, tick, vote} = await openPoll();
    tick('Alice');
    await vi.waitFor(() => expect(ticked(bubble)).toEqual(['Alice']));

    receiveUpdate(pollWithAnswers(POLL.answers.filter((answer) => answer.text.text !== deleted)));
    await vi.waitFor(() => expect(shown(bubble)).not.toContain(deleted));

    expect(ticked(bubble)).toEqual(['Alice']);
    expect(await vote()).toEqual(['Alice']);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test('the tick of a deleted answer goes with it, and does not come back on another answer given its bytes', async() => {
    const {bubble, receiveUpdate, tick} = await openPoll();
    tick('Nobody');
    tick('Alice');
    await vi.waitFor(() => expect(ticked(bubble)).toEqual(['Nobody', 'Alice']));

    const withoutAlice = POLL.answers.filter((answer) => answer.text.text !== 'Alice');
    receiveUpdate(pollWithAnswers(withoutAlice));
    await vi.waitFor(() => expect(shown(bubble)).not.toContain('Alice'));
    expect(ticked(bubble)).toEqual(['Nobody']);

    receiveUpdate(pollWithAnswers([...withoutAlice, addedAnswer('Replacement', 3)]));
    await vi.waitFor(() => expect(shown(bubble)).toContain('Replacement'));
    expect(ticked(bubble)).toEqual(['Nobody']);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test.each([
    ['several answers', POLL],
    ['one answer', SINGLE_POLL]
  ])('a press on the row of a deleted answer, fading out, is nobody\'s (%s)', async(_, poll) => {
    const {bubble, receiveUpdate, votes} = await openPoll(poll);

    receiveUpdate(pollWithAnswers(poll.answers.filter((answer) => answer.text.text !== 'First'), poll));
    await vi.waitFor(() => expect(fadingRow(bubble, 'First')).toBeTruthy());
    click(fadingRow(bubble, 'First')!.querySelector('.' + pollStyles.clickableArea)!);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(ticked(bubble)).toEqual([]);
    expect(votes()).toEqual([]);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  test.each([
    ['several answers', POLL],
    ['one answer', SINGLE_POLL]
  ])('a scheduled poll takes no vote: its id is another message\'s in the chat (%s)', async(_, poll) => {
    const {bubble, tick, votes} = await openPoll(poll, {is_scheduled: true});
    tick('Alice');
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(ticked(bubble)).toEqual([]);
    expect(votes()).toEqual([]);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);
});
