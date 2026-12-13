import type {Chat} from '@layer';
import isPeerRestricted from '@appManagers/utils/peers/isPeerRestricted';
import {appState} from '@stores/appState';
import isSensitiveContentBlocked from '@helpers/isSensitiveContentBlocked';

export const isNewsSensitiveBlocked = () => {
  return isSensitiveContentBlocked(!!appState.accountContentSettings?.value?.pFlags.sensitive_can_change, !!appState.appConfig?.need_age_video_verification);
};

export default function isNewsChannelRestricted(chat: Chat) {
  if(chat?._ === 'channelForbidden') return true;
  return isPeerRestricted(chat, !isNewsSensitiveBlocked());
}
