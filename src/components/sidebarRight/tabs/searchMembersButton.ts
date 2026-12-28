import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import type AppSharedMediaTab from '@components/sidebarRight/tabs/sharedMediaTab';
import {IS_MOBILE} from '@environment/userAgent';
import {canFocus} from '@helpers/dom/canFocus';
import type {ChatFull} from '@layer';
import {getCachedFullPeer} from '@stores/fullPeers';
import apiManagerProxy from '@lib/apiManagerProxy';
import hasRights from '@appManagers/utils/chats/hasRights';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export default function searchMembersButton(
  tab: Pick<AppSharedMediaTab, 'middlewareHelper' | 'peerId' | 'searchSuper' | 'slider'>
): ButtonMenuItemOptionsVerifiable {
  return {
    icon: 'search',
    text: 'Search.Member',
    onClick: async() => {
      const membersTab = tab.slider.createTab(hotReloadGuard.tabs.AppChatMembersTab);
      membersTab.openMiddleware = tab.middlewareHelper.get();
      // Focusing while the tab is still sliding in scrolls it.
      membersTab.shown.then(() => {
        if(IS_MOBILE || !canFocus(true)) return;
        membersTab.container.querySelector<HTMLElement>('.selector-search-input')?.focus();
      });
      await membersTab.open(tab.peerId.toChatId());
    },
    verify: async() => {
      const {peerId} = tab;
      if(!await tab.searchSuper.canViewMembers()) {
        return false;
      }

      // With the members hidden, the server gives a member the admins only. The profile keeps this up to date itself.
      const chatFull = getCachedFullPeer(peerId) as ChatFull.channelFull | undefined;
      return !chatFull?.pFlags.participants_hidden || hasRights(apiManagerProxy.getChat(peerId.toChatId()), 'just_admin');
    }
  };
}
