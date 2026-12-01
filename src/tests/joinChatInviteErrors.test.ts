import '@helpers/peerIdPolyfill';

/*
 * Joining by an invite link says why it did not work: a request sent, an expired link, a full channel list (the limit
 * popup, then the join goes on), anything else in the generic error - never silence.
 */

const mocks = vi.hoisted(() => ({
  importChatInvite: vi.fn(),
  toastNew: vi.fn(),
  toastError: vi.fn(),
  handleChannelsTooMuch: vi.fn(async(getPromise: () => Promise<any>) => getPromise()),
  open: vi.fn()
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@components/popups/channelsTooMuch', () => ({handleChannelsTooMuch: mocks.handleChannelsTooMuch}));
vi.mock('@components/popups/peer', () => ({default: vi.fn()}));
vi.mock('@components/popups/indexTsx', () => ({addCancelButton: vi.fn()}));
vi.mock('@components/avatarNew', () => ({avatarNew: vi.fn(), wrapPhotoToAvatar: vi.fn()}));
vi.mock('@components/generateTitleIcons', () => ({default: vi.fn()}));
vi.mock('@components/mediaHeader', () => ({default: vi.fn()}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: vi.fn()}));
vi.mock('@helpers/dom/setInnerHTML', () => ({default: vi.fn()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {appImManager: {open: mocks.open}}}));
vi.mock('@lib/rootScope', () => ({
  default: {addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(), managers: {appChatInvitesManager: {importChatInvite: mocks.importChatInvite}}}
}));

import pause from '@helpers/schedulers/pause';
import {importChatInvite} from '@components/popups/joinChatInvite';

describe('importChatInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.importChatInvite.mockReset();
  });

  it.each([
    {type: 'INVITE_REQUEST_SENT', langPackKey: 'RequestToJoinSent'},
    {type: 'INVITE_HASH_EXPIRED', langPackKey: 'InviteExpired'}
  ])('says $type', async({type, langPackKey}) => {
    mocks.importChatInvite.mockRejectedValueOnce({type});
    importChatInvite('hash');
    await pause(0);
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey});
  });

  it('says an error it has no words for', async() => {
    const error = {type: 'USERS_TOO_MUCH'};
    mocks.importChatInvite.mockRejectedValueOnce(error);
    importChatInvite('hash');
    await pause(0);
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(error, expect.any(String));
  });

  it('goes through the channel limit popup, which retries the join', async() => {
    mocks.importChatInvite.mockResolvedValueOnce(5);
    importChatInvite('hash');
    await pause(0);
    expect(mocks.handleChannelsTooMuch).toHaveBeenCalledTimes(1);
    expect(mocks.importChatInvite).toHaveBeenCalledTimes(1);
    expect(mocks.open).toHaveBeenCalledWith({peerId: (5).toPeerId(true)});
  });

  it('stays quiet when the limit popup is closed without a choice', async() => {
    mocks.handleChannelsTooMuch.mockRejectedValueOnce(undefined);
    importChatInvite('hash');
    await pause(0);
    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});
