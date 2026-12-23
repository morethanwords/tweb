import type SidebarSlider from '@components/slider';
import type SliderSuperTab from '@components/sliderTab';
import type {LangPackKey} from '@lib/langPack';
import {highlightMenuControl, highlightSettingsEntry} from './highlight';
import {findSettingsLink} from './link';
import {openSectionTab} from './openers';
import {ROOT_SECTION_ID} from './registry';
import type {SettingsSearchItem} from './index';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// Match iOS, Android and tdesktop by opening the result directly over Settings so Back returns there in one step.
export async function openSettingsSection(
  sectionId: string,
  anchorLangKey: LangPackKey,
  settingsTab: SliderSuperTab,
  inMenu?: boolean
) {
  const slider = settingsTab.slider;
  // the settings may be closed while a section behind a request loads: opening it over a stack that is gone would be a tab out of nowhere
  const middleware = settingsTab.middlewareHelper.get();

  // closes the way the back arrow does, so a tab holding unsaved changes gets to ask; if the user says no, the navigation is off
  if(!await slider.closeTabsUntilTab(settingsTab)) {
    return;
  }

  const tab = sectionId === ROOT_SECTION_ID ?
    settingsTab :
    await openSectionTab(sectionId, slider, settingsTab, middleware);

  if(!tab || !anchorLangKey) {
    return;
  }

  if(inMenu) {
    highlightMenuControl(tab.header.querySelector('.btn-menu-toggle'), anchorLangKey);
    return;
  }

  highlightSettingsEntry(tab, anchorLangKey);
}

export const openSettingsSearchItem = (item: SettingsSearchItem, settingsTab: SliderSuperTab) => {
  return openSettingsSection(item.sectionId, item.anchorLangKey, settingsTab, item.kind === 'menu');
};

export async function openSettingsDeepLink(path: string, highlight: string, slider: SidebarSlider) {
  const link = findSettingsLink(path);
  if(!link) {
    return false;
  }

  // come back to Settings if open somewhere under the current tab: `open` would push a second copy and one back press would stay in Settings
  const opened = slider.getTab(hotReloadGuard.tabs.AppSettingsTab);
  if(opened && !await slider.closeTabsUntilTab(opened)) {
    return true;
  }

  const settingsTab = opened || slider.createTab(hotReloadGuard.tabs.AppSettingsTab);
  await settingsTab.open();
  await openSettingsSection(link.sectionId, (highlight as LangPackKey) || link.highlight, settingsTab);
  return true;
}
