import type {Message, MessageEntity} from '@layer';
import {flattenRichMessageContent} from '@lib/richMessage';
import isEntityIntersecting from '@lib/richTextProcessor/isEntityIntersecting';
import matchUrl from '@lib/richTextProcessor/matchUrl';

const INSTANT_VIEW_PREFIX = 'tg://iv?url=';

type LinkEntity = MessageEntity.messageEntityUrl | MessageEntity.messageEntityTextUrl | (MessageEntity.messageEntityEmail & {richTextTarget?: string});

function getLinkAddress(entity: LinkEntity, label: string) {
  if(entity._ === 'messageEntityEmail') {
    return entity.richTextTarget || label;
  }

  if(entity._ === 'messageEntityUrl') {
    return label;
  }

  // `safe` never comes from the server: it is on the addresses the app has wrapped itself
  return entity.safe && entity.url.startsWith(INSTANT_VIEW_PREFIX) ?
    decodeURIComponent(entity.url.slice(INSTANT_VIEW_PREFIX.length)) :
    entity.url;
}

const isUnderSpoiler = (entities: MessageEntity[] | undefined, range: {offset: number, length: number}) =>
  !!entities?.some((e) => e._ === 'messageEntitySpoiler' && isEntityIntersecting(e, range as MessageEntity));

/**
 * The first link of a message's text, which a rich message has in its blocks. As in tdlib's RichText::get_index_mask, an e-mail
 * address there is a link and a jump to a header of the same message is not; a button with an address counts too, unlike there
 */
export default function findMessageLink(message: Message.message) {
  const richMessage = message.rich_message;
  const {text, entities}: {text: string, entities?: MessageEntity[]} = richMessage ?
    flattenRichMessageContent(richMessage) :
    {text: message.message, entities: message.totalEntities};

  const entity = entities?.find((e): e is LinkEntity =>
    e._ === 'messageEntityUrl' ||
    (e._ === 'messageEntityTextUrl' && !e.url.startsWith('#')) ||
    (!!richMessage && e._ === 'messageEntityEmail')
  );

  if(!entity) {
    // every link of a rich message is marked, and `console.log` of its code would pass for one
    const match = richMessage ? undefined : matchUrl(text);
    if(!match) return;
    const url = match[0];
    return {text, entities, url, isMasked: false, isUnderSpoiler: isUnderSpoiler(entities, {offset: match.index!, length: url.length})};
  }

  const label = text.slice(entity.offset, entity.offset + entity.length);
  const address = getLinkAddress(entity, label);
  // an address the e-mail pattern does not know (`a@b.com?subject=Hi`) would be opened as a site
  const url = entity._ === 'messageEntityEmail' ? 'mailto:' + address : address.replace(/^tg:(?!\/\/)/i, 'tg://');
  return {text, entities, url, isMasked: address !== label, isUnderSpoiler: isUnderSpoiler(entities, entity)};
}
