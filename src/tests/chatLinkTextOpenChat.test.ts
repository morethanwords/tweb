// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';

import {AppImManager} from '@lib/appImManager';
import {LEFT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeUser} from '@/tests/helpers/contactsManager';
import {makeDialog} from '@/tests/helpers/dialogsStorage';

const prototype = AppImManager.prototype as any;
const USER_PEER_ID = (42 as UserId).toPeerId(false);
const OTHER_USER_PEER_ID = (43 as UserId).toPeerId(false);
const ENTITIES = [{_: 'messageEntityBold', offset: 0, length: 5}];

function makeHost(openPeerId: PeerId, openThreadId?: number) {
  const chat = {
    peerId: openPeerId,
    threadId: openThreadId,
    type: ChatType.Chat,
    setPeer: vi.fn(async() => ({cached: false, promise: Promise.resolve()}))
  };

  return {
    managers: {appDraftsManager: {setDraft: vi.fn()}, appMessagesManager: {markDialogUnread: vi.fn(async() => {})}},
    chat,
    chats: [chat],
    peersAskedFor: 0,
    isSamePeer: prototype.isSamePeer,
    getPeerMigratedTo: (): undefined => undefined,
    appChatBackground: {getReadyPromise: () => Promise.resolve()},
    selectTab: vi.fn(),
    chatsSelectTab: vi.fn(),
    spliceChats: vi.fn()
  };
}

async function setPeerUnderChatList(host: ReturnType<typeof makeHost>, options: object) {
  const {activeScreen} = mediaSizes;
  mediaSizes.activeScreen = ScreenSize.mobile;
  document.body.classList.add(LEFT_COLUMN_ACTIVE_CLASSNAME);
  try {
    await prototype.setPeer.call(host, options);
  } finally {
    mediaSizes.activeScreen = activeScreen;
  }
}

afterEach(() => {
  document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
  vi.clearAllMocks();
});

describe('a link with a message to write', () => {
  test('puts it, with its formatting, into the draft of the chat that is already open', async() => {
    const host = makeHost(USER_PEER_ID);
    await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat, text: 'hello', entities: ENTITIES});

    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledTimes(1);
    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledWith(USER_PEER_ID, undefined, 'hello', ENTITIES);
  });

  test('puts it there too when the open chat is only brought back into view (a narrow window)', async() => {
    const host = makeHost(USER_PEER_ID);
    await setPeerUnderChatList(host, {peerId: USER_PEER_ID, type: ChatType.Chat, text: 'hello'});

    expect(host.chat.setPeer).not.toHaveBeenCalled();
    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledWith(USER_PEER_ID, undefined, 'hello', undefined);
  });

  test('puts it into the draft of the open topic (a bot\'s chat with topics), not of the chat it is in', async() => {
    const peerId = (77 as UserId).toPeerId(false);
    const host = makeHost(peerId, 5);
    await prototype.setPeer.call(host, {peerId, threadId: 5, type: ChatType.Chat, text: 'hello'});

    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledWith(peerId, 5, 'hello', undefined);
  });

  test('leaves a chat that opens to its input, which takes the text as it is built', async() => {
    const host = makeHost(OTHER_USER_PEER_ID);
    await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat, text: 'hello'});

    expect(host.chat.setPeer).toHaveBeenCalledWith(expect.objectContaining({peerId: USER_PEER_ID, text: 'hello'}));
    expect(host.managers.appDraftsManager.setDraft).not.toHaveBeenCalled();
  });

  test.each([
    ['group', (100 as ChatId).toPeerId(true)],
    ['channel', (200 as ChatId).toPeerId(true)]
  ])('leaves the open %s\'s field as it is', async(_, peerId) => {
    const host = makeHost(peerId);
    await prototype.setPeer.call(host, {peerId, type: ChatType.Chat, text: 'hello'});

    expect(host.managers.appDraftsManager.setDraft).not.toHaveBeenCalled();
  });

  test.each([['the open chat', USER_PEER_ID], ['a chat that opens', OTHER_USER_PEER_ID]])('asks no bot named at its start, in %s', async(_, openPeerId) => {
    const host = makeHost(openPeerId);
    await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat, text: '@somebot hello', entities: [{_: 'messageEntityBold', offset: 9, length: 5}]});

    const text = ' @somebot hello', entities = [{_: 'messageEntityBold', offset: 10, length: 5}];
    if(openPeerId === USER_PEER_ID) {
      expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledWith(USER_PEER_ID, undefined, text, entities);
    } else {
      expect(host.chat.setPeer).toHaveBeenCalledWith(expect.objectContaining({text, entities}));
    }
  });

  test('writes nothing when the link has no text', async() => {
    const host = makeHost(USER_PEER_ID);
    await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat});

    expect(host.managers.appDraftsManager.setDraft).not.toHaveBeenCalled();
  });
});

test.each([
  ['did not finish: it is set again', false, 1],
  ['finished: it is only brought back into view', true, 0]
])('a chat pressed again in the list over it (a narrow window) whose opening %s', async(_, peerChanged, times) => {
  const host = makeHost(USER_PEER_ID);
  Object.assign(host.chat, {peerChanged});
  await setPeerUnderChatList(host, {peerId: USER_PEER_ID, type: ChatType.Chat});
  expect(host.chat.setPeer).toHaveBeenCalledTimes(times);
});

describe('a chat marked unread while still open', () => {
  const getClient = useOfflineTestClient();

  test.each(['beside', 'behind'])('picking it again %s the list clears only the mark', async(where) => {
    const {apiManager, managers} = getClient();
    const {appMessagesManager, appUsersManager, dialogsStorage} = managers;
    const peerId = where === 'beside' ? USER_PEER_ID : OTHER_USER_PEER_ID;
    appUsersManager.saveApiUsers([makeUser(peerId.toUserId(), 'Chat')]);
    dialogsStorage.saveDialog({dialog: makeDialog(peerId, {top_message: 11, read_inbox_max_id: 11, folder_id: 0})});
    const invoke = vi.spyOn(apiManager, 'invokeApi').mockResolvedValue(true);
    onTestFinished(() => invoke.mockRestore());
    await appMessagesManager.markDialogUnread({peerId});
    expect(dialogsStorage.getFolder(0).unreadPeerIds.has(peerId)).toBe(true);
    invoke.mockClear();

    const host = makeHost(peerId);
    Object.assign(host, {managers});
    // A scroll to an already mounted message returns null from ChatBubbles.setPeer.
    const setPeer = vi.fn(async() => null);
    Object.assign(host.chat, {peerChanged: true, setPeer});
    const options = {peerId, type: ChatType.Chat};
    const pickChat = () => where === 'behind' ? setPeerUnderChatList(host, options) : prototype.setPeer.call(host, options);
    await pickChat();

    expect(setPeer).toHaveBeenCalledTimes(where === 'behind' ? 0 : 1);
    expect(dialogsStorage.getFolder(0).unreadPeerIds.has(peerId)).toBe(false);
    await pickChat();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('messages.markDialogUnread', expect.objectContaining({unread: undefined}));
  });
});
