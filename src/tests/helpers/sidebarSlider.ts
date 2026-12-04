import SidebarSlider from '@components/slider';
import type {NavigationItem} from '@components/appNavigationController';

/**
 * A slider over a container of its own, with nothing open, its first tab hidden: `fields` adds to it or replaces its
 * methods (what they draw, what they do to the navigation), `navigationType` keeps its entries apart from the app's
 */
export function makeSidebarSlider(fields: {[key: string]: unknown} = {}, navigationType: NavigationItem['type'] = 'left') {
  const sidebarEl = document.createElement('div');
  sidebarEl.innerHTML = '<div class="sidebar-slider"></div>';
  return Object.assign(new SidebarSlider({sidebarEl, canHideFirst: true, navigationType}), fields);
}

/** The same, which neither draws a tab it selects nor puts an entry of it into the navigation */
export function makeQuietSidebarSlider(fields: Parameters<typeof makeSidebarSlider>[0] = {}) {
  return makeSidebarSlider({_selectTab: vi.fn(), pushNavigationItem: vi.fn(), ...fields});
}
