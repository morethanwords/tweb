import showMutePopup from '@components/popups/mute';
import type {AppManagers} from '@lib/managers';

export function showCommunityMutePopup(communityId: ChatId) {
  showMutePopup(undefined, undefined, communityId);
}

export function unmuteCommunity(communityId: ChatId, managers: AppManagers) {
  return managers.appCommunitiesManager.muteCommunity(communityId, 0);
}
