const mocks = vi.hoisted(() => ({
  createObjectURL: vi.fn(),
  registry: undefined as any
}));
import '@/tests/mocks/downloadStorage';

vi.mock('@lib/mainWorker/objectUrlRegistry', async(importOriginal) => {
  const actual: any = await importOriginal();
  mocks.registry = new actual.ObjectUrlRegistry({createObjectURL: mocks.createObjectURL, revokeObjectURL: vi.fn()}, 0);
  return {...actual, default: mocks.registry};
});

vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {getInstance: () => ({invokeVoid: vi.fn()})}
}));

import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppDocsManager} from '@appManagers/appDocsManager';
import {ApiFileManager} from '@appManagers/apiFileManager';
import deferredPromise from '@helpers/cancellablePromise';
import {makeDocumentMakingManager} from '@/tests/helpers/messageSending';
import noop from '@helpers/noop';
import {resetSharedObjectURLCaches} from '@lib/mainWorker/sharedObjectUrlCache';
import ThumbsStorage from '@lib/storages/thumbs';
import {setEnvironment} from '@environment/utils';
import type {Document, InputMedia, MessageMedia, Photo} from '@layer';
import '@helpers/peerIdPolyfill';

const peerId = (42 as UserId).toPeerId(false);
const inputPeer = {
  _: 'inputPeerUser' as const,
  user_id: 42,
  access_hash: '1'
};

describe('rich-message media upload', () => {
  beforeEach(() => {
    let nextUrl = 0;
    mocks.createObjectURL.mockImplementation(() => `blob:test/local-${++nextUrl}`);
    setEnvironment({IMAGE_MIME_TYPES_SUPPORTED: new Set(), VIDEO_MIME_TYPES_SUPPORTED: new Set()} as any);
  });

  afterEach(() => {
    resetSharedObjectURLCaches();
    mocks.registry?.dispose();
  });

  test('keeps the required audio duration when metadata decoding falls back to zero', () => {
    const manager = makeDocumentMakingManager();
    const file = new File(['audio'], 'audio.flac', {type: 'audio/flac'});
    const metadata = manager.makeDocumentAndMetaForSendingFile({
      duration: 0,
      entities: [],
      file,
      isDocument: false,
      isMedia: true,
      mediaTempId: 1
    } as any);
    const attribute = metadata.attributes.find((candidate) => (
      candidate._ === 'documentAttributeAudio'
    ));

    expect(attribute).toMatchObject({
      _: 'documentAttributeAudio',
      duration: 0
    });
  });

  test.each([
    ['photo', 'messageMediaPhoto'],
    ['video', 'messageMediaDocument'],
    ['audio', 'messageMediaDocument']
  ] as const)('uploads and resolves a %s reference without sending a standalone message', async(
    type,
    mediaType
  ) => {
    const manager = new AppMessagesManager();
    const file = new File(
      ['media'],
      type === 'photo' ? 'image.jpg' : type === 'video' ? 'video.mp4' : 'audio.mp3',
      {
        type: type === 'photo' ? 'image/jpeg' : type === 'video' ? 'video/mp4' : 'audio/mpeg'
      }
    );
    const inputMedia: InputMedia = type === 'photo' ? {
      _: 'inputMediaUploadedPhoto',
      pFlags: {},
      file: {_: 'inputFile', id: 1, parts: 1, name: file.name, md5_checksum: ''}
    } : {
      _: 'inputMediaUploadedDocument',
      pFlags: {},
      file: {_: 'inputFile', id: 1, parts: 1, name: file.name, md5_checksum: ''},
      mime_type: file.type,
      attributes: []
    };
    const photo = {
      _: 'photo',
      id: '101',
      access_hash: '201',
      file_reference: new Uint8Array([1])
    } as Photo.photo;
    const document = {
      _: 'document',
      id: '102',
      access_hash: '202',
      file_reference: new Uint8Array([2])
    } as Document.document;
    const uploaded: MessageMedia = mediaType === 'messageMediaPhoto' ? {
      _: 'messageMediaPhoto',
      pFlags: {},
      photo
    } : {
      _: 'messageMediaDocument',
      pFlags: {},
      document
    };
    const invokeApi = vi.fn().mockResolvedValue(uploaded);
    const savePhoto = vi.fn((value) => value);
    const saveDoc = vi.fn((value) => value);

    Object.assign(manager as any, {
      mediaTempId: 1,
      uploadFilePromises: {},
      apiManager: {invokeApi},
      appPeersManager: {getInputPeerById: () => inputPeer},
      appPhotosManager: {savePhoto},
      appDocsManager: {saveDoc}
    });
    vi.spyOn(manager, 'makeDocumentAndMetaForSendingFile').mockReturnValue({
      attachType: type,
      fileType: file.type,
      apiFileName: file.name,
      attributes: [],
      document: undefined,
      photo: undefined,
      mediaUnread: undefined,
      actionName: type === 'photo' ?
        'sendMessageUploadPhotoAction' :
        type === 'video' ?
          'sendMessageUploadVideoAction' :
          'sendMessageUploadAudioAction'
    });
    const uploadMediaFile = vi.spyOn(manager, 'uploadMediaFile').mockResolvedValue(inputMedia);

    await expect(manager.uploadRichMessageMedia({
      peerId,
      sendFileDetails: {file, spoiler: true},
      uploadingFileName: 'rich-message-upload'
    })).resolves.toEqual(type === 'photo' ? {
      type,
      photo,
      spoiler: true
    } : type === 'video' ? {
      type,
      document,
      spoiler: true
    } : {
      type,
      document
    });

    expect(uploadMediaFile).toHaveBeenCalledWith(expect.objectContaining({
      peerId,
      file,
      uploadingFileName: 'rich-message-upload',
      spoiler: type === 'audio' ? undefined : true,
      attachType: type
    }));
    expect(invokeApi).toHaveBeenCalledWith('messages.uploadMedia', {
      peer: inputPeer,
      media: inputMedia
    });
    expect(type === 'photo' ? savePhoto : saveDoc).toHaveBeenCalledOnce();
  });

  test('keeps a file block a file, an audio/wav too', () => {
    const manager = makeDocumentMakingManager({
      mediaTempId: 1,
      uploadFilePromises: {},
      thumbsStorage: {setCacheContextBlob: vi.fn()}
    });
    const file = new File(['wave'], 'take.wav', {type: 'audio/wav'});
    const {document} = manager.prepareRichMessageMedia({sendFileDetails: {file}, uploadingFileName: 'take', asFile: true});
    expect(document?.attributes.map(({_}) => _)).toEqual(['documentAttributeFilename']);

    const uploadMediaFile = vi.spyOn(manager, 'uploadMediaFile').mockReturnValue(new Promise(() => {}));
    void manager.uploadRichMessageMedia({peerId, sendFileDetails: {file}, uploadingFileName: 'take', asFile: true});
    expect(uploadMediaFile).toHaveBeenCalledWith(expect.objectContaining({
      attachType: 'document',
      actionName: 'sendMessageUploadDocumentAction'
    }));
  });

  test('a cancel once the bytes are up gives the media up instead of completing it', async() => {
    const manager = makeDocumentMakingManager();
    const uploadMedia = deferredPromise<MessageMedia>();
    const invokeApi = vi.fn(() => uploadMedia);
    const fileTransfers = {downloadPromises: {}, uploadPromises: {}, appMessagesManager: manager};
    const thumbsStorage = {
      setCacheContextBlob: vi.fn(),
      deleteCacheContext: vi.fn(),
      getCacheContext: vi.fn(() => ({url: 'blob:local'})),
      moveCacheContext: vi.fn()
    };
    Object.assign(manager as any, {
      mediaTempId: 1,
      uploadFilePromises: {},
      apiManager: {invokeApi},
      apiFileManager: {cancelDownload: (fileName: string) => ApiFileManager.prototype.cancelDownload.call(fileTransfers, fileName)},
      appPeersManager: {getInputPeerById: () => inputPeer},
      appDocsManager: {saveDoc: (document: Document.document) => document, getDoc: () => ({type: 'audio'})},
      thumbsStorage
    });
    vi.spyOn(manager, 'uploadMediaFile').mockResolvedValue({
      _: 'inputMediaUploadedDocument',
      pFlags: {},
      file: {_: 'inputFile', id: 1, parts: 1, name: 'audio.mp3', md5_checksum: ''},
      mime_type: 'audio/mpeg',
      attributes: []
    });

    const file = new File(['audio'], 'audio.mp3', {type: 'audio/mpeg'});
    const upload = manager.uploadRichMessageMedia({peerId, sendFileDetails: {file}, uploadingFileName: 'late'});
    upload.catch(noop);
    const shown = manager.getUploadPromise('late');
    await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledOnce());

    expect((manager as any).apiFileManager.cancelDownload('late')).toBe(true);
    uploadMedia.resolve({
      _: 'messageMediaDocument',
      pFlags: {},
      document: {_: 'document', id: '9', access_hash: '1', file_reference: new Uint8Array([1])} as Document.document
    });

    await expect(upload).rejects.toMatchObject({type: 'UPLOAD_CANCELED'});
    await expect(shown).rejects.toMatchObject({type: 'UPLOAD_CANCELED'});
    expect(thumbsStorage.moveCacheContext).not.toHaveBeenCalled();
  });

  test('the uploaded audio is the local file: the server\'s document comes downloaded from it', async() => {
    const manager = new AppMessagesManager();
    const thumbsStorage = new ThumbsStorage();
    (thumbsStorage as any).accountNumber = 1;
    const docs = new AppDocsManager();
    Object.assign(docs, {docs: {}, altDocsByMainMediaDocument: {}, thumbsStorage, referencesStorage: {saveContext: vi.fn()}});
    (thumbsStorage as any).appDocsManager = docs;
    const file = new File([new Uint8Array(1234)], 'track.mp3', {type: 'audio/mpeg'});
    const serverDocument = {
      _: 'document', pFlags: {}, id: '9001', access_hash: '1', file_reference: [1], date: 0, dc_id: 2,
      size: file.size, mime_type: 'audio/mpeg', attributes: [{_: 'documentAttributeAudio', pFlags: {}, duration: 3}]
    } as Document.document;
    const uploaded: MessageMedia = {_: 'messageMediaDocument', pFlags: {}, document: serverDocument};
    const inputMedia: InputMedia = {
      _: 'inputMediaUploadedDocument', pFlags: {}, mime_type: file.type, attributes: [],
      file: {_: 'inputFile', id: 1, parts: 1, name: file.name, md5_checksum: ''}
    };
    Object.assign(manager as any, {
      mediaTempId: 1,
      uploadFilePromises: {},
      thumbsStorage,
      apiManager: {invokeApi: vi.fn().mockResolvedValue(uploaded)},
      appPeersManager: {getInputPeerById: () => ({_: 'inputPeerSelf'})},
      appDocsManager: docs
    });
    vi.spyOn(manager, 'uploadMediaFile').mockResolvedValue(inputMedia);

    const result = await manager.uploadRichMessageMedia({
      peerId,
      sendFileDetails: {file, duration: 3},
      uploadingFileName: 'rich-upload'
    });

    expect(result).toMatchObject({type: 'audio', document: {id: '9001'}});
    expect(thumbsStorage.getCacheContext(serverDocument)).toMatchObject({
      url: expect.stringMatching(/^blob:test\/local-/),
      downloaded: file.size
    });
  });
});
