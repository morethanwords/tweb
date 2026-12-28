// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';

vi.mock('@lib/langPack', () => ({i18n: (key: string) => document.createTextNode(key)}));
vi.mock('@components/toast', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/toast')>(),
  toast: vi.fn(),
  toastNew: vi.fn(),
  hideToast: vi.fn()
}));
vi.mock('@components/popups/deleteDialog', () => ({leaveChat: vi.fn()}));
vi.mock('@components/popups/leaveAsCreator', () => ({default: vi.fn()}));
vi.mock('@components/showPinLimitReached', () => ({default: vi.fn()}));
vi.mock('@components/dialogsSelectionBase', () => ({
  DialogsSelectionBase: class {
    constructor(options: object) {
      Object.assign(this, options);
    }
  },
  MENU_ITEM_DELETE: {},
  MENU_ITEM_READ: {},
  MENU_ITEMS_MUTE: [],
  MENU_ITEMS_PIN: []
}));

import DialogsSelection from '@components/dialogsSelection';
import {hideToast, toast, toastNew} from '@components/toast';

const PINNED = 10 as PeerId, PLAIN = 20 as PeerId;

function setup(selected: PeerId[], folderId = 0) {
  const dialogs = new Map([PINNED, PLAIN].map((peerId) => [
    peerId,
    {folder_id: folderId, pFlags: (peerId === PLAIN ? {} : {pinned: true}) as {pinned?: true}}
  ]));
  const appMessagesManager = {
    // a chat that changes its folder loses the pin it had in the old one
    editPeerFolders: vi.fn(async(peerIds: PeerId[], folderId: number) => {
      peerIds.forEach((peerId) => dialogs.set(peerId, {folder_id: folderId, pFlags: {}}));
    }),
    setDialogsPinned: vi.fn()
  };
  const selection: any = new DialogsSelection({
    managers: {appMessagesManager},
    getFilterId: () => 0,
    getOrderedKeys: () => selected
  } as any);

  return {
    dialogs,
    appMessagesManager,
    archive: async(direction = true) => {
      await selection.perform('archive', direction);
      await pause(0);
    },
    undo: async() => {
      expect(toast).toHaveBeenCalledTimes(1);
      const content = vi.mocked(toast).mock.lastCall![0] as HTMLElement;
      content.querySelector('a')!.click();
      await pause(0);
    }
  };
}

describe('archiving selected chats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    [[PLAIN], 'ChatArchived Undo'],
    [[PINNED, PLAIN], 'ChatsArchived Undo']
  ])('says so and offers to undo it (%o)', async(selected, text) => {
    const {archive, dialogs} = setup(selected);
    await archive();
    expect(selected.map((peerId) => dialogs.get(peerId)!.folder_id)).toEqual(selected.map(() => 1));
    expect(toast).toHaveBeenCalledTimes(1);
    expect((vi.mocked(toast).mock.lastCall![0] as HTMLElement).textContent).toBe(text);
  });

  // * as on Android, whose Undo in the menu of chats only moves them back (DialogsActivity.performSelectedDialogsAction)
  it('puts the same chats back on Undo, and does not pin again those that were', async() => {
    const {archive, undo, dialogs, appMessagesManager} = setup([PINNED, PLAIN]);
    await archive();
    await undo();
    expect(appMessagesManager.editPeerFolders).toHaveBeenLastCalledWith([PINNED, PLAIN], 0);
    expect([...dialogs.values()].map((dialog) => dialog.folder_id)).toEqual([0, 0]);
    expect(appMessagesManager.setDialogsPinned).not.toHaveBeenCalled();
    expect(hideToast).toHaveBeenCalled();
  });

  it('says that Undo was refused', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const {archive, undo, appMessagesManager} = setup([PLAIN]);
    await archive();
    appMessagesManager.editPeerFolders.mockRejectedValueOnce({type: 'UNKNOWN'});
    await undo();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    vi.mocked(console.error).mockRestore();
  });

  it('says that archiving was refused, and offers no Undo', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const {archive, appMessagesManager} = setup([PLAIN]);
    appMessagesManager.editPeerFolders.mockRejectedValueOnce({type: 'UNKNOWN'});
    await archive();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    expect(toast).not.toHaveBeenCalled();
    vi.mocked(console.error).mockRestore();
  });

  it('offers nothing when chats leave the archive', async() => {
    const {archive, dialogs} = setup([PLAIN], 1);
    await archive(false);
    expect(dialogs.get(PLAIN)!.folder_id).toBe(0);
    expect(toast).not.toHaveBeenCalled();
  });

  it('offers nothing over the account the tab is switching to', async() => {
    const {archive} = setup([PLAIN]);
    startAccountSwitch();
    await archive();
    expect(toast).not.toHaveBeenCalled();
  });
});
