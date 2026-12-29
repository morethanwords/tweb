import '@helpers/peerIdPolyfill';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import SlicedArray from '@helpers/slicedArray';
import type {Message, Update} from '@layer';
import {makeDeletingMessagesManager} from '@/tests/helpers/deletingMessagesManager';
import {createDialogsStorage} from '@/tests/helpers/dialogsStorage';
import {stubModifyMessage} from '@/tests/helpers/modifyMessageStub';
import {newChannelMessageUpdate, newMessageUpdate} from '@/tests/helpers/updatesManager';

const USER_ID = 10, CHANNEL_ID = 50, TOPIC_ID = 3;
const userPeerId = USER_ID.toPeerId(false), channelPeerId = CHANNEL_ID.toPeerId(true);

/**
 * Chats whose dialogs are not loaded. `load` is what `DialogsStorage.applyDialogs` does with the server's answer: the
 * chat or the topic is there now, with the message as the server has it, and the updates that waited are handled again
 */
function setup() {
  const {manager} = makeDeletingMessagesManager();
  const storages = new Map<PeerId, Map<number, Message.message>>();
  const dialogs = new Map<string, object>();
  const key = (peerId: PeerId, threadId?: number) => manager.getUpdateAfterReloadKey(peerId, threadId);
  const storageOf = (peerId: PeerId) => {
    if(!storages.has(peerId)) storages.set(peerId, new Map());
    return storages.get(peerId)!;
  };

  const saveMessages = (messages: Message.message[], {storage}: {storage?: Map<number, Message.message>} = {}) => {
    messages.forEach((message) => {
      const peerId = getPeerId(message.peer_id);
      const mid = manager.appMessagesIdsManager.generateMessageId(message.id, peerId === channelPeerId ? CHANNEL_ID : undefined);
      Object.assign(message, {mid, peerId});
      (storage ?? storageOf(peerId)).set(mid, message);
    });
  };

  const reloadConversation = vi.fn(), checkPendingMessage = vi.fn(), fixDialogUnreadMentionsIfNoMessage = vi.fn();
  const onConferenceInviteMessageEdit = vi.fn();
  let isReloading = true;
  Object.assign(manager, {
    rootScope: {dispatchEvent: vi.fn(), myId: 1 as PeerId},
    appPeersManager: {
      getPeerId,
      isChannel: (peerId: PeerId) => peerId === channelPeerId,
      isForum: (peerId: PeerId) => peerId === channelPeerId,
      isBotforum: () => false
    },
    appChatsManager: {isInChat: () => true, isForum: (chatId: ChatId) => chatId === CHANNEL_ID},
    appMessagesIdsManager: new AppMessagesIdsManager(),
    apiUpdatesManager: {processLocalUpdate: vi.fn(), isInitialSync: () => false},
    appGroupCallsManager: {onConferenceInviteMessageEdit, onMessagesDeleted: vi.fn()},
    appUsersManager: {forceUserOnline: vi.fn()},
    dialogsStorage: {
      getAnyDialog: (peerId: PeerId, threadId?: number) => dialogs.get(key(peerId, threadId)),
      getForumTopic: (peerId: PeerId, threadId: number) => dialogs.get(key(peerId, threadId)),
      setDialogToState: vi.fn()
    },
    getDialogOnly: (peerId: PeerId) => dialogs.get(key(peerId)),
    getThreadKey: (message: Message.message) => message.peerId === channelPeerId ? `${channelPeerId}_${TOPIC_ID}` : '',
    isMessageUnavailableByChannelCutoff: () => false,
    getHistoryMessagesStorage: storageOf,
    getHistoryStorage: () => ({history: new SlicedArray<number>(), maxId: 0}),
    threadsStorage: {},
    handleDeletedMessages: (_: PeerId, storage: Map<number, Message.message>, mids: number[]) => {
      mids.forEach((mid) => storage.delete(mid));
      return {count: 0, msgs: new Set(), byThreadKey: new Map()};
    },
    forgetDeletedReplyMarkup: vi.fn(),
    createMessageStorage: () => new Map(),
    findPeerIdByMids: (mids: number[]) => mids.some((mid) => storageOf(userPeerId).has(mid)) ? userPeerId : undefined,
    getMessageById: (mid: number) => storageOf(userPeerId).get(mid),
    isReloadingConversation: () => isReloading,
    saveMessages,
    scheduleHandleNewDialogs: vi.fn(),
    reloadConversation,
    fixDialogUnreadMentionsIfNoMessage,
    checkPendingMessage,
    updateMessageRepliesIfNeeded: vi.fn(),
    updateChatBackgroundOnNewMessage: vi.fn(),
    updateMessageContextForInserting: vi.fn(),
    mergeReplyKeyboard: () => false,
    handleNewMessage: vi.fn(),
    handleEditedMessage: vi.fn(),
    handleNotifications: vi.fn(),
    setDialogTopMessage: vi.fn(),
    releaseEditedMessageRichMedia: () => false,
    invalidateRichMessage: vi.fn(),
    forgetAnchoredEphemeralsAtMids: vi.fn()
  });
  stubModifyMessage(manager);

  const handle = (update: Update) => {
    if(update._ === 'updateEditMessage' || update._ === 'updateEditChannelMessage') manager.onUpdateEditMessage(update);
    else if(update._ === 'updateDeleteMessages' || update._ === 'updateDeleteChannelMessages') manager.onUpdateDeleteMessages(update);
    else manager.onUpdateNewMessage(update);
  };

  return {
    handle,
    reloadConversation,
    checkPendingMessage,
    fixDialogUnreadMentionsIfNoMessage,
    onConferenceInviteMessageEdit,
    failToLoad: () => isReloading = false,
    /** The history of the open chat has come with it */
    show: (update: Update.updateNewMessage) => saveMessages([update.message as Message.message]),
    texts: (peerId: PeerId) => [...storageOf(peerId).values()].map(({message}) => message),
    load(peerId: PeerId, {threadId, message}: {threadId?: number, message?: Message.message} = {}) {
      if(message) saveMessages([message]);
      dialogs.set(key(peerId, threadId), {peerId});
      const queue: Set<Update> = manager.newUpdatesAfterReloadToHandle[key(peerId, threadId)] ?? new Set();
      [...queue].forEach((update) => {
        queue.delete(update);
        handle(update);
      });
    }
  };
}

const fromUser = (message: string, id = 7) => newMessageUpdate(USER_ID, id, 1, {message});
const fromChannel = (message: string, id = 7) => newChannelMessageUpdate(CHANNEL_ID, id, 1, {message});
const edited = (update: Update.updateNewMessage | Update.updateNewChannelMessage): Update => ({
  _: update._ === 'updateNewMessage' ? 'updateEditMessage' : 'updateEditChannelMessage',
  message: update.message,
  pts: 2,
  pts_count: 1
});

describe('a new message that waits for its chat to load', () => {
  test('is shown as it was edited meanwhile, by the last of the edits', () => {
    const {handle, load, texts} = setup();
    handle(fromUser('Processing…'));
    handle(edited(fromUser('Almost')));
    handle(edited(fromUser('Done')));

    load(userPeerId, {message: fromUser('Done').message as Message.message});
    expect(texts(userPeerId)).toEqual(['Done']);
  });

  test('is shown as edited when the chat came as it was before the edit', () => {
    const {handle, load, texts} = setup();
    handle(fromUser('Processing…'));
    handle(edited(fromUser('Done')));

    load(userPeerId, {message: fromUser('Processing…').message as Message.message});
    expect(texts(userPeerId)).toEqual(['Done']);
  });

  test('does not come back once deleted, and the chat is asked for again', () => {
    const {handle, load, texts, reloadConversation} = setup();
    handle(fromUser('Deleted'));
    handle(fromUser('Kept', 8));
    handle({_: 'updateDeleteMessages', messages: [7], pts: 3, pts_count: 1});
    expect(reloadConversation).toHaveBeenCalledWith(userPeerId);

    load(userPeerId);
    expect(texts(userPeerId)).toEqual(['Kept']);
  });

  test.each([
    ['a channel', {_: 'updateDeleteChannelMessages', channel_id: CHANNEL_ID, messages: [7], pts: 3, pts_count: 1}, ['In private'], []],
    ['a private chat', {_: 'updateDeleteMessages', messages: [7], pts: 3, pts_count: 1}, [], ['In the channel']]
  ] as [string, Update, string[], string[]][])('stays when the one of the same number is deleted in %s', (_, deletion, inPrivate, inChannel) => {
    const {handle, load, texts} = setup();
    handle(fromUser('In private'));
    handle(fromChannel('In the channel'));
    handle(deletion);

    load(userPeerId);
    load(channelPeerId);
    expect(texts(userPeerId)).toEqual(inPrivate);
    expect(texts(channelPeerId)).toEqual(inChannel);
  });

  test('settles the bubble it was sent from, though deleted meanwhile', () => {
    const {handle, load, texts, checkPendingMessage} = setup();
    handle(fromUser('Sent and deleted'));
    handle({_: 'updateDeleteMessages', messages: [7], pts: 3, pts_count: 1});

    load(userPeerId);
    expect(checkPendingMessage.mock.calls.map(([{message}]) => message)).toEqual(['Sent and deleted']);
    expect(texts(userPeerId)).toEqual([]);
  });

  test('is edited after its neighbour in the album has gone', () => {
    const {handle, load, texts} = setup();
    handle(fromUser('First'));
    handle(fromUser('Second', 8));
    handle({_: 'updateDeleteMessages', messages: [7], pts: 3, pts_count: 1});
    handle(edited(fromUser('Alone', 8)));

    load(userPeerId);
    expect(texts(userPeerId)).toEqual(['Alone']);
  });

  test('has its chat asked for again by an edit when the first request failed', () => {
    const {handle, failToLoad, fixDialogUnreadMentionsIfNoMessage} = setup();
    handle(fromUser('Processing…'));
    handle(edited(fromUser('Almost')));
    expect(fixDialogUnreadMentionsIfNoMessage).not.toHaveBeenCalled();

    failToLoad();
    handle(edited(fromUser('Done')));
    expect(fixDialogUnreadMentionsIfNoMessage).toHaveBeenCalledWith(expect.objectContaining({peerId: userPeerId, force: true}));
  });

  test('tells the call at once that the one invited has declined', () => {
    const {handle, onConferenceInviteMessageEdit} = setup();
    handle(fromUser('Invitation'));
    const declined = edited(fromUser('Declined')) as Update.updateEditMessage;
    handle(declined);
    expect(onConferenceInviteMessageEdit).toHaveBeenCalledWith(declined.message);
  });

  test('is edited at once where it is seen already: the chat may fail to load', () => {
    const {handle, show, texts} = setup();
    handle(fromUser('Processing…'));
    show(fromUser('Processing…'));
    handle(edited(fromUser('Done')));
    expect(texts(userPeerId)).toEqual(['Done']);
  });

  test('takes an edit made here and one from the server, one after the other', () => {
    const {handle, load, texts} = setup();
    handle(fromChannel('Processing…'));
    handle({...edited(fromChannel('Local')), _: 'updateEditMessage'} as Update);
    handle(edited(fromChannel('Done')));

    load(channelPeerId);
    expect(texts(channelPeerId)).toEqual(['Done']);
  });
});

test('a message of a topic that is not loaded stays as edited once the topic is', () => {
  const {handle, load, texts} = setup();
  load(channelPeerId);
  handle(fromChannel('Processing…'));
  handle(edited(fromChannel('Done')));
  expect(texts(channelPeerId)).toEqual(['Done']);

  load(channelPeerId, {threadId: TOPIC_ID});
  expect(texts(channelPeerId)).toEqual(['Done']);
});

test('the topics of a bot have what waited for them handled once they load', () => {
  const ids = new AppMessagesIdsManager();
  const storage = createDialogsStorage() as any;
  const waiting = fromUser('In a topic');
  const queues: {[key: string]: Set<Update>} = {[`${userPeerId}_${TOPIC_ID}`]: new Set([waiting])};
  const saveUpdate = vi.fn();
  Object.assign(storage, {
    appMessagesIdsManager: ids,
    apiUpdatesManager: {saveUpdate},
    appMessagesManager: {
      saveApiResult: vi.fn(),
      pendingTopMsgs: {},
      newUpdatesAfterReloadToHandle: queues,
      getUpdateAfterReloadKey: (peerId: PeerId, threadId?: number) => peerId + (threadId ? '_' + threadId : '')
    },
    getDialogPeerId: () => userPeerId,
    processTopics: vi.fn(),
    saveDialog: () => true
  });

  storage.applyDialogs({
    _: 'messages.forumTopics', pFlags: {}, count: 1, messages: [], chats: [], users: [],
    topics: [{_: 'forumTopic', pFlags: {}, id: TOPIC_ID, top_message: 7}]
  }, userPeerId);
  expect(saveUpdate).toHaveBeenCalledWith(waiting);
  expect(queues).toEqual({});
});
