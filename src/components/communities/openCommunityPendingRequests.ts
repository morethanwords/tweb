import SidebarSlider from '@components/slider';
import bringTabForward from '@components/bringTabForward';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export default function openCommunityPendingRequests(options: {
  slider: SidebarSlider,
  communityId: ChatId
}) {
  const {slider, communityId} = options;
  return bringTabForward(
    slider,
    (tab) => tab instanceof hotReloadGuard.tabs.AppCommunityPendingRequestsTab && tab.payload.communityId === communityId,
    () => {
      const tab = slider.createTab(hotReloadGuard.tabs.AppCommunityPendingRequestsTab);
      return {tab, shown: tab.open({communityId})};
    }
  ).shown;
}
