import {MessageEntity} from '@layer';
import getEmojiEntityFromEmoji from '@lib/richTextProcessor/getEmojiEntityFromEmoji';
import emojiRegExp from '@vendor/emoji/regex';

const EMOJI_REG_EXP = new RegExp(`(^${emojiRegExp})`);

export default function getAbbreviation(str: string, onlyFirst = false): {
  text: string,
  entities: MessageEntity[]
} {
  const splitted = (str || '').trim().split(' ');
  if(!splitted[0]) return {text: '', entities: []};

  const entities: MessageEntity.messageEntityEmoji[] = [];
  const getInitial = (word: string, offset = 0) => {
    const emoji = word.match(EMOJI_REG_EXP)?.[0];
    if(emoji) entities.push({...getEmojiEntityFromEmoji(emoji), offset});
    return emoji || [...word][0];
  };

  const first = getInitial(splitted[0]);
  if(onlyFirst || splitted.length === 1) return {text: first, entities};

  return {text: first + getInitial(splitted[splitted.length - 1], first.length), entities};
}
