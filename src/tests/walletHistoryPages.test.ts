import {createRoot} from 'solid-js';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {WalletTransaction} from '@layer';

const fake = vi.hoisted(() => {
  type Page = {transactions: any[], next_offset: string};
  const pages: Array<{offset: string, resolve: (page: Page) => void}> = [];
  const wallet = {
    getStatus: async() => ({presence: 'ready', date: Date.now(), state: {_: 'walletState', address: 'EQ-wallet', balance: '5000000000'}}),
    getCachedStatus: async(): Promise<any> => undefined,
    getRememberedStatus: async(): Promise<any> => undefined,
    getRates: async(): Promise<any> => undefined,
    getHistoryCache: async(): Promise<any> => undefined,
    getTransactions: (offset: string) => new Promise<Page>((resolve) => pages.push({offset, resolve})),
    getNfts: async() => ({items: [] as any[], next_offset: ''}),
    getPendingTransfers: async(): Promise<any[]> => [],
    getTransactionsByMsgHash: async() => ({transactions: [] as any[]})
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

  return {pages, wallet, users, session};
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
vi.mock('@components/wallet/sendAnimation', () => ({waitWalletSendSettled: async() => {}}));

import '@helpers/peerIdPolyfill';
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

let dispose: () => void;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  fake.pages.length = 0;
});

describe('the wallet window\'s history', () => {
  it('drops a page asked for a list that a fresh first page replaced since', async() => {
    fake.wallet.getHistoryCache = async() => ({
      history: {items: page(['old1', 'old2'], 1000, '').transactions, nextOffset: 'old-next', ended: false}
    });

    let store: WalletStore;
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

describe('the wallet the window draws from disk', () => {
  it('is drawn while the server is asked, and nothing acts on it until the server\'s status comes', async() => {
    const getDeviceMode = vi.fn(async() => 'full');
    const getParkedState = vi.fn(async() => ({wallets: [] as any[]}));
    const original = {...fake.session}, wallet = {...fake.wallet};
    Object.assign(fake.session, {getDeviceMode, getParkedState});
    let answer: (value: any) => void;
    fake.wallet.getStatus = () => new Promise((resolve) => answer = resolve);
    fake.wallet.getRememberedStatus = async() => ({presence: 'ready', date: 0, state: {_: 'walletState', address: 'EQ-old', balance: '7000000000'}});
    fake.wallet.getHistoryCache = async() => ({
      history: {items: page(['cached'], 1000, '').transactions, nextOffset: '', ended: true}
    });

    try {
      let store: WalletStore;
      dispose = createRoot((dispose) => {
        store = createWalletStore();
        return dispose;
      });
      await settle();

      expect(store.shownStatus().state.address).toBe('EQ-old');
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
      expect(store.shownStatus().state.address).toBe('EQ-new');
      expect(store.friendlyAddress()).toBe('EQ-new');
      expect(store.shownFriendlyAddress()).toBe('EQ-new');
      expect(store.history.transactions()).toEqual([]);
      expect(getDeviceMode).toHaveBeenCalledWith(expect.objectContaining({state: expect.objectContaining({address: 'EQ-new'})}));
      expect(getParkedState).toHaveBeenCalledTimes(1);
      expect(fake.pages.map((request) => request.offset)).toEqual(['']);
    } finally {
      Object.assign(fake.session, original);
      Object.assign(fake.wallet, wallet);
    }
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
    let store: WalletStore;
    dispose?.();
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();
    fake.pages.pop().resolve({transactions, next_offset: ''});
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
