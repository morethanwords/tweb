import SidebarSlider from '@components/slider';
import type {NavigationItem} from '@components/appNavigationController';

export function makeSidebarSlider(fields: {[key: string]: unknown} = {}, navigationType: NavigationItem['type'] = 'left') {
  const sidebarEl = document.createElement('div');
  sidebarEl.innerHTML = '<div class="sidebar-slider"></div>';
  return Object.assign(new SidebarSlider({sidebarEl, canHideFirst: true, navigationType}), fields);
}

export function makeQuietSidebarSlider(fields: Parameters<typeof makeSidebarSlider>[0] = {}) {
  return makeSidebarSlider({_selectTab: vi.fn(), pushNavigationItem: vi.fn(), ...fields});
}
