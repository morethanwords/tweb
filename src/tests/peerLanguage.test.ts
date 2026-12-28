import {createRoot} from 'solid-js';
import type {Message} from '@layer';
import {EPHEMERAL_MESSAGE_ID_OFFSET} from '@appManagers/constants';

const mocks = vi.hoisted(() => {
  const messages = new Map<string, Message.message>();
  const listeners = new Map<string, Set<(payload: any) => void>>();
  return {
    myId: 700 as PeerId,
    uiLanguage: 'en' as TranslatableLanguageISO,
    detectLanguage: vi.fn<(text: string) => Promise<TranslatableLanguageISO>>(),
    messages,
    addEventListener: vi.fn((event: string, callback: (payload: any) => void) => {
      let callbacks = listeners.get(event);
      if(!callbacks) listeners.set(event, callbacks = new Set());
      callbacks.add(callback);
    }),
    dispatch(event: string, payload: any) {
      listeners.get(event)?.forEach((callback) => callback(payload));
    }
  };
});

vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getMessageByPeer: (peerId: PeerId, mid: number) => mocks.messages.get(`${peerId}_${mid}`)
  }
}));
vi.mock('@lib/rootScope', () => ({default: {addEventListener: mocks.addEventListener, myId: mocks.myId}}));
vi.mock('@lib/tinyld/detect', () => ({default: mocks.detectLanguage}));
vi.mock('@stores/appSettings', async() => {
  const {createStore} = await import('solid-js/store');
  const [appSettings, setAppSettings] = createStore({translations: {doNotTranslate: [] as TranslatableLanguageISO[], showInMenu: true}});
  return {useAppSettings: () => [appSettings, setAppSettings]};
});
vi.mock('@lib/langPack', () => ({default: {langCodeNormalized: () => mocks.uiLanguage}}));
vi.mock('@stores/appState', () => ({useAppState: () => [{appConfig: {translations_manual_enabled: 'enabled'}}]}));

import '@helpers/peerIdPolyfill';
import {useAppSettings} from '@stores/appSettings';
import getDoNotTranslateLanguages, {addDoNotTranslateLanguage} from '@helpers/getDoNotTranslateLanguages';
import detectLanguageForTranslation from '@helpers/detectLanguageForTranslation';
import usePeerLanguage, {
  getMessageLanguage,
  getMessageTranslationSourceToken,
  processMessageForTranslation,
  setPeerLanguageLoaded
} from '@stores/peerLanguage';

function message(peerId: PeerId, mid: number, text: string, editDate = 0): Message.message & {mid: number} {
  return {
    _: 'message',
    pFlags: {},
    id: mid,
    mid,
    peer_id: {_: 'peerUser', user_id: peerId as UserId},
    peerId,
    date: 1,
    edit_date: editDate || undefined,
    message: text
  };
}

function saveMessage<T extends Message.message>(value: T): T {
  mocks.messages.set(`${value.peerId}_${value.mid}`, value);
  return value;
}

async function processMessages(
  peerId: PeerId,
  firstMid: number,
  count: number,
  make: (mid: number, index: number) => Message.message
) {
  for(let index = 0; index < count; ++index) {
    const mid = firstMid + index;
    await processMessageForTranslation(peerId, mid, saveMessage(make(mid, index)));
  }
}

function editMessage(value: Message.message) {
  saveMessage(value);
  mocks.dispatch('message_edit', {
    storageKey: `${value.peerId}_history`,
    peerId: value.peerId,
    mid: value.mid,
    message: value
  });
}

function editEphemeralMessage(value: Message.message) {
  saveMessage(value);
  mocks.dispatch('ephemeral_history_edit', {
    storageKey: `${value.peerId}_history`,
    peerId: value.peerId,
    mid: value.mid,
    message: value
  });
}

function languageAccessor(peerId: PeerId, onlyIfForeign = false) {
  let dispose: () => void;
  const accessor = createRoot((_dispose) => {
    dispose = _dispose;
    return usePeerLanguage(() => peerId, onlyIfForeign);
  });
  return {accessor, dispose: () => dispose()};
}

describe('peer message language accounting', () => {
  beforeEach(() => {
    mocks.messages.clear();
    mocks.detectLanguage.mockReset();
    mocks.detectLanguage.mockImplementation(async(text) => text.startsWith('fr') ? 'fr' : 'ru');
  });

  test('an edited message replaces its language counters and ignores stale in-flight detection', async() => {
    const peerId = 701 as PeerId;
    const firstMid = 11;
    const secondMid = 12;
    const thirdMid = 13;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId);

    await processMessageForTranslation(peerId, firstMid, saveMessage(message(peerId, firstMid, 'ru one')));
    await processMessageForTranslation(peerId, secondMid, saveMessage(message(peerId, secondMid, 'ru two')));
    await processMessageForTranslation(peerId, thirdMid, saveMessage(message(peerId, thirdMid, 'fr one')));
    expect(accessor()).toBe('ru');

    let resolveStale!: (language: TranslatableLanguageISO) => void;
    let resolveCurrent!: (language: TranslatableLanguageISO) => void;
    const stale = new Promise<TranslatableLanguageISO>((resolve) => resolveStale = resolve);
    const current = new Promise<TranslatableLanguageISO>((resolve) => resolveCurrent = resolve);
    mocks.detectLanguage.mockImplementation((text) => {
      if(text === 'fr stale') return stale;
      if(text === 'fr current') return current;
      return Promise.resolve(text.startsWith('fr') ? 'fr' : 'ru');
    });

    editMessage(message(peerId, firstMid, 'fr stale', 1));
    const staleProcessing = processMessageForTranslation(peerId, firstMid);
    editMessage(message(peerId, firstMid, 'fr current', 2));
    const currentProcessing = processMessageForTranslation(peerId, firstMid);

    resolveCurrent('fr');
    await currentProcessing;
    expect(accessor()).toBe('fr');

    resolveStale('ru');
    await staleProcessing;
    expect(accessor()).toBe('fr');
    dispose();
  });

  test('editing a foreign message updates the foreign percentage instead of double-counting it', async() => {
    const peerId = 702 as PeerId;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId, true);

    for(let index = 0; index < 8; ++index) {
      const text = index < 6 ? `fr ${index}` : `en ${index}`;
      mocks.detectLanguage.mockResolvedValueOnce(index < 6 ? 'fr' : 'en');
      await processMessageForTranslation(
        peerId,
        100 + index,
        saveMessage(message(peerId, 100 + index, text))
      );
    }
    expect(accessor()).toBe('fr');

    mocks.detectLanguage.mockResolvedValueOnce('en');
    const edited = message(peerId, 100, 'en edited', 1);
    editMessage(edited);
    await processMessageForTranslation(peerId, edited.mid);

    expect(accessor()).toBeUndefined();
    dispose();
  });

  test('streaming and temporary message ids never enter language accounting', async() => {
    const peerId = 703 as PeerId;
    setPeerLanguageLoaded(peerId);
    const streaming = message(peerId, 21, 'fr streaming');
    streaming.pFlags.currentlyTyping = true;

    saveMessage(streaming);
    await processMessageForTranslation(peerId, streaming.mid, {
      sourceText: 'fr streaming',
      sourceToken: getMessageTranslationSourceToken(streaming)
    });
    const temporary = saveMessage(message(peerId, 22.0001, 'fr temp'));
    await processMessageForTranslation(peerId, temporary.mid, {
      sourceText: 'fr temp',
      sourceToken: getMessageTranslationSourceToken(temporary)
    });

    expect(mocks.detectLanguage).not.toHaveBeenCalled();
  });

  test('a message given that the tab has no copy of yet is told by itself; a stale copy still wins', async() => {
    const peerId = 711 as PeerId;
    await processMessageForTranslation(peerId, 1, message(peerId, 1, 'fr post'));
    expect(getMessageLanguage(peerId, 1)).toBe('fr');

    saveMessage(message(peerId, 2, 'fr edited', 5));
    await processMessageForTranslation(peerId, 2, message(peerId, 2, 'fr post'));
    expect(getMessageLanguage(peerId, 2)).toBeUndefined();
  });

  test('a post told by itself is forgotten as its deletion is told to News, which alone had it, or found by it', async() => {
    const peerId = 712 as PeerId;
    await processMessageForTranslation(peerId, 1, message(peerId, 1, 'fr post'));
    expect(getMessageLanguage(peerId, 1)).toBe('fr');

    mocks.dispatch('news_posts_deleted', {peerId, mids: [1]});
    expect(getMessageLanguage(peerId, 1)).toBeUndefined();

    await processMessageForTranslation(peerId, 2, message(peerId, 2, 'fr post'));
    mocks.dispatch('news_posts_reread', {peerId, posts: [], gone: [2]});
    expect(getMessageLanguage(peerId, 2)).toBeUndefined();
  });

  test('one\'s own messages do not tell the chat\'s language; a channel\'s posts, whoever wrote them, do', async() => {
    mocks.detectLanguage.mockImplementation(async(text) => text.startsWith('fr') ? 'fr' : 'en');
    const peerId = 711 as PeerId;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId, true);

    await processMessages(peerId, 300, 4, (mid, index) => message(peerId, mid, `fr ${index}`));
    await processMessages(peerId, 310, 8, (mid, index) => {
      const own = message(peerId, mid, `en ${index}`);
      own.pFlags.out = true;
      return own;
    });
    expect(accessor()).toBe('fr');
    dispose();

    const savedId = mocks.myId;
    setPeerLanguageLoaded(savedId);
    const saved = languageAccessor(savedId, true);
    await processMessages(savedId, 330, 4, (mid, index) => {
      const forwarded = message(savedId, mid, `fr saved ${index}`);
      forwarded.fromId = 713 as PeerId;
      return forwarded;
    });
    await processMessages(savedId, 340, 8, (mid, index) => {
      const note = message(savedId, mid, `en note ${index}`);
      note.fromId = savedId;
      return note;
    });
    expect(saved.accessor()).toBe('fr');
    saved.dispose();

    const channelId = 712 as PeerId;
    setPeerLanguageLoaded(channelId);
    const channel = languageAccessor(channelId, true);
    await processMessages(channelId, 320, 8, (mid, index) => {
      const post = message(channelId, mid, `fr post ${index}`);
      post.pFlags.out = post.pFlags.post = true;
      return post;
    });
    expect(channel.accessor()).toBe('fr');
    channel.dispose();
  });

  test('media-only rich messages do not detect language from UI fallback labels', async() => {
    const peerId = 706 as PeerId;
    const mid = 23;
    const mediaOnly = message(peerId, mid, '');
    mediaOnly.rich_message = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockPhoto',
        pFlags: {},
        photo_id: 1,
        caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}
      }],
      photos: [],
      documents: []
    };

    await processMessageForTranslation(peerId, mid, saveMessage(mediaOnly));

    expect(mocks.detectLanguage).not.toHaveBeenCalled();
  });

  test('a mutable rich-media refresh does not invalidate in-flight text detection', async() => {
    const peerId = 707 as PeerId;
    const mid = 24;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId);
    const rich = message(peerId, mid, '');
    rich.rich_message = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'fr stable text'}}],
      photos: [{
        _: 'photo',
        id: 'mutable-photo',
        file_reference: [1, 2, 3],
        sizes: []
      } as any],
      documents: []
    };
    saveMessage(rich);

    let resolveDetection!: (language: TranslatableLanguageISO) => void;
    mocks.detectLanguage.mockReturnValueOnce(new Promise((resolve) => resolveDetection = resolve));
    const processing = processMessageForTranslation(peerId, mid, {
      sourceText: 'fr stable text',
      sourceToken: getMessageTranslationSourceToken(rich, 'fr stable text')
    });
    await Promise.resolve();

    const photo = rich.rich_message.photos[0] as any;
    photo.file_reference[0] = 9;
    photo.downloaded = 128;
    resolveDetection('fr');
    await processing;

    expect(accessor()).toBe('fr');
    dispose();
  });

  test('a nested rich-text change updates the source token even when the compact summary is stable', () => {
    const peerId = 709 as PeerId;
    const mid = 26;
    const makeNestedMessage = (nestedText: string) => {
      const value = message(peerId, mid, 'stable compact summary');
      value.rich_message = {
        _: 'richMessage',
        pFlags: {},
        blocks: [{
          _: 'pageBlockSlideshow',
          caption: {
            _: 'pageCaption',
            text: {_: 'textPlain', text: 'stable caption'},
            credit: {_: 'textEmpty'}
          },
          items: [{
            _: 'pageBlockPhoto',
            pFlags: {},
            photo_id: 1,
            caption: {
              _: 'pageCaption',
              text: {_: 'textPlain', text: nestedText},
              credit: {_: 'textEmpty'}
            }
          }]
        }],
        photos: [],
        documents: []
      };
      return value;
    };

    expect(getMessageTranslationSourceToken(makeNestedMessage('fr nested')))
    .not.toBe(getMessageTranslationSourceToken(makeNestedMessage('ru nested')));
  });

  test('a peer history flush drops counters and late detection before accumulating fresh history', async() => {
    const peerId = 708 as PeerId;
    const mid = 25;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId);
    const oldMessage = saveMessage(message(peerId, mid, 'fr obsolete'));
    let resolveOld!: (language: TranslatableLanguageISO) => void;
    mocks.detectLanguage.mockReturnValueOnce(new Promise((resolve) => resolveOld = resolve));

    const oldProcessing = processMessageForTranslation(peerId, mid, oldMessage);
    await Promise.resolve();
    mocks.dispatch('peer_history_flush', {peerId});
    mocks.messages.delete(`${peerId}_${mid}`);
    resolveOld('fr');
    await oldProcessing;
    expect(accessor()).toBeUndefined();

    mocks.detectLanguage.mockResolvedValue('ru');
    await processMessages(peerId, 100, 8, (mid, index) => message(peerId, mid, `ru fresh ${index}`));
    expect(accessor()).toBe('ru');

    mocks.dispatch('state_cleared', undefined);
    expect(accessor()).toBeUndefined();
    dispose();
  });

  test('history_delete removes language accounting for ordinary cached messages', async() => {
    const peerId = 710 as PeerId;
    const mids = Array.from({length: 8}, (_, index) => 200 + index);
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId);

    await processMessages(peerId, mids[0], mids.length, (mid) => message(peerId, mid, `fr ${mid}`));
    expect(accessor()).toBe('fr');

    mids.forEach((mid) => mocks.messages.delete(`${peerId}_${mid}`));
    mocks.dispatch('history_delete', {peerId, msgs: new Set(mids)});

    expect(accessor()).toBeUndefined();
    dispose();
  });

  test('a rich-text edit invalidates an obsolete flattened-text detection', async() => {
    const peerId = 704 as PeerId;
    const mid = 31;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId);
    const oldMessage = message(peerId, mid, '');
    oldMessage.rich_message = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'ru obsolete'}}],
      photos: [],
      documents: []
    };
    saveMessage(oldMessage);

    let resolveOld!: (language: TranslatableLanguageISO) => void;
    let resolveNew!: (language: TranslatableLanguageISO) => void;
    const oldResult = new Promise<TranslatableLanguageISO>((resolve) => resolveOld = resolve);
    const newResult = new Promise<TranslatableLanguageISO>((resolve) => resolveNew = resolve);
    mocks.detectLanguage.mockImplementation((text) => text.includes('obsolete') ? oldResult : newResult);

    const oldProcessing = processMessageForTranslation(peerId, mid, {
      sourceText: 'ru obsolete',
      sourceToken: getMessageTranslationSourceToken(oldMessage)
    });
    const newMessage = message(peerId, mid, '', 1);
    newMessage.rich_message = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'fr current'}}],
      photos: [],
      documents: []
    };
    editMessage(newMessage);
    const newProcessing = processMessageForTranslation(peerId, mid, {
      sourceText: 'fr current',
      sourceToken: getMessageTranslationSourceToken(newMessage)
    });

    resolveNew('fr');
    await newProcessing;
    expect(accessor()).toBe('fr');

    resolveOld('ru');
    await oldProcessing;
    expect(accessor()).toBe('fr');
    dispose();
  });

  test('ephemeral edits and deletes replace counters while fractional stream ids stay excluded', async() => {
    const peerId = 705 as PeerId;
    const ephemeralMid = EPHEMERAL_MESSAGE_ID_OFFSET + 41;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId);
    const initial = saveMessage(message(peerId, ephemeralMid, 'ru initial'));
    await processMessageForTranslation(peerId, ephemeralMid, initial);
    expect(accessor()).toBe('ru');

    let resolveEdit!: (language: TranslatableLanguageISO) => void;
    const editResult = new Promise<TranslatableLanguageISO>((resolve) => resolveEdit = resolve);
    mocks.detectLanguage.mockImplementation((text) => (
      text === 'fr ephemeral edit' ? editResult : Promise.resolve('ru')
    ));

    const edited = message(peerId, ephemeralMid, 'fr ephemeral edit', 1);
    editEphemeralMessage(edited);
    mocks.messages.delete(`${peerId}_${ephemeralMid}`);
    mocks.dispatch('ephemeral_history_delete', {
      peerId,
      msgs: new Set([ephemeralMid])
    });

    resolveEdit('fr');
    await editResult;
    await Promise.resolve();
    expect(accessor()).toBeUndefined();

    const streamed = message(peerId, 42.0001, 'fr streamed');
    streamed.pFlags.currentlyTyping = true;
    editMessage(streamed);
    mocks.dispatch('history_delete', {peerId, msgs: new Set([streamed.mid])});
    await Promise.resolve();
    expect(accessor()).toBeUndefined();
    dispose();
  });
});

describe('do not translate: the browser language', () => {
  const navigatorLanguage = vi.spyOn(navigator, 'language', 'get');
  const setDoNotTranslate = (languages: TranslatableLanguageISO[]) => {
    const [, setAppSettings] = useAppSettings() as any;
    setAppSettings('translations', 'doNotTranslate', languages);
  };

  beforeEach(() => {
    mocks.uiLanguage = 'ru';
    navigatorLanguage.mockReturnValue('en-US');
    setDoNotTranslate([]);
  });

  afterEach(() => {
    mocks.uiLanguage = 'en';
    navigatorLanguage.mockRestore();
    setDoNotTranslate([]);
  });

  test('is in the list shown until the user picks one, and only then', () => {
    expect(getDoNotTranslateLanguages([])).toEqual(['ru', 'en']);
    expect(getDoNotTranslateLanguages(['ru'])).toEqual(['ru']);
    expect(getDoNotTranslateLanguages(['de', 'en'])).toEqual(['de', 'en']);

    navigatorLanguage.mockReturnValue('ru-RU');
    expect(getDoNotTranslateLanguages([])).toEqual(['ru']);
    navigatorLanguage.mockReturnValue('tlh');
    expect(getDoNotTranslateLanguages([])).toEqual(['ru']);
  });

  test('stays on the list when a chat puts another language there', () => {
    expect(addDoNotTranslateLanguage([], 'fr')).toEqual(['ru', 'en', 'fr']);
    expect(addDoNotTranslateLanguage(['ru'], 'fr')).toEqual(['ru', 'fr']);
    expect(addDoNotTranslateLanguage([], 'en')).toEqual(['ru', 'en']);
  });

  test('an English channel is offered for translation once English is off the list', async() => {
    const peerId = 801 as PeerId;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId, true);

    mocks.detectLanguage.mockResolvedValue('en');
    await processMessages(peerId, 1, 8, (mid) => message(peerId, mid, `english ${mid}`));

    expect(accessor()).toBeUndefined();

    setDoNotTranslate(['ru']);
    expect(accessor()).toBe('en');

    setDoNotTranslate([]);
    expect(accessor()).toBeUndefined();
    dispose();
  });

  test('emoji and words too short to tell neither name the chat\'s language nor hide it', async() => {
    const peerId = 802 as PeerId;
    setPeerLanguageLoaded(peerId);
    const {accessor, dispose} = languageAccessor(peerId, true);

    mocks.detectLanguage.mockImplementation(async(text) => (text.startsWith('hola') ? 'es' : '') as TranslatableLanguageISO);
    await processMessages(peerId, 1, 10, (mid, index) => message(peerId, mid, index < 4 ? `hola ${mid}` : `ok ${mid}`));
    expect(accessor()).toBe('es');

    await processMessages(peerId, 11, 10, (mid) => message(peerId, mid, `ok ${mid}`));
    expect(accessor()).toBeUndefined();
    dispose();
  });

  test('a message\'s menu offers no translation from the languages on the list shown, the default ones too', async() => {
    mocks.detectLanguage.mockResolvedValue('ru');
    expect(await detectLanguageForTranslation('привет')).toBeUndefined();
    mocks.detectLanguage.mockResolvedValue('en');
    expect(await detectLanguageForTranslation('hello')).toBeUndefined();
    mocks.detectLanguage.mockResolvedValue('de');
    expect(await detectLanguageForTranslation('hallo')).toBe('de');

    setDoNotTranslate(['ru']);
    mocks.detectLanguage.mockResolvedValue('en');
    expect(await detectLanguageForTranslation('hello')).toBe('en');
  });
});
