import {describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppPhotosManager} from '@appManagers/appPhotosManager';
import {AppDocsManager} from '@appManagers/appDocsManager';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import {ReferencesStorage} from '@lib/storages/references';
import type {ReferenceBytes, ReferenceContext} from '@lib/storages/references';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import makeReferenceRequestFileManager from '@/tests/helpers/referenceRequestFileManager';
import makeError from '@helpers/makeError';
import referencePhoto from '@/tests/helpers/referencePhoto';

const PEER_ID = (42 as UserId).toPeerId(false);
const MESSAGE: ReferenceContext = {type: 'message', peerId: PEER_ID, messageId: 7};

const photo = (reference: number[]) => referencePhoto('1', reference);

const doc = (id: string, reference: number[]) => ({
  _: 'document', pFlags: {}, id, access_hash: '1', file_reference: reference, date: 0, dc_id: 2, size: 1,
  mime_type: 'application/x-tgsticker', attributes: [{_: 'documentAttributeFilename', file_name: 'AnimatedSticker.tgs'}]
});

// * a refresh that fails is the defect itself: said by an assertion rather than thrown out of the test
async function refreshed(promise: Promise<ReferenceBytes>) {
  await expect(promise).resolves.toBeDefined();
  return promise;
}

function setup() {
  let issued = 0;
  const invokeApi = vi.fn(async(method: string): Promise<any> => {
    if(method !== 'messages.getAvailableReactions') throw new Error('unexpected ' + method);
    ++issued;
    return {
      _: 'messages.availableReactions',
      hash: 1,
      reactions: [{
        _: 'availableReaction', pFlags: {}, reaction: '👍', title: 'Like',
        static_icon: doc('11', [issued, 11]),
        select_animation: doc('12', [issued, 12])
      }]
    };
  });

  const references = new ReferencesStorage();
  const photos = new AppPhotosManager();
  const docs = new AppDocsManager();
  const reactions = new AppReactionsManager();
  const getProfileByPeerId = vi.fn(async(peerId: PeerId, override?: boolean) => {
    photos.savePhoto(photo([4, 5, 6]), {type: 'profilePhoto', peerId});
  });
  const reloadMessage = vi.fn(async() => {
    photos.savePhoto(photo([4, 5, 6]), MESSAGE);
  });
  const cancelDownloadByReference = vi.fn();
  const managers = {
    apiManager: makeApiManagerMethods(invokeApi),
    apiFileManager: {cancelDownloadByReference},
    appPhotosManager: photos,
    appDocsManager: docs,
    appReactionsManager: reactions,
    appProfileManager: {getProfileByPeerId},
    appMessagesManager: {reloadMessage},
    referencesStorage: references
  } as any;
  for(const manager of [references, photos, docs, reactions]) {
    manager.setManagersAndAccountNumber(managers, 1);
  }
  Object.assign(docs, {docs: {}, altDocsByMainMediaDocument: {}});
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);

  return {references, photos, docs, reactions, invokeApi, getProfileByPeerId, reloadMessage, cancelDownloadByReference};
}

describe('stale bytes of a reference refreshed since', () => {
  test('are answered with the fresh ones, the context kept for the next', async() => {
    const {references, photos} = setup();
    const stored = photos.savePhoto(photo([1, 2, 3]), MESSAGE);
    await references.refreshReference([1, 2, 3]);
    expect([...stored.file_reference]).toEqual([4, 5, 6]);

    const renewed = await refreshed(references.refreshReference([1, 2, 3]));

    expect(renewed).toBe(stored.file_reference);
    expect([...renewed]).toEqual([4, 5, 6]);
    expect(references.getContext(stored.file_reference)?.[0]).toEqual(MESSAGE);
  });

  test('are refreshed anew once older bytes are put back', async() => {
    const {references, photos, reloadMessage} = setup();
    const stored = photos.savePhoto(photo([1, 2, 3]), MESSAGE);
    await references.refreshReference([1, 2, 3]);
    photos.savePhoto(photo([1, 2, 3]), MESSAGE);
    reloadMessage.mockImplementationOnce(async() => {
      photos.savePhoto(photo([7, 8, 9]), MESSAGE);
    });

    const renewed = await references.refreshReference([4, 5, 6]);

    expect(renewed).toBe(stored.file_reference);
    expect([...renewed]).toEqual([7, 8, 9]);
  });
});

describe('a request that carries a copy of the reference', () => {
  test('goes again with the fresh bytes, not the copy\'s', async() => {
    const {references, photos, reloadMessage} = setup();
    const stored = photos.savePhoto(photo([1, 2, 3]), MESSAGE);
    const apiFileManager = makeReferenceRequestFileManager((reference) => references.refreshReference(reference));
    const location = {_: 'inputPhotoFileLocation', id: '1', access_hash: '1', file_reference: [1, 2, 3], thumb_size: 'x'};
    const sent: number[][] = [];
    const getFile = vi.fn(async() => {
      sent.push([...location.file_reference]);
      if(sent.length > 5) throw makeError('FLOOD_WAIT_10' as ErrorType);
      if(location.file_reference.join() !== '4,5,6') throw makeError('FILE_REFERENCE_EXPIRED');
      return 'part';
    });

    await expect(apiFileManager.invokeApiWithReference({context: location, callback: getFile})).resolves.toBe('part');
    expect(sent).toEqual([[1, 2, 3], [4, 5, 6]]);
    expect(reloadMessage).toHaveBeenCalledOnce();
    expect(references.getContext(stored.file_reference)?.[0]).toEqual(MESSAGE);
  });
});

describe('media saved without a context', () => {
  test('still lead a copy of their new bytes to the context they had', () => {
    const {references, photos} = setup();
    const stored = photos.savePhoto(photo([1, 2, 3]), MESSAGE);
    photos.savePhoto(photo([4, 5, 6]));
    expect([...stored.file_reference]).toEqual([4, 5, 6]);

    expect(references.getContext([4, 5, 6])).toEqual([MESSAGE, stored.file_reference]);
  });

  test('let their reference go with the last context it had', () => {
    const {references, photos, cancelDownloadByReference} = setup();
    photos.savePhoto(photo([1, 2, 3]));
    const stored = photos.savePhoto(photo([1, 2, 3]), MESSAGE);

    expect(references.deleteContext(stored.file_reference, MESSAGE)).toBe(true);

    expect(references.getContext(stored.file_reference)).toBeUndefined();
    expect(cancelDownloadByReference).toHaveBeenCalledWith(stored.file_reference);
  });
});

describe('a file reference refreshed by what its media was loaded with', () => {
  test('an avatar has it renewed by its peer\'s full profile', async() => {
    const {references, photos, getProfileByPeerId} = setup();
    const stored = photos.savePhoto(photo([1, 2, 3]), {type: 'profilePhoto', peerId: PEER_ID});

    const renewed = await refreshed(references.refreshReference([1, 2, 3]));

    expect(getProfileByPeerId).toHaveBeenCalledWith(PEER_ID, true);
    expect([...renewed]).toEqual([4, 5, 6]);
    expect(photos.getPhoto('1')).toBe(stored);
    expect([...stored.file_reference]).toEqual([4, 5, 6]);
  });

  test('a reaction\'s animation has it renewed by the reactions asked for again', async() => {
    const {references, docs, reactions, invokeApi} = setup();
    await reactions.getAvailableReactions();
    const stored = docs.getDoc('12');
    expect([...stored.file_reference]).toEqual([1, 12]);

    const renewed = await refreshed(references.refreshReference([1, 12]));

    expect(invokeApi).toHaveBeenCalledTimes(2);
    expect([...renewed]).toEqual([2, 12]);
    expect(docs.getDoc('12')).toBe(stored);
    expect([...stored.file_reference]).toEqual([2, 12]);
    expect((await reactions.getAvailableReactions())[0].select_animation).toBe(stored);
  });
});
