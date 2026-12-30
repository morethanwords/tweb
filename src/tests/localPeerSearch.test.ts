import '@helpers/peerIdPolyfill';
import type {ChatParticipant, User} from '@layer';
import makeDialogPeers from '@/tests/helpers/dialogPeers';
import {AppPeersManager} from '@appManagers/appPeersManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import sortContacts from '@appManagers/utils/users/sortContacts';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {makeContactUser, makeContactsAnswer, makeUserSavingManager} from '@/tests/helpers/contactsManager';
import {createAllChatsStorage, createDialogsStorage, DIALOG_DATE, makeDialog} from '@/tests/helpers/dialogsStorage';

async function contacts(users: User.user[]) {
  const {manager, invokeApi} = makeUserSavingManager();
  Object.assign(manager, {appStoriesManager: {saveApiPeerStories: vi.fn()}});
  invokeApi.mockResolvedValue(makeContactsAnswer(users.map((user) => user.id), users));
  await manager.fillContacts().promise;
  return manager;
}

describe('local peer search', () => {
  test('every prefix must belong to the same contact, in either word order', async() => {
    const users = await contacts([
      {...makeContactUser(10, 'Élodie'), last_name: 'Martin'},
      {...makeContactUser(20, 'Melody'), last_name: 'Martin'},
      {...makeContactUser(30, 'Eloise'), last_name: 'Smart'}
    ]);

    expect(await users.getContacts('  MAR   elo ')).toEqual([10]);
    expect(await users.getContacts('Élo mar')).toEqual([10]);
    expect(await users.getContacts('mar smar')).toEqual([]);
  });

  test('transliteration and the other keyboard layout both find a two-word Cyrillic name', async() => {
    const users = await contacts([
      {...makeContactUser(10, 'Шура'), last_name: 'Петрова'},
      {...makeContactUser(20, 'Лаура'), last_name: 'Петрова'},
      {...makeContactUser(30, 'Шура'), last_name: 'Мирова'}
    ]);
    expect(await users.getContacts('petr Shu')).toEqual([10]);
    expect(await users.getContacts('iehf gtn')).toEqual([10]);
  });

  test('a second active username combines with a name, and disappears when switched off', async() => {
    const user = makeContactUser(10, 'Dana');
    const primary = {_: 'username', username: 'riverbank', pFlags: {active: true}} as const;
    const secondary = {_: 'username', username: 'nightshift', pFlags: {active: true}} as const;
    const users = await contacts([
      {...user, usernames: [primary, secondary]},
      {...makeContactUser(20, 'Boris'), username: 'nightshade'}
    ]);
    expect(await users.getContacts('@NIGHT da')).toEqual([10]);
    users.saveApiUser({...user, usernames: [primary, {...secondary, pFlags: {}}]});

    expect(await users.getContacts('@night')).toEqual([20]);
    expect(await users.getContacts('@river')).toEqual([10]);
  });

  test('a channel title and an active username are searchable together, including in the archive', async() => {
    const {appPeersManager, appChatsManager} = makeDialogPeers({
      40: {_: 'channel', pFlags: {broadcast: true}, title: 'City News', username: 'dailybulletin'},
      50: {_: 'channel', pFlags: {broadcast: true}, title: 'City News', usernames: [
        {_: 'username', username: 'dailytimes', pFlags: {active: true}},
        {_: 'username', username: 'eveningpost', pFlags: {}}
      ]}
    });
    const {storage, save} = createAllChatsStorage();
    Object.assign(storage, {appPeersManager, appChatsManager});
    save(-40, 1, DIALOG_DATE, {fields: {peer: {_: 'peerChannel', channel_id: 40}}});
    save(-50, 1, DIALOG_DATE, {fields: {peer: {_: 'peerChannel', channel_id: 50}, folder_id: FOLDER_ID_ARCHIVE}});
    storage.setDialogsLoaded(FOLDER_ID_ARCHIVE, true);

    expect(await storage.searchFolderDialogs('@DAILY cit', FOLDER_ID_ARCHIVE)).toEqual([-50]);
    expect(await storage.searchFolderDialogs('evening', FOLDER_ID_ARCHIVE)).toEqual([]);
  });

  test('an incomplete archive takes only archived hits from the server and keeps each chat once', async() => {
    const appUsersManager = await contacts([makeContactUser(10, 'Dana'), makeContactUser(20, 'Dana')]);
    const appPeersManager = Object.assign(new AppPeersManager(), {appUsersManager});
    Object.assign(appUsersManager, {searchContacts: async() => ({my_results: [20, 10, 30, 40]})});
    const storage = createDialogsStorage({
      appMessagesManager: {
        getDialogUnreadCount: () => 0,
        reloadConversation: async(peerId: PeerId) => makeDialog(peerId, {
          peerId,
          folder_id: peerId === 30 ? FOLDER_ID_ARCHIVE : 0
        })
      }
    });
    Object.assign(storage, {appPeersManager, appUsersManager});
    storage.saveDialog({dialog: makeDialog(10, {folder_id: FOLDER_ID_ARCHIVE})});
    storage.saveDialog({dialog: makeDialog(20)});

    expect((await storage.searchFolderDialogs('Dana', FOLDER_ID_ARCHIVE)).sort()).toEqual([10, 30]);
  });

  test('basic group admin search combines the role with the name and username', async() => {
    const appUsersManager = await contacts([
      {...makeContactUser(10, 'Ivan'), username: 'gardenclub'},
      {...makeContactUser(20, 'Iva'), username: 'gardener'},
      {...makeContactUser(30, 'Ivan'), username: 'forestclub'}
    ]);
    const appPeersManager = Object.assign(new AppPeersManager(), {appUsersManager});
    const participants: ChatParticipant[] = [
      {_: 'chatParticipantCreator', user_id: 30},
      {_: 'chatParticipant', user_id: 20, inviter_id: 30, date: 1},
      {_: 'chatParticipantAdmin', user_id: 10, inviter_id: 30, date: 2}
    ];
    const profile = new AppProfileManager();
    Object.assign(profile, {
      appPeersManager,
      appUsersManager,
      appChatsManager: {isChannel: () => false, isCommunity: () => false},
      getChatFull: () => ({participants: {_: 'chatParticipants', participants}})
    });
    const result = await profile.getParticipants({id: 40, filter: {_: 'channelParticipantsAdmins', q: 'gard iv'}});
    expect(result.participants.map(getParticipantPeerId)).toEqual([10]);
  });
});

test('a filtered list sorts equal first names by surname', async() => {
  const users = await contacts([
    {...makeContactUser(10, 'Sam'), last_name: 'Zane'},
    {...makeContactUser(20, 'Sam'), last_name: 'Dale'},
    {...makeContactUser(30, 'Sam'), last_name: 'Baker'},
    makeContactUser(40, 'Ada')
  ]);
  const ids = await users.getContactsPeerIds('sam', false, 'none');
  expect(sortContacts(ids, 'name', (id) => users.getUser(id)).peerIds).toEqual([30, 20, 10]);
});
