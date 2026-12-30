import type {MessageMedia} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyMessage} from '@appManagers/appMessagesManager';
import type {AppManagers} from '@lib/managers';
import getOwnDocumentFromMessage from '@appManagers/utils/messages/getOwnDocumentFromMessage';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';

export function getRingtoneDocument(message: MyMessage | undefined, noForwards?: boolean): MyDocument | undefined {
  // * a send on its way or failed: its file is not the server's yet
  if(message?._ !== 'message' || message.pFlags.is_outgoing || message.pFlags.noforwards || noForwards) {
    return;
  }

  if((message.media as MessageMedia.messageMediaDocument | undefined)?.ttl_seconds) {
    return;
  }

  return getOwnDocumentFromMessage(message, ['audio', 'voice']);
}

export async function saveRingtone(managers: AppManagers, docId: DocId) {
  try {
    await managers.appRingtonesManager.saveRingtone(docId);
  } catch(err) {
    toastError(err as ApiError, 'save ringtone', managers);
    return;
  }

  toastNew({langPackKey: 'Ringtones.Added'});
}
