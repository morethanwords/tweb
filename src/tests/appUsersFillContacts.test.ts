import type {User} from '@layer';
import makeError from '@helpers/makeError';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import withTimeout from '@helpers/schedulers/withTimeout';
import '@helpers/peerIdPolyfill';
import {makeContactUser, makeContactsAnswer, makeContactsManager, makeUserSavingManager} from '@/tests/helpers/contactsManager';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';

// The dialogs of a custom folder wait for the contacts (dialogsStorage.prepareFolderForFilter, before getDialogs
// reads them and calls itself again), and so does the contacts list. When contacts.getContacts failed (a flood wait,
// a server error), the promise they waited on never settled - the folder stayed empty until a reload - and the next
// call handed out the same promise again.

const HUNG = 'hung';
const settled = <T>(promise: Promise<T>) => withTimeout(promise, 50, HUNG);
const flood = () => makeError('FLOOD_WAIT_30' as ErrorType);

const setup = makeContactsManager;

describe('the contacts, when their request fails', () => {
  test('let whoever waits for them go on with the ones known', async() => {
    const {manager, invokeApi} = setup();
    invokeApi.mockRejectedValueOnce(flood());

    const {promise} = manager.fillContacts();

    expect(await settled(promise)).toEqual(new Set());
  });

  test('do not make a folder that waited for them wait again', async() => {
    const {manager, invokeApi} = setup();
    invokeApi.mockRejectedValue(flood());
    const first = manager.fillContacts();
    expect(first.cached).toBeFalsy();
    await settled(first.promise);

    // * as getDialogs does once the folder is prepared: a wait for each refusal would ask the server in a loop
    const again = manager.fillContacts();

    expect(again.cached).toBe(true);
    expect(await settled(again.promise)).toEqual(new Set());
  });

  test('are asked for again by the next call, and are there once the server answers', async() => {
    const {manager, invokeApi} = setup();
    invokeApi.mockRejectedValueOnce(flood());
    await settled(manager.fillContacts().promise);

    invokeApi.mockResolvedValueOnce(makeContactsAnswer([10]));
    const known = manager.fillContacts().promise;

    expect(invokeApi).toHaveBeenCalledTimes(2);
    await vi.waitFor(async() => expect([...await settled(manager.fillContacts().promise) as Set<UserId>]).toEqual([10]));
    // * the set handed out with the refusal is the one the answer fills
    expect([...await known]).toEqual([10]);
    expect(invokeApi).toHaveBeenCalledTimes(2);
  });
});

describe('the close friends', () => {
  test('are not replaced from contacts that could not be loaded', async() => {
    const {manager, invokeApi} = setup();
    invokeApi.mockImplementation(async(method: string) => {
      if(method === 'contacts.getContacts') throw flood();
      return true;
    });

    await expect(manager.updateCloseFriends([(30 as UserId).toPeerId(false)], [])).rejects.toThrow();
    // * the list sent would have been the new one alone: the close friends there are would have been dropped
    expect(invokeApi).not.toHaveBeenCalledWith('contacts.editCloseFriends', expect.anything());
  });

  test('are replaced from contacts the server gave', async() => {
    const {manager, invokeApi} = setup();
    (manager as any).users[10] = {_: 'user', id: 10, pFlags: {contact: true, close_friend: true}};
    invokeApi.mockImplementation(async(method: string) => {
      if(method === 'contacts.getContacts') {
        return makeContactsAnswer([10]);
      }

      return true;
    });

    await manager.updateCloseFriends([(30 as UserId).toPeerId(false)], []);

    expect(invokeApi).toHaveBeenCalledWith('contacts.editCloseFriends', {id: [10, 30]});
  });
});

// * a session's list starts from the users kept on disk with their contact flags (the manager's `after`), then the
// * server's list comes: the server's is the truth, but no older than what was done meanwhile
describe('the contacts kept from the last time', () => {
  const user = (id: number) => makeContactUser(id, 'User ' + id);

  const start = async(stored: User.user[]) => {
    const {manager, invokeApi, dispatchEvent} = makeUserSavingManager();
    const any = manager as any;
    Object.assign(any, {
      appStateManager: {getState: async() => ({contactsListCachedTime: 1}), pushToState: vi.fn()},
      appStoragesManager: {loadStorage: async() => ({results: stored, storage: {getFromCache: noop, set: vi.fn(), delete: vi.fn()}})},
      appStoriesManager: {saveApiPeerStories: noop},
      appProfileManager: {getCachedFullUser: noop},
      apiUpdatesManager: {addMultipleEventsListeners: vi.fn()}
    });
    Object.assign(any.rootScope, {addEventListener: vi.fn()});
    Object.assign(any.peersStorage, {addEventListener: vi.fn()});
    vi.useFakeTimers();
    try {
      await any.after();
    } finally {
      vi.useRealTimers();
    }

    const contactsUpdates = (userId: number) => dispatchedEvents(dispatchEvent, 'contacts_update').filter((id) => id === userId);
    return {manager, invokeApi, contactsUpdates, releasePeer: any.peersStorage.releasePeer as ReturnType<typeof vi.fn>};
  };

  test('drop one who stopped being a contact while the client was away, once the server\'s list says so', async() => {
    const {manager, invokeApi, contactsUpdates, releasePeer} = await start([user(10), user(20)]);
    expect(manager.isContact(20)).toBe(true);
    invokeApi.mockResolvedValue(makeContactsAnswer([10], [user(10)]));

    await manager.fillContacts().promise;
    await vi.waitFor(() => expect(manager.isContact(20)).toBe(false));

    expect([...await manager.getContacts()]).toEqual([10]);
    expect(manager.getUser(20).pFlags.contact).toBeFalsy();
    // * the views that show the list hear of it once, and the user is not kept for the list any more
    expect(contactsUpdates(20)).toHaveLength(1);
    expect(releasePeer).toHaveBeenCalledWith((20).toPeerId(), 'contact');
  });

  test('keep one made a contact while the server\'s list was on its way, which is older than that', async() => {
    const {manager, invokeApi, contactsUpdates, releasePeer} = await start([user(10), user(20)]);
    const pending = deferredPromise<any>();
    invokeApi.mockReturnValue(pending);
    manager.fillContacts();

    // * added on this device (or another) meanwhile: the user comes as a contact
    manager.saveApiUsers([user(30)]);
    pending.resolve(makeContactsAnswer([10], [user(10)]));
    await vi.waitFor(() => expect(manager.isContact(20)).toBe(false));

    expect([...await manager.getContacts()].sort()).toEqual([10, 30]);
    expect(manager.isContact(30)).toBe(true);
    expect(contactsUpdates(30)).toHaveLength(1);
    expect(releasePeer).not.toHaveBeenCalledWith((30).toPeerId(), 'contact');
  });
});
