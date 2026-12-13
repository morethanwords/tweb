import type {Message, User} from '@layer';
import {isSensitive} from '@helpers/restrictions';
import {isMessageSensitive} from '@appManagers/utils/messages/isMessageRestricted';
import {usePeer} from '@stores/peers';

export default function isPeerSensitive(peerId: PeerId, ignored?: Parameters<typeof isSensitive>[1]) {
  return isSensitive((usePeer(peerId) as User.user)?.restriction_reason || [], ignored);
}

export function isMessageOrPeerSensitive(message: Message.message, ignored?: Parameters<typeof isSensitive>[1]) {
  return isPeerSensitive(message.peerId, ignored) || isMessageSensitive(message, ignored);
}
