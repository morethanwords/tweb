import {createEffect, createMemo, createResource, createSignal, createUniqueId, on, onCleanup, Show} from 'solid-js';
import styles from '@components/pdfViewer/pdfViewer.module.scss';
import getPdfJailHtml from '@components/pdfViewer/jail';
import {fetchPdfAsset, fetchPdfViewerCode} from '@components/pdfViewer/assets';
import {makePdfToken, type PdfFindCount, type PdfFrameInit, type PdfFrameMessage, type PdfHostMessage, type PdfViewPosition} from '@components/pdfViewer/protocol';
import scaleMenuButton from '@components/scaleMenuButton';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import InputSearch from '@components/inputSearch';
import {putPreloader} from '@components/putPreloader';
import Button from '@components/button';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import classNames from '@helpers/string/classNames';
import {logger} from '@lib/logger';
import Modes from '@config/modes';
import noop from '@helpers/noop';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {isImeKeyEvent} from '@helpers/dom/isSendShortcutPressed';
import appNavigationController from '@components/appNavigationController';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange, onBeforeAppWindowChange, setAppWindowTimeout} from '@helpers/appWindow';
import {toastNew} from '@components/toast';
import {isFocusWithinOrLost, refocusIfLost} from '@helpers/dom/focusTrap';

const PAGE_COUNTER_TIMEOUT = 1500;
const START_TIMEOUT = 15000;
const RENDER_TIMEOUT = 60000;
const SUSPEND_AFTER = 30000;
// the one document out of sight that keeps its frame (for SUSPEND_AFTER): another going out of sight takes its place and it lets go at once, so several large files hold no more than two renderers
let hiddenLive: {suspend: () => void, inSight: () => boolean};
const log = logger('PDF');

const getBackground = () => getComputedStyle(document.documentElement).getPropertyValue('--background-color').trim();

export default function createPdfViewer(props: {
  loadFile: () => Promise<Blob>,
  title: string,
  onDownload: () => void,
  isShown?: () => boolean,
  onEscape?: () => void
}) {
  const [state, setState] = createSignal<'loading' | 'ready' | 'error'>('loading');
  const [pages, setPages] = createSignal(0);
  const [page, setPage] = createSignal(1);
  const [counterVisible, setCounterVisible] = createSignal(false);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [found, setFound] = createSignal<PdfFindCount>();
  const [scale, setScale] = createSignal(1);
  let ownScale = false, view: PdfViewPosition;
  const token = makePdfToken();
  const [jailHtml] = createResource(() => getPdfJailHtml(props.title, token));

  // handed over without a copy, so kept by nobody: a frame that loads again fetches it again, from the HTTP cache
  let codePromise: ReturnType<typeof fetchPdfViewerCode>, codeAbort: AbortController;
  const fetchCode = () => fetchPdfViewerCode((codeAbort = new AbortController()).signal);
  const takeCode = () => {
    const promise = codePromise || fetchCode();
    codePromise = undefined;
    return promise;
  };
  const abortCode = () => {
    codeAbort?.abort();
    codeAbort = codePromise = undefined;
  };

  let frameElement: HTMLIFrameElement, bodyElement: HTMLDivElement;

  // out of sight too while the app's document is (another browser tab, a minimized window); a shown PiP window keeps it in sight
  const isAppDocumentShown = () => getAppWindow().document.visibilityState !== 'hidden';
  const [appDocumentShown, setAppDocumentShown] = createSignal(isAppDocumentShown());
  const onVisibilityChange = () => setAppDocumentShown(isAppDocumentShown());
  onCleanup(bindActiveWindowListener((win) => win.document, 'visibilitychange', onVisibilityChange));
  onCleanup(onAppWindowChange(onVisibilityChange));

  const [live, setLive] = createSignal(false);
  let cancelSuspend: () => void, keyboardWasIn = false, everShown = false;
  const suspend = () => {
    cancelSuspend?.();
    cancelSuspend = undefined;
    leaveHiddenLive();
    keyboardWasIn ||= !!frameElement && frameElement.ownerDocument.activeElement === frameElement;
    setLive(false);
    if(state() !== 'error') {
      clearDeadlines();
      abortCode();
      closePort();
      setState('loading');
    }
  };

  const inSight = createMemo(() => (props.isShown?.() ?? true) && appDocumentShown());
  const hiddenLiveEntry = {suspend, inSight};
  const leaveHiddenLive = () => {
    if(hiddenLive === hiddenLiveEntry) hiddenLive = undefined;
  };
  createEffect(on(inSight, (shown) => {
    cancelSuspend?.();
    cancelSuspend = undefined;
    leaveHiddenLive();
    if(shown) {
      if(!everShown) {
        everShown = true;
        codePromise = fetchCode();
        codePromise.catch(noop);
      }

      setLive(true);
      warnings.forEach((state, key) => state === 'pending' && warn(key));
      // a zoom or a search asked while it was out of sight is made now: pdf.js lays out no document it cannot see (a zoom would keep the old offset over grown pages, a search take them nowhere)
      if(state() === 'ready') {
        makeZoomSteps();
        if(matchFoundOutOfSight && matchFoundOutOfSight === searchQuery && inputSearch.value === searchQuery) {
          post({type: 'reveal'});
        }

        matchFoundOutOfSight = undefined;

        if(searchAsked) {
          const asked = searchAsked;
          searchAsked = undefined;
          find(inputSearch.value, asked.again, asked.previous);
        }
      }
    } else if(everShown && live() && state() === 'loading') {
      suspend(); // * a load not finished goes at once, to start again when shown: hidden, it draws nothing to finish by
    } else if(everShown && live() && state() !== 'error') {
      const previous = hiddenLive;
      hiddenLive = hiddenLiveEntry;
      // The previous hidden viewer may already be the visible tab before its own effect runs. Check its visibility before suspending it.
      if(previous && !previous.inSight()) previous.suspend();
      cancelSuspend = setAppWindowTimeout(suspend, SUSPEND_AFTER);
    }
  }));

  // a move into or out of a PiP window loads the frame again: one out of sight lets go of it now instead (loaded again hidden it draws nothing and its deadline would fail it; its suspension timer would die with a PiP window closing)
  onCleanup(onBeforeAppWindowChange(() => {
    const focused = element.ownerDocument.activeElement as HTMLElement;
    if(Modes.a11y && focused !== frameElement && element.contains(focused)) {
      queueMicrotask(() => refocusIfLost(focused));
    }

    cancelCounterTimeout?.();
    setCounterVisible(false);
    if(live() && !inSight()) {
      suspend();
    } else {
      keyboardWasIn ||= !!frameElement && frameElement.ownerDocument.activeElement === frameElement;
      // the frame there is about to load again: nothing it says from now on is waited for (a `rendered` it sent would take a search or a zoom asked meanwhile to a frame on its way out)
      if(live() && state() !== 'error') {
        clearDeadlines();
        closePort();
        setState('loading');
      }
    }
  }));

  let port: MessagePort, portAbort: AbortController, matchFoundOutOfSight: string;
  const post = (message: PdfHostMessage, transfer: Transferable[] = []) => {
    port?.postMessage(message, transfer);
  };
  const closePort = () => {
    port?.close();
    portAbort?.abort();
    port = portAbort = undefined;
  };

  let cancelCounterTimeout: () => void;
  const showCounter = () => {
    setCounterVisible(true);
    cancelCounterTimeout?.();
    cancelCounterTimeout = setAppWindowTimeout(() => setCounterVisible(false), PAGE_COUNTER_TIMEOUT);
  };

  let cancelStartTimeout: () => void, cancelRenderTimeout: () => void;
  // told once however often it loads again, and while in sight: the warning names no file, so one behind another page waits for its own to be shown
  const warnings = new Map<LangPackKey, 'pending' | 'told'>();
  const warn = (key: LangPackKey) => {
    if(warnings.get(key) === 'told') {
      return;
    } else if(!inSight()) {
      warnings.set(key, 'pending');
      return;
    }

    warnings.set(key, 'told');
    toastNew({langPackKey: key});
  };
  const partLeftOut = () => warn('InAppBrowser.PdfPartLeftOut');
  const clearDeadlines = () => {
    cancelStartTimeout?.();
    cancelRenderTimeout?.();
  };
  let loads = 0;

  const fail = () => {
    abortCode();
    closePort();
    setState('error');
    if(searchOpen()) {
      toggleSearch(false);
    }

    if(Modes.a11y && (bodyElement.ownerDocument.activeElement === bodyElement || (keyboardWasIn && isFocusWithinOrLost(element)))) {
      downloadButton.focus();
    }

    keyboardWasIn = false;
  };

  // the counts of another query are an earlier search's, late; its last count is kept for the field typed back to it before the wait is over
  let searchQuery = '', searchQueryFound: PdfFindCount;
  const [hasQuery, setHasQuery] = createSignal(false);
  let searchAsked: {again?: boolean, previous?: boolean};
  const find = (query: string, again?: boolean, previous?: boolean) => {
    setHasQuery(!!inputSearch.value);
    if(query !== searchQuery) {
      searchQuery = query;
      searchQueryFound = matchFoundOutOfSight = undefined;
      setFound(undefined);
    }

    if(state() !== 'ready' || !inSight()) {
      searchAsked = {again, previous};
      return;
    }

    post({type: 'find', query, again, previous});
  };

  let zoomSteps = 0;
  const zoom = (bigger: boolean) => {
    if(state() === 'error') {
      return;
    } else if(state() === 'ready' && inSight()) {
      post({type: 'zoom', bigger});
    } else {
      zoomSteps += bigger ? 1 : -1;
    }
  };
  const makeZoomSteps = () => {
    for(; zoomSteps; zoomSteps -= Math.sign(zoomSteps)) {
      post({type: 'zoom', bigger: zoomSteps > 0});
    }
  };

  // the frame is untrusted: every field is checked for its type before it is used
  const onFrameMessage = (e: MessageEvent<PdfFrameMessage>) => {
    const message = e.data;
    switch(message?.type) {
      case 'started':
        cancelStartTimeout?.();
        break;

      case 'asset': {
        const {id} = message;
        // Each frame load starts its asset IDs over. A late reply belongs on the port that requested it.
        const requestPort = port, {signal} = portAbort;
        fetchPdfAsset(message.kind, String(message.filename), signal)
        .catch((): ArrayBuffer => {
          if(!signal.aborted && message.kind !== 'imageResourcesPath') partLeftOut();
          return undefined;
        })
        .then((data) => signal.aborted || requestPort.postMessage({type: 'asset', id, data} satisfies PdfHostMessage, data ? [data] : []));
        break;
      }

      case 'ready':
        setPages(Math.max(0, message.pages | 0));
        setPage(Math.max(1, message.page | 0));
        break;

      case 'rendered':
        cancelRenderTimeout?.();
        if(state() === 'error') {
          break;
        }

        setState('ready');
        if(Modes.a11y && (bodyElement.ownerDocument.activeElement === bodyElement || (keyboardWasIn && isFocusWithinOrLost(bodyElement)))) {
          frameElement?.focus();
          post({type: 'focus'});
        }

        keyboardWasIn = false;

        // one only left open over a place restored waits for the reader's Enter, which searches from there: made now it would take the reader to a match elsewhere
        if(inputSearch.value && (loads === 1 || searchAsked)) {
          find(inputSearch.value, searchAsked?.again, searchAsked?.previous);
        } else {
          searchQuery = '';
          searchQueryFound = undefined;
          setFound(undefined);
        }

        searchAsked = undefined;

        if(inSight()) {
          makeZoomSteps();
        }
        break;

      case 'page':
        setPage(Math.max(1, message.page | 0));
        showCounter();
        break;

      case 'view':
        if(message.page >= 1 && Number.isFinite(message.top) && Number.isFinite(message.left)) {
          view = {page: message.page | 0, top: +message.top, left: +message.left};
        }
        break;

      case 'scroll':
        showCounter();
        break;

      case 'imageLeftOut':
        warn('InAppBrowser.PdfImageLeftOut');
        break;

      case 'pageFailed':
        partLeftOut();
        break;

      case 'scale':
        if(message.scale > 0) {
          setScale(+message.scale);
          ownScale = !message.auto;
        }
        break;

      // only right after the user pressed something: a frame that runs code of its own could ask for a link at any moment (it still has to get past the question). Pressed in the window the frame is in, a PiP window while the client is
      case 'link':
        if(typeof(message.url) === 'string' && (frameElement?.ownerDocument.defaultView ?? window).navigator.userActivation?.isActive !== false) {
          safeWindowOpen(message.url, {masked: true});
        }
        break;

      case 'escape':
        if(frameElement?.ownerDocument.activeElement === frameElement) {
          escapeInViewer();
        }
        break;

      case 'found':
        if(searchQuery && message.query === searchQuery) {
          searchQueryFound = {current: message.current | 0, total: message.total | 0};
          if(!inSight() && message.selected && searchQueryFound.current) matchFoundOutOfSight = searchQuery;
          if(inputSearch.value === searchQuery) {
            setFound(searchQueryFound);
          }
        }
        break;

      case 'error':
        cancelRenderTimeout?.();
        log.warn('the document did not open:', String(message.message));
        fail();
        break;
    }
  };

  const onJailLoad = async(e: Event) => {
    const frame = (e.currentTarget as HTMLIFrameElement).contentWindow?.frames[0];
    if(!frame) {
      fail();
      return;
    }

    ++loads;
    matchFoundOutOfSight = undefined;
    if(!codePromise) {
      abortCode();
    }

    closePort();
    portAbort = new AbortController();
    const channel = new MessageChannel();
    const loadPort = port = channel.port1;
    port.onmessage = onFrameMessage;
    setState('loading');

    const isSuperseded = () => port !== loadPort;
    const giveUp = (what: string) => {
      if(!isSuperseded() && state() !== 'error') {
        log.warn('the viewer did not ' + what);
        fail();
      }
    };
    clearDeadlines();
    try {
      const file = await props.loadFile();
      if(isSuperseded() || state() === 'error') {
        return;
      }

      // Start the render deadline after the file arrives. Reopening a released file can require a network download.
      cancelRenderTimeout = setAppWindowTimeout(() => giveUp('draw the first page'), RENDER_TIMEOUT);
      const code = await takeCode();
      if(isSuperseded() || state() === 'error') {
        return;
      }

      // Wait for the viewer code before copying the file into memory, so a stalled code fetch holds no extra copy of the PDF.
      const data = await file.arrayBuffer();
      if(isSuperseded() || state() === 'error') {
        return;
      }

      const init: PdfFrameInit = {
        type: 'init',
        token,
        ...code,
        data,
        background: getBackground(),
        a11y: Modes.a11y,
        view,
        scale: ownScale ? scale() : undefined
      };
      frame.postMessage(init, '*', [channel.port2, data, code.lib, code.viewer, code.worker, code.css]);
      cancelStartTimeout = setAppWindowTimeout(() => giveUp('start'), START_TIMEOUT); // * a message says nothing of whether it arrived
    } catch(err) {
      if(!isSuperseded()) {
        fail();
      }
    }
  };

  subscribeOn(rootScope)('theme_changed', () => post({type: 'theme', background: getBackground()}));

  const inputSearch = new InputSearch({
    placeholder: 'Search',
    debounceTime: 200,
    oldStyle: true,
    arrowBack: true,
    onBack: () => toggleSearch(false),
    onChange: (query) => find(query)
  });
  inputSearch.container.classList.add(styles.SearchInput);
  const findAgain = (previous: boolean) => {
    inputSearch.clearTimeout(false);
    if(inputSearch.value) {
      find(inputSearch.value, true, previous);
    } else {
      find('');
    }
  };
  inputSearch.input.addEventListener('input', () => {
    setHasQuery(!!inputSearch.value);
    setFound(inputSearch.value === searchQuery ? searchQueryFound : undefined);
  });
  inputSearch.input.addEventListener('keydown', (e) => {
    if(e.key === 'Enter' && !isImeKeyEvent(e)) {
      e.preventDefault();
      findAgain(e.shiftKey);
    }
  });

  let searchBar: HTMLDivElement;
  const isSearchFocused = () => searchOpen() && !!searchBar?.contains(searchBar.ownerDocument.activeElement);
  const onSearchKeyDown = (e: KeyboardEvent) => {
    if(e.key === 'Escape' && !isImeKeyEvent(e)) {
      e.preventDefault();
      toggleSearch(false);
    }
  };

  // into the frame and within it to the pages; while it loads, onto the region it comes in; a failed one, to its Download button. The frame's own focus alone leaves the keyboard on nothing that scrolls in some browsers
  const focusDocument = () => {
    if(state() === 'ready') {
      frameElement?.focus();
      post({type: 'focus'});
    } else if(state() === 'error') {
      downloadButton.focus();
    } else {
      bodyElement.focus();
    }
  };

  // the default is resolved in the body: the minifier can bind a name read in a default to the wrong symbol
  const toggleSearch = (open?: boolean) => {
    open ??= !searchOpen();
    const hadFocus = isSearchFocused();
    setSearchOpen(open);
    if(open) {
      inputSearch.input.focus();
    } else {
      inputSearch.onClearClick();
      if(Modes.a11y && hadFocus) {
        focusDocument();
      }
    }
  };

  // Escape anywhere in the viewer is the viewer's: an open search first, then its opener's (onEscape); the app's navigation, which hears the key first, leaves it alone but for the one the viewer passes on
  let passingEscape = false;
  const escapeInViewer = () => {
    if(searchOpen()) {
      toggleSearch(false);
    } else if(props.onEscape) {
      passingEscape = true;
      try {
        props.onEscape();
      } finally {
        passingEscape = false;
      }
    }
  };
  const onViewerKeyDown = (e: KeyboardEvent) => {
    if(e.key === 'Escape' && !e.defaultPrevented && !isImeKeyEvent(e)) {
      e.preventDefault();
      escapeInViewer();
    }
  };
  onCleanup(appNavigationController.registerEscapeHandler(() => passingEscape || !element.contains(element.ownerDocument.activeElement)));
  onCleanup(() => {
    cancelCounterTimeout?.();
    clearDeadlines();
    cancelSuspend?.();
    leaveHiddenLive();
    abortCode();
    inputSearch.remove();
    closePort();
  });

  const loadingId = createUniqueId();
  const downloadButton = Button('btn-primary btn-color-primary', {text: 'MediaViewer.Context.Download'});
  downloadButton.addEventListener('click', () => props.onDownload());

  const element = (
    <div class={styles.PdfViewer} onKeyDown={onViewerKeyDown}>
      <Show when={searchOpen()}>
        <div ref={searchBar} class={styles.Search} onKeyDown={onSearchKeyDown}>
          {inputSearch.container}
          <div class={styles.SearchResults}>
          {/* in place while the search is open, empty between counts: a status put in with its words is not always read */}
          <span class={styles.SearchCount} role="status" aria-live="polite">
            {found() && (found().total ? I18n.format('Of', true, [found().current, found().total]) : I18n.format('NoResult', true))}
          </span>
          <ButtonIconTsx
            icon="up"
            aria-label={I18n.format('Chat.Search.PreviousResult', true)}
            disabled={!hasQuery() || found()?.total === 0}
            onClick={() => findAgain(true)}
          />
          <ButtonIconTsx
            icon="down"
            aria-label={I18n.format('Chat.Search.NextResult', true)}
            disabled={!hasQuery() || found()?.total === 0}
            onClick={() => findAgain(false)}
          />
          </div>
        </div>
      </Show>
      {/* named by the document, and told to be loading while it is: the focus can be here then */}
      <div
        ref={bodyElement}
        class={styles.Body}
        role="group"
        aria-label={props.title}
        aria-busy={state() === 'loading'}
        aria-describedby={state() === 'loading' ? loadingId : undefined}
        tabIndex={Modes.a11y ? -1 : undefined}
      >
        <Show when={live() && state() !== 'error' && jailHtml()}>
          <iframe
            ref={frameElement}
            class={classNames(styles.Frame, state() !== 'ready' && styles.hidden)}
            inert={Modes.a11y && state() !== 'ready'}
            title={props.title}
            sandbox="allow-scripts"
            srcdoc={jailHtml()}
            onLoad={onJailLoad}
          />
        </Show>
        <Show when={pages() > 1}>
          <div class={classNames(styles.Counter, counterVisible() && styles.visible)} aria-hidden="true">
            {I18n.format('Of', true, [page(), pages()])}
          </div>
          {/* the same, told as the page changes (not as the view scrolls within one) */}
          <span class="sr-only" role="status">{I18n.format('InAppBrowser.PdfPageOf', true, [page(), pages()])}</span>
        </Show>
        <Show when={state() === 'loading'}>
          <PdfLoading id={loadingId} class={styles.Center} />
        </Show>
        <Show when={state() === 'error'}>
          <div class={styles.Center}>
            <div class={styles.Error} role="alert">{i18n('Error.AnError')}</div>
            {downloadButton}
          </div>
        </Show>
      </div>
    </div>
  ) as HTMLElement;

  const isReadable = createMemo(() => state() !== 'error');

  const zoomMenuButton: ButtonMenuItemOptionsVerifiable = {...scaleMenuButton({scale, onChange: zoom}), verify: isReadable};
  // out of a menu made while it could, the document failing as it opens: verify is asked as a menu is made only
  createEffect(() => zoomMenuButton.element.classList.toggle('hide', !isReadable()));
  const downloadMenuButton: ButtonMenuItemOptionsVerifiable = {
    icon: 'download',
    text: 'MediaViewer.Context.Download',
    onClick: () => props.onDownload()
  };

  return {element, toggleSearch, scale, zoom, focusDocument, isReadable, inSight, zoomMenuButton, downloadMenuButton};
}

export function PdfLoading(props: {class: string, id?: string}) {
  return (
    <div id={props.id} class={props.class} role="status" aria-label={I18n.format('Loading', true)}>
      {putPreloader(undefined, true)}
    </div>
  );
}
