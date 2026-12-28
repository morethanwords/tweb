import '@helpers/peerIdPolyfill';
import type {Chat, ForumTopic} from '@layer';
import DialogsStorage from '@lib/storages/dialogs';
import {makeSupergroup} from '@/tests/helpers/supergroup';

const canManage = (chat: Chat.channel, my?: true) => {
  const storage = Object.assign(Object.create(DialogsStorage.prototype), {
    appPeersManager: {isBotforum: () => false},
    appChatsManager: {getChat: () => chat}
  }) as DialogsStorage;
  return storage.canManageTopic({
    _: 'forumTopic',
    pFlags: {my},
    peerId: (1 as ChatId).toPeerId(true)
  } as ForumTopic.forumTopic);
};

describe('someone else\'s topic in a group where every member may create topics', () => {
  test('is not managed by an admin without the right to manage topics', () => {
    expect(canManage(makeSupergroup({admin: {delete_messages: true}}))).toBe(false);
    expect(canManage(makeSupergroup({admin: {delete_messages: true}}), true)).toBe(true);
  });

  test('is managed by an admin with that right and by the owner, not by a member', () => {
    expect(canManage(makeSupergroup({admin: {manage_topics: true}}))).toBe(true);
    expect(canManage(makeSupergroup({creator: true}))).toBe(true);
    expect(canManage(makeSupergroup())).toBe(false);
  });
});
