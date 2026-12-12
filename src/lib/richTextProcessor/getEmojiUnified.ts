import Emoji from '@config/emoji';
import {encodeEmoji} from '@vendor/emoji';

export default function getEmojiUnified(emojiCode: string) {
  const unified = encodeEmoji(emojiCode).replace(/-?fe0f/g, '');

  if(!Emoji.hasOwnProperty(unified)
  ) {
    return;
  }

  return unified;
}
