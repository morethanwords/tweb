import showPickUserPopup, {createCopyLinkFooter} from '@components/popups/pickUser';
import createInviteViaLinkRow from '@components/groupCall/inviteViaLinkRow';
import {toastNew} from '@components/toast';
import type {AppManagers} from '@lib/managers';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {getAccountSession, getCurrentAccount, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {HIDDEN_PEER_ID, SERVICE_PEER_ID, VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';

export const DEFAULT_CONFERENCE_CALL_SIZE_LIMIT = 100;

export const CONFERENCE_SERVICE_PEER_IDS: PeerId[] = [SERVICE_PEER_ID, VERIFICATION_CODES_BOT_ID, HIDDEN_PEER_ID];

export function countConferenceOccupiedSlots(options: {
  selfPeerId: PeerId,
  participantPeerIds: Iterable<PeerId>,
  memberWithAccessPeerIds: Iterable<PeerId>,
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

export function getConferenceFreeSlots(limit: number | undefined, occupiedSlots: number): number {
  return Math.max(0, (limit || DEFAULT_CONFERENCE_CALL_SIZE_LIMIT) - occupiedSlots);
}

export function showConferenceLimitToast() {
  toastNew({langPackKey: 'ConferenceCall.Invite.Limit'});
}

/** The caller switches the tab to the call's account first; the picker does not open on another. */
export default async function pickConferenceInvitees(options: {
  managers: AppManagers,
  accountNumber: ActiveAccountNumber,
  excludePeerIds: PeerId[],
  occupiedSlots: number,
  onInviteViaLink?: () => void,
  onCopyLink?: () => void
}): Promise<PeerId[] | undefined> {
  // opens only in the stretch of the tab on the call's account that asked for it: not on another account, nor once the tab has left it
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
        if(!peerIds.length) return;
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
