import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {TextWithEntities, User, UserFull} from '@layer';
import {AppUsersManager} from '@appManagers/appUsersManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import pause from '@helpers/schedulers/pause';
import EventListenerBase from '@helpers/eventListenerBase';
import startManager from '@/tests/helpers/startManager';

// Two updates about a user the client did not listen for at all:
// - updateUser ("what the full profile holds changed, ask for it again"): an open profile kept what it had until the
//   full user ran out on its own; the client's own updateUser after a new profile photo went nowhere either.
//   Telegram Desktop asks again for a user it loaded fully (api_updates.cpp, mtpc_updateUser -> updateFullForced).
// - updateUserPhone: a user's new number was never applied (desktop: mtpc_updateUserPhone -> setPhone).

const USER_ID = 10 as UserId;

describe('a user\'s new number', () => {
  it('is the user\'s', () => {
    const saveApiUser = vi.fn();
    const manager = new AppUsersManager();
    const dispatch = startManager(manager, {saveApiUser});
    (manager as any).users[USER_ID] = {_: 'user', id: USER_ID, phone: '15550001', pFlags: {}} as User.user;

    dispatch({_: 'updateUserPhone', user_id: USER_ID, phone: '15550002'});

    expect(saveApiUser).toHaveBeenCalledWith(expect.objectContaining({id: USER_ID, phone: '15550002'}), true);
  });
});

describe('a user whose full profile changed', () => {
  function setup(hasFull: boolean) {
    const getProfile = vi.fn().mockResolvedValue({});
    const manager = new AppProfileManager();
    const dispatch = startManager(manager, {getProfile});
    if(hasFull) {
      (manager as any).usersFull[USER_ID] = {_: 'userFull', id: USER_ID, pFlags: {}} as UserFull.userFull;
    }

    dispatch({_: 'updateUser', user_id: USER_ID});
    return getProfile;
  }

  it('is asked for again when their profile is loaded here', () => {
    expect(setup(true)).toHaveBeenCalledWith(USER_ID, true);
  });

  it('is not asked for when nothing of them is loaded', () => {
    expect(setup(false)).not.toHaveBeenCalled();
  });

  it('asked anew, is not the answer to a request sent before the change', async() => {
    const {manager, calls, invokeApi, saveFullPeerResult} = makeProfileManager();

    const before = manager.getProfile(USER_ID);
    const anew = manager.getProfile(USER_ID, true);
    expect(invokeApi).toHaveBeenCalledTimes(2);

    // * the newer answer comes first and is done before the older one comes
    calls[1].deferred.resolve({full_user: {about: 'new'}});
    await expect(anew).resolves.toEqual({about: 'new'});
    calls[0].deferred.resolve({full_user: {about: 'old'}});

    // * whoever asked before gets the newer answer too, and the older one is never saved over it
    await expect(before).resolves.toEqual({about: 'new'});
    expect(saveFullPeerResult).toHaveBeenCalledTimes(1);
  });
});

// * a profile manager started as the worker starts it, whose requests wait for the test to answer them, a full user's
// * answer saved as its `full_user`, and the root scope's events heard as the worker hears them
function makeProfileManager(stubs: {[key: string]: any} = {}) {
  const {calls, invokeApi} = createDeferredCalls();
  const saveFullPeerResult = vi.fn((_peerId: PeerId, result: {full_user: object}) => result.full_user);
  const rootScope = Object.assign(new EventListenerBase<any>(), {myId: USER_ID.toPeerId()});
  const manager = new AppProfileManager();
  const dispatch = startManager(manager, {
    apiManager: Object.assign(makeApiManagerMethods(invokeApi), {apiPromisesCacheable: {}}),
    appNotificationsManager: {getSettingsClock: () => 0},
    rootScope,
    saveFullPeerResult,
    ...stubs,
    appUsersManager: {
      getUserInput: () => ({_: 'inputUser', user_id: USER_ID, access_hash: 0}),
      getUser: () => ({_: 'user', id: USER_ID, pFlags: {}}),
      getApiUsers: vi.fn().mockResolvedValue([]),
      saveApiUser: vi.fn(),
      saveApiUsers: vi.fn(),
      ...stubs.appUsersManager
    }
  });
  (manager as any).apiUpdatesManager.processLocalUpdate = dispatch;
  (manager as any).usersFull[USER_ID] = {_: 'userFull', id: USER_ID, pFlags: {}} as UserFull.userFull;

  const fullUserCalls = () => calls.filter((_call, i) => invokeApi.mock.calls[i][0] === 'users.getFullUser');
  return {manager, rootScope, calls, invokeApi, saveFullPeerResult, fullUserCalls};
}

// A full user asked for before a change of the user made here, and answered after it, held what the change replaced:
// saved, it put back a deleted photo, the old name, the old block state (the profile asked anew on updateUser is such a
// request when the change comes while it is on its way)
describe('a full user asked for before a change of the user made here', () => {
  const note = {_: 'textWithEntities', text: 'note', entities: []} as TextWithEntities;
  // * each change, and the answer of its own request if it makes one
  const changes: [string, (manager: AppProfileManager) => unknown, unknown][] = [
    ['the photos were deleted', (manager) => manager.deletePhotos(['1']), [1]],
    ['the name changed', (manager) => manager.updateProfile('New'), {_: 'user', id: USER_ID, first_name: 'New', pFlags: {}}],
    ['a bot\'s name and bio changed', (manager) => manager.setBotInfo(USER_ID, 'Bot', 'about'), true],
    ['the note changed', (manager) => manager.updateUserNote(USER_ID, note), true],
    ['the user was blocked', (manager) => (manager as any).onUpdatePeerBlocked({
      _: 'updatePeerBlocked',
      peer_id: {_: 'peerUser', user_id: USER_ID},
      pFlags: {blocked: true}
    }), undefined],
    // * what the users manager tells of a user it saved changed: a new number, name, emoji status
    ['the user changed (a new number)', (manager) => (manager as any).rootScope.dispatchEvent('user_update', USER_ID), undefined]
  ];

  async function change(
    {manager, calls}: ReturnType<typeof makeProfileManager>,
    [, run, answer]: typeof changes[number]
  ) {
    const made = calls.length;
    const changed = run(manager);
    if(calls.length > made) calls[made].deferred.resolve(answer);
    await changed;
  }

  function makeChangeableManager() {
    return makeProfileManager({
      appPhotosManager: {getPhoto: (id: string) => ({_: 'photo', id, access_hash: 0, file_reference: new Uint8Array()})},
      appPeersManager: {getPeerId: () => USER_ID.toPeerId(), isUser: () => true}
    });
  }

  it.each(changes)('answered after %s, is asked for again rather than saved', async(...entry) => {
    const setup = makeChangeableManager();
    const {manager, saveFullPeerResult, fullUserCalls} = setup;

    const profile = manager.getProfile(USER_ID, true);
    await change(setup, entry);

    fullUserCalls()[0].deferred.resolve({full_user: {about: 'before the change'}});
    await pause(0);
    expect(saveFullPeerResult).not.toHaveBeenCalled();
    expect(fullUserCalls()).toHaveLength(2);

    fullUserCalls()[1].deferred.resolve({full_user: {about: 'after it'}});
    await expect(profile).resolves.toEqual({about: 'after it'});
    expect(saveFullPeerResult).toHaveBeenCalledTimes(1);
  });

  it('answered before the change, is saved as it is', async() => {
    const setup = makeChangeableManager();
    const {manager, saveFullPeerResult, fullUserCalls} = setup;

    const profile = manager.getProfile(USER_ID, true);
    fullUserCalls()[0].deferred.resolve({full_user: {about: 'before'}});
    await expect(profile).resolves.toEqual({about: 'before'});

    await change(setup, changes[1]);

    expect(saveFullPeerResult).toHaveBeenCalledTimes(1);
    expect(fullUserCalls()).toHaveLength(1);
  });

  it('asked for by a new photo\'s own updateUser, is the changed one and is saved', async() => {
    const {manager, calls, saveFullPeerResult, fullUserCalls} = makeProfileManager({
      appPeersManager: {peerId: USER_ID.toPeerId()},
      appPhotosManager: {savePhoto: vi.fn()}
    });

    const uploaded = manager.uploadProfilePhoto({file: {_: 'inputFile'} as any});
    calls[0].deferred.resolve({photo: {_: 'photo', id: '2', sizes: []}, users: [{_: 'user', id: USER_ID, pFlags: {}}]});
    await uploaded;

    expect(fullUserCalls()).toHaveLength(1);
    fullUserCalls()[0].deferred.resolve({full_user: {about: 'with the new photo'}});
    await pause(0);
    expect(saveFullPeerResult).toHaveBeenCalledTimes(1);
    expect(fullUserCalls()).toHaveLength(1);
  });
});
