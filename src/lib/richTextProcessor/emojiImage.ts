import type {EMOJI_VERSION} from '@environment/emojiVersionsSupport';
import {EmojiVersions} from '@config/emoji';
import IS_EMOJI_SUPPORTED from '@environment/emojiSupport';
import EMOJI_VERSIONS_SUPPORTED from '@environment/emojiVersionsSupport';
import emojiRegExp from '@vendor/emoji/regex';
import getEmojiUnified from '@lib/richTextProcessor/getEmojiUnified';

export function isEmojiNative(unicode: string) {
  if(!IS_EMOJI_SUPPORTED) return false;
  for(const version in EmojiVersions) {
    if(!version) continue;
    if(
      EmojiVersions[version as EMOJI_VERSION].hasOwnProperty(unicode) &&
      !EMOJI_VERSIONS_SUPPORTED[version as EMOJI_VERSION]
    ) return false;
  }

  return true;
}

export function areAllEmojiNative() {
  return IS_EMOJI_SUPPORTED &&
    Object.keys(EmojiVersions).every((version) => !version || EMOJI_VERSIONS_SUPPORTED[version as EMOJI_VERSION]);
}

export function getEmojiImageUrl(unicode: string) {
  return `assets/img/emoji/${unicode}.png`;
}

let emojiRegExpGlobal: RegExp;

export type ImageEmoji = {index: number, emoji: string, unicode: string};

export function getImageEmojis(text: string, limit = Infinity): ImageEmoji[] {
  const found: ImageEmoji[] = [];
  // made at first use: the pattern is long, and most importers never scan
  const regExp = emojiRegExpGlobal ??= new RegExp(emojiRegExp, 'g');
  regExp.lastIndex = 0;
  for(let match: RegExpExecArray; found.length < limit && (match = regExp.exec(text));) {
    const unicode = getEmojiUnified(match[0]);
    if(unicode && !isEmojiNative(unicode)) found.push({index: match.index, emoji: match[0], unicode});
  }

  return found;
}
