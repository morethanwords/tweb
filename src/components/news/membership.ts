import type {Chat} from '@layer';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import isChannelInNews from '@appManagers/utils/chats/isChannelInNews';

export {isChannelInNews};

/** A broadcast channel the controls of News stand for: joined, in News, or one that can be joined, a public one. */
export function isNewsChannel(channel: Chat) {
  return channel?._ === 'channel' &&
    !!channel.pFlags.broadcast &&
    !channel.pFlags.gigagroup &&
    (!channel.pFlags.left || isChannelInNews(channel) || getPeerActiveUsernames(channel).length > 0);
}
