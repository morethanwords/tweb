/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {EMAIL_REG_EXP, FULL_REG_EXP} from '.';
import TLD from '@config/tld';
import {MessageEntity} from '@layer';
import checkBrackets from '@lib/richTextProcessor/checkBrackets';
import getEmojiUnified from '@lib/richTextProcessor/getEmojiUnified';

// Latin letters with accents, and the letters and marks of all scripts: `×` is none, nor is the end of `✉️` or `1️⃣`
const ACCENTED_LETTER_REG_EXP = /[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u036f\u1e00-\u1eff]/;
const LETTER_OR_MARK_REG_EXP = /(?![\ufe0f\u20e3])[\p{L}\p{M}]/u;

/**
 * A found address without the word it is joined to. The pattern sees a word start behind any letter outside ASCII: it finds
 * `Información-ivan@example.com` from the last `n` on, and `Почта_ivan@example.com` from the `_` on. Of several joined words only the
 * last one is the name, as in `Thông-tin-ivan@example.com`.
 */
function dropWordBefore(email: string, characterBefore: string) {
  const isInWord = (email[0] === '_' ? LETTER_OR_MARK_REG_EXP : ACCENTED_LETTER_REG_EXP).test(characterBefore);
  if(!isInWord) return email;

  return email
  .replace(/^[a-z\d]*[._+-](?=[^_@])/i, '') // the rest of that word and the sign behind it
  .replace(/^[^@]*[_+-](?=[^_@])/, ''); // the words between it and the last one
}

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
      if(EMAIL_REG_EXP.test(match[4])) {
        const email = dropWordBefore(match[4], text.charAt(matchIndex - 1));
        entities.push({
          _: 'messageEntityEmail',
          offset: matchIndex + match[4].length - email.length,
          length: email.length
        });
      } else {
        let url: string | undefined;
        let protocol = match[5];
        const tld = match[6];
        if(tld) {
          if(!protocol && (tld.substr(0, 4) === 'xn--' || TLD.indexOf(tld.toLowerCase()) !== -1)) {
            protocol = 'http://';
          }

          if(protocol) {
            const balanced = checkBrackets(match[4]);
            if(balanced.length !== match[4].length) {
              match[4] = balanced;
            }

            url = (match[5] ? '' : protocol) + match[4];
          }
        } else {
          url = (match[5] ? '' : 'http://') + match[4];
        }

        if(url) {
          entities.push({
            _: 'messageEntityUrl',
            offset: matchIndex,
            length: match[4].length
          });
        }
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
      const cashtag = isCashtag ? match[11].split('@', 1)[0] : undefined;

      if(!cashtag || cashtag === cashtag.toUpperCase()) {
        entities.push({
          _: isCashtag ? 'messageEntityCashtag' : 'messageEntityHashtag',
          offset: matchIndex + (match[10] ? match[10].length : 0),
          length: match[11].length
        });
      }
    } else if(match[13]) {
      entities.push({
        _: 'messageEntityBotCommand',
        offset: matchIndex + (match[11] ? match[11].length : 0) + (match[12] ? match[12].length : 0),
        length: 1 + match[13].length + (match[14] ? 1 + match[14].length : 0),
        unsafe: true
      });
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
