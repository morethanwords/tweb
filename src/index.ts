/* @refresh reload */

// must run before any other module: under the preview flag they swap DOM timers for worker-driven ones and
// requestAnimationFrame for a timer, so a hidden or non-painting tab still boots
import '@helpers/dom/previewUnfreeze';
import '@helpers/dom/previewRaf';
// starts the MTProto worker before the rest of the entry is evaluated; apiManagerProxy takes it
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
import '@lib/debug/mountLogExport';
import '@lib/debug/memoryReport';
import '@lib/debug/memoryWatch';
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
import {attachTurnOnA11y} from '@helpers/dom/appLandmarks';
import {DeactivatedScreen, onStartImportFailed, showDeactivatedScreen} from '@/pages/deactivatedScreen';
import {bootstrapIm, importAppTopLevel} from '@/pages/bootstrapIm';
import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController'; PasscodeLockScreenController;
import commonStateStorage, {readIsUsingPasscode} from '@lib/commonStateStorage';
import {closeAppBanner} from '@stores/appBanner';
import {useAppSettings, setAppSettingsSilent} from '@stores/appSettings';
import {isUserCollapsedLeft} from '@helpers/updateColumnWidths';
import {useMediaSizes} from '@helpers/mediaSizes';
import {useIsSidebarCollapsed} from '@stores/foldersSidebar';
import appNavigationController from '@components/appNavigationController';
import {preventCrossTabDynamicImportDeadlock} from '@helpers/preventDeadlock';
import appChatBackground from '@components/chat/bubbles/chatBackground';
import IS_PDF_TAB_PAGE from '@config/pdfTabPage';


IMAGE_MIME_TYPES_SUPPORTED_PROMISE.then((mimeTypes) => {
  mimeTypes.forEach((mimeType) => {
    IMAGE_MIME_TYPES_SUPPORTED.add(mimeType);
    MEDIA_MIME_TYPES_SUPPORTED.add(mimeType);
  });

  console.log('Supported image mime types', IMAGE_MIME_TYPES_SUPPORTED);
  apiManagerProxy.sendEnvironment();
});

// The choice is Web A's key as well, kept as JSON: a choice made in either version stays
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
  if(!value) return value;
  try {
    return JSON.parse(value);
  } catch(err) {
    // as an older K wrote it
    return value;
  }
}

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

      if(accountNumber && totalAccounts && accountNumber <= totalAccounts && accountNumber !== getCurrentAccount()) {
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
  // The browser's bars and the on-screen keyboard are what `1vh`, the default (base.scss), does not follow. Elsewhere it is the same
  // height, and a value on the root would restyle the whole page at every step of a window's resize.
  if(!IS_TOUCH_SUPPORTED) return;

  const w = window.visualViewport || window;
  let setViewportVH = false;
  let lastVH: number;
  const setVH = () => {
    const vh = toViewportUnit(setViewportVH && !overlayCounter.isOverlayActive ? (w as VisualViewport).height || (w as Window).innerHeight : getAppWindow().innerHeight);
    if(lastVH === vh) {
      return;
    } else if(lastVH < vh && (vh - lastVH) > 1) {
      blurActiveElement(); // (Android) fix blurring inputs when keyboard is being closed (e.g. closing keyboard by back arrow and touching a bubble)
    }

    lastVH = vh;

    document.documentElement.style.setProperty('--vh', `${vh}px`);
  };

  let vhWindow: Window;
  const bindVH = (win: Window) => {
    vhWindow?.removeEventListener('resize', setVH);
    vhWindow = win;
    win.addEventListener('resize', setVH);
    setVH();
  };
  bindVH(getAppWindow());
  onAppWindowChange((win) => bindVH(win));

  // iOS may still report the old innerHeight in the `resize` of a turned phone and send no other one after it
  // (webkit.org/b/170595): read it again once the visual viewport follows. The keyboard leaves innerHeight as it is.
  const {visualViewport} = window;
  if(IS_APPLE_MOBILE && visualViewport) {
    visualViewport.addEventListener('resize', () => {
      if(visualViewport.scale < 1.01) setVH();
    });
  }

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
  // The SolidJS signal and `#column-left.is-collapsed` mirror the EFFECTIVE collapsed state: the persisted preference
  // AND a docked column. A drawer (601-925px) and the single column of a handheld are full width: the class would leave
  // them bare avatars with no names, title or search. The drag handler in sidebarLeft sets the signal directly (only a
  // docked column has the handle).
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useIsSidebarCollapsed();
  const sizes = useMediaSizes();
  // Looked up once: as the app returns from a Document PiP window, the sizes change while the column is still in that one
  const el = document.getElementById('column-left');
  createEffect(() => {
    // the size is read first: the preference is no signal, and a column collapsed later has to hear of the size too
    setIsSidebarCollapsed(!sizes.isLessThanFloatingLeftSidebar && isUserCollapsedLeft());
  });
  createEffect(() => {
    el?.classList.toggle('is-collapsed', isSidebarCollapsed());
  });
}

function setRootClasses() {
  const add: string[] = [];

  if(Modes.a11y) {
    add.push('a11y');
    // Pinch zoom only with the flag: without maximum-scale iOS also zooms into every field under 16px.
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

    if(IS_APPLE_MOBILE) {
      add.push('is-ios');
    } else {
      add.push('is-mac');
    }
  } else if(IS_ANDROID) {
    add.push('is-android');
  }

  if(!IS_TOUCH_SUPPORTED) {
    add.push('no-touch');
  } else {
    add.push('is-touch');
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
 * The test servers' accounts and chats are of their own and nothing else on screen tells them from the real ones.
 * Lives here, not in a module of its own, which would be one more module whose edit reloads the page (importGraphBudget).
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

// The bare `import.meta.env.DEV` is deliberate: only a `false` literal at the call site makes rolldown drop the
// dynamic import before chunking (`VITE_PREVIEW` is a literal too; a production build has neither sandbox).
if(import.meta.env.DEV || import.meta.env.VITE_PREVIEW || import.meta.env.VITE_E2E) {
  (window as any)['showPopupSandbox'] = async() => {
    const {showPopupSandbox} = await import('@components/popupSandbox');
    await showPopupSandbox();
  };

  // the module, once loaded, replaces this opener with its own (`@components/bubbleSandbox`)
  const loadBubbleSandbox = async() => {
    await import('@components/bubbleSandbox');
    const show = (window as any)['showBubbleSandbox'];
    if(show !== loadBubbleSandbox) show();
  };
  (window as any)['showBubbleSandbox'] = loadBubbleSandbox;

  (window as any)['widgetSandbox'] = async() => (await import('@lib/widgetSandbox/debug')).default;
  (window as any)['showWidgetSandbox'] = async() => (await import('@lib/widgetSandbox/debug')).default.show();
}

document.addEventListener('DOMContentLoaded', async() => {
  const perf = performance.now();
  randomlyChooseVersionFromSearch();
  setSidebarLeftWidth();
  toggleAttributePolyfill();
  replaceChildrenPolyfill();
  setManifest();
  setViewportHeightListeners();
  setWorkerProxy;
  listenForWindowPrint();
  cancelImageEvents();
  listenForLinkPress();
  setRootClasses();
  if(Modes.test) mountTestDcBadge();

  // ?pdf goes ahead of the sandboxes: its address keeps the flags of the page that opened it
  if(IS_PDF_TAB_PAGE) {
    const {startPdfTab} = await import('@components/pdfViewer/tab');
    startPdfTab();
    return;
  }

  // ?popups=1 must take over before the session is restored. The literal `import.meta.env.DEV` is not redundant with
  // `IS_POPUP_SANDBOX`: only a `false` at the call site makes rolldown drop the dynamic import before chunking, else a
  // ~150 KB orphan chunk is emitted.
  if((import.meta.env.DEV || import.meta.env.VITE_PREVIEW || import.meta.env.VITE_E2E) && IS_POPUP_SANDBOX) {
    // `bootstrapState` goes first, on its own: see the note at the top of that module.
    await import('@components/popupSandbox/bootstrapState');
    const {startPopupSandbox} = await import('@components/popupSandbox');
    await startPopupSandbox();
    return;
  }

  if((import.meta.env.DEV || import.meta.env.VITE_PREVIEW || import.meta.env.VITE_E2E) && IS_WIDGET_SANDBOX) {
    await import('@components/popupSandbox/bootstrapState');
    const {startWidgetSandbox} = await import('@components/widgetSandbox/sandbox');
    await startWidgetSandbox();
    return;
  }

  // the media editor of the sign-up screen mounts the app's top level, which nothing has loaded yet then
  setHotReloadGuardLoader(importAppTopLevel);

  rootScope.managers = getProxiedManagers();
  // with the passcode on or changing, no chat list is kept in the clear or shown (lib/bootSnapshot/common); without
  // Modes.snapshot, what an earlier start left goes. Snapshots are the production servers' alone: the test servers,
  // with their own accounts and passcode, leave them be
  if(Modes.snapshot) settleBootSnapshotOnStart(() => readIsUsingPasscode().then((isUsingPasscode) => isUsingPasscode ?? true));
  else if(!Modes.test) deleteLeftBootSnapshots();
  await checkLastActiveAccountFromTMe();

  if(IS_INSTALL_PROMPT_SUPPORTED) {
    cacheInstallPrompt();
  }

  // Before the app-locked check: a cached value would show the wrong state when another tab locks or unlocks.
  await preventCrossTabDynamicImportDeadlock();

  await PasscodeLockScreenController.waitForUnlock(async() => {
    const settings = await commonStateStorage.get('settings');
    settings && setAppSettingsSilent(settings);
    themeController.setThemeListener();

    appChatBackground.attach();
    appChatBackground.setBackground({transition: 'instant'});

    await I18n.getCacheLangPackAndApply();
  });

  console.time(TIME_LABEL);

  const allStates = await apiManagerProxy.loadAllStates();
  const stateResult = allStates[getCurrentAccount()];
  // purges snapshots of slots signed out of, or into by another user, elsewhere (Web A, a tab of another slot); production slots only
  Modes.snapshot && purgeBootSnapshotsOfOthers(allStates);

  console.timeLog(TIME_LABEL, 'allStates loaded');

  singleInstance.addEventListener('deactivated', onInstanceDeactivated);
  await singleInstance.start();
  console.timeLog(TIME_LABEL, 'singleInstance started');

  const sendAllStatesPromise = singleInstance.deactivatedReason !== 'version' && apiManagerProxy.sendAllStates(allStates);
  if(singleInstance.deactivatedReason) {
    onInstanceDeactivated(singleInstance.deactivatedReason);
  }

  await sendAllStatesPromise;
  console.timeLog(TIME_LABEL, 'sent all states (1)');

  const setUnreadMessagesText = () => {
    const text = I18n.format('UnreadMessages', true);
    document.documentElement.style.setProperty('--unread-messages-text', `"${text}"`);
  };

  const onLanguageApply = () => {
    fillLocalizedDates();
    setUnreadMessagesText();
    // the start's first apply included: a snapshot painted in the other direction must not stay till the real list comes.
    // * A page of ?langMarks=1 may show a pack of its own (@lib/langMarks): the account's snapshots are of its own language
    Modes.snapshot && !Modes.langMarks && dropBootSnapshotsOfOtherDirection();
  };

  const langPack = await I18n.getCacheLangPackAndApply();
  console.timeLog(TIME_LABEL, 'await I18n.getCacheLangPack()');
  const [appSettings] = useAppSettings();
  I18n.setTimeFormat(appSettings.timeFormat);
  onLanguageApply();
  rootScope.addEventListener('language_apply', onLanguageApply);

  const turnOnA11yButton = document.getElementById('turn-on-a11y') as HTMLButtonElement | null;
  if(turnOnA11yButton && !Modes.a11y) attachTurnOnA11y(turnOnA11yButton);

  if(!sendAllStatesPromise) {
    return;
  }

  // the start knows which screen it goes to: its code loads now, while the worker makes the managers and the slot is
  // checked. The choice below can go the other way (a slot served to another account, a sign-in handed over): that
  // screen's code loads then.
  const startingAuthState = stateResult.state.authState;
  (startingAuthState._ === 'authStateSignedIn' ?
    importAppTopLevel() :
    // and the card it opens on (the phone's form or the QR code)
    importAuthFlow().then(({preloadAuthFlow}) => preloadAuthFlow(startingAuthState))
  ).catch(noop);

  // * a page of ?langMarks=1 may show a pack of its own (@lib/langMarks): the worker, which other tabs share, keeps its language
  if(!Modes.langMarks) apiManagerProxy.onLanguageChange(I18n.getLastRequestedLangCode());

  // the worker the tab joins may have made managers for an account Web A signed out of the slot, or put another in its
  // place: they go and every tab of the worker starts again (this one at its address, a handed-over sign-in included)
  const slotServedPromise = isSlotServed(getCurrentAccount(), rootScope.managers, {url: new URL(location.href), starting: true});

  rootScope.managers.rootScope.getPremium().then((isPremium) => {
    rootScope.premium = isPremium;
  });

  themeController.setThemeListener();

  if((langPack.localVersion !== I18n.getLocalVersion() || true) && IS_BETA) {
    I18n.getLangPackAndApply(langPack.lang_code);
  } else {
    checkLangPackForUpdates();
  }

  // multi-tab language change (also fires in the original tab)
  rootScope.addEventListener('language_change', (langCode) => {
    I18n.getLangPackAndApply(langCode);
  });

  /** won't fire if font is loaded too fast */
  function fadeInWhenFontsReady(elem: HTMLElement | null, promise: Promise<any>) {
    if(!elem) return;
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
  // a handed-over sign-in with a missing or malformed part is not tried: the token is only taken out of the address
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

  // The import above never ran, so the token is left hanging; one for the other environment is unreachable from here, the rest is ours to drop.
  if(webAuthImport && authState._ === 'authStateSignedIn' && webAuthImport.isTest === Modes.test) {
    rootScope.managers.appAccountManager.cancelWebTokenAuthorization(webAuthImport.token, webAuthImport.dcId);
  }

  if(params.tgWebAuthToken) {
    closeAppBanner(); // the app itself sent them here: they have it
    appNavigationController.overrideHash(params.tgaddr ? '#?tgaddr=' + encodeURIComponent(params.tgaddr) : '');
  }

  if(authState._ !== 'authStateSignedIn') {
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
      // the first slot is empty when Web A signs its account out with others still there: the tab goes on to them with its
      // link, unless that link signs in here
      const isEmptyFirstSlot = currentAccount === 1 && !!accountNumbers.length && authState._ !== 'authStateSignImport';
      const canSignInHere = currentAccount === freeAccountNumber &&
        accountNumbers.length < maxAccountNumber &&
        !isEmptyFirstSlot;

      const accountNumber = accountNumbers[0] ?? freeAccountNumber ?? 1;
      if(!canSignInHere && accountNumber !== currentAccount) {
        changeAccount(accountNumber, false, isEmptyFirstSlot);
      }
    })();

    // the push subscription and what t.me knows of the sign-in are the browser's, shared by every slot and by the tabs of
    // the test servers, which do not see the accounts here: they end with the last account, not with a tab on a slot
    // nobody is signed in to. Beside the sign-in, which waits for none of it
    if(!Modes.test) {
      accountNumbersPromise.then((accountNumbers) => {
        if(accountNumbers.length) return;
        return import('./lib/accounts/signedOutCleanup').then(({default: cleanUpSignedOut}) => cleanUpSignedOut());
      }).catch(noop);
    }

    const {mountAuthFlow, disposeActiveAuthFlow, onPreloadedCardFailed} = await importAuthFlow().catch(onStartImportFailed);
    // the card it opens on, loaded ahead (above): a failed load of it is one of the start's
    onPreloadedCardFailed(authState, onStartImportFailed);
    const accountNumber = getCurrentAccount();
    mountAuthFlow(authState, {
      accountNumber,
      managers: rootScope.managers,
      // a page opened on a slot of its own to add an account goes back to the account it was added from
      back: accountNumber !== 1 ? async(host) => {
        await sessionStorage.set({should_animate_main: 1});
        const previousAccount = getValidatedAccount(await sessionStorage.get('previous_account') ?? 1);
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

  // the tabs started again for the account being added here: it goes on once its chats are up, not over a sign-in the tab has come back to
  if(takeAddAccountAfterStart() && authState._ === 'authStateSignedIn') {
    hotReloadGuard.appSidebarLeft.addAccount();
  }
});
