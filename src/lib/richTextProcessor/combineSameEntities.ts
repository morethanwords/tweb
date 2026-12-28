import deepEqual from '@helpers/object/deepEqual';
import {MessageEntity} from '@layer';

type CombinableEntity =
  MessageEntity.messageEntityBold |
  MessageEntity.messageEntityItalic |
  MessageEntity.messageEntityCode |
  MessageEntity.messageEntityPre |
  MessageEntity.messageEntityUnderline |
  MessageEntity.messageEntityStrike |
  MessageEntity.messageEntitySpoiler |
  MessageEntity.messageEntityFormattedDate |
  MessageEntity.messageEntityTextUrl;

const CAN_COMBINE_ENTITIES = new Set<MessageEntity['_']>([
  'messageEntityBold',
  'messageEntityItalic',
  'messageEntityCode',
  'messageEntityPre',
  'messageEntityUnderline',
  'messageEntityStrike',
  'messageEntitySpoiler',
  'messageEntityFormattedDate',
  'messageEntityTextUrl'
] satisfies CombinableEntity['_'][]);

function isCombinableEntity(entity: MessageEntity): entity is CombinableEntity {
  return CAN_COMBINE_ENTITIES.has(entity._);
}

const combineMap: {[entityType in MessageEntity['_']]?: (entity1: any, entity2: any) => boolean} = {
  messageEntityFormattedDate: (entity1: MessageEntity.messageEntityFormattedDate, entity2: MessageEntity.messageEntityFormattedDate) => {
    return entity1.date === entity2.date && deepEqual(entity1.pFlags, entity2.pFlags);
  },
  messageEntityPre: (entity1: MessageEntity.messageEntityPre, entity2: MessageEntity.messageEntityPre) => {
    return entity1.language === entity2.language;
  },
  messageEntityTextUrl: (entity1: MessageEntity.messageEntityTextUrl, entity2: MessageEntity.messageEntityTextUrl) => {
    return entity1.url === entity2.url;
  }
};
export default function combineSameEntities(entities: MessageEntity[]) {
  for(let i = 0; i < entities.length; ++i) {
    const entity = entities[i];
    if(!isCombinableEntity(entity)) {
      continue;
    }

    let nextEntityIdx = -1;
    do {
      nextEntityIdx = entities.findIndex((e, _i) => {
        // the place first: the composer calls this on every key, and hardly any entity starts where another one ends
        return (e.offset! - entity.length) === entity.offset &&
          _i !== i &&
          e._ === entity._ &&
          (combineMap[entity._]?.(entity, e) ?? true);
      });

      if(nextEntityIdx !== -1) {
        const nextEntity = entities[nextEntityIdx];
        entity.length += nextEntity.length!;
        entities.splice(nextEntityIdx, 1);
      }
    } while(nextEntityIdx !== -1);
  }
}
