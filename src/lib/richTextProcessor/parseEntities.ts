/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {EMAIL_REG_EXP, FULL_REG_EXP} from '.';
import TLD from '@config/tld';
import {MessageEntity} from '@layer';
import {urlWithPath} from '@lib/richTextProcessor/matchUrl';
import getEmojiUnified from '@lib/richTextProcessor/getEmojiUnified';

export default function parseEntities(text: string) {
  let match: RegExpExecArray | null;
  let raw = text;
  const entities: MessageEntity[] = [];
  let matchIndex;
  let rawOffset = 0;
  FULL_REG_EXP.lastIndex = 0;
  while(match = FULL_REG_EXP.exec(raw)) {
    matchIndex = rawOffset + match.index;

    if(match[3]) {
      entities.push({
        _: 'messageEntityMention',
        offset: matchIndex + match[1].length,
        length: match[2].length + match[3].length
      });
    } else if(match[4]) {
      match[0] = urlWithPath(match);
      // An e-mail address has no two dots in a row: of `Contact me...ann@example.com`, what stands after them is one, not a site's login
      let link = match[5] ? match[0] : match[0].replace(/^[^@/?#]*\.\.(?=[^.@])/, '');
      const isEmail = EMAIL_REG_EXP.test(link);
      if(!isEmail) link = match[0];
      const tld = match[6];
      if(isEmail || !tld || match[5] || tld.startsWith('xn--') || TLD.includes(tld.toLowerCase())) {
        entities.push({
          _: isEmail ? 'messageEntityEmail' : 'messageEntityUrl',
          offset: matchIndex + match[0].length - link.length,
          length: link.length
        });
      }
    } else if(match[7]) {
      entities.push({
        _: 'messageEntityLinebreak',
        offset: matchIndex,
        length: 1
      });
    } else if(match[8]) {
      const unified = getEmojiUnified(match[8]);
      if(unified) {
        entities.push({
          _: 'messageEntityEmoji',
          offset: matchIndex,
          length: match[8].length,
          unicode: unified
        });
      }
    } else if(match[11]) {
      const isCashtag = match[11][0] === '$';
      const tag = match[11].split('@', 1)[0];

      if(isCashtag ? tag === tag.toUpperCase() : /\p{L}/u.test(tag)) {
        entities.push({
          _: isCashtag ? 'messageEntityCashtag' : 'messageEntityHashtag',
          offset: matchIndex + (match[10] ? match[10].length : 0),
          length: match[11].length
        });
      }
    } else if(match[13]) {
      const offset = matchIndex + match[12].length;
      const length = match[0].length - match[12].length;
      // After matching /var in /var/log, the remaining /log also matches ^. Check both edges in the original text.
      if(!/[\p{L}\p{N}_/]/u.test(text.charAt(offset - 1)) && text[offset + length] !== '/') {
        entities.push({_: 'messageEntityBotCommand', offset, length, unsafe: true});
      }
    } else if(match[16]) {
      const timestamp = match[16];
      const splitted: string[] = timestamp.split(':');
      const splittedLength = splitted.length;
      const hours = splittedLength === 3 ? +splitted[0] : 0;
      const minutes = +splitted[splittedLength === 3 ? 1 : 0];
      const seconds = +splitted[splittedLength - 1];
      entities.push({
        _: 'messageEntityTimestamp',
        offset: matchIndex + (/\D/.test(match[0][0]) ? 1 : 0),
        length: timestamp.length,
        raw: timestamp,
        time: hours * 3600 + minutes * 60 + seconds
      });
    }

    raw = raw.substr(match.index + match[0].length);
    rawOffset += match.index + match[0].length;
  }

  return entities;
}
