import {Chat, User} from '@layer';
import getPeerEditableUsername from '@appManagers/utils/peers/getPeerEditableUsername';

export default function isCollectibleUsername(peer: User.user | Chat.channel, username: string) {
  return !!peer?.usernames?.some((item) => item.username === username) &&
    username !== getPeerEditableUsername(peer);
}
