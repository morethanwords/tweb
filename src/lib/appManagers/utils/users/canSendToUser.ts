import {User} from '@layer';
import {REPLIES_PEER_ID, VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';

export default function canSendToUser(user: User.user) {
  return !!(user && !user.pFlags.deleted && ![REPLIES_PEER_ID, VERIFICATION_CODES_BOT_ID].includes(user.id.toPeerId()));
}
