import {expect, test, vi} from 'vitest';
import {AppEmojiManager} from '@appManagers/appEmojiManager';
import type {EmojiKeywordsDifference} from '@layer';
import SearchIndex from '@lib/searchIndex';

function createManager(premium = false) {
  const packs = new SearchIndex<DocId>({minChars: 2, fullWords: true});
  packs.indexObjectArray('1', ['😀']);
  packs.indexObjectArray('2', ['👍']);
  packs.indexObjectArray('3', ['☀']);

  const manager = new AppEmojiManager();
  const preloadEmojiSets = vi.fn(async() => []);
  const networkerFactory = {language: 'en'};
  Object.assign(manager, {
    rootScope: {premium},
    networkerFactory,
    appStateManager: {storage: {get: async() => undefined, set: vi.fn()}, getState: async() => ({recentEmoji: ['😀']})},
    apiManager: {invokeApi: async(method: string, {lang_code}: {lang_code: string}): Promise<EmojiKeywordsDifference> => {
      expect(method).toBe('messages.getEmojiKeywordsDifference');
      return {
        _: 'emojiKeywordsDifference',
        lang_code,
        from_version: 0,
        version: 1,
        keywords: [
          {_: 'emojiKeyword', keyword: 'cat', emoticons: ['🐈']},
          {_: 'emojiKeyword', keyword: lang_code === 'de' ? 'lächeln' : 'smile', emoticons: ['😀']}
        ]
      };
    }},
    appStickersManager: {getEmojisSearchIndex: () => packs, preloadEmojiSets}
  });

  return {manager, networkerFactory, preloadEmojiSets};
}

function search(q: string) {
  return createManager().manager.prepareAndSearchEmojis({q, limit: Infinity, minChars: 1, addCustom: true});
}

test('an emoji finds itself, after its custom variants', async() => {
  expect(await search('😀')).toEqual([{docId: '1', emoji: '😀'}, {emoji: '😀'}]);
});

test('several emoji are found in their order, each once', async() => {
  expect(await search('👍 😀👍')).toEqual([
    {docId: '2', emoji: '👍'},
    {emoji: '👍'},
    {docId: '1', emoji: '😀'},
    {emoji: '😀'}
  ]);
});

test('an emoji with a skin tone finds itself, after the variants of the emoji without it', async() => {
  expect(await search('👍🏽')).toEqual([{docId: '2', emoji: '👍🏽'}, {emoji: '👍🏽'}]);
});

test('an emoji finds its variants however either is written', async() => {
  expect(await search('☀️')).toEqual([{docId: '3', emoji: '☀️'}, {emoji: '☀️'}]);
  expect(await search('☀')).toEqual([{docId: '3', emoji: '☀'}, {emoji: '☀'}]);
});

test('a heart is found with and without its variation selector', async() => {
  expect(await search('❤')).toEqual([{emoji: '❤️'}]);
  expect(await search('❤️')).toEqual([{emoji: '❤️'}]);
});

test('an emoji that has a lower case is found', async() => {
  expect(await search('Ⓜ️')).toEqual([{emoji: 'Ⓜ️'}]);
});

test('a word is searched among the keywords as before', async() => {
  expect(await search('cat')).toEqual([{emoji: '🐈'}]);
  expect(await search('smile')).toEqual([{docId: '1', emoji: '😀'}, {emoji: '😀'}]);
  expect(await search('dog')).toEqual([]);
});

test.each([false, true])('a keyword miss skips custom packs after a match (premium = %s)', async(premium) => {
  const {manager, preloadEmojiSets} = createManager(premium);
  const suggest = (q: string) => manager.prepareAndSearchEmojis({q, addCustom: true});
  const matches = [{docId: '1', emoji: '😀'}, {emoji: '😀'}];

  expect(await suggest('smile ')).toEqual(matches);
  preloadEmojiSets.mockClear();
  expect(await suggest('smile a')).toEqual([]);
  expect(preloadEmojiSets).not.toHaveBeenCalled();
  expect(await suggest('smile')).toEqual(matches);
  expect(preloadEmojiSets).toHaveBeenCalledOnce();
});

test('only custom emoji search loads packs, in parallel with a new dictionary', async() => {
  const {manager, networkerFactory, preloadEmojiSets} = createManager();
  expect(await manager.prepareAndSearchEmojis({q: 'cat'})).toEqual([{emoji: '🐈'}]);
  expect(preloadEmojiSets).not.toHaveBeenCalled();

  networkerFactory.language = 'de';
  const results = manager.prepareAndSearchEmojis({q: 'lächeln', addCustom: true});
  expect(preloadEmojiSets).toHaveBeenCalledOnce();
  expect(await results).toEqual([{docId: '1', emoji: '😀'}, {emoji: '😀'}]);
  expect(preloadEmojiSets).toHaveBeenCalledOnce();
});
