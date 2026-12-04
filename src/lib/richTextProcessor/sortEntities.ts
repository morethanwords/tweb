import {MessageEntity} from '@layer';

/** Entities in the order they nest: by where they start, and of two that start together the one around the other first */
export function compareEntities(a: Pick<MessageEntity, 'offset' | 'length'>, b: Pick<MessageEntity, 'offset' | 'length'>) {
  return (a.offset - b.offset) || (b.length - a.length);
}

export default function sortEntities(entities: MessageEntity[]) {
  entities.sort(compareEntities);
}
