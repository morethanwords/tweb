import type {Document, DocumentAttribute, Message, MessageEntity, MessageMedia, PageBlock, PageListItem, PageListOrderedItem, Photo, RichText} from '@layer';
import type {LocalTextWithOptionalEntities} from '@types';
import calcImageInBox from '@helpers/calcImageInBox';
import mediaSizes from '@helpers/mediaSizes';
import canSeeMessageMedia from '@lib/appManagers/utils/messages/canSeeMessageMedia';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import getMainGroupedMessage from '@appManagers/utils/messages/getMainGroupedMessage';
import {richMessageToPlainMessage} from '@lib/richMessage';
import {compareEntities} from '@lib/richTextProcessor/sortEntities';

type HistoryMessage = Message.message | Message.messageService;

export type MessageTextMetrics = {
  font: string,
  lineHeight: number,
  lineWidth: number
};

type TextPart = {
  paragraphs: string[],
  quoteParagraphs: string[],
  codeLines: number,
  collapsedQuotes: number
};

const richTexts = new WeakMap<object, LocalTextWithOptionalEntities>();

function withoutMath(text: RichText): RichText {
  if(text?._ === 'textMath') {
    return {_: 'textEmpty'};
  } else if(text?._ === 'textConcat') {
    return {...text, texts: text.texts.map(withoutMath)};
  } else if(text && 'text' in text && typeof(text.text) === 'object') {
    return {...text, text: withoutMath(text.text)} as RichText;
  }

  return text;
}

function withoutBlockMath<T extends PageBlock | PageListItem | PageListOrderedItem>(block: T): T {
  const texts: {[key: string]: RichText} = {};
  for(const key of ['text', 'caption', 'title', 'author']) {
    const text = (block as any)[key] as RichText;
    if(text?._?.startsWith('text')) texts[key] = withoutMath(text);
  }

  return {...block, ...texts};
}

/** Blocks whose text is counted for a lower bound of the height: any other (a table, media, a cover, a block of a later layer) counts for nothing. */
function getCountedBlocks(blocks: PageBlock[]): PageBlock[] {
  return blocks.flatMap((block): PageBlock[] => {
    switch(block._) {
      case 'pageBlockParagraph':
      case 'pageBlockTitle':
      case 'pageBlockSubtitle':
      case 'pageBlockHeader':
      case 'pageBlockSubheader':
      case 'pageBlockHeading1':
      case 'pageBlockHeading2':
      case 'pageBlockHeading3':
      case 'pageBlockHeading4':
      case 'pageBlockHeading5':
      case 'pageBlockHeading6':
      case 'pageBlockKicker':
      case 'pageBlockFooter':
      case 'pageBlockThinking':
      case 'pageBlockPullquote':
      case 'pageBlockAuthorDate':
        return [withoutBlockMath(block)];
      case 'pageBlockPreformatted':
        return block.language === 'math' ? [] : [block];
      case 'pageBlockBlockquote':
        return block.pFlags?.collapsed ? [] : [withoutBlockMath(block)];
      case 'pageBlockBlockquoteBlocks':
        return block.pFlags?.collapsed ? [] : [{...withoutBlockMath(block), blocks: getCountedBlocks(block.blocks)}];
      case 'pageBlockDetails':
        return [{...withoutBlockMath(block), blocks: block.pFlags?.open ? getCountedBlocks(block.blocks) : []}];
      case 'pageBlockList':
        return [{...block, items: block.items.map((item) => item._ === 'pageListItemBlocks' ? {...item, blocks: getCountedBlocks(item.blocks)} : withoutBlockMath(item))}];
      case 'pageBlockOrderedList':
        return [{...block, items: block.items.map((item) => item._ === 'pageListOrderedItemBlocks' ? {...item, blocks: getCountedBlocks(item.blocks)} : withoutBlockMath(item))}];
      default:
        return [];
    }
  });
}

function getText(message: Message.message): LocalTextWithOptionalEntities {
  const richMessage = message.rich_message;
  if(!richMessage) {
    return {text: message.message, entities: message.entities};
  }

  let text = richTexts.get(richMessage);
  if(!text) {
    text = richMessageToPlainMessage({...richMessage, blocks: getCountedBlocks(richMessage.blocks || [])});
    richTexts.set(richMessage, text);
  }

  return text;
}

/** Not `/\n+$/`: on a run of breaks the text goes on after, that is quadratic in the run's length. */
function trimLineBreaks(text: string, atStart: boolean) {
  let from = 0, to = text.length;
  while(to && text[to - 1] === '\n') --to;
  while(atStart && from < to && text[from] === '\n') ++from;
  return text.slice(from, to);
}

function splitText({text, entities}: LocalTextWithOptionalEntities): TextPart {
  const part: TextPart = {paragraphs: [], quoteParagraphs: [], codeLines: 0, collapsedQuotes: 0};
  if(!text) {
    return part;
  }

  const blocks: {from: number, to: number, entity: MessageEntity}[] = [];
  let plain = '';
  for(const entity of entities || []) {
    if(entity._ === 'messageEntityPre' || entity._ === 'messageEntityBlockquote' || entity._ === 'messageEntityCode') {
      blocks.push({from: entity.offset, to: entity.offset + entity.length, entity});
    }
  }

  blocks.sort((a, b) => compareEntities(a.entity, b.entity) || +(a.entity._ === 'messageEntityCode') - +(b.entity._ === 'messageEntityCode'));
  const addParagraphs = (chunk: string, afterBlock: boolean) => {
    chunk = trimLineBreaks(chunk, afterBlock);
    if(chunk) part.paragraphs.push(...chunk.split('\n'));
  };

  let cursor = 0, afterBlock = false;
  for(const {from, to, entity} of blocks) {
    if(from < cursor) {
      continue;
    }

    if(entity._ === 'messageEntityCode') {
      // * its line breaks are drawn: what stands between two is a mark of no width, or they would be trimmed as empty lines
      plain += text.slice(cursor, from) + text.slice(from, to).replace(/[^\n]+/g, '\u200b');
      cursor = to;
      continue;
    }

    addParagraphs(plain + text.slice(cursor, from), afterBlock);
    plain = '';
    const inner = trimLineBreaks(text.slice(from, to), true);
    if(entity._ === 'messageEntityPre') {
      part.codeLines += inner.split('\n').length;
    } else if((entity as MessageEntity.messageEntityBlockquote).pFlags?.collapsed) {
      ++part.collapsedQuotes;
    } else {
      part.quoteParagraphs.push(...inner.split('\n'));
    }

    cursor = to;
    afterBlock = true;
  }

  addParagraphs(plain + text.slice(cursor), afterBlock);
  return part;
}

function getMediaSize(message: Message.message) {
  if(!canSeeMessageMedia(message)) {
    return;
  }

  const media = message.media;
  if(!media) {
    return;
  }

  if(media._ === 'messageMediaPhoto') {
    let w = 0, h = 0;
    for(const size of (media.photo as Photo.photo)?.sizes || []) {
      if('w' in size && size.w && size.h && (!w || size.w * size.h > w * h)) {
        w = size.w;
        h = size.h;
      }
    }

    return w ? {w, h} : undefined;
  } else if(media._ === 'messageMediaDocument') {
    const attributes = (media.document as Document.document)?.attributes || [];
    const attribute = attributes.find((attribute) => attribute._ === 'documentAttributeVideo') as DocumentAttribute.documentAttributeVideo;
    if(attribute?.w && attribute.h && !attributes.some((attribute) => attribute._ === 'documentAttributeSticker')) {
      return {w: attribute.w, h: attribute.h, round: !!attribute.pFlags?.round_message};
    }
  }
}

export type GetWidgetHeight = (message: Message.message, media: MessageMedia.messageMediaWidget) => number;

function getWidgetBlockHeight(message: Message.message, getWidgetHeight?: GetWidgetHeight) {
  const media = message.media;
  return media?._ === 'messageMediaWidget' && getWidgetHeight ? getWidgetHeight(message, media) : 0;
}

/** A lower bound: never more than the bubble gets, its frame left out. */
export function getBubbleHeightAtLeast(message: HistoryMessage, inAlbum?: boolean, getWidgetHeight?: GetWidgetHeight) {
  const LINE = 16, SMALL_LINE = 14, LINE_CHARS = 200, MEDIA_SIZE = 240, ALBUM_TILE_SIZE = 120;
  if(message?._ !== 'message') {
    return 0;
  }

  let height = 0;
  const text = getText(message);
  if(text.text) {
    const {paragraphs, quoteParagraphs, codeLines, collapsedQuotes} = splitText(text);
    const countLines = (paragraphs: string[]) => Math.max(paragraphs.length, Math.ceil(paragraphs.reduce((length, paragraph) => length + paragraph.length, 0) / LINE_CHARS));
    height += LINE * countLines(paragraphs) + SMALL_LINE * (countLines(quoteParagraphs) + codeLines + collapsedQuotes);
  }

  const size = getMediaSize(message);
  if(size) {
    height += Math.min(size.h, size.h * MEDIA_SIZE / size.w, inAlbum ? ALBUM_TILE_SIZE : MEDIA_SIZE);
  }

  return height + getWidgetBlockHeight(message, getWidgetHeight);
}

let measureContext: CanvasRenderingContext2D | null | undefined, measureFont: string | undefined;
export function measureTextWidth(text: string, font: string) {
  measureContext ??= document.createElement('canvas').getContext('2d');
  if(!measureContext) {
    return 0;
  }
  if(measureFont !== font) {
    measureContext.font = measureFont = font;
  }

  return measureContext.measureText(text).width;
}

/**
 * Still a lower bound: wrapping on words only adds lines; the frame, a link preview and the comments button are left out.
 * @param asDrawn media at its full size, for `guessBubbleHeight`
 */
export function estimateBubbleHeight(message: HistoryMessage, metrics: MessageTextMetrics, inAlbum?: boolean, getWidgetHeight?: GetWidgetHeight, asDrawn?: boolean) {
  const REACTIONS = 32, POLL_OPTION = 32, ALBUM_TILE_SIZE = 120, ALBUM_SIZE = 300, SMALL_SCALE = .8;
  if(message?._ !== 'message') {
    return 0;
  }

  let height = 0;
  const text = getText(message);
  if(text.text) {
    const {paragraphs, quoteParagraphs, codeLines, collapsedQuotes} = splitText(text);
    const countLines = (paragraphs: string[], scale: number) => paragraphs.reduce((lines, paragraph) => {
      return lines + (paragraph ? Math.max(1, Math.ceil(measureTextWidth(paragraph, metrics.font) * scale / metrics.lineWidth)) : 1);
    }, 0);

    height += countLines(paragraphs, 1) * metrics.lineHeight;
    height += (countLines(quoteParagraphs, SMALL_SCALE) + codeLines + collapsedQuotes) * metrics.lineHeight * SMALL_SCALE;
  }

  const size = getMediaSize(message);
  if(size) {
    const box = size.round ? mediaSizes.active.round : mediaSizes.active.regular;
    // Reduce the estimate for narrow chats, whose media boxes can be smaller than the shared media preset.
    height += inAlbum ?
      asDrawn ? ALBUM_SIZE : Math.min(size.h, ALBUM_TILE_SIZE) :
      calcImageInBox(size.w, size.h, box.width, box.height).height * (asDrawn ? 1 : 0.9);
  }

  const media = message.media;
  if(media?._ === 'messageMediaPoll') {
    height += media.poll.answers.length * POLL_OPTION;
  }

  height += getWidgetBlockHeight(message, getWidgetHeight);

  if(message.reactions?.results?.length) {
    height += REACTIONS;
  }

  return height;
}

/** Not a bound: about what the bubble gets, for what may as well be wrong by a message. */
export function guessBubbleHeight(message: HistoryMessage, metrics: MessageTextMetrics, inAlbum?: boolean, getWidgetHeight?: GetWidgetHeight) {
  const FRAME = 20, SERVICE = 30;
  if(message?._ !== 'message') {
    return SERVICE;
  }

  const document = (message.media as MessageMedia.messageMediaDocument)?.document as Document.document;
  const isSticker = document?.attributes?.some((attribute) => attribute._ === 'documentAttributeSticker');
  return FRAME +
    estimateBubbleHeight(message, metrics, inAlbum, getWidgetHeight, true) +
    (isSticker ? mediaSizes.active.animatedSticker.height : 0);
}

export function getAlbumBubbleMessage(items: Message.message[]): Message.message {
  const caption = getGroupedText(items);
  return {...getMainGroupedMessage(items), message: caption?.message || '', entities: caption?.entities};
}

export type GetHeight = (message: HistoryMessage, inAlbum: boolean) => number;

const getGroupedId = (message: HistoryMessage) => (message as Message.message)?.grouped_id;

function getAlbumHeight(items: HistoryMessage[], getHeight: GetHeight) {
  const sorted = (items as Message.message[]).slice().sort((a, b) => (a.mid ?? 0) - (b.mid ?? 0));
  return getHeight(getAlbumBubbleMessage(sorted), true);
}

/** An album is one bubble and is never split. */
function fillHeight(messages: HistoryMessage[], height: number, getHeight: GetHeight) {
  let filled = 0, count = 0;
  for(; count < messages.length && filled < height; ++count) {
    const groupedId = getGroupedId(messages[count]);
    if(!groupedId) {
      filled += getHeight(messages[count], false);
    } else if(groupedId !== getGroupedId(messages[count - 1])) {
      const items: HistoryMessage[] = [];
      for(let i = count; getGroupedId(messages[i]) === groupedId; ++i) {
        items.push(messages[i]);
      }

      filled += getAlbumHeight(items, getHeight);
    }
  }

  while(count < messages.length && getGroupedId(messages[count]) && getGroupedId(messages[count]) === getGroupedId(messages[count - 1])) {
    ++count;
  }

  return {count, filled};
}

export type FirstScreenPlace = 'end' | {center: number} | {top: number};

/** From the newest to the oldest index kept; all of them when they may not fill the screen. */
export function countFirstScreen(
  messages: HistoryMessage[],
  index: number,
  place: FirstScreenPlace,
  height: number,
  margin: number,
  isEnd: {top?: boolean, bottom?: boolean},
  getHeight: GetHeight = getBubbleHeightAtLeast
) {
  const groupedId = getGroupedId(messages[index]);
  let newest = index, oldest = index;
  while(groupedId && getGroupedId(messages[newest - 1]) === groupedId) --newest;
  while(groupedId && getGroupedId(messages[oldest + 1]) === groupedId) ++oldest;
  const messageHeight = groupedId ? getAlbumHeight(messages.slice(newest, oldest + 1), getHeight) : getHeight(messages[index], false);

  let above: number, below: number;
  if(place === 'end') {
    [above, below] = [height - messageHeight, 0];
  } else if('center' in place) {
    [above, below] = [place.center, height - place.center];
  } else {
    [above, below] = [place.top, height - place.top - messageHeight];
  }

  const older = messages.slice(oldest + 1);
  const newer = messages.slice(0, newest).reverse();
  const fill = (side: HistoryMessage[], need: number) => fillHeight(side, Math.max(0, need + margin), getHeight);
  const leftBy = (side: HistoryMessage[], sideFill: ReturnType<typeof fillHeight>, endsWithChat?: boolean) => {
    return endsWithChat && sideFill.count === side.length ? height - messageHeight - sideFill.filled : -Infinity;
  };

  const newerFill = fill(newer, Math.max(below, leftBy(older, fill(older, above), isEnd.top)));
  const olderFill = fill(older, Math.max(above, leftBy(newer, newerFill, isEnd.bottom)));
  return {newest: newest - newerFill.count, oldest: oldest + olderFill.count};
}

/** The ends left out are not reached any more. */
export function keepFrom<T extends {
  history?: number[],
  messages?: unknown[],
  isEnd?: {top?: boolean, bottom?: boolean, both?: boolean}
}>(historyResult: T, oldestMid: number, newerThanMid?: number): T {
  const isKept = (item: unknown) => {
    const mid = typeof(item) === 'number' ? item : (item as {mid?: number}).mid;
    return mid !== undefined && mid >= oldestMid && (newerThanMid === undefined || mid < newerThanMid);
  };

  return {
    ...historyResult,
    history: historyResult.history?.filter(isKept),
    ...(historyResult.messages && {messages: historyResult.messages.filter(isKept)}),
    ...(historyResult.isEnd && {isEnd: {
      ...historyResult.isEnd,
      top: false,
      both: false,
      ...(newerThanMid !== undefined && {bottom: false})
    }})
  };
}

/** By the history's order, not by ids: the order shown can put a message being sent after newer ones. An end of the chat stays reached only where nothing past it is left out. */
export function keepRange<T extends {
  history: number[],
  messages?: unknown[],
  isEnd?: {top?: boolean, bottom?: boolean, both?: boolean}
}>(historyResult: T, newest: number, oldest: number): T {
  const leftOutOlder = oldest < historyResult.history.length - 1, leftOutNewer = newest > 0;
  const isEnd = historyResult.isEnd;
  return {
    ...historyResult,
    history: historyResult.history.slice(newest, oldest + 1),
    ...(historyResult.messages && {messages: historyResult.messages.slice(newest, oldest + 1)}),
    ...(isEnd && {isEnd: {
      ...isEnd,
      top: isEnd.top && !leftOutOlder,
      bottom: isEnd.bottom && !leftOutNewer,
      both: isEnd.both && !leftOutOlder && !leftOutNewer
    }})
  };
}

export function joinHistories<T extends {
  history: number[],
  messages?: unknown[],
  isEnd?: {top?: boolean, bottom?: boolean, both?: boolean}
}>(newer: T, older: T): T {
  const atTop = older.history.length ? older : newer;
  const atBottom = newer.history.length ? newer : older;
  return {
    ...older,
    history: [...newer.history, ...older.history],
    ...(older.messages && {messages: [...(newer.messages || []), ...older.messages]}),
    ...(older.isEnd && {isEnd: {...older.isEnd, top: atTop.isEnd?.top, bottom: atBottom.isEnd?.bottom, both: false}})
  };
}
