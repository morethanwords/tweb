import type {Message} from '@layer';
import type {LangPackKey} from '@lib/langPack';
import {toastNew} from '@components/toast';

/** A vote, a payment, a bot's button: a scheduled message's id is its queue's own, and names another message of the chat */
export default function refuseScheduledAction(
  message: Message.message,
  langPackKey: LangPackKey = 'ScheduledMessages.BotActionUnavailable'
) {
  if(!message.pFlags.is_scheduled) return false;
  toastNew({langPackKey});
  return true;
}
