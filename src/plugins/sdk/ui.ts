/*
 * Plugin SDK — UI helpers that reproduce core behaviour plugins can't opt
 * into without editing core lists.
 */

import type SliderSuperTab from '@components/sliderTab';
import type {SliderSuperTabConstructable} from '@components/sliderTab';
import mediaSizes from '@helpers/mediaSizes';
import rootScope from '@lib/rootScope';
import {APP_TABS} from '@lib/appColumns';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

/**
 * Open a settings-style tab in the left sidebar from anywhere (a popup, the
 * chat input). Mirrors `AppSidebarLeft.createTab`: with the sidebar collapsed
 * on a wide screen, core opens Settings in a floating popup slider; plugin
 * tabs can't join core's list of such tabs, so this does the same check.
 */
export async function openSettingsTab<T extends SliderSuperTab>(
  ctor: SliderSuperTabConstructable<T>,
  ...args: Parameters<T['init']>
) {
  // read before any await: afterwards they may belong to another account
  const managers = bindManagersToSession(rootScope.managers);
  const [{default: appSidebarLeft}, {default: appImManager}] = await Promise.all([
    import('@components/sidebarLeft'),
    import('@lib/appImManager')
  ]);

  if(appSidebarLeft.isCollapsed() && !mediaSizes.isLessThanFloatingLeftSidebar) {
    const {default: showSliderPopup} = await import('@components/sliderPopup');
    showSliderPopup({managers, navigationType: 'settings-popup'}).slider.createTab(ctor).open(...args);
    return;
  }

  // on handheld the chat list column has to be visible first
  appImManager.selectTab(APP_TABS.CHATLIST);
  appSidebarLeft.closeTabsBefore(() => {
    appSidebarLeft.createTab(ctor).open(...args);
  });
}
