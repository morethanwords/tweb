import type {Chat, User} from '@layer';

export const PEER_STORIES_POLL_INTERVAL = 60 * 60e3;

/** A `min` peer is left out: one peer that cannot be addressed fails the whole request */
export default function canPollPeerStories(peer: User | Chat) {
  if(peer?._ === 'user') {
    const {pFlags, status} = peer;
    return !pFlags.self &&
      !pFlags.contact &&
      !pFlags.bot &&
      !pFlags.support &&
      !pFlags.deleted &&
      !pFlags.min &&
      !!status &&
      status._ !== 'userStatusEmpty';
  }

  return peer?._ === 'channel' &&
    !!peer.pFlags.left &&
    !peer.pFlags.min &&
    !peer.pFlags.monoforum;
}
