import safeReplaceArrayInObject from '@helpers/object/safeReplaceArrayInObject';
import makeReferenceRequestFileManager from '@/tests/helpers/referenceRequestFileManager';
import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import type {Document, InputMedia} from '@layer';
import type {InvokeApiOptions} from '@types';

// A track from the saved music, or one picked in the music search, goes out as the document the server has
// (sendOther with inputMediaDocument), with its file reference - which expires. tdesktop renews it and sends the media
// once more (api_sending.cpp, SendExistingMedia); the send failed instead. The request is handed what renews the
// reference (InvokeApiOptions.renewFileReference), and goes once more within the same call (apiManagerInvokeAfter.test).

const DOC_ID = '700';

function setup() {
  const sending = makeMessagesManager();
  const {manager} = sending;

  // * the document as the worker keeps it, and the server's fresh reference for it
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

  // * what the tab hands over: its copy of the document's input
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
    // * the kept bytes, not the tab's copy of them: a renewal changes those in place
    expect(params.media.id.file_reference).toBe(kept.file_reference);
    expect(options.renewFileReference).toBeTypeOf('function');

    expect(await options.renewFileReference()).toBe(true);
    expect(refreshReference).toHaveBeenCalledOnce();
    expect([...params.media.id.file_reference]).toEqual([4, 5, 6]);
  });

  it('goes again with the fresh bytes when the ones it went with are a copy, renewed where they are kept', async() => {
    const {manager, refreshReference, inputMedia, sent} = setup();
    // * not kept here as a document: the tab's copy of its bytes goes, and the references storage renews its own array
    (manager as any).appDocsManager = {getDoc: (): undefined => undefined};
    const fresh = [4, 5, 6];
    refreshReference.mockResolvedValueOnce(fresh);

    await manager.sendOther({peerId, inputMedia});

    const {params, options} = sent();
    expect(await options.renewFileReference()).toBe(true);
    expect([...params.media.id.file_reference]).toEqual([4, 5, 6]);
  });

  it('says nothing came when the reference cannot be renewed', async() => {
    const {manager, refreshReference, inputMedia, sent} = setup();
    refreshReference.mockRejectedValueOnce(new Error('NO_CONTEXT'));

    await manager.sendOther({peerId, inputMedia});

    const {renewFileReference} = sent().options;
    expect(renewFileReference).toBeTypeOf('function');
    expect(await renewFileReference()).toBe(false);
  });

  it('carries nothing to renew for media of no file the server has', async() => {
    const {manager, sent} = setup();

    await manager.sendOther({peerId, inputMedia: {_: 'inputMediaGeoPoint', geo_point: {_: 'inputGeoPoint', lat: 1, long: 2}}});

    expect(sent().options.renewFileReference).toBeUndefined();
  });
});
