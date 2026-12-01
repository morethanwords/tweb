import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import deferredPromise from '@helpers/cancellablePromise';
import '@helpers/peerIdPolyfill';

/**
 * A forum's unread count that is not known yet comes in later and the row is drawn again. It is drawn from the
 * dialog as it is by then: the dialog the first draw began with may have been read in between, and drawing from it
 * would bring the mark of unread back to a forum that is read.
 */

let AppDialogsManager: any;

beforeAll(async() => {
  await loadChatBubbles();
  const module = await import('@lib/appDialogsManager');
  AppDialogsManager = module.default.constructor;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

test('draws a forum again from its dialog as it is when its unread count arrives', async() => {
  const peerId = -100 as PeerId;
  const unreadAtFirst: any = {_: 'dialog', peerId, unread_count: 5, pFlags: {}};
  const readSince: any = {_: 'dialog', peerId, unread_count: 0, pFlags: {}};
  const forumCount = deferredPromise<{count: number, hasUnmuted: boolean}>();
  const setUnreadMessagesN = vi.fn();
  const manager = Object.assign(Object.create(AppDialogsManager.prototype), {
    setUnreadMessagesN,
    getLastMessageForDialog: async() => ({}),
    managers: {
      appNotificationsManager: {isPeerLocalMuted: async() => false},
      dialogsStorage: {isDialogPinned: async() => false},
      appMessagesManager: {isDialogUnread: async() => false, getDialogOnly: async() => readSince},
      acknowledged: {dialogsStorage: {getForumUnreadCount: async() => ({cached: false, result: forumCount})}}
    }
  });

  // * what the row does once it has the counts is not what this is about: the draw is told to come again, and stops there
  manager.setUnreadMessages({dialog: unreadAtFirst, dialogElement: {dom: {}}}).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve));
  forumCount.resolve({count: 0, hasUnmuted: false});
  await new Promise((resolve) => setTimeout(resolve));

  expect(setUnreadMessagesN).toHaveBeenCalledOnce();
  expect(setUnreadMessagesN.mock.calls[0][0].dialog).toBe(readSince);
});
