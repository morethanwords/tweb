import type {ActiveAccountNumber} from '@lib/accounts/types';
import type CallInstance from '@lib/calls/callInstance';
import type {LangPackKey} from '@lib/langPack';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import wrapPeerTitle from '@components/wrappers/peerTitle';

// * the refusals tdesktop explains (`Call::handleRequestError`)
const REFUSALS: {[type: string]: LangPackKey | undefined} = {
  USER_PRIVACY_RESTRICTED: 'Call.PrivacyErrorMessage',
  PARTICIPANT_VERSION_OUTDATED: 'VoipPeerIncompatible',
  CALL_PROTOCOL_LAYER_INVALID: 'VoipPeerIncompatible'
};

export function toastCallRefusal(langPackKey: LangPackKey, userId: UserId, accountNumber?: ActiveAccountNumber) {
  wrapPeerTitle({peerId: userId.toPeerId(), accountNumber}).then((title) => {
    toastNew({langPackKey, langPackArguments: [title]});
  }).catch((err) => {
    console.error('call refusal toast failed', err);
  });
}

export default function toastCallRequestError(
  {interlocutorUserId, accountNumber}: Pick<CallInstance, 'interlocutorUserId' | 'accountNumber'>,
  err: ApiError
) {
  // * the call was taken or declined on another device, or the other side has ended it: nothing failed for the user
  if(err?.type === 'CALL_ALREADY_ACCEPTED' || err?.type === 'CALL_ALREADY_DECLINED') {
    return;
  }

  const refusal = REFUSALS[err?.type ?? ''];
  if(refusal) {
    toastCallRefusal(refusal, interlocutorUserId, accountNumber);
  } else {
    toastError(err, 'call request failed');
  }
}
