import type {AvailableReaction, TextWithEntities} from '@layer';
import type {ReadingManagers} from '@lib/managers';
import {messageToReaction, reactionToMessage} from '@components/chat/reactionMessage';
import {custom, heart, like, paid} from './helpers/reactions';

vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getReaction: (emoticon: string) => ['👍', '❤'].includes(emoticon) ? {reaction: emoticon} as AvailableReaction : undefined
  }
}));

const managers = {
  appEmojiManager: {
    getCustomEmojiDocument: async(docId: DocId) => docId === '1' ? {stickerEmojiRaw: '❤️'} : undefined
  }
} as unknown as ReadingManagers;

const message = (text: string, entities: TextWithEntities['entities'] = []): TextWithEntities => ({_: 'textWithEntities', text, entities});
const entity = (offset: number, length: number) => ({_: 'messageEntityCustomEmoji' as const, offset, length, document_id: '1'});

test('a reaction goes as its emoji, and is read back', async() => {
  const reactions = [like, custom('1')];
  const messages = await Promise.all(reactions.map((reaction) => reactionToMessage(reaction, managers)));
  expect(messages).toEqual([message('👍'), message('❤️', [entity(0, 2)])]);
  expect(await Promise.all(messages.map((message) => messageToReaction(message!)))).toEqual(reactions);
});

test('there is none to send for one that has no emoji', async() => {
  expect(await reactionToMessage(undefined, managers)).toBeUndefined();
  expect(await reactionToMessage(paid, managers)).toBeUndefined();
  expect(await reactionToMessage(custom('2'), managers)).toBeUndefined();
});

test('only a message that is one reaction is one', async() => {
  expect(await messageToReaction(message('❤️'))).toEqual(heart);
  for(const other of [message('👍👍'), message('👍 yes'), message('🥑'), message('❤️ ', [entity(0, 2)]), message('❤️❤️', [entity(0, 2), entity(2, 2)])]) {
    expect(await messageToReaction(other)).toBeUndefined();
  }
});
