/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {MARKDOWN_ENTITIES, MARKDOWN_REG_EXP, SINGLE_ENTITIES, isMarkdownOperator, isMarkdownSite} from '@lib/richTextProcessor';
import {MOUNT_CLASS_TO} from '@config/debug';
import {LINK_PROTOCOLS} from '@helpers/string/normalizeLinkUrl';
import {MessageEntity} from '@layer';
import combineSameEntities from '@lib/richTextProcessor/combineSameEntities';
import findConflictingEntity from '@lib/richTextProcessor/findConflictingEntity';
import {matchUrlProtocolText} from '@lib/richTextProcessor/matchUrlProtocol';
import mergeEntities from '@lib/richTextProcessor/mergeEntities';
import trimRichText from '@lib/richTextProcessor/trimRichText';

// `ton://transfer/…` opens the wallet; a rich message cannot carry it
const TEXT_LINK_PROTOCOLS = new Set([...LINK_PROTOCOLS, 'ton:']);

/**
 * @param outer the markers around the text, none of which is read in it again. The Markdown viewer passes
 * `null` to allow relative links and handle nested formatting itself.
 */
export default function parseMarkdown(
  raw: string,
  currentEntities: MessageEntity[] = [],
  noTrim?: boolean,
  outer: readonly string[] | null = []
) {
  const entities: MessageEntity[] = [];
  const givenEntities = currentEntities;
  // code is one word to the Markdown round it: its characters come back once that is read
  const code = givenEntities.filter(({_}) => _ === 'messageEntityCode').map((entity) => {
    const text = raw.substr(entity.offset!, entity.length!);
    raw = raw.slice(0, entity.offset) + 'x'.repeat(text.length) + raw.slice(entity.offset! + text.length);
    return {entity, text};
  });
  const parseInside = (text: string, marker?: string): [string, MessageEntity[]] => {
    if(!outer) return [text, []];
    const [inner, innerEntities] = parseMarkdown(text, [], true, marker ? [...outer, marker] : outer);
    // as in pasted Markdown, code in a spoiler or a link is their text, and so is a link in a link
    return [inner, marker && marker !== '||' ? innerEntities : innerEntities.filter(({_}) => (
      !SINGLE_ENTITIES.has(_) && (marker || _ !== 'messageEntityTextUrl')
    ))];
  };
  const isConflicting = (offset: number, length: number, except: MessageEntity[] = []) => !!findConflictingEntity(
    currentEntities.filter((entity) => !except.includes(entity)),
    {_: 'messageEntityUnknown', offset, length},
    true
  );

  // `before`: the last two characters as they were typed, none right after formatting, whose markers are gone
  let newText = '', before = '', match: RegExpExecArray | null;
  while(match = MARKDOWN_REG_EXP.exec(raw)) {
    const markdownStart = match.index + (match[1] || '').length;
    const plain = raw.slice(0, markdownStart);
    newText += plain;
    before = (before + plain).slice(-2);
    const text = match[3] || match[7] || match[11];
    const isSOH = match[9] === '\x01';
    // what stands before an inline marker stays, and so does an entity on it
    const beforeMarker = !isSOH && match[9] || '';
    const offset = newText.length + beforeMarker.length;

    let read = match[0].slice(markdownStart - match.index);
    let written: string | undefined;
    if(
      !text ||
      text.match(/^`*$/) ||
      outer?.includes(match[10]) ||
      // the end alone: the whole text so far, read for each marker, is quadratic
      match[10] && !isSOH && isMarkdownOperator(match[10], newText.slice(-32) + beforeMarker, text, match[12] + raw.slice(match.index + match[0].length))
    ) {
      // an address and operators are no formatting, nor what is round the text already, and content of only backticks is not inline code
    } else if(match[3]) {
      // As in Telegram for macOS, a blank body leaves the first line as code.
      const language = match[3].match(/^([\w+#.-]{1,32})\n(?=\s*\S)/)?.[1] || '';
      let code = language ? match[3].slice(language.length) : match[3];
      const startIndex = code[0] === '\n' ? 1 : 0;
      const endIndex = code[code.length - 1] === '\n' ? -1 : undefined;
      code = code.slice(startIndex, endIndex);

      const whitespace = newText && !/\s/.test(newText.slice(-1)) ? '\n' : '';
      const entity: MessageEntity = {_: 'messageEntityPre', language, offset: offset + whitespace.length, length: code.length};
      if(!isConflicting(offset, match[2].length + match[3].length + match[4].length)) {
        entities.push(entity);
        written = whitespace + code + match[5];
      }
    } else if(match[10]) {
      const symbol = match[10];
      const type = MARKDOWN_ENTITIES[symbol] as (MessageEntity.messageEntityBold | MessageEntity.messageEntityCode | MessageEntity.messageEntityItalic | MessageEntity.messageEntitySpoiler)['_'];
      const isSpoiler = type === 'messageEntitySpoiler';
      // a spoiler goes round the entities in its text, as refused it would go out open; code and dates, which share their
      // text with nothing, are its text, as code is in pasted Markdown
      const textFrom = offset + symbol.length;
      const inside = !isSpoiler ? [] : currentEntities.filter(({offset, length}) => (
        offset! >= textFrom && offset! + length! <= textFrom + text.length
      ));
      if(!isConflicting(offset, text.length + symbol.length * 2, inside)) {
        currentEntities = currentEntities.filter((current) => !SINGLE_ENTITIES.has(current._) || !inside.includes(current));
        // before the closing marker they lose the opening one alone, unlike what comes after
        inside.forEach((current) => current.offset! += symbol.length);

        const [inner, innerEntities] = symbol === '`' || inside.length ? [text, []] : parseInside(text, symbol);
        // the formatting goes round the code in it
        let from = 0;
        innerEntities.concat({_: 'messageEntityCode', offset: inner.length, length: 0}).forEach((entity) => {
          if(!SINGLE_ENTITIES.has(entity._)) return;
          if(entity.offset! > from) entities.push({_: type, offset: offset + from, length: entity.offset! - from});
          from = entity.offset! + entity.length!;
        });
        innerEntities.forEach((entity) => entities.push({...entity, offset: entity.offset! + offset}));

        written = beforeMarker + inner + (isSOH ? '' : match[12]);
      }
    } else if(
      match[6] &&
      // Without a host or scheme, even handlers[event](payload) would lose its argument on send.
      (!outer || isMarkdownSite(before, match[8]) || TEXT_LINK_PROTOCOLS.has(matchUrlProtocolText(match[8]) || '')) &&
      !isConflicting(offset, match[6].length)
    ) {
      const [inner, innerEntities] = parseInside(text);
      entities.push({_: 'messageEntityTextUrl', url: match[8], offset, length: inner.length});
      innerEntities.forEach((entity) => entities.push({...entity, offset: entity.offset! + offset}));
      written = inner;
    }

    const isFormatted = written !== undefined;
    if(written === undefined) {
      // an inline marker that marks nothing is text alone, with all of its characters there: what follows them is read on
      if(match[10]) {
        const from = match.index + match[9].length;
        let to = from + match[10].length;
        while(raw[to] === match[10][0]) ++to;
        read = match[9] + raw.slice(from, to);
      }
      written = read;
    }

    newText += written;
    before = isFormatted ? '' : (before + read).slice(-2);
    raw = raw.slice(markdownStart + read.length);

    const shift = written.length - read.length;
    if(shift) {
      givenEntities.forEach((entity) => {
        if(entity.offset !== undefined && entity.offset >= offset) {
          entity.offset += shift;
        }
      });
    }
  }

  newText += raw;
  code.forEach(({entity: {offset}, text}) => newText = newText.slice(0, offset) + text + newText.slice(offset! + text.length));
  if(!newText.replace(/\s+/g, '').length) {
    newText = code.length ? newText : raw;
    entities.splice(0, entities.length);
  }

  // not merged as the others are: a link that is all of a spoiler's text would take its place
  const spoilers = entities.filter((entity) => entity._ === 'messageEntitySpoiler');
  currentEntities = mergeEntities(currentEntities.concat(spoilers), entities.filter((entity) => entity._ !== 'messageEntitySpoiler'));
  combineSameEntities(currentEntities);

  if(!noTrim) {
    // trimRichText, not a hand shift: a trailing space left an entity of zero or negative length, which the server refuses the message for
    ({text: newText, entities: currentEntities} = trimRichText(newText, currentEntities));
  }

  return [newText, currentEntities] as const;
}

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.parseMarkdown = parseMarkdown);
