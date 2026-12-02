import {vi} from 'vitest';
import type {ContactsContacts, ContactsTopPeers, User} from '@layer';
import {AppUsersManager} from '@appManagers/appUsersManager';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import PeersStorage from '@lib/storages/peers';

/**
 * A users manager as the contacts see it: its own state, the server behind `invokeApi`, peers kept by a stub
 */
export function makeContactsManager() {
  const manager = new AppUsersManager();
  const invokeApi = vi.fn();
  Object.assign(manager, {
    apiManager: {invokeApi},
    appStateManager: {pushToState: vi.fn()},
    peersStorage: {requestPeer: vi.fn(), releasePeer: vi.fn(), requestPeersForKey: vi.fn()},
    rootScope: {myId: (1 as UserId).toPeerId(false)}
  });
  manager.clear(true);

  return {manager, invokeApi};
}

/**
 * A contacts manager that can save users: the worker's message port, its storage and peer retention stubbed, the
 * events it dispatches caught in `dispatchEvent`
 */
export function makeUserSavingManager() {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
  const dispatchEvent = vi.fn();
  const {manager, invokeApi} = makeContactsManager();
  Object.assign(manager as any, {storage: {set: vi.fn()}});
  Object.assign((manager as any).peersStorage, {isPeerNeeded: () => false});
  Object.assign((manager as any).rootScope, {dispatchEvent});

  return {manager, invokeApi, dispatchEvent};
}

/**
 * A users manager as its top peer lists see it: the state keeping `topPeersCache`, the server behind `invokeApi` (each
 * test gives its answers), the peers the lists name kept by a real peers storage
 */
export function makeTopPeersManager(topPeersCache: any = {}) {
  const state = {topPeersCache};
  const pushToState = vi.fn();
  const {manager, invokeApi} = makeContactsManager();
  Object.assign(manager as any, {
    appStateManager: {getState: () => Promise.resolve(state), pushToState},
    appPeersManager: {getPeer: () => ({})},
    appChatsManager: {saveApiChats: vi.fn()},
    peersStorage: new PeersStorage()
  });
  (manager as any).saveApiUsers = vi.fn();

  return {manager, state, invokeApi, pushToState};
}

/** A user, by their id and first name */
export function makeUser(id: UserId, first_name: string): User.user {
  return {
    _: 'user',
    id,
    access_hash: '1',
    first_name,
    pFlags: {}
  };
}

/** A user who is a contact, by their id and first name */
export function makeContactUser(id: UserId, first_name: string): User.user {
  return {...makeUser(id, first_name), phone: '15550001', pFlags: {contact: true}};
}

/** The server's list of contacts (contacts.getContacts): the ids it names, with the users it hands along */
export function makeContactsAnswer(contacts: UserId[], users: User.user[] = []): ContactsContacts.contactsContacts {
  return {
    _: 'contacts.contacts',
    contacts: contacts.map((id) => ({_: 'contact', user_id: id, mutual: false})),
    saved_count: 0,
    users
  };
}

/** The server's list of top correspondents (contacts.getTopPeers): the users it names, each rated 1, with the users it hands along */
export function makeTopPeersAnswer(userIds: UserId[], users: User.user[] = []): ContactsTopPeers.contactsTopPeers {
  return {
    _: 'contacts.topPeers',
    categories: [{
      _: 'topPeerCategoryPeers',
      category: {_: 'topPeerCategoryCorrespondents'},
      count: userIds.length,
      peers: userIds.map((user_id) => ({_: 'topPeer', peer: {_: 'peerUser', user_id}, rating: 1}))
    }],
    users,
    chats: []
  };
}
