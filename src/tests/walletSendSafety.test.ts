import '@helpers/peerIdPolyfill';
import type {StarGift, WalletNftItem, WebDocument} from '@layer';
import type {WalletCustodyRecord} from '@lib/wallet/vault';
import type {WalletStatus} from '@appManagers/appWalletManager';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import {
  classifyNft,
  classifyWalletNft,
  getFragmentPageUrl,
  getWalletNftCollection,
  getWalletNftFragmentUrl,
  getWalletNftGiftLook,
  getWalletNftLottie,
  getWalletNftTrait,
  isWalletNftGift,
  splitWalletNftNumber,
  WALLET_NFT_LOTTIE_MAX_SIZE,
  WalletNftClassifyInput
} from '@lib/wallet/nftKind';

const fake = vi.hoisted(() => {
  const disk = {
    secrets: new Set<string>(),
    custody: undefined as WalletCustodyRecord | undefined,
    parked: [] as WalletCustodyRecord[],
    broken: false
  };

  class WalletVault {
    public async getCustody() {
      if(disk.broken) throw new Error('IDB');
      return disk.custody;
    }

    public async getParkedCustody() {
      return disk.parked;
    }

    public async hasSecret(ref: string) {
      return disk.secrets.has(ref);
    }
  }

  return {disk, WalletVault};
});

vi.mock('@lib/wallet/vault', async() => ({default: fake.WalletVault, createWalletJournalStore: () => ({}),
  withTabsLock: (await vi.importActual<typeof import('@lib/wallet/vault')>('@lib/wallet/vault')).withTabsLock
}));

import {ApiManager} from '@appManagers/apiManager';
import AppWalletManager from '@appManagers/appWalletManager';
import {TON_EXAMPLE_NON_BOUNCEABLE} from '@/tests/helpers/tonAddresses';
import {GRAM_TRANSFER_RESOLUTION_TIMEOUT} from '@lib/wallet/transferMessages';
import {getWalletLoss, getWalletLossWarnings, readWalletLoss} from '@lib/wallet/logoutLoss';

describe('a request that must never run twice', () => {
  function makeApi(answers: Array<() => Promise<any>>) {
    const wrapApiCall = vi.fn(() => answers.shift()!());
    const networker = {wrapApiCall, attachPromise: vi.fn(), isStopped: () => false};
    const api = {
      baseDcId: 2,
      afterMessageTempIds: {},
      cachedExportPromise: {},
      log: Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn()}),
      getNetworker: vi.fn(async() => networker),
      logOut: vi.fn()
    };

    const invoke = (options: any) => ApiManager.prototype.invokeApi.call(api, 'wallet.sendTransfer', {}, options);
    return {wrapApiCall, invoke};
  }

  const fail = (code: number, type: string) => () => Promise.reject({code, type});
  const ok = () => Promise.resolve({_: 'updates', updates: []});

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is not resent after a 5xx, nor after an error nobody could read', async() => {
    for(const [code, type] of [[500, 'INTERNAL'], [400, 'UNKNOWN']] as const) {
      const {wrapApiCall, invoke} = makeApi([fail(code, type), ok]);
      await expect(invoke({noRetry: true, noErrorBox: true})).rejects.toMatchObject({code, type});
      expect(wrapApiCall).toHaveBeenCalledTimes(1);
    }
  });

  it('while any other request still is', async() => {
    vi.useFakeTimers();
    const {wrapApiCall, invoke} = makeApi([fail(500, 'INTERNAL'), ok]);
    const promise = invoke({noErrorBox: true});
    await vi.advanceTimersByTimeAsync(1000);
    await expect(promise).resolves.toMatchObject({_: 'updates'});
    expect(wrapApiCall).toHaveBeenCalledTimes(2);
  });
});

describe('a Gram transfer handed to the server', () => {
  function makeManager(answer: () => Promise<any>) {
    const manager = Object.create(AppWalletManager.prototype) as AppWalletManager;
    const messages = {
      createGramTransferDraft: vi.fn(),
      failGramTransferDraft: vi.fn(),
      dropGramTransferDraft: vi.fn()
    };
    const invokeApi = vi.fn((..._args: any[]) => answer());
    Object.assign(manager, {
      apiManager: {invokeApi},
      appUsersManager: {getUserInput: () => ({_: 'inputUser', user_id: 5}), getUser: () => ({id: 5})},
      appMessagesManager: messages,
      apiUpdatesManager: {processUpdateMessage: vi.fn()},
      log: Object.assign(vi.fn(), {error: vi.fn()})
    });

    const send = (data: {dataNormal?: Uint8Array, dataGasless?: Uint8Array} = {}) => manager.sendTransfer({
      dataNormal: new Uint8Array([1]),
      userId: 5 as UserId,
      randomId: '777',
      draft: {amount: '1000000000', address: 'UQ-recipient'},
      ...data
    });

    return {messages, invokeApi, send};
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes once: the request layer never resends it', async() => {
    const {invokeApi, send} = makeManager(() => Promise.reject({code: 500, type: 'INTERNAL'}));
    await expect(send()).rejects.toMatchObject({type: 'INTERNAL'});
    expect(invokeApi.mock.calls[0][0]).toBe('wallet.sendTransfer');
    expect(invokeApi.mock.calls[0][2]).toMatchObject({noRetry: true});
  });

  it('fails its chat message on a refusal the server sent', async() => {
    const {messages, send} = makeManager(() => Promise.reject({code: 400, type: 'WALLET_TRANSFER_SEND_FAILED'}));
    await expect(send()).rejects.toBeDefined();
    expect(messages.failGramTransferDraft).toHaveBeenCalledWith('777', 'WALLET_TRANSFER_SEND_FAILED');
    await vi.advanceTimersByTimeAsync(GRAM_TRANSFER_RESOLUTION_TIMEOUT);
    expect(messages.dropGramTransferDraft).not.toHaveBeenCalled();
  });

  it('takes its chat message away, never fails it, when nobody can tell how it went', async() => {
    for(const error of [{code: 500, type: 'INTERNAL'}, {code: 400, type: 'RANDOM_ID_DUPLICATE'}, {code: 400, type: 'NETWORK_BAD_RESPONSE'}]) {
      const {messages, send} = makeManager(() => Promise.reject(error));
      await expect(send()).rejects.toBeDefined();
      await vi.advanceTimersByTimeAsync(GRAM_TRANSFER_RESOLUTION_TIMEOUT - 1);
      expect(messages.dropGramTransferDraft).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(messages.dropGramTransferDraft, error.type).toHaveBeenCalledWith('777');
      expect(messages.failGramTransferDraft, error.type).not.toHaveBeenCalled();
    }
  });

  it('refuses a copy too big for the server before anything shows in the chat', async() => {
    const {messages, invokeApi, send} = makeManager(() => Promise.resolve({}));
    for(const data of [{dataNormal: new Uint8Array(16 * 1024 + 1)}, {dataNormal: new Uint8Array(0)}, {dataGasless: new Uint8Array(16 * 1024 + 1)}]) {
      await expect(send(data)).rejects.toMatchObject({type: 'WALLET_TRANSFER_DATA_INVALID', code: 400});
    }

    expect(invokeApi).not.toHaveBeenCalled();
    expect(messages.createGramTransferDraft).not.toHaveBeenCalled();
  });

  it('takes a receipt that names one message, as the server wrote it', async() => {
    const receipt = (msgHash: string, gasless?: boolean) => ({_: 'updateSentWalletTransaction', msg_hash: msgHash, pFlags: gasless ? {gasless: true} : {}});
    const answer = (...updates: any[]) => ({_: 'updates', updates, users: [] as any[], chats: [] as any[], date: 0, seq: 0});

    const {send} = makeManager(() => Promise.resolve(answer(receipt('any bytes, any length'))));
    expect(await send()).toMatchObject({msgHash: 'any bytes, any length'});
    for(const updates of [[receipt('')], [receipt('a'), receipt('b')], [receipt('a'), receipt('a', true)]]) {
      const {send} = makeManager(() => Promise.resolve(answer(...updates)));
      await expect(send()).rejects.toMatchObject({type: 'WALLET_TRANSFER_RECEIPT_MISSING'});
    }
  });

  it('takes its chat message away when the server never answers at all', async() => {
    const {messages, send} = makeManager(() => new Promise(() => {}));
    send().catch(() => {});
    await vi.advanceTimersByTimeAsync(GRAM_TRANSFER_RESOLUTION_TIMEOUT);
    expect(messages.dropGramTransferDraft).toHaveBeenCalledWith('777');
  });

  it('takes its chat message away when the server posts none for the transfer it took', async() => {
    const {messages, send} = makeManager(() => Promise.resolve({_: 'updateShort', date: 0, update: {_: 'updateSentWalletTransaction', msg_hash: 'h', pFlags: {}}}));
    expect(await send()).toMatchObject({msgHash: 'h'});
    await vi.advanceTimersByTimeAsync(GRAM_TRANSFER_RESOLUTION_TIMEOUT);
    expect(messages.dropGramTransferDraft).toHaveBeenCalledWith('777');
    expect(messages.failGramTransferDraft).not.toHaveBeenCalled();
  });
});

describe('what logging out destroys of the wallet', () => {
  const SERVED = 'UQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqEBI';
  const SERVED_BOUNCEABLE = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N';
  const OTHER = 'UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA';
  const KEY = '11'.repeat(32);
  const OLD_KEY = '22'.repeat(32);

  function record(id: string, address: string, signingKey = KEY, extra?: Partial<WalletCustodyRecord>): WalletCustodyRecord {
    fake.disk.secrets.add('secret:' + id);
    return {recordId: id, address, anchorKey: KEY, signingKey, secretRef: 'secret:' + id, network: 'mainnet', date: 0, ...extra};
  }

  function status(backup: boolean, key = KEY): WalletStatus {
    return {
      presence: 'ready',
      date: 0,
      state: {_: 'walletState', pFlags: backup ? {backup_enabled: true} : {}, address: SERVED, public_key: bytesFromHex(key), balance: '0'}
    };
  }

  const none = {unbacked: 0, parked: 0, rotating: 0, unknown: false};

  beforeEach(() => {
    fake.disk.secrets.clear();
    fake.disk.custody = undefined;
    fake.disk.parked = [];
    fake.disk.broken = false;
  });

  it('loses nothing of a key Telegram\'s backup holds', () => {
    expect(getWalletLoss(record('a', SERVED_BOUNCEABLE), [], status(true))).toEqual(none);
  });

  it('loses the key of the served wallet that no backup holds, or holds an older key of', () => {
    expect(getWalletLoss(record('a', SERVED), [], status(false))).toEqual({...none, unbacked: 1});
    expect(getWalletLoss(record('a', SERVED, KEY, {rotatedSinceBackup: true}), [], status(true))).toEqual({...none, unbacked: 1});
  });

  it('counts the keys of other wallets, not an older phrase of the served one', () => {
    const parked = [record('b', OTHER), record('c', SERVED, OLD_KEY)];
    expect(getWalletLoss(record('a', OTHER), parked, status(true))).toEqual({...none, parked: 2});
  });

  it('counts a key update the chain has not settled', () => {
    const pendingRotation = {recordId: 'n', secretRef: 'secret:n', operationId: 'op', newSigningKey: OLD_KEY, validUntil: 0};
    expect(getWalletLoss(record('a', SERVED, KEY, {pendingRotation}), [], status(true))).toEqual({...none, rotating: 1});
  });

  it('cannot tell what the device\'s key is worth while the served wallet is not known', () => {
    expect(getWalletLoss(record('a', SERVED), [record('b', OTHER)], undefined)).toEqual({...none, parked: 1, unknown: true});
    expect(getWalletLoss(record('a', SERVED), [], {presence: 'error', date: 0})).toEqual({...none, unknown: true});
  });

  it('says it in tdesktop\'s order', () => {
    expect(getWalletLossWarnings(none)).toEqual([]);
    expect(getWalletLossWarnings({unbacked: 1, parked: 2, rotating: 1, unknown: true})).toEqual([
      ['Wallet.Logout.Local', [1]],
      ['Wallet.Logout.Parked', [2]],
      ['Wallet.Logout.Rotating', [1]],
      ['Wallet.Logout.Unknown']
    ]);
  });

  it('reads the vault without asking the server when it holds no key', async() => {
    const getStatus = vi.fn(async() => status(false));
    const orphan = record('a', SERVED);
    fake.disk.secrets.delete(orphan.secretRef);
    fake.disk.custody = orphan;
    expect(await readWalletLoss(1 as UserId, getStatus)).toEqual(none);
    expect(getStatus).not.toHaveBeenCalled();

    fake.disk.custody = record('a', SERVED);
    fake.disk.parked = [record('b', OTHER)];
    expect(await readWalletLoss(1 as UserId, getStatus)).toEqual({...none, unbacked: 1, parked: 1});
  });

  it('warns of what it cannot read', async() => {
    fake.disk.broken = true;
    expect(await readWalletLoss(1 as UserId, async() => status(true))).toEqual({...none, unknown: true});
  });
});

describe('wallet address owners', () => {
  const ADDRESS = 'UQCQmbqOA_c8Uagw99U2NPMFFtwfjblg6tCJrI-5Jgc9AtO9';
  const SELF = 1;
  const SENDER = 2;

  function makeKnown(options: {
    cached?: Record<number, string>,
    loaded?: Record<number, string>,
    walletAddresses?: Record<number, string>,
    getProfile?: (id: number) => any
  }) {
    const card = (cards: Record<number, string> | undefined, id: number) => cards?.[id] && {wallet_card: {address: cards[id]}};
    const appProfileManager = {
      getCachedFullUser: vi.fn((id: number) => card(options.cached, id)),
      getProfile: vi.fn(options.getProfile ?? (async(id: number) => card(options.loaded, id) || {}))
    };
    const get = (load?: boolean) => AppWalletManager.prototype.getKnownAddressOwner.call({
      rootScope: {myId: SELF},
      appStateManager: {getState: async() => ({walletAddresses: options.walletAddresses ?? {}})},
      appProfileManager
    }, ADDRESS, [SENDER], load);
    return {get, appProfileManager};
  }

  function getKnown(cards: Record<number, string>, walletAddresses?: Record<number, string>) {
    return makeKnown({cached: cards, walletAddresses}).get();
  }

  function saveAddress(walletAddresses: Record<number, string>, userId: number, address?: string) {
    const pushToState = vi.fn();
    const peersStorage = {requestPeer: vi.fn(), releasePeer: vi.fn()};
    return AppWalletManager.prototype.saveWalletAddress.call({
      appStateManager: {getState: async() => ({walletAddresses}), pushToState},
      peersStorage
    }, userId, address).then(() => ({pushToState, peersStorage}));
  }

  describe('the owner the server names', () => {
    const KEY = new Uint8Array(32).fill(7);
    const ask = (addresses: object[]) => {
      const userAddresses = new Map();
      return AppWalletManager.prototype.getAddressOwner.call({
        apiManager: {invokeApiSingle: async() => ({_: 'wallet.userAddresses', addresses, users: []})},
        appPeersManager: {saveApiPeers: () => {}},
        userAddresses
      }, ADDRESS).then((owner) => ({owner, userAddresses}));
    };

    it('comes with the key when the server names no user', async() => {
      const entry = {_: 'walletUserAddress', address: ADDRESS, public_key: KEY};
      const {owner, userAddresses} = await ask([entry]);
      expect(owner).toEqual(entry);
      expect(userAddresses.size).toBe(0);
    });

    it('is never taken from an answer about another address', async() => {
      expect((await ask([{_: 'walletUserAddress', address: TON_EXAMPLE_NON_BOUNCEABLE, public_key: KEY}])).owner).toBeUndefined();
      const {owner, userAddresses} = await ask([{_: 'walletUserAddress', user_id: 7, address: TON_EXAMPLE_NON_BOUNCEABLE, public_key: KEY}]);
      expect(owner).toBeUndefined();
      expect(userAddresses.size).toBe(0);
    });
  });

  describe('the memory of wallets', () => {
    it('keeps what a profile shows, and the user with it', async() => {
      const addresses = {};
      const {pushToState, peersStorage} = await saveAddress(addresses, 7, ADDRESS);
      expect(addresses).toEqual({7: ADDRESS});
      expect(pushToState).toHaveBeenCalledOnce();
      expect(peersStorage.requestPeer).toHaveBeenCalledOnce();
    });

    it('writes nothing when nothing changed', async() => {
      expect((await saveAddress({7: ADDRESS}, 7, ADDRESS)).pushToState).not.toHaveBeenCalled();
      expect((await saveAddress({}, 7)).pushToState).not.toHaveBeenCalled();
    });

    it('forgets a wallet the profile no longer shows', async() => {
      const addresses = {7: ADDRESS};
      const {peersStorage} = await saveAddress(addresses, 7);
      expect(addresses).toEqual({});
      expect(peersStorage.releasePeer).toHaveBeenCalledOnce();
    });
  });

  describe('the known owner of an address', () => {
    it('is remembered from a profile opened before', async() => {
      expect(await getKnown({}, {7: ADDRESS})).toBe(7);
    });

    it('is who the card at hand says', async() => {
      expect(await getKnown({[SENDER]: ADDRESS})).toBe(SENDER);
    });

    it('is our own account when the card is ours', async() => {
      expect(await getKnown({[SELF]: ADDRESS})).toBe(SELF);
    });

    it('is nobody when no profile shows it', async() => {
      expect(await getKnown({})).toBeUndefined();
    });

    it('asks no profile that is not loaded yet, so that the server is not held back', async() => {
      const {get, appProfileManager} = makeKnown({loaded: {[SENDER]: ADDRESS}});
      expect(await get()).toBeUndefined();
      expect(appProfileManager.getProfile).not.toHaveBeenCalled();
    });

    it('loads every profile at hand at once when asked to', async() => {
      const resolvers: Array<() => void> = [];
      const {get, appProfileManager} = makeKnown({
        getProfile: (id) => new Promise((resolve) => resolvers.push(() => resolve(id === SENDER ? {wallet_card: {address: ADDRESS}} : {})))
      });
      const result = get(true);
      await vi.waitFor(() => expect(appProfileManager.getProfile).toHaveBeenCalledTimes(2));
      resolvers.forEach((resolve) => resolve());
      expect(await result).toBe(SENDER);
    });

    it('takes a profile that cannot be loaded for one with no card', async() => {
      const {get} = makeKnown({
        getProfile: (id) => id === SENDER ? Promise.reject({type: 'USER_ID_INVALID'}) : Promise.resolve({wallet_card: {address: ADDRESS}})
      });
      expect(await get(true)).toBe(SELF);
    });
  });
});

// Keep Desktop's gram_nft_tests.cpp fixtures so both clients check classification against the same on-chain collections.
const FOREIGN_RAW = '0:0c8f3fcc4abd589206a2cdf1469e37092c1adad272fbe7db97104569c16f0ff2';
const NUMBER_RAW = '0:0e41dc1dc3c9067ed24248580e12b3359818d83dee0304fabcf80845eafafdb2';
const USERNAME_RAW = '0:80d78a35f955a14b679faa887ff4cd5bfc0f43b4a4eea2a7e6927f3701b273c2';
const GIFT_COLLECTION_RAW = '0:4C71F300665314AF55B75FC91D130DDF24C5006961F8F9772613947945F14863';
const NUMBER_FRIENDLY = 'EQAOQdwdw8kGftJCSFgOErM1mBjYPe4DBPq8-AhF6vr9si5N';
const USERNAME_FRIENDLY = 'EQCA14o1-VWhS2efqoh_9M1b_A9DtKTuoqfmkn83AbJzwnPi';
const GIFT_ITEM_RAW = '0:CA0CFD519F763102B5BEC9D9E3AF43592EA362FB773FA319EA09C4F162C171E0';
const GIFT_ITEM_FRIENDLY = 'EQDKDP1Rn3YxArW-ydnjr0NZLqNi-3c_oxnqCcTxYsFx4IUQ';

const GIFT_URI = 'https://nft.fragment.com/gift/deskcalendar-45754.json';
const NUMBER_URI = 'https://nft.fragment.com/number/88807684929.json';

const expectClass = (input: WalletNftClassifyInput, kind: string, key = '') => {
  expect(classifyNft(input)).toEqual({kind, key});
};

describe('Telegram collectibles', () => {
  test('a gift URI nominates its slug whatever the collection', () => {
    expectClass({collection: FOREIGN_RAW, contentUri: GIFT_URI}, 'gift', 'deskcalendar-45754');
    expectClass({collection: GIFT_COLLECTION_RAW, contentUri: GIFT_URI}, 'gift', 'deskcalendar-45754');
  });

  test('numbers and usernames only in their own collection', () => {
    expectClass({collection: NUMBER_RAW, contentUri: NUMBER_URI}, 'number', '88807684929');
    expectClass({collection: NUMBER_RAW.toUpperCase(), contentUri: NUMBER_URI}, 'number', '88807684929');
    expectClass(
      {collection: USERNAME_RAW.toUpperCase(), contentUri: 'https://nft.fragment.com/username/katrinakaif.json'},
      'username',
      'katrinakaif'
    );
    expectClass({collection: FOREIGN_RAW, contentUri: NUMBER_URI}, 'generic');
  });

  test('a slug that leaves the allowed characters is none', () => {
    expectClass({collection: GIFT_COLLECTION_RAW, contentUri: 'https://nft.fragment.com/gift/sub/dir.json'}, 'generic');
  });

  test('the key from the media when the URI has none', () => {
    expectClass(
      {collection: FOREIGN_RAW, image: 'https://nft.fragment.com/gift/deskcalendar-45754.webp'},
      'gift',
      'deskcalendar-45754'
    );
    expectClass({
      collection: FOREIGN_RAW,
      imageSmall: 'https://imgproxy.toncenter.com/CLisjZYndcPa0HF7lUeL2LkBthE4L7OJ04Gp8GEDknE/pr:small/aHR0cHM6Ly9uZnQuZnJhZ21lbnQuY29tL2dpZnQvZGVza2NhbGVuZGFyLTQ1NzU0LndlYnA',
      lottie: 'https://nft.fragment.com/gift/deskcalendar-45754.lottie.json'
    }, 'gift', 'deskcalendar-45754');
    expectClass(
      {collection: NUMBER_RAW, name: '+888 0768 4929', image: 'https://nft.fragment.com/number/88807684929.webp'},
      'number',
      '88807684929'
    );
    expectClass(
      {collection: FOREIGN_RAW, name: '+888 0768 4929', image: 'https://nft.fragment.com/number/88807684929.webp'},
      'generic'
    );
  });

  test('the key from the name as the last resort', () => {
    expectClass({collection: NUMBER_RAW, name: '+888 0768 4929'}, 'number', '88807684929');
    expectClass({collection: USERNAME_RAW, name: '@tolya'}, 'username', 'tolya');
    expectClass({collection: USERNAME_RAW, name: 'tolya'}, 'username', 'tolya');
    expectClass({collection: USERNAME_RAW, name: '@to.lya'}, 'username');
    expectClass({collection: NUMBER_RAW, name: '888 0768 4929'}, 'number');
    expectClass({collection: NUMBER_RAW, name: '+888-0768'}, 'number');
  });

  test('nothing else makes a Telegram collectible', () => {
    expectClass({collection: FOREIGN_RAW, image: 'https://example.com/gift/x.webp'}, 'generic');
    expectClass({collection: FOREIGN_RAW, image: 'https://nft.fragment.com/gift/../x.webp'}, 'generic');
    expectClass({collection: FOREIGN_RAW, image: 'https://nft.fragment.com/gift/x%2Fy.webp'}, 'generic');
    expectClass({collection: FOREIGN_RAW, name: 'Some Item #1'}, 'generic');
    expectClass({collection: FOREIGN_RAW, contentUri: 'http://192.236.162.114/nft/1.json'}, 'generic');
    for(const contentUri of [
      'https://888ton2.pages.dev/nft/13.json',
      'https://hamstrcombat.github.io/hmstr/metadata.json?aUn8uheb7onG13AVFMiEl',
      'http://ntf.pages.dev/777.json?qZhoT8SDfV-DKUnT4XWAm',
      'ipfs://QmZUbAvRbmwbn26fq2312fp67c6iZD2vK1NmwmimWTnA38',
      'tonstorage://6BF34B39DC5FD6AC4FF845722E16EA8574A2504B7C6E1F0DF375805B69AAABE5/2006.json'
    ]) {
      expectClass({contentUri}, 'generic');
    }
  });
});

describe('the server\'s collectibles', () => {
  const document = (url: string, noProxy?: boolean): WebDocument => noProxy ?
    {_: 'webDocumentNoProxy', url, size: 0, attributes: []} :
    {_: 'webDocument', url, access_hash: '1', size: 0, attributes: []};

  const item = (fields: Partial<WalletNftItem>): WalletNftItem => ({
    _: 'wallet.nftItem',
    address: GIFT_ITEM_FRIENDLY,
    owner_address: 'UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA',
    index: '1',
    ...fields
  });

  test('a collection in any form, the key from the content URL', () => {
    expect(classifyWalletNft(item({
      collection_address: NUMBER_FRIENDLY,
      name: '+888 0768 4929',
      content_url: document(NUMBER_URI)
    }))).toEqual({kind: 'number', key: '88807684929'});
    expect(classifyWalletNft(item({
      collection_address: USERNAME_FRIENDLY,
      name: '@katrinakaif',
      image: document('https://nft.fragment.com/username/katrinakaif.webp')
    }))).toEqual({kind: 'username', key: 'katrinakaif'});
    expect(classifyWalletNft(item({
      collection_address: GIFT_COLLECTION_RAW,
      content_url: document(GIFT_URI)
    }))).toEqual({kind: 'gift', key: 'deskcalendar-45754'});
  });

  test('a document the client never fetches counts as none', () => {
    expect(classifyWalletNft(item({
      collection_address: GIFT_COLLECTION_RAW,
      content_url: document(GIFT_URI, true)
    }))).toEqual({kind: 'generic', key: ''});
    expect(classifyWalletNft(item({
      collection_address: NUMBER_FRIENDLY,
      name: '+888 0768 4929',
      content_url: document(NUMBER_URI, true)
    }))).toEqual({kind: 'number', key: '88807684929'});
  });

  test('sold on fragment.com by kind and key', () => {
    expect(getWalletNftFragmentUrl({kind: 'gift', key: 'deskcalendar-45754'})).toBe('https://fragment.com/gift/deskcalendar-45754');
    expect(getWalletNftFragmentUrl({kind: 'username', key: 'katrinakaif'})).toBe('https://fragment.com/username/katrinakaif');
    expect(getWalletNftFragmentUrl({kind: 'number', key: '88807684929'})).toBe('https://fragment.com/number/88807684929');
    expect(getWalletNftFragmentUrl({kind: 'username', key: ''})).toBeUndefined();
    expect(getWalletNftFragmentUrl({kind: 'generic', key: ''})).toBeUndefined();
  });

  test('a gift is the item only at the item\'s own address', () => {
    const gift = (gift_address?: string) => ({_: 'starGiftUnique', gift_address} as StarGift.starGiftUnique);
    expect(isWalletNftGift(gift(GIFT_ITEM_RAW), GIFT_ITEM_FRIENDLY)).toBe(true);
    expect(isWalletNftGift(gift(GIFT_ITEM_FRIENDLY), GIFT_ITEM_RAW.toLowerCase())).toBe(true);
    expect(isWalletNftGift(gift(FOREIGN_RAW), GIFT_ITEM_FRIENDLY)).toBe(false);
    expect(isWalletNftGift(gift(), GIFT_ITEM_FRIENDLY)).toBe(false);
    expect(isWalletNftGift({_: 'starGift'} as StarGift, GIFT_ITEM_FRIENDLY)).toBe(false);
    expect(isWalletNftGift(gift('not an address'), 'not an address')).toBe(false);
    expect(isWalletNftGift(undefined as unknown as StarGift, GIFT_ITEM_FRIENDLY)).toBe(false);
  });

  test('a gift\'s model and backdrop from its traits', () => {
    const trait = (trait_type: string, value: string) => ({_: 'wallet.nftAttribute' as const, trait_type, value});
    expect(getWalletNftGiftLook({attributes: [
      trait('Model', 'Red Pen'),
      trait('Backdrop', 'Azure Blue'),
      trait('Symbol', 'Flower Cross')
    ]})).toEqual({model: 'Red Pen', backdrop: 'Azure Blue'});
    expect(getWalletNftGiftLook({attributes: [trait('Model', 'Red Pen')]})).toBeUndefined();
    expect(getWalletNftGiftLook({})).toBeUndefined();
  });

  test('a trait by its type, whatever its case and spaces', () => {
    const trait = (trait_type: string, value: string) => ({_: 'wallet.nftAttribute' as const, trait_type, value});
    const item = {attributes: [trait(' Symbol ', ' Flower Cross '), trait('Model', '')]};
    expect(getWalletNftTrait(item, 'symbol')).toBe('Flower Cross');
    expect(getWalletNftTrait(item, 'model')).toBeUndefined();
    expect(getWalletNftTrait({}, 'model')).toBeUndefined();
  });

  test('the number after the name, split off', () => {
    expect(splitWalletNftNumber('Plush Pepe #12')).toEqual(['Plush Pepe ', '#12']);
    expect(splitWalletNftNumber('#7')).toEqual(['', '#7']);
    expect(splitWalletNftNumber('Item #12a')).toEqual(['Item #12a', '']);
    expect(splitWalletNftNumber('@username')).toEqual(['@username', '']);
  });

  test('a collection page only on fragment.com over https', () => {
    expect(getFragmentPageUrl('https://fragment.com/gifts/plushpepe')).toBe('https://fragment.com/gifts/plushpepe');
    expect(getFragmentPageUrl(' https://FRAGMENT.com/gifts ')).toBe('https://fragment.com/gifts');
    expect(getFragmentPageUrl('http://fragment.com/gifts')).toBeUndefined();
    expect(getFragmentPageUrl('https://nft.fragment.com/gift/a.json')).toBeUndefined();
    expect(getFragmentPageUrl('https://fragment.com.evil.example/gifts')).toBeUndefined();
    expect(getFragmentPageUrl('https://user@fragment.com/gifts')).toBeUndefined();
    expect(getFragmentPageUrl('https://fragment.com:8443/gifts')).toBeUndefined();
    expect(getFragmentPageUrl('javascript:alert(1)')).toBeUndefined();
    expect(getFragmentPageUrl(42)).toBeUndefined();
    expect(getFragmentPageUrl('not a url')).toBeUndefined();
  });

  test('the collection from the metadata, flat or nested', () => {
    const extra = (value: unknown) => ({extra: {_: 'dataJSON' as const, data: JSON.stringify(value)}});
    expect(getWalletNftCollection(extra({collection_name: ' Plush Pepes ', collection_url: 'https://fragment.com/gifts/plushpepe'})))
    .toEqual({name: 'Plush Pepes', url: 'https://fragment.com/gifts/plushpepe'});
    expect(getWalletNftCollection(extra({collection: {name: 'Punks', external_link: 'https://punks.example.com', url: 'https://fragment.com/punks'}})))
    .toEqual({name: 'Punks', url: 'https://fragment.com/punks'});
    expect(getWalletNftCollection(extra({collection_name: 'Flat', collection: {name: 'Nested'}})).name).toBe('Flat');
    expect(getWalletNftCollection(extra({collection_name: '', collection: 'Punks'}))).toEqual({name: undefined, url: undefined});
    expect(getWalletNftCollection(extra([1, 2]))).toEqual({name: undefined, url: undefined});
    expect(getWalletNftCollection({extra: {_: 'dataJSON', data: '{broken'}})).toEqual({name: undefined, url: undefined});
    expect(getWalletNftCollection({})).toEqual({name: undefined, url: undefined});
  });

  test('an animation only through the proxy and not too big', () => {
    const url = 'https://nft.fragment.com/gift/a.lottie.json';
    const proxied = (size: number): {lottie: WebDocument} => ({lottie: {_: 'webDocument', url, size, attributes: [], access_hash: 0}});
    expect(getWalletNftLottie(proxied(1000))).toBeTruthy();
    expect(getWalletNftLottie(proxied(0))).toBeTruthy();
    expect(getWalletNftLottie(proxied(WALLET_NFT_LOTTIE_MAX_SIZE + 1))).toBeUndefined();
    expect(getWalletNftLottie({lottie: {_: 'webDocumentNoProxy', url, size: 1000, attributes: []}})).toBeUndefined();
    expect(getWalletNftLottie({})).toBeUndefined();
  });
});
