import {beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  pickConferenceInvitees: vi.fn(),
  upgradeToConference: vi.fn(),
  inviteIntoGroupCall: vi.fn(async() => {}),
  showCallLinkPopup: vi.fn(),
  showCallAccount: vi.fn(async(_accountNumber: number) => true),
  isCurrentGroupCall: vi.fn((_conference: unknown) => true),
  toastNew: vi.fn()
}));

vi.mock('@components/groupCall/pickConferenceInvitees', () => ({default: mocks.pickConferenceInvitees}));
vi.mock('@components/groupCall/inviteParticipants', () => ({
  inviteIntoGroupCall: mocks.inviteIntoGroupCall
}));
vi.mock('@components/call/callLinkPopup', () => ({default: mocks.showCallLinkPopup}));
vi.mock('@lib/calls/callsController', () => ({default: {upgradeToConference: mocks.upgradeToConference}}));
vi.mock('@lib/calls/callAccount', () => ({showCallAccount: mocks.showCallAccount}));
vi.mock('@lib/calls/groupCallsController', () => ({default: {isCurrentGroupCall: mocks.isCurrentGroupCall}}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));

import '@helpers/peerIdPolyfill';
import CALL_STATE from '@lib/calls/callState';
import addPeopleToCall from '@components/call/addPeopleToCall';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';

const PEER_ID = 123 as PeerId;
const managers = {} as any;

function createCall(connectionState = CALL_STATE.CONNECTED) {
  return {
    connectionState,
    isClosing: false,
    interlocutorUserId: 123 as UserId,
    accountNumber: 2,
    managers
  } as any;
}

const conference = {
  id: 'conference-id',
  isClosing: false,
  // * the account the tab shows: the call's
  accountNumber: getCurrentAccount(),
  groupCall: {_: 'groupCall', pFlags: {creator: true}}
};
const LINK = 'https://t.me/call/new-slug';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.upgradeToConference.mockResolvedValue({conference, link: LINK});
  mocks.isCurrentGroupCall.mockReturnValue(true);
});

describe('addPeopleToCall', () => {
  it('asks for people besides the other side, two places taken, on the call\'s account', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue(undefined);
    const call = createCall();

    await addPeopleToCall(call);

    expect(mocks.showCallAccount).toHaveBeenCalledWith(2);
    expect(mocks.pickConferenceInvitees).toHaveBeenCalledWith({
      managers,
      accountNumber: 2,
      excludePeerIds: [PEER_ID],
      occupiedSlots: 2,
      onInviteViaLink: expect.any(Function)
    });
    // * cancelled: the call stays a 1-on-1
    expect(mocks.upgradeToConference).not.toHaveBeenCalled();
  });

  it('asks for nobody when the tab has not gone to the call\'s account', async() => {
    mocks.showCallAccount.mockResolvedValueOnce(false);

    await addPeopleToCall(createCall());

    expect(mocks.pickConferenceInvitees).not.toHaveBeenCalled();
    expect(mocks.upgradeToConference).not.toHaveBeenCalled();
  });

  it('calls in the people picked, never the other side of the 1-on-1', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue([456 as PeerId, 789 as PeerId]);
    const call = createCall();

    await addPeopleToCall(call);

    expect(mocks.upgradeToConference).toHaveBeenCalledWith(call);
    expect(mocks.inviteIntoGroupCall).toHaveBeenCalledTimes(1);
    const [into, kind, invited, isAlive] = mocks.inviteIntoGroupCall.mock.calls[0] as unknown as [unknown, string, PeerId[], () => boolean];
    expect(invited).toEqual([456, 789]);
    // * into the conference made here, and only while it is the call in progress
    expect(into).toBe(conference);
    expect(kind).toBe('conference');
    mocks.isCurrentGroupCall.mockReturnValue(false);
    expect(isAlive()).toBe(false);
    expect(invited).not.toContain(PEER_ID);
    expect(mocks.upgradeToConference.mock.invocationCallOrder[0])
    .toBeLessThan(mocks.inviteIntoGroupCall.mock.invocationCallOrder[0]);
  });

  it('shows the conference\'s link for Invite via Link, calling nobody', async() => {
    mocks.pickConferenceInvitees.mockImplementation(async(options: {onInviteViaLink: () => void}) => {
      options.onInviteViaLink();
      return undefined;
    });

    await addPeopleToCall(createCall());

    expect(mocks.upgradeToConference).toHaveBeenCalledTimes(1);
    expect(mocks.showCallLinkPopup).toHaveBeenCalledWith({link: LINK, callId: 'conference-id', canManage: true});
    expect(mocks.inviteIntoGroupCall).not.toHaveBeenCalled();
  });

  it('calls nobody in once another call has replaced the conference', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue([456 as PeerId]);
    mocks.isCurrentGroupCall.mockImplementation((call: unknown) => call !== conference);

    await addPeopleToCall(createCall());

    expect(mocks.inviteIntoGroupCall).not.toHaveBeenCalled();
  });

  it('shows the link box on the conference\'s account, and not once the tab is on another', async() => {
    mocks.pickConferenceInvitees.mockImplementation(async(options: {onInviteViaLink: () => void}) => {
      options.onInviteViaLink();
      return undefined;
    });
    const elsewhere = {...conference, accountNumber: conference.accountNumber === 1 ? 2 : 1};
    mocks.upgradeToConference.mockResolvedValue({conference: elsewhere, link: LINK});

    await addPeopleToCall(createCall());

    // * the tab was asked back to the conference's account, and has not gone there
    expect(mocks.showCallAccount).toHaveBeenLastCalledWith(elsewhere.accountNumber);
    expect(mocks.showCallLinkPopup).not.toHaveBeenCalled();
  });

  it('shows no link box for a conference that is no longer the call in progress', async() => {
    mocks.pickConferenceInvitees.mockImplementation(async(options: {onInviteViaLink: () => void}) => {
      options.onInviteViaLink();
      return undefined;
    });
    mocks.isCurrentGroupCall.mockReturnValue(false);

    await addPeopleToCall(createCall());

    expect(mocks.showCallLinkPopup).not.toHaveBeenCalled();
  });

  it('calls nobody in when the call did not become a conference', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue([456 as PeerId]);
    mocks.upgradeToConference.mockRejectedValue(new Error('start failed'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await addPeopleToCall(createCall());

    expect(mocks.inviteIntoGroupCall).not.toHaveBeenCalled();
    expect(mocks.showCallLinkPopup).not.toHaveBeenCalled();
  });

  it('explains itself before the call is up, opening nothing', async() => {
    await addPeopleToCall(createCall(CALL_STATE.EXCHANGING_KEYS));

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ConferenceCall.Invite.NotConnected'});
    expect(mocks.pickConferenceInvitees).not.toHaveBeenCalled();
    expect(mocks.upgradeToConference).not.toHaveBeenCalled();
  });
});
