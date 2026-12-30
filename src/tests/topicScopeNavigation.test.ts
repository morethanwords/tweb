// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';

import {AppImManager} from '@lib/appImManager';
import apiManagerProxy from '@lib/apiManagerProxy';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import {LEFT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';
import makeSilentLogger from '@/tests/helpers/silentLogger';

const prototype = AppImManager.prototype as any;
const FORUM = (100 as ChatId).toPeerId(true);

type Place = {threadId?: number, monoforumThreadId?: PeerId};

function makeHost(under: Place) {
  const makeChat = (type: ChatType, place: Place) => ({
    peerId: FORUM,
    type,
    ...place,
    setPeer: vi.fn(async(_options: any) => ({cached: false, promise: Promise.resolve()}))
  });
  const root = makeChat(ChatType.Chat, under);
  const inner = makeChat(ChatType.Pinned, under);
  const host = {
    managers: {appMessagesManager: {markDialogUnread: vi.fn(async() => {})}},
    peersAskedFor: 0,
    chats: [root, inner],
    get chat() {
      return host.chats[host.chats.length - 1];
    },
    setPeer: prototype.setPeer,
    isSamePeer: prototype.isSamePeer,
    getPeerMigratedTo: (): undefined => undefined,
    appChatBackground: {getReadyPromise: () => Promise.resolve()},
    selectTab: vi.fn(),
    chatsSelectTab: vi.fn(),
    spliceChats: vi.fn()
  };
  return {host, root};
}

describe('a message in a group that became a supergroup', () => {
  const {channelId, idsManager, mid} = makeChannelIds(FORUM.toChatId());
  const group = (50 as ChatId).toPeerId(true);
  const oldChat = {
    _: 'chat', id: group.toChatId(), pFlags: {deactivated: true},
    migrated_to: {_: 'inputChannel', channel_id: channelId, access_hash: '1'}
  };

  beforeEach(() => {
    vi.mocked(apiManagerProxy.getChat).mockImplementation((id) => (id === oldChat.id ?
      oldChat : {_: 'channel', id: channelId, pFlags: {megagroup: true}}) as any);
  });
  afterEach(() => {
    vi.mocked(apiManagerProxy.getChat).mockReset();
  });

  test.each([
    ['setInnerPeer', {peerId: group, lastMsgId: 37}, group],
    ['setPeer', {peerId: group, lastMsgId: 37}, group],
    ['setInnerPeer', {peerId: FORUM, lastMsgId: 37, lastMsgPeerId: group}, group],
    ['setInnerPeer', {peerId: group, lastMsgId: mid(37)}, FORUM]
  ] as const)('%s opens the supergroup at the original message %o', async(method, target, owner) => {
    const {host, root} = makeHost({});
    host.chats.pop();
    host.getPeerMigratedTo = prototype.getPeerMigratedTo;
    await prototype[method].call(host, {...target});
    const [opened] = root.setPeer.mock.lastCall!;
    expect(opened.peerId).toBe(FORUM);
    expect(opened.lastMsgPeerId ?? opened.peerId).toBe(owner);
    expect(opened.lastMsgId).toBe(target.lastMsgId);
  });

  test('a link to the old group keeps the original message', async() => {
    const setInnerPeer = vi.fn();
    const managers = {
      appMessagesIdsManager: idsManager,
      appChatsManager: {getChat: apiManagerProxy.getChat}
    };
    await prototype.op.call({managers, setInnerPeer}, {peer: oldChat, lastMsgId: 37});
    expect(setInnerPeer).toHaveBeenCalledWith(expect.objectContaining({peerId: FORUM, lastMsgPeerId: group, lastMsgId: 37}));
  });
});

test.each([true, false])('picking the chat underneath saves the position of the topic above it only once loaded (loaded: %s)', async(peerChanged) => {
  const {host} = makeHost({threadId: 5});
  const position = {mids: [180, 179, 178], top: 135};
  const topic = Object.assign(host.chat, {
    type: ChatType.Chat, threadId: 6, peerChanged,
    bubbles: {getScrollPosition: () => ({...position})}
  });
  const manager = Object.assign(host, {
    saveChatPosition: prototype.saveChatPosition,
    chatPositions: {} as Record<string, unknown>,
    log: makeSilentLogger()
  });
  await manager.setPeer({peerId: FORUM, type: ChatType.Chat, threadId: 5});
  expect(manager.chats).toHaveLength(1);
  expect(prototype.getChatSavedPosition.call(manager, topic)).toEqual(peerChanged ? position : undefined);
});

describe('a chat picked in the list while pinned messages are open over another', () => {
  const open = (host: any, place: Place & {lastMsgId?: number}) =>
    host.setPeer({peerId: FORUM, type: ChatType.Chat, ...place});

  test('opens the other topic', async() => {
    const {host, root} = makeHost({threadId: 5});
    await open(host, {threadId: 6});
    expect(root.setPeer).toHaveBeenCalledWith(expect.objectContaining({peerId: FORUM, threadId: 6}));
  });

  test('opens the other person of a channel\'s direct messages', async() => {
    const {host, root} = makeHost({monoforumThreadId: 7 as PeerId});
    await open(host, {monoforumThreadId: 8 as PeerId});
    expect(root.setPeer).toHaveBeenCalledWith(expect.objectContaining({monoforumThreadId: 8}));
  });

  test('goes to the message found in the same topic', async() => {
    const {host, root} = makeHost({threadId: 5});
    await open(host, {threadId: 5, lastMsgId: 50});
    expect(root.setPeer).toHaveBeenCalledWith(expect.objectContaining({threadId: 5, lastMsgId: 50}));
    // the column and the background are of the chat under again
    expect(host.spliceChats).toHaveBeenCalledWith(0, true, true, expect.anything());
  });

  test('only comes back to the same topic', async() => {
    const {host, root} = makeHost({threadId: 5});
    await open(host, {threadId: 5});
    expect(root.setPeer).not.toHaveBeenCalled();
    expect(host.spliceChats).toHaveBeenCalledTimes(1);
  });
});

describe('a chat left open under the list on a phone', () => {
  const {activeScreen} = mediaSizes;
  beforeEach(() => {
    mediaSizes.activeScreen = ScreenSize.mobile;
    document.body.classList.add(LEFT_COLUMN_ACTIVE_CLASSNAME);
  });
  afterEach(() => {
    mediaSizes.activeScreen = activeScreen;
    document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
  });

  const open = async(options: {lastMsgId?: number}) => {
    const {host, root} = makeHost({});
    host.chats.pop();
    await host.setPeer({peerId: FORUM, type: ChatType.Chat, ...options});
    return {host, root};
  };

  test('goes to the message of a notification', async() => {
    const {root} = await open({lastMsgId: 50});
    expect(root.setPeer).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: 50}));
  });

  test('is shown at once when its pinned messages are open over it', async() => {
    const {host, root} = makeHost({});
    await host.setPeer({peerId: FORUM, type: ChatType.Chat});
    expect(host.spliceChats).toHaveBeenCalledTimes(1);
    expect(root.setPeer).not.toHaveBeenCalled();
    expect(host.selectTab).toHaveBeenCalledTimes(1);
  });

  test('is shown as it was left when it is picked in the list', async() => {
    const {host, root} = await open({});
    expect(root.setPeer).not.toHaveBeenCalled();
    expect(host.selectTab).toHaveBeenCalledTimes(1);
  });
});
