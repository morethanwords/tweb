import '@helpers/peerIdPolyfill';
import {AppDraftsManager} from '@appManagers/appDraftsManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import deferredPromise from '@helpers/cancellablePromise';
import tsNow from '@helpers/tsNow';
import type {InputRichMessage, Message, Peer, Update} from '@layer';
import {draftMessage} from '@/tests/helpers/drafts';
import {captureDraftUpdates} from '@/tests/helpers/draftUpdates';

const PEER_ID = (42 as UserId).toPeerId(false);
const PEER = {_: 'peerUser', user_id: 42} as const;
const RECONCILE_DELAY = 2000;

async function setup({serverTimeLag = 0, monoforumId, store = {}}: {serverTimeLag?: number, monoforumId?: PeerId, store?: Record<string, unknown>} = {}) {
  const manager = new AppDraftsManager();
  const invokeApi = vi.fn(async(_method: string, _params?: unknown): Promise<unknown> => true);
  const updates = captureDraftUpdates();
  const dispatchEvent = vi.fn();

  Object.assign(manager, {
    aiTonesManager: {applyDraftChatStyle: vi.fn()},
    apiManager: {invokeApi},
    apiUpdatesManager: updates.apiUpdatesManager,
    appDocsManager: {saveDoc: (document: unknown) => document},
    appPhotosManager: {savePhoto: (photo: unknown) => photo},
    appMessagesManager: {
      getDialogOnly: () => ({}),
      assertRichMessage: async() => {},
      invokeWithRichMessageReferenceRetry: (_input: unknown, invoke: () => Promise<unknown>) => invoke(),
      resolveInputRichMessage: (input: InputRichMessage) => input
    },
    appMessagesIdsManager: new AppMessagesIdsManager(),
    appPeersManager: {
      getInputPeerById: () => ({_: 'inputPeerUser', user_id: 42, access_hash: '1'}),
      getPeerId: (peer: Peer) => peer._ === 'peerChannel' ? peer.channel_id.toPeerId(true) : (peer as Peer.peerUser).user_id.toPeerId(false),
      isChannel: (peerId: PeerId) => peerId.isAnyChat(),
      isMonoforum: (peerId: PeerId) => peerId === monoforumId
    },
    monoforumDialogsStorage: {checkPreloadedDraft: () => {}},
    appStateManager: {storage: {
      get: async(key: string) => store[key],
      set: (values: Record<string, unknown>) => Object.assign(store, structuredClone(values))
    }},
    dialogsStorage: {getDialogOnly: () => ({top_message: 1})},
    rootScope: {myId: (1 as UserId).toPeerId(false), dispatchEvent},
    timeManager: {getServerTimeOffset: () => -serverTimeLag, getServerTime: () => tsNow(true) - serverTimeLag, toServerTime: (date: number) => date - serverTimeLag}
  });

  (manager as unknown as {after(): void}).after();
  await Promise.resolve();

  const save = (message: string) => manager.syncDraft({
    peerId: PEER_ID,
    localDraft: draftMessage({date: 0, message})
  });

  const receive = (message: string, date = 0) => updates.receive({
    peer: PEER,
    draft: draftMessage({date, message})
  });

  const read = () => {
    const answer = deferredPromise<unknown>();
    invokeApi.mockImplementationOnce(() => answer);
    const reading = manager.addMissedDialogs();
    return {
      answer: (message: string, date: number) => {
        answer.resolve({_: 'updates', users: [], chats: [], updates: [
          {_: 'updateDraftMessage', peer: PEER, draft: draftMessage({date, message})}
        ]});
        return reading;
      }
    };
  };

  const text = () => manager.getDraft(PEER_ID)?.message;
  const rereads = () => invokeApi.mock.calls.filter(([method]) => method === 'messages.getAllDrafts').length;
  const announced = () => dispatchEvent.mock.calls.filter(([name]) => name === 'draft_updated').map(([, {draft}]) => draft?.message);

  const holdNoDrafts = () => invokeApi.mockImplementation(async(method: string) => {
    return method === 'messages.getAllDrafts' ? {_: 'updates', users: [], chats: [], updates: []} : true;
  });

  return {manager, invokeApi, receive, read, rereads, save, text, announced, updates, holdNoDrafts, dispatchEvent};
}

beforeEach(() => vi.useFakeTimers({now: new Date('2026-11-03T00:00:00Z')}));
afterEach(() => vi.useRealTimers());

test('leaves out what the server pushes while its own save is on its way, and reads the drafts again after', async() => {
  const {invokeApi, receive, rereads, save, text, announced} = await setup();
  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const saving = save('Mine');

  receive('From another session', tsNow(true));
  expect(text()).toBe('Mine');
  expect(announced()).toEqual(['Mine']);

  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(rereads()).toBe(0);

  request.resolve(true);
  await saving;
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(rereads()).toBe(1);
});

test('leaves out a pushed draft dated before its save ended, and takes one dated after', async() => {
  const {receive, save, text} = await setup();
  await save('Mine');
  await vi.advanceTimersByTimeAsync(60e3);
  const savedAt = tsNow(true) - 60;

  receive('Older', savedAt - 1);
  expect(text()).toBe('Mine');
  receive('Newer', savedAt + 5);
  expect(text()).toBe('Newer');
});

test('leaves the saved text alone for a read of the drafts asked for before it, however late that comes', async() => {
  const {read, save, text} = await setup();
  const reading = read();
  await save('Mine');
  await vi.advanceTimersByTimeAsync(10e3);
  await reading.answer('Before the save', tsNow(true) - 30);
  expect(text()).toBe('Mine');
});

test('leaves the saved text alone for a read under way as it saved, whatever its date, and reads again', async() => {
  const {invokeApi, read, rereads, save, text} = await setup({serverTimeLag: 10});
  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const saving = save('Mine');
  await vi.advanceTimersByTimeAsync(1e3);
  const reading = read();
  const answeredAt = tsNow(true);
  await vi.advanceTimersByTimeAsync(2e3);
  request.resolve(true);
  await saving;
  await vi.advanceTimersByTimeAsync(10e3);
  await reading.answer('Read before the save was taken', answeredAt);
  expect(text()).toBe('Mine');

  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(rereads()).toBe(2);
});

test('leaves the saved text alone for a dialog read under way as it saved', async() => {
  const {invokeApi, manager, save, text} = await setup({serverTimeLag: 10});
  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const saving = save('Mine');
  await vi.advanceTimersByTimeAsync(1e3);
  const askedAt = manager.getDraftsClock();
  const answeredAt = tsNow(true);
  await vi.advanceTimersByTimeAsync(2e3);
  request.resolve(true);
  await saving;
  await vi.advanceTimersByTimeAsync(10e3);

  const kept = manager.saveDraft({peerId: PEER_ID, draft: draftMessage({date: answeredAt, message: 'In the dialog'}), cloud: true, askedAt});
  expect(kept?.message).toBe('Mine');
  expect(text()).toBe('Mine');
  manager.saveDraft({peerId: PEER_ID, draft: undefined, cloud: true, askedAt});
  expect(text()).toBe('Mine');
});

test('lets a dialog read asked for after its save ended take the draft away', async() => {
  const {manager, save, text} = await setup();
  await save('Mine');
  await vi.advanceTimersByTimeAsync(60e3);
  manager.saveDraft({peerId: PEER_ID, draft: undefined, cloud: true, askedAt: manager.getDraftsClock()});
  expect(text()).toBeUndefined();
});

test('takes what a read asked for after its save ended brings, whatever its date', async() => {
  const {read, save, text} = await setup();
  await save('Mine');
  const reading = read();
  await reading.answer('Right after it, elsewhere', tsNow(true));
  expect(text()).toBe('Right after it, elsewhere');
});

test('waits for its saves to end before reading the drafts again', async() => {
  const {invokeApi, receive, rereads, save} = await setup();
  await save('Mine');
  receive('From another session', tsNow(true));

  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const saving = save('Still typing');
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY * 2);
  expect(rereads()).toBe(0);

  request.resolve(true);
  await saving;
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(rereads()).toBe(1);
});

test('tells whether the draft it was given is the server\'s once the save ends', async() => {
  const {invokeApi, save} = await setup();
  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const first = save('First');
  await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(1));
  const passedOver = save('Passed over');
  const last = save('Last');
  request.resolve(true);
  expect(await first).toBe(true);
  expect(await passedOver).toBe(false);
  expect(await last).toBe(true);

  invokeApi.mockRejectedValueOnce({type: 'NETWORK_BAD_REQUEST'});
  await expect(save('Failed')).rejects.toMatchObject({type: 'NETWORK_BAD_REQUEST'});
});

test('clears a draft whose clear it left out as it saved once a read of the drafts leaves it out', async() => {
  const {save, text, updates, rereads, holdNoDrafts, announced} = await setup();
  await save('Mine');
  updates.receive({peer: PEER, draft: {_: 'draftMessageEmpty', date: tsNow(true)}});
  expect(text()).toBe('Mine');

  holdNoDrafts();
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(rereads()).toBe(1);
  expect(text()).toBeUndefined();
  expect(announced()).toEqual(['Mine', undefined]);
});

test('takes a newer pushed draft after a save that took the place of a rich one still being prepared', async() => {
  const {manager, receive, save, text} = await setup();
  vi.spyOn((manager as any).appMessagesManager, 'assertRichMessage').mockReturnValueOnce(new Promise(() => {}));
  const richMessage = {_: 'inputRichMessage', pFlags: {}, blocks: []} as any as InputRichMessage.inputRichMessage;
  void manager.syncDraft({peerId: PEER_ID, localDraft: {_: 'draftMessage', pFlags: {}, date: 0, message: ''}, inputRichMessage: richMessage});
  await save('Plain, newer');

  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY * 2);
  receive('From another session', tsNow(true) + 1);
  expect(text()).toBe('From another session');
});

test('takes a newer pushed draft after a save that took the place of a rich one between its tries', async() => {
  const {manager, invokeApi, receive, save, text} = await setup();
  vi.spyOn((manager as any).appMessagesManager, 'invokeWithRichMessageReferenceRetry')
  .mockImplementationOnce(((_input: unknown, invoke: () => Promise<unknown>) => invoke().catch(() => new Promise(() => {}))) as any);
  invokeApi.mockRejectedValueOnce({type: 'FILE_REFERENCE_EXPIRED'});
  const richMessage = {_: 'inputRichMessage', pFlags: {}, blocks: []} as any as InputRichMessage.inputRichMessage;
  void manager.syncDraft({peerId: PEER_ID, localDraft: {_: 'draftMessage', pFlags: {}, date: 0, message: ''}, inputRichMessage: richMessage});
  await vi.advanceTimersByTimeAsync(0);
  await save('Plain, newer');

  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY * 2);
  receive('From another session', tsNow(true) + 1);
  expect(text()).toBe('From another session');
});

test('takes a newer pushed draft after a save that took the place of a rich one whose try was on its way', async() => {
  const {manager, invokeApi, receive, save, text} = await setup();
  vi.spyOn((manager as any).appMessagesManager, 'invokeWithRichMessageReferenceRetry')
  .mockImplementationOnce(((_input: unknown, invoke: () => Promise<unknown>) => invoke().catch(() => new Promise(() => {}))) as any);
  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const richMessage = {_: 'inputRichMessage', pFlags: {}, blocks: []} as any as InputRichMessage.inputRichMessage;
  void manager.syncDraft({peerId: PEER_ID, localDraft: {_: 'draftMessage', pFlags: {}, date: 0, message: ''}, inputRichMessage: richMessage});
  await vi.advanceTimersByTimeAsync(0);
  const newer = save('Plain, newer');
  request.reject({type: 'FILE_REFERENCE_EXPIRED'});
  await newer;

  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY * 2);
  receive('From another session', tsNow(true) + 1);
  expect(text()).toBe('From another session');
});

test('keeps a draft whose save failed when the read of the drafts asked for again leaves it out', async() => {
  const {invokeApi, receive, rereads, save, text, holdNoDrafts} = await setup();
  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const saving = save('Mine');
  receive('From another session', tsNow(true));

  request.reject({type: 'NETWORK_BAD_REQUEST'});
  await expect(saving).rejects.toMatchObject({type: 'NETWORK_BAD_REQUEST'});
  holdNoDrafts();
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(rereads()).toBe(1);
  expect(text()).toBe('Mine');
});

test('keeps a draft pushed while the read asked for again is on its way, which leaves it out', async() => {
  const {invokeApi, save, text, updates, receive} = await setup();
  await save('Mine');
  updates.receive({peer: PEER, draft: {_: 'draftMessageEmpty', date: tsNow(true)}});

  const answer = deferredPromise<unknown>();
  invokeApi.mockImplementationOnce(() => answer);
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  receive('Newer elsewhere', tsNow(true) + 5);
  expect(text()).toBe('Newer elsewhere');

  answer.resolve({_: 'updates', users: [], chats: [], updates: []});
  await vi.advanceTimersByTimeAsync(0);
  expect(text()).toBe('Newer elsewhere');
});

test('clears a monoforum thread\'s draft whose clear it left out as it saved once a read leaves it out', async() => {
  const {manager, updates, holdNoDrafts, dispatchEvent} = await setup();
  const channelId = (7 as ChatId).toPeerId(true);
  await manager.syncDraft({peerId: channelId, monoforumThreadId: PEER_ID, localDraft: draftMessage({date: 0, message: 'Mine'})});
  updates.receive({peer: {_: 'peerChannel', channel_id: 7}, saved_peer_id: PEER, draft: {_: 'draftMessageEmpty', date: tsNow(true)}});
  expect(manager.getDraft(channelId, PEER_ID)?.message).toBe('Mine');

  holdNoDrafts();
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(manager.getDraft(channelId, PEER_ID)).toBeUndefined();
  expect(dispatchEvent).toHaveBeenLastCalledWith('draft_updated', expect.objectContaining({
    peerId: channelId,
    monoforumThreadId: PEER_ID,
    draft: undefined
  }));
});

test('keeps a topic\'s draft that a read of the drafts holds, by the topic\'s id there', async() => {
  const {invokeApi, manager, updates} = await setup();
  const channelId = (7 as ChatId).toPeerId(true);
  const topicId = new AppMessagesIdsManager().generateMessageId(5, 7 as ChatId);
  await manager.syncDraft({peerId: channelId, threadId: topicId, localDraft: draftMessage({date: 0, message: 'Mine'})});
  const topicDraft = (message: string) => ({
    _: 'updateDraftMessage' as const,
    peer: {_: 'peerChannel' as const, channel_id: 7},
    top_msg_id: 5,
    draft: draftMessage({date: tsNow(true), message})
  });

  updates.receive(topicDraft('Right after it'));
  expect(manager.getDraft(channelId, topicId)?.message).toBe('Mine');
  manager.saveDraft({peerId: channelId, threadId: topicId, draft: undefined, cloud: true, askedAt: -1});
  expect(manager.getDraft(channelId, topicId)?.message).toBe('Mine');

  invokeApi.mockImplementation(async(method: string) => {
    return method === 'messages.getAllDrafts' ? {_: 'updates', users: [], chats: [], updates: [topicDraft('Right after it')]} : true;
  });
  await vi.advanceTimersByTimeAsync(RECONCILE_DELAY);
  expect(manager.getDraft(channelId, topicId)?.message).toBe('Right after it');
  expect(manager.getDraft(channelId, 5)).toBeUndefined();
});

test('answers the same draft given again while it is on its way as that save does', async() => {
  const {invokeApi, save} = await setup();
  const request = deferredPromise<unknown>();
  invokeApi.mockReturnValueOnce(request);
  const first = save('Mine');
  const again = save('Mine');
  expect(again).not.toBe(true);
  request.reject({type: 'NETWORK_BAD_REQUEST'});
  await expect(first).rejects.toMatchObject({type: 'NETWORK_BAD_REQUEST'});
  await expect(again).rejects.toMatchObject({type: 'NETWORK_BAD_REQUEST'});
  expect(invokeApi).toHaveBeenCalledTimes(1);
});

test('sends the message effect of a draft with it', async() => {
  const {invokeApi, manager} = await setup();
  await manager.syncDraft({
    peerId: PEER_ID,
    localDraft: draftMessage({date: 0, message: 'With an effect', effect: '5104841245755180586'})
  });
  expect(invokeApi).toHaveBeenCalledWith('messages.saveDraft', expect.objectContaining({effect: '5104841245755180586'}));
});

test('a draft put back only over none: a newer one stays, an empty one takes it', async() => {
  const {manager, invokeApi, receive, text} = await setup();
  const putBack = () => manager.syncDraft({
    peerId: PEER_ID,
    localDraft: draftMessage({date: 0, message: 'Taken'}),
    onlyOverEmpty: true
  });

  receive('Newer', tsNow(true));
  expect(await putBack()).toBe(false);
  expect(text()).toBe('Newer');
  expect(invokeApi.mock.calls.filter(([method]) => method === 'messages.saveDraft')).toEqual([]);

  await manager.syncDraft({peerId: PEER_ID, localDraft: {_: 'draftMessageEmpty'}});
  await putBack();
  expect(text()).toBe('Taken');
});

test('a draft put back takes the place of a reply left with no text', async() => {
  const {manager, text} = await setup();
  Object.assign((manager as any).appMessagesManager, {getMessageByPeer: (): undefined => undefined, isEphemeralMessage: () => false, isEphemeralMessageId: () => false});
  await manager.syncDraft({
    peerId: PEER_ID,
    localDraft: draftMessage({date: 0, message: '', reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: 5}})
  });
  await manager.syncDraft({peerId: PEER_ID, localDraft: draftMessage({date: 0, message: 'Taken'}), onlyOverEmpty: true});
  expect(text()).toBe('Taken');
});

describe('My Notes, the thread with oneself in Saved Messages', () => {
  const ME = (1 as UserId).toPeerId(false);
  const note = () => draftMessage({date: 0, message: 'A note'});

  test('its draft is saved as Saved Messages\' own', async() => {
    const {manager, invokeApi, dispatchEvent} = await setup();
    await manager.syncDraft({peerId: ME, threadId: ME, localDraft: note()});
    const [method, params] = invokeApi.mock.calls[0];
    expect(method).toBe('messages.saveDraft');
    expect(params).toMatchObject({message: 'A note'});
    expect(params).not.toHaveProperty('reply_to');
    expect(manager.getDraft(ME)?.message).toBe('A note');
    expect(manager.getDraft(ME, ME)?.message).toBe('A note');
    expect(dispatchEvent).toHaveBeenLastCalledWith('draft_updated', expect.objectContaining({peerId: ME, threadId: undefined}));
  });

  test('a send from it clears the draft of Saved Messages', async() => {
    const {manager, dispatchEvent} = await setup();
    await manager.syncDraft({peerId: ME, localDraft: note()});
    manager.clearDraft({peerId: ME, threadId: ME});
    expect(manager.getDraft(ME)).toBeUndefined();
    expect(dispatchEvent).toHaveBeenLastCalledWith('draft_updated', expect.objectContaining({
      peerId: ME,
      threadId: undefined,
      draft: undefined,
      force: true
    }));
  });

  test('another thread of Saved Messages is not taken for it', async() => {
    const {manager} = await setup();
    await manager.syncDraft({peerId: ME, localDraft: note()});
    manager.clearDraft({peerId: ME, threadId: PEER_ID});
    expect(manager.getDraft(ME)?.message).toBe('A note');
  });
});

test('clears a monoforum thread\'s draft when the server says it is gone', async() => {
  const monoforumId = (200 as ChatId).toPeerId(true);
  const threadId = (7 as UserId).toPeerId(false);
  const {manager, dispatchEvent, updates} = await setup({monoforumId});

  updates.receive({
    peer: {_: 'peerChannel', channel_id: 200},
    saved_peer_id: {_: 'peerUser', user_id: 7},
    draft: {_: 'draftMessage', pFlags: {}, date: 1, message: 'Hello'}
  });
  expect(manager.getDraft(monoforumId, threadId as number)?.message).toBe('Hello');
  dispatchEvent.mockClear();

  updates.receive({
    peer: {_: 'peerChannel', channel_id: 200},
    saved_peer_id: {_: 'peerUser', user_id: 7},
    draft: {_: 'draftMessageEmpty', date: 2}
  });

  expect(manager.getDraft(monoforumId, threadId as number)).toBeUndefined();
  expect(dispatchEvent).toHaveBeenCalledWith('draft_updated', expect.objectContaining({
    peerId: monoforumId,
    monoforumThreadId: threadId,
    draft: undefined
  }));
});

describe('a draft typed with no network, after a reload', () => {
  const TYPED_AFTER = 60e3;

  async function reloadUnsaved(serverTimeLag = 0) {
    const store: Record<string, unknown> = {};
    const before = await setup({store, serverTimeLag});
    const olderDate = tsNow(true);
    await vi.advanceTimersByTimeAsync(TYPED_AFTER);
    before.invokeApi.mockReturnValueOnce(deferredPromise<unknown>());
    void before.save('Typed offline');
    return {store, olderDate, after: await setup({store, serverTimeLag})};
  }

  test('stays over the older one the server has, whatever brings it', async() => {
    const {olderDate, after: {manager, receive, read, text}} = await reloadUnsaved();
    const draft = draftMessage({date: olderDate, message: 'Older'});

    manager.saveDraft({peerId: PEER_ID, draft, cloud: true});
    manager.saveDraft({peerId: PEER_ID, draft, cloud: true, askedAt: manager.getDraftsClock()});
    manager.saveDraft({peerId: PEER_ID, draft: undefined, cloud: true, askedAt: manager.getDraftsClock()});
    // * an earlier save of the same second
    manager.saveDraft({peerId: PEER_ID, draft: draftMessage({date: tsNow(true), message: 'Older'}), cloud: true, askedAt: manager.getDraftsClock()});
    receive('Older', olderDate);
    await read().answer('Older', olderDate);
    expect(text()).toBe('Typed offline');
  });

  test('stays when so much was missed that everything is read anew', async() => {
    const {olderDate, after: {manager, text}} = await reloadUnsaved();
    manager.clear();
    manager.saveDraft({peerId: PEER_ID, draft: draftMessage({date: olderDate, message: 'Older'}), cloud: true, askedAt: manager.getDraftsClock()});
    expect(text()).toBe('Typed offline');
  });

  test('gives way to a newer one from another session', async() => {
    const {after: {receive, text}} = await reloadUnsaved();
    receive('Newer', tsNow(true) + 5);
    expect(text()).toBe('Newer');
  });

  test('goes when it was sent from another device meanwhile, and stays when something else was', async() => {
    const same = 'Typed offline';
    const mine = {pFlags: {out: true}};
    // * Saved Messages carry no `out` flag
    const inSaved = {pFlags: {}, fromId: (1 as UserId).toPeerId(false)};
    for(const [message, left, sender, sentAfter, serverTimeLag] of [
      [same, undefined, mine, 5, 0],
      [same, undefined, inSaved, 5, 0],
      ['Something else', same, mine, 5, 0],
      [same, same, {pFlags: {}, fromId: PEER_ID}, 5, 0],
      // * the draft's date is the server's, the message's is the device's
      [same, undefined, mine, 5, -60],
      [same, same, mine, -30, 60]
    ] as const) {
      const {after: {manager, text}} = await reloadUnsaved(serverTimeLag);
      const topMessage = {_: 'message', ...sender, date: tsNow(true) + sentAfter, message} as Message.message;
      manager.saveDraft({peerId: PEER_ID, draft: undefined, cloud: true, askedAt: manager.getDraftsClock(), topMessage});
      expect(text()).toBe(left);
    }
  });

  test('stays too when the server answered that it has not saved it', async() => {
    const store: Record<string, unknown> = {};
    const before = await setup({store});
    before.invokeApi.mockResolvedValueOnce(false);
    await before.save('Typed');
    const {manager, text} = await setup({store});
    manager.saveDraft({peerId: PEER_ID, draft: undefined, cloud: true, askedAt: manager.getDraftsClock()});
    expect(text()).toBe('Typed');
  });

  test('goes to the server once its drafts are read, unless one of them is newer', async() => {
    const sent = (invokeApi: {mock: {calls: unknown[][]}}) => invokeApi.mock.calls
    .filter(([method]) => method === 'messages.saveDraft')
    .map(([, params]) => (params as {message: string}).message);

    const {olderDate, after} = await reloadUnsaved();
    after.invokeApi.mockClear();
    const reading = after.read();
    expect(sent(after.invokeApi)).toEqual([]);
    await reading.answer('Older', olderDate);
    expect(sent(after.invokeApi)).toEqual(['Typed offline']);
    // * it is the server's now: the next read finds nothing to send
    await vi.advanceTimersByTimeAsync(0);
    await after.manager.addMissedDialogs();
    expect(sent(after.invokeApi)).toEqual(['Typed offline']);

    const {after: outdated} = await reloadUnsaved();
    outdated.invokeApi.mockClear();
    await outdated.read().answer('Newer', tsNow(true) + 5);
    expect(sent(outdated.invokeApi)).toEqual([]);
    expect(outdated.text()).toBe('Newer');
  });

  test('is saved again when the same text is put back', async() => {
    const {after: {invokeApi, save}} = await reloadUnsaved();
    invokeApi.mockClear();
    await save('Typed offline');
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  test('goes when another session clears the draft', async() => {
    const {after: {updates, text}} = await reloadUnsaved();
    updates.receive({peer: PEER, draft: {_: 'draftMessageEmpty'}});
    expect(text()).toBeUndefined();
  });

  test('goes once sent, and once saved is the server\'s to replace', async() => {
    const sent = await reloadUnsaved();
    sent.after.manager.clearDraft({peerId: PEER_ID});
    expect((await setup({store: sent.store})).text()).toBeUndefined();

    const saved = await reloadUnsaved();
    await saved.after.save('Typed offline, then on');
    const {manager, text} = await setup({store: saved.store});
    expect(text()).toBe('Typed offline, then on');
    manager.saveDraft({peerId: PEER_ID, draft: undefined, cloud: true, askedAt: manager.getDraftsClock()});
    expect(text()).toBeUndefined();
  });
});
