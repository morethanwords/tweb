import {MessageEntity} from '@layer';
import {createEntityConflictCheck} from '@lib/richTextProcessor/findConflictingEntity';
import sortEntities from '@lib/richTextProcessor/sortEntities';

export default function mergeEntities(currentEntities: MessageEntity[], newEntities: MessageEntity[]) {
  const isConflicting = createEntityConflictCheck(currentEntities);
  currentEntities = currentEntities.concat(newEntities.filter((entity) => !isConflicting(entity)));
  sortEntities(currentEntities);

  // messageEntityTextUrl can split an emoji that starts before its end (e.g. on fe0f); fix it even if emoji are supported, the emoji is wrapped in a span
  for(let i = 0; i < currentEntities.length; ++i) {
    let entity = currentEntities[i];
    if(entity._ === 'messageEntityEmoji') {
      const nextEntity = currentEntities[i + 1];
      if(nextEntity && nextEntity.offset < (entity.offset + entity.length)) {
        entity = currentEntities[i] = {...entity};
        entity.length = nextEntity.offset - entity.offset;
      }
    }
  }

  return currentEntities;
}
