import '@helpers/peerIdPolyfill';
import lastItem from '@helpers/array/lastItem';
import deferredPromise from '@helpers/cancellablePromise';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {FOLDER_ID_ALL, GENERAL_TOPIC_ID} from '@appManagers/constants';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import type {Update} from '@layer';
import type DialogsStorage from '@lib/storages/dialogs';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {createAllChatsStorage, createDialogsStorage, DIALOG_DATE as DATE, makeDialog} from '@/tests/helpers/dialogsStorage';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {makeUpdates} from '@/tests/helpers/messageSending';
import {makeMonoforumDialog, makeMonoforumDialogsStorage} from '@/tests/helpers/monoforumDialogs';

describe('forum: editing a topic', () => {
  const {peerId, mid} = makeChannelIds(1000 as ChatId);

  function setup() {
    const manager = new AppMessagesManager();
    const invokeApi = vi.fn((_method: string, _params: any) => Promise.resolve(makeUpdates()));
    Object.assign(manager as any, {
      apiManager: {invokeApi},
      apiUpdatesManager: {processUpdateMessage: vi.fn()},
      appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 1000, access_hash: '0'})}
    });

    return {manager, sent: () => lastItem(invokeApi.mock.calls)![1]};
  }

  test('the General topic is renamed without an icon', async() => {
    const {manager, sent} = setup();

    await manager.editForumTopic({peerId, topicId: GENERAL_TOPIC_ID, title: 'Lobby', iconEmojiId: 0});

    expect(sent()).toMatchObject({topic_id: 1, title: 'Lobby'});
    expect(sent()).toHaveProperty('icon_emoji_id', undefined);
  });

  test.each([
    ['none (0)', 0],
    ['an emoji', '123' as DocId]
  ])('another topic keeps the icon it is given: %s', async(_, iconEmojiId) => {
    const {manager, sent} = setup();

    await manager.editForumTopic({peerId, topicId: mid(5), title: 'News', iconEmojiId});
    expect(sent()).toMatchObject({topic_id: 5, icon_emoji_id: iconEmojiId});
  });
});

test('forum: a topic is created without a send_as, as tdesktop, iOS and Android do, and without asking for the group first', async() => {
  const {peerId} = makeChannelIds(1000 as ChatId);
  const manager = new AppMessagesManager();
  const invokeApi = vi.fn((_method: string, _params: any) => Promise.resolve({...makeUpdates(), updates: [{_: 'updateNewChannelMessage', message: {id: 7}}]}));
  const getChannelFull = vi.fn(async() => ({default_send_as: {_: 'peerChannel', channel_id: 2000}}));
  Object.assign(manager as any, {
    apiManager: {invokeApi},
    apiUpdatesManager: {processUpdateMessage: vi.fn()},
    appProfileManager: {getChannelFull},
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 1000, access_hash: '0'}), getPeerId}
  });

  expect(await manager.createForumTopic({peerId, title: 'News', iconColor: 1})).toBe(7);
  expect(invokeApi.mock.calls[0][1]).not.toHaveProperty('send_as');
  expect(getChannelFull).not.toHaveBeenCalled();
});

describe('AppMessagesManager and updateEditForumTopic', () => {
  const channelId = 5 as ChatId;
  const peerId = channelId.toPeerId(true);

  function setup(dialogsStorage?: ReturnType<typeof createDialogsStorage>) {
    const manager = new AppMessagesManager() as any;
    const topic: any = {_: 'forumTopic', id: 3, peerId, title: 'Plans', icon_emoji_id: '11', pFlags: {hidden: true}};
    const processTopicUpdate = vi.fn();
    const getForumTopicById = vi.fn();
    Object.assign(manager, {
      appPeersManager: {getPeerId: () => peerId},
      appMessagesIdsManager: {generateMessageId: (id: number, _channelId: ChatId) => _channelId === channelId ? 1000 + id : id},
      dialogsStorage: dialogsStorage || {
        getForumTopic: (_peerId: PeerId, topicId: number) => _peerId === peerId && topicId === 1003 ? topic : undefined,
        processTopicUpdate,
        getForumTopicById
      }
    });
    const scheduleHandleNewDialogs = vi.spyOn(manager, 'scheduleHandleNewDialogs').mockImplementation(() => {});
    const update = (fields: object) => manager.onUpdateEditForumTopic({_: 'updateEditForumTopic', peer: {_: 'peerChannel', channel_id: channelId}, ...fields});
    return {topic, update, processTopicUpdate, getForumTopicById, scheduleHandleNewDialogs};
  }

  test('only a title: the title changes, the icon and the flags stay', () => {
    const {topic, update, processTopicUpdate, scheduleHandleNewDialogs} = setup();
    update({topic_id: 3, title: 'Trips'});
    expect(topic).toMatchObject({title: 'Trips', icon_emoji_id: '11', pFlags: {hidden: true}});
    expect(topic.pFlags).not.toHaveProperty('closed');
    expect(processTopicUpdate).toHaveBeenCalledWith(topic, expect.objectContaining({title: 'Plans'}));
    expect(scheduleHandleNewDialogs).toHaveBeenCalledWith(topic.peerId, topic);
  });

  test('only closed: the topic closes, its title and its being hidden stay; a topic not here is not asked for', () => {
    const {topic, update, processTopicUpdate, getForumTopicById} = setup();
    update({topic_id: 3, closed: true});
    expect(topic).toMatchObject({title: 'Plans', icon_emoji_id: '11', pFlags: {hidden: true, closed: true}});
    expect(processTopicUpdate).toHaveBeenCalledTimes(1);

    update({topic_id: 3, closed: false, hidden: false});
    expect(topic.pFlags).toEqual({});

    update({topic_id: 4, title: 'Elsewhere'});
    expect(processTopicUpdate).toHaveBeenCalledTimes(2);
    expect(getForumTopicById).not.toHaveBeenCalled();
  });

  test('the open tabs are told of a topic closed or opened again, once, and not of its other changes', () => {
    const dialogsStorage = createDialogsStorage();
    const dispatchEvent = (dialogsStorage as any).rootScope.dispatchEvent = vi.fn();
    const {topic, update} = setup(dialogsStorage);
    topic.id = 1003;
    dialogsStorage.getForumTopicsCache(peerId).topics.set(topic.id, topic);
    const told = () => dispatchedEvents(dispatchEvent, 'topic_closed');

    update({topic_id: 3, title: 'Trips'});
    update({topic_id: 3, closed: false});
    expect(told()).toEqual([]);

    update({topic_id: 3, closed: true});
    update({topic_id: 3, closed: true});
    expect(told()).toEqual([{peerId, threadId: 1003}]);

    update({topic_id: 3, closed: false});
    expect(told()).toHaveLength(2);
  });

  test('a topic asked for again after its update was missed tells of having been closed', () => {
    const dialogsStorage = createDialogsStorage();
    const dispatchEvent = (dialogsStorage as any).rootScope.dispatchEvent = vi.fn();
    vi.spyOn(dialogsStorage as any, 'pushDialog').mockImplementation(() => {});
    vi.spyOn(dialogsStorage as any, 'generateIndexForDialog').mockImplementation(() => {});
    const makeTopic = (pFlags: object): any => ({...makeDialog(0), _: 'forumTopic', id: 1003, peerId, title: 'Plans', pFlags});
    dialogsStorage.getForumTopicsCache(peerId).topics.set(1003, makeTopic({}));

    dialogsStorage.saveDialog({dialog: makeTopic({closed: true})});

    expect(dispatchedEvents(dispatchEvent, 'topic_closed')).toEqual([{peerId, threadId: 1003}]);
  });

  test('a renamed topic is found by its new title and no longer by its old one', () => {
    const dialogsStorage = createDialogsStorage();
    const cache = dialogsStorage.getForumTopicsCache(peerId);
    const {topic, update} = setup(dialogsStorage);
    topic.id = 1003;
    cache.topics.set(topic.id, topic);
    cache.index.indexObject(topic.id, topic.title);

    update({topic_id: 3, title: 'Trips'});

    expect([...cache.index.search('Trips')]).toEqual([topic.id]);
    expect([...cache.index.search('Plans')]).toEqual([]);
  });

  test('the forum\'s search asked for the old title again right after the rename finds the topic no more', async() => {
    const dialogsStorage = createDialogsStorage({
      appUsersManager: {fillContacts: () => ({cached: true})},
      filtersStorage: {reloadMissingPeerIds: (): undefined => undefined}
    });
    const cache = dialogsStorage.getForumTopicsCache(peerId);
    const {topic, update} = setup(dialogsStorage);
    topic.id = 1003;
    cache.topics.set(topic.id, topic);
    cache.index.indexObject(topic.id, topic.title);
    const find = async(query: string) => {
      const {dialogs} = await dialogsStorage.getDialogs({query, filterId: peerId, forceLocal: true});
      return dialogs.map((dialog: any) => dialog.id);
    };
    expect(await find('Plans')).toEqual([topic.id]);

    update({topic_id: 3, title: 'Trips'});

    expect(await find('Plans')).toEqual([]);
  });
});

describe('reading a forum', () => {
  const peerId = (77 as ChatId).toPeerId(true);

  // getForumUnreadCount samples the first 20 topics, so the folder may have unread topics outside the sample.
  function setup(unreadTopics: number, unreadMark = true, sampled = unreadTopics) {
    const manager = new AppMessagesManager();
    const dialog = {_: 'dialog', peerId, pFlags: unreadMark ? {unread_mark: true} : {}, unread_count: 0, top_message: 10} as any;
    const invokeApi = vi.fn().mockResolvedValue(true);
    Object.assign(manager as any, {
      apiManager: {invokeApi},
      appPeersManager: {
        isForum: () => true,
        getInputDialogPeerById: () => ({_: 'inputDialogPeer', peer: {_: 'inputPeerChannel', channel_id: 77, access_hash: '0'}}),
        getDialogPeer: () => ({_: 'dialogPeer', peer: {_: 'peerChannel', channel_id: 77}})
      },
      dialogsStorage: {
        getForumUnreadCount: () => ({count: sampled, hasUnmuted: false}),
        getFolder: () => ({unreadPeerIds: new Set(unreadTopics ? [100] : [])})
      }
    });
    vi.spyOn(manager, 'getDialogOnly').mockReturnValue(dialog);
    const readForumTopic = vi.spyOn(manager as any, 'readForumTopic').mockImplementation(() => undefined);
    vi.spyOn(manager as any, 'onUpdateDialogUnreadMark').mockImplementation(() => {});

    return {manager, invokeApi, readForumTopic};
  }

  test.each([
    ['asked to read', true],
    ['toggled', undefined]
  ])('with no unread topic left, %s, clears its unread mark', async(_name, read) => {
    const {manager, invokeApi} = setup(0);

    await manager.markDialogUnread({peerId, read});

    expect(invokeApi).toHaveBeenCalledWith('messages.markDialogUnread', expect.objectContaining({unread: undefined}));
  });

  test('with an unread topic beyond the first ones, reads it rather than clearing its mark', async() => {
    const {manager, invokeApi, readForumTopic} = setup(1, true, 0);

    await manager.markDialogUnread({peerId, read: true});

    expect(readForumTopic).toHaveBeenCalledWith(peerId, 100);
    expect(invokeApi).not.toHaveBeenCalled();
  });

  test('read through, is not marked unread', async() => {
    const {manager, invokeApi} = setup(0, false);

    await manager.markDialogUnread({peerId});

    expect(invokeApi).not.toHaveBeenCalled();
  });

  test('with unread topics, reads them', async() => {
    const {manager, invokeApi, readForumTopic} = setup(1);

    await manager.markDialogUnread({peerId, read: true});

    expect(readForumTopic).toHaveBeenCalledWith(peerId, 100);
    expect(invokeApi).not.toHaveBeenCalled();
  });
});

describe('a forum switched to be shown as messages', () => {
  const CHANNEL_ID = 300;
  type TopicsUnread = Awaited<ReturnType<DialogsStorage['getForumUnreadCount']>>;

  const setup = (fields: Record<string, any>, initialTopics: TopicsUnread = {count: 0, hasUnmuted: false}) => {
    let topics: TopicsUnread | Promise<TopicsUnread> = initialTopics;
    const {storage, dates} = createAllChatsStorage();
    const forumPeerId = CHANNEL_ID.toPeerId(true);
    Object.assign((storage as any).appPeersManager, {isForum: (peerId: PeerId) => peerId === forumPeerId});
    (storage as any).appChatsManager.getChat = () => ({_: 'channel', id: CHANNEL_ID, pFlags: {megagroup: true, forum: true}});
    (storage as any).appMessagesManager.getDialogUnreadCount = AppMessagesManager.prototype.getDialogUnreadCount.bind({
      appPeersManager: (storage as any).appPeersManager,
      dialogsStorage: storage
    });
    (storage as any).getForumUnreadCount = (_peerId: PeerId, ignoreIfAsMessages?: boolean) => {
      return ignoreIfAsMessages && (storage as any).getDialogOnly(forumPeerId)?.pFlags.view_forum_as_messages ? undefined : topics;
    };
    const dispatchEvent = (storage as any).rootScope.dispatchEvent = vi.fn();

    dates.set(`${forumPeerId}_1`, DATE);
    storage.saveDialog({dialog: makeDialog(0, {peer: {_: 'peerChannel', channel_id: CHANNEL_ID}, top_message: 1, ...fields}) as any});

    return {
      forumPeerId,
      unread: () => [...storage.getFolder(FOLDER_ID_ALL).unreadPeerIds],
      unreadUnmuted: () => [...storage.getFolder(FOLDER_ID_ALL).unreadUnmutedPeerIds],
      rowsTold: () => dispatchedEvents(dispatchEvent, 'dialog_unread').map(({dialog}) => dialog.peerId),
      showAsMessages: (enabled: boolean) => (storage as any).onUpdateChannelViewForumAsMessages({_: 'updateChannelViewForumAsMessages', channel_id: CHANNEL_ID, enabled}),
      setTopics: (value: typeof topics) => topics = value
    };
  };

  test('is counted, and shown, the new way', () => {
    const {forumPeerId, unread, rowsTold, showAsMessages} = setup({unread_count: 5});
    expect(unread()).toEqual([]);

    showAsMessages(true);

    expect(unread()).toEqual([forumPeerId]);
    expect(rowsTold(), 'its row is not told').toEqual([forumPeerId]);

    showAsMessages(false);
    expect(unread()).toEqual([]);
  });

  test('stays unread by its unread mark, shown either way', () => {
    const {forumPeerId, unread, showAsMessages} = setup({unread_count: 0, pFlags: {unread_mark: true}});
    expect(unread()).toEqual([forumPeerId]);

    showAsMessages(true);
    expect(unread()).toEqual([forumPeerId]);
    showAsMessages(false);
    expect(unread()).toEqual([forumPeerId]);
  });

  test('is muted as its unread topics are, an unread mark of its own or not', () => {
    const {forumPeerId, unread, unreadUnmuted} = setup({unread_count: 3, pFlags: {unread_mark: true}}, {count: 1, hasUnmuted: false});

    expect(unread()).toEqual([forumPeerId]);
    expect(unreadUnmuted()).toEqual([]);
  });

  test('keeps the count of its messages when a count of its topics asked for before it went back to messages comes after', async() => {
    const {forumPeerId, unread, showAsMessages, setTopics} = setup({unread_count: 3, pFlags: {view_forum_as_messages: true}});
    expect(unread()).toEqual([forumPeerId]);

    const loading = deferredPromise<TopicsUnread>();
    setTopics(loading);
    showAsMessages(false);
    showAsMessages(true);
    expect(unread()).toEqual([forumPeerId]);

    loading.resolve({count: 0, hasUnmuted: false});
    await loading;
    await Promise.resolve();

    expect(unread(), 'a count of its topics took it for read').toEqual([forumPeerId]);
  });

  test('does nothing for the switch it has already taken', () => {
    const {rowsTold, showAsMessages} = setup({unread_count: 5});

    showAsMessages(false);

    expect(rowsTold()).toEqual([]);
  });
});

describe('monoforum: a thread marked unread', () => {
  const channelId = 1000 as ChatId;
  const parentPeerId = channelId.toPeerId(true);
  const threadPeerId = (1 as UserId).toPeerId(false);

  function setup(parentDialogLoaded: boolean, threadsLoaded = true) {
    const dispatchEvent = vi.fn();
    const invokeApiSingleProcess = vi.fn(() => new Promise<never>(() => {}));
    const monoforumDialogsStorage = makeMonoforumDialogsStorage({
      rootScope: {dispatchEvent},
      apiManager: {invokeApiSingleProcess},
      appPeersManager: {getInputPeerById: (): any => ({_: 'inputPeerEmpty'})}
    });
    if(threadsLoaded) {
      (monoforumDialogsStorage as any).saveDialogs({parentPeerId, dialogs: [makeMonoforumDialog(threadPeerId, 10)], count: 1});
    }

    const manager = new AppMessagesManager();
    const parentDialog = {_: 'dialog', peerId: parentPeerId, pFlags: {}} as any;
    const scheduleHandleNewDialogs = vi.fn();
    Object.assign(manager as any, {
      monoforumDialogsStorage,
      appPeersManager: {
        getPeerId,
        isMonoforum: (peerId: PeerId) => peerId === parentPeerId
      },
      rootScope: {dispatchEvent},
      scheduleHandleNewDialogs
    });
    vi.spyOn(manager, 'getDialogOnly').mockReturnValue(parentDialogLoaded ? parentDialog : undefined);

    const markThread = (unread: boolean) => (manager as any).onUpdateDialogUnreadMark({
      _: 'updateDialogUnreadMark',
      peer: {_: 'dialogPeer', peer: {_: 'peerChannel', channel_id: channelId}},
      saved_peer_id: {_: 'peerUser', user_id: threadPeerId.toUserId()},
      pFlags: unread ? {unread: true} : {}
    } as Update.updateDialogUnreadMark);

    const thread = () => monoforumDialogsStorage.getDialogByParent(parentPeerId, threadPeerId);
    return {markThread, thread, parentDialog, dispatchEvent, scheduleHandleNewDialogs, monoforumDialogsStorage, invokeApiSingleProcess};
  }

  test.each([true, false])('is marked and unmarked, the channel\'s dialog loaded: %s', (parentDialogLoaded) => {
    const {markThread, thread, parentDialog, dispatchEvent} = setup(parentDialogLoaded);

    markThread(true);
    expect(thread()!.pFlags.unread_mark).toBe(true);
    expect(dispatchEvent).toHaveBeenLastCalledWith('monoforum_dialogs_update', {dialogs: [thread()]});
    expect(parentDialog.pFlags.unread_mark).toBeUndefined();

    markThread(false);
    expect(thread()!.pFlags.unread_mark).toBeUndefined();
  });

  test('of direct messages never opened asks for nothing, then or with the messages after it', async() => {
    const {markThread, monoforumDialogsStorage, invokeApiSingleProcess} = setup(false, false);

    markThread(true);
    monoforumDialogsStorage.checkLastMessageForExistingDialog({
      _: 'message',
      peerId: parentPeerId,
      mid: 20,
      saved_peer_id: {_: 'peerUser', user_id: 2},
      pFlags: {unread: true}
    } as any);
    await Promise.resolve();
    await Promise.resolve();

    expect(invokeApiSingleProcess).not.toHaveBeenCalled();
  });

  test('the channel\'s dialog that is not loaded is still asked for', () => {
    const {markThread, scheduleHandleNewDialogs} = setup(false);

    markThread(true);
    expect(scheduleHandleNewDialogs).toHaveBeenCalledWith(parentPeerId);
  });
});
