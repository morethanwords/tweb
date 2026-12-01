import {afterEach, describe, expect, it, vi} from 'vitest';
import SidebarSlider from '@components/slider';
import pause from '@helpers/schedulers/pause';
import appNavigationController from '@components/appNavigationController';

type TestTab = {
  id: string,
  isConfirmationNeededOnClose?: () => Promise<void>
};

function createSlider(historyTabIds: TestTab[]) {
  const onCloseTab = vi.fn();
  const closeTab = vi.fn((
    id: TestTab,
    animate?: boolean,
    isNavigation?: boolean
  ) => {
    if(historyTabIds[historyTabIds.length - 1] !== id) {
      return false;
    }

    historyTabIds.pop();
    onCloseTab(id, animate, isNavigation);
    return true;
  });
  const slider = Object.assign(Object.create(SidebarSlider.prototype), {
    _selectTab: vi.fn(),
    canHideFirst: true,
    closeTab,
    historyTabIds,
    onCloseTab,
    tabs: new Map(historyTabIds.map((tab) => [tab, tab]))
  }) as SidebarSlider;

  return {onCloseTab, slider};
}

describe('SidebarSlider closeTabsUntilTab', () => {
  it('closes only the tabs above the target', async() => {
    const target = {id: 'community'};
    const edit = {id: 'edit'};
    const members = {id: 'members'};
    const history = [target, edit, members];
    const {onCloseTab, slider} = createSlider(history);

    await expect(slider.closeTabsUntilTab(target as any)).resolves.toBe(true);

    expect(history).toEqual([target]);
    expect(onCloseTab.mock.calls.map(([tab]) => tab)).toEqual([members, edit]);
  });

  it('stops at a rejected confirmation and keeps that tab open', async() => {
    const target = {id: 'community'};
    const guarded = {
      id: 'edit',
      isConfirmationNeededOnClose: vi.fn(
        () => Promise.reject(new Error('cancelled'))
      )
    };
    const members = {id: 'members'};
    const history = [target, guarded, members];
    const {onCloseTab, slider} = createSlider(history);

    await expect(slider.closeTabsUntilTab(target as any)).resolves.toBe(false);

    expect(history).toEqual([target, guarded]);
    expect(onCloseTab).toHaveBeenCalledOnce();
    expect(onCloseTab).toHaveBeenCalledWith(members, undefined, false);
    expect(guarded.isConfirmationNeededOnClose).toHaveBeenCalledOnce();
  });

  it('does not alter history when the target is absent', async() => {
    const tab = {id: 'edit'};
    const history = [tab];
    const {onCloseTab, slider} = createSlider(history);

    await expect(slider.closeTabsUntilTab({id: 'missing'} as any))
    .resolves.toBe(false);

    expect(history).toEqual([tab]);
    expect(onCloseTab).not.toHaveBeenCalled();
  });
});

// * a screen closed once what it waited for is done (a folder deleted, its changes saved) may be closed by then: the
// * user went back while the request was on its way. Closing it again took the place of another screen
describe('SidebarSlider closeTabIfOpen', () => {
  it('closes a tab that is open', () => {
    const tab = {id: 'edit', close: vi.fn()};
    createSlider([{id: 'list'}, tab]).slider.closeTabIfOpen(tab as any);
    expect(tab.close).toHaveBeenCalledOnce();
  });

  it('leaves a tab closed already as it is', () => {
    const tab = {id: 'edit', close: vi.fn()};
    createSlider([{id: 'list'}, {id: 'other'}]).slider.closeTabIfOpen(tab as any);
    expect(tab.close).not.toHaveBeenCalled();
  });
});

describe('SidebarSlider back history', () => {
  const type = 'tabs-test' as any;
  const makeTab = (confirm?: () => Promise<void>) => ({
    isConfirmationNeededOnClose: confirm,
    resetShown: vi.fn()
  });
  const navigations = () => (appNavigationController as any).navigations.filter((item: any) => item.type === type);

  afterEach(() => {
    navigations().forEach((item: any) => appNavigationController.removeItem(item));
  });

  function createRealSlider(history: any[]) {
    const sidebarEl = document.createElement('div');
    sidebarEl.innerHTML = '<div class="sidebar-slider"></div>';
    const slider: any = new SidebarSlider({
      sidebarEl,
      canHideFirst: true,
      navigationType: type,
      tabs: new Map(history.map((tab) => [tab, tab])) as any
    });
    slider.historyTabIds.push(...history);
    history.forEach((tab) => slider.pushNavigationItem(tab));
    return slider;
  }

  it('keeps the back arrow with the tabs left after one in the middle is removed', () => {
    const first = makeTab();
    const removed = makeTab(vi.fn(() => Promise.resolve()));
    const last = makeTab();
    const slider = createRealSlider([first, removed, last]);

    slider.removeTabFromHistory(removed);
    expect(slider.historyTabIds).toEqual([first, last]);
    expect(navigations()).toHaveLength(2);

    // the back arrow closes the last tab, then the first, and asks nobody for the removed one
    slider.onCloseBtnClick();
    expect(slider.historyTabIds).toEqual([first]);
    slider.onCloseBtnClick();
    expect(slider.historyTabIds).toEqual([]);
    expect(removed.isConfirmationNeededOnClose).not.toHaveBeenCalled();
    expect(navigations()).toHaveLength(0);
  });

  it('asks the tab that is on top, and keeps it with its entry when the answer is no', async() => {
    const first = makeTab();
    const removed = makeTab();
    const guarded = makeTab(vi.fn(() => Promise.reject(new Error('cancelled'))));
    const slider = createRealSlider([first, removed, guarded]);

    slider.removeTabFromHistory(removed);
    slider.onCloseBtnClick();
    await pause(0);

    expect(guarded.isConfirmationNeededOnClose).toHaveBeenCalledOnce();
    expect(slider.historyTabIds).toEqual([first, guarded]);
    expect(navigations()).toHaveLength(2);
  });
});
