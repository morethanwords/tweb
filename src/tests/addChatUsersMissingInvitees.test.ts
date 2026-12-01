import '@helpers/peerIdPolyfill';
import type {MissingInvitee} from '@layer';

/*
 * The link offered to those the privacy settings kept out is not offered, nor sent, once whoever asked for it
 * is gone (an account switched while the link or the titles loaded); an ask with no such question stays as it was.
 */

const mocks = vi.hoisted(() => ({
  pickers: [] as any[],
  getChatInviteLink: vi.fn(async() => 'https://t.me/+link'),
  sendText: vi.fn()
}));

vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/popups/addBotToChat', () => ({openBotAdminEditor: vi.fn()}));
vi.mock('@components/popups/pickUser', () => ({
  default: (options: any) => {
    mocks.pickers.push(options);
    options.footerButtonProps.ref(document.createElement('button'));
    return {hide: vi.fn(), selector: {section: {content: document.createElement('div')}}};
  }
}));
vi.mock('@components/popups/peer', () => ({default: vi.fn()}));
vi.mock('@components/chat/giveaway', () => ({DelimiterWithText: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => document.createElement('span'))}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {tabs: {AppAddMembersTab: {}}}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers, getSessionOf: (): undefined => undefined}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: vi.fn(), getUser: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({
  default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()}
}));

import {toastNew} from '@components/toast';
import {getCurrentAccount, setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';
import {handleMissingInvitees} from '@components/addChatUsers';

const CHAT_ID = 100 as ChatId;
const missing = [{_: 'missingInvitee', user_id: 8, pFlags: {}}] as unknown as MissingInvitee[];
const managers = {
  appProfileManager: {getChatInviteLink: mocks.getChatInviteLink},
  appMessagesManager: {sendText: mocks.sendText}
} as any;

afterEach(() => {
  mocks.pickers.length = 0;
  mocks.sendText.mockClear();
});

describe('handleMissingInvitees', () => {
  it('opens the link offer for a live ask, and sends the link to those chosen', async() => {
    await handleMissingInvitees(CHAT_ID, missing, managers, () => true);
    expect(mocks.pickers).toHaveLength(1);
    await mocks.pickers[0].onSelect([{peerId: 8 as PeerId}]);
    expect(mocks.sendText).toHaveBeenCalledWith({peerId: 8, text: 'https://t.me/+link'});
  });

  it('keeps its behaviour when no one is watching for liveness', async() => {
    await handleMissingInvitees(CHAT_ID, missing, managers);
    expect(mocks.pickers).toHaveLength(1);
  });

  it('opens nothing when the ask is gone while the link and the titles loaded', async() => {
    let live = true;
    mocks.getChatInviteLink.mockImplementationOnce(async() => {
      live = false;
      return 'x';
    });
    await handleMissingInvitees(CHAT_ID, missing, managers, () => live);
    expect(mocks.pickers).toHaveLength(0);
  });

  it('sends nothing when the ask is gone after the offer opened', async() => {
    let live = true;
    await handleMissingInvitees(CHAT_ID, missing, managers, () => live);
    live = false;
    await mocks.pickers[0].onSelect([{peerId: 8 as PeerId}]);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  // * not an admin: the server will not export the link
  it.each([
    {title: 'says so', type: 'CHAT_ADMIN_REQUIRED', live: true, toasts: true},
    {title: 'says nothing of a link lost to an account switch', type: 'MIDDLEWARE', live: true, toasts: false},
    {title: 'says nothing once the ask is gone', type: 'CHAT_ADMIN_REQUIRED', live: false, toasts: false}
  ])('$title when the chat\'s link cannot be had, and does not fail unseen', async({type, live, toasts}) => {
    vi.mocked(toastNew).mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getChatInviteLink.mockImplementationOnce(async() => {
      throw {type};
    });
    await expect(handleMissingInvitees(CHAT_ID, missing, managers, () => live)).resolves.toBeUndefined();
    expect(mocks.pickers).toHaveLength(0);
    if(toasts) expect(toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
    else expect(toastNew).not.toHaveBeenCalled();
  });

  it('says nothing of a link refused while the account is on its way out', async() => {
    vi.mocked(toastNew).mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getChatInviteLink.mockImplementationOnce(async() => {
      setAccountSwitchingTo(getCurrentAccount() === 1 ? 2 : 1);
      throw {type: 'CHAT_ADMIN_REQUIRED'};
    });
    try {
      await handleMissingInvitees(CHAT_ID, missing, managers);
    } finally {
      setAccountSwitchingTo(undefined);
    }

    expect(toastNew).not.toHaveBeenCalled();
  });
});
