import {MessageEntity} from '@layer';
import fixEmoji from '@lib/richTextProcessor/fixEmoji';
import mergeEntities from '@lib/richTextProcessor/mergeEntities';
import parseEntities from '@lib/richTextProcessor/parseEntities';

export default function wrapMessageEntities(message: string, entities: MessageEntity[] = []) {
  // * the caller's may be a store's, which takes no writes, or ones it keeps and wraps again
  entities = entities.map((entity) => ({...entity}));
  message = fixEmoji(message, entities);

  // * the server's mark of an address can begin at its plus (`+c@d.com` of `a.b+c@d.com`, as TDLib reads it): no link of ours goes round it
  const isLink = ({_}: MessageEntity) => _ === 'messageEntityEmail' || _ === 'messageEntityUrl';
  const linkEnds = new Set(entities.filter(isLink).map(({offset, length}) => offset! + length!));
  const myEntities = parseEntities(message).filter((entity) => !isLink(entity) || !linkEnds.has(entity.offset! + entity.length!));
  const totalEntities = mergeEntities(entities, myEntities); // ! only in this order, otherwise bold and emoji formatting won't work
  return {
    message,
    entities,
    myEntities,
    totalEntities
  };
}
