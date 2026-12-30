import {VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';
import isNonSupportBot from '@appManagers/utils/bots/isNonSupportBot';
import {User} from '@layer';

export default function canReportBot(peerId: PeerId, user: User) {
  return isNonSupportBot(user) && peerId !== VERIFICATION_CODES_BOT_ID;
}
