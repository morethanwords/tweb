import '@helpers/peerIdPolyfill';
import {createDialogsStorage} from '@/tests/helpers/dialogsStorage';
import {makeSupergroup} from '@/tests/helpers/supergroup';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {GENERAL_TOPIC_ID} from '@appManagers/constants';
import SlicedArray, {SliceEnd} from '@helpers/slicedArray';

const chatId = 200 as ChatId;
const peerId = chatId.toPeerId(true);

// * the topic's messages after the one that made it, oldest first: whether each is the account's own
type Loaded = {out: boolean[], end?: SliceEnd};

function actionsOf(
  admin: Record<string, true> | undefined,
  topic: {id?: number, my?: true, loaded?: Loaded} = {},
  creator?: boolean
) {
  const chat = {...makeSupergroup({admin, creator}), id: chatId};
  const appChatsManager = Object.assign(new AppChatsManager(), {chats: {[chatId]: chat}});
  const id = topic.id ?? 5;
  const out = topic.loaded?.out ?? [];
  const history = new SlicedArray<number>();
  if(topic.loaded) {
    history.insertSlice([...out.map((_, idx) => id + 1 + idx).reverse(), id])!.setEnd(topic.loaded.end ?? SliceEnd.Both);
  }

  const storage = createDialogsStorage({
    appPeersManager: {isForum: () => true},
    appMessagesManager: {
      getHistoryStorage: () => ({history}),
      // * the topic was made by somebody else's hand as far as the message says: it is not asked about
      getMessageByPeer: (_peerId: PeerId, mid: number) => ({_: 'message', mid, pFlags: {out: out[mid - id - 1] || undefined}})
    }
  });
  Object.assign(storage as any, {appChatsManager});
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

  test('one\'s own is closed by a member, but not pinned', () => {
    const own = actionsOf(undefined, {my: true});
    expect(own).toMatchObject({close: true});
    expect(own.pin).toBeUndefined();
  });

  const mine = (length: number) => Array.from({length}, () => true);
  test.each<[string, Loaded | undefined, true | undefined]>([
    ['empty', {out: []}, true],
    ['with ten messages, all one\'s own', {out: mine(10)}, true],
    ['with more than ten', {out: mine(11)}, undefined],
    ['with a message of somebody else', {out: [true, false, true]}, undefined],
    ['never opened', undefined, undefined],
    ['with older messages not loaded', {out: mine(2), end: SliceEnd.Bottom}, undefined],
    ['with newer messages not loaded', {out: mine(2), end: SliceEnd.Top}, undefined]
  ])('one\'s own without the right to delete messages, %s', (_name, loaded, canDelete) => {
    expect(actionsOf(undefined, {my: true, loaded}).delete).toBe(canDelete);
  });

  test('one\'s own is deleted with the right to delete messages, whatever is in it', () => {
    expect(actionsOf({delete_messages: true}, {my: true})).toMatchObject({delete: true});
  });

  test('the owner has every right, whether or not the server lists them', () => {
    expect(actionsOf(undefined, {}, true)).toMatchObject({close: true, pin: true, delete: true});
  });

  test('one still being made, with no id at the server yet, is not deleted', () => {
    expect(actionsOf({delete_messages: true}, {id: 5.0001, my: true}).delete).toBeUndefined();
  });

  test('General is never deleted', () => {
    expect(actionsOf({delete_messages: true, manage_topics: true}, {id: GENERAL_TOPIC_ID}).delete).toBeUndefined();
  });
});
