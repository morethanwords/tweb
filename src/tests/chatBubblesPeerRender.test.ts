// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeHiddenLinksRefreshHarness, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import EventListenerBase from '@helpers/eventListenerBase';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import pollStyles from '@components/chat/bubbleParts/pollMessageContent/styles.module.scss';
import checkboxStyles from '@components/staticCheckbox.module.scss';
import '@helpers/peerIdPolyfill';
import type {Message, PeerSettings} from '@layer';

const peerTitle = vi.hoisted(() => ({
  impl: (async() => '') as (options: {peerId: PeerId}) => Promise<string>
}));
vi.mock('@components/wrappers/getPeerTitle', () => ({
  default: (options: {peerId: PeerId}) => peerTitle.impl(options)
}));
vi.mock('@components/generateTitleIcons', () => ({default: async() => ({elements: [] as HTMLElement[]})}));

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let AppPollsManager: typeof import('@appManagers/appPollsManager').AppPollsManager;
let TranslatableMessageTsx: typeof import('@components/translatableMessage').TranslatableMessageTsx;

beforeAll(async() => {
  registerHotReloadGuard({});
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  ({AppPollsManager} = await import('@appManagers/appPollsManager'));
  ({TranslatableMessageTsx} = await import('@components/translatableMessage'));
  (await import('@stores/appState')).setAppStateSilent('appConfig', {} as any);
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

  function makeHarness() {
    const chat: any = {
      type: ChatType.Chat,
      peerId: PEER_ID,
      isLikeGroup: true,
      isAnyGroup: true,
      isOurMessage: () => false,
      isOutMessage: () => false,
      isForwardOfForward: () => false,
      canSend: () => false,
      canChooseTheme: () => false,
      fullPeer: (): undefined => undefined,
      getPostAuthor: (): undefined => undefined,
      getMessageByPeer: (): undefined => undefined,
      appImManager: {customEmojiSize: undefined},
      getMessage: (): undefined => undefined
    };

    return makeRenderMessageHarness(ChatBubbles, chat, {onSolidMessageBodyLayout: () => {}});
  }

  function settled(promise: Promise<unknown>) {
    let state: 'pending' | 'fulfilled' | 'rejected' = 'pending';
    promise.then(() => state = 'fulfilled', () => state = 'rejected');
    return async() => {
      for(let i = 0; i < 10; ++i) await Promise.resolve();
      return state;
    };
  }

  async function renderGroupMessage(changes: Partial<Message.message> = {}) {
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
    const result = await makeHarness().renderMessage({
      message,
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
      messageLinkPolicyState: {peerId: PEER_ID, peerSettings, forceHide: false, callbacks: new Set()}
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
    return {bubble, card, press, playGame, message};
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

  const messageWith = (poll: typeof POLL) => ({
    _: 'message',
    id: 5,
    pFlags: {},
    from_id: AUTHOR,
    peer_id: GROUP,
    date: 1790000000,
    message: '',
    media: {_: 'messageMediaPoll', pFlags: {}, poll, results: {_: 'pollResults', pFlags: {}}}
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
  });

  async function openPoll(poll = POLL, pFlags = {}) {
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

    const message: any = structuredClone({...messageWith(poll), pFlags});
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
      getPostAuthor: (): undefined => undefined,
      getMessageByPeer: (): undefined => undefined,
      getMessage: (): undefined => undefined,
      appImManager: {customEmojiSize: undefined as any}
    };
    const bubbles = makeRenderMessageHarness(ChatBubbles, chat, {managers});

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
    return {bubble, receiveUpdate, tick, vote, votes};
  }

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
