import {MessageEntity} from '@layer';

export function compareEntities(a: Pick<MessageEntity, 'offset' | 'length'>, b: Pick<MessageEntity, 'offset' | 'length'>) {
  return (a.offset - b.offset) || (b.length - a.length);
}

export default function sortEntities(entities: MessageEntity[]) {
  entities.sort(compareEntities);
}
