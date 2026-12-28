import {AppUsersManager} from '@appManagers/appUsersManager';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import type {Update, User, UserStatus} from '@layer';
import '@helpers/peerIdPolyfill';
import tsNow from '@helpers/tsNow';

const USER_ID = 10 as UserId;

function setup(status: UserStatus, serverTimeOffset = 0) {
  const mirror = vi.fn();
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: mirror} as any);

  const user = {_: 'user', id: USER_ID, pFlags: {contact: true}, status} as User.user;
  const manager = new AppUsersManager();
  Object.assign(manager as any, {
    users: {[USER_ID]: user},
    storage: {set: vi.fn()},
    peersStorage: {isPeerNeeded: () => true},
    rootScope: {dispatchEvent: vi.fn()},
    apiUpdatesManager: {updatesState: {syncLoading: false}},
    timeManager: {getServerTimeOffset: () => serverTimeOffset}
  });

  const mirrored = () => mirror.mock.calls
  .filter(([method, payload]) => method === 'mirror' && payload.key === '' + USER_ID)
  .map(([, payload]) => (payload.value as User.user).status?._)
  .slice(-1)[0];

  return {manager, user, mirrored};
}

const offline = (): UserStatus => ({_: 'userStatusOffline', was_online: tsNow(true) - 3600});
const online = (): UserStatus => ({_: 'userStatusOnline', expires: tsNow(true) + 300});

describe('a user\'s status reaches the tabs\' copy', () => {
  test('when the server says it changed', () => {
    const {manager, mirrored} = setup(offline());

    (manager as any).onUpdateUserStatus({
      _: 'updateUserStatus',
      user_id: USER_ID,
      status: online()
    } as Update.updateUserStatus);

    expect(mirrored()).toBe('userStatusOnline');
  });

  test('when an online runs out', () => {
    const {manager, mirrored} = setup({_: 'userStatusOnline', expires: tsNow(true) - 1});

    (manager as any).updateUsersStatuses();

    expect(mirrored()).toBe('userStatusOffline');
  });

  test('when the user is seen active', () => {
    const {manager, mirrored} = setup(offline());

    manager.forceUserOnline(USER_ID);

    expect(mirrored()).toBe('userStatusOnline');
  });

  test('when it is set here', () => {
    const {manager, mirrored} = setup(online());

    manager.setUserStatus(USER_ID, true);

    expect(mirrored()).toBe('userStatusOffline');
  });

  test('when the contacts\' statuses are asked for anew, my own left as it is', async() => {
    const {manager, user, mirrored} = setup({_: 'userStatusRecently', pFlags: {}});
    const myId = 1 as UserId;
    const me = {_: 'user', id: myId, pFlags: {self: true}, status: online()} as User.user;
    (manager as any).users[myId] = me;
    (manager as any).rootScope.myId = myId.toPeerId(false);
    (manager as any).apiManager = {invokeApiSingleProcess: async({processResult}: any) => processResult([
      {_: 'contactStatus', user_id: USER_ID, status: offline()},
      {_: 'contactStatus', user_id: myId, status: offline()}
    ])};

    await manager.reloadContactsStatuses();

    expect(user.status?._).toBe('userStatusOffline');
    expect(mirrored()).toBe('userStatusOffline');
    expect(me.status?._).toBe('userStatusOnline');
  });
});

describe('a status made here keeps its time when the user is saved again', () => {
  const OFFSET = 100;

  test('after the user is seen active', () => {
    const {manager, user} = setup(offline(), OFFSET);

    manager.forceUserOnline(USER_ID);
    const {expires} = user.status as UserStatus.userStatusOnline;
    (manager as any).saveUserStatus(user.status);

    expect((user.status as UserStatus.userStatusOnline).expires).toBe(expires);
  });

  test('after it is set here', () => {
    const {manager, user} = setup(online(), OFFSET);

    manager.setUserStatus(USER_ID, true);
    const {was_online} = user.status as UserStatus.userStatusOffline;
    (manager as any).saveUserStatus(user.status);
    expect((user.status as UserStatus.userStatusOffline).was_online).toBe(was_online);

    manager.setUserStatus(USER_ID, false);
    const {expires} = user.status as UserStatus.userStatusOnline;
    expect(expires).toBeTypeOf('number');
    (manager as any).saveUserStatus(user.status);
    expect((user.status as UserStatus.userStatusOnline).expires).toBe(expires);
  });

  test('after an online ran out', () => {
    const {manager, user} = setup({_: 'userStatusOnline', expires: tsNow(true) - 1}, OFFSET);
    (user.status as any).saved = true;

    (manager as any).updateUsersStatuses();
    const {was_online} = user.status as UserStatus.userStatusOffline;
    (manager as any).saveUserStatus(user.status);

    expect((user.status as UserStatus.userStatusOffline).was_online).toBe(was_online);
  });
});

describe('a hidden last seen stays hidden after the user is seen active', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ['userStatusRecently', {}],
    ['userStatusRecently', {by_me: true}],
    ['userStatusLastWeek', {by_me: true}],
    ['userStatusLastMonth', {}]
  ] as const)('%s %o', (_, pFlags) => {
    vi.useFakeTimers();
    const {manager, user, mirrored} = setup({_, pFlags} as UserStatus);

    manager.forceUserOnline(USER_ID);
    expect(mirrored()).toBe('userStatusOnline');

    vi.advanceTimersByTime(62e3);
    (manager as any).updateUsersStatuses();

    expect(user.status).toEqual({_: 'userStatusRecently', pFlags});
    expect(mirrored()).toBe('userStatusRecently');
  });
});
