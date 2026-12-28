import type {ChatRights} from '@appManagers/appChatsManager';
import {POSTING_NOT_ALLOWED_MAP} from '@components/chat/postingNotAllowedMap';
import confirmationPopup, {type PopupConfirmationOptions} from '@components/confirmationPopup';
import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {wrapSlowModeLeftDuration} from '@components/wrappers/wrapDuration';
import type {LangPackKey} from '@lib/langPack';
import type {BroadcastEvents} from '@lib/rootScope';
import {getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

let isPopupShown = false;

/** An album or a batch of forwards is refused message by message: one popup says it for all of them */
async function showPopupOnce(options: PopupConfirmationOptions) {
  if(isPopupShown) return false;
  isPopupShown = true;
  try {
    await confirmationPopup(options);
    return true;
  } catch{
    return false;
  } finally {
    isPopupShown = false;
  }
}

/** The account is limited for spam: @spambot tells why and for how long */
export async function showSpamLimit(descriptionLangKey: LangPackKey) {
  const learnMore = await showPopupOnce({
    titleLangKey: 'AppName',
    descriptionLangKey,
    button: {langKey: 'LearnMore'},
    cancelButton: {langKey: 'OK'}
  });

  if(learnMore) {
    hotReloadGuard.appImManager.openUsername({userName: 'spambot'});
  }
}

/** Says why the server refused a message; false for a reason other clients say nothing about: it is left to the message's error mark */
export default async function showSendError({peerId, error}: Pick<BroadcastEvents['message_error'], 'peerId' | 'error'>) {
  // * the account being left goes on failing its sends while the next one is opened
  const session = getAccountSession();
  if(isSessionLeaving(session)) return true;

  // * what failed on this side may come with no type
  const type: string = error?.type ?? '';
  if(type.includes('SLOWMODE_WAIT')) {
    const time = +(type.split('_').pop() ?? '');
    showPopupOnce({
      titleLangKey: 'Slowmode',
      peerId,
      descriptionLangKey: 'SlowModeHint',
      descriptionLangArgs: [wrapSlowModeLeftDuration(time)],
      button: {
        langKey: 'OK',
        isCancel: true
      }
    });
    return true;
  }

  const kind = type.match(/^CHAT_SEND_(\w+)_FORBIDDEN$/)?.[1].toLowerCase();
  if(kind) {
    const langPackKey = POSTING_NOT_ALLOWED_MAP[(kind === 'poll' ? 'send_polls' : `send_${kind}`) as ChatRights];
    if(!langPackKey) return false;
    toastNew({langPackKey});
    return true;
  }

  switch(type) {
    case 'PEER_FLOOD':
      showSpamLimit('SendError.MutualContactsOnly');
      return true;
    case 'USER_BANNED_IN_CHANNEL':
      showSpamLimit('SendError.PublicGroups');
      return true;
    case 'SCHEDULE_TOO_MUCH':
      toastNew({langPackKey: 'SendError.ScheduledLimit'});
      return true;
    case 'VOICE_MESSAGES_FORBIDDEN': {
      const title = await wrapPeerTitle({peerId});
      if(isSessionLeaving(session)) return true;
      toastNew({langPackKey: 'Chat.SendVoice.PrivacyError', langPackArguments: [title]});
      return true;
    }
  }

  return false;
}
