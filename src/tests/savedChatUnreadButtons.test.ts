// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

test('a chat of Saved Messages opened after a group shows none of its unread', async() => {
  const elements = Object.fromEntries([
    'goDownUnreadBadge', 'goMentionUnreadBadge', 'goReactionUnreadBadge', 'goPollVoteUnreadBadge',
    'goMentionBtn', 'goReactionBtn', 'goPollVoteBtn'
  ].map((name) => [name, document.createElement('span')]));
  let dialog: any = {
    _: 'dialog', unread_count: 57, unread_mentions_count: 3, unread_reactions_count: 2, unread_poll_votes_count: 1
  };
  const input = Object.assign(Object.create(ChatInput.prototype), {
    ...elements,
    chat: {peerId: (-100).toPeerId(), type: ChatType.Chat},
    managers: {
      dialogsStorage: {getAnyDialog: async() => dialog},
      appNotificationsManager: {isPeerLocalMuted: async() => false}
    }
  });
  const visible = () => Object.values(elements).filter((element) => element.classList.contains('is-visible')).length;

  await input.setUnreadCount();
  expect(visible()).toBe(3);
  expect(elements.goDownUnreadBadge.textContent).toBe('57');

  dialog = {_: 'savedDialog'};
  input.chat = {peerId: (1).toPeerId(), threadId: 7, type: ChatType.Saved};
  await input.setUnreadCount();
  expect(visible()).toBe(0);
  expect(elements.goDownUnreadBadge.textContent).toBe('');
});

// * tdesktop's ChatWidget::refreshUnreadCountBadge: the count of the comments, not of their group
test('comments show their own unread, and none once they are read with the group', async() => {
  const goDownUnreadBadge = document.createElement('span');
  let readMaxId = 10;
  const input = Object.assign(Object.create(ChatInput.prototype), {
    goDownUnreadBadge,
    chat: {peerId: (-100).toPeerId(), threadId: 7, type: ChatType.Discussion, historyStorage: {unreadCount: 4}},
    managers: {
      appMessagesManager: {getReadMaxIdIfUnread: async() => readMaxId},
      dialogsStorage: {getAnyDialog: async() => ({_: 'dialog', unread_count: 57})},
      appNotificationsManager: {isPeerLocalMuted: async() => false}
    }
  });

  await input.setUnreadCount();
  expect(goDownUnreadBadge.textContent).toBe('4');

  readMaxId = 0;
  await input.setUnreadCount();
  expect(goDownUnreadBadge.textContent).toBe('');
});
