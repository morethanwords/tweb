import type {Chat, User} from '@layer';

export default function getLinkedCommunityId(peer: Chat | User) {
  return peer?._ === 'channel' || peer?._ === 'user' ?
    peer.linked_community_id?.toChatId() :
    undefined;
}
