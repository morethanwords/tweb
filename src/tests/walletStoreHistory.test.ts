// @vitest-environment ./src/tests/domEnv.ts
import {createRoot} from 'solid-js';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {WalletNftItem, WalletTransaction} from '@layer';

const fake = vi.hoisted(() => {
  type Page = {transactions: any[], next_offset: string};
  const pages: Array<{offset: string, resolve: (page: Page) => void}> = [];
  const nft = {_: 'walletNftItem', address: 'EQ-nft', name: 'Cat #1'} as any;
  const wallet = {
    getStatus: async() => ({presence: 'ready', date: Date.now(), state: {_: 'walletState', address: 'EQ-wallet', balance: '5000000000'}}),
    getCachedStatus: async(): Promise<any> => undefined,
    getRememberedStatus: async(): Promise<any> => undefined,
    getRates: async(): Promise<any> => ({rates: {}, date: 0}),
    getHistoryCache: async(): Promise<any> => undefined,
    getTransactions: (offset: string): Promise<Page> => new Promise<Page>((resolve) => pages.push({offset, resolve})),
    getNfts: async() => ({items: [] as any[], next_offset: ''}),
    getPendingTransfers: async(): Promise<any[]> => [],
    addPendingTransfer: async() => {},
    updatePendingTransfer: async() => {},
    removePendingTransfer: async() => {},
    getTransactionsByMsgHash: async(): Promise<{transactions: any[]}> => ({transactions: []})
  };

  const users = {
    getTopPeers: async() => [{id: 20, rating: 1}],
    isRegularUser: async() => true
  };

  const session = {
    getDeviceMode: async() => 'full',
    getParkedState: async() => ({wallets: [] as any[]}),
    friendlyAddress: async(address: string) => address,
    resolvePendingSend: async(): Promise<any> => undefined
  };

  return {pages, nft: nft as WalletNftItem, wallet, users, session, sendSettled: Promise.resolve()};
});

vi.mock('@lib/rootScope', () => ({default: {
  myId: 1,
  managers: {appWalletManager: fake.wallet, appUsersManager: fake.users},
  addEventListener: () => {},
  removeEventListener: () => {}
}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getAppConfig: () => ({})}}));
vi.mock('@lib/wallet/walletSession', () => ({default: {get: () => fake.session}}));
vi.mock('@lib/wallet/stream', () => ({
  default: class {
    public start() {}
    public stop() {}
  },
  normalizeWalletHash: (hash: string) => hash
}));
vi.mock('@components/wallet/fiat', () => ({readWalletCurrency: () => 'USD', writeWalletCurrency: () => {}}));
vi.mock('@components/wallet/sendAnimation', () => ({waitWalletSendSettled: () => fake.sendSettled}));

import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import {resetDocumentVisibility, setDocumentVisibility} from '@/tests/helpers/documentVisibility';
import {createWalletStore, WalletStore} from '@components/wallet/store';
import {getRecentRecipients} from '@components/wallet/recipient';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function transaction(id: string, date: number): WalletTransaction {
  return {
    _: 'walletTransaction',
    pFlags: {},
    id,
    amount: '-1000000000',
    fee: '1000',
    date,
    tx_hash: 'hash-' + id,
    peer: {_: 'inputPeerEmpty'}
  } as any as WalletTransaction;
}

const page = (ids: string[], date: number, next: string) => ({
  transactions: ids.map((id, index) => transaction(id, date - index)),
  next_offset: next
});

const defaultWallet = {...fake.wallet};
const defaultSession = {...fake.session};

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  fake.sendSettled = Promise.resolve();
  fake.pages.length = 0;
  Object.assign(fake.wallet, defaultWallet);
  Object.assign(fake.session, defaultSession);
});

describe('the wallet window\'s history', () => {
  it('drops a page asked for a list that a fresh first page replaced since', async() => {
    fake.wallet.getHistoryCache = async() => ({
      history: {items: page(['old1', 'old2'], 1000, '').transactions, nextOffset: 'old-next', ended: false}
    });

    let store!: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();

    expect(fake.pages.map((request) => request.offset)).toEqual(['']);
    store.history.loadMore();
    expect(fake.pages.map((request) => request.offset)).toEqual(['', 'old-next']);

    fake.pages[0].resolve(page(['new1', 'new2'], 2000, 'new-next'));
    await settle();
    expect(store.history.transactions().map((transaction) => transaction.id)).toEqual(['new1', 'new2']);

    fake.pages[1].resolve(page(['old3', 'old4'], 900, 'old-next-2'));
    await settle();
    expect(store.history.transactions().map((transaction) => transaction.id)).toEqual(['new1', 'new2']);
    expect(store.history.loading()).toBe(false);

    store.history.loadMore();
    expect(fake.pages[2].offset).toBe('new-next');
  });
});

describe('a transfer still shown as sending', () => {
  const sent = (id: string, date: number) => ({
    ...transaction(id, date),
    peer: {_: 'walletTransactionPeerAddress', address: 'EQ-recipient'}
  }) as any as WalletTransaction;

  it('is one row with its transaction until it ends, and hides no other transfer', async() => {
    const now = Math.floor(Date.now() / 1000);
    let store!: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();
    store.pending.add({id: 'send-1', nanograms: '1000000000', address: 'EQ-recipient', date: now * 1000, msgHash: 'msg-1'});
    fake.pages.pop()!.resolve({transactions: [sent('new', now), sent('old', now - 600)], next_offset: ''});
    await settle();
    expect(store.history.items().map((item) => item.key)).toEqual(['pending_send-1', 'old']);

    store.pending.update('send-1', {failed: true});
    expect(store.history.items().map((item) => item.key)).toEqual(['pending_send-1', 'new', 'old']);
  });

  it('is one row as soon as the server says which of two transactions is its own', async() => {
    const now = Math.floor(Date.now() / 1000);
    let end!: () => void;
    fake.sendSettled = new Promise<void>((resolve) => end = resolve);
    const other = sent('other', now), own = sent('own', now);
    const found = deferredPromise<{transactions: WalletTransaction[]}>();
    fake.wallet.getTransactionsByMsgHash = () => found;
    let store!: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();
    store.pending.add({id: 'send-1', nanograms: '1000000000', address: 'EQ-recipient', date: now * 1000, msgHash: 'msg-1'});
    fake.pages.pop()!.resolve({transactions: [other, own], next_offset: ''});
    await settle();
    expect(store.history.items().map((item) => item.key)).toEqual(['pending_send-1', 'other', 'own']);

    found.resolve({transactions: [own]});
    await vi.waitFor(() => expect(store.history.items().map((item) => item.key)).toEqual(['pending_send-1', 'other']), {timeout: 5000});
    end();
    await settle();
    expect(store.history.items().map((item) => item.key)).toEqual(['other', 'own']);
  });

  it('leaves the same transfer sent just before it on the list', async() => {
    const now = Math.floor(Date.now() / 1000);
    const first = sent('first', now - 5);
    fake.wallet.getTransactionsByMsgHash = async() => ({transactions: [first]});
    let store!: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();
    fake.pages.pop()!.resolve({transactions: [], next_offset: ''});
    await settle();
    const send = (id: string, msgHash?: string) => store.pending.add({id, nanograms: '1000000000', address: 'EQ-recipient', date: now * 1000, msgHash});
    send('send-1', 'msg-1');
    await vi.waitFor(() => expect(store.history.items().map((item) => item.key)).toEqual(['first']), {timeout: 5000});

    send('send-2');
    expect(store.history.items().map((item) => item.key)).toEqual(['pending_send-2', 'first']);
  });
});

it('takes the new rate while the window stays open, and keeps the last one through a failure', async() => {
  vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']});
  setDocumentVisibility('visible');
  try {
    fake.wallet.getRates = async() => ({rates: {USD: 1}, date: 1});
    let store!: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();
    expect(store.fiatPerGram()).toBe(1);

    fake.wallet.getRates = async() => ({rates: {USD: 2}, date: 2});
    vi.advanceTimersByTime(5000);
    await settle();
    expect(store.fiatPerGram()).toBe(2);

    fake.wallet.getRates = async() => {throw new Error('no network');};
    vi.advanceTimersByTime(5000);
    await settle();
    expect(store.fiatPerGram()).toBe(2);
  } finally {
    resetDocumentVisibility();
    vi.useRealTimers();
  }
});

describe('the wallet the window draws from disk', () => {
  it('is drawn while the server is asked, and nothing acts on it until the server\'s status comes', async() => {
    const getDeviceMode = vi.fn(async() => 'full');
    const getParkedState = vi.fn(async() => ({wallets: [] as any[]}));
    Object.assign(fake.session, {getDeviceMode, getParkedState});
    let answer!: (value: any) => void;
    fake.wallet.getStatus = () => new Promise((resolve) => answer = resolve);
    fake.wallet.getRememberedStatus = async() => ({presence: 'ready', date: 0, state: {_: 'walletState', address: 'EQ-old', balance: '7000000000'}});
    fake.wallet.getHistoryCache = async() => ({
      history: {items: page(['cached'], 1000, '').transactions, nextOffset: '', ended: true}
    });

    let store!: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();

    expect(store.shownStatus().state?.address).toBe('EQ-old');
    expect(store.shownFriendlyAddress()).toBe('EQ-old');
    expect(store.status().presence).toBe('unknown');
    expect(store.friendlyAddress()).toBeUndefined();
    expect(store.history.transactions().map((transaction) => transaction.id)).toEqual(['cached']);
    expect(getDeviceMode).not.toHaveBeenCalled();
    expect(getParkedState).not.toHaveBeenCalled();
    expect(fake.pages).toEqual([]);
    let confirmed = false;
    store.confirmed.then(() => confirmed = true);
    const askedOnOld = store.confirmFor();
    await settle();
    expect(confirmed).toBe(false);

    answer({presence: 'ready', date: Date.now(), state: {_: 'walletState', address: 'EQ-new', balance: '0'}});
    await settle();
    expect(confirmed).toBe(true);
    expect(await askedOnOld).toBe(false);
    expect(await store.confirmFor()).toBe(true);
    expect(store.shownStatus().state?.address).toBe('EQ-new');
    expect(store.friendlyAddress()).toBe('EQ-new');
    expect(store.shownFriendlyAddress()).toBe('EQ-new');
    expect(store.history.transactions()).toEqual([]);
    expect(getDeviceMode).toHaveBeenCalledWith(expect.objectContaining({state: expect.objectContaining({address: 'EQ-new'})}));
    expect(getParkedState).toHaveBeenCalledTimes(1);
    expect(fake.pages.map((request) => request.offset)).toEqual(['']);
  });
});

describe('the people the Send screen offers first', () => {
  const transfer = (id: string, userId: number, amount: string) => ({
    ...transaction(id, 1000 - +id),
    pFlags: amount.startsWith('-') ? {} : {incoming: true},
    amount,
    peer: {_: 'walletTransactionPeerUser', user_id: userId, address: 'EQ-' + userId}
  }) as any as WalletTransaction;

  async function recentFor(transactions: WalletTransaction[]) {
    let store!: WalletStore;
    dispose?.();
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();
    fake.pages.pop()!.resolve({transactions, next_offset: ''});
    await settle();
    return getRecentRecipients(store);
  }

  it('leave out whoever only sent a transfer the history hides', async() => {
    const dust = transfer('1', 666, '1');
    expect(await recentFor([dust, transfer('2', 10, '-1000000000')])).toEqual([10, 20]);
    expect(await recentFor([dust, transfer('2', 10, '3000000000')])).toEqual([10, 20]);
  });

  it('take in whoever sent a transfer the history shows', async() => {
    expect(await recentFor([transfer('1', 30, '100000000'), transfer('2', 10, '-1000000000')])).toEqual([10, 30, 20]);
  });
});

describe('a collectible sent from the wallet window', () => {
  function nftTransaction(failed: boolean): WalletTransaction {
    return {
      _: 'walletTransaction',
      pFlags: failed ? {failed: true} : {},
      id: 'tx-1',
      amount: '-50000000',
      fee: '1000',
      date: Math.floor(Date.now() / 1000),
      tx_hash: 'hash-1',
      peer: {_: 'inputPeerEmpty'},
      nft: fake.nft
    } as any as WalletTransaction;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    fake.wallet.getTransactions = async() => ({transactions: [], next_offset: ''});
    fake.wallet.getNfts = async() => ({items: [fake.nft], next_offset: ''});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function sendCollectible() {
    let store!: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.nfts.items().map((item) => item.address)).toEqual(['EQ-nft']);

    store.nfts.remove(fake.nft.address);
    store.pending.add({id: 'send-1', nanograms: '50000000', address: 'EQ-recipient', date: Date.now(), msgHash: 'msg-1', nft: fake.nft});
    expect(store.nfts.items()).toEqual([]);
    return store;
  }

  it('comes back to the grid when its transfer failed on the chain', async() => {
    fake.wallet.getTransactionsByMsgHash = async() => ({transactions: [nftTransaction(true)]});
    const store = await sendCollectible();

    await vi.advanceTimersByTimeAsync(1000);
    expect(store.pending.list()).toEqual([]);
    expect(store.nfts.items().map((item) => item.address)).toEqual(['EQ-nft']);
  });

  it('stays out of the grid when it left', async() => {
    fake.wallet.getTransactionsByMsgHash = async() => ({transactions: [nftTransaction(false)]});
    const store = await sendCollectible();

    await vi.advanceTimersByTimeAsync(1000);
    expect(store.pending.list()).toEqual([]);
    expect(store.nfts.items()).toEqual([]);
  });
});
