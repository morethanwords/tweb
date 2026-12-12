import type {Chat, User} from '@layer';

/** Half the call sites ask this inverted ("skip unless folded"), so the three conditions stay in one place */
export default function isCollapsedCommunity(peer: Chat | User): peer is Chat.community {
  return peer?._ === 'community' &&
    !peer.pFlags.left &&
    !!peer.pFlags.collapsed_in_dialogs;
}
