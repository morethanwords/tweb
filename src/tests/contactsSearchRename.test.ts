import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {User} from '@layer';
import noop from '@helpers/noop';
import {makeContactUser, makeContactsAnswer, makeUser, makeUserSavingManager} from '@/tests/helpers/contactsManager';

const USER_ID = 10 as UserId;

const contact = (first_name: string, username?: string): User.user => ({
  ...makeContactUser(USER_ID, first_name),
  usernames: username ? [{_: 'username', username, pFlags: {active: true}}] : undefined
});

async function setup() {
  const {manager, invokeApi} = makeUserSavingManager();
  Object.assign(manager as any, {appStoriesManager: {saveApiPeerStories: noop}});
  invokeApi.mockResolvedValue(makeContactsAnswer([USER_ID], [contact('Anna')]));
  await manager.getContacts();

  return manager;
}

describe('a contact found by search', () => {
  it('finds Александр by Alex as well as Aleks, keeping the contacts in order', async() => {
    const {manager, invokeApi} = makeUserSavingManager();
    invokeApi.mockResolvedValue(makeContactsAnswer([10, 20, 30], [
      makeContactUser(10, 'Alexandra'),
      makeContactUser(20, 'Александр'),
      makeContactUser(30, 'Alex')
    ]));

    expect(await manager.getContactsPeerIds('Алекс', false, 'none')).toEqual([20]);
    expect(await manager.getContactsPeerIds('Aleks', false, 'none')).toEqual([20]);
    expect(await manager.getContactsPeerIds('Alex', false, 'none')).toEqual([10, 20, 30]);
    expect(await manager.getContactsPeerIds('Alexandr', false, 'none')).toEqual([10, 20]);
    expect(await manager.getContactsPeerIds('Алеч', false, 'none')).toEqual([]);
  });

  it('keeps the regular кс transliteration in other names', async() => {
    const manager = await setup();
    manager.saveApiUser(contact('Максим'));
    expect(await manager.getContacts('max')).toEqual([USER_ID]);
    expect(await manager.getContacts('maks')).toEqual([USER_ID]);
  });

  it('is found by the name they were given, not the old one', async() => {
    const manager = await setup();
    manager.saveApiUser(contact('Annie'));

    expect(await manager.getContacts('annie')).toEqual([USER_ID]);
    expect(await manager.getContacts('anna')).toEqual([]);
  });

  it('is found by a new username', async() => {
    const manager = await setup();
    manager.saveApiUser(contact('Anna', 'anna_new'));

    expect(await manager.getContacts('anna_new')).toEqual([USER_ID]);
  });
});

it('Saved Messages are found by their name in the interface\'s language and by the English one', async() => {
  const manager = await setup();
  const selfId = manager.userId;
  manager.saveApiUser({...makeUser(selfId, 'Boris'), pFlags: {self: true}});

  expect(await manager.getContacts('избр', 'Избранное')).toEqual([selfId]);
  expect(await manager.getContacts('saved', 'Избранное')).toEqual([selfId]);
  expect(await manager.getContacts('избр')).toEqual([]);
});
