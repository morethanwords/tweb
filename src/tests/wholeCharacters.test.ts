import getAbbreviation from '@lib/richTextProcessor/getAbbreviation';
import fitSymbols from '@helpers/string/fitSymbols';
import limitSymbols from '@helpers/string/limitSymbols';
import {cleanMemberTag} from '@appManagers/utils/chats/memberTag';

// * half of a character shows as \ufffd, and a request with one throws before it is sent (TLSerialization.storeString)
test('a shortened text ends with a whole character', () => {
  expect(limitSymbols('a' + '😂'.repeat(20), 10)).toBe('a' + '😂'.repeat(4) + '...');
});

test('a bot topic is named after its first message, also with an emoji across the edge of the name', () => {
  expect(fitSymbols('Hello there 😀 how are you?', 16)).toBe('Hello there ...');
  expect(fitSymbols('Hello, bot 😀 how are you?', 16)).toBe('Hello, bot 😀...');
});

test('a member tag in decorative letters ends with a whole one', () => {
  expect(cleanMemberTag('x' + '𝓐'.repeat(10))).toBe('x' + '𝓐'.repeat(7));
});

test('a name in decorative letters has them on its avatar', () => {
  expect(getAbbreviation('𝓐𝓷𝓷𝓪 𝓑').text).toBe('𝓐𝓑');
  expect(getAbbreviation('Anna Bell').text).toBe('AB');
});

test('a name\'s emoji are the avatar\'s, each at its place', () => {
  const {text, entities} = getAbbreviation('😂 Ann 😀');
  expect(text).toBe('😂😀');
  expect(entities.map(({offset, length}) => [offset, length])).toEqual([[0, 2], [2, 2]]);
});
