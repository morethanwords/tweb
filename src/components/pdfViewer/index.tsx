/*
 * A PDF in the in-app browser, the way Telegram for iOS shows one: pages fitted to the panel, a
 * page counter while scrolling, search, links, zoom — and nothing that edits. The rendering happens in
 * a sandboxed frame (jail.ts, frame.ts); this side owns the UI around it and answers the frame.
 */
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
// * how long the frame has to say it took its start, and to draw the first page: one that does not (blocked, broken, a
// * file it waits for that never comes) shows the Download button
const START_TIMEOUT = 15000;
const RENDER_TIMEOUT = 60000;
// * how long a document may stay out of sight before its frame goes, with all it holds (the worker, the pages drawn)
const SUSPEND_AFTER = 30000;
// * the one document out of sight that keeps its frame (for its 30 s): another going out of sight takes its place, and it
// * lets go at once — several large files opened one after another hold no more than two renderers
let hiddenLive: {suspend: () => void, inSight: () => boolean};
const log = logger('PDF');

const getBackground = () => getComputedStyle(document.documentElement).getPropertyValue('--background-color').trim();

export default function createPdfViewer(props: {
  // * the file, at every load of the document: nothing of it is held here between loads (files.ts keeps it a while)
  loadFile: () => Promise<Blob>,
  title: string,
  onDownload: () => void,
  // * whether the reader can see it: out of sight long enough, the document loads again where the reader was once shown
  isShown?: () => boolean,
  // * Escape pressed in the document, where the app's window never hears it, and nothing there took it
  onEscape?: () => void
}) {
  const [state, setState] = createSignal<'loading' | 'ready' | 'error'>('loading');
  const [pages, setPages] = createSignal(0);
  const [page, setPage] = createSignal(1);
  const [counterVisible, setCounterVisible] = createSignal(false);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [found, setFound] = createSignal<PdfFindCount>();
  const [scale, setScale] = createSignal(1);
  // * the zoom is the reader's own, not the fitted one: a frame that loads again keeps it, and the place
  let ownScale = false, view: PdfViewPosition;
  // * what the frame takes this viewer's `init` by (PdfFrameInit)
  const token = makePdfToken();
  const [jailHtml] = createResource(() => getPdfJailHtml(props.title, token));

  // fetched alongside the frame and handed over without a copy, so kept by nobody once it is
  // there: a frame that loads again (moved in the DOM) fetches it again, from the HTTP cache
  let codePromise: ReturnType<typeof fetchPdfViewerCode>, codeAbort: AbortController;
  const fetchCode = () => fetchPdfViewerCode((codeAbort = new AbortController()).signal);
  const takeCode = () => {
    const promise = codePromise || fetchCode();
    codePromise = undefined;
    return promise;
  };
  // * a fetch of it no load waits for any more (the document failed, let go of, closed, or loading anew) is called off
  const abortCode = () => {
    codeAbort?.abort();
    codeAbort = codePromise = undefined;
  };

  let frameElement: HTMLIFrameElement, bodyElement: HTMLDivElement;

  // * out of sight too while the document the app is in is (another tab of the browser, a window minimized); a PiP
  // * window shown keeps it in sight, whatever its tab
  const isAppDocumentShown = () => getAppWindow().document.visibilityState !== 'hidden';
  const [appDocumentShown, setAppDocumentShown] = createSignal(isAppDocumentShown());
  const onVisibilityChange = () => setAppDocumentShown(isAppDocumentShown());
  onCleanup(bindActiveWindowListener((win) => win.document, 'visibilitychange', onVisibilityChange));
  onCleanup(onAppWindowChange(onVisibilityChange));

  // * nothing loads before the document is first shown (one gone in behind another page waits to be selected)
  const [live, setLive] = createSignal(false);
  let cancelSuspend: () => void, keyboardWasIn = false, everShown = false;
  // * the frame let go of, with all it holds; what it shows once it is back, until the pages are drawn again
  const suspend = () => {
    cancelSuspend?.();
    cancelSuspend = undefined;
    leaveHiddenLive();
    // * the keyboard it held goes back into it once it is drawn again, if nothing else has taken it by then
    keyboardWasIn ||= !!frameElement && frameElement.ownerDocument.activeElement === frameElement;
    setLive(false);
    if(state() !== 'error') { // * (a failed one has let go already, and keeps its Download)
      // * the load in progress, if any, goes with the frame: its deadlines too
      clearDeadlines();
      abortCode();
      closePort();
      setState('loading');
    }
  };

  // * (a memo: switching between other tabs while this one is out of sight changes nothing of it, nor its deadline)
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
        codePromise = fetchCode(); // * alongside the frame's own start
        codePromise.catch(noop);
      }

      setLive(true);
      warnings.forEach((state, key) => state === 'pending' && warn(key));
      // * a zoom or a search asked while it was out of sight, its document drawn and kept: made now (pdf.js lays out no
      // * document it cannot see: a zoom would keep the reader's old offset over grown pages, a search take them nowhere)
      if(state() === 'ready') {
        makeZoomSteps();
        // * (that query's match only, while it is still the one searched and in the field)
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
    } else if(everShown && live() && state() !== 'error') { // * (a failed one holds no renderer: it has let go already)
      // * (not the one taking this one's place in sight, whose own change may come after this one's)
      const previous = hiddenLive;
      hiddenLive = hiddenLiveEntry;
      if(previous && !previous.inSight()) previous.suspend();
      cancelSuspend = setAppWindowTimeout(suspend, SUSPEND_AFTER);
    }
  }));

  // * a move into or out of a PiP window loads the frame again: the keyboard it held goes back into it once drawn. One
  // * out of sight lets go of it now instead — loaded again hidden it draws nothing, and its deadline would fail it; its
  // * suspension's own timer would die with a PiP window closing too
  onCleanup(onBeforeAppWindowChange(() => {
    // * the focus on the viewer's own controls (the search bar, the loading region, Download), which the move made right
    // * after this drops, is given back in the window it goes to; the frame's, which loads again, once it is drawn
    const focused = element.ownerDocument.activeElement as HTMLElement;
    if(Modes.a11y && focused !== frameElement && element.contains(focused)) {
      queueMicrotask(() => refocusIfLost(focused));
    }

    // * (the page counter's timer would go with a PiP window closing: it goes now, and the frame shows it again once moved)
    cancelCounterTimeout?.();
    setCounterVisible(false);
    if(live() && !inSight()) {
      suspend();
    } else {
      keyboardWasIn ||= !!frameElement && frameElement.ownerDocument.activeElement === frameElement;
      // * the frame there is about to load again: nothing it says from now on is waited for (a `rendered` it had sent
      // * would take a search or a zoom asked meanwhile — a field's pending one, made as the move begins — to a frame on
      // * its way out), and what is asked waits for the next one
      if(live() && state() !== 'error') {
        clearDeadlines();
        closePort();
        setState('loading');
      }
    }
  }));

  // * matchFoundOutOfSight: the query a match was taken to while out of sight (gone to when shown)
  let port: MessagePort, portAbort: AbortController, matchFoundOutOfSight: string;
  const post = (message: PdfHostMessage, transfer: Transferable[] = []) => {
    port?.postMessage(message, transfer);
  };
  // * the frame's port let go of, and the assets it asked for that are still on their way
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

  // * (the deadlines run in the window the app is in: the tab's own is held back while the client is in a PiP window)
  let cancelStartTimeout: () => void, cancelRenderTimeout: () => void;
  // * what the document leaves out, told once for the viewer however often it loads again, and while it is in sight (the
  // * warning names no file: one that comes behind another page waits for its own to be shown)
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
  // * a page pdf.js could not load or draw, or what it needed to draw one (a character map, a font, a decoder)
  const partLeftOut = () => warn('InAppBrowser.PdfPartLeftOut');
  const clearDeadlines = () => {
    cancelStartTimeout?.();
    cancelRenderTimeout?.();
  };
  // * how many times the frame has loaded: a load after the first (a move into a PiP window, a document let go of
  // * out of sight) puts the reader back where they were
  let loads = 0;

  // * the frame and its work let go of, the file kept for Download
  const fail = () => {
    abortCode();
    closePort();
    setState('error');
    // * nothing to search any more: the bar goes, its focus to Download
    if(searchOpen()) {
      toggleSearch(false);
    }

    // * focus left on the document on its way (a search closed meanwhile), or the keyboard it held when it loaded again
    // * (a PiP move), goes to what can still be done with it, if nothing else has taken it
    if(Modes.a11y && (bodyElement.ownerDocument.activeElement === bodyElement || (keyboardWasIn && isFocusWithinOrLost(element)))) {
      downloadButton.focus();
    }

    keyboardWasIn = false;
  };

  // * the query the frame was last asked to search for: the counts of another are an earlier search's, late. Its last
  // * count is kept, for the field typed back to it before the wait is over (nothing is asked again then)
  let searchQuery = '', searchQueryFound: PdfFindCount;
  // * a query in the field: the result buttons search it, even with no count shown (a reload lets the reader resume so)
  const [hasQuery, setHasQuery] = createSignal(false);
  // * a search asked for while no document could take it (loading, or loading again): made once it is drawn, in the
  // * direction it was asked in
  let searchAsked: {again?: boolean, previous?: boolean};
  const find = (query: string, again?: boolean, previous?: boolean) => {
    setHasQuery(!!inputSearch.value);
    if(query !== searchQuery) {
      searchQuery = query;
      searchQueryFound = matchFoundOutOfSight = undefined;
      setFound(undefined); // * another query's count, until this one's comes
    }

    // * (made once the document is drawn, and in sight: a search typed as its tab was left goes when it is back)
    if(state() !== 'ready' || !inSight()) {
      searchAsked = {again, previous};
      return;
    }

    post({type: 'find', query, again, previous});
  };

  // * steps of zoom asked for while there was no document to take them (loading, or out of sight and let go of):
  // * made once it is drawn
  let zoomSteps = 0;
  const zoom = (bigger: boolean) => {
    if(state() === 'error') {
      return; // * (asked from a menu opened before it failed)
    } else if(state() === 'ready' && inSight()) {
      post({type: 'zoom', bigger});
    } else {
      zoomSteps += bigger ? 1 : -1; // * (from a background tab's menu too)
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

      // * answered to the frame that asked: one loaded since (a move into a PiP window) counts its requests anew
      case 'asset': {
        const {id} = message;
        const requestPort = port, {signal} = portAbort;
        fetchPdfAsset(message.kind, String(message.filename), signal)
        .catch((): ArrayBuffer => {
          // * one pdf.js draws with, which it does without then (a note's icon only looks plain)
          if(!signal.aborted && message.kind !== 'imageResourcesPath') partLeftOut();
          return undefined;
        })
        .then((data) => signal.aborted || requestPort.postMessage({type: 'asset', id, data} satisfies PdfHostMessage, data ? [data] : []));
        break;
      }

      // * (with the page it is on: a place not put back leaves it on the first, which pdf.js tells of no change to)
      case 'ready':
        setPages(Math.max(0, message.pages | 0));
        setPage(Math.max(1, message.page | 0));
        break;

      case 'rendered':
        cancelRenderTimeout?.();
        if(state() === 'error') { // * one the frame told of before, which a page drawn does not undo
          break;
        }

        setState('ready');
        // * focus left on the document while it was on its way (a search closed meanwhile), or the keyboard it held when
        // * it was let go of out of sight, goes into it — if nothing has taken it since: the search field opened meanwhile
        // * keeps it
        if(Modes.a11y && (bodyElement.ownerDocument.activeElement === bodyElement || (keyboardWasIn && isFocusWithinOrLost(bodyElement)))) {
          frameElement?.focus();
          post({type: 'focus'});
        }

        keyboardWasIn = false;

        // * a search asked for while the document loaded (typed, or the reader's Enter) is made now. One only left open
        // * over a place restored waits for the reader's Enter, which searches from there: made now, it would take the
        // * reader to a match elsewhere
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

      // * once for the document: its pages are shown all the same, less that image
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

      // only right after the user pressed something: a frame that runs code of its own could
      // ask for a link at any moment (it still has to get past the question before it opens).
      // Pressed in the window the frame is in, which is a PiP window while the client is in one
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

      // * of the query searched: kept, and shown while it is the one in the field (a reply of it can come while the next is
      // * typed, which may come back to it)
      case 'found':
        if(searchQuery && message.query === searchQuery) {
          searchQueryFound = {current: message.current | 0, total: message.total | 0};
          // * (a match selected out of sight is one pdf.js could not take the reader to: gone to when shown — a count of the
          // * pages searched since is no new match)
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
      fail(); // * the jail came up without the viewer in it
      return;
    }

    ++loads;
    matchFoundOutOfSight = undefined; // * (a frame loaded again searches again, or not, on its own)
    // * a load before this one still fetching the code is over: its fetch goes (this one's own, made ahead, stays)
    if(!codePromise) {
      abortCode();
    }

    closePort();
    portAbort = new AbortController();
    const channel = new MessageChannel();
    const loadPort = port = channel.port1;
    port.onmessage = onFrameMessage;
    setState('loading');

    // * a load the frame has had since (a move into or out of a PiP window), or the viewer's end, supersedes this one
    const isSuperseded = () => port !== loadPort;
    // * the first page drawn (`rendered`) in time from the file's coming, the fetch of the viewer's code included, and the
    // * start taken (`started`) in time from the `init`: or the Download button shows, and what comes later is not waited for
    const giveUp = (what: string) => {
      if(!isSuperseded() && state() !== 'error') {
        log.warn('the viewer did not ' + what);
        fail();
      }
    };
    clearDeadlines();
    try {
      // * the file first, with no deadline: let go of a while ago, it comes again from the cache, or from the network
      const file = await props.loadFile();
      if(isSuperseded() || state() === 'error') {
        return;
      }

      cancelRenderTimeout = setAppWindowTimeout(() => giveUp('draw the first page'), RENDER_TIMEOUT);
      // * the file read into memory only once the code is there: a fetch that hangs holds no copy of it
      const code = await takeCode();
      if(isSuperseded() || state() === 'error') {
        return;
      }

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
    // * the way out of the search on a touch screen, which has no Escape
    arrowBack: true,
    onBack: () => toggleSearch(false),
    onChange: (query) => find(query)
  });
  inputSearch.container.classList.add(styles.SearchInput);
  // * the next or the previous match: of the query typed just now too, not searched again from the start after it
  const findAgain = (previous: boolean) => {
    inputSearch.clearTimeout(false);
    if(inputSearch.value) {
      find(inputSearch.value, true, previous);
    } else {
      find(''); // * the field emptied just now: the search goes, as it would have after the wait
    }
  };
  inputSearch.input.addEventListener('input', () => {
    setHasQuery(!!inputSearch.value);
    // * another query's count goes (its "no results" too); the one searched comes back when the field is typed back to it
    setFound(inputSearch.value === searchQuery ? searchQueryFound : undefined);
  });
  inputSearch.input.addEventListener('keydown', (e) => {
    if(e.key === 'Enter' && !isImeKeyEvent(e)) {
      e.preventDefault();
      findAgain(e.shiftKey);
    }
  });

  // * Escape in the search bar closes the search (and goes no further: escapeInViewer below)
  let searchBar: HTMLDivElement;
  const isSearchFocused = () => searchOpen() && !!searchBar?.contains(searchBar.ownerDocument.activeElement);
  const onSearchKeyDown = (e: KeyboardEvent) => {
    // * not while an input method has the key: its Escape and Enter are its own
    if(e.key === 'Escape' && !isImeKeyEvent(e)) {
      e.preventDefault();
      toggleSearch(false);
    }
  };

  // * the keyboard into the document: into the frame and within it to the pages; while it loads, onto the region it
  // * comes in, which hands it on once the pages are drawn; a failed one, to its Download button. The frame's own focus
  // * alone leaves the keyboard on nothing that scrolls in some browsers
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
        focusDocument(); // * back to the document the search was in
      }
    }
  };

  // * Escape anywhere in the viewer (its frame, its loading region, its Download, its search bar) is the viewer's: an open
  // * search first, then its opener's (onEscape). The app's navigation, which hears the key first, leaves it alone then,
  // * but for the one the viewer passes on — not the screen behind the browser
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
    if(e.key === 'Escape' && !e.defaultPrevented && !isImeKeyEvent(e)) { // * (the search bar's own takes its first)
      e.preventDefault();
      escapeInViewer();
    }
  };
  onCleanup(appNavigationController.registerEscapeHandler(() => passingEscape || !element.contains(element.ownerDocument.activeElement)));
  onCleanup(() => {
    cancelCounterTimeout?.();
    clearDeadlines();
    cancelSuspend?.();
    leaveHiddenLive(); // * (it would hold the closed document)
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
            // * unseen while it loads (pdf.js measures it, so it keeps its place), and kept out of Tab's way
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

  // * a document shown, or on its way: one that failed is not searched or zoomed, only downloaded
  // * (a memo: it changes as the document fails, not at every step of its loading - what follows it, a menu closed by
  // * it among them, follows that alone)
  const isReadable = createMemo(() => state() !== 'error');

  // * the items of the menu of the page it is in (the in-app browser's tab, a tab of its own): the zoom's "A 100% A",
  // * while the document can take it, and its Download
  const zoomMenuButton: ButtonMenuItemOptionsVerifiable = {...scaleMenuButton({scale, onChange: zoom}), verify: isReadable};
  // * (and out of a menu made while it could, the document failing as it opens: verify is asked as a menu is made only)
  createEffect(() => zoomMenuButton.element.classList.toggle('hide', !isReadable()));
  const downloadMenuButton: ButtonMenuItemOptionsVerifiable = {
    icon: 'download',
    text: 'MediaViewer.Context.Download',
    onClick: () => props.onDownload()
  };

  return {element, toggleSearch, scale, zoom, focusDocument, isReadable, inSight, zoomMenuButton, downloadMenuButton};
}

/** The spinner a document's place shows while it loads, told as loading */
export function PdfLoading(props: {class: string, id?: string}) {
  return (
    <div id={props.id} class={props.class} role="status" aria-label={I18n.format('Loading', true)}>
      {putPreloader(undefined, true)}
    </div>
  );
}
