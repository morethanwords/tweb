import {MOUNT_CLASS_TO} from '@config/debug';
import {IS_FIREFOX, IS_MOBILE_SAFARI} from '@environment/userAgent';
import IS_PDF_TAB_PAGE from '@config/pdfTabPage';
import {logger} from '@lib/logger';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import cancelEvent from '@helpers/dom/cancelEvent';
import {bindActiveWindowListener} from '@helpers/appWindow';
import isSwipingBackSafari from '@helpers/dom/isSwipingBackSafari';
import tabId from '@config/tabId';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import {createAppURLForAccount} from '@lib/accounts/createAppURLForAccount';

export type NavigationItem = {
  type: 'left' | 'right' | 'im' | 'chat' | 'popup' | 'media' | 'menu' |
    'esg' | 'multiselect' | 'input-helper' | 'autocomplete-helper' | 'markup' |
    'global-search' | 'voice' | 'mobile-search' | 'filters' | 'global-search-focus' |
    'toast' | 'dropdown' | 'forum' | 'stories' | 'stories-focus' | 'topbar-search' |
    'settings-popup' | 'profile-popup' | 'settings-search' | 'monoforum' | 'inline-message-input' | 'browser' |
    'ai-send-style' | 'theme-chooser' | 'drag' | 'news' | 'dictation' | 'group-call-message',
  onPop: (canAnimate?: boolean) => boolean | void,
  /** Closes it whatever it is doing (before it showed, mid-move), settling once it is gone: for what may not wait for it to accept onPop (an account switch) */
  closeOutright?: () => Promise<void>,
  onEscape?: (event: KeyboardEvent) => boolean,
  noHistory?: boolean,
  noBlurOnPop?: boolean,
  removed?: boolean,
  context?: any
};

export const USE_NAVIGATION_API = 'navigation' in window && !IS_FIREFOX;
const TRY_TO_TRAVERSE = USE_NAVIGATION_API && true; // * not tested for legacy api
// * the app keeps Back to itself, an entry of its own always there to go back to - not a PDF in a tab of its own, which
// * is no page of the app's to stay on: its Back closes what is open over it, and then leaves it. What is closed there
// * otherwise takes its history entry with it, without the Navigation API too (TRY_TO_TRAVERSE), or each would cost a
// * press of Back
const KEEPS_BACK = !IS_PDF_TAB_PAGE;

// * an entry of the history from before the tab switched accounts in place still names the previous one
function isOtherAccountURL(url: string) {
  return getCurrentAccountFromURL(url) !== getCurrentAccount();
}

export class AppNavigationController {
  private navigations: Array<NavigationItem>;
  private id: number;
  private manual: boolean;
  private log: ReturnType<typeof logger>;
  private debug: boolean;
  private currentHash: string; // have to start with # if not empty
  private overriddenHash: string; // have to start with # if not empty
  private isPossibleSwipe: boolean;
  private escapeHandlers: Array<() => boolean> = [];
  private ignoreNextNavigations: string[];
  private popping: boolean;
  private modificationQueue: Array<() => NavigationResult | void>;
  private modificationBusy: boolean;
  private modificationResolve: (() => void) | undefined;
  public onHashChange: (hash: string) => void;
  /** Back was pressed, whatever it is going to close */
  public onBack?: () => void;
  public leaving: boolean;

  constructor() {
    this.navigations = [];
    this.id = tabId;
    this.manual = false;
    this.log = logger('NC');
    this.debug = true;
    this.currentHash = window.location.hash;
    this.overriddenHash = '';
    this.isPossibleSwipe = false;
    this.ignoreNextNavigations = [];
    this.popping = false;
    this.modificationQueue = [];
    this.modificationBusy = false;

    history.scrollRestoration = 'manual';

    if(USE_NAVIGATION_API) {
      navigation.addEventListener('navigate', this.onNavigate);
    } else {
      window.addEventListener('popstate', this.onPopState);

      if(!USE_NAVIGATION_API && KEEPS_BACK) {
        this.pushState();
      }
    }

    // follow the active app window: in a Document PiP window the key events fire there
    bindActiveWindowListener((w) => w, 'keydown', this.onKeyDown, {capture: true, passive: false});

    if(IS_MOBILE_SAFARI) {
      const options = {passive: true};
      window.addEventListener('touchstart', this.onTouchStart, options);
    }
  }

  private onNavigate = (event: NavigationEvent) => {
    this.modificationResolve?.();
    const log = this.log.bindPrefix('navigate');
    const currentEntry = navigation.currentEntry;
    log(event, currentEntry);

    const fixHashIfNeeded = () => {
      const destinationHash = new URL(event.destination.url).hash;
      if(
        event.navigationType === 'traverse' &&
        (destinationHash !== this.currentHash || isOtherAccountURL(event.destination.url))
      ) {
        this.modifyHistoryFromEvent(() => {
          log('will fix hash', destinationHash, this.currentHash);
          return this.replaceState();
        });
      }
    };

    if(currentEntry && event.destination.index > currentEntry.index) {
      log('ignoring forward navigation');
      cancelEvent(event);
      event.intercept();
      fixHashIfNeeded();
      return;
    }

    if(event.navigationType === this.ignoreNextNavigations[0]) {
      log('ignoring event', event.navigationType);
      this.ignoreNextNavigations.shift();
      fixHashIfNeeded();
      return;
    }

    if(
      (
        event.navigationType === 'push' ||
        (event.navigationType === 'replace' && !event.destination.sameDocument)
      ) &&
      event.destination.getState() === this.id
    ) {
      event.intercept({
        handler: () => {
          log('push-like intercepted');
        },
        focusReset: 'manual',
        scroll: 'manual'
      });
      return;
    }

    if(
      event.navigationType === 'reload' ||
      event.navigationType === 'replace' ||
      !event.destination.sameDocument
    ) {
      return;
    }

    const url = new URL(event.destination.url);

    if(event.navigationType === 'push') {
      this.overrideHash(url.hash);
      // The destination isn't in location.hash yet inside a Navigation API event.
      this.onHashChange?.(url.hash);
      return;
    }

    let hash = url.hash;
    if(currentEntry && event.destination.index < currentEntry.index) {
      hash = this.currentHash;
      fixHashIfNeeded();
    }
    this._onPopState(hash, 0);
  };

  private onPopState = (e: PopStateEvent) => {
    if(!KEEPS_BACK && this.ignoreNextNavigations[0] === 'traverse') {
      this.ignoreNextNavigations.shift();
      return;
    }

    let hash = window.location.hash;
    if(isOtherAccountURL(location.href)) {
      // * its route is the previous account's: the entry takes the current account and route, so stepping
      // * back opens nothing of the previous account. Its state stays - it tells the app's entries from
      // * the one the tab was opened on
      const url = createAppURLForAccount(getCurrentAccount(), undefined, true);
      url.hash = hash = this.currentHash;
      history.replaceState(history.state, '', url);
    }

    this._onPopState(hash, e.state);
  };

  private _onPopState(hash: string, id: number) {
    this.debug && this.log('popstate', this.isPossibleSwipe, hash, id);
    if(hash !== this.currentHash) {
      this.debug && this.log.warn(`hash changed, new=${hash}, current=${this.currentHash}, overridden=${this.overriddenHash}`);
      if((USE_NAVIGATION_API || id === this.id) && this.overriddenHash && this.overriddenHash !== hash) {
        this.overrideHash(this.overriddenHash, true);
      } else if(id && !this.overriddenHash && hash) {
        this.overrideHash(undefined, true);
      } else {
        this.currentHash = hash;
        this.onHashChange?.(hash);
        return;
      }
    }

    this.onBack?.();

    if(!USE_NAVIGATION_API && id !== this.id && KEEPS_BACK) {
      this.pushState();

      if(!this.navigations.length) {
        return;
      }
    }

    const item = this.navigations.pop();
    if(!item) {
      if(KEEPS_BACK) this.pushState();
      return;
    }

    this.manual = !this.isPossibleSwipe;
    this.popping = true;
    this.handleItem(item, this.navigations.length);
    this.popping = false;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const item = this.navigations[this.navigations.length - 1];
    if(!item) return;
    // an input method's own Escape drops the word being typed
    if(e.key === 'Escape' && !e.defaultPrevented && !isImeKeyEvent(e) && this.canCloseOnEscape() && (item.onEscape ? item.onEscape(e) : true)) {
      cancelEvent(e);
      this.back(item.type);
    }
  };

  private onTouchStart = (e: TouchEvent) => {
    if(e.touches.length > 1) return;
    this.debug && this.log('touchstart');

    if(isSwipingBackSafari(e)) {
      this.isPossibleSwipe = true;

      window.addEventListener('touchend', () => {
        setTimeout(() => {
          this.isPossibleSwipe = false;
        }, 100);
      }, {passive: true, once: true});
    }
  };

  public overrideHash(hash: string = '', forceReplace?: boolean) {
    if(hash && hash[0] !== '#') hash = '#' + hash;
    else if(hash === '#') hash = '';

    if(this.currentHash === hash && !forceReplace) {
      // the chat the page was opened on: `reload` writes the address anew from this one
      this.overriddenHash = hash;
      return;
    }

    this.overriddenHash = this.currentHash = hash;
    this.modifyHistoryFromEvent(() => {
      return this.replaceState();
    });
  }

  private handleItem(item: NavigationItem, wasIndex = this.navigations.indexOf(item)) {
    const good = item.onPop(!this.manual ? false : undefined);
    this.debug && this.log('popstate, navigation:', item, this.navigations);
    if(good === false) {
      this.spliceItems(Math.min(this.navigations.length, wasIndex), 0, item);
    } else if(!item.noBlurOnPop) {
      blurActiveElement();
    }

    if(good !== false) {
      this.onItemDeleted(item);
    }

    this.manual = false;
  }

  private onItemDeleted(item: NavigationItem) {
    if(item.removed) {
      return;
    }

    this.log.warn('onItemDeleted', item);
    if((TRY_TO_TRAVERSE || !KEEPS_BACK) && !item.noHistory && !this.popping) {
      // * have to have this timeout,
      // * otherwise browser will eat the event if you do push and back together
      this.modifyHistoryFromEvent(() => {
        this.log('onItemDeleted: back');
        // * the item's entry can be gone: the tab's history, frames included (a Mini App, a game), is limited, and
        // * what they push drives the app's entries out. There is nothing to go back to then, and no navigation comes
        if(USE_NAVIGATION_API && !navigation.canGoBack) {
          return;
        }

        this.ignoreNextNavigations.unshift('traverse');
        if(USE_NAVIGATION_API) {
          return navigation.back();
        } else {
          history.back();
        }
      });
    }

    item.removed = true;
  }

  public findItemByType(type: NavigationItem['type']) {
    for(let i = this.navigations.length - 1; i >= 0; --i) {
      const item = this.navigations[i];
      if(item.type === type) {
        return {item, index: i};
      }
    }
  }

  public back(type?: NavigationItem['type']) {
    if(type) {
      const ret = this.findItemByType(type);
      if(ret) {
        this.backByItem(ret.item, ret.index);
        return;
      }
    }

    history.back();
  }

  public backByItem(item: NavigationItem, index = this.navigations.indexOf(item)) {
    if(index === -1) {
      return;
    }

    this.manual = true;
    this.spliceItems(index, 1);
    this.handleItem(item, index);
  }

  private onItemAdded(item: NavigationItem) {
    this.debug && this.log('onItemAdded', item, this.navigations);

    delete item.removed;

    if(!item.noHistory) {
      this.modifyHistoryFromEvent(() => {
        this.log('onItemAdded: push');
        return this.pushState();
      });
    }
  }

  public pushItem(item: NavigationItem) {
    this.navigations.push(item);
    this.onItemAdded(item);
  }

  public unshiftItem(item: NavigationItem) {
    this.navigations.unshift(item);
    this.onItemAdded(item);
  }

  public spliceItems(index: number, length: number, ...items: NavigationItem[]) {
    const deleted = this.navigations.splice(index, length, ...items);
    deleted.forEach((item) => {
      this.onItemDeleted(item);
    });
    items.forEach((item) => {
      this.onItemAdded(item);
    });
  }

  public pushState() {
    this.debug && this.log.warn('push');
    this.manual = false;

    if(USE_NAVIGATION_API) {
      return navigation.navigate(location.href, {state: this.id, history: 'push'});
    } else {
      history.pushState(this.id, '');
    }
  }

  public replaceState(url?: URL) {
    this.debug && this.log.warn('replace');

    if(!url) {
      url = createAppURLForAccount(getCurrentAccount(), undefined, true);
      url.hash = this.overriddenHash;
    }

    if(USE_NAVIGATION_API) {
      return navigation.navigate(url, {state: this.id, history: 'replace'});
    } else {
      history.replaceState(this.id, '', url);
    }
  }

  public removeItem(item: NavigationItem) {
    const index = this.navigations.indexOf(item);
    if(index === -1) {
      return;
    }

    this.spliceItems(index, 1);
  }

  public removeByType(type: NavigationItem['type'], single = false) {
    for(let i = this.navigations.length - 1; i >= 0; --i) {
      const item = this.navigations[i];
      if(item.type === type) {
        this.spliceItems(i, 1);

        if(single) {
          break;
        }
      }
    }
  }

  private canCloseOnEscape() {
    return this.escapeHandlers.every((fn) => fn());
  }

  public registerEscapeHandler(handler: () => boolean) {
    this.escapeHandlers.push(handler);

    return () => {
      this.escapeHandlers = this.escapeHandlers.filter((fn) => fn !== handler);
    };
  }

  /** One change of the history at a time: the next waits for the `navigate` event of the navigation `callback` started. One that started none holds nothing up */
  private modifyHistoryFromEvent(callback?: () => NavigationResult | void) {
    if(!USE_NAVIGATION_API) {
      callback?.();
      return;
    }

    if(callback) {
      this.modificationQueue.push(callback);
    }

    if(this.modificationBusy) return;
    this.modificationBusy = true;
    setTimeout(() => {
      const callback = this.modificationQueue.shift();
      if(!callback) {
        return;
      }

      const resolve = this.modificationResolve = () => {
        if(this.modificationResolve !== resolve) {
          return;
        }

        this.modificationResolve = undefined;
        this.modificationBusy = false;
        if(this.modificationQueue.length) {
          this.modifyHistoryFromEvent();
        }
      };

      const result = callback();
      if(result) {
        // A failed navigation can reject before `navigate` fires, so release the queue here too.
        result.committed?.catch(resolve);
      } else {
        resolve();
      }
    }, 0);
  }

  public getNextIndex() {
    return this.navigations.length;
  }

  public findItem(predicate: (item: NavigationItem) => boolean) {
    const index = this.navigations.findIndex(predicate);
    return index === -1 ? undefined : {index, item: this.navigations[index]};
  }

  public findItemByContext(context: NavigationItem['context']) {
    return this.findItem((item) => item.context === context);
  }

  /**
   * Whether the page may reload by itself now, once in `interval` at most: the time it does is kept under `key` in the
   * tab's session. A tab that keeps no time never does - a reload that does not help would come round for good
   */
  public takeReloadTurn(key: string, interval: number) {
    try {
      const now = Date.now();
      const reloadedAt = Number(window.sessionStorage.getItem(key)) || 0;
      if(now - reloadedAt < interval) {
        return false;
      }

      window.sessionStorage.setItem(key, '' + now);
      return true;
    } catch(err) {
      return false;
    }
  }

  public releaseReloadTurn(key: string) {
    try {
      window.sessionStorage.removeItem(key);
    } catch(err) {}
  }

  public reload(urlOrRemoveHash?: boolean | URL) {
    this.spliceItems(0, Infinity);
    if(typeof(urlOrRemoveHash) === 'boolean') {
      urlOrRemoveHash && this.overrideHash();
    } else {
      this.modifyHistoryFromEvent(() => {
        return this.replaceState(urlOrRemoveHash);
      });
    }
    this.modifyHistoryFromEvent(() => {
      this.leaving = true;
      location.reload();
    });
  }

  /**
   * The tab switched to another account in place: nothing of the previous one is left to go back
   * to - but what outlives the switch (a call's panels, `kept`) - and the address names the new one
   * (a reload, a push or the service worker read it from there).
   */
  public resetForAccountSwitch(url: URL, kept: NavigationItem[] = []) {
    for(let index = this.navigations.length - 1; index >= 0; --index) {
      if(!kept.includes(this.navigations[index])) {
        this.spliceItems(index, 1);
      }
    }

    this.currentHash = this.overriddenHash = url.hash;
    this.modifyHistoryFromEvent(() => {
      return this.replaceState(url);
    });
  }

  public close() {
    try {
      window.close();
    } catch(e) {}
  }

  public focus() {
    window.focus();
  }

  public navigateToUrl(url: string) {
    if(USE_NAVIGATION_API) {
      navigation.removeEventListener('navigate', this.onNavigate);
    } else {
      window.removeEventListener('popstate', this.onPopState);
    }

    setTimeout(() => {
      this.leaving = true;
      location.href = url;
    }, 100);
  }
}

const appNavigationController = new AppNavigationController();
MOUNT_CLASS_TO.appNavigationController = appNavigationController;
export default appNavigationController;
