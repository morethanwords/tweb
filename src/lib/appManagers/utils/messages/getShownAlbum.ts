import {Message} from '@layer';
import isMessageRestricted from '@appManagers/utils/messages/isMessageRestricted';

/** The parts an album shows, as in tdesktop: a withheld part is left out, a withheld first one stands for them all with its reason */
export default function getShownAlbum(messages: Message.message[]) {
  return messages.length && isMessageRestricted(messages[0]) ? messages.slice(0, 1) : messages.filter((message) => !isMessageRestricted(message));
}
