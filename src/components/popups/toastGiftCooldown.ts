import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import formatDuration from '@helpers/formatDuration';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

export default function toastGiftCooldown(langPackKey: 'StarGiftResaleCooldown' | 'StarGiftTransferCooldown', seconds: number) {
  toastNew({
    langPackKey,
    langPackArguments: [wrapFormattedDuration(formatDuration(seconds, 2))]
  });
}

/** A sale or a transfer the server refused: when it is only too early, it says when it can be done */
export function toastGiftRefusal(err: ApiError, label: string, managers: object) {
  const tooEarly = err?.type?.match(/^STARGIFT_(RESELL|TRANSFER)_TOO_EARLY_(\d+)$/);
  if(!tooEarly) toastError(err, label, managers);
  else if(!isSessionLeaving(getManagersSession(managers))) {
    toastGiftCooldown(tooEarly[1] === 'RESELL' ? 'StarGiftResaleCooldown' : 'StarGiftTransferCooldown', +tooEarly[2]);
  }
}
