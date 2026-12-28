import '@helpers/peerIdPolyfill';
import {createDialogsStorage} from '@/tests/helpers/dialogsStorage';
import {makeSupergroup} from '@/tests/helpers/supergroup';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {GENERAL_TOPIC_ID} from '@appManagers/constants';

const chatId = 200 as ChatId;
const peerId = chatId.toPeerId(true);

function actionsOf(admin: Record<string, true> | undefined, topic: {id?: number, my?: true} = {}, creator?: boolean) {
  const chat = {...makeSupergroup({admin, creator}), id: chatId};
  const appChatsManager = Object.assign(new AppChatsManager(), {chats: {[chatId]: chat}});
  const storage = createDialogsStorage({appPeersManager: {isForum: () => true}});
  Object.assign(storage as any, {appChatsManager});
  const id = topic.id ?? 5;
  storage.getForumTopicsCache(peerId).topics.set(id, {_: 'forumTopic', id, peerId, pFlags: {my: topic.my}} as any);

  const manager = Object.assign(new AppMessagesManager() as any, {
    dialogsStorage: storage,
    appNotificationsManager: {isPeerLocalMuted: () => false}
  }) as AppMessagesManager;
  return manager.getTopicsSelectionActions(peerId, [id]);
}

describe('what a topic can be done to', () => {
  test('someone else\'s is deleted with the right to delete messages, managed with the right to manage topics', () => {
    expect(actionsOf({delete_messages: true})).toMatchObject({delete: true});
    expect(actionsOf({delete_messages: true}).close).toBeUndefined();

    const managed = actionsOf({manage_topics: true});
    expect(managed).toMatchObject({close: true, pin: true});
    expect(managed.delete).toBeUndefined();
  });

  test('one\'s own is closed and deleted by a member, but not pinned', () => {
    const own = actionsOf(undefined, {my: true});
    expect(own).toMatchObject({close: true, delete: true});
    expect(own.pin).toBeUndefined();
  });

  test('the owner has every right, whether or not the server lists them', () => {
    expect(actionsOf(undefined, {}, true)).toMatchObject({close: true, pin: true, delete: true});
  });

  test('one still being made, with no id at the server yet, is not deleted', () => {
    expect(actionsOf(undefined, {id: 5.0001, my: true}).delete).toBeUndefined();
  });

  test('General is never deleted', () => {
    expect(actionsOf({delete_messages: true, manage_topics: true}, {id: GENERAL_TOPIC_ID}).delete).toBeUndefined();
  });
});
