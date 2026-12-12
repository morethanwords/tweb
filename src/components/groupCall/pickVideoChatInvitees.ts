import showPickUserPopup from '@components/popups/pickUser';
import confirmationPopup from '@components/confirmationPopup';
import {getAddMembersErrorLangKey, handleMissingInvitees} from '@components/addChatUsers';
import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import type {SelectStageHeader} from '@components/appSelectPeers';
import type {AppManagers} from '@lib/managers';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {FormatterArguments, LangPackKey} from '@lib/langPack';
import type {MissingInvitee} from '@layer';
import {getAccountSession, getCurrentAccount, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

export function getAddToGroupConfirmation(
  pickedCount: number,
  nonMemberCount: number
): {langKey: LangPackKey, namesUser: boolean} | undefined {
  if(!nonMemberCount) return;
  if(nonMemberCount === 1) return {langKey: 'VoiceChat.Invite.AddToGroup.One', namesUser: true};
  return {
    langKey: nonMemberCount < pickedCount ? 'VoiceChat.Invite.AddToGroup.Some' : 'VoiceChat.Invite.AddToGroup.All',
    namesUser: false
  };
}

export const getVideoChatInviteStageHeader: SelectStageHeader = (stage, query) => {
  switch(stage) {
    case 'channelParticipants': return 'VoiceChat.Invite.Members';
    case 'contacts': return query.trim() ? 'VoiceChat.Invite.SearchResults' : 'Contacts';
  }
};

export type AddNonMembersResult = {
  added: PeerId[],
  missingInvitees: MissingInvitee[],
  errors: ApiError[]
};

/** Added one by one, so that one refusal does not take the others with it. */
export async function addNonMembersToChat(
  managers: AppManagers,
  chatId: ChatId,
  peerIds: PeerId[]
): Promise<AddNonMembersResult> {
  const settled = await Promise.allSettled(peerIds.map((peerId) => {
    return managers.appChatsManager.addToChat(chatId, peerId.toUserId());
  }));

  const result: AddNonMembersResult = {added: [], missingInvitees: [], errors: []};
  settled.forEach((outcome, index) => {
    if(outcome.status === 'rejected') {
      result.errors.push(outcome.reason);
      return;
    }

    const missing = outcome.value || [];
    result.missingInvitees.push(...missing);
    const peerId = peerIds[index];
    if(!missing.some((invitee) => invitee.user_id.toPeerId(false) === peerId)) {
      result.added.push(peerId);
    }
  });

  return result;
}

export function getVideoChatInvitees(
  pickedPeerIds: PeerId[],
  isMember: (peerId: PeerId) => boolean,
  addedPeerIds: Iterable<PeerId>
): PeerId[] {
  const added = new Set(addedPeerIds);
  return pickedPeerIds.filter((peerId) => isMember(peerId) || added.has(peerId));
}

function showAddErrors(errors: ApiError[]) {
  const refusals = errors.filter((err) => err?.type !== 'MIDDLEWARE');
  if(refusals.length) {
    toastNew({langPackKey: getAddMembersErrorLangKey(refusals[0], false)});
  }
}

/** `'gone'` when `isLive` says the session or the call is gone: nothing is asked or added then. */
export async function confirmAddingNonMembers(options: {
  chatId: ChatId,
  pickedCount: number,
  nonMembers: PeerId[],
  isLive: () => boolean,
  onAdd: () => Promise<void>
}): Promise<boolean | 'gone'> {
  const confirmation = getAddToGroupConfirmation(options.pickedCount, options.nonMembers.length);
  if(!confirmation) return true;
  let gone = false;
  try {
    const groupTitle = await wrapPeerTitle({peerId: options.chatId.toPeerId(true)});
    const descriptionLangArgs: FormatterArguments = confirmation.namesUser ?
      [await wrapPeerTitle({peerId: options.nonMembers[0], onlyFirstName: true}), groupTitle] :
      [groupTitle];
    if(!options.isLive()) return 'gone';
    await confirmationPopup({
      descriptionLangKey: confirmation.langKey,
      descriptionLangArgs,
      button: {
        langKey: 'Add',
        callback: () => {
          if(!options.isLive()) {
            gone = true;
            return;
          }

          return options.onAdd();
        }
      }
    });
    return gone ? 'gone' : true;
  } catch(err) {
    if(err) console.error('group call invite confirmation failed', err);
    return false;
  }
}

/** The caller switches the tab to the call's account first; the picker does not open on another. */
export default async function pickVideoChatInvitees(options: {
  managers: AppManagers,
  accountNumber: ActiveAccountNumber,
  chatId: ChatId,
  excludePeerIds: PeerId[],
  isAlive: () => boolean,
  invite: (peerIds: PeerId[]) => void
}): Promise<void> {
  const {managers, chatId} = options;
  const session = getCurrentAccount() === options.accountNumber ? getAccountSession() : undefined;
  if(!session || isSessionLeaving(session)) {
    return;
  }

  let closed = false;
  const isCallLive = () => !isSessionLeaving(session) && options.isAlive();
  const isLive = () => !closed && isCallLive();

  const [canAddMembers, isBroadcast] = await Promise.all([
    managers.appChatsManager.hasRights(chatId, 'invite_users'),
    managers.appChatsManager.isBroadcast(chatId)
  ]);
  if(!isLive()) {
    return;
  }

  const chatPeerId = chatId.toPeerId(true);
  const added = new Set<PeerId>();
  let confirming = false;

  return new Promise<void>((resolve) => {
    const isMember = (peerId: PeerId) => popup.selector.participants.has(peerId);

    const onConfirm = async() => {
      if(confirming) return;
      const picked = popup.selector.getSelected() as PeerId[];
      const nonMembers = picked.filter((peerId) => !isMember(peerId));
      confirming = true;
      const confirmed = await confirmAddingNonMembers({
        chatId,
        pickedCount: picked.length,
        nonMembers,
        isLive,
        onAdd: async() => {
          const result = await addNonMembersToChat(managers, chatId, nonMembers);
          result.added.forEach((peerId) => added.add(peerId));
          if(!isLive()) return;
          showAddErrors(result.errors);
          if(result.missingInvitees.length) {
            void handleMissingInvitees(chatId, result.missingInvitees, managers, isCallLive).catch((err) => {
              console.error('group call missing invitees failed', err);
            });
          }
        }
      }).finally(() => {
        confirming = false;
      });

      if(closed) return;
      if(confirmed === 'gone') popup.hide();
      else if(confirmed) void popup.finalize();
    };

    const popup = showPickUserPopup({
      titleLangKey: 'VoipGroupInviteMember',
      peerType: canAddMembers && !isBroadcast ? ['channelParticipants', 'contacts'] : ['channelParticipants'],
      channelParticipantsFirst: true,
      getStageHeader: getVideoChatInviteStageHeader,
      peerId: chatPeerId,
      managers,
      footerButtonProps: {
        langKey: 'VoiceChat.Invite.Button',
        callback: () => {
          void onConfirm();
          return false;
        }
      },
      placeholder: 'Search',
      exceptSelf: true,
      meAsSaved: false,
      multiSelect: true,
      excludePeerIds: new Set(options.excludePeerIds),
      filterPeerTypeBy: (peer) => peer._ === 'user' && !peer.pFlags.bot && !peer.pFlags.deleted,
      onSelect: (chosen) => {
        const peerIds = getVideoChatInvitees(chosen.map(({peerId}) => peerId), isMember, added);
        if(!peerIds.length || !isLive()) return;
        options.invite(peerIds);
      },
      onClose: () => {
        closed = true;
        resolve();
      }
    });
  });
}
