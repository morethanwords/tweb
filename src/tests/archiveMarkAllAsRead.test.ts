import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';

/*
 * "Mark all as read" in the archive's menu stays out of the menu while the archive is being read, so that it is not
 * pressed twice: the second press would read every chat of the archive anew.
 */

const mocks = vi.hoisted(() => ({
  markFolderAsRead: vi.fn(),
  unreadCount: 5
}));

vi.mock('@environment/webpSupport', () => ({default: false}));
vi.mock('@helpers/dom/createContextMenu', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn(() => Promise.resolve())}));
vi.mock('@components/popups/featureDetails', () => ({default: vi.fn()}));
vi.mock('@components/featureDetailsIconSticker', () => ({default: vi.fn()}));
vi.mock('@components/archiveDialog', () => ({archiveDialogTagName: 'archive-dialog'}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));
vi.mock('@lib/rootScope', () => {
  const managers = {
    dialogsStorage: {
      markFolderAsRead: mocks.markFolderAsRead,
      getFolderUnreadCount: async() => ({unreadCount: mocks.unreadCount})
    }
  };
  return {default: {managers, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()}};
});

import {getArchiveContextMenuButtons} from '@components/archiveDialogContextMenu';

type Reading = ReturnType<typeof deferred<void>>;

describe('the archive\'s Mark all as read', () => {
  it.each([
    ['read', (reading: Reading) => reading.resolve()],
    ['not read: the reading failed', (reading: Reading) => reading.reject(new Error('NETWORK'))]
  ])('is not offered while the archive is being read, and is again once it is %s', async(_, settle) => {
    const reading = deferred();
    mocks.markFolderAsRead.mockReset().mockReturnValue(reading.promise);
    const button = getArchiveContextMenuButtons().find((button) => button.text === 'MarkAllAsRead');

    expect(await button.verify(), 'offered with unread chats in the archive').toBe(true);

    button.onClick(new MouseEvent('click'));
    await pause(0);
    expect(mocks.markFolderAsRead).toHaveBeenCalledTimes(1);
    expect(await button.verify(), 'offered while the archive is being read').toBe(false);

    settle(reading);
    await pause(0);
    expect(await button.verify(), 'offered again once the reading is over').toBe(true);
  });
});
