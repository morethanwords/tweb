// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {DialogFilter} from '@layer';
import type showSharedFolderInvitePopup from '@components/popups/sharedFolderInvite';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  filter: undefined as DialogFilter | undefined,
  popupOptions: undefined as Parameters<typeof showSharedFolderInvitePopup>[0] | undefined,
  updateDialogFilter: vi.fn(),
  showFolderError: vi.fn()
}));

vi.mock('@components/popups/sharedFolderInvite', () => ({
  default: async(options: typeof mocks.popupOptions) => {
    mocks.popupOptions = options;
  }
}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn().mockResolvedValue(undefined)}));
vi.mock('@lib/lottie/lottieLoader', () => ({default: {}}));
vi.mock('@components/showFolderError', () => ({default: mocks.showFolderError}));
vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {
      filtersStorage: {
        getFilter: async() => mocks.filter,
        updateDialogFilter: mocks.updateDialogFilter
      }
    }
  }
}));

const joined = {_: 'dialogFilterChatlist', id: 5, pFlags: {}} as DialogFilter.dialogFilterChatlist;

async function startDeletion() {
  const {deleteFolder} = await import('@components/sidebarLeft/tabs/editFolderShared');
  const outcome: {value?: string} = {};
  const settled = deleteFolder(joined.id).then(() => 'done', () => 'called off').then((value) => outcome.value = value);
  await vi.waitFor(() => expect(mocks.popupOptions?.deleting).toBe(true));
  return Object.assign(outcome, {settled});
}

describe('deleting a folder joined by its link', () => {
  beforeEach(() => {
    mocks.filter = joined;
    mocks.popupOptions = undefined;
  });

  it('is done once the folder is left', async() => {
    const deletion = await startDeletion();

    mocks.popupOptions!.onLeave?.(Promise.resolve());
    mocks.popupOptions!.onClose?.();

    expect(await deletion.settled).toBe('done');
  });

  it('is called off when the popup is closed without leaving', async() => {
    const deletion = await startDeletion();

    mocks.popupOptions!.onClose?.();

    expect(await deletion.settled).toBe('called off');
  });

  it('waits for the answer: it is neither done nor called off while the popup is open', async() => {
    const deletion = await startDeletion();
    await pause(10);

    expect(deletion.value).toBeUndefined();
    expect(mocks.updateDialogFilter).not.toHaveBeenCalled();
  });

  it('is done when the popup is closed while the leave is on its way and it goes through', async() => {
    const deletion = await startDeletion();
    const leaving = deferred();
    mocks.popupOptions!.onLeave?.(leaving.promise);

    mocks.popupOptions!.onClose?.();
    await pause(10);
    expect(deletion.value).toBeUndefined();

    leaving.resolve();
    expect(await deletion.settled).toBe('done');
  });

  it('is called off when the popup is closed after a leave that failed', async() => {
    const deletion = await startDeletion();
    const failed = Promise.reject(new Error('CHATLIST_EXCLUDE_INVALID'));
    failed.catch(() => {});
    mocks.popupOptions!.onLeave?.(failed);
    await pause(10);
    expect(deletion.value).toBeUndefined();

    mocks.popupOptions!.onClose?.();
    expect(await deletion.settled).toBe('called off');
  });
});

describe('deleting a folder from its menu in the chat list', () => {
  it('leaves nothing unhandled when the deletion is called off', async() => {
    const {default: collectUnhandledRejections} = await import('@/tests/helpers/collectUnhandledRejections');
    let buttons: {text: string, onClick: () => void}[];
    vi.doMock('@helpers/dom/createContextMenu', () => ({
      default: (options: {buttons: typeof buttons}) => {
        buttons = options.buttons;
        return {};
      }
    }));
    vi.doMock('@stores/chatListUnreadOnly', () => ({default: () => [() => false]}));
    const {default: createFolderContextMenu} = await import('@helpers/dom/createFolderContextMenu');
    createFolderContextMenu({
      AppEditFolderTab: {deleteFolder: () => Promise.reject(new Error('canceled'))},
      listenTo: document.createElement('div')
    } as any);

    const unhandled = await collectUnhandledRejections(async() => {
      buttons.find((button) => button.text === 'Delete')!.onClick();
    });

    expect(unhandled).toEqual([]);
  });
});

describe('deleting a folder', () => {
  it('says so when the server refuses, and leaves the folder screen open', async() => {
    const {deleteFolder} = await import('@components/sidebarLeft/tabs/editFolderShared');
    const error = {type: 'FLOOD_WAIT_100'};
    mocks.filter = {_: 'dialogFilter', id: 6, pFlags: {}} as DialogFilter.dialogFilter;
    mocks.updateDialogFilter.mockRejectedValueOnce(error);

    await expect(deleteFolder(6)).rejects.toBe(error);
    expect(mocks.showFolderError).toHaveBeenCalledExactlyOnceWith(error, expect.any(String), expect.anything());
  });
});
