/* @refresh reload */

// must run before any other module — under the preview flag the first swaps
// every DOM timer for worker-driven ones (hidden tabs throttle/freeze timers)
// and spoofs visibility, the second swaps requestAnimationFrame for a timer so
// a non-painting tab still boots
import '@helpers/dom/previewUnfreeze';
import '@helpers/dom/previewRaf';
// * the MTProto worker starts here, before the rest of the entry is evaluated; apiManagerProxy takes it
import '@lib/mainWorker/startMainWorker';
import App from '@config/app';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import toViewportUnit from '@helpers/dom/toViewportUnit';
import {IS_STICKY_INPUT_BUGGED} from '@helpers/dom/fixSafariStickyInputFocusing';
import loadFonts from '@helpers/dom/loadFonts';
import IS_EMOJI_SUPPORTED from '@environment/emojiSupport';
import {IS_ANDROID, IS_APPLE, IS_APPLE_MOBILE, IS_FIREFOX, IS_MOBILE, IS_SAFARI} from '@environment/userAgent';
import '@/materialize.scss';
import '@/scss/style.scss';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import setWorkerProxy from '@helpers/setWorkerProxy';
import toggleAttributePolyfill from '@helpers/dom/toggleAttributePolyfill';
import rootScope from '@lib/rootScope';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import I18n, {checkLangPackForUpdates} from '@lib/langPack';
import '@helpers/peerIdPolyfill';
import '@lib/polyfill';
import '@lib/debug/mountLogExport'; // main-thread-only: wires window.downloadLogs / collectLogs
import '@lib/debug/memoryReport'; // main-thread-only: wires window.memoryReport
import '@lib/debug/memoryWatch'; // main-thread-only: wires window.memoryWatch (crash-proof memory series)
import apiManagerProxy from '@lib/apiManagerProxy';
import getProxiedManagers from '@lib/getProxiedManagers';
import themeController from '@helpers/themeController';
import overlayCounter from '@helpers/overlayCounter';
import {getAppWindow, onAppWindowChange} from '@helpers/appWindow';
import singleInstance, {InstanceDeactivateReason} from '@lib/singleInstance';
import {parseUriParamsLine} from '@helpers/string/parseUriParams';
import getWebAuthImport from '@lib/accounts/getWebAuthImport';
import Modes from '@config/modes';
import {AuthState} from '@types';
import DEBUG, {IS_BETA, IS_POPUP_SANDBOX, IS_WIDGET_SANDBOX} from '@config/debug';
import IS_INSTALL_PROMPT_SUPPORTED from '@environment/installPrompt';
import cacheInstallPrompt from '@helpers/dom/installPrompt';
import {fillLocalizedDates} from '@helpers/date';
import {nextRandomUint} from '@helpers/random';
import {createEffect} from 'solid-js';
import {hotReloadGuard, setHotReloadGuardLoader} from '@lib/solidjs/hotReloadGuardProvider';
import {IS_OVERLAY_SCROLL_SUPPORTED, USE_CUSTOM_SCROLL, USE_NATIVE_SCROLL} from '@environment/overlayScrollSupport';
import IMAGE_MIME_TYPES_SUPPORTED, {IMAGE_MIME_TYPES_SUPPORTED_PROMISE} from '@environment/imageMimeTypesSupport';
import MEDIA_MIME_TYPES_SUPPORTED from '@environment/mediaMimeTypesSupport';
import {doubleRaf} from '@helpers/schedulers';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import AccountController from '@lib/accounts/accountController';
import {changeAccount} from '@lib/accounts/changeAccount';
import {getValidatedAccount} from '@lib/accounts/getValidatedAccount';
import {isOpenedFromTMe} from '@lib/accounts/redirectedStart';
import {deleteLeftBootSnapshots, dropBootSnapshotsOfOtherDirection, purgeBootSnapshotsOfOthers, settleBootSnapshotOnStart} from '@lib/bootSnapshot/common';
import isSlotServed, {takeAddAccountAfterStart} from '@lib/accounts/slotManagers';
import {MAX_ACCOUNTS_FREE, MAX_ACCOUNTS_PREMIUM} from '@lib/accounts/constants';
import sessionStorage from '@lib/sessionStorage';
import replaceChildrenPolyfill from '@helpers/dom/replaceChildrenPolyfill';
import listenForWindowPrint from '@helpers/dom/windowPrint';
import cancelImageEvents from '@helpers/dom/cancelImageEvents';
import listenForLinkPress from '@helpers/dom/linkPress';
import {DeactivatedScreen, onStartImportFailed, showDeactivatedScreen} from '@/pages/deactivatedScreen';
import {bootstrapIm, importAppTopLevel} from '@/pages/bootstrapIm';
import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController'; PasscodeLockScreenController;
import commonStateStorage, {readIsUsingPasscode} from '@lib/commonStateStorage';
import {useAppSettings, setAppSettingsSilent} from '@stores/appSettings';
import {isUserCollapsedLeft} from '@helpers/updateColumnWidths';
import {useMediaSizes} from '@helpers/mediaSizes';
import useHasFoldersSidebar, {useIsSidebarCollapsed} from '@stores/foldersSidebar';
import appNavigationController from '@components/appNavigationController';
import {preventCrossTabDynamicImportDeadlock} from '@helpers/preventDeadlock';
import appChatBackground from '@components/chat/bubbles/chatBackground';
import IS_PDF_TAB_PAGE from '@config/pdfTabPage';

// import commonStateStorage from '@lib/commonStateStorage';
// import { STATE_INIT } from '@config/state';

// if(DEBUG) {
//   (async() => {
//     const {attachDevtoolsOverlay} = await import('@solid-devtools/overlay');

//     attachDevtoolsOverlay();
//   })();
// }


IMAGE_MIME_TYPES_SUPPORTED_PROMISE.then((mimeTypes) => {
  mimeTypes.forEach((mimeType) => {
    IMAGE_MIME_TYPES_SUPPORTED.add(mimeType);
    MEDIA_MIME_TYPES_SUPPORTED.add(mimeType);
  });

  console.log('Supported image mime types', IMAGE_MIME_TYPES_SUPPORTED);
  apiManagerProxy.sendEnvironment();
});

// * Randomly choose a version if user came from a search engine, and keep it. The choice is Web A's key as
// * well, kept as JSON: a choice made in either version stays
function randomlyChooseVersionFromSearch() {
  try {
    if(
      App.isMainDomain &&
      document.referrer &&
      /(^|\.)(google|bing|duckduckgo|ya|yandex)\./i.test(new URL(document.referrer).host)
    ) {
      const version = getPermanentWebVersion();
      if(version === 'Z' || (version !== 'K' && nextRandomUint(8) > 127)) {
        localStorage.setItem('kz_version', JSON.stringify('Z'));
        appNavigationController.navigateToUrl('https://web.telegram.org/a/');
      } else {
        localStorage.setItem('kz_version', JSON.stringify('K'));
      }
    }
  } catch(err) {}
}

function getPermanentWebVersion() {
  const value = localStorage.getItem('kz_version');
  try {
    return JSON.parse(value);
  } catch(err) {
    // * as an older K wrote it
    return value;
  }
}

// * the sign-in page's code: loaded ahead as the start knows it goes there, and taken as it mounts
function importAuthFlow() {
  return import('./pages/mountAuthFlow');
}

async function checkLastActiveAccountFromTMe() {
  try {
    if(isOpenedFromTMe()) {
      const [totalAccounts, {accountNumber}] = await Promise.all([
        AccountController.getUnencryptedTotalAccounts(),
        sessionStorage.get('xt_instance')
      ]);

      if(accountNumber <= totalAccounts && accountNumber !== getCurrentAccount()) {
        changeAccount(accountNumber, false, true);
      }
    }
  } catch(err) {}
}

function setManifest() {
  const manifest = document.getElementById('manifest') as HTMLLinkElement;
  if(manifest) manifest.href = `site${IS_APPLE && !IS_APPLE_MOBILE ? '_apple' : ''}.webmanifest?v=p9R6mT3xKv`;
}

function setViewportHeightListeners() {
  // We listen to the resize event (https://css-tricks.com/the-trick-to-viewport-units-on-mobile/)
  const w = window.visualViewport || window; // * handle iOS keyboard
  let setViewportVH = false/* , hasFocus = false */;
  let lastVH: number;
  const setVH = () => {
    const vh = toViewportUnit(setViewportVH && !overlayCounter.isOverlayActive ? (w as VisualViewport).height || (w as Window).innerHeight : getAppWindow().innerHeight);
    if(lastVH === vh) {
      return;
    } else if(IS_TOUCH_SUPPORTED && lastVH < vh && (vh - lastVH) > 1) {
      blurActiveElement(); // (Android) fix blurring inputs when keyboard is being closed (e.g. closing keyboard by back arrow and touching a bubble)
    }

    lastVH = vh;

    // const vh = document.documentElement.scrollHeight * 0.01;
    document.documentElement.style.setProperty('--vh', `${vh}px`);

    // console.log('setVH', vh, setViewportVH ? w : window);

    /* if(setViewportVH && userAgent.isSafari && touchSupport.isTouchSupported && document.activeElement && (document.activeElement as HTMLElement).blur) {
      const rect = document.activeElement.getBoundingClientRect();
      if(rect.top < 0 || rect.bottom >= (w as any).height) {
        fastSmoothScroll(findUpClassName(document.activeElement, 'scrollable-y') || window as any, document.activeElement as HTMLElement, 'center', 4, undefined, FocusDirection.Static);
      }
    } */
  };

  // Bind the --vh resize listener to the active app window, re-binding when the client moves into /
  // out of the Document PiP window so --vh tracks whichever viewport the app is rendered in.
  let vhWindow: Window;
  const bindVH = (win: Window) => {
    vhWindow?.removeEventListener('resize', setVH);
    vhWindow = win;
    win.addEventListener('resize', setVH);
    setVH();
  };
  bindVH(getAppWindow());
  onAppWindowChange((win) => bindVH(win));

  if(IS_STICKY_INPUT_BUGGED) {
    const toggleResizeMode = () => {
      setViewportVH = tabId === 1 && IS_STICKY_INPUT_BUGGED && !overlayCounter.isOverlayActive;
      setVH();

      if(w !== window) {
        if(setViewportVH) {
          window.removeEventListener('resize', setVH);
          w.addEventListener('resize', setVH);
        } else {
          w.removeEventListener('resize', setVH);
          window.addEventListener('resize', setVH);
        }
      }
    };

    let tabId: number;
    (window as any).onImTabChange = (id: number) => {
      const wasTabId = tabId !== undefined;
      tabId = id;

      if(wasTabId || tabId === 1) {
        toggleResizeMode();
      }
    };

    overlayCounter.addEventListener('change', () => {
      toggleResizeMode();
    });
  }
}

function setSidebarLeftWidth() {
  // updateColumnWidths owns the loaded preference and the CSS vars; we
  // mirror the EFFECTIVE collapsed state onto:
  //   • the SolidJS signal (consumed by pendingSuggestion etc.)
  //   • the #column-left.is-collapsed class
  //
  // "Effective" = persisted preference AND not on handheld. At handheld
  // the layout is single-column, so the bar must render expanded —
  // `.is-collapsed .item-main` would otherwise clamp the inner slider to
  // --default-column-width and leave a gap on the right edge of the
  // column, and pendingSuggestion would fall back to its icon-only mode.
  //
  // 601-925px (floating range) keeps the class on intentionally — the
  // drawer's SCSS expects it and pendingSuggestion's icon-only variant
  // fits the 360-wide drawer. The wider `isCollapsed()` getter still
  // returns false there for its own layout decisions inside sidebarLeft.
  //
  // The effects react to viewport changes; the drag handler in
  // sidebarLeft pushes preference changes into the signal and class
  // directly (drag only happens off-handheld, so its raw value is
  // already the effective one).
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useIsSidebarCollapsed();
  const sizes = useMediaSizes();
  createEffect(() => {
    setIsSidebarCollapsed(isUserCollapsedLeft() && !sizes.isMobile);
  });
  createEffect(() => {
    const el = document.getElementById('column-left');
    if(el) el.classList.toggle('is-collapsed', isSidebarCollapsed());
  });
}

function setRootClasses() {
  const add: string[] = [];

  if(Modes.a11y) {
    add.push('a11y');
    // Pinch zoom. Not without the flag: with maximum-scale gone iOS also zooms
    // into every field whose text is under 16px.
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if(viewport) viewport.content = viewport.content.replace(/,(maximum-scale=1|user-scalable=no)/g, '');
  }

  if(IS_EMOJI_SUPPORTED) {
    add.push('native-emoji');
  }

  if(USE_NATIVE_SCROLL) {
    add.push('native-scroll');
  } else {
    createEffect(() => {
      const root = document.documentElement;
      if(IS_OVERLAY_SCROLL_SUPPORTED()) {
        root.classList.add('overlay-scroll');
        root.classList.remove('custom-scroll');
      } else if(USE_CUSTOM_SCROLL()) {
        root.classList.remove('overlay-scroll');
        root.classList.add('custom-scroll');
      }
    });
  }

  // root.style.setProperty('--quote-icon', `"${getIconContent('quote_filled')}"`);

  if(IS_FIREFOX) {
    add.push('is-firefox', 'no-backdrop');
  }

  if(IS_MOBILE) {
    add.push('is-mobile');
  }

  if(IS_APPLE) {
    if(IS_SAFARI) {
      add.push('is-safari');
    }

    // root.classList.add('emoji-supported');

    if(IS_APPLE_MOBILE) {
      add.push('is-ios');
    } else {
      add.push('is-mac');
    }
  } else if(IS_ANDROID) {
    add.push('is-android');

    // force losing focus on input blur
    // focusin and focusout are not working on mobile

    // const onInResize = () => {
    //   hasFocus = true;
    //   window.addEventListener('resize', onOutResize, {once: true});
    // };

    // const onOutResize = () => {
    //   hasFocus = false;
    //   blurActiveElement();
    // };

    // let hasFocus = false;
    // document.addEventListener('touchend', (e) => {
    //   const input = (e.target as HTMLElement).closest('[contenteditable="true"], input');
    //   if(!input) {
    //     return;
    //   }

    //   if(document.activeElement !== input && !hasFocus) {
    //     console.log('input click', e, document.activeElement, input, input.matches(':focus'));
    //     window.addEventListener('resize', onInResize, {once: true});
    //   }
    // });
  }

  if(!IS_TOUCH_SUPPORTED) {
    add.push('no-touch');
  } else {
    add.push('is-touch');
    /* document.addEventListener('touchmove', (event: any) => {
      event = event.originalEvent || event;
      if(event.scale && event.scale !== 1) {
        event.preventDefault();
      }
    }, {capture: true, passive: false}); */
  }

  document.documentElement.classList.add(...add);
}

function onInstanceDeactivated(reason: InstanceDeactivateReason) {
  const onVersionClick = () => {
    appNavigationController.reload();
  };

  const onTabsClick = () => {
    document.body.classList.add('deactivated-backwards');

    if(reason === 'otherClient') {
      singleInstance.onMyClient();
    } else {
      singleInstance.activateInstance();
    }

    setTimeout(() => {
      document.body.classList.remove('deactivated', 'deactivated-backwards');
    }, 333);
  };

  const onOtherClientClick = onTabsClick;

  const map: {[key in InstanceDeactivateReason]: DeactivatedScreen} = {
    version: {
      title: 'Deactivated.Version.Title',
      subtitle: 'Deactivated.Version.Subtitle',
      onClick: onVersionClick
    },
    tabs: {
      title: 'Deactivated.Title',
      subtitle: 'Deactivated.Subtitle',
      onClick: onTabsClick
    },
    otherClient: {
      title: 'Deactivated.OtherClient.Title',
      subtitle: 'Deactivated.OtherClient.Subtitle',
      onClick: onOtherClientClick
    }
  };

  showDeactivatedScreen(map[reason]);
};

const TIME_LABEL = 'Elapsed time since unlocked';

/**
 * The test servers have accounts and chats of their own (Modes.test, `?test=1`), and nothing else on the screen tells
 * them from the real ones: the corner says so for as long as the page runs on them, the sign-in screens too. Here and
 * not in a module of its own, which would be one more module whose edit reloads the page (importGraphBudget).
 */
function mountTestDcBadge() {
  const badge = document.createElement('div');
  badge.classList.add('test-dc-badge');
  badge.dir = 'ltr';
  badge.textContent = 'Test DC';
  document.body.append(badge);
}

(window as any)['showIconLibrary'] = async() => {
  const {showIconLibrary} = await import('./components/iconLibrary/trigger');
  showIconLibrary();
};

// The popup sandbox, over a running app (`?popups=1` boots straight into it instead). The bare
// `import.meta.env.DEV` is deliberate: only a `false` literal at the call site makes rolldown drop
// the dynamic import before chunking. The authorized preview is a dev server, so it is covered, and
// the bundle it builds for a remote device (`VITE_PREVIEW`, a literal too) keeps both sandboxes for
// Settings → Experimental; a production build has neither.
if(import.meta.env.DEV || import.meta.env.VITE_PREVIEW) {
  (window as any)['showPopupSandbox'] = async() => {
    const {showPopupSandbox} = await import('@components/popupSandbox');
    await showPopupSandbox();
  };

  // the bubbles of the open chat, put in any state by click: the module, once loaded, puts its own opener in place of
  // this one (`@components/bubbleSandbox`)
  const loadBubbleSandbox = async() => {
    await import('@components/bubbleSandbox');
    const show = (window as any)['showBubbleSandbox'];
    if(show !== loadBubbleSandbox) show();
  };
  (window as any)['showBubbleSandbox'] = loadBubbleSandbox;

  // widgets from fixtures in the open chat, `(await widgetSandbox()).inject()`, and the widget sandbox over the app
  // (`?widgets=1` boots straight into it instead)
  (window as any)['widgetSandbox'] = async() => (await import('@lib/widgetSandbox/debug')).default;
  (window as any)['showWidgetSandbox'] = async() => (await import('@lib/widgetSandbox/debug')).default.show();
}

/* false &&  */document.addEventListener('DOMContentLoaded', async() => {
  const perf = performance.now();
  randomlyChooseVersionFromSearch();
  setSidebarLeftWidth();
  toggleAttributePolyfill();
  replaceChildrenPolyfill();
  setManifest();
  setViewportHeightListeners();
  setWorkerProxy; // * just to import
  listenForWindowPrint();
  cancelImageEvents();
  listenForLinkPress();
  setRootClasses();
  if(Modes.test) mountTestDcBadge();

  // ?pdf — a PDF in a browser tab of its own: that file alone, taken from the tab that opened it, with no session and no
  // workers (`@config/pdfTabPage`). Ahead of the sandboxes: its address keeps the flags of the page that opened it
  if(IS_PDF_TAB_PAGE) {
    const {startPdfTab} = await import('@components/pdfViewer/tab');
    startPdfTab();
    return;
  }

  // ?popups=1 — the popup sandbox: every popup, opened by click with mock data and no session.
  // It has to take over here, before the session is restored and the auth flow starts.
  // The literal `import.meta.env.DEV` is not redundant with `IS_POPUP_SANDBOX` (which already
  // implies it): only a `false` right at the call site makes rolldown drop the dynamic import
  // before chunking, and with it the whole sandbox chunk. Behind the imported const alone the
  // branch still folds away, but a ~150 KB orphan chunk is emitted that nothing ever loads.
  if(import.meta.env.DEV && IS_POPUP_SANDBOX) {
    // `bootstrapState` goes first, on its own: see the note at the top of that module.
    await import('@components/popupSandbox/bootstrapState');
    const {startPopupSandbox} = await import('@components/popupSandbox');
    await startPopupSandbox();
    return;
  }

  // ?widgets=1 — the widget sandbox, on the popup sandbox's mock environment; the preview's built bundle
  // has it too (VITE_PREVIEW is a literal there, as DEV is on the dev server).
  if((import.meta.env.DEV || import.meta.env.VITE_PREVIEW) && IS_WIDGET_SANDBOX) {
    await import('@components/popupSandbox/bootstrapState');
    const {startWidgetSandbox} = await import('@components/widgetSandbox/sandbox');
    await startWidgetSandbox();
    return;
  }

  // the media editor the sign-up screen opens for the new account's photo mounts the app's top level, which nothing
  // has loaded yet then
  setHotReloadGuardLoader(importAppTopLevel);

  rootScope.managers = getProxiedManagers();
  // * with the passcode on, or a change of it under way, no account's chat list is kept in the clear, nor shown: one left
  // * from before goes with every other, and one on the screen at once (lib/bootSnapshot/common). With the snapshot off
  // * (Modes.snapshot), what a start with it on left goes. The snapshots are the production servers' alone: a start on the
  // * test servers, with accounts and a passcode of their own, leaves them be
  if(Modes.snapshot) settleBootSnapshotOnStart(readIsUsingPasscode);
  else if(!Modes.test) deleteLeftBootSnapshots();
  await checkLastActiveAccountFromTMe();

  if(IS_INSTALL_PROMPT_SUPPORTED) {
    cacheInstallPrompt();
  }

  // Make sure this is before checking if the app is locked.
  // If this value is cached, and a different tab locks/unlocks, we'll see the wrong state of the app.
  await preventCrossTabDynamicImportDeadlock();

  await PasscodeLockScreenController.waitForUnlock(async() => {
    const settings = await commonStateStorage.get('settings');
    settings && setAppSettingsSilent(settings);
    themeController.setThemeListener();

    appChatBackground.attach();
    appChatBackground.setBackground({transition: 'instant'});

    await I18n.getCacheLangPackAndApply();

    // const settings = await commonStateStorage.get('settings');
    // const timeFormat =
    // I18n.setTimeFormat(settings?.timeFormat || STATE_INIT.settings?.timeFormat);
  });

  console.time(TIME_LABEL);

  // * (1) load states
  // * (2) check app version
  // * (3) send all states if updated
  // * (4) exit if not updated

  // * (1)
  const allStates = await apiManagerProxy.loadAllStates();
  const stateResult = allStates[getCurrentAccount()];
  // * the snapshots of slots signed out of, or into by another user, elsewhere: Web A, or a tab of another slot - of the
  // * production servers' slots, which the test servers' states are not
  Modes.snapshot && purgeBootSnapshotsOfOthers(allStates);

  // console.log(stateResult);
  // await pause(10000000);

  console.timeLog(TIME_LABEL, 'allStates loaded');

  // * (2)
  singleInstance.addEventListener('deactivated', onInstanceDeactivated);
  await singleInstance.start();
  console.timeLog(TIME_LABEL, 'singleInstance started');

  const sendAllStatesPromise = singleInstance.deactivatedReason !== 'version' && apiManagerProxy.sendAllStates(allStates);
  if(singleInstance.deactivatedReason) {
    onInstanceDeactivated(singleInstance.deactivatedReason);
  }

  // * (3)
  await sendAllStatesPromise;
  console.timeLog(TIME_LABEL, 'sent all states (1)');

  const setUnreadMessagesText = () => {
    const text = I18n.format('UnreadMessages', true);
    document.documentElement.style.setProperty('--unread-messages-text', `"${text}"`);
  };

  const onLanguageApply = () => {
    fillLocalizedDates();
    setUnreadMessagesText();
    // * the start's first apply included: a snapshot painted in the other direction is not left on the screen till the
    // * real list comes. With the snapshot on alone, as above
    Modes.snapshot && dropBootSnapshotsOfOtherDirection();
  };

  const langPack = await I18n.getCacheLangPackAndApply();
  console.timeLog(TIME_LABEL, 'await I18n.getCacheLangPack()');
  const [appSettings] = useAppSettings();
  I18n.setTimeFormat(appSettings.timeFormat);
  onLanguageApply();
  rootScope.addEventListener('language_apply', onLanguageApply);

  // * (4)
  if(!sendAllStatesPromise) {
    return;
  }

  // * the screen the tab is going to show is known from the state it has read: its code is loaded and run now, while
  // * the worker makes the managers and the slot is checked, rather than after. The choice below is made as it was, and
  // * goes the other way now and then (a slot served to another account, a sign-in handed over): that screen's code
  // * loads then as it did
  const startingAuthState = stateResult.state.authState;
  (startingAuthState._ === 'authStateSignedIn' ?
    importAppTopLevel() :
    // * and the card it opens on, after it as the host loads it: the phone's form or the QR code
    importAuthFlow().then(({preloadAuthFlow}) => preloadAuthFlow(startingAuthState))
  ).catch(noop);

  // * the worker has the states since (3): it takes nothing more from them sent again
  apiManagerProxy.onLanguageChange(I18n.getLastRequestedLangCode());

  // * a worker the tab joins may have made the managers of its slot for an account Web A has signed out of the slot
  // * since, or put another one in its place: they go then, and every tab of the worker starts again - this one at its
  // * address, a sign-in handed over in it included
  const slotServedPromise = isSlotServed(getCurrentAccount(), rootScope.managers, {url: new URL(location.href), starting: true});

  const [, setHasFoldersSidebar] = useHasFoldersSidebar();
  setHasFoldersSidebar(!!appSettings.tabsInSidebar);

  rootScope.managers.rootScope.getPremium().then((isPremium) => {
    rootScope.premium = isPremium;
  });

  themeController.setThemeListener();

  // * fetch lang pack updates
  if((langPack.localVersion !== I18n.getLocalVersion() || true) && IS_BETA) {
    I18n.getLangPackAndApply(langPack.lang_code);
  } else {
    checkLangPackForUpdates();
  }

  // * handle multi-tab language change (will occur extra time in the original tab though)
  rootScope.addEventListener('language_change', (langCode) => {
    I18n.getLangPackAndApply(langCode);
  });

  /**
   * won't fire if font is loaded too fast
   */
  function fadeInWhenFontsReady(elem: HTMLElement, promise: Promise<any>) {
    elem.style.opacity = '0';

    promise.then(() => {
      window.requestAnimationFrame(() => {
        elem.style.opacity = '';
      });
    });
  }

  console.log('got state, time:', performance.now() - perf);

  await IMAGE_MIME_TYPES_SUPPORTED_PROMISE;

  console.timeLog(TIME_LABEL, 'IMAGE_MIME_TYPES_SUPPORTED_PROMISE');

  appChatBackground.attach();
  appChatBackground.setBackground({transition: 'instant'});

  if(!await slotServedPromise) {
    return;
  }

  let authState = stateResult.state.authState;

  const hash = location.hash;
  const splitted = hash.split('?');
  const params = parseUriParamsLine(splitted[1] ?? splitted[0].slice(1));
  // * a sign-in handed over with a part missing or malformed is not tried: the token is only taken out of the address
  const webAuthImport = getWebAuthImport(params);
  if(webAuthImport && authState._ !== 'authStateSignedIn') {
    const data: AuthState.signImport['data'] = {
      ...webAuthImport,
      tgAddr: params.tgaddr
    };

    if(data.isTest !== Modes.test) {
      const url = new URL(location.href);
      if(+params.tgWebAuthTest) {
        url.searchParams.set('test', '1');
      } else {
        url.searchParams.delete('test');
      }

      appNavigationController.navigateToUrl(url.toString());
      return;
    }

    rootScope.managers.appStateManager.pushToState('authState', authState = {_: 'authStateSignImport', data});
  }

  // Already signed in, so the import above never ran and the token is left
  // hanging — a token for the other environment is unreachable from here, the
  // rest is ours to drop.
  if(webAuthImport && authState._ === 'authStateSignedIn' && webAuthImport.isTest === Modes.test) {
    rootScope.managers.appAccountManager.cancelWebTokenAuthorization(webAuthImport.token, webAuthImport.dcId);
  }

  if(params.tgWebAuthToken) {
    appNavigationController.overrideHash(params.tgaddr ? '#?tgaddr=' + encodeURIComponent(params.tgaddr) : '');
  }

  if(authState._ !== 'authStateSignedIn'/*  || 1 === 1 */) {
    console.log('Will mount auth page:', authState._, Date.now() / 1000);

    const accountNumbersPromise = AccountController.getAccountNumbers();
    (async() => {
      const [accountNumbers, freeAccountNumber] = await Promise.all([
        accountNumbersPromise,
        AccountController.getFreeAccountNumber()
      ]);
      const hasSomeonePremium = await apiManagerProxy.hasSomeonePremium();
      const maxAccountNumber = hasSomeonePremium ? MAX_ACCOUNTS_PREMIUM : MAX_ACCOUNTS_FREE;

      const currentAccount = getCurrentAccount();
      // * the first slot is left empty when Web A signs its account out, with its other accounts still there:
      // * the tab goes on to them with the link it was opened by, unless that link signs in here
      const isEmptyFirstSlot = currentAccount === 1 && !!accountNumbers.length && authState._ !== 'authStateSignImport';
      const canSignInHere = currentAccount === freeAccountNumber &&
        accountNumbers.length < maxAccountNumber &&
        !isEmptyFirstSlot;

      const accountNumber = accountNumbers[0] ?? freeAccountNumber ?? 1;
      if(!canSignInHere && accountNumber !== currentAccount) {
        changeAccount(accountNumber, false, isEmptyFirstSlot);
      }
    })();

    // * the push subscription and what t.me knows of the sign-in are the browser's, shared by every slot and by the
    // * tabs of the test servers, which do not see the accounts here: they end with the last account, not with a
    // * tab opened on a slot nobody is signed in to. Beside the sign-in, which waits for none of it
    if(!Modes.test) {
      accountNumbersPromise.then((accountNumbers) => {
        if(accountNumbers.length) return;
        return import('./lib/accounts/signedOutCleanup').then(({default: cleanUpSignedOut}) => cleanUpSignedOut());
      }).catch(noop);
    }

    const {mountAuthFlow, disposeActiveAuthFlow, onPreloadedCardFailed} = await importAuthFlow().catch(onStartImportFailed);
    // * the card it opens on, loaded ahead (above): a failed load of it is one of the start's
    onPreloadedCardFailed(authState, onStartImportFailed);
    const accountNumber = getCurrentAccount();
    mountAuthFlow(authState, {
      accountNumber,
      managers: rootScope.managers,
      // * a page opened on a slot of its own to add an account goes back to the account it was added from
      back: accountNumber !== 1 ? async(host) => {
        await sessionStorage.set({should_animate_main: 1});
        const previousAccount = getValidatedAccount(await sessionStorage.get('previous_account'));
        await sessionStorage.delete('previous_account');
        await host.leave();
        changeAccount(previousAccount);
      } : undefined,
      toIm: () => bootstrapIm(disposeActiveAuthFlow),
      openAccount: (accountNumber) => changeAccount(accountNumber)
    });
  } else {
    console.log('Will mount IM page:', Date.now() / 1000);

    const fontsPromise = loadFonts();
    fadeInWhenFontsReady(document.getElementById('main-columns'), fontsPromise);

    const shouldAnimate = await sessionStorage.get('should_animate_main');

    const pageChatsEl = document.getElementById('page-chats') as HTMLDivElement;

    if(shouldAnimate) {
      await sessionStorage.delete('should_animate_main');
      pageChatsEl.classList.add('main-screen-enter');

      await bootstrapIm();
      console.timeLog(TIME_LABEL, 'await bootstrapIm()');

      await fontsPromise;
      console.timeLog(TIME_LABEL, 'await fontsPromise');


      await doubleRaf();
      pageChatsEl.classList.add('main-screen-entering');
      await pause(200);

      pageChatsEl.classList.remove('main-screen-enter', 'main-screen-entering');
    } else {
      await bootstrapIm();
    }
  }

  // * the tabs started again for the account being added in this tab: it goes on with it once its chats are up - not
  // * over a sign-in the tab has come back to
  if(takeAddAccountAfterStart() && authState._ === 'authStateSignedIn') {
    hotReloadGuard.appSidebarLeft.addAccount();
  }
});
