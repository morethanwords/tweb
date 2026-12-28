// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({showLimitPopup: vi.fn(), toastNew: vi.fn()}));

vi.mock('@components/popups/limit', () => ({default: mocks.showLimitPopup}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));

import showFolderError from '@components/showFolderError';
import {setAccountLocking} from '@lib/accounts/getCurrentAccount';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a refused folder action', () => {
  it.each([
    ['CHANNELS_TOO_MUCH', 'channels'],
    ['FILTER_INCLUDE_TOO_MUCH', 'folderPeers'],
    ['INVITE_PEERS_TOO_MUCH', 'folderPeers'],
    ['DIALOG_FILTERS_TOO_MUCH', 'folders'],
    ['CHATLISTS_TOO_MUCH', 'chatlistsJoined'],
    ['INVITES_TOO_MUCH', 'chatlistInvites']
  ])('%s shows the limit of %s', (type, limit) => {
    showFolderError({type} as ApiError, 'test');
    expect(mocks.showLimitPopup).toHaveBeenCalledExactlyOnceWith(limit);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it.each([
    ['INVITE_SLUG_EXPIRED', 'SharedFolder.Link.Expired'],
    ['USER_CHANNELS_TOO_MUCH', 'SharedFolder.Link.OtherAdminLimit'],
    ['FILTER_INCLUDE_EMPTY', 'EditFolder.Toast.ChooseChat'],
    ['INTERNAL', 'Error.AnError']
  ])('%s is said in a toast', (type, langPackKey) => {
    showFolderError({type} as ApiError, 'test');
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey});
  });

  it('says nothing of a session left or a popup closed without a choice', () => {
    showFolderError({type: 'MIDDLEWARE'} as ApiError, 'test');
    showFolderError(undefined, 'test');
    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.showLimitPopup).not.toHaveBeenCalled();
  });

  it('says nothing over the lock screen', () => {
    setAccountLocking(true);
    showFolderError({type: 'CHANNELS_TOO_MUCH'} as ApiError, 'test', {});
    showFolderError({type: 'INVITE_SLUG_EXPIRED'} as ApiError, 'test', {});
    setAccountLocking(false);
    expect(mocks.showLimitPopup).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});
