import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import {FilterType} from '@lib/storages/dialogs';
import {createDialogsStorage} from '@/tests/helpers/dialogsStorage';

const SELF = (1 as UserId).toPeerId(false);
const FORUM = (50 as ChatId).toPeerId(true);
const forumPeer = {_: 'peerChannel', channel_id: 50};

// TDLib asks for the pinned chats again when it is refused an order of them
test.each([
  ['chats', FOLDER_ID_ALL, FilterType.Folder, {_: 'updatePinnedDialogs', folder_id: FOLDER_ID_ALL}],
  ['saved chats', SELF, FilterType.Saved, {_: 'updatePinnedSavedDialogs'}],
  ['topics', FORUM, FilterType.Forum, {_: 'updatePinnedForumTopics', peer: forumPeer}]
])('the pinned %s are asked for again once the server refuses their new order', async(_, filterId, filterType, update) => {
  const processLocalUpdate = vi.fn();
  const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
    apiManager: {invokeApi: vi.fn().mockRejectedValue({type: 'FLOOD_WAIT_10'})},
    apiUpdatesManager: {processLocalUpdate},
    dialogsStorage: {getFilterType: () => filterType, handleDialogsPinned: vi.fn()},
    appPeersManager: {
      getInputDialogPeerById: vi.fn(),
      getInputPeerById: vi.fn(),
      getOutputPeer: () => forumPeer
    }
  }) as AppMessagesManager;

  await expect(manager.reorderPinnedDialogs({filterId, order: [2, 3]})).rejects.toMatchObject({type: 'FLOOD_WAIT_10'});
  expect(processLocalUpdate).toHaveBeenCalledExactlyOnceWith(update);
});

test('the saved chats asked for again keep their pins, in the server\'s order', async() => {
  const storage = createDialogsStorage() as any;
  const peerIds = [5, 6].map((id) => (id as UserId).toPeerId(false));
  Object.assign(storage, {
    apiManager: {
      invokeApi: async() => ({dialogs: peerIds.map((user_id) => ({_: 'savedDialog', peer: {_: 'peerUser', user_id}, pFlags: {pinned: true}}))})
    },
    appPeersManager: {peerId: SELF, getPeerId: (peer: any) => peer.user_id},
    applyDialogs: vi.fn()
  });
  const handled = vi.spyOn(storage, 'handleDialogsPinned').mockImplementation(() => {});

  storage.onUpdatePinnedDialogs({_: 'updatePinnedSavedDialogs'});
  await vi.waitFor(() => expect(handled).toHaveBeenCalledWith(SELF, peerIds));
});
