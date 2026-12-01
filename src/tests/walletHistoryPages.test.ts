/*
 * The wallet window's history, page by page: a fresh first page that shares nothing with the list shown (a window
 * that started from the cache of an older one) replaces the list, and a page asked for the old list meanwhile is
 * dropped — its cursor would make the next page skip everything between the two. Nothing here talks to a server.
 */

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

  // * the one the user talks to most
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
    // * the last window kept a first page that is long out of date
    fake.wallet.getHistoryCache = async() => ({
      history: {items: page(['old1', 'old2'], 1000, '').transactions, nextOffset: 'old-next', ended: false}
    });

    let store: WalletStore;
    dispose = createRoot((dispose) => {
      store = createWalletStore();
      return dispose;
    });
    await settle();

    // * the cache shows at once and its first page is asked again; the user scrolls on meanwhile
    expect(fake.pages.map((request) => request.offset)).toEqual(['']);
    store.history.loadMore();
    expect(fake.pages.map((request) => request.offset)).toEqual(['', 'old-next']);

    // * more came than a page holds: nothing of the fresh first page is known, it replaces the list
    fake.pages[0].resolve(page(['new1', 'new2'], 2000, 'new-next'));
    await settle();
    expect(store.history.transactions().map((transaction) => transaction.id)).toEqual(['new1', 'new2']);

    // * the old list's next page comes late: it belongs to no list shown now
    fake.pages[1].resolve(page(['old3', 'old4'], 900, 'old-next-2'));
    await settle();
    expect(store.history.transactions().map((transaction) => transaction.id)).toEqual(['new1', 'new2']);
    expect(store.history.loading()).toBe(false);

    // * and the next page goes on from the fresh one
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

      // * drawn: the wallet and its cached history; the store's own status is still nobody's
      expect(store.shownStatus().state.address).toBe('EQ-old');
      expect(store.shownFriendlyAddress()).toBe('EQ-old');
      expect(store.status().presence).toBe('unknown');
      expect(store.friendlyAddress()).toBeUndefined();
      expect(store.history.transactions().map((transaction) => transaction.id)).toEqual(['cached']);
      // * no key reconciled for it — an old wallet's key could be dropped by a wallet that is no longer the account's
      expect(getDeviceMode).not.toHaveBeenCalled();
      expect(getParkedState).not.toHaveBeenCalled();
      expect(fake.pages).toEqual([]);
      let confirmed = false;
      store.confirmed.then(() => confirmed = true);
      // * Add Funds or a collectible pressed on the drawn wallet
      const askedOnOld = store.confirmFor();
      await settle();
      expect(confirmed).toBe(false);

      // * the server says the account's wallet is another one: that one is drawn, its history asked for
      answer({presence: 'ready', date: Date.now(), state: {_: 'walletState', address: 'EQ-new', balance: '0'}});
      await settle();
      expect(confirmed).toBe(true);
      // * what was asked on the drawn wallet does not go on with another one; what is asked now does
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

// * The people the Send screen offers first: whom the history shows the user paid, then whom it shows they got from,
// * then those they talk to most. A transfer the history hides — under the least one it lists — puts nobody there:
// * the screen would offer a person with no row to say why.
describe('the people the Send screen offers first', () => {
  /** a transfer with a Telegram user: paid when the amount is negative */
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
    // * a nanogram from a stranger (666): no row of the history shows it
    const dust = transfer('1', 666, '1');
    expect(await recentFor([dust, transfer('2', 10, '-1000000000')])).toEqual([10, 20]);
    expect(await recentFor([dust, transfer('2', 10, '3000000000')])).toEqual([10, 20]);
  });

  it('take in whoever sent a transfer the history shows', async() => {
    expect(await recentFor([transfer('1', 30, '100000000'), transfer('2', 10, '-1000000000')])).toEqual([10, 30, 20]);
  });
});
