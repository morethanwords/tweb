/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, batch, createMemo, createSignal, onCleanup} from 'solid-js';
import type {WalletNftItem, WalletTransaction} from '@layer';
import type {WalletRates, WalletSentTransfer, WalletStatus} from '@appManagers/appWalletManager';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import apiManagerProxy from '@lib/apiManagerProxy';
import WalletSession, {WalletDeviceMode, WalletParkedState} from '@lib/wallet/walletSession';
import WalletStream, {normalizeWalletHash, WalletStreamEvent} from '@lib/wallet/stream';
import {isSameWalletAddress, isWalletPendingExpired, mergeWalletPending, WalletPendingTransfer} from '@lib/wallet/historyCache';
import {absNanos, compareNanos} from '@components/wallet/format';
import {readWalletCurrency, writeWalletCurrency} from '@components/wallet/fiat';
import {waitWalletSendSettled} from '@components/wallet/sendAnimation';
import {findSettledTransfer} from '@components/wallet/settledTransfer';
import {getGramTransferFailure, getUnknownTransferVerdict} from '@lib/wallet/transferMessages';
import {getAppWindow} from '@helpers/appWindow';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import {toFriendlyTonAddress} from '@lib/wallet/tonAddress';

export type {WalletPendingTransfer};

export type WalletHistoryItem =
  | {key: string, transaction: WalletTransaction, pending?: undefined}
  | {key: string, pending: WalletPendingTransfer, transaction?: undefined};

type WalletStreamRow = {hash: string, traceId: string, transaction: WalletTransaction, date: number};

export type WalletConfig = {
  minNanos: string,
  gaslessMinNanos: string,
  gaslessDaily: number,
  explorerUrl: string,
  usdPerGram: number
};

const POLL_INTERVAL = 5e3;
const HISTORY_REFRESH_INTERVAL = 30e3;
const HISTORY_PAGE = 50;
const MAX_HIDDEN_PAGES = 20;
const STREAM_ROW_LIFETIME = 120e3;
const JOURNAL_CHECK_INTERVAL = 15e3;
/** after a failed page of collectibles, the next try waits this long: a scroll asks for one on every frame */
const NFTS_RETRY_DELAY = 3e3;
/** a collectible's transfer reaches the server's list of the wallet's collectibles a moment after its history */
const NFTS_REFRESH_DELAY = 2e3;

export {readWalletCurrency as readCurrency};

export function createWalletStore() {
  const session = WalletSession.get();
  const managers = bindManagersToSession(rootScope.managers);

  const [status, setStatus] = createSignal<WalletStatus>({presence: 'unknown', date: 0});
  const [deviceMode, setDeviceMode] = createSignal<WalletDeviceMode>('unknown');
  const [parked, setParked] = createSignal<WalletParkedState>({wallets: []});
  const [rates, setRates] = createSignal<WalletRates>();
  const [currency, _setCurrency] = createSignal(readWalletCurrency());
  const [config, setConfig] = createSignal<WalletConfig>({
    minNanos: '100000000',
    gaslessMinNanos: '100000000',
    gaslessDaily: 5,
    explorerUrl: 'https://tonviewer.com',
    usdPerGram: 0
  });
  const [transactions, setTransactions] = createSignal<WalletTransaction[]>([]);
  const [pending, setPending] = createSignal<WalletPendingTransfer[]>([]);
  const [historyLoading, setHistoryLoading] = createSignal(false);
  const [historyEnded, setHistoryEnded] = createSignal(false);
  const [historyError, setHistoryError] = createSignal<string>();
  const [historyLoaded, setHistoryLoaded] = createSignal(false);
  const [streamRows, setStreamRows] = createSignal<WalletStreamRow[]>([]);

  // * the state the account's last answer had, from disk, while the server is asked: drawn, never acted on — `status`
  // * stays the server's, and what reconciles, loads or signs reads that (the wallet may have changed since)
  const [remembered, setRemembered] = createSignal<WalletStatus>();
  const shownStatus = () => (status().presence === 'unknown' && remembered()) || status();
  const friendlyOf = (value: WalletStatus) => {
    const address = value.state?.address;
    return address && (toFriendlyTonAddress(address) || address);
  };
  const friendlyAddress = createMemo(() => friendlyOf(status()));
  /**
   * For an action asked on what the window draws (a screen, a row, Send): true once the server's status is ready and
   * names the wallet that was drawn when it was asked — never for one from disk the account no longer has
   */
  const confirmFor = async() => {
    const drawn = shownStatus().state?.address;
    await statusConfirmed;
    const state = status().presence === 'ready' && status().state;
    return !!state && (!drawn || isSameWalletAddress(drawn, state.address));
  };
  const shownFriendlyAddress = createMemo(() => friendlyOf(shownStatus()));
  const statusKnown = deferredPromise<void>();
  const statusConfirmed = deferredPromise<void>();
  let cacheToRecheck: {history: boolean, nfts: boolean} | undefined;

  let offset = '';
  let historyDate = 0;
  let disposed = false;
  let historyAddress: string;
  // * one per wallet: a list answer asked for an earlier wallet is dropped, it would merge into this one's
  let walletEpoch = 0;
  // * one per history list: a page asked for a list that a fresh first page replaced since is dropped, its cursor
  // * would skip what lies between the two
  let historyRevision = 0;

  const setCurrency = (code: string) => {
    _setCurrency(code);
    writeWalletCurrency(code);
  };

  const fiatPerGram = createMemo(() => {
    const value = rates()?.rates[currency()];
    return value || 0;
  });

  const isHidden = (transaction: WalletTransaction) => {
    if(transaction.pFlags.key_change || transaction.nft) {
      return false;
    }

    return compareNanos(absNanos(transaction.amount), config().minNanos) < 0;
  };

  const visibleTransactions = createMemo(() => transactions().filter((transaction) => !isHidden(transaction)));
  const hiddenCount = createMemo(() => transactions().length - visibleTransactions().length);
  const listedHashes = () => new Set(transactions().map((transaction) => normalizeWalletHash(transaction.tx_hash || '')));
  const shownTransactions = createMemo(() => {
    const list = visibleTransactions(), rows = streamRows();
    if(!rows.length) return list;
    const listed = listedHashes();
    const extra = rows.filter((row) => !listed.has(row.hash) && !isHidden(row.transaction)).map((row) => row.transaction);
    return extra.length ? [...extra, ...list].sort((a, b) => b.date - a.date) : list;
  });

  // * the row wrappers are kept between recomputations: <For> re-mounts a row whose object changed, and a
  // * re-mounted "Sending" row would drop its flight
  let wrappers = new Map<string, WalletHistoryItem>();
  const [settledTransfers, setSettledTransfers] = createSignal<ReadonlyMap<string, string>>(new Map());
  const pendingById = createMemo(() => new Map(pending().map((transfer) => [transfer.id, transfer])));
  const items: Accessor<WalletHistoryItem[]> = createMemo(() => {
    const next = new Map<string, WalletHistoryItem>();
    const wrap = (item: WalletHistoryItem) => {
      const cached = wrappers.get(item.key);
      const same = cached && cached.transaction === item.transaction && cached.pending === item.pending;
      const value = same ? cached : item;
      next.set(item.key, value);
      return value;
    };

    // * a "Sending" row keeps its wrapper while its transfer changes (a late receipt, a failure): the row reads the
    // * transfer through it, and the send animation playing in the row goes on
    const out: WalletHistoryItem[] = pending().map((transfer) => {
      const key = 'pending_' + transfer.id;
      const cached = wrappers.get(key);
      const value: WalletHistoryItem = cached?.pending ? cached : {key, get pending() {
        return pendingById().get(transfer.id) || transfer;
      }};
      next.set(key, value);
      return value;
    });
    const list = shownTransactions();
    // * the row still "Sending" stands for its transaction until it ends: together they read as two transfers
    const settled = new Set(settledTransfers().values());
    const unclaimed = list.filter((transaction) => !settled.has(transaction.id));
    const sending = new Set(pending().map((transfer) => {
      return settledTransfers().get(transfer.id) || findSettledTransfer(unclaimed, transfer)?.id;
    }));
    for(const transaction of list) {
      if(sending.has(transaction.id)) continue;
      out.push(wrap({key: transaction.id, transaction}));
    }

    wrappers = next;
    return out;
  });

  const applyStatus = async(value: WalletStatus) => {
    if(!value?.presence) return;
    const previous = status();
    setStatus(value);
    if(value.presence !== 'unknown') {
      statusKnown.resolve();
      statusConfirmed.resolve();
    }

    const state = value.state;
    if(!state) {
      setDeviceMode('unknown');
      return;
    }

    if(historyAddress && historyAddress !== state.address) {
      ++walletEpoch;
      batch(() => {
        setTransactions([]);
        setPending([]);
        setHistoryEnded(false);
        setHistoryLoaded(false);
        setHistoryLoading(false);
        setHistoryError(undefined);
        setNfts([]);
        setNftsEnded(false);
        setNftsLoading(false);
        setNftsError(false);
        setNftsHidden(new Set<string>());
        setStreamRows([]);
      });
      offset = '';
      nftsOffset = '';
      removedPending.clear();
      cacheToRecheck = undefined;
    }

    historyAddress = state.address;
    startStream(state.address);
    session.getDeviceMode(value).then(setDeviceMode, () => setDeviceMode('unknown'));
    refreshParked(previous.state?.address !== state.address).catch(() => {});

    if(!listsRestore) {
      listsRestore = restoreLists(state.address);
      return;
    } else if(!listsRestored) {
      return;
    }

    const loaded = historyLoaded();
    loadLists();
    if(cacheToRecheck) {
      recheckCache();
    } else if(loaded && previous.state && previous.state.balance !== state.balance) {
      refreshHead();
    }
  };

  const loadLists = () => {
    if((!nftItems().length || nftsError()) && !nftsEnded()) {
      loadMoreNfts();
    }

    if(!historyLoaded()) {
      loadMore();
    }
  };

  let listsRestore: Promise<void>, listsRestored = false;
  const restoreLists = async(address: string) => {
    const epoch = walletEpoch;
    const cache = await managers.appWalletManager.getHistoryCache(address).catch((): undefined => undefined);
    listsRestored = true;
    if(disposed) return;
    if(!cache || epoch !== walletEpoch) {
      loadLists();
      return;
    }

    const history = cache.history && !historyLoaded() && cache.history;
    const nfts = cache.nfts && !nftItems().length && cache.nfts;
    batch(() => {
      if(history) {
        mergeTransactions(history.items, true);
        offset = history.nextOffset;
        setHistoryEnded(history.ended);
        setHistoryLoaded(true);
      }

      if(nfts) applyNftsPage(nfts.items, nfts.nextOffset, '');
      adoptPending(cache.pending);
    });

    cacheToRecheck = {history: !!history, nfts: !!nfts};
    if(status().presence === 'ready') recheckCache();
  };

  const recheckCache = () => {
    if(!cacheToRecheck) return;
    const {history, nfts} = cacheToRecheck;
    cacheToRecheck = undefined;
    loadLists();
    if(history) refreshHead();
    if(nfts) loadNfts(true);
    if(history && !historyEnded() && !visibleTransactions().length) loadMore();
    if(pending().length) checkPending();
  };

  const refreshStatus = (force?: boolean) => {
    return managers.appWalletManager.getStatus(force).then((value) => {
      if(!disposed) applyStatus(value);
      return value;
    });
  };

  const refreshDeviceMode = () => {
    return session.getDeviceMode(status()).then((mode) => {
      setDeviceMode(mode);
      return mode;
    });
  };

  function refreshParked(refresh?: boolean) {
    return session.getParkedState(status(), refresh).then((value) => {
      if(!disposed) setParked(value);
      return value;
    });
  }

  const sameTransaction = (a: WalletTransaction, b: WalletTransaction) => {
    return a.amount === b.amount &&
      a.fee === b.fee &&
      a.date === b.date &&
      a.tx_hash === b.tx_hash &&
      a.comment === b.comment &&
      !!a.pFlags.failed === !!b.pFlags.failed &&
      !!a.pFlags.gasless === !!b.pFlags.gasless &&
      a.peer._ === b.peer._;
  };

  const mergeTransactions = (incoming: WalletTransaction[], _append?: boolean) => {
    const current = transactions();
    const byId = new Map<string, WalletTransaction>(current.map((transaction) => [transaction.id, transaction]));
    let changed = false, nftMoved = false;
    for(const transaction of incoming) {
      const existing = byId.get(transaction.id);
      if(existing && sameTransaction(existing, transaction)) continue;
      byId.set(transaction.id, transaction);
      changed = true;
      nftMoved ||= !existing && !!transaction.nft;
    }

    if(nftMoved && !_append && historyLoaded()) scheduleNftsRefresh();
    if(!changed) return;
    setHistory([...byId.values()].sort((a, b) => b.date - a.date));
  };

  const setHistory = (list: WalletTransaction[]) => {
    batch(() => {
      setTransactions(list);
      if(streamRows().length) {
        const listed = new Set(list.map((transaction) => normalizeWalletHash(transaction.tx_hash || '')));
        setStreamRows((rows) => {
          const kept = rows.filter((row) => !listed.has(row.hash));
          return kept.length === rows.length ? rows : kept;
        });
      }
    });
  };

  async function loadMore() {
    if(historyLoading() || historyEnded() || status().presence !== 'ready') {
      return;
    }

    const epoch = walletEpoch, revision = historyRevision;
    const current = () => !disposed && epoch === walletEpoch && revision === historyRevision;
    setHistoryLoading(true);
    setHistoryError(undefined);
    try {
      let hiddenPages = 0;
      for(;;) {
        const result = await managers.appWalletManager.getTransactions(offset, HISTORY_PAGE);
        if(!current()) return;
        historyDate = Date.now();
        mergeTransactions(result.transactions, true);
        const next = result.next_offset;
        const ended = !next || next === offset || !result.transactions.length;
        offset = next || offset;
        if(ended) {
          setHistoryEnded(true);
          break;
        }

        const anyVisible = result.transactions.some((transaction) => !isHidden(transaction));
        if(anyVisible || ++hiddenPages >= MAX_HIDDEN_PAGES) {
          break;
        }
      }
    } catch(err) {
      if(current()) setHistoryError((err as ApiError).type || 'ERROR');
    } finally {
      if(epoch === walletEpoch) {
        setHistoryLoaded(true);
        setHistoryLoading(false);
      }
    }
  }

  async function refreshHead() {
    if(status().presence !== 'ready') {
      return;
    }

    const epoch = walletEpoch;
    try {
      const result = await managers.appWalletManager.getTransactions('', HISTORY_PAGE);
      if(disposed || epoch !== walletEpoch) return;
      historyDate = Date.now();
      // * nothing of the first page is known: more came meanwhile than a page holds (a window that started from the
      // * cache of an older one), and the list starts over from it rather than keep a gap (Android TransactionsList)
      const known = new Set(transactions().map((transaction) => transaction.id));
      if(known.size && result.transactions.length && !result.transactions.some((transaction) => known.has(transaction.id))) {
        ++historyRevision;
        offset = result.next_offset || '';
        batch(() => {
          setHistory(result.transactions.slice().sort((a, b) => b.date - a.date));
          setHistoryEnded(!result.next_offset);
          setHistoryLoaded(true);
        });
        return;
      }

      mergeTransactions(result.transactions, false);
      if(!historyLoaded()) {
        offset = result.next_offset || '';
        setHistoryEnded(!result.next_offset);
        setHistoryLoaded(true);
      }
    } catch(err) {}
  }

  const [nftItems, setNfts] = createSignal<WalletNftItem[]>([]);
  const [nftsLoading, setNftsLoading] = createSignal(false);
  const [nftsEnded, setNftsEnded] = createSignal(false);
  const [nftsError, setNftsError] = createSignal(false);
  // Hide sent collectibles until a complete server listing confirms they are gone, since stale pages can still include them.
  const [nftsHidden, setNftsHidden] = createSignal<ReadonlySet<string>>(new Set());
  const nfts = createMemo(() => {
    const hidden = nftsHidden();
    return hidden.size ? nftItems().filter((item) => !hidden.has(item.address)) : nftItems();
  });
  let nftsOffset = '';
  let nftsEpoch = 0;
  let nftsFailedAt = 0;
  let nftsRefreshTimer: number | undefined;
  let nftsRefreshing: string | undefined;

  const sameNft = (a: WalletNftItem, b: WalletNftItem) => {
    const url = (item: WalletNftItem, key: 'image' | 'image_small' | 'lottie') => item[key]?.url;
    return a.name === b.name &&
      a.description === b.description &&
      a.collection_address === b.collection_address &&
      a.extra?.data === b.extra?.data &&
      url(a, 'image') === url(b, 'image') &&
      url(a, 'image_small') === url(b, 'image_small') &&
      url(a, 'lottie') === url(b, 'lottie') &&
      a.attributes?.length === b.attributes?.length;
  };

  const applyNftsPage = (items: WalletNftItem[], next: string | undefined, from: string) => {
    const known = new Map(nftItems().map((item) => [item.address, item]));
    const page = new Map<string, WalletNftItem>();
    for(const item of items) {
      const old = known.get(item.address);
      page.set(item.address, old && sameNft(old, item) ? old : item);
    }

    const list = from ?
      [...nftItems(), ...[...page.values()].filter((item) => !known.has(item.address))] :
      [...page.values()];
    const ended = !next || next === from || !items.length;
    nftsOffset = next || from;
    batch(() => {
      setNfts(list);
      setNftsEnded(ended);
      setNftsError(false);
      if(ended && nftsHidden().size) {
        const listed = new Set(list.map((item) => item.address));
        setNftsHidden((hidden) => new Set([...hidden].filter((address) => listed.has(address))));
      }
    });
  };

  async function loadNfts(refresh?: boolean) {
    if(status().presence !== 'ready') return;
    const refreshing = nftsRefreshing === `${walletEpoch}:${nftsEpoch}`;
    if(!refresh && (refreshing || nftsLoading() || nftsEnded() || (nftsError() && Date.now() - nftsFailedAt < NFTS_RETRY_DELAY))) return;
    const epoch = walletEpoch, listEpoch = refresh ? ++nftsEpoch : nftsEpoch;
    const current = () => !disposed && epoch === walletEpoch && listEpoch === nftsEpoch;
    const from = refresh ? '' : nftsOffset;
    if(refresh) {
      nftsRefreshing = `${epoch}:${listEpoch}`;
      setNftsLoading(false);
    } else {
      setNftsLoading(true);
    }

    try {
      const result = await managers.appWalletManager.getNfts(from);
      if(!current()) return;
      applyNftsPage(result.items, result.next_offset, from);
    } catch(err) {
      if(!current() || refresh) return;
      nftsFailedAt = Date.now();
      setNftsError(true);
    } finally {
      if(current()) {
        if(refresh) nftsRefreshing = undefined;
        else setNftsLoading(false);
      }
    }
  }

  const loadMoreNfts = () => loadNfts();

  const scheduleNftsRefresh = () => {
    clearTimeout(nftsRefreshTimer);
    nftsRefreshTimer = window.setTimeout(() => !disposed && loadNfts(true), NFTS_REFRESH_DELAY);
  };

  const hideNft = (address: string, hidden: boolean) => {
    setNftsHidden((set) => {
      if(set.has(address) === hidden) return set;
      const next = new Set(set);
      if(hidden) next.add(address);
      else next.delete(address);
      return next;
    });
  };

  // * every change of a row goes to the manager too, which keeps the rows past this window — a send from a chat
  // * closes it at once — and past a reload; the calls still go after the window closed
  const addPending = (transfer: WalletPendingTransfer) => {
    setPending((list) => [transfer, ...list]);
    managers.appWalletManager.addPendingTransfer(historyAddress, transfer).catch(noop);
    setTimeout(() => checkPending(), transfer.msgHash && sentTransactions.has(transfer.msgHash) ? 0 : 1000);
  };

  const updatePending = (id: string, patch: Partial<Omit<WalletPendingTransfer, 'id'>>) => {
    const nft = patch.failed && pending().find((transfer) => transfer.id === id)?.nft;
    if(nft) hideNft(nft.address, false);
    setPending((list) => list.map((transfer) => transfer.id === id ? {...transfer, ...patch} : transfer));
    managers.appWalletManager.updatePendingTransfer(historyAddress, id, patch).catch(noop);
  };

  // * the rows this window let go: a copy of the manager's from before that must not bring one back
  const removedPending: Set<string> = new Set();
  const removePending = (id: string) => {
    removedPending.add(id);
    setPending((list) => list.filter((transfer) => transfer.id !== id));
    managers.appWalletManager.removePendingTransfer(historyAddress, id).catch(noop);
  };

  const adoptPending = (remote: WalletPendingTransfer[]) => {
    const current = pending();
    const next = mergeWalletPending(current, remote || [], removedPending);
    if(next === current) return;
    const before = new Map(current.map((transfer) => [transfer.id, transfer]));
    batch(() => {
      for(const transfer of next) {
        const previous = before.get(transfer.id);
        if(!transfer.nft) continue;
        if(!previous && !transfer.failed) hideNft(transfer.nft.address, true);
        else if(previous && !previous.failed && transfer.failed) hideNft(transfer.nft.address, false);
      }

      setPending(next);
    });
  };

  const syncPending = async(epoch: number) => {
    const remote = await managers.appWalletManager.getPendingTransfers(historyAddress).catch((): undefined => undefined);
    if(remote && !disposed && epoch === walletEpoch) adoptPending(remote);
  };

  /**
   * A sent transfer is shown as "Sending" until the server finds the transaction its message made. The receipt
   * is the external message hash, not the transaction hash, so only the server can match them.
   */
  let checkingPending: Promise<void> | undefined;
  const checkPending = (): Promise<void> => {
    const promise = checkingPending = (checkingPending || Promise.resolve()).then(checkPendingOnce).finally(() => {
      if(checkingPending === promise) checkingPending = undefined;
    });
    return promise;
  };

  const checkPendingOnce = async() => {
    const epoch = walletEpoch;
    if(historyAddress) await syncPending(epoch);
    if(disposed || epoch !== walletEpoch) return;
    const now = Date.now();
    pending().filter((transfer) => isWalletPendingExpired(transfer, now)).forEach((transfer) => removePending(transfer.id));
    const transfers = pending().filter((transfer) => transfer.msgHash && !transfer.failed);
    for(const transfer of transfers) {
      const msgHash = transfer.msgHash;
      if(!msgHash) continue;
      try {
        const sent = sentTransactions.get(msgHash);
        const result = sent ? {transactions: [sent]} : await managers.appWalletManager.getTransactionsByMsgHash([msgHash]);
        if(disposed || epoch !== walletEpoch) return;
        const found = result.transactions.filter((transaction) => !transaction.pFlags.incoming && !transaction.pFlags.key_change);
        if(found.length) {
          // * the row plays its ending (stars, the gem into the icon) before the transaction takes its place
          sentTransactions.delete(msgHash);
          setSettledTransfers((value) => new Map(value).set(transfer.id, found[0].id));
          await waitWalletSendSettled(transfer.id);
          if(disposed || epoch !== walletEpoch) return;
          removePending(transfer.id);
          if(transfer.nft && found[0].pFlags.failed) hideNft(transfer.nft.address, false);
          mergeTransactions(found, false);
        }
      } catch(err) {}
    }

    await checkUnknownPending(epoch);
  };

  // Resolving an unknown submission checks the chain and can unblock the engine. Throttle it because it takes several requests.
  let journalCheckedAt = 0;
  const checkUnknownPending = async(epoch: number) => {
    const unknown = pending().filter((transfer) => !transfer.msgHash && !transfer.failed);
    if(!unknown.length || Date.now() - journalCheckedAt < JOURNAL_CHECK_INTERVAL) {
      return;
    }

    journalCheckedAt = Date.now();
    const snapshot = await session.resolvePendingSend(status()).catch((): undefined => undefined);
    for(const transfer of unknown) {
      if(disposed || epoch !== walletEpoch) return;
      const verdict = getUnknownTransferVerdict(transfer.id, snapshot, transfer.gasless);
      if(verdict === 'failed') {
        updatePending(transfer.id, {failed: true});
        const failure = snapshot && getGramTransferFailure(snapshot.phase, transfer.gasless);
        if(transfer.draftRandomId && failure) {
          managers.appMessagesManager.failGramTransferDraft(transfer.draftRandomId, failure);
        }
      } else if(verdict === 'done') {
        await refreshHead();
        await waitWalletSendSettled(transfer.id);
        if(disposed || epoch !== walletEpoch) return;
        removePending(transfer.id);
      }
    }
  };

  let stream: WalletStream, streamAddress: string;
  const streamTimers: number[] = [];
  let streamRefresh: number;
  const onStreamEvent = (event: WalletStreamEvent) => {
    if(disposed) return;
    applyStreamEvent(event);
    if(getAppWindow().document.visibilityState !== 'visible') return;
    clearTimeout(streamRefresh);
    streamRefresh = window.setTimeout(() => {
      if(disposed) return;
      refreshStatus(true);
      refreshHead();
    }, 300);
    if(event.type === 'transactions') {
      scheduleHistoryRechecks();
    }
  };

  // Recheck after a stream event because the server's transaction history can lag behind the chain.
  const scheduleHistoryRechecks = () => {
    [3e3, 10e3].forEach((delay) => streamTimers.push(window.setTimeout(() => !disposed && refreshHead(), delay)));
  };

  /**
   * Only a finalized balance goes to the manager (Android does the same; a confirmed one can still be rolled back).
   * What a frame cannot vouch for (its comment, who sent it) comes with the server's copy.
   */
  const applyStreamEvent = (event: WalletStreamEvent) => {
    switch(event.type) {
      case 'state': {
        if(event.finality === 'finalized') managers.appWalletManager.applyStreamBalance(streamAddress, event.balance).catch(noop);
        break;
      }

      case 'transactions': {
        if(event.incoming.length) addStreamRows(event.traceId, event.incoming);
        const trace = normalizeWalletHash(event.traceId);
        if(event.outgoing && pending().some((transfer) => transfer.msgHash && !transfer.failed && normalizeWalletHash(transfer.msgHash) === trace)) {
          checkPending();
        }

        break;
      }

      case 'invalidated': {
        const trace = normalizeWalletHash(event.traceId);
        setStreamRows((rows) => {
          const kept = rows.filter((row) => normalizeWalletHash(row.traceId) !== trace);
          return kept.length === rows.length ? rows : kept;
        });
        break;
      }
    }
  };

  const addStreamRows = (traceId: string, incoming: WalletTransaction[]) => {
    const listed = listedHashes(), known = new Set(streamRows().map((row) => row.hash));
    const fresh = incoming
    .map((transaction): WalletStreamRow => ({hash: normalizeWalletHash(transaction.tx_hash || ''), traceId, transaction, date: Date.now()}))
    .filter((row) => row.hash && !listed.has(row.hash) && !known.has(row.hash));
    if(fresh.length) setStreamRows((rows) => [...fresh, ...rows]);
  };

  const pruneStreamRows = () => {
    const now = Date.now();
    setStreamRows((rows) => {
      const kept = rows.filter((row) => now - row.date < STREAM_ROW_LIFETIME);
      return kept.length === rows.length ? rows : kept;
    });
  };

  const startStream = (address: string) => {
    if(streamAddress === address) return;
    stream?.stop();
    streamAddress = address;
    stream = new WalletStream(managers, address, onStreamEvent);
    stream.start();
  };

  const onStatus = (value: WalletStatus) => {
    if(!disposed) applyStatus(value);
  };

  // * a receipt that already carries the transaction: kept for the pending row it belongs to, which may not
  // * exist yet — the receipt comes with the server's answer, before the send call returns
  const sentTransactions: Map<string, WalletTransaction> = new Map();
  const onTransferSent = (sent: WalletSentTransfer) => {
    if(sent.transaction) sentTransactions.set(sent.msgHash, sent.transaction);
    if(pending().some((transfer) => transfer.msgHash === sent.msgHash)) {
      checkPending();
      return;
    }

    if(sent.own !== false || !listsRestored) return;
    if(pending().some((transfer) => !transfer.msgHash && !transfer.failed)) {
      journalCheckedAt = 0;
      checkPending();
      refreshHead();
    } else if(sent.transaction) {
      sentTransactions.delete(sent.msgHash);
      mergeTransactions([sent.transaction], false);
    } else {
      refreshHead();
      scheduleHistoryRechecks();
    }
  };

  rootScope.addEventListener('wallet_status', onStatus);
  rootScope.addEventListener('wallet_transfer_sent', onTransferSent);

  // * the manager asks the server again only once its answer is old
  const refreshRates = () => managers.appWalletManager.getRates().then((value) => {
    if(value.date !== rates()?.date) setRates(value);
  }, noop);

  const tick = () => {
    if(getAppWindow().document.visibilityState !== 'visible') {
      return;
    }

    pruneStreamRows();
    refreshStatus();
    refreshRates();
    if(Date.now() - historyDate > HISTORY_REFRESH_INTERVAL || pending().length) {
      refreshHead();
    }

    checkPending();
  };

  const interval = window.setInterval(tick, POLL_INTERVAL);

  Promise.resolve(apiManagerProxy.getAppConfig()).then((appConfig) => {
    setConfig({
      minNanos: String(appConfig.wallet_transfer_min_nanos ?? 100000000),
      gaslessMinNanos: String(appConfig.wallet_gasless_min_nanos ?? 100000000),
      gaslessDaily: appConfig.wallet_gasless_daily_transfers ?? 5,
      explorerUrl: appConfig.ton_blockchain_explorer_url || 'https://tonviewer.com',
      usdPerGram: appConfig.ton_usd_rate || 0
    });
  });

  refreshRates();
  managers.appWalletManager.getRememberedStatus().then((value) => {
    if(!value?.presence || value.presence === 'unknown' || disposed || status().presence !== 'unknown') return;
    if(value.date || !value.state) {
      applyStatus(value);
      return;
    }

    // The disk status is for display only. Wait for a server status before reconciling keys or acting on the wallet.
    const address = value.state.address;
    setRemembered(value);
    historyAddress = address;
    listsRestore ??= restoreLists(address);
    statusKnown.resolve();
  }, noop);
  refreshStatus(true).catch(noop).finally(() => {
    statusKnown.resolve();
    statusConfirmed.resolve();
  });

  const dispose = () => {
    disposed = true;
    clearInterval(interval);
    stream?.stop();
    streamTimers.forEach((timer) => clearTimeout(timer));
    clearTimeout(streamRefresh);
    rootScope.removeEventListener('wallet_status', onStatus);
    rootScope.removeEventListener('wallet_transfer_sent', onTransferSent);
  };

  onCleanup(dispose);

  return {
    session,
    managers,
    isOpen: () => !disposed,
    known: statusKnown as Promise<void>,
    confirmed: statusConfirmed as Promise<void>,
    confirmFor,
    status,
    shownStatus,
    deviceMode,
    refreshDeviceMode,
    refreshStatus,
    rates,
    currency,
    setCurrency,
    fiatPerGram,
    config,
    friendlyAddress,
    shownFriendlyAddress,
    history: {
      items,
      transactions,
      visible: visibleTransactions,
      hiddenCount,
      loading: historyLoading,
      loaded: historyLoaded,
      ended: historyEnded,
      error: historyError,
      loadMore,
      refreshHead
    },
    nfts: {
      items: nfts,
      loading: nftsLoading,
      ended: nftsEnded,
      error: nftsError,
      loadMore: loadMoreNfts,
      // * a sent collectible leaves the grid at once: the server lists it until the chain moved it, and a
      // * refresh before that must not bring it back
      remove: (address: string) => hideNft(address, true)
    },
    parked,
    refreshParked,
    pending: {
      list: pending,
      add: addPending,
      update: updatePending,
      remove: removePending,
      settledAs: (id: string) => settledTransfers().get(id)
    },
    dispose
  };
}

export type WalletStore = ReturnType<typeof createWalletStore>;
