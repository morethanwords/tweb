import '@helpers/peerIdPolyfill';

const premium = vi.hoisted(() => ({value: true}));
const fullPeer = vi.hoisted(() => ({hidden: false}));

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/tinyld/detect', () => ({default: vi.fn(async(text: string) => text.length < 16 ? '' : /[а-я]/i.test(text) ? 'ru' : 'de')}));
vi.mock('@lib/langPack', () => ({default: {langCodeNormalized: () => 'ru'}}));
vi.mock('@stores/premium', () => ({default: () => () => premium.value}));
vi.mock('@stores/fullPeers', () => ({useFullPeer: () => () => ({_: 'channelFull', pFlags: {translations_disabled: fullPeer.hidden}})}));
vi.mock('@stores/appState', async() => {
  const {createStore} = await import('solid-js/store');
  const [appState, setAppState] = createStore({
    appConfig: {translations_manual_enabled: 'enabled', translations_auto_enabled: 'enabled'},
    translationLanguages: {},
    translatedPeers: {}
  });
  return {useAppState: () => [appState, setAppState]};
});
vi.mock('@stores/appSettings', async() => {
  const {createStore} = await import('solid-js/store');
  const [appSettings, setAppSettings] = createStore({
    translations: {enabled: true, showInMenu: true, doNotTranslate: []},
    news: {}
  });
  return {useAppSettings: () => [appSettings, setAppSettings]};
});

import {createRoot} from 'solid-js';
import {createNewsTranslator} from '@components/news/translation';
import usePeerTranslation from '@hooks/usePeerTranslation';
import {assumePeerLanguage, processMessageForTranslation} from '@stores/peerLanguage';
import {useAppState} from '@stores/appState';
import {makeChannelPost, makeNewsPost, showTranslated} from '@/tests/helpers/newsPost';

const translateTexts = vi.fn(async(items: {text: {text: string}}[], lang: string) => items.map(({text}) => ({
  _: 'textWithEntities',
  text: lang + ': ' + text.text,
  entities: [] as any[]
})));

/** Opens a German post of the channel from News, where it is shown translated into `lang` when given. */
async function openPost(channelId: number, lang?: TranslatableLanguageISO, openedPeerId?: PeerId) {
  const post = makeNewsPost(channelId);
  await createRoot(async(dispose) => {
    const translator = createNewsTranslator(() => ({appTranslationsManager: {translateTexts}} as any));
    await (lang ? showTranslated(translator, post, lang) : translator.detect(post).promise);
    translator.continueInChat(post, openedPeerId ?? post.message.peerId!);
    dispose();
  });

  return openChat(channelId);
}

function openChat(channelId: number) {
  return createRoot((dispose) => ({chat: usePeerTranslation((channelId as ChatId).toPeerId(true)), dispose}));
}

const state = () => useAppState()[0];

describe('the channel of a post opened from News', () => {
  beforeEach(() => {
    premium.value = true;
    fullPeer.hidden = false;
  });

  test('is translated at once when the post was shown translated, and as before when it was not', async() => {
    const translated = await openPost(1, 'ru');
    expect(translated.chat.enabled()).toBe(true);
    expect(translated.chat.peerLanguage()).toBe('de');
    // the interface's language is the default one and is not pinned to the channel
    expect(state().translationLanguages).toEqual({});
    translated.dispose();

    const original = await openPost(2);
    expect(original.chat.enabled()).toBeFalsy();
    expect(original.chat.shouldShow()).toBeFalsy();
    original.dispose();
  });

  test('is translated into the language the post was', async() => {
    const {chat, dispose} = await openPost(3, 'fr');
    expect(chat.enabled()).toBe(true);
    expect(chat.language()).toBe('fr');
    dispose();
  });

  test.each([
    ['in the user\'s language', 4, 'Съешь ещё этих мягких французских булок'],
    ['too short to tell their language', 8, 'Kurz #1']
  ])('stays translated where most of its posts are %s', async(_, channelId, text) => {
    const {chat, dispose} = await openPost(channelId, 'ru');
    for(let mid = 2; mid < 14; ++mid) {
      const message = makeChannelPost(channelId, mid, text);
      await processMessageForTranslation(message.peerId!, mid, message);
    }

    expect(chat.enabled()).toBe(true);
    expect(chat.peerLanguage()).toBe('de');
    dispose();
  });

  test('keeps the original the user asked for in it', async() => {
    const {chat, dispose} = await openPost(5, 'ru');
    chat.toggle(false);
    dispose();

    const again = await openPost(5, 'ru');
    expect(again.chat.enabled()).toBeFalsy();
    again.dispose();
  });

  test('keeps the language it is already translated into', async() => {
    const {chat, dispose} = openChat(6);
    chat.setLanguage('es');
    chat.toggle(true);
    dispose();

    const opened = await openPost(6, 'ru');
    expect(opened.chat.enabled()).toBe(true);
    expect(opened.chat.language()).toBe('es');
    opened.dispose();
  });

  test('is left alone without Premium, which translating a chat needs', async() => {
    premium.value = false;
    const {chat, dispose} = await openPost(7, 'ru');
    expect(chat.enabled()).toBeFalsy();
    expect(state().translatedPeers).not.toHaveProperty(String((7 as ChatId).toPeerId(true)));
    dispose();
  });

  test('is left alone where the user has hidden its translation bar', async() => {
    fullPeer.hidden = true;
    const {chat, dispose} = await openPost(9, 'fr');
    expect(chat.enabled()).toBeFalsy();
    expect(chat.language()).toBe('ru');
    dispose();
  });

  test('is offered no translation once the user asks in it not to translate its language', async() => {
    const {chat, dispose} = await openPost(10, 'ru');
    assumePeerLanguage((10 as ChatId).toPeerId(true), undefined);
    expect(chat.enabled()).toBeFalsy();
    dispose();
  });

  test('is not another channel\'s, whose post the same card holds', async() => {
    const other = (12 as ChatId).toPeerId(true);
    const {dispose} = await openPost(11, 'ru', other);
    expect(state().translatedPeers).not.toHaveProperty(String(other));
    expect(state().translatedPeers).not.toHaveProperty(String((11 as ChatId).toPeerId(true)));
    dispose();
  });
});
