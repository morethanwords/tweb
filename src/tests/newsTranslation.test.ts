import '@helpers/peerIdPolyfill';

// * the translator tells a post's language as a chat tells a message's, through the app's store: none of it is run here
// * but the store itself, with a detector that says German
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/tinyld/detect', () => ({default: vi.fn(async() => 'de')}));
vi.mock('@stores/appSettings', async(importOriginal) => {
  const {createStore} = await import('solid-js/store');
  const [appSettings, setAppSettings] = createStore({translations: {doNotTranslate: [] as TranslatableLanguageISO[], showInMenu: true}, news: {}});
  return {...await importOriginal<typeof import('@stores/appSettings')>(), useAppSettings: () => [appSettings, setAppSettings]};
});

import {createRoot} from 'solid-js';
import type {Message} from '@layer';
import type {NewsPost} from '@components/news/feed';
import rootScope from '@lib/rootScope';
import detectLanguage from '@lib/tinyld/detect';
import {resetPeerLanguage} from '@stores/peerLanguage';
import {createNewsTranslator, getNewsTranslationTarget, getOfferedLanguages, isTooShortToTranslate} from '@components/news/translation';
import {getNewsBubbleMessage} from '@components/news/bubbleHost';
import {getNewsShownText} from '@components/news/postText';
import {details, paragraph, plain, richMessage} from '@/tests/helpers/richText';

// What a post of News is shown in: its own language, or the one the feed translates into, or the one its menu asked for.

const base = {auto: true, to: 'ru' as TranslatableLanguageISO, doNotTranslate: ['ru'] as TranslatableLanguageISO[]};

describe('a post of News translated', () => {
  test('into the feed\'s language while the feed is translated, when it is in another one', () => {
    expect(getNewsTranslationTarget({...base, language: 'en'})).toBe('ru');
    expect(getNewsTranslationTarget({...base, language: 'en', auto: false})).toBeUndefined();
  });

  test('not when it is in a language the user reads, too short, or of no language told', () => {
    expect(getNewsTranslationTarget({...base, language: 'ru'})).toBeUndefined();
    expect(getNewsTranslationTarget({...base, language: 'de', doNotTranslate: ['ru', 'de']})).toBeUndefined();
    expect(getNewsTranslationTarget({...base, language: 'en', short: true})).toBeUndefined();
    expect(getNewsTranslationTarget({...base, language: ''})).toBeUndefined();
    expect(getNewsTranslationTarget({...base, language: undefined})).toBeUndefined();
  });

  test('as its menu asked, over the feed', () => {
    expect(getNewsTranslationTarget({...base, language: 'en', override: false})).toBeUndefined();
    expect(getNewsTranslationTarget({...base, language: 'en', override: 'de', auto: false})).toBe('de');
    // * into a language the user reads, or a short one, all the same: it was asked for
    expect(getNewsTranslationTarget({...base, language: 'ru', override: 'en'})).toBe('en');
    expect(getNewsTranslationTarget({...base, language: 'en', override: 'en'})).toBeUndefined();
  });

  test('is told too short by its letters, not its links, tags or mentions', () => {
    expect(isTooShortToTranslate('#PosterPorn @channel https://example.com/a-very-long-link 2007')).toBe(true);
    expect(isTooShortToTranslate('EA Motive showed the first poster of Iron Man')).toBe(false);
  });
});

describe('the languages offered not to translate', () => {
  test('are the user\'s first, then the feed\'s by its posts, then the common ones, in an order that stays', () => {
    const offered = getOfferedLanguages(['ru'], new Map([['de', 1], ['en', 5]]));
    expect(offered.slice(0, 3)).toEqual(['ru', 'en', 'de']);
    expect(offered).toContain('ar');
    expect(new Set(offered).size).toBe(offered.length);
    expect(offered.length).toBe(8);
  });
});

describe('a post\'s language', () => {
  const makePost = (channelId: number) => {
    const peerId = (channelId as ChatId).toPeerId(true);
    const message = {
      _: 'message',
      pFlags: {post: true},
      id: 1,
      mid: 1,
      peerId,
      peer_id: {_: 'peerChannel', channel_id: channelId},
      date: 1,
      message: 'Der schnelle braune Fuchs springt über den faulen Hund'
    } as Message.message;
    return {peerId, post: {key: 'post' + channelId, message} as NewsPost};
  };

  test('forgotten by the store (its channel\'s history cleared, or the account\'s state) is told again', async() => {
    const {peerId, post} = makePost(7);

    await createRoot(async(dispose) => {
      const translator = createNewsTranslator(() => ({} as any));
      expect(await translator.detect(post).promise).toBe('de');

      resetPeerLanguage(peerId);
      expect(translator.detect(post).language()).toBeUndefined();
      await translator.detect(post).promise;
      expect(translator.detect(post).language()).toBe('de');
      dispose();
    });
  });

  test('deleted is not told again: the store forgot it for its own reason', async() => {
    const {peerId, post} = makePost(8);
    await createRoot(async(dispose) => {
      const translator = createNewsTranslator(() => ({} as any));
      expect(await translator.detect(post).promise).toBe('de');
      const detections = vi.mocked(detectLanguage).mock.calls.length;

      rootScope.dispatchEventSingle('news_posts_deleted', {peerId, mids: [1]});
      await translator.detect(post).promise;
      expect(translator.detect(post).language()).toBeUndefined();
      expect(vi.mocked(detectLanguage).mock.calls.length).toBe(detections);
      dispose();
    });
  });
});

describe('a rich post translated', () => {
  const rich = (text: string) => richMessage([
    {_: 'pageBlockHeading2', text: plain(text)},
    paragraph(plain(text + ', und noch ein Absatz darunter'))
  ]);
  const peerId = (9 as ChatId).toPeerId(true);
  const message = {
    _: 'message',
    pFlags: {post: true},
    id: 1,
    mid: 1,
    peerId,
    peer_id: {_: 'peerChannel', channel_id: 9},
    date: 1,
    message: '',
    rich_message: rich('Der schnelle braune Fuchs springt')
  } as Message.message;
  const post = {key: 'rich', message, parts: [message]} as NewsPost;

  test('is translated as its message, blocks and all, and drawn so: its text is its blocks written out', async() => {
    const translated = rich('Быстрая бурая лиса прыгает');
    const appTranslationsManager = {
      // * none its channel has got yet
      translateRichMessage: vi.fn(async({onlyCache}: {onlyCache?: boolean}) => onlyCache ? undefined : translated),
      translateTexts: vi.fn(async(): Promise<any[]> => [])
    };

    await createRoot(async(dispose) => {
      const translator = createNewsTranslator(() => ({appTranslationsManager} as any));
      const {shown} = translator.use(post);
      await translator.detect(post).promise;
      translator.translatePost(post, 'ru');
      await vi.waitFor(() => expect(shown()).toBeDefined());

      expect(appTranslationsManager.translateRichMessage).toHaveBeenCalledWith({peerId, mid: 1, lang: 'ru', onlyCache: true});
      expect(appTranslationsManager.translateRichMessage).toHaveBeenCalledWith({peerId, mid: 1, lang: 'ru'});
      expect(appTranslationsManager.translateTexts).not.toHaveBeenCalled();
      expect(shown().rich).toBe(translated);
      expect(shown().text.text).toContain('Быстрая бурая лиса прыгает');

      // * the bubble draws the translated blocks, its own nowhere
      const text = getNewsShownText(message, translator.shownText(post));
      expect(getNewsBubbleMessage(post, text, 'whole').rich_message).toBe(translated);
      expect(getNewsBubbleMessage(post, getNewsShownText(message), 'whole').rich_message).toBe(message.rich_message);
      dispose();
    });
  });

  test('is translated anew when its blocks change where its text written out does not (a section\'s body)', async() => {
    const withBody = (body: string) => ({
      ...message,
      rich_message: richMessage([paragraph(plain('Der schnelle braune Fuchs springt über den faulen Hund')), details(plain('Mehr'), body)])
    } as Message.message);
    const appTranslationsManager = {
      translateRichMessage: vi.fn(async({onlyCache}: {onlyCache?: boolean}) => onlyCache ? undefined : richMessage([paragraph(plain('Быстрая бурая лиса'))])),
      translateTexts: vi.fn(async(): Promise<any[]> => [])
    };

    await createRoot(async(dispose) => {
      const translator = createNewsTranslator(() => ({appTranslationsManager} as any));
      // * a card of each copy, the edited one's in place of the one before
      for(const body of ['Eins', 'Zwei']) {
        const edited = {key: 'edited', message: withBody(body), parts: []} as NewsPost;
        await createRoot(async(disposeCard) => {
          const {shown} = translator.use(edited);
          await translator.detect(edited).promise;
          translator.translatePost(edited, 'ru');
          await vi.waitFor(() => expect(shown()).toBeDefined());
          disposeCard();
        });
      }

      expect(appTranslationsManager.translateRichMessage.mock.calls.filter(([{onlyCache}]) => !onlyCache)).toHaveLength(2);
      dispose();
    });
  });

  test('waits out a FLOOD_WAIT longer than the manager does, then asks again while it is still wanted', async() => {
    const translated = rich('Быстрая бурая лиса прыгает');
    const asked = vi.fn()
    .mockRejectedValueOnce({type: 'FLOOD_WAIT_1'})
    .mockResolvedValueOnce(translated);
    const appTranslationsManager = {
      translateRichMessage: vi.fn(({onlyCache}: {onlyCache?: boolean}) => onlyCache ? Promise.resolve() : asked()),
      translateTexts: vi.fn(async(): Promise<any[]> => [])
    };

    await createRoot(async(dispose) => {
      const translator = createNewsTranslator(() => ({appTranslationsManager} as any));
      const flooded = {...post, key: 'flooded'} as NewsPost;
      const {shown} = translator.use(flooded);
      await translator.detect(flooded).promise;
      translator.translatePost(flooded, 'ru');
      await vi.waitFor(() => expect(shown()?.rich).toBe(translated), {timeout: 3000});
      expect(asked).toHaveBeenCalledTimes(2);
      dispose();
    });
  });

  test('is taken from its channel where it has it already, not waited for in turn', async() => {
    const translated = rich('Быстрая бурая лиса прыгает');
    const appTranslationsManager = {
      translateRichMessage: vi.fn(async({onlyCache}: {onlyCache?: boolean}) => onlyCache ? translated : undefined),
      translateTexts: vi.fn(async(): Promise<any[]> => [])
    };

    await createRoot(async(dispose) => {
      const translator = createNewsTranslator(() => ({appTranslationsManager} as any));
      const cached = {...post, key: 'cached'} as NewsPost;
      const {shown} = translator.use(cached);
      await translator.detect(cached).promise;
      translator.translatePost(cached, 'ru');
      await vi.waitFor(() => expect(shown()?.rich).toBe(translated));
      expect(appTranslationsManager.translateRichMessage).toHaveBeenCalledTimes(1);
      dispose();
    });
  });
});
