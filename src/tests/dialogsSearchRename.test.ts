import {FOLDER_ID_ALL} from '@appManagers/constants';
import {createListeningAllChatsStorage, DIALOG_DATE as DATE} from '@/tests/helpers/dialogsStorage';

// * The chat list's own search (the chats of the left column's search, its chips, the forward and share pickers) looks
// * a chat up by the words it was indexed with when its dialog was saved. A dialog is saved again only when the server
// * sends it (a page of the list), not when a new message moves it up: a group renamed since, or a user who took a new
// * name or username, was found by the old name only, and not by the new one, for the rest of the session.
// * (The same as contactsSearchRename.test.ts for the contacts' index.)
describe('a chat found by the chat list\'s search', () => {
  const setup = async() => {
    const chats = await createListeningAllChatsStorage();
    const {storage} = chats;
    const names = new Map<PeerId, string>();
    (storage as any).appPeersManager.getPeerSearchText = (peerId: PeerId) => '%pu ' + (names.get(peerId) ?? '');

    const find = async(query: string) => {
      const {dialogs} = await storage.getDialogs({query, filterId: FOLDER_ID_ALL, limit: 20});
      return dialogs.map((dialog) => +dialog.peerId);
    };

    return {...chats, names, find};
  };

  test('is found by the name it was given, not the old one', async() => {
    const {save, names, listeners, find} = await setup();
    names.set(100 as PeerId, 'Team');
    save(100, 1, DATE);
    expect(await find('team')).toEqual([100]);

    // * as the peers' managers tell of it, the name already changed
    names.set(100 as PeerId, 'Project X');
    listeners.get('peer_title_edit')?.({peerId: 100 as PeerId});

    expect(await find('project')).toEqual([100]);
    expect(await find('team')).toEqual([]);
  });

  test('the query it was found by, asked again right after it was renamed, finds it no more', async() => {
    const {save, names, listeners, find} = await setup();
    names.set(100 as PeerId, 'Team');
    save(100, 1, DATE);
    expect(await find('team')).toEqual([100]);

    names.set(100 as PeerId, 'Project X');
    listeners.get('peer_title_edit')?.({peerId: 100 as PeerId});

    expect(await find('team')).toEqual([]);
  });

  test('a renamed topic leaves the chat\'s own words as they are', async() => {
    const {save, names, listeners, find} = await setup();
    names.set(100 as PeerId, 'Team');
    save(100, 1, DATE);

    names.set(100 as PeerId, 'Project X');
    listeners.get('peer_title_edit')?.({peerId: 100 as PeerId, threadId: 5});

    expect(await find('team')).toEqual([100]);
  });

  // * any peer seen anywhere tells of a new name: the index of the list's chats would grow with all of them
  test('a peer with no chat in the list is not put in its index', async() => {
    const {storage, names, listeners} = await setup();
    names.set(300 as PeerId, 'Stranger');
    listeners.get('peer_title_edit')?.({peerId: 300 as PeerId});

    expect((storage as any).dialogsIndex.search('stranger').size).toBe(0);
  });
});
