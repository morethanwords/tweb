// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {closePopups, countPopupsAsDrawn, settlePopups} from '@/tests/mocks/popupTimers';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import {setAppStateSilent} from '@stores/appState';
import rootScope from '@lib/rootScope';
import showForwardPopup from '@components/popups/forward';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import type {ForumTopic} from '@layer';

const mocks = vi.hoisted(() => ({
  selectors: [] as any[],
  copy: vi.fn(),
  toast: vi.fn(),
  send: vi.fn(),
  firstRender: undefined as Promise<void> | undefined,
  topics: [] as any[]
}));

vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: mocks.copy}));
vi.mock('@components/toast', () => ({toastNew: mocks.toast, toast: vi.fn(), hideToast: vi.fn()}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/chat/input', () => ({default: {sendMessageWithForward: mocks.send}}));
vi.mock('@components/emojiDropdownButton', () => ({default: () => ({button: document.createElement('button'), dispose: vi.fn()})}));
vi.mock('@helpers/solid/animations', () => ({default: (props: {children: any}) => props.children}));
vi.mock('@components/topPeersList', () => ({default: () => ({
  group: {container: document.createElement('div'), list: document.createElement('div')}, promise: Promise.resolve()
})}));
vi.mock('@components/foldersTabs', () => ({default: () => null}));
vi.mock('@components/appSelectPeers', async(importOriginal) => {
  const {default: AppSelectPeers} = await importOriginal<typeof import('@components/appSelectPeers')>();
  // * the choice is kept by the real one, only the rows and the loading are left out
  return {default: function(options: any) {
    const container = document.createElement('div'), heightContainer = document.createElement('div');
    container.append(heightContainer);
    options.appendTo.append(container);
    const input = document.createElement('input');
    if(options.showTopPeers) container.prepend(input);
    const selector = Object.assign(Object.create(AppSelectPeers.prototype), {
      container,
      heightContainer,
      inputSearch: options.showTopPeers ? {input} : undefined,
      selectorSearch: options.showTopPeers ? {section: {container: heightContainer}, removeChip: vi.fn()} : undefined,
      list: document.createElement('div'),
      selected: new Set(),
      changes: [],
      multiSelect: options.multiSelect,
      multiSelectWasHidden: options.multiSelect === 'hidden',
      onChange: options.onChange,
      press: (peerId: PeerId) => options.onSelect(peerId, true, {isTrusted: true}),
      load: () => options.getMoreCustom('', () => true),
      checkForTriggers: vi.fn(),
      loadFirst: vi.fn(),
      clearInput: vi.fn(),
      destroy: vi.fn()
    });
    mocks.selectors.push(selector);
    // * as the real one does, not before it is constructed
    (mocks.firstRender ?? Promise.resolve()).then(() => options.onFirstRender());
    return selector;
  }};
});

import showPickUserPopup, {showSharingPickerPopup} from '@components/popups/pickUser';
import PopupElement from '@components/popups/indexTsx';
import apiManagerProxy from '@lib/apiManagerProxy';

const FORUM = (100 as ChatId).toPeerId(true);
const DIRECT_MESSAGES = (200 as ChatId).toPeerId(true);
const PERSON = 42 as PeerId;
const FRIEND = 43 as PeerId;

const managers = {
  appPeersManager: {
    canManageDirectMessages: async(peerId: PeerId) => peerId === DIRECT_MESSAGES,
    isMonoforum: async(peerId: PeerId) => peerId === DIRECT_MESSAGES
  },
  dialogsStorage: {
    getDialogs: async() => ({dialogs: mocks.topics, isEnd: true}),
    canManageTopic: async(topic: ForumTopic.forumTopic) => !!topic.pFlags.my
  },
  monoforumDialogsStorage: {
    getDialogs: async() => ({dialogs: [] as any[], isEnd: true})
  }
} as any;

const last = () => mocks.selectors[mocks.selectors.length - 1];

async function openList(selector: any, peerId: PeerId) {
  const {length} = mocks.selectors;
  await selector.press(peerId);
  await vi.waitFor(() => expect(mocks.selectors.length).toBe(length + 1));
  await vi.waitFor(() => expect(document.querySelector('.popup-forward .animated-close-icon.state-back')).not.toBeNull());
  return last();
}

function goBack() {
  document.querySelector<HTMLElement>('.popup-forward .popup-close')!.click();
}

beforeEach(() => {
  mocks.selectors.length = mocks.topics.length = 0;
  mocks.firstRender = undefined;
  PopupElement.MANAGERS = managers;
  Object.assign(apiManagerProxy, {
    isForum: (peerId: PeerId) => peerId === FORUM,
    isBotforum: () => false,
    isMonoforum: (peerId: PeerId) => peerId === DIRECT_MESSAGES
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.querySelectorAll('.popup-forward').forEach((popup) => popup.remove());
});

function pick(options: Partial<Parameters<typeof showPickUserPopup>[0]> = {}) {
  const onSelect = vi.fn();
  const handle = showPickUserPopup({peerType: ['dialogs'], useTopics: true, multiSelect: true, managers, onSelect, ...options});
  return {handle, onSelect};
}

test.each([
  ['a topic chosen stays a topic after a look into a channel\'s direct messages', FORUM, 5, DIRECT_MESSAGES, {threadId: 5, monoforumThreadId: undefined}],
  ['a person of a channel\'s direct messages stays one after a look into a forum', DIRECT_MESSAGES, PERSON, FORUM, {threadId: undefined, monoforumThreadId: PERSON}]
])('%s', async(_, peerId, id, other, chosen) => {
  const {handle, onSelect} = pick();
  const chats = last();

  (await openList(chats, peerId)).addBatch([`${peerId}_${id}`]);
  goBack();
  await openList(chats, other);
  goBack();
  await handle.finalize();

  expect(onSelect.mock.calls[0][0]).toMatchObject([{peerId, ...chosen}]);
});

test('a choice of one that was refused does not go along with the next one', async() => {
  const sent: string[][] = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  pick({
    multiSelect: 'hidden',
    onSelect: async(chosen) => {
      sent.push(chosen.map(({key}) => key));
      throw new Error();
    }
  });

  last().addBatch([FRIEND]);
  await vi.waitFor(() => expect(last().getSelected()).toEqual([]));
  last().addBatch([PERSON]);
  await vi.waitFor(() => expect(sent).toEqual([[`${FRIEND}`], [`${PERSON}`]]));
});

test('a chat chosen while a forum\'s topics were loading is in the choice shown with them, and can leave it', async() => {
  const {handle} = pick();
  const chats = last();
  chats.addBatch([FRIEND]);
  let show!: () => void;
  mocks.firstRender = new Promise((resolve) => show = resolve);

  const opening = openList(chats, FORUM);
  await vi.waitFor(() => expect(mocks.selectors.length).toBe(2));
  chats.addBatch([PERSON]);
  chats.removeBatch([FRIEND]);
  show();

  const topics = await opening;
  expect(topics.getSelected()).toEqual([PERSON]);
  topics.removeBatch([PERSON]);
  expect(handle.getSelected()).toEqual([]);
});

test('a forum pressed twice while its topics load opens one list of them, left by one step back', async() => {
  const {handle} = pick();
  const chats = last();
  let show!: () => void;
  mocks.firstRender = new Promise((resolve) => show = resolve);
  chats.press(FORUM);
  chats.press(FORUM);
  await vi.waitFor(() => expect(mocks.selectors.length).toBe(3));
  show();

  const isInTopics = () => !!document.querySelector('.popup-forward .animated-close-icon.state-back');
  await vi.waitFor(() => expect(isInTopics()).toBe(true));
  const [, first, topics] = mocks.selectors;
  await vi.waitFor(() => expect(first.container.isConnected).toBe(false));
  topics.addBatch([`${FORUM}_5`]);
  goBack();
  expect(isInTopics()).toBe(false);
  expect(handle.getSelected()).toMatchObject([{peerId: FORUM, threadId: 5}]);
});

test('a search that finds no more topics is over, though the forum is not loaded in full', async() => {
  vi.spyOn(managers.dialogsStorage, 'getDialogs').mockResolvedValue({dialogs: [], isEnd: false});
  pick();
  await expect((await openList(last(), FORUM)).load()).resolves.toEqual({result: [], isEnd: true});
});

test('what is chosen among a forum\'s topics is told of at once', async() => {
  const onChange = vi.fn();
  const {handle} = pick({onChange});

  const topics = await openList(last(), FORUM);
  topics.addBatch([`${FORUM}_5`]);
  expect(onChange).toHaveBeenLastCalledWith(1, [{key: `${FORUM}_5`, add: true}]);
  expect(handle.getSelected()).toMatchObject([{peerId: FORUM, threadId: 5}]);
});

test('a closed topic is offered only to those who may reopen it', async() => {
  const topic = (id: number, pFlags: ForumTopic.forumTopic['pFlags']) => ({_: 'forumTopic', id, pFlags} as ForumTopic.forumTopic);
  mocks.topics.push(topic(1, {}), topic(2, {closed: true}), topic(3, {closed: true, my: true}));
  pick();

  const topics = await openList(last(), FORUM);
  await expect(topics.load()).resolves.toEqual({result: [1, 3], isEnd: true});
});

test('sharing into a forum asks for its topic', async() => {
  const onSelect = vi.fn();
  // * without the top peers: their place is by the search field, which the selector here has not
  showSharingPickerPopup({onSelect, showTopPeers: false} as Parameters<typeof showSharingPickerPopup>[0]);

  (await openList(last(), FORUM)).addBatch([`${FORUM}_5`]);
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalled());
  expect(onSelect.mock.calls[0][0]).toMatchObject([{peerId: FORUM, threadId: 5}]);
});

describe('forward comment', () => {
  countPopupsAsDrawn();
  afterEach(closePopups);

  async function openForward(onSelect?: () => void, story?: Parameters<typeof showForwardPopup>[4]) {
    vi.useFakeTimers();
    rootScope.managers = {
      apiManager: {getConfig: async() => ({message_length_max: 4096})},
      appPeersManager: {getInputPeerById: async() => ({_: 'inputPeerSelf'})},
      appMessagesManager: {getMessageByPeer: async() => ({_: 'message', pFlags: {}})}
    } as any;
    setAppStateSilent('appConfig', {} as any);
    mocks.send.mockClear().mockResolvedValue(false);
    await showForwardPopup(story ? undefined : {[PERSON]: [1]}, onSelect, undefined, undefined, story);
    await settlePopups();
    last().setMultiSelectMode('enabled');
    last().addBatch([FRIEND]);
    await settlePopups();

    const input = document.querySelector<HTMLElement>('.simple-message-input-input')!;
    const editor = getChatInputEditor(input)!;
    return {input, editor};
  }

  test.each([
    ['', 'c/300', 'LinkCopiedPrivateInfo'],
    ['publicchannel', 'publicchannel', 'LinkCopied']
  ])('Copy Link warns only for a members-only post (username "%s")', async(username, path, langPackKey) => {
    vi.useFakeTimers();
    const channel = (300 as ChatId).toPeerId(true);
    rootScope.managers = {
      apiManager: {getConfig: async() => ({message_length_max: 4096})},
      appPeersManager: {getPeerUsername: async() => username},
      appMessagesManager: {getMessageByPeer: async() => ({_: 'message', pFlags: {post: true}})}
    } as any;
    setAppStateSilent('appConfig', {} as any);
    const mid = new AppMessagesIdsManager().generateMessageId(7, channel.toChatId());
    await showForwardPopup({[channel]: [mid]});
    await settlePopups();
    document.querySelector<HTMLElement>('.popup-forward-footer-content .popup-footer-button')!.click();
    await settlePopups();
    expect(mocks.copy).toHaveBeenLastCalledWith(`https://t.me/${path}/7`);
    expect(mocks.toast).toHaveBeenLastCalledWith({langPackKey});
  });

  test.each([
    ['a forward', undefined],
    ['a shared story', {peerId: PERSON, id: 3}]
  ])('changing the recipient of %s with a comment waits for Send', async(_, story) => {
    const onSelect = vi.fn();
    const {input, editor} = await openForward(onSelect, story);
    editor.setTextWithEntities('Look');
    input.dispatchEvent(new Event('input', {bubbles: true}));
    await settlePopups();
    last().removeBatch([FRIEND]);
    last().addBatch([PERSON]);

    expect(onSelect).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(last().getSelected()).toEqual([PERSON]);
    expect(editor.getRichValue(false).value).toBe('Look');
  });
});
