import {MessageEntity} from '@layer';
import {lowerBound} from '@helpers/array/lowerBound';
import {removeEmojiTone} from '@vendor/emoji';

function countAtMost(positions: number[], value: number) {
  return lowerBound(0, positions.length - 1, value + 1, (index) => positions[index]);
}

export default function fixEmoji(text: string, entities?: MessageEntity[]) {
  // where each U+FE0F goes in the text as it was: right after its emoji, so it belongs to whatever the emoji does
  const insertions: number[] = [];
  text = text.replace(/[♀♂❤](?!️)/g, (match, offset) => {
    insertions.push(offset + match.length);
    return match + '️';
  });

  // * an entity moves by the ones before its start and grows by the ones inside it, at its end included —
  // * counted, not applied one by one: a message can have thousands of both
  if(entities && insertions.length) {
    entities.forEach((entity) => {
      const {offset, length} = entity;
      if(offset === undefined || length === undefined) return;
      const end = offset + length;
      const before = countAtMost(insertions, offset);
      entity.offset = offset + before;
      entity.length = length + countAtMost(insertions, end) - before;
    });
  }

  return text;
}

export function removeEmojiPresentation(text: string) {
  return text.replace(/\ufe0f/g, '');
}

// * convert '❤️' to '❤' for server compatibility
export function cleanEmoji(emoji: string) {
  return removeEmojiTone(removeEmojiPresentation(emoji));
}
