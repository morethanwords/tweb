import {horizontalMenu} from '@components/horizontalMenu';
import TransitionSlider from '@components/transition';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import SliderSuperTab, {SliderSuperTabConstructable, SliderSuperTabEventable} from '@components/sliderTab';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import safeAssign from '@helpers/object/safeAssign';
import {ReadingManagers} from '@lib/managers';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {MaybePromise} from '@types';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

const TRANSITION_TIME = 250;
const TAB_DESTROY_DELAY = TRANSITION_TIME + 30;

const tabsBeingDestroyed: Set<Promise<void>> = new Set();

export function trackTabsDestruction(promise: Promise<void>) {
  const settled = () => tabsBeingDestroyed.delete(promise);
  tabsBeingDestroyed.add(promise);
  promise.then(settled, settled);
}

export async function whenTabsDestroyed() {
  while(tabsBeingDestroyed.size) {
    await Promise.all(tabsBeingDestroyed);
  }
}

export {SliderSuperTab};

export type SidebarSliderOptions = {
  sidebarEl: SidebarSlider['sidebarEl'],
  tabs?: SidebarSlider['tabs'],
  canHideFirst?: SidebarSlider['canHideFirst'],
  navigationType: SidebarSlider['navigationType']
}

export default class SidebarSlider {
  protected _selectTab: ReturnType<typeof horizontalMenu>;
  protected historyTabIds: (number | SliderSuperTab)[] = [];
  protected tabsContainer: HTMLElement;
  // A reused tab can own several Back entries. Keep them outside the logged context so removing the tab drops its own entries.
  private navigationItemsByTab = new WeakMap<SliderSuperTab, NavigationItem[]>();
  // Use a slider-specific context because a popup above the column can push navigation items of the same type.
  private readonly navigationContext = Symbol('slider');
  public sidebarEl: HTMLElement;
  protected tabs: Map<any, SliderSuperTab>;
  private canHideFirst = false;
  private navigationType: NavigationItem['type'];
  protected managers: ReadingManagers;
  protected middlewareHelper: MiddlewareHelper;
  public onOpenTab: () => MaybePromise<void>;
  public onTabsCountChange?: () => void;

  constructor(options: SidebarSliderOptions) {
    safeAssign(this, options);

    this.tabs ??= new Map();

    this.tabsContainer = this.sidebarEl.querySelector<HTMLElement>('.sidebar-slider')!;
    this._selectTab = TransitionSlider({
      content: this.tabsContainer,
      type: 'navigation',
      transitionTime: TRANSITION_TIME
    });
    if(!this.canHideFirst) {
      this._selectTab(0);
    }

    this.middlewareHelper = getMiddleware();
  }

  public getMiddleware() {
    return this.middlewareHelper.get();
  }

  public onCloseBtnClick = () => {
    const item = appNavigationController.findItemByType(this.navigationType);
    if(item) {
      appNavigationController.back(this.navigationType);
      this.onTabsCountChange?.();
    } else if(this.historyTabIds.length) {
      this.closeTab(this.historyTabIds[this.historyTabIds.length - 1]);
    }
  };

  public closeTab = (id?: number | SliderSuperTab, animate?: boolean, isNavigation?: boolean) => {
    if(id !== undefined && this.historyTabIds[this.historyTabIds.length - 1] !== id) {
      this.removeTabFromHistory(id);
      return false;
    }

    const closingId = this.historyTabIds.pop();
    this.onCloseTab(closingId, animate, isNavigation);

    const tab = this.historyTabIds[this.historyTabIds.length - 1];
    this._selectTab(tab !== undefined ? (tab instanceof SliderSuperTab ? tab.container : tab) : (this.canHideFirst ? -1 : 0), animate);
    return true;
  };

  protected pushNavigationItem(tab?: SliderSuperTab) {
    const navigationItem: NavigationItem = {
      type: this.navigationType,
      context: this.navigationContext,
      onPop: (canAnimate) => {
        if(tab?.isConfirmationNeededOnClose) {
          const result = tab.isConfirmationNeededOnClose();
          if(result) {
            Promise.resolve(result).then(() => {
              appNavigationController.removeItem(navigationItem);
              this.onTabsCountChange?.();

              this.closeTab(undefined, undefined, true);
            }, () => {});

            return false;
          }
        }

        this.closeTab(undefined, canAnimate, true);
        this.onTabsCountChange?.();
        return true;
      }
    };

    if(tab) {
      const items = (this.navigationItemsByTab.get(tab) ?? []).filter((item) => !item.removed);
      items.push(navigationItem);
      this.navigationItemsByTab.set(tab, items);
    }
    appNavigationController.pushItem(navigationItem);
    this.onTabsCountChange?.();
  }

  public async selectTab(id: number | SliderSuperTab) {
    if(this.historyTabIds[this.historyTabIds.length - 1] === id) {
      return false;
    }

    const tab = this.getTabById(id);
    this.onOpenTab && await this.onOpenTab();

    if(tab) {
      // @ts-ignore
      tab.onOpen?.();

      setTimeout(() => {
        // @ts-ignore
        this.historyTabIds.includes(id) && tab.onOpenAfterTimeout?.();
        tab.shown.resolve();
      }, TRANSITION_TIME);
    }

    this.pushNavigationItem(tab);

    this.historyTabIds.push(id);
    this._selectTab(id instanceof SliderSuperTab ? id.container : id);
    return true;
  }

  public closeTabIfOpen(tab: SliderSuperTab) {
    if(this.historyTabIds.includes(tab)) {
      tab.close();
    }
  }

  private getTabById(id: number | SliderSuperTab | undefined): SliderSuperTab | undefined {
    return id instanceof SliderSuperTab ? id : (id !== undefined ? this.tabs.get(id) : undefined);
  }

  /**
   * Takes the tab's own entry out of the navigation (its latest one still there), not the last one of the column's
   * type: a popup over the column may have put one of its own above it (the next page of Send Gift, of the email
   * setup). Whether there was one left; undefined for a tab that pushed none
   */
  private removeOwnNavigationItem(tab: SliderSuperTab | undefined) {
    const items = tab && this.navigationItemsByTab.get(tab);
    if(!items) {
      return;
    }

    let item: NavigationItem | undefined;
    while((item = items.pop())) {
      if(!item.removed) {
        appNavigationController.removeItem(item);
        return true;
      }
    }

    return false;
  }

  public removeTabFromHistory(id: number | SliderSuperTab) {
    indexOfAndSplice(this.historyTabIds, id);
    this.onCloseTab(id, undefined);
  }

  public closeAllTabs() {
    const hasTabs = this.hasTabsInNavigation();
    for(let i = this.historyTabIds.length - 1; i >= 0; --i) {
      const tabId = this.historyTabIds[i];
      this.getTabById(tabId)?.close();
    }
    return hasTabs;
  }

  private async closeTabsNaturallyUntil(
    target?: SliderSuperTab
  ): Promise<boolean> {
    const hasTarget = () => !target || this.historyTabIds.includes(target);
    while(
      this.historyTabIds.length &&
      hasTarget() &&
      this.historyTabIds[this.historyTabIds.length - 1] !== target
    ) {
      const tabId = this.historyTabIds[this.historyTabIds.length - 1];
      const tab = this.getTabById(tabId);

      const confirmation = tab?.isConfirmationNeededOnClose?.();
      if(confirmation) {
        const confirmed = await Promise.resolve(confirmation).then(() => true, () => false);
        if(!confirmed || !hasTarget()) {
          return false;
        }

        if(this.historyTabIds[this.historyTabIds.length - 1] !== tabId) {
          continue;
        }
      }

      this.closeTab(tabId, undefined, false);
    }

    return hasTarget();
  }

  public closeAllTabsNaturally(): Promise<boolean> {
    return this.closeTabsNaturallyUntil();
  }

  public closeTabsUntilTab(target: SliderSuperTab): Promise<boolean> {
    if(!target) {
      return Promise.resolve(false);
    }

    return this.closeTabsNaturallyUntil(target);
  }

  public sliceTabsUntilTab(tabConstructor: SliderSuperTabConstructable, preserveTab: SliderSuperTab) {
    // closed meanwhile: slicing would take the tab shown now too. One yet to open (it slices while rendering) has no entries
    if(this.navigationItemsByTab.has(preserveTab) && !this.historyTabIds.includes(preserveTab)) {
      return;
    }

    for(let i = this.historyTabIds.length - 1; i >= 0; --i) {
      const tab = this.historyTabIds[i];
      if(tab === preserveTab) continue;
      else if(tab instanceof tabConstructor) {
        break;
      }

      this.removeTabFromHistory(tab);
    }
  }

  public getTab<T extends SliderSuperTab>(tabConstructor: SliderSuperTabConstructable<T>) {
    return this.historyTabIds.find((t) => t instanceof tabConstructor) as T;
  }

  public getHistory() {
    return this.historyTabIds;
  }

  public isTabExists(tabConstructor: SliderSuperTabConstructable) {
    return !!this.getTab(tabConstructor);
  }

  protected onCloseTab(id: number | SliderSuperTab | undefined, animate?: boolean, isNavigation?: boolean) {
    const tab = this.getTabById(id);
    if(!isNavigation) {
      if(this.removeOwnNavigationItem(tab) === undefined) {
        appNavigationController.removeByType(this.navigationType, true);
      }

      this.onTabsCountChange?.();
    }

    if(tab) {
      tab.resetShown();

      try {
        // @ts-ignore
        tab.onClose?.();
      } catch(err) {
        console.error('tab onClose error', tab);
      }

      // @ts-ignore
      if(tab.onCloseAfterTimeout) {
        trackTabsDestruction(new Promise<void>((resolve) => {
          setTimeout(() => {
            let saved: Promise<void> | undefined;
            if(tab instanceof SliderSuperTabEventable) {
              tab.eventListener.addEventListener('destroyAfter', (promise: Promise<void>) => saved = promise, {once: true});
            }

            try {
              // @ts-ignore
              tab.onCloseAfterTimeout();
            } finally {
              resolve(saved);
            }
          }, TAB_DESTROY_DELAY);
        }));
      }
    }
  }

  public addTab(tab: SliderSuperTab) {
    if(!tab.container.parentElement) {
      this.tabsContainer.append(tab.container);

      if(tab.closeBtn) {
        tab.closeBtn.addEventListener('click', this.onCloseBtnClick);
      }
    }
  }

  public deleteTab(tab: SliderSuperTab) {
    this.tabs.delete(tab);
  }

  public createTab<T extends SliderSuperTab>(
    ctor: SliderSuperTabConstructable<T>,
    destroyable = true,
    doNotAppend?: boolean
  ) {
    if(
      (ctor as any).noSame &&
      this.historyTabIds[this.historyTabIds.length - 1] instanceof ctor
    ) {
      return this.historyTabIds[this.historyTabIds.length - 1] as T;
    }

    const tab = new ctor(doNotAppend ? undefined : this, destroyable);
    tab.managers = bindManagersToSession(this.managers);
    return tab;
  }

  public reveal() {}

  public hasTabsInNavigation() {
    return !!appNavigationController.findItemByContext(this.navigationContext);
  }
}
