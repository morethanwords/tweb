import {MessageEntity} from '@layer';
import fixEmoji from '@lib/richTextProcessor/fixEmoji';
import mergeEntities from '@lib/richTextProcessor/mergeEntities';
import parseEntities from '@lib/richTextProcessor/parseEntities';

/** The text with its emoji fixed, and its entities moved along with it: copies, the given ones are left as they are. */
export default function wrapMessageEntities(message: string, entities: MessageEntity[] = []) {
  // * the caller's may be a store's, which takes no writes, or ones it keeps and wraps again
  entities = entities.map((entity) => ({...entity}));
  message = fixEmoji(message, entities);

  const myEntities = parseEntities(message);
  const totalEntities = mergeEntities(entities, myEntities); // ! only in this order, otherwise bold and emoji formatting won't work
  return {
    message,
    entities,
    myEntities,
    totalEntities
  };
}
