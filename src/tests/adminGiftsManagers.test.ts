import '@helpers/peerIdPolyfill';
import {AppChatsManager} from '@appManagers/appChatsManager';
import AppGiftsManager from '@appManagers/appGiftsManager';
import AppChatInvitesManager from '@appManagers/appChatInvitesManager';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import {InputCheckPasswordSRP, InputSavedStarGift, MessagesChatInviteImporters, PaymentsSavedStarGifts, StarGiftCollection, Update, Updates} from '@layer';

const CHAT_ID = 100 as ChatId;
const PEER_ID = CHAT_ID.toPeerId(true);
const INPUT_PEER = {_: 'inputPeerChannel', channel_id: CHAT_ID, access_hash: '1'} as const;
const OUTPUT_PEER = {_: 'peerChannel', channel_id: CHAT_ID} as const;
const UPDATES = {_: 'updates', updates: [{_: 'updateConfig'}], users: [], chats: [], date: 1, seq: 0} as Updates;

function makeChatsManager() {
  const manager = new AppChatsManager();
  const invokeApi = vi.fn().mockResolvedValue(UPDATES);
  const processUpdateMessage = vi.fn();
  const processLocalUpdate = vi.fn();
  const dispatchEvent = vi.fn();
  const reloadPendingJoinRequests = vi.fn().mockResolvedValue(undefined);
  Object.assign(manager as any, {
    apiManager: {
      invokeApi,
      // * no dedup to join here: the request runs and its result goes through `processResult`
      invokeApiSingleProcess: vi.fn(async({method, params, processResult}: any) => processResult(await invokeApi(method, params)))
    },
    apiUpdatesManager: {processUpdateMessage, processLocalUpdate},
    appChatsManager: {getInputPeer: () => INPUT_PEER},
    appPeersManager: {getOutputPeer: () => OUTPUT_PEER},
    appChatInvitesManager: {reloadPendingJoinRequests},
    rootScope: {dispatchEvent},
    isChannel: () => true,
    isCommunity: () => false,
    getChannelInput: () => ({_: 'inputChannel', channel_id: CHAT_ID, access_hash: '1'})
  });

  return {manager, invokeApi, processUpdateMessage, processLocalUpdate, dispatchEvent, reloadPendingJoinRequests};
}

const pendingJoinRequests = (requests_pending: number, recent_requesters: UserId[] = []): Update.updatePendingJoinRequests => ({
  _: 'updatePendingJoinRequests',
  peer: OUTPUT_PEER,
  requests_pending,
  recent_requesters
});

describe('appChatsManager.hideAllChatJoinRequests', () => {
  test('answers the whole queue, then reads it anew rather than putting the counter at zero', async() => {
    const {manager, invokeApi, processUpdateMessage, processLocalUpdate, dispatchEvent, reloadPendingJoinRequests} = makeChatsManager();

    await manager.hideAllChatJoinRequests(CHAT_ID, true);

    expect(invokeApi).toHaveBeenCalledWith('messages.hideAllChatJoinRequests', {
      peer: INPUT_PEER,
      approved: true,
      link: undefined
    });
    expect(processUpdateMessage).toHaveBeenCalledWith(UPDATES);
    // * the full chat is refreshed, as after a single request
    expect(dispatchEvent).toHaveBeenCalledWith('invalidate_participants', CHAT_ID);
    // * a request that came meanwhile would contradict a zero
    expect(reloadPendingJoinRequests).toHaveBeenCalledWith(CHAT_ID);
    expect(processLocalUpdate).not.toHaveBeenCalled();
  });

  test('takes the server\'s counter from the answer when it carries one', async() => {
    const {manager, invokeApi, processUpdateMessage, reloadPendingJoinRequests} = makeChatsManager();
    const updates = {...UPDATES, updates: [pendingJoinRequests(1, [5 as UserId])]} as Updates;
    invokeApi.mockResolvedValueOnce(updates);

    await manager.hideAllChatJoinRequests(CHAT_ID, true);

    expect(processUpdateMessage).toHaveBeenCalledWith(updates);
    expect(reloadPendingJoinRequests).not.toHaveBeenCalled();
  });

  test('narrowed to one link, answers only its requests, and the counter is read anew too', async() => {
    const {manager, invokeApi, reloadPendingJoinRequests} = makeChatsManager();

    await manager.hideAllChatJoinRequests(CHAT_ID, false, 'https://t.me/+abc');

    expect(invokeApi).toHaveBeenCalledWith('messages.hideAllChatJoinRequests', {
      peer: INPUT_PEER,
      approved: false,
      link: 'https://t.me/+abc'
    });
    expect(reloadPendingJoinRequests).toHaveBeenCalledWith(CHAT_ID);
  });

  test('a refused request changes nothing', async() => {
    const {manager, invokeApi, processLocalUpdate, processUpdateMessage, reloadPendingJoinRequests} = makeChatsManager();
    invokeApi.mockRejectedValueOnce({type: 'CHAT_ADMIN_REQUIRED'});

    await expect(manager.hideAllChatJoinRequests(CHAT_ID, true)).rejects.toEqual({type: 'CHAT_ADMIN_REQUIRED'});
    expect(processUpdateMessage).not.toHaveBeenCalled();
    expect(processLocalUpdate).not.toHaveBeenCalled();
    expect(reloadPendingJoinRequests).not.toHaveBeenCalled();
  });
});

describe('appChatInvitesManager.reloadPendingJoinRequests', () => {
  function makeInvitesManager() {
    const manager = new AppChatInvitesManager() as any;
    let answer: (value: unknown) => void;
    const invokeApi = vi.fn((_method: string, _params: object) => new Promise((resolve) => answer = resolve));
    const processLocalUpdate = vi.fn();
    Object.assign(manager, {
      apiManager: {invokeApi},
      apiUpdatesManager: {processLocalUpdate},
      appChatsManager: {getInputPeer: () => INPUT_PEER},
      appPeersManager: {getOutputPeer: () => OUTPUT_PEER},
      appUsersManager: {saveApiUsers: vi.fn()},
      // * stops the update there: what counts is that it came
      appCommunitiesManager: {handlePendingJoinRequestsUpdate: () => true}
    });

    const importers = (count: number, userIds: number[]): MessagesChatInviteImporters => ({
      _: 'messages.chatInviteImporters',
      count,
      importers: userIds.map((user_id) => ({_: 'chatInviteImporter', user_id, date: 1, pFlags: {requested: true}})),
      users: []
    });

    return {manager: manager as AppChatInvitesManager, invokeApi, processLocalUpdate, answer: (count: number, userIds: number[]) => answer(importers(count, userIds))};
  }

  test('shows the queue as the server has it now, its latest requesters first', async() => {
    const {manager, invokeApi, processLocalUpdate, answer} = makeInvitesManager();

    const promise = manager.reloadPendingJoinRequests(CHAT_ID);
    expect(invokeApi).toHaveBeenCalledWith('messages.getChatInviteImporters', expect.objectContaining({requested: true, limit: 3}));
    answer(2, [7, 6]);
    await promise;

    expect(processLocalUpdate).toHaveBeenCalledExactlyOnceWith(pendingJoinRequests(2, [7, 6] as UserId[]));
  });

  test('an update of the queue that comes while it is read is the newer word', async() => {
    const {manager, processLocalUpdate, answer} = makeInvitesManager();

    const promise = manager.reloadPendingJoinRequests(CHAT_ID);
    await (manager as any).onUpdatePendingJoinRequests(pendingJoinRequests(1, [8 as UserId]));
    answer(0, []);
    await promise;

    expect(processLocalUpdate).not.toHaveBeenCalled();
  });
});

describe('appChatsManager.updateEmojiStatus', () => {
  test('sets a channel\'s status and applies the updates it answers with', async() => {
    const {manager, invokeApi, processUpdateMessage} = makeChatsManager();

    await manager.updateEmojiStatus(CHAT_ID, {_: 'emojiStatusEmpty'});

    expect(invokeApi).toHaveBeenCalledWith('channels.updateEmojiStatus', {
      channel: {_: 'inputChannel', channel_id: CHAT_ID, access_hash: '1'},
      emoji_status: {_: 'emojiStatusEmpty'}
    });
    expect(processUpdateMessage).toHaveBeenCalledWith(UPDATES);
  });
});

function makeGiftsManager() {
  const manager = new AppGiftsManager() as any;
  const invokeApi = vi.fn().mockResolvedValue(true);
  Object.assign(manager, {
    apiManager: {invokeApi},
    appPeersManager: {getInputPeerById: () => INPUT_PEER},
    rootScope: {myId: 1 as PeerId, dispatchEvent: vi.fn()}
  });

  return {manager: manager as AppGiftsManager, invokeApi};
}

/** The real dedup over `invokeApi`: a request asked for again while it is on its way joins it */
function withRealDedup(manager: AppGiftsManager, invokeApi: ReturnType<typeof vi.fn>) {
  Object.assign(manager as any, {
    apiManager: makeApiManagerMethods(invokeApi as Parameters<typeof makeApiManagerMethods>[0]),
    appPeersManager: {getInputPeerById: () => INPUT_PEER, saveApiPeers: vi.fn()}
  });
}

const savedGifts = (chat_notifications_enabled?: boolean): PaymentsSavedStarGifts => ({
  _: 'payments.savedStarGifts',
  count: 0,
  gifts: [],
  chats: [],
  users: [],
  chat_notifications_enabled
});

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('appGiftsManager: what the gift screens used to send by themselves', () => {
  test('creates, deletes and reorders a peer\'s collections', async() => {
    const {manager, invokeApi} = makeGiftsManager();

    await manager.createCollection(PEER_ID, 'Best');
    expect(invokeApi).toHaveBeenLastCalledWith('payments.createStarGiftCollection', {
      title: 'Best',
      peer: INPUT_PEER,
      stargift: []
    });

    await manager.deleteCollection(PEER_ID, 7);
    expect(invokeApi).toHaveBeenLastCalledWith('payments.deleteStarGiftCollection', {
      collection_id: 7,
      peer: INPUT_PEER
    });

    await manager.reorderCollections(PEER_ID, [3, 1, 2]);
    expect(invokeApi).toHaveBeenLastCalledWith('payments.reorderStarGiftCollections', {
      peer: INPUT_PEER,
      order: [3, 1, 2]
    });
  });

  test('turns a channel\'s gift notifications on and off', async() => {
    const {manager, invokeApi} = makeGiftsManager();

    await manager.toggleChatGiftNotifications(PEER_ID, true);
    expect(invokeApi).toHaveBeenLastCalledWith('payments.toggleChatStarGiftNotifications', {
      peer: INPUT_PEER,
      enabled: true
    });

    await manager.toggleChatGiftNotifications(PEER_ID, false);
    expect(invokeApi).toHaveBeenLastCalledWith('payments.toggleChatStarGiftNotifications', {
      peer: INPUT_PEER,
      enabled: false
    });
  });

  test('sends a peer\'s order of collections and its notifications one after another, whichever screen asked', async() => {
    const {manager, invokeApi} = makeGiftsManager();
    const calls: {method: string, params: any, resolve: (value: unknown) => void, reject: (err: unknown) => void}[] = [];
    invokeApi.mockImplementation((method: string, params: any) => new Promise((resolve, reject) => calls.push({method, params, resolve, reject})));
    const OTHER_PEER_ID = (200 as ChatId).toPeerId(true);

    const first = manager.reorderCollections(PEER_ID, [3, 1, 2]);
    const second = manager.reorderCollections(PEER_ID, [1, 2, 3]);
    void manager.toggleChatGiftNotifications(PEER_ID, true);
    void manager.reorderCollections(OTHER_PEER_ID, [5, 4]);
    await flush();
    // * the newer order waits for the older one; the notifications and another peer's order do not
    expect(calls.map(({method, params}) => [method, params.order ?? params.enabled])).toEqual([
      ['payments.reorderStarGiftCollections', [3, 1, 2]],
      ['payments.toggleChatStarGiftNotifications', true],
      ['payments.reorderStarGiftCollections', [5, 4]]
    ]);

    // * a refused one does not hold the next back
    calls[0].reject({type: 'FLOOD_WAIT_X'});
    await expect(first).rejects.toEqual({type: 'FLOOD_WAIT_X'});
    await flush();
    expect(calls[3].params.order).toEqual([1, 2, 3]);
    calls[3].resolve(true);
    await expect(second).resolves.toBe(true);
  });

  test('reads a peer\'s gift settings only once the writes of them on their way are answered', async() => {
    const {manager, invokeApi} = makeGiftsManager();
    const COLLECTIONS: StarGiftCollection[] = [];
    const writes: ((value: unknown) => void)[] = [];
    invokeApi.mockImplementation((method: string) => {
      switch(method) {
        case 'payments.toggleChatStarGiftNotifications':
        case 'payments.reorderStarGiftCollections':
          return new Promise((resolve) => writes.push(resolve));
        case 'payments.getStarGiftCollections':
          return Promise.resolve({_: 'payments.starGiftCollections', collections: COLLECTIONS});
        default:
          return Promise.resolve(savedGifts(true));
      }
    });
    withRealDedup(manager, invokeApi);
    const methods = () => invokeApi.mock.calls.map(([method]) => method);

    void manager.toggleChatGiftNotifications(PEER_ID, true);
    void manager.reorderCollections(PEER_ID, [2, 1]);
    const page = manager.getProfileGifts({peerId: PEER_ID});
    const notifications = manager.getChatGiftNotifications(PEER_ID);
    const pageWithCollections = manager.getProfileGifts({peerId: PEER_ID, withCollections: true});
    const collections = manager.getCollections(PEER_ID);
    await flush();
    expect(methods()).toEqual(['payments.toggleChatStarGiftNotifications', 'payments.reorderStarGiftCollections']);

    // * the toggle answered: what carries only the notifications goes
    writes[0](true);
    await expect(page).resolves.toMatchObject({chatNotificationsEnabled: true, collections: undefined});
    await expect(notifications).resolves.toBe(true);
    expect(methods()).not.toContain('payments.getStarGiftCollections');

    // * the order answered: the collections go too
    writes[1](true);
    await expect(pageWithCollections).resolves.toMatchObject({collections: COLLECTIONS});
    await expect(collections).resolves.toBe(COLLECTIONS);
  });

  test('a read asked after a write is answered never joins one asked before it', async() => {
    const {manager, invokeApi} = makeGiftsManager();
    const answers: {[method: string]: ((value: unknown) => void)[]} = {};
    invokeApi.mockImplementation((method: string) => new Promise((resolve) => (answers[method] ??= []).push(resolve)));
    withRealDedup(manager, invokeApi);
    const collections = (...ids: number[]) => ({
      _: 'payments.starGiftCollections',
      collections: ids.map((collection_id) => ({_: 'starGiftCollection', collection_id, title: '', gifts_count: 0, hash: 0}))
    });

    // * on their way while the notifications are toggled and the collections reordered
    const before = manager.getProfileGifts({peerId: PEER_ID});
    const collectionsBefore = manager.getCollections(PEER_ID);
    await flush();
    const toggle = manager.toggleChatGiftNotifications(PEER_ID, true);
    const reorder = manager.reorderCollections(PEER_ID, [2, 1]);
    await flush();
    answers['payments.toggleChatStarGiftNotifications'][0](true);
    answers['payments.reorderStarGiftCollections'][0](true);
    await Promise.all([toggle, reorder]);

    // * the same reads asked again: requests of their own, not the ones from before
    const after = manager.getProfileGifts({peerId: PEER_ID});
    const notificationsAfter = manager.getChatGiftNotifications(PEER_ID);
    const collectionsAfter = manager.getCollections(PEER_ID);
    await flush();
    expect(answers['payments.getSavedStarGifts']).toHaveLength(3);
    expect(answers['payments.getStarGiftCollections']).toHaveLength(2);

    answers['payments.getSavedStarGifts'][0](savedGifts(false));
    answers['payments.getSavedStarGifts'].slice(1).forEach((answer) => answer(savedGifts(true)));
    answers['payments.getStarGiftCollections'][0](collections(1, 2));
    answers['payments.getStarGiftCollections'][1](collections(2, 1));
    await expect(before).resolves.toMatchObject({chatNotificationsEnabled: false});
    await expect(collectionsBefore).resolves.toHaveLength(2);
    await expect(after).resolves.toMatchObject({chatNotificationsEnabled: true});
    await expect(notificationsAfter).resolves.toBe(true);
    expect((await collectionsAfter).map((collection) => collection.collection_id)).toEqual([2, 1]);
  });

  test('checks a locked gift and asks for a withdrawal link', async() => {
    const {manager, invokeApi} = makeGiftsManager();

    await manager.checkCanSendGift('5');
    expect(invokeApi).toHaveBeenLastCalledWith('payments.checkCanSendGift', {gift_id: '5'});

    // * layer 232: the link takes a temporary password made of the 2FA one
    const input: InputSavedStarGift = {_: 'inputSavedStarGiftSlug', slug: 'gift-1'};
    const password = {_: 'inputCheckPasswordEmpty'} as InputCheckPasswordSRP;
    const getTmpPassword = vi.fn().mockResolvedValue({_: 'account.tmpPassword', tmp_password: 'tmp', valid_until: 0});
    Object.assign(manager as any, {passwordManager: {getTmpPassword}});
    await manager.getGiftWithdrawalUrl(input, password);
    expect(getTmpPassword).toHaveBeenCalledWith(password, 60);
    expect(invokeApi).toHaveBeenLastCalledWith('payments.getStarGiftWithdrawalUrl', {
      stargift: input,
      tmp_password: 'tmp'
    });
  });

  test('hands on whether a channel\'s gift notifications are on, as the list says it', async() => {
    const {manager} = makeGiftsManager();
    const invokeApiSingleProcess = vi.fn().mockResolvedValueOnce(savedGifts(true)).mockResolvedValueOnce(savedGifts());
    Object.assign(manager as any, {
      apiManager: {invokeApiSingleProcess},
      appPeersManager: {getInputPeerById: () => INPUT_PEER, saveApiPeers: vi.fn()}
    });

    expect((await manager.getProfileGifts({peerId: PEER_ID})).chatNotificationsEnabled).toBe(true);
    // * not said at all for whoever cannot manage them
    expect((await manager.getProfileGifts({peerId: PEER_ID})).chatNotificationsEnabled).toBeUndefined();
  });
});

// * Hiding, showing and converting a gift are shown once the server has taken them, as tdesktop shows them: shown
// * before and refused, the gift stayed as it was shown, not as the server has it
describe('appGiftsManager: a gift hidden, shown or converted', () => {
  function withAnswer(answer: Promise<unknown>) {
    const {manager} = makeGiftsManager();
    const dispatchEvent = vi.fn();
    Object.assign(manager as any, {
      apiManager: {invokeApiSingle: vi.fn(() => answer)},
      rootScope: {myId: 1 as PeerId, dispatchEvent}
    });

    const shown = () => dispatchEvent.mock.calls.filter(([type]) => type === 'star_gift_update').map(([, update]) => update);
    return {manager, shown};
  }

  const input: InputSavedStarGift = {_: 'inputSavedStarGiftUser', msg_id: 7};
  const refused = () => Promise.reject({type: 'STARGIFT_CONVERT_TOO_OLD'});

  test('and refused, shows nothing', async() => {
    const hiding = withAnswer(refused());
    await expect(hiding.manager.toggleGiftHidden(input, true)).rejects.toBeDefined();
    expect(hiding.shown()).toEqual([]);

    const converting = withAnswer(refused());
    await expect(converting.manager.convertGift(input)).rejects.toBeDefined();
    expect(converting.shown()).toEqual([]);
  });

  test('and taken, is shown once it is', async() => {
    let take: (value?: unknown) => void;
    const {manager, shown} = withAnswer(new Promise((resolve) => take = resolve));
    const hiding = manager.toggleGiftHidden(input, true);
    await Promise.resolve();
    expect(shown()).toEqual([]);

    take(true);
    await hiding;
    expect(shown()).toEqual([{input, unsaved: true}]);
  });
});

// * Pinning a gift to the top sends the whole list of the pinned ones (payments.toggleStarGiftsPinnedToTop), which
// * tdesktop reads off the first page of the whole list: a filter's or a collection's page has only some of them
describe('appGiftsManager: the gifts pinned to the top', () => {
  const saved = (savedId: string, pinned: boolean) => ({
    _: 'savedStarGift',
    pFlags: pinned ? {pinned_to_top: true} : {},
    date: 1,
    saved_id: savedId,
    gift: {_: 'starGift', id: savedId, pFlags: {}, sticker: {_: 'documentEmpty', id: '0'}, stars: 1}
  });
  const page = (...gifts: ReturnType<typeof saved>[]) => ({...savedGifts(), count: gifts.length, gifts});
  const input = (savedId: string): InputSavedStarGift => ({_: 'inputSavedStarGiftChat', peer: INPUT_PEER, saved_id: savedId});
  // * 1 and 2 pinned, 3 not; the page of a collection or a filter has only 2 and 3
  const whole = () => page(saved('1', true), saved('2', true), saved('3', false));
  const part = () => page(saved('2', true), saved('3', false));

  function makePinningManager(pages: {[key: string]: unknown}) {
    const {manager, invokeApi} = makeGiftsManager();
    invokeApi.mockImplementation((method: string, params: any) => {
      if(method === 'payments.getSavedStarGifts') {
        return Promise.resolve(pages[params.collection_id ? 'collection' : (params.exclude_unique ? 'filtered' : 'all')]);
      }

      if(method === 'payments.getSavedStarGift') {
        return Promise.resolve(pages.bySlug);
      }

      return Promise.resolve(true);
    });
    withRealDedup(manager, invokeApi);
    Object.assign(manager as any, {wrapGift: (raw: unknown) => ({type: 'stargift', raw})});
    (manager as any).apiManager.getAppConfig = () => Promise.resolve({stargifts_pinned_to_top_limit: 6});

    const sent = () => invokeApi.mock.calls
    .filter(([method]) => method === 'payments.toggleStarGiftsPinnedToTop')
    .map(([, params]) => (params as {stargift: InputSavedStarGift[]}).stargift);
    return {manager, sent};
  }

  test.each([
    ['a collection', {collectionId: 5}],
    ['a filter', {unique: false}]
  ])('pinned from %s\'s list, keeps the ones its first page does not have', async(_, filter) => {
    const {manager, sent} = makePinningManager({all: whole(), collection: part(), filtered: part()});
    await manager.getProfileGifts({peerId: PEER_ID});
    await manager.getProfileGifts({peerId: PEER_ID, ...filter});

    await manager.togglePinnedGift(input('3'), PEER_ID, true);
    expect(sent()).toEqual([[input('1'), input('2'), input('3')]]);
  });

  test('pinned after one of the pinned was given away, sends the ones pinned now', async() => {
    const pages: {[key: string]: unknown} = {all: whole()};
    const {manager, sent} = makePinningManager(pages);
    await manager.getProfileGifts({peerId: PEER_ID});
    pages.all = part(); // * gift 1 transferred

    await manager.togglePinnedGift(input('3'), PEER_ID, true);
    expect(sent()).toEqual([[input('2'), input('3')]]);
  });

  test('unpinned from its link, addressed by its slug, is found among the pinned', async() => {
    const unique = {...saved('1', true), gift: {_: 'starGiftUnique', id: '1', pFlags: {}, slug: 'Cake-1'}};
    const {manager, sent} = makePinningManager({all: page(unique as any, saved('2', true))});

    await manager.togglePinnedGift({_: 'inputSavedStarGiftSlug', slug: unique.gift.slug}, PEER_ID, false);
    expect(sent()).toEqual([[input('2')]]);
  });

  test('pinned before the whole list was read, reads which are pinned first', async() => {
    const {manager, sent} = makePinningManager({all: page(saved('1', true), saved('3', false)), collection: part()});
    await manager.getProfileGifts({peerId: PEER_ID, collectionId: 5});

    await manager.togglePinnedGift(input('3'), PEER_ID, true);
    expect(sent()).toEqual([[input('1'), input('3')]]);
  });

  // * the menu was drawn before the gift was pinned or unpinned on another device: what it offered is so already, and
  // * nothing changes (not turned around, nor moved); the profile is told the pinned ones as they are
  test.each([
    ['Pin, pinned meanwhile elsewhere, keeps it pinned where it is', '1', true],
    ['Unpin, unpinned meanwhile elsewhere, leaves it unpinned', '3', false]
  ])('%s', async(_, savedId, pinned) => {
    const {manager, sent} = makePinningManager({all: whole()});

    await manager.togglePinnedGift(input(savedId), PEER_ID, pinned);
    expect(sent()).toEqual([]);
    expect((manager as any).rootScope.dispatchEvent).toHaveBeenCalledWith('pinned_stargifts', {peerId: PEER_ID, gifts: [input('1'), input('2')]});
  });

  // * the first request of `method` from now on waits for the test: `answer` gives it what it is given, or what it would
  // * have got
  function holdNext(manager: AppGiftsManager, method: string) {
    const invokeApi = (manager as any).apiManager.invokeApi as ReturnType<typeof vi.fn>;
    const answerAsUsual = invokeApi.getMockImplementation() as (method: string, params: any) => Promise<unknown>;
    let answer: (value?: unknown) => void;
    invokeApi.mockImplementation((name: string, params: any) => {
      if(name !== method || answer) {
        return answerAsUsual(name, params);
      }

      return new Promise((resolve) => answer = (value) => resolve(value ?? answerAsUsual(name, params)));
    });
    return {asked: () => vi.waitFor(() => expect(answer).toBeDefined()), answer: (value?: unknown) => answer(value)};
  }

  // * a read of the profile's header, held once the server has it
  async function holdHeaderRead(manager: AppGiftsManager) {
    const header = holdNext(manager, 'payments.getSavedStarGifts');
    const read = manager.getPinnedGifts(PEER_ID);
    await header.asked();
    return {answer: header.answer, read};
  }

  // * gift 3 pinned on the server by now, gift 4 is pinned, and then the held read of the header gets its answer from
  // * before gift 3's pin
  async function pinGift4BeforeHeaderAnswer(
    manager: AppGiftsManager,
    pages: {[key: string]: unknown},
    header: Awaited<ReturnType<typeof holdHeaderRead>>
  ) {
    pages.all = page(saved('1', true), saved('2', true), saved('3', true), saved('4', false));
    const pin4 = manager.togglePinnedGift(input('4'), PEER_ID, true);
    await flush();
    header.answer(whole());
    await Promise.all([pin4, header.read]);
  }

  // * a read of the profile asked while gift 3's pin was on its way, answered after it: gift 4's pin reads anew and keeps
  // * gift 3, rather than joining that read
  test('pinned after another pin, reads which are pinned after that one, not with a read asked before it', async() => {
    const pages: {[key: string]: unknown} = {all: whole()};
    const {manager, sent} = makePinningManager(pages);
    const pin = holdNext(manager, 'payments.toggleStarGiftsPinnedToTop');

    const pin3 = manager.togglePinnedGift(input('3'), PEER_ID, true);
    await pin.asked();
    const header = await holdHeaderRead(manager);
    pin.answer();
    await pin3;
    await pinGift4BeforeHeaderAnswer(manager, pages, header);

    expect(sent()).toEqual([[input('1'), input('2'), input('3')], [input('1'), input('2'), input('3'), input('4')]]);
  });

  // * the popup of a gift opened from its notice asks for it by its slug: it is pinned as the server has it, and pinned
  // * or unpinned by the address its profile's list has
  // * the server's answer for one gift says nothing of its pin: the profile's pinned ones say it
  test('asked by its slug, is addressed as the profile\'s list addresses it, and pinned as the list has it', async() => {
    const {manager} = makePinningManager({all: whole(), bySlug: page(saved('1', false))});
    expect(await manager.getSavedGiftBySlug('Cake-1', PEER_ID)).toEqual({saved: saved('1', true), input: input('1')});

    const other = makePinningManager({all: whole(), bySlug: page(saved('3', false))});
    expect(await other.manager.getSavedGiftBySlug('Cake-3', PEER_ID)).toEqual({saved: saved('3', false), input: input('3')});
  });

  test('asked by its slug after a pin, never joins a read of the pinned ones asked before it', async() => {
    const pages: {[key: string]: unknown} = {all: whole(), bySlug: page(saved('3', false))};
    const {manager} = makePinningManager(pages);
    const header = holdNext(manager, 'payments.getSavedStarGifts');
    const before = manager.getSavedGiftBySlug('Cake-3', PEER_ID);
    await header.asked();

    const pin = manager.togglePinnedGift(input('3'), PEER_ID, true);
    await flush();
    header.answer(whole()); // * as it was before the pin
    await pin;
    pages.all = page(saved('1', true), saved('2', true), saved('3', true));

    expect((await manager.getSavedGiftBySlug('Cake-3', PEER_ID)).saved.pFlags.pinned_to_top).toBe(true);
    expect((await before).saved.pFlags.pinned_to_top).toBeUndefined();
  });

  test('asked by its slug, without the pinned ones answered, keeps its address, and its pin is not known', async() => {
    const {manager} = makePinningManager({bySlug: page(saved('3', false))});
    (manager as any).apiManager.getAppConfig = () => Promise.reject({type: 'NETWORK'});
    expect(await manager.getSavedGiftBySlug('Cake-3', PEER_ID)).toEqual({saved: undefined, input: input('3')});
  });

  // * the one gift not answered: the profile's pinned ones have it, with its address
  test('asked by its slug without an answer for it, is found among the pinned ones', async() => {
    const pinnedUnique = {...saved('1', true), gift: {_: 'starGiftUnique', id: '1', pFlags: {}, slug: 'Cake-1'}};
    const {manager} = makePinningManager({all: page(pinnedUnique as any, saved('2', false))});
    const found = await manager.getSavedGiftBySlug('Cake-1', PEER_ID);
    expect(found?.input).toEqual(input('1'));
    expect(found?.saved.pFlags.pinned_to_top).toBe(true);
    expect(await manager.getSavedGiftBySlug('Cake-2', PEER_ID)).toBeUndefined();
  });

  // * gone to another owner since its notice: the server finds it there, which is not among the channel's
  test('asked by its slug, gone to another owner, is not among the peer\'s', async() => {
    const elsewhere = {...saved('3', true), gift: {_: 'starGiftUnique', id: '3', pFlags: {}, slug: 'Cake-3', owner_id: {_: 'peerUser', user_id: 1}}};
    const {manager} = makePinningManager({all: whole(), bySlug: page(elsewhere as any)});
    expect(await manager.getSavedGiftBySlug('Cake-3', PEER_ID)).toBeUndefined();

    const personal = {...saved('3', true), saved_id: undefined as string, msg_id: 10};
    const other = makePinningManager({all: whole(), bySlug: page(personal)});
    expect(await other.manager.getSavedGiftBySlug('Cake-3', PEER_ID)).toBeUndefined();
  });

  // * a collectible is among its owner's, as its actions go by the owner; one without an owner given (moved to another
  // * profile) among the profile that shows it
  test('asked by its slug, is among its owner\'s, else among the profile that shows it', async() => {
    const unique = (peers: object) => ({...saved('3', true), gift: {_: 'starGiftUnique', id: '3', pFlags: {}, slug: 'Cake-3', ...peers}});
    const channelPeer = {_: 'peerChannel', channel_id: PEER_ID.toChatId()};
    const elsewhere = {_: 'peerChannel', channel_id: 77};
    const owned = makePinningManager({all: whole(), bySlug: page(unique({owner_id: channelPeer, host_id: elsewhere}) as any)});
    expect((await owned.manager.getSavedGiftBySlug('Cake-3', PEER_ID))?.input).toEqual(input('3'));

    const movedAway = makePinningManager({all: whole(), bySlug: page(unique({host_id: elsewhere}) as any)});
    expect(await movedAway.manager.getSavedGiftBySlug('Cake-3', PEER_ID)).toBeUndefined();

    const shownHere = makePinningManager({all: whole(), bySlug: page(unique({host_id: channelPeer}) as any)});
    expect((await shownHere.manager.getSavedGiftBySlug('Cake-3', PEER_ID))?.input).toEqual(input('3'));
  });

  // * gift 3 pinned on another device while a read of the profile was on its way: the pin of gift 4 reads anew
  test('pinned while a read of the profile is on its way, keeps a pin made elsewhere meanwhile', async() => {
    const pages: {[key: string]: unknown} = {all: whole()};
    const {manager, sent} = makePinningManager(pages);
    await pinGift4BeforeHeaderAnswer(manager, pages, await holdHeaderRead(manager));

    expect(sent()).toEqual([[input('1'), input('2'), input('3'), input('4')]]);
  });
});
