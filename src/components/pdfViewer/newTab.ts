/*
 * A PDF read in the app, opened in a browser tab of its own at the reader's word: the app's page shows it there
 * (`@config/pdfTabPage`, tab.tsx) in the same sandboxed viewer - never the browser's own, which would show a stranger's
 * document as one of this origin. The tab takes the file from this tab, and lives no longer than this tab can watch over
 * it: it closes when the file's messages go or another account is shown (`keep`), when the app locks, and when this tab
 * goes.
 */
import {PDF_TAB_PARAM} from '@config/pdfTabPage';
import {isPdfTabMessage, makePdfToken, PDF_TAB_CHANNEL, PDF_TAB_TOKEN_KEY, PDF_TAB_WATCHED_KEY, type PdfTabChannelEvents, type PdfTabFileInfo, type PdfTabMessage} from '@components/pdfViewer/protocol';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import apiManagerProxy from '@lib/apiManagerProxy';
import noop from '@helpers/noop';
import rootScope from '@lib/rootScope';
import {isSessionLeaving, type AccountSession} from '@lib/accounts/getCurrentAccount';
import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController';

// * how often the tab is looked at: one closed by the reader, or taken elsewhere, is kept no more. Nothing it says on its
// * way out reaches this one as its own (its window is gone by then)
const CHECK_INTERVAL = 2000;
// * how long the tab's page has to come up: one that does not (its load failed - offline, say) is taken for not started,
// * and the press's file is not kept for it
const START_TIMEOUT = 30e3;

/**
 * Opens the file in a tab of its own, within the press that asks for it (a browser opens a tab for a press only). Tells
 * whether it did: a tab the browser blocks opens nothing.
 */
export default function openPdfInNewTab(options: PdfTabFileInfo & {
  // * the file, whenever the tab asks for it (opened, or back from the back/forward cache)
  loadFile: () => Promise<Blob>,
  // * the file on its way for this press, which the tab's page takes as it comes up - cancelled, nothing is shown
  pressed?: Promise<Blob>,
  // * the file's own life, told of the tab: handed what closes the tab, it gives back what forgets it
  keep?: (close: () => void) => () => void,
  // * the account session the file was pressed in: none is opened, nor handed over, once the tab is on its way to another
  session?: AccountSession,
  // * the tab's page did not come up (not in time, or another page stands in its place - the browser's error page): what
  // * it was opened for goes on without it (the file opened in the app). Not for one the reader closed
  onNotStarted?: () => void
}): boolean {
  // * nothing opened, nor handed over, once the account session is on its way out or the app has locked (it says so
  // * before its screen is up: `app_locked` comes before what is opened meanwhile listens)
  const isLeaving = () => (!!options.session && isSessionLeaving(options.session)) || !!PasscodeLockScreenController.getIsLocked();
  if(isLeaving()) {
    return false;
  }

  // * the page's own address with the flags it has (`?test=1` reads the test servers' storage), the tab's token after it
  const token = makePdfToken();
  const url = new URL(location.href);
  url.searchParams.set(PDF_TAB_PARAM, '1');
  url.hash = token;
  // * this window's, not the one the app is in: a PiP window closes with the app going back, and with it what the tab
  // * would answer to (links in a PiP window open from this one too: safeWindowOpen)
  const tab = window.open(url, '_blank');
  if(!tab) {
    return false;
  }

  // * no way back from the tab to this one, from its first moment: no page it shows - one the reader takes it to, even
  // * before the app's comes up there - can navigate the app's tab (reverse tabnabbing). The app's page there hears of
  // * this one from its first word
  // * (and its first document, before the app's page comes up there). Nor anything of this tab's own storage, which the
  // * browser copies into a tab opened this way: the passcode's key handed over for a reload among it (keyHandoff.ts) -
  // * the app's page there, which needs none, would take it in
  let blank: Document;
  try {
    tab.opener = null;
    blank = tab.document;
    tab.sessionStorage.clear();
  } catch(err) {}

  let closed = false, forget = noop;
  // * watched over: the tab looks for its token here (protocol.ts PDF_TAB_WATCHED_KEY)
  const watched: Set<string> = (window as any)[PDF_TAB_WATCHED_KEY] ??= new Set();
  watched.add(token);
  // * the tab with the focus is the app in use, as a tab of the app's own is: the auto-lock waits (a player's way). Not
  // * while this tab is frozen (a background one the browser freezes to save power): nothing here could let go of the
  // * hold then, the tab's blur and closing included - it is what the tab told last again once this one resumes
  let toldInUse = false, frozen = false, held = false;
  const hold = () => {
    const value = toldInUse && !frozen;
    if(held === value) return;
    held = value;
    apiManagerProxy.invokeVoid('toggleUninteruptableActivity', {activity: 'PdfTab:' + token, active: value});
  };
  const setInUse = (value: boolean) => {
    toldInUse = value;
    hold();
  };
  const onFreeze = () => {
    frozen = true;
    hold();
  };
  const onResume = () => {
    frozen = false;
    hold();
  };
  const post = (message: PdfTabMessage) => {
    if(!closed) tab.postMessage(message, location.origin);
  };

  // * the tab still shows this file: not closed, nor taken elsewhere by the reader (another site's page cannot be read).
  // * Till it is answered, its first document, about:blank, and its page coming up at its very address are its own;
  // * after it, the very page answered (one loaded again is another: it has heard nothing of this one - tab.tsx)
  let answered: Document;
  const isOurs = () => {
    try {
      return !tab.closed && (answered ?
        tab.document === answered :
        tab.document === blank || tab.location.href === url.href);
    } catch(err) {
      return false;
    }
  };
  // * the tab's page is up and listens: it marks its window with its token
  const isMarked = () => {
    try {
      return (tab as any)[PDF_TAB_TOKEN_KEY] === token;
    } catch(err) {
      return false;
    }
  };

  // * a tab whose page has not come up is let go of, and what it was opened for goes on without it. Closed if it is still
  // * at its address (none in time); another page in its place stays - the browser's error page, or the reader's own
  const notStarted = () => {
    const {onNotStarted} = options;
    const ours = isOurs(), closedByReader = tab.closed;
    leave();
    if(closedByReader) return;
    if(ours) tab.close();
    onNotStarted?.();
  };
  const watch = window.setInterval(() => {
    if(isOurs()) return;
    else if(!answered && !tab.closed) notStarted();
    else leave();
  }, CHECK_INTERVAL);
  // * the tab's page come up: it has marked its window, and says so on the site's channel (protocol.ts PDF_TAB_CHANNEL)
  const channel = createBroadcastChannelWrapper<PdfTabChannelEvents>(PDF_TAB_CHANNEL);
  channel.on('up', (upToken) => upToken === token && !answered && isMarked() && answer());
  const startTimeout = window.setTimeout(notStarted, START_TIMEOUT);
  const started = () => {
    clearTimeout(startTimeout);
    options.onNotStarted = undefined;
  };

  // * nothing more is said to it, nor kept for it
  const leave = () => {
    if(closed) return;
    closed = true;
    watched.delete(token);
    setInUse(false);
    clearInterval(watch);
    started();
    channel.close();
    answered = undefined;
    options.pressed = undefined;
    window.removeEventListener('message', onMessage);
    window.removeEventListener('pagehide', close);
    document.removeEventListener('freeze', onFreeze);
    document.removeEventListener('resume', onResume);
    rootScope.removeEventListener('app_locked', close);
    forget();
  };

  // * (a page the reader took the tab to is theirs: it stays)
  const close = () => {
    const ours = isOurs();
    leave();
    if(ours) tab.close();
  };

  // * the tab's page answered: up (its window marked), or back from the back/forward cache (it says hello)
  const answer = () => {
    started();
    try {
      answered = tab.document;
    } catch(err) {
      return;
    }

    if(isLeaving()) {
      post({type: 'pdfTabGone', token});
      return;
    }

    post({type: 'pdfTabLoading', token});
    const loading = options.pressed ?? options.loadFile();
    options.pressed = undefined; // * (taken by the page come up, the only one: one back from the cache loads it anew)
    loading.then((data) => {
      if(isLeaving()) {
        post({type: 'pdfTabGone', token});
        return;
      }

      // * (the page answered is not there any more: its file goes to no other)
      if(!isOurs()) {
        return;
      }

      post({
        type: 'pdfTabFile',
        token,
        data,
        title: options.title,
        fileName: options.fileName,
        ipRevealing: options.ipRevealing
      });
    }, () => post({type: 'pdfTabGone', token}));
  };

  const onMessage = (e: MessageEvent<PdfTabMessage>) => {
    const message = e.data;
    // * the hold let go of on any word of it with the tab's token, of this origin: the tab's last, posted as it closes,
    // * comes when its window is gone (no source), and would wait for a look at the tab otherwise - which a background
    // * tab's timers may put off for a minute. One let go of early only lets the auto-lock count sooner
    if(e.origin === location.origin && message?.token === token && message.type === 'pdfTabInUse' && !message.inUse) {
      setInUse(false);
      return;
    }

    if(!isPdfTabMessage(e, tab, token) || !isOurs()) {
      return;
    }

    if(message.type === 'pdfTabHello') {
      answer();
    } else if(message.type === 'pdfTabInUse') {
      setInUse(!!message.inUse && !isLeaving());
    }
  };

  window.addEventListener('message', onMessage);
  window.addEventListener('pagehide', close);
  document.addEventListener('freeze', onFreeze);
  document.addEventListener('resume', onResume);
  rootScope.addEventListener('app_locked', close);
  forget = options.keep?.(close) ?? noop;
  // * (closed at once: its messages went while the press was made)
  if(closed) forget();
  return true;
}
