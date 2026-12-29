import {expect, test} from 'vitest';
import {AppEmojiManager} from '@appManagers/appEmojiManager';
import SearchIndex from '@lib/searchIndex';

function search(q: string) {
  const packs = new SearchIndex<DocId>({minChars: 2, fullWords: true});
  packs.indexObjectArray('1', ['😀']);
  packs.indexObjectArray('2', ['👍']);
  packs.indexObjectArray('3', ['☀']);

  const manager = new AppEmojiManager();
  Object.assign(manager as any, {
    keywordLangPacks: {en: {keywords: {cat: ['🐈'], smile: ['😀']}}},
    appStickersManager: {getEmojisSearchIndex: () => packs}
  });

  return (manager as any).searchEmojis({q, limit: Infinity, minChars: 1, addCustom: true});
}

test('an emoji finds itself, after its custom variants', () => {
  expect(search('😀')).toEqual([{docId: '1', emoji: '😀'}, {emoji: '😀'}]);
});

test('several emoji are found in their order, each once', () => {
  expect(search('👍 😀👍')).toEqual([
    {docId: '2', emoji: '👍'},
    {emoji: '👍'},
    {docId: '1', emoji: '😀'},
    {emoji: '😀'}
  ]);
});

test('an emoji with a skin tone finds itself, after the variants of the emoji without it', () => {
  expect(search('👍🏽')).toEqual([{docId: '2', emoji: '👍🏽'}, {emoji: '👍🏽'}]);
});

test('an emoji finds its variants however either is written', () => {
  expect(search('☀️')).toEqual([{docId: '3', emoji: '☀️'}, {emoji: '☀️'}]);
  expect(search('☀')).toEqual([{docId: '3', emoji: '☀'}, {emoji: '☀'}]);
});

test('a heart is found with and without its variation selector', () => {
  expect(search('❤')).toEqual([{emoji: '❤️'}]);
  expect(search('❤️')).toEqual([{emoji: '❤️'}]);
});

test('an emoji that has a lower case is found', () => {
  expect(search('Ⓜ️')).toEqual([{emoji: 'Ⓜ️'}]);
});

test('a word is searched among the keywords as before', () => {
  expect(search('cat')).toEqual([{emoji: '🐈'}]);
  expect(search('smile')).toEqual([{docId: '1', emoji: '😀'}, {emoji: '😀'}]);
  expect(search('dog')).toEqual([]);
});
