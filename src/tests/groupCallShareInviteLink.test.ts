/*
 * "Share invite link" follows tdesktop's ShareInviteLinkAction
 * (calls_group_settings.cpp): the listener link always; the speaker link
 * (`can_self_unmute`) besides only for someone who can manage the call in its
 * chat, and never for an RTMP stream; a speaker link that fails leaves the
 * listener one; a listener link that fails is an error, never the host chat's
 * invite link instead.
 */
import {beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  exportGroupCallInvite: vi.fn(),
  hasRights: vi.fn(),
  showGroupCallInviteLinkBox: vi.fn(),
  getChatInviteLink: vi.fn(),
  showCallLinkPopup: vi.fn(),
  toastNew: vi.fn(),
  switchAccount: vi.fn(async() => true)
}));

vi.mock('@components/call/inviteLinkBox', () => ({default: mocks.showGroupCallInviteLinkBox}));
vi.mock('@components/call/callLinkPopup', () => ({default: mocks.showCallLinkPopup}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/rootScope', () => ({default: {}}));

import shareGroupCallInviteLink from '@components/call/shareInviteLink';
import {LISTENER_LINK as LISTENER, SPEAKER_LINK as SPEAKER} from '@/tests/helpers/groupCallInviteLinks';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the switch from the registry
registerHotReloadGuard({switchAccount: mocks.switchAccount});

// * the call's own account's: the link is exported there and shared to its chats
const managers = {
  appGroupCallsManager: {exportGroupCallInvite: mocks.exportGroupCallInvite},
  appChatsManager: {hasRights: mocks.hasRights},
  appProfileManager: {getChatInviteLink: mocks.getChatInviteLink}
};

function makeInstance(rtmp = false, accountNumber = getCurrentAccount()) {
  return {
    id: 'call-1',
    chatId: 5,
    accountNumber,
    managers,
    groupCall: {_: 'groupCall', id: 'call-1', pFlags: rtmp ? {rtmp_stream: true} : {}}
  } as unknown as GroupCallInstance;
}

/** A conference — the link belongs to the call itself, not to a chat behind it. */
function makeConference(creator?: boolean) {
  return {
    id: 'call-1',
    e2e: {},
    accountNumber: getCurrentAccount(),
    managers,
    groupCall: {_: 'groupCall', id: 'call-1', pFlags: {conference: true, creator: creator || undefined}}
  } as unknown as GroupCallInstance;
}


describe('shareGroupCallInviteLink', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.exportGroupCallInvite.mockImplementation(async(id: string, canSelfUnmute?: boolean) => canSelfUnmute ? SPEAKER : LISTENER);
    mocks.hasRights.mockResolvedValue(false);
    mocks.getChatInviteLink.mockResolvedValue('https://t.me/+chat');
  });

  it('shares the listener link alone for a participant who cannot manage the call', async() => {
    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.hasRights).toHaveBeenCalledWith(5, 'manage_call');
    expect(mocks.exportGroupCallInvite).toHaveBeenCalledTimes(1);
    expect(mocks.exportGroupCallInvite.mock.calls[0][1]).toBeFalsy();
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: undefined});
  });

  it('adds the speaker link for someone who can manage the call', async() => {
    mocks.hasRights.mockResolvedValue(true);
    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.exportGroupCallInvite).toHaveBeenCalledWith('call-1', true);
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: SPEAKER});
  });

  it('never mints a speaker link for an RTMP stream', async() => {
    mocks.hasRights.mockResolvedValue(true);
    await shareGroupCallInviteLink(makeInstance(true));

    expect(mocks.exportGroupCallInvite).not.toHaveBeenCalledWith('call-1', true);
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: undefined});
  });

  it('keeps the listener link when the speaker link fails', async() => {
    mocks.hasRights.mockResolvedValue(true);
    mocks.exportGroupCallInvite.mockImplementation(async(id: string, canSelfUnmute?: boolean) => {
      if(canSelfUnmute) throw new Error('EXPORT_FAILED');
      return LISTENER;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: undefined});
  });

  it('reports a failed listener export instead of handing out the chat invite link', async() => {
    mocks.hasRights.mockResolvedValue(true);
    mocks.exportGroupCallInvite.mockImplementation(async(id: string, canSelfUnmute?: boolean) => {
      if(!canSelfUnmute) throw new Error('EXPORT_FAILED');
      return SPEAKER;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.getChatInviteLink).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('hands a conference link to the Call Link box instead of the sharing picker', async() => {
    await shareGroupCallInviteLink(makeConference(true));

    expect(mocks.showGroupCallInviteLinkBox).not.toHaveBeenCalled();
    expect(mocks.exportGroupCallInvite).toHaveBeenCalledTimes(1);
    expect(mocks.showCallLinkPopup).toHaveBeenCalledWith({
      link: LISTENER,
      callId: 'call-1',
      canManage: true
    });
  });

  it('only lets the creator of a conference revoke its link', async() => {
    await shareGroupCallInviteLink(makeConference());

    expect(mocks.showCallLinkPopup).toHaveBeenCalledWith(expect.objectContaining({canManage: false}));
  });

  it('shares a call of another account to that account\'s chats: the tab switches back to it first', async() => {
    const otherAccount = getCurrentAccount() === 1 ? 2 : 1;
    const order: string[] = [];
    mocks.showGroupCallInviteLinkBox.mockImplementationOnce(() => void order.push('share'));

    // * the settings popup that started it closes with the switch: the share goes on
    let alive = true;
    mocks.switchAccount.mockImplementationOnce(async() => {
      order.push('switch');
      alive = false;
      return true;
    });
    await shareGroupCallInviteLink(makeInstance(false, otherAccount), {isAlive: () => alive});

    expect(mocks.switchAccount).toHaveBeenCalledWith(otherAccount);
    expect(order).toEqual(['switch', 'share']);
  });

  it('does not switch for a call of the account the tab shows', async() => {
    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.switchAccount).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledTimes(1);
  });

  it('stays silent when the sharing surface is gone by the time the export fails', async() => {
    mocks.exportGroupCallInvite.mockRejectedValue(new Error('EXPORT_FAILED'));

    await shareGroupCallInviteLink(makeInstance(), {isAlive: () => false});

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).not.toHaveBeenCalled();
  });
});
