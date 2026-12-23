import {AppMessagesManager} from '@appManagers/appMessagesManager';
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
    const deleteKeptOfPeer = vi.fn();
    const storage = createDialogsStorage({
      rootScope: {dispatchEvent},
      appPeersManager: {isBroadcast: () => false},
      appMessagesManager: {deleteKeptOfPeer}
    });

    storage.dropDialogOnDeletion(peerId, topicOrSavedId);
    expect(dispatchedEvents(dispatchEvent, 'peer_deleted')).toEqual(gone);
    expect(deleteKeptOfPeer.mock.calls).toEqual(gone.map((peerId) => [peerId]));
  });
});

describe('what this device keeps beside the messages goes with them (AppMessagesManager.deleteKept*)', () => {
  const createManager = () => {
    const manager = Object.create(AppMessagesManager.prototype) as any;
    const widgets = {deletePeerWidgetStorage: vi.fn(), deleteWidgetStorageOf: vi.fn()};
    const transcriptions = {deletePeer: vi.fn(), deleteOf: vi.fn()};
    manager.appWidgetsManager = widgets;
    manager.getLocalTranscriptionsStore = () => transcriptions;
    return {manager, widgets, transcriptions};
  };

  test('a history up to a message: the widgets\' storage and the transcriptions made here, both up to it', () => {
    const {manager, widgets, transcriptions} = createManager();
    manager.deleteKeptOfPeer(forumPeerId, 42);
    expect(widgets.deletePeerWidgetStorage.mock.calls).toEqual([[forumPeerId, 42]]);
    expect(transcriptions.deletePeer.mock.calls).toEqual([[forumPeerId, 42]]);
  });

  test('some of its messages: both, of the same messages', () => {
    const {manager, widgets, transcriptions} = createManager();
    const scope = {topics: [7]};
    manager.deleteKeptOfMessages(forumPeerId, scope);
    expect(transcriptions.deleteOf.mock.calls).toEqual([[forumPeerId, scope]]);
    const [[widgetsPeerId, filter]] = widgets.deleteWidgetStorageOf.mock.calls;
    expect(widgetsPeerId).toBe(forumPeerId);
    const inTopic = (topic: number) => ({_: 'message', mid: 100, date: 1, reply_to: {_: 'messageReplyHeader', reply_to_top_id: topic, pFlags: {forum_topic: true}}});
    expect([filter(inTopic(7)), filter(inTopic(8))]).toEqual([true, false]);
  });
});
