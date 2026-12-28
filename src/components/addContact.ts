import type SidebarSlider from '@components/slider';
import openTabOf from '@components/openTabOf';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export default function addContact(peerId: PeerId, slider: SidebarSlider) {
  openTabOf(slider, hotReloadGuard.tabs.AppEditContactTab, peerId);
  slider.reveal();
}
