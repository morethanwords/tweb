import {PDF_TAB_PARAM} from '@config/pdfTabPage';
import {isPdfTabMessage, makePdfToken, PDF_TAB_CHANNEL, PDF_TAB_TOKEN_KEY, PDF_TAB_WATCHED_KEY, type PdfTabChannelEvents, type PdfTabFileInfo, type PdfTabMessage} from '@components/pdfViewer/protocol';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import apiManagerProxy from '@lib/apiManagerProxy';
import noop from '@helpers/noop';
import rootScope from '@lib/rootScope';
import {isSessionLeaving, type AccountSession} from '@lib/accounts/getCurrentAccount';
import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController';

const CHECK_INTERVAL = 2000;
const START_TIMEOUT = 30e3;

// Call within the user's press, before awaiting the file. The browser may block window.open once user activation expires.
export default function openPdfInNewTab(options: PdfTabFileInfo & {
  loadFile: () => Promise<Blob>,
  pressed?: Promise<Blob>,
  keep?: (close: () => void) => () => void,
  session?: AccountSession,
  onNotStarted?: () => void
}): boolean {
  // nothing opened, nor handed over, once the session is on its way out or the app has locked (`app_locked` comes before what is opened meanwhile listens)
  const isLeaving = () => (!!options.session && isSessionLeaving(options.session)) || !!PasscodeLockScreenController.getIsLocked();
  if(isLeaving()) {
    return false;
  }

  const token = makePdfToken();
  // Open the app's sandboxed viewer in the new tab. Opening the PDF blob directly would present a stranger's document under the app's origin.
  const url = new URL(location.href);
  url.searchParams.set(PDF_TAB_PARAM, '1');
  url.hash = token;
  // this window's, not the one the app is in: a PiP window closes with the app going back
  const tab = window.open(url, '_blank');
  if(!tab) {
    return false;
  }

  // no way back from the tab to this one from its first moment: no page it shows can navigate the app's tab (reverse tabnabbing); nor anything of
  // this tab's own storage, which the browser copies into a tab opened this way (the passcode's key handed over for a reload, keyHandoff.ts)
  let blank: Document;
  try {
    tab.opener = null;
    blank = tab.document;
    tab.sessionStorage.clear();
  } catch(err) {}

  let closed = false, forget = noop;
  const watched: Set<string> = (window as any)[PDF_TAB_WATCHED_KEY] ??= new Set();
  watched.add(token);
  // the tab with the focus is the app in use: the auto-lock waits. Not while this tab is frozen by the browser: nothing here could let go of the hold then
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

  // the tab still shows this file: not closed, nor taken elsewhere by the reader. Till answered, its first document (about:blank) and its page at its
  // very address are its own; after, the very page answered (one loaded again has heard nothing of this one)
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
  const isMarked = () => {
    try {
      return (tab as any)[PDF_TAB_TOKEN_KEY] === token;
    } catch(err) {
      return false;
    }
  };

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
  const channel = createBroadcastChannelWrapper<PdfTabChannelEvents>(PDF_TAB_CHANNEL);
  channel.on('up', (upToken) => upToken === token && !answered && isMarked() && answer());
  const startTimeout = window.setTimeout(notStarted, START_TIMEOUT);
  const started = () => {
    clearTimeout(startTimeout);
    options.onNotStarted = undefined;
  };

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

  const close = () => {
    const ours = isOurs();
    leave();
    if(ours) tab.close();
  };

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
    options.pressed = undefined;
    loading.then((data) => {
      if(isLeaving()) {
        post({type: 'pdfTabGone', token});
        return;
      }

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
    // the tab's last word, posted as it closes, comes when its window is gone (no source) and would otherwise wait for a look at the tab, which a
    // background tab's timers may put off for a minute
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
  if(closed) forget();
  return true;
}
