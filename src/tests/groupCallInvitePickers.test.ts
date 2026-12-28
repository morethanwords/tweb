// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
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
  }),
  pickerOptions: [] as any[],
  picked: [] as PeerId[],
  members: new Set<PeerId>(),
  confirmations: [] as any[],
  confirm: true as boolean,
  onQuestion: undefined as (() => void) | undefined,
  hidden: 0,
  showAddMembersError: vi.fn(),
  handleMissingInvitees: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/groupCall/inviteViaLinkRow', () => ({default: mocks.createInviteViaLinkRow}));
vi.mock('@components/popups/pickUser', () => ({
  default: mocks.showPickUserPopup,
  createCopyLinkFooter: (options: {copy: () => void}) => ({footer: () => null as any, onChange: vi.fn(), copy: options.copy})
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
  showAddMembersError: mocks.showAddMembersError,
  handleMissingInvitees: mocks.handleMissingInvitees
}));
vi.mock('@components/wrappers/peerTitle', () => ({
  default: async({peerId}: {peerId: PeerId}) => 'title' + peerId
}));

import {getPendingInvitesExcludedFromPicker} from '@components/groupCall/pendingInvites';
import pickConferenceInvitees, {countConferenceOccupiedSlots} from '@components/groupCall/pickConferenceInvitees';
import pickVideoChatInvitees, {
  addNonMembersToChat,
  getAddToGroupConfirmation,
  getVideoChatInviteStageHeader,
  getVideoChatInvitees
} from '@components/groupCall/pickVideoChatInvitees';
import {getVideoChatInviteAction, VideoChatInviteRights, watchVideoChatInviteRights} from '@components/groupCall/videoChatInvite';
import ListenerSetter from '@helpers/listenerSetter';
import {getCurrentAccount, setAccountSwitchingTo, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import rootScope from '@lib/rootScope';
import {startAccountSwitch} from '@/tests/helpers/accountSwitch';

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
    expect(getVideoChatInviteAction(onChange.mock.lastCall![0], true)).toBeUndefined();

    canSend = true;
    rootScope.dispatchEventSingle('peer_full_update', chatId.toPeerId(true));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(getVideoChatInviteAction(onChange.mock.lastCall![0], true)).toBe('addMembers');

    canSend = false;
    rootScope.dispatchEventSingle('chat_update', chatId);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(3));
    expect(getVideoChatInviteAction(onChange.mock.lastCall![0], true)).toBeUndefined();

    rootScope.dispatchEventSingle('peer_full_update', (501).toChatId().toPeerId(true));
    rootScope.dispatchEventSingle('chat_update', (501).toChatId());
    await Promise.resolve();
    expect(managers.appChatsManager.hasRights).toHaveBeenCalledTimes(3);

    listenerSetter.removeAll();
  });
});

describe('conference invitees and occupied slots', () => {
  it('counts self, the participants and the chain-only members once each', () => {
    const self = (1).toPeerId();
    expect(countConferenceOccupiedSlots({
      selfPeerId: self,
      participantPeerIds: [self, (2).toPeerId()],
      memberWithAccessPeerIds: [(3).toPeerId(), (2).toPeerId()]
    })).toBe(3);
    expect(countConferenceOccupiedSlots({
      selfPeerId: self,
      participantPeerIds: [(2).toPeerId()],
      memberWithAccessPeerIds: []
    })).toBe(2);
    expect(countConferenceOccupiedSlots({
      selfPeerId: self,
      participantPeerIds: [self],
      memberWithAccessPeerIds: [(3).toPeerId()],
      participantsCount: 10
    })).toBe(11);
  });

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
      callingPeerIds: [1 as PeerId, 11 as PeerId]
    })).toBe(4);
  });
});

describe('conference invite picker', () => {
  const LIMIT_KEY = 'ConferenceCall.Invite.Limit';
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
    expect(new Set(popupOptions.excludePeerIds)).toEqual(new Set([
      (2).toPeerId(),
      (777000).toPeerId(),
      (489000).toPeerId(),
      (2666000).toPeerId()
    ]));
    expect(popupOptions.filterPeerTypeBy).toEqual(['isRegularUser']);
    expect(popupOptions.exceptSelf).toBe(true);
    expect(popupOptions.titleLangKey).toBe('ConferenceCall.Invite.Title');

    mocks.setLimit.mock.lastCall![1]();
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

    startAccountSwitch();
    await expect(pickConferenceInvitees({
      managers: managersWithLimit(10),
      accountNumber: ACCOUNT,
      excludePeerIds: [],
      occupiedSlots: 2
    })).resolves.toBeUndefined();

    expect(mocks.showPickUserPopup).not.toHaveBeenCalled();
  });

  it('does not open when the tab left the account and came back to it while the picker was on its way', async() => {
    const other = (ACCOUNT === 1 ? 2 : 1) as ActiveAccountNumber;
    let answer!: (config: object) => void;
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
    (mocks.prepend.mock.lastCall![0] as HTMLElement).click();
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

describe('video chat non-members and Invite Members picker', () => {
  const CHAT_ID = 100 as ChatId;
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  function makeManagers(options: {canAdd: boolean, addToChat?: (chatId: ChatId, userId: UserId) => Promise<any>}) {
    return {
      appChatsManager: {
        hasRights: vi.fn(async(chatId: ChatId, action: string) => action === 'invite_users' && options.canAdd),
        isBroadcast: vi.fn().mockResolvedValue(false),
        addToChat: vi.fn(options.addToChat ?? (async(): Promise<any[]> => []))
      }
    } as any;
  }

  beforeEach(() => {
    setAccountSwitchingTo(undefined);
    setCurrentAccount(ACCOUNT);
    mocks.showPickUserPopup.mockImplementation((options: any) => {
      mocks.pickerOptions.push(options);
      return {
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
    });
  });

  afterEach(() => {
    setAccountSwitchingTo(undefined);
    setCurrentAccount(ACCOUNT);
    mocks.pickerOptions.length = 0;
    mocks.picked.length = 0;
    mocks.members.clear();
    mocks.confirmations.length = 0;
    mocks.confirm = true;
    mocks.onQuestion = undefined;
    mocks.hidden = 0;
    mocks.showAddMembersError.mockClear();
    mocks.handleMissingInvitees.mockClear();
  });

  describe('non-members', () => {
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

  describe('Invite Members picker', () => {
    const open = (managers: any, invite = vi.fn(), isAlive = () => true) => {
      const promise = pickVideoChatInvitees({
        managers,
        accountNumber: ACCOUNT,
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
      expect(mocks.showAddMembersError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({type: 'USER_PRIVACY_RESTRICTED'}), false);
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

      // A footer callback must return false to keep the picker open.
      expect(mocks.pickerOptions[0].footerButtonProps.callback()).toBe(false);
      await flush();
      expect(mocks.hidden).toBe(0);
      expect(invite).not.toHaveBeenCalled();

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

      startAccountSwitch();
      mocks.pickerOptions[0].footerButtonProps.callback();
      await promise;
      expect(mocks.confirmations).toHaveLength(0);
      expect(managers.appChatsManager.addToChat).not.toHaveBeenCalled();
      expect(invite).not.toHaveBeenCalled();
      expect(mocks.hidden).toBe(1);
    });

    it('adds nobody when the account switches while the question is up', async() => {
      mocks.picked.push(6 as PeerId);
      mocks.onQuestion = () => startAccountSwitch();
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
        startAccountSwitch();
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
      expect(isLive()).toBe(true);
      alive = false;
      expect(isLive()).toBe(false);
      alive = true;
      startAccountSwitch();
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
});
