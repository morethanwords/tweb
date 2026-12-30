// @vitest-environment ./src/tests/domEnv.ts
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import confirmationPopup from '@components/confirmationPopup';
import showFeatureDetailsPopup from '@components/popups/featureDetails';

const mocks = vi.hoisted(() => ({
  markFolderAsRead: vi.fn(),
  getGlobalPrivacySettings: vi.fn(),
  unreadCount: 5,
  unreadMessages: 1000
}));

vi.mock('@helpers/dom/createContextMenu', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn(() => Promise.resolve())}));
vi.mock('@components/popups/featureDetails', () => ({default: vi.fn()}));
vi.mock('@components/featureDetailsIconSticker', () => ({default: vi.fn()}));
vi.mock('@components/archiveDialog', () => ({archiveDialogTagName: 'archive-dialog'}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));
vi.mock('@lib/rootScope', () => {
  const managers = {
    appPrivacyManager: {getGlobalPrivacySettings: mocks.getGlobalPrivacySettings},
    dialogsStorage: {
      markFolderAsRead: mocks.markFolderAsRead,
      getFolderUnreadCount: async() => ({unreadCount: mocks.unreadCount}),
      getFolderUnreadMessagesCount: async() => mocks.unreadMessages
    }
  };
  return {default: {managers, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()}};
});

import {getArchiveContextMenuButtons} from '@components/archiveDialogContextMenu';

describe('archive help', () => {
  beforeAll(installLocalStrings);

  it.each([
    [{}, 'unmuted chats will be moved to Chats'],
    [{keep_archived_folders: true}, 'unmuted chats will be moved to Chats'],
    [{keep_archived_unmuted: true}, 'Archived chats will remain in the Archive'],
    [undefined, 'Archived chats will remain in the Archive']
  ])('explains what a new message does with %j', async(pFlags, expected) => {
    vi.mocked(showFeatureDetailsPopup).mockClear();
    if(pFlags) mocks.getGlobalPrivacySettings.mockResolvedValue({pFlags});
    else mocks.getGlobalPrivacySettings.mockRejectedValue(new Error('NETWORK'));
    const help = getArchiveContextMenuButtons().find((button) => button.text === 'ArchiveFeatureDetails.MenuOption')!;
    await help.onClick!(new MouseEvent('click'));
    const subtitle = vi.mocked(showFeatureDetailsPopup).mock.lastCall![0].subtitle as HTMLElement;
    expect(subtitle.textContent).toContain(expected);
    expect(subtitle.querySelector('a')?.textContent).toBe('Click to change');
  });
});

type Reading = ReturnType<typeof deferred<void>>;

describe('the archive\'s Mark all as read', () => {
  it.each([[1000, 0], [1001, 1]])('with %i unread messages in five chats asks %i times', async(unreadMessages, asked) => {
    mocks.unreadMessages = unreadMessages;
    mocks.markFolderAsRead.mockReset().mockResolvedValue(undefined);
    onTestFinished(() => {mocks.unreadMessages = 1000;});
    vi.mocked(confirmationPopup).mockClear();
    const button = getArchiveContextMenuButtons().find((button) => button.text === 'MarkAllAsRead')!;
    await button.onClick!(new MouseEvent('click'));
    expect(confirmationPopup).toHaveBeenCalledTimes(asked);
  });

  it.each([
    ['read', (reading: Reading) => reading.resolve()],
    ['not read: the reading failed', (reading: Reading) => reading.reject(new Error('NETWORK'))]
  ])('is not offered while the archive is being read, and is again once it is %s', async(_, settle) => {
    const reading = deferred();
    mocks.markFolderAsRead.mockReset().mockReturnValue(reading.promise);
    const button = getArchiveContextMenuButtons().find((button) => button.text === 'MarkAllAsRead');
    if(!button) throw new Error('MarkAllAsRead button not found');

    expect(await button.verify!(), 'offered with unread chats in the archive').toBe(true);

    button.onClick!(new MouseEvent('click'));
    await pause(0);
    expect(mocks.markFolderAsRead).toHaveBeenCalledTimes(1);
    expect(await button.verify!(), 'offered while the archive is being read').toBe(false);

    settle(reading);
    await pause(0);
    expect(await button.verify!(), 'offered again once the reading is over').toBe(true);
  });
});
