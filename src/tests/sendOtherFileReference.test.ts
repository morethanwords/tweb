import safeReplaceArrayInObject from '@helpers/object/safeReplaceArrayInObject';
import makeReferenceRequestFileManager from '@/tests/helpers/referenceRequestFileManager';
import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import type {Document, InputMedia} from '@layer';
import type {InvokeApiOptions} from '@types';

const DOC_ID = '700';

function setup() {
  const sending = makeMessagesManager();
  const {manager} = sending;

  const kept = {_: 'document', id: DOC_ID, access_hash: '1', file_reference: [1, 2, 3]} as Document.document;
  const refreshReference = vi.fn(async() => {
    safeReplaceArrayInObject('file_reference', kept, {file_reference: [4, 5, 6]});
    return kept.file_reference;
  });

  Object.assign(manager as any, {
    apiFileManager: makeReferenceRequestFileManager(refreshReference),
    appDocsManager: {getDoc: (id: DocId) => id === DOC_ID ? kept : undefined},
    appPhotosManager: {getPhoto: (): undefined => undefined}
  });

  const inputMedia: InputMedia.inputMediaDocument = {
    _: 'inputMediaDocument',
    pFlags: {},
    id: {_: 'inputDocument', id: DOC_ID, access_hash: '1', file_reference: [1, 2, 3]}
  };

  const sent = () => {
    const [[method, params, options]] = sending.invokeApiAfter.mock.calls;
    return {method, params, options: options as InvokeApiOptions};
  };
  return {...sending, kept, refreshReference, inputMedia, sent};
}

describe('an existing file sent as it is (sendOther)', () => {
  it('goes with the bytes kept here, and with what renews them in place when the server refuses them', async() => {
    const {manager, kept, refreshReference, inputMedia, sent} = setup();

    await manager.sendOther({peerId, inputMedia});

    const {method, params, options} = sent();
    expect(method).toBe('messages.sendMedia');
    expect(params.media.id.file_reference).toBe(kept.file_reference);
    expect(options.renewFileReference).toBeTypeOf('function');

    expect(await options.renewFileReference!()).toBe(true);
    expect(refreshReference).toHaveBeenCalledOnce();
    expect([...params.media.id.file_reference]).toEqual([4, 5, 6]);
  });

  it('goes again with the fresh bytes when the ones it went with are a copy, renewed where they are kept', async() => {
    const {manager, refreshReference, inputMedia, sent} = setup();
    (manager as any).appDocsManager = {getDoc: (): undefined => undefined};
    const fresh = [4, 5, 6];
    refreshReference.mockResolvedValueOnce(fresh);

    await manager.sendOther({peerId, inputMedia});

    const {params, options} = sent();
    expect(await options.renewFileReference!()).toBe(true);
    expect([...params.media.id.file_reference]).toEqual([4, 5, 6]);
  });

  it('says nothing came when the reference cannot be renewed', async() => {
    const {manager, refreshReference, inputMedia, sent} = setup();
    refreshReference.mockRejectedValueOnce(new Error('NO_CONTEXT'));

    await manager.sendOther({peerId, inputMedia});

    const {renewFileReference} = sent().options;
    expect(renewFileReference).toBeTypeOf('function');
    expect(await renewFileReference!()).toBe(false);
  });

  it('carries nothing to renew for media of no file the server has', async() => {
    const {manager, sent} = setup();

    await manager.sendOther({peerId, inputMedia: {_: 'inputMediaGeoPoint', geo_point: {_: 'inputGeoPoint', lat: 1, long: 2}}});

    expect(sent().options.renewFileReference).toBeUndefined();
  });
});

describe('changes suggested to a post with a file (sendText)', () => {
  it.each([
    ['document', {_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', id: DOC_ID, access_hash: '1', file_reference: [1, 2, 3]}}],
    ['photo', {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: '800', access_hash: '1', file_reference: [1, 2, 3], sizes: []}}]
  ])('a %s goes again with a fresh reference when the server refuses the old one', async(_name, media) => {
    const {manager, refreshReference, sent} = setup();
    refreshReference.mockResolvedValueOnce([4, 5, 6]);
    vi.spyOn(manager, 'getMessageByPeer').mockReturnValue({_: 'message', mid: 5, media} as any);

    await manager.sendText({peerId, text: 'ab', suggestedPost: {changeMid: 5}, forceOrdinary: true});

    const {method, params, options} = sent();
    expect(method).toBe('messages.sendMedia');
    expect(options.renewFileReference).toBeTypeOf('function');
    expect(await options.renewFileReference!()).toBe(true);
    expect([...params.media.id.file_reference]).toEqual([4, 5, 6]);
  });
});
