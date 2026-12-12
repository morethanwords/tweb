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

const OPENER_ANSWER_TIMEOUT = 3000;
const WATCHED_CHECK_INTERVAL = 2000;

const THEME_SETTINGS = ['theme', 'themes', 'increaseContrast'] as const;

type SwitchTheme = (coordinates?: {x: number, y: number}) => void;
type PdfTabFile = PdfTabFileInfo & {blob: Blob};

export async function startPdfTab() {
  // nothing here talks to Telegram; what a shared piece asks of the managers waits for a worker this page never has
  rootScope.managers = getProxiedManagers();

  // the theme and the language the app keeps, the theme also as changed in the app's tabs until the reader picks one for this tab; never the one the app's next start paints first
  themeController.isAppTheme = false;
  let ownTheme = false;
  setAppSettingsSilent(await commonStateStorage.get('settings') ?? SETTINGS_INIT);
  themeController.setThemeListener();
  listenSettingsWrittenElsewhere(async() => {
    const stored = await commonStateStorage.get('settings', false);
    if(!stored) return;
    const settings = ownTheme ? {...stored, theme: appSettings.theme} : stored;
    const themeChanged = THEME_SETTINGS.some((key) => !deepEqual(settings[key], appSettings[key]));
    setAppSettingsSilent(settings);
    if(themeChanged) themeController.setTheme();
  });
  await I18n.getCacheLangPackAndApply();

  const switchTheme: SwitchTheme = (coordinates) => {
    ownTheme = true;
    setAppSettingsSilent('theme', themeController.getSwitchedThemeName());
    themeController.setTheme(coordinates);
  };

  setLinkHandler('showMaskedAlert', (anchor: HTMLAnchorElement) => confirmOpenLink(anchor));

  const container = document.createElement('div');
  container.classList.add(styles.PdfTab);
  document.body.append(container);
  render(() => <PdfTab token={location.hash.slice(1)} switchTheme={switchTheme} />, container);
}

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
  const [state, setState] = createSignal<'waiting' | 'loading' | 'shown' | 'gone'>('waiting');
  // the tab that opened this one cut the link back (window.opener), so no page this tab shows reaches the app's tab through it (reverse tabnabbing);
  // this page loaded again hears nothing from it and says the file is not there
  const [opener, setOpener] = createSignal<Window>();
  const post = (message: PdfTabMessage) => opener()?.postMessage(message, location.origin);
  const defaultTitle = document.title;

  const reducedMotion = useReducedMotion();
  createEffect(() => {
    reducedMotion();
    applyAnimationLevelClasses(liteMode.getAnimationLevel());
  });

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

  let revoked = false;

  const upChannel = createBroadcastChannelWrapper<PdfTabChannelEvents>(PDF_TAB_CHANNEL);
  onCleanup(() => upChannel.close());

  let answerTimeout: number;
  const ask = () => {
    clearTimeout(answerTimeout);
    if(revoked || !props.token) {
      setState('gone');
      return;
    }

    (window as any)[PDF_TAB_TOKEN_KEY] = props.token;
    setState('waiting');
    upChannel.emit('up', props.token);
    post({type: 'pdfTabHello', token: props.token});
    answerTimeout = window.setTimeout(() => state() === 'waiting' && setState('gone'), OPENER_ANSWER_TIMEOUT);
  };

  let closeButton: HTMLButtonElement;
  const clear = () => {
    clearTimeout(answerTimeout);
    const keyboardIn = Modes.a11y && !!file() && document.activeElement !== document.body;
    setFile(undefined);
    document.title = defaultTitle;
    tellInUse();
    if(keyboardIn) queueMicrotask(() => document.activeElement === document.body && closeButton?.focus());
  };

  const drop = () => {
    clear();
    setState('gone');
    tellInUse();
  };

  // the back/forward cache would keep a page whose file nothing closes any more: it is let go of on the way out
  subscribeOn(window)('pagehide', drop);

  // anything that starts every tab of the app again (a sign-out, a lock): the file goes - told here too, since the tab that opened this one may be
  // frozen. For good: nothing that tab says after it, nor an ask back from the back/forward cache, brings it back
  const mainChannel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
  onCleanup(() => mainChannel.close());
  const revoke = () => {
    revoked = true;
    drop();
  };
  listenSlotsMovedElsewhere(mainChannel, revoke);
  mainChannel.on('reload', (payload) => {
    if(!isReloadForThisBuild(payload)) return;
    revoke();
    window.close();
  });

  const isWatched = () => {
    const tab = opener();
    try {
      return !!tab && !tab.closed && !!(tab as any)[PDF_TAB_WATCHED_KEY]?.has(props.token);
    } catch(err) {
      return false;
    }
  };
  const watch = window.setInterval(() => {
    if(opener() && (file() || state() !== 'gone') && !isWatched()) {
      drop();
    }

    tellInUse();
  }, WATCHED_CHECK_INTERVAL);
  onCleanup(() => clearInterval(watch));

  // the focus on the file here, or on its bytes on their way, is the app in use: its auto-lock waits. Told on the window's focus and blur, as the tab
  // is hidden or shown and at every look (WATCHED_CHECK_INTERVAL): the focus in the document's frame leaves this window with no blur of its own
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
  createEffect(on([file, state, opener], tellInUse, {defer: true}));
  subscribeOn(window)('pageshow', (e: PageTransitionEvent) => {
    if(e.persisted) ask();
  });

  ask();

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

function PdfTabSearchButton(props: {viewer: ReturnType<typeof createPdfViewer>}) {
  let button: HTMLButtonElement;
  onCleanup(() => {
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

function makePdfTabDocument(file: PdfTabFile, switchTheme: SwitchTheme) {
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

  createEffect(on(viewer.isReadable, (readable) => !readable && contextMenuController.close(), {defer: true}));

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
