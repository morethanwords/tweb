import {afterEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  pickerOptions: [] as any[],
  picked: [] as PeerId[],
  members: new Set<PeerId>(),
  confirmations: [] as any[],
  confirm: true as boolean,
  /** runs as the question opens, before it is answered */
  onQuestion: undefined as () => void,
  sessionLeaving: false,
  hidden: 0,
  toastNew: vi.fn(),
  handleMissingInvitees: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('@components/popups/pickUser', () => ({
  default: (options: any) => {
    mocks.pickerOptions.push(options);
    const popup = {
      selector: {
        participants: new Map([...mocks.members].map((peerId) => [peerId, {}])),
        getSelected: () => mocks.picked.slice()
      },
      hide: () => {
        mocks.hidden++;
        options.onClose();
      },
      finalize: vi.fn(async() => {
        await options.onSelect(mocks.picked.map((peerId) => ({peerId, key: '' + peerId})));
        options.onClose();
      })
    };
    return popup;
  }
}));

vi.mock('@components/confirmationPopup', () => ({
  default: async(options: any) => {
    mocks.confirmations.push(options);
    mocks.onQuestion?.();
    if(!mocks.confirm) throw undefined;
    await options.button.callback();
  }
}));

vi.mock('@components/addChatUsers', () => ({
  getAddMembersErrorLangKey: (err: ApiError) => err.type === 'USER_PRIVACY_RESTRICTED' ? 'InviteToGroupError' : 'Error.AnError',
  handleMissingInvitees: mocks.handleMissingInvitees
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/groupCall/inviteViaLinkRow', () => ({default: () => document.createElement('div')}));
vi.mock('@components/wrappers/peerTitle', () => ({
  default: async({peerId}: {peerId: PeerId}) => 'title' + peerId
}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({
  getCurrentAccount: () => 1,
  getAccountSession: () => ({}),
  isSessionLeaving: () => mocks.sessionLeaving
}));

import pickVideoChatInvitees, {
  addNonMembersToChat,
  getAddToGroupConfirmation,
  getVideoChatInviteStageHeader,
  getVideoChatInvitees
} from '@components/groupCall/pickVideoChatInvitees';
import {getPendingInvitesExcludedFromPicker} from '@components/groupCall/pendingInvites';
import {countConferenceOccupiedSlots} from '@components/groupCall/pickConferenceInvitees';

const CHAT_ID = 100 as ChatId;

function makeManagers(options: {canAdd: boolean, addToChat?: (chatId: ChatId, userId: UserId) => Promise<any>}) {
  return {
    appChatsManager: {
      hasRights: vi.fn(async(chatId: ChatId, action: string) => action === 'invite_users' && options.canAdd),
      isBroadcast: vi.fn().mockResolvedValue(false),
      addToChat: vi.fn(options.addToChat ?? (async(): Promise<any[]> => []))
    }
  } as any;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  mocks.pickerOptions.length = 0;
  mocks.picked.length = 0;
  mocks.members.clear();
  mocks.confirmations.length = 0;
  mocks.confirm = true;
  mocks.onQuestion = undefined;
  mocks.sessionLeaving = false;
  mocks.hidden = 0;
  mocks.toastNew.mockClear();
  mocks.handleMissingInvitees.mockClear();
});

describe('who a group call\'s pickers leave out for being invited', () => {
  const invites = [
    {peerId: 1 as PeerId, calling: true},
    {peerId: 2 as PeerId, calling: false}
  ];

  it('a video chat leaves out everyone invited', () => {
    expect(getPendingInvitesExcludedFromPicker(invites, 'videoChat')).toEqual([1, 2]);
  });

  it('a conference leaves out only those it is calling: the invited can be called again', () => {
    expect(getPendingInvitesExcludedFromPicker(invites, 'conference')).toEqual([1]);
  });

  it('a conference keeps a place for each one it is calling', () => {
    expect(countConferenceOccupiedSlots({
      selfPeerId: 10 as PeerId,
      participantPeerIds: [10 as PeerId, 11 as PeerId],
      memberWithAccessPeerIds: [12 as PeerId],
      // 11 is in the call already: counted once
      callingPeerIds: [1 as PeerId, 11 as PeerId]
    })).toBe(4);
  });
});

describe('a video chat\'s non-members', () => {
  it('names the one, or says some or all are not members', () => {
    expect(getAddToGroupConfirmation(1, 1)).toEqual({langKey: 'VoiceChat.Invite.AddToGroup.One', namesUser: true});
    expect(getAddToGroupConfirmation(3, 1)).toEqual({langKey: 'VoiceChat.Invite.AddToGroup.One', namesUser: true});
    expect(getAddToGroupConfirmation(3, 2)).toEqual({langKey: 'VoiceChat.Invite.AddToGroup.Some', namesUser: false});
    expect(getAddToGroupConfirmation(2, 2)).toEqual({langKey: 'VoiceChat.Invite.AddToGroup.All', namesUser: false});
    expect(getAddToGroupConfirmation(2, 0)).toBeUndefined();
  });

  it('heads the members, then the contacts or the search\'s results', () => {
    expect(getVideoChatInviteStageHeader('channelParticipants', '')).toBe('VoiceChat.Invite.Members');
    expect(getVideoChatInviteStageHeader('channelParticipants', 'ann')).toBe('VoiceChat.Invite.Members');
    expect(getVideoChatInviteStageHeader('contacts', '')).toBe('Contacts');
    expect(getVideoChatInviteStageHeader('contacts', 'ann')).toBe('VoiceChat.Invite.SearchResults');
  });

  it('adds each on their own and keeps who the chat took when another fails', async() => {
    const error = {type: 'USER_PRIVACY_RESTRICTED'};
    const managers = makeManagers({
      canAdd: true,
      addToChat: async(chatId, userId) => {
        if(userId === 2) throw error;
        if(userId === 3) return [{_: 'missingInvitee', pFlags: {}, user_id: 3}];
        return [];
      }
    });
    const result = await addNonMembersToChat(managers, CHAT_ID, [1, 2, 3] as PeerId[]);

    expect(managers.appChatsManager.addToChat.mock.calls).toEqual([[CHAT_ID, 1], [CHAT_ID, 2], [CHAT_ID, 3]]);
    expect(result.added).toEqual([1]);
    expect(result.errors).toEqual([error]);
    expect(result.missingInvitees.map((invitee) => invitee.user_id)).toEqual([3]);
    expect(getVideoChatInvitees([5, 1, 2, 3] as PeerId[], (peerId) => peerId === 5, result.added)).toEqual([5, 1]);
  });
});

describe('a video chat\'s Invite Members picker', () => {
  const open = (managers: any, invite = vi.fn(), isAlive = () => true) => {
    const promise = pickVideoChatInvitees({
      managers,
      accountNumber: 1,
      chatId: CHAT_ID,
      excludePeerIds: [9 as PeerId],
      isAlive,
      invite
    });
    return {promise, invite};
  };

  it('lists only the members for whoever may not add anyone to the chat', async() => {
    const {promise} = open(makeManagers({canAdd: false}));
    await flush();

    const options = mocks.pickerOptions[0];
    expect(options.peerType).toEqual(['channelParticipants']);
    expect(options.excludePeerIds).toEqual(new Set([9]));
    options.onClose();
    await promise;
  });

  it('lists the members first, then the contacts, for whoever may add them', async() => {
    const {promise} = open(makeManagers({canAdd: true}));
    await flush();

    const options = mocks.pickerOptions[0];
    expect(options.peerType).toEqual(['channelParticipants', 'contacts']);
    expect(options.channelParticipantsFirst).toBe(true);
    options.onClose();
    await promise;
  });

  it('invites members at once, with no question', async() => {
    mocks.members.add(5 as PeerId);
    mocks.picked.push(5 as PeerId);
    const {promise, invite} = open(makeManagers({canAdd: true}));
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    expect(mocks.confirmations).toHaveLength(0);
    expect(invite).toHaveBeenCalledWith([5]);
  });

  it('asks before adding a non-member, and invites only who the chat took', async() => {
    mocks.members.add(5 as PeerId);
    mocks.picked.push(5 as PeerId, 6 as PeerId, 7 as PeerId);
    const managers = makeManagers({
      canAdd: true,
      addToChat: async(chatId, userId) => {
        if(userId === 7) throw {type: 'USER_PRIVACY_RESTRICTED'};
        return [];
      }
    });
    const {promise, invite} = open(managers);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    expect(mocks.confirmations[0].descriptionLangKey).toBe('VoiceChat.Invite.AddToGroup.Some');
    expect(mocks.confirmations[0].button.langKey).toBe('Add');
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'InviteToGroupError'});
    expect(invite).toHaveBeenCalledWith([5, 6]);
  });

  it('names the one non-member and the group', async() => {
    mocks.picked.push(6 as PeerId);
    const {promise} = open(makeManagers({canAdd: true}));
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    expect(mocks.confirmations[0].descriptionLangKey).toBe('VoiceChat.Invite.AddToGroup.One');
    expect(mocks.confirmations[0].descriptionLangArgs).toEqual(['title6', 'title' + CHAT_ID.toPeerId(true)]);
  });

  it('goes back to the picker, adding and inviting nobody, when the question is cancelled', async() => {
    mocks.confirm = false;
    mocks.picked.push(6 as PeerId);
    const managers = makeManagers({canAdd: true});
    const {promise, invite} = open(managers);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await flush();
    expect(managers.appChatsManager.addToChat).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
    mocks.pickerOptions[0].onClose();
    await promise;
  });

  it('keeps the picker up under the question, its selection there after a cancel', async() => {
    mocks.confirm = false;
    mocks.members.add(5 as PeerId);
    mocks.picked.push(5 as PeerId, 6 as PeerId);
    const managers = makeManagers({canAdd: true});
    const {promise, invite} = open(managers);
    await flush();

    // * a footer button's `false` is what keeps its popup open
    expect(mocks.pickerOptions[0].footerButtonProps.callback()).toBe(false);
    await flush();
    expect(mocks.hidden).toBe(0);
    expect(invite).not.toHaveBeenCalled();

    // * the same selection, asked again and accepted this time
    mocks.confirm = true;
    expect(mocks.pickerOptions[0].footerButtonProps.callback()).toBe(false);
    await promise;
    expect(mocks.confirmations).toHaveLength(2);
    expect(managers.appChatsManager.addToChat.mock.calls).toEqual([[CHAT_ID, 6]]);
    expect(invite).toHaveBeenCalledWith([5, 6]);
  });

  it('asks nothing and adds nobody when the account switches while the question is prepared', async() => {
    mocks.picked.push(6 as PeerId);
    const managers = makeManagers({canAdd: true});
    const {promise, invite} = open(managers);
    await flush();

    mocks.sessionLeaving = true;
    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    expect(mocks.confirmations).toHaveLength(0);
    expect(managers.appChatsManager.addToChat).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
    expect(mocks.hidden).toBe(1);
  });

  it('adds nobody when the account switches while the question is up', async() => {
    mocks.picked.push(6 as PeerId);
    mocks.onQuestion = () => mocks.sessionLeaving = true;
    const managers = makeManagers({canAdd: true});
    const {promise, invite} = open(managers);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    expect(mocks.confirmations).toHaveLength(1);
    expect(managers.appChatsManager.addToChat).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
    expect(mocks.hidden).toBe(1);
  });

  it('adds nobody when the call ends while the question is up', async() => {
    mocks.members.add(5 as PeerId);
    mocks.picked.push(5 as PeerId, 6 as PeerId);
    let alive = true;
    mocks.onQuestion = () => alive = false;
    const managers = makeManagers({canAdd: true});
    const {promise, invite} = open(managers, vi.fn(), () => alive);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    expect(managers.appChatsManager.addToChat).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
    expect(mocks.hidden).toBe(1);
  });
  it('hands the missing invitees\' offer a check that fails once the account switches', async() => {
    mocks.picked.push(6 as PeerId);
    const managers = makeManagers({canAdd: true, addToChat: async() => [{_: 'missingInvitee', user_id: 6, pFlags: {}}]});
    const liveAtAsk: boolean[] = [];
    mocks.handleMissingInvitees.mockImplementationOnce(async(...args: any[]) => {
      liveAtAsk.push(args[3]());
      mocks.sessionLeaving = true;
      liveAtAsk.push(args[3]());
    });
    const {promise} = open(managers);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    expect(liveAtAsk).toEqual([true, false]);
  });

  it('keeps the missing invitees\' offer live after the picker finishes, until the account switches or the call ends', async() => {
    mocks.picked.push(6 as PeerId);
    const managers = makeManagers({canAdd: true, addToChat: async() => [{_: 'missingInvitee', user_id: 6, pFlags: {}}]});
    let alive = true;
    const {promise} = open(managers, vi.fn(), () => alive);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    const isLive = mocks.handleMissingInvitees.mock.calls[0][3] as () => boolean;
    // * the picker is closed by now, the offer is not
    expect(isLive()).toBe(true);
    alive = false;
    expect(isLive()).toBe(false);
    alive = true;
    mocks.sessionLeaving = true;
    expect(isLive()).toBe(false);
  });

  it('opens no question when the picker is closed while the titles load', async() => {
    mocks.picked.push(6 as PeerId);
    const managers = makeManagers({canAdd: true});
    const {promise, invite} = open(managers);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    mocks.pickerOptions[0].onClose();
    await promise;
    await flush();
    expect(mocks.confirmations).toHaveLength(0);
    expect(managers.appChatsManager.addToChat).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
    expect(mocks.hidden).toBe(0);
  });

  it('abandons the finalization when the picker is closed while the question is up', async() => {
    mocks.picked.push(6 as PeerId);
    mocks.onQuestion = () => mocks.pickerOptions[0].onClose();
    const managers = makeManagers({canAdd: true});
    const {promise, invite} = open(managers);
    await flush();

    mocks.pickerOptions[0].footerButtonProps.callback();
    await promise;
    await flush();
    expect(managers.appChatsManager.addToChat).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
    expect(mocks.hidden).toBe(0);
  });
});
