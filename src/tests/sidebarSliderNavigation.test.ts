// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import deferred from '@/tests/helpers/deferred';
import {makeQuietSidebarSlider, makeSidebarSlider} from '@/tests/helpers/sidebarSlider';
import pause from '@helpers/schedulers/pause';
import appNavigationController from '@components/appNavigationController';

type TestTab = {
  id: string,
  isConfirmationNeededOnClose?: () => Promise<void>
};

const tabsOf = <T>(history: T[]) => new Map(history.map((tab) => [tab, tab]));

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
  const slider = makeQuietSidebarSlider({
    closeTab,
    historyTabIds,
    onCloseTab,
    tabs: tabsOf(historyTabIds)
  });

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
    await expect(slider.closeTabsUntilTab(undefined as any))
    .resolves.toBe(false);

    expect(history).toEqual([tab]);
    expect(onCloseTab).not.toHaveBeenCalled();
  });

  it('stops closing tabs if the target disappears during an async close confirmation', async() => {
    const confirmation = deferred<void>();
    const base: TestTab = {id: 'base'};
    const target: TestTab = {id: 'target'};
    const top: TestTab = {
      id: 'top',
      isConfirmationNeededOnClose: () => confirmation.promise
    };
    const history = [base, target, top];
    const {onCloseTab, slider} = createSlider(history);

    const closing = slider.closeTabsUntilTab(target as any);
    history.splice(history.indexOf(target), 1);
    confirmation.resolve();

    await expect(closing).resolves.toBe(false);
    expect(onCloseTab).not.toHaveBeenCalled();
    expect(history).toEqual([base, top]);
  });
});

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

  function openTab(slider: any, tab: any) {
    slider.historyTabIds.push(tab);
    slider.pushNavigationItem(tab);
  }

  function createRealSlider(history: any[]) {
    const slider: any = makeSidebarSlider({tabs: tabsOf(history)}, type);
    history.forEach((tab) => openTab(slider, tab));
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

  it('a tab closed by the app takes its own entry, not one a popup over the column has put above it', () => {
    const first = makeTab();
    const top = makeTab();
    const slider = createRealSlider([first, top]);
    slider.onTabsCountChange = vi.fn();
    const popupPage = {type, onPop: () => false};
    appNavigationController.pushItem(popupPage);

    slider.closeTab(top);
    expect(slider.historyTabIds).toEqual([first]);
    expect(navigations()).toHaveLength(2);
    expect(navigations()).toContain(popupPage);

    slider.closeTab(first);
    expect(navigations()).toEqual([popupPage]);
    expect(slider.hasTabsInNavigation()).toBe(false);
    expect(slider.onTabsCountChange).toHaveBeenCalled();
  });

  it('a tab open twice (Settings opened again over its own page) takes an entry each time it is closed', () => {
    const settings = makeTab();
    const page = makeTab();
    const slider = createRealSlider([settings, page, settings]);

    slider.closeTab();
    slider.closeTab();
    slider.closeTab();
    expect(slider.historyTabIds).toEqual([]);
    expect(navigations()).toHaveLength(0);
  });

  it('a tab opened again and again, and taken by Back each time, keeps no entry of the times before', () => {
    const profile = makeTab();
    const slider = createRealSlider([]);
    for(let i = 0; i < 3; ++i) {
      openTab(slider, profile);
      slider.onCloseBtnClick();
      expect(slider.historyTabIds).toEqual([]);
    }

    openTab(slider, profile);
    expect(slider.navigationItemsByTab.get(profile)).toEqual(navigations());
  });

  describe('slicing down to Settings', () => {
    class SettingsTab {
      public resetShown = vi.fn();
    }

    it('leaves the tabs as they are when the tab it was asked for has been closed meanwhile', () => {
      const settings = new SettingsTab();
      const privacy = makeTab();
      const twoStep = makeTab();
      const slider = createRealSlider([settings, privacy, twoStep]);
      slider.closeTab(twoStep);

      slider.sliceTabsUntilTab(SettingsTab, twoStep);
      expect(slider.historyTabIds).toEqual([settings, privacy]);
      expect(navigations()).toHaveLength(2);
    });

    it('takes the tabs between them, for a tab open and for one about to open', () => {
      const settings = new SettingsTab();
      const privacy = makeTab();
      const twoStep = makeTab();
      const passwordSet = makeTab();
      const slider = createRealSlider([settings, privacy, twoStep]);

      slider.sliceTabsUntilTab(SettingsTab, twoStep);
      expect(slider.historyTabIds).toEqual([settings, twoStep]);

      slider.sliceTabsUntilTab(SettingsTab, passwordSet);
      expect(slider.historyTabIds).toEqual([settings]);
    });
  });
});
