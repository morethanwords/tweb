import showPickUserPopup, {createCopyLinkFooter} from '@components/popups/pickUser';
import createInviteViaLinkRow from '@components/groupCall/inviteViaLinkRow';
import {toastNew} from '@components/toast';
import type {AppManagers} from '@lib/managers';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {getAccountSession, getCurrentAccount, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {HIDDEN_PEER_ID, SERVICE_PEER_ID, VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';

/** The app config's `conference_call_size_limit` when the server sends none. */
export const DEFAULT_CONFERENCE_CALL_SIZE_LIMIT = 100;

/**
 * Service accounts nobody calls into a conference: notifications, login codes, the hidden author. With
 * the picker's regular users only (no bots, deleted or support accounts) that is who can be called in
 * (tdesktop's ConfInviteController::createRow, calls_group_invite_controller.cpp:510).
 */
export const CONFERENCE_SERVICE_PEER_IDS: PeerId[] = [SERVICE_PEER_ID, VERIFICATION_CODES_BOT_ID, HIDDEN_PEER_ID];

/**
 * The people a conference holds: self, its listed participants and the members the e2e chain lets
 * in that the roster does not list — or the server's count when it knows of more than are loaded
 * (iOS's ConferenceAddParticipantSelection) —, and those it is calling in right now, whose place is
 * kept for them.
 */
export function countConferenceOccupiedSlots(options: {
  selfPeerId: PeerId,
  participantPeerIds: Iterable<PeerId>,
  memberWithAccessPeerIds: Iterable<PeerId>,
  /** the pending invitations still ringing */
  callingPeerIds?: Iterable<PeerId>,
  participantsCount?: number
}): number {
  const listed = new Set(options.participantPeerIds);
  listed.add(options.selfPeerId);
  const unlisted = new Set<PeerId>();
  for(const peerIds of [options.memberWithAccessPeerIds, options.callingPeerIds ?? []]) {
    for(const peerId of peerIds) {
      if(!listed.has(peerId)) unlisted.add(peerId);
    }
  }

  return Math.max(listed.size, options.participantsCount || 0) + unlisted.size;
}

/** How many more people fit: 0 when the call is full. */
export function getConferenceFreeSlots(limit: number | undefined, occupiedSlots: number): number {
  return Math.max(0, (limit || DEFAULT_CONFERENCE_CALL_SIZE_LIMIT) - occupiedSlots);
}

export function showConferenceLimitToast() {
  toastNew({langPackKey: 'ConferenceCall.Invite.Limit'});
}

/**
 * The conference's "Add People" picker: the account's chats and contacts, several at a time, with
 * the call's link offered beside the people (tdesktop's ConfInviteController). Selection stops at
 * the call's free slots; a full call says so instead of opening.
 *
 * The caller switches the tab to the call's account first; the picker does not open on another.
 */
export default async function pickConferenceInvitees(options: {
  /** bound to the call's account: the picker lists that account's chats */
  managers: AppManagers,
  /** the call's account: the picker opens only while the tab shows it */
  accountNumber: ActiveAccountNumber,
  /** peers already in the call; self is excluded here */
  excludePeerIds: PeerId[],
  /** people already in the call, self included */
  occupiedSlots: number,
  /** the "Invite via Link" row on top: a click closes the picker and calls it */
  onInviteViaLink?: () => void,
  /** the Copy Link footer shown while nothing is selected */
  onCopyLink?: () => void
}): Promise<PeerId[] | undefined> {
  // * the stretch of the tab on the call's account that asks for the picker: it opens in that one only -
  // * not on another account, nor once the tab has left it, even for the same account again
  const session = getCurrentAccount() === options.accountNumber ? getAccountSession() : undefined;
  if(!session || isSessionLeaving(session)) {
    return;
  }

  const appConfig = await options.managers.apiManager.getAppConfig();
  if(isSessionLeaving(session)) {
    return;
  }

  const freeSlots = getConferenceFreeSlots(appConfig?.conference_call_size_limit, options.occupiedSlots);
  if(!freeSlots) {
    showConferenceLimitToast();
    return;
  }

  return new Promise<PeerId[] | undefined>((resolve) => {
    // Confirming with nothing picked used to be a dead button. It is the moment you want the link
    // itself, so that is what it offers.
    const footer = options.onCopyLink ? createCopyLinkFooter({
      confirmLangKey: 'ConferenceCall.Invite.Button',
      copy: options.onCopyLink,
      confirm: () => popup.finalize()
    }) : {footerButtonProps: {langKey: 'ConferenceCall.Invite.Button' as const}};

    const popup = showPickUserPopup({
      titleLangKey: 'ConferenceCall.Invite.Title',
      peerType: ['dialogs', 'contacts'],
      ...footer,
      placeholder: 'Search',
      exceptSelf: true,
      multiSelect: true,
      managers: options.managers,
      excludePeerIds: new Set([...options.excludePeerIds, ...CONFERENCE_SERVICE_PEER_IDS]),
      filterPeerTypeBy: ['isRegularUser'],
      onSelect: (chosen) => {
        const peerIds = chosen.map(({peerId}) => peerId);
        // the footer stays clickable with nothing picked: that is not a pick
        if(!peerIds.length) return;
        // Don't hold the picker open for the round trips — tdesktop closes its box on confirm.
        resolve(peerIds);
      },
      onClose: () => resolve(undefined)
    });

    // `setLimit(0)` would mean no limit: a full call never gets here
    popup.selector.setLimit(freeSlots, showConferenceLimitToast);

    if(options.onInviteViaLink) popup.selector.section.content.prepend(createInviteViaLinkRow({
      middleware: popup.middleware,
      onClick: () => {
        popup.hide();
        resolve(undefined);
        options.onInviteViaLink();
      }
    }));
  });
}
