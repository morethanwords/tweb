import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {AppPhotosManager} from '@appManagers/appPhotosManager';
import AppPaymentsManager from '@appManagers/appPaymentsManager';
import {ReferencesStorage} from '@lib/storages/references';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import photo from '@/tests/helpers/referencePhoto';
import makeSpyLogger from '@/tests/helpers/spyLogger';
import {starsStatus} from '@/tests/helpers/starsBalance';
import type {PaymentsStarsStatus, Photo, StarsTransaction} from '@layer';

// The media a paid post unlocked is shown in the Stars history, and its file reference expires like any other. It is
// renewed by asking for the transaction again (payments.getStarsTransactionsByID, tdlib's fileSourceStarTransaction):
// with nothing to renew it, the media of an older purchase never loaded again.

const MY_ID = (1 as UserId).toPeerId(false);
const CHANNEL_ID = 77 as ChatId;
const BOT_ID = (5 as UserId).toPeerId(false);

const transaction = (id: string, media: Photo.photo, options: Partial<StarsTransaction> = {}): StarsTransaction => ({
  _: 'starsTransaction', pFlags: {}, id, date: 0,
  amount: {_: 'starsAmount', amount: '-10', nanos: 0},
  peer: {_: 'starsTransactionPeer', peer: {_: 'peerChannel', channel_id: CHANNEL_ID}},
  msg_id: 3,
  extended_media: [{_: 'messageMediaPhoto', pFlags: {}, photo: media}],
  ...options
});

const status = (...history: StarsTransaction[]): PaymentsStarsStatus => ({...starsStatus(100), history});

// * what a download hands over when the server answers FILE_REFERENCE_EXPIRED: the bytes it used; the new ones, or why not
const renew = (references: ReferencesStorage, bytes: number[]) => references.refreshReference(bytes).then(
  (renewed) => [...renewed],
  (err: ApiError) => err.type
);

function setup(answer: StarsTransaction) {
  const messages = new AppMessagesManager();
  const references = new ReferencesStorage();
  const photos = new AppPhotosManager();
  const payments = new AppPaymentsManager();
  const log = makeSpyLogger();

  // * what the server holds now: the transaction, its media with a fresh reference
  const asked: {method: string, params: any}[] = [];
  const invokeApiSingleProcess = vi.fn(async({method, params, processResult}: any) => {
    asked.push({method, params});
    if(method !== 'payments.getStarsTransactionsByID') throw new Error('unexpected ' + method);
    return processResult(status(answer));
  });

  const appPeersManager = {
    getPeerId,
    isChannel: (peerId: PeerId) => peerId.isAnyChat(),
    getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerUser', user_id: peerId.toUserId(), access_hash: '0'}),
    saveApiPeers: vi.fn()
  };
  const appMessagesIdsManager = new AppMessagesIdsManager();

  Object.assign(references, {log, appMessagesManager: messages, appPaymentsManager: payments, apiFileManager: {cancelDownloadByReference: vi.fn()}});
  Object.assign(photos, {photos: {}, referencesStorage: references});
  Object.assign(messages as any, {appPhotosManager: photos, referencesStorage: references, appPeersManager, appMessagesIdsManager});
  Object.assign(payments as any, {
    rootScope: {myId: MY_ID},
    apiManager: {invokeApiSingleProcess},
    appPeersManager,
    appMessagesIdsManager,
    appMessagesManager: messages
  });

  return {references, photos, payments, asked};
}

describe('the media of a Stars transaction', () => {
  it('renews its expired file reference by asking for the transaction again', async() => {
    const {references, photos, payments, asked} = setup(transaction('tx1', photo('bought', [4, 5, 6])));
    (payments as any).saveStarsStatus(status(transaction('tx1', photo('bought', [1, 2, 3]))));
    const stored = photos.getPhoto('bought');

    expect(await renew(references, [1, 2, 3])).toEqual([4, 5, 6]);
    expect(asked).toEqual([{
      method: 'payments.getStarsTransactionsByID',
      params: {peer: {_: 'inputPeerSelf'}, ton: undefined, id: [{_: 'inputStarsTransaction', pFlags: {refund: undefined}, id: 'tx1'}]}
    }]);
    // * the very object a download reads its parts by
    expect(photos.getPhoto('bought')).toBe(stored);
    expect([...stored.file_reference]).toEqual([4, 5, 6]);
  });

  it('of a refund, of a TON payment, or in a bot\'s balance, asks for it as it was listed', async() => {
    const refund = transaction('tx2', photo('refunded', [4, 4, 4]), {pFlags: {refund: true}});
    const one = setup(refund);
    (one.payments as any).saveStarsStatus(status(transaction('tx2', photo('refunded', [2, 2, 2]), {pFlags: {refund: true}})));
    expect(await renew(one.references, [2, 2, 2])).toEqual([4, 4, 4]);
    expect(one.asked[0].params.id).toEqual([{_: 'inputStarsTransaction', pFlags: {refund: true}, id: 'tx2'}]);

    const ton = transaction('tx3', photo('ton', [5, 5, 5]), {amount: {_: 'starsTonAmount', amount: '-1000'}});
    const two = setup(ton);
    (two.payments as any).saveStarsStatus(status({...ton, extended_media: [{_: 'messageMediaPhoto', pFlags: {}, photo: photo('ton', [3, 3, 3])}]}));
    expect(await renew(two.references, [3, 3, 3])).toEqual([5, 5, 5]);
    expect(two.asked[0].params.ton).toBe(true);

    const bots = transaction('tx4', photo('bots', [6, 6, 6]));
    const three = setup(bots);
    (three.payments as any).saveStarsStatus(status(transaction('tx4', photo('bots', [7, 7, 7]))), BOT_ID);
    expect(await renew(three.references, [7, 7, 7])).toEqual([6, 6, 6]);
    expect(three.asked[0].params.peer).toEqual({_: 'inputPeerUser', user_id: BOT_ID.toUserId(), access_hash: '0'});
  });
});
