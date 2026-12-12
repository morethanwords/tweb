import {createDialogsStorage} from '@/tests/helpers/dialogsStorage';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';

const forumPeerId = (5 as ChatId).toPeerId(true);
const myId = (100 as UserId).toPeerId(false);

describe('dialogs: what deleting a dialog says is gone (DialogsStorage.dropDialogOnDeletion)', () => {
  test.each([
    ['a forum\'s topic deleted does not delete the forum', forumPeerId, 1003, []],
    ['a chat of Saved Messages deleted does not delete Saved Messages', myId, (7 as UserId).toPeerId(false), []],
    ['a chat deleted is gone', forumPeerId, undefined, [forumPeerId]]
  ])('%s', (_, peerId, topicOrSavedId, gone) => {
    const dispatchEvent = vi.fn();
    const deletePeerWidgetStorage = vi.fn();
    const storage = createDialogsStorage({
      rootScope: {dispatchEvent},
      appPeersManager: {isBroadcast: () => false},
      appWidgetsManager: {deletePeerWidgetStorage}
    });

    storage.dropDialogOnDeletion(peerId, topicOrSavedId);
    expect(dispatchedEvents(dispatchEvent, 'peer_deleted')).toEqual(gone);
    expect(deletePeerWidgetStorage.mock.calls).toEqual(gone.map((peerId) => [peerId]));
  });
});
