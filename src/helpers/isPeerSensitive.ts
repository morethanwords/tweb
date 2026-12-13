import type {Message, User} from '@layer';
import {isSensitive} from '@helpers/restrictions';
import {isMessageSensitive} from '@appManagers/utils/messages/isMessageRestricted';
import {usePeer} from '@stores/peers';

/** Whether a chat's media is kept covered as sensitive content: its restrictions say so, as the peers' store has them. */
export default function isPeerSensitive(peerId: PeerId, ignored?: Parameters<typeof isSensitive>[1]) {
  return isSensitive((usePeer(peerId) as User.user)?.restriction_reason || [], ignored);
}

/**
 * Whether a message's media is kept covered as sensitive content: the message's own mark, or its chat's — by what the
 * account ignores now (`ignored`, followed where it is read in a reactive scope), or as the page has it.
 */
export function isMessageOrPeerSensitive(message: Message.message, ignored?: Parameters<typeof isSensitive>[1]) {
  return isPeerSensitive(message.peerId, ignored) || isMessageSensitive(message, ignored);
}
