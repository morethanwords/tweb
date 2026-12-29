// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {readFileSync} from 'node:fs';
import AudioAssetPlayer from '@helpers/audioAssetPlayer';
import readAudioTags from '@helpers/files/readAudioTags';
import {makeMediaSize} from '@helpers/mediaSize';
import noop from '@helpers/noop';
import OggOpusWriter from '@helpers/voiceRecorder/oggOpusWriter';
import getMessageAudioDuration from '@lib/dictation/messageAudioDuration';
import getAudioAttribute from '@appManagers/utils/docs/getAudioAttribute';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import {AppDocsManager, type MyDocument} from '@appManagers/appDocsManager';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import AppTranscriptionModelsManager from '@appManagers/appTranscriptionModelsManager';
import type {DocumentAttribute, InputFile, InputMedia} from '@layer';
import {ReferencesStorage} from '@lib/storages/references';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeDocumentMakingManager} from '@/tests/helpers/messageSending';
import {id3TextFrame as textFrame, makeMp3} from '@/tests/fixtures/taggedMp3';
import {TAGGED_AUDIO, TAGGED_AUDIO_PERFORMER} from '@/tests/fixtures/audio';

// * the workers it would start: nothing here downloads
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

describe('the length of a message\'s audio by its container', () => {
  function oggOfSeconds(seconds: number) {
    const writer = new OggOpusWriter({channels: 1, inputSampleRate: 48000, serialNumber: 1});
    for(let i = 0; i < seconds * 50; ++i) writer.writePacket(new Uint8Array([0xF8, 1, 2, 3]), 960);
    return new Blob([writer.finalize() as Uint8Array<ArrayBuffer>], {type: 'audio/ogg'});
  }

  test('an Ogg voice message of 25 minutes says so, whatever its message said', async() => {
    const duration = await getMessageAudioDuration(oggOfSeconds(25 * 60));
    expect(duration).toBeGreaterThan(24.9 * 60);
    expect(duration).toBeLessThanOrEqual(25 * 60);
  });

  test('a file it cannot read says nothing', async() => {
    await expect(getMessageAudioDuration(new Blob([new Uint8Array(64)]))).resolves.toBeUndefined();
  });
});

describe('AudioAssetPlayer', () => {
  const ASSETS = {connect: 'call_connect.mp3', connecting: 'voip_connecting.mp3'};

  function makePlayer() {
    const player = new AudioAssetPlayer(ASSETS);
    const play = vi.spyOn(player, 'play').mockImplementation(function(this: typeof player, options) {
      // Keep the bookkeeping `playIfDifferent` reads, skip the <audio> element.
      (this as any).assetName = options.name;
    });
    return {player, play};
  }

  it('skips a repeated playIfDifferent while the same asset is up', () => {
    const {player, play} = makePlayer();

    player.playIfDifferent({name: 'connecting', loop: true});
    player.playIfDifferent({name: 'connecting', loop: true});

    expect(play).toHaveBeenCalledTimes(1);
  });

  it('plays the same asset again after a stop', () => {
    const {player, play} = makePlayer();

    player.playIfDifferent({name: 'connecting', loop: true});
    player.stop();
    player.playIfDifferent({name: 'connecting', loop: true});

    expect(play).toHaveBeenCalledTimes(2);
  });

  describe('a sound loaded ahead', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    // * jsdom plays nothing: `paused` and `readyState` are what a browser would leave after play()
    function playAhead({refused, hidden, readyState}: {refused?: boolean, hidden?: boolean, readyState: number}) {
      let paused = true;
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async() => {
        if(refused) throw new DOMException('', 'NotAllowedError');
        paused = false;
      });
      const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {
        paused = true;
      });
      vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused);
      vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(readyState);
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(!!hidden);
      const setSrc = vi.spyOn(HTMLMediaElement.prototype, 'src', 'set');

      const player = new AudioAssetPlayer(ASSETS);
      player.load('connect');
      player.play({name: 'connect'});
      return {player, pause, setSrc};
    }

    test('is not loaded again to be played, which a hidden tab would put off', () => {
      const {player, setSrc} = playAhead({hidden: true, readyState: 4});
      expect(player.dropUnheard()).toBe(false);
      player.play({name: 'connect'});
      expect(setSrc).toHaveBeenCalledTimes(1);
      player.play({name: 'connecting'});
      expect(setSrc).toHaveBeenCalledTimes(2);
    });

    test.each([
      ['refused by the browser', {refused: true, readyState: 4}],
      ['put off until the hidden tab is shown', {hidden: true, readyState: 0}]
    ])('is dropped when it was %s', (_, state) => {
      const {player, pause} = playAhead(state);
      expect(player.dropUnheard()).toBe(true);
      expect(pause).toHaveBeenCalled();
    });

    test('is left to load in a tab that is shown', () => {
      expect(playAhead({readyState: 0}).player.dropUnheard()).toBe(false);
    });
  });
});

describe('audio document attributes and titles', () => {
  // `file_name` is hoisted off documentAttributeFilename by appDocsManager.saveDoc, so a saved
  // document carries it directly — that is what the helper reads
  const makeDoc = (audio?: {title?: string, performer?: string}, fileName?: string) => ({
    _: 'document',
    id: '1',
    file_name: fileName,
    attributes: [
      {_: 'documentAttributeFilename', file_name: fileName},
      ...(audio ? [{_: 'documentAttributeAudio', pFlags: {}, duration: 214, ...audio}] : [])
    ]
  } as any as MyDocument);

  describe('getAudioAttribute', () => {
    test('picks the audio attribute out of the list', () => {
      expect(getAudioAttribute(makeDoc({title: 'Bohemian Rhapsody'}, 'queen.mp3')))
      .toMatchObject({_: 'documentAttributeAudio', title: 'Bohemian Rhapsody', duration: 214});
    });

    test('has nothing to say about a document without one', () => {
      expect(getAudioAttribute(makeDoc(undefined, 'notes.pdf'))).toBeUndefined();
      expect(getAudioAttribute(undefined as any)).toBeUndefined();
    });
  });

  describe('getAudioTitles', () => {
    test('names the track from its audio attribute', () => {
      expect(getAudioTitles(makeDoc({title: 'Bohemian Rhapsody', performer: 'Queen'})))
      .toEqual({title: 'Bohemian Rhapsody', performer: 'Queen'});
    });

    test('either half on its own is enough', () => {
      expect(getAudioTitles(makeDoc({performer: 'Queen'})))
      .toEqual({title: undefined, performer: 'Queen'});
      expect(getAudioTitles(makeDoc({title: 'Bohemian Rhapsody'})))
      .toEqual({title: 'Bohemian Rhapsody', performer: undefined});
    });

    test('falls back to the file name before giving up', () => {
      expect(getAudioTitles(makeDoc({}, 'queen.mp3')))
      .toEqual({title: 'queen.mp3', performer: undefined});
      expect(getAudioTitles(makeDoc({title: ''}, 'queen.mp3')))
      .toEqual({title: 'queen.mp3', performer: undefined});
    });

    test('a track with nothing to show gets named nothing at all', () => {
      expect(getAudioTitles(makeDoc({}))).toBeUndefined();
      expect(getAudioTitles(undefined as any)).toBeUndefined();
    });
  });
});

describe('speech models\' file references', () => {
  const doc = (id: string, reference: number[]) => ({
    _: 'document', pFlags: {}, id, access_hash: '1', file_reference: reference, date: 0, dc_id: 2, size: 1945092,
    mime_type: 'application/gzip', attributes: [{_: 'documentAttributeFilename', file_name: 'silero_vad.onnx.gz'}]
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setup() {
    let issued = 0;
    const invokeApi = vi.fn(async(method: string, params: {version: number}): Promise<any> => {
      if(method !== 'messages.getTranscriptionModels') throw new Error('unexpected ' + method);
      ++issued;
      return [{_: 'transcriptionModel', document: doc('77', [issued, 77]), languages: ['silero-vad'], version: params.version}];
    });

    const references = new ReferencesStorage();
    const docs = new AppDocsManager();
    const models = new AppTranscriptionModelsManager();
    const managers = {
      apiManager: makeApiManagerMethods(invokeApi),
      apiFileManager: {cancelDownloadByReference: vi.fn()},
      appDocsManager: docs,
      appTranscriptionModelsManager: models,
      referencesStorage: references
    } as any;
    for(const manager of [references, docs, models]) {
      manager.setManagersAndAccountNumber(managers, 1);
    }
    Object.assign(docs, {docs: {}, altDocsByMainMediaDocument: {}});
    models.clear(true);
    vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
    return {references, models, invokeApi};
  }

  test('the list is asked for once per version and kept; asked again when overwritten', async() => {
    const {models, invokeApi} = setup();
    const [first] = await models.getTranscriptionModels(6);
    await models.getTranscriptionModels(6);
    expect(invokeApi).toHaveBeenCalledTimes(1);
    expect(invokeApi.mock.calls[0].slice(0, 2)).toEqual(['messages.getTranscriptionModels', {version: 6}]);
    expect(first).toMatchObject({languages: ['silero-vad'], version: 6, document: {id: '77'}});
    await models.getTranscriptionModels(6, true);
    expect(invokeApi).toHaveBeenCalledTimes(2);
  });

  test('an expired reference asks for the list again with the same version and takes the same document\'s new one', async() => {
    const {references, models, invokeApi} = setup();
    const [{document}] = await models.getTranscriptionModels(6);
    expect([...document.file_reference]).toEqual([1, 77]);

    const renewed = await references.refreshReference([1, 77]);

    expect(invokeApi.mock.lastCall!.slice(0, 2)).toEqual(['messages.getTranscriptionModels', {version: 6}]);
    expect(invokeApi).toHaveBeenCalledTimes(2);
    expect([...renewed]).toEqual([2, 77]);
    expect(renewed).toBe(document.file_reference);
  });

  test('a document the account does not have yet is looked for in the list asked anew', async() => {
    const {models, invokeApi} = setup();
    await models.getTranscriptionModels(6);
    expect(await models.getTranscriptionModelDocument(6, '77')).toMatchObject({id: '77'});
    expect(invokeApi).toHaveBeenCalledTimes(1);
    expect(await models.getTranscriptionModelDocument(6, '78')).toBeUndefined();
    expect(invokeApi).toHaveBeenCalledTimes(2);
  });
});

describe('voice and round video listened receipt', () => {
  let AppMediaPlaybackController: typeof import('@components/appMediaPlaybackController').AppMediaPlaybackController;
  let rootScope: typeof import('@lib/rootScope').default;

  beforeAll(async() => {
    stubBrowserGlobals();
    AppMediaPlaybackController = (await import('@components/appMediaPlaybackController')).AppMediaPlaybackController;
    rootScope = (await import('@lib/rootScope')).default;
  });

  const PEER_ID = (500 as ChatId).toPeerId(true);
  const MID = 21;

  function addMedia(docType: string, options: {unread?: boolean, out?: boolean} = {}) {
    const readMessages = vi.fn();
    // * what `construct` gives it, without the rest of the app
    const controller: InstanceType<typeof AppMediaPlaybackController> = Object.assign(new AppMediaPlaybackController() as any, {
      managers: {appMessagesManager: {readMessages}},
      container: document.createElement('div')
    });

    const message: any = {
      _: 'message',
      peerId: PEER_ID,
      mid: MID,
      fromId: options.out ? rootScope.myId : (777 as UserId).toPeerId(false),
      pFlags: {media_unread: options.unread ?? true},
      media: {_: 'messageMediaDocument', document: {_: 'document', id: '1', type: docType, attributes: [] as any[]}}
    };

    const media = controller.addMedia({message, autoload: false});
    return {media, readMessages};
  }

  test.each(['voice', 'round'])('a %s message seeked while paused is not reported as listened', (docType) => {
    const {media, readMessages} = addMedia(docType);
    media.dispatchEvent(new Event('seeked'));
    media.dispatchEvent(new Event('timeupdate'));

    expect(readMessages).not.toHaveBeenCalled();
  });

  test.each(['voice', 'round'])('a %s message is reported as listened once, when it plays', (docType) => {
    const {media, readMessages} = addMedia(docType);
    media.dispatchEvent(new Event('playing'));
    media.dispatchEvent(new Event('timeupdate'));
    media.dispatchEvent(new Event('playing'));

    expect(readMessages).toHaveBeenCalledTimes(1);
    expect(readMessages).toHaveBeenCalledWith(PEER_ID, [MID]);
  });

  test.each([
    ['music', () => addMedia('audio')],
    ['a voice message already played', () => addMedia('voice', {unread: false})],
    ['an own voice message', () => addMedia('voice', {out: true})]
  ])('%s is never reported', (_, arrange) => {
    const {media, readMessages} = arrange();
    media.dispatchEvent(new Event('playing'));

    expect(readMessages).not.toHaveBeenCalled();
  });
});

describe('audio tags and track documents', () => {
  function mp3(frames: number[][]) {
    return new File([makeMp3(frames, .5)], 'track.mp3', {type: 'audio/mpeg'});
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('readAudioTags', () => {
    test('reads the title and the artist, in either text encoding', async() => {
      await expect(readAudioTags(mp3([
        textFrame('TIT2', 'Песня', 1),
        textFrame('TPE1', 'Artist', 0)
      ]))).resolves.toEqual({title: 'Песня', performer: 'Artist', cover: undefined});
    });

    test('takes the album\'s artist when the track names none', async() => {
      await expect(readAudioTags(mp3([
        textFrame('TIT2', 'Song', 0),
        textFrame('TPE2', 'Album Artist', 0)
      ]))).resolves.toMatchObject({title: 'Song', performer: 'Album Artist'});
    });

    test('leaves out what is only blank', async() => {
      const tags = await readAudioTags(mp3([
        textFrame('TIT2', '  Song  ', 0),
        textFrame('TPE1', '   ', 0)
      ]));
      expect(tags.title).toBe('Song');
      expect(tags.performer).toBeUndefined();
    });

    test('has nothing to say about a file without tags, or one it cannot read', async() => {
      await expect(readAudioTags(mp3([]))).resolves.toMatchObject({title: undefined, performer: undefined});
      await expect(readAudioTags(new File([new Uint8Array(64)], 'noise.mp3', {type: 'audio/mpeg'}))).resolves.toEqual({});
    });

    // * the covers are decoded by the browser, so they are checked in one (`e2e/popupSandboxNewMediaMusic.spec.ts`)
    test.each(TAGGED_AUDIO)('reads $file', async({file, type, title}) => {
      vi.spyOn(console, 'warn').mockImplementation(noop);
      const bytes = readFileSync(`src/tests/fixtures/audio/${file}`);
      await expect(readAudioTags(new File([bytes], file, {type}))).resolves.toMatchObject({title, performer: TAGGED_AUDIO_PERFORMER});
    });

    test.each(TAGGED_AUDIO.filter(({cover}) => cover))('takes the whole cover out of $file', async({file, type}) => {
      const {Input, BlobSource, ALL_FORMATS} = await import('mediabunny');
      const bytes = readFileSync(`src/tests/fixtures/audio/${file}`);
      const input = new Input({source: new BlobSource(new File([bytes], file, {type})), formats: ALL_FORMATS});
      const [image] = (await input.getMetadataTags()).images!;
      input.dispose();
      const [start, end] = image.mimeType === 'image/png' ? [[0x89, 0x50], [0x60, 0x82]] : [[0xFF, 0xD8], [0xFF, 0xD9]];
      expect(image.mimeType).toMatch(/^image\/(jpeg|png)$/);
      expect([...image.data.subarray(0, 2), ...image.data.subarray(-2)]).toEqual([...start, ...end]);
    });
  });

  describe('a track from a file', () => {
    const cover = {blob: new Blob([new Uint8Array(8)], {type: 'image/jpeg'}), size: makeMediaSize(320, 320)};

    function makeManager() {
      const setCacheContextBlob = vi.fn();
      const manager = makeDocumentMakingManager({thumbsStorage: {setCacheContextBlob}});
      return {manager, setCacheContextBlob};
    }

    function makeDocument(manager: AppMessagesManager, isVoiceMessage?: boolean) {
      return manager.makeDocumentAndMetaForSendingFile({
        file: new File(['audio'], 'track.mp3', {type: 'audio/mpeg'}),
        isDocument: false,
        isMedia: true,
        mediaTempId: 1,
        entities: [],
        duration: 3,
        isVoiceMessage,
        audioTitle: 'Song',
        audioPerformer: 'Artist',
        thumb: cover
      });
    }

    test('names the track in its audio attribute and keeps the cover as its thumbnail', () => {
      const {manager, setCacheContextBlob} = makeManager();
      const {attributes, document} = makeDocument(manager);
      expect(attributes.find((attribute) => attribute._ === 'documentAttributeAudio')).toMatchObject({
        duration: 3,
        title: 'Song',
        performer: 'Artist'
      });
      expect(document!.thumbs).toEqual([expect.objectContaining({type: 'local-thumb', w: 320, h: 320})]);
      expect(setCacheContextBlob).toHaveBeenCalledWith(document, 'local-thumb', cover.blob, cover.blob.size, undefined, true);
    });

    test('a voice message stays nameless', () => {
      const {manager} = makeManager();
      const attribute = makeDocument(manager, true).attributes.find((attribute) => attribute._ === 'documentAttributeAudio') as DocumentAttribute.documentAttributeAudio;
      expect(attribute.title).toBeUndefined();
      expect(attribute.performer).toBeUndefined();
    });

    test('uploads the cover as the document\'s thumbnail', async() => {
      const {manager} = makeManager();
      const inputFile = (name: string): InputFile => ({_: 'inputFile', id: name, parts: 1, name, md5_checksum: ''});
      const upload = vi.fn(({file}: {file: Blob}) => Promise.resolve(inputFile(file === cover.blob ? 'cover' : 'track')));
      Object.assign(manager as any, {
        apiFileManager: {upload},
        appPeersManager: {getInputPeerById: (): undefined => undefined}
      });
      const inputMedia = await manager.uploadMediaFile({
        peerId: (42 as UserId).toPeerId(false),
        file: new File(['audio'], 'track.mp3', {type: 'audio/mpeg'}),
        uploadingFileName: 'track',
        fileType: 'audio/mpeg',
        apiFileName: 'audio.mp3',
        attachType: 'audio',
        attributes: [],
        actionName: 'sendMessageUploadAudioAction',
        thumb: cover
      }) as InputMedia.inputMediaUploadedDocument;
      expect(upload).toHaveBeenCalledTimes(2);
      expect(inputMedia.thumb).toMatchObject({id: 'cover'});
      expect(inputMedia.video_cover).toBeUndefined();
    });

    test.each([true, undefined])('a video put in place of another is kept one without sound only in an album (%s)', async(isGroupedItem) => {
      const {manager} = makeManager();
      Object.assign(manager as any, {
        apiFileManager: {upload: async() => ({_: 'inputFile', id: 'video', parts: 1, name: 'video', md5_checksum: ''})}
      });
      const inputMedia = await manager.uploadMediaFile({
        peerId: (42 as UserId).toPeerId(false),
        file: new File(['video'], 'video.mp4', {type: 'video/mp4'}),
        uploadingFileName: 'video',
        fileType: 'video/mp4',
        apiFileName: 'video.mp4',
        attachType: 'video',
        attributes: [],
        actionName: 'sendMessageUploadVideoAction',
        isGroupedItem
      }) as InputMedia.inputMediaUploadedDocument;
      expect(inputMedia.pFlags.nosound_video).toBe(isGroupedItem);
    });
  });
});
