import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {TextWithEntities} from '@layer';
import {makeContactUser, makeUserSavingManager} from '@/tests/helpers/contactsManager';

const USER_ID = 10 as UserId;

function setup(contactsKnown: boolean) {
  const {manager, invokeApi, dispatchEvent} = makeUserSavingManager();
  Object.assign(manager as any, {contactsKnown});

  return {manager, dispatchEvent, invokeApi};
}

const newContact = () => makeContactUser(USER_ID, 'Anna');
const imported = () => ({
  _: 'contacts.importedContacts',
  imported: [{_: 'importedContact', user_id: USER_ID, client_id: '0'}],
  popular_invites: [],
  retry_contacts: [],
  users: [newContact()]
});

describe('a user first seen as a contact', () => {
  it('made by phone, is in the contacts list and found by name', async() => {
    const {manager, dispatchEvent, invokeApi} = setup(true);
    invokeApi.mockResolvedValue(imported());

    await expect(manager.importContacts([{phones: ['15550001'], first_name: 'Anna', last_name: ''}])).resolves.toEqual([USER_ID]);

    expect(await manager.getContacts('anna')).toEqual([USER_ID]);
    expect(dispatchEvent).toHaveBeenCalledWith('contacts_update', USER_ID);
  });

  it('is given the note written with the number', async() => {
    const {manager, invokeApi} = setup(true);
    invokeApi.mockResolvedValue(imported());
    const note: TextWithEntities = {_: 'textWithEntities', text: 'Met in Rome', entities: [{_: 'messageEntityBold', offset: 7, length: 4}]};

    const userFull: {note?: TextWithEntities} = {};
    (manager as any).appProfileManager = {
      modifyCachedFullUser: (userId: UserId, modify: (full: typeof userFull) => void) => userId === USER_ID && modify(userFull)
    };

    await manager.importContact('Anna', '', '15550001', note);

    expect(userFull.note).toEqual(note);

    expect(invokeApi).toHaveBeenCalledWith('contacts.importContacts', {
      contacts: [expect.objectContaining({phone: '15550001', note})]
    });
  });

  it('waits for the contacts list while it is not known: its fill brings them', () => {
    const {manager, dispatchEvent} = setup(false);
    manager.saveApiUser(newContact());

    expect(dispatchEvent).not.toHaveBeenCalledWith('contacts_update', USER_ID);
  });
});
