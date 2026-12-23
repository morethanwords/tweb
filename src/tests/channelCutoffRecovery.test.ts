import {ChatFull} from '@layer';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import '@helpers/peerIdPolyfill';
import {makeLocalTranscriptionsStorages} from '@/tests/helpers/localTranscriptionsStorage';

const channelId = 50 as ChatId;
const peerId = channelId.toPeerId(true);
const generateMessageId = (id: number) => id > 0 ? 0x100000000 + id : id;
const mid = (serverId: number) => generateMessageId(serverId);

function makeMessagesManager(appProfileManager: unknown = {
  getCachedFullChat: (): undefined => undefined,
  clearBotCommands: () => {}
}): any {
  const manager = new AppMessagesManager() as any;
  Object.assign(manager, {
    rootScope: {dispatchEvent: () => {}},
    appPeersManager: {isChannel: () => true},
    appMessagesIdsManager: {generateMessageId},
    appProfileManager,
    appTranslationsManager: {resetPeerTranslationsByChannelCutoff: () => new Set<number>()},
    appWidgetsManager: {deleteWidgetStorageByChannelCutoff: () => {}},
    appStoragesManager: makeLocalTranscriptionsStorages(),
    dialogsStorage: {getForumTopicsCacheIfExists: (): undefined => undefined, clear: () => {}},
    filtersStorage: {clear: () => {}},
    monoforumDialogsStorage: {getDialogsByParentIfExists: (): undefined => undefined},
    messagesStorageByPeerId: {},
    historiesStorage: {},
    threadsStorage: {},
    searchesStorage: {},
    unreadMentions: {},
    pinnedMessages: {},
    missingMessages: new Set(),
    needSingleMessages: new Map(),
    inFlightSingleMessages: new Map(),
    richMessages: new Map(),
    richMessageRefreshes: new Map(),
    deletedMessages: new Set(),
    clearSearchCountersCache: () => {},
    flushPinnedMessagesCache: () => {},
    getDialogOnly: (): undefined => undefined,
    iterateHistoryStorages: () => {},
    onUpdateDeleteMessages: () => new Set<number>()
  });
  return manager;
}

describe('channel available_min_id cutoff recovery', () => {
  test('a cutoff learned, however it was, takes what News keeps of the channel up to it', () => {
    const manager = makeMessagesManager();
    const dropForYouByChannelCutoff = vi.fn();
    manager.appNewsManager = {dropForYouByChannelCutoff};
    manager.applyChannelAvailableMinId(channelId, 100, true);
    expect(dropForYouByChannelCutoff).toHaveBeenCalledWith(peerId, mid(100));
  });

  test('a difference-too-long clear forgets the cutoff', () => {
    const manager = makeMessagesManager();

    manager.applyChannelAvailableMinId(channelId, 100);
    expect(manager.isMessageIdUnavailableByChannelCutoff(peerId, mid(50))).toBe(true);

    manager.clear(false);
    expect(manager.isMessageIdUnavailableByChannelCutoff(peerId, mid(50))).toBe(false);
  });

  test('a cached channelFull restores the forgotten cutoff', () => {
    const profileManager = new AppProfileManager() as any;
    const fullChat = {_: 'channelFull', id: channelId, available_min_id: 100} as unknown as ChatFull.channelFull;
    const manager = makeMessagesManager(profileManager);
    Object.assign(profileManager, {
      chatsFull: {[channelId]: fullChat},
      fullExpiration: {[peerId]: Date.now() + 60_000},
      appMessagesManager: manager,
      clearBotCommands: () => {}
    });

    manager.applyChannelAvailableMinId(channelId, 100);
    manager.clear(false);
    expect(manager.isMessageIdUnavailableByChannelCutoff(peerId, mid(50))).toBe(false);

    expect(profileManager.getChannelFull(channelId)).toBe(fullChat);
    expect(manager.isMessageIdUnavailableByChannelCutoff(peerId, mid(50))).toBe(true);
    expect(manager.isMessageIdUnavailableByChannelCutoff(peerId, mid(150))).toBe(false);
  });

  test('reading the cache never lowers a cutoff an update has raised since', () => {
    const profileManager = new AppProfileManager() as any;
    const fullChat = {_: 'channelFull', id: channelId, available_min_id: 100} as unknown as ChatFull.channelFull;
    const manager = makeMessagesManager(profileManager);
    Object.assign(profileManager, {
      chatsFull: {[channelId]: fullChat},
      fullExpiration: {[peerId]: Date.now() + 60_000},
      appMessagesManager: manager,
      clearBotCommands: () => {}
    });

    manager.applyChannelAvailableMinId(channelId, 200);
    profileManager.getChannelFull(channelId);

    expect(manager.isMessageIdUnavailableByChannelCutoff(peerId, mid(150))).toBe(true);
  });

  test('a lowered cutoff makes the older messages\' transcriptions made on the device storable again', async() => {
    const manager = makeMessagesManager({getCachedFullChat: (): undefined => undefined});
    const deletions: any[] = [];
    manager.onUpdateDeleteMessages = (_update: unknown, options: unknown) => (deletions.push(options), new Set<number>());
    manager.reloadConversation = () => Promise.resolve();
    manager.messagesStorageByPeerId[peerId] = new Map([[mid(40), {}]]);
    manager.applyChannelAvailableMinId(channelId, 100, true);
    expect(deletions).toEqual([expect.objectContaining({deleteLocalTranscriptions: false})]);
    await manager.saveLocalTranscription(peerId, mid(50), {text: 'cut off'}, Date.now());
    expect(await manager.getLocalTranscription(peerId, mid(50))).toBeUndefined();

    manager.applyChannelAvailableMinId(channelId, 10, true);
    await manager.saveLocalTranscription(peerId, mid(50), {text: 'back'}, Date.now());
    await manager.saveLocalTranscription(peerId, mid(40), {text: 'loaded'}, Date.now());
    expect(await manager.getLocalTranscription(peerId, mid(50))).toEqual({text: 'back'});
    expect(await manager.getLocalTranscription(peerId, mid(40))).toEqual({text: 'loaded'});
    await manager.saveLocalTranscription(peerId, mid(5), {text: 'still cut off'}, Date.now());
    expect(await manager.getLocalTranscription(peerId, mid(5))).toBeUndefined();
  });

  test('an authoritative answer puts right a cutoff another worker left on the disk, though this worker held the same', async() => {
    const cutting = makeMessagesManager({getCachedFullChat: (): undefined => undefined});
    cutting.reloadConversation = () => Promise.resolve();
    cutting.applyChannelAvailableMinId(channelId, 100, true);
    await cutting.saveLocalTranscription(peerId, mid(50), {text: 'cut off'}, Date.now());
    expect(await cutting.getLocalTranscription(peerId, mid(50))).toBeUndefined();

    const fresh = makeMessagesManager({getCachedFullChat: (): undefined => undefined});
    fresh.appStoragesManager = cutting.appStoragesManager;
    fresh.applyChannelAvailableMinId(channelId, 0, true);
    await fresh.saveLocalTranscription(peerId, mid(50), {text: 'back'}, Date.now());
    expect(await fresh.getLocalTranscription(peerId, mid(50))).toEqual({text: 'back'});
  });
});
