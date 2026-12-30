import type {AppManagers} from '@lib/managers';
import {i18n, type LangPackKey} from '@lib/langPack';
import type {PopupPeerCheckboxOptions} from '@components/popups/peer';
import confirmationPopup from '@components/confirmationPopup';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import isNonSupportBot from '@appManagers/utils/bots/isNonSupportBot';
import canClearHistory from '@appManagers/utils/chats/canClearHistory';
import apiManagerProxy from '@lib/apiManagerProxy';
import {toastNew} from '@components/toast';
import rootScope from '@lib/rootScope';

function canRevokeUserHistory(peerId: PeerId) {
  const peer = apiManagerProxy.getPeer(peerId);
  return peer?._ === 'user' &&
    peerId !== rootScope.myId &&
    !isNonSupportBot(peer) &&
    !peer.pFlags.deleted;
}

export default async function clearHistoryWithConfirmation(options: {
  peerId: PeerId,
  managers: AppManagers
}) {
  const {peerId, managers} = options;
  const peer = apiManagerProxy.getPeer(peerId);
  if(!canClearHistory(peer)) {
    return false;
  }

  const chat = peer._ === 'chat' || peer._ === 'channel' ? peer : undefined;
  const isBroadcast = chat?._ === 'channel' && !chat.pFlags.megagroup;

  let descriptionLangKey: LangPackKey,
    descriptionLangArgs: any[] | undefined,
    checkbox: PopupPeerCheckboxOptions | undefined;
  if(peer._ === 'user') {
    if(peerId === rootScope.myId) {
      descriptionLangKey = 'AreYouSureClearHistorySavedMessages';
    } else {
      descriptionLangKey = 'AreYouSureClearHistoryWithUser';
      descriptionLangArgs = [await wrapPeerTitle({peerId})];

      if(canRevokeUserHistory(peerId)) {
        checkbox = {
          text: 'ClearHistoryOptionAlso',
          textArgs: [await getPeerTitle({peerId, plainText: true, onlyFirstName: true})]
        };
      }
    }
  } else if(isBroadcast) {
    descriptionLangKey = 'AreYouSureClearHistoryWithChannel';
    descriptionLangArgs = [await wrapPeerTitle({peerId})];
  } else {
    descriptionLangKey = 'AreYouSureClearHistory';

    if(chat?.pFlags.creator) {
      checkbox = {text: 'DeleteMessagesOptionAlsoChat'};
    }
  }

  let revoke = false;
  try {
    const popupOptions = {
      peerId,
      titleLangKey: 'AlertClearHistory' as const,
      descriptionLangKey,
      descriptionLangArgs,
      button: {
        langKey: 'AlertClearHistory' as const,
        isDanger: true
      }
    };
    if(checkbox) {
      revoke = await confirmationPopup({...popupOptions, checkbox});
    } else {
      await confirmationPopup({...popupOptions, checkbox: undefined});
    }
  } catch{
    return false;
  }

  try {
    await managers.appMessagesManager.flushHistory({
      peerId,
      justClear: true,
      revoke: isBroadcast || !!revoke
    });
    return true;
  } catch(error) {
    console.error('clear history error', error);
    toastNew({langPackKey: 'Error.AnError'});
    return false;
  }
}

export async function clearHistoryDaysWithConfirmation({peerId, managers, minDate, maxDate}: {
  peerId: PeerId,
  managers: AppManagers,
  minDate: number,
  maxDate: number
}) {
  const checkbox: PopupPeerCheckboxOptions | undefined = canRevokeUserHistory(peerId) ? {
    text: 'DeleteMessagesOptionAlso',
    textArgs: [await getPeerTitle({peerId, plainText: true, onlyFirstName: true})]
  } : undefined;
  const popupOptions = {
    descriptionLangKey: 'Calendar.ClearHistory.Confirm' as const,
    descriptionLangArgs: [i18n('Calendar.ClearHistory.SelectedDays', [Math.round((maxDate - minDate) / 86400)])],
    button: {langKey: 'Delete' as const, isDanger: true}
  };
  let revoke = false;
  if(checkbox) {
    revoke = await confirmationPopup({...popupOptions, checkbox});
  } else {
    await confirmationPopup({...popupOptions, checkbox: undefined});
  }

  managers.appMessagesManager.flushHistory({
    peerId,
    justClear: true,
    revoke,
    minDate,
    maxDate
  });
}
