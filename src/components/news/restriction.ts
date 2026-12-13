import type {Chat} from '@layer';
import isPeerRestricted from '@appManagers/utils/peers/isPeerRestricted';
import {appState} from '@stores/appState';
import isSensitiveContentBlocked from '@helpers/isSensitiveContentBlocked';

/** Sensitive content the account cannot turn its filter off for (an age to verify): its channels' chats are closed. */
export const isNewsSensitiveBlocked = () => {
  return isSensitiveContentBlocked(!!appState.accountContentSettings?.value?.pFlags.sensitive_can_change, !!appState.appConfig?.need_age_video_verification);
};

/**
 * Whether a channel's posts are kept out of News, as its chat is kept closed (`appPeersManager.isPeerRestricted`):
 * forbidden, or restricted for what the account does not ignore — sensitive content too where the account cannot turn
 * its filter off; elsewhere that is a cover over the media (`NewsMediaBox`).
 */
export default function isNewsChannelRestricted(chat: Chat) {
  if(chat?._ === 'channelForbidden') return true;
  return isPeerRestricted(chat, !isNewsSensitiveBlocked());
}
