import showPickUserPopup, {createCopyLinkFooter} from '@components/popups/pickUser';
import createInviteViaLinkRow from '@components/groupCall/inviteViaLinkRow';
import {i18n} from '@lib/langPack';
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
  /** A call that is over: these people are picked for a new one. */
  againPeerIds?: PeerId[],
  onInviteViaLink?: () => void,
  onCopyLink?: () => void
}): Promise<PeerId[] | undefined> {
  // opens only in the stretch of the tab on the call's account that asked for it: not on another account, nor once the tab has left it
  const session = getCurrentAccount() === options.accountNumber ? getAccountSession() : undefined;
  if(!session || isSessionLeaving(session)) {
    return;
  }

  const {againPeerIds, managers} = options;
  const excludePeerIds = new Set([...options.excludePeerIds, ...CONFERENCE_SERVICE_PEER_IDS]);
  const candidates = againPeerIds?.filter((peerId) => !excludePeerIds.has(peerId)) ?? [];
  const [appConfig, areRegular] = await Promise.all([
    managers.apiManager.getAppConfig(),
    Promise.all(candidates.map((peerId) => managers.appPeersManager.isRegularUser(peerId)))
  ]);
  if(isSessionLeaving(session)) {
    return;
  }

  const freeSlots = getConferenceFreeSlots(appConfig?.conference_call_size_limit, options.occupiedSlots);
  if(!freeSlots) {
    showConferenceLimitToast();
    return;
  }

  const initial = againPeerIds && candidates.filter((_, idx) => areRegular[idx]).slice(0, freeSlots);
  return new Promise<PeerId[] | undefined>((resolve) => {
    const footer = options.onCopyLink ? createCopyLinkFooter({
      confirmLangKey: 'ConferenceCall.Invite.Button',
      copy: options.onCopyLink,
      confirm: () => popup.finalize()
    }) : {footerButtonProps: {langKey: againPeerIds ? 'ConferenceCall.Create.Button' as const : 'ConferenceCall.Invite.Button' as const}};

    const popup = showPickUserPopup({
      titleLangKey: againPeerIds ? 'ConferenceCall.Inactive.Title' : 'ConferenceCall.Invite.Title',
      initial,
      // * rows for those who are in no chat and no contacts: a chip alone cannot be removed from the keyboard
      prependPeerIds: initial,
      peerType: ['dialogs', 'contacts'],
      ...footer,
      placeholder: 'Search',
      exceptSelf: true,
      multiSelect: true,
      managers: options.managers,
      excludePeerIds,
      filterPeerTypeBy: ['isRegularUser'],
      onSelect: (chosen) => {
        const peerIds = chosen.map(({peerId}) => peerId);
        // * a new call can be started with nobody and shared by its link, as in tdesktop
        if(!peerIds.length && !againPeerIds) return;
        resolve(peerIds);
      },
      onClose: () => resolve(undefined)
    });

    // `setLimit(0)` would mean no limit: a full call never gets here
    popup.selector?.setLimit(freeSlots, showConferenceLimitToast);

    if(againPeerIds) {
      const caption = document.createElement('div');
      caption.classList.add('sidebar-left-section-caption');
      caption.append(i18n('ConferenceCall.Inactive.Text'));
      popup.selector?.section.content.prepend(caption);
    }

    const {onInviteViaLink} = options;
    if(onInviteViaLink) popup.selector?.section.content.prepend(createInviteViaLinkRow({
      middleware: popup.middleware,
      onClick: () => {
        popup.hide();
        resolve(undefined);
        onInviteViaLink();
      }
    }));
  });
}
