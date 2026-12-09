/*
 * A PDF in a browser tab of its own (`?pdf`: @config/pdfTabPage). The app's page shows that file alone, in the viewer the
 * in-app browser has (pdf.js in its sandboxed frame), under a bar with its name, its search and its menu. The page has no
 * session and reaches no worker: the file comes from the app's tab that opened this one (newTab.ts), which closes it when
 * the file's messages go, another account is shown, the app locks or that tab goes. The theme and the language are the
 * app's, as it keeps them; the reader may switch the theme for this tab alone.
 */
import {createEffect, createMemo, createSignal, JSX, on, onCleanup, onMount, Show} from 'solid-js';
import {render} from 'solid-js/web';
import createPdfViewer, {PdfLoading} from '@components/pdfViewer';
import {isPdfTabMessage, PDF_TAB_CHANNEL, PDF_TAB_TOKEN_KEY, PDF_TAB_WATCHED_KEY, type PdfTabChannelEvents, type PdfTabFileInfo, type PdfTabMessage} from '@components/pdfViewer/protocol';
import styles from '@components/pdfViewer/tab.module.scss';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import {ButtonMenuToggleTsx} from '@components/buttonMenuToggleTsx';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import warnOfSavedIpRevealing from '@components/popups/savedIpRevealing';
import {confirmOpenLink} from '@components/popups/confirmOpenUrl';
import {destroyPopups} from '@components/popups/indexTsx';
import {saveBlobAs} from '@helpers/dom/createDownloadAnchor';
import getRectMiddle from '@helpers/dom/getRectMiddle';
import applyAnimationLevelClasses from '@helpers/dom/applyAnimationLevelClasses';
import {setLinkHandler} from '@helpers/addAnchorListener';
import themeController from '@helpers/themeController';
import contextMenuController from '@helpers/contextMenuController';
import liteMode from '@helpers/liteMode';
import deepEqual from '@helpers/object/deepEqual';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import I18n, {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import getProxiedManagers from '@lib/getProxiedManagers';
import commonStateStorage, {listenSettingsWrittenElsewhere} from '@lib/commonStateStorage';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import {isReloadForThisBuild, listenSlotsMovedElsewhere, unversionedMainBroadcastChannelName, type MainBroadcastChannelEvents} from '@config/broadcastChannel';
import {appSettings, setAppSettingsSilent} from '@stores/appSettings';
import useReducedMotion from '@stores/reducedMotion';
import Modes from '@config/modes';
import {SETTINGS_INIT} from '@config/state';

// * how long the tab that opened this one has to answer: one that says nothing (closed, loaded again, gone to another page;
// * or this page loaded again, which it has not answered) has the file no more
const OPENER_ANSWER_TIMEOUT = 3000;
// * how often it is looked at whether the tab that opened this one still watches over it
const WATCHED_CHECK_INTERVAL = 2000;

// * the settings the theme is made of
const THEME_SETTINGS = ['theme', 'themes', 'increaseContrast'] as const;

type SwitchTheme = (coordinates?: {x: number, y: number}) => void;
type PdfTabFile = PdfTabFileInfo & {blob: Blob};

export async function startPdfTab() {
  // * nothing here talks to Telegram: what a shared piece asks of the managers (the theme's parameters for mini apps)
  // * waits for a worker this page never has
  rootScope.managers = getProxiedManagers();

  // * the theme and the language the app keeps; the theme also as it is changed in the app's tabs meanwhile, till the
  // * reader picks one for this tab. Never the one the app's next start paints first
  themeController.isAppTheme = false;
  let ownTheme = false;
  // * (none stored: the defaults, which the app's tab has from its worker)
  setAppSettingsSilent(await commonStateStorage.get('settings') ?? SETTINGS_INIT);
  themeController.setThemeListener();
  // * (the rest of the settings as the app's tabs change them, the animations' among them; a theme the reader picked
  // * stays this tab's)
  listenSettingsWrittenElsewhere(async() => {
    const stored = await commonStateStorage.get('settings', false);
    if(!stored) return;
    const settings = ownTheme ? {...stored, theme: appSettings.theme} : stored;
    const themeChanged = THEME_SETTINGS.some((key) => !deepEqual(settings[key], appSettings[key]));
    setAppSettingsSilent(settings);
    if(themeChanged) themeController.setTheme();
  });
  await I18n.getCacheLangPackAndApply();

  // * the menu's Dark-Mode toggle, for this tab alone: nothing is written, the app keeps its own
  const switchTheme: SwitchTheme = (coordinates) => {
    ownTheme = true;
    setAppSettingsSilent('theme', themeController.getSwitchedThemeName());
    themeController.setTheme(coordinates);
  };

  // * a link pressed in the document asks first, with its whole address, as in the app (safeWindowOpen's `masked`)
  setLinkHandler('showMaskedAlert', (anchor: HTMLAnchorElement) => confirmOpenLink(anchor));

  const container = document.createElement('div');
  container.classList.add(styles.PdfTab);
  document.body.append(container);
  render(() => <PdfTab token={location.hash.slice(1)} switchTheme={switchTheme} />, container);
}

// * the tab's bar: first what closes the tab (opened by the app, it may close itself), then what is given
function PdfTabHeader(props: {closeRef?: (button: HTMLButtonElement) => void, children?: JSX.Element}) {
  return (
    <header class={styles.Header}>
      <ButtonIconTsx ref={props.closeRef} icon="close" aria-label={I18n.format('Close', true)} onClick={() => window.close()} />
      {props.children}
    </header>
  );
}

function PdfTab(props: {token: string, switchTheme: SwitchTheme}) {
  const [file, setFile] = createSignal<PdfTabFile>();
  // * waiting for the tab that opened this one to say it has the file; its bytes on their way; none to show
  const [state, setState] = createSignal<'waiting' | 'loading' | 'shown' | 'gone'>('waiting');
  // * the tab that opened this one, as it first speaks to this one: it cut the link back as it opened this one
  // * (window.opener), so no page this tab shows reaches the app's tab through it (reverse tabnabbing). This page loaded
  // * again hears nothing from it, and says the file is not there
  const [opener, setOpener] = createSignal<Window>();
  const post = (message: PdfTabMessage) => opener()?.postMessage(message, location.origin);
  const defaultTitle = document.title;

  // * the animations as the app has them: its setting, and the system's reduced motion with the a11y layer
  const reducedMotion = useReducedMotion();
  createEffect(() => {
    reducedMotion();
    applyAnimationLevelClasses(liteMode.getAnimationLevel());
  });

  // * only what the tab that opened this one says of this one's file (its first word, of this origin and with this tab's
  // * token, says which tab that is)
  subscribeOn(window)('message', (e: MessageEvent<PdfTabMessage>) => {
    const source = opener() ?? (e.source !== window ? e.source as Window : undefined);
    if(revoked || !isPdfTabMessage(e, source, props.token) || file()) {
      return;
    }

    setOpener(() => source);
    const message = e.data;
    if(message.type === 'pdfTabLoading') {
      setState('loading');
    } else if(message.type === 'pdfTabGone') {
      setState('gone');
    } else if(message.type === 'pdfTabFile' && message.data instanceof Blob && state() !== 'gone' && isWatched()) {
      const title = String(message.title);
      document.title = title;
      setFile({
        blob: message.data,
        title,
        fileName: String(message.fileName),
        ipRevealing: !!message.ipRevealing
      });
      setState('shown');
      tellInUse();
    }
  });

  // * the file gone for good, by a sign-out (below)
  let revoked = false;

  const upChannel = createBroadcastChannelWrapper<PdfTabChannelEvents>(PDF_TAB_CHANNEL);
  onCleanup(() => upChannel.close());

  // * asked for the file: at the start, and back from the back/forward cache, which it is not kept for. One opened by no
  // * tab of the app (restored by the browser, or from its history) hears from none
  let answerTimeout: number;
  const ask = () => {
    clearTimeout(answerTimeout);
    if(revoked || !props.token) {
      setState('gone');
      return;
    }

    // * its token on its window: the tab that opened this one answers the page that has it, as it comes up - told so on
    // * the site's channel (protocol.ts PDF_TAB_CHANNEL)
    (window as any)[PDF_TAB_TOKEN_KEY] = props.token;
    setState('waiting');
    upChannel.emit('up', props.token);
    post({type: 'pdfTabHello', token: props.token}); // * (back from the cache: asked again)
    answerTimeout = window.setTimeout(() => state() === 'waiting' && setState('gone'), OPENER_ANSWER_TIMEOUT);
  };

  // * the file let go of, and the title that names it
  // * (with the a11y layer, the keyboard in what goes with the file - the document, its search, its menu - goes to the
  // * bar's Close, which stays)
  let closeButton: HTMLButtonElement;
  const clear = () => {
    clearTimeout(answerTimeout);
    const keyboardIn = Modes.a11y && !!file() && document.activeElement !== document.body;
    setFile(undefined);
    document.title = defaultTitle;
    tellInUse();
    if(keyboardIn) queueMicrotask(() => document.activeElement === document.body && closeButton?.focus());
  };

  // * the file let go of: none to show here any more (and the app in use here no more)
  const drop = () => {
    clear();
    setState('gone');
    tellInUse();
  };

  // * on its way out (closed, loading again, gone to another page): the file goes with it, out of a page the
  // * back/forward cache would keep, where nothing closes it any more (back from it, it asks again)
  subscribeOn(window)('pagehide', drop);

  // * a sign-out in any tab of the app, which moves the accounts' places, or a lock, or anything else that starts every
  // * tab of the app again: the file goes - told here too, not only by the tab that opened this one, which the browser
  // * may have frozen meanwhile. For good: nothing that tab says after it (a word late on its way), nor an ask back from
  // * the back/forward cache, brings it back. (This page starts again on a `reload` too, apiManagerProxy's, after which
  // * it hears nothing)
  const mainChannel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
  onCleanup(() => mainChannel.close());
  const revoke = () => {
    revoked = true;
    drop();
  };
  listenSlotsMovedElsewhere(mainChannel, revoke);
  // * (and at once on the word of it: the page loading again may be slow to go. The tab goes too, as the tab that opened
  // * it would close it - which may not know the page loaded again here for its own; one that may not close itself
  // * stays, saying the file is not there)
  mainChannel.on('reload', (payload) => {
    if(!isReloadForThisBuild(payload)) return;
    revoke();
    window.close();
  });

  // * no longer watched over by the tab that opened this one (it let go of this one, or it is gone without a word - a
  // * browser unloading it to save memory): nothing would close this one any more, and the file goes
  const isWatched = () => {
    const tab = opener();
    try {
      return !!tab && !tab.closed && !!(tab as any)[PDF_TAB_WATCHED_KEY]?.has(props.token);
    } catch(err) {
      return false;
    }
  };
  // * (not before it has spoken: till then the wait for its answer runs out)
  const watch = window.setInterval(() => {
    if(opener() && (file() || state() !== 'gone') && !isWatched()) {
      drop();
    }

    tellInUse();
  }, WATCHED_CHECK_INTERVAL);
  onCleanup(() => clearInterval(watch));

  // * the focus on the file here, or on its bytes on their way (a download may take longer than the auto-lock's time), is
  // * the app in use: its auto-lock waits, as for a tab of its own (not on its absence).
  // * Told as it changes: on the window's focus and blur, as the tab is hidden or shown, and at every look
  // * (WATCHED_CHECK_INTERVAL) - the focus in the document's frame leaves this window with no blur of its own when it
  // * goes, and a hidden tab's timers may be put off
  let toldInUse = false;
  const tellInUse = () => {
    const inUse = (!!file() || state() === 'loading') && document.visibilityState !== 'hidden' && document.hasFocus();
    if(!opener() || inUse === toldInUse) return;
    toldInUse = inUse;
    post({type: 'pdfTabInUse', token: props.token, inUse});
  };
  subscribeOn(window)('focus', tellInUse);
  subscribeOn(window)('blur', tellInUse);
  subscribeOn(document)('visibilitychange', tellInUse);
  // * (and as the file comes, or goes)
  createEffect(on([file, state, opener], tellInUse, {defer: true}));
  subscribeOn(window)('pageshow', (e: PageTransitionEvent) => {
    if(e.persisted) ask();
  });

  ask();

  // * the file shown, in its viewer: made as it comes, and let go of with it
  const shown = createMemo(() => {
    const shownFile = file();
    return shownFile && makePdfTabDocument(shownFile, props.switchTheme);
  });

  return (
    <>
      {/* (one opened by no tab of the app cannot close itself. The bar stays as the file comes: what the keyboard is on
        there with it) */}
      <Show when={opener()}>
        <PdfTabHeader closeRef={(button) => closeButton = button}>{shown()?.controls}</PdfTabHeader>
      </Show>
      <main class={styles.Body}>
        <Show when={shown()} keyed fallback={
          <Show when={state() === 'gone'} fallback={<PdfLoading class={styles.Center} />}>
            <div class={styles.Center} role="alert">{i18n('InAppBrowser.PdfTabGone')}</div>
          </Show>
        }>
          {(shown) => shown.viewer.element}
        </Show>
      </main>
    </>
  );
}

// * the Dark-Mode toggle of the menu, as the app's main menu has it: one item, its text saying where it goes as the theme
// * is now - whatever changed it (this tab, the app's tabs), with the menu open, or shown again as it stood while closing
// * (ButtonMenuToggle) - and the new theme spreading from its icon. Made inside what shows the file, and let go of with it
function darkModeMenuButton(switchTheme: SwitchTheme): ButtonMenuItemOptionsVerifiable {
  const text = new I18n.IntlElement();
  const update = () => text.compareAndUpdate({key: themeController.isNight() ? 'DisableDarkMode' : 'EnableDarkMode'});
  update();
  rootScope.addEventListener('theme_changed', update);
  onCleanup(() => rootScope.removeEventListener('theme_changed', update));

  return {
    icon: 'darkmode',
    textElement: text.element,
    onClick: (e) => {
      const icon = (e.target as Element).closest('.btn-menu-item')?.querySelector('.tgico');
      const middle = icon && getRectMiddle(icon.getBoundingClientRect());
      switchTheme(middle && {x: middle.clientX, y: middle.clientY});
    }
  };
}

// * the bar's Search, while the document can be searched: one that fails takes it away, and the keyboard it held goes
// * to what can still be done with the file (its Download, in the viewer)
function PdfTabSearchButton(props: {viewer: ReturnType<typeof createPdfViewer>}) {
  let button: HTMLButtonElement;
  onCleanup(() => {
    // * (once the failed document's own controls are in)
    if(Modes.a11y && button === document.activeElement) queueMicrotask(() => props.viewer.focusDocument());
  });

  return (
    <ButtonIconTsx
      ref={button}
      icon="search"
      aria-label={I18n.format('Search', true)}
      onClick={() => props.viewer.toggleSearch(true)}
    />
  );
}

// * the file in its viewer, and what the bar has for it (its name, its search and its menu), made inside what shows it
function makePdfTabDocument(file: PdfTabFile, switchTheme: SwitchTheme) {
  // * the file let go of (the page on its way out): its menu and a link's question go with it, and nothing of it is saved
  // * any more
  let cleared = false;
  onCleanup(() => {
    cleared = true;
    contextMenuController.close();
    destroyPopups();
  });

  const viewer = createPdfViewer({
    loadFile: () => Promise.resolve(file.blob),
    title: file.title,
    onDownload: () => {
      if(cleared) return;
      saveBlobAs(file.blob, file.fileName);
      if(file.ipRevealing) warnOfSavedIpRevealing();
    }
  });

  // * the document failed under the open menu: its zoom does nothing any more, and the menu goes (made anew at its next
  // * open, without it)
  createEffect(on(viewer.isReadable, (readable) => !readable && contextMenuController.close(), {defer: true}));

  // * the keyboard into the document, as one opened from the keyboard in the app - unless it is on the bar already
  // * (taken there while the file came)
  if(Modes.a11y) onMount(() => {
    const focused = document.activeElement;
    if(!focused || focused === document.body) viewer.focusDocument();
  });

  const controls = (
    <>
      <h1 class={styles.Title} dir="auto">{file.title}</h1>
      <Show when={viewer.isReadable()}>
        <PdfTabSearchButton viewer={viewer} />
      </Show>
      <ButtonMenuToggleTsx
        direction="bottom-left"
        canOpen={() => !cleared}
        buttons={[
          viewer.zoomMenuButton,
          darkModeMenuButton(switchTheme),
          viewer.downloadMenuButton
        ]}
      />
    </>
  );

  return {viewer, controls};
}
