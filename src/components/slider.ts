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
// * a closed tab is destroyed this long after its close - its destroy handlers (saving what it edited) run then
const TAB_DESTROY_DELAY = TRANSITION_TIME + 30;

// * the tabs of every slider on their way out, each settling once it is destroyed and what its destroy
// * handlers do has settled - and what is about to close more of them (a settings popup closing its slider)
const tabsBeingDestroyed: Set<Promise<void>> = new Set();

export function trackTabsDestruction(promise: Promise<void>) {
  const settled = () => tabsBeingDestroyed.delete(promise);
  tabsBeingDestroyed.add(promise);
  promise.then(settled, settled);
}

/**
 * Settles once no tab of any slider is on its way out any more - including tabs whose destruction starts
 * while it waits.
 */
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
  protected historyTabIds: (number | SliderSuperTab)[] = []; // * key is any, since right sidebar is ugly nowz
  protected tabsContainer: HTMLElement;
  // * the back-arrow entries each tab pushed, so removing a tab from the middle drops its own
  // * (not a `context` of the entry: the entries are logged, and a tab holds what must not be): one for each time it is
  // * open - a tab opened again over its own page (Settings reused) has two
  private navigationItemsByTab = new WeakMap<SliderSuperTab, NavigationItem[]>();
  // * what the slider's own entries carry as their `context`: a popup over the column pushes entries of the column's type
  // * of its own. A token of nothing, for the entries are logged
  private readonly navigationContext = Symbol('slider');
  public sidebarEl: HTMLElement;
  protected tabs: Map<any, SliderSuperTab>; // * key is any, since right sidebar is ugly now
  private canHideFirst = false;
  private navigationType: NavigationItem['type'];
  protected managers: ReadingManagers;
  protected middlewareHelper: MiddlewareHelper;
  public onOpenTab: () => MaybePromise<void>;
  public onTabsCountChange?: () => void;

  constructor(options: SidebarSliderOptions) {
    safeAssign(this, options);

    this.tabs ??= new Map();

    this.tabsContainer = this.sidebarEl.querySelector('.sidebar-slider');
    this._selectTab = TransitionSlider({
      content: this.tabsContainer,
      type: 'navigation',
      transitionTime: TRANSITION_TIME
    });
    if(!this.canHideFirst) {
      this._selectTab(0);
    }

    this.middlewareHelper = getMiddleware();

    // Array.from(this.sidebarEl.querySelectorAll('.sidebar-close-button') as any as HTMLElement[]).forEach((el) => {
    //   attachClickEvent(el, this.onCloseBtnClick);
    // });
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
    // this.closeTab();
  };

  public closeTab = (id?: number | SliderSuperTab, animate?: boolean, isNavigation?: boolean) => {
    if(id !== undefined && this.historyTabIds[this.historyTabIds.length - 1] !== id) {
      this.removeTabFromHistory(id);
      return false;
    }

    // console.log('sidebar-close-button click:', this.historyTabIDs);
    const closingId = this.historyTabIds.pop(); // pop current
    this.onCloseTab(closingId, animate, isNavigation);

    const tab = this.historyTabIds[this.historyTabIds.length - 1];
    this._selectTab(tab !== undefined ? (tab instanceof SliderSuperTab ? tab.container : tab) : (this.canHideFirst ? -1 : 0), animate);
    return true;
  };

  protected pushNavigationItem(tab: SliderSuperTab) {
    const navigationItem: NavigationItem = {
      type: this.navigationType,
      context: this.navigationContext,
      onPop: (canAnimate) => {
        if(tab.isConfirmationNeededOnClose) {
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
      // * the ones the navigation let go of since (Back took them) are not the tab's to remove any more
      const items = (this.navigationItemsByTab.get(tab) ?? []).filter((item) => !item.removed);
      items.push(navigationItem);
      this.navigationItemsByTab.set(tab, items);
    }
    // if(!this.canHideFirst || this.historyTabIds.length) {
    appNavigationController.pushItem(navigationItem);
    this.onTabsCountChange?.();
    // }
  }

  public async selectTab(id: number | SliderSuperTab) {
    /* if(id instanceof SliderSuperTab) {
      id = id.id;
    } */

    if(this.historyTabIds[this.historyTabIds.length - 1] === id) {
      return false;
    }

    const tab = this.getTabById(id);
    this.onOpenTab && await this.onOpenTab();

    if(tab) {
      // @ts-ignore
      tab.onOpen?.();

      setTimeout(() => {
        // * left before the transition ended: what finishes the opening would act on a tab that is gone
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

  /**
   * Closes a tab once what it waited for is done, unless it is closed by then (left while the request was on its way):
   * closing a closed tab again would take another tab's place in the navigation and run its cleanup twice
   */
  public closeTabIfOpen(tab: SliderSuperTab) {
    if(this.historyTabIds.includes(tab)) {
      tab.close();
    }
  }

  /** The tab of an id of the history, or the tab itself */
  private getTabById(id: number | SliderSuperTab): SliderSuperTab {
    return id instanceof SliderSuperTab ? id : this.tabs.get(id);
  }

  /**
   * Takes the tab's own entry out of the navigation (its latest one still there), not the last one of the column's
   * type: a popup over the column may have put one of its own above it (the next page of Send Gift, of the email
   * setup). Whether there was one left; undefined for a tab that pushed none
   */
  private removeOwnNavigationItem(tab: SliderSuperTab) {
    const items = tab && this.navigationItemsByTab.get(tab);
    if(!items) {
      return;
    }

    // * the ones Back took already are passed over, and forgotten
    let item: NavigationItem;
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
    // * closed by the app, not by Back: its own entry leaves the navigation with it
    this.onCloseTab(id, undefined);
  }

  public closeAllTabs() {
    const hasTabs = this.hasTabsInNavigation();
    for(let i = this.historyTabIds.length - 1; i >= 0; --i) {
      const tabId = this.historyTabIds[i];
      this.getTabById(tabId).close();
    }
    return hasTabs;
  }

  private async closeTabsNaturallyUntil(
    target?: SliderSuperTab
  ): Promise<boolean> {
    while(
      this.historyTabIds.length &&
      this.historyTabIds[this.historyTabIds.length - 1] !== target
    ) {
      const tabId = this.historyTabIds[this.historyTabIds.length - 1];
      const tab = this.getTabById(tabId);

      const confirmation = tab?.isConfirmationNeededOnClose?.();
      if(confirmation) {
        const confirmed = await Promise.resolve(confirmation).then(() => true, () => false);
        if(!confirmed) {
          return false;
        }

        // The stack may have shifted while the popup was open; re-evaluate.
        if(this.historyTabIds[this.historyTabIds.length - 1] !== tabId) {
          continue;
        }
      }

      this.closeTab(tabId, undefined, false);
    }

    return !target || this.historyTabIds.includes(target);
  }

  // Close the open tabs from the top of the stack down, the same way the back
  // arrow does — each tab that needs confirmation (isConfirmationNeededOnClose)
  // gets to show its popup. If the user declines (the confirmation rejects),
  // stop and return false; the declined tab and everything beneath it stay open.
  // Unlike closeAllTabs, which force-closes every tab and ignores confirmation.
  public closeAllTabsNaturally(): Promise<boolean> {
    return this.closeTabsNaturallyUntil();
  }

  public closeTabsUntilTab(target: SliderSuperTab): Promise<boolean> {
    if(!this.historyTabIds.includes(target)) {
      return Promise.resolve(false);
    }

    return this.closeTabsNaturallyUntil(target);
  }

  public sliceTabsUntilTab(tabConstructor: SliderSuperTabConstructable, preserveTab: SliderSuperTab) {
    for(let i = this.historyTabIds.length - 1; i >= 0; --i) {
      const tab = this.historyTabIds[i];
      if(tab === preserveTab) continue;
      else if(tab instanceof tabConstructor) {
        break;
      }

      this.removeTabFromHistory(tab);
      // appNavigationController.removeByType(this.navigationType, true);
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

  protected onCloseTab(id: number | SliderSuperTab, animate: boolean, isNavigation?: boolean) {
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
            // * an eventable tab hands over what its destroy handlers still do
            let saved: Promise<void>;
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
    // * a tab is a screen of the account it opens on, and goes with it
    tab.managers = bindManagersToSession(this.managers);
    return tab;
  }

  // * brings the slider into sight where it can be out of it — the right sidebar does
  public reveal() {}

  /** Whether a tab of this slider is open in the navigation - not a page a popup over the column pushed of its type */
  public hasTabsInNavigation() {
    return !!appNavigationController.findItemByContext(this.navigationContext);
  }
}
