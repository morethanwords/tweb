// First import on purpose: it seeds the stores before any app module that reads them on evaluation.
import {isLiveSession, mockManagers} from './bootstrapState';
import PopupElementTsx from '@components/popups/indexTsx';
import appNavigationController, {USE_NAVIGATION_API} from '@components/appNavigationController';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import I18n from '@lib/langPack';
import Modes from '@config/modes';
import themeController from '@helpers/themeController';
import {readStoredChoice, storeChoice} from '@helpers/storedChoice';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import lottieLoader from '@lib/lottie/lottieLoader';
import appDownloadManager from '@lib/appDownloadManager';
import rootScope from '@lib/rootScope';
import {createLiveManagers, LiveManagersController} from './liveManagers';
import type {AppManagers, TabManagers} from '@lib/managers';
import type {UpdatePayload} from 'vite';
import {setAppSettingsSilent} from '@stores/appSettings';
import {AppTheme, SETTINGS_INIT} from '@config/state';

export function getMockManagers() {
  return mockManagers;
}

/* The mock managers swallow settings writes, so `switchTheme` alone would forget the choice on the next reload: it is kept in localStorage under a key of the sandbox's own. */
const THEME_STORAGE_KEY = 'popup-sandbox-theme';

export function setSandboxTheme(name: AppTheme['name']) {
  storeChoice(THEME_STORAGE_KEY, name);
  return themeController.switchTheme(name);
}

function restoreSandboxTheme() {
  const stored = readStoredChoice<AppTheme['name']>(THEME_STORAGE_KEY, ['system', ...SETTINGS_INIT.themes.map((theme) => theme.name)]);
  if(stored) setAppSettingsSilent('theme', stored);
}

const DIRECTION_STORAGE_KEY = 'popup-sandbox-dir';

export type SandboxDirection = 'ltr' | 'rtl';

export function getSandboxDirection(): SandboxDirection {
  return I18n.getIsRTL() ? 'rtl' : 'ltr';
}

export function setSandboxDirection(dir: SandboxDirection) {
  storeChoice(DIRECTION_STORAGE_KEY, dir);
  I18n.forceRTL(dir === 'rtl');
}

function restoreSandboxDirection() {
  const stored = readStoredChoice<SandboxDirection>(DIRECTION_STORAGE_KEY, ['ltr', 'rtl']);
  // `?rtl=1` wins over what was stored; the language's own direction does not, or a choice of LTR would not survive a reload over a right-to-left language
  if(stored) I18n.forceRTL(Modes.rtl || stored === 'rtl');
}

let realManagers: TabManagers;
let liveManagers: LiveManagersController;

export function getLiveManagers() {
  return liveManagers;
}

/** Points the popup layer at `managers` and returns the undo: a live session keeps running behind the sandbox. Popups already open keep what they were given (they capture `managers` when constructed) */
function useManagers(managers: AppManagers & TabManagers) {
  const previous = {
    root: rootScope.managers,
    popup: PopupElementTsx.MANAGERS
  };

  const put = (root: typeof previous.root, popup: typeof previous.popup) => {
    rootScope.managers = root;
    PopupElementTsx.MANAGERS = popup;
    rootScope.dispatchEventSingle('managers_replaced');
  };

  put(managers, managers);
  return () => put(previous.root, previous.popup);
}

export function useMockManagers() {
  return useManagers(mockManagers.managers);
}

export function useLiveManagers(allowWrites: boolean) {
  liveManagers ??= createLiveManagers(realManagers);
  liveManagers.allowWrites = allowWrites;
  return useManagers(liveManagers.managers);
}

let installPromise: Promise<() => void>;

export function installSandboxEnvironment() {
  return installPromise ??= (async() => {
    if(!isLiveSession) {
      // storage reads block on this until the passcode screen resolves it; nothing locks a standalone sandbox, and a live session may have said `true`
      DeferredIsUsingPasscode.resolveDeferred(false);

      // `appDialogsManager.start()` normally hands it the managers, and it throws on null before it can fail gracefully; a live session has constructed it already, and doing it twice leaks a listener
      appDownloadManager.construct(mockManagers.managers);
    }

    realManagers = rootScope.managers;
    const restoreManagers = useMockManagers();

    // several popups reveal themselves only once their sticker header reports ready, through the lottie worker pool
    lottieLoader.loadLottieWorkers().catch(() => {});

    // the popup modules sit in a large import cycle; evaluating it from a popup leaf leaves `PopupPeer` in its temporal dead zone. The app enters it through `appDialogsManager`:
    // warm the graph the same way so a story's dynamic import lands in an evaluated module
    await import('@lib/appDialogsManager');

    if(!isLiveSession) {
      await I18n.getCacheLangPackAndApply();
      restoreSandboxDirection();

      restoreSandboxTheme();
      themeController.setThemeListener();
    }

    return restoreManagers;
  })();
}

/*
 * Reload on an edit: a story re-imports the popup by a URL the browser has cached, so `open()` would silently build from stale code, and popup modules carry module-level
 * state a second copy would fork. The open story is in the hash and comes straight back. CSS stays hot. Over a running app (`storiesOnly`) only an edit a story module takes
 * reloads; a story accepts its own updates, and run again it would leave the panel's rows holding the previous story and list one the edit removed.
 */
export function watchForEdits(storiesOnly?: boolean) {
  if(!import.meta.hot) {
    return;
  }

  const onUpdate = ({updates}: UpdatePayload) => {
    if(updates.some((update) => /\.[jt]sx?($|\?)/.test(update.path) && (!storiesOnly || update.path.includes('/popupSandbox/stories/')))) {
      location.reload();
    }
  };
  import.meta.hot.on('vite:afterUpdate', onUpdate);
  return () => import.meta.hot.off('vite:afterUpdate', onUpdate);
}

/* The story in the hash: a standalone sandbox keeps the story it shows there, and a typed hash switches stories (a same-document hash change never reloads the page). */

export function getSandboxHash() {
  return decodeURIComponent(location.hash.slice(1));
}

/** The hash is the navigation controller's to keep: a closed popup or toast takes its history entry back, which still holds the story it was opened in; a bare `replaceState` it does not know about would not be restored */
export function setSandboxHash(id: string) {
  appNavigationController.overrideHash('#' + encodeURIComponent(id));
}

/**
 * Calls `open` with the story a typed hash names. A history step lands on whatever story its entry was made in (Back, the controller taking back a closed popup's entry a
 * moment after the next story opened): only a typed hash switches stories, and the controller restores the current one after its own steps (`setSandboxHash`). Returns what stops it.
 */
export function watchSandboxHash(open: (id: string) => void) {
  const traversals: string[] = [];
  const onNavigate = (event: NavigateEvent) => {
    if(event.navigationType !== 'traverse' || event.destination.url === location.href) return;
    const url = event.destination.url;
    traversals.push(url);
    // A cancelled traversal emits no hashchange. Check after the other navigation listeners have had their chance to cancel it.
    queueMicrotask(() => {
      if(event.defaultPrevented) indexOfAndSplice(traversals, url);
    });
  };
  const onHashChange = (event: HashChangeEvent) => {
    const traversal = traversals.indexOf(event.newURL);
    if(traversal !== -1) {
      traversals.splice(0, traversal + 1);
      return;
    }

    open(getSandboxHash());
  };

  if(USE_NAVIGATION_API) navigation.addEventListener('navigate', onNavigate);
  window.addEventListener('hashchange', onHashChange);
  return () => {
    if(USE_NAVIGATION_API) navigation.removeEventListener('navigate', onNavigate);
    window.removeEventListener('hashchange', onHashChange);
  };
}
