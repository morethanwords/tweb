/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// @refresh skip: opening a request takes it off the queue, and closing it answers it, so an edit is not to do either again
import {createSignal} from 'solid-js';
import type {TonConnectSession} from '@layer';
import type {WalletStatus, WalletTonConnectRequestAction} from '@appManagers/appWalletManager';
import type {LangPackKey} from '@lib/langPack';
import WalletSession from '@lib/wallet/walletSession';
import {
  answerTonConnectConnect,
  answerTonConnectRequest,
  checkTonConnectManifest,
  createTonConnectSession,
  disconnectTonConnectSessions,
  findTonConnectRequest,
  getStoredTonConnectReply,
  getTonConnectRequestKey,
  isTonConnectRequestSilent,
  isTonConnectSessionActive,
  openTonConnectRequest,
  previewTonConnectRequest,
  retryTonConnectReplies,
  tonConnectFailure,
  TonConnectLoadedRequest,
  TonConnectManifestInfo
} from '@lib/wallet/tonConnect';
import {parseTonConnectUrl, TonConnectErrorCode, TonConnectLink} from '@lib/wallet/tonConnectWire';
import createWalletSessionUi from '@components/wallet/vaultPrompts';
import {isUserCancel} from '@components/wallet/send';
import {toastWallet} from '@components/wallet/alerts';
import {toastNew} from '@components/toast';
import {getTonConnectFailureText, showTonConnectFailure} from '@components/wallet/tonConnect/parts';
import showTonConnectConnectPopup, {TonConnectConnectPhase} from '@components/wallet/tonConnect/connectPopup';
import showTonConnectRequestPopup from '@components/wallet/tonConnect/requestPopup';
import rootScope from '@lib/rootScope';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {bindActiveWindowListener, getAppWindow} from '@helpers/appWindow';
import {hotEffect, hotListen} from '@helpers/hotModule';

// The server can deliver the session before its manifest, so allow time for a later update.
const MANIFEST_POLL_INTERVAL = 1500;
const MANIFEST_TIMEOUT = 30e3;

let busy = false;
let current: string | undefined;
const queued: WalletTonConnectRequestAction[] = [];
const pendingDisconnects: Set<string> = new Set();

function setIdle() {
  busy = false;
  current = undefined;
  queueMicrotask(() => {
    showNextQueued();
    finishPendingDisconnects().catch(() => {});
  });
}

/** now by the server's clock, which a request's times are in: a device's own may run ahead or behind */
function getServerTime() {
  return rootScope.managers.timeManager.getServerTime();
}

export async function queueTonConnectRequest(action: WalletTonConnectRequestAction) {
  if(action.accepted || action.declined || action.expires <= await getServerTime()) {
    return;
  }

  const key = getTonConnectRequestKey(action.sessionId, action.msgId);
  if(key === current || queued.some((item) => getTonConnectRequestKey(item.sessionId, item.msgId) === key)) {
    return;
  }

  if(action.topic === 'disconnect') {
    answerSilently(action);
    return;
  }

  queued.push(action);
  showNextQueued();
}

async function showNextQueued() {
  const canShow = () => !busy && getAppWindow().document.visibilityState === 'visible';
  if(!queued.length || !canShow()) return;
  const now = await getServerTime();
  if(!canShow()) return;
  let next: WalletTonConnectRequestAction | undefined;
  while((next = queued.shift()) && next.expires <= now);
  if(next) {
    openRequest({sessionId: next.sessionId, msgId: next.msgId}, true);
  }
}

hotEffect(import.meta.hot, () => bindActiveWindowListener((win) => win.document, 'visibilitychange', showNextQueued));
hotListen(import.meta.hot, rootScope, 'wallet_tonconnect_request', (action) => {
  if(!action.accepted && !action.declined) return;
  const key = getTonConnectRequestKey(action.sessionId, action.msgId);
  const index = queued.findIndex((item) => getTonConnectRequestKey(item.sessionId, item.msgId) === key);
  if(index !== -1) queued.splice(index, 1);
});

async function canSignSilently(session: WalletSession) {
  if(!session.vault.isUnlocked() && !(await session.vault.unlockSilently().catch(() => false))) {
    return;
  }

  const status = await session.managers.appWalletManager.getStatus();
  if(!status.state || await session.getDeviceMode(status).catch(() => 'unknown') !== 'full') {
    return;
  }

  return status;
}

async function answerSilently(action: WalletTonConnectRequestAction) {
  const wallet = WalletSession.get();
  try {
    const status = await canSignSilently(wallet);
    if(!status) return;
    const found = await findTonConnectRequest({sessionId: action.sessionId, msgId: action.msgId});
    if(!found || getStoredTonConnectReply(found.session.id, found.envelope.msg_id)) return;
    const loaded = await openTonConnectRequest(status, found.session, found.envelope);
    if(isTonConnectRequestSilent(loaded)) {
      await answerTonConnectRequest(status, loaded, true);
      refreshSessions(wallet);
    }
  } catch(err) {}
}

hotListen(import.meta.hot, rootScope, 'wallet_tonconnect_pending_disconnect', (ids) => {
  ids.forEach((id) => pendingDisconnects.add(id));
  finishPendingDisconnects();
});

async function prepare(quiet?: boolean): Promise<{status: WalletStatus, canSign: boolean, wallet: WalletSession} | undefined> {
  const session = WalletSession.get();
  session.ui ??= createWalletSessionUi();
  const status = await session.managers.appWalletManager.getStatus();
  if(status.presence !== 'ready' || !status.state) {
    if(!quiet) toastNew({langPackKey: 'WalletTonConnectRequestUnavailable'});
    return;
  }

  const mode = await session.getDeviceMode(status).catch(() => 'unknown');
  return {status, canSign: mode === 'full', wallet: session};
}

function openRestore() {
  import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup({screen: 'restore', params: {}}));
}

function isSilent(err: any) {
  return isUserCancel(err) || err?.name === 'WalletVaultLockedError';
}

function failureText(err: any): LangPackKey {
  const failure = tonConnectFailure(err);
  return failure ? getTonConnectFailureText(failure) : 'Wallet.Connect.Error';
}

export async function openTonConnectLink(url: string) {
  const link = parseTonConnectUrl(url);
  if(!link) {
    toastNew({langPackKey: 'Wallet.Connect.InvalidLink'});
    return;
  }

  if(link.request) {
    return connect(link);
  }

  return openRequest({dappClientId: link.clientId, traceId: link.traceId});
}

async function connect(link: TonConnectLink) {
  if(busy) return;
  busy = true;
  let ready: Awaited<ReturnType<typeof prepare>>;
  try {
    ready = await prepare();
  } catch(err) {
    setIdle();
    toastNew({langPackKey: 'Wallet.Connect.Error'});
    return;
  }

  if(!ready) {
    setIdle();
    return;
  }

  const [phase, setPhase] = createSignal<TonConnectConnectPhase>(ready.canSign ? 'loading' : 'restore');
  const [info, setInfo] = createSignal<TonConnectManifestInfo>();
  const [notice, setNotice] = createSignal<LangPackKey>();
  const [error, setError] = createSignal<LangPackKey>();
  let session: TonConnectSession, connected = false, connecting = false, closed = false, manifestError: number, pollTimer: number;
  const proof = link.request?.proofPayload !== undefined;
  const managers = ready.wallet.managers;
  // * known before the manifest is judged: a proof for its domain is never signed, and unknown means refused
  const ownershipDomain = proof ? managers.appWalletManager.getTonConnectOwnershipDomain().catch((): undefined => undefined) : undefined;

  const stop = () => {
    clearTimeout(pollTimer);
    rootScope.removeEventListener('wallet_tonconnect_session', onSession);
  };

  const showNotice = (key: LangPackKey) => {
    stop();
    setNotice(key);
    setPhase('notice');
  };

  const evaluate = async() => {
    if(closed || phase() !== 'loading') return;
    if(session.pFlags.closed || session.pFlags.closing) {
      showNotice('Wallet.Connect.Expired');
    } else if(isTonConnectSessionActive(session)) {
      showNotice('Wallet.Connect.HandledElsewhere');
    } else if(session.manifest_error) {
      manifestError = session.manifest_error === TonConnectErrorCode.MANIFEST_CONTENT ? TonConnectErrorCode.MANIFEST_CONTENT : TonConnectErrorCode.MANIFEST_NOT_FOUND;
      showNotice(manifestError === TonConnectErrorCode.MANIFEST_CONTENT ? 'Wallet.Connect.ManifestInvalid' : 'Wallet.Connect.ManifestMissing');
    } else if(session.manifest) {
      const domain = proof ? await ownershipDomain : undefined;
      if(closed || phase() !== 'loading') return;
      if(proof && domain === undefined) {
        showNotice('Wallet.Connect.Error');
        return;
      }

      try {
        setInfo(checkTonConnectManifest(session, link, domain));
        clearTimeout(pollTimer);
        setPhase('confirm');
      } catch(err) {
        manifestError = TonConnectErrorCode.MANIFEST_CONTENT;
        showNotice(failureText(err));
      }
    }
  };

  const onSession = (value: TonConnectSession) => {
    if(!session || String(value.id) !== String(session.id)) return;
    session = value;
    if(phase() === 'confirm' && !connecting && !connected && (isTonConnectSessionActive(value) || value.pFlags.closed || value.pFlags.closing)) {
      showNotice(isTonConnectSessionActive(value) ? 'Wallet.Connect.HandledElsewhere' : 'Wallet.Connect.Expired');
      return;
    }

    evaluate();
  };

  const startedAt = Date.now();
  const poll = () => {
    pollTimer = window.setTimeout(async() => {
      if(closed || phase() !== 'loading') return;
      if(Date.now() - startedAt > MANIFEST_TIMEOUT) {
        manifestError = TonConnectErrorCode.MANIFEST_NOT_FOUND;
        showNotice('Wallet.Connect.ManifestMissing');
        return;
      }

      try {
        const pending = await managers.appWalletManager.tonConnectGetPending({sessionId: session.id});
        onSession(pending.session);
      } catch(err) {}
      poll();
    }, MANIFEST_POLL_INTERVAL);
  };

  showTonConnectConnectPopup({
    phase,
    info,
    proof,
    notice,
    error,
    status: ready.status,
    onConnect: async() => {
      setError(undefined);
      connecting = true;
      try {
        await answerTonConnectConnect({status: ready.status, session, link, approve: true});
      } catch(err) {
        if(isSilent(err)) throw err;
        const failure = tonConnectFailure(err);
        if(failure === 'handledElsewhere' || failure === 'keyMismatch' || failure === 'expired' || failure === 'invalidManifest') {
          showNotice(failureText(err));
        } else {
          setError(failure ? failureText(err) : 'Wallet.Connect.Error');
        }

        throw err;
      } finally {
        connecting = false;
        if(closed) setIdle();
      }

      connected = true;
      const name = info()?.name;
      const nameText = document.createElement('span');
      nameText.dir = 'auto';
      if(name) nameText.append(wrapEmojiText(name));
      toastWallet('Wallet.Connect.SuccessTitle', 'Wallet.Connect.SuccessText', [name ? nameText : '']);
    },
    onRestore: openRestore,
    onClose: () => {
      closed = true;
      stop();
      // * an approval on its way is not answered against: it decides, and holds the tab until it did
      if(connecting) return;
      setIdle();
      if(session && !connected && (phase() === 'confirm' || manifestError) && WalletSession.get().vault.isUnlocked()) {
        answerTonConnectConnect({status: ready.status, session, link, approve: false, errorCode: manifestError}).catch(() => {});
      }
    }
  });

  if(!ready.canSign) {
    return;
  }

  try {
    session = await createTonConnectSession(link);
  } catch(err) {
    if(!closed) showNotice(failureText(err));
    return;
  }

  if(closed) return;
  rootScope.addEventListener('wallet_tonconnect_session', onSession);
  evaluate();
  poll();
}

export async function openTonConnectRequestMessage(sessionId: string, msgId: number, expires: number) {
  if(expires <= await getServerTime()) {
    toastNew({langPackKey: 'Wallet.Request.Expired'});
    return;
  }

  return openRequest({sessionId, msgId});
}

async function openRequest(lookup: Parameters<typeof findTonConnectRequest>[0], auto?: boolean) {
  if(busy) return;
  busy = true;
  if('msgId' in lookup) current = getTonConnectRequestKey(lookup.sessionId, lookup.msgId);
  let shown = false;
  try {
    const ready = auto ? await prepare(true).catch((): undefined => undefined) : await prepare();
    if(!ready) return;
    if(!ready.canSign) {
      if(!auto) {
        toastNew({langPackKey: 'Wallet.Connect.Restore'});
        openRestore();
      }

      return;
    }

    await retryTonConnectReplies().catch(() => {});
    const found = await findTonConnectRequest(lookup);
    if(!found) {
      if(!auto) toastNew({langPackKey: 'WalletTonConnectRequestUnavailable'});
      return;
    }

    current = getTonConnectRequestKey(found.session.id, found.envelope.msg_id);
    const stored = getStoredTonConnectReply(found.session.id, found.envelope.msg_id);
    if(stored) {
      if(!auto) showTonConnectFailure(stored.phase !== 'executing' ? 'bridgeUnavailable' : 'outcomeUnknown');
      return;
    }

    const loaded = await openTonConnectRequest(ready.status, found.session, found.envelope);
    if(isTonConnectRequestSilent(loaded)) {
      await answerTonConnectRequest(ready.status, loaded, true);
      if(loaded.request.kind === 'disconnect') refreshSessions(ready.wallet);
      return;
    }

    const now = await getServerTime();
    shown = true;
    showRequest(ready.status, loaded, now);
  } catch(err) {
    if(!isSilent(err) && !auto) {
      const failure = tonConnectFailure(err);
      toastNew({langPackKey: failure ? getTonConnectFailureText(failure) : 'WalletTonConnectRequestUnavailable'});
    }
  } finally {
    if(!shown) setIdle();
  }
}

function showRequest(status: WalletStatus, loaded: TonConnectLoadedRequest, now: number) {
  const {session, envelope, request} = loaded;
  if(request.kind !== 'sendTransaction' && request.kind !== 'signData') {
    setIdle();
    return;
  }

  const key = getTonConnectRequestKey(session.id, envelope.msg_id);
  let answered = false, answering = false, closed = false;
  // The server echoes this tab's answer as a request update. Ignore that echo while the answer is in flight.
  const onRequest = (action: WalletTonConnectRequestAction) => {
    if(!answered && !answering && getTonConnectRequestKey(action.sessionId, action.msgId) === key && (action.accepted || action.declined)) {
      answered = true;
      toastNew({langPackKey: 'Wallet.Connect.HandledElsewhere'});
      popup.close();
    }
  };
  const onSession = (value: TonConnectSession) => {
    if(!answered && !answering && String(value.id) === String(session.id) && (value.pFlags.closed || value.pFlags.closing)) {
      answered = true;
      toastNew({langPackKey: 'WalletTonConnectRequestUnavailable'});
      popup.close();
    }
  };
  rootScope.addEventListener('wallet_tonconnect_request', onRequest);
  rootScope.addEventListener('wallet_tonconnect_session', onSession);

  const answer = async(approve: boolean) => {
    answering = true;
    try {
      const result = await answerTonConnectRequest(status, loaded, approve);
      answered = true;
      if(result.failure === 'failed' && request.kind === 'signData') {
        toastNew({langPackKey: 'Wallet.Connect.Failed'});
      } else if(result.failure) {
        showTonConnectFailure(result.failure);
      } else if(result.approved) {
        toastNew({langPackKey: request.kind === 'signData' ? 'Wallet.Sign.Done' : 'Wallet.Request.Sent'});
      }
    } catch(err) {
      if(isSilent(err)) throw err;
      const failure = tonConnectFailure(err);
      showTonConnectFailure(failure || 'unavailable');
      if(failure === 'handledElsewhere' || failure === 'expired' || failure === 'outcomeUnknown' || failure === 'bridgeUnavailable') {
        answered = true;
        return;
      }

      throw err;
    } finally {
      answering = false;
      if(closed) setIdle();
    }
  };

  const closesAt = Math.min(envelope.expires, request.kind === 'sendTransaction' && request.validUntil || Infinity);
  const popup = showTonConnectRequestPopup({
    info: loaded.info,
    request,
    walletAddress: loaded.address,
    preview: request.kind === 'sendTransaction' ? previewTonConnectRequest(status, loaded) : undefined,
    // Compute the remaining lifetime against the server clock because request timestamps come from the server.
    closesAt: Date.now() + (closesAt - now) * 1000,
    onConfirm: () => answer(true),
    onDecline: () => answer(false),
    onExpired: () => {
      if(!answered) toastNew({langPackKey: 'Wallet.Request.Expired'});
      answered = true;
    },
    onClose: () => {
      closed = true;
      if(!answering) setIdle();
      rootScope.removeEventListener('wallet_tonconnect_request', onRequest);
      rootScope.removeEventListener('wallet_tonconnect_session', onSession);
      if(request.kind === 'sendTransaction') {
        WalletSession.get().cancelPreview(status);
      }
    }
  });
}

function refreshSessions(wallet: WalletSession) {
  return wallet.managers.appWalletManager.getTonConnectSessions(true).then((sessions) => sessions || [], (): TonConnectSession[] => []);
}

async function finishPendingDisconnects() {
  if(!pendingDisconnects.size || busy) return;
  const wallet = WalletSession.get();
  const status = await canSignSilently(wallet);
  if(!status) {
    return;
  }

  const sessions = (await refreshSessions(wallet)).filter((item) => pendingDisconnects.has(String(item.id)));
  pendingDisconnects.clear();
  if(sessions.length) {
    await disconnectTonConnectSessions(status, sessions).catch(() => {});
  }
}

async function queuePendingRequests(wallet: WalletSession, sessions: TonConnectSession[]) {
  for(const session of sessions) {
    if(session.pFlags.pending || session.pFlags.closing || session.pFlags.closed) continue;
    const pending = await wallet.managers.appWalletManager.tonConnectGetPending({sessionId: session.id}).catch((): undefined => undefined);
    for(const request of pending?.requests || []) {
      if(String(request.session_id) !== String(session.id)) continue;
      queueTonConnectRequest({
        sessionId: String(session.id),
        msgId: request.msg_id,
        expires: request.expires,
        topic: request.topic,
        accepted: false,
        declined: false
      });
    }
  }
}

export async function refreshTonConnect() {
  const wallet = WalletSession.get();
  await retryTonConnectReplies().catch(() => {});
  const sessions = await refreshSessions(wallet);
  sessions.filter((item) => item.pFlags.closing).forEach((item) => pendingDisconnects.add(String(item.id)));
  await finishPendingDisconnects().catch(() => {});
  queuePendingRequests(wallet, sessions).catch(() => {});
  return sessions;
}

