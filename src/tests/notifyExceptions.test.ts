import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import ApiManagerMethods from '@appManagers/apiManagerMethods';
import {createDialogsStorage, makeDialog} from '@/tests/helpers/dialogsStorage';
import {makeTimeManager, SERVER_NOW} from '@/tests/helpers/deviceClock';
import deferred from '@/tests/helpers/deferred';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import outputPeer from '@/tests/helpers/outputPeer';
import {reactionsFromAll} from '@/tests/helpers/reactions';
import {PeerNotifySettings, ReactionsNotifySettings} from '@layer';
import toInputPeerNotifySettings from '@appManagers/utils/notifications/toInputPeerNotifySettings';
import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';

const MUTE_UNTIL = 2147483647;
const selfPeerId = (1 as UserId).toPeerId(false);
const userPeerId = (100 as UserId).toPeerId(false);
const deletedPeerId = (101 as UserId).toPeerId(false);
const groupPeerId = (200 as ChatId).toPeerId(true);
const discussionPeerId = (201 as ChatId).toPeerId(true);

const inputNotifyPeer = (peerId: PeerId) => ({_: 'inputNotifyPeer', peer: {_: 'inputPeerMock', peerId}}) as any;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function createManager(options: {invokeApi?: (method: string, params: any) => any, serverTimeOffset?: number} = {}) {
  const manager = new AppNotificationsManager();
  const dispatchEvent = vi.fn();
  const saveUpdate = vi.fn((update: any) => (manager as any).onUpdateNotifySettings(update));
  const invokeApi = vi.fn(options.invokeApi || (() => Promise.resolve(true)));
  Object.assign(manager as any, {
    rootScope: {dispatchEvent},
    timeManager: makeTimeManager(options.serverTimeOffset ?? 0),
    apiManager: {
      invokeApi: (...args: any[]) => Promise.resolve((invokeApi as any)(...args.slice(0, 2))),
      apiPromisesSingleProcess: {},
      invokeApiSingleProcess: ApiManagerMethods.prototype.invokeApiSingleProcess
    },
    apiUpdatesManager: {saveUpdate, processLocalUpdate: (update: any) => saveUpdate(update)},
    appStateManager: {getState: () => Promise.resolve({notifySettings: {}}), pushToState: vi.fn()},
    appPeersManager: {
      peerId: selfPeerId,
      saveApiPeers: vi.fn(),
      getPeerId: (peer: any) => peer.peerId ?? (peer.user_id ?
        (peer.user_id as UserId).toPeerId(false) :
        (peer.chat_id as ChatId).toPeerId(true)),
      getOutputPeer: outputPeer,
      getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerMock', peerId}),
      getInputNotifyPeerById: ({peerId, ignorePeerId, threadId}: any) => ignorePeerId ?
        {_: peerId.isUser() ? 'inputNotifyUsers' : 'inputNotifyChats'} :
        threadId ?
          {_: 'inputNotifyForumTopic', peer: {_: 'inputPeerMock', peerId}, top_msg_id: threadId} :
          {_: 'inputNotifyPeer', peer: {_: 'inputPeerMock', peerId}},
      isCommunity: () => false,
      isForum: (peerId: PeerId) => peerId !== discussionPeerId,
      isBotforum: () => false
    },
    appUsersManager: {
      getUser: (userId: UserId) => ({_: 'user', id: userId, pFlags: userId === deletedPeerId.toUserId() ? {deleted: true} : {}})
    },
    appChatsManager: {
      getChat: (chatId: ChatId) => ({_: 'chat', id: chatId, pFlags: {}})
    },
    appMessagesIdsManager: {generateMessageId: (serverId: number) => serverId},
    appCommunitiesManager: {saveCommunityNotifySettings: vi.fn()},
    dialogsStorage: {getFolderDialogs: (): any[] => []},
    checkMuteUntilThrottled: vi.fn()
  });

  return {manager, dispatchEvent, saveUpdate, invokeApi};
}

const notifyUpdate = (peerId: PeerId, settings: Partial<PeerNotifySettings>) => ({
  _: 'updateNotifySettings',
  peer: {_: 'notifyPeer', peer: outputPeer(peerId)},
  notify_settings: {_: 'peerNotifySettings', ...settings}
});

const exceptionsEvents = (dispatchEvent: ReturnType<typeof vi.fn>) => {
  return dispatchEvent.mock.calls.filter(([name]) => name === 'notify_exceptions').map(([, event]) => event);
};

describe('a chat muted for a time, by the server\'s clock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function mutedUntil(muteUntil: number, skew: number) {
    vi.useFakeTimers({now: (SERVER_NOW + skew) * 1000});
    const {manager, saveUpdate} = createManager({serverTimeOffset: -skew});
    manager.savePeerSettings({peerId: userPeerId, settings: {_: 'peerNotifySettings', mute_until: muteUntil}});
    (manager as any).checkMuteUntil();
    return {muted: manager.isPeerLocalMuted({peerId: userPeerId, respectType: false}), saveUpdate};
  }

  test('stays muted until it is over, with the device\'s three hours ahead', () => {
    const {muted, saveUpdate} = mutedUntil(SERVER_NOW + HOUR, 3 * HOUR);
    expect(muted).toBe(true);
    expect(saveUpdate).not.toHaveBeenCalled();
  });

  test('sounds again once it is over, with the device\'s three hours behind', () => {
    const {muted, saveUpdate} = mutedUntil(SERVER_NOW - HOUR, -3 * HOUR);
    expect(muted).toBe(false);
    expect(saveUpdate).toHaveBeenCalledExactlyOnceWith(notifyUpdate(userPeerId, {mute_until: 0}));
  });

  test('is not ended by the offset kept on disk, before the server has told the time', async() => {
    vi.useFakeTimers({now: SERVER_NOW * 1000});
    // the clock was three hours behind the last time, and has been set right since
    const {manager, saveUpdate} = createManager({serverTimeOffset: 3 * HOUR});
    const synced = deferred<void>();
    Object.assign((manager as any).apiUpdatesManager, {addMultipleEventsListeners: vi.fn(), whenInitialSynced: () => synced.promise});
    Object.assign(manager as any, {appStateManager: {getState: () => Promise.resolve({})}});
    (manager as any).after();

    manager.savePeerSettings({peerId: userPeerId, settings: {_: 'peerNotifySettings', mute_until: SERVER_NOW + HOUR}});
    await vi.advanceTimersByTimeAsync(2000);
    expect(saveUpdate).not.toHaveBeenCalled();

    (manager as any).timeManager = makeTimeManager(0);
    synced.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(saveUpdate).not.toHaveBeenCalled();
    expect(manager.isPeerLocalMuted({peerId: userPeerId, respectType: false})).toBe(true);

    await vi.advanceTimersByTimeAsync((HOUR + 1) * 1000);
    expect(saveUpdate).toHaveBeenCalledExactlyOnceWith(notifyUpdate(userPeerId, {mute_until: 0}));
  });
});

describe('notification exceptions', () => {
  test('the type\'s chats with their own mute_until, but neither one\'s own chat nor a deleted account', async() => {
    const later = Math.floor(Date.now() / 1000) + 3600;
    const {manager, invokeApi, saveUpdate} = createManager({
      invokeApi: () => ({
        _: 'updates',
        users: [],
        chats: [],
        updates: [
          notifyUpdate(userPeerId, {mute_until: later}),
          notifyUpdate(selfPeerId, {mute_until: MUTE_UNTIL}),
          notifyUpdate(deletedPeerId, {mute_until: MUTE_UNTIL}),
          notifyUpdate((102 as UserId).toPeerId(false), {mute_until: 0}),
          notifyUpdate((103 as UserId).toPeerId(false), {show_previews: true})
        ]
      })
    });

    const exceptions = await manager.getNotifyExceptions('inputNotifyUsers');
    expect(invokeApi).toHaveBeenCalledWith('account.getNotifyExceptions', {peer: {_: 'inputNotifyUsers'}});
    expect(exceptions).toEqual([
      {peerId: userPeerId, mutedUntil: later},
      {peerId: (102 as UserId).toPeerId(false), mutedUntil: 0}
    ]);
    expect(manager.isPeerLocalMuted({peerId: userPeerId, respectType: false})).toBe(true);
    expect(saveUpdate).toHaveBeenCalledWith(notifyUpdate(userPeerId, {mute_until: later}));
  });

  test('a loaded list follows the chats\' settings: a new one on top, a reset one gone', async() => {
    const {manager, dispatchEvent, saveUpdate} = createManager({
      invokeApi: () => ({_: 'updates', users: [], chats: [], updates: [notifyUpdate(userPeerId, {mute_until: MUTE_UNTIL})]})
    });

    saveUpdate(notifyUpdate((104 as UserId).toPeerId(false), {mute_until: MUTE_UNTIL}));
    expect(exceptionsEvents(dispatchEvent)).toEqual([]);

    await manager.getNotifyExceptions('inputNotifyUsers');

    const newPeerId = (105 as UserId).toPeerId(false);
    saveUpdate(notifyUpdate(newPeerId, {mute_until: 0}));
    saveUpdate(notifyUpdate(groupPeerId, {mute_until: MUTE_UNTIL}));
    const later = (Date.now() / 1000 | 0) + 3600;
    saveUpdate(notifyUpdate(userPeerId, {mute_until: later}));
    saveUpdate(notifyUpdate(userPeerId, {mute_until: 0}));
    saveUpdate(notifyUpdate(newPeerId, {}));

    expect(exceptionsEvents(dispatchEvent)).toEqual([
      {key: 'notifyUsers', exceptions: [{peerId: newPeerId, mutedUntil: 0}, {peerId: userPeerId, mutedUntil: MUTE_UNTIL}]},
      {key: 'notifyUsers', exceptions: [{peerId: newPeerId, mutedUntil: 0}, {peerId: userPeerId, mutedUntil: later}]},
      {key: 'notifyUsers', exceptions: [{peerId: newPeerId, mutedUntil: 0}, {peerId: userPeerId, mutedUntil: 0}]},
      {key: 'notifyUsers', exceptions: [{peerId: userPeerId, mutedUntil: 0}]}
    ]);
  });

  test('removing exceptions hands the chats their type\'s settings back', async() => {
    const {manager, invokeApi} = createManager();
    await manager.resetPeersNotifySettings([userPeerId, groupPeerId]);

    expect(invokeApi.mock.calls).toEqual([
      ['account.updateNotifySettings', {peer: {_: 'inputNotifyPeer', peer: {_: 'inputPeerMock', peerId: userPeerId}}, settings: {_: 'inputPeerNotifySettings'}}],
      ['account.updateNotifySettings', {peer: {_: 'inputNotifyPeer', peer: {_: 'inputPeerMock', peerId: groupPeerId}}, settings: {_: 'inputPeerNotifySettings'}}]
    ]);
  });
});

test('an answer that holds chats of every type keeps only the asked type\'s', async() => {
  const {manager} = createManager({
    invokeApi: () => ({
      _: 'updates',
      users: [],
      chats: [],
      updates: [
        notifyUpdate(userPeerId, {mute_until: MUTE_UNTIL}),
        notifyUpdate(groupPeerId, {mute_until: MUTE_UNTIL})
      ]
    })
  });

  expect((await manager.getNotifyExceptions('inputNotifyUsers')).map((e) => e.peerId)).toEqual([userPeerId]);
  expect((await manager.getNotifyExceptions('inputNotifyChats')).map((e) => e.peerId)).toEqual([groupPeerId]);
});

const withServer = () => {
  let reset = false;
  const answer = (method: string, params: any): any => {
    switch(method) {
      case 'account.getNotifyExceptions':
        return {_: 'updates', users: [], chats: [], updates: reset ? [] : [notifyUpdate(userPeerId, {mute_until: MUTE_UNTIL})]};
      case 'account.getNotifySettings':
        return reset ?
          {_: 'peerNotifySettings'} :
          {_: 'peerNotifySettings', mute_until: MUTE_UNTIL, other_sound: {_: 'notificationSoundNone'}};
      case 'account.getContactSignUpNotification':
        return !reset;
      case 'account.getReactionsNotifySettings':
        return reset ? {_: 'reactionsNotifySettings'} : reactionsFromAll;
      case 'account.setReactionsNotifySettings':
        return params.settings;
      default:
        return true;
    }
  };

  const held: {method: string, release: () => void}[] = [];
  const created = createManager({
    invokeApi: (method, params) => {
      const result = answer(method, params);
      return reset ? result : new Promise((resolve) => held.push({method, release: () => {
        if(method === 'account.resetNotifySettings') reset = true;
        resolve(result);
      }}));
    }
  });

  return {
    ...created,
    release: (method: string) => held.splice(held.findIndex((request) => request.method === method), 1)[0].release(),
    releaseAll: () => held.splice(0).forEach((request) => request.release())
  };
};

describe('reset all notifications', () => {
  test('drops every own setting, asks the types\' anew and tells whatever shows them', async() => {
    const usersDefaults = {_: 'peerNotifySettings', show_previews: true} as const;
    const {manager, dispatchEvent, saveUpdate, invokeApi} = createManager({
      invokeApi: (method, params) => {
        if(method === 'account.getNotifyExceptions') {
          return {_: 'updates', users: [], chats: [], updates: [notifyUpdate(userPeerId, {mute_until: MUTE_UNTIL})]};
        }

        if(method === 'account.getNotifySettings') {
          return params.peer._ === 'inputNotifyUsers' ? usersDefaults : {_: 'peerNotifySettings'};
        }

        return true;
      }
    });

    await manager.getNotifyExceptions('inputNotifyUsers');
    const pending = new Promise<PeerNotifySettings>(() => {});
    Object.assign((manager as any).peerSettings, {
      notifyPeer: {
        ...(manager as any).peerSettings.notifyPeer,
        [groupPeerId]: {_: 'peerNotifySettings'},
        [(106 as UserId).toPeerId(false)]: pending
      },
      notifyForumTopic: {[groupPeerId + '_7']: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}},
      notifyCommunity: {300: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}}
    });
    (manager as any).notifyContactsSignUp = Promise.resolve(false);
    (manager as any).reactionsNotifySettings = {_: 'reactionsNotifySettings'};
    saveUpdate.mockClear();
    dispatchEvent.mockClear();

    await manager.resetNotifySettings();

    expect(invokeApi).toHaveBeenCalledWith('account.resetNotifySettings');
    const updates = saveUpdate.mock.calls.map(([update]) => update);
    expect(updates.slice(0, 3)).toEqual([
      notifyUpdate(userPeerId, {}),
      {_: 'updateNotifySettings', peer: {_: 'notifyForumTopic', peer: outputPeer(groupPeerId), top_msg_id: 7}, notify_settings: {_: 'peerNotifySettings'}},
      {_: 'updateNotifySettings', peer: {_: 'notifyCommunity', community_id: '300'}, notify_settings: {_: 'peerNotifySettings'}}
    ]);
    expect(updates.slice(3).map(({peer}) => peer._).sort()).toEqual(['notifyBroadcasts', 'notifyChats', 'notifyUsers']);
    expect(updates.find(({peer}) => peer._ === 'notifyUsers').notify_settings).toBe(usersDefaults);

    expect((manager as any).peerSettings.notifyPeer[(106 as UserId).toPeerId(false)]).toBeUndefined();
    expect((manager as any).notifyContactsSignUp).toBeUndefined();
    expect((manager as any).reactionsNotifySettings).toBeUndefined();

    expect(exceptionsEvents(dispatchEvent)).toEqual([{key: 'notifyUsers', exceptions: []}]);
    expect(dispatchEvent.mock.calls[dispatchEvent.mock.calls.length - 1]).toEqual(['notify_settings_reset']);
    expect(manager.isPeerLocalMuted({peerId: userPeerId, respectType: false})).toBe(false);
  });

  test('an answer to what was asked or sent before it is kept nowhere: what the server has since is asked for', async() => {
    const {manager, release, releaseAll} = withServer();

    const settings = manager.getNotifySettings(inputNotifyPeer(userPeerId));
    const exceptions = manager.getNotifyExceptions('inputNotifyUsers');
    const reactions = manager.getReactionsNotifySettings();
    const muted = manager.updateNotifySettings(inputNotifyPeer(groupPeerId), {_: 'inputPeerNotifySettings', mute_until: MUTE_UNTIL});
    const reactionsSet = manager.setReactionsNotifySettings(reactionsFromAll);

    const resetting = manager.resetNotifySettings();
    release('account.resetNotifySettings');
    await resetting;
    releaseAll();

    expect(await settings).toEqual({_: 'peerNotifySettings'});
    expect(await exceptions).toEqual([]);
    expect(await reactions).toEqual({_: 'reactionsNotifySettings'});
    expect(await reactionsSet).toEqual({_: 'reactionsNotifySettings'});
    await muted;

    expect(manager.isPeerLocalMuted({peerId: userPeerId, respectType: false})).toBe(false);
    expect(manager.isPeerLocalMuted({peerId: groupPeerId, respectType: false})).toBe(false);
    expect(await manager.getReactionsNotifySettings()).toEqual({_: 'reactionsNotifySettings'});
  });

  test('nothing goes out while it is on its way, and nothing out before it is asked again across it', async() => {
    const {manager, invokeApi, release, releaseAll} = withServer();

    const early = manager.getNotifySettings(inputNotifyPeer(groupPeerId));
    const resetting = manager.resetNotifySettings();
    const during = {
      settings: manager.getNotifySettings(inputNotifyPeer(userPeerId)),
      exceptions: manager.getNotifyExceptions('inputNotifyUsers'),
      contactJoined: manager.getContactSignUpNotification(),
      muted: manager.updateNotifySettings(inputNotifyPeer(discussionPeerId), {_: 'inputPeerNotifySettings', mute_until: MUTE_UNTIL})
    };
    await tick();
    expect(invokeApi.mock.calls.map(([method]) => method)).toEqual(['account.getNotifySettings', 'account.resetNotifySettings']);

    release('account.getNotifySettings');
    await early;
    expect(invokeApi).toHaveBeenCalledTimes(2);
    release('account.resetNotifySettings');
    await resetting;
    releaseAll();

    expect(await during.settings).toEqual({_: 'peerNotifySettings'});
    expect(await during.exceptions).toEqual([]);
    expect(await during.contactJoined).toBe(true);
    await during.muted;
    await tick();

    expect(manager.isPeerLocalMuted({peerId: groupPeerId, respectType: false})).toBe(false);
    expect(manager.isPeerLocalMuted({peerId: userPeerId, respectType: false})).toBe(false);
    expect(manager.isPeerLocalMuted({peerId: discussionPeerId, respectType: false})).toBe(true);
  });

  test('one that fails drops nothing that was out', async() => {
    const held: (() => void)[] = [];
    const {manager} = createManager({
      invokeApi: (method) => method === 'account.resetNotifySettings' ?
        Promise.reject({type: 'INTERNAL'}) :
        new Promise((resolve) => held.push(() => resolve(true)))
    });

    const muted = manager.updateNotifySettings(inputNotifyPeer(groupPeerId), {_: 'inputPeerNotifySettings', mute_until: MUTE_UNTIL});
    await expect(manager.resetNotifySettings()).rejects.toEqual({type: 'INTERNAL'});
    held.forEach((release) => release());
    await muted;

    expect(manager.isPeerLocalMuted({peerId: groupPeerId, respectType: false})).toBe(true);
  });

  test('an edit asked for while it is on its way merges into what it left, not into what it clears', async() => {
    const {manager, invokeApi, release} = withServer();
    const cached = manager.getNotifySettings(inputNotifyPeer(userPeerId));
    release('account.getNotifySettings');
    await cached;

    const readOut = manager.editNotifySettings(inputNotifyPeer(groupPeerId), {mute_until: 0});
    const resetting = manager.resetNotifySettings();
    const readHere = manager.editNotifySettings(inputNotifyPeer(userPeerId), {mute_until: 0});
    release('account.getNotifySettings');
    await tick();
    release('account.resetNotifySettings');
    await Promise.all([resetting, readOut, readHere]);

    const methods = invokeApi.mock.calls.map(([method]) => method);
    const writes = invokeApi.mock.calls.filter(([method]) => method === 'account.updateNotifySettings');
    expect(methods.indexOf('account.updateNotifySettings')).toBeGreaterThan(methods.indexOf('account.resetNotifySettings'));
    expect(writes.map(([, {peer}]) => peer.peer.peerId).sort()).toEqual([groupPeerId, userPeerId].sort());
    for(const [, {settings}] of writes) {
      expect(settings).toEqual({_: 'inputPeerNotifySettings', mute_until: 0});
    }
  });

  test('the types\' settings asked anew keep a change pushed meanwhile, and are forgotten if asking fails', async() => {
    const held = new Map<string, {resolve: (value: any) => void, reject: (error: any) => void}>();
    const {manager, saveUpdate, dispatchEvent} = createManager({
      invokeApi: (method, params) => method === 'account.getNotifySettings' ?
        new Promise((resolve, reject) => held.set(params.peer._, {resolve, reject})) :
        true
    });
    const peerSettings = (manager as any).peerSettings;
    for(const key of ['notifyUsers', 'notifyChats', 'notifyBroadcasts'] as const) {
      manager.savePeerSettings({key, settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}});
    }

    const resetting = manager.resetNotifySettings();
    await tick();
    expect([peerSettings.notifyUsers, peerSettings.notifyChats, peerSettings.notifyBroadcasts]).toEqual([undefined, undefined, undefined]);

    const pushed = {_: 'peerNotifySettings', mute_until: MUTE_UNTIL, show_previews: false} as const;
    saveUpdate({_: 'updateNotifySettings', peer: {_: 'notifyUsers'}, notify_settings: pushed});
    held.get('inputNotifyUsers')!.resolve({_: 'peerNotifySettings', show_previews: true});
    held.get('inputNotifyChats')!.resolve({_: 'peerNotifySettings'});
    held.get('inputNotifyBroadcasts')!.reject({type: 'INTERNAL'});
    held.clear();
    await resetting;

    expect(peerSettings.notifyUsers).toBe(pushed);
    expect(peerSettings.notifyChats).toEqual({_: 'peerNotifySettings'});
    expect(peerSettings.notifyBroadcasts).toBeUndefined();
    expect(dispatchEvent).toHaveBeenLastCalledWith('notify_settings_reset');
    manager.getNotifySettings({_: 'inputNotifyBroadcasts'});
    expect(held.has('inputNotifyBroadcasts')).toBe(true);
  });

  test('a list kept just before it goes through is asked again: whoever asked gets the emptied one', async() => {
    const {manager, release} = withServer();
    const exceptions = manager.getNotifyExceptions('inputNotifyUsers');
    const resetting = manager.resetNotifySettings();

    release('account.getNotifyExceptions');
    release('account.resetNotifySettings');
    await resetting;

    expect(await exceptions).toEqual([]);
  });
});

describe('an answer older than a change made here', () => {
  const otherPeerId = (107 as UserId).toPeerId(false);
  const changed: ReactionsNotifySettings = {_: 'reactionsNotifySettings', sound: {_: 'notificationSoundDefault'}, show_previews: false};

  test('of the exceptions keeps what changed while it was out, and lists those chats as they are now', async() => {
    const {manager, release, saveUpdate} = withServer();
    const exceptions = manager.getNotifyExceptions('inputNotifyUsers');

    const unmuted = manager.updateNotifySettings(inputNotifyPeer(userPeerId), {_: 'inputPeerNotifySettings', mute_until: 0});
    release('account.updateNotifySettings');
    await unmuted;
    saveUpdate(notifyUpdate(otherPeerId, {mute_until: MUTE_UNTIL}));
    release('account.getNotifyExceptions');

    expect(await exceptions).toEqual([
      {peerId: otherPeerId, mutedUntil: MUTE_UNTIL},
      {peerId: userPeerId, mutedUntil: 0}
    ]);
    expect(manager.isPeerLocalMuted({peerId: userPeerId, respectType: false})).toBe(false);
  });

  test('of the reactions settings keeps a change made while it was out', async() => {
    const {manager, release} = withServer();
    const asked = manager.getReactionsNotifySettings();
    const set = manager.setReactionsNotifySettings(changed);
    release('account.getReactionsNotifySettings');
    expect(await asked).toEqual(changed);
    release('account.setReactionsNotifySettings');
    expect(await set).toEqual(changed);
    expect(await manager.getReactionsNotifySettings()).toEqual(changed);
  });

  test('of the reactions settings tells every tab what was saved', async() => {
    const {manager, dispatchEvent, release} = withServer();
    const set = manager.setReactionsNotifySettings(changed);
    release('account.setReactionsNotifySettings');
    await set;
    expect(dispatchEvent).toHaveBeenCalledWith('reactions_notify_settings', changed);
  });

  test('of a full profile keeps what a reset cleared and what changed since, and is kept otherwise', async() => {
    const {manager, release, saveUpdate} = withServer();
    const held: (() => void)[] = [];
    const profileManager = new AppProfileManager();
    Object.assign(profileManager as any, {
      apiManager: {
        invokeApi: (method: string, {id}: any) => new Promise((resolve) => held.push(() => resolve({
          _: 'users.userFull',
          users: [],
          chats: [],
          full_user: {_: 'userFull', pFlags: {}, id: id.userId, notify_settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}}
        }))),
        apiPromisesSingleProcess: {},
        invokeApiSingleProcess: ApiManagerMethods.prototype.invokeApiSingleProcess
      },
      appUsersManager: {getUserInput: (userId: UserId) => ({_: 'inputUserMock', userId})},
      appPeersManager: {saveApiPeers: vi.fn()},
      appNotificationsManager: manager,
      appThemesManager: {saveWallPaper: (wallpaper: any) => wallpaper, saveChatTheme: (theme: any) => theme},
      appBusinessManager: {saveBusinessIntro: (userId: UserId, intro: any) => intro},
      appSavedMusicManager: {applyTopSavedMusic: vi.fn()},
      appWalletManager: {saveWalletAddress: vi.fn()},
      rootScope: {dispatchEvent: vi.fn()},
      botCommandsByPeer: {},
      usersFull: {},
      fullExpiration: {}
    });
    const getProfile = (peerId: PeerId) => Promise.resolve(profileManager.getProfile(peerId.toUserId(), true));
    const answerProfiles = () => held.splice(0).forEach((release) => release());
    const isMuted = (peerId: PeerId) => manager.isPeerLocalMuted({peerId, respectType: false});

    const beforeReset = getProfile(userPeerId);
    const resetting = manager.resetNotifySettings();
    release('account.resetNotifySettings');
    await resetting;
    answerProfiles();
    await beforeReset;
    expect(isMuted(userPeerId)).toBe(false);

    const beforeChange = getProfile(userPeerId);
    const unchanged = getProfile(otherPeerId);
    saveUpdate(notifyUpdate(userPeerId, {mute_until: 0}));
    answerProfiles();
    await Promise.all([beforeChange, unchanged]);
    expect(isMuted(userPeerId)).toBe(false);
    expect(isMuted(otherPeerId)).toBe(true);
  });

  test('of a dialog keeps what a reset cleared, and the dialog carries what is kept; one asked for after is kept', async() => {
    const {manager, release} = withServer();
    const storage = createDialogsStorage({appMessagesManager: {getDialogUnreadCount: () => 0}});
    (storage as any).appNotificationsManager = manager;
    const isMuted = (peerId: PeerId) => manager.isPeerLocalMuted({peerId, respectType: false});
    const mutedDialog = (peerId: PeerId) => makeDialog(+peerId.toUserId(), {
      notify_settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
    });

    const askedAt = manager.getSettingsClock();
    const resetting = manager.resetNotifySettings();
    release('account.resetNotifySettings');
    await resetting;
    const old = mutedDialog(userPeerId);
    storage.saveDialog({dialog: old, settingsAskedAt: askedAt});
    expect(isMuted(userPeerId)).toBe(false);
    expect(old.notify_settings).toEqual({_: 'peerNotifySettings'});

    storage.saveDialog({dialog: mutedDialog(otherPeerId), settingsAskedAt: manager.getSettingsClock()});
    expect(isMuted(otherPeerId)).toBe(true);
  });

  const createNotifyingManager = () => {
    const messagesManager = new AppMessagesManager() as any;
    const routeNotification = vi.fn();
    Object.assign(messagesManager, {
      appNotificationsManager: {routeNotification},
      getMessagePeer: () => userPeerId
    });
    return {messagesManager, routeNotification};
  };

  test('a reaction\'s notification, as a message\'s, keeps the chat\'s sound off', async() => {
    const {messagesManager, routeNotification} = createNotifyingManager();
    const notifySettings = {muted: false, soundOff: true, showPreview: true};
    const message = {_: 'message', mid: 1, pFlags: {out: true}};

    await messagesManager.notifyAboutMessage(message, {notifySettings, peerReaction: {_: 'messagePeerReaction'}});
    await messagesManager.notifyAboutMessage(message, {notifySettings});
    expect(routeNotification.mock.calls.map(([, payload]) => payload.noSound)).toEqual([true, true]);
    expect(routeNotification.mock.calls[0][1].showPreview).toBe(true);
  });

  test('a chat\'s ringtone goes to the tab with its notification', async() => {
    const {messagesManager, routeNotification} = createNotifyingManager();
    const notifySettings = {muted: false, soundOff: false, ringtoneId: '9', showPreview: true};

    await messagesManager.notifyAboutMessage({_: 'message', mid: 1, pFlags: {}}, {notifySettings});
    expect(routeNotification.mock.calls[0][1]).toMatchObject({noSound: false, ringtoneId: '9'});
  });
});

describe('chat sound', () => {
  const setSettings = (manager: AppNotificationsManager, settings: any) => {
    Object.assign((manager as any).peerSettings, settings);
  };
  const isSoundOff = (manager: AppNotificationsManager, options: {peerId: PeerId, threadId?: number}) => {
    return manager.getPeerLocalSound(options)?._ === 'notificationSoundNone';
  };

  test('off by the chat\'s own choice, by the topic\'s, or inherited from the type', () => {
    const {manager} = createManager();
    setSettings(manager, {
      notifyPeer: {
        [userPeerId]: {_: 'peerNotifySettings', other_sound: {_: 'notificationSoundNone'}},
        [groupPeerId]: {_: 'peerNotifySettings'}
      },
      notifyForumTopic: {
        [groupPeerId + '_7']: {_: 'peerNotifySettings', other_sound: {_: 'notificationSoundNone'}},
        [groupPeerId + '_8']: {_: 'peerNotifySettings'}
      },
      notifyUsers: {_: 'peerNotifySettings'},
      notifyChats: {_: 'peerNotifySettings', other_sound: {_: 'notificationSoundDefault'}}
    });

    expect(isSoundOff(manager, {peerId: userPeerId})).toBe(true);
    expect(isSoundOff(manager, {peerId: groupPeerId})).toBe(false);
    expect(isSoundOff(manager, {peerId: groupPeerId, threadId: 7})).toBe(true);
    expect(isSoundOff(manager, {peerId: groupPeerId, threadId: 8})).toBe(false);
    expect(isSoundOff(manager, {peerId: selfPeerId})).toBe(false);

    setSettings(manager, {notifyChats: {_: 'peerNotifySettings', other_sound: {_: 'notificationSoundNone'}}});
    expect(isSoundOff(manager, {peerId: groupPeerId, threadId: 8})).toBe(true);
  });

  test('switching it sends this client\'s sound and keeps it locally as the `other` one', async() => {
    const {manager, invokeApi, saveUpdate} = createManager();
    setSettings(manager, {
      notifyPeer: {[userPeerId]: {_: 'peerNotifySettings', mute_until: 0, other_sound: {_: 'notificationSoundDefault'}}}
    });

    await manager.setPeerSoundOff({peerId: userPeerId}, true);
    expect(invokeApi.mock.calls[0][1].settings).toMatchObject({mute_until: 0, sound: {_: 'notificationSoundNone'}});
    expect(saveUpdate.mock.calls[0][0].notify_settings).not.toHaveProperty('sound');
    expect(isSoundOff(manager, {peerId: userPeerId})).toBe(true);

    await manager.setPeerSoundOff({peerId: userPeerId}, false);
    expect(invokeApi.mock.calls[1][1].settings.sound).toEqual({_: 'notificationSoundDefault'});
    expect(isSoundOff(manager, {peerId: userPeerId})).toBe(false);
  });

  test('a comments thread, no forum\'s topic, reads and switches the chat\'s own: what playback reads', async() => {
    const {manager, invokeApi} = createManager({
      invokeApi: (method) => method === 'account.getNotifySettings' ? {_: 'peerNotifySettings'} : true
    });

    const thread = {peerId: discussionPeerId, threadId: 9};
    expect(await manager.getPeerSound(thread)).toBeUndefined();
    await manager.setPeerSoundOff(thread, true);

    expect(thread.threadId).toBe(9);
    const peers = invokeApi.mock.calls.map(([, params]) => params.peer._);
    expect(peers).not.toContain('inputNotifyForumTopic');
    expect(invokeApi).toHaveBeenLastCalledWith('account.updateNotifySettings', {
      peer: inputNotifyPeer(discussionPeerId),
      settings: expect.objectContaining({sound: {_: 'notificationSoundNone'}})
    });
    expect(isSoundOff(manager, thread)).toBe(true);
  });

  test('that did not come is a failure for the one picking it, not the inherited one', async() => {
    const {manager} = createManager({
      invokeApi: (method, params: any) => {
        if(method === 'account.getNotifySettings' && params.peer._ === 'inputNotifyPeer') throw {type: 'NETWORK_ERROR'};
        return {_: 'peerNotifySettings'};
      }
    });

    await expect(manager.getPeerSound({peerId: userPeerId})).rejects.toEqual({type: 'NETWORK_ERROR'});
  });

  test('a ringtone, the chat\'s own or the type\'s it inherits, is the one played: none, the default and a topic\'s own come first', () => {
    const {manager} = createManager();
    const ringtone = (id: string) => ({_: 'notificationSoundRingtone', id});
    setSettings(manager, {
      notifyPeer: {
        [userPeerId]: {_: 'peerNotifySettings'},
        [groupPeerId]: {_: 'peerNotifySettings', other_sound: ringtone('2')},
        [discussionPeerId]: {_: 'peerNotifySettings', other_sound: {_: 'notificationSoundDefault'}}
      },
      notifyForumTopic: {
        [groupPeerId + '_7']: {_: 'peerNotifySettings', other_sound: ringtone('3')},
        [groupPeerId + '_8']: {_: 'peerNotifySettings'}
      },
      notifyUsers: {_: 'peerNotifySettings', other_sound: ringtone('1')},
      notifyChats: {_: 'peerNotifySettings', other_sound: ringtone('4')}
    });

    expect(manager.getPeerLocalSound({peerId: userPeerId})).toEqual(ringtone('1'));
    expect(manager.getPeerLocalSound({peerId: groupPeerId})).toEqual(ringtone('2'));
    expect(manager.getPeerLocalSound({peerId: groupPeerId, threadId: 7})).toEqual(ringtone('3'));
    expect(manager.getPeerLocalSound({peerId: groupPeerId, threadId: 8})).toEqual(ringtone('2'));
    expect(manager.getPeerLocalSound({peerId: discussionPeerId})).toEqual({_: 'notificationSoundDefault'});
    expect(manager.getPeerLocalSound({peerId: selfPeerId}), 'a reminder').toEqual(ringtone('1'));
    expect(isSoundOff(manager, {peerId: groupPeerId})).toBe(false);
  });

  test('a chat\'s tone is its own sound, sent with the rest of its settings', async() => {
    const {manager, invokeApi} = createManager();
    setSettings(manager, {
      notifyPeer: {[userPeerId]: {_: 'peerNotifySettings', mute_until: 5, show_previews: true}}
    });

    await manager.setPeerSound({peerId: userPeerId}, {_: 'notificationSoundRingtone', id: '9'});
    expect(invokeApi.mock.calls[0][1]).toEqual({
      peer: inputNotifyPeer(userPeerId),
      settings: expect.objectContaining({mute_until: 5, show_previews: true, sound: {_: 'notificationSoundRingtone', id: '9'}})
    });
    expect(manager.getPeerLocalSound({peerId: userPeerId})).toEqual({_: 'notificationSoundRingtone', id: '9'});
  });

  test('settings go back to the server with this client\'s sounds, the rest as they are', () => {
    const settings: PeerNotifySettings = {
      _: 'peerNotifySettings',
      mute_until: 0,
      show_previews: true,
      stories_muted: false,
      ios_sound: {_: 'notificationSoundLocal', title: 'iOS', data: 'ios'},
      other_sound: {_: 'notificationSoundRingtone', id: '9'},
      stories_other_sound: {_: 'notificationSoundNone'}
    };

    expect(toInputPeerNotifySettings(settings)).toMatchObject({
      _: 'inputPeerNotifySettings',
      mute_until: 0,
      show_previews: true,
      stories_muted: false,
      sound: {_: 'notificationSoundRingtone', id: '9'},
      stories_sound: {_: 'notificationSoundNone'}
    });
    expect(settings._).toBe('peerNotifySettings');
  });
});

test('the text is shown in a notification by the topic\'s own choice, then the chat\'s, then the type\'s', async() => {
  const types = {
    notifyUsers: {_: 'peerNotifySettings', show_previews: true},
    notifyChats: {_: 'peerNotifySettings', show_previews: false},
    notifyBroadcasts: {_: 'peerNotifySettings', show_previews: true}
  };
  const {manager} = createManager({
    invokeApi: (_method, {peer}) => types[peer._.replace('inputN', 'n') as keyof typeof types] ?? {_: 'peerNotifySettings'}
  });
  Object.assign((manager as any).peerSettings, {
    notifyPeer: {
      [userPeerId]: {_: 'peerNotifySettings', show_previews: false},
      [groupPeerId]: {_: 'peerNotifySettings', show_previews: true}
    },
    notifyForumTopic: {
      [groupPeerId + '_7']: {_: 'peerNotifySettings', show_previews: false},
      [groupPeerId + '_8']: {_: 'peerNotifySettings'}
    },
    ...types
  });

  const messagesManager = new AppMessagesManager() as any;
  Object.assign(messagesManager, {
    appNotificationsManager: manager,
    appPeersManager: (manager as any).appPeersManager
  });
  const isShown = async(peerId: PeerId, threadId?: number) => (await messagesManager.getNotifyPeerSettings(peerId, threadId)).showPreview;

  expect(await isShown(userPeerId)).toBe(false);
  expect(await isShown(deletedPeerId)).toBe(true);
  expect(await isShown(selfPeerId)).toBe(true);
  expect(await isShown(groupPeerId)).toBe(true);
  expect(await isShown(groupPeerId, 7)).toBe(false);
  expect(await isShown(groupPeerId, 8)).toBe(true);
  expect(await isShown(discussionPeerId)).toBe(false);
});

describe('the types\' settings kept from the last session', () => {
  const setup = (answer: (type: string) => any) => {
    const created = createManager({invokeApi: (_method, {peer}) => answer(peer._)});
    Object.assign((created.manager as any).peerSettings, {
      notifyUsers: {_: 'peerNotifySettings', show_previews: true},
      notifyChats: {_: 'peerNotifySettings', show_previews: true},
      notifyBroadcasts: {_: 'peerNotifySettings', show_previews: true}
    });
    return created;
  };

  test('are given at once and checked with the server once, only a change is told', async() => {
    const {manager, invokeApi, saveUpdate} = setup((type) => ({
      _: 'peerNotifySettings',
      show_previews: true,
      ...(type === 'inputNotifyChats' && {mute_until: MUTE_UNTIL})
    }));

    const [, users] = await manager.getNotifyPeerTypeSettings();
    expect(users).toEqual({_: 'peerNotifySettings', show_previews: true});
    await manager.getNotifyPeerTypeSettings();
    await tick();

    expect(manager.isPeerLocalMuted({peerId: groupPeerId, respectType: true})).toBe(true);
    expect(manager.isPeerLocalMuted({peerId: userPeerId, respectType: true})).toBe(false);
    expect(invokeApi.mock.calls.map(([, {peer}]) => peer._).sort()).toEqual(['inputNotifyBroadcasts', 'inputNotifyChats', 'inputNotifyUsers']);
    expect(saveUpdate.mock.calls.map(([{peer}]) => peer._)).toEqual(['notifyChats']);
  });

  test('are checked once, though another type goes on failing', async() => {
    const {manager, invokeApi} = setup((type) => type === 'inputNotifyChats' ?
      Promise.reject({type: 'FLOOD_WAIT_90', code: 420}) :
      {_: 'peerNotifySettings', show_previews: true});
    delete (manager as any).peerSettings.notifyChats;

    for(let i = 0; i < 3; ++i) {
      await manager.getNotifyPeerTypeSettings().catch(noop);
      await tick();
    }

    expect(invokeApi).toHaveBeenCalledTimes(3);
  });

  test('that cannot be loaded leave a message its notification, without the text', async() => {
    const {manager} = setup(() => Promise.reject({type: 'FLOOD_WAIT_90', code: 420}));
    delete (manager as any).peerSettings.notifyUsers;
    const messagesManager = new AppMessagesManager() as any;
    Object.assign(messagesManager, {appNotificationsManager: manager, appPeersManager: (manager as any).appPeersManager});

    await expect(messagesManager.getNotifyPeerSettings(userPeerId)).rejects.toMatchObject({type: 'FLOOD_WAIT_90'});
    expect(await messagesManager.getNotifyPeerSettings(userPeerId, undefined, true)).toMatchObject({isUnknown: true, muted: false, showPreview: false});
  });

  test('changed here while they are asked for, are not put back', async() => {
    const answers: (() => void)[] = [];
    const {manager} = setup(() => new Promise((resolve) => {
      answers.push(() => resolve({_: 'peerNotifySettings', show_previews: false}));
    }));

    await manager.getNotifyPeerTypeSettings();
    manager.generateLocalNotifySettingsUpdate({_: 'inputNotifyChats'}, {_: 'inputPeerNotifySettings', show_previews: true, mute_until: MUTE_UNTIL});
    answers.forEach((release) => release());
    await tick();

    expect(manager.isPeerLocalPreviewShown({peerId: userPeerId}), 'not changed here').toBe(false);
    expect(manager.isPeerLocalPreviewShown({peerId: groupPeerId})).toBe(true);
    expect(manager.isPeerLocalMuted({peerId: groupPeerId, respectType: true})).toBe(true);
  });
});

describe('a failed request of the settings', () => {
  const failFirst = (answers: Record<string, any>) => {
    const failed = new Set<string>();
    return (method: string) => {
      if(!failed.has(method)) {
        failed.add(method);
        return Promise.reject(new Error('NETWORK'));
      }

      return answers[method] ?? {_: 'peerNotifySettings'};
    };
  };

  test('of a chat is not kept as its settings: asked for again, it is asked anew', async() => {
    const {manager, invokeApi} = createManager({invokeApi: failFirst({'account.getNotifySettings': {_: 'peerNotifySettings', mute_until: 5}})});
    const peer = inputNotifyPeer(userPeerId);

    await expect(manager.getNotifySettings(peer)).rejects.toThrow('NETWORK');
    await tick();
    await expect(manager.getNotifySettings(peer)).resolves.toMatchObject({mute_until: 5});
    expect(invokeApi.mock.calls.filter(([method]) => method === 'account.getNotifySettings')).toHaveLength(2);
  });

  test('of a chat that the server asked to wait out is not asked again before the wait is over', async() => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const {manager} = createManager({invokeApi: () => {
        if(++calls === 1) return Promise.reject({type: 'FLOOD_WAIT_90'});
        return {_: 'peerNotifySettings', mute_until: 5};
      }});
      const peer = inputNotifyPeer(userPeerId);

      await expect(manager.getNotifySettings(peer)).rejects.toMatchObject({type: 'FLOOD_WAIT_90'});
      await vi.advanceTimersByTimeAsync(60000);
      await expect(manager.getNotifySettings(peer)).rejects.toMatchObject({type: 'FLOOD_WAIT_90'});
      expect(calls).toBe(1);

      await vi.advanceTimersByTimeAsync(31000);
      await expect(manager.getNotifySettings(peer)).resolves.toMatchObject({mute_until: 5});
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('of the chat types is dropped at once, the flood wait stays with the chat\'s own request', async() => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const {manager} = createManager({invokeApi: () => ++calls <= 3 ? Promise.reject({type: 'FLOOD_WAIT_90'}) : {_: 'peerNotifySettings'}});

      await expect(manager.getNotifyPeerTypeSettings()).rejects.toMatchObject({type: 'FLOOD_WAIT_90'});
      expect((manager as any).getNotifyPeerTypePromise).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test('of the chat types is asked anew', async() => {
    const {manager} = createManager({invokeApi: failFirst({})});

    await expect(manager.getNotifyPeerTypeSettings()).rejects.toThrow('NETWORK');
    await tick();
    await expect(manager.getNotifyPeerTypeSettings()).resolves.toHaveLength(3);
  });

  test('of the sign-up notification is asked anew', async() => {
    const {manager} = createManager({invokeApi: failFirst({'account.getContactSignUpNotification': false})});

    await expect(manager.getContactSignUpNotification()).rejects.toThrow('NETWORK');
    await tick();
    await expect(manager.getContactSignUpNotification()).resolves.toBe(true);
  });

  test('of the reactions settings is asked anew', async() => {
    const {manager} = createManager({invokeApi: failFirst({'account.getReactionsNotifySettings': {_: 'reactionsNotifySettings'}})});

    await expect(manager.getReactionsNotifySettings() as Promise<any>).rejects.toThrow('NETWORK');
    await tick();
    await expect(manager.getReactionsNotifySettings() as Promise<any>).resolves.toEqual({_: 'reactionsNotifySettings'});
  });
});

test('a group muted by the groups\' own setting is unmuted by its toggle, not muted once more', async() => {
  const {manager, invokeApi, saveUpdate} = createManager();
  saveUpdate({_: 'updateNotifySettings', peer: {_: 'notifyChats'}, notify_settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}});
  expect(manager.isPeerLocalMuted({peerId: groupPeerId})).toBe(true);

  const messages = new AppMessagesManager();
  Object.assign(messages as any, {
    appNotificationsManager: manager,
    appPeersManager: (manager as any).appPeersManager
  });
  const mutePeer = vi.spyOn(messages, 'mutePeer').mockResolvedValue(undefined as any);
  await messages.togglePeerMute({peerId: groupPeerId});
  expect(mutePeer).toHaveBeenCalledWith(expect.objectContaining({peerId: groupPeerId, muteUntil: 0}));
  expect(invokeApi).not.toHaveBeenCalled();
});
