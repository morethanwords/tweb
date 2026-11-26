/*
 * Who may grow a group call, and how far.
 *
 * Expected values come from tdesktop's rules (Members::setupAddMember, calls_group_members.cpp:1836,
 * and its click, calls_group_panel.cpp:1070; ConfInviteController::createRow and the conference size
 * limit, calls_group_invite_controller.cpp), not from tweb's implementation.
 */

import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  toastNew: vi.fn(),
  showPickUserPopup: vi.fn(),
  setLimit: vi.fn(),
  prepend: vi.fn(),
  hide: vi.fn(),
  createInviteViaLinkRow: vi.fn((options: {onClick: () => void}) => {
    const row = document.createElement('div');
    row.addEventListener('click', options.onClick);
    return row;
  })
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/groupCall/inviteViaLinkRow', () => ({default: mocks.createInviteViaLinkRow}));
vi.mock('@components/popups/pickUser', () => ({
  default: mocks.showPickUserPopup,
  createCopyLinkFooter: (options: {copy: () => void}) => ({footer: () => null as any, onChange: vi.fn(), copy: options.copy})
}));

import pickConferenceInvitees, {countConferenceOccupiedSlots} from '@components/groupCall/pickConferenceInvitees';
import {getCurrentAccount, setAccountSwitchingTo, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {getVideoChatInviteAction, VideoChatInviteRights, watchVideoChatInviteRights} from '@components/groupCall/videoChatInvite';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';

const LIMIT_KEY = 'ConferenceCall.Invite.Limit';
const ACCOUNT = getCurrentAccount();


describe('video chat Invite Members row', () => {
  const publicChannel: VideoChatInviteRights = {isBroadcast: true, canSend: true, isPublic: true};
  const privateChannel: VideoChatInviteRights = {isBroadcast: true, canSend: true, isPublic: false};
  const publicGroupReadOnly: VideoChatInviteRights = {isBroadcast: false, canSend: false, isPublic: true};
  const publicGroupWritable: VideoChatInviteRights = {isBroadcast: false, canSend: true, isPublic: true};
  const privateGroupWritable: VideoChatInviteRights = {isBroadcast: false, canSend: true, isPublic: false};
  const privateGroupReadOnly: VideoChatInviteRights = {isBroadcast: false, canSend: false, isPublic: false};

  it('shares a public channel’s link with any participant', () => {
    expect(getVideoChatInviteAction(publicChannel, true)).toBe('shareLink');
    expect(getVideoChatInviteAction(publicChannel, false)).toBe('shareLink');
  });

  it('offers nothing in a private channel', () => {
    expect(getVideoChatInviteAction(privateChannel, true)).toBeUndefined();
  });

  it('shares a public supergroup’s link with someone who cannot write there', () => {
    expect(getVideoChatInviteAction(publicGroupReadOnly, true)).toBe('shareLink');
  });

  it('calls members in from a public supergroup as oneself, shares its link as a channel', () => {
    expect(getVideoChatInviteAction(publicGroupWritable, true)).toBe('addMembers');
    expect(getVideoChatInviteAction(publicGroupWritable, false)).toBe('shareLink');
  });

  it('calls members in from a private group only with the right to write, as oneself', () => {
    expect(getVideoChatInviteAction(privateGroupWritable, true)).toBe('addMembers');
    expect(getVideoChatInviteAction(privateGroupWritable, false)).toBeUndefined();
    expect(getVideoChatInviteAction(privateGroupReadOnly, true)).toBeUndefined();
  });

  it('shows nothing before the rights are known', () => {
    expect(getVideoChatInviteAction(undefined, true)).toBeUndefined();
  });

  it('asks again when the full chat changes (a boost exemption), keeping the latest answer', async() => {
    const chatId = (500).toChatId();
    let canSend = false;
    const managers = {
      appChatsManager: {
        isBroadcast: vi.fn(async() => false),
        hasRights: vi.fn(async() => canSend),
        isPublic: vi.fn(async() => false)
      }
    };
    const listenerSetter = new ListenerSetter();
    const onChange = vi.fn();
    watchVideoChatInviteRights({managers: managers as any, chatId, listenerSetter, onChange});

    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(getVideoChatInviteAction(onChange.mock.lastCall[0], true)).toBeUndefined();

    canSend = true;
    rootScope.dispatchEventSingle('peer_full_update', chatId.toPeerId(true));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(getVideoChatInviteAction(onChange.mock.lastCall[0], true)).toBe('addMembers');

    canSend = false;
    rootScope.dispatchEventSingle('chat_update', chatId);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(3));
    expect(getVideoChatInviteAction(onChange.mock.lastCall[0], true)).toBeUndefined();

    // another chat's change asks nothing
    rootScope.dispatchEventSingle('peer_full_update', (501).toChatId().toPeerId(true));
    rootScope.dispatchEventSingle('chat_update', (501).toChatId());
    await Promise.resolve();
    expect(managers.appChatsManager.hasRights).toHaveBeenCalledTimes(3);

    listenerSetter.removeAll();
  });
});

describe('conference invitees', () => {
  it('counts self, the participants and the chain-only members once each', () => {
    const self = (1).toPeerId();
    expect(countConferenceOccupiedSlots({
      selfPeerId: self,
      participantPeerIds: [self, (2).toPeerId()],
      memberWithAccessPeerIds: [(3).toPeerId(), (2).toPeerId()]
    })).toBe(3);
    // self not listed yet
    expect(countConferenceOccupiedSlots({
      selfPeerId: self,
      participantPeerIds: [(2).toPeerId()],
      memberWithAccessPeerIds: []
    })).toBe(2);
    // the server knows of more than are loaded
    expect(countConferenceOccupiedSlots({
      selfPeerId: self,
      participantPeerIds: [self],
      memberWithAccessPeerIds: [(3).toPeerId()],
      participantsCount: 10
    })).toBe(11);
  });
});

describe('conference invite picker', () => {
  let popupOptions: any;

  beforeEach(() => {
    vi.clearAllMocks();
    popupOptions = undefined;
    mocks.showPickUserPopup.mockImplementation((options: any) => {
      popupOptions = options;
      return {
        selector: {setLimit: mocks.setLimit, section: {content: {prepend: mocks.prepend}}},
        middleware: () => true,
        hide: mocks.hide,
        finalize: vi.fn()
      };
    });
  });

  function managersWithLimit(limit?: number) {
    return {apiManager: {getAppConfig: vi.fn(async() => ({conference_call_size_limit: limit}))}} as any;
  }

  it('says the call is full instead of opening', async() => {
    const picked = await pickConferenceInvitees({
      managers: managersWithLimit(5),
      accountNumber: ACCOUNT,
      excludePeerIds: [],
      occupiedSlots: 5
    });

    expect(picked).toBeUndefined();
    expect(mocks.showPickUserPopup).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: LIMIT_KEY});
  });

  it('stops the selection at the free slots and says why', async() => {
    const picking = pickConferenceInvitees({
      managers: managersWithLimit(5),
      accountNumber: ACCOUNT,
      excludePeerIds: [(2).toPeerId()],
      occupiedSlots: 3
    });

    await vi.waitFor(() => expect(mocks.showPickUserPopup).toHaveBeenCalledTimes(1));
    expect(mocks.setLimit).toHaveBeenCalledWith(2, expect.any(Function));
    // people only: no bots, deleted or support accounts, and none of the service accounts -
    // Telegram's notifications, the login codes bot, the hidden author
    expect(new Set(popupOptions.excludePeerIds)).toEqual(new Set([
      (2).toPeerId(),
      (777000).toPeerId(),
      (489000).toPeerId(),
      (2666000).toPeerId()
    ]));
    expect(popupOptions.filterPeerTypeBy).toEqual(['isRegularUser']);
    expect(popupOptions.exceptSelf).toBe(true);
    expect(popupOptions.titleLangKey).toBe('ConferenceCall.Invite.Title');

    mocks.setLimit.mock.lastCall[1]();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: LIMIT_KEY});

    popupOptions.onSelect([{peerId: (7).toPeerId()}, {peerId: (8).toPeerId()}]);
    popupOptions.onClose();
    await expect(picking).resolves.toEqual([(7).toPeerId(), (8).toPeerId()]);
  });

  it('lists the chats of the call\'s account, through the managers it was given', async() => {
    const managers = managersWithLimit(10);
    const picking = pickConferenceInvitees({
      managers,
      accountNumber: ACCOUNT,
      excludePeerIds: [],
      occupiedSlots: 2
    });

    await vi.waitFor(() => expect(mocks.showPickUserPopup).toHaveBeenCalledTimes(1));
    expect(popupOptions.managers).toBe(managers);
    popupOptions.onClose();
    await picking;
  });

  it('does not open once the tab shows another account, or is on its way to one', async() => {
    const other = (ACCOUNT === 1 ? 2 : 1) as ActiveAccountNumber;
    await expect(pickConferenceInvitees({
      managers: managersWithLimit(10),
      accountNumber: other,
      excludePeerIds: [],
      occupiedSlots: 2
    })).resolves.toBeUndefined();

    setAccountSwitchingTo(other);
    try {
      await expect(pickConferenceInvitees({
        managers: managersWithLimit(10),
        accountNumber: ACCOUNT,
        excludePeerIds: [],
        occupiedSlots: 2
      })).resolves.toBeUndefined();
    } finally {
      setAccountSwitchingTo(undefined);
    }

    expect(mocks.showPickUserPopup).not.toHaveBeenCalled();
  });

  it('does not open when the tab left the account and came back to it while the picker was on its way', async() => {
    const other = (ACCOUNT === 1 ? 2 : 1) as ActiveAccountNumber;
    let answer: (config: object) => void;
    const managers = {apiManager: {getAppConfig: vi.fn(() => new Promise((resolve) => answer = resolve))}} as any;
    const picking = pickConferenceInvitees({
      managers,
      accountNumber: ACCOUNT,
      excludePeerIds: [],
      occupiedSlots: 2
    });

    await vi.waitFor(() => expect(managers.apiManager.getAppConfig).toHaveBeenCalled());
    setCurrentAccount(other);
    setCurrentAccount(ACCOUNT);
    answer({conference_call_size_limit: 10});

    await expect(picking).resolves.toBeUndefined();
    expect(mocks.showPickUserPopup).not.toHaveBeenCalled();
  });

  it('takes 100 people when the server names no limit', async() => {
    const picking = pickConferenceInvitees({
      managers: managersWithLimit(undefined),
      accountNumber: ACCOUNT,
      excludePeerIds: [],
      occupiedSlots: 2
    });

    await vi.waitFor(() => expect(mocks.setLimit).toHaveBeenCalledWith(98, expect.any(Function)));
    popupOptions.onClose();
    await expect(picking).resolves.toBeUndefined();
  });

  it('resolves nothing when the link row is used, and has no link row unless asked', async() => {
    const onInviteViaLink = vi.fn();
    const picking = pickConferenceInvitees({
      managers: managersWithLimit(10),
      accountNumber: ACCOUNT,
      excludePeerIds: [],
      occupiedSlots: 1,
      onInviteViaLink
    });

    await vi.waitFor(() => expect(mocks.prepend).toHaveBeenCalledTimes(1));
    (mocks.prepend.mock.lastCall[0] as HTMLElement).click();
    expect(mocks.hide).toHaveBeenCalled();
    expect(onInviteViaLink).toHaveBeenCalledTimes(1);
    await expect(picking).resolves.toBeUndefined();

    mocks.prepend.mockClear();
    const plain = pickConferenceInvitees({
      managers: managersWithLimit(10),
      accountNumber: ACCOUNT,
      excludePeerIds: [],
      occupiedSlots: 1
    });
    await vi.waitFor(() => expect(mocks.showPickUserPopup).toHaveBeenCalledTimes(2));
    expect(mocks.prepend).not.toHaveBeenCalled();
    expect(popupOptions.footerButtonProps).toEqual({langKey: 'ConferenceCall.Invite.Button'});
    popupOptions.onClose();
    await plain;
  });
});
