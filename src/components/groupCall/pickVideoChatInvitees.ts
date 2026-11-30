/*
 * A video chat's "Invite Members" picker (tdesktop's PrepareInviteBox, calls_group_invite_controller.cpp:894):
 * the chat's members first, then - for whoever may add members to the chat - the contacts, or the
 * search's results while searching. Picking anyone who is not a member asks to add them to the chat
 * first; only those the chat took are invited then (iOS's VideoChatScreenInviteMembers - tdesktop
 * invites the ones it failed to add too).
 */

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

/** What asks to add the non-members picked: one is named, some among members or all of them are not */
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

/** The titles over the picker's sections: the members, then the contacts or the search's results */
export const getVideoChatInviteStageHeader: SelectStageHeader = (stage, query) => {
  switch(stage) {
    case 'channelParticipants': return 'VoiceChat.Invite.Members';
    case 'contacts': return query.trim() ? 'VoiceChat.Invite.SearchResults' : 'Contacts';
  }
};

export type AddNonMembersResult = {
  /** the chat took them */
  added: PeerId[],
  /** the server would not add them: their privacy settings (handleMissingInvitees offers the link) */
  missingInvitees: MissingInvitee[],
  /** the requests that failed */
  errors: ApiError[]
};

/**
 * Add each one on their own, so that one refusal does not take the others with it. A basic group
 * shows them its last hundred messages, as tdesktop does.
 */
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

/** Who to invite of those picked: the members, and the others only if the chat took them */
export function getVideoChatInvitees(
  pickedPeerIds: PeerId[],
  isMember: (peerId: PeerId) => boolean,
  addedPeerIds: Iterable<PeerId>
): PeerId[] {
  const added = new Set(addedPeerIds);
  return pickedPeerIds.filter((peerId) => isMember(peerId) || added.has(peerId));
}

function showAddErrors(errors: ApiError[]) {
  // * one toast for them all: what a switch of the account dropped is no refusal
  const refusals = errors.filter((err) => err?.type !== 'MIDDLEWARE');
  if(refusals.length) {
    toastNew({langPackKey: getAddMembersErrorLangKey(refusals[0], false)});
  }
}

/**
 * Ask whether to add the non-members picked to the chat, over the picker (tdesktop's ConfirmBox with
 * "Add"); `onAdd` runs while the question is up, its button busy. Whether it was answered with Add -
 * or, when `isLive` says the session or the call is gone, `'gone'`: nothing is asked or added then.
 */
export async function confirmAddingNonMembers(options: {
  chatId: ChatId,
  pickedCount: number,
  nonMembers: PeerId[],
  /** whether the session and the call they were picked in are still there */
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
    // * a switch of the account or the call's end while the titles loaded: no question on what is left
    if(!options.isLive()) return 'gone';
    await confirmationPopup({
      descriptionLangKey: confirmation.langKey,
      descriptionLangArgs,
      button: {
        langKey: 'Add',
        callback: () => {
          // * gone while the question was up: add nobody, close it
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
    // * the question's cancel, or the titles not loading: back to the picker either way
    if(err) console.error('group call invite confirmation failed', err);
    return false;
  }
}

/**
 * Open the picker; the people to invite are handed to `invite` once it is confirmed (and whoever had
 * to be added was). The caller switches the tab to the call's account first; the picker does not open
 * on another. Resolves once the picker is closed.
 */
export default async function pickVideoChatInvitees(options: {
  /** bound to the call's account */
  managers: AppManagers,
  accountNumber: ActiveAccountNumber,
  chatId: ChatId,
  /** the call's participants, its chain-only members and everyone invited already */
  excludePeerIds: PeerId[],
  /** whether the call is still the one they were picked for */
  isAlive: () => boolean,
  invite: (peerIds: PeerId[]) => void
}): Promise<void> {
  const {managers, chatId} = options;
  const session = getCurrentAccount() === options.accountNumber ? getAccountSession() : undefined;
  if(!session || isSessionLeaving(session)) {
    return;
  }

  // * set once the picker is closed: no question opens and nothing is added after that
  let closed = false;
  // * what outlives the picker (the link offer for whoever privacy kept out): the session and the call only
  const isCallLive = () => !isSessionLeaving(session) && options.isAlive();
  const isLive = () => !closed && isCallLive();

  // * the contacts and the search only for whoever may add them to the chat; a channel's call has no picker
  const [canAddMembers, isBroadcast] = await Promise.all([
    managers.appChatsManager.hasRights(chatId, 'invite_users'),
    managers.appChatsManager.isBroadcast(chatId)
  ]);
  if(!isLive()) {
    return;
  }

  const chatPeerId = chatId.toPeerId(true);
  // * the non-members confirmed and added
  const added = new Set<PeerId>();
  let confirming = false;

  return new Promise<void>((resolve) => {
    const isMember = (peerId: PeerId) => popup.selector.participants.has(peerId);

    const onConfirm = async() => {
      if(confirming) return;
      const picked = popup.selector.getSelected() as PeerId[];
      const nonMembers = picked.filter((peerId) => !isMember(peerId));
      confirming = true;
      // * the picker stays under the question: a cancel goes back to it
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

      // * the picker was closed meanwhile: its selector is gone, there is nothing to finish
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
          // * the picker stays up under the question; only a finished invite closes it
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
