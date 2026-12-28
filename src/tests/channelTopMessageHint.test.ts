import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import {createDifferenceManager} from '@/tests/helpers/updatesManager';
import {createAllChatsStorage} from '@/tests/helpers/dialogsStorage';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {Update} from '@layer';

describe('updateChannelTooLong names the channel\'s last message', () => {
  const {channelId, peerId, idsManager, mid} = makeChannelIds();

  function setup(options: {inChat?: boolean, answer?: () => Promise<any>, cached?: any} = {}) {
    const manager = new AppMessagesManager() as any;
    const dialog: any = {_: 'dialog', peerId, top_message: mid(10), pFlags: {}};
    const invokeApi = vi.fn(options.answer ?? (async() => ({
      _: 'messages.channelMessages',
      messages: [{_: 'message', id: 20, date: 600, grouped_id: '5', peer_id: {_: 'peerChannel', channel_id: channelId}}],
      chats: [],
      users: []
    })));
    const dispatchEvent = vi.fn();
    Object.assign(manager, {
      apiManager: {invokeApi},
      appChatsManager: {isInChat: () => options.inChat ?? true, getChannelInput: () => ({_: 'inputChannel'})},
      appPeersManager: {saveApiPeers: vi.fn()},
      appMessagesIdsManager: idsManager,
      timeManager: {getServerTimeOffset: () => 100},
      dialogsStorage: {getDialogOnly: (_peerId: PeerId) => _peerId === peerId ? dialog : undefined, generateIndexForDialog: () => {}},
      rootScope: {dispatchEvent},
      hintMessagesStorage: {},
      getHistoryStorage: () => ({}),
      isMessageIdUnavailableByChannelCutoff: () => false,
      isMessageDeleted: () => false,
      getHistoryMessagesStorage: () => new Map(options.cached ? [[mid(20), options.cached]] : []),
      getMessageFromStorage: (storage: Map<number, any>, _mid: number) => storage.get(_mid)
    });
    const scheduleHandleNewDialogs = vi.spyOn(manager, 'scheduleHandleNewDialogs').mockImplementation(() => {});
    const saveMessages = vi.spyOn(manager, 'saveMessages').mockImplementation(((messages: any[], {storage}: any) => {
      messages.forEach((message) => storage.set(mid(message.id), message));
    }) as (...args: unknown[]) => void);
    vi.spyOn(manager, 'deleteMessageFromStorage').mockImplementation((storage: any, _mid: any) => storage.delete(_mid));
    const tooLong = (id?: number, date?: number) => manager.applyChannelTopMessageHint({
      _: 'updateChannelTooLong',
      channel_id: channelId,
      last_msg_id: id,
      last_msg_date: date,
      pFlags: {}
    } as Update.updateChannelTooLong);
    const settle = async() => {
      for(let i = 0; i < 4; ++i) await Promise.resolve();
    };
    const preview = () => manager.hintMessagesStorage[peerId]?.get(mid(20));

    return {manager, dialog, invokeApi, dispatchEvent, saveMessages, saveApiPeers: manager.appPeersManager.saveApiPeers, scheduleHandleNewDialogs, tooLong, settle, preview};
  }

  test('the chat list takes its date at once and its preview, kept apart from the history, once it is fetched', async() => {
    const {dialog, invokeApi, dispatchEvent, saveMessages, scheduleHandleNewDialogs, tooLong, settle, preview} = setup();
    tooLong(20, 500);

    expect(dialog).toMatchObject({top_message: mid(10), topMessageHint: mid(20), topMessageHintDate: 400});
    expect(scheduleHandleNewDialogs).toHaveBeenCalledTimes(1);
    expect(invokeApi).toHaveBeenCalledWith('channels.getMessages', {channel: {_: 'inputChannel'}, id: [{_: 'inputMessageID', id: 20}]});

    await settle();
    expect(saveMessages).toHaveBeenCalledWith([expect.anything()], {storage: expect.objectContaining({type: 'hint', key: `${peerId}_hint`})});
    expect(preview()).toBeDefined();
    expect(preview().grouped_id).toBeUndefined();
    expect(dispatchEvent).toHaveBeenCalledWith('dialogs_multiupdate', new Map([[peerId, {dialog}]]));
    expect(scheduleHandleNewDialogs).toHaveBeenCalledTimes(1);
    expect(dialog.topMessageHint).toBe(mid(20));
  });

  test('without the fields, behind the top message or for a channel left, nothing changes', () => {
    const {dialog, invokeApi, tooLong} = setup();
    tooLong();
    tooLong(10, 500);
    tooLong(5, 500);
    expect(dialog.topMessageHint).toBeUndefined();

    const left = setup({inChat: false});
    left.tooLong(20, 500);
    expect(left.dialog.topMessageHint).toBeUndefined();
    expect(invokeApi).not.toHaveBeenCalled();
  });

  test('a message already here is not fetched again', () => {
    const {invokeApi, tooLong, dialog} = setup({cached: {_: 'message', mid: mid(20)}});
    tooLong(20, 500);
    expect(dialog.topMessageHint).toBe(mid(20));
    expect(invokeApi).not.toHaveBeenCalled();
  });

  test('the hint and its preview go once the top message reaches it', async() => {
    const {manager, dialog, tooLong, settle, preview} = setup();
    tooLong(20, 500);
    await settle();
    manager.setDialogTopMessage({mid: mid(15), peerId}, dialog);
    expect(dialog.topMessageHint).toBe(mid(20));
    expect(preview()).toBeDefined();

    manager.setDialogTopMessage({mid: mid(20), peerId}, dialog);
    expect(dialog.topMessageHint).toBeUndefined();
    expect(dialog.topMessageHintDate).toBeUndefined();
    expect(preview()).toBeUndefined();
  });

  test.each([
    ['is gone', async() => ({messages: [{_: 'messageEmpty', id: 20}], chats: [] as any[], users: [] as any[]})],
    ['cannot be fetched', () => Promise.reject(new Error('FLOOD'))]
  ])('the hint goes when its message %s', async(_, answer) => {
    const {dialog, tooLong, settle, scheduleHandleNewDialogs, preview} = setup({answer});
    tooLong(20, 500);
    await settle();
    expect(dialog.topMessageHint).toBeUndefined();
    expect(scheduleHandleNewDialogs).toHaveBeenCalledTimes(2);
    expect(preview()).toBeUndefined();
  });

  test('an answer that comes after the hint went is not kept', async() => {
    const {manager, dialog, tooLong, settle, saveMessages} = setup();
    tooLong(20, 500);
    manager.clearChannelTopMessageHint(dialog);
    await settle();
    expect(saveMessages).not.toHaveBeenCalled();
  });

  test('saving the answer\'s peers first may take the hint away, and then nothing is kept', async() => {
    const {manager, dialog, tooLong, settle, saveMessages, saveApiPeers} = setup();
    saveApiPeers.mockImplementation(() => manager.clearChannelTopMessageHint(dialog));
    tooLong(20, 500);
    await settle();
    expect(saveApiPeers).toHaveBeenCalled();
    expect(saveMessages).not.toHaveBeenCalled();
  });

  test('a hint takes a channel below the list\'s loaded part into it, and leaves the pages where they were', () => {
    const {storage, save, order} = createAllChatsStorage();
    save(2, 20, 200);
    (storage as any).allDialogsLoaded[FOLDER_ID_ALL] = false;
    (storage as any).peersStorage.releasePeer = () => {};
    (storage as any).dialogsOffsetDate[FOLDER_ID_ALL] = 150;

    const old = save(1, 10, 100);
    storage.pushDialog({dialog: old, offsetDate: 100});
    expect(order()).toEqual([2]);

    old.topMessageHintDate = 300;
    storage.pushDialog({dialog: old, offsetDate: 100});
    expect(order()).toEqual([1, 2]);
    expect((storage as any).dialogsOffsetDate[FOLDER_ID_ALL]).toBe(150);
  });

  test('the chat list sorts the channel by the hint\'s date', () => {
    const {storage, save, order} = createAllChatsStorage();
    const first = save(1, 10, 100);
    save(2, 20, 200);
    expect(order()).toEqual([2, 1]);

    const dialog = storage.getDialogOnly((1).toPeerId(false))!;
    dialog.topMessageHintDate = 300;
    storage.pushDialog({dialog});
    expect(first.top_message).toBe(10);
    expect(order()).toEqual([1, 2]);
  });
});

describe('a channel difference that is all in', () => {
  function setup(result: any) {
    const dialog = {_: 'dialog', peerId: (50 as ChatId).toPeerId(true), topMessageHint: 9, pFlags: {}};
    const clearChannelTopMessageHint = vi.fn();
    const manager = createDifferenceManager(vi.fn().mockResolvedValue(result), {
      getDialogOnly: () => dialog,
      clearChannelTopMessageHint,
      handleStreamedMessageTypingUpdate: vi.fn()
    });
    manager.addChannelState(50, 10);
    return {manager, dialog, clearChannelTopMessageHint};
  }

  const difference = (final: boolean) => ({
    _: 'updates.channelDifference', pFlags: {final}, pts: 11, new_messages: [] as any[], other_updates: [] as any[], chats: [] as any[], users: [] as any[]
  });

  test.each([
    ['empty', {_: 'updates.channelDifferenceEmpty', pFlags: {final: true}, pts: 10}],
    ['with updates', difference(true)]
  ])('takes off a hint it did not bring the post of (%s)', async(_, result) => {
    const {manager, dialog, clearChannelTopMessageHint} = setup(result);
    await manager.getChannelDifference(50);
    expect(clearChannelTopMessageHint).toHaveBeenCalledWith(dialog, true);
  });

  test('a difference with more to come leaves the hint', async() => {
    const {manager, clearChannelTopMessageHint} = setup({_: 'updates.channelDifferenceEmpty', pFlags: {}, pts: 10});
    await manager.getChannelDifference(50);
    expect(clearChannelTopMessageHint).not.toHaveBeenCalled();
  });
});

describe('updateChannelTooLong asks for the difference', () => {
  test.each([
    ['right after another update of the channel', undefined, 1],
    ['when it is ahead of the channel', 11, 1],
    ['but not when the channel is there already', 10, 0]
  ])('%s', (_, pts, times) => {
    const invokeApi = vi.fn(() => new Promise<never>(() => {}));
    const manager = createDifferenceManager(invokeApi, {applyChannelTopMessageHint: vi.fn(), getDialogOnly: vi.fn()});
    manager.saveUpdate = vi.fn();
    manager.addChannelState(50, 9);
    manager.processUpdate({_: 'updateDeleteChannelMessages', channel_id: 50, messages: [1], pts: 10, pts_count: 1});
    manager.processUpdate({_: 'updateChannelTooLong', channel_id: 50, pts, pFlags: {}});
    expect(invokeApi).toHaveBeenCalledTimes(times);
  });
});
